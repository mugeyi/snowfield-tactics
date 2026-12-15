// Normalize the instrumented command events and compute the command-side metrics.
import fs from 'node:fs';
import path from 'node:path';
import {
  RAW, ANALYSIS, TYPE_ORDER, ACTION_ORDER, DIST_BINS, r, loadCore, readTelemetry, readSamples,
  agentLabel, summarize, percentile, ratio, distanceBins, writeCsv, mean, gzipFile,
} from './d01_data.mjs';
const { config, runs, metaById } = loadCore();
function targetUnitId(o) { return o && o.target && o.target.unitId != null ? o.target.unitId : (o && o.targetUnitId != null ? o.targetUnitId : null); }
function sameTarget(a, b) { return JSON.stringify(a && a.target || null) === JSON.stringify(b && b.target || null); }
function classify(prev, next) {
  if (!next) return 'no_effective_order';
  if (!prev) return 'initial_order';
  if (prev.action !== next.action) return 'action_changed';
  const ptu = targetUnitId(prev), ntu = targetUnitId(next);
  if (ptu !== ntu) return 'target_unit_changed';
  if (!sameTarget(prev, next)) {
    if (ptu !== null) return 'tracking_same_unit_moved';
    const pt = prev.target || null, nt = next.target || null;
    const pcoord = pt && pt.x !== undefined && pt.z !== undefined ? [pt.x, pt.z] : null;
    const ncoord = nt && nt.x !== undefined && nt.z !== undefined ? [nt.x, nt.z] : null;
    return JSON.stringify(pcoord) === JSON.stringify(ncoord) ? 'target_selector_changed' : 'target_point_changed';
  }
  if ((prev.formation || null) !== (next.formation || null)) return 'formation_context_changed';
  if (JSON.stringify(prev.direction || null) !== JSON.stringify(next.direction || null)) return 'direction_context_changed';
  if ((prev.locked || false) !== (next.locked || false)) return 'other_parameter_changed';
  return 'repeat_same_intent';
}
const PUBLIC_REPEAT = new Set(['repeat_same_intent', 'formation_context_changed', 'direction_context_changed', 'other_parameter_changed']);
const PHASES = [
  { key: 'P1', label: '0–15s', lo: 0, hi: 15 }, { key: 'P2', label: '15–30s', lo: 15, hi: 30 },
  { key: 'P3', label: '30–60s', lo: 30, hi: 60 }, { key: 'P4', label: '60–120s', lo: 60, hi: 120 },
  { key: 'P5', label: '>120s', lo: 120, hi: Infinity },
];
function phaseOf(time) { return PHASES.find((p) => time >= p.lo && time < p.hi); }
const allRecipient = [], allCommands = [], matchRows = [], durationsByType = [];
const tempRoot = path.join(ANALYSIS, '_command-events.tmp');
fs.mkdirSync(path.dirname(tempRoot), { recursive: true });
let eventsOut = null, headerWritten = false;
const eventHeaders = ['matchId','pairId','seed','orientation','side','agentKey','agentStrategyId','agentId','runtimeAgentId','opponentKey','decisionNumber','commandSeq','clientOrderId','tick','time','issueTick','issueTime','phase','commandType','action','formation','targetUnitId','previousTargetUnitId','unitId','recipientType','distance','latencyEligible','orderVersion','requestedUnitIds','actualRecipientIds','recipientPositions','commanderPosition','previousAction','nextAction','previousEffectiveOrder','newEffectiveOrder','transitionClass','publicIntentRepeat','strictRepeat','becameEffectiveAtUpdate','overwrittenSameTick','immediateEffective','immediateEffectiveChanged','homeChanged','formationTargetChanged','formationOffsetChanged','formationChanged','hasPrevious','hasNext','durationFromPreviousEffectiveSec','durationToNextEffectiveSec','durationRightCensored','durationCensoredAtSec','censoredReason'];
const commandRows = [];
const telemetryBy = new Map();
for (const m of config.matchList) {
  const meta = metaById.get(m.matchId); const tr = readTelemetry(m.matchId); telemetryBy.set(m.matchId, tr);
  const res = JSON.parse(fs.readFileSync(path.join(RAW, 'diagnostic', m.matchId + '.result.json'), 'utf8'));
  const terminalTick = res.termination.actualTick, terminalTime = res.termination.elapsedSeconds;
  const effByTick = new Map();
  for (const ev of tr.effective) {
    if (!effByTick.has(ev.tick)) effByTick.set(ev.tick, new Map());
    effByTick.get(ev.tick).set(ev.unitId, ev.after);
  }
  const timeline = new Map();
  for (const ev of tr.effective) { if (!timeline.has(ev.unitId)) timeline.set(ev.unitId, []); timeline.get(ev.unitId).push(ev); }
  for (const a of timeline.values()) a.sort((x, y) => x.tick - y.tick || x.seq - y.seq);
  const externalSeen = new Set();
  const deathBy = new Map(tr.unitDeaths.map((d) => [d.unitId, d]));
  const versionToSeq = new Map();
  for (const c of tr.commands) if (c.orderVersion != null) versionToSeq.set(c.orderVersion, c.seq);
  let unitEventCount = 0, allRowCount = 0;
  for (const cmd of tr.commands) {
    const ctx = { matchId: m.matchId, pairId: m.pairId, seed: m.seed, orientation: m.orientation,
      side: cmd.side, agentKey: m.playerKey === (cmd.side === 'player' ? m.playerKey : m.enemyKey) ? (cmd.side === 'player' ? m.playerKey : m.enemyKey) : (cmd.side === 'player' ? m.playerKey : m.enemyKey),
      opponentKey: cmd.side === 'player' ? m.enemyKey : m.playerKey,
      agentId: cmd.agentId,
      runtimeAgentId: cmd.agentId,
      agentStrategyId: cmd.side === 'player' ? meta.playerStrategy.id : meta.enemyStrategy.id,
      agentFile: cmd.side === 'player' ? meta.playerFile : meta.enemyFile,
    };
    const phase = phaseOf(cmd.time);
    const rows = [];
    for (const id of cmd.actualRecipientIds) {
      const prev = cmd.previousEffectiveOrder[id] || null, next = cmd.newEffectiveOrder[id] || null;
      const seenKey = cmd.side + ':' + id;
      const isFirstExternal = cmd.latencyEligible && !externalSeen.has(seenKey);
      const cls = isFirstExternal ? 'first_external_order' : classify(prev, next);
      if (cmd.latencyEligible) externalSeen.add(seenKey);
      const final = effByTick.get(cmd.tick)?.get(id) || null;
      const immediateMatches = !!(cmd.orderVersion != null && next && next.version === cmd.orderVersion);
      const becameAtUpdate = !!(cmd.orderVersion != null && final && final.version === cmd.orderVersion);
      const overwrittenSameTick = immediateMatches && !becameAtUpdate && !!final && final.version > cmd.orderVersion;
      const flags = cmd.recipientStateChangeFlags[id] || {};
      const death = deathBy.get(id);
      const row = {
        ...ctx, decisionNumber: cmd.decisionNumber, commandSeq: cmd.seq, clientOrderId: cmd.clientOrderId,
        tick: cmd.tick, time: cmd.time, issueTick: cmd.tick, issueTime: cmd.time, phase: phase.key, commandType: cmd.commandType, action: cmd.action,
        formation: cmd.formation, targetUnitId: targetUnitId(next), previousTargetUnitId: targetUnitId(prev),
        unitId: id, recipientType: cmd.recipientTypes[id], distance: cmd.commanderToRecipientDistance[id],
        orderVersion: cmd.orderVersion, latencyEligible: cmd.latencyEligible, requestedUnitIds: cmd.requestedUnitIds, actualRecipientIds: cmd.actualRecipientIds,
        recipientPositions: cmd.recipientPositions, commanderPosition: cmd.commanderPosition,
        previousAction: prev ? prev.action : null, nextAction: next ? next.action : null,
        previousEffectiveOrder: prev, newEffectiveOrder: next,
        transitionClass: cls, publicIntentRepeat: PUBLIC_REPEAT.has(cls), strictRepeat: cls === 'repeat_same_intent',
        becameEffectiveAtUpdate: becameAtUpdate, overwrittenSameTick,
        immediateEffective: immediateMatches, immediateEffectiveChanged: !!(flags.effectiveOrderChanged),
        homeChanged: !!flags.homeChanged, formationTargetChanged: !!flags.formationTargetChanged,
        formationOffsetChanged: !!flags.formationOffsetChanged, formationChanged: !!flags.formationChanged,
        overwrittenBySeq: overwrittenSameTick ? versionToSeq.get(final.version) ?? null : null,
        durationToNextEffectiveSec: null, durationFromPreviousEffectiveSec: null,
        durationRightCensored: null, durationCensoredAtSec: null, censoredReason: null,
      };
      if (cmd.latencyEligible && becameAtUpdate) {
        const list = timeline.get(id) || [];
        const idx = list.findIndex((e) => e.tick === cmd.tick && e.after && e.after.version === cmd.orderVersion);
        if (idx >= 0) {
          if (idx + 1 < list.length) row.durationToNextEffectiveSec = (list[idx + 1].tick - cmd.tick) / 30;
          else {
            row.durationRightCensored = true;
            const end = death ? death.tick : terminalTick;
            row.durationCensoredAtSec = Math.max(0, (end - cmd.tick) / 30);
            row.censoredReason = death && death.tick < terminalTick ? 'unit_died_before_terminal'
              : death && death.tick === terminalTick ? 'unit_died_on_terminal_tick'
              : 'unit_alive_at_terminal';
          }
        }
      }
      rows.push(row); allRecipient.push(row); allRowCount++; if (cmd.latencyEligible) unitEventCount++;
    }
    const vals = rows.map((r0) => r0.distance).filter((x) => x !== null && x !== undefined && Number.isFinite(x));
    const classCounts = {};
    for (const rr of rows) classCounts[rr.transitionClass] = (classCounts[rr.transitionClass] || 0) + 1;
    const classes = Object.keys(classCounts);
    const cmdRow = {
      ...ctx, decisionNumber: cmd.decisionNumber, seq: cmd.seq, clientOrderId: cmd.clientOrderId,
      tick: cmd.tick, time: cmd.time, phase: phase.key, commandType: cmd.commandType, action: cmd.action,
      formation: cmd.formation, group: cmd.group, requestedCount: cmd.requestedUnitIds.length,
      validatorCount: Array.isArray(cmd.validatorUnitIds) ? cmd.validatorUnitIds.length : null,
      actualRecipients: rows.length, orderVersion: cmd.orderVersion, latencyEligible: cmd.latencyEligible,
      actualRecipientIds: rows.map((x) => x.unitId),
      recipientTypes: Object.fromEntries(rows.map((x) => [x.unitId, x.recipientType])),
      applied: cmd.applied, commanderX: cmd.commanderPosition ? cmd.commanderPosition.x : null,
      commanderZ: cmd.commanderPosition ? cmd.commanderPosition.z : null,
      targetType: cmd.target && cmd.target.type || null, targetUnitId: cmd.target && cmd.target.unitId != null ? cmd.target.unitId : null,
      targetX: cmd.target && Number.isFinite(cmd.target.x) ? cmd.target.x : null,
      targetZ: cmd.target && Number.isFinite(cmd.target.z) ? cmd.target.z : null,
      meanDistance: vals.length ? mean(vals) : null, minDistance: vals.length ? Math.min(...vals) : null,
      maxDistance: vals.length ? Math.max(...vals) : null,
      commandClass: classes.length === 1 ? classes[0] : (classes.length ? 'mixed' : 'no_recipients'),
      commandClassDetail: classCounts,
      effectiveRecipients: rows.filter((x) => x.becameEffectiveAtUpdate).length,
      overwrittenRecipients: rows.filter((x) => x.overwrittenSameTick).length,
      overwrittenAny: rows.some((x) => x.overwrittenSameTick),
      immediateEffectiveRecipients: rows.filter((x) => x.immediateEffective).length,
      strictRepeatRecipients: rows.filter((x) => x.strictRepeat).length,
      publicIntentRepeatRecipients: rows.filter((x) => x.publicIntentRepeat).length,
      homeChangedRecipients: rows.filter((x) => x.homeChanged).length,
      formationTargetChangedRecipients: rows.filter((x) => x.formationTargetChanged).length,
      formationOffsetChangedRecipients: rows.filter((x) => x.formationOffsetChanged).length,
      formationChangedRecipients: rows.filter((x) => x.formationChanged).length,
      becameEffectiveAny: rows.some((x) => x.becameEffectiveAtUpdate),
    };
    allCommands.push(cmdRow); commandRows.push(cmdRow);
  }
  const rt = res.runtime;
  matchRows.push({
    matchId: m.matchId, pairId: m.pairId, seed: m.seed, orientation: m.orientation,
    playerKey: m.playerKey, enemyKey: m.enemyKey,
    winner: res.outcome.winner, endReason: res.outcome.endReason, endSource: res.termination.source,
    actualTick: terminalTick, elapsedSeconds: r(terminalTime),
    commandsAll: tr.commands.length, commandsUnit: tr.commands.filter((c) => c.commandType === 'unit_order').length,
    commandsCommander: tr.commands.filter((c) => c.commandType === 'commander_order' || (c.commandType === 'order' && c.group === 'commander')).length,
    recipientEvents: unitEventCount, acceptedRecipientRowsIncludingCommander: allRowCount, decisionsPlayer: rt.player.decisions, decisionsEnemy: rt.enemy.decisions,
    acceptedPlayer: rt.player.acceptedCommands, acceptedEnemy: rt.enemy.acceptedCommands,
    commanderOrdersPlayer: rt.player.commanderOrders, commanderOrdersEnemy: rt.enemy.commanderOrders,
    rejectedBatches: rt.player.rejectedBatches + rt.enemy.rejectedBatches, rejectedCommands: rt.player.rejectedCommands + rt.enemy.rejectedCommands,
    errors: rt.player.errors + rt.enemy.errors,
    intervalsCompleted: tr.commands.filter((c) => c.commandType === 'unit_order').length,
  });
}
allRecipient.sort((a, b) => a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : a.commandSeq - b.commandSeq || a.unitId - b.unitId);
allCommands.sort((a, b) => a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : a.seq - b.seq);
// Construct each same-unit adjacent pair exactly once. A carries the interval
// to B; B carries the interval from A. Null is missing, never zero.
const adjacentPairs = [];
for (const m of config.matchList) {
  for (const side of ['player', 'enemy']) {
    const byUnit = new Map();
    for (const e of allRecipient.filter((x) => x.matchId === m.matchId && x.side === side && x.latencyEligible)) {
      if (!byUnit.has(e.unitId)) byUnit.set(e.unitId, []);
      byUnit.get(e.unitId).push(e);
    }
    for (const list of byUnit.values()) {
      list.sort((a, b) => a.tick - b.tick || a.commandSeq - b.commandSeq);
      for (let i = 0; i < list.length; i++) {
        list[i].hasPrevious = i > 0; list[i].hasNext = i + 1 < list.length;
        if (i > 0) list[i].durationFromPreviousEffectiveSec = (list[i].tick - list[i - 1].tick) / 30;
        if (i + 1 < list.length) {
          list[i].durationToNextEffectiveSec = (list[i + 1].tick - list[i].tick) / 30;
          adjacentPairs.push({ ...list[i], nextTick: list[i + 1].tick, nextTime: list[i + 1].time,
            intervalSec: (list[i + 1].tick - list[i].tick) / 30, nextAction: list[i + 1].action,
            nextCommandSeq: list[i + 1].commandSeq, nextTransitionClass: list[i + 1].transitionClass });
        }
      }
    }
  }
}
for (const m of matchRows) {
  m.intervalsCompleted = adjacentPairs.filter((p) => p.matchId === m.matchId).length;
  m.tailRecordsWithoutSubsequentExternalCommand = allRecipient.filter((e) => e.matchId === m.matchId && e.latencyEligible && !e.hasNext).length;
}
// Split ordinary-unit recipient events from commander self-order rows.
// command-events.csv.gz: 51,611 ordinary-unit recipient events only.
// commander-order-events.csv.gz: 1,357 commander self-order recipient rows.
const ordinaryRecipientRows = allRecipient.filter((e) => e.latencyEligible);
const commanderRecipientRows = allRecipient.filter((e) => !e.latencyEligible);
writeCsv(path.join(ANALYSIS, '_command-events.tmp.csv'), eventHeaders, ordinaryRecipientRows);
gzipFile(path.join(ANALYSIS, '_command-events.tmp.csv'), path.join(ANALYSIS, 'command-events.csv.gz'));
writeCsv(path.join(ANALYSIS, '_commander-order-events.tmp.csv'), eventHeaders, commanderRecipientRows);
gzipFile(path.join(ANALYSIS, '_commander-order-events.tmp.csv'), path.join(ANALYSIS, 'commander-order-events.csv.gz'));
const commandHeaders = Object.keys(allCommands[0]);
writeCsv(path.join(ANALYSIS, '_commands.tmp.csv'), commandHeaders, allCommands);
gzipFile(path.join(ANALYSIS, '_commands.tmp.csv'), path.join(ANALYSIS, 'commands.csv.gz'));
writeCsv(path.join(ANALYSIS, 'match-command-summary.csv'), Object.keys(matchRows[0]), matchRows);

const unitEvents = allRecipient.filter((e) => e.distance !== null && e.distance !== undefined);
const combatCommands = allCommands.filter((c) => c.latencyEligible);
const commanderCommands = allCommands.filter((c) => c.commandType === 'commander_order' || (c.commandType === 'order' && c.group === 'commander'));
function countMap(rows, keyFn) { const o = {}; for (const row of rows) { const k = keyFn(row); if (k !== null && k !== undefined) o[k] = (o[k] || 0) + 1; } return o; }
function statsBy(rows, valueKey, keys) {
  const map = new Map();
  for (const row of rows) {
    const k = keys.map((x) => row[x] ?? '').join('|');
    if (!map.has(k)) map.set(k, { key: Object.fromEntries(keys.map((x) => [x, row[x] ?? null])), values: [] });
    if (row[valueKey] !== null && row[valueKey] !== undefined) map.get(k).values.push(row[valueKey]);
  }
  return Array.from(map.values()).map((g) => ({ ...g.key, ...summarize(g.values) }));
}
const intervalCompleted = [];
for (const side of ['player', 'enemy']) {
  for (const m of config.matchList) {
    const events = unitEvents.filter((e) => e.matchId === m.matchId && e.side === side).sort((a, b) => a.tick - b.tick || a.commandSeq - b.commandSeq || a.unitId - b.unitId);
    const byUnit = new Map();
    for (const e of events) { if (!byUnit.has(e.unitId)) byUnit.set(e.unitId, []); byUnit.get(e.unitId).push(e); }
    for (const list of byUnit.values()) for (let i = 0; i + 1 < list.length; i++) intervalCompleted.push({ ...list[i], nextTick: list[i + 1].tick, nextTime: list[i + 1].time, updateIntervalSec: (list[i + 1].tick - list[i].tick) / 30, nextAction: list[i + 1].action, nextCommandSeq: list[i + 1].commandSeq });
  }
}
const deltaEvents = (r) => r.time;
const phaseSet = PHASES.map((p) => p.key);
function classSummary(rows) {
  const counts = countMap(rows, (x) => x.transitionClass);
  return { total: rows.length, counts, shares: Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, ratio(n, rows.length)])), publicIntentRepeat: rows.filter((x) => x.publicIntentRepeat).length, publicIntentRepeatShare: ratio(rows.filter((x) => x.publicIntentRepeat).length, rows.length), strictRepeat: rows.filter((x) => x.strictRepeat).length, strictRepeatShare: ratio(rows.filter((x) => x.strictRepeat).length, rows.length) };
}
function weightRates(metricCountKey, commandWeightKey, eventWeightKey = 'recipientEvents') {
  const rates = matchRows.map((m) => ({ n: m[metricCountKey], rate: m[metricCountKey] / m.elapsedSeconds, seconds: m.elapsedSeconds, cw: commandWeightKey ? m[commandWeightKey] : 0, ew: eventWeightKey ? m[eventWeightKey] : 0 }));
  const totalN = rates.reduce((s, x) => s + x.n, 0), totalT = rates.reduce((s, x) => s + x.seconds, 0), totalCw = rates.reduce((s, x) => s + x.cw, 0), totalEw = rates.reduce((s, x) => s + x.ew, 0);
  return { matchEqual: r(mean(rates.map((x) => x.rate))),
    commandEqual: totalCw ? r(rates.reduce((s, x) => s + x.cw * x.rate, 0) / totalCw) : null,
    unitEventEqual: totalEw ? r(rates.reduce((s, x) => s + x.ew * x.rate, 0) / totalEw) : null,
    pooled: r(totalN / totalT) };
}
const weighting = {
  definitions: {
    commandEqual: 'each accepted unit-order command has equal weight; rates weight each match by its command count',
    unitEventEqual: 'each actual recipient-event has equal weight; rates weight each match by its recipient-event count',
    matchEqual: 'compute the statistic per match, then take the arithmetic mean of the 18 match values',
    sizeBiasedCoverage: 'unitEventEqual coverage is the mean command recipient count experienced by a randomly selected recipient-event',
  },
  acceptedCommands: { commandEqual: allCommands.length, unitEventEqual: allRecipient.length, matchEqual: matchRows.length },
  ratesPerSecond: {
    allAccepted: weightRates('commandsAll', 'commandsAll', 'recipientEvents'), combatOrders: weightRates('commandsUnit', 'commandsUnit', 'recipientEvents'), commanderSelfOrders: weightRates('commandsCommander', 'commandsCommander', null), actualRecipientEvents: weightRates('recipientEvents', 'commandsUnit', 'recipientEvents'),
  },
  commandsPerDecision: (() => {
    const rows = matchRows.map((m) => ({ ...m, allPerDecision: m.commandsAll / (m.decisionsPlayer + m.decisionsEnemy), combatPerDecision: m.commandsUnit / (m.decisionsPlayer + m.decisionsEnemy) }));
    function agg(key) {
      const totalDec = rows.reduce((s, m) => s + m.decisionsPlayer + m.decisionsEnemy, 0);
      const totalCmd = rows.reduce((s, m) => s + m.commandsAll, 0), totalEvents = rows.reduce((s, m) => s + m.recipientEvents, 0);
      return { commandEqual: r(rows.reduce((s, m) => s + m.commandsAll * (m[key] || 0), 0) / totalCmd),
        unitEventEqual: r(rows.reduce((s, m) => s + m.recipientEvents * (m[key] || 0), 0) / totalEvents),
        matchEqual: r(mean(rows.map((m) => m[key]))), pooled: r(rows.reduce((s, m) => s + (key === 'allPerDecision' ? m.commandsAll : m.commandsUnit), 0) / totalDec) };
    }
    return { allAcceptedPerDecision: agg('allPerDecision'), unitOrdersPerDecision: agg('combatPerDecision'), note: 'For this per-match ratio, commandEqual weights each match by all accepted commands; unitEventEqual weights by actual unit recipient-events; matchEqual is unweighted across the 18 matches; pooled is sum(nominator)/sum(decisions).' };
  })(),
  coverage: (() => {
    const cmdValues = combatCommands.map((c) => c.actualRecipients);
    const commandIndex = new Map(combatCommands.map((c) => [c.matchId + ':' + c.seq, c]));
    const eventWeighted = unitEvents.map((e) => commandIndex.get(e.matchId + ':' + e.commandSeq).actualRecipients);
    const perMatch = config.matchList.map((m) => mean(combatCommands.filter((c) => c.matchId === m.matchId).map((c) => c.actualRecipients)));
    return { commandEqual: summarize(cmdValues), unitEventEqualSizeBiased: summarize(eventWeighted), matchEqual: { n:18, mean: r(mean(perMatch)), perMatchMean: perMatch.map(r) } };
  })(),
  recipientDistanceMeters: (() => {
    const commandMeans = combatCommands.map((c) => c.meanDistance).filter((x) => x !== null);
    const perMatchMean = config.matchList.map((m) => mean(unitEvents.filter((e) => e.matchId === m.matchId).map((e) => e.distance)));
    const perMatchCommandMean = config.matchList.map((m) => mean(combatCommands.filter((c) => c.matchId === m.matchId).map((c) => c.meanDistance)));
    const dist = distanceBins(unitEvents.map((e) => e.distance));
    const cmdDist = distanceBins(commandMeans);
    return { commandEqual: summarize(commandMeans), unitEventEqual: summarize(unitEvents.map((e) => e.distance)), matchEqual: { eventMeanOfMatchMeans: summarize(perMatchMean), commandMeanOfMatchMeans: summarize(perMatchCommandMean), note:'n=18 match means; percentiles are across match means' }, distribution: { unitEventEqual: dist, commandMean: cmdDist } };
  })(),
};
const completedDurations = allRecipient.filter((e) => e.durationToNextEffectiveSec !== null).map((e) => e.durationToNextEffectiveSec);
const censoredDur = allRecipient.filter((e) => e.durationRightCensored === true);
const durByType = TYPE_ORDER.map((type) => ({ type, ...summarize(allRecipient.filter((e) => e.recipientType === type && e.durationToNextEffectiveSec !== null).map((e) => e.durationToNextEffectiveSec)) }));
const durByAction = Object.keys(countMap(allRecipient, (e) => e.action)).sort().map((action) => ({ action, ...summarize(allRecipient.filter((e) => e.action === action && e.durationToNextEffectiveSec !== null).map((e) => e.durationToNextEffectiveSec)), censored: allRecipient.filter((e) => e.action === action && e.durationRightCensored).length }));
writeCsv(path.join(ANALYSIS, 'duration-by-type.csv'), Object.keys(durByType[0]), durByType);
writeCsv(path.join(ANALYSIS, 'duration-by-action.csv'), Object.keys(durByAction[0]), durByAction);
const stateEffectByAction = {};
for (const action of Object.keys(countMap(combatCommands, (c) => c.action))) {
  const cc = combatCommands.filter((c) => c.action === action), ee = unitEvents.filter((e) => e.action === action);
  stateEffectByAction[action] = {
    commands: cc.length, recipientEvents: ee.length,
    commandsWithAnyHomeChange: cc.filter((c) => c.homeChangedRecipients > 0).length,
    commandsWithAnyFormationTargetChange: cc.filter((c) => c.formationTargetChangedRecipients > 0).length,
    commandsWithAnyFormationOffsetChange: cc.filter((c) => c.formationOffsetChangedRecipients > 0).length,
    recipientHomeChanged: ee.filter((e) => e.homeChanged).length, recipientFormationTargetChanged: ee.filter((e) => e.formationTargetChanged).length,
    recipientFormationOffsetChanged: ee.filter((e) => e.formationOffsetChanged).length, recipientFormationChanged: ee.filter((e) => e.formationChanged).length,
  };
}
const summary = {
  schema: 'd011-command-analysis/2-revised', generatedAt: new Date().toISOString(),
  counts: {
    acceptedCommands: allCommands.length, unitCommandsLatencyEligible: combatCommands.length, commanderSelfOrders: commanderCommands.length,
    allRecipientRowsIncludingCommanderSelf: allRecipient.length, actualUnitRecipientEvents: unitEvents.length,
    commandEventsCsvRowsOrdinaryUnitOnly: ordinaryRecipientRows.length, commanderOrderEventsCsvRows: commanderRecipientRows.length,
    byCommandType: countMap(allCommands, (c) => c.commandType), byAction: countMap(allCommands, (c) => c.action),
    rejectedBatches: matchRows.reduce((s, m) => s + m.rejectedBatches, 0), rejectedCommands: matchRows.reduce((s, m) => s + m.rejectedCommands, 0), runtimeErrors: matchRows.reduce((s, m) => s + m.errors, 0),
    commandsWithAnyRecipient: combatCommands.filter((c) => c.actualRecipients > 0).length,
    appliedCommands: combatCommands.filter((c) => c.applied).length,
  },
  classificationRules: {
    compared: 'previousEffectiveOrder[unit] immediately before apply versus newEffectiveOrder[unit] immediately after apply (orderFor resolution); the first accepted external unit order of each unit is first_external_order (its before-state is the default hold, not an earlier external command). All remaining comparisons are between two adjacent accepted external commands. Bookkeeping fields version/issuedAt/source/agentId/unitIds ignored as semantically derived/not intent.',
    order: ['first_external_order(default to first external command; excluded from adjacent-external transitions)', 'action_changed', 'target_unit_changed', 'tracking_same_unit_moved(same unitId, x/z changed)', 'target_selector_changed(same x/z, priority/type/radius changed)', 'target_point_changed(x/z changed)', 'formation_context_changed(order.formation changed)', 'direction_context_changed(order.direction changed)', 'other_parameter_changed', 'repeat_same_intent(all compared fields equal)'],
    publicIntentRepeat: 'same action and exact same target payload as previous effective order, regardless of derived direction/formation context; includes repeat_same_intent and derived-context-only changes',
    warning: 'A repeat is semantically identical at issue time, not behavior-neutral: every accepted unit order gets a fresh orderVersion and several actions rewrite homes immediately.',
  },
  commandClassCounts: { recipientEventEqual: classSummary(unitEvents), commandEqual: classSummary(combatCommands.map((c) => ({ transitionClass: c.commandClass, publicIntentRepeat: PUBLIC_REPEAT.has(c.commandClass), strictRepeat: c.commandClass === 'repeat_same_intent' }))), mixedCommands: combatCommands.filter((c) => c.commandClass === 'mixed').length, commandCountsRaw: countMap(combatCommands, (c) => c.commandClass) },
  adjacentExternalTransitions: {
    totalPairs: unitEvents.filter((e) => e.transitionClass !== 'first_external_order').length,
    firstExternalEvents: unitEvents.filter((e) => e.transitionClass === 'first_external_order').length,
    counts: classSummary(unitEvents.filter((e) => e.transitionClass !== 'first_external_order')),
    note: 'TransitionClass on a recipient event B describes A→B relative to the immediately preceding accepted external unit order A. The first external order (default→external) is kept separately and is never called an action change between two external commands.',
  },
  commanderSelfOrders: { count: commanderCommands.length, byAction: countMap(commanderCommands, (c) => c.action), note: 'kept separate from unit-order delay statistics; no commanderToRecipient latency is defined for this row class' },
  overwrittenSameTick: {
    recipientEvents: unitEvents.filter((e) => e.overwrittenSameTick).length, recipientEventsDenominator: unitEvents.length, recipientEventShare: ratio(unitEvents.filter((e) => e.overwrittenSameTick).length, unitEvents.length),
    commandsAnyRecipient: combatCommands.filter((c) => c.overwrittenAny).length, commandsDenominator: combatCommands.length, commandShare: ratio(combatCommands.filter((c) => c.overwrittenAny).length, combatCommands.length),
    recipientEventsNotEffectiveAtUpdate: unitEvents.filter((e) => !e.becameEffectiveAtUpdate).length,
    byAction: Object.fromEntries(Object.keys(countMap(unitEvents, (e) => e.action)).map((a) => { const ee = unitEvents.filter((e) => e.action === a); return [a, { events: ee.length, overwritten: ee.filter((e) => e.overwrittenSameTick).length, share: ratio(ee.filter((e) => e.overwrittenSameTick).length, ee.length) }]; })),
  },
  stateEffectsByAction: stateEffectByAction,
  intervals: {
    adjacentAcceptedCommandIntervalSec: summarize(intervalCompleted.map((x) => x.updateIntervalSec)),
    sameTickIntervalEvents: intervalCompleted.filter((x) => x.updateIntervalSec === 0).length,
    gapsDenominator: intervalCompleted.length, byType: TYPE_ORDER.map((type) => ({ type, ...summarize(intervalCompleted.filter((x) => x.recipientType === type).map((x) => x.updateIntervalSec)) })),
    byAgent: ['apex','minimax','muse'].map((agent) => ({ agent, ...summarize(intervalCompleted.filter((x) => x.agentKey === agent).map((x) => x.updateIntervalSec)) })),
    rightCensoredEventsWithoutNextEffectiveChange: censoredDur.length,
    intervalConstruction: 'Each row in intervalCompleted is the earlier event A with its following same-unit B; intervalSec=(B.tick-A.tick)/30. Raw recipient rows carry durationFromPreviousEffectiveSec on B and durationToNextEffectiveSec on A separately. First external event has no previous interval; last event has no next interval.',
  },
  durationToNextEffectiveChangeSec: {
    completed: summarize(completedDurations), censoredCount: censoredDur.length, completedCount: completedDurations.length,
    note: 'completed gaps only: accepted event that became effective at that tick, to the next effective-order change for the same unit; right-censored at death/terminal excluded from quantiles and reported separately.',
    byType: durByType, byAction: durByAction,
    censoredByReason: countMap(censoredDur, (e) => e.censoredReason),
  },
  farDistanceExposureByType: TYPE_ORDER.map((type) => { const ee = unitEvents.filter((e) => e.recipientType === type); const ds = ee.map((e) => e.distance); return { type, events: ee.length, commands: countMap(combatCommands.filter((c) => c.actualRecipientIds.some((id) => c.recipientTypes[id] === type)), () => type)[type] || 0, distance: summarize(ds), shareGe45m: ratio(ds.filter((d) => d >= 45).length, ds.length), shareGe65m: ratio(ds.filter((d) => d >= 65).length, ds.length), shareGe85m: ratio(ds.filter((d) => d >= 85).length, ds.length), bins: distanceBins(ds) }; }),
  byAgent: ['apex','minimax','muse'].map((agent) => ({ agent, acceptedCommands: allCommands.filter((c) => c.agentKey === agent).length, unitOrders: combatCommands.filter((c) => c.agentKey === agent).length, recipientEvents: unitEvents.filter((e) => e.agentKey === agent).length, distance: summarize(unitEvents.filter((e) => e.agentKey === agent).map((e) => e.distance)), commandClasses: classSummary(unitEvents.filter((e) => e.agentKey === agent)) })),
  weighting,
};
fs.writeFileSync(path.join(ANALYSIS, 'command-summary.json'), JSON.stringify(summary, null, 2) + '\n');
// Additional flat CSVs for per-action/type/agent/phase command indicators.
const byActionRows = Object.keys(countMap(allCommands, (c) => c.action)).sort().map((action) => {
  const cc = combatCommands.filter((c) => c.action === action), ee = unitEvents.filter((e) => e.action === action);
  return { action, commands: combatCommands.filter((c) => c.action === action).length, recipientEvents: ee.length, meanCoverage: r(mean(cc.map((c) => c.actualRecipients))), distanceMean: r(mean(ee.map((e) => e.distance))), distanceMedian: r(summarize(ee.map((e) => e.distance)).median), distanceP90: r(summarize(ee.map((e) => e.distance)).p90), publicIntentRepeatShare: ratio(ee.filter((e) => e.publicIntentRepeat).length, ee.length), strictRepeatShare: ratio(ee.filter((e) => e.strictRepeat).length, ee.length), overwrittenShare: ratio(ee.filter((e) => e.overwrittenSameTick).length, ee.length), medianUpdateIntervalSec: r(summarize(intervalCompleted.filter((x) => x.action === action).map((x) => x.updateIntervalSec)).median) };
});
writeCsv(path.join(ANALYSIS, 'commands-by-action.csv'), Object.keys(byActionRows[0]), byActionRows);
const byTypeRows = TYPE_ORDER.map((type) => {
  const ee = unitEvents.filter((e) => e.recipientType === type), cc = combatCommands.filter((c) => c.actualRecipientIds.some((id) => c.recipientTypes[id] === type));
  const ds = summarize(ee.map((e) => e.distance)), iv = summarize(intervalCompleted.filter((x) => x.recipientType === type).map((x) => x.updateIntervalSec)), du = summarize(ee.filter((e) => e.durationToNextEffectiveSec !== null).map((e) => e.durationToNextEffectiveSec));
  return { recipientType: type, commands: cc.length, recipientEvents: ee.length, meanCoverage: r(mean(cc.map((c) => c.actualRecipients))), distanceMean: ds.mean, distanceMedian: ds.median, distanceP90: ds.p90, distanceP95: ds.p95, publicIntentRepeatShare: ratio(ee.filter((e) => e.publicIntentRepeat).length, ee.length), strictRepeatShare: ratio(ee.filter((e) => e.strictRepeat).length, ee.length), overwrittenShare: ratio(ee.filter((e) => e.overwrittenSameTick).length, ee.length), intervalMeanSec: iv.mean, intervalMedianSec: iv.median, intervalP90Sec: iv.p90, intervalP95Sec: iv.p95, durationMeanSec: du.mean, durationMedianSec: du.median, durationP90Sec: du.p90 };
});
writeCsv(path.join(ANALYSIS, 'commands-by-type.csv'), Object.keys(byTypeRows[0]), byTypeRows);
const byAgentRows = summary.byAgent.map((a) => ({ agent: a.agent, acceptedCommands: a.acceptedCommands, unitOrders: a.unitOrders, recipientEvents: a.recipientEvents, distanceMean: a.distance.mean, distanceMedian: a.distance.median, distanceP90: a.distance.p90, distanceP95: a.distance.p95, publicIntentRepeatShare: a.commandClasses.publicIntentRepeatShare, strictRepeatShare: a.commandClasses.strictRepeatShare }));
writeCsv(path.join(ANALYSIS, 'commands-by-agent.csv'), Object.keys(byAgentRows[0]), byAgentRows);
const byPhaseRows = PHASES.map((p) => { const ee = unitEvents.filter((e) => e.phase === p.key), cc = combatCommands.filter((c) => c.phase === p.key); return { phase: p.key, label: p.label, commands: cc.length, recipientEvents: ee.length, meanCoverage: r(mean(cc.map((c) => c.actualRecipients))), distanceMean: r(mean(ee.map((e) => e.distance))), distanceP90: r(summarize(ee.map((e) => e.distance)).p90), publicIntentRepeatShare: ratio(ee.filter((e) => e.publicIntentRepeat).length, ee.length) }; });
writeCsv(path.join(ANALYSIS, 'commands-by-phase.csv'), Object.keys(byPhaseRows[0]), byPhaseRows);
console.log(JSON.stringify({ counts: summary.counts, commandClassRecipient: summary.commandClassCounts.recipientEventEqual.counts, repeat: summary.commandClassCounts.recipientEventEqual.publicIntentRepeatShare, strict: summary.commandClassCounts.recipientEventEqual.strictRepeatShare, overwritten: summary.overwrittenSameTick, topIntervals: summary.intervals.adjacentAcceptedCommandIntervalSec, durations: { completed: summary.durationToNextEffectiveChangeSec.completed, censored: summary.durationToNextEffectiveChangeSec.censoredCount }, weighting: { distances: weighting.recipientDistanceMeters, rates: weighting.ratesPerSecond } }, null, 2));
