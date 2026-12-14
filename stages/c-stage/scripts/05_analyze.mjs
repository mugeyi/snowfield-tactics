// C-stage summaries. Reads the complete 80 evaluator JSONL results and the
// separately captured read-only diagnostics. No engine or evaluator changes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const RESULTS = path.join(STAGE, 'results');
const DIAG = path.join(STAGE, 'diagnostics');
const OUT = path.join(STAGE, 'analysis');
fs.mkdirSync(OUT, { recursive: true });
const MANIFEST_FILE = path.join(STAGE, 'manifest', 'experiment-manifest.json');
const SHA_FILE = path.join(STAGE, 'manifest', 'experiment-manifest.sha256');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const manifestBytes = fs.readFileSync(MANIFEST_FILE);
if (sha256(manifestBytes) !== fs.readFileSync(SHA_FILE, 'utf8').trim().split(/\s+/)[0]) {
  throw new Error('experiment manifest SHA mismatch');
}
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const manifestByCaseId = new Map(manifest.cases.map((c) => [c.caseId, c]));
const BLOCKS = ['C1', 'C2', 'C3'];
const OPP_KEYS = manifest.experimentMatrix.opponents.map((o) => o.key);
const OPP_LABEL = Object.fromEntries(manifest.experimentMatrix.opponents.map((o) => [o.key, o.label]));
const TYPE_ORDER = manifest.frozenInputs.typeOrder;
const TYPE_LABEL = Object.fromEntries(TYPE_ORDER.map((t) => [t, manifest.frozenInputs.unitStats[t].label]));
const round = (value, digits = 4) => (value === null || value === undefined || !Number.isFinite(value)) ? null : Number(value.toFixed(digits));
const mean = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const sum = (values) => values.reduce((a, b) => a + b, 0);
const countBy = (values, fn) => {
  const out = {};
  for (const v of values) { const k = fn(v); out[k] = (out[k] || 0) + 1; }
  return out;
};
function readJsonl(file) {
  const text = fs.readFileSync(file, 'utf8').trim();
  if (!text) return [];
  return text.split(/\r?\n/).map((line, i) => {
    try { return JSON.parse(line); } catch (error) { throw new Error(`${path.basename(file)}:${i + 1}: ${error.message}`); }
  });
}
function toCsv(rows, columns) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  return [columns.join(','), ...rows.map((row) => columns.map((c) => esc(row[c])).join(','))].join('\n') + '\n';
}
function writeCsv(file, rows, columns) { fs.writeFileSync(file, toCsv(rows, columns)); }

// ---------------------------------------------------------------------------
// Load and verify the 80 raw result objects.
const results = {};
const rawByCase = new Map();
const validation = { manifestSha256: manifestBytes && sha256(manifestBytes), counts: {}, cases: {}, resultsFiles: {}, problems: [] };
for (const block of BLOCKS) {
  const file = path.join(RESULTS, `${block}.jsonl`);
  const rows = readJsonl(file);
  results[block] = rows;
  validation.resultsFiles[block] = { file: `results/${block}.jsonl`, sha256: sha256(fs.readFileSync(file)), bytes: fs.statSync(file).size, lines: rows.length };
  const expectedCases = manifest.cases.filter((c) => c.block === block);
  validation.counts[block] = { expected: expectedCases.length, actual: rows.length };
  if (rows.length !== expectedCases.length) validation.problems.push(`${block}: expected ${expectedCases.length} results, got ${rows.length}`);
  const seen = new Set();
  for (const r of rows) {
    const id = r.meta && r.meta.run && r.meta.run.caseId;
    const c = manifestByCaseId.get(id);
    if (!c || c.block !== block) { validation.problems.push(`${block}: unexpected caseId ${id}`); continue; }
    if (seen.has(id)) validation.problems.push(`${block}: duplicate caseId ${id}`);
    seen.add(id);
    rawByCase.set(id, r);
  }
  for (const c of expectedCases) if (!seen.has(c.caseId)) validation.problems.push(`${block}: missing case ${c.caseId}`);
  validation.cases[block] = rows.map((r) => r.meta.run.caseId);
}
// Ensure results order matches the locked manifest order.
for (const block of BLOCKS) {
  const expected = manifest.cases.filter((c) => c.block === block).map((c) => c.caseId);
  if (JSON.stringify(validation.cases[block]) !== JSON.stringify(expected)) validation.problems.push(`${block}: result order does not match manifest`);
}
const finalTypesRows = readJsonl(path.join(DIAG, 'final-types.jsonl'));
const finalTypesByCase = new Map(finalTypesRows.map((x) => [x.caseId, x]));
if (finalTypesRows.length !== 80 || finalTypesRows.some((x) => !manifestByCaseId.has(x.caseId))) validation.problems.push('final-types.jsonl count/ids mismatch');
const timelineRows = readJsonl(path.join(DIAG, 'C2-timeline.jsonl'));
const timelineByCase = new Map(timelineRows.map((x) => [x.caseId, x]));
if (timelineRows.length !== 20) validation.problems.push('C2 timeline count != 20');
for (const c of manifest.cases.filter((x) => x.block === 'C2')) if (!timelineByCase.has(c.caseId)) validation.problems.push('C2 timeline missing ' + c.caseId);

// ---------------------------------------------------------------------------
// Derived machine-readable per-match rows (the original results stay untouched).
function engineCauseFromReason(reason) {
  if (!reason) return null;
  if (reason.includes('主帅')) return 'commander';
  if (reason.includes('军阵已空') || reason.includes('士卒尽没')) return 'army-wipe';
  if (reason.includes('至暮') || reason.includes('先退') || reason.includes('伤亡过重')) return 'time-hp';
  return 'unknown';
}
function evaluatorCauseFromReason(reason) {
  if (!reason) return null;
  if (reason.includes('commander-dead')) return 'commander';
  if (reason.includes('army-wiped')) return 'army-wipe';
  if (reason === 'hp-threshold') return 'hp-threshold';
  return 'unknown';
}
function primaryCategory(r) {
  const reason = r.outcome.endReason;
  if (reason === 'hp-threshold') return r.termination.source === 'cutoff' ? 'cutoff-hp' : 'engine-time-hp';
  if (reason && reason.includes('commander-dead')) return 'commander';
  if (reason && reason.includes('army-wiped')) return 'army-wipe';
  return reason || 'none';
}
function derivedRow(c, r) {
  const apexSide = c.candidateSide;
  const oppSide = apexSide === 'player' ? 'enemy' : 'player';
  const initialHp = manifest.frozenInputs.rosters[c.rosterName].initialHp;
  const apexHpRaw = r.finalState.hpRaw[apexSide];
  const opponentHpRaw = r.finalState.hpRaw[oppSide];
  const winner = r.outcome.winner;
  const outcome = winner === 'draw' ? 'D' : winner === apexSide ? 'W' : 'L';
  return {
    block: c.block, order: c.order, caseId: c.caseId, pairingKey: c.pairingKey, opponentKey: c.opponentKey,
    seed: c.seed, candidateSide: apexSide, mode: c.mode, rosterName: c.rosterName, initialHp,
    actualTick: r.termination.actualTick, actualSeconds: round(r.termination.actualTick / 30, 4),
    terminationSource: r.termination.source, winner, outcome,
    primaryCategory: primaryCategory(r), endReason: r.outcome.endReason,
    conflict: r.outcome.conflict,
    engineOutcome: r.engineResult ? r.engineResult.outcome : null,
    engineWinner: r.engineResult ? r.engineResult.winner : null,
    engineCause: engineCauseFromReason(r.engineResult ? r.engineResult.reason : null),
    engineReason: r.engineResult ? r.engineResult.reason : null,
    evaluatorWinner: r.evaluatorResult ? r.evaluatorResult.winner : null,
    evaluatorCause: evaluatorCauseFromReason(r.evaluatorResult ? r.evaluatorResult.reason : null),
    evaluatorReason: r.evaluatorResult ? r.evaluatorResult.reason : null,
    apexSide, opponentSide: oppSide,
    apexHpRaw, opponentHpRaw,
    apexHpDisplay: r.finalState.hpDisplay[apexSide], opponentHpDisplay: r.finalState.hpDisplay[oppSide],
    apexRemainingFraction: round(apexHpRaw / initialHp, 6),
    opponentRemainingFraction: round(opponentHpRaw / initialHp, 6),
    standardizedAdvantage: round((apexHpRaw - opponentHpRaw) / initialHp, 6),
    rawHpMargin: round(apexHpRaw - opponentHpRaw, 4),
    apexSurvivors: r.finalState.survivors[apexSide], opponentSurvivors: r.finalState.survivors[oppSide],
    apexCommanderDead: r.finalState.commanders[apexSide].dead,
    opponentCommanderDead: r.finalState.commanders[oppSide].dead,
    apexDecisions: r.runtime[apexSide].decisions, opponentDecisions: r.runtime[oppSide].decisions,
    apexAcceptedCommands: r.runtime[apexSide].acceptedCommands, opponentAcceptedCommands: r.runtime[oppSide].acceptedCommands,
    apexCommanderOrders: r.runtime[apexSide].commanderOrders, opponentCommanderOrders: r.runtime[oppSide].commanderOrders,
    apexRejectedBatches: r.runtime[apexSide].rejectedBatches, opponentRejectedBatches: r.runtime[oppSide].rejectedBatches,
    apexErrors: r.runtime[apexSide].errors, opponentErrors: r.runtime[oppSide].errors,
    apexAliveByType: r.finalState.aliveByType[apexSide], opponentAliveByType: r.finalState.aliveByType[oppSide],
    apexCombatStats: r.combatStats[apexSide], opponentCombatStats: r.combatStats[oppSide],
    resultDigest: r.resultDigest.value, eligible: r.termination.eligibleForStrength,
  };
}
const derived = {};
const derivedByCase = new Map();
for (const block of BLOCKS) {
  derived[block] = results[block].map((r) => derivedRow(manifestByCaseId.get(r.meta.run.caseId), r));
  for (const row of derived[block]) derivedByCase.set(row.caseId, row);
}
const allDerived = BLOCKS.flatMap((b) => derived[b]);

// Validation of technical invariants (the runner already stops on anomalies).
const conflicts = allDerived.filter((row) => row.conflict).map((row) => ({ caseId: row.caseId, ...row }));
const excluded = allDerived.filter((row) => !row.eligible);
const rejectedTotal = sum(allDerived.map((row) => row.apexRejectedBatches + row.opponentRejectedBatches));
const errorTotal = sum(allDerived.map((row) => row.apexErrors + row.opponentErrors));
if (allDerived.length !== 80) validation.problems.push('derived total != 80');
if (excluded.length) validation.problems.push('excluded/ineligible matches: ' + excluded.length);
if (rejectedTotal) validation.problems.push('rejected batches total != 0: ' + rejectedTotal);
if (errorTotal) validation.problems.push('runtime errors total != 0: ' + errorTotal);
validation.rawResultLines = allDerived.length;
validation.excludedMatches = excluded.length;
validation.rejectedBatchesTotal = rejectedTotal;
validation.runtimeErrorsTotal = errorTotal;
validation.conflicts = conflicts.map((r) => ({ caseId: r.caseId, engineWinner: r.engineWinner, evaluatorWinner: r.evaluatorWinner }));
validation.valid = validation.problems.length === 0;
fs.writeFileSync(path.join(OUT, 'validation.json'), JSON.stringify(validation, null, 2) + '\n');

// ---------------------------------------------------------------------------
function summary(rows) {
  if (!rows.length) return { n: 0 };
  const n = rows.length;
  const w = rows.filter((r) => r.outcome === 'W').length;
  const d = rows.filter((r) => r.outcome === 'D').length;
  const l = rows.filter((r) => r.outcome === 'L').length;
  const advantages = rows.map((r) => r.standardizedAdvantage);
  const categories = countBy(rows, (r) => r.primaryCategory);
  const categoryShares = Object.fromEntries(Object.entries(categories).map(([k, v]) => [k, round(v / n, 4)]));
  const sources = countBy(rows, (r) => r.terminationSource);
  return {
    n, w, d, l, score: round((w + 0.5 * d) / n, 4),
    meanStandardizedAdvantage: round(mean(advantages), 4),
    medianStandardizedAdvantage: round(median(advantages), 4),
    minStandardizedAdvantage: round(Math.min(...advantages), 4),
    maxStandardizedAdvantage: round(Math.max(...advantages), 4),
    meanApexRemainingFraction: round(mean(rows.map((r) => r.apexRemainingFraction)), 4),
    meanOpponentRemainingFraction: round(mean(rows.map((r) => r.opponentRemainingFraction)), 4),
    meanRawHpMargin: round(mean(rows.map((r) => r.rawHpMargin)), 2),
    medianRawHpMargin: round(median(rows.map((r) => r.rawHpMargin)), 2),
    endCategoryCounts: categories,
    endCategoryShares: categoryShares,
    terminationSourceCounts: sources,
    conflictCount: rows.filter((r) => r.conflict).length,
    meanDurationSeconds: round(mean(rows.map((r) => r.actualSeconds)), 3),
    medianDurationSeconds: round(median(rows.map((r) => r.actualSeconds)), 3),
    minDurationSeconds: round(Math.min(...rows.map((r) => r.actualSeconds)), 3),
    maxDurationSeconds: round(Math.max(...rows.map((r) => r.actualSeconds)), 3),
  };
}
function blockSummary(rows) {
  const byOpponent = {}, byOpponentSide = {};
  for (const opp of OPP_KEYS) {
    const oppRows = rows.filter((r) => r.opponentKey === opp);
    byOpponent[opp] = summary(oppRows);
    byOpponentSide[opp] = {
      player: summary(oppRows.filter((r) => r.candidateSide === 'player')),
      enemy: summary(oppRows.filter((r) => r.candidateSide === 'enemy')),
    };
  }
  return {
    overall: summary(rows),
    bySide: {
      player: summary(rows.filter((r) => r.candidateSide === 'player')),
      enemy: summary(rows.filter((r) => r.candidateSide === 'enemy')),
    },
    byOpponent, byOpponentSide,
  };
}
const summaries = {};
for (const block of BLOCKS) summaries[block] = blockSummary(derived[block]);
const c1First5 = derived.C1.filter((r) => r.seed <= 992104);
summaries.C1.firstFiveSeeds = blockSummary(c1First5);

// CSV of the 80 derived rows (scalar fields plus JSON-encoded arrays).
const derivedColumns = [
  'block', 'order', 'caseId', 'opponentKey', 'seed', 'candidateSide', 'mode', 'rosterName', 'initialHp',
  'actualTick', 'actualSeconds', 'terminationSource', 'outcome', 'winner', 'primaryCategory', 'endReason', 'conflict',
  'engineOutcome', 'engineWinner', 'engineCause', 'engineReason', 'evaluatorWinner', 'evaluatorCause', 'evaluatorReason',
  'apexHpRaw', 'opponentHpRaw', 'apexHpDisplay', 'opponentHpDisplay', 'apexRemainingFraction', 'opponentRemainingFraction',
  'standardizedAdvantage', 'rawHpMargin', 'apexSurvivors', 'opponentSurvivors', 'apexCommanderDead', 'opponentCommanderDead',
  'apexDecisions', 'opponentDecisions', 'apexAcceptedCommands', 'opponentAcceptedCommands', 'apexCommanderOrders',
  'opponentCommanderOrders', 'apexRejectedBatches', 'opponentRejectedBatches', 'apexErrors', 'opponentErrors',
  'apexAliveByType', 'opponentAliveByType', 'resultDigest',
];
writeCsv(path.join(OUT, 'C1-derived.csv'), derived.C1, derivedColumns);
writeCsv(path.join(OUT, 'C2-derived.csv'), derived.C2, derivedColumns);
writeCsv(path.join(OUT, 'C3-derived.csv'), derived.C3, derivedColumns);
writeCsv(path.join(OUT, 'C1-first5-derived.csv'), c1First5, derivedColumns);
fs.writeFileSync(path.join(OUT, 'derived-80.jsonl'), allDerived.map((r) => JSON.stringify(r)).join('\n') + '\n');

// ---------------------------------------------------------------------------
// C2 timeline screen (read-only diagnostics). Prefix C2 records are not
// independent of C1; they are used only for the paired after-60 analysis.
function totalHpForDamage(sample) {
  return sample.totalHpForDamageTracking.player + sample.totalHpForDamageTracking.enemy;
}
function statDelta(before, after) {
  let total = 0; const fields = {};
  for (const side of ['player', 'enemy']) {
    for (const [key, value] of Object.entries(after.combatStats[side])) {
      const beforeValue = before.combatStats[side][key] || 0;
      const diff = value - beforeValue;
      if (diff) { total += Math.abs(diff); fields[`${side}.${key}`] = diff; }
    }
  }
  return { totalAbsChange: total, fields };
}
const timelineAnalysis = {};
for (const row of derived.C2) {
  const timeline = timelineByCase.get(row.caseId);
  const raw = rawByCase.get(row.caseId);
  const samples = timeline.samples;
  const issues = [];
  for (let i = 1; i < samples.length; i++) if (!(samples[i].tick > samples[i - 1].tick)) issues.push('timeline ticks not increasing');
  const lastSample = samples[samples.length - 1];
  if (lastSample.tick !== row.actualTick) issues.push('timeline last tick != actualTick');
  const at1800 = samples.find((s) => s.tick === 1800) || null;
  const continuedBeyond60 = row.actualTick > 1800;
  let advantageAt60 = null, advantageDeltaAfter60 = null, after60Consistency = null;
  if (continuedBeyond60) {
    if (!at1800) issues.push('missing tick-1800 sample although final > 1800');
    else {
      if (at1800.phase !== 'battle') issues.push('tick-1800 phase != battle for a continuing match');
      advantageAt60 = round((at1800.hpRaw[row.apexSide] - at1800.hpRaw[row.opponentSide]) / row.initialHp, 6);
      advantageDeltaAfter60 = round(row.standardizedAdvantage - advantageAt60, 6);
      const c1 = derived.C1.find((x) => x.pairingKey === row.pairingKey);
      const c1raw = rawByCase.get(c1.caseId);
      const sameHp = c1raw.finalState.hpRaw.player === at1800.hpRaw.player && c1raw.finalState.hpRaw.enemy === at1800.hpRaw.enemy;
      const sameSurv = JSON.stringify(c1raw.finalState.survivors) === JSON.stringify(at1800.survivors);
      const sameTypes = JSON.stringify(c1raw.finalState.aliveByType) === JSON.stringify(at1800.aliveByType);
      const sameCommander = c1raw.finalState.commanders.player.dead === at1800.commanders.player.dead && c1raw.finalState.commanders.enemy.dead === at1800.commanders.enemy.dead;
      const sameStats = JSON.stringify(c1raw.combatStats) === JSON.stringify(at1800.combatStats);
      after60Consistency = { c1CaseId: c1.caseId, sameHp, sameSurvivors: sameSurv, sameAliveByType: sameTypes, sameCommanderDead: sameCommander, sameCombatStats: sameStats };
      if (!sameHp || !sameSurv || !sameTypes || !sameCommander || !sameStats) issues.push('C1 cutoff state != C2 tick-1800 read-only state');
    }
  }
  let stall = null;
  if (continuedBeyond60) {
    const subset = samples.filter((s) => s.tick >= 1800);
    if (!subset.length || subset[0].tick !== 1800 || subset[subset.length - 1].tick !== row.actualTick) {
      issues.push('after-60 subset endpoints wrong');
    }
    const intervals = [];
    let increases = 0;
    for (let i = 1; i < subset.length; i++) {
      const prev = subset[i - 1], cur = subset[i];
      const deltaTotal = totalHpForDamage(cur) - totalHpForDamage(prev);
      if (deltaTotal > 1e-6) increases++;
      intervals.push({
        fromTick: prev.tick, toTick: cur.tick, seconds: round((cur.tick - prev.tick) / 30, 6),
        hasEffectiveDamage: deltaTotal < -1e-6, totalDelta: round(deltaTotal, 6),
      });
    }
    let runSeconds = 0, runStart = null, runEnd = null;
    let longest = 0, longestStart = null, longestEnd = null;
    let damageEvents = 0, firstDamageTick = null, lastDamageTick = null;
    for (const interval of intervals) {
      if (interval.hasEffectiveDamage) {
        damageEvents++;
        if (firstDamageTick === null) firstDamageTick = interval.toTick;
        lastDamageTick = interval.toTick;
        runSeconds = 0; runStart = null; runEnd = null;
      } else {
        if (runStart === null) runStart = interval.fromTick;
        runEnd = interval.toTick;
        runSeconds += interval.seconds;
        if (runSeconds > longest) { longest = runSeconds; longestStart = runStart; longestEnd = runEnd; }
      }
    }
    const trailingSeconds = runSeconds;
    const trailingStartTick = runStart;
    const sampleAt = (tick) => subset.find((s) => s.tick === tick);
    const trailingStatsBefore = trailingStartTick !== null ? sampleAt(trailingStartTick) : subset[subset.length - 1];
    const trailingCombatStats = statDelta(trailingStatsBefore, subset[subset.length - 1]);
    const longestBefore = longestStart !== null ? subset.find((s) => s.tick === longestStart) : null;
    const longestAfter = longestEnd !== null ? sampleAt(longestEnd) : null;
    const longestCombatStats = longestBefore && longestAfter ? statDelta(longestBefore, longestAfter) : null;
    stall = {
      intervalsAfter60: intervals.length,
      effectiveDamageEventsAfter60: damageEvents,
      firstDamageTickAfter60: firstDamageTick,
      lastDamageTickAfter60: lastDamageTick,
      longestNoDamageRunSeconds: round(longest, 4),
      longestNoDamageRunStartTick: longestStart,
      longestNoDamageRunEndTick: longestEnd,
      trailingSilentSeconds: round(trailingSeconds, 4),
      trailingSilentStartTick: trailingStartTick,
      longNoDamageFlag: longest >= 30,
      longTrailingSilenceFlag: trailingSeconds >= 30,
      trailingCombatStatsAbsChange: trailingCombatStats.totalAbsChange,
      trailingCombatStatsChanges: trailingCombatStats.fields,
      longestCombatStatsAbsChange: longestCombatStats ? longestCombatStats.totalAbsChange : null,
      totalHpIncreasesObserved: increases,
    };
  }
  if (issues.length) validation.problems.push(...issues.map((x) => `${row.caseId}: ${x}`));
  timelineAnalysis[row.caseId] = {
    caseId: row.caseId, opponentKey: row.opponentKey, seed: row.seed, candidateSide: row.candidateSide,
    finalTick: row.actualTick, finalSeconds: row.actualSeconds,
    continuedBeyond60, advantageAt60, finalAdvantage: row.standardizedAdvantage, advantageDeltaAfter60,
    after60Consistency, stalls: stall, issues,
  };
}
// Recompute validation problems after timeline checks were added.
validation.problems = [...new Set(validation.problems)];
validation.valid = validation.problems.length === 0;
validation.timelineCases = Object.values(timelineAnalysis);
validation.longNoDamageCaseIds = Object.values(timelineAnalysis).filter((x) => x.stalls && x.stalls.longNoDamageFlag).map((x) => x.caseId);
fs.writeFileSync(path.join(OUT, 'validation.json'), JSON.stringify(validation, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'C2-timeline-analysis.json'), JSON.stringify(timelineAnalysis, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'C2-timeline-analysis.jsonl'), Object.values(timelineAnalysis).map((x) => JSON.stringify(x)).join('\n') + '\n');
const timelineCsvColumns = [
  'caseId', 'opponentKey', 'seed', 'candidateSide', 'finalTick', 'finalSeconds', 'continuedBeyond60',
  'advantageAt60', 'finalAdvantage', 'advantageDeltaAfter60', 'after60Consistency',
  'stalls', 'issues',
];
writeCsv(path.join(OUT, 'C2-timeline-screen.csv'), Object.values(timelineAnalysis).map((x) => ({ ...x, after60Consistency: x.after60Consistency || '', stalls: x.stalls || '', issues: x.issues.join(';') })), timelineCsvColumns);

// ---------------------------------------------------------------------------
// Paired comparisons.
const c1ByKey = new Map(derived.C1.map((r) => [r.pairingKey, r]));
function pairRows(targetBlock) {
  return derived[targetBlock].map((r) => {
    const c1 = c1ByKey.get(r.pairingKey);
    if (!c1) throw new Error('missing C1 pair ' + r.caseId);
    const info = targetBlock === 'C2' ? timelineAnalysis[r.caseId] : null;
    const base = {
      targetBlock, caseId: r.caseId, c1CaseId: c1.caseId, pairingKey: r.pairingKey,
      opponentKey: r.opponentKey, seed: r.seed, candidateSide: r.candidateSide,
      c1Outcome: c1.outcome, targetOutcome: r.outcome, outcomeChanged: c1.outcome !== r.outcome,
      transition: `${c1.outcome}->${r.outcome}`,
      c1ActualTick: c1.actualTick, targetActualTick: r.actualTick, tickDelta: r.actualTick - c1.actualTick,
      c1Category: c1.primaryCategory, targetCategory: r.primaryCategory,
      c1StandardizedAdvantage: c1.standardizedAdvantage, targetStandardizedAdvantage: r.standardizedAdvantage,
      advantageDeltaFinal: round(r.standardizedAdvantage - c1.standardizedAdvantage, 6),
      c1ApexHpRaw: c1.apexHpRaw, targetApexHpRaw: r.apexHpRaw,
      c1OpponentHpRaw: c1.opponentHpRaw, targetOpponentHpRaw: r.opponentHpRaw,
      c1ApexSurvivors: c1.apexSurvivors, targetApexSurvivors: r.apexSurvivors,
      c1OpponentSurvivors: c1.opponentSurvivors, targetOpponentSurvivors: r.opponentSurvivors,
      targetConflict: r.conflict,
    };
    if (info) {
      base.continuedBeyond60 = info.continuedBeyond60;
      base.advantageAt60 = info.advantageAt60;
      base.advantageDeltaAfter60 = info.advantageDeltaAfter60;
      base.secondsAfter60 = round(Math.max(0, r.actualTick - 1800) / 30, 4);
      base.longestNoDamageRunSeconds = info.stalls ? info.stalls.longestNoDamageRunSeconds : null;
      base.trailingSilentSeconds = info.stalls ? info.stalls.trailingSilentSeconds : null;
      base.longNoDamageFlag = info.stalls ? info.stalls.longNoDamageFlag : null;
      base.c1EqualsC2At60 = info.after60Consistency ? Object.values(info.after60Consistency).slice(1).every(Boolean) : null;
    }
    return base;
  });
}
const pairsC2 = pairRows('C2');
const pairsC3 = pairRows('C3');
const pairColumns = [
  'targetBlock', 'caseId', 'c1CaseId', 'pairingKey', 'opponentKey', 'seed', 'candidateSide',
  'c1Outcome', 'targetOutcome', 'outcomeChanged', 'transition',
  'c1ActualTick', 'targetActualTick', 'tickDelta', 'c1Category', 'targetCategory',
  'c1StandardizedAdvantage', 'targetStandardizedAdvantage', 'advantageDeltaFinal',
  'c1ApexHpRaw', 'targetApexHpRaw', 'c1OpponentHpRaw', 'targetOpponentHpRaw',
  'c1ApexSurvivors', 'targetApexSurvivors', 'c1OpponentSurvivors', 'targetOpponentSurvivors',
  'targetConflict', 'continuedBeyond60', 'advantageAt60', 'advantageDeltaAfter60', 'secondsAfter60',
  'longestNoDamageRunSeconds', 'trailingSilentSeconds', 'longNoDamageFlag', 'c1EqualsC2At60',
];
writeCsv(path.join(OUT, 'C2-vs-C1-pairs.csv'), pairsC2, pairColumns);
writeCsv(path.join(OUT, 'C3-vs-C1-pairs.csv'), pairsC3, pairColumns);

function pairSummary(pairs) {
  const transitions = countBy(pairs, (p) => p.transition);
  const changed = pairs.filter((p) => p.outcomeChanged);
  const allAdvDeltas = pairs.map((p) => p.advantageDeltaFinal);
  return {
    n: pairs.length,
    transitions,
    changedPairs: changed.length,
    changed: changed.map((p) => ({ caseId: p.caseId, opponentKey: p.opponentKey, seed: p.seed, candidateSide: p.candidateSide, transition: p.transition })),
    meanAdvantageDeltaFinal: round(mean(allAdvDeltas), 4),
    medianAdvantageDeltaFinal: round(median(allAdvDeltas), 4),
  };
}
const c2Continued = pairsC2.filter((p) => p.continuedBeyond60);
const c2After60 = {
  n: c2Continued.length,
  meanAdvantageAt60: round(mean(c2Continued.map((p) => p.advantageAt60)), 4),
  meanFinalAdvantage: round(mean(c2Continued.map((p) => p.targetStandardizedAdvantage)), 4),
  meanDeltaAfter60: round(mean(c2Continued.map((p) => p.advantageDeltaAfter60)), 4),
  medianDeltaAfter60: round(median(c2Continued.map((p) => p.advantageDeltaAfter60)), 4),
  minDeltaAfter60: round(Math.min(...c2Continued.map((p) => p.advantageDeltaAfter60)), 4),
  maxDeltaAfter60: round(Math.max(...c2Continued.map((p) => p.advantageDeltaAfter60)), 4),
  increased: c2Continued.filter((p) => p.advantageDeltaAfter60 > 1e-9).length,
  decreased: c2Continued.filter((p) => p.advantageDeltaAfter60 < -1e-9).length,
  unchanged: c2Continued.filter((p) => Math.abs(p.advantageDeltaAfter60) <= 1e-9).length,
  byOpponent: {},
};
for (const opp of OPP_KEYS) {
  const group = c2Continued.filter((p) => p.opponentKey === opp);
  c2After60.byOpponent[opp] = {
    n: group.length,
    meanAdvantageAt60: group.length ? round(mean(group.map((p) => p.advantageAt60)), 4) : null,
    meanFinalAdvantage: group.length ? round(mean(group.map((p) => p.targetStandardizedAdvantage)), 4) : null,
    meanDeltaAfter60: group.length ? round(mean(group.map((p) => p.advantageDeltaAfter60)), 4) : null,
    medianDeltaAfter60: group.length ? round(median(group.map((p) => p.advantageDeltaAfter60)), 4) : null,
    increased: group.filter((p) => p.advantageDeltaAfter60 > 1e-9).length,
    decreased: group.filter((p) => p.advantageDeltaAfter60 < -1e-9).length,
    unchanged: group.filter((p) => Math.abs(p.advantageDeltaAfter60) <= 1e-9).length,
  };
}
const c2Duration = summary(derived.C2);
const c2TimingCounts = {
  before60: derived.C2.filter((r) => r.actualTick < 1800).length,
  exactly60: derived.C2.filter((r) => r.actualTick === 1800).length,
  beyond60: derived.C2.filter((r) => r.actualTick > 1800).length,
};
const c2StallCases = Object.values(timelineAnalysis).filter((x) => x.stalls && x.stalls.longNoDamageFlag);
const c2After60Stall = Object.values(timelineAnalysis).filter((x) => x.stalls && x.stalls.longTrailingSilenceFlag);
const c2Summary = {
  ...summaries.C2,
  pairedVsC1: { ...pairSummary(pairsC2), after60: c2After60, timingCounts: c2TimingCounts, durationSummary: c2Duration },
  timelineScreen: {
    thresholdSeconds: 30,
    continuedCases: c2Continued.length,
    longNoDamageCaseIds: c2StallCases.map((x) => x.caseId),
    longTrailingSilenceCaseIds: c2After60Stall.map((x) => x.caseId),
    c2continuedAdvantageDeltaAfter60: c2After60,
    casesWithAnyProblems: Object.values(timelineAnalysis).filter((x) => x.issues.length).map((x) => ({ caseId: x.caseId, issues: x.issues })),
  },
};
const c3PairedC1Subset = summaries.C1.firstFiveSeeds;
const c3PairSummary = pairSummary(pairsC3);
validation.pairCounts = { C2: pairsC2.length, C3: pairsC3.length };
if (pairsC2.length !== 20 || pairsC3.length !== 20) validation.problems.push('paired comparison count mismatch');
if (new Set(pairsC2.map((p) => p.pairingKey)).size !== 20 || new Set(pairsC3.map((p) => p.pairingKey)).size !== 20) {
  validation.problems.push('paired comparison pairingKey not unique');
}
const c2ContinuedPairs = pairsC2.filter((p) => p.continuedBeyond60);
for (const p of c2ContinuedPairs) {
  if (p.c1EqualsC2At60 !== true) validation.problems.push(`${p.caseId}: C1/C2 tick-1800 state consistency failed`);
}
validation.c2ContinuedPairs = c2ContinuedPairs.length;
validation.timelineIncreases = Object.values(timelineAnalysis).filter((x) => x.stalls && x.stalls.totalHpIncreasesObserved).map((x) => x.caseId);
if (validation.timelineIncreases.length) validation.problems.push('total HP increased in C2 timeline for: ' + validation.timelineIncreases.join(', '));
validation.problems = [...new Set(validation.problems)];
validation.valid = validation.problems.length === 0;
fs.writeFileSync(path.join(OUT, 'validation.json'), JSON.stringify(validation, null, 2) + '\n');
const c3Summary = {
  ...summaries.C3,
  c1FirstFiveReference: c3PairedC1Subset,
  pairedVsC1: c3PairSummary,
};
fs.writeFileSync(path.join(OUT, 'C1-summary.json'), JSON.stringify(summaries.C1, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'C2-summary.json'), JSON.stringify(c2Summary, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'C3-summary.json'), JSON.stringify(c3Summary, null, 2) + '\n');

// ---------------------------------------------------------------------------
// Per-type survival/attrition contribution proxies from the read-only final
// type snapshots. These are not per-type damage-dealt attribution.
function aggregateType(rows, perspective) {
  const totals = Object.fromEntries(TYPE_ORDER.map((t) => [t, {
    initialCount: 0, initialHp: 0, finalAliveCount: 0, finalHpRaw: 0,
    initialAmmo: 0, ammoRemainingAllUnits: 0, initialHpAllTypes: 0,
  }]));
  for (const row of rows) {
    const item = finalTypesByCase.get(row.caseId).final;
    if (!item) throw new Error('missing final-type probe ' + row.caseId);
    const side = perspective === 'apex' ? row.candidateSide : row.opponentSide;
    for (const type of TYPE_ORDER) {
      const t = item.byType[side][type];
      const acc = totals[type];
      acc.initialCount += t.initialCount;
      acc.initialHp += t.initialHp;
      acc.finalAliveCount += t.aliveCount;
      acc.finalHpRaw += t.hpRawAlive;
      acc.initialAmmo += t.initialAmmo;
      acc.ammoRemainingAllUnits += t.ammoRemainingAllUnits;
    }
  }
  const totalInitial = sum(TYPE_ORDER.map((t) => totals[t].initialHp));
  const totalFinal = sum(TYPE_ORDER.map((t) => totals[t].finalHpRaw));
  const totalLoss = totalInitial - totalFinal;
  const out = {};
  for (const type of TYPE_ORDER) {
    const t = totals[type];
    const loss = t.initialHp - t.finalHpRaw;
    out[type] = {
      initialCount: t.initialCount, initialHp: round(t.initialHp, 4),
      initialHpShare: round(t.initialHp / totalInitial, 4),
      finalAliveCount: t.finalAliveCount, finalHpRaw: round(t.finalHpRaw, 4),
      survivalRate: t.initialCount ? round(t.finalAliveCount / t.initialCount, 4) : null,
      hpRetentionRate: t.initialHp ? round(t.finalHpRaw / t.initialHp, 4) : null,
      hpLossRaw: round(loss, 4),
      hpLossShare: totalLoss > 0 ? round(loss / totalLoss, 4) : null,
      initialAmmo: t.initialAmmo, ammoRemainingAllUnits: t.ammoRemainingAllUnits,
      ammoSpent: t.initialAmmo - t.ammoRemainingAllUnits,
    };
  }
  return out;
}
const typeContribution = {};
for (const [name, rows] of [['C1-first5', c1First5], ['C3', derived.C3]]) {
  typeContribution[name] = {};
  for (const perspective of ['apex', 'opponent']) {
    typeContribution[name][perspective] = { all: aggregateType(rows, perspective), byOpponent: {} };
    for (const opp of OPP_KEYS) {
      typeContribution[name][perspective].byOpponent[opp] = aggregateType(rows.filter((r) => r.opponentKey === opp), perspective);
    }
  }
}
const typeRows = [];
for (const dataset of ['C1-first5', 'C3']) {
  for (const perspective of ['apex', 'opponent']) {
    for (const scope of ['all', ...OPP_KEYS]) {
      const bucket = scope === 'all' ? typeContribution[dataset][perspective].all : typeContribution[dataset][perspective].byOpponent[scope];
      for (const type of TYPE_ORDER) typeRows.push({ dataset, perspective, scope, type, label: TYPE_LABEL[type], ...bucket[type] });
    }
  }
}
writeCsv(path.join(OUT, 'type-contribution.csv'), typeRows, [
  'dataset', 'perspective', 'scope', 'type', 'label', 'initialCount', 'initialHp', 'initialHpShare',
  'finalAliveCount', 'finalHpRaw', 'survivalRate', 'hpRetentionRate', 'hpLossRaw', 'hpLossShare',
  'initialAmmo', 'ammoRemainingAllUnits', 'ammoSpent',
]);
fs.writeFileSync(path.join(OUT, 'type-contribution.json'), JSON.stringify(typeContribution, null, 2) + '\n');

// ---------------------------------------------------------------------------
const analysis = {
  generatedAt: new Date().toISOString(),
  manifestSha256: sha256(manifestBytes),
  validation,
  summaries,
  C2: {
    pairedVsC1: c2Summary.pairedVsC1,
    after60: c2After60,
    timelineScreen: c2Summary.timelineScreen,
    timelineAnalysis,
  },
  C3: { pairedVsC1: c3PairSummary, c1FirstFiveReference: c3PairedC1Subset, typeContribution },
  pairsC2, pairsC3,
  files: {
    raw: ['results/C1.jsonl', 'results/C2.jsonl', 'results/C3.jsonl'],
    diagnostics: ['diagnostics/final-types.jsonl', 'diagnostics/C2-timeline.jsonl'],
  },
};
fs.writeFileSync(path.join(OUT, 'analysis.json'), JSON.stringify(analysis, null, 2) + '\n');

console.log(JSON.stringify({
  validation: { valid: validation.valid, problems: validation.problems, counts: validation.counts, conflicts: validation.conflicts, rejectedBatchesTotal: rejectedTotal, errorsTotal: errorTotal },
  summaries,
  c2After60,
  c2TimingCounts,
  c2Stall: validation.longNoDamageCaseIds,
  c3Paired: c3PairSummary,
  typeContribution: { C1: typeContribution['C1-first5'], C3: typeContribution.C3 },
}, null, 2));
if (!validation.valid) process.exitCode = 2;
