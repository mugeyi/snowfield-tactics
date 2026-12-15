// Commander position, guards, engagement proximity and commander combat telemetry.
import fs from 'node:fs';
import path from 'node:path';
import {
  RAW, ANALYSIS, TYPE_ORDER, r, loadCore, readSamples, readTelemetry, summarize, ratio, mean,
  writeCsv, gzipFile,
} from './d01_data.mjs';
const { config, metaById, parity } = loadCore();
const PHASES = [
  { key: 'P1', label: '0–15s', lo: 0, hi: 15 }, { key: 'P2', label: '15–30s', lo: 15, hi: 30 },
  { key: 'P3', label: '30–60s', lo: 30, hi: 60 }, { key: 'P4', label: '60–120s', lo: 60, hi: 120 },
  { key: 'P5', label: '>120s', lo: 120, hi: Infinity },
];
const phaseOf = (t) => PHASES.find((p) => t >= p.lo && t < p.hi);
const DIST_METRICS = ['nearestOwn','ownCentroid','nearestEnemy','nearestEngaged', ...TYPE_ORDER.map((t) => 'centroid_' + t)];
const posRows = [], movementRows = [], commanderMatchRows = [], guardEventRows = [];
let commanderDeathRows = [];
function ctr(units) { if (!units.length) return null; return { x: mean(units.map((u) => u.x)), z: mean(units.map((u) => u.z)) }; }
function dist(a, b) { return a && b ? Math.hypot(a.x - b.x, a.z - b.z) : null; }
function centroidFor(units) { return units.length ? { x: units.reduce((s, u) => s + u.x, 0) / units.length, z: units.reduce((s, u) => s + u.z, 0) / units.length } : null; }
function nearest(c, units) { let best = null; for (const u of units) { const d = Math.hypot(c.x - u.x, c.z - u.z); if (!best || d < best.distance) best = { distance: d, id: u.id, type: u.type }; } return best; }
function isEngaged(u) { return !!(u && u.targetAlive && (u.pendingAttack || (u.attackTimer || 0) > 0 || ['accelerating','charging','impact'].includes(u.chargePhase))); }
let totalSamplePairs = 0, deadCommanderSamples = 0, aliveCommanderSamples = 0;
for (const m of config.matchList) {
  const tr = readTelemetry(m.matchId), samples = readSamples(m.matchId);
  const res = JSON.parse(fs.readFileSync(path.join(RAW, 'diagnostic', m.matchId + '.result.json'), 'utf8'));
  const terminalTick = res.termination.actualTick;
  for (const sample of samples) {
    totalSamplePairs++;
    for (const side of ['player', 'enemy']) {
      const own = sample.sides[side], opp = sample.sides[side === 'player' ? 'enemy' : 'player'];
      const c = own.commander, alive = !c.dead;
      if (!alive) { deadCommanderSamples++; continue; }
      aliveCommanderSamples++;
      const units = own.units, enemies = opp.units.slice();
      if (opp.commander && !opp.commander.dead) enemies.push(opp.commander);
      const guards = units.filter((u) => Math.hypot(u.x - c.x, u.z - c.z) <= 14 + 1e-6);
      const guardTypes = Object.fromEntries(TYPE_ORDER.map((t) => [t, guards.filter((g) => g.type === t).length]));
      const ownCenter = centroidFor(units), enemyNear = nearest(c, enemies), ownNear = nearest(c, units), engaged = units.filter(isEngaged), engNear = nearest(c, engaged);
      const phase = phaseOf(sample.elapsed);
      const row = {
        matchId: m.matchId, pairId: m.pairId, seed: m.seed, orientation: m.orientation, side,
        agentKey: side === 'player' ? m.playerKey : m.enemyKey, opponentKey: side === 'player' ? m.enemyKey : m.playerKey,
        tick: sample.tick, time: sample.elapsed, phase: phase.key, commanderX: c.x, commanderZ: c.z, commanderHP: c.hp,
        commandAction: c.order ? c.order.action : null, commandVersion: c.order ? c.order.version : null,
        guardCount: guards.length, ...Object.fromEntries(TYPE_ORDER.map((t) => ['guard_' + t, guardTypes[t]])),
        nearestOwn: ownNear ? ownNear.distance : null, nearestOwnType: ownNear ? ownNear.type : null, nearestOwnId: ownNear ? ownNear.id : null,
        ownCentroid: dist(c, ownCenter), ownAlive: units.length,
        nearestEnemy: enemyNear ? enemyNear.distance : null, nearestEnemyType: enemyNear ? enemyNear.type : null, nearestEnemyId: enemyNear ? enemyNear.id : null,
        nearestEngaged: engNear ? engNear.distance : null, engagedAllyCount: engaged.length,
        ...Object.fromEntries(TYPE_ORDER.map((t) => ['centroid_' + t, dist(c, centroidFor(units.filter((u) => u.type === t)))])),
        edge15: Math.abs(c.x) >= 75 || Math.abs(c.z) >= 75, corner30: Math.abs(c.x) >= 60 && Math.abs(c.z) >= 60,
        edge10: Math.abs(c.x) >= 80 || Math.abs(c.z) >= 80, edge20: Math.abs(c.x) >= 70 || Math.abs(c.z) >= 70,
        corner20: Math.abs(c.x) >= 70 && Math.abs(c.z) >= 70, corner25: Math.abs(c.x) >= 65 && Math.abs(c.z) >= 65, corner35: Math.abs(c.x) >= 55 && Math.abs(c.z) >= 55,
        rawOwnUnitCount: units.length,
      };
      posRows.push(row);
    }
  }
  for (const side of ['player', 'enemy']) {
    const mv = tr.movement[side];
    movementRows.push({ matchId: m.matchId, pairId: m.pairId, seed: m.seed, side, agentKey: side === 'player' ? m.playerKey : m.enemyKey, opponentKey: side === 'player' ? m.enemyKey : m.playerKey,
      distanceMoved: mv.distance, aliveTicks: mv.aliveTicks, aliveSeconds: mv.aliveTicks / 30, averageSpeed: mv.distance / (mv.aliveTicks / 30),
      sampledPathChord: (() => { const ss = samples.map((s) => s.sides[side].commander).filter((c, i, arr) => !c.dead); let d = 0; for (let i = 1; i < ss.length; i++) d += Math.hypot(ss[i].x - ss[i - 1].x, ss[i].z - ss[i - 1].z); return d; })(),
    });
    const inc = tr.commanderIncoming.filter((e) => e.targetSide === side);
    const out = tr.commanderDamage.filter((e) => e.attackerSide === side);
    const death = tr.unitDeaths.find((e) => e.unitId === (side === 'player' ? 1 : 51)) || tr.commanderDeaths.find((e) => e.side === side) || null;
    const commanderId = side === 'player' ? 1 : 51;
    const commanderDeath = tr.commanderDeaths.find((e) => e.side === side) || null;
    const finalCmd = res.finalState.commanders[side];
    const incomingRawRedirect = inc.reduce((s, e) => s + e.guardRedirectedRaw, 0);
    const incomingDirect = inc.reduce((s, e) => s + e.directHpLoss, 0);
    const incomingGuardHp = inc.reduce((s, e) => s + e.guardHpLoss, 0);
    const cRow = {
      matchId: m.matchId, pairId: m.pairId, seed: m.seed, side, agentKey: side === 'player' ? m.playerKey : m.enemyKey, opponentKey: side === 'player' ? m.enemyKey : m.playerKey,
      incomingAttackEvents: inc.length, incomingBlocked: inc.filter((e) => e.blocked).length, incomingHittingEvents: inc.filter((e) => e.directHpLoss > 0 || e.guardHpLoss > 0).length,
      incomingDirectHpLoss: r(incomingDirect), incomingGuardRedirectedRaw: r(incomingRawRedirect), incomingGuardHpLoss: r(incomingGuardHp),
      incomingGuardRedirectEvents: inc.filter((e) => e.guardCount > 0).length,
      firstWoundedTick: inc.find((e) => e.directHpLoss > 0)?.tick ?? null, firstWoundedTime: inc.find((e) => e.directHpLoss > 0)?.time ?? null,
      firstSharedTick: inc.find((e) => e.guardHpLoss > 0)?.tick ?? null, firstSharedTime: inc.find((e) => e.guardHpLoss > 0)?.time ?? null,
      firstRedirectTick: inc.find((e) => e.guardCount > 0)?.tick ?? null,
      commanderDeathTick: commanderDeath ? commanderDeath.tick : null, commanderDeathTime: commanderDeath ? commanderDeath.time : null, killerId: commanderDeath ? commanderDeath.killerId : null, killerType: commanderDeath ? commanderDeath.killerType : null,
      finalCommanderHpRaw: finalCmd ? finalCmd.hpRaw : null, finalCommanderDead: finalCmd ? finalCmd.dead : null,
      outgoingAttackEvents: out.length, outgoingDamagingEvents: out.filter((e) => e.totalHpLoss > 0).length, outgoingBlocked: out.filter((e) => e.blocked).length,
      outgoingDirectHpLoss: r(out.reduce((s, e) => s + e.directHpLoss, 0)), outgoingGuardHpLoss: r(out.reduce((s, e) => s + e.guardHpLoss, 0)),
      outgoingTotalHpLoss: r(out.reduce((s, e) => s + e.totalHpLoss, 0)), commanderKills: out.reduce((s, e) => s + (e.defenderKilled ? 1 : 0) + (e.killedGuardIds ? e.killedGuardIds.length : 0), 0),
      hpLossIdentityCheck: Math.abs((210 - Math.max(0, finalCmd ? finalCmd.hpRaw : 210)) - incomingDirect) <= 2e-6,
      guardRawCheck: Math.abs(nextStats(res, side).guardDamage - incomingRawRedirect) <= 2e-6,
      guardCountCheck: nextStats(res, side).guardRedirects === inc.filter((e) => e.guardCount > 0).length,
    };
    commanderMatchRows.push(cRow);
  }
  for (const e of tr.commanderIncoming) guardEventRows.push({ matchId: m.matchId, direction: 'incoming', ...e });
  for (const e of tr.commanderDamage) guardEventRows.push({ matchId: m.matchId, direction: 'outgoing', ...e });
  commanderDeathRows.push(...tr.commanderDeaths.map((e) => ({ matchId: m.matchId, ...e })));
}
function nextStats(res, side) { return res.combatStats[side] || {}; }
// Flat CSV for raw 0.5s samples (living commander only); raw world coords are retained.
{
  const tmp = path.join(ANALYSIS, '_position-samples.tmp.csv');
  writeCsv(tmp, Object.keys(posRows[0]), posRows);
  gzipFile(tmp, path.join(ANALYSIS, 'position-samples.csv.gz'));
}
writeCsv(path.join(ANALYSIS, 'commander-movement.csv'), Object.keys(movementRows[0]), movementRows);
writeCsv(path.join(ANALYSIS, 'commander-combat.csv'), Object.keys(commanderMatchRows[0]), commanderMatchRows);
const summaryByName = (rows) => Object.fromEntries(DIST_METRICS.map((k) => [k, summarize(rows.map((r0) => r0[k]).filter((x) => x !== null && x !== undefined))]));
const prop = (rows, pred) => ({ n: rows.length, count: rows.filter(pred).length, share: ratio(rows.filter(pred).length, rows.length) });
function timeSummary(rows) {
  return {
    guardCount: summarize(rows.map((x) => x.guardCount)),
    noGuard: prop(rows, (x) => x.guardCount === 0), anyGuard: prop(rows, (x) => x.guardCount > 0),
    guardByTypeAverage: Object.fromEntries(TYPE_ORDER.map((t) => [t, r(mean(rows.map((x) => x['guard_' + t])))])),
    edge15: prop(rows, (x) => x.edge15), corner30: prop(rows, (x) => x.corner30),
    edge10: prop(rows, (x) => x.edge10), edge20: prop(rows, (x) => x.edge20),
    corner20: prop(rows, (x) => x.corner20), corner25: prop(rows, (x) => x.corner25), corner35: prop(rows, (x) => x.corner35),
  };
}
const agents = ['apex','minimax','muse'];
const byAgent = {}, byAgentOpponent = {}, byPhase = {}, byAgentPhase = {}, byAgentOrientation = {};
for (const a of agents) {
  const rows = posRows.filter((x) => x.agentKey === a);
  byAgent[a] = { samples: rows.length, distances: summaryByName(rows), time: timeSummary(rows) };
  byAgentPhase[a] = PHASES.map((p) => { const rr = rows.filter((x) => x.phase === p.key); return { phase: p.key, label: p.label, samples: rr.length, ...Object.fromEntries(DIST_METRICS.flatMap((k) => { const s = summarize(rr.map((x) => x[k]).filter((x) => x !== null && x !== undefined)); return [[k + '_median', s.median], [k + '_p90', s.p90]]; })), noGuardShare: ratio(rr.filter((x) => x.guardCount === 0).length, rr.length), edgeShare: ratio(rr.filter((x) => x.edge15).length, rr.length), cornerShare: ratio(rr.filter((x) => x.corner30).length, rr.length) }; });
  byAgentOrientation[a] = sidesFor(a).map((g) => ({ side: g.side, samples: g.rows.length, distances: summaryByName(g.rows), time: timeSummary(g.rows) }));
}
function sidesFor(agent) { return ['player','enemy'].map((side) => ({ side, rows: posRows.filter((x) => x.agentKey === agent && x.side === side) })); }
for (const m of config.matchList) {
  for (const a of [m.playerKey, m.enemyKey]) {
    const rows = posRows.filter((x) => x.matchId === m.matchId && x.agentKey === a);
    const key = a + '|' + (a === m.playerKey ? m.enemyKey : m.playerKey);
    if (!byAgentOpponent[key]) byAgentOpponent[key] = { agent: a, opponent: a === m.playerKey ? m.enemyKey : m.playerKey, matches: 0, samples: 0, wins: 0, draws: 0, losses: 0, _rows: [], _res: [] };
    const g = byAgentOpponent[key]; g.matches++; g.samples += rows.length; g._rows.push(...rows);
    const r0 = JSON.parse(fs.readFileSync(path.join(RAW, 'diagnostic', m.matchId + '.result.json'), 'utf8'));
    const winner = r0.outcome.winner; if (winner === 'draw') g.draws++; else if ((winner === 'player' && a === m.playerKey) || (winner === 'enemy' && a === m.enemyKey)) g.wins++; else g.losses++;
  }
}
for (const v of Object.values(byAgentOpponent)) { v.distances = summaryByName(v._rows); v.time = timeSummary(v._rows); delete v._rows; delete v._res; }
for (const p of PHASES) { const rr = posRows.filter((x) => x.phase === p.key); byPhase[p.key] = { label: p.label, samples: rr.length, distances: summaryByName(rr), time: timeSummary(rr) }; }
const movementSummary = { overall: summarize(movementRows.map((x) => x.distanceMoved)), averageSpeed: summarize(movementRows.map((x) => x.averageSpeed)), byAgent: agents.map((a) => { const rr = movementRows.filter((x) => x.agentKey === a); return { agent: a, distance: summarize(rr.map((x) => x.distanceMoved)), averageSpeed: summarize(rr.map((x) => x.averageSpeed)), aliveSeconds: summarize(rr.map((x) => x.aliveSeconds)) }; }), byMatch: movementRows };
const validChecks = commanderMatchRows.filter((x) => x.hpLossIdentityCheck && x.guardRawCheck && x.guardCountCheck).length;
const commanderAggregate = {
  rows: commanderMatchRows.length, matchingHpAndGuardCrossChecks: validChecks,
  incomingAttackEvents: commanderMatchRows.reduce((s, x) => s + x.incomingAttackEvents, 0), incomingBlocked: commanderMatchRows.reduce((s, x) => s + x.incomingBlocked, 0),
  incomingDirectHpLoss: r(commanderMatchRows.reduce((s, x) => s + x.incomingDirectHpLoss, 0)), incomingGuardRedirectedRaw: r(commanderMatchRows.reduce((s, x) => s + x.incomingGuardRedirectedRaw, 0)),
  incomingGuardHpLoss: r(commanderMatchRows.reduce((s, x) => s + x.incomingGuardHpLoss, 0)), incomingGuardRedirectEvents: commanderMatchRows.reduce((s, x) => s + x.incomingGuardRedirectEvents, 0),
  commandersWounded: commanderMatchRows.filter((x) => x.incomingDirectHpLoss > 0).length, commandersShared: commanderMatchRows.filter((x) => x.incomingGuardHpLoss > 0).length, commandersDead: commanderMatchRows.filter((x) => x.commanderDeathTick !== null).length,
  outgoingAttackEvents: commanderMatchRows.reduce((s, x) => s + x.outgoingAttackEvents, 0), outgoingDamagingEvents: commanderMatchRows.reduce((s, x) => s + x.outgoingDamagingEvents, 0),
  outgoingDirectHpLoss: r(commanderMatchRows.reduce((s, x) => s + x.outgoingDirectHpLoss, 0)), outgoingGuardHpLoss: r(commanderMatchRows.reduce((s, x) => s + x.outgoingGuardHpLoss, 0)),
  outgoingTotalHpLoss: r(commanderMatchRows.reduce((s, x) => s + x.outgoingTotalHpLoss, 0)), commanderKills: commanderMatchRows.reduce((s, x) => s + x.commanderKills, 0),
  byAgent: agents.map((a) => { const rr = commanderMatchRows.filter((x) => x.agentKey === a); return { agent: a, rows: rr.length, incomingAttacks: rr.reduce((s,x)=>s+x.incomingAttackEvents,0), directHpLoss: r(rr.reduce((s,x)=>s+x.incomingDirectHpLoss,0)), guardHpLoss: r(rr.reduce((s,x)=>s+x.incomingGuardHpLoss,0)), outgoingAttacks: rr.reduce((s,x)=>s+x.outgoingAttackEvents,0), outgoingTotalHpLoss: r(rr.reduce((s,x)=>s+x.outgoingTotalHpLoss,0)), kills: rr.reduce((s,x)=>s+x.commanderKills,0), deaths: rr.filter((x)=>x.commanderDeathTick!==null).length }; }),
  deaths: commanderDeathRows, eventsMustBeReadAs: 'hpLoss fields are actual post-mitigation HP decreases observed in the immediate rules; commanderDamage includes blocked contacts when flagged; not an estimate from samples.',
};
const perMatchTime = agents ? null : null;
const oneRowTime = Object.fromEntries(Object.entries(timeSummary(posRows)).filter(([k,v])=>v && typeof v==='object' && 'share' in v).map(([k,v])=>[k,v.share]));
const summary = {
  schema: 'd011-position-analysis/1', generatedAt: new Date().toISOString(),
  definitions: {
    commander2D: 'Commander self position (x,z) in raw world coordinates. Raw telemetry/CSV preserve x,z without rotation.',
    ownPerspective: 'For own-side visualizations only: ownX=x, ownZ=z for player; ownX=-x, ownZ=-z for enemy (180-degree rotation). +z is toward own side; plots place +z at bottom. Raw CSV stays world coordinates.',
    nearestOwn: 'Euclidean distance to nearest living same-side non-commander unit; null if none.',
    ownCentroid: 'Distance to arithmetic mean (x,z) of all living same-side non-commander units; null if none.',
    typeCentroid: 'Distance to arithmetic mean (x,z) of living friendly units of that type; null when that type has no living unit. Never zero-filled.',
    nearestEnemy: 'Distance to nearest living enemy unit, including the enemy commander if alive; null if none.',
    nearestEngaged: 'Distance to nearest living friendly ordinary unit in active combat state: has living target and (pendingAttack || attackTimer>0 || chargePhase in accelerating/charging/impact). This engine-state proxy includes ranged cadence; it is not a damage-event assertion. Null if no such unit.',
    guard: 'Living friendly ordinary unit within <=14.0 m 2D of living commander, same inclusive radius as engine COMMANDER_GUARD; counts by type.',
    noGuardTimeShare: 'share of living-commander 0.5s samples with guardCount=0; dead-commander samples excluded.',
    edge15: 'Primary edge definition fixed from nominal |x|,|z| boundary 90 m: |x|>=75 or |z|>=75 (outer 15 m strip). Sensitivity edge margins 10/20 m also reported.',
    corner30: 'Primary corner definition fixed from nominal square: |x|>=60 AND |z|>=60 (30m x30m corner zones). Sensitivity 20/25/35 m also reported.',
    timeProportionDenominator: 'living-commander samples only; all non-terminal end samples are living. Dead/terminal commander sample excluded from position/time proportions; death event is recorded separately.',
    sampling: 'onTick after complete evaluator tick: tick1 plus every 15 ticks (0.5s) plus exact terminal tick; samples are rounded to 1e-6 by sampler; elapsed game seconds.',
    movement: 'Instrumented every-tick displacement of commander between updateUnits start and end (includes locomotion, knockback and collision correction); averageSpeed=distance/(aliveTicks/30). sampledPathChord is sample-step diagnostic only.',
  },
  counts: { samplings: totalSamplePairs, livingCommanderSideSamples: aliveCommanderSamples, deadCommanderSideSamples: deadCommanderSamples, matchSideRows: movementRows.length },
  overall: { distances: summaryByName(posRows), time: timeSummary(posRows) },
  byAgent, byAgentOpponent, byPhase, byAgentPhase, byAgentOrientation,
  movement: movementSummary, commanderCombat: commanderAggregate,
};
fs.writeFileSync(path.join(ANALYSIS, 'position-summary.json'), JSON.stringify(summary, null, 2) + '\n');
writeCsv(path.join(ANALYSIS, 'position-by-agent.csv'), ['agentKey','samples',...DIST_METRICS.map((x) => x+'_mean'),...DIST_METRICS.map((x) => x+'_median'),...DIST_METRICS.map((x)=>x+'_p90'),...DIST_METRICS.map((x)=>x+'_p95'),'edgeShare','cornerShare','noGuardShare'], agents.map((a) => ({ agentKey: a, samples: byAgent[a].samples, ...Object.fromEntries(DIST_METRICS.flatMap((k) => { const s=byAgent[a].distances[k]; return [[k+'_mean',s.mean],[k+'_median',s.median],[k+'_p90',s.p90],[k+'_p95',s.p95]]; })), edgeShare: byAgent[a].time.edge15.share, cornerShare: byAgent[a].time.corner30.share, noGuardShare: byAgent[a].time.noGuard.share })));
writeCsv(path.join(ANALYSIS, 'position-by-agent-opponent.csv'), Object.keys({ ...Object.values(byAgentOpponent)[0], distances:1, time:1 }).filter((x)=>!['distances','time'].includes(x)).concat(DIST_METRICS.map((x)=>x+'_mean'),DIST_METRICS.map((x)=>x+'_p90'),['edgeShare','cornerShare','noGuardShare']), Object.values(byAgentOpponent).map((g) => ({ ...g, ...Object.fromEntries(DIST_METRICS.flatMap((k) => [[k+'_mean',g.distances[k].mean],[k+'_p90',g.distances[k].p90]])), edgeShare:g.time.edge15.share, cornerShare:g.time.corner30.share, noGuardShare:g.time.noGuard.share })));
writeCsv(path.join(ANALYSIS, 'position-by-agent-orientation.csv'), ['agentKey','side','samples','nearestOwn_mean','ownCentroid_mean','nearestEnemy_mean','nearestEngaged_mean','edgeShare','cornerShare','noGuardShare'], agents.flatMap((a) => byAgentOrientation[a].map((g) => ({ agentKey: a, ...g }))).map((g) => ({ agentKey: g.agentKey, side:g.side,samples:g.samples, nearestOwn_mean:g.distances.nearestOwn.mean, ownCentroid_mean:g.distances.ownCentroid.mean, nearestEnemy_mean:g.distances.nearestEnemy.mean, nearestEngaged_mean:g.distances.nearestEngaged.mean, edgeShare:g.time.edge15.share, cornerShare:g.time.corner30.share, noGuardShare:g.time.noGuard.share })));
writeCsv(path.join(ANALYSIS, 'position-by-phase.csv'), ['phase','samples',...DIST_METRICS.map((x)=>x+'_median'),...DIST_METRICS.map((x)=>x+'_p90'),'edgeShare','cornerShare','noGuardShare'], PHASES.map((p) => ({ phase:p.key,samples:byPhase[p.key].samples,...Object.fromEntries(DIST_METRICS.flatMap((k)=>[[k+'_median',byPhase[p.key].distances[k].median],[k+'_p90',byPhase[p.key].distances[k].p90]])),edgeShare:byPhase[p.key].time.edge15.share,cornerShare:byPhase[p.key].time.corner30.share,noGuardShare:byPhase[p.key].time.noGuard.share })));
const timeBins = [];
const binKeys = new Map();
for (const row of posRows) { const b = Math.floor(row.time / 5) * 5; const k = row.agentKey + '|' + b; if (!binKeys.has(k)) binKeys.set(k, []); binKeys.get(k).push(row); }
for (const [k, rows] of binKeys) { const [agent, t] = k.split('|'); timeBins.push({ agent, timeBinStartSec: Number(t), samples: rows.length, nearestOwnMean: r(mean(rows.map((x)=>x.nearestOwn))), ownCentroidMean: r(mean(rows.map((x)=>x.ownCentroid))), nearestEnemyMean: r(mean(rows.map((x)=>x.nearestEnemy))), nearestEngagedMean: r(mean(rows.map((x)=>x.nearestEngaged))), guardMean: r(mean(rows.map((x)=>x.guardCount))), noGuardShare: ratio(rows.filter((x)=>x.guardCount===0).length,rows.length), edgeShare: ratio(rows.filter((x)=>x.edge15).length,rows.length), cornerShare: ratio(rows.filter((x)=>x.corner30).length,rows.length) }); }
timeBins.sort((a,b)=>a.agent.localeCompare(b.agent)||a.timeBinStartSec-b.timeBinStartSec); writeCsv(path.join(ANALYSIS,'position-time-bins-5s.csv'),Object.keys(timeBins[0]),timeBins);
console.log(JSON.stringify({ counts:summary.counts, overall:summary.overall, movement: {distance:movementSummary.distance, averageSpeed:movementSummary.averageSpeed, byAgent:movementSummary.byAgent.map(x=>({agent:x.agent,distanceMean:x.distance.mean,speedMean:x.averageSpeed.mean}))}, commanderCombat: { ...commanderAggregate, byMatch:undefined }, byAgent: Object.fromEntries(agents.map(a=>[a,{n:byAgent[a].samples,noGuard:byAgent[a].time.noGuard.share,edge:byAgent[a].time.edge15.share,corner:byAgent[a].time.corner30.share,nearestOwnMedian:byAgent[a].distances.nearestOwn.median,ownCentroidMedian:byAgent[a].distances.ownCentroid.median,nearestEnemyMedian:byAgent[a].distances.nearestEnemy.median,nearestEngagedMedian:byAgent[a].distances.nearestEngaged.median}]))}, null, 2));
