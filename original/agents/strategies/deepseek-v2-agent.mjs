/**
 * Snowfield Agent V2 — Deepseek V2 Agent.
 *
 * Strategy ID : deepseek-v2-agent
 * Version     : 0.1.0
 * Protocol    : snowfield-agent v2
 *
 * Kit baseline   : Snowfield V2 Agent Kit M8 (source 67b61545c18bbedbf8fd5ae6360bddf21af40153)
 * Protocol delta : M8 adds `commander_order` (move / hold / follow / regroup).
 *                  This strategy uses it when `capabilities.commanderOrders`
 *                  is true and degrades to unit+squad only on pre-M8 engines.
 *
 * Design summary
 * --------------
 * The strategy is a deterministic, local (no LLM, no I/O, no randomness)
 * squad commander. It keeps several *persistent* squads alive and gives each
 * one its own task:
 *
 *   dsv2-inf  infantry line      -> hold / press / intercept
 *   dsv2-arc  archer battery     -> long-range volley at a concrete target area
 *   dsv2-grd  protection detail  -> protect an exposed archer or screen the battery
 *   dsv2-cav  cavalry manoeuvre  -> flank the weak side / intercept enemy cavalry
 *   dsv2-har  horse archer screen -> mobile fire, melee flank only when out of ammo
 *
 * The commander is a separate asset, not a squad member:
 *   - `move` to a reserve anchor behind the ranged troops by default;
 *   - `move` further back when threatened or badly hurt (commander death is an
 *     immediate loss condition);
 *   - `move` onto the enemy commander when a hunt window opens (killing the
 *     enemy commander is an immediate victory).
 *
 * Authority rules that shaped the implementation:
 *  - `snapshot.agentSquads` is the single source of truth for squads. `memory`
 *    only caches objectives, observations and counters.
 *  - A squad is created in one accepted batch; `squad_order` for that squad is
 *    only emitted after a later snapshot confirms it exists.
 *  - Orders are de-duplicated against each member's `currentOrder`, and
 *    positions are held with hysteresis so a slowly moving enemy does not
 *    overwrite every squad objective on every decision.
 *  - Dead / enemy / commander / manually locked units are never selected.
 *  - V2 unit ids can never contain a commander, so this strategy never issues
 *    commander commands (unsupported in the V2 batch validator).
 */

export const meta = {
  id: "deepseek-v2-agent",
  name: "Deepseek V2 Agent",
  version: "0.1.0",
  protocolVersion: 2,
  description:
    "Adaptive squad commander: infantry line, ranged fire, protection detail and cavalry manoeuvre, with threat-driven task changes."
};

const STRATEGY_ID = "deepseek-v2-agent";
// Bumped for the M8 commander layer; a live agent that picks up the new module
// mid-battle discards its tactical cache instead of reading an old schema.
const MEMORY_VERSION = 2;

// Protocol limits (mirrored from agents/protocol/v2.js).
const MAX_COMMANDS_PER_BATCH = 40;
const MAX_UNITS_PER_COMMAND = 500;
const MAX_SQUADS = 16;
// Keep headroom below the hard 40-command batch limit.
const COMMAND_BUDGET = 36;

const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];

const SQUAD = Object.freeze({
  INF: "dsv2-inf",
  ARC: "dsv2-arc",
  GRD: "dsv2-grd",
  CAV: "dsv2-cav",
  HAR: "dsv2-har"
});
const ROLE_ORDER = ["inf", "arc", "grd", "cav", "har"];
const SQUAD_BY_ROLE = Object.freeze({
  inf: SQUAD.INF,
  arc: SQUAD.ARC,
  grd: SQUAD.GRD,
  cav: SQUAD.CAV,
  har: SQUAD.HAR
});
const ROLE_BY_SQUAD = Object.freeze({
  [SQUAD.INF]: "inf",
  [SQUAD.ARC]: "arc",
  [SQUAD.GRD]: "grd",
  [SQUAD.CAV]: "cav",
  [SQUAD.HAR]: "har"
});
const SQUAD_NAMES = Object.freeze({
  [SQUAD.INF]: "DeepSeek Infantry Line",
  [SQUAD.ARC]: "DeepSeek Archer Battery",
  [SQUAD.GRD]: "DeepSeek Protection Detail",
  [SQUAD.CAV]: "DeepSeek Cavalry Manoeuvre",
  [SQUAD.HAR]: "DeepSeek Horse Archer Screen"
});

// Tactical tuning constants. All are plain numbers, no randomness.
const ARCHER_CAVALRY_ALERT = 38;
const ARCHER_IMMEDIATE_DANGER = 16;
const ARCHER_MELEE_INTRUSION = 13;
const GUARD_PROTECT_RANGE = 28;
const OBJECTIVE_HYSTERESIS = 7;
const ARCHER_FALLBACK_DECISIONS = 2;
const VOLLEY_RADIUS_ARCHER = 24;
const VOLLEY_RADIUS_HORSE = 26;

// --- M8 commander layer -------------------------------------------------
// V2 `commander_order` accepts move / hold / follow / regroup; `move` is the
// only one that takes a target and its target object may contain x and z only.
const COMMANDER_ACTIONS = new Set(["move", "hold", "follow", "regroup"]);
// Engine constants (read-only physics, never modified by the strategy).
const COMMANDER_SPEED = 7.2;
const COMMANDER_MELEE_REACH = 2.2;
// The commander is a 42-damage melee unit, so parking it far from the fight
// throws away real damage. It stays with the army and only breaks off when it
// is isolated, crowded by horse, or badly hurt.
const COMMANDER_SUPPORT_RADIUS = 7;
// Hunt window: the commander only duels when it clearly wins. A 1v1 against an
// equally healthy enemy commander is a coin flip, and losing it loses the
// battle, so it needs either a finishable target or a wide health edge.
const COMMANDER_HUNT_HP = 0.72;
const COMMANDER_FINISH_HP = 0.55;
const COMMANDER_EDGE_MARGIN = 0.25;
const COMMANDER_COMMIT_HP = 0.8;
const COMMANDER_HUNT_ISOLATION = 14;
const COMMANDER_HUNT_TIGHT_ISOLATION = 9;
const COMMANDER_HUNT_TRAVEL_SECONDS = 5;
// Withdraw when the commander has no friendly support and an enemy blade is
// this close, when horse is this close, or when it drops below this HP ratio.
const COMMANDER_DANGER_MELEE = 7;
const COMMANDER_DANGER_CAVALRY = 12;
const COMMANDER_WITHDRAW_HP = 0.55;
// Commander sits this far behind the ranged troops when nothing is happening.
const COMMANDER_OBJECTIVE_HYSTERESIS = 6;
// Cavalry may abandon the line to finish an isolated, already wounded enemy
// commander. It never duels a healthy one: a lancer loses that trade.
const CAVALRY_HUNT_ISOLATION = 12;
const CAVALRY_HUNT_RANGE = 48;
const CAVALRY_FINISH_HP = 0.45;
// Relative-strength band that makes the line refuse or press the engagement.
const WEAK_BALANCE = 0.42;
const STRONG_BALANCE = 0.6;
const WEAK_LINE_FALLBACK = 6;

/* ------------------------------------------------------------------ */
/* Small pure helpers                                                   */
/* ------------------------------------------------------------------ */

function isLiveUnit(unit) {
  return Boolean(
    unit &&
    !unit.dead &&
    unit.type !== "commander" &&
    unit.manualControlLocked !== true
  );
}

function liveUnits(snapshot, side) {
  const locked = new Set(Array.isArray(snapshot.manualControl) ? snapshot.manualControl : []);
  return (Array.isArray(snapshot.units) ? snapshot.units : []).filter((unit) =>
    unit &&
    unit.side === side &&
    !unit.dead &&
    unit.type !== "commander" &&
    unit.manualControlLocked !== true &&
    !locked.has(unit.id)
  );
}

function byType(units, type) {
  return units.filter((unit) => unit.type === type);
}

function centroid(units) {
  if (!units.length) return { x: 0, z: 0 };
  return {
    x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
    z: units.reduce((sum, unit) => sum + unit.z, 0) / units.length
  };
}

function distance(first, second) {
  return Math.hypot(first.x - second.x, first.z - second.z);
}

function countTypes(units) {
  const counts = Object.fromEntries(TYPE_ORDER.map((type) => [type, 0]));
  for (const unit of units) {
    if (counts[unit.type] !== undefined) counts[unit.type] += 1;
  }
  return counts;
}

function averageFormationQuality(units) {
  if (!units.length) return 1;
  return units.reduce((sum, unit) => sum + (unit.formationQuality ?? 1), 0) /
    units.length;
}

function totalAmmo(units, types) {
  return units
    .filter((unit) => types.includes(unit.type))
    .reduce((sum, unit) => sum + (unit.ammo || 0), 0);
}

function roundTo(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function battlefieldHalf(snapshot) {
  return {
    width: Math.max(20, Number(snapshot?.battlefieldSize?.width) || 180) / 2,
    depth: Math.max(20, Number(snapshot?.battlefieldSize?.depth) || 180) / 2
  };
}

/** Clamp a point inside the legal target area (validator rejects out of bounds). */
function boundedPoint(snapshot, point) {
  const half = battlefieldHalf(snapshot);
  return {
    x: roundTo(Math.max(-(half.width - 2), Math.min(half.width - 2, point.x)), 2),
    z: roundTo(Math.max(-(half.depth - 2), Math.min(half.depth - 2, point.z)), 2)
  };
}

function sortedSignature(unitIds) {
  return [...unitIds].sort((first, second) => first - second).join(",");
}

function priorityMatchesType(priority, type) {
  if (priority === "infantry") return type === "spear" || type === "sword";
  if (priority === "cavalry") return type === "lancer" || type === "horsearcher";
  if (priority === "archer") return type === "archer" || type === "horsearcher";
  return priority === type;
}

/* ------------------------------------------------------------------ */
/* Memory                                                              */
/* ------------------------------------------------------------------ */

function freshMemory(snapshot, side) {
  return {
    version: MEMORY_VERSION,
    battleId: snapshot?.battleId ?? null,
    side,
    mode: null,
    modeCandidate: null,
    modeStreak: 0,
    modeChangedAt: null,
    observation: null,
    enemyCentroid: null,
    objectives: {},
    archerFallback: null,
    commander: null,
    commanderHunt: false,
    stats: {
      decisions: 0,
      structuralDecisions: 0,
      orderCommands: 0,
      suppressedOrders: 0,
      formationCommands: 0,
      commanderCommands: 0
    }
  };
}

/**
 * `context.memory` is the only tactical cache. A new battleId (or an
 * incompatible memory version) resets it completely.
 */
function initialiseMemory(snapshot, context, side) {
  const previous = context?.memory;
  if (
    previous &&
    typeof previous === "object" &&
    previous.version === MEMORY_VERSION &&
    previous.battleId === (snapshot?.battleId ?? null)
  ) {
    return {
      ...previous,
      objectives: { ...(previous.objectives || {}) },
      stats: { ...(previous.stats || {}) }
    };
  }
  return freshMemory(snapshot, side);
}

/* ------------------------------------------------------------------ */
/* Squad composition (authority: snapshot.agentSquads)                 */
/* ------------------------------------------------------------------ */

/**
 * Decide which living unit belongs to which role.
 *
 * The allocation is *sticky*: a unit that already sits in the role squad keeps
 * its seat while it is still alive and still matches the role, so routine
 * deaths do not reshuffle the whole army. Only the guard role has a capacity
 * (half of the swords, at most, and only when archers exist), which is the one
 * place where composition adapts to the army mix.
 */
function planAllocation(own, existingSquads) {
  const byId = new Map(own.map((unit) => [unit.id, unit]));
  const counts = countTypes(own);
  const guardCapacity = counts.archer > 0 && counts.sword >= 2
    ? Math.max(1, Math.floor(counts.sword / 2))
    : 0;
  const capacity = {
    inf: Infinity,
    arc: Infinity,
    grd: guardCapacity,
    cav: Infinity,
    har: Infinity
  };
  const accepts = {
    inf: (unit) => unit.type === "spear" || unit.type === "sword",
    arc: (unit) => unit.type === "archer",
    grd: (unit) => unit.type === "sword",
    cav: (unit) => unit.type === "lancer",
    har: (unit) => unit.type === "horsearcher"
  };
  const assignment = new Map();
  const assigned = { inf: 0, arc: 0, grd: 0, cav: 0, har: 0 };

  // Phase 1 — keep existing members in their current role squad.
  const squads = Object.values(existingSquads || {})
    .filter((squad) => squad && ROLE_BY_SQUAD[squad.squadId])
    .sort((first, second) => String(first.squadId).localeCompare(String(second.squadId)));
  for (const squad of squads) {
    const role = ROLE_BY_SQUAD[squad.squadId];
    if (!(capacity[role] > 0)) continue;
    const memberIds = [...(squad.unitIds || [])].sort((first, second) => first - second);
    for (const unitId of memberIds) {
      const unit = byId.get(unitId);
      if (!unit || !isLiveUnit(unit)) continue;
      if (!accepts[role](unit)) continue;
      if (assignment.has(unitId)) continue;
      if (assigned[role] >= capacity[role]) continue;
      // Hard protocol ceiling: one command may carry at most 500 unit ids.
      if (assigned[role] >= MAX_UNITS_PER_COMMAND) continue;
      assignment.set(unitId, role);
      assigned[role] += 1;
    }
  }

  // Phase 2 — place newly seen (or evicted) units, deterministic by unit id.
  const unassigned = own
    .filter((unit) => !assignment.has(unit.id))
    .sort((first, second) => first.id - second.id);
  for (const unit of unassigned) {
    let role = null;
    if (unit.type === "archer") role = "arc";
    else if (unit.type === "horsearcher") role = "har";
    else if (unit.type === "lancer") role = "cav";
    else if (unit.type === "spear") role = "inf";
    else if (unit.type === "sword") role = assigned.grd < capacity.grd ? "grd" : "inf";
    if (!role) continue;
    if (assigned[role] >= MAX_UNITS_PER_COMMAND) continue;
    assignment.set(unit.id, role);
    assigned[role] += 1;
  }

  // Materialise role -> squadId -> unitIds in ascending id order.
  const desired = {};
  const orderedIds = [...assignment.keys()].sort((first, second) => first - second);
  for (const unitId of orderedIds) {
    const role = assignment.get(unitId);
    const squadId = SQUAD_BY_ROLE[role];
    if (!squadId) continue;
    if (!desired[squadId]) desired[squadId] = [];
    desired[squadId].push(unitId);
  }
  return desired;
}

function squadMembers(snapshot, squadId, ownById) {
  const squad = snapshot?.agentSquads?.[squadId];
  if (!squad) return [];
  const members = [];
  for (const unitId of squad.unitIds || []) {
    const unit = ownById.get(unitId);
    if (unit && isLiveUnit(unit)) members.push(unit);
  }
  return members;
}

/* ------------------------------------------------------------------ */
/* Command ids                                                         */
/* ------------------------------------------------------------------ */

function makeCommandId(context, label) {
  return `${STRATEGY_ID}.${context.side}.d${context.decisionNumber}.s${context.seq}.${label}`;
}

/* ------------------------------------------------------------------ */
/* Squad structure synchronisation                                     */
/* ------------------------------------------------------------------ */

/**
 * Reconcile `snapshot.agentSquads` with the desired role partition.
 *
 * Emission order matters because the V2 validator applies commands
 * sequentially against a working copy of the squad state:
 *   1. delete squads that no longer have a role,
 *   2. shrink squads (removal-only updates) to free units,
 *   3. create / grow squads with their final membership.
 * Every command carries a unique clientOrderId and no command ever has an
 * empty `unitIds`, which the validator would reject.
 *
 * Returns true when the batch contains structural commands; the caller then
 * waits for a later snapshot before issuing `squad_order`.
 */
function syncSquads(snapshot, desired, livingIds, context, commands) {
  const existing = snapshot?.agentSquads || {};
  const existingIds = Object.keys(existing).sort();
  const deleted = new Set();
  const before = commands.length;

  // 1. Delete squads whose role disappeared or whose members all left.
  for (const squadId of existingIds) {
    const wanted = desired[squadId] || [];
    if (wanted.length === 0) {
      commands.push({
        clientOrderId: makeCommandId(context, `delete.${squadId}`),
        type: "squad_delete",
        squadId
      });
      deleted.add(squadId);
    }
  }

  // 2. Removal-only updates: free units that move between role squads.
  for (const squadId of existingIds) {
    if (deleted.has(squadId)) continue;
    const wanted = desired[squadId];
    if (!wanted || !wanted.length) continue;
    const squad = existing[squadId];
    const currentLiving = (squad.unitIds || []).filter((unitId) => livingIds.has(unitId));
    const wantedSet = new Set(wanted);
    const retained = currentLiving.filter((unitId) => wantedSet.has(unitId));
    const stale = currentLiving.length !== (squad.unitIds || []).length;
    const removing = stale || currentLiving.some((unitId) => !wantedSet.has(unitId));
    if (!removing) continue;
    if (retained.length === 0) {
      commands.push({
        clientOrderId: makeCommandId(context, `delete.${squadId}`),
        type: "squad_delete",
        squadId
      });
      deleted.add(squadId);
      continue;
    }
    commands.push({
      clientOrderId: makeCommandId(context, `prune.${squadId}`),
      type: "squad_update",
      squadId,
      name: SQUAD_NAMES[squadId] || squad.name || squadId,
      unitIds: retained
    });
  }

  // 3. Create or grow to the final membership.
  for (const squadId of Object.keys(desired).sort()) {
    const wanted = desired[squadId];
    if (!wanted || !wanted.length) continue;
    const squad = existing[squadId];
    if (!squad || deleted.has(squadId)) {
      commands.push({
        clientOrderId: makeCommandId(context, `create.${squadId}`),
        type: "squad_create",
        squadId,
        name: SQUAD_NAMES[squadId] || squadId,
        unitIds: wanted
      });
      continue;
    }
    const current = new Set(squad.unitIds || []);
    const retained = wanted.filter((unitId) => current.has(unitId));
    if (sortedSignature(retained) === sortedSignature(wanted)) continue;
    commands.push({
      clientOrderId: makeCommandId(context, `update.${squadId}`),
      type: "squad_update",
      squadId,
      name: SQUAD_NAMES[squadId] || squad.name || squadId,
      unitIds: wanted
    });
  }

  return commands.length > before;
}

/* ------------------------------------------------------------------ */
/* Enemy observation and mode inference                                */
/* ------------------------------------------------------------------ */

function classifyMode(metrics) {
  const { cavalryCount, cavalryShare, charging, dispersion, archerShare,
    quality, motion, motionKnown, closeCavalry } = metrics;
  if (charging > 0) return "cavalry_charge";
  if (cavalryCount > 0 && closeCavalry > 0 && cavalryShare >= 0.25) {
    return "cavalry_charge";
  }
  if (dispersion > 28) return "dispersed";
  if (archerShare >= 0.3) return "ranged_pressure";
  // A "wall" claim needs at least one real centroid delta, otherwise the very
  // first snapshot (motion unknown) would always look frozen.
  if (motionKnown && quality !== null && quality >= 0.78 && motion < 0.8) {
    return "static_wall";
  }
  return "frontal";
}

/**
 * Infer what the enemy army is doing from the current snapshot plus the
 * previous enemy centroid. The mode is latched with two consecutive agreeing
 * observations to keep squad tasks from flapping between decisions.
 */
function observeEnemy(snapshot, own, enemy, archers, memory) {
  const enemyCenter = centroid(enemy);
  const ownCenter = centroid(own);
  const archerCenter = archers.length ? centroid(archers) : ownCenter;
  const counts = countTypes(enemy);
  const cavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const motionKnown = Boolean(memory.enemyCentroid);
  const motion = motionKnown ? distance(enemyCenter, memory.enemyCentroid) : 0;
  const dispersion = enemy.length
    ? enemy.reduce((sum, unit) => sum + distance(unit, enemyCenter), 0) / enemy.length
    : 0;
  const quality = Number.isFinite(snapshot?.sides?.[
    snapshot?.controlledSide === "player" ? "enemy" : "player"
  ]?.formationQuality)
    ? snapshot.sides[snapshot.controlledSide === "player" ? "enemy" : "player"].formationQuality
    : null;
  const charging = cavalry.filter((unit) =>
    typeof unit.chargePhase === "string" &&
    unit.chargePhase !== "ready" &&
    unit.chargePhase !== "recovering"
  ).length;
  const closeCavalry = cavalry.filter((unit) =>
    distance(unit, archerCenter) <= ARCHER_CAVALRY_ALERT
  ).length;
  const nearestCavalryDistance = cavalry.length
    ? cavalry.reduce((best, unit) => Math.min(best, distance(unit, archerCenter)), Infinity)
    : Infinity;
  const facingTowardOwn = enemy.length
    ? enemy.filter((unit) => {
        const dx = ownCenter.x - unit.x;
        const dz = ownCenter.z - unit.z;
        const magnitude = Math.hypot(dx, dz) || 1;
        return ((unit.facing?.x || 0) * dx + (unit.facing?.z || 0) * dz) / magnitude > 0.45;
      }).length / enemy.length
    : 0;
  const ownHp = own.reduce((sum, unit) => sum + Math.max(0, unit.hp || 0), 0);
  const enemyHp = enemy.reduce((sum, unit) => sum + Math.max(0, unit.hp || 0), 0);
  const balance = ownHp + enemyHp > 0 ? ownHp / (ownHp + enemyHp) : 0.5;
  const metrics = {
    enemyCount: enemy.length,
    counts,
    cavalryCount: cavalry.length,
    cavalryShare: enemy.length ? cavalry.length / enemy.length : 0,
    archerShare: enemy.length ? counts.archer / enemy.length : 0,
    charging,
    closeCavalry,
    nearestCavalryDistance: Number.isFinite(nearestCavalryDistance)
      ? roundTo(nearestCavalryDistance, 2)
      : null,
    dispersion: roundTo(dispersion, 2),
    motion: roundTo(motion, 2),
    motionKnown,
    facingTowardOwn: roundTo(facingTowardOwn, 3),
    quality,
    ownHp: roundTo(ownHp, 1),
    enemyHp: roundTo(enemyHp, 1),
    balance: roundTo(balance, 3)
  };
  const observedMode = classifyMode(metrics);

  if (memory.mode === null) {
    memory.mode = observedMode;
    memory.modeCandidate = observedMode;
    memory.modeStreak = 1;
    memory.modeChangedAt = 0;
  } else if (observedMode === memory.mode) {
    memory.modeCandidate = observedMode;
    memory.modeStreak = 1;
  } else if (observedMode === memory.modeCandidate) {
    memory.modeStreak += 1;
  } else {
    memory.modeCandidate = observedMode;
    memory.modeStreak = 1;
  }
  if (memory.modeStreak >= 2 && memory.mode !== memory.modeCandidate) {
    memory.mode = memory.modeCandidate;
    memory.modeChangedAt = memory.stats.decisions;
  }

  memory.observedMode = observedMode;
  memory.observation = metrics;
  memory.enemyCentroid = { x: roundTo(enemyCenter.x, 2), z: roundTo(enemyCenter.z, 2) };
  return { metrics, enemyCenter, ownCenter, archerCenter, observedMode };
}

/* ------------------------------------------------------------------ */
/* Objective persistence                                               */
/* ------------------------------------------------------------------ */

/**
 * Keep a squad objective while it is still tactically identical and the
 * desired point has not moved further than `refresh` metres. This is the
 * anti-churn mechanism: a slowly walking enemy centroid must not rewrite five
 * squad objectives on every decision.
 */
function resolveObjective(memory, squadId, desired, decisionNumber, refresh) {
  const key = [
    desired.intent,
    desired.priority || "",
    desired.unitId !== undefined ? desired.unitId : ""
  ].join("|");
  const hasPosition = Number.isFinite(desired.x) && Number.isFinite(desired.z);
  const previous = memory.objectives[squadId];
  if (previous && previous.key === key) {
    if (!hasPosition) return previous;
    const moved = Number.isFinite(previous.x) && Number.isFinite(previous.z)
      ? Math.max(Math.abs(previous.x - desired.x), Math.abs(previous.z - desired.z))
      : Infinity;
    if (moved <= refresh) return previous;
  }
  const next = {
    key,
    intent: desired.intent,
    decision: decisionNumber
  };
  if (hasPosition) {
    next.x = roundTo(desired.x, 2);
    next.z = roundTo(desired.z, 2);
  }
  if (desired.priority) next.priority = desired.priority;
  if (desired.unitId !== undefined) next.unitId = desired.unitId;
  memory.objectives[squadId] = next;
  return next;
}

/* ------------------------------------------------------------------ */
/* Order de-duplication                                                */
/* ------------------------------------------------------------------ */

function orderMatches(currentOrder, action, target) {
  if (!currentOrder || currentOrder.action !== action) return false;
  const current = currentOrder.target || null;
  if (!target) return current === null;
  if (!current) return false;
  if (target.unitId !== undefined) {
    const currentUnitId = current.unitId ??
      currentOrder.targetUnitId ??
      null;
    return Number(currentUnitId) === Number(target.unitId);
  }
  if (target.priority !== undefined &&
    (current.priority ?? null) !== target.priority) {
    return false;
  }
  return Math.abs((current.x ?? 0) - target.x) <= 2 &&
    Math.abs((current.z ?? 0) - target.z) <= 2;
}

function squadOrderCommand(snapshot, squadId, action, target, members, context) {
  if (!members.length) return null;
  const unchanged = members.every((unit) =>
    orderMatches(unit.currentOrder, action, target)
  );
  if (unchanged) return null;
  return {
    clientOrderId: makeCommandId(context, `order.${squadId}.${action}`),
    type: "squad_order",
    squadId,
    action,
    ...(target ? { target } : {})
  };
}

function formationCommand(members, formation, squadId, context) {
  if (!members.length) return null;
  if (members.every((unit) => unit.formation === formation)) return null;
  return {
    clientOrderId: makeCommandId(context, `form.${squadId}.${formation}`),
    type: "unit_formation",
    unitIds: members.map((unit) => unit.id),
    formation
  };
}

/* ------------------------------------------------------------------ */
/* Tactical plan                                                       */
/* ------------------------------------------------------------------ */

function choosePriority(enemy, mode) {
  const counts = countTypes(enemy);
  const cavalry = counts.lancer + counts.horsearcher;
  if (mode === "cavalry_charge" && cavalry > 0) return "cavalry";
  if (counts.archer >= 2) return "archer";
  if (cavalry > 0 && cavalry >= enemy.length * 0.25) return "cavalry";
  if (counts.sword > 0) return "sword";
  if (counts.spear > 0) return "spear";
  if (counts.lancer > 0) return "lancer";
  if (counts.horsearcher > 0) return "horsearcher";
  if (counts.archer > 0) return "archer";
  return "infantry";
}

function priorityClusterCenter(enemy, priority, fallback) {
  const matched = enemy.filter((unit) => priorityMatchesType(priority, unit.type));
  if (matched.length) return centroid(matched);
  return fallback;
}

function weakFlankPoint(enemy, center) {
  let left = 0;
  let right = 0;
  for (const unit of enemy) {
    if (unit.x < center.x) left += 1;
    else right += 1;
  }
  const direction = left <= right ? -1 : 1;
  return { x: center.x + direction * 24, z: center.z };
}

function mostExposedArcher(archers, enemy, enemyCenter) {
  if (!archers.length) return null;
  const threats = enemy.filter((unit) =>
    unit.type === "lancer" || unit.type === "horsearcher"
  );
  const pools = threats.length ? threats : [enemyCenter];
  let best = archers[0];
  let bestScore = Infinity;
  for (const archer of archers) {
    const score = pools.reduce(
      (minimum, pool) => Math.min(minimum, distance(archer, pool)),
      Infinity
    );
    if (score < bestScore) {
      best = archer;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Everything the commander layer needs, read straight from the snapshot.
 *
 * M8 exposes `snapshot.commanders[side]` with `side`, `currentOrder`,
 * `orderVersion` and `orderSource`, and `capabilities.commanderOrders`.
 * On a pre-M8 engine the capability is absent, so `available` stays false and
 * the strategy never emits a command the validator would reject.
 */
function commanderSituation(snapshot, own, enemy) {
  const side = snapshot.controlledSide === "player" ? "player" : "enemy";
  const enemySide = side === "player" ? "enemy" : "player";
  const capable = snapshot?.capabilities?.commanderOrders === true;
  const ownCommander = snapshot?.commanders?.[side] || null;
  const enemyCommander = snapshot?.commanders?.[enemySide] || null;
  const available = Boolean(
    capable &&
    ownCommander &&
    Number.isInteger(ownCommander.id) &&
    !ownCommander.dead
  );
  const ownHpRatio = ownCommander && ownCommander.maxHp > 0
    ? Math.max(0, Math.min(1, ownCommander.hp / ownCommander.maxHp))
    : 0;
  const enemyAlive = Boolean(enemyCommander && !enemyCommander.dead);
  const enemyHpRatio = enemyAlive && enemyCommander.maxHp > 0
    ? Math.max(0, Math.min(1, enemyCommander.hp / enemyCommander.maxHp))
    : 1;
  let meleeThreats = 0;
  let cavalryThreats = 0;
  let nearestThreat = Infinity;
  if (available) {
    for (const unit of enemy) {
      const gap = distance(unit, ownCommander);
      if (gap < nearestThreat) nearestThreat = gap;
      if (gap <= COMMANDER_DANGER_MELEE) meleeThreats += 1;
      if (
        (unit.type === "lancer" || unit.type === "horsearcher") &&
        gap <= COMMANDER_DANGER_CAVALRY
      ) {
        cavalryThreats += 1;
      }
    }
  }
  // How alone is the enemy commander? Support distance drives both the hunt
  // decision and the cavalry decapitation attempt.
  let enemySupport = Infinity;
  if (enemyAlive) {
    for (const unit of enemy) {
      const gap = distance(unit, enemyCommander);
      if (gap < enemySupport) enemySupport = gap;
    }
  }
  // Friendly bodies around our commander decide whether it may stand and fight.
  let ownSupport = 0;
  if (available) {
    for (const unit of own) {
      if (distance(unit, ownCommander) <= COMMANDER_SUPPORT_RADIUS) ownSupport += 1;
    }
  }
  const travel = available && enemyAlive
    ? distance(ownCommander, enemyCommander) / COMMANDER_SPEED
    : Infinity;
  return {
    available,
    capable,
    own: ownCommander,
    enemy: enemyCommander,
    enemyAlive,
    ownHpRatio,
    enemyHpRatio,
    meleeThreats,
    cavalryThreats,
    ownSupport,
    nearestThreat: Number.isFinite(nearestThreat) ? roundTo(nearestThreat, 2) : null,
    enemySupport: Number.isFinite(enemySupport) ? roundTo(enemySupport, 2) : null,
    travelSeconds: Number.isFinite(travel) ? roundTo(travel, 2) : null,
    distanceToEnemyCommander: available && enemyAlive
      ? roundTo(distance(ownCommander, enemyCommander), 2)
      : null
  };
}

/**
 * Pick the commander's task: stay with the army, break off, or hunt.
 *
 * The commander is a real 42-damage melee unit, so the default is `follow`
 * (stay with the army centroid and fight). `move` is used only to break off -
 * when it is unsupported next to enemy blades, crowded by horse, or badly hurt,
 * because its death ends the battle immediately - and to hunt a beaten enemy
 * commander.
 */
function planCommanderTask(snapshot, own, enemy, situation) {
  if (!situation.available) return null;
  const enemyCenter = centroid(enemy);

  // Fight with the army, but never alone: with zero friendly support an
  // adjacent enemy blade is a real death risk for the whole battle.
  const unsupported = situation.ownSupport === 0;
  const threatened =
    (situation.meleeThreats > 0 && unsupported) ||
    (situation.cavalryThreats > 0 && unsupported) ||
    situation.cavalryThreats >= 2;
  const hurt = situation.ownHpRatio < COMMANDER_WITHDRAW_HP;
  if (threatened || hurt) {
    // Step away from the nearest enemy, and never towards the enemy centroid.
    const threatPoint = enemy.reduce(
      (closest, unit) => {
        const gap = distance(unit, situation.own);
        return gap < closest.gap ? { unit, gap } : closest;
      },
      { unit: null, gap: Infinity }
    ).unit;
    const awaySource = threatPoint || enemyCenter;
    const awayX = situation.own.x - awaySource.x;
    const awayZ = situation.own.z - awaySource.z;
    const magnitude = Math.hypot(awayX, awayZ) || 1;
    const retreat = boundedPoint(snapshot, {
      x: situation.own.x + (awayX / magnitude) * 14,
      z: situation.own.z + (awayZ / magnitude) * 14
    });
    return {
      action: "move",
      intent: hurt && !threatened ? "commander-recover" : "commander-withdraw",
      target: retreat,
      refresh: COMMANDER_OBJECTIVE_HYSTERESIS
    };
  }

  if (situation.enemyAlive) {
    const hpEdge = situation.ownHpRatio - situation.enemyHpRatio;
    // Finish a wounded commander that has lost its screen.
    const canFinish = situation.enemyHpRatio <= COMMANDER_FINISH_HP &&
      situation.ownHpRatio >= COMMANDER_HUNT_HP &&
      (situation.enemySupport ?? Infinity) >= COMMANDER_HUNT_TIGHT_ISOLATION;
    // Or take a duel that is already won on health.
    const overwhelming = hpEdge >= COMMANDER_EDGE_MARGIN &&
      situation.ownHpRatio >= COMMANDER_COMMIT_HP &&
      (situation.enemySupport ?? Infinity) >= COMMANDER_HUNT_ISOLATION;
    const reachable = (situation.travelSeconds ?? Infinity) <=
      COMMANDER_HUNT_TRAVEL_SECONDS;
    if ((canFinish || overwhelming) && reachable) {
      // Stop just inside the commander's melee reach instead of on top of it.
      const dx = situation.own.x - situation.enemy.x;
      const dz = situation.own.z - situation.enemy.z;
      const magnitude = Math.hypot(dx, dz) || 1;
      const stand = boundedPoint(snapshot, {
        x: situation.enemy.x + (dx / magnitude) * COMMANDER_MELEE_REACH,
        z: situation.enemy.z + (dz / magnitude) * COMMANDER_MELEE_REACH
      });
      return {
        action: "move",
        intent: "commander-hunt",
        target: stand,
        refresh: COMMANDER_OBJECTIVE_HYSTERESIS
      };
    }
  }

  // Default: fight with the army. `follow` keeps the engine's own army-centroid
  // tracking, which keeps the commander in the fight without a fixed waypoint
  // that the line can outrun. The reserve anchor above is only the fallback
  // point used by the break-off branch.
  return {
    action: "follow",
    intent: "commander-follow",
    refresh: COMMANDER_OBJECTIVE_HYSTERESIS
  };
}

function commanderOrderMatches(currentOrder, action, target) {
  if (!currentOrder || currentOrder.action !== action) return false;
  if (!target) return true;
  const current = currentOrder.target || null;
  if (!current) return false;
  return Math.abs((current.x ?? 0) - target.x) <= 2 &&
    Math.abs((current.z ?? 0) - target.z) <= 2;
}

/**
 * Build the single `commander_order` for this batch (the V2 validator rejects a
 * second one with CONFLICTING_COMMANDER_ORDERS). `target` is `{x, z}` only,
 * because `move` rejects any extra field.
 */
function commanderOrderCommand(snapshot, situation, task, memory, context) {
  if (!situation.available || !task) return null;
  if (!COMMANDER_ACTIONS.has(task.action)) return null;
  const objective = resolveObjective(
    memory,
    "commander",
    { intent: task.intent || task.action, x: task.target?.x, z: task.target?.z },
    context.decisionNumber,
    task.refresh
  );
  const target = task.action === "move"
    ? { x: objective.x, z: objective.z }
    : null;
  const currentOrder = snapshot.commanders?.[context.side]?.currentOrder || null;
  if (commanderOrderMatches(currentOrder, task.action, target)) {
    return null;
  }
  return {
    clientOrderId: makeCommandId(context, `cmd.${task.action}`),
    type: "commander_order",
    commanderId: situation.own.id,
    action: task.action,
    ...(target ? { target } : {})
  };
}

/**
 * Turn the observed enemy mode plus the current geometry into one task per
 * role. Each entry is a pure description; the caller converts it into a
 * de-duplicated squad order.
 */
function planTasks({ snapshot, own, enemy, enemyCenter, ownCenter, archerCenter,
  mode, metrics, memory, decisionNumber, squads, commander }) {
  const dir = snapshot.controlledSide === "player" ? -1 : 1;
  const tasks = {};
  const counts = metrics.counts;
  const enemyArchers = byType(enemy, "archer");
  const enemyCavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const ownQuality = averageFormationQuality(own);
  const flank = boundedPoint(snapshot, weakFlankPoint(enemy, enemyCenter));
  const fallbackActive = Boolean(
    memory.archerFallback && decisionNumber <= memory.archerFallback.until
  );

  /* ---- Infantry line --------------------------------------------- */
  if (squads.inf.length) {
    const anchor = boundedPoint(snapshot, {
      x: ownCenter.x,
      z: (squads.arc.length ? archerCenter.z : ownCenter.z) + dir * 10
    });
    // Relative-strength read: a line that is losing ground trades space for
    // time instead of pressing, a winning line presses even a static enemy.
    const balance = Number.isFinite(metrics.balance) ? metrics.balance : 0.5;
    const weak = balance < WEAK_BALANCE;
    let action = "defendArea";
    let point = anchor;
    let radius = 18;
    if (snapshot.simulationTime > 5 && ownQuality < 0.55) {
      action = "regroup";
      point = boundedPoint(snapshot, ownCenter);
      radius = undefined;
    } else if (weak) {
      action = "defendArea";
      point = boundedPoint(snapshot, {
        x: anchor.x,
        z: anchor.z + dir * -WEAK_LINE_FALLBACK
      });
      radius = 16;
    } else if (mode === "static_wall") {
      action = "attackMove";
      point = flank;
      radius = undefined;
    } else if (mode === "dispersed") {
      action = "attackMove";
      point = boundedPoint(snapshot, enemyCenter);
      radius = undefined;
    } else if (mode === "cavalry_charge") {
      action = "defendArea";
      point = anchor;
      radius = 16;
    }
    tasks.inf = {
      action,
      target: radius
        ? { x: point.x, z: point.z, radius }
        : { x: point.x, z: point.z },
      formation: mode === "cavalry_charge" || weak
        ? "square"
        : mode === "static_wall"
          ? "wedge"
          : "line",
      refresh: OBJECTIVE_HYSTERESIS
    };
  }

  /* ---- Archer battery -------------------------------------------- */
  if (squads.arc.length) {
    const ammo = totalAmmo(squads.arc, ["archer"]);
    const priority = choosePriority(enemy, mode);
    const threat = enemy.filter((unit) =>
      unit.type !== "archer" &&
      unit.type !== "horsearcher" &&
      distance(unit, archerCenter) <= ARCHER_MELEE_INTRUSION
    ).length;
    const cavalryDanger = metrics.nearestCavalryDistance !== null &&
      metrics.nearestCavalryDistance <= ARCHER_IMMEDIATE_DANGER;
    const wantFallback = Boolean(
      !fallbackActive &&
      (cavalryDanger || threat >= 2) &&
      ammo > 0
    );
    if (wantFallback) {
      const awayX = archerCenter.x - enemyCenter.x;
      const awayZ = archerCenter.z - enemyCenter.z;
      const magnitude = Math.hypot(awayX, awayZ) || 1;
      const retreat = boundedPoint(snapshot, {
        x: archerCenter.x + (awayX / magnitude) * 16,
        z: archerCenter.z + (awayZ / magnitude) * 16
      });
      memory.archerFallback = {
        until: decisionNumber + ARCHER_FALLBACK_DECISIONS,
        x: retreat.x,
        z: retreat.z
      };
    }
    if (memory.archerFallback && decisionNumber <= memory.archerFallback.until) {
      tasks.arc = {
        action: "move",
        target: { x: memory.archerFallback.x, z: memory.archerFallback.z },
        formation: "loose",
        refresh: 6
      };
    } else if (ammo > 0) {
      const center = priorityClusterCenter(enemy, priority, enemyCenter);
      tasks.arc = {
        action: "volley",
        priority,
        target: {
          x: center.x,
          z: center.z,
          priority,
          radius: VOLLEY_RADIUS_ARCHER
        },
        formation: mode === "ranged_pressure" ? "loose" : "line",
        refresh: OBJECTIVE_HYSTERESIS
      };
    } else {
      tasks.arc = {
        action: "defendArea",
        target: { x: archerCenter.x, z: archerCenter.z, radius: 12 },
        formation: "line",
        refresh: 10
      };
    }
  }

  /* ---- Protection detail ----------------------------------------- */
  if (squads.grd.length) {
    const protectee = squads.arc.length
      ? mostExposedArcher(squads.arc, enemy, enemyCenter)
      : null;
    const threatClose = metrics.nearestCavalryDistance !== null &&
      metrics.nearestCavalryDistance <= GUARD_PROTECT_RANGE;
    if (protectee && (threatClose || mode === "cavalry_charge")) {
      tasks.grd = {
        action: "protect",
        unitId: protectee.id,
        target: { unitId: protectee.id },
        formation: "line",
        refresh: OBJECTIVE_HYSTERESIS
      };
    } else {
      const center = squads.arc.length ? archerCenter : ownCenter;
      const fallbackPoint = mode === "static_wall"
        ? { x: enemyCenter.x, z: enemyCenter.z }
        : { x: center.x, z: center.z };
      tasks.grd = {
        action: mode === "static_wall" ? "attackMove" : "defendArea",
        target: mode === "static_wall"
          ? { x: fallbackPoint.x, z: fallbackPoint.z }
          : { x: fallbackPoint.x, z: fallbackPoint.z, radius: 14 },
        formation: mode === "static_wall" ? "wedge" : "line",
        refresh: OBJECTIVE_HYSTERESIS
      };
    }
  }

  /* ---- Cavalry manoeuvre ----------------------------------------- */
  if (squads.cav.length) {
    let point = flank;
    let intent = "flank-weak-side";
    let action = "flank";
    if (enemyArchers.length) {
      point = boundedPoint(snapshot, centroid(enemyArchers));
      intent = "flank-archers";
    }
    if (metrics.closeCavalry > 0 && squads.arc.length) {
      const threatening = enemyCavalry
        .filter((unit) => distance(unit, archerCenter) <= ARCHER_CAVALRY_ALERT)
        .sort((first, second) =>
          distance(first, archerCenter) - distance(second, archerCenter)
        );
      if (threatening.length) {
        point = boundedPoint(snapshot, centroid(threatening));
        intent = "intercept-cavalry";
      }
    }
    // Decapitation strike: a wounded, isolated enemy commander is a victory
    // condition, and horse is the only arm that can cross the gap in time.
    // Defensive interception keeps priority when our own battery is under attack.
    const hunting = intent !== "intercept-cavalry" &&
      commander.enemyAlive &&
      commander.enemyHpRatio <= CAVALRY_FINISH_HP &&
      (commander.enemySupport ?? Infinity) >= CAVALRY_HUNT_ISOLATION &&
      (commander.distanceToEnemyCommander ?? Infinity) <= CAVALRY_HUNT_RANGE;
    if (hunting) {
      point = boundedPoint(snapshot, commander.enemy);
      intent = "hunt-commander";
      action = "attackMove";
    }
    tasks.cav = {
      action,
      intent,
      target: { x: point.x, z: point.z },
      formation: "wedge",
      refresh: OBJECTIVE_HYSTERESIS
    };
  }

  /* ---- Horse archer screen --------------------------------------- */
  if (squads.har.length) {
    const ammo = totalAmmo(squads.har, ["horsearcher"]);
    if (ammo > 0) {
      const enemyCavalryCount = counts.lancer + counts.horsearcher;
      const priority = enemyCavalryCount >= 2
        ? "cavalry"
        : counts.archer > 0
          ? "archer"
          : choosePriority(enemy, mode);
      const center = priorityClusterCenter(enemy, priority, enemyCenter);
      const point = boundedPoint(snapshot, center);
      tasks.har = {
        action: "volley",
        priority,
        target: { x: point.x, z: point.z, priority, radius: VOLLEY_RADIUS_HORSE },
        formation: "loose",
        refresh: 9
      };
    } else {
      tasks.har = {
        action: "flank",
        intent: "melee-harass",
        target: { x: flank.x, z: flank.z },
        formation: "loose",
        refresh: 8
      };
    }
  }

  return tasks;
}

/* ------------------------------------------------------------------ */
/* Command hygiene                                                     */
/* ------------------------------------------------------------------ */

/**
 * Final defensive pass: only living, own-side, non-commander, non-locked units
 * may appear in `unitIds`; empty selections and duplicate clientOrderIds are
 * dropped before the batch leaves the strategy.
 */
function sanitizeCommands(commands, livingIds, usedIds) {
  const output = [];
  for (const command of commands) {
    if (!command || typeof command !== "object") continue;
    if (!command.clientOrderId || usedIds.has(command.clientOrderId)) continue;
    if (Array.isArray(command.unitIds)) {
      const ids = [...new Set(command.unitIds)]
        .filter((unitId) => Number.isInteger(unitId) && livingIds.has(unitId));
      if (ids.length === 0) continue;
      if (ids.length > MAX_UNITS_PER_COMMAND) continue;
      command.unitIds = ids;
    }
    usedIds.add(command.clientOrderId);
    output.push(command);
  }
  return output;
}

function squadLimitRespected(desired) {
  return Object.keys(desired).length <= MAX_SQUADS;
}

/* ------------------------------------------------------------------ */
/* decide()                                                           */
/* ------------------------------------------------------------------ */

export function decide(snapshot, suppliedContext) {
  const context = suppliedContext || {};
  if (!snapshot || typeof snapshot !== "object") {
    return { commands: [], memory: context.memory };
  }
  const side = snapshot.controlledSide === "enemy" ? "enemy" : "player";
  const enemySide = side === "player" ? "enemy" : "player";
  const memory = initialiseMemory(snapshot, context, side);
  memory.stats.decisions += 1;

  const decisionNumber = Number.isFinite(context.decisionNumber)
    ? context.decisionNumber
    : memory.stats.decisions;
  const commandContext = {
    side,
    decisionNumber,
    seq: memory.stats.decisions
  };

  const commands = [];
  const usedIds = new Set();

  // Only fight during the battle phase; deploy/result snapshots are ignored.
  if (snapshot.battlePhase && snapshot.battlePhase !== "battle") {
    return { commands, memory };
  }

  const own = liveUnits(snapshot, side);
  const enemy = liveUnits(snapshot, enemySide);
  if (!own.length || !enemy.length) {
    memory.objectives = {};
    return { commands, memory };
  }
  const livingIds = new Set(own.map((unit) => unit.id));
  const ownById = new Map(own.map((unit) => [unit.id, unit]));

  // Observe first so mode history stays continuous across structural changes.
  const archers = byType(own, "archer");
  const observation = observeEnemy(snapshot, own, enemy, archers, memory);
  const mode = memory.mode || observation.observedMode || "frontal";

  // Commander layer. It is independent of the squad structure, so it is
  // planned before (and emitted even on) structural batches: an Agent may
  // command its commander from the very first decision.
  const commander = commanderSituation(snapshot, own, enemy);
  const commanderTask = planCommanderTask(snapshot, own, enemy, commander);
  const commanderCommand = commanderOrderCommand(
    snapshot,
    commander,
    commanderTask,
    memory,
    commandContext
  );
  if (commanderCommand) {
    commands.push(commanderCommand);
    memory.stats.commanderCommands += 1;
  }
  memory.commanderIntent = commanderTask ? commanderTask.intent : null;
  memory.commanderHunt = Boolean(
    commanderTask && commanderTask.intent === "commander-hunt"
  );
  memory.commanderThreat = commander.available
    ? { melee: commander.meleeThreats, cavalry: commander.cavalryThreats }
    : null;

  // Squads are derived from the live snapshot every decision.
  const existingSquads = snapshot.agentSquads || {};
  const desired = planAllocation(own, existingSquads);

  // Enforce the 16-squad ceiling by dropping the least important role first.
  if (!squadLimitRespected(desired)) {
    for (const role of ["har", "grd", "cav"]) {
      if (squadLimitRespected(desired)) break;
      delete desired[SQUAD_BY_ROLE[role]];
    }
  }

  let structural = false;
  try {
    structural = syncSquads(snapshot, desired, livingIds, commandContext, commands);
  } catch (error) {
    // A malformed squad entry must never block the battle loop.
    memory.lastError = String(error && error.message ? error.message : error);
    return { commands: sanitizeCommands(commands, livingIds, usedIds), memory };
  }

  if (structural) {
    memory.stats.structuralDecisions += 1;
    memory.lastAllocation = desired;
    memory.ordersDeferred = true;
    return {
      commands: sanitizeCommands(commands, livingIds, usedIds).slice(0, COMMAND_BUDGET),
      memory
    };
  }
  memory.ordersDeferred = false;

  // Everything below only runs when the squad structure already matches.
  const squads = {
    inf: squadMembers(snapshot, SQUAD.INF, ownById),
    arc: squadMembers(snapshot, SQUAD.ARC, ownById),
    grd: squadMembers(snapshot, SQUAD.GRD, ownById),
    cav: squadMembers(snapshot, SQUAD.CAV, ownById),
    har: squadMembers(snapshot, SQUAD.HAR, ownById)
  };

  const tasks = planTasks({
    snapshot,
    own,
    enemy,
    enemyCenter: observation.enemyCenter,
    ownCenter: observation.ownCenter,
    archerCenter: observation.archerCenter,
    mode,
    metrics: observation.metrics,
    memory,
    decisionNumber,
    squads,
    commander
  });

  // Formations first, orders second: the order re-anchors the formation slots
  // around its own target, so it must win inside the batch.
  for (const role of ROLE_ORDER) {
    const members = squads[role];
    const task = tasks[role];
    if (!members.length || !task) continue;
    const command = formationCommand(
      members,
      task.formation,
      SQUAD_BY_ROLE[role],
      commandContext
    );
    if (command) {
      commands.push(command);
      memory.stats.formationCommands += 1;
    }
  }

  let suppressed = 0;
  for (const role of ROLE_ORDER) {
    const members = squads[role];
    const task = tasks[role];
    if (!members.length || !task) continue;
    const squadId = SQUAD_BY_ROLE[role];
    const objective = resolveObjective(
      memory,
      squadId,
      {
        intent: task.intent || task.action,
        x: task.target?.x,
        z: task.target?.z,
        priority: task.priority,
        unitId: task.unitId
      },
      decisionNumber,
      task.refresh
    );
    // Build the target from defined fields only: the validator rejects a
    // missing `unitId` for `protect`, and undefined coordinates must not leak.
    const target = {};
    if (Number.isFinite(objective.x) && Number.isFinite(objective.z)) {
      target.x = objective.x;
      target.z = objective.z;
    }
    if (task.target?.radius) target.radius = task.target.radius;
    if (task.priority) target.priority = task.priority;
    if (task.unitId !== undefined) target.unitId = task.unitId;
    const command = squadOrderCommand(
      snapshot,
      squadId,
      task.action,
      target,
      members,
      commandContext
    );
    if (command) {
      commands.push(command);
      memory.stats.orderCommands += 1;
    } else {
      suppressed += 1;
    }
  }
  memory.stats.suppressedOrders += suppressed;

  // Drop objectives for squads that no longer exist. `"commander"` is a
  // reserved objective key owned by the commander layer and must survive.
  for (const squadId of Object.keys(memory.objectives)) {
    if (squadId === "commander") continue;
    if (!desired[squadId]) delete memory.objectives[squadId];
  }
  memory.lastAllocation = desired;
  memory.lastMode = mode;

  const sanitized = sanitizeCommands(commands, livingIds, usedIds);
  return {
    commands: sanitized.slice(0, Math.min(COMMAND_BUDGET, MAX_COMMANDS_PER_BATCH)),
    memory
  };
}
