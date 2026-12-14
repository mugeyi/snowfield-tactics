// Tick-exact, per-match isolated evaluator for trusted synchronous strategies.
//
// This is the B-stage evaluator. It deliberately leaves the combat engine and
// the legacy frame-based harness untouched at the rule level. Each match gets
// its own loader-created VM/game environment and two freshly instantiated
// strategy modules (even when both sides use the same file).
//
// The legacy frame harness remains at sim/harness.mjs. It is intentionally
// not imported here.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { loadGame } from './loader.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(KIT_ROOT, '..');
const SELF_FILE = fileURLToPath(import.meta.url);
const GAME_FILE = path.join(HERE, 'game.js');
const LOADER_FILE = path.join(HERE, 'loader.mjs');

export const TICKS_PER_SECOND = 30;
export const FIXED_STEP_SECONDS = 1 / TICKS_PER_SECOND;
export const EVALUATOR_ID = 'snowfield-tick-exact';
export const EVALUATOR_VERSION = '1.2.0';
export const RESULT_SCHEMA_VERSION = 'snowfield-eval-result/1';
export const DRAW_HP_THRESHOLD = 80;
export const ENGINE_VERSION = 'd2.2';
export const RULES_VERSION = 'd2.2-m02';
export const RULES_BASELINE_TAG = 'stable-2026-12-15-d2.1';
export const RULES_BASELINE_COMMIT = '372464d44d79b10063b34bed84492c021f0d6bf1';
const LEGACY_RULES_BASELINE_COMMIT = 'bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8';
export const PROTOCOL_NAME = 'snowfield-agent';
export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze([1, 2]);
export const TYPE_ORDER = Object.freeze(['spear', 'sword', 'archer', 'lancer', 'horsearcher']);
export const ROSTER = Object.freeze({
  spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5,
});
export const FORMATIONS = Object.freeze({
  spear: 'line', sword: 'line', archer: 'line', lancer: 'wedge', horsearcher: 'loose',
});

// Historical identity of the pre-B frame harness. The source hashes are for
// the baseline commit's content (UTF-8, LF-normalized). The code is recoverable
// from the commit; the current harness/loader are still present unchanged.
export const LEGACY_FRAME_EVALUATOR = Object.freeze({
  id: 'legacy-frame-harness',
  version: 'baseline-bd1f259',
  baselineCommit: LEGACY_RULES_BASELINE_COMMIT,
  files: Object.freeze({
    'agent-kit/sim/harness.mjs': '8ac2d95f94c5e67daba68364cee79a49c7f80cc5070e80525c4468115874ec09',
    'agent-kit/sim/loader.mjs': 'f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112',
    'agent-kit/sim/game.js': '1becccfe2128bd43ced6a2a4301fdc59a2c9abe479e527c4017b264f26ab5f46',
  }),
});

const ALLOWED_FORMATIONS = new Set(['line', 'wedge', 'square', 'loose']);
const SIDE_NAMES = Object.freeze(['player', 'enemy']);
const ENGINE_KEY_PLAYER = 'eval-player';
const ENGINE_KEY_ENEMY = 'eval-enemy';

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}
function canonicalText(text) {
  return Buffer.from(String(text).replace(/\r\n/g, '\n'), 'utf8');
}
function sha256Text(text) {
  return sha256Buffer(canonicalText(text));
}
function fileText(file) {
  return fs.readFileSync(file, 'utf8');
}

const EVALUATOR_AND_ENGINE_IDENTITY = Object.freeze({
  evaluator: Object.freeze({
    id: EVALUATOR_ID,
    version: EVALUATOR_VERSION,
    source: 'agent-kit/sim/evaluator.mjs',
    sha256: sha256Text(fileText(SELF_FILE)),
  }),
  rules: Object.freeze({
    id: 'snowfield-tactics-headless',
    version: RULES_VERSION,
    engineVersion: ENGINE_VERSION,
    baselineTag: RULES_BASELINE_TAG,
    baselineCommit: RULES_BASELINE_COMMIT,
    engineSource: 'agent-kit/sim/game.js',
    engineSha256: sha256Text(fileText(GAME_FILE)),
    loaderSource: 'agent-kit/sim/loader.mjs',
    loaderSha256: sha256Text(fileText(LOADER_FILE)),
  }),
  protocol: Object.freeze({
    name: PROTOCOL_NAME,
    supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
  }),
});

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function clonePlain(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}
function roundMs(ms) {
  return Math.round(ms * 1000) / 1000;
}
function protocolVersionOf(meta) {
  return Number(meta && meta.protocolVersion) || 1;
}
function validateFormation(formation, type, sideLabel) {
  if (!ALLOWED_FORMATIONS.has(formation)) {
    throw new Error(`${sideLabel}.formations.${type} must be one of line/wedge/square/loose`);
  }
  return formation;
}
function normalizeRoster(input, label) {
  if (!isPlainObject(input)) throw new Error(`${label} must be an object`);
  const out = {};
  let total = 0;
  for (const type of TYPE_ORDER) {
    const count = input[type] === undefined ? 0 : input[type];
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`${label}.${type} must be a non-negative integer`);
    }
    out[type] = count;
    total += count;
  }
  if (total === 0) throw new Error(`${label} must contain at least one unit`);
  return out;
}
function normalizeFormations(input, label) {
  if (!isPlainObject(input)) throw new Error(`${label} must be an object`);
  const out = {};
  for (const type of TYPE_ORDER) {
    const value = input[type] === undefined ? FORMATIONS[type] : input[type];
    out[type] = validateFormation(value, type, label);
  }
  return out;
}
function identityPath(absolutePath) {
  const rel = path.relative(REPO_ROOT, absolutePath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join('/');
  }
  return absolutePath.split(path.sep).join('/');
}

function loadStrategyModule(file) {
  const absolute = path.resolve(file);
  const bytes = fs.readFileSync(absolute);
  const text = bytes.toString('utf8');
  if (/^\s*import\s/m.test(text)) {
    throw new Error(`${absolute}: strategy must be a single file with zero imports`);
  }
  let src = text.replace(/export\s+const\s+meta/, 'const meta')
    .replace(/export\s+let\s+meta/, 'let meta')
    .replace(/export\s+(async\s+)?function\s+decide/, '$1function decide')
    .replace(/export\s+const\s+decide/, 'const decide')
    .replace(/export\s+let\s+decide/, 'let decide')
    .replace(/export\s*\{[^}]*\};?/g, '');
  const factory = new Function(src + '\nreturn { meta, decide };');
  let mod;
  try {
    mod = factory();
  } catch (error) {
    throw new Error(`${absolute}: failed to load strategy: ${error && error.message || error}`);
  }
  if (!mod.meta || typeof mod.meta !== 'object' || typeof mod.decide !== 'function') {
    throw new Error(`${absolute}: strategy must export meta and a decide() function`);
  }
  const protocolVersion = protocolVersionOf(mod.meta);
  if (protocolVersion !== 1 && protocolVersion !== 2) {
    throw new Error(`${absolute}: meta.protocolVersion only supports 1 or 2, got ${mod.meta.protocolVersion}`);
  }
  return {
    absolutePath: absolute,
    file: path.basename(absolute),
    meta: mod.meta,
    decide: mod.decide,
    sha256: sha256Text(text),
    protocolVersion,
  };
}

function strategyIdentity(loaded) {
  return {
    path: identityPath(loaded.absolutePath),
    sha256: loaded.sha256,
    id: loaded.meta.id === undefined ? null : loaded.meta.id,
    name: loaded.meta.name === undefined ? null : loaded.meta.name,
    version: loaded.meta.version === undefined ? null : loaded.meta.version,
    protocolVersion: loaded.protocolVersion,
  };
}

function makeSynchronousEntry(loaded) {
  let asyncDetected = false;
  function decide(snapshot, context) {
    const decision = loaded.decide.call(this, snapshot, context);
    if (decision && typeof decision.then === 'function') {
      asyncDetected = true;
      // The official evaluator only supports synchronous decide(). Observe the
      // rejection so a rejected unsupported strategy cannot become an
      // unhandled process-level rejection.
      try { Promise.resolve(decision).catch(() => {}); } catch (_) {}
      throw new Error('UNSUPPORTED_ASYNC_DECISION: only synchronous decide() is supported');
    }
    return decision;
  }
  return {
    entry: {
      key: '', // filled by caller
      file: loaded.file,
      displayName: loaded.meta.name || loaded.file,
      meta: loaded.meta,
      custom: true,
      decide,
    },
    isAsyncDetected() { return asyncDetected; },
  };
}

function emptyRuntimeSummary() {
  return {
    decisions: 0, acceptedCommands: 0, commanderOrders: 0,
    rejectedBatches: 0, rejectedCommands: 0, errors: 0, lastError: null,
  };
}
function runtimeSummary(runtime) {
  if (!runtime) return emptyRuntimeSummary();
  return {
    decisions: runtime.decisions || 0,
    acceptedCommands: runtime.acceptedCommands || 0,
    commanderOrders: runtime.commanderOrders || 0,
    rejectedBatches: runtime.rejectedBatches || 0,
    rejectedCommands: runtime.rejectedCommands || 0,
    errors: runtime.errors || 0,
    lastError: runtime.lastError === undefined ? null : runtime.lastError,
  };
}

function finalStateOf(game) {
  const hpRaw = {}, hpDisplay = {}, survivors = {}, aliveByType = {}, commanders = {};
  for (const side of SIDE_NAMES) {
    const live = game.units.filter((u) => u.side === side && !u.dead && u.type !== 'commander');
    const byType = {};
    for (const type of TYPE_ORDER) byType[type] = live.filter((u) => u.type === type).length;
    aliveByType[side] = byType;
    survivors[side] = live.length;
    const raw = live.reduce((sum, u) => sum + u.hp, 0);
    hpRaw[side] = raw;
    hpDisplay[side] = Math.round(raw);
    const commander = game.commanders[side];
    commanders[side] = commander ? {
      dead: !!commander.dead,
      hpRaw: commander.hp,
      hpDisplay: Math.max(0, Math.round(commander.hp)),
    } : null;
  }
  return { phase: game.phase, hpRaw, hpDisplay, survivors, aliveByType, commanders };
}

function decideEvaluatorOutcome(game, finalState) {
  const playerCommander = game.commanders.player;
  const enemyCommander = game.commanders.enemy;
  const playerAlive = finalState.survivors.player;
  const enemyAlive = finalState.survivors.enemy;
  // D2.2 M-02: a simultaneous non-commander army wipe with both commanders
  // alive is an explicit draw, matching the engine's priority order. It must
  // not fall through to the HP branch (both raw HP sums are zero in that case).
  if (playerCommander.dead && enemyCommander.dead) {
    return { winner: 'draw', reason: 'both-commanders-dead' };
  }
  if (playerCommander.dead) {
    return { winner: 'enemy', reason: 'player-commander-dead' };
  }
  if (enemyCommander.dead) {
    return { winner: 'player', reason: 'enemy-commander-dead' };
  }
  if (enemyAlive === 0 && playerAlive === 0) {
    return { winner: 'draw', reason: 'both-armies-wiped' };
  }
  if (enemyAlive === 0 && playerAlive > 0) {
    return { winner: 'player', reason: 'enemy-army-wiped' };
  }
  if (playerAlive === 0 && enemyAlive > 0) {
    return { winner: 'enemy', reason: 'player-army-wiped' };
  }
  const diff = finalState.hpRaw.player - finalState.hpRaw.enemy;
  return {
    winner: Math.abs(diff) < DRAW_HP_THRESHOLD ? 'draw' : (diff > 0 ? 'player' : 'enemy'),
    reason: 'hp-threshold',
  };
}

function engineSideOfOutcome(outcome) {
  if (outcome === 'victory') return 'player';
  if (outcome === 'defeat') return 'enemy';
  if (outcome === 'draw') return 'draw';
  return null;
}
function engineResultOf(engineResult) {
  if (!engineResult) return null;
  return {
    outcome: engineResult.outcome,
    winner: engineSideOfOutcome(engineResult.outcome),
    reason: engineResult.reason,
    tick: engineResult.tick,
    elapsedSeconds: engineResult.elapsed,
  };
}

function stableNormalize(value) {
  if (Array.isArray(value)) return value.map(stableNormalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      out[key] = stableNormalize(value[key]);
    }
    return out;
  }
  return value;
}
export function canonicalJson(value) {
  return JSON.stringify(stableNormalize(value));
}
function digestOf(value) {
  return sha256Buffer(Buffer.from(canonicalJson(value), 'utf8'));
}

/**
 * Convert a seconds value to an integer tick count for a cutoff.
 * This is provided for CLI tools; the evaluator's own API consumes ticks.
 */
export function secondsToTicks(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('seconds must be a positive finite number');
  }
  const ticks = Math.round(seconds * TICKS_PER_SECOND);
  if (ticks < 1) throw new Error('seconds produce fewer than one tick');
  return ticks;
}

/**
 * Read just enough metadata to label a strategy in a CLI. The module is loaded
 * fresh here and not reused by any match.
 */
export function inspectStrategy(file) {
  const loaded = loadStrategyModule(file);
  return {
    identity: strategyIdentity(loaded),
    meta: clonePlain(loaded.meta),
  };
}

/**
 * Run one match in a fresh game/strategy environment.
 *
 * Required: playerFile, enemyFile. Mode defaults to 'cutoff'; cutoff requires
 * maxTicks, native requires safetyTicks. A synchronous strategy that returns a
 * Promise is marked unsupported and excluded from strength statistics.
 */
export function runMatch(options = {}) {
  if (!isPlainObject(options)) throw new Error('runMatch options must be an object');
  const {
    playerFile, enemyFile, seed = 1, mode = 'cutoff',
    maxTicks, safetyTicks, onTick, runMeta,
    roster, enemyRoster, formations, enemyFormations,
  } = options;
  if (typeof playerFile !== 'string' || !playerFile) throw new Error('playerFile is required');
  if (typeof enemyFile !== 'string' || !enemyFile) throw new Error('enemyFile is required');
  if (!Number.isFinite(seed)) throw new Error('seed must be a finite number');
  if (mode !== 'cutoff' && mode !== 'native') throw new Error('mode must be cutoff or native');
  if (mode === 'cutoff') {
    if (!Number.isInteger(maxTicks) || maxTicks < 1) {
      throw new Error('cutoff mode requires a positive integer maxTicks');
    }
    if (safetyTicks !== undefined) throw new Error('safetyTicks is only valid in native mode');
  } else {
    if (!Number.isInteger(safetyTicks) || safetyTicks < 1) {
      throw new Error('native mode requires a positive integer safetyTicks');
    }
    if (maxTicks !== undefined) throw new Error('maxTicks is only valid in cutoff mode');
  }
  if (onTick !== undefined && typeof onTick !== 'function') {
    throw new Error('onTick must be a function when provided');
  }
  if (runMeta !== undefined && !isPlainObject(runMeta)) throw new Error('runMeta must be an object');
  const normalizedRoster = normalizeRoster(roster === undefined ? ROSTER : roster, 'roster');
  const normalizedEnemyRoster = normalizeRoster(
    enemyRoster === undefined ? normalizedRoster : enemyRoster, 'enemyRoster');
  const normalizedFormations = normalizeFormations(
    formations === undefined ? FORMATIONS : formations, 'formations');
  const normalizedEnemyFormations = normalizeFormations(
    enemyFormations === undefined ? normalizedFormations : enemyFormations, 'enemyFormations');

  const startedAt = new Date().toISOString();
  const wallStart = performance.now();
  const tLoadStart = performance.now();
  const env = loadGame();
  const { api, game, sandbox } = env;
  const loadGameMs = performance.now() - tLoadStart;
  if (!api || !game || !sandbox) throw new Error('loadGame() did not return a complete environment');
  if (typeof api.stepSimulationTick !== 'function') {
    throw new Error('headless engine does not expose stepSimulationTick()');
  }

  const tStrategyStart = performance.now();
  const playerLoaded = loadStrategyModule(playerFile);
  const enemyLoaded = loadStrategyModule(enemyFile);
  const playerIdentity = strategyIdentity(playerLoaded);
  const enemyIdentity = strategyIdentity(enemyLoaded);
  const strategyLoadMs = performance.now() - tStrategyStart;

  const playerModule = makeSynchronousEntry(playerLoaded);
  const enemyModule = makeSynchronousEntry(enemyLoaded);
  playerModule.entry.key = ENGINE_KEY_PLAYER;
  enemyModule.entry.key = ENGINE_KEY_ENEMY;
  sandbox.SnowfieldStrategies.list.push(playerModule.entry, enemyModule.entry);

  const tSetupStart = performance.now();
  game.roster = normalizedRoster;
  game.enemyRoster = normalizedEnemyRoster;
  game.formations = normalizedFormations;
  game.enemyFormations = normalizedEnemyFormations;
  game.seed = seed;
  if (!api.setController('player', 'strategy:' + ENGINE_KEY_PLAYER) ||
      !api.setController('enemy', 'strategy:' + ENGINE_KEY_ENEMY)) {
    throw new Error('failed to bind evaluator strategies');
  }
  api.startBattle();
  if (game.phase !== 'battle') throw new Error('startBattle() did not enter battle phase');
  const battleSetupMs = performance.now() - tSetupStart;

  const tSimulationStart = performance.now();
  let terminationKind = null;
  let engineError = null;
  let iteration = 0;
  const maxSteps = mode === 'cutoff' ? maxTicks : safetyTicks;
  while (iteration < maxSteps) {
    try {
      api.stepSimulationTick(FIXED_STEP_SECONDS);
    } catch (error) {
      engineError = error;
      terminationKind = 'engine_error';
      break;
    }
    iteration++;
    if (onTick) onTick({ tick: iteration, game, api });
    if (playerModule.isAsyncDetected() || enemyModule.isAsyncDetected()) {
      terminationKind = 'unsupported_async';
      break;
    }
    if (game.phase !== 'battle') {
      terminationKind = 'engine';
      break;
    }
  }
  if (!terminationKind) terminationKind = mode === 'cutoff' ? 'cutoff' : 'safety_limit';
  const simulationMs = performance.now() - tSimulationStart;

  const tAssembleStart = performance.now();
  const actualTick = game.tick;
  if (terminationKind === 'engine' && !game.engineResult) {
    // The engine ended without exposing its raw outcome: treat it as an
    // abnormal, non-counted run rather than inventing a primary result.
    terminationKind = 'engine_error';
    engineError = new Error('engine ended without game.engineResult');
  }
  const completed = terminationKind === 'engine' || terminationKind === 'cutoff';
  const eligibleForStrength = completed;
  const engineEnded = terminationKind === 'engine';
  const asyncSides = SIDE_NAMES.filter((side) =>
    (side === 'player' ? playerModule : enemyModule).isAsyncDetected());

  let engineResult = null;
  let evaluatorResult = null;
  let outcome;
  let finalState = finalStateOf(game);
  if (completed) {
    if (engineEnded) engineResult = engineResultOf(game.engineResult);
    evaluatorResult = decideEvaluatorOutcome(game, finalState);
    const conflict = !!(engineResult && evaluatorResult && engineResult.winner !== evaluatorResult.winner);
    const specialCases = [];
    if (!game.commanders.player.dead && !game.commanders.enemy.dead &&
        finalState.survivors.player === 0 && finalState.survivors.enemy === 0) {
      specialCases.push('simultaneous-noncommander-army-wipe');
    }
    let primarySource = null;
    if (terminationKind === 'cutoff') primarySource = 'cutoff';
    else if (terminationKind === 'engine') primarySource = conflict ? 'evaluator' : 'engine';
    outcome = {
      winner: evaluatorResult.winner,
      endReason: evaluatorResult.reason,
      primarySource,
      conflict,
      specialCases,
    };
  } else {
    outcome = {
      winner: null,
      endReason: null,
      primarySource: null,
      conflict: false,
      specialCases: [],
    };
  }

  const hpRaw = finalState.hpRaw;
  const rawHpDiff = hpRaw.player - hpRaw.enemy;
  const hpDecision = {
    playerRaw: hpRaw.player,
    enemyRaw: hpRaw.enemy,
    diffRaw: rawHpDiff,
    threshold: DRAW_HP_THRESHOLD,
    rule: 'abs(playerRaw - enemyRaw) < 80',
    usedByEvaluator: !!(evaluatorResult && evaluatorResult.reason === 'hp-threshold'),
  };
  finalState = { ...finalState, hpDecision };

  // Preserve both the raw engine result and the independent evaluator result
  // even when the engine itself ended the match. Conflict is derived only by
  // comparing the winners, not forced to false; specialCases still records the
  // simultaneous-wipe battlefield state independently of adjudication.
  let terminationReason;
  if (terminationKind === 'engine') terminationReason = 'engine-ended';
  else if (terminationKind === 'cutoff') terminationReason = 'tick-cutoff';
  else if (terminationKind === 'safety_limit') terminationReason = 'safety-limit';
  else if (terminationKind === 'unsupported_async') terminationReason = 'unsupported-async-strategy';
  else terminationReason = 'engine-exception';

  const termination = {
    mode,
    source: terminationKind,
    reason: terminationReason,
    actualTick,
    elapsedSeconds: game.elapsed,
    engineEnded,
    completed,
    eligibleForStrength,
  };
  if (asyncSides.length) termination.asyncSides = asyncSides;
  if (engineError) termination.error = String(engineError && engineError.message || engineError);

  const protocol = {
    name: PROTOCOL_NAME,
    engineSupported: SUPPORTED_PROTOCOL_VERSIONS.slice(),
    player: playerIdentity.protocolVersion,
    enemy: enemyIdentity.protocolVersion,
  };
  const config = {
    seed,
    mode,
    cutoffTicks: mode === 'cutoff' ? maxTicks : null,
    safetyTicks: mode === 'native' ? safetyTicks : null,
    roster: { player: normalizedRoster, enemy: normalizedEnemyRoster },
    formations: { player: normalizedFormations, enemy: normalizedEnemyFormations },
    strategies: { player: playerIdentity, enemy: enemyIdentity },
  };

  const deterministic = {
    schemaVersion: RESULT_SCHEMA_VERSION,
    evaluator: EVALUATOR_AND_ENGINE_IDENTITY.evaluator,
    rules: EVALUATOR_AND_ENGINE_IDENTITY.rules,
    protocol,
    config,
    termination,
    engineResult,
    evaluatorResult,
    outcome,
    finalState,
    combatStats: clonePlain(game.combatStats),
    runtime: {
      player: runtimeSummary(game.agentRuntime.player),
      enemy: runtimeSummary(game.agentRuntime.enemy),
    },
  };
  const resultDigest = {
    algorithm: 'sha256',
    value: digestOf(deterministic),
  };
  const resultAssemblyMs = performance.now() - tAssembleStart;
  const finishedAt = new Date().toISOString();
  const wallDurationMs = performance.now() - wallStart;
  const meta = {
    startedAt,
    finishedAt,
    wallDurationMs: roundMs(wallDurationMs),
    timings: {
      loadGameMs: roundMs(loadGameMs),
      strategyLoadMs: roundMs(strategyLoadMs),
      battleSetupMs: roundMs(battleSetupMs),
      simulationMs: roundMs(simulationMs),
      resultAssemblyMs: roundMs(resultAssemblyMs),
    },
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
    },
    run: runMeta === undefined ? {} : clonePlain(runMeta),
  };
  return { ...deterministic, resultDigest, meta };
}

/**
 * Run a candidate against one opponent with red/blue sides swapped for every
 * seed. Each result is produced by a fresh runMatch() environment.
 */
export function runMirrored({ candidateFile, opponentFile, seeds, batchIndexStart = 0, ...options }) {
  if (typeof candidateFile !== 'string' || !candidateFile) throw new Error('candidateFile is required');
  if (typeof opponentFile !== 'string' || !opponentFile) throw new Error('opponentFile is required');
  if (!Array.isArray(seeds) || seeds.length === 0) throw new Error('seeds must be a non-empty array');
  const entries = [];
  let batchIndex = batchIndexStart;
  for (const seed of seeds) {
    for (const candidateSide of SIDE_NAMES) {
      const playerFile = candidateSide === 'player' ? candidateFile : opponentFile;
      const enemyFile = candidateSide === 'enemy' ? candidateFile : opponentFile;
      const result = runMatch({
        ...options,
        playerFile, enemyFile, seed,
        runMeta: {
          ...(options.runMeta || {}),
          candidateSide, batchIndex: batchIndex++,
        },
      });
      entries.push({ candidateFile, opponentFile, candidateSide, seed, result });
    }
  }
  return { entries, summary: summarizeMirrored(entries) };
}

/**
 * Aggregate only matches that ended normally (engine or explicit cutoff).
 * Safety-limit, unsupported-async and engine-error matches are excluded.
 */
export function summarizeMirrored(entries) {
  if (!Array.isArray(entries)) throw new Error('entries must be an array');
  const eligible = entries.filter((entry) => entry.result.termination.eligibleForStrength);
  const excluded = entries.filter((entry) => !entry.result.termination.eligibleForStrength);
  const n = entries.length;
  const w = eligible.filter((entry) => {
    const winner = entry.result.outcome.winner;
    return winner !== 'draw' && winner === entry.candidateSide;
  }).length;
  const d = eligible.filter((entry) => entry.result.outcome.winner === 'draw').length;
  const l = eligible.length - w - d;
  const sideOf = (entry) => entry.candidateSide;
  const foeOf = (entry) => entry.candidateSide === 'player' ? 'enemy' : 'player';
  const average = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const avgRounded = (values, digits = 2) => {
    const value = average(values);
    return value === null ? null : +value.toFixed(digits);
  };
  const eligibleCount = eligible.length;
  const rejected = eligible.reduce((sum, entry) => {
    const r = entry.result.runtime;
    return sum + (r.player.rejectedBatches || 0) + (r.enemy.rejectedBatches || 0);
  }, 0);
  const errors = eligible.reduce((sum, entry) => {
    const r = entry.result.runtime;
    return sum + (r.player.errors || 0) + (r.enemy.errors || 0);
  }, 0);
  const excludedBy = {};
  for (const entry of excluded) {
    const source = entry.result.termination.source;
    excludedBy[source] = (excludedBy[source] || 0) + 1;
  }
  const stat = (entry, side, key) => {
    const stats = entry.result.combatStats[side];
    return (stats && stats[key]) || 0;
  };
  const own = (entry) => sideOf(entry);
  const foe = (entry) => foeOf(entry);
  return {
    n,
    eligible: eligibleCount,
    excluded: n - eligibleCount,
    excludedBy,
    w, d, l,
    score: eligibleCount ? +((w + 0.5 * d) / eligibleCount).toFixed(3) : null,
    cmdrKills: eligible.filter((entry) =>
      entry.result.finalState.commanders[foe(entry)].dead).length,
    cmdrDeaths: eligible.filter((entry) =>
      entry.result.finalState.commanders[own(entry)].dead).length,
    avgDuration: avgRounded(eligible.map((entry) =>
      entry.result.termination.actualTick / TICKS_PER_SECOND), 2),
    avgHpDiff: avgRounded(eligible.map((entry) => {
      const ownHp = entry.result.finalState.hpRaw[own(entry)];
      const foeHp = entry.result.finalState.hpRaw[foe(entry)];
      return ownHp - foeHp;
    }), 2),
    avgSurvOwn: avgRounded(eligible.map((entry) =>
      entry.result.finalState.survivors[own(entry)]), 2),
    avgSurvFoe: avgRounded(eligible.map((entry) =>
      entry.result.finalState.survivors[foe(entry)]), 2),
    bracesOwn: avgRounded(eligible.map((entry) =>
      stat(entry, own(entry), 'braces')), 2),
    guardRedirectsOwn: avgRounded(eligible.map((entry) =>
      stat(entry, own(entry), 'guardRedirects')), 2),
    flankOwn: avgRounded(eligible.map((entry) =>
      stat(entry, own(entry), 'flankHits')), 2),
    blocksOwn: avgRounded(eligible.map((entry) =>
      stat(entry, own(entry), 'blocks')), 2),
    arrowHitOwn: (() => {
      const shots = eligible.reduce((sum, entry) => sum + stat(entry, own(entry), 'shots'), 0);
      const hits = eligible.reduce((sum, entry) => sum + stat(entry, own(entry), 'hits'), 0);
      return shots ? +(hits / shots).toFixed(3) : null;
    })(),
    rejected,
    errors,
  };
}
