// D1: read-only diagnostic reruns of exactly four C2 cases. The formal evaluator
// result is compared byte-for-byte by resultDigest to the original C2 result.
// Extra traces live outside the result and never write game state.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const D1 = path.resolve(HERE, '..');
const REVIEW = path.resolve(D1, '..');
const REPO = path.join(REVIEW, 'repo');
const C = path.join(REVIEW, 'c-stage');
const MANIFEST_FILE = path.join(D1, 'diagnostic-manifest.json');
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const manifestBytes = fs.readFileSync(MANIFEST_FILE);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const lock = fs.readFileSync(path.join(D1, 'diagnostic-manifest.sha256'), 'utf8').trim().split(/\s+/)[0];
if (sha(manifestBytes) !== lock) throw new Error('diagnostic manifest SHA mismatch');
const git = (args) => execFileSync('git', ['-C', REPO, ...args]).toString('utf8').trim();
if (git(['branch', '--show-current']) !== manifest.branch) throw new Error('D1 branch changed');
if (git(['rev-parse', 'HEAD']) !== manifest.baselineHead) throw new Error('D1 HEAD changed');
if (git(['rev-parse', 'main']) !== manifest.baselineMain) throw new Error('main changed');
if (git(['status', '--porcelain']) !== '') throw new Error('D1 working tree is not clean');
if (sha(fs.readFileSync(path.join(C, 'results', 'C2.jsonl'))) !== manifest.sourceC.c2ResultsSha256) throw new Error('C2 results changed');

const evaluatorModule = await import(pathToFileURL(path.join(REPO, 'agent-kit', 'sim', 'evaluator.mjs')).href);
const { runMatch, EVALUATOR_ID, EVALUATOR_VERSION } = evaluatorModule;
if (EVALUATOR_ID !== 'snowfield-tick-exact' || EVALUATOR_VERSION !== '1.0.0') throw new Error('unexpected evaluator');

const TRACES = path.join(D1, 'traces');
const RERUNS = path.join(D1, 'reruns');
const LOGS = path.join(D1, 'logs');
for (const dir of [TRACES, RERUNS, LOGS]) fs.mkdirSync(dir, { recursive: true });
const round = (v, d = 6) => (typeof v === 'number' && Number.isFinite(v)) ? Number(v.toFixed(d)) : null;
const plain = (v) => v === undefined ? null : JSON.parse(JSON.stringify(v));
const TYPES = ['spear', 'sword', 'archer', 'lancer', 'horsearcher'];
const sideNames = ['player', 'enemy'];
function targetSummary(unit) {
  if (!unit || !unit.target || unit.target.dead) return null;
  const t = unit.target;
  return {
    id: t.id, side: t.side, type: t.type, group: t.group,
    x: round(t.pos.x), z: round(t.pos.z),
    distance: round(Math.hypot(t.pos.x - unit.pos.x, t.pos.z - unit.pos.z)),
    dead: !!t.dead,
  };
}
function orderSummary(order) {
  if (!order) return null;
  const t = order.target && typeof order.target === 'object' ? order.target : null;
  const target = t ? {
    ...(Number.isFinite(t.x) ? { x: round(t.x) } : {}),
    ...(Number.isFinite(t.z) ? { z: round(t.z) } : {}),
    ...(Number.isFinite(t.radius) ? { radius: t.radius } : {}),
    ...(typeof t.priority === 'string' ? { priority: t.priority } : {}),
    ...(Number.isFinite(t.unitId) ? { unitId: t.unitId } : {}),
  } : null;
  return {
    action: order.action || null,
    version: order.version === undefined ? null : order.version,
    target: target && Object.keys(target).length ? target : null,
    targetUnitId: order.targetUnitId === undefined ? null : order.targetUnitId,
    issuedAt: order.issuedAt === undefined ? null : round(order.issuedAt),
    source: order.source || null,
    agentId: order.agentId || null,
    unitIds: Array.isArray(order.unitIds) ? order.unitIds.slice() : null,
    formation: order.formation || null,
  };
}
function resolveEffectiveGroupOrder(orders, unit) {
  if (!orders || !unit) return null;
  const keys = ['all', unit.group, unit.type].filter(Boolean);
  let effective = null;
  for (const key of keys) {
    const candidate = orders[key];
    if (!candidate || typeof candidate.action !== 'string') continue;
    const version = Number(candidate.version);
    if (!Number.isFinite(version)) continue;
    if (!effective || version > effective.version) {
      effective = { ...candidate, key, version };
    }
  }
  return effective;
}
function effectiveUnitOrder(game, unit) {
  const global = resolveEffectiveGroupOrder(game.orders[unit.side] || {}, unit);
  const individual = game.unitOrders[unit.side].get(unit.id) || null;
  if (game.manualControl[unit.side].has(unit.id) && individual) return { order: individual, origin: 'individual-manual' };
  if (!individual) return global ? { order: global, origin: 'group' } : null;
  if (!global) return { order: individual, origin: 'individual' };
  return individual.version > global.version
    ? { order: individual, origin: 'individual' } : { order: global, origin: 'group' };
}
function unitSnapshot(game, u) {
  const ord = u.type === 'commander'
    ? (game.commanderOrders[u.side] ? { order: game.commanderOrders[u.side], origin: 'commander' } : null)
    : effectiveUnitOrder(game, u);
  return {
    id: u.id, side: u.side, type: u.type, group: u.group, isCommander: u.type === 'commander',
    hp: round(u.hp), maxHp: u.maxHp, ammo: u.ammo || 0, dead: false,
    x: round(u.pos.x), z: round(u.pos.z),
    facingX: round(u.facing.x), facingZ: round(u.facing.z),
    vx: round(u.velocity.x), vz: round(u.velocity.z), speedBase: u.speed, speedCurrent: round(u.speedCurrent || 0),
    stillTime: round(u.stillTime || 0), staggerT: round(u.staggerT || 0), guardBrokenT: round(u.guardBrokenT || 0),
    attackTimer: round(u.attackTimer), blockStamina: round(u.blockStamina),
    formation: u.formation, formationTargetX: round(u.formationTarget.x), formationTargetZ: round(u.formationTarget.z),
    homeX: round(u.home.x), homeZ: round(u.home.z),
    formationOffsetX: round(u.formationOffset.x), formationOffsetZ: round(u.formationOffset.z),
    target: targetSummary(u), targetTimer: round(u.targetTimer),
    pendingAttack: u.pendingAttack ? { targetId: u.pendingAttack.targetId, remaining: round(u.pendingAttack.remaining), reach: round(u.pendingAttack.reach), damage: round(u.pendingAttack.damage) } : null,
    chargePhase: u.chargePhase || null, chargeCooldown: round(u.chargeCooldown || 0),
    passThroughT: u.passThroughT === undefined ? null : round(u.passThroughT),
    stuckT: u.stuckT === undefined ? null : round(u.stuckT),
    currentOrder: ord ? orderSummary(ord.order) : null,
    orderOrigin: ord ? ord.origin : null,
  };
}
function runtimeSummary(r) {
  if (!r) return null;
  return {
    decisions: r.decisions || 0, acceptedCommands: r.acceptedCommands || 0, commanderOrders: r.commanderOrders || 0,
    rejectedBatches: r.rejectedBatches || 0, rejectedCommands: r.rejectedCommands || 0, errors: r.errors || 0,
    lastError: r.lastError === undefined ? null : r.lastError,
    timer: round(r.timer), pending: !!r.pending, lastDecisionAt: r.lastDecisionAt == null ? null : round(r.lastDecisionAt),
    squadCount: Object.keys(r.squads || {}).length,
  };
}
function sideSummary(game, side) {
  const live = game.units.filter((u) => u.side === side && u.type !== 'commander' && !u.dead);
  const c = game.commanders[side];
  const byType = Object.fromEntries(TYPES.map((t) => [t, live.filter((u) => u.type === t).length]));
  const hpRaw = live.reduce((s, u) => s + u.hp, 0);
  return {
    hpRawNonCommander: round(hpRaw),
    hpCommander: round(c ? c.hp : 0),
    hpForDamageTracking: round(hpRaw + (c && !c.dead ? Math.max(0, c.hp) : 0)),
    survivors: live.length, aliveByType: byType,
    commander: c ? { id: c.id, dead: !!c.dead, hp: round(c.hp), x: round(c.pos.x), z: round(c.pos.z) } : null,
  };
}
function snapshot(game, captureReason) {
  return {
    tick: game.tick, elapsed: round(game.elapsed), phase: game.phase, captureReason,
    nextOrderVersion: game.nextOrderVersion, formationQuality: { ...game.formationQuality },
    sides: { player: sideSummary(game, 'player'), enemy: sideSummary(game, 'enemy') },
    runtime: { player: runtimeSummary(game.agentRuntime.player), enemy: runtimeSummary(game.agentRuntime.enemy) },
    units: game.units.filter((u) => !u.dead).map((u) => unitSnapshot(game, u)),
    commanderOrders: { player: plain(game.commanderOrders.player), enemy: plain(game.commanderOrders.enemy) },
    projectiles: game.projectiles.map((p) => ({
      sourceId: p.source && p.source.id, sourceSide: p.source && p.source.side, sourceType: p.source && p.source.type,
      targetId: p.target && p.target.id, elapsed: round(p.elapsed), duration: round(p.duration), damage: round(p.damage),
    })),
    combatStats: plain(game.combatStats),
    manualControl: { player: game.manualControl.player.size, enemy: game.manualControl.enemy.size },
    nearestEnemyDistance: round(game.nearestEnemyDistance),
  };
}
function orderRecord(tick, side, kind, order) {
  const t = order.target && typeof order.target === 'object' ? order.target : null;
  return {
    tick, side, kind, version: order.version == null ? null : order.version, action: order.action || null,
    target: t ? {
      ...(Number.isFinite(t.x) ? { x: round(t.x) } : {}),
      ...(Number.isFinite(t.z) ? { z: round(t.z) } : {}),
      ...(Number.isFinite(t.radius) ? { radius: t.radius } : {}),
      ...(typeof t.priority === 'string' ? { priority: t.priority } : {}),
      ...(Number.isFinite(t.unitId) ? { unitId: t.unitId } : {}),
    } : null,
    targetUnitId: order.targetUnitId == null ? null : order.targetUnitId,
    issuedAt: order.issuedAt == null ? null : round(order.issuedAt),
    source: order.source || null, agentId: order.agentId || null,
    unitIds: Array.isArray(order.unitIds) ? order.unitIds.slice() : null,
    formation: order.formation || null,
  };
}

const outputs = [];
for (const c of manifest.cases) {
  console.error(`[D1] running ${c.diagnosticId} ${c.originalCaseId}`);
  let lastGame = null;
  let previousHp = null;
  let previousTotal = null;
  const damageEvents = [];
  const periodic = new Map();
  const rollingDamageSnapshots = [];
  const commandHistory = [];
  const seenVersions = new Set();
  const onTick = (context) => {
    const game = context.game;
    lastGame = game;
    const tick = context.tick;
    // Commands: inspect actual post-decision order objects (read-only).
    for (const side of sideNames) {
      for (const [, order] of game.unitOrders[side].entries()) {
        if (!order || order.version == null) continue;
        const key = `${side}|${order.version}`;
        if (seenVersions.has(key)) continue;
        seenVersions.add(key);
        commandHistory.push(orderRecord(tick, side, 'unit', order));
      }
      for (const [, order] of Object.entries(game.orders[side] || {})) {
        if (!order || order.version == null) continue;
        const key = `${side}|${order.version}`;
        if (seenVersions.has(key)) continue;
        seenVersions.add(key);
        commandHistory.push(orderRecord(tick, side, 'group', order));
      }
      const co = game.commanderOrders[side];
      if (co && co.version != null) {
        const key = `${side}|${co.version}`;
        if (!seenVersions.has(key)) {
          seenVersions.add(key);
          commandHistory.push(orderRecord(tick, side, 'commander', co));
        }
      }
    }
    // Per-tick HP delta events (includes deaths and commander HP).
    if (previousHp === null) {
      previousHp = new Map(game.units.map((u) => [u.id, { hp: u.hp, dead: !!u.dead }]));
      previousTotal = {
        player: sideSummary(game, 'player').hpForDamageTracking,
        enemy: sideSummary(game, 'enemy').hpForDamageTracking,
      };
    } else {
      const changes = [];
      for (const u of game.units) {
        const old = previousHp.get(u.id);
        if (!old) continue;
        if (Math.abs(u.hp - old.hp) > 1e-9 || !!u.dead !== old.dead) {
          changes.push({
            id: u.id, side: u.side, type: u.type, hpBefore: round(old.hp), hpAfter: round(u.hp),
            deadBefore: old.dead, deadAfter: !!u.dead,
          });
        }
      }
      const totalNow = {
        player: sideSummary(game, 'player').hpForDamageTracking,
        enemy: sideSummary(game, 'enemy').hpForDamageTracking,
      };
      const dropTotal = round((previousTotal.player - totalNow.player) + (previousTotal.enemy - totalNow.enemy));
      if (changes.length || Math.abs(dropTotal) > 1e-9) {
        const event = {
          tick, elapsed: round(game.elapsed), phase: game.phase,
          totalsBefore: previousTotal, totalsAfter: totalNow, totalHpDrop: dropTotal,
          unitChanges: changes,
        };
        damageEvents.push(event);
        if (tick >= 1500) {
          rollingDamageSnapshots.push(snapshot(game, 'damage'));
          while (rollingDamageSnapshots.length > 3) rollingDamageSnapshots.shift();
        }
      }
      previousHp = new Map(game.units.map((u) => [u.id, { hp: u.hp, dead: !!u.dead }]));
      previousTotal = totalNow;
    }
    // Periodic snapshots every 60 ticks from tick 1500; includes tick 1800.
    if (tick >= 1500 && tick % 60 === 0) {
      periodic.set(tick, snapshot(game, 'periodic'));
    }
  };
  const result = runMatch({
    playerFile: path.join(REPO, c.playerFile),
    enemyFile: path.join(REPO, c.enemyFile),
    seed: c.seed, mode: c.mode, safetyTicks: c.safetyTicks,
    roster: c.roster, enemyRoster: c.enemyRoster,
    formations: c.formations, enemyFormations: c.enemyFormations,
    onTick,
    runMeta: {
      diagnosticId: c.diagnosticId, originalCaseId: c.originalCaseId,
      experimentId: manifest.experimentId, role: c.role,
      observer: 'D1 read-only diagnostic; no game writes',
    },
  });
  if (!lastGame) throw new Error('no onTick called');
  const digestMatches = result.resultDigest.value === c.originalResultDigest;
  const finalSnap = snapshot(lastGame, 'final');
  periodic.set(finalSnap.tick, finalSnap);
  for (const snap of rollingDamageSnapshots) {
    const existing = periodic.get(snap.tick);
    if (existing) existing.captureReason = existing.captureReason + ',damage';
    else periodic.set(snap.tick, snap);
  }
  const snapshots = [...periodic.values()].sort((a, b) => a.tick - b.tick);
  fs.writeFileSync(path.join(RERUNS, `${c.diagnosticId}.result.json`), JSON.stringify(result, null, 2) + '\n');
  fs.writeFileSync(path.join(TRACES, `${c.diagnosticId}.snapshots.jsonl`), snapshots.map((s) => JSON.stringify(s)).join('\n') + '\n');
  fs.writeFileSync(path.join(TRACES, `${c.diagnosticId}.damage-events.jsonl`), damageEvents.map((e) => JSON.stringify(e)).join('\n') + (damageEvents.length ? '\n' : ''));
  fs.writeFileSync(path.join(TRACES, `${c.diagnosticId}.command-history.jsonl`), commandHistory.map((e) => JSON.stringify(e)).join('\n') + (commandHistory.length ? '\n' : ''));
  const lastDamageEvent = damageEvents[damageEvents.length - 1] || null;
  const summary = {
    diagnosticId: c.diagnosticId, originalCaseId: c.originalCaseId, role: c.role,
    seed: c.seed, opponentKey: c.opponentKey, candidateSide: c.candidateSide,
    evaluator: result.evaluator, termination: result.termination, outcome: result.outcome,
    engineResult: result.engineResult, evaluatorResult: result.evaluatorResult,
    originalResultDigest: c.originalResultDigest, diagnosticResultDigest: result.resultDigest.value,
    digestMatchesOriginal: digestMatches,
    finalState: result.finalState, runtime: result.runtime,
    lastDamageEvent, damageEventsCount: damageEvents.length,
    commandHistoryCount: commandHistory.length, snapshotCount: snapshots.length,
    snapshotTicks: snapshots.map((s) => s.tick),
    lastDamageRollingSnapshotTicks: rollingDamageSnapshots.map((s) => s.tick),
    recentGameLogs: lastGame.logs.slice(-12).map((x) => ({ time: round(x.time), side: x.side, message: x.message })),
    gameLogCount: lastGame.logs.length,
  };
  fs.writeFileSync(path.join(TRACES, `${c.diagnosticId}.summary.json`), JSON.stringify(summary, null, 2) + '\n');
  outputs.push(summary);
  console.log(JSON.stringify({
    diagnosticId: c.diagnosticId, originalCaseId: c.originalCaseId, role: c.role,
    source: result.termination.source, actualTick: result.termination.actualTick,
    outcome: result.outcome.winner, endReason: result.outcome.endReason,
    originalDigest: c.originalResultDigest, diagnosticDigest: result.resultDigest.value,
    digestMatchesOriginal: digestMatches,
    lastDamageEventTick: lastDamageEvent ? lastDamageEvent.tick : null,
    damageEvents: damageEvents.length, snapshots: snapshots.length, commands: commandHistory.length,
  }));
  if (!digestMatches) throw new Error(`D1 diagnostic digest mismatch for ${c.originalCaseId}: ${result.resultDigest.value} != ${c.originalResultDigest}`);
}
fs.writeFileSync(path.join(D1, 'diagnostic-index.json'), JSON.stringify({
  checkedAt: new Date().toISOString(), manifestSha256: lock,
  allDigestsMatchOriginal: outputs.every((x) => x.digestMatchesOriginal),
  cases: outputs,
}, null, 2) + '\n');
console.log(JSON.stringify({ allDigestsMatchOriginal: outputs.every((x) => x.digestMatchesOriginal), count: outputs.length }, null, 2));
