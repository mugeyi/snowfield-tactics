import { readFile, readdir, stat } from "node:fs/promises";
import { basename, join, normalize, relative, resolve } from "node:path";
import { buildReplayModel, validateReplayModel } from "./replay-model.js";

const MAX_REPLAY_BYTES = 50 * 1024 * 1024;

async function readJson(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

async function readJsonRequired(path, label) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`${label} is missing`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} contains invalid JSON`);
  }
}

async function readJsonl(path, label) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`${label} is missing`);
  }
  const lines = text.split(/\r?\n/);
  const events = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      const isLastContentLine = lines.slice(index + 1).every((tail) => !tail.trim());
      if (isLastContentLine) {
        return {
          events,
          warnings: [`${label} last line is incomplete and was skipped`]
        };
      }
      throw new Error(`${label} contains invalid JSONL at line ${index + 1}`);
    }
  }
  return { events, warnings: [] };
}

function safeChild(root, relativePath) {
  if (!relativePath) return null;
  const target = resolve(root, relativePath);
  const resolvedRoot = resolve(root);
  const rel = relative(resolvedRoot, target);
  if (rel.startsWith("..") || rel.includes(":")) {
    throw new Error(`unsafe replay path: ${relativePath}`);
  }
  return target;
}

export class ReplayLoader {
  constructor({ root }) {
    this.root = root;
    this.experimentRoot = join(root, "test-artifacts");
    this._cache = new Map();
    this._cacheLimit = 8;
  }

  experimentDirectory(experimentId) {
    if (!/^[A-Za-z0-9_.-]+$/.test(experimentId)) {
      throw new Error("invalid experiment id");
    }
    return join(this.experimentRoot, experimentId);
  }

  matchDirectory(experimentId) {
    return this.experimentDirectory(experimentId);
  }

  async listExperiments() {
    let entries = [];
    try {
      entries = await readdir(this.experimentRoot, { withFileTypes: true });
    } catch {
      return [];
    }
    const experiments = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const directory = join(this.experimentRoot, entry.name);
      const plan = await readJson(join(directory, "plan.json"));
      const manifest = await readJson(join(directory, "manifest.json"));
      const summary = await readJson(join(directory, "summary.json"));
      if (!plan || !manifest) continue;
      experiments.push({
        experimentId: plan.experimentId || entry.name,
        directoryName: entry.name,
        completed: manifest.counts?.completed || 0,
        total: manifest.totalMatches || 0,
        failed: manifest.counts?.failed || 0,
        strategies: Object.keys(plan.strategies || {}),
        durations: plan.durations || [],
        seeds: plan.seeds || [],
        replayEnabled: Boolean(plan.replayDiagnostics),
        diagnostics: {
          m2: Boolean(plan.decisionDiagnostics),
          m3: Boolean(plan.movementDiagnostics),
          m4: Boolean(plan.synergyDiagnostics),
          m6: Boolean(plan.replayDiagnostics)
        },
        replay: {
          snapshots: summary?.replayDiagnostics?.snapshotCount || 0,
          unitStateRecords: summary?.replayDiagnostics?.unitStateRecords || 0
        },
        generatedAt: summary?.generatedAt || manifest.createdAt || null
      });
    }
    return experiments.sort((first, second) =>
      String(second.generatedAt).localeCompare(String(first.generatedAt))
    );
  }

  async listMatches(experimentId) {
    const directory = this.experimentDirectory(experimentId);
    const manifest = await readJson(join(directory, "manifest.json"));
    if (!manifest) throw new Error("experiment manifest not found");
    const matches = [];
    for (const entry of Object.values(manifest.matches || {})) {
      if (entry.status !== "completed" || !entry.resultFile) continue;
      const result = await readJson(safeChild(directory, entry.resultFile));
      if (!result) continue;
      const replaySummary = result.replayDiagnostics?.enabled
        ? await readJson(safeChild(directory, result.replayDiagnostics.summaryFile))
        : null;
      const snapshotCount = replaySummary?.summary?.snapshotCount || 0;
      const hasSnapshots = Boolean(result.replayDiagnostics?.enabled && snapshotCount > 1);
      matches.push({
        matchId: result.matchId,
        attemptId: `attempt-${entry.attempts}`,
        seed: result.seed,
        requestedDuration: result.requestedDuration,
        actualDuration: result.actualSimulationTime,
        strategies: result.sides,
        outcome: result.outcome,
        winnerStrategy: result.winnerStrategy,
        terminationReason: result.terminationReason,
        outcomeBasis: result.outcomeBasis,
        survivors: result.survivors,
        diagnostics: {
          m2: Boolean(result.decisionDiagnostics?.enabled),
          m3: Boolean(result.movementDiagnostics?.enabled),
          m4: Boolean(result.synergyDiagnostics?.enabled),
          m6: hasSnapshots
        },
        replayCapability: hasSnapshots ? "sampled_state" : "partial_replay",
        snapshotCount
      });
    }
    return matches;
  }

  async loadMatch(experimentId, matchId) {
    if (!/^[A-Za-z0-9_.-]+$/.test(matchId)) throw new Error("invalid match id");
    const cacheKey = `${experimentId}:${matchId}`;
    if (this._cache.has(cacheKey)) return this._cache.get(cacheKey);
    const directory = this.experimentDirectory(experimentId);
    const manifest = await readJson(join(directory, "manifest.json"));
    const entry = manifest?.matches?.[matchId];
    if (!entry || entry.status !== "completed") throw new Error("match not found");
    const result = await readJsonRequired(
      safeChild(directory, entry.resultFile),
      "match result"
    );
    const loadWarnings = [];
    const decisionTrace = result.decisionDiagnostics?.enabled
      ? await readJsonRequired(
          safeChild(directory, result.decisionDiagnostics.file),
          "decision trace"
        )
      : null;
    const decisionEventLog = result.decisionDiagnostics?.enabled
      ? await readJsonl(
          safeChild(directory, result.decisionDiagnostics.eventsFile),
          result.decisionDiagnostics.eventsFile
        )
      : { events: [], warnings: [] };
    const movementTasks = result.movementDiagnostics?.enabled
      ? await readJsonRequired(
          safeChild(directory, result.movementDiagnostics.tasksFile),
          "movement tasks"
        )
      : null;
    const movementEventLog = result.movementDiagnostics?.enabled
      ? await readJsonl(
          safeChild(directory, result.movementDiagnostics.eventsFile),
          result.movementDiagnostics.eventsFile
        )
      : { events: [], warnings: [] };
    const synergySummary = result.synergyDiagnostics?.enabled
      ? await readJsonRequired(
          safeChild(directory, result.synergyDiagnostics.summaryFile),
          "synergy summary"
        )
      : null;
    const synergyEventLog = result.synergyDiagnostics?.enabled
      ? await readJsonl(
          safeChild(directory, result.synergyDiagnostics.eventsFile),
          result.synergyDiagnostics.eventsFile
        )
      : { events: [], warnings: [] };
    const replaySummary = result.replayDiagnostics?.enabled
      ? await readJsonRequired(
          safeChild(directory, result.replayDiagnostics.summaryFile),
          "replay summary"
        )
      : null;
    const replayEventLog = result.replayDiagnostics?.enabled
      ? await readJsonl(
          safeChild(directory, result.replayDiagnostics.eventsFile),
          result.replayDiagnostics.eventsFile
        )
      : { events: [], warnings: [] };
    loadWarnings.push(
      ...decisionEventLog.warnings,
      ...movementEventLog.warnings,
      ...synergyEventLog.warnings,
      ...replayEventLog.warnings
    );
    const model = buildReplayModel({
      experimentId,
      attemptId: `attempt-${entry.attempts}`,
      result,
      decisionData: { trace: decisionTrace, events: decisionEventLog.events },
      movementData: { tasks: movementTasks, events: movementEventLog.events },
      synergyData: { summary: synergySummary, events: synergyEventLog.events },
      replayData: { summary: replaySummary, events: replayEventLog.events },
      loadWarnings
    });
    const validation = validateReplayModel(model);
    if (!validation.ok) throw new Error(validation.errors.join("; "));
    if (this._cache.size >= this._cacheLimit) {
      this._cache.delete(this._cache.keys().next().value);
    }
    this._cache.set(cacheKey, model);
    return model;
  }

  async exportMatch(experimentId, matchId) {
    const model = await this.loadMatch(experimentId, matchId);
    const serialized = JSON.stringify(model);
    if (Buffer.byteLength(serialized) > MAX_REPLAY_BYTES) {
      throw new Error("replay package exceeds 50 MB limit");
    }
    return {
      filename: `${experimentId}-${matchId}.snowfield-replay.json`,
      body: serialized,
      model
    };
  }

  async loadImportedPackage(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("replay package must be an object");
    }
    if (value.format !== "snowfield-replay-v1") {
      throw new Error("unsupported replay schema version");
    }
    const serializedSize = Buffer.byteLength(JSON.stringify(value));
    if (serializedSize > MAX_REPLAY_BYTES) {
      throw new Error("replay package exceeds 50 MB limit");
    }
    const validation = validateReplayModel(value);
    if (!validation.ok) throw new Error(validation.errors.join("; "));
    return value;
  }
}

export { MAX_REPLAY_BYTES };
