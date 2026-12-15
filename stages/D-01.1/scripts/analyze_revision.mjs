// D-01.1 revision offline analyses (R1–R3 plus strategy confounding).
// Reads ONLY existing raw/ telemetry/samples/results. No simulation, no browser,
// no event-log rewriting, no change to raw or instrumentation.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import {
  RAW, ANALYSIS, TYPE_ORDER, r, loadCore, readTelemetry, readSamples, summarize, ratio, mean, writeCsv,
} from './d01_data.mjs';
const { config, metaById } = loadCore();
const MODELS = [
  { id: 'T1', cap: 1.05, slope: 0.015 }, { id: 'T2', cap: 2.10, slope: 0.030 }, { id: 'T3', cap: 3.15, slope: 0.045 },
];
const A_CAP = 1800;
const AGENTS = ['apex', 'minimax', 'muse'];
const AGENT_LABEL = { apex: 'Apex', minimax: 'MiniMax', muse: 'Muse' };
const delay = (m, d) => Math.min(m.cap, Math.max(0, d - 15) * m.slope);
const tickDelay = (m, d) => Math.round(delay(m, d) * 30);
function countMap(rows, fn) { const o = {}; for (const row of rows) { const k = fn(row); if (k !== null && k !== undefined) o[k] = (o[k] || 0) + 1; } return o; }
function shares(counts, total) { return Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, ratio(n, total)])); }
function targetUnitId(o) { return o && o.target && o.target.unitId != null ? o.target.unitId : (o && o.targetUnitId != null ? o.targetUnitId : null); }
function sameTarget(a, b) { return JSON.stringify(a && a.target || null) === JSON.stringify(b && b.target || null); }
function classifyAdjacent(prev, next) {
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
const orderedActions = ['retreat','defendArea','volley','attackMove','charge','flank','move','holdPosition','focus'];

// Build normalized ordinary-unit recipient rows from the original telemetry.
const baseEvents = [];
const telemetryBy = new Map();
const terminalBy = new Map();
for (const m of config.matchList) {
  const tr = readTelemetry(m.matchId); telemetryBy.set(m.matchId, tr);
  const res = JSON.parse(fs.readFileSync(path.join(RAW, 'diagnostic', m.matchId + '.result.json'), 'utf8'));
  terminalBy.set(m.matchId, res.termination);
  const deathBy = new Map(tr.unitDeaths.map((d) => [d.unitId, d]));
  const seen = new Set();
  for (const cmd of tr.commands) {
    if (!cmd.latencyEligible) continue;
    for (const id of cmd.actualRecipientIds) {
      const prev = cmd.previousEffectiveOrder[id] || null, next = cmd.newEffectiveOrder[id] || null;
      const seenKey = cmd.side + ':' + id;
      const first = !seen.has(seenKey);
      const cls = first ? 'first_external_order' : classifyAdjacent(prev, next);
      seen.add(seenKey);
      const d = cmd.commanderToRecipientDistance[id];
      const e = {
        matchId: m.matchId, pairId: m.pairId, seed: m.seed, orientation: m.orientation, side: cmd.side,
        agentKey: cmd.side === 'player' ? m.playerKey : m.enemyKey, opponentKey: cmd.side === 'player' ? m.enemyKey : m.playerKey,
        decisionNumber: cmd.decisionNumber, commandSeq: cmd.seq, clientOrderId: cmd.clientOrderId,
        tick: cmd.tick, time: cmd.time, action: cmd.action, recipientType: cmd.recipientTypes[id], unitId: id,
        distance: d, target: cmd.target || null, targetX: cmd.target && Number.isFinite(cmd.target.x) ? cmd.target.x : null,
        targetZ: cmd.target && Number.isFinite(cmd.target.z) ? cmd.target.z : null,
        targetUnitId: targetUnitId(next) || null, previousTargetUnitId: targetUnitId(prev) || null,
        previousAction: prev ? prev.action : null, nextAction: next ? next.action : null,
        transitionClass: cls,
        publicIntentRepeat: PUBLIC_REPEAT.has(cls), strictRepeat: cls === 'repeat_same_intent',
        homeChanged: !!(cmd.recipientStateChangeFlags[id] || {}).homeChanged,
        formationTargetChanged: !!(cmd.recipientStateChangeFlags[id] || {}).formationTargetChanged,
        formationOffsetChanged: !!(cmd.recipientStateChangeFlags[id] || {}).formationOffsetChanged,
        formationChanged: !!(cmd.recipientStateChangeFlags[id] || {}).formationChanged,
        deathTick: deathBy.has(id) ? deathBy.get(id).tick : null, deathTime: deathBy.has(id) ? deathBy.get(id).time : null,
        terminalTick: res.termination.actualTick, terminalTime: res.termination.elapsedSeconds, endReason: res.outcome.endReason,
        targetDeath: cmd.target && cmd.target.unitId != null && deathBy.has(cmd.target.unitId) ? deathBy.get(cmd.target.unitId) : null,
      };
      for (const mm of MODELS) {
        const T = delay(mm, d), td = tickDelay(mm, d);
        e['T' + mm.id] = T; e['tickDelay' + mm.id] = td;
        e['arrivalTime' + mm.id] = cmd.time + T; e['arrivalTick' + mm.id] = cmd.tick + td;
      }
      baseEvents.push(e);
    }
  }
}
// attach arrival after independent terminal now that helper needs model value
for (const e of baseEvents) for (const mm of MODELS) {
  e['arrivalAfterTerminal' + mm.id] = e['arrivalTime' + mm.id] > e.terminalTime;
  e['arrivalAfterTerminalTick' + mm.id] = e['arrivalTick' + mm.id] > e.terminalTick;
  e['recipientDeadBeforeArrival' + mm.id] = !!(e.deathTime !== null && e.deathTime < e['arrivalTime' + mm.id]);
  e['recipientDeadBeforeArrivalTick' + mm.id] = !!(e.deathTick !== null && e.deathTick < e['arrivalTick' + mm.id]);
  e['targetDeadBeforeArrival' + mm.id] = e.targetUnitId === null ? null : !!(e.targetDeath && e.targetDeath.time < e['arrivalTime' + mm.id]);
  e['targetDeadBeforeArrivalTick' + mm.id] = e.targetUnitId === null ? null : !!(e.targetDeath && e.targetDeath.tick < e['arrivalTick' + mm.id]);
}

function annotate(cap) {
  const rows = baseEvents.filter((e) => e.tick <= Math.min(cap ?? Infinity, e.terminalTick)).map((e) => ({ ...e }));
  const groups = new Map();
  for (const e of rows) { const key = e.matchId + '|' + e.side + '|' + e.unitId; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(e); }
  for (const list of groups.values()) {
    list.sort((a, b) => a.tick - b.tick || a.commandSeq - b.commandSeq);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      a.hasPrevious = i > 0; a.hasNext = i + 1 < list.length;
      a.intervalFromPreviousSec = i > 0 ? (a.tick - list[i - 1].tick) / 30 : null;
      a.intervalToNextSec = i + 1 < list.length ? (list[i + 1].tick - a.tick) / 30 : null;
      a.previousCommandSeq = i > 0 ? list[i - 1].commandSeq : null;
      a.previousTargetX = i > 0 && list[i - 1].targetX !== null ? list[i - 1].targetX : null;
      a.previousTargetZ = i > 0 && list[i - 1].targetZ !== null ? list[i - 1].targetZ : null;
      for (const mm of MODELS) {
        a['previousPending' + mm.id] = false; a['previousPendingTick' + mm.id] = false;
        a['overtake' + mm.id] = false; a['overtakeTick' + mm.id] = false;
      }
      if (i > 0) {
        const p = list[i - 1];
        for (const mm of MODELS) {
          a['previousPending' + mm.id] = p['arrivalTime' + mm.id] > a.time;
          a['previousPendingTick' + mm.id] = p['arrivalTick' + mm.id] > a.tick;
          a['overtake' + mm.id] = a['arrivalTime' + mm.id] < p['arrivalTime' + mm.id];
          a['overtakeTick' + mm.id] = a['arrivalTick' + mm.id] < p['arrivalTick' + mm.id];
          p['pendingAtNext' + mm.id] = a['previousPending' + mm.id];
          p['pendingAtNextTick' + mm.id] = a['previousPendingTick' + mm.id];
          p['nextOvertakesPrevious' + mm.id] = a['overtake' + mm.id];
          p['nextOvertakesPreviousTick' + mm.id] = a['overtakeTick' + mm.id];
        }
      }
      for (const mm of MODELS) {
        a['pendingDepth' + mm.id] = list.slice(0, i).filter((x) => x['arrivalTime' + mm.id] > a.time).length;
        a['arrivalAfterWindow' + mm.id] = a['arrivalTick' + mm.id] > Math.min(cap ?? Infinity, a.terminalTick);
      }
    }
  }
  return rows;
}
const wb = annotate(null), wa = annotate(A_CAP);
// T-specific cap share must compare against that model's cap; kept separately below.
function distribution(rows, mm) {
  const v = rows.map((e) => e['T' + mm.id]), t = rows.map((e) => e['tickDelay' + mm.id]);
  return { continuous: { ...summarize(v), zeroShare: ratio(v.filter((x) => x === 0).length, v.length),
      ge0_3sShare: ratio(v.filter((x) => x >= 0.3 - 1e-12).length, v.length), ge0_6sShare: ratio(v.filter((x) => x >= 0.6 - 1e-12).length, v.length),
      ge1_2sShare: ratio(v.filter((x) => x >= 1.2 - 1e-12).length, v.length), ge2_4sShare: ratio(v.filter((x) => x >= 2.4 - 1e-12).length, v.length),
      reachesMaxShare: ratio(v.filter((x) => x >= mm.cap - 1e-12).length, v.length) },
    tick: { ...summarize(t), zeroShare: ratio(t.filter((x) => x === 0).length, t.length),
      ge9ticksShare: ratio(t.filter((x) => x >= 9).length, t.length), ge18ticksShare: ratio(t.filter((x) => x >= 18).length, t.length),
      ge36ticksShare: ratio(t.filter((x) => x >= 36).length, t.length), ge72ticksShare: ratio(t.filter((x) => x >= 72).length, t.length),
      reachesMaxShare: ratio(t.filter((x) => x >= Math.round(mm.cap * 30)).length, t.length) } };
}
function transitionSummary(rows) {
  const all = rows.filter((e) => e.hasPrevious);
  return { adjacentExternalRecipientEvents: all.length, firstExternalWithinWindow: rows.filter((e) => !e.hasPrevious).length,
    counts: countMap(all, (e) => e.transitionClass), shares: shares(countMap(all, (e) => e.transitionClass), all.length),
    strictRepeat: all.filter((e) => e.strictRepeat).length, strictRepeatShare: ratio(all.filter((e) => e.strictRepeat).length, all.length),
    publicIntentRepeat: all.filter((e) => e.publicIntentRepeat).length, publicIntentRepeatShare: ratio(all.filter((e) => e.publicIntentRepeat).length, all.length),
    strictRepeatHomeChanged: all.filter((e) => e.strictRepeat && e.homeChanged).length, publicIntentRepeatHomeChanged: all.filter((e) => e.publicIntentRepeat && e.homeChanged).length,
    actionChangedOnly: all.filter((e) => e.transitionClass === 'action_changed').length,
  };
}
function pendingSummary(rows) {
  const pairs = rows.filter((e) => e.hasNext);
  const out = { pairs: pairs.length, rows: rows.length };
  for (const mm of MODELS) {
    out[mm.id] = { pending: pairs.filter((e) => e['pendingAtNext' + mm.id]).length,
      pendingShare: ratio(pairs.filter((e) => e['pendingAtNext' + mm.id]).length, pairs.length),
      pendingTick: pairs.filter((e) => e['pendingAtNextTick' + mm.id]).length,
      pendingTickShare: ratio(pairs.filter((e) => e['pendingAtNextTick' + mm.id]).length, pairs.length),
      overtake: pairs.filter((e) => e['nextOvertakesPrevious' + mm.id]).length,
      overtakeTick: pairs.filter((e) => e['nextOvertakesPreviousTick' + mm.id]).length,
      pendingDepth: summarize(rows.map((e) => e['pendingDepth' + mm.id])), maxPendingDepth: Math.max(...rows.map((e) => e['pendingDepth' + mm.id])),
      atLeastTwoEarlier: rows.filter((e) => e['pendingDepth' + mm.id] >= 2).length,
    };
  }
  return out;
}
function batchStats(values) {
  const s = summarize(values);
  return { ...s, zeroShare: ratio(values.filter((x) => x === 0).length, values.length),
    ge0_3sShare: ratio(values.filter((x) => x >= 0.3 - 1e-12).length, values.length), ge0_6sShare: ratio(values.filter((x) => x >= 0.6 - 1e-12).length, values.length),
    ge1_2sShare: ratio(values.filter((x) => x >= 1.2 - 1e-12).length, values.length) };
}
function batchStatsTicks(values) {
  return { ...summarize(values), zeroShare: ratio(values.filter((x) => x === 0).length, values.length),
    ge9ticksShare: ratio(values.filter((x) => x >= 9).length, values.length), ge18ticksShare: ratio(values.filter((x) => x >= 18).length, values.length),
    ge36ticksShare: ratio(values.filter((x) => x >= 36).length, values.length) };
}
function groupsForBatch(rows) {
  const cmdGroups = new Map(), decisionGroups = new Map();
  for (const e of rows) {
    const ck = e.matchId + '|' + e.side + '|' + e.commandSeq;
    if (!cmdGroups.has(ck)) cmdGroups.set(ck, []); cmdGroups.get(ck).push(e);
    const dk = e.matchId + '|' + e.side + '|' + e.decisionNumber;
    if (!decisionGroups.has(dk)) decisionGroups.set(dk, []); decisionGroups.get(dk).push(e);
  }
  function record(arr, kind) {
    const first = arr[0]; const ticks = new Set(arr.map((e) => e.tick)); const types = [...new Set(arr.map((e) => e.recipientType))].sort();
    const commands = new Set(arr.map((e) => e.commandSeq));
    const rec = { kind, matchId: first.matchId, side: first.side, agentKey: first.agentKey, tick: first.tick, ticks: [...ticks], decisionNumber: first.decisionNumber,
      commands: commands.size, recipientEvents: arr.length, types, typeCount: types.length };
    for (const mm of MODELS) {
      const ts = arr.map((e) => e['T' + mm.id]), td = arr.map((e) => e['tickDelay' + mm.id]);
      rec['spreadT' + mm.id] = Math.max(...ts) - Math.min(...ts);
      rec['spreadTicks' + mm.id] = Math.max(...td) - Math.min(...td);
    }
    if (kind === 'L1') { rec.commandSeq = first.commandSeq; rec.tick = first.tick; rec.decisionNumber = first.decisionNumber; rec.commands = 1; }
    return rec;
  }
  const l1 = Array.from(cmdGroups.values()).filter((a) => a.length >= 2).map((a) => record(a, 'L1'));
  const batches = Array.from(decisionGroups.values()).map((a) => record(a, 'decision'));
  const l2 = batches.filter((b) => b.commands >= 2);
  const l3 = batches.filter((b) => b.typeCount >= 2);
  return { l1, l2, l3, allDecisionGroups: batches,
    checks: { decisionGroups: batches.length, decisionGroupsWithMultipleTicks: batches.filter((b) => b.ticks.length !== 1).length,
      emptyOrdinaryDecisionBatchesNotRepresented: 3050 - batches.length } };
}
function summarizeBatchLayer(batches) {
  const out = { count: batches.length, metrics: {}, byAgent: {} };
  for (const mm of MODELS) out.metrics[mm.id] = { continuousSeconds: batchStats(batches.map((b) => b['spreadT' + mm.id])), tickSpread: batchStatsTicks(batches.map((b) => b['spreadTicks' + mm.id])) };
  for (const a of AGENTS) {
    const aa = batches.filter((b) => b.agentKey === a);
    out.byAgent[a] = { count: aa.length, metrics: {} };
    for (const mm of MODELS) out.byAgent[a].metrics[mm.id] = { continuousSeconds: batchStats(aa.map((b) => b['spreadT' + mm.id])), tickSpread: batchStatsTicks(aa.map((b) => b['spreadTicks' + mm.id])) };
  }
  return out;
}
function batchSummary(rows) {
  const g = groupsForBatch(rows);
  const exRows = rows.filter((e) => e.matchId === 'apex-vs-muse__993100__player-apex' && e.side === 'enemy' && e.decisionNumber === 11);
  const exByCmd = new Map();
  for (const e of exRows) { if (!exByCmd.has(e.commandSeq)) exByCmd.set(e.commandSeq, []); exByCmd.get(e.commandSeq).push(e); }
  const example = [...exByCmd.entries()].sort((a, b) => a[0] - b[0]).map(([seq, es]) => ({ commandSeq: seq, action: es[0].action, recipientEvents: es.length, types: [...new Set(es.map((x) => x.recipientType))].sort(), minT1: Math.min(...es.map((x) => x.TT1)), maxT1: Math.max(...es.map((x) => x.TT1)) }));
  return {
    definitions: { L1: 'single ordinary unit command with >=2 actual recipients within window', L2: 'decision batch has >=2 ordinary unit commands within window', L3: 'decision batch covers >=2 different ordinary recipient types within window', groupKey: 'matchId + side + decisionNumber', spreadSeconds: 'max(T_i)-min(T_i) over all ordinary-unit recipient events in the group', spreadTicks: 'max(round(T_i*30))-min(...) over same group', tiersOverlap: 'L1 is command-level; L2 and L3 are decision-level and may overlap; never sum tier counts' },
    groupKeyCheck: g.checks,
    layers: { L1: summarizeBatchLayer(g.l1), L2: summarizeBatchLayer(g.l2), L3: summarizeBatchLayer(g.l3) },
    highlight: { requested: { matchId: 'apex-vs-muse__993100__player-apex', side: 'enemy', agent: 'muse', tick: 361, decisionNumber: 11, commandSeq: '80-84' },
      actual: { tick: exRows.length ? exRows[0].tick : null, ticks: [...new Set(exRows.map((e) => e.tick))], decisionNumber: exRows.length ? exRows[0].decisionNumber : null, agentKey: exRows.length ? exRows[0].agentKey : null,
        commandSeq: [...exByCmd.keys()].sort((a, b) => a - b), types: [...new Set(exRows.map((e) => e.recipientType))].sort(), recipientEvents: exRows.length,
        spreadT1: exRows.length ? Math.max(...exRows.map((x) => x.TT1)) - Math.min(...exRows.map((x) => x.TT1)) : null,
        spreadT2: exRows.length ? Math.max(...exRows.map((x) => x.TT2)) - Math.min(...exRows.map((x) => x.TT2)) : null,
        spreadT3: exRows.length ? Math.max(...exRows.map((x) => x.TT3)) - Math.min(...exRows.map((x) => x.TT3)) : null,
        spreadTicksT1: exRows.length ? Math.max(...exRows.map((x) => x.tickDelayT1)) - Math.min(...exRows.map((x) => x.tickDelayT1)) : null,
        commands: example,
        excludedCommanderOrders: telemetryBy.get('apex-vs-muse__993100__player-apex').commands.filter((c) => c.tick === 361 && c.side === 'enemy' && !c.latencyEligible).map((c) => ({ commandSeq: c.seq, action: c.action, commandType: c.commandType })),
      } },
  };
}
function positionRowsForWindow(cap) {
  const file = path.join(ANALYSIS, 'position-samples.csv.gz');
  const text = zlib.gunzipSync(fs.readFileSync(file)).toString().trim().split('\n');
  const header = text[0].split(',');
  const numeric = new Set(['tick','time','guardCount','guard_spear','guard_sword','guard_archer','guard_lancer','guard_horsearcher','nearestOwn','ownCentroid','nearestEnemy','nearestEngaged','engagedAllyCount','centroid_spear','centroid_sword','centroid_archer','centroid_lancer','centroid_horsearcher','commanderHP']);
  const rows = [];
  for (let i = 1; i < text.length; i++) {
    const cells = text[i].split(','); const o = {};
    for (let j = 0; j < header.length; j++) {
      const k = header[j], v = cells[j];
      if (numeric.has(k)) o[k] = v === '' ? null : Number(v);
      else if (['edge15','corner30','edge10','edge20','corner20','corner25','corner35'].includes(k)) o[k] = v === 'true';
      else o[k] = v;
    }
    if (o.tick <= Math.min(cap ?? Infinity, terminalBy.get(o.matchId).actualTick)) rows.push(o);
  }
  return rows;
}
const POS_METRICS = ['nearestOwn','ownCentroid','nearestEnemy','nearestEngaged', ...TYPE_ORDER.map((t) => 'centroid_' + t)];
function positionSummary(rows) {
  const prop = (pred) => ({ count: rows.filter(pred).length, total: rows.length, share: ratio(rows.filter(pred).length, rows.length) });
  return { samples: rows.length, distances: Object.fromEntries(POS_METRICS.map((k) => [k, summarize(rows.map((x) => x[k]))])),
    noGuard: prop((x) => x.guardCount === 0), anyGuard: prop((x) => x.guardCount > 0), guardCount: summarize(rows.map((x) => x.guardCount)),
    edge15: prop((x) => x.edge15), corner30: prop((x) => x.corner30), edge10: prop((x) => x.edge10), edge20: prop((x) => x.edge20), corner20: prop((x) => x.corner20), corner25: prop((x) => x.corner25), corner35: prop((x) => x.corner35) };
}
function combatWindow(cap) {
  const inc = [], out = [], deaths = [];
  for (const m of config.matchList) {
    const end = Math.min(cap ?? Infinity, terminalBy.get(m.matchId).actualTick); const tr = telemetryBy.get(m.matchId);
    for (const e of tr.commanderIncoming) if (e.tick <= end) inc.push({ ...e, matchId: m.matchId });
    for (const e of tr.commanderDamage) if (e.tick <= end) out.push({ ...e, matchId: m.matchId });
    for (const e of tr.commanderDeaths) if (e.tick <= end) deaths.push({ ...e, matchId: m.matchId });
  }
  function sideAgent(e, sideKey) { const m = metaById.get(e.matchId); return sideKey === 'player' ? m.playerKey : m.enemyKey; }
  function totals(incRows, outRows, deathRows) {
    const incomingDirect = incRows.reduce((s, e) => s + e.directHpLoss, 0), incomingGuard = incRows.reduce((s, e) => s + e.guardHpLoss, 0), rawRedirect = incRows.reduce((s, e) => s + e.guardRedirectedRaw, 0);
    const outDirect = outRows.reduce((s, e) => s + e.directHpLoss, 0), outGuard = outRows.reduce((s, e) => s + e.guardHpLoss, 0);
    return { incomingAttackEvents: incRows.length, incomingBlocked: incRows.filter((e) => e.blocked).length, incomingDirectHpLoss: r(incomingDirect), incomingGuardHpLoss: r(incomingGuard), incomingGuardRedirectedRaw: r(rawRedirect),
      incomingGuardRedirectEvents: incRows.filter((e) => e.guardCount > 0).length,
      woundedMatchSides: new Set(incRows.filter((e) => e.directHpLoss > 0).map((e) => e.matchId + '|' + e.targetSide)).size,
      sharedMatchSides: new Set(incRows.filter((e) => e.guardHpLoss > 0).map((e) => e.matchId + '|' + e.targetSide)).size,
      outgoingAttackEvents: outRows.length, outgoingDamagingEvents: outRows.filter((e) => e.totalHpLoss > 0).length, outgoingBlocked: outRows.filter((e) => e.blocked).length,
      outgoingDirectHpLoss: r(outDirect), outgoingGuardHpLoss: r(outGuard), outgoingTotalHpLoss: r(outDirect + outGuard), outgoingKills: outRows.reduce((s, e) => s + (e.defenderKilled ? 1 : 0) + (e.killedGuardIds ? e.killedGuardIds.length : 0), 0),
      commanderDeaths: deathRows.length, commanderDeathsDetail: deathRows.map((e) => ({ matchId: e.matchId, tick: e.tick, time: e.time, side: e.side, agentKey: sideAgent(e, e.side), killerId: e.killerId, killerType: e.killerType })),
    };
  }
  return { all: totals(inc, out, deaths), byAgent: Object.fromEntries(AGENTS.map((a) => [a, totals(inc.filter((e) => sideAgent(e, e.targetSide) === a), out.filter((e) => sideAgent(e, e.attackerSide) === a), deaths.filter((e) => sideAgent(e, e.side) === a))])) };
}
function movementWindow(cap) {
  const rows = [];
  for (const m of config.matchList) {
    const end = Math.min(cap ?? Infinity, terminalBy.get(m.matchId).actualTick);
    for (const side of ['player', 'enemy']) {
      const agentKey = side === 'player' ? m.playerKey : m.enemyKey;
      if (cap === null) {
        const mv = telemetryBy.get(m.matchId).movement[side];
        rows.push({ matchId: m.matchId, side, agentKey, exactPerTick: true, distance: mv.distance, aliveSeconds: mv.aliveTicks / 30, averageSpeed: mv.distance / (mv.aliveTicks / 30) });
      } else {
        const ss = readSamples(m.matchId).filter((s) => s.tick <= end).map((s) => s.sides[side].commander).filter((c) => !c.dead);
        let chord = 0; for (let i = 1; i < ss.length; i++) chord += Math.hypot(ss[i].x - ss[i - 1].x, ss[i].z - ss[i - 1].z);
        rows.push({ matchId: m.matchId, side, agentKey, exactPerTick: false, sampledChord: chord, liveSamples: ss.length });
      }
    }
  }
  const byAgent = Object.fromEntries(AGENTS.map((a) => { const rr = rows.filter((x) => x.agentKey === a); return [a, cap === null
      ? { distance: summarize(rr.map((x) => x.distance)), averageSpeed: summarize(rr.map((x) => x.averageSpeed)) }
      : { sampledChord: summarize(rr.map((x) => x.sampledChord)), liveSamples: rr.reduce((s, x) => s + x.liveSamples, 0) }]; }));
  return { exactPerTickForWindow: cap === null, method: cap === null ? 'full original telemetry.movement per-tick cumulative distance / alive ticks' : 'approximation only: 0.5s sample position chord within window; original raw keeps only full-match per-tick cumulative movement, so exact time-window displacement cannot be recomputed without rerun (not performed)', rows, byAgent };
}
function windowMetrics(cap,label) {
  const rows = cap === null ? wb : wa;
  const unitOrders = new Set(rows.map((e) => e.matchId + ':' + e.commandSeq)).size;
  const perMatch = config.matchList.map((m) => {
    const tr = telemetryBy.get(m.matchId), end = Math.min(cap ?? Infinity, terminalBy.get(m.matchId).actualTick);
    const cc = tr.commands.filter((c) => c.tick <= end);
    const ev = rows.filter((e) => e.matchId === m.matchId);
    return { matchId: m.matchId, terminalTick: terminalBy.get(m.matchId).actualTick, terminalElapsed: terminalBy.get(m.matchId).elapsedSeconds, windowEndTick: end,
      unitOrders: ev ? new Set(ev.map((e) => e.commandSeq)).size : 0, commanderOrders: cc.filter((c) => !c.latencyEligible).length,
      recipientEvents: ev.length };
  });
  const commanderOrders = perMatch.reduce((s, x) => s + x.commanderOrders, 0);
  const posRows = positionRowsForWindow(cap);
  const wbByKey = new Map(wb.map((e) => [e.matchId + ':' + e.side + ':' + e.unitId + ':' + e.commandSeq, e]));
  const tailBreakdown = {};
  for (const e of rows.filter((x) => !x.hasNext)) {
    let reason;
    if (cap === null) {
      reason = e.deathTick !== null && e.deathTick < e.terminalTick ? 'unit_died_before_terminal'
        : e.deathTick !== null && e.deathTick === e.terminalTick ? 'unit_died_on_terminal_tick' : 'unit_alive_at_terminal';
    } else {
      const b = wbByKey.get(e.matchId + ':' + e.side + ':' + e.unitId + ':' + e.commandSeq);
      if (b && b.hasNext) reason = 'next_external_command_after_window_window_right_censored';
      else if (e.deathTick !== null && e.deathTick <= Math.min(cap, e.terminalTick)) reason = 'unit_died_in_window_without_subsequent_command';
      else reason = 'unit_alive_at_window_end_no_subsequent_command';
    }
    tailBreakdown[reason] = (tailBreakdown[reason] || 0) + 1;
  }
  const result = {
    label, rule: cap === null ? 'B: 1 <= tick <= terminalTick' : `A: 1 <= tick <= min(${A_CAP},terminalTick)`,
    matchCount: 18, terminalMax: null,
    rightCensoredTailBreakdown: tailBreakdown,
    counts: { liveCommanderPositionSamples: posRows.length, ordinaryUnitOrders: unitOrders, commanderOrders, acceptedCommandsAll: unitOrders + commanderOrders, unitRecipientEvents: rows.length, completedAdjacentPairs: rows.filter((e) => e.hasNext).length, tailRecordsWithoutNextWithinWindow: rows.filter((e) => !e.hasNext).length },
    meanIssueDistanceMeters: mean(rows.map((e) => e.distance)),
    delay: Object.fromEntries(MODELS.map((mm) => [mm.id, distribution(rows, mm)])),
    pending: pendingSummary(rows),
    transitions: transitionSummary(rows),
    intervalsSec: summarize(rows.filter((e) => e.hasNext).map((e) => e.intervalToNextSec)),
    positions: { overall: positionSummary(posRows), byAgent: Object.fromEntries(AGENTS.map((a) => [a, positionSummary(posRows.filter((x) => x.agentKey === a))])) },
    commanderCombat: combatWindow(cap),
    movement: movementWindow(cap),
    byAgent: {},
    perMatch: perMatch,
  };
  for (const a of AGENTS) {
    const rr = rows.filter((e) => e.agentKey === a);
    result.byAgent[a] = { ordinaryUnitOrders: new Set(rr.map((e) => e.matchId + ':' + e.commandSeq)).size, unitRecipientEvents: rr.length,
      meanDistance: mean(rr.map((e) => e.distance)), delay: Object.fromEntries(MODELS.map((mm) => [mm.id, distribution(rr, mm)])),
      pending: pendingSummary(rr), transitions: transitionSummary(rr), intervalsSec: summarize(rr.filter((e) => e.hasNext).map((e) => e.intervalToNextSec)) };
  }
  result.batch = batchSummary(rows);
  return result;
}
const wA = windowMetrics(A_CAP, 'A'), wB = windowMetrics(null, 'B');
const windowSummary = {
  schema: 'd011-window-summary/2-revised', generatedAt: new Date().toISOString(),
  definitions: { windowA: 'integers 1 <= tick <= min(1800,terminalTick); all 18 here terminal>1800 so end=1800', windowB: 'integers 1 <= tick <= terminalTick', adjacentPairs: 'both earlier and later ordinary-unit recipient events in the same window; first event has no previous; last has no next within window', snapshot: 'position samples on tick<=window end; all living commander only; tick1800 is included in A and is not phase P3', cutoffVsTerminal: 'A cutoff tick1800 can be before a continuing match; a missing next command in A means no next within window, not death/terminal. arrivalAfterWindow compares to tick1800; arrivalAfterTerminal uses original terminal.', noExtraMatches: 'A and B are views of same 18 native matches, never combined as extra games/60s results' },
  windows: { A: wA, B: wB },
};
fs.writeFileSync(path.join(ANALYSIS, 'window-summary.json'), JSON.stringify(windowSummary, null, 2) + '\n');

// Strategy confounding / long-game sensitivity for the full native window (and A supplemental).
function overlapStats(rows) {
  const pairs = rows.filter((e) => e.hasPrevious);
  return { adjacentPairs: pairs.length, T2Pending: pairs.filter((e) => e.previousPendingT2).length, T2Share: ratio(pairs.filter((e) => e.previousPendingT2).length, pairs.length),
    T3Pending: pairs.filter((e) => e.previousPendingT3).length, T3Share: ratio(pairs.filter((e) => e.previousPendingT3).length, pairs.length),
    T2PendingTick: pairs.filter((e) => e.previousPendingTickT2).length, T3PendingTick: pairs.filter((e) => e.previousPendingTickT3).length };
}
const overallOverlapB = overlapStats(wb), overallOverlapA = overlapStats(wa);
const byAgentConf = {};
for (const a of AGENTS) {
  const sb = overlapStats(wb.filter((e) => e.agentKey === a)), sa = overlapStats(wa.filter((e) => e.agentKey === a));
  byAgentConf[a] = { B: { ...sb, shareOfAllT2Overlap: ratio(sb.T2Pending, overallOverlapB.T2Pending), shareOfAllT3Overlap: ratio(sb.T3Pending, overallOverlapB.T3Pending) }, A: { ...sa, shareOfAllT2Overlap: ratio(sa.T2Pending, overallOverlapA.T2Pending), shareOfAllT3Overlap: ratio(sa.T3Pending, overallOverlapA.T3Pending) } };
}
function perMatchOverlap(rows) {
  return config.matchList.map((m) => ({ matchId: m.matchId, ...overlapStats(rows.filter((e) => e.matchId === m.matchId)) }));
}
const perMatchB = perMatchOverlap(wb), perMatchA = perMatchOverlap(wa);
function meanField(rows, field) { return mean(rows.map((x) => x[field])); }
const noApexB = overlapStats(wb.filter((e) => e.agentKey !== 'apex'));
const noApexA = overlapStats(wa.filter((e) => e.agentKey !== 'apex'));
const directMMB = overlapStats(wb.filter((e) => e.pairId === 'minimax-vs-muse'));
const directMMA = overlapStats(wa.filter((e) => e.pairId === 'minimax-vs-muse'));
const longMatches = [...new Set(wb.filter((e) => e.endReason === 'hp-threshold').map((e) => e.matchId))];
const excludedLongB = overlapStats(wb.filter((e) => !longMatches.includes(e.matchId)));
const excludedLongA = overlapStats(wa.filter((e) => !longMatches.includes(e.matchId)));
const late = wb.filter((e) => e.tick > 3600);
const apexWave = wb.filter((e) => e.hasPrevious && e.previousPendingT2 && e.agentKey === 'apex' && e.action === 'retreat' && e.previousAction === 'retreat' && (e.recipientType === 'spear' || e.recipientType === 'sword') && e.targetX !== null && e.previousTargetX !== null && Math.abs(Math.abs(e.targetX - e.previousTargetX) - 20) < 1e-6 && Math.abs(e.targetZ - e.previousTargetZ) < 1e-6);
const transitionBuckets = (rows) => {
  const all = rows.filter((e) => e.hasPrevious), out = {};
  for (const mm of MODELS) {
    const pending = all.filter((e) => e['previousPending' + mm.id]);
    const bucket = (e) => e.transitionClass === 'repeat_same_intent' || e.transitionClass === 'direction_context_changed' || e.transitionClass === 'formation_context_changed' || e.transitionClass === 'other_parameter_changed' ? 'publicTargetExactRepeat' :
      e.transitionClass === 'action_changed' ? 'actionChanged' : e.transitionClass === 'target_point_changed' ? 'actionSame_targetPointChanged' :
      e.transitionClass === 'target_unit_changed' ? 'actionSame_targetUnitChanged' : e.transitionClass === 'tracking_same_unit_moved' ? 'sameTargetUnitTracking' :
      e.transitionClass === 'target_selector_changed' ? 'targetSelectorOrRadiusChanged' : e.transitionClass;
    const counts = countMap(pending, bucket), allCounts = countMap(all, bucket);
    out[mm.id] = { pendingCount: pending.length, pendingShareOfAllPairs: ratio(pending.length, all.length), byChangeBucket: Object.fromEntries(Object.keys(allCounts).map((b) => [b, { allEvents: allCounts[b], pendingCount: counts[b] || 0, pendingShare: ratio(counts[b] || 0, pending.length), rateOfThisBucketPending: ratio(counts[b] || 0, allCounts[b]) }])), totalAllCheck: Object.values(allCounts).reduce((s, n) => s + n, 0), totalPendingCheck: Object.values(counts).reduce((s, n) => s + n, 0) };
    out[mm.id].byAgent = Object.fromEntries(AGENTS.map((a) => { const aa = pending.filter((e) => e.agentKey === a); const cc = countMap(aa, bucket); return [a, { pendingCount: aa.length, byChangeBucket: Object.fromEntries(Object.keys(allCounts).map((b) => [b, cc[b] || 0])) }]; }));
  }
  return { allAdjacentExternalEvents: all.length, firstExternal: rows.filter((e) => !e.hasPrevious).length,
    actionChanged: all.filter((e) => e.transitionClass === 'action_changed').length,
    actionUnchangedTargetPointChanged: all.filter((e) => e.transitionClass === 'target_point_changed').length,
    actionUnchangedTargetUnitChanged: all.filter((e) => e.transitionClass === 'target_unit_changed').length,
    trackingSameUnitMoved: all.filter((e) => e.transitionClass === 'tracking_same_unit_moved').length,
    selectorOrRadiusChanged: all.filter((e) => e.transitionClass === 'target_selector_changed').length,
    publicTargetExactRepeat: all.filter((e) => e.publicIntentRepeat).length, strictRepeat: all.filter((e) => e.strictRepeat).length,
    publicTargetExactRepeatHomeChanged: all.filter((e) => e.publicIntentRepeat && e.homeChanged).length, strictRepeatHomeChanged: all.filter((e) => e.strictRepeat && e.homeChanged).length,
    pendingByChange: out,
  };
};
const conf = {
  schema: 'd011-confounding-sensitivity/2-revised', generatedAt: new Date().toISOString(),
  note: 'All figures are descriptive offline stratifications of the original immediate-run static projections. No new matches, no causal estimate, no replacement of overall event-weighted result.',
  overall: { A: overallOverlapA, B: overallOverlapB }, byAgent: byAgentConf,
  perMatchEqualMeanShare: { A: { T2: meanField(perMatchA, 'T2Share'), T3: meanField(perMatchA, 'T3Share') }, B: { T2: meanField(perMatchB, 'T2Share'), T3: meanField(perMatchB, 'T3Share') } },
  perMatch: { A: perMatchA, B: perMatchB }, perMatchEqualDetails: { A: { T2: summarize(perMatchA.map((x) => x.T2Share)), T3: summarize(perMatchA.map((x) => x.T3Share)) }, B: { T2: summarize(perMatchB.map((x) => x.T2Share)), T3: summarize(perMatchB.map((x) => x.T3Share)) } },
  sensitivity: { excludeApex: { A: noApexA, B: noApexB }, onlyMinimaxVsMuse: { A: directMMA, B: directMMB }, excludeNativeTimeoutLongMatches: { excludedMatches: longMatches, A: excludedLongA, B: excludedLongB } },
  changeCategory: { A: transitionBuckets(wa), B: transitionBuckets(wb) },
  retreatAndWave: {
    allStrategyRetreatRecipientEvents: wb.filter((e) => e.action === 'retreat').length,
    apexRetreatRecipientEvents: wb.filter((e) => e.action === 'retreat' && e.agentKey === 'apex').length,
    allT2Pending: overallOverlapB.T2Pending, apexT2Pending: byAgentConf.apex.B.T2Pending,
    apexWavePattern: { count: apexWave.length, shareOfAllT2Pending: ratio(apexWave.length, overallOverlapB.T2Pending), description: 'Apex spear/sword recipient-event B: previous accepted event A on same unit is retreat, B is retreat, B has previousPendingT2, targetX changed by exactly 20m (absolute), targetZ unchanged' },
    apexWavePatternT3Count: wb.filter((e) => e.hasPrevious && e.previousPendingT3 && e.agentKey === 'apex' && e.action === 'retreat' && e.previousAction === 'retreat' && (e.recipientType === 'spear' || e.recipientType === 'sword') && e.targetX !== null && e.previousTargetX !== null && Math.abs(Math.abs(e.targetX - e.previousTargetX) - 20) < 1e-6 && Math.abs(e.targetZ - e.previousTargetZ) < 1e-6).length,
    sourceAnchors: ['agent-kit/strategies/chatgpt-apex-4.0.0.mjs:92-104 wave=memory.turn%2?1:-1; retreat targets post(6,wave*10) etc', 'agent-kit/strategies/chatgpt-apex-4.0.0.mjs:25-42 escapePoint home {x:71,z:-forward*80}'],
  },
  after120s: { strictlyTickGreaterThan3600: true, recipientEvents: late.length, byAgent: countMap(late, (e) => e.agentKey), byTransitionClass: countMap(late, (e) => e.transitionClass), byAction: countMap(late, (e) => e.action), allFromApex: late.every((e) => e.agentKey === 'apex'), allSameActionTargetPointChanged: late.every((e) => e.transitionClass === 'target_point_changed') },
};
fs.writeFileSync(path.join(ANALYSIS, 'confounding-sensitivity.json'), JSON.stringify(conf, null, 2) + '\n');

// Flat CSV companions.
writeCsv(path.join(ANALYSIS, 'confounding-by-agent.csv'), ['agent','window','adjacentPairs','T2Pending','T2Share','T3Pending','T3Share','T2PendingTick','T3PendingTick','shareOfAllT2Overlap','shareOfAllT3Overlap'], AGENTS.flatMap((a) => ['A','B'].map((wn) => ({ agent: a, window: wn, ...byAgentConf[a][wn] }))));
const batchCsv = [];
for (const [wn, w] of [['A', wA], ['B', wB]]) for (const layer of ['L1','L2','L3']) {
  const l = w.batch.layers[layer];
  for (const scope of ['all', ...AGENTS]) {
    const x = scope === 'all' ? l : l.byAgent[scope];
    for (const mm of MODELS) for (const kind of ['continuousSeconds', 'tickSpread']) batchCsv.push({ window: wn, layer, agent: scope, model: mm.id, spreadKind: kind, ...x.metrics[mm.id][kind] });
  }
}
// Header is the union of ALL row keys: continuous rows carry ge0_3sShare/
// ge0_6sShare/ge1_2sShare, while the separate tick rows carry
// ge9ticksShare/ge18ticksShare/ge36ticksShare. Never derive the header from
// only the first continuous row.
const batchHeaders = [...new Set(batchCsv.flatMap((row) => Object.keys(row)))];
writeCsv(path.join(ANALYSIS, 'batch-synchronization.csv'), batchHeaders, batchCsv);
const windowCsv = [];
for (const [wn, w] of [['A', wA], ['B', wB]]) {
  for (const scope of ['all', ...AGENTS]) for (const mm of MODELS) {
    const d = scope === 'all' ? w.delay[mm.id] : w.byAgent[scope].delay[mm.id];
    // pending.pairs is the window+agent-scope denominator, not a per-model
    // property. All T1/T2/T3 rows for the same window+scope must share it.
    const pendingScope = scope === 'all' ? w.pending : w.byAgent[scope].pending;
    const p = pendingScope[mm.id];
    windowCsv.push({ window: wn, agent: scope, model: mm.id, n: d.continuous.n, distanceMean: null, continuousMeanSec: d.continuous.mean, medianSec: d.continuous.median, p90Sec: d.continuous.p90, p95Sec: d.continuous.p95, maxSec: d.continuous.max, zeroShare: d.continuous.zeroShare, ge1_2sShare: d.continuous.ge1_2sShare,
      tickMean: d.tick.mean, tickMedian: d.tick.median, tickP90: d.tick.p90, tickP95: d.tick.p95, tickMax: d.tick.max,
      completedPairs: pendingScope.pairs, previousPending: p.pending, previousPendingShare: p.pendingShare, previousPendingTick: p.pendingTick, previousPendingTickShare: p.pendingTickShare,
      overtake: p.overtake, overtakeTick: p.overtakeTick, maxPendingDepth: p.maxPendingDepth, atLeastTwoEarlier: p.atLeastTwoEarlier });
  }
}
for (const row of windowCsv) { const w = row.window === 'A' ? wA : wB; row.distanceMean = row.agent === 'all' ? r(w.meanIssueDistanceMeters) : r(w.byAgent[row.agent].meanDistance); }
writeCsv(path.join(ANALYSIS, 'window-latency-summary.csv'), Object.keys(windowCsv[0]), windowCsv);
const windowCoreRows = [['A',wA],['B',wB]].map(([wn,w]) => ({ window: wn, rule:w.rule, liveCommanderPositionSamples:w.counts.liveCommanderPositionSamples, ordinaryUnitOrders:w.counts.ordinaryUnitOrders, commanderOrders:w.counts.commanderOrders, acceptedCommandsAll:w.counts.acceptedCommandsAll, unitRecipientEvents:w.counts.unitRecipientEvents, completedAdjacentPairs:w.counts.completedAdjacentPairs, tailWithinWindow:w.counts.tailRecordsWithoutNextWithinWindow, meanIssueDistanceMeters:r(w.meanIssueDistanceMeters),
  T1MeanSec:w.delay.T1.continuous.mean,T2MeanSec:w.delay.T2.continuous.mean,T3MeanSec:w.delay.T3.continuous.mean,T1P95Sec:w.delay.T1.continuous.p95,T2P95Sec:w.delay.T2.continuous.p95,T3P95Sec:w.delay.T3.continuous.p95,
  T2Pending:w.pending.T2.pending,T2PendingShare:w.pending.T2.pendingShare,T3Pending:w.pending.T3.pending,T3PendingShare:w.pending.T3.pendingShare,T3AtLeastTwoEarlier:w.pending.T3.atLeastTwoEarlier,
  noGuardShare:w.positions.overall.noGuard.share, edge15Share:w.positions.overall.edge15.share, corner30Share:w.positions.overall.corner30.share,
  woundedMatchSides:w.commanderCombat.all.woundedMatchSides, sharedMatchSides:w.commanderCombat.all.sharedMatchSides, commanderDeaths:w.commanderCombat.all.commanderDeaths }));
writeCsv(path.join(ANALYSIS, 'window-core-summary.csv'), Object.keys(windowCoreRows[0]), windowCoreRows);

console.log(JSON.stringify({ core: windowCoreRows, byAgent: byAgentConf, perMatchEqualMeanShare: conf.perMatchEqualMeanShare, sensitivity: conf.sensitivity, after120: conf.after120s, wave: conf.retreatAndWave,
  batch: Object.fromEntries(['A','B'].map((wn) => [wn, Object.fromEntries(['L1','L2','L3'].map((l) => { const x=(wn==='A'?wA:wB).batch.layers[l]; return [l, { count:x.count, T1:x.metrics.T1.continuousSeconds, T1tick:x.metrics.T1.tickSpread, L3byAgent:l==='L3'?x.byAgent:undefined }]; }))])),
  example:wB.batch.highlight }, null, 2));
