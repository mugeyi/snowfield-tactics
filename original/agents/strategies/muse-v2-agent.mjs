// ChatGPT V2 Agent — Snowfield Agent V2 (M8 commander-aware)
//
// Single-file strategy. No external imports: it can be uploaded through the
// web Agent management centre or loaded directly by the Agent Runtime.
//
// Design (internal modules, all in this file):
//   BattlefieldAnalyzer  - extracts force composition, centres, dispersion,
//                          cavalry / ranged threats and line integrity.
//   CommanderController  - independent commander safety controller with
//                          safe / caution / danger levels, hysteresis, a
//                          dynamically computed rear safe point and strict
//                          command persistence (no follow-spam).
//   ArmyPlanner          - global tactical state machine with observation
//                          hysteresis and a no-progress engagement escalator.
//   SquadManager         - persistent squads (max 5), synchronised only on
//                          membership change; squad orders are deferred until
//                          the next snapshot confirms the squads exist.
//   UnitCommander        - per-role squad orders (spear screen, sword guard,
//                          archer core, lancer reserve, horse-archer mobile).
//   CommandOptimizer     - current-order comparison, persistent targets,
//                          unique clientOrderIds and the 40-command cap.
//   DecisionDiagnostics  - compact trace stored in memory.lastDecisionTrace.
//
// Protocol facts honoured here (verified against agents/protocol/v2.js):
//   * commander control uses type "commander_order" only (never the V1
//     type:"order", group:"commander" shape), at most one per batch, only
//     when snapshot.capabilities.commanderOrders === true, only for the own
//     living commander, and "move" is the only action carrying a target.
//   * the commander is never placed in unitIds; dead / enemy / manually
//     locked units are never selected.
//   * ranged actions (volley/fireAtWill/ceasefire) are only issued for
//     selections that still have ammunition; ceasefire is never used.
//   * no command carries a server-owned "version" field.

export const meta = {
  id: "my-v2-agent",
  name: "ChatGPT V2 Agent",
  version: "0.2.0",
  protocolVersion: 2,
  description:
    "M8 commander-aware V2 strategy: global battlefield analysis, " +
    "hysteretic tactical states, persistent squads, commander safety " +
    "control with command persistence."
};

const PREFIX = "cgpt";
const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const SQUAD_DEFS = [
  { squadId: "spear-screen", name: "Spear Screen", types: ["spear"] },
  { squadId: "sword-guard", name: "Sword Guard", types: ["sword"] },
  { squadId: "archer-core", name: "Archer Core", types: ["archer"] },
  { squadId: "lancer-reserve", name: "Lancer Reserve", types: ["lancer"] },
  { squadId: "horse-mobile", name: "Horse Mobile", types: ["horsearcher"] }
];
const MANAGED_SQUADS = new Set(SQUAD_DEFS.map((def) => def.squadId));

// ---------------------------------------------------------------------------
// Small numeric / geometry helpers (defensive: never produce NaN targets)
// ---------------------------------------------------------------------------

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, finite(value, min)));
}

function dist(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(finite(a.x) - finite(b.x), finite(a.z) - finite(b.z));
}

function centroid(units) {
  if (!units.length) return { x: 0, z: 0 };
  return {
    x: units.reduce((sum, u) => sum + finite(u.x), 0) / units.length,
    z: units.reduce((sum, u) => sum + finite(u.z), 0) / units.length
  };
}

function byType(units, type) {
  return units.filter((u) => u.type === type);
}

function typeCounts(units) {
  return Object.fromEntries(TYPES.map((t) => [t, byType(units, t).length]));
}

function totalHp(units) {
  return units.reduce((sum, u) => sum + Math.max(0, finite(u.hp)), 0);
}

function totalMaxHp(units) {
  return units.reduce(
    (sum, u) => sum + Math.max(0, finite(u.maxHp, finite(u.hp))),
    0
  );
}

function ammoOf(unit) {
  return Math.max(0, finite(unit.ammo ?? unit.maxAmmo ?? 0));
}

function totalAmmo(units) {
  return units.reduce((sum, u) => sum + ammoOf(u), 0);
}

function dispersion(units, center) {
  if (!units.length) return 0;
  return units.reduce((sum, u) => sum + dist(u, center), 0) / units.length;
}

function isCharging(unit) {
  return Boolean(unit.chargePhase) ||
    (typeof unit.state === "string" && unit.state.startsWith("charge:"));
}

function boundedPoint(snapshot, point) {
  const halfW = (finite(snapshot.battlefieldSize?.width, 180) / 2) - 2;
  const halfD = (finite(snapshot.battlefieldSize?.depth, 180) / 2) - 2;
  return {
    x: clamp(point.x, -halfW, halfW),
    z: clamp(point.z, -halfD, halfD)
  };
}

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

function freshMemory(snapshot) {
  return {
    battleId: snapshot.battleId ?? null,
    tacticalState: "balanced",
    stateObservations: [],
    pendingState: null,
    pendingCount: 0,
    stateSinceDecision: 0,
    lastEnemyCenter: null,
    lastOwnCenter: null,
    lastEnemyHp: null,
    noProgress: 0,
    engage: false,
    engageBaselineHp: null,
    persistentTargets: {},
    cmdr: {
      level: "safe",
      calmCount: 0,
      lastAction: null,
      lastTarget: null,
      lastEmitDecision: -100,
      lastEmitHpRatio: null,
      lastNearest: null,
      emitted: 0,
      overwrites: 0
    },
    stats: { decisions: 0, squadSyncBatches: 0, ordersIssued: 0 }
  };
}

function battleMemory(snapshot, context) {
  const previous = context?.memory;
  if (previous && previous.battleId === (snapshot.battleId ?? null) && previous.cmdr) {
    // Shallow-copy so callers never mutate the runtime's stored object.
    return {
      ...previous,
      stateObservations: [...(previous.stateObservations || [])].slice(-6),
      persistentTargets: { ...(previous.persistentTargets || {}) },
      cmdr: { ...(previous.cmdr || {}) },
      stats: { ...(previous.stats || { decisions: 0, squadSyncBatches: 0, ordersIssued: 0 }) }
    };
  }
  return freshMemory(snapshot);
}

// ---------------------------------------------------------------------------
// BattlefieldAnalyzer
// ---------------------------------------------------------------------------

function livingUnits(snapshot, side) {
  return (Array.isArray(snapshot.units) ? snapshot.units : []).filter(
    (u) => u && u.side === side && !u.dead && Number.isFinite(u.x) && Number.isFinite(u.z)
  );
}

function analyze(snapshot, side, enemySide) {
  const ownAll = livingUnits(snapshot, side);
  const own = ownAll.filter((u) => !u.manualControlLocked);
  const enemy = livingUnits(snapshot, enemySide);
  const ownCenter = centroid(ownAll);
  const enemyCenter = centroid(enemy);
  const archers = byType(own, "archer");
  const archerCenter = archers.length ? centroid(archers) : ownCenter;
  const enemyCavalry = enemy.filter((u) => u.type === "lancer" || u.type === "horsearcher");
  const enemyCounts = typeCounts(enemy);
  const ownCounts = typeCounts(ownAll);
  const ownHp = totalHp(ownAll);
  const enemyHp = totalHp(enemy);
  const ownMaxHp = totalMaxHp(ownAll);
  const enemyMaxHp = totalMaxHp(enemy);
  const closeCavToArchers = enemyCavalry.filter((u) => dist(u, archerCenter) < 34);
  const chargingCav = enemyCavalry.filter(isCharging);
  const enemyDispersion = dispersion(enemy, enemyCenter);
  const enemyQuality = finite(
    snapshot.sides?.[enemySide]?.formationQuality,
    finite(enemy.length ? averageQuality(enemy) : 1, 1)
  );
  // Weak flank: side of the enemy centre with fewer soldiers.
  let left = 0;
  let right = 0;
  for (const u of enemy) {
    if (u.x < enemyCenter.x) left += 1;
    else right += 1;
  }
  const weakFlank = {
    side: left <= right ? "left" : "right",
    imbalance: Math.abs(left - right),
    point: boundedPoint(snapshot, {
      x: enemyCenter.x + (left <= right ? -22 : 22),
      z: enemyCenter.z
    })
  };
  // Is the own front line broken? Enemy units that have passed behind the
  // own infantry centre toward the own rear.
  const rearDir = side === "player" ? 1 : -1;
  const infantry = ownAll.filter((u) => u.type === "spear" || u.type === "sword");
  const infantryCenter = infantry.length ? centroid(infantry) : ownCenter;
  const breakthrough = enemy.filter(
    (u) => (u.z - infantryCenter.z) * rearDir > 6 && dist(u, infantryCenter) < 30
  );
  // Core centre: infantry + archers. Cavalry roams, so the all-units centre
  // is too noisy to anchor the commander's position on.
  const coreUnits = ownAll.filter((u) => u.type !== "lancer" && u.type !== "horsearcher");
  const coreCenter = coreUnits.length ? centroid(coreUnits) : ownCenter;
  return {
    ownAll, own, enemy, ownCenter, enemyCenter, archers, archerCenter,
    enemyCavalry, enemyCounts, ownCounts, ownHp, enemyHp,
    ownHpRatio: ownMaxHp > 0 ? ownHp / ownMaxHp : 0,
    enemyHpRatio: enemyMaxHp > 0 ? enemyHp / enemyMaxHp : 0,
    closeCavToArchers, chargingCav, enemyDispersion, enemyQuality,
    weakFlank, breakthrough, infantryCenter, coreCenter,
    centerDistance: dist(ownCenter, enemyCenter),
    rearDir,
    side,
    commander: snapshot.commanders?.[side] || null
  };
}

function averageQuality(units) {
  if (!units.length) return 1;
  return units.reduce((sum, u) => sum + finite(u.formationQuality, 1), 0) / units.length;
}

// ---------------------------------------------------------------------------
// ArmyPlanner: tactical state with hysteresis
// ---------------------------------------------------------------------------

function observeState(a) {
  if (
    (a.ownHpRatio < 0.35 && a.ownHpRatio < a.enemyHpRatio - 0.08) ||
    (a.enemy.length > 0 && a.ownAll.length <= a.enemy.length * 0.5 && a.ownHpRatio < 0.55)
  ) return "retreat_or_regroup";
  if (a.closeCavToArchers.length >= 2 || (a.closeCavToArchers.length >= 1 && a.chargingCav.length >= 1)) {
    return "archer_protection";
  }
  const cavShare = a.enemy.length ? a.enemyCavalry.length / a.enemy.length : 0;
  if (cavShare >= 0.3 || a.chargingCav.length >= 2) return "cavalry_threat";
  if (a.enemyDispersion > 32 || a.enemyQuality < 0.42) return "enemy_disorganized";
  if (
    (a.enemyDispersion > 25 && a.enemyQuality < 0.62) ||
    (a.weakFlank.imbalance >= Math.max(4, a.enemy.length * 0.3) && a.enemyQuality < 0.7)
  ) return "flank_opportunity";
  if (a.ownHpRatio > a.enemyHpRatio + 0.12 && a.enemyHpRatio < 0.7) return "offensive";
  if (a.centerDistance < 32 && a.ownHpRatio <= a.enemyHpRatio + 0.02) return "defensive";
  return "balanced";
}

const IMMEDIATE_STATES = new Set(["retreat_or_regroup", "archer_protection"]);

function updateTacticalState(memory, a, decisionNumber) {
  const observed = observeState(a);
  memory.stateObservations = [...(memory.stateObservations || []), observed].slice(-6);
  const current = memory.tacticalState || "balanced";
  if (observed === current) {
    memory.pendingState = null;
    memory.pendingCount = 0;
    return { state: current, observed, switched: false };
  }
  if (IMMEDIATE_STATES.has(observed)) {
    memory.tacticalState = observed;
    memory.stateSinceDecision = decisionNumber;
    memory.pendingState = null;
    memory.pendingCount = 0;
    return { state: observed, observed, switched: true };
  }
  if (memory.pendingState === observed) memory.pendingCount += 1;
  else {
    memory.pendingState = observed;
    memory.pendingCount = 1;
  }
  // Require two consecutive observations before a non-emergency switch, so a
  // single noisy snapshot cannot flip the whole army plan.
  if (memory.pendingCount >= 2) {
    memory.tacticalState = observed;
    memory.stateSinceDecision = decisionNumber;
    memory.pendingState = null;
    memory.pendingCount = 0;
    return { state: observed, observed, switched: true };
  }
  return { state: current, observed, switched: false };
}

function updateEngagement(memory, a) {
  // No-progress escalator (own implementation of the M7 lesson): if enemy HP
  // has not fallen for several decisions, holding is failing — engage.
  if (Number.isFinite(memory.lastEnemyHp)) {
    if (a.enemyHp >= memory.lastEnemyHp - 0.5) memory.noProgress = (memory.noProgress || 0) + 1;
    else memory.noProgress = 0;
  }
  memory.lastEnemyHp = a.enemyHp;
  // Contact escalator: ranged damage alone can look like "progress" while
  // the melee line never commits. Sustained close contact must also commit
  // the swords and lancers.
  if (a.centerDistance < 27) memory.contactCount = (memory.contactCount || 0) + 1;
  else memory.contactCount = 0;
  if (!memory.engage && (memory.noProgress >= 4 || memory.contactCount >= 3)) {
    memory.engage = true;
    memory.engageBaselineHp = a.enemyHp;
    memory.noProgress = 0;
  }
  if (memory.engage && a.enemyHp < (memory.engageBaselineHp ?? Infinity) * 0.82) {
    memory.engage = false;
    memory.engageBaselineHp = null;
  }
}

// ---------------------------------------------------------------------------
// CommanderController
// ---------------------------------------------------------------------------

function commanderSafePoint(snapshot, side, a, commander, nearestEnemy) {
  const rearDir = a.rearDir;
  // Base: behind the own army centre, blended toward the commander's current
  // lateral position so the commander does not teleport across the army.
  let x = a.ownCenter.x * 0.65 + finite(commander.x) * 0.35;
  let z = a.ownCenter.z + rearDir * 16;
  // Push away from the nearest enemy when it is close.
  if (nearestEnemy && dist(nearestEnemy, { x, z }) < 32) {
    const dx = x - nearestEnemy.x;
    const dz = z - nearestEnemy.z;
    const len = Math.hypot(dx, dz) || 1;
    const push = Math.min(14, 32 - dist(nearestEnemy, { x, z }));
    x += (dx / len) * push;
    z += (dz / len) * push + rearDir * 4;
  }
  // Never end up closer to the enemy centre than the army centre is.
  const point = boundedPoint(snapshot, { x, z });
  if (dist(point, a.enemyCenter) < dist(a.ownCenter, a.enemyCenter) + 4) {
    point.z = clamp(a.ownCenter.z + rearDir * 20, -88, 88);
  }
  // Never disconnect from the army: at most 30 units behind the army centre
  // and never parked at the map edge.
  if ((point.z - a.ownCenter.z) * rearDir > 30) {
    point.z = a.ownCenter.z + rearDir * 30;
  }
  point.z = clamp(point.z, -66, 66);
  point.x = clamp(point.x, -64, 64);
  return boundedPoint(snapshot, point);
}

function anchoredSafePoint(snapshot, memory, a, commander, nearestEnemy, level, decisionNumber) {
  // Anchor the safe point so a drifting army centre does not drag the
  // commander into a new move order every couple of decisions. The anchor
  // is only recomputed when it becomes unsafe, the army has genuinely
  // relocated, or it has aged out with a materially different fresh point.
  const cmdr = memory.cmdr;
  const fresh = commanderSafePoint(snapshot, a.side, a, commander, nearestEnemy);
  const anchor = cmdr.safeAnchor;
  if (!anchor) {
    cmdr.safeAnchor = { target: fresh, decision: decisionNumber, baseCenter: { ...a.ownCenter } };
    return fresh;
  }
  const anchorUnsafe = a.enemy.some((u) => dist(u, anchor.target) < 20);
  const armyMoved = dist(a.ownCenter, anchor.baseCenter) > 18;
  const aged = decisionNumber - anchor.decision >= 6 && dist(fresh, anchor.target) > 12;
  if (anchorUnsafe || armyMoved || (level === "danger" && dist(fresh, anchor.target) > 12) || aged) {
    cmdr.safeAnchor = { target: fresh, decision: decisionNumber, baseCenter: { ...a.ownCenter } };
    return fresh;
  }
  return { ...anchor.target };
}

function planCommander(snapshot, context, memory, a, reasons) {
  const side = snapshot.controlledSide;
  const commander = snapshot.commanders?.[side];
  const cmdr = memory.cmdr;
  if (snapshot.capabilities?.commanderOrders !== true) {
    reasons.push({ code: "commander_capability_absent" });
    return null;
  }
  if (!commander || commander.dead || !Number.isFinite(commander.x)) {
    reasons.push({ code: "commander_unavailable" });
    return null;
  }
  const hpRatio = commander.maxHp > 0 ? finite(commander.hp) / commander.maxHp : 1;
  let nearestEnemy = null;
  let nearestDist = Infinity;
  for (const u of a.enemy) {
    const d = dist(u, commander);
    if (d < nearestDist) {
      nearestDist = d;
      nearestEnemy = u;
    }
  }
  const within20 = a.enemy.filter((u) => dist(u, commander) <= 20).length;
  const within30 = a.enemy.filter((u) => dist(u, commander) <= 30).length;
  const cavNear = a.enemyCavalry.filter((u) => dist(u, commander) <= 38);
  const chargingNear = cavNear.filter(isCharging);
  const protectors = a.ownAll.filter(
    (u) => (u.type === "spear" || u.type === "sword") && dist(u, commander) <= 20
  ).length;
  const armyDistance = dist(commander, a.coreCenter);

  let score = 0;
  if (nearestDist < 12) score += 3;
  else if (nearestDist < 20) score += 2;
  else if (nearestDist < 30) score += 1;
  if (within20 >= 2) score += 2;
  else if (within30 >= 3) score += 1;
  if (cavNear.length) score += 1;
  if (chargingNear.length) score += 2;
  if (hpRatio < 0.5) score += 2;
  else if (hpRatio < 0.75) score += 1;
  if (protectors === 0) score += 2;
  else if (protectors === 1) score += 1;
  if (a.breakthrough.length) score += 2;

  // Hysteresis: escalate immediately, de-escalate only after the score stays
  // clearly below the current level's band for two consecutive decisions.
  const rawLevel = score >= 6 ? "danger" : score >= 3 ? "caution" : "safe";
  const rank = { safe: 0, caution: 1, danger: 2 };
  let level = cmdr.level || "safe";
  if (rank[rawLevel] > rank[level]) {
    level = rawLevel;
    cmdr.calmCount = 0;
  } else if (rank[rawLevel] < rank[level]) {
    cmdr.calmCount = (cmdr.calmCount || 0) + 1;
    const clearlyCalm = (level === "danger" && score <= 3) || (level === "caution" && score <= 1);
    if (cmdr.calmCount >= 2 && clearlyCalm) {
      level = rawLevel;
      cmdr.calmCount = 0;
    }
  } else {
    cmdr.calmCount = 0;
  }
  cmdr.level = level;

  const aCore = { ...a, ownCenter: a.coreCenter };
  const safePoint = anchoredSafePoint(snapshot, memory, aCore, commander, nearestEnemy, level, context.decisionNumber);
  const current = commander.currentOrder || null;
  const currentAction = current?.action || null;

  // Decide the desired action.
  let desired = null;
  if (level === "danger") {
    desired = { action: "move", target: safePoint };
  } else if (level === "caution") {
    const currentTargetSafe = currentAction === "move" && current?.target &&
      a.enemy.every((u) => dist(u, current.target) >= 24);
    if (currentTargetSafe) desired = { action: "move", target: current.target };
    else if (dist(commander, safePoint) <= 5 && nearestDist >= 22) desired = { action: "hold" };
    else desired = { action: "move", target: safePoint };
  } else {
    // Safe: stay useful to the army without wandering into the front line.
    const armyCentreSafe = a.enemy.every((u) => dist(u, a.coreCenter) >= 26);
    if (armyDistance > 38 && armyCentreSafe && protectors === 0) {
      // Detached with no escort left: regroup re-forms the commander on the
      // army instead of merely trailing it.
      desired = { action: "regroup" };
    } else if (armyDistance > 38 && armyCentreSafe) {
      desired = { action: "follow" };
    } else if (armyDistance > 38) {
      desired = { action: "move", target: safePoint };
    } else if (dist(commander, safePoint) <= 7 && protectors >= 2) {
      desired = { action: "hold" };
    } else if (currentAction === "follow" && armyDistance <= 38) {
      desired = { action: "move", target: safePoint };
    } else {
      desired = { action: "move", target: safePoint };
    }
  }

  // Persistence: keep the current order when it already matches the desire.
  const sameAction = currentAction === desired.action;
  const sameTarget = desired.action !== "move" ||
    (current?.target && dist(current.target, desired.target) <= 5);
  if (sameAction && sameTarget) {
    reasons.push({ code: "commander_order_kept", values: { level, score, action: desired.action } });
    cmdr.lastNearest = nearestDist === Infinity ? null : nearestDist;
    return null;
  }
  // A move target that is already safe and close to the desire is kept even
  // if the freshly computed point drifted a little.
  if (desired.action === "move" && currentAction === "move" && current?.target) {
    const targetNowUnsafe = a.enemy.some((u) => dist(u, current.target) < 18);
    if (!targetNowUnsafe && dist(current.target, desired.target) <= 14 && level !== "danger") {
      reasons.push({ code: "commander_target_kept", values: { level, score } });
      return null;
    }
  }

  // Minimum interval between commander orders, bypassed by real escalation.
  const sinceEmit = context.decisionNumber - (cmdr.lastEmitDecision ?? -100);
  const hpDropped = cmdr.lastEmitHpRatio != null && hpRatio < cmdr.lastEmitHpRatio - 0.15;
  const enemyClosed = cmdr.lastNearest != null && nearestDist < cmdr.lastNearest - 10;
  const escalated = rank[level] > rank[cmdr.lastLevel || "safe"] || hpDropped || enemyClosed;
  if (sinceEmit < 2 && !escalated && level !== "danger") {
    reasons.push({ code: "commander_change_deferred", values: { level, score, sinceEmit } });
    return null;
  }

  // Overwrite accounting (diagnostic): replacing a move order before the
  // commander reached its previous target counts as an overwrite.
  if (cmdr.lastAction === "move" && cmdr.lastTarget && dist(commander, cmdr.lastTarget) > 3) {
    cmdr.overwrites += 1;
  }
  cmdr.emitted += 1;
  cmdr.lastAction = desired.action;
  cmdr.lastTarget = desired.action === "move" ? { ...desired.target } : null;
  cmdr.lastEmitDecision = context.decisionNumber;
  cmdr.lastEmitHpRatio = hpRatio;
  cmdr.lastNearest = nearestDist === Infinity ? null : nearestDist;
  cmdr.lastLevel = level;
  reasons.push({
    code: "commander_order_issued",
    values: { level, score, action: desired.action, nearestDist: Math.round(nearestDist), protectors, hpRatio: Number(hpRatio.toFixed(2)) }
  });
  return {
    clientOrderId: `${PREFIX}-d${context.decisionNumber}-commander-${desired.action}`,
    type: "commander_order",
    commanderId: commander.id,
    action: desired.action,
    ...(desired.action === "move" ? { target: desired.target } : {})
  };
}

// ---------------------------------------------------------------------------
// SquadManager
// ---------------------------------------------------------------------------

function signature(ids) {
  return [...new Set(ids)].sort((x, y) => x - y).join(",");
}

function computeDesiredSquads(snapshot, a) {
  const foreign = new Set();
  for (const [squadId, squad] of Object.entries(snapshot.agentSquads || {})) {
    if (MANAGED_SQUADS.has(squadId)) continue;
    for (const id of squad.unitIds || []) foreign.add(id);
  }
  const desired = {};
  for (const def of SQUAD_DEFS) {
    const units = a.own.filter(
      (u) => def.types.includes(u.type) && !foreign.has(u.id)
    );
    if (units.length) desired[def.squadId] = { ...def, unitIds: units.map((u) => u.id) };
  }
  return desired;
}

function syncSquads(snapshot, context, memory, commands) {
  const a = memory._analysis;
  const desired = computeDesiredSquads(snapshot, a);
  const existing = snapshot.agentSquads || {};
  let changed = false;
  // Delete managed squads that no longer have a desired membership.
  for (const squadId of Object.keys(existing)) {
    if (!MANAGED_SQUADS.has(squadId)) continue;
    if (!desired[squadId]) {
      commands.push({
        clientOrderId: `${PREFIX}-d${context.decisionNumber}-delete-${squadId}`,
        type: "squad_delete",
        squadId
      });
      changed = true;
    }
  }
  for (const def of Object.values(desired)) {
    const squad = existing[def.squadId];
    if (!squad) {
      commands.push({
        clientOrderId: `${PREFIX}-d${context.decisionNumber}-create-${def.squadId}`,
        type: "squad_create",
        squadId: def.squadId,
        name: def.name,
        unitIds: def.unitIds
      });
      changed = true;
    } else if (signature(squad.unitIds || []) !== signature(def.unitIds)) {
      commands.push({
        clientOrderId: `${PREFIX}-d${context.decisionNumber}-update-${def.squadId}`,
        type: "squad_update",
        squadId: def.squadId,
        name: def.name,
        unitIds: def.unitIds
      });
      changed = true;
    }
  }
  if (changed) memory.stats.squadSyncBatches += 1;
  return changed;
}

function squadUnits(snapshot, a, squadId) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad) return [];
  const ids = new Set(squad.unitIds || []);
  return a.ownAll.filter((u) => ids.has(u.id) && !u.manualControlLocked);
}

// ---------------------------------------------------------------------------
// CommandOptimizer helpers
// ---------------------------------------------------------------------------

function targetMatches(current, desired) {
  if (!desired) return !current;
  if (!current) return false;
  if (desired.unitId !== undefined) return current.unitId === desired.unitId;
  if (desired.priority !== undefined &&
    (current.priority ?? current.type) !== desired.priority) return false;
  return Math.abs(finite(current.x) - finite(desired.x)) <= 3.5 &&
    Math.abs(finite(current.z) - finite(desired.z)) <= 3.5;
}

function squadOrderIfNeeded(snapshot, context, a, squadId, action, target, suffix) {
  const units = squadUnits(snapshot, a, squadId);
  if (!units.length) return null;
  const normalized = target ? boundedTargetFull(snapshot, target) : null;
  const unchanged = units.every(
    (u) => u.currentOrder?.action === action && targetMatches(u.currentOrder?.target, normalized)
  );
  if (unchanged) return null;
  return {
    clientOrderId: `${PREFIX}-d${context.decisionNumber}-${squadId}-${suffix || action}`,
    type: "squad_order",
    squadId,
    action,
    ...(normalized ? { target: normalized } : {})
  };
}

function boundedTargetFull(snapshot, target) {
  if (target.unitId !== undefined) return { unitId: target.unitId };
  const point = boundedPoint(snapshot, target);
  const result = { x: point.x, z: point.z };
  if (target.priority !== undefined) result.priority = target.priority;
  if (target.radius !== undefined) result.radius = clamp(target.radius, 1, 90);
  return result;
}

function persistentTarget(memory, key, desired, decisionNumber, { hold = 3, refresh = 8 } = {}) {
  if (!desired || desired.unitId !== undefined) return desired;
  memory.persistentTargets ||= {};
  const previous = memory.persistentTargets[key];
  if (!previous) {
    memory.persistentTargets[key] = { decision: decisionNumber, target: { ...desired } };
    return { ...desired };
  }
  const age = decisionNumber - previous.decision;
  const moved = dist(previous.target, desired);
  const priorityChanged = desired.priority !== undefined &&
    previous.target.priority !== desired.priority;
  if (priorityChanged || (age >= hold && moved > refresh)) {
    memory.persistentTargets[key] = { decision: decisionNumber, target: { ...desired } };
    return { ...desired };
  }
  return { ...previous.target };
}

function formationIfNeeded(snapshot, context, units, formation, label) {
  if (!units.length) return null;
  if (units.every((u) => u.formation === formation)) return null;
  return {
    clientOrderId: `${PREFIX}-d${context.decisionNumber}-formation-${label}`,
    type: "unit_formation",
    unitIds: units.map((u) => u.id),
    formation
  };
}

// ---------------------------------------------------------------------------
// UnitCommander: per-role orders driven by the global tactical state
// ---------------------------------------------------------------------------

function issueSquadOrders(snapshot, context, memory, a, state, reasons) {
  const commands = [];
  const side = snapshot.controlledSide;
  const rearZ = (side === "player" ? 44 : -44);
  const engaging = state === "offensive" || state === "enemy_disorganized" || memory.engage;
  const weakPoint = persistentTarget(memory, "weak-point", a.weakFlank.point, context.decisionNumber, { hold: 3, refresh: 8 });
  const enemyPoint = persistentTarget(
    memory, "enemy-centre",
    { x: a.enemyCenter.x, z: a.enemyCenter.z },
    context.decisionNumber, { hold: 2, refresh: 7 }
  );

  // Formations first.
  const spearUnits = squadUnits(snapshot, a, "spear-screen");
  const spearFormation = (state === "cavalry_threat" || state === "archer_protection")
    ? "square" : state === "offensive" ? "wedge" : "line";
  const f1 = formationIfNeeded(snapshot, context, spearUnits, spearFormation, "spear");
  if (f1) commands.push(f1);
  const archerUnits = squadUnits(snapshot, a, "archer-core");
  const f2 = formationIfNeeded(snapshot, context, archerUnits,
    state === "cavalry_threat" ? "loose" : "line", "archer");
  if (f2) commands.push(f2);
  const horseUnits = squadUnits(snapshot, a, "horse-mobile");
  const f3 = formationIfNeeded(snapshot, context, horseUnits, "loose", "horse");
  if (f3) commands.push(f3);

  // --- Spear screen -------------------------------------------------------
  {
    let action = "holdPosition";
    let target = null;
    let suffix = "spear-hold";
    if (state === "retreat_or_regroup") {
      action = "retreat";
      target = { x: a.ownCenter.x, z: rearZ };
      suffix = "spear-retreat";
    } else if (engaging) {
      action = "attackMove";
      // Stop 6 units short of the enemy centre, on our own side of it.
      target = { x: weakPoint.x, z: a.enemyCenter.z + a.rearDir * 6 };
      suffix = "spear-attack";
    } else if (state === "cavalry_threat" || state === "archer_protection" || state === "defensive") {
      action = "holdPosition";
      suffix = "spear-hold";
    } else if (a.centerDistance > 26) {
      // Advance only to a staging point ~22 from the enemy centre: the
      // screen stays ahead of the archers without separating from them.
      const dx = a.enemyCenter.x - a.ownCenter.x;
      const dz = a.enemyCenter.z - a.ownCenter.z;
      const len = Math.hypot(dx, dz) || 1;
      action = "advance";
      target = {
        x: a.enemyCenter.x - (dx / len) * 22,
        z: a.enemyCenter.z - (dz / len) * 22
      };
      suffix = "spear-advance";
    } else {
      action = "holdPosition";
      suffix = "spear-hold";
    }
    const cmd = squadOrderIfNeeded(snapshot, context, a, "spear-screen", action,
      target ? persistentTarget(memory, `spear-${suffix}`, target, context.decisionNumber, { hold: 3, refresh: 8 }) : null,
      suffix);
    if (cmd) commands.push(cmd);
  }

  // --- Sword guard --------------------------------------------------------
  {
    const swords = squadUnits(snapshot, a, "sword-guard");
    if (swords.length) {
      let cmd = null;
      if ((memory.cmdr.level === "danger" ||
        (memory.cmdr.level === "caution" && a.breakthrough.length > 0)) &&
        a.commander && !a.commander.dead) {
        // The commander cannot be a `protect` target (he is not in
        // snapshot.units), so the guard defends the ground he stands on.
        reasons.push({ code: "sword_guard_covers_commander" });
        cmd = squadOrderIfNeeded(snapshot, context, a, "sword-guard", "defendArea",
          { x: a.commander.x, z: a.commander.z, radius: 14 }, "sword-commander");
      } else if (a.archers.length && a.closeCavToArchers.length) {
        const swordCenter = centroid(swords);
        const protectedArcher = a.archers
          .slice()
          .sort((p, q) => dist(p, swordCenter) - dist(q, swordCenter))[0];
        reasons.push({ code: "sword_guard_protects_archer", values: { archerUnitId: protectedArcher.id } });
        cmd = squadOrderIfNeeded(snapshot, context, a, "sword-guard", "protect",
          { unitId: protectedArcher.id }, "sword-protect");
      } else if (state === "retreat_or_regroup") {
        cmd = squadOrderIfNeeded(snapshot, context, a, "sword-guard", "retreat",
          { x: a.ownCenter.x, z: rearZ }, "sword-retreat");
      } else if (engaging || a.centerDistance < 36) {
        // Swords are the army's best melee fighters: once the armies are
        // closing they join the fight instead of standing behind it.
        cmd = squadOrderIfNeeded(snapshot, context, a, "sword-guard", "attackMove",
          persistentTarget(memory, "sword-attack", { x: weakPoint.x, z: a.enemyCenter.z + a.rearDir * 10 }, context.decisionNumber, { hold: 3, refresh: 8 }),
          "sword-attack");
      } else {
        const anchor = a.archers.length ? a.archerCenter : a.ownCenter;
        cmd = squadOrderIfNeeded(snapshot, context, a, "sword-guard", "defendArea",
          persistentTarget(memory, "sword-anchor", { x: anchor.x, z: anchor.z, radius: 16 }, context.decisionNumber, { hold: 3, refresh: 8 }),
          "sword-defend");
      }
      if (cmd) commands.push(cmd);
    }
  }

  // --- Archer core --------------------------------------------------------
  {
    if (archerUnits.length) {
      let cmd = null;
      const ammo = totalAmmo(archerUnits);
      if (state === "retreat_or_regroup") {
        cmd = squadOrderIfNeeded(snapshot, context, a, "archer-core", "retreat",
          { x: a.archerCenter.x, z: rearZ }, "archer-retreat");
      } else if (ammo <= 0) {
        // Never ceasefire with no ranged units: the validator rejects the
        // whole batch with NO_RANGED_UNITS. Hold position instead.
        reasons.push({ code: "archer_ammo_exhausted" });
        cmd = squadOrderIfNeeded(snapshot, context, a, "archer-core", "holdPosition", null, "archer-empty");
      } else if (a.closeCavToArchers.length) {
        cmd = squadOrderIfNeeded(snapshot, context, a, "archer-core", "regroup",
          { x: a.archerCenter.x, z: a.archerCenter.z + a.rearDir * 6 }, "archer-regroup");
      } else {
        const priority = a.enemyCounts.archer >= 2 ? "archer"
          : state === "cavalry_threat" ? (a.enemyCounts.lancer ? "lancer" : "horsearcher")
          : a.enemyCounts.spear >= a.enemyCounts.sword ? "spear" : "sword";
        const target = persistentTarget(memory, "archer-fire",
          { x: enemyPoint.x, z: enemyPoint.z, priority, radius: 25 },
          context.decisionNumber, { hold: 2, refresh: 7 });
        cmd = squadOrderIfNeeded(snapshot, context, a, "archer-core", "volley", target, `archer-volley-${priority}`);
      }
      if (cmd) commands.push(cmd);
    }
  }

  // --- Lancer reserve -----------------------------------------------------
  {
    const lancers = squadUnits(snapshot, a, "lancer-reserve");
    if (lancers.length) {
      const lancerCenter = centroid(lancers);
      // Preferred target: the enemy archers when they exist, otherwise the
      // weak flank. Frontal charges into an organised spear line are refused:
      // count the spears guarding the target first.
      const enemyArchers = byType(a.enemy, "archer");
      const candidates = enemyArchers.length
        ? [centroid(enemyArchers), weakPoint]
        : [weakPoint];
      const spearCountNear = (point) => a.enemy.filter(
        (u) => u.type === "spear" && dist(u, point) <= 20
      ).length;
      candidates.sort((p, q) => spearCountNear(p) - spearCountNear(q));
      const flankTargetPoint = candidates[0];
      const spearNearFlank = spearCountNear(flankTargetPoint);
      const flankViable = spearNearFlank <= 3 && a.enemyQuality < 0.8;
      let cmd = null;
      const raid = a.breakthrough.filter((u) => u.type === "lancer" || u.type === "horsearcher");
      if (state === "retreat_or_regroup") {
        cmd = squadOrderIfNeeded(snapshot, context, a, "lancer-reserve", "defendArea",
          { x: a.ownCenter.x, z: a.ownCenter.z + a.rearDir * 8, radius: 20 }, "lancer-cover");
      } else if (raid.length && a.commander && !a.commander.dead) {
        // Counter-raid: enemy cavalry behind the line is heading for the
        // archers or the commander — meet it with our own cavalry.
        const raidCenter = centroid(raid);
        cmd = squadOrderIfNeeded(snapshot, context, a, "lancer-reserve", "defendArea",
          persistentTarget(memory, "lancer-counterraid", { x: raidCenter.x, z: raidCenter.z, radius: 16 }, context.decisionNumber, { hold: 2, refresh: 8 }),
          "lancer-counterraid");
        if (cmd) reasons.push({ code: "lancer_counterraid", values: { raiders: raid.length } });
      } else if (state === "cavalry_threat" || state === "archer_protection") {
        // Intercept: defend the ground the enemy cavalry is heading for.
        cmd = squadOrderIfNeeded(snapshot, context, a, "lancer-reserve", "defendArea",
          persistentTarget(memory, "lancer-intercept", { x: a.archerCenter.x, z: a.archerCenter.z, radius: 18 }, context.decisionNumber, { hold: 2, refresh: 8 }),
          "lancer-intercept");
      } else if (flankViable && (engaging || state === "flank_opportunity" || a.centerDistance < 46)) {
        const distToEnemy = dist(lancerCenter, a.enemyCenter);
        if (distToEnemy < 26 && state === "enemy_disorganized") {
          cmd = squadOrderIfNeeded(snapshot, context, a, "lancer-reserve", "charge", null, "lancer-charge");
        } else {
          cmd = squadOrderIfNeeded(snapshot, context, a, "lancer-reserve", "flank",
            persistentTarget(memory, "lancer-flank", { x: flankTargetPoint.x, z: flankTargetPoint.z }, context.decisionNumber, { hold: 3, refresh: 9 }),
            "lancer-flank");
        }
        if (cmd) reasons.push({ code: "lancer_flank_committed", values: { spearNearFlank, enemyQuality: a.enemyQuality } });
      } else {
        cmd = squadOrderIfNeeded(snapshot, context, a, "lancer-reserve", "defendArea",
          persistentTarget(memory, "lancer-reserve-anchor", { x: a.ownCenter.x, z: a.ownCenter.z, radius: 20 }, context.decisionNumber, { hold: 3, refresh: 8 }),
          "lancer-reserve");
      }
      if (cmd) commands.push(cmd);
    }
  }

  // --- Horse-archer mobile --------------------------------------------------
  {
    if (horseUnits.length) {
      const ammo = totalAmmo(horseUnits);
      const horseCenter = centroid(horseUnits);
      const nearestCav = a.enemyCavalry
        .slice()
        .sort((p, q) => dist(p, horseCenter) - dist(q, horseCenter))[0];
      let cmd = null;
      if (state === "retreat_or_regroup") {
        cmd = squadOrderIfNeeded(snapshot, context, a, "horse-mobile", "defendArea",
          { x: a.ownCenter.x, z: a.ownCenter.z + a.rearDir * 10, radius: 22 }, "horse-cover");
      } else if (nearestCav && dist(nearestCav, horseCenter) < 18) {
        const away = boundedPoint(snapshot, {
          x: horseCenter.x + (horseCenter.x - nearestCav.x) * 0.9,
          z: horseCenter.z + (horseCenter.z - nearestCav.z) * 0.9 + a.rearDir * 6
        });
        cmd = squadOrderIfNeeded(snapshot, context, a, "horse-mobile", "move", away, "horse-evade");
      } else if (ammo > 0) {
        const target = persistentTarget(memory, "horse-fire",
          {
            x: enemyPoint.x + (a.weakFlank.side === "left" ? -16 : 16),
            z: enemyPoint.z,
            priority: a.enemyCounts.archer ? "archer" : "horsearcher",
            radius: 26
          },
          context.decisionNumber, { hold: 3, refresh: 9 });
        cmd = squadOrderIfNeeded(snapshot, context, a, "horse-mobile", "volley", target, "horse-volley");
      } else if (engaging) {
        cmd = squadOrderIfNeeded(snapshot, context, a, "horse-mobile", "flank",
          { x: weakPoint.x, z: weakPoint.z }, "horse-flank");
      } else {
        cmd = squadOrderIfNeeded(snapshot, context, a, "horse-mobile", "defendArea",
          { x: a.ownCenter.x, z: a.ownCenter.z, radius: 22 }, "horse-defend");
      }
      if (cmd) commands.push(cmd);
    }
  }

  return commands;
}

// ---------------------------------------------------------------------------
// decide
// ---------------------------------------------------------------------------

export function decide(snapshot, context) {
  const safeContext = {
    memory: context?.memory || {},
    side: context?.side,
    decisionNumber: Number.isInteger(context?.decisionNumber) ? context.decisionNumber : 0
  };
  const memory = battleMemory(snapshot || {}, safeContext);
  memory.stats.decisions += 1;
  const side = snapshot?.controlledSide || safeContext.side || "player";
  const normalizedSnapshot = { ...snapshot, controlledSide: side };
  const enemySide = side === "player" ? "enemy" : "player";
  const reasons = [];
  try {
    const a = analyze(normalizedSnapshot, side, enemySide);
    memory._analysis = a;
    if (!a.ownAll.length || !a.enemy.length) {
      memory.lastDecisionTrace = {
        tacticalState: memory.tacticalState,
        reasons: [{ code: !a.ownAll.length ? "no_own_units" : "no_enemy_units" }]
      };
      delete memory._analysis;
      return { commands: [], memory };
    }
    const { state, observed, switched } = updateTacticalState(memory, a, safeContext.decisionNumber);
    if (switched) {
      reasons.push({ code: "tactical_state_changed", values: { state, observed } });
    }
    updateEngagement(memory, a);
    if (memory.engage) reasons.push({ code: "engagement_escalated" });
    memory.lastEnemyCenter = { ...a.enemyCenter };
    memory.lastOwnCenter = { ...a.ownCenter };

    const commands = [];
    const commanderCommand = planCommander(normalizedSnapshot, safeContext, memory, a, reasons);
    if (commanderCommand) commands.push(commanderCommand);

    // Squad synchronisation has priority: when membership changes we wait
    // for the next snapshot to confirm the squads before ordering them.
    const syncCommands = [];
    const changed = syncSquads(normalizedSnapshot, safeContext, memory, syncCommands);
    if (changed) {
      commands.push(...syncCommands);
      memory.lastDecisionTrace = { tacticalState: state, observedBehavior: observed, reasons, values: traceValues(a) };
      delete memory._analysis;
      memory.stats.ordersIssued += commands.length;
      return { commands: dedupeCap(commands), memory };
    }

    const orders = issueSquadOrders(normalizedSnapshot, safeContext, memory, a, state, reasons);
    commands.push(...orders);
    memory.lastDecisionTrace = { tacticalState: state, observedBehavior: observed, reasons, values: traceValues(a) };
    delete memory._analysis;
    memory.stats.ordersIssued += commands.length;
    return { commands: dedupeCap(commands), memory };
  } catch (error) {
    // Defensive: a malformed snapshot must never crash the Agent process.
    delete memory._analysis;
    memory.lastDecisionTrace = {
      tacticalState: memory.tacticalState,
      reasons: [{ code: "decision_error", values: { message: String(error?.message || error) } }]
    };
    return { commands: [], memory };
  }
}

function traceValues(a) {
  return {
    ownAlive: a.ownAll.length,
    enemyAlive: a.enemy.length,
    ownHp: Math.round(a.ownHp),
    enemyHp: Math.round(a.enemyHp),
    ownHpRatio: Number(a.ownHpRatio.toFixed(3)),
    enemyHpRatio: Number(a.enemyHpRatio.toFixed(3)),
    enemyDispersion: Number(a.enemyDispersion.toFixed(1)),
    enemyFormationQuality: Number(a.enemyQuality.toFixed(3)),
    closeCavalryToArchers: a.closeCavToArchers.length,
    breakthrough: a.breakthrough.length,
    centerDistance: Number(a.centerDistance.toFixed(1))
  };
}

function dedupeCap(commands) {
  const seen = new Set();
  const result = [];
  for (const command of commands) {
    if (!command || seen.has(command.clientOrderId)) continue;
    seen.add(command.clientOrderId);
    result.push(command);
    if (result.length >= 40) break;
  }
  return result;
}
