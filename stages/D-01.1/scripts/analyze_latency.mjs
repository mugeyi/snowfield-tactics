// Static offline projection of three candidate distance->latency formulas.
// This is analysis only; no command is delayed, cancelled, or re-executed here.
import fs from 'node:fs';
import path from 'node:path';
import {
  RAW, ANALYSIS, TYPE_ORDER, r, loadCore, readTelemetry, readSamples, summarize, ratio, mean,
  writeCsv, gzipFile, distanceBins,
} from './d01_data.mjs';
const { config, metaById } = loadCore();
const MODELS = [
  { id: 'T1', name: '轻度', cap: 1.05, slope: 0.015 },
  { id: 'T2', name: '中度', cap: 2.10, slope: 0.030 },
  { id: 'T3', name: '重度', cap: 3.15, slope: 0.045 },
];
const delay = (m, d) => Math.min(m.cap, Math.max(0, d - 15) * m.slope);
const tickDelay = (m, d) => Math.round(delay(m, d) * 30);
const recipientRows = [], commandRows = [];
const byMatch = [];
const deathData = new Map();
for (const m of config.matchList) {
  const meta = metaById.get(m.matchId);
  const tr = readTelemetry(m.matchId);
  const res = JSON.parse(fs.readFileSync(path.join(RAW, 'diagnostic', m.matchId + '.result.json'), 'utf8'));
  const terminalTick = res.termination.actualTick, terminalTime = res.termination.elapsedSeconds;
  const deathBy = new Map(tr.unitDeaths.map((d) => [d.unitId, d]));
  deathData.set(m.matchId, deathBy);
  const matchRecipient = [];
  const matchCommands = [];
  for (const cmd of tr.commands) {
    if (!cmd.latencyEligible) continue;
    const ctx = { matchId: m.matchId, pairId: m.pairId, seed: m.seed, orientation: m.orientation, side: cmd.side,
      agentKey: cmd.side === 'player' ? m.playerKey : m.enemyKey, opponentKey: cmd.side === 'player' ? m.enemyKey : m.playerKey,
      commandSeq: cmd.seq, tick: cmd.tick, time: cmd.time, commandType: cmd.commandType, action: cmd.action,
      targetUnitId: cmd.target && cmd.target.unitId != null ? cmd.target.unitId : null,
    };
    const ids = cmd.actualRecipientIds;
    const dists = ids.map((id) => cmd.commanderToRecipientDistance[id]);
    const positions = ids.map((id) => cmd.recipientPositions[id]);
    const center = positions.reduce((c, p) => ({ x: c.x + p.x / positions.length, z: c.z + p.z / positions.length }), { x: 0, z: 0 });
    const cp = cmd.commanderPosition;
    const dCenter = Math.hypot(cp.x - center.x, cp.z - center.z);
    const model = {};
    for (const mm of MODELS) {
      const t = dists.map((d) => delay(mm, d));
      const td = t.map((x) => Math.round(x * 30));
      const tc = delay(mm, dCenter), tdc = tickDelay(mm, dCenter);
      model[mm.id] = {
        T: t, tick: td, centerT: tc, centerTick: tdc,
        meanT: mean(t), meanTick: mean(td),
        spreadT: Math.max(...t) - Math.min(...t), spreadTick: Math.max(...td) - Math.min(...td),
        centerMinusMeanT: tc - mean(t), centerMinusMeanTick: tdc - mean(td),
        bits: td.map((x) => cmd.tick + x),
      };
    }
    const cRow = {
      ...ctx, actualRecipients: ids.length, dCenter: r(dCenter), centerX: center.x, centerZ: center.z,
      meanDistance: mean(dists), minDistance: Math.min(...dists), maxDistance: Math.max(...dists),
      recipientIds: ids, recipientTypeList: [...new Set(ids.map((id) => cmd.recipientTypes[id]))],
      ...Object.fromEntries(MODELS.flatMap((mm) => Object.entries({
        ['mean' + mm.id]: r(model[mm.id].meanT), ['tick' + mm.id + 'Mean']: r(model[mm.id].meanTick, 3),
        ['center' + mm.id]: r(model[mm.id].centerT), ['centerTick' + mm.id]: model[mm.id].centerTick,
        ['spread' + mm.id]: r(model[mm.id].spreadT), ['tickSpread' + mm.id]: model[mm.id].spreadTick,
        ['centerMinusMean' + mm.id]: r(model[mm.id].centerMinusMeanT), ['centerMinusMeanTick' + mm.id]: r(model[mm.id].centerMinusMeanTick, 3),
      }))),
    };
    matchCommands.push(cRow); commandRows.push(cRow);
    ids.forEach((id, i) => {
      const td = deathBy.get(id) || null;
      const targetDeath = ctx.targetUnitId != null ? deathBy.get(ctx.targetUnitId) || null : null;
      const row = {
        ...ctx, recipientIndex: i, unitId: id, recipientType: cmd.recipientTypes[id], distance: dists[i],
        previousAction: null, nextAction: null, updateIntervalSec: null,
        unitDeathTick: td ? td.tick : null, unitDeathTime: td ? td.time : null,
        targetDeathTick: targetDeath ? targetDeath.tick : null, targetDeathTime: targetDeath ? targetDeath.time : null,
        ...Object.fromEntries(MODELS.flatMap((mm) => Object.entries({
          ['T' + mm.id]: r(model[mm.id].T[i]), ['tickDelay' + mm.id]: model[mm.id].tick[i],
          ['arrivalTime' + mm.id]: r(cmd.time + model[mm.id].T[i]), ['arrivalTick' + mm.id]: cmd.tick + model[mm.id].tick[i],
          ['targetDeadBeforeArrival' + mm.id]: ctx.targetUnitId == null ? null : !!(targetDeath && targetDeath.time < cmd.time + model[mm.id].T[i]),
          ['targetDeadBeforeArrivalTick' + mm.id]: ctx.targetUnitId == null ? null : !!(targetDeath && targetDeath.tick < cmd.tick + model[mm.id].tick[i]),
          ['recipientDeadBeforeArrival' + mm.id]: !!(td && td.time < cmd.time + model[mm.id].T[i]),
          ['recipientDeadBeforeArrivalTick' + mm.id]: !!(td && td.tick < cmd.tick + model[mm.id].tick[i]),
          ['arrivalAfterTerminal' + mm.id]: (cmd.time + model[mm.id].T[i]) > terminalTime,
          ['arrivalAfterTerminalTick' + mm.id]: (cmd.tick + model[mm.id].tick[i]) > terminalTick,
        }))),
      };
      matchRecipient.push(row); recipientRows.push(row);
    });
  }
  // Same-unit sequence: accepted recipient-events, ordered by issue tick and command sequence.
  const byUnit = new Map();
  for (const e of matchRecipient) { if (!byUnit.has(e.unitId)) byUnit.set(e.unitId, []); byUnit.get(e.unitId).push(e); }
  for (const list of byUnit.values()) {
    list.sort((a, b) => a.tick - b.tick || a.commandSeq - b.commandSeq || a.recipientIndex - b.recipientIndex);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      e.hasNext = i + 1 < list.length;
      e.nextAction = e.hasNext ? list[i + 1].action : null;
      if (i > 0) {
        const p = list[i - 1];
        e.previousAction = p.action;
        e.intervalFromPreviousSec = e.updateIntervalSec = (e.tick - p.tick) / 30;
        e.previousCommandSeq = p.commandSeq;
        p.intervalToNextSec = e.intervalFromPreviousSec;
        for (const mm of MODELS) {
          const pending = p['arrivalTime' + mm.id] > e.time;
          const pendingTick = p['arrivalTick' + mm.id] > e.tick;
          e['previousPending' + mm.id] = pending;
          e['previousPendingTick' + mm.id] = pendingTick;
          e['overtake' + mm.id] = e['arrivalTime' + mm.id] < p['arrivalTime' + mm.id];
          e['overtakeTick' + mm.id] = e['arrivalTick' + mm.id] < p['arrivalTick' + mm.id];
          // The earlier event A carries the result of checking whether A is
          // still in transit when its following command B is issued.
          p['pendingAtNext' + mm.id] = pending;
          p['pendingAtNextTick' + mm.id] = pendingTick;
          p['nextOvertakesPrevious' + mm.id] = e['overtake' + mm.id];
          p['nextOvertakesPreviousTick' + mm.id] = e['overtakeTick' + mm.id];
          p['intervalToNext' + mm.id] = e.intervalFromPreviousSec;
        }
      }
      for (const mm of MODELS) {
        let depth = 0;
        for (let j = 0; j < i; j++) if (list[j]['arrivalTime' + mm.id] > e.time) depth++;
        e['pendingDepth' + mm.id] = depth;
      }
    }
  }
  byMatch.push({ matchId: m.matchId, terminalTick, terminalTime, recipients: matchRecipient, commands: matchCommands });
}
recipientRows.sort((a, b) => a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : a.commandSeq - b.commandSeq || a.recipientIndex - b.recipientIndex);
commandRows.sort((a, b) => a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : a.commandSeq - b.commandSeq);
{
  const tmp = path.join(ANALYSIS, '_latency-recipient.tmp.csv');
  writeCsv(tmp, [...new Set(recipientRows.flatMap((row) => Object.keys(row)))], recipientRows);
  gzipFile(tmp, path.join(ANALYSIS, 'latency-by-recipient.csv.gz'));
}
{
  const tmp = path.join(ANALYSIS, '_latency-command.tmp.csv');
  const rows = commandRows.map((c) => ({ ...c, recipientIds: c.recipientIds.join(';') }));
  writeCsv(tmp, Object.keys(rows[0]), rows);
  gzipFile(tmp, path.join(ANALYSIS, 'latency-by-command.csv.gz'));
}
const statsModel = {};
for (const mm of MODELS) {
  const tv = recipientRows.map((e) => e['T' + mm.id]);
  const kv = recipientRows.map((e) => e['tickDelay' + mm.id]);
  const maxExtra = mm.id === 'T1' ? 32 : mm.id === 'T2' ? 63 : 95;
  statsModel[mm.id] = {
    name: mm.name, formula: `min(${mm.cap.toFixed(2)}, max(0,d-15)*${mm.slope.toFixed(3)}) seconds`,
    continuousSeconds: { ...summarize(tv), zeroShare: ratio(tv.filter((x) => x === 0).length, tv.length),
      ge0_6sShare: ratio(tv.filter((x) => x >= 0.6).length, tv.length), ge1_2sShare: ratio(tv.filter((x) => x >= 1.2).length, tv.length),
      ge2_4sShare: ratio(tv.filter((x) => x >= 2.4).length, tv.length), reachesMaxShare: ratio(tv.filter((x) => x >= mm.cap - 1e-12).length, tv.length) },
    tickProjection: { ...summarize(kv), zeroShare: ratio(kv.filter((x) => x === 0).length, kv.length),
      ge18ticksShare: ratio(kv.filter((x) => x >= 18).length, kv.length), ge36ticksShare: ratio(kv.filter((x) => x >= 36).length, kv.length),
      ge72ticksShare: ratio(kv.filter((x) => x >= 72).length, kv.length), reachesMaxProjectedTicks: maxExtra,
      reachesMaxShare: ratio(kv.filter((x) => x >= maxExtra).length, kv.length) },
    continuousDelayHistogram: delayHistogram(tv), tickDelayHistogram: histogramInts(kv),
  };
}
function delayHistogram(vals) {
  const edges = [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0, 3.15];
  const bins = [];
  for (let i = 0; i + 1 < edges.length; i++) bins.push({ lo: edges[i], hiInclusive: edges[i + 1], count: vals.filter((x) => (i === 0 ? x >= 0 && x <= edges[1] : x > edges[i] && x <= edges[i + 1])).length });
  const last = { lo: 3.15, hiInclusive: null, count: vals.filter((x) => x > 3.15).length };
  return { bins: [...bins, last].map((b) => ({ ...b, share: ratio(b.count, vals.length) })), note: 'first bin is [0,0.3], following bins (lo,hi]' };
}
function histogramInts(vals) {
  const c = {};
  for (const v of vals) c[v] = (c[v] || 0) + 1;
  return { counts: Object.fromEntries(Object.entries(c).sort((a, b) => Number(a[0]) - Number(b[0]))), max: Math.max(...vals) };
}
function statsBy(rows, keys, valueFn, digits = 6) {
  const map = new Map();
  for (const row of rows) {
    const k = keys.map((x) => row[x] ?? '').join('|');
    if (!map.has(k)) map.set(k, { key: Object.fromEntries(keys.map((x) => [x, row[x] ?? null])), vals: [] });
    map.get(k).vals.push(valueFn(row));
  }
  return [...map.values()].map((g) => ({ ...g.key, ...summarize(g.vals, digits) }));
}
const latencyByType = [], latencyByAgent = [], latencyByAction = [];
for (const mm of MODELS) {
  for (const type of TYPE_ORDER) {
    const ee = recipientRows.filter((e) => e.recipientType === type);
    latencyByType.push({ model: mm.id, type, n: ee.length, meanSec: r(mean(ee.map((e) => e['T' + mm.id]))), medianSec: summarize(ee.map((e) => e['T' + mm.id])).median, p90Sec: summarize(ee.map((e) => e['T' + mm.id])).p90, p95Sec: summarize(ee.map((e) => e['T' + mm.id])).p95, zeroShare: ratio(ee.filter((e) => e['T' + mm.id] === 0).length, ee.length), passesMaxShare: ratio(ee.filter((e) => e['T' + mm.id] >= mm.cap - 1e-12).length, ee.length), meanTick: r(mean(ee.map((e) => e['tickDelay' + mm.id])), 3), medianTick: summarize(ee.map((e) => e['tickDelay' + mm.id])).median, p90Tick: summarize(ee.map((e) => e['tickDelay' + mm.id])).p90, p95Tick: summarize(ee.map((e) => e['tickDelay' + mm.id])).p95 });
  }
  for (const agent of ['apex','minimax','muse']) {
    const ee = recipientRows.filter((e) => e.agentKey === agent);
    latencyByAgent.push({ model: mm.id, agent, n: ee.length, meanSec: r(mean(ee.map((e) => e['T' + mm.id]))), medianSec: summarize(ee.map((e) => e['T' + mm.id])).median, p90Sec: summarize(ee.map((e) => e['T' + mm.id])).p90, p95Sec: summarize(ee.map((e) => e['T' + mm.id])).p95, zeroShare: ratio(ee.filter((e) => e['T' + mm.id] === 0).length, ee.length), passesMaxShare: ratio(ee.filter((e) => e['T' + mm.id] >= mm.cap - 1e-12).length, ee.length), meanTick: r(mean(ee.map((e) => e['tickDelay' + mm.id])), 3) });
  }
}
writeCsv(path.join(ANALYSIS, 'latency-by-type.csv'), Object.keys(latencyByType[0]), latencyByType);
writeCsv(path.join(ANALYSIS, 'latency-by-agent.csv'), Object.keys(latencyByAgent[0]), latencyByAgent);

// Special analyses for each model.
const special = {};
const commandIndex = new Map(commandRows.map((c) => [c.matchId + ':' + c.commandSeq, c]));
for (const mm of MODELS) {
  const successors = recipientRows.filter((e) => e.previousAction !== null);
  const pending = successors.filter((e) => e['previousPending' + mm.id]);
  const overtakes = successors.filter((e) => e['overtake' + mm.id]);
  const unitTargetRows = recipientRows.filter((e) => e.targetUnitId !== null);
  const deadTarget = unitTargetRows.filter((e) => e['targetDeadBeforeArrival' + mm.id]);
  const deadUnit = recipientRows.filter((e) => e['recipientDeadBeforeArrival' + mm.id]);
  const afterTerminal = recipientRows.filter((e) => e['arrivalAfterTerminal' + mm.id]);
  const multi = commandRows.filter((c) => c.actualRecipients >= 2);
  const spreads = multi.map((c) => c['spread' + mm.id]);
  const tickSpreads = multi.map((c) => c['tickSpread' + mm.id]);
  const pairedDiff = commandRows.map((c) => ({ diff: c['centerMinusMean' + mm.id], center: c['center' + mm.id], meanInd: c['mean' + mm.id], recipients: c.actualRecipients, cmd: c }));
  const absDev = recipientRows.map((e) => {
    const c = commandIndex.get(e.matchId + ':' + e.commandSeq);
    return Math.abs(c['center' + mm.id] - e['T' + mm.id]);
  });
  const mixedType = commandRows.filter((c) => c.recipientTypeList.length > 1);
  special[mm.id] = {
    previousStillInTransit: { successorEvents: successors.length, count: pending.length, share: ratio(pending.length, successors.length), tickCount: successors.filter((e) => e['previousPendingTick' + mm.id]).length, tickShare: ratio(successors.filter((e) => e['previousPendingTick' + mm.id]).length, successors.length), pendingDepthStats: summarize(successors.map((e) => e['pendingDepth' + mm.id])), maxPendingDepth: Math.max(...successors.map((e) => e['pendingDepth' + mm.id])), multipleEarlierOutstandingEvents: successors.filter((e) => e['pendingDepth' + mm.id] >= 2).length },
    newArrivalEarlierThanOld: { successorEvents: successors.length, count: overtakes.length, share: ratio(overtakes.length, successors.length), tickCount: successors.filter((e) => e['overtakeTick' + mm.id]).length, tickShare: ratio(successors.filter((e) => e['overtakeTick' + mm.id]).length, successors.length), shareOfPendingSuccessors: ratio(overtakes.length, pending.length) },
    targetDeadBeforeArrival: { unitTargetedRecipientEvents: unitTargetRows.length, unitTargetedCommands: new Set(unitTargetRows.map((e) => e.matchId + ':' + e.commandSeq)).size, count: deadTarget.length, share: ratio(deadTarget.length, unitTargetRows.length), shareOfAllRecipientEvents: ratio(deadTarget.length, recipientRows.length), tickCount: unitTargetRows.filter((e) => e['targetDeadBeforeArrivalTick' + mm.id]).length, areaTargetEventsNotApplicable: recipientRows.length - unitTargetRows.length, note: 'null/not applicable for area targets; only orders carrying target.unitId' },
    recipientDeadBeforeArrival: { events: recipientRows.length, count: deadUnit.length, share: ratio(deadUnit.length, recipientRows.length), tickCount: recipientRows.filter((e) => e['recipientDeadBeforeArrivalTick' + mm.id]).length, tickShare: ratio(recipientRows.filter((e) => e['recipientDeadBeforeArrivalTick' + mm.id]).length, recipientRows.length), byType: Object.fromEntries(TYPE_ORDER.map((t) => { const ee = recipientRows.filter((e) => e.recipientType === t); return [t, { events: ee.length, count: ee.filter((e) => e['recipientDeadBeforeArrival' + mm.id]).length, share: ratio(ee.filter((e) => e['recipientDeadBeforeArrival' + mm.id]).length, ee.length) }]; })) },
    arrivalAfterTerminal: { events: recipientRows.length, count: afterTerminal.length, share: ratio(afterTerminal.length, recipientRows.length), tickCount: recipientRows.filter((e) => e['arrivalAfterTerminalTick' + mm.id]).length, tickShare: ratio(recipientRows.filter((e) => e['arrivalAfterTerminalTick' + mm.id]).length, recipientRows.length), byAction: Object.fromEntries([...new Set(recipientRows.map((e) => e.action))].map((a) => { const ee = recipientRows.filter((e) => e.action === a); return [a, { events: ee.length, count: ee.filter((e) => e['arrivalAfterTerminal' + mm.id]).length, share: ratio(ee.filter((e) => e['arrivalAfterTerminal' + mm.id]).length, ee.length) }]; })) },
    withinCommandArrivalSpread: { multiRecipientCommands: multi.length, singleRecipientCommands: commandRows.length - multi.length, continuousSeconds: summarize(spreads), tickSpread: summarize(tickSpreads), zeroSpreadShare: ratio(spreads.filter((x) => x === 0).length, spreads.length), positiveTickSpreadShare: ratio(tickSpreads.filter((x) => x > 0).length, tickSpreads.length), tickSpreadIsZero: tickSpreads.filter((x) => x === 0).length },
    mixedTypeWithinOneCommand: { commands: mixedType.length, note: mixedType.length ? 'calculated' : 'no mixed-type commands in the 18-match dataset; all 6,371 unit orders target a single recipient type. Cross-type differences below are between separate commands, not within one command.' },
    unitIndependentVsGroupCenterUniform: {
      pairedCommands: commandRows.length, meanIndividualT: summarize(commandRows.map((x) => x['mean' + mm.id])), centerT: summarize(commandRows.map((x) => x['center' + mm.id])), differenceCenterMinusIndividualMeanT: summarize(pairedDiff.map((x) => x.diff)), centerSlowerCommands: pairedDiff.filter((x) => x.diff > 1e-12).length, centerFasterCommands: pairedDiff.filter((x) => x.diff < -1e-12).length, equalWithinTolerance: pairedDiff.filter((x) => Math.abs(x.diff) <= 1e-12).length,
      pairedTick: { meanOfRoundedIndividualTicks: summarize(commandRows.map((x) => x['tick' + mm.id + 'Mean'])), centerRoundedTick: summarize(commandRows.map((x) => x['centerTick' + mm.id])), difference: summarize(commandRows.map((x) => x['centerMinusMeanTick' + mm.id])) },
      synchronizationIndividualSpreadTicks: summarize(tickSpreads), synchronizationUniformCenterSpreadTicks: { constant: 0, note: 'by construction identical for every recipient of a command' },
      absolutePerRecipientDepartureFromCenterSec: summarize(absDev),
      centerSlowerThanRecipientShare: ratio(recipientRows.filter((e) => { const c = commandIndex.get(e.matchId + ':' + e.commandSeq); return c['center' + mm.id] > e['T' + mm.id] + 1e-12; }).length, recipientRows.length),
    },
    packagingArbitrage: {
      actualMultiRecipientCommands: multi.length, actualSingleRecipientCommands: commandRows.length - multi.length,
      specifiedPerRecipientModelSplittingDelta: 0,
      note: 'Under the specified d=commander-to-actual-recipient formula and fixed issue times/positions, mathematically splitting a group into singleton orders leaves each recipient d and T unchanged. This is not implementation-free: 109 of 2,955 non-empty V2 decision batches would exceed the 40-command batch cap, and changing grouping can alter centroid-derived order.formation/home/offset writes. A hypothetical group-centroid timer would also differ; see unitIndependentVsGroupCenterUniform.',
      recipientEventsIfMultiCommandsSplitToSingletons: recipientRows.length, extraCommandsIfSplit: recipientRows.length - commandRows.length,
    },
  };
}
// Action impact and update intervals. Direction is explicit:
// byPrecedingCommandAction groups the earlier event A of an A->B pair;
// byFollowingCommandAction groups the later event B of that same pair.
// Both partitions cover all 49,811 completed adjacent pairs exactly once.
const byPrecedingCommandAction = [], byFollowingCommandAction = [];
for (const action of [...new Set(recipientRows.map((e) => e.action))].sort()) {
  const ee = recipientRows.filter((e) => e.action === action);
  const asPredecessor = ee.filter((e) => e.hasNext === true);
  const asSuccessor = ee.filter((e) => e.previousAction !== null);
  const pre = { action, acceptedRecipientEvents: ee.length, completedOutgoingPairs: asPredecessor.length,
    commandsWithAnyOutgoingPair: new Set(asPredecessor.map((e) => e.matchId + ':' + e.commandSeq)).size,
    meanDistance: r(mean(ee.map((e) => e.distance))),
    intervalToNextSec: summarize(asPredecessor.map((e) => e.intervalToNextSec)),
    noNextWithinWholeMatch: ee.length - asPredecessor.length };
  const follow = { action, acceptedRecipientEvents: ee.length, completedIncomingPairs: asSuccessor.length,
    commandsWithAnyIncomingPair: new Set(asSuccessor.map((e) => e.matchId + ':' + e.commandSeq)).size,
    meanDistance: r(mean(ee.map((e) => e.distance))),
    intervalFromPreviousSec: summarize(asSuccessor.map((e) => e.intervalFromPreviousSec)),
    firstExternalOrNoPrevious: ee.length - asSuccessor.length };
  for (const mm of MODELS) {
    pre['meanInterpolated' + mm.id] = r(mean(ee.map((e) => e['T' + mm.id])));
    pre['p90Interpolated' + mm.id] = summarize(ee.map((e) => e['T' + mm.id])).p90;
    pre['pendingAtNext' + mm.id] = asPredecessor.filter((e) => e['pendingAtNext' + mm.id]).length;
    pre['pendingAtNextShare' + mm.id] = ratio(pre['pendingAtNext' + mm.id], asPredecessor.length);
    pre['pendingAtNextTick' + mm.id] = asPredecessor.filter((e) => e['pendingAtNextTick' + mm.id]).length;
    pre['pendingAtNextTickShare' + mm.id] = ratio(pre['pendingAtNextTick' + mm.id], asPredecessor.length);
    pre['nextOvertakesPrevious' + mm.id] = asPredecessor.filter((e) => e['nextOvertakesPrevious' + mm.id]).length;
    pre['nextOvertakesPreviousTick' + mm.id] = asPredecessor.filter((e) => e['nextOvertakesPreviousTick' + mm.id]).length;
    follow['meanInterpolated' + mm.id] = r(mean(ee.map((e) => e['T' + mm.id])));
    follow['previousPending' + mm.id] = asSuccessor.filter((e) => e['previousPending' + mm.id]).length;
    follow['previousPendingShare' + mm.id] = ratio(follow['previousPending' + mm.id], asSuccessor.length);
    follow['previousPendingTick' + mm.id] = asSuccessor.filter((e) => e['previousPendingTick' + mm.id]).length;
    follow['previousPendingTickShare' + mm.id] = ratio(follow['previousPendingTick' + mm.id], asSuccessor.length);
    follow['previousOvertaken' + mm.id] = asSuccessor.filter((e) => e['overtake' + mm.id]).length;
    follow['previousOvertakenTick' + mm.id] = asSuccessor.filter((e) => e['overtakeTick' + mm.id]).length;
  }
  pre.nextActionCounts = asPredecessor.reduce((o, e) => { o[e.nextAction] = (o[e.nextAction] || 0) + 1; return o; }, {});
  follow.previousActionCounts = asSuccessor.reduce((o, e) => { o[e.previousAction] = (o[e.previousAction] || 0) + 1; return o; }, {});
  byPrecedingCommandAction.push(pre); byFollowingCommandAction.push(follow);
}
writeCsv(path.join(ANALYSIS, 'latency-impact-by-preceding-action.csv'), Object.keys(byPrecedingCommandAction[0]), byPrecedingCommandAction);
writeCsv(path.join(ANALYSIS, 'latency-impact-by-following-action.csv'), Object.keys(byFollowingCommandAction[0]), byFollowingCommandAction);
// Weighting sensitivity for delays.
const weighting = {};
for (const mm of MODELS) {
  const cmdMeansT = commandRows.map((c) => c['mean' + mm.id]);
  const perMatch = config.matchList.map((m) => {
    const ee = recipientRows.filter((e) => e.matchId === m.matchId);
    return { mean: mean(ee.map((e) => e['T' + mm.id])), meanTick: mean(ee.map((e) => e['tickDelay' + mm.id])) };
  });
  weighting[mm.id] = { commandEqual: summarize(cmdMeansT), unitEventEqual: summarize(recipientRows.map((e) => e['T' + mm.id])), matchEqualOfMatchMeansSeconds: summarize(perMatch.map((x) => x.mean)), tick: { commandEqual: summarize(commandRows.map((c) => c['tick' + mm.id + 'Mean'])), unitEventEqual: summarize(recipientRows.map((e) => e['tickDelay' + mm.id])) } };
}
const summary = {
  schema: 'd011-latency-projection/2-revised', generatedAt: new Date().toISOString(),
  status: 'STATIC OFFLINE PROJECTION ONLY — actual simulations executed every command immediately; no latency, cancellation, retry or reordering was applied.',
  definitions: {
    d: '2D Euclidean distance (x,z) at issue moment from the commander to each actual recipient of the accepted unit_order; commander self-orders excluded.',
    models: MODELS.map((m) => ({ id: m.id, name: m.name, formula: `T${m.id[1]}(d)=min(${m.cap.toFixed(2)}, max(0,d-15)*${m.slope.toFixed(3)}) seconds`, maxTicks: Math.round(m.cap * 30) })),
    tickProjection: 'diagnostic-only Math.round(T(d)*30); arrival tick = issueTick + round(T*30); not a proposed formal engine rule',
    issueTime: 'game.elapsed at the synchronous applyAgentCommand call, 30 Hz; arrivalTime=issueTime+T (continuous)',
    unitOfAnalysis: 'actual unit recipient-event (each command contributes one event per actualRecipientId); a 15-person order is one command and 15 recipient-events',
    terminalTime: 'unmodified native match terminal elapsed time; safety-limit terminations (none observed) would not be valid terminal events',
  },
  counts: { diagnosticMatches: config.matchList.length, eligibleCommands: commandRows.length, recipientEvents: recipientRows.length, multiRecipientCommands: commandRows.filter((c) => c.actualRecipients >= 2).length, singleRecipientCommands: commandRows.filter((c) => c.actualRecipients === 1).length, mixedTypeCommands: 0, unitTargetedRecipientEvents: recipientRows.filter((e) => e.targetUnitId !== null).length },
  modelMetrics: statsModel,
  byType: latencyByType, byAgent: latencyByAgent, weighting,
  specialByModel: special,
  actionImpact: {
    definitions: {
      precedingAction: 'Group earlier command A of each completed adjacent pair A->B; pendingAtNext is A.arrivalTime > B.issueTime (continuous) or A.arrivalTick > B.issueTick. This answers which command was still in transit when the next command was issued.',
      followingAction: 'Group later command B of each completed adjacent pair A->B; previousPending is A.arrivalTime > B.issueTime. This answers what action B was issued while a previous command was still in transit.',
      interval: 'intervalToNextSec on A = (B.tick-A.tick)/30; intervalFromPreviousSec on B is the same pair and is never read for a preceding-action percentile. All completed adjacent pairs are counted once per orientation; both partitions sum to 49,811.',
    },
    byPrecedingCommandAction, byFollowingCommandAction,
  },
  warnings: [
    'Static replay of original immediate execution traces only.',
    'Do not interpret projected delay as actual win/loss change, actual failure rate, real casualties, or strategy-strength change.',
    'No delayed commands were queued, dropped, cancelled, or simulated. Death and terminal comparisons use observed immediate-run event timestamps purely as static counterfactuals.',
  ],
};
fs.writeFileSync(path.join(ANALYSIS, 'latency-summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ counts: summary.counts, models: Object.fromEntries(Object.entries(statsModel).map(([k, v]) => [k, { seconds: v.continuousSeconds, ticks: v.tickProjection }])), special: Object.fromEntries(Object.entries(special).map(([k, v]) => [k, { pending: v.previousStillInTransit.share, pendingMaxDepth: v.maxPendingDepth, overtake: v.newArrivalEarlierThanOld.share, deadTarget: v.targetDeadBeforeArrival.share, deadTargetN: v.targetDeadBeforeArrival.count, deadUnit: v.recipientDeadBeforeArrival.share, afterTerminal: v.arrivalAfterTerminal.share, spread: v.withinCommandArrivalSpread.continuousSeconds, centerDiffMean: v.unitIndependentVsGroupCenterUniform.differenceCenterMinusIndividualMeanT.mean }])), weighting }, null, 2));
