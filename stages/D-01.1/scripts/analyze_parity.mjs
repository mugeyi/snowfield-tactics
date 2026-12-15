// Compare the 18 isolated diagnostic runs against their 18 official controls.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { STAGE, REPO } from './build_instrumentation.mjs';
const ev = await import(pathToFileURL(path.join(REPO, 'agent-kit', 'sim', 'evaluator.mjs')).href);
const raw = path.join(STAGE, 'raw');
const config = JSON.parse(fs.readFileSync(path.join(raw, 'experiment-config.json'), 'utf8'));
const runResults = JSON.parse(fs.readFileSync(path.join(raw, 'run-results.json'), 'utf8'));
const round = (v) => Math.round(v * 1e6) / 1e6;
function shaText(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex'); }
function loadControl(id) { return JSON.parse(fs.readFileSync(path.join(raw, 'control', id + '.json'), 'utf8')); }
function loadDiag(id) { return JSON.parse(fs.readFileSync(path.join(raw, 'diagnostic', id + '.result.json'), 'utf8')); }
function diffPaths(a, b, prefix, out) {
  if (a === b) return;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) return;
    out.push({ path: prefix, diag: a, control: b }); return;
  }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push({ path: prefix, diag: a, control: b }); return; }
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
  for (const key of keys) diffPaths(a[key], b[key], prefix ? prefix + '.' + key : key, out);
}
const fields = ['config', 'protocol', 'termination', 'engineResult', 'evaluatorResult', 'outcome', 'finalState', 'combatStats', 'runtime'];
const fieldCounts = Object.fromEntries(fields.map((f) => [f, 0]));
const normalizedDigestCounts = { rawEqual: 0, normalizedEqual: 0 };
const comparisons = [];
let totalRejectedBatches = 0, totalRejectedCommands = 0, totalErrors = 0;
const perMatch = [];
for (const m of config.matchList) {
  const d = loadDiag(m.matchId), c = loadControl(m.matchId);
  const eq = {};
  for (const f of fields) { eq[f] = ev.canonicalJson(d[f]) === ev.canonicalJson(c[f]); if (eq[f]) fieldCounts[f]++; }
  const rawDigestEqual = d.resultDigest.value === c.resultDigest.value;
  if (rawDigestEqual) normalizedDigestCounts.rawEqual++;
  const normalized = JSON.parse(JSON.stringify(d));
  normalized.rules.engineSha256 = config.officialIdentity.engineCanonicalLfSha256;
  delete normalized.resultDigest;
  delete normalized.meta;
  const normalizedDigest = shaText(ev.canonicalJson(normalized));
  const normalizedEqual = normalizedDigest === c.resultDigest.value;
  if (normalizedEqual) normalizedDigestCounts.normalizedEqual++;
  const allDiff = [];
  diffPaths(d, c, '', allDiff);
  const expectedPaths = new Set(['resultDigest.value', 'rules.engineSha256']);
  for (const p of allDiff) {
    if (p.path === 'meta.startedAt' || p.path === 'meta.finishedAt' || p.path === 'meta.wallDurationMs') continue;
    if (p.path.startsWith('meta.timings.') || p.path.startsWith('meta.environment.') || p.path === 'meta.environment.pid') continue;
  }
  const deterministicDiff = allDiff.filter((p) => !["resultDigest.value", "rules.engineSha256"].includes(p.path) && !p.path.startsWith('meta.'));
  const runtime = { player: d.runtime.player, enemy: d.runtime.enemy };
  for (const side of ['player', 'enemy']) {
    totalRejectedBatches += runtime[side].rejectedBatches;
    totalRejectedCommands += runtime[side].rejectedCommands;
    totalErrors += runtime[side].errors;
  }
  const row = {
    matchId: m.matchId, pairId: m.pairId, seed: m.seed, orientation: m.orientation,
    playerKey: m.playerKey, enemyKey: m.enemyKey,
    diagnosticTermination: d.termination, controlTermination: c.termination,
    outcome: d.outcome,
    diagnosticDigest: d.resultDigest.value, controlDigest: c.resultDigest.value,
    diagnosticRulesEngineSha256: d.rules.engineSha256, controlRulesEngineSha256: c.rules.engineSha256,
    rawResultDigestEqual: rawDigestEqual,
    normalizedResultDigest: normalizedDigest, normalizedResultDigestEqual: normalizedEqual,
    fieldEquals: eq,
    deterministicDiffExcludingIdentityAndMeta: deterministicDiff,
    runtime: { player: d.runtime.player, enemy: d.runtime.enemy },
    tick: d.termination.actualTick, elapsedSeconds: round(d.termination.elapsedSeconds),
  };
  perMatch.push(row);
}
const trajectories = [];
for (const m of config.matchList) {
  const dn = path.join(raw, 'trajectory', m.matchId, 'diag.json.gz');
  const cn = path.join(raw, 'trajectory', m.matchId, 'control.json.gz');
  if (!fs.existsSync(dn) || !fs.existsSync(cn)) continue;
  const d = JSON.parse(zlib.gunzipSync(fs.readFileSync(dn)).toString());
  const c = JSON.parse(zlib.gunzipSync(fs.readFileSync(cn)).toString());
  const fixedEqual = ev.canonicalJson(d.fixedStates) === ev.canonicalJson(c.fixedStates);
  const ordersEqual = ev.canonicalJson(d.orderStateTrajectory) === ev.canonicalJson(c.orderStateTrajectory);
  const mismatches = [];
  for (let i = 0; i < Math.min(d.fixedStates.length, c.fixedStates.length); i++) {
    if (ev.canonicalJson(d.fixedStates[i]) !== ev.canonicalJson(c.fixedStates[i])) {
      const local = []; diffPaths(d.fixedStates[i], c.fixedStates[i], '', local); mismatches.push({ kind: 'fixed', index: i, diffs: local.slice(0, 12) });
    }
  }
  for (let i = 0; i < Math.min(d.orderStateTrajectory.length, c.orderStateTrajectory.length); i++) {
    if (ev.canonicalJson(d.orderStateTrajectory[i]) !== ev.canonicalJson(c.orderStateTrajectory[i])) {
      const local = []; diffPaths(d.orderStateTrajectory[i], c.orderStateTrajectory[i], '', local); mismatches.push({ kind: 'order', index: i, diffs: local.slice(0, 12) });
    }
  }
  trajectories.push({
    matchId: m.matchId, fixedStates: d.fixedStates.length, fixedTicks: d.fixedStates.map((x) => x.tick),
    orderStateTrajectoryRecords: d.orderStateTrajectory.length,
    fixedStatesEqual: fixedEqual, orderStateTrajectoryEqual: ordersEqual,
    fixedStatesSha256: shaText(ev.canonicalJson(d.fixedStates)), orderStateTrajectorySha256: shaText(ev.canonicalJson(d.orderStateTrajectory)),
    mismatchCount: mismatches.length, mismatches: mismatches.slice(0, 3),
  });
}
const summary = {
  schema: 'd011-behavior-parity/1',
  generatedAt: new Date().toISOString(),
  officialEvaluatorIdentity: config.officialIdentity,
  instrumentation: config.instrumentation,
  counts: {
    controlRuns: config.matchList.length, diagnosticRuns: config.matchList.length,
    pairedMatches: perMatch.length,
    controlValid: perMatch.filter((r) => r.controlTermination.source === 'engine' && r.controlTermination.completed && !r.controlTermination.engineError).length,
    diagnosticValid: perMatch.filter((r) => r.diagnosticTermination.source === 'engine' && r.diagnosticTermination.completed).length,
    rawResultDigestEqual: normalizedDigestCounts.rawEqual,
    normalizedResultDigestEqual: normalizedDigestCounts.normalizedEqual,
    fieldEqualCounts: fieldCounts,
    deterministicDiffExcludingIdentityAndMeta: perMatch.reduce((n, r) => n + r.deterministicDiffExcludingIdentityAndMeta.length, 0),
    rejectedBatches: totalRejectedBatches, rejectedCommands: totalRejectedCommands, runtimeErrors: totalErrors,
  },
  normalizedDigestRule: 'Take diagnostic deterministic result, replace ONLY rules.engineSha256 with official canonical-LF engine hash, hash with official canonicalJson; equals official control resultDigest iff only that declared identity digest differs.',
  perMatch,
  trajectories,
};
fs.mkdirSync(path.join(STAGE, 'analysis'), { recursive: true });
fs.writeFileSync(path.join(STAGE, 'analysis', 'behavior-parity.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary.counts, null, 2));
console.log(JSON.stringify({ trajectoryChecks: trajectories.map((t) => ({ match: t.matchId, fixed: t.fixedStates, fixedEqual: t.fixedStatesEqual, orderRecords: t.orderStateTrajectoryRecords, ordersEqual: t.orderStateTrajectoryEqual, mismatches: t.mismatchCount })) }, null, 2));
if (summary.counts.pairedMatches !== 18 || summary.counts.controlValid !== 18 || summary.counts.diagnosticValid !== 18 || summary.counts.normalizedResultDigestEqual !== 18 || summary.counts.deterministicDiffExcludingIdentityAndMeta !== 0) process.exitCode = 1;
if (trajectories.length < 2 || trajectories.some((t) => !t.fixedStatesEqual || !t.orderStateTrajectoryEqual)) process.exitCode = 1;
