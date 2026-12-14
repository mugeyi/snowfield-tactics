// Runs the separately-labelled TEMPORARY counterfactual copy on the three
// frozen tails plus the one normal-wipe control. These are not official
// samples and the copy is not a proposed/new competitor strategy.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const D1 = path.resolve(HERE, '..');
const REVIEW = path.resolve(D1, '..');
const REPO = path.join(REVIEW, 'repo');
const cfDir = path.join(D1, 'counterfactual');
const cfManifestPath = path.join(cfDir, 'counterfactual-manifest.json');
const cfManifest = JSON.parse(fs.readFileSync(cfManifestPath, 'utf8'));
const diagManifest = JSON.parse(fs.readFileSync(path.join(D1, 'diagnostic-manifest.json'), 'utf8'));
const diagIndex = JSON.parse(fs.readFileSync(path.join(D1, 'diagnostic-index.json'), 'utf8'));
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const copyPath = path.resolve(REVIEW, cfManifest.copy);
if (sha(fs.readFileSync(copyPath)) !== cfManifest.copySha256) throw new Error('counterfactual copy changed');
if (execFileSync('git', ['-C', REPO, 'status', '--porcelain']).toString().trim() !== '') throw new Error('repo not clean');
const origApexSha = sha(fs.readFileSync(path.join(REPO, 'agent-kit', 'strategies', 'chatgpt-apex-4.0.0.mjs')));
if (origApexSha !== cfManifest.originalApexSha256) throw new Error('original Apex changed');
const ev = await import(pathToFileURL(path.join(REPO, 'agent-kit', 'sim', 'evaluator.mjs')).href);
if (ev.EVALUATOR_ID !== 'snowfield-tick-exact' || ev.EVALUATOR_VERSION !== '1.0.0') throw new Error('evaluator identity changed');
const sideNames = ['player', 'enemy'];
function effectiveUnitOrder(game, u) {
  const orders = game.orders[u.side] || {};
  let global = null;
  for (const key of ['all', u.group, u.type].filter(Boolean)) {
    const c = orders[key];
    if (!c || typeof c.action !== 'string') continue;
    const v = Number(c.version);
    if (!Number.isFinite(v)) continue;
    if (!global || v > global.version) global = { ...c, version: v };
  }
  const ind = game.unitOrders[u.side].get(u.id) || null;
  if (game.manualControl[u.side].has(u.id) && ind) return ind;
  if (!ind) return global;
  if (!global) return ind;
  return ind.version > global.version ? ind : global;
}
function totalForDamage(game, side) {
  const live = game.units.filter((u) => u.side === side && u.type !== 'commander' && !u.dead);
  const c = game.commanders[side];
  return live.reduce((s, u) => s + u.hp, 0) + (c && !c.dead ? Math.max(0, c.hp) : 0);
}
const results = [];
for (const cf of cfManifest.cases) {
  const diag = diagManifest.cases.find((c) => c.diagnosticId === cf.fromDiagnostic);
  const original = diagIndex.cases.find((c) => c.diagnosticId === cf.fromDiagnostic);
  if (!diag || !original) throw new Error('missing source case');
  const apexSide = diag.candidateSide;
  const playerFile = apexSide === 'player' ? copyPath : path.join(REPO, diag.playerFile);
  const enemyFile = apexSide === 'enemy' ? copyPath : path.join(REPO, diag.enemyFile);
  let lastGame = null;
  let previous = null;
  let lastDamageTick = null;
  let firstAllApexChargeTick = null;
  let allApexChargeTicks = 0;
  let maxTickAllApexCharge = null;
  const onTick = (context) => {
    const game = context.game;
    lastGame = game;
    const tick = context.tick;
    const totals = { player: totalForDamage(game, 'player'), enemy: totalForDamage(game, 'enemy') };
    if (previous) {
      if (totalBefore(previous, totals) > 1e-9) lastDamageTick = tick;
    }
    previous = totals;
    const alive = game.units.filter((u) => u.side === apexSide && u.type !== 'commander' && !u.dead);
    const allCharge = alive.length > 0 && alive.every((u) => {
      const o = effectiveUnitOrder(game, u);
      return o && o.action === 'charge';
    });
    if (allCharge) {
      allApexChargeTicks++;
      if (firstAllApexChargeTick == null) firstAllApexChargeTick = tick;
      maxTickAllApexCharge = tick;
    }
  };
  const totalBefore = (a, b) => (a.player - b.player) + (a.enemy - b.enemy);
  const result = ev.runMatch({
    playerFile, enemyFile, seed: diag.seed, mode: diag.mode, safetyTicks: diag.safetyTicks,
    roster: diag.roster, enemyRoster: diag.enemyRoster,
    formations: diag.formations, enemyFormations: diag.enemyFormations,
    onTick,
    runMeta: { counterfactualId: cf.counterfactualId, originalCaseId: cf.originalCaseId, role: cf.role, experimentId: cfManifest.experimentId, note: cfManifest.status },
  });
  if (!lastGame) throw new Error('no onTick observed');
  fs.mkdirSync(path.join(cfDir, 'results'), { recursive: true });
  fs.writeFileSync(path.join(cfDir, 'results', `${cf.counterfactualId}.result.json`), JSON.stringify(result, null, 2) + '\n');
  const baseline = JSON.parse(fs.readFileSync(path.join(D1, 'reruns', `${cf.fromDiagnostic}.result.json`), 'utf8'));
  const nonIdentitySame = cf.role === 'control-normal-army-wipe'
    ? JSON.stringify({ outcome: result.outcome, termination: result.termination, finalState: result.finalState, combatStats: result.combatStats, engineResult: result.engineResult, evaluatorResult: result.evaluatorResult })
      === JSON.stringify({ outcome: baseline.outcome, termination: baseline.termination, finalState: baseline.finalState, combatStats: baseline.combatStats, engineResult: baseline.engineResult, evaluatorResult: baseline.evaluatorResult })
    : null;
  const record = {
    counterfactualId: cf.counterfactualId, originalCaseId: cf.originalCaseId, role: cf.role,
    fromDiagnostic: cf.fromDiagnostic,
    outcome: result.outcome, termination: result.termination,
    finalState: result.finalState, runtime: result.runtime,
    evaluator: result.evaluator, resultDigest: result.resultDigest,
    lastDamageTick, firstAllApexChargeTick, allApexChargeTicks, maxTickAllApexCharge,
    comparedToOriginalDiagnostic: cf.role === 'control-normal-army-wipe' ? {
      nonIdentityFieldsEqual: nonIdentitySame,
      originalOutcome: baseline.outcome, originalTermination: baseline.termination,
    } : null,
  };
  results.push(record);
  console.log(JSON.stringify({
    counterfactualId: cf.counterfactualId, originalCaseId: cf.originalCaseId, role: cf.role,
    source: result.termination.source, actualTick: result.termination.actualTick, durationSec: +((result.termination.actualTick - 1) / 30).toFixed(3),
    outcome: result.outcome.winner, endReason: result.outcome.endReason,
    lastDamageTick, firstAllApexChargeTick, allApexChargeTicks, maxTickAllApexCharge,
    nonIdentityFieldsEqual: nonIdentitySame,
  }));
}
fs.writeFileSync(path.join(cfDir, 'counterfactual-index.json'), JSON.stringify({
  checkedAt: new Date().toISOString(), copySha256: cfManifest.copySha256, status: cfManifest.status, results,
}, null, 2) + '\n');
