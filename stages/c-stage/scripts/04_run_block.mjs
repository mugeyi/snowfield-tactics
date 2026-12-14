// Execute one C block from the locked manifest. Results are written as full,
// untouched runMatch result objects, one per JSONL line. The only onTick use is
// a read-only diagnostic probe (assigning a reference and reading game state).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const REVIEW = path.resolve(STAGE, '..');
const REPO = path.join(REVIEW, 'repo');
const MANIFEST_FILE = path.join(STAGE, 'manifest', 'experiment-manifest.json');
const SHA_FILE = path.join(STAGE, 'manifest', 'experiment-manifest.sha256');
const RESULTS_DIR = path.join(STAGE, 'results');
const DIAG_DIR = path.join(STAGE, 'diagnostics');
const LOG_DIR = path.join(STAGE, 'logs');
const blockName = process.argv[2];
if (!blockName) throw new Error('usage: node 04_run_block.mjs C1|C2|C3');
if (!['C1', 'C2', 'C3'].includes(blockName)) throw new Error('unknown block');

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const manifestBytes = fs.readFileSync(MANIFEST_FILE);
const expectedManifestHash = fs.readFileSync(SHA_FILE, 'utf8').trim().split(/\s+/)[0];
if (sha256(manifestBytes) !== expectedManifestHash) throw new Error('experiment manifest SHA mismatch');
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const preflightFile = path.join(STAGE, manifest.preflight.file);
if (sha256(fs.readFileSync(preflightFile)) !== manifest.preflight.sha256) throw new Error('preflight file changed since manifest lock');
if (manifest.totalCases !== 80) throw new Error('manifest totalCases != 80');
const cases = manifest.cases.filter((c) => c.block === blockName);
if (cases.length !== manifest.counts[blockName]) throw new Error('manifest block count mismatch');
for (let i = 1; i < cases.length; i++) {
  if (cases[i].order <= cases[i - 1].order) throw new Error('case order not increasing');
}

// Re-check frozen inputs at the start of every block.
function git(args) { return execFileSync('git', ['-C', REPO, ...args]).toString('utf8').trim(); }
if (git(['branch', '--show-current']) !== manifest.frozenInputs.branch) throw new Error('branch changed');
if (git(['rev-parse', 'HEAD']) !== manifest.frozenInputs.head) throw new Error('HEAD changed');
if (git(['rev-parse', 'main']) !== manifest.frozenInputs.main) throw new Error('main changed');
if (git(['status', '--porcelain']) !== '') throw new Error('repo working tree is not clean');
function hashFile(file) {
  return sha256(Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'utf8'));
}
const frozen = manifest.frozenInputs;
const checkFileHash = (rel, expected) => {
  const actual = hashFile(path.join(REPO, rel));
  if (actual !== expected) throw new Error(`frozen file hash changed: ${rel}`);
};
checkFileHash(frozen.evaluator.path, frozen.evaluator.sha256CanonicalLf);
checkFileHash(frozen.rules.engine.path, frozen.rules.engine.sha256CanonicalLf);
checkFileHash(frozen.rules.loader.path, frozen.rules.loader.sha256CanonicalLf);
checkFileHash(frozen.strategies.apex.path, frozen.strategies.apex.sha256CanonicalLf);
checkFileHash(frozen.strategies.minimax.path, frozen.strategies.minimax.sha256CanonicalLf);
checkFileHash(frozen.strategies.muse071.path, frozen.strategies.muse071.sha256CanonicalLf);

const evaluatorModule = await import(pathToFileURL(path.join(REPO, frozen.evaluator.path)).href);
const { runMatch, EVALUATOR_ID, EVALUATOR_VERSION } = evaluatorModule;

const resultsFile = path.join(RESULTS_DIR, `${blockName}.jsonl`);
const finalTypesFile = path.join(DIAG_DIR, 'final-types.jsonl');
const timelineFile = path.join(DIAG_DIR, 'C2-timeline.jsonl');
const ledgerFile = path.join(LOG_DIR, `04-run-${blockName}-cases.jsonl`);
for (const file of [resultsFile, ...(blockName === 'C1' ? [finalTypesFile] : []), ...(blockName === 'C2' ? [timelineFile] : [])]) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) throw new Error('output already exists; refusing to overwrite: ' + file);
}
fs.mkdirSync(RESULTS_DIR, { recursive: true });
fs.mkdirSync(DIAG_DIR, { recursive: true });
fs.mkdirSync(LOG_DIR, { recursive: true });
for (const file of [resultsFile, ledgerFile, ...(blockName === 'C1' ? [finalTypesFile] : []), ...(blockName === 'C2' ? [timelineFile] : [])]) {
  fs.writeFileSync(file, '');
}

const TYPE_ORDER = manifest.frozenInputs.typeOrder;
const ROSTERS = manifest.frozenInputs.rosters;
const sideNames = ['player', 'enemy'];
function sumHp(live) { return live.reduce((sum, unit) => sum + unit.hp, 0); }
function zeroByType() { return Object.fromEntries(TYPE_ORDER.map((t) => [t, 0])); }

// Pure reads only. Never calls engine setters or writes game.
function compactSample(game) {
  const sample = {
    tick: game.tick,
    elapsedSeconds: game.elapsed,
    phase: game.phase,
    hpRaw: {},
    survivors: {},
    aliveByType: {},
    commanders: {},
    totalHpForDamageTracking: {},
    combatStats: {},
  };
  for (const side of sideNames) {
    const live = game.units.filter((u) => u.side === side && u.type !== 'commander' && !u.dead);
    sample.hpRaw[side] = sumHp(live);
    sample.survivors[side] = live.length;
    const byType = zeroByType();
    for (const u of live) byType[u.type] += 1;
    sample.aliveByType[side] = byType;
    const c = game.commanders[side];
    const commanderHpForDamageTracking = c.dead ? 0 : Math.max(0, c.hp);
    sample.commanders[side] = {
      dead: !!c.dead,
      hpRaw: c.hp,
      hpForDamageTracking: commanderHpForDamageTracking,
    };
    sample.totalHpForDamageTracking[side] = sample.hpRaw[side] + commanderHpForDamageTracking;
    sample.combatStats[side] = { ...game.combatStats[side] };
  }
  return sample;
}

function finalTypeProbe(game, rosterName) {
  const initial = ROSTERS[rosterName];
  const out = {
    tick: game.tick,
    elapsedSeconds: game.elapsed,
    phase: game.phase,
    rosterName,
    hpRaw: {},
    survivors: {},
    aliveByType: {},
    commanders: {},
    byType: {},
  };
  for (const side of sideNames) {
    const all = game.units.filter((u) => u.side === side && u.type !== 'commander');
    const live = all.filter((u) => !u.dead);
    out.hpRaw[side] = sumHp(live);
    out.survivors[side] = live.length;
    out.byType[side] = {};
    const byTypeCounts = zeroByType();
    for (const type of TYPE_ORDER) {
      const unitsOfType = all.filter((u) => u.type === type);
      const aliveOfType = unitsOfType.filter((u) => !u.dead);
      const hpRawAlive = sumHp(aliveOfType);
      byTypeCounts[type] = aliveOfType.length;
      out.byType[side][type] = {
        aliveCount: aliveOfType.length,
        totalUnits: unitsOfType.length,
        hpRawAlive,
        ammoRemainingAlive: aliveOfType.reduce((s, u) => s + (u.ammo || 0), 0),
        ammoRemainingAllUnits: unitsOfType.reduce((s, u) => s + (u.ammo || 0), 0),
        initialCount: initial.initialCountByType[type],
        initialHp: initial.initialHpByType[type],
        initialAmmo: initial.initialAmmoByType[type],
      };
    }
    out.aliveByType[side] = byTypeCounts;
    const c = game.commanders[side];
    out.commanders[side] = { dead: !!c.dead, hpRaw: c.hp };
  }
  return out;
}

function nearlyEqual(a, b, eps = 1e-7) { return Math.abs(a - b) <= eps; }
function compareFinalProbe(result, compact, finalTypes) {
  const issues = [];
  const f = result.finalState;
  for (const side of sideNames) {
    if (compact.tick !== result.termination.actualTick) issues.push(`probe tick ${compact.tick} != actualTick ${result.termination.actualTick}`);
    if (compact.phase !== f.phase) issues.push(`probe phase ${compact.phase} != finalState.phase ${f.phase}`);
    if (!nearlyEqual(compact.hpRaw[side], f.hpRaw[side])) issues.push(`probe hpRaw.${side} ${compact.hpRaw[side]} != finalState ${f.hpRaw[side]}`);
    if (compact.survivors[side] !== f.survivors[side]) issues.push(`probe survivors.${side} != finalState`);
    if (JSON.stringify(compact.aliveByType[side]) !== JSON.stringify(f.aliveByType[side])) issues.push(`probe aliveByType.${side} != finalState`);
    if (compact.commanders[side].dead !== f.commanders[side].dead) issues.push(`probe commander.dead.${side} != finalState`);
    if (!nearlyEqual(compact.commanders[side].hpRaw, f.commanders[side].hpRaw)) issues.push(`probe commander.hpRaw.${side} != finalState`);
    if (JSON.stringify(compact.hpRaw) !== JSON.stringify(finalTypes.hpRaw)) issues.push('compact hpRaw != final type probe hpRaw');
    if (JSON.stringify(compact.aliveByType) !== JSON.stringify(finalTypes.aliveByType)) issues.push('compact aliveByType != final type probe');
  }
  return issues;
}

function validateResult(result, c) {
  const issues = [];
  if (result.schemaVersion !== 'snowfield-eval-result/1') issues.push('schemaVersion mismatch');
  if (result.evaluator.id !== EVALUATOR_ID || result.evaluator.version !== EVALUATOR_VERSION) issues.push('evaluator id/version mismatch');
  if (result.evaluator.sha256 !== frozen.evaluator.sha256CanonicalLf) issues.push('evaluator hash mismatch');
  if (result.rules.engineSha256 !== frozen.rules.engine.sha256CanonicalLf) issues.push('engine hash mismatch');
  if (result.rules.loaderSha256 !== frozen.rules.loader.sha256CanonicalLf) issues.push('loader hash mismatch');
  if (result.rules.baselineCommit !== manifest.frozenInputs.main) issues.push('rules baseline commit mismatch');
  if (result.config.seed !== c.seed) issues.push('seed mismatch');
  if (result.config.mode !== c.mode) issues.push('mode mismatch');
  if (result.config.cutoffTicks !== c.maxTicks) issues.push('cutoffTicks mismatch');
  if (result.config.safetyTicks !== c.safetyTicks) issues.push('safetyTicks mismatch');
  for (const side of sideNames) {
    if (JSON.stringify(result.config.roster[side]) !== JSON.stringify(c[side === 'player' ? 'roster' : 'enemyRoster'])) issues.push(`roster.${side} mismatch`);
    if (JSON.stringify(result.config.formations[side]) !== JSON.stringify(c[side === 'player' ? 'formations' : 'enemyFormations'])) issues.push(`formations.${side} mismatch`);
  }
  const strategyForSide = (side) => result.config.strategies[side];
  const expectedForFile = (file) => {
    if (file === frozen.strategies.apex.path) return frozen.strategies.apex;
    if (file === frozen.strategies.minimax.path) return frozen.strategies.minimax;
    if (file === frozen.strategies.muse071.path) return frozen.strategies.muse071;
    throw new Error('unexpected file in case: ' + file);
  };
  for (const side of sideNames) {
    const exp = expectedForFile(side === 'player' ? c.playerFile : c.enemyFile);
    const got = strategyForSide(side);
    if (got.path !== exp.path || got.sha256 !== exp.sha256 || got.id !== exp.id || got.version !== exp.version || got.protocolVersion !== exp.protocolVersion) {
      issues.push(`strategy.${side} identity mismatch`);
    }
  }
  if (!result.termination.completed || !result.termination.eligibleForStrength) issues.push('termination not completed/eligible');
  if (c.block === 'C2') {
    if (result.termination.source !== 'engine') issues.push(`C2 did not end by engine: ${result.termination.source}`);
  } else if (!['engine', 'cutoff'].includes(result.termination.source)) {
    issues.push(`unexpected termination source ${result.termination.source}`);
  }
  if (result.runtime.player.errors || result.runtime.enemy.errors) issues.push('runtime errors nonzero');
  if (result.runtime.player.rejectedBatches || result.runtime.enemy.rejectedBatches) issues.push('rejectedBatches nonzero');
  return issues;
}

const blockCases = cases;
let anomaly = false;
for (const c of blockCases) {
  const started = Date.now();
  let lastGame = null;
  const timeline = [];
  const onTick = (context) => {
    lastGame = context.game;
    if (blockName === 'C2' && (context.tick % 30 === 0 || context.tick === 1800)) {
      timeline.push(compactSample(context.game));
    }
  };
  let result;
  let error = null;
  try {
    result = runMatch({
      playerFile: path.join(REPO, c.playerFile),
      enemyFile: path.join(REPO, c.enemyFile),
      seed: c.seed,
      mode: c.mode,
      ...(c.mode === 'cutoff' ? { maxTicks: c.maxTicks } : { safetyTicks: c.safetyTicks }),
      roster: c.roster,
      enemyRoster: c.enemyRoster,
      formations: c.formations,
      enemyFormations: c.enemyFormations,
      onTick,
      runMeta: {
        experimentId: manifest.experimentId,
        caseId: c.caseId,
        order: c.order,
        block: c.block,
        opponentKey: c.opponentKey,
        candidateSide: c.candidateSide,
        seed: c.seed,
        observer: 'read-only diagnostic probe (no game writes)',
      },
    });
  } catch (e) {
    error = e;
  }
  if (error) {
    const rec = { caseId: c.caseId, order: c.order, error: String(error && error.stack || error), at: new Date().toISOString() };
    fs.appendFileSync(ledgerFile, JSON.stringify(rec) + '\n');
    console.error(JSON.stringify(rec, null, 2));
    anomaly = true;
    break;
  }
  if (!lastGame) throw new Error('observability failed: no onTick call for ' + c.caseId);
  const finalCompact = compactSample(lastGame);
  const finalTypes = finalTypeProbe(lastGame, c.rosterName);
  if (blockName === 'C2') {
    if (!timeline.length || timeline[timeline.length - 1].tick !== finalCompact.tick) timeline.push(finalCompact);
  }
  const issues = [...validateResult(result, c), ...compareFinalProbe(result, finalCompact, finalTypes)];
  const conflict = !!(result.engineResult && result.evaluatorResult && result.engineResult.winner !== result.evaluatorResult.winner);
  const ledger = {
    caseId: c.caseId, order: c.order, block: c.block, opponentKey: c.opponentKey, seed: c.seed,
    candidateSide: c.candidateSide, mode: c.mode, actualTick: result.termination.actualTick,
    source: result.termination.source, winner: result.outcome.winner, endReason: result.outcome.endReason,
    conflict, eligibility: result.termination.eligibleForStrength,
    digest: result.resultDigest.value, runnerWallMs: Date.now() - started,
    probeIssues: issues,
  };
  fs.appendFileSync(resultsFile, JSON.stringify(result) + '\n');
  fs.appendFileSync(finalTypesFile, JSON.stringify({
    caseId: c.caseId, order: c.order, block: c.block, opponentKey: c.opponentKey,
    seed: c.seed, candidateSide: c.candidateSide, rosterName: c.rosterName,
    final: finalTypes,
  }) + '\n');
  if (blockName === 'C2') {
    fs.appendFileSync(timelineFile, JSON.stringify({
      caseId: c.caseId, order: c.order, opponentKey: c.opponentKey, seed: c.seed,
      candidateSide: c.candidateSide, sampleIntervalTicks: 30,
      samples: timeline,
    }) + '\n');
  }
  fs.appendFileSync(ledgerFile, JSON.stringify(ledger) + '\n');
  console.log(JSON.stringify({ ...ledger, runnerWallMs: undefined }));
  if (issues.length) {
    anomaly = true;
    console.error('VALIDATION ANOMALY for ' + c.caseId + ': ' + issues.join('; '));
    break;
  }
}

const summary = {
  block: blockName,
  plannedCases: cases.length,
  resultsLines: fs.readFileSync(resultsFile, 'utf8').split(/\r?\n/).filter(Boolean).length,
  timelineCases: blockName === 'C2' ? fs.readFileSync(timelineFile, 'utf8').split(/\r?\n/).filter(Boolean).length : null,
  finalTypeLines: fs.readFileSync(finalTypesFile, 'utf8').split(/\r?\n/).filter(Boolean).length,
  anomaly,
  manifestSha256: expectedManifestHash,
  completedAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(LOG_DIR, `04-run-${blockName}-summary.json`), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
if (anomaly || summary.resultsLines !== cases.length) process.exit(1);
