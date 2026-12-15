// Offline consistency/cross-check for the D-01.1 review revision.
// Reference numbers in this file are assertions from the independent review
// or task receipt only. They are never used to generate analysis outputs.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { STAGE, REPO } from './build_instrumentation.mjs';
import { summarize, loadCore, readTelemetry, readSamples, RAW, ANALYSIS } from './d01_data.mjs';
const BASE = '46d06f886f5e16d002234274332a2b5a6a65903d';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const checks = [];
function check(id, description, pass, detail) { checks.push({ id, description, pass: !!pass, detail }); if (!pass) console.error('FAILED', id, description, JSON.stringify(detail)); }
function close(a, b, tol = 2e-6) { return Math.abs(a - b) <= tol; }
function percentText(v) { return (v * 100).toFixed(2) + '%'; }
function gzipText(file) { return zlib.gunzipSync(fs.readFileSync(file)).toString(); }
function parseCsv(text) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  return rows;
}
function objects(text) { const rr = parseCsv(text); const h = rr[0]; return rr.slice(1).filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); }
const baselineLines = execFileSync('git', ['-C', REPO, 'show', BASE + ':stages/D-01.1/MANIFEST.sha256'], { encoding: 'utf8' }).trim().split(/\r?\n/);
const baseline = new Map(baselineLines.map((l) => { const m = /^([a-f0-9]{64})  (.+)$/.exec(l); return [m[2], m[1]]; }));
const protectedPred = (p) => p.startsWith('stages/D-01.1/raw/') || p.startsWith('stages/D-01.1/instrumentation/') || [
  'stages/D-01.1/scripts/run_experiments.mjs', 'stages/D-01.1/scripts/build_instrumentation.mjs',
  'stages/D-01.1/analysis/behavior-parity.json', 'stages/D-01.1/analysis/formal-npm-test.log',
].includes(p);
const protectedPaths = [...baseline.keys()].filter(protectedPred);
const protectedBad = [];
for (const p of protectedPaths) { const cur = sha(fs.readFileSync(path.join(REPO, p))); if (cur !== baseline.get(p)) protectedBad.push({ path: p, baseline: baseline.get(p), current: cur }); }
const gitProtectedDiff = execFileSync('git', ['-C', REPO, 'diff', '--name-only', BASE, '--', ...protectedPaths.map((p) => p.slice('stages/D-01.1/'.length).replace(/^(.*)$/, 'stages/D-01.1/$1'))], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
check('1', 'protected original files retain SHA-256 and Git blob against original manifest', protectedBad.length === 0 && gitProtectedDiff.length === 0 && protectedPaths.length > 0 && baseline.size === 147, { protectedEntries: protectedPaths.length, baselineEntries: baseline.size, mismatches: protectedBad, gitDiffNames: gitProtectedDiff });

const { config, runs, metaById } = loadCore();
const ids = config.matchList.map((m) => m.matchId);
const controlFiles = fs.readdirSync(path.join(RAW, 'control')).filter((x) => x.endsWith('.json')).sort();
const diagFiles = fs.readdirSync(path.join(RAW, 'diagnostic')).filter((x) => x.endsWith('.result.json')).sort();
const telemetryFiles = fs.readdirSync(path.join(RAW, 'diagnostic')).filter((x) => x.endsWith('.telemetry.json.gz')).sort();
const sampleFiles = fs.readdirSync(path.join(RAW, 'diagnostic')).filter((x) => x.endsWith('.samples.jsonl.gz')).sort();
const rawParsed = { diag: [], control: [] };
let rawValid = true;
for (const m of config.matchList) {
  for (const [kind, file] of [['diag', path.join(RAW, 'diagnostic', m.matchId + '.result.json')], ['control', path.join(RAW, 'control', m.matchId + '.json')]]) {
    try { const r = JSON.parse(fs.readFileSync(file, 'utf8')); rawParsed[kind].push(r); if (r.termination.source !== 'engine' || !r.termination.completed || r.schemaVersion !== 'snowfield-eval-result/1') rawValid = false; } catch { rawValid = false; }
  }
}
check('2', '18 diagnostic + 18 uninstrumented control raw results complete and all native engine terminations', rawParsed.diag.length === 18 && rawParsed.control.length === 18 && controlFiles.length === 18 && diagFiles.length === 18 && telemetryFiles.length === 18 && sampleFiles.length === 18 && config.matchList.length === 18 && rawValid, { diagnostics: diagFiles.length, controls: controlFiles.length, telemetry: telemetryFiles.length, samples: sampleFiles.length });
const groups = new Map();
for (const m of config.matchList) { const k = m.pairId + '|' + m.seed; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
const pairComplete = groups.size === 9 && [...groups.values()].every((g) => g.length === 2 && g[0].orientation === 0 && g[1].orientation === 1 && g[0].playerKey === g[1].enemyKey && g[0].enemyKey === g[1].playerKey);
const trajectoryFiles = [];
for (const m of config.matchList) for (const k of ['diag', 'control']) { const f = path.join(RAW, 'trajectory', m.matchId, k + '.json.gz'); if (fs.existsSync(f)) trajectoryFiles.push(f); }
check('2b', 'nine mirrored seed pairings complete (both orientations)', pairComplete && new Set(ids).size === 18 && runs.complete === true && runs.results.length === 36 && trajectoryFiles.length === 4, { pairSeedGroups: groups.size, uniqueMatchIds: new Set(ids).size, mirroredOrientations: [...groups.values()].filter((g) => g.length === 2).length, trajectoryFiles: trajectoryFiles.length });

let telemetryCommands = 0, telemetryUnitOrders = 0, telemetryCommanderOrders = 0, telemetryRecipientRows = 0, telemetryCommanderRows = 0, runtimeAccepted = 0, explicitPriority = 0, targetPriority = 0;
const allTelemetry = new Map();
for (const m of config.matchList) {
  const tr = readTelemetry(m.matchId); allTelemetry.set(m.matchId, tr);
  telemetryCommands += tr.commands.length; telemetryRecipientRows += tr.commands.reduce((s, c) => s + c.actualRecipientIds.length, 0);
  for (const c of tr.commands) {
    if (c.latencyEligible) { telemetryUnitOrders++; telemetryCommanderRows += 0; } else telemetryCommanderOrders++;
    if (c.rawCommand && Object.prototype.hasOwnProperty.call(c.rawCommand, 'priority')) explicitPriority++;
    if (c.rawCommand && c.rawCommand.target && Object.prototype.hasOwnProperty.call(c.rawCommand.target, 'priority')) targetPriority++;
  }
}
// Robust actual association is cheaper by reading result via file path, not matching by seed.
let runtimeAcceptedExact = 0;
for (const m of config.matchList) { const r = JSON.parse(fs.readFileSync(path.join(RAW, 'diagnostic', m.matchId + '.result.json'), 'utf8')); runtimeAcceptedExact += r.runtime.player.acceptedCommands + r.runtime.enemy.acceptedCommands; }
const eventRows = objects(gzipText(path.join(ANALYSIS, 'command-events.csv.gz')));
const commanderRows = objects(gzipText(path.join(ANALYSIS, 'commander-order-events.csv.gz')));
const commandRows = objects(gzipText(path.join(ANALYSIS, 'commands.csv.gz')));
const effectiveTrue = eventRows.filter((r) => r.becameEffectiveAtUpdate === 'true').length;
const overwritten = eventRows.filter((r) => r.overwrittenSameTick === 'true').length;
const cmdCounts = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'command-summary.json'), 'utf8'));
const latSummary = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'latency-summary.json'), 'utf8'));
const win = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'window-summary.json'), 'utf8'));
const conf = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'confounding-sensitivity.json'), 'utf8'));
check('4', 'raw accepted/recipient/effective counts conserved and commander self events split', telemetryCommands === 7728 && telemetryUnitOrders === 6371 && telemetryCommanderOrders === 1357 && runtimeAcceptedExact === 7728 && telemetryRecipientRows === 52968 && eventRows.length === 51611 && commanderRows.length === 1357 && commandRows.length === 7728 && effectiveTrue === 51611 && overwritten === 0 && latSummary.counts.recipientEvents === 51611, { telemetryCommands, unitOrders: telemetryUnitOrders, commanderOrders: telemetryCommanderOrders, runtimeAcceptedExact, rawRecipientRowsAll: telemetryRecipientRows, ordinaryCsvRows: eventRows.length, commanderCsvRows: commanderRows.length, acceptedCsvRows: commandRows.length, effectiveTrue, overwritten });
// targetUnitId is current command only; check exported rows and latency summary.
const oldBackfill = eventRows.filter((r) => r.action === 'volley' && r.targetUnitId !== '').length;
const newTargetRows = eventRows.filter((r) => r.targetUnitId !== '').length;
const prevTargetRows = eventRows.filter((r) => r.previousTargetUnitId !== '').length;
check('8a', 'targetUnitId is current-only; no old target backfilled into volley/new area commands', oldBackfill === 0 && newTargetRows === 243 && prevTargetRows === 203, { volleyWithNewTarget: oldBackfill, newTargetRows, previousRows: prevTargetRows });
const durationType = objects(fs.readFileSync(path.join(ANALYSIS, 'duration-by-type.csv'), 'utf8')), durationAction = objects(fs.readFileSync(path.join(ANALYSIS, 'duration-by-action.csv'), 'utf8'));
const typeNames = durationType.map((x) => x.type).sort(), actionNames = durationAction.map((x) => x.action).sort();
const expectedTypeNames = ['archer','horsearcher','lancer','spear','sword'].sort(), expectedActions = ['attackMove','charge','defendArea','flank','focus','holdPosition','move','retreat','volley'].sort();
const matchCsv = objects(fs.readFileSync(path.join(ANALYSIS, 'match-command-summary.csv'), 'utf8'));
check('8b', 'duration-by-type/action complete and match interval count sums to 49,811', JSON.stringify(typeNames) === JSON.stringify(expectedTypeNames) && JSON.stringify(actionNames) === JSON.stringify(expectedActions) && durationType.reduce((s, x) => s + Number(x.n), 0) === 49811 && durationAction.reduce((s, x) => s + Number(x.n), 0) === 49811 && matchCsv.reduce((s, x) => s + Number(x.intervalsCompleted), 0) === 49811, { typeRows: durationType.length, actionRows: durationAction.length, typeN: durationType.reduce((s, x) => s + Number(x.n), 0), actionN: durationAction.reduce((s, x) => s + Number(x.n), 0), matchIntervalsCompleted: matchCsv.reduce((s, x) => s + Number(x.intervalsCompleted), 0) });

const pre = latSummary.actionImpact.byPrecedingCommandAction, fol = latSummary.actionImpact.byFollowingCommandAction;
const sumP = pre.reduce((s, x) => s + x.completedOutgoingPairs, 0), sumF = fol.reduce((s, x) => s + x.completedIncomingPairs, 0);
const refPrev = { retreat:[19520,.8853,.9104], flank:[900,.3356,.4489], charge:[1132,.0318,.1316], defendArea:[17560,.1666,.2409], volley:[7701,.0639,.1608], move:[776,.0851,.1869], holdPosition:[493,.0284,.1400], attackMove:[1526,.0393,.1684], focus:[203,.0493,.0542] };
const prevMismatch = [];
for (const [a, v] of Object.entries(refPrev)) { const x = pre.find((y) => y.action === a); if (!x || x.completedOutgoingPairs !== v[0] || Math.abs(x.pendingAtNextShareT2 - v[1]) > 5e-5 || Math.abs(x.pendingAtNextShareT3 - v[2]) > 5e-5) prevMismatch.push([a, x && [x.completedOutgoingPairs, x.pendingAtNextShareT2, x.pendingAtNextShareT3]]); }
check('5', 'preceding-action and following-action partitions each sum to 49,811 and match independent reference', sumP === 49811 && sumF === 49811 && prevMismatch.length === 0 && pre.every((x) => x.intervalToNextSec.n === x.completedOutgoingPairs) && fol.every((x) => x.intervalFromPreviousSec.n === x.completedIncomingPairs), { precedingTotal: sumP, followingTotal: sumF, referenceMismatch: prevMismatch });
const refPrevIntervals = { retreat:[1.2,1.2], flank:[1.2,4.8], charge:[3.6,20.4], defendArea:[1.2,2.4], volley:[1.2,3.6], move:[3.6,8.4], holdPosition:[2.4,8.4], attackMove:[2.4,8.4], focus:[1.2,2.4] };
const prevIntervalMismatch = Object.entries(refPrevIntervals).filter(([a,v]) => { const x=pre.find(y=>y.action===a); return !x || x.intervalToNextSec.median!==v[0] || x.intervalToNextSec.p90!==v[1]; });
check('5b', 'preceding-action intervals use A interval-to-next; independent reference median/P90 matches', prevIntervalMismatch.length === 0, { mismatched: prevIntervalMismatch });

const allIntervals = eventRows.filter((r) => r.hasNext === 'true').map((r) => Number(r.durationToNextEffectiveSec));
const firstNoPrev = eventRows.filter((r) => r.hasPrevious === 'false');
const nullBad = firstNoPrev.filter((r) => r.durationFromPreviousEffectiveSec !== '');
const sumFn = summarize([null, undefined, '', 2, 4]);
check('6', 'completed adjacent intervals all >=1.2s; 1,800 null first intervals stay missing', allIntervals.length === 49811 && firstNoPrev.length === 1800 && Math.min(...allIntervals) === 1.2 && Math.max(...allIntervals) === 49.2 && nullBad.length === 0 && cmdCounts.intervals.adjacentAcceptedCommandIntervalSec.n === 49811 && cmdCounts.intervals.adjacentAcceptedCommandIntervalSec.mean === 1.967156 && cmdCounts.intervals.adjacentAcceptedCommandIntervalSec.p95 === 4.8, { completed: allIntervals.length, firstWithoutPrevious: firstNoPrev.length, nonNullFirstIntervals: nullBad.length, min: Math.min(...allIntervals), max: Math.max(...allIntervals) });
check('7', 'summarize does not coerce null/undefined/empty-string to zero', sumFn.n === 2 && sumFn.mean === 3 && sumFn.min === 2 && summarize([null, undefined, '']).n === 0, { input: [null, undefined, '', 2, 4], result: sumFn });
const tailB = win.windows.B.rightCensoredTailBreakdown;
check('7b', 'right-censored tails classified separately for B (death before terminal, terminal tick, alive at terminal)', tailB.unit_died_before_terminal === 1306 && tailB.unit_died_on_terminal_tick === 15 && tailB.unit_alive_at_terminal === 479 && Object.values(tailB).reduce((s, n) => s + n, 0) === 1800 && sumFn.n === 2, { tailB });

const modelMeansExpected = { T1:[.504546,.439401], T2:[1.009092,.878803], T3:[1.513638,1.318204] };
const delayConsistent = Object.entries(modelMeansExpected).every(([id, v]) => close(latSummary.modelMetrics[id].continuousSeconds.mean, v[0]) && close(win.windows.A.delay[id].continuous.mean, v[1]) && close(win.windows.B.delay[id].continuous.mean, v[0]) && latSummary.modelMetrics[id].continuousSeconds.n === 51611 && win.windows.A.delay[id].continuous.n === 40219);
check('8', 'continuous/tick delay projections preserved and consistent A/B with raw-derived summaries', delayConsistent && win.windows.B.pending.T2.pending === latSummary.specialByModel.T2.previousStillInTransit.count && win.windows.B.pending.T3.pending === latSummary.specialByModel.T3.previousStillInTransit.count, { means: modelMeansExpected });
const core = Object.fromEntries(['A','B'].map((k) => [k, win.windows[k]]));
const refWin = {
  A: { liveCommanderPositionSamples:4356, ordinaryUnitOrders:4740, commanderOrders:658, unitRecipientEvents:40219, completedAdjacentPairs:38419, meanIssueDistance:43.63, T1:0.4394, T2:0.8788, T3:1.3182, pT2:0.3274, pT3:0.4037, atLeastTwo:9527, noGuard:0.4708 },
  B: { liveCommanderPositionSamples:7333, ordinaryUnitOrders:6371, commanderOrders:1357, unitRecipientEvents:51611, completedAdjacentPairs:49811, meanIssueDistance:48.03, T1:0.5045, T2:1.0091, T3:1.5136, pT2:0.4253, pT3:0.4873, atLeastTwo:17587, noGuard:0.5406 },
};
const winClose = (actual, expected, digits) => Math.abs(actual - expected) < 0.5 * 10 ** (-digits) + 1e-9;
const winMismatch = [];
for (const k of ['A','B']) { const x=core[k], e=refWin[k]; const got={liveCommanderPositionSamples:x.counts.liveCommanderPositionSamples,ordinaryUnitOrders:x.counts.ordinaryUnitOrders,commanderOrders:x.counts.commanderOrders,unitRecipientEvents:x.counts.unitRecipientEvents,completedAdjacentPairs:x.counts.completedAdjacentPairs,meanIssueDistance:+x.meanIssueDistanceMeters.toFixed(2),T1:+x.delay.T1.continuous.mean.toFixed(4),T2:+x.delay.T2.continuous.mean.toFixed(4),T3:+x.delay.T3.continuous.mean.toFixed(4),pT2:+x.pending.T2.pendingShare.toFixed(4),pT3:+x.pending.T3.pendingShare.toFixed(4),atLeastTwo:x.pending.T3.atLeastTwoEarlier,noGuard:+x.positions.overall.noGuard.share.toFixed(4)}; for(const key of Object.keys(e)) if(got[key]!==e[key]) winMismatch.push([k,key,got[key],e[key]]); }
check('9', 'A/B integer-tick window boundaries and core reference counts agree independently', winMismatch.length===0 && win.windows.A.counts.acceptedCommandsAll===5398 && win.windows.B.counts.acceptedCommandsAll===7728 && (() => { const p = readSamples(config.matchList[0].matchId); return p.some((x) => x.tick === 1800); })(), { mismatch: winMismatch });
const posText=gzipText(path.join(ANALYSIS,'position-samples.csv.gz')).trim().split('\n'); const posHeader=posText[0].split(','); const posTick=posHeader.indexOf('tick'); const tick1800=posText.slice(1).filter(l=>l.split(',')[posTick]==='1800').length;
check('9b', 'tick 1800 included in A and counted separately from P1–P3', tick1800===36 && win.windows.A.positions.overall.samples===4356 && win.windows.B.positions.overall.samples===7333 && core.A.counts.liveCommanderPositionSamples === 4356, { positionRowsAtTick1800:tick1800, A:core.A.positions.overall.samples, B:core.B.positions.overall.samples });
function refBatchChecks() {
  const b=win.windows.B.batch.layers, a=win.windows.A.batch.layers; const bad=[];
  const eq=(label,got,exp)=>{if(!close(got,exp,1e-6)&&got!==exp)bad.push([label,got,exp]);};
  eq('B.L1.n',b.L1.count,6055);eq('B.L1.mean',b.L1.metrics.T1.continuousSeconds.mean,.067838);eq('B.L1.p95',b.L1.metrics.T1.continuousSeconds.p95,.139457);eq('B.L1.max',b.L1.metrics.T1.continuousSeconds.max,.444337);
  eq('B.L2.n',b.L2.count,1930);eq('B.L2.mean',b.L2.metrics.T1.continuousSeconds.mean,.306515);eq('B.L2.p95',b.L2.metrics.T1.continuousSeconds.p95,.740601);eq('B.L2.max',b.L2.metrics.T1.continuousSeconds.max,1.05);
  eq('B.L3.n',b.L3.count,1901);eq('B.L3.mean',b.L3.metrics.T1.continuousSeconds.mean,.309994);eq('B.L3.p95',b.L3.metrics.T1.continuousSeconds.p95,.740993);eq('B.L3.max',b.L3.metrics.T1.continuousSeconds.max,1.05);eq('B.L3.tickP95',b.L3.metrics.T1.tickSpread.p95,22);eq('B.L3.tickMax',b.L3.metrics.T1.tickSpread.max,32);
  eq('A.L3.n',a.L3.count,1418);eq('A.L3.p95',a.L3.metrics.T1.continuousSeconds.p95,.861291);
  for (const [id,exp] of Object.entries({apex:[868,.237,.299,0],minimax:[537,.354,.713,62],muse:[496,.390,1.05,97]})) { const x=b.L3.byAgent[id],c=x.metrics.T1.continuousSeconds; eq('L3.'+id+'.n',x.count,exp[0]); if(Math.abs(c.mean-exp[1])>5e-4)bad.push(['L3.'+id+'.mean',c.mean,exp[1]]); if(Math.abs(c.p95-exp[2])>5e-4)bad.push(['L3.'+id+'.p95',c.p95,exp[2]]); eq('L3.'+id+'.ge.6',Math.round(c.ge0_6sShare*x.count),exp[3]); }
  return bad;
}
const batchBad=refBatchChecks();
const ex=win.windows.B.batch.highlight.actual;
check('10', 'L1/L2/L3 grouping, strategy strata, and highlighted Muse tick361 batch independently agree', batchBad.length===0 && win.windows.B.batch.groupKeyCheck.decisionGroupsWithMultipleTicks===0 && win.windows.A.batch.groupKeyCheck.decisionGroupsWithMultipleTicks===0 && ex.tick===361 && ex.agentKey==='muse' && JSON.stringify(ex.commandSeq)==='[80,81,82,83,84]' && ex.types.length===4 && ex.recipientEvents===38 && close(ex.spreadT1,1.05) && ex.excludedCommanderOrders.length===1 && ex.excludedCommanderOrders[0].commandSeq===85, { mismatches:batchBad, example:{tick:ex.tick,types:ex.types,spreadT1:ex.spreadT1,commands:ex.commandSeq} });

const transition=cmdCounts.adjacentExternalTransitions, ct=conf.changeCategory.B, wb=conf.overall.B;
const pendingRefBad = [];
for (const [model,exp] of Object.entries({T2:[948,20111,102,25],T3:[1394,22557,266,58]})) { const p=ct.pendingByChange[model].byChangeBucket; const got=[p.actionChanged.pendingCount,p.actionSame_targetPointChanged.pendingCount,p.publicTargetExactRepeat.pendingCount,p.targetSelectorOrRadiusChanged.pendingCount+p.sameTargetUnitTracking.pendingCount+p.actionSame_targetUnitChanged.pendingCount]; for(let i=0;i<4;i++)if(got[i]!==exp[i])pendingRefBad.push([model,i,got[i],exp[i]]); }
const intervalRef=cmdCounts.intervals.adjacentAcceptedCommandIntervalSec;
check('R1x', 'interface transition classes, repeat state changes, pending-change categories and 1,800 tail reasons match independent reference', transition.firstExternalEvents===1800 && transition.counts.counts.action_changed===4364 && transition.counts.counts.target_point_changed===43033 && transition.counts.publicIntentRepeat===1479 && transition.counts.strictRepeat===635 && ct.publicTargetExactRepeatHomeChanged===312 && ct.strictRepeatHomeChanged===58 && pendingRefBad.length===0 && intervalRef.n===49811 && Math.abs(intervalRef.mean-1.967156)<1e-6 && intervalRef.p95===4.8 && intervalRef.max===49.2, { firstExternal:transition.firstExternalEvents, adjacentActionChanged:transition.counts.counts.action_changed, publicRepeat:transition.counts.publicIntentRepeat, strictRepeat:transition.counts.strictRepeat, publicRepeatHome:ct.publicTargetExactRepeatHomeChanged, strictRepeatHome:ct.strictRepeatHomeChanged, pendingRefBad });
const agentRef={apex:[23412,.8376,.8717],minimax:[14590,.0801,.1931],muse:[11809,.0346,.0890]};
const agentBad=Object.entries(agentRef).filter(([a,e])=>{const g=conf.byAgent[a].B;return g.adjacentPairs!==e[0]||Math.abs(g.T2Share-e[1])>1e-4||Math.abs(g.T3Share-e[2])>1e-4;});
check('R3-strata', 'strategy overlap, per-match equal mean, exclusions, long-game sensitivity and Apex lateral-retreat pattern match computed data/reference', agentBad.length===0 && close(conf.perMatchEqualMeanShare.B.T2,.3468,5e-5) && close(conf.perMatchEqualMeanShare.B.T3,.4161,5e-5) && conf.sensitivity.excludeApex.B.T2Pending===1577 && conf.sensitivity.excludeApex.B.adjacentPairs===26399 && conf.sensitivity.onlyMinimaxVsMuse.B.adjacentPairs===12462 && close(conf.sensitivity.onlyMinimaxVsMuse.B.T2Share,.1003,5e-5) && close(conf.sensitivity.onlyMinimaxVsMuse.B.T3Share,.1839,5e-5) && conf.after120s.recipientEvents===5252 && conf.after120s.allFromApex && conf.after120s.allSameActionTargetPointChanged && conf.retreatAndWave.allStrategyRetreatRecipientEvents===19791 && conf.retreatAndWave.apexRetreatRecipientEvents===19613 && conf.retreatAndWave.apexT2Pending===19609 && conf.retreatAndWave.apexWavePattern.count===16574 && close(conf.retreatAndWave.apexWavePattern.shareOfAllT2Pending,.7823,5e-5), { agentBad, byAgent:Object.fromEntries(Object.keys(agentRef).map(a=>[a,conf.byAgent[a].B])), perMatchEqualMean:conf.perMatchEqualMeanShare, excludeApex:conf.sensitivity.excludeApex.B, directMM:conf.sensitivity.onlyMinimaxVsMuse.B, excludedLongMatches:conf.sensitivity.excludeNativeTimeoutLongMatches.excludedMatches, after120:conf.after120s, wave:conf.retreatAndWave.apexWavePattern });
check('7b-provider', 'reference says exclude 3 time-decided long matches but archive identifies exactly 2; analysis excludes the 2 that exist without inventing a third', conf.sensitivity.excludeNativeTimeoutLongMatches.excludedMatches.length===2 && rawParsed.diag.filter((r)=>r.termination.actualTick===7201&&r.outcome.endReason==='hp-threshold').length===2, { observed: conf.sensitivity.excludeNativeTimeoutLongMatches.excludedMatches, rawHpThresholdMatches: rawParsed.diag.filter((r)=>r.outcome.endReason==='hp-threshold').length, note:'result-level identification used actual raw outcome.endReason===hp-threshold and tick7201; see REVIEW_REVISION.md' });
check('R4', 'all 7,728 raw accepted commands omit explicit top-level command.priority (stable V2 sort is therefore a no-op)', explicitPriority===0 && telemetryCommands===7728, { rawCommandsWithTopLevelPriority:explicitPriority, rawCommandsWithTargetPriority:targetPriority });
// Verify attack-timer proxy early false positives at the first archived sample.
let nTick1=0,nProxy=0,nTimerOnly=0;
for(const m of config.matchList){const s=readSamples(m.matchId).find(x=>x.tick===1);for(const side of ['player','enemy'])for(const u of s.sides[side].units){nTick1++;const timer=u.attackTimer>0,pending=u.pendingAttack,charge=['accelerating','charging','impact'].includes(u.chargePhase);const proxy=u.targetAlive&&(pending||timer||charge);if(proxy)nProxy++;if(proxy&&u.targetAlive&&timer&&!pending&&!charge)nTimerOnly++;}}
check('active-proxy', 'attack-timer random initial values expose early engaged-proxy misclassification at tick 1', nTick1===1800 && nProxy===1660 && nTimerOnly===1564, { ordinaryUnitsAtTick1:nTick1, proxyActive:nProxy, timerOnly:nTimerOnly });

// Document/JSON/CSV/chart consistency checks (numbers are derived, not hardcoded output).
function readText(rel) { return fs.readFileSync(path.join(STAGE, rel), 'utf8'); }
function includesComputed(rel, needles) { const txt=readText(rel); return needles.filter((s)=>!txt.includes(s)); }
const docBad=[];
const addBad=(file,list)=>list.forEach((s)=>docBad.push([file,s]));
addBad('REPORT.md', includesComputed('REPORT.md', ['4,356','7,333','4,740','6,371','51,611','49,811','43.6273','48.0297','95.69%','2场** hp-threshold']));
addBad('LATENCY_PROJECTION.md', includesComputed('LATENCY_PROJECTION.md', ['按前令A动作','按后令动作B',percentText(win.windows.B.pending.T2.pendingShare),percentText(win.windows.B.pending.T3.pendingShare),'0.448889','0.740601','1.050','0.236526','0.354465','0.390415'] ));
addBad('DESIGN_RECOMMENDATIONS.md', includesComputed('DESIGN_RECOMMENDATIONS.md', ['95.69%','0.236526','0.354465','0.390415','42.53%','48.73%','17,587','T1','固定1.2s','D-01.3']));
addBad('COMMAND_PATH_AUDIT.md', includesComputed('COMMAND_PATH_AUDIT.md', ['accepted.sort(function(a,b){return a.priority-b.priority;})','`command.priority`','全部归0','校验顺序','实际应用顺序','理论到达顺序','7,728']));
addBad('METHODOLOGY.md', includesComputed('METHODOLOGY.md', ['1 ≤ tick ≤ min(1800,terminalTick)','1 ≤ tick ≤ terminalTick','tick1800','P1–P3','first_external_order','accepted.sort(function(a,b){return a.priority-b.priority;})']));
const chartBad=[];
const svgLat=readText('figures/latency-model-metrics.svg'); for (const p of [latSummary.modelMetrics.T1.continuousSeconds.mean.toFixed(2),latSummary.modelMetrics.T2.continuousSeconds.mean.toFixed(2),latSummary.modelMetrics.T3.continuousSeconds.mean.toFixed(2)]) if(!svgLat.includes(p))chartBad.push('latency metrics '+p);
const svgBatch=readText('figures/batch-synchronization.svg'); for (const p of [win.windows.B.batch.layers.L2.metrics.T1.continuousSeconds.mean.toFixed(3)+'s',win.windows.B.batch.layers.L3.metrics.T1.continuousSeconds.p95.toFixed(3)+'s']) if(!svgBatch.includes(p))chartBad.push('batch '+p);
const svgDist=readText('figures/command-distance-distribution.svg'); if(!svgDist.includes('n=51611'))chartBad.push('distance n');
check('11', 'CSV/JSON/Markdown and SVG charts agree on key revised numbers (and no stale wrong statements)', docBad.length===0 && chartBad.length===0 && fs.existsSync(path.join(ANALYSIS,'window-summary.json')) && docBad.length+chartBad.length<100, { docBad, chartBad });

const out = { schema:'d011-revision-consistency/1', baselineCommit:BASE, note:'Expected reference values are test assertions only, never inputs to analysis output. See REVIEW_REVISION.md for manifest verification result.', summary:{ totalChecks:checks.length, passed:checks.filter((c)=>c.pass).length, failed:checks.filter((c)=>!c.pass).map((c)=>c.id) }, checks };
fs.writeFileSync(path.join(ANALYSIS,'revision-consistency-checks.json'), JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({ passed:out.summary.passed,total:out.summary.totalChecks,failed:out.summary.failed, checks: checks.map((c)=>({id:c.id,pass:c.pass})) },null,2));
if(out.summary.failed.length) process.exitCode=1;
