export const TELEMETRY_TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const COMBAT_TYPES = [...TELEMETRY_TYPES, "commander"];
const MOVEMENT_ACTIONS = new Set([
  "move",
  "advance",
  "attackMove",
  "retreat",
  "regroup",
  "follow",
  "charge",
  "flank",
  "focus",
  "prioritize",
  "protect",
  "pursue",
  "defendArea"
]);
const DIAGNOSTIC_SAMPLE_SECONDS = 1;

function damageBucket() {
  return {
    attacks: 0,
    hits: 0,
    blocked: 0,
    damage: 0,
    meleeDamage: 0,
    chargeDamage: 0,
    rangedDamage: 0
  };
}

function rangedBucket() {
  return {
    shots: 0,
    hits: 0,
    effectiveHits: 0,
    misses: 0,
    blocked: 0,
    damage: 0,
    inFlightAtEnd: 0,
    totalShotDistance: 0,
    averageShotDistance: 0,
    hitRate: 0,
    effectiveHitRate: 0,
    timeInRange: 0,
    timeOutOfRange: 0,
    inRangeRatio: 0
  };
}

function movementBucket() {
  return {
    trackedTime: 0,
    effectiveTime: 0,
    stalledTime: 0,
    regressingTime: 0,
    travelledDistance: 0,
    closingDistance: 0,
    effectiveRatio: 0,
    invalidRatio: 0
  };
}

function chargeTargetMap() {
  return {
    ...typeMap(() => ({
      contacts: 0,
      blocked: 0,
      damage: 0,
      survivorsAfterImpact: 0
    })),
    commander: {
      contacts: 0,
      blocked: 0,
      damage: 0,
      survivorsAfterImpact: 0
    }
  };
}

function typeMap(factory, types = TELEMETRY_TYPES) {
  return Object.fromEntries(types.map((type) => [type, factory()]));
}

function sideMap(factory) {
  return {
    player: factory(),
    enemy: factory()
  };
}

export function createBattleDiagnostics() {
  return {
    definitions: {
      movementSampleSeconds: DIAGNOSTIC_SAMPLE_SECONDS,
      effectiveProgressMeters: 0.03,
      stalledDistanceMeters: 0.03,
      movementTargetToleranceMeters: 1.5,
      rangeTest: "Any living enemy inside the unit's configured rangedRange during this fixed step."
    },
    damageByType: {
      player: typeMap(damageBucket, COMBAT_TYPES),
      enemy: typeMap(damageBucket, COMBAT_TYPES)
    },
    damageTakenByType: {
      player: typeMap(damageBucket, COMBAT_TYPES),
      enemy: typeMap(damageBucket, COMBAT_TYPES)
    },
    ranged: {
      player: {
        archer: rangedBucket(),
        horsearcher: rangedBucket()
      },
      enemy: {
        archer: rangedBucket(),
        horsearcher: rangedBucket()
      }
    },
    charge: {
      player: {
        started: 0,
        effectiveImpacts: 0,
        blocked: 0,
        damage: 0,
        averageDamage: 0,
        byType: typeMap(() => ({
          started: 0,
          effectiveImpacts: 0,
          blocked: 0,
          damage: 0
        })),
        targets: chargeTargetMap(),
        failureReasons: {}
      },
      enemy: {
        started: 0,
        effectiveImpacts: 0,
        blocked: 0,
        damage: 0,
        averageDamage: 0,
        byType: typeMap(() => ({
          started: 0,
          effectiveImpacts: 0,
          blocked: 0,
          damage: 0
        })),
        targets: chargeTargetMap(),
        failureReasons: {}
      }
    },
    movement: {
      player: {
        total: movementBucket(),
        byType: typeMap(movementBucket)
      },
      enemy: {
        total: movementBucket(),
        byType: typeMap(movementBucket)
      }
    },
    summary: {
      totalDamage: { player: 0, enemy: 0 },
      damageShare: { player: {}, enemy: {} },
      arrowsRemainingInFlight: 0
    }
  };
}

export function initializeBattleTelemetry(state) {
  state.diagnostics = createBattleDiagnostics();
  state._telemetry = {
    movementAccumulator: 0,
    rangeAccumulator: 0,
    movementCache: new Map()
  };
}

function addDamage(bucket, result, kind) {
  bucket.attacks += 1;
  if (result.blocked) bucket.blocked += 1;
  else {
    bucket.hits += 1;
    bucket.damage = Number((bucket.damage + result.damage).toFixed(4));
    if (kind === "charge") {
      bucket.chargeDamage = Number((bucket.chargeDamage + result.damage).toFixed(4));
    } else if (kind === "arrow") {
      bucket.rangedDamage = Number((bucket.rangedDamage + result.damage).toFixed(4));
    } else {
      bucket.meleeDamage = Number((bucket.meleeDamage + result.damage).toFixed(4));
    }
  }
}

export function recordDamageDiagnostics(state, {
  attacker,
  defender,
  result,
  kind = "melee"
}) {
  if (!state.diagnostics || !attacker || !defender) return;
  const attackerBucket = state.diagnostics.damageByType[attacker.side]?.[attacker.type];
  const defenderBucket = state.diagnostics.damageTakenByType[defender.side]?.[defender.type];
  if (attackerBucket) addDamage(attackerBucket, result, kind);
  if (defenderBucket) addDamage(defenderBucket, result, kind);
  if (kind === "arrow") {
    const ranged = state.diagnostics.ranged[attacker.side]?.[attacker.type];
    if (ranged) {
      ranged.hits += 1;
      if (result.blocked) ranged.blocked += 1;
      else {
        ranged.effectiveHits += 1;
        ranged.damage = Number((ranged.damage + result.damage).toFixed(4));
      }
    }
  }
}

export function recordArrowFired(state, attacker, distanceToTarget) {
  const ranged = state.diagnostics?.ranged[attacker.side]?.[attacker.type];
  if (!ranged) return;
  ranged.shots += 1;
  ranged.totalShotDistance += distanceToTarget;
}

export function recordArrowMiss(state, projectile) {
  const ranged = state.diagnostics?.ranged[projectile.sourceSide]?.[projectile.sourceType];
  if (ranged) ranged.misses += 1;
}

export function recordChargeStarted(state, unit, target) {
  const charge = state.diagnostics?.charge[unit.side];
  if (!charge) return;
  charge.started += 1;
  charge.byType[unit.type].started += 1;
  state._telemetry[`lastChargeTarget_${unit.id}`] = target?.type || "unknown";
}

export function recordChargeImpact(state, {
  attacker,
  target,
  impact,
  targetHpAfter
}) {
  const charge = state.diagnostics?.charge[attacker.side];
  if (!charge) return;
  const attackerStats = charge.byType[attacker.type];
  const targetType = target?.type || "unknown";
  attackerStats.effectiveImpacts += 1;
  attackerStats.blocked += impact.blocked ? 1 : 0;
  attackerStats.damage = Number((attackerStats.damage + impact.damage).toFixed(4));
  charge.effectiveImpacts += 1;
  charge.blocked += impact.blocked ? 1 : 0;
  charge.damage = Number((charge.damage + impact.damage).toFixed(4));
  if (charge.targets[targetType]) {
    const targetStats = charge.targets[targetType];
    targetStats.contacts += 1;
    targetStats.blocked += impact.blocked ? 1 : 0;
    targetStats.damage = Number((targetStats.damage + impact.damage).toFixed(4));
    if (targetHpAfter > 0) targetStats.survivorsAfterImpact += 1;
  }
}

export function recordChargeFailure(state, unit, reason) {
  const charge = state.diagnostics?.charge[unit.side];
  if (!charge) return;
  charge.failureReasons[reason] = (charge.failureReasons[reason] || 0) + 1;
}

export function updateRangedRangeDiagnostics(state, hash, dt) {
  if (!state.diagnostics) return;
  state._telemetry.rangeAccumulator += dt;
  if (state._telemetry.rangeAccumulator < DIAGNOSTIC_SAMPLE_SECONDS) return;
  const interval = state._telemetry.rangeAccumulator;
  state._telemetry.rangeAccumulator = 0;
  for (const unit of state.units) {
    if (unit.dead) continue;
    const ranged = state.diagnostics.ranged[unit.side]?.[unit.type];
    if (!ranged) continue;
    const range = unit.rangedRange;
    const nearest = hash.nearest(
      unit.pos.x,
      unit.pos.z,
      range,
      (candidate) => !candidate.dead && candidate.side !== unit.side
    );
    if (nearest.unit) ranged.timeInRange += interval;
    else ranged.timeOutOfRange += interval;
  }
}

function movementTarget(state, unit, order) {
  const targetUnitId = order?.targetUnitId ?? order?.target?.unitId;
  if (Number.isInteger(targetUnitId)) {
    return state.units.find((candidate) =>
      candidate.id === targetUnitId && !candidate.dead
    )?.pos || null;
  }
  if (
    order?.target &&
    Number.isFinite(order.target.x) &&
    Number.isFinite(order.target.z)
  ) {
    return { x: order.target.x, z: order.target.z };
  }
  if (["focus", "pursue", "charge"].includes(order?.action) && unit.target && !unit.target.dead) {
    return unit.target.pos;
  }
  if (order?.action === "follow") return unit.formationTarget;
  return null;
}

function addMovement(bucket, interval, travelled, deltaDistance) {
  bucket.trackedTime += interval;
  bucket.travelledDistance += travelled;
  if (deltaDistance > 0.03) {
    bucket.effectiveTime += interval;
    bucket.closingDistance += deltaDistance;
  } else if (deltaDistance < -0.03) {
    bucket.regressingTime += interval;
  } else {
    bucket.stalledTime += interval;
  }
}

export function updateMovementDiagnostics(state, dt, orderForUnit) {
  if (!state.diagnostics || !state._telemetry) return;
  const telemetry = state._telemetry;
  telemetry.movementAccumulator += dt;
  if (telemetry.movementAccumulator < DIAGNOSTIC_SAMPLE_SECONDS) return;
  const interval = telemetry.movementAccumulator;
  telemetry.movementAccumulator = 0;
  const activeIds = new Set();
  for (const unit of state.units) {
    if (unit.dead) continue;
    const order = orderForUnit(unit);
    if (!order || !MOVEMENT_ACTIONS.has(order.action)) continue;
    const target = movementTarget(state, unit, order);
    if (!target) continue;
    const currentDistance = Math.hypot(
      target.x - unit.pos.x,
      target.z - unit.pos.z
    );
    if (currentDistance <= 1.5) {
      telemetry.movementCache.delete(unit.id);
      continue;
    }
    activeIds.add(unit.id);
    let previous = telemetry.movementCache.get(unit.id);
    if (!previous) {
      telemetry.movementCache.set(unit.id, {
        distance: currentDistance,
        x: unit.pos.x,
        z: unit.pos.z
      });
      continue;
    }
    const travelled = Math.hypot(unit.pos.x - previous.x, unit.pos.z - previous.z);
    const deltaDistance = previous.distance - currentDistance;
    const total = state.diagnostics.movement[unit.side].total;
    const typed = state.diagnostics.movement[unit.side].byType[unit.type];
    addMovement(total, interval, travelled, deltaDistance);
    addMovement(typed, interval, travelled, deltaDistance);
    previous.distance = currentDistance;
    previous.x = unit.pos.x;
    previous.z = unit.pos.z;
  }
  for (const unitId of telemetry.movementCache.keys()) {
    if (!activeIds.has(unitId)) telemetry.movementCache.delete(unitId);
  }
}

function finalizeMovement(bucket) {
  bucket.trackedTime = Number(bucket.trackedTime.toFixed(3));
  bucket.effectiveTime = Number(bucket.effectiveTime.toFixed(3));
  bucket.stalledTime = Number(bucket.stalledTime.toFixed(3));
  bucket.regressingTime = Number(bucket.regressingTime.toFixed(3));
  bucket.travelledDistance = Number(bucket.travelledDistance.toFixed(3));
  bucket.closingDistance = Number(bucket.closingDistance.toFixed(3));
  bucket.effectiveRatio = bucket.trackedTime > 0
    ? Number((bucket.effectiveTime / bucket.trackedTime).toFixed(4))
    : 0;
  bucket.invalidRatio = bucket.trackedTime > 0
    ? Number(((bucket.stalledTime + bucket.regressingTime) / bucket.trackedTime).toFixed(4))
    : 0;
}

export function finalizeBattleDiagnostics(state) {
  if (!state.diagnostics) return null;
  for (const projectile of state.projectiles) {
    const ranged = state.diagnostics.ranged[projectile.sourceSide]?.[projectile.sourceType];
    if (ranged) ranged.inFlightAtEnd += 1;
    state.diagnostics.summary.arrowsRemainingInFlight += 1;
  }
  for (const side of ["player", "enemy"]) {
    for (const bucket of Object.values(state.diagnostics.ranged[side])) {
      bucket.averageShotDistance = bucket.shots > 0
        ? Number((bucket.totalShotDistance / bucket.shots).toFixed(3))
        : 0;
      bucket.hitRate = bucket.shots > 0
        ? Number((bucket.hits / bucket.shots).toFixed(4))
        : 0;
      bucket.effectiveHitRate = bucket.shots > 0
        ? Number((bucket.effectiveHits / bucket.shots).toFixed(4))
        : 0;
      const rangeTime = bucket.timeInRange + bucket.timeOutOfRange;
      bucket.inRangeRatio = rangeTime > 0
        ? Number((bucket.timeInRange / rangeTime).toFixed(4))
        : 0;
      bucket.timeInRange = Number(bucket.timeInRange.toFixed(3));
      bucket.timeOutOfRange = Number(bucket.timeOutOfRange.toFixed(3));
    }
    const charge = state.diagnostics.charge[side];
    charge.averageDamage = charge.effectiveImpacts > 0
      ? Number((charge.damage / charge.effectiveImpacts).toFixed(3))
      : 0;
    finalizeMovement(state.diagnostics.movement[side].total);
    for (const bucket of Object.values(state.diagnostics.movement[side].byType)) {
      finalizeMovement(bucket);
    }
    const totalDamage = Object.values(state.diagnostics.damageByType[side])
      .reduce((sum, bucket) => sum + bucket.damage, 0);
    state.diagnostics.summary.totalDamage[side] = Number(totalDamage.toFixed(3));
  }
  for (const side of ["player", "enemy"]) {
    const total = state.diagnostics.summary.totalDamage[side];
    for (const [type, bucket] of Object.entries(state.diagnostics.damageByType[side])) {
      state.diagnostics.summary.damageShare[side][type] = total > 0
        ? Number((bucket.damage / total).toFixed(4))
        : 0;
    }
  }
  delete state._telemetry;
  return state.diagnostics;
}
