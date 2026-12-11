import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  writeFile
} from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { runBattle } from "./headless-sim.js";
import {
  summarizeDecisionTrace,
  validateDecisionTrace
} from "./decision-trace.js";
import {
  summarizeMovementTrace,
  validateMovementTrace
} from "./movement-trace.js";
import {
  summarizeSynergyTrace,
  validateSynergyTrace
} from "./synergy-trace.js";
import { DiagnosticEventAggregator } from "./diagnostic-event-aggregator.js";
import { MatchEventWriter } from "./match-event-writer.js";
import { compareIncrementalDiagnostics } from "./diagnostic-consistency.js";
import { validateReplaySnapshotTrace } from "./replay-snapshots.js";

export const EXPERIMENT_PLAN_VERSION = 1;
export const MATCH_RESULT_VERSION = "snowfield-match-result-v1";
export const EXPERIMENT_STATUSES = Object.freeze([
  "pending",
  "completed",
  "failed",
  "interrupted"
]);

const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableValue(value[key])])
    );
  }
  return value;
}

function hashJson(value) {
  return createHash("sha256")
    .update(JSON.stringify(stableValue(value)))
    .digest("hex");
}

async function writeJsonAtomic(path, value) {
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function strategyDescriptor(id, modules, sourceManifest = {}) {
  const strategy = modules[id];
  if (!strategy || typeof strategy.decide !== "function") {
    throw new Error(`Unknown registered strategy: ${id}`);
  }
  const source = sourceManifest[id] || null;
  return {
    id,
    name: strategy.meta?.name || id,
    version: strategy.meta?.version || "unknown",
    protocolVersion: Number(strategy.meta?.protocolVersion || 1),
    sourceHash: source?.sourceHash || null,
    sourceFiles: source?.sourceFiles || [],
    sourceFileHashes: source?.sourceFileHashes || {},
    capabilities: source?.capabilities || {},
    module: strategy
  };
}

function normalizeSeeds(config) {
  if (Array.isArray(config.seeds)) {
    const seeds = config.seeds.map(Number);
    if (!seeds.length || seeds.some((seed) => !Number.isInteger(seed))) {
      throw new Error("seeds must be a non-empty integer array");
    }
    return [...new Set(seeds)];
  }
  const count = Number(config.seedCount);
  const start = Number(config.startSeed ?? 1);
  if (!Number.isInteger(count) || count <= 0 || !Number.isInteger(start)) {
    throw new Error("seedCount and startSeed must be integers");
  }
  return Array.from({ length: count }, (_, index) => start + index);
}

function normalizeDurations(config) {
  const durations = config.durations.map(Number);
  if (!durations.length || durations.some((duration) =>
    !Number.isFinite(duration) || duration <= 0
  )) {
    throw new Error("durations must be positive numbers");
  }
  return [...new Set(durations)];
}

export function normalizeExperimentPlan(config, {
  strategyModules = BUILT_IN_STRATEGIES,
  strategySourceManifest = {},
  engineRevision = process.env.SNOWFIELD_ENGINE_REVISION || "working-tree"
} = {}) {
  if (!config || config.format !== "snowfield-experiment-plan-v1") {
    throw new Error("format must be snowfield-experiment-plan-v1");
  }
  if (!config.experimentId || typeof config.experimentId !== "string") {
    throw new Error("experimentId is required");
  }
  const concurrency = Number(config.concurrency ?? 1);
  if (concurrency !== 1) {
    throw new Error("V0.6.0 M1 supports concurrency=1 only");
  }
  const strategyIds = [...new Set((config.strategyIds || []).map(String))];
  if (strategyIds.length < 1) throw new Error("strategyIds must not be empty");
  const strategies = Object.fromEntries(
    strategyIds.map((id) => [
      id,
      strategyDescriptor(id, strategyModules, strategySourceManifest)
    ])
  );
  let pairs = [];
  if (Array.isArray(config.pairs) && config.pairs.length > 0) {
    pairs = config.pairs.map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2) {
        throw new Error("each explicit pair must contain two strategy IDs");
      }
      return [String(pair[0]), String(pair[1])];
    });
  } else if (config.pairMode === "all-pairs") {
    for (let first = 0; first < strategyIds.length; first += 1) {
      for (let second = first + 1; second < strategyIds.length; second += 1) {
        pairs.push([strategyIds[first], strategyIds[second]]);
      }
      if (config.allowSelfPlay) pairs.push([strategyIds[first], strategyIds[first]]);
    }
  } else if (strategyIds.length === 2) {
    pairs = [[strategyIds[0], strategyIds[1]]];
  } else {
    throw new Error("pairs or pairMode=all-pairs is required");
  }
  for (const pair of pairs) {
    if (!strategies[pair[0]] || !strategies[pair[1]]) {
      throw new Error(`pair references an unregistered strategy: ${pair.join(" vs ")}`);
    }
    if (pair[0] === pair[1] && !config.allowSelfPlay) {
      throw new Error("self-play requires allowSelfPlay=true");
    }
  }
  const seeds = normalizeSeeds(config);
  const durations = normalizeDurations(config);
  const roster = config.roster || {
    spear: 15,
    sword: 10,
    archer: 12,
    lancer: 8,
    horsearcher: 5
  };
  const decisionDiagnostics = config.decisionDiagnostics === true;
  const movementDiagnostics = config.movementDiagnostics === true;
  const synergyDiagnostics = config.synergyDiagnostics === true;
  const replayDiagnostics = config.replayDiagnostics === true;
  const hasV2Agent = Object.values(strategies).some((strategy) =>
    Number(strategy.protocolVersion || 1) === 2
  );
  if (decisionDiagnostics && !hasV2Agent) {
    throw new Error("decisionDiagnostics requires a V2 Agent");
  }
  if (movementDiagnostics && !decisionDiagnostics) {
    throw new Error("movementDiagnostics requires decisionDiagnostics");
  }
  if (movementDiagnostics && !hasV2Agent) {
    throw new Error("movementDiagnostics requires a V2 Agent");
  }
  if (synergyDiagnostics && !decisionDiagnostics) {
    throw new Error("synergyDiagnostics requires decisionDiagnostics");
  }
  if (synergyDiagnostics && !movementDiagnostics) {
    throw new Error("synergyDiagnostics requires movementDiagnostics");
  }
  if (synergyDiagnostics && config.collectDiagnostics === false) {
    throw new Error("synergyDiagnostics requires complete telemetry");
  }
  if (synergyDiagnostics && !hasV2Agent) {
    throw new Error("synergyDiagnostics requires a V2 Agent");
  }
  if (replayDiagnostics && !decisionDiagnostics) {
    throw new Error("replayDiagnostics requires decisionDiagnostics");
  }
  if (replayDiagnostics && !movementDiagnostics) {
    throw new Error("replayDiagnostics requires movementDiagnostics");
  }
  if (replayDiagnostics && !synergyDiagnostics) {
    throw new Error("replayDiagnostics requires synergyDiagnostics");
  }
  const identity = {
    planVersion: EXPERIMENT_PLAN_VERSION,
    experimentId: config.experimentId,
    configVersion: String(config.configVersion || "1"),
    engineRevision,
    strategyVersions: Object.fromEntries(Object.entries(strategies).map(([id, descriptor]) => [
      id,
      {
        version: descriptor.version,
        protocolVersion: descriptor.protocolVersion,
        sourceHash: descriptor.sourceHash,
        sourceFiles: descriptor.sourceFiles
      }
    ])),
    pairs,
    seeds,
    durations,
    roster,
    decisionIntervalMs: Number(config.decisionIntervalMs || 1200),
    startingDistance: Number(config.startingDistance || 52),
    mirror: config.mirror !== false,
    collectDiagnostics: config.collectDiagnostics !== false,
    ...(decisionDiagnostics ? { decisionDiagnostics: true } : {}),
    ...(movementDiagnostics ? { movementDiagnostics: true } : {}),
    ...(synergyDiagnostics ? { synergyDiagnostics: true } : {}),
    ...(replayDiagnostics
      ? {
          replayDiagnostics: true,
          replaySnapshotIntervalSeconds: Number(
            config.replaySnapshotIntervalSeconds || 1
          )
        }
      : {})
  };
  const planHash = hashJson(identity);
  return {
    ...identity,
    format: "snowfield-experiment-plan-normalized-v1",
    planHash,
    concurrency,
    decisionDiagnostics,
    movementDiagnostics,
    synergyDiagnostics,
    replayDiagnostics,
    replaySnapshotIntervalSeconds: replayDiagnostics
      ? Number(config.replaySnapshotIntervalSeconds || 1)
      : null,
    strategies: Object.fromEntries(Object.entries(strategies).map(([id, descriptor]) => [
      id,
      {
        id: descriptor.id,
        name: descriptor.name,
        version: descriptor.version,
        protocolVersion: descriptor.protocolVersion,
        sourceHash: descriptor.sourceHash,
        sourceFiles: descriptor.sourceFiles,
        sourceFileHashes: descriptor.sourceFileHashes,
        capabilities: descriptor.capabilities
      }
    ]))
  };
}

export function createMatchSchedule(plan) {
  const matches = [];
  const seen = new Set();
  for (const [strategyA, strategyB] of plan.pairs) {
    for (const seed of plan.seeds) {
      for (const duration of plan.durations) {
        const sideAssignments = plan.mirror
          ? [
              { player: strategyA, enemy: strategyB },
              { player: strategyB, enemy: strategyA }
            ]
          : [{ player: strategyA, enemy: strategyB }];
        for (const sides of sideAssignments) {
          const identity = {
            planHash: plan.planHash,
            configVersion: plan.configVersion,
            engineRevision: plan.engineRevision,
            strategyA,
            strategyB,
            seed,
            duration,
            playerStrategy: sides.player,
            enemyStrategy: sides.enemy,
            decisionIntervalMs: plan.decisionIntervalMs,
            startingDistance: plan.startingDistance,
            roster: plan.roster,
            collectDiagnostics: plan.collectDiagnostics,
            ...(plan.decisionDiagnostics ? { decisionDiagnostics: true } : {}),
            ...(plan.movementDiagnostics ? { movementDiagnostics: true } : {}),
            ...(plan.synergyDiagnostics ? { synergyDiagnostics: true } : {}),
            ...(plan.replayDiagnostics
              ? {
                  replayDiagnostics: true,
                  replaySnapshotIntervalSeconds:
                    plan.replaySnapshotIntervalSeconds
                }
              : {})
          };
          const matchId = hashJson(identity).slice(0, 24);
          if (seen.has(matchId)) continue;
          seen.add(matchId);
          matches.push({
            matchId,
            experimentId: plan.experimentId,
            planHash: plan.planHash,
            configVersion: plan.configVersion,
            engineRevision: plan.engineRevision,
            seed,
            duration,
            strategyA,
            strategyB,
            sides,
            identity
          });
        }
      }
    }
  }
  return matches;
}

function totalDamage(diagnostics, side) {
  return diagnostics?.summary?.totalDamage?.[side] ?? null;
}

function aggregateDamage(diagnostics, side) {
  if (!diagnostics) return null;
  return Object.values(diagnostics.damageByType[side]).reduce(
    (result, bucket) => {
      result.attacks += bucket.attacks;
      result.hits += bucket.hits;
      result.blocked += bucket.blocked;
      result.damage += bucket.damage;
      result.meleeDamage += bucket.meleeDamage;
      result.chargeDamage += bucket.chargeDamage;
      result.rangedDamage += bucket.rangedDamage;
      return result;
    },
    {
      attacks: 0,
      hits: 0,
      blocked: 0,
      damage: 0,
      meleeDamage: 0,
      chargeDamage: 0,
      rangedDamage: 0
    }
  );
}

export function traceAttemptFile(outputDirectory, matchId, attempt) {
  return join(
    outputDirectory,
    "decision-traces",
    `${matchId}.attempt-${attempt}.partial.jsonl`
  );
}

export function movementTraceAttemptFile(outputDirectory, matchId, attempt) {
  return join(
    outputDirectory,
    "movement-traces",
    `${matchId}.attempt-${attempt}.partial.jsonl`
  );
}

export function synergyTraceAttemptFile(outputDirectory, matchId, attempt) {
  return join(
    outputDirectory,
    "synergy-traces",
    `${matchId}.attempt-${attempt}.partial.jsonl`
  );
}

export function replayTraceAttemptFile(outputDirectory, matchId, attempt) {
  return join(
    outputDirectory,
    "replay-traces",
    `${matchId}.attempt-${attempt}.partial.jsonl`
  );
}

export function executeHeadlessMatch(
  match,
  plan,
  strategyModules = BUILT_IN_STRATEGIES,
  execution = {}
) {
  const strategies = {
    player: strategyModules[match.sides.player],
    enemy: strategyModules[match.sides.enemy]
  };
  const metadata = {
    player: {
      agentId: match.sides.player,
      name: strategies.player.meta?.name || match.sides.player,
      version: strategies.player.meta?.version || "unknown",
      protocolVersion: Number(strategies.player.meta?.protocolVersion || 1),
      sourceHash: plan.strategies[match.sides.player]?.sourceHash || null
    },
    enemy: {
      agentId: match.sides.enemy,
      name: strategies.enemy.meta?.name || match.sides.enemy,
      version: strategies.enemy.meta?.version || "unknown",
      protocolVersion: Number(strategies.enemy.meta?.protocolVersion || 1),
      sourceHash: plan.strategies[match.sides.enemy]?.sourceHash || null
    }
  };
  const attemptTraceFile = execution.traceAttemptFile || null;
  const attemptMovementTraceFile = execution.movementTraceAttemptFile || null;
  const attemptSynergyTraceFile = execution.synergyTraceAttemptFile || null;
  const attemptReplayTraceFile = execution.replayTraceAttemptFile || null;
  const streamPaths = {
    ...(attemptTraceFile ? { decision: attemptTraceFile } : {}),
    ...(attemptMovementTraceFile ? { movement: attemptMovementTraceFile } : {}),
    ...(attemptSynergyTraceFile ? { synergy: attemptSynergyTraceFile } : {}),
    ...(attemptReplayTraceFile ? { replay: attemptReplayTraceFile } : {})
  };
  const writer = Object.keys(streamPaths).length > 0
    ? new MatchEventWriter({
        streams: streamPaths,
        aggregator: new DiagnosticEventAggregator(),
        resetFiles: true
      })
    : null;
  const eventSink = writer?.sink("decision") || null;
  const movementEventSink = writer?.sink("movement") || null;
  const synergyEventSink = writer?.sink("synergy") || null;
  const replayEventSink = writer?.sink("replay") || null;
  try {
    const result = runBattle({
      battleId: match.matchId,
      seed: match.seed,
      playerRoster: plan.roster,
      enemyRoster: plan.roster,
      maxDuration: match.duration,
      decisionIntervalMs: plan.decisionIntervalMs,
      startingDistance: plan.startingDistance,
      strategies,
      agentMetadata: metadata,
      cpu: false,
      collectDiagnostics: plan.collectDiagnostics,
      ...(plan.decisionDiagnostics
        ? {
            decisionDiagnostics: true,
            decisionTraceEventSink: eventSink
          }
        : {}),
      ...(plan.movementDiagnostics
        ? {
            movementDiagnostics: true,
            movementTraceEventSink: movementEventSink
          }
        : {}),
      ...(plan.synergyDiagnostics
        ? {
            synergyDiagnostics: true,
            synergyTraceEventSink: synergyEventSink
          }
        : {}),
      ...(plan.replayDiagnostics
        ? {
            replayDiagnostics: true,
            replaySnapshotIntervalSeconds:
              Number(plan.replaySnapshotIntervalSeconds || 1),
            replayTraceEventSink: replayEventSink
          }
        : {})
    });
    if (writer) {
      result.eventWriterMetrics = writer.finish();
      result.incrementalDiagnostics = result.eventWriterMetrics.aggregator;
      result.incrementalDiagnosticConsistency =
        compareIncrementalDiagnostics(result);
      if (!result.incrementalDiagnosticConsistency.ok) {
        const error = new Error(
          `incremental diagnostics mismatch: ${result.incrementalDiagnosticConsistency.differences.map((difference) => difference.field).join(", ")}`
        );
        error.code = "INCREMENTAL_DIAGNOSTICS_MISMATCH";
        throw error;
      }
    }
    return result;
  } catch (error) {
    if (writer) {
      error.eventWriterMetrics = writer.abort({ flush: true });
      error.incrementalDiagnostics = error.eventWriterMetrics.aggregator;
    }
    throw error;
  }
}

function normalizeMatchResult(match, plan, raw) {
  const diagnostics = raw.diagnostics || null;
  const winnerStrategy = raw.outcome === "player"
    ? match.sides.player
    : raw.outcome === "enemy"
      ? match.sides.enemy
      : null;
  const remainingHp = {
    player: Number(raw.finalUnits
      .filter((unit) => unit.side === "player" && !unit.dead)
      .reduce((sum, unit) => sum + unit.hp, 0)
      .toFixed(1)),
    enemy: Number(raw.finalUnits
      .filter((unit) => unit.side === "enemy" && !unit.dead)
      .reduce((sum, unit) => sum + unit.hp, 0)
      .toFixed(1))
  };
  return {
    version: MATCH_RESULT_VERSION,
    matchId: match.matchId,
    experimentId: plan.experimentId,
    configVersion: plan.configVersion,
    engineRevision: plan.engineRevision,
    planHash: plan.planHash,
    seed: match.seed,
    requestedDuration: match.duration,
    actualSimulationTime: raw.duration,
    actualSteps: raw.actualSteps ?? null,
    strategyA: {
      id: match.strategyA,
      version: plan.strategies[match.strategyA].version,
      protocolVersion: plan.strategies[match.strategyA].protocolVersion,
      sourceHash: plan.strategies[match.strategyA].sourceHash || null
    },
    strategyB: {
      id: match.strategyB,
      version: plan.strategies[match.strategyB].version,
      protocolVersion: plan.strategies[match.strategyB].protocolVersion,
      sourceHash: plan.strategies[match.strategyB].sourceHash || null
    },
    sides: { ...match.sides },
    outcome: raw.outcome,
    winnerStrategy,
    draw: raw.outcome === "draw",
    terminationReason: raw.terminationReason,
    outcomeBasis: raw.outcomeBasis,
    survivors: raw.survivors,
    remainingHp,
    damage: {
      player: totalDamage(diagnostics, "player"),
      enemy: totalDamage(diagnostics, "enemy")
    },
    damageTotals: {
      player: aggregateDamage(diagnostics, "player"),
      enemy: aggregateDamage(diagnostics, "enemy")
    },
    lossesByType: raw.lossesByType,
    ranged: diagnostics?.ranged || null,
    charge: diagnostics?.charge || null,
    movement: diagnostics?.movement || null,
    formationQuality: raw.formationQuality,
    commandCounts: {
      total: raw.commandLog.length,
      unitOrders: raw.commandLog.filter((command) =>
        ["unit_order", "squad_order"].includes(command.type)
      ).length,
      squadCommands: raw.commandLog.filter((command) =>
        ["squad_create", "squad_update", "squad_delete", "squad_order"]
          .includes(command.type)
      ).length
    },
    rejectedCommands: {
      player: raw.agents?.player?.rejectedCommands || 0,
      enemy: raw.agents?.enemy?.rejectedCommands || 0
    },
    decisions: {
      player: raw.agents?.player?.decisions || 0,
      enemy: raw.agents?.enemy?.decisions || 0
    },
    eventWriter: raw.eventWriterMetrics || null,
    incrementalDiagnostics: raw.incrementalDiagnostics || null,
    incrementalDiagnosticConsistency:
      raw.incrementalDiagnosticConsistency || null,
    diagnostics,
    extensionPoints: {
      decisionLog: null,
      movementTaskLog: null,
      synergyEvents: null,
      replay: null
    }
  };
}

function initialManifest(plan, matches) {
  const now = new Date().toISOString();
  return {
    version: "snowfield-experiment-manifest-v1",
    experimentId: plan.experimentId,
    planHash: plan.planHash,
    createdAt: now,
    updatedAt: now,
    status: "pending",
    totalMatches: matches.length,
    counts: {
      pending: matches.length,
      completed: 0,
      failed: 0,
      interrupted: 0
    },
    matches: Object.fromEntries(matches.map((match) => [
      match.matchId,
      {
        matchId: match.matchId,
        status: "pending",
        attempts: 0,
        startedAt: null,
        completedAt: null,
        runtimeMs: null,
        error: null,
        resultFile: null
      }
    ])),
    runStats: {
      completedAttempts: 0,
      totalRuntimeMs: 0,
      averageRuntimeMs: 0,
      slowestRuntimeMs: 0,
      peakRssBytes: process.memoryUsage().rss,
      memoryGrowthBytes: 0
    }
  };
}

function refreshManifestCounts(manifest) {
  const counts = {
    pending: 0,
    completed: 0,
    failed: 0,
    interrupted: 0
  };
  for (const entry of Object.values(manifest.matches)) {
    counts[entry.status] += 1;
  }
  manifest.counts = counts;
  manifest.updatedAt = new Date().toISOString();
  return manifest;
}

async function prepareWorkspace(plan, matches, outputDirectory) {
  await mkdir(join(outputDirectory, "results"), { recursive: true });
  await mkdir(join(outputDirectory, "failures"), { recursive: true });
  await mkdir(join(outputDirectory, "decision-traces"), { recursive: true });
  await mkdir(join(outputDirectory, "movement-traces"), { recursive: true });
  await mkdir(join(outputDirectory, "synergy-traces"), { recursive: true });
  await mkdir(join(outputDirectory, "replay-traces"), { recursive: true });
  await writeJsonAtomic(join(outputDirectory, "plan.json"), plan);
  await writeJsonAtomic(join(outputDirectory, "schedule.json"), {
    planHash: plan.planHash,
    totalMatches: matches.length,
    matches
  });
  const manifestPath = join(outputDirectory, "manifest.json");
  let manifest;
  try {
    manifest = await readJson(manifestPath);
    if (manifest.planHash !== plan.planHash) {
      throw new Error(
        "output directory contains a different experiment plan; choose a new directory"
      );
    }
    for (const entry of Object.values(manifest.matches)) {
      if (entry.status === "interrupted") entry.status = "pending";
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    manifest = initialManifest(plan, matches);
  }
  refreshManifestCounts(manifest);
  await writeJsonAtomic(manifestPath, manifest);
  return { manifestPath, manifest };
}

async function validateCompletedResult(path, matchId) {
  try {
    const result = await readJson(path);
    return result.version === MATCH_RESULT_VERSION && result.matchId === matchId
      ? result
      : null;
  } catch {
    return null;
  }
}

async function validateCompletedDecisionArtifacts(outputDirectory, result) {
  if (!result?.decisionDiagnostics?.enabled) return true;
  try {
    const trace = await readJson(join(
      outputDirectory,
      result.decisionDiagnostics.file
    ));
    const events = (await readFile(
      join(outputDirectory, result.decisionDiagnostics.eventsFile),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const integrity = validateDecisionTrace({ ...trace, events });
    return integrity.ok &&
      trace.matchId === result.matchId &&
      events.every((event) => event.matchId === result.matchId) &&
      integrity.decisionCount === result.decisionDiagnostics.decisionCount &&
      integrity.commandCount === result.decisionDiagnostics.commandCount &&
      integrity.eventCount === result.decisionDiagnostics.eventCount;
  } catch {
    return false;
  }
}

async function validateCompletedMovementArtifacts(outputDirectory, result) {
  if (!result?.movementDiagnostics?.enabled) return true;
  try {
    const tasks = await readJson(join(
      outputDirectory,
      result.movementDiagnostics.tasksFile
    ));
    const events = (await readFile(
      join(outputDirectory, result.movementDiagnostics.eventsFile),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const integrity = validateMovementTrace({ ...tasks, events });
    return integrity.ok &&
      tasks.matchId === result.matchId &&
      events.every((event) => event.matchId === result.matchId) &&
      integrity.taskCount === result.movementDiagnostics.taskCount &&
      integrity.squadTaskCount === result.movementDiagnostics.squadTaskCount &&
      integrity.eventCount === result.movementDiagnostics.eventCount;
  } catch {
    return false;
  }
}

async function validateCompletedSynergyArtifacts(outputDirectory, result) {
  if (!result?.synergyDiagnostics?.enabled) return true;
  try {
    const summary = await readJson(join(
      outputDirectory,
      result.synergyDiagnostics.summaryFile
    ));
    const events = (await readFile(
      join(outputDirectory, result.synergyDiagnostics.eventsFile),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const integrity = validateSynergyTrace({ ...summary, events });
    return integrity.ok &&
      summary.matchId === result.matchId &&
      events.every((event) => event.matchId === result.matchId) &&
      integrity.opportunityCount === result.synergyDiagnostics.opportunityCount &&
      integrity.interactionCount === result.synergyDiagnostics.interactionCount &&
      integrity.eventCount === result.synergyDiagnostics.eventCount;
  } catch {
    return false;
  }
}

async function validateCompletedReplayArtifacts(outputDirectory, result) {
  if (!result?.replayDiagnostics?.enabled) return true;
  try {
    const trace = await readJson(join(
      outputDirectory,
      result.replayDiagnostics.summaryFile
    ));
    const events = (await readFile(
      join(outputDirectory, result.replayDiagnostics.eventsFile),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const integrity = validateReplaySnapshotTrace({
      ...trace,
      events,
      snapshots: trace.snapshots
    });
    return integrity.ok &&
      trace.matchId === result.matchId &&
      integrity.snapshotCount === result.replayDiagnostics.snapshotCount &&
      integrity.eventCount === result.replayDiagnostics.eventCount;
  } catch {
    return false;
  }
}

async function moveIfPresent(source, destination) {
  try {
    await rename(source, destination);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function quarantineCompletedArtifacts(
  outputDirectory,
  result,
  matchId,
  attempt
) {
  const stamp = Date.now();
  const files = [
    join(outputDirectory, "results", `${matchId}.json`)
  ];
  if (result?.decisionDiagnostics?.enabled) {
    files.push(
      join(outputDirectory, result.decisionDiagnostics.file),
      join(outputDirectory, result.decisionDiagnostics.eventsFile)
    );
  }
  if (result?.movementDiagnostics?.enabled) {
    files.push(
      join(outputDirectory, result.movementDiagnostics.tasksFile),
      join(outputDirectory, result.movementDiagnostics.eventsFile)
    );
  }
  if (result?.synergyDiagnostics?.enabled) {
    files.push(
      join(outputDirectory, result.synergyDiagnostics.summaryFile),
      join(outputDirectory, result.synergyDiagnostics.eventsFile)
    );
  }
  if (result?.replayDiagnostics?.enabled) {
    files.push(
      join(outputDirectory, result.replayDiagnostics.summaryFile),
      join(outputDirectory, result.replayDiagnostics.eventsFile)
    );
  }
  for (const source of files) {
    await moveIfPresent(
      source,
      join(
        outputDirectory,
        "failures",
        `${matchId}-attempt-${attempt}-corrupt-${stamp}-${basename(source)}`
      )
    );
  }
}

async function quarantineOrphanTraceArtifacts(
  outputDirectory,
  matchId,
  attempt
) {
  const stamp = Date.now();
  const traceDirectory = join(outputDirectory, "decision-traces");
  const files = [
    traceAttemptFile(outputDirectory, matchId, attempt),
    join(traceDirectory, `${matchId}.decision-events.jsonl`),
    join(traceDirectory, `${matchId}.decisions.json`),
    movementTraceAttemptFile(outputDirectory, matchId, attempt),
    join(
      outputDirectory,
      "movement-traces",
      `${matchId}.movement-events.jsonl`
    ),
    join(
      outputDirectory,
      "movement-traces",
      `${matchId}.movement-tasks.json`
    ),
    synergyTraceAttemptFile(outputDirectory, matchId, attempt),
    join(
      outputDirectory,
      "synergy-traces",
      `${matchId}.synergy-events.jsonl`
    ),
    join(
      outputDirectory,
      "synergy-traces",
      `${matchId}.synergy-summary.json`
    ),
    replayTraceAttemptFile(outputDirectory, matchId, attempt),
    join(
      outputDirectory,
      "replay-traces",
      `${matchId}.replay-events.jsonl`
    ),
    join(
      outputDirectory,
      "replay-traces",
      `${matchId}.replay-summary.json`
    )
  ];
  for (const source of files) {
    await moveIfPresent(
      source,
      join(
        outputDirectory,
        "failures",
        `${matchId}-attempt-${attempt}-orphan-${stamp}-${basename(source)}`
      )
    );
  }
}

export async function runExperimentPlan({
  plan,
  outputDirectory,
  strategyModules = BUILT_IN_STRATEGIES,
  executeMatch = executeHeadlessMatch,
  maxMatches = Infinity,
  retryFailed = true,
  shouldStop = () => false,
  onMatchCompleted = null
}) {
  const absoluteOutput = resolve(outputDirectory);
  const schedule = createMatchSchedule(plan);
  const { manifestPath, manifest } = await prepareWorkspace(
    plan,
    schedule,
    absoluteOutput
  );
  const memoryAtStart = process.memoryUsage().rss;
  let attempted = 0;
  let stopped = false;
  for (const match of schedule) {
    if (attempted >= maxMatches || shouldStop()) {
      stopped = true;
      break;
    }
    const entry = manifest.matches[match.matchId];
    const resultPath = join(absoluteOutput, "results", `${match.matchId}.json`);
    if (entry.status === "completed") {
      const existingResult = await validateCompletedResult(resultPath, match.matchId);
      if (
        existingResult &&
        await validateCompletedDecisionArtifacts(absoluteOutput, existingResult) &&
        await validateCompletedMovementArtifacts(absoluteOutput, existingResult) &&
        await validateCompletedSynergyArtifacts(absoluteOutput, existingResult) &&
        await validateCompletedReplayArtifacts(absoluteOutput, existingResult)
      ) {
        continue;
      }
      await quarantineCompletedArtifacts(
        absoluteOutput,
        existingResult,
        match.matchId,
        entry.attempts
      );
    } else if (entry.status === "pending" || entry.status === "interrupted") {
      const existingResult = await validateCompletedResult(resultPath, match.matchId);
      if (
        existingResult &&
        await validateCompletedDecisionArtifacts(absoluteOutput, existingResult) &&
        await validateCompletedMovementArtifacts(absoluteOutput, existingResult) &&
        await validateCompletedSynergyArtifacts(absoluteOutput, existingResult) &&
        await validateCompletedReplayArtifacts(absoluteOutput, existingResult)
      ) {
        entry.status = "completed";
        entry.resultFile = `results/${match.matchId}.json`;
        entry.completedAt ||= existingResult.run?.completedAt || null;
        entry.runtimeMs ??= existingResult.run?.runtimeMs ?? null;
        refreshManifestCounts(manifest);
        await writeJsonAtomic(manifestPath, manifest);
        continue;
      }
      if (existingResult) {
        await quarantineCompletedArtifacts(
          absoluteOutput,
          existingResult,
          match.matchId,
          entry.attempts
        );
      }
    }
    if (entry.status === "failed" && !retryFailed) continue;
    if (entry.attempts > 0) {
      await quarantineOrphanTraceArtifacts(
        absoluteOutput,
        match.matchId,
        entry.attempts
      );
    }
    entry.status = "pending";
    refreshManifestCounts(manifest);
    await writeJsonAtomic(manifestPath, manifest);
    const startedAt = new Date().toISOString();
    const started = performance.now();
    entry.status = "pending";
    entry.attempts += 1;
    entry.startedAt = startedAt;
    entry.error = null;
    refreshManifestCounts(manifest);
    await writeJsonAtomic(manifestPath, manifest);
    const attemptTracePath = plan.decisionDiagnostics
      ? traceAttemptFile(absoluteOutput, match.matchId, entry.attempts)
      : null;
    const attemptMovementTracePath = plan.movementDiagnostics
      ? movementTraceAttemptFile(
          absoluteOutput,
          match.matchId,
          entry.attempts
        )
      : null;
    const attemptSynergyTracePath = plan.synergyDiagnostics
      ? synergyTraceAttemptFile(
          absoluteOutput,
          match.matchId,
          entry.attempts
        )
      : null;
    const attemptReplayTracePath = plan.replayDiagnostics
      ? replayTraceAttemptFile(
          absoluteOutput,
          match.matchId,
          entry.attempts
        )
      : null;
    let attemptTraceFiles = [
      ...(attemptTracePath ? [attemptTracePath] : []),
      ...(attemptMovementTracePath ? [attemptMovementTracePath] : []),
      ...(attemptSynergyTracePath ? [attemptSynergyTracePath] : []),
      ...(attemptReplayTracePath ? [attemptReplayTracePath] : [])
    ];
    try {
      const raw = await executeMatch(
        match,
        plan,
        strategyModules,
        {
          outputDirectory: absoluteOutput,
          traceAttemptFile: attemptTracePath,
          movementTraceAttemptFile: attemptMovementTracePath,
          synergyTraceAttemptFile: attemptSynergyTracePath,
          replayTraceAttemptFile: attemptReplayTracePath
        }
      );
      const runtimeMs = Number((performance.now() - started).toFixed(3));
      const normalized = normalizeMatchResult(match, plan, raw);
      if (plan.decisionDiagnostics) {
        if (!raw.decisionTrace) {
          throw new Error("decision diagnostics requested but trace is missing");
        }
        const integrity = validateDecisionTrace(raw.decisionTrace);
        if (!integrity.ok || raw.decisionTrace.matchId !== match.matchId) {
          const error = new Error(
            `invalid decision trace: ${integrity.errors.join("; ")}`
          );
          error.code = "INVALID_DECISION_TRACE";
          throw error;
        }
        const traceSummary = summarizeDecisionTrace(raw.decisionTrace);
        const eventPath = join(
          absoluteOutput,
          "decision-traces",
          `${match.matchId}.decision-events.jsonl`
        );
        let durableEvents = raw.decisionTrace.events;
        if (attemptTracePath) {
          durableEvents = (await readFile(attemptTracePath, "utf8"))
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => JSON.parse(line));
          const durableIntegrity = validateDecisionTrace({
            ...raw.decisionTrace,
            events: durableEvents
          });
          if (
            !durableIntegrity.ok ||
            durableIntegrity.eventCount !== integrity.eventCount
          ) {
            const error = new Error(
              `incomplete durable decision event log: ${durableIntegrity.errors.join("; ")}`
            );
            error.code = "INCOMPLETE_DECISION_EVENT_LOG";
            throw error;
          }
          await rename(attemptTracePath, eventPath);
        } else {
          const eventTemporary = `${eventPath}.tmp-${process.pid}-${Date.now()}`;
          await writeFile(
            eventTemporary,
            raw.decisionTrace.events.map((event) =>
              `${JSON.stringify(event)}\n`
            ).join(""),
            "utf8"
          );
          await rename(eventTemporary, eventPath);
        }
        attemptTraceFiles.push(eventPath);
        const decisionsPath = join(
          absoluteOutput,
          "decision-traces",
          `${match.matchId}.decisions.json`
        );
        await writeJsonAtomic(decisionsPath, {
          version: raw.decisionTrace.version,
          matchId: raw.decisionTrace.matchId,
          agentId: raw.decisionTrace.agentId,
          decisions: raw.decisionTrace.decisions,
          commands: raw.decisionTrace.commands,
          integrity: raw.decisionTrace.integrity,
          summary: traceSummary,
          finalResult: raw.decisionTrace.finalResult
        });
        attemptTraceFiles.push(decisionsPath);
        normalized.decisionDiagnostics = {
          enabled: true,
          file: `decision-traces/${match.matchId}.decisions.json`,
          eventsFile: `decision-traces/${match.matchId}.decision-events.jsonl`,
          decisionCount: traceSummary.decisionCount,
          eventCount: integrity.eventCount,
          commandCount: integrity.commandCount,
          integrity
        };
        normalized.extensionPoints.decisionLog =
          `decision-traces/${match.matchId}.decision-events.jsonl`;
      } else {
        normalized.decisionDiagnostics = { enabled: false };
      }
      if (plan.movementDiagnostics) {
        if (!raw.movementTrace) {
          throw new Error("movement diagnostics requested but trace is missing");
        }
        const movementIntegrity = validateMovementTrace(raw.movementTrace);
        if (
          !movementIntegrity.ok ||
          raw.movementTrace.matchId !== match.matchId
        ) {
          const error = new Error(
            `invalid movement trace: ${movementIntegrity.errors.join("; ")}`
          );
          error.code = "INVALID_MOVEMENT_TRACE";
          throw error;
        }
        const knownCommands = new Set(
          Object.keys(raw.decisionTrace?.commands || {})
        );
        const unknownCommand = Object.values(raw.movementTrace.tasks || {})
          .flatMap((task) => task.commandIds)
          .find((commandId) => !knownCommands.has(commandId));
        if (unknownCommand) {
          const error = new Error(
            `movement trace references unknown command ${unknownCommand}`
          );
          error.code = "MOVEMENT_COMMAND_LINK_INVALID";
          throw error;
        }
        const movementEventPath = join(
          absoluteOutput,
          "movement-traces",
          `${match.matchId}.movement-events.jsonl`
        );
        let durableMovementEvents = raw.movementTrace.events;
        if (attemptMovementTracePath) {
          durableMovementEvents = (await readFile(
            attemptMovementTracePath,
            "utf8"
          )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
          const durableIntegrity = validateMovementTrace({
            ...raw.movementTrace,
            events: durableMovementEvents
          });
          if (
            !durableIntegrity.ok ||
            durableIntegrity.eventCount !== movementIntegrity.eventCount
          ) {
            const error = new Error(
              `incomplete durable movement event log: ${durableIntegrity.errors.join("; ")}`
            );
            error.code = "INCOMPLETE_MOVEMENT_EVENT_LOG";
            throw error;
          }
          await rename(attemptMovementTracePath, movementEventPath);
        } else {
          const temporary = `${movementEventPath}.tmp-${process.pid}-${Date.now()}`;
          await writeFile(
            temporary,
            raw.movementTrace.events.map((event) =>
              `${JSON.stringify(event)}\n`
            ).join(""),
            "utf8"
          );
          await rename(temporary, movementEventPath);
        }
        attemptTraceFiles.push(movementEventPath);
        const movementTasksPath = join(
          absoluteOutput,
          "movement-traces",
          `${match.matchId}.movement-tasks.json`
        );
        const movementSummary = summarizeMovementTrace(raw.movementTrace);
        const taskMetadata = Object.fromEntries(
          Object.entries(raw.movementTrace.tasks).map(([taskId, task]) => {
            const { samples, ...metadata } = task;
            return [
              taskId,
              {
                ...metadata,
                sampleCount: samples.length,
                samplesFile: `movement-traces/${match.matchId}.movement-events.jsonl`
              }
            ];
          })
        );
        await writeJsonAtomic(movementTasksPath, {
          version: raw.movementTrace.version,
          matchId: raw.movementTrace.matchId,
          agentId: raw.movementTrace.agentId,
          controlledSide: raw.movementTrace.controlledSide,
          sampleInterval: raw.movementTrace.sampleInterval,
          tasks: taskMetadata,
          squadTasks: raw.movementTrace.squadTasks,
          unitTaskHistory: raw.movementTrace.unitTaskHistory,
          commandsToTasks: raw.movementTrace.commandsToTasks,
          summary: movementSummary,
          integrity: raw.movementTrace.integrity,
          finalResult: raw.movementTrace.finalResult
        });
        attemptTraceFiles.push(movementTasksPath);
        normalized.movementDiagnostics = {
          enabled: true,
          tasksFile: `movement-traces/${match.matchId}.movement-tasks.json`,
          eventsFile: `movement-traces/${match.matchId}.movement-events.jsonl`,
          taskCount: movementIntegrity.taskCount,
          squadTaskCount: movementIntegrity.squadTaskCount,
          eventCount: movementIntegrity.eventCount,
          arrivalRate: movementSummary.arrivalRate,
          diagnosisCounts: movementSummary.diagnosisCounts,
          integrity: movementIntegrity
        };
        normalized.extensionPoints.movementTaskLog =
          `movement-traces/${match.matchId}.movement-events.jsonl`;
        normalized.movementTaskSummary = movementSummary;
      } else {
        normalized.movementDiagnostics = { enabled: false };
      }
      if (plan.synergyDiagnostics) {
        if (!raw.synergyTrace) {
          throw new Error("synergy diagnostics requested but trace is missing");
        }
        const synergyIntegrity = validateSynergyTrace(raw.synergyTrace);
        if (!synergyIntegrity.ok || raw.synergyTrace.matchId !== match.matchId) {
          const error = new Error(
            `invalid synergy trace: ${synergyIntegrity.errors.join("; ")}`
          );
          error.code = "INVALID_SYNERGY_TRACE";
          throw error;
        }
        const knownCommands = new Set(
          Object.keys(raw.decisionTrace?.commands || {})
        );
        const knownMovementTasks = new Set(
          Object.keys(raw.movementTrace?.tasks || {})
        );
        const invalidReference = raw.synergyTrace.interactions
          .flatMap((interaction) => [
            ...interaction.evidence.commandIds
              .filter((commandId) => !knownCommands.has(commandId))
              .map((commandId) => `command:${commandId}`),
            ...interaction.evidence.movementTaskIds
              .filter((taskId) => !knownMovementTasks.has(taskId))
              .map((taskId) => `movement:${taskId}`)
          ])[0];
        if (invalidReference) {
          const error = new Error(
            `synergy trace references unknown evidence ${invalidReference}`
          );
          error.code = "SYNERGY_EVIDENCE_LINK_INVALID";
          throw error;
        }
        const synergyEventPath = join(
          absoluteOutput,
          "synergy-traces",
          `${match.matchId}.synergy-events.jsonl`
        );
        let durableSynergyEvents = raw.synergyTrace.events;
        if (attemptSynergyTracePath) {
          durableSynergyEvents = (await readFile(
            attemptSynergyTracePath,
            "utf8"
          )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
          const durableIntegrity = validateSynergyTrace({
            ...raw.synergyTrace,
            events: durableSynergyEvents
          });
          if (
            !durableIntegrity.ok ||
            durableIntegrity.eventCount !== synergyIntegrity.eventCount
          ) {
            const error = new Error(
              `incomplete durable synergy event log: ${durableIntegrity.errors.join("; ")}`
            );
            error.code = "INCOMPLETE_SYNERGY_EVENT_LOG";
            throw error;
          }
          await rename(attemptSynergyTracePath, synergyEventPath);
        } else {
          const temporary = `${synergyEventPath}.tmp-${process.pid}-${Date.now()}`;
          await writeFile(
            temporary,
            raw.synergyTrace.events.map((event) =>
              `${JSON.stringify(event)}\n`
            ).join(""),
            "utf8"
          );
          await rename(temporary, synergyEventPath);
        }
        attemptTraceFiles.push(synergyEventPath);
        const synergySummaryPath = join(
          absoluteOutput,
          "synergy-traces",
          `${match.matchId}.synergy-summary.json`
        );
        const synergySummary = summarizeSynergyTrace(raw.synergyTrace);
        await writeJsonAtomic(synergySummaryPath, {
          version: raw.synergyTrace.version,
          matchId: raw.synergyTrace.matchId,
          agentId: raw.synergyTrace.agentId,
          controlledSide: raw.synergyTrace.controlledSide,
          interactionWindowSeconds: raw.synergyTrace.interactionWindowSeconds,
          outcomeWindowSeconds: raw.synergyTrace.outcomeWindowSeconds,
          combatAttacks: raw.synergyTrace.combatAttacks,
          chargeStarts: raw.synergyTrace.chargeStarts,
          unitDeaths: raw.synergyTrace.unitDeaths,
          opportunities: raw.synergyTrace.opportunities,
          interactions: raw.synergyTrace.interactions,
          summary: synergySummary,
          integrity: raw.synergyTrace.integrity,
          finalResult: raw.synergyTrace.finalResult
        });
        attemptTraceFiles.push(synergySummaryPath);
        normalized.synergyDiagnostics = {
          enabled: true,
          summaryFile: `synergy-traces/${match.matchId}.synergy-summary.json`,
          eventsFile: `synergy-traces/${match.matchId}.synergy-events.jsonl`,
          opportunityCount: synergyIntegrity.opportunityCount,
          interactionCount: synergyIntegrity.interactionCount,
          combatAttackCount: synergyIntegrity.combatAttackCount,
          eventCount: synergyIntegrity.eventCount,
          effectiveOutcomeCount: synergySummary.effectiveOutcomeCount,
          byType: synergySummary.byType,
          integrity: synergyIntegrity
        };
        normalized.extensionPoints.synergyEvents =
          `synergy-traces/${match.matchId}.synergy-events.jsonl`;
      } else {
        normalized.synergyDiagnostics = { enabled: false };
      }
      if (plan.replayDiagnostics) {
        if (!raw.replaySnapshotTrace) {
          throw new Error("replay diagnostics requested but snapshots are missing");
        }
        const replayIntegrity = validateReplaySnapshotTrace(raw.replaySnapshotTrace);
        if (!replayIntegrity.ok || raw.replaySnapshotTrace.matchId !== match.matchId) {
          const error = new Error(
            `invalid replay snapshot trace: ${replayIntegrity.errors.join("; ")}`
          );
          error.code = "INVALID_REPLAY_SNAPSHOTS";
          throw error;
        }
        const replayEventPath = join(
          absoluteOutput,
          "replay-traces",
          `${match.matchId}.replay-events.jsonl`
        );
        let durableReplayEvents = raw.replaySnapshotTrace.events;
        if (attemptReplayTracePath) {
          durableReplayEvents = (await readFile(
            attemptReplayTracePath,
            "utf8"
          )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
          const durableIntegrity = validateReplaySnapshotTrace({
            ...raw.replaySnapshotTrace,
            events: durableReplayEvents
          });
          if (!durableIntegrity.ok || durableIntegrity.eventCount !== replayIntegrity.eventCount) {
            const error = new Error(
              `incomplete durable replay event log: ${durableIntegrity.errors.join("; ")}`
            );
            error.code = "INCOMPLETE_REPLAY_EVENT_LOG";
            throw error;
          }
          await rename(attemptReplayTracePath, replayEventPath);
        } else {
          const temporary = `${replayEventPath}.tmp-${process.pid}-${Date.now()}`;
          await writeFile(
            temporary,
            raw.replaySnapshotTrace.events.map((event) =>
              `${JSON.stringify(event)}\n`
            ).join(""),
            "utf8"
          );
          await rename(temporary, replayEventPath);
        }
        attemptTraceFiles.push(replayEventPath);
        const replaySummaryPath = join(
          absoluteOutput,
          "replay-traces",
          `${match.matchId}.replay-summary.json`
        );
        await writeJsonAtomic(replaySummaryPath, {
          version: raw.replaySnapshotTrace.version,
          matchId: raw.replaySnapshotTrace.matchId,
          snapshotIntervalSeconds:
            raw.replaySnapshotTrace.snapshotIntervalSeconds,
          snapshots: raw.replaySnapshotTrace.snapshots,
          summary: raw.replaySnapshotTrace.summary,
          integrity: raw.replaySnapshotTrace.integrity
        });
        attemptTraceFiles.push(replaySummaryPath);
        normalized.replayDiagnostics = {
          enabled: true,
          summaryFile: `replay-traces/${match.matchId}.replay-summary.json`,
          eventsFile: `replay-traces/${match.matchId}.replay-events.jsonl`,
          snapshotIntervalSeconds:
            raw.replaySnapshotTrace.snapshotIntervalSeconds,
          snapshotCount: replayIntegrity.snapshotCount,
          unitStateRecords: raw.replaySnapshotTrace.summary.unitStateRecords,
          eventCount: replayIntegrity.eventCount,
          integrity: replayIntegrity
        };
        normalized.extensionPoints.replay =
          `replay-traces/${match.matchId}.replay-events.jsonl`;
      } else {
        normalized.replayDiagnostics = { enabled: false };
      }
      const result = {
        ...normalized,
        run: {
          status: "completed",
          startedAt,
          completedAt: new Date().toISOString(),
          runtimeMs,
          collectDiagnostics: plan.collectDiagnostics,
          decisionDiagnostics: plan.decisionDiagnostics,
          movementDiagnostics: plan.movementDiagnostics,
          synergyDiagnostics: plan.synergyDiagnostics,
          replayDiagnostics: plan.replayDiagnostics
        }
      };
      await writeJsonAtomic(resultPath, result);
      entry.status = "completed";
      entry.completedAt = result.run.completedAt;
      entry.runtimeMs = runtimeMs;
      entry.error = null;
      entry.resultFile = `results/${match.matchId}.json`;
      manifest.runStats.completedAttempts += 1;
      manifest.runStats.totalRuntimeMs += runtimeMs;
      manifest.runStats.averageRuntimeMs = Number((
        manifest.runStats.totalRuntimeMs /
        manifest.runStats.completedAttempts
      ).toFixed(3));
      manifest.runStats.slowestRuntimeMs = Math.max(
        manifest.runStats.slowestRuntimeMs,
        runtimeMs
      );
      manifest.runStats.peakRssBytes = Math.max(
        manifest.runStats.peakRssBytes,
        process.memoryUsage().rss
      );
      manifest.runStats.memoryGrowthBytes =
        process.memoryUsage().rss - memoryAtStart;
      attempted += 1;
      refreshManifestCounts(manifest);
      await writeJsonAtomic(manifestPath, manifest);
      if (onMatchCompleted) {
        try {
          await onMatchCompleted({ match, entry, result, manifest });
        } catch (callbackError) {
          console.error(`onMatchCompleted callback failed: ${callbackError.message}`);
        }
      }
    } catch (error) {
      const runtimeMs = Number((performance.now() - started).toFixed(3));
      const failure = {
        version: "snowfield-match-failure-v1",
        matchId: match.matchId,
        experimentId: plan.experimentId,
        planHash: plan.planHash,
        attempt: entry.attempts,
        startedAt,
        failedAt: new Date().toISOString(),
        runtimeMs,
        code: error.code || "MATCH_EXECUTION_ERROR",
        message: error.message,
        stack: error.stack || null,
        eventWriter: error.eventWriterMetrics || null,
        incrementalDiagnostics: error.incrementalDiagnostics || null,
        match
      };
      const failureName =
        `${match.matchId}-attempt-${entry.attempts}-${Date.now()}.json`;
      await writeJsonAtomic(join(absoluteOutput, "failures", failureName), failure);
      await appendFile(
        join(absoluteOutput, "errors.jsonl"),
        `${JSON.stringify({
          matchId: match.matchId,
          attempt: entry.attempts,
          code: failure.code,
          message: failure.message,
          time: failure.failedAt
        })}\n`,
        "utf8"
      );
      for (const tracePath of attemptTraceFiles) {
        const traceName = `${match.matchId}-attempt-${entry.attempts}-${Date.now()}-${basename(tracePath)}`;
        try {
          await rename(tracePath, join(absoluteOutput, "failures", traceName));
        } catch (moveError) {
          if (moveError.code !== "ENOENT") throw moveError;
        }
      }
      entry.status = "failed";
      entry.completedAt = failure.failedAt;
      entry.runtimeMs = runtimeMs;
      entry.error = {
        code: failure.code,
        message: failure.message,
        file: `failures/${failureName}`
      };
      attempted += 1;
      refreshManifestCounts(manifest);
      await writeJsonAtomic(manifestPath, manifest);
    }
  }
  if (stopped && Object.values(manifest.matches).some((entry) =>
    entry.status === "pending"
  )) {
    manifest.status = "interrupted";
    for (const entry of Object.values(manifest.matches)) {
      if (entry.status === "pending") entry.status = "interrupted";
    }
  } else if (manifest.counts.failed > 0) {
    manifest.status = "completed_with_failures";
  } else {
    manifest.status = "completed";
  }
  refreshManifestCounts(manifest);
  await writeJsonAtomic(manifestPath, manifest);
  const summary = await generateExperimentSummary(absoluteOutput);
  return { outputDirectory: absoluteOutput, manifest, summary };
}

function rate(wins, matches) {
  return matches > 0 ? Number((wins / matches).toFixed(4)) : null;
}

function average(values) {
  const valid = values.filter(Number.isFinite);
  return valid.length
    ? Number((valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(3))
    : null;
}

function sumObjectCounters(target, source = {}) {
  for (const [key, value] of Object.entries(source)) {
    if (Number.isFinite(value)) target[key] = (target[key] || 0) + value;
  }
  return target;
}

function aggregateIncrementalDiagnostics(results) {
  const streams = {};
  const eventTypes = {};
  const decisions = {
    uniqueDecisions: 0,
    starts: 0,
    completes: 0,
    uniqueCommands: 0,
    commandGenerated: 0,
    commandAccepted: 0,
    commandRejected: 0,
    commandExecuting: 0,
    commandTerminalStates: {}
  };
  const movement = {
    totalMovementTasks: 0,
    created: 0,
    startedTasks: 0,
    observedTasks: 0,
    sampleEvents: 0,
    terminated: 0,
    terminalStates: {},
    diagnosisDispositions: {},
    evidenceFlags: {}
  };
  const synergy = {
    combatAttacks: 0,
    hits: 0,
    blocked: 0,
    damage: 0,
    chargeStarts: 0,
    unitDeaths: 0,
    opportunities: 0,
    interactions: 0,
    outcomes: 0,
    effectiveOutcomes: 0,
    interactionsByType: {}
  };
  let serializationMs = 0;
  let writeMs = 0;
  let bytesWritten = 0;
  let flushCount = 0;
  let openCount = 0;
  let closeCount = 0;
  let matched = 0;
  for (const result of results) {
    const incremental = result.incrementalDiagnostics;
    if (!incremental) continue;
    matched += 1;
    sumObjectCounters(streams, incremental.streamEventCounts);
    sumObjectCounters(eventTypes, incremental.eventTypeCounts);
    for (const key of Object.keys(decisions)) {
      const value = incremental.decisions?.[key];
      if (Number.isFinite(value)) decisions[key] += value;
    }
    sumObjectCounters(
      decisions.commandTerminalStates,
      incremental.decisions?.commandTerminalStates
    );
    for (const key of Object.keys(movement)) {
      const value = incremental.movement?.[key];
      if (Number.isFinite(value)) movement[key] += value;
    }
    sumObjectCounters(
      movement.terminalStates,
      incremental.movement?.terminalStates
    );
    sumObjectCounters(
      movement.diagnosisDispositions,
      incremental.movement?.diagnosisDispositions
    );
    sumObjectCounters(
      movement.evidenceFlags,
      incremental.movement?.evidenceFlags
    );
    for (const key of Object.keys(synergy)) {
      const value = incremental.synergy?.[key];
      if (Number.isFinite(value)) synergy[key] += value;
    }
    synergy.damage = Number(synergy.damage.toFixed(4));
    sumObjectCounters(
      synergy.interactionsByType,
      incremental.synergy?.interactionsByType
    );
    for (const stream of Object.values(result.eventWriter?.streams || {})) {
      serializationMs += stream.serializationMs || 0;
      writeMs += stream.writeMs || 0;
      bytesWritten += stream.bytesWritten || 0;
      flushCount += stream.flushCount || 0;
      openCount += stream.openCount || 0;
      closeCount += stream.closeCount || 0;
    }
  }
  return {
    version: "snowfield-incremental-summary-v1",
    aggregatedMatches: matched,
    streamEventCounts: { ...streams },
    eventTypeCounts: { ...eventTypes },
    totalEvents: Object.values(streams).reduce((sum, value) => sum + value, 0),
    decisions,
    movement,
    synergy,
    writer: {
      serializationMs: Number(serializationMs.toFixed(3)),
      writeMs: Number(writeMs.toFixed(3)),
      bytesWritten,
      flushCount,
      openCount,
      closeCount
    }
  };
}

export async function generateExperimentSummary(outputDirectory) {
  const absoluteOutput = resolve(outputDirectory);
  const plan = await readJson(join(absoluteOutput, "plan.json"));
  const manifest = await readJson(join(absoluteOutput, "manifest.json"));
  const completed = [];
  for (const entry of Object.values(manifest.matches)) {
    if (entry.status !== "completed" || !entry.resultFile) continue;
    try {
      const result = await readJson(join(absoluteOutput, entry.resultFile));
      if (result.version === MATCH_RESULT_VERSION) completed.push(result);
    } catch {
      // Leave manifest status visible; do not fabricate a match.
    }
  }
  const strategies = Object.keys(plan.strategies);
  const strategyStats = [];
  for (const strategyId of strategies) {
    for (const duration of plan.durations) {
      const records = completed.filter((result) =>
        result.requestedDuration === duration &&
        (result.sides.player === strategyId || result.sides.enemy === strategyId)
      );
      const wins = records.filter((result) =>
        result.winnerStrategy === strategyId
      ).length;
      const draws = records.filter((result) => result.draw).length;
      const eliminations = records.filter((result) =>
        result.terminationReason === "army_eliminated"
      ).length;
      const timeouts = records.filter((result) =>
        result.terminationReason === "time_limit"
      ).length;
      const opponents = {};
      for (const result of records) {
        const side = result.sides.player === strategyId ? "player" : "enemy";
        const other = side === "player" ? "enemy" : "player";
        const opponent = result.sides[other];
        opponents[opponent] ||= {
          matches: 0,
          wins: 0,
          draws: 0,
          losses: 0
        };
        opponents[opponent].matches += 1;
        if (result.winnerStrategy === strategyId) opponents[opponent].wins += 1;
        else if (result.draw) opponents[opponent].draws += 1;
        else opponents[opponent].losses += 1;
      }
      for (const opponent of Object.values(opponents)) {
        opponent.winRate = rate(opponent.wins, opponent.matches);
      }
      strategyStats.push({
        strategyId,
        duration,
        matches: records.length,
        wins,
        draws,
        losses: records.length - wins - draws,
        winRate: rate(wins, records.length),
        eliminations,
        eliminationRate: rate(eliminations, records.length),
        timeouts,
        timeoutRate: rate(timeouts, records.length),
        averageDamageExchangeRatio: average(records.map((result) => {
          const side = result.sides.player === strategyId ? "player" : "enemy";
          const other = side === "player" ? "enemy" : "player";
          const dealt = result.damage[side];
          const taken = result.damage[other];
          return Number.isFinite(dealt) && Number.isFinite(taken)
            ? dealt / Math.max(1, taken)
            : null;
        })),
        averageSurvivors: average(records.map((result) =>
          result.survivors[result.sides.player === strategyId ? "player" : "enemy"]
        )),
        bySide: Object.fromEntries(["player", "enemy"].map((side) => {
          const sideRecords = records.filter((result) => result.sides[side] === strategyId);
          const sideWins = sideRecords.filter((result) =>
            result.winnerStrategy === strategyId
          ).length;
          return [side, {
            matches: sideRecords.length,
            wins: sideWins,
            winRate: rate(sideWins, sideRecords.length)
          }];
        })),
        opponents
      });
    }
  }
  const summary = {
    version: "snowfield-experiment-summary-v1",
    generatedAt: new Date().toISOString(),
    experimentId: plan.experimentId,
    planHash: plan.planHash,
    note: "Engineering validation sample; do not treat small sample differences as a proven strategy ranking.",
    totalMatches: manifest.totalMatches,
    completed: manifest.counts.completed,
    failed: manifest.counts.failed,
    pending: manifest.counts.pending,
    interrupted: manifest.counts.interrupted,
    concurrency: plan.concurrency,
    runStats: manifest.runStats,
    decisionDiagnostics: {
      enabled: Boolean(plan.decisionDiagnostics),
      tracedMatches: completed.filter((result) =>
        result.decisionDiagnostics?.enabled
      ).length,
      decisions: completed.reduce((sum, result) =>
        sum + (result.decisionDiagnostics?.decisionCount || 0), 0
      ),
      commands: completed.reduce((sum, result) =>
        sum + (result.decisionDiagnostics?.commandCount || 0), 0
      ),
      events: completed.reduce((sum, result) =>
        sum + (result.decisionDiagnostics?.eventCount || 0), 0
      )
    },
    movementDiagnostics: {
      enabled: Boolean(plan.movementDiagnostics),
      tracedMatches: completed.filter((result) =>
        result.movementDiagnostics?.enabled
      ).length,
      tasks: completed.reduce((sum, result) =>
        sum + (result.movementDiagnostics?.taskCount || 0), 0
      ),
      squadTasks: completed.reduce((sum, result) =>
        sum + (result.movementDiagnostics?.squadTaskCount || 0), 0
      ),
      events: completed.reduce((sum, result) =>
        sum + (result.movementDiagnostics?.eventCount || 0), 0
      )
    },
    synergyDiagnostics: {
      enabled: Boolean(plan.synergyDiagnostics),
      tracedMatches: completed.filter((result) =>
        result.synergyDiagnostics?.enabled
      ).length,
      opportunities: completed.reduce((sum, result) =>
        sum + (result.synergyDiagnostics?.opportunityCount || 0), 0
      ),
      interactions: completed.reduce((sum, result) =>
        sum + (result.synergyDiagnostics?.interactionCount || 0), 0
      ),
      effectiveOutcomes: completed.reduce((sum, result) =>
        sum + (result.synergyDiagnostics?.effectiveOutcomeCount || 0), 0
      ),
      events: completed.reduce((sum, result) =>
        sum + (result.synergyDiagnostics?.eventCount || 0), 0
      )
    },
    incrementalDiagnostics: aggregateIncrementalDiagnostics(completed),
    replayDiagnostics: {
      enabled: Boolean(plan.replayDiagnostics),
      tracedMatches: completed.filter((result) =>
        result.replayDiagnostics?.enabled
      ).length,
      snapshots: completed.reduce((sum, result) =>
        sum + (result.replayDiagnostics?.snapshotCount || 0), 0
      ),
      unitStateRecords: completed.reduce((sum, result) =>
        sum + (result.replayDiagnostics?.unitStateRecords || 0), 0
      ),
      events: completed.reduce((sum, result) =>
        sum + (result.replayDiagnostics?.eventCount || 0), 0
      )
    },
    strategyStats
  };
  await writeJsonAtomic(join(absoluteOutput, "summary.json"), summary);
  await writeJsonAtomic(
    join(absoluteOutput, "incremental-summary.json"),
    summary.incrementalDiagnostics
  );
  const raw = {
    version: "snowfield-experiment-raw-v1",
    experimentId: plan.experimentId,
    planHash: plan.planHash,
    matches: completed
  };
  await writeJsonAtomic(join(absoluteOutput, "raw-results.json"), raw);
  const csvHeader = [
    "matchId", "experimentId", "configVersion", "engineRevision", "seed",
    "requestedDuration", "actualSimulationTime", "actualSteps", "strategyA",
    "strategyAVersion", "strategyB", "strategyBVersion", "playerStrategy",
    "enemyStrategy", "outcome", "winnerStrategy", "terminationReason",
    "outcomeBasis", "playerSurvivors", "enemySurvivors", "playerHp",
    "enemyHp", "playerDamage", "enemyDamage", "playerInvalidMovement",
    "enemyInvalidMovement", "runtimeMs"
  ];
  const csvRows = completed.map((result) => [
    result.matchId,
    result.experimentId,
    result.configVersion,
    result.engineRevision,
    result.seed,
    result.requestedDuration,
    result.actualSimulationTime,
    result.actualSteps,
    result.strategyA.id,
    result.strategyA.version,
    result.strategyB.id,
    result.strategyB.version,
    result.sides.player,
    result.sides.enemy,
    result.outcome,
    result.winnerStrategy,
    result.terminationReason,
    result.outcomeBasis,
    result.survivors.player,
    result.survivors.enemy,
    result.remainingHp.player,
    result.remainingHp.enemy,
    result.damage.player,
    result.damage.enemy,
    result.movement?.player?.total?.invalidRatio ?? "",
    result.movement?.enemy?.total?.invalidRatio ?? "",
    result.run.runtimeMs
  ]);
  await writeFile(
    join(absoluteOutput, "results.csv"),
    `${[csvHeader, ...csvRows].map((row) => row.join(",")).join("\n")}\n`,
    "utf8"
  );
  const markdown = [
    `# Experiment ${plan.experimentId}`,
    "",
    `Plan hash: \`${plan.planHash}\``,
    `Completed: ${summary.completed}/${summary.totalMatches}; failed: ${summary.failed}; pending: ${summary.pending}`,
    "",
    "| Strategy | Duration | Matches | Wins | Win rate | Elimination | Timeout | Damage ratio |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...strategyStats.map((entry) =>
      `| ${entry.strategyId} | ${entry.duration}s | ${entry.matches} | ${entry.wins} | ${entry.winRate ?? "n/a"} | ${entry.eliminationRate ?? "n/a"} | ${entry.timeoutRate ?? "n/a"} | ${entry.averageDamageExchangeRatio ?? "n/a"} |`
    ),
    "",
    "This is an engineering validation sample, not a strategy-strength conclusion."
  ].join("\n");
  await writeFile(join(absoluteOutput, "report.md"), `${markdown}\n`, "utf8");
  return summary;
}

export async function loadExperimentPlan(path) {
  return readJson(resolve(path));
}

export function safeExperimentDirectoryName(value) {
  return basename(String(value)).replace(/[^A-Za-z0-9_.-]+/g, "-");
}
