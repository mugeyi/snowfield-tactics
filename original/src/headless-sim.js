import {
  COMMANDER_STATS,
  arrowPointAt,
  findArrowCollision,
  resolveEffectiveOrder,
  rollCombatDamage,
  setVersionedOrder
} from "./battle-core.js";
import {
  UNIT_COMMANDS,
  createUnitOrder,
  resolveUnitOrder
} from "./command-core.js";
import {
  SpatialHash,
  advanceChargeState,
  applyCollisionCorrections,
  calculateFormationQuality,
  canShootAtAngle,
  completeChargeImpact,
  computeCollisionCorrections,
  evaluateChargeImpact,
  formationHomesAtCenter,
  initializeChargeState,
  planCpuTactics,
  reanchorFormation,
  selectPriorityTarget,
  shotDispersion,
  weaponReach
} from "./tactics-core.js";
import { TYPE_ORDER, UNIT_TYPES } from "./unit-definitions.js";
import {
  createAgentSnapshot,
  validateAgentBatch
} from "../agents/protocol/v1.js";
import {
  createAgentV2Snapshot,
  validateAgentV2Batch
} from "../agents/protocol/v2.js";
import { AGENT_DEFAULTS } from "../agents/protocol/config.js";
import {
  applySquadManagement,
  cleanupAgentSquads,
  createAgentSquadState
} from "./agent-squads.js";
import {
  finalizeBattleDiagnostics,
  initializeBattleTelemetry,
  recordArrowFired,
  recordArrowMiss,
  recordChargeFailure,
  recordChargeImpact,
  recordChargeStarted,
  recordDamageDiagnostics,
  updateMovementDiagnostics,
  updateRangedRangeDiagnostics
} from "./battle-telemetry.js";
import {
  annotateCommandOrders,
  beginDecision,
  completeDecisionTrace,
  createDecisionTrace,
  finalizeDecisionTrace,
  observeDecisionTrace,
  prepareDecisionCommands,
  recordCommandDispatch,
  recordDecisionValidation,
  recordTraceDamage
} from "./decision-trace.js";
import {
  createMovementTrace,
  finalizeMovementTrace,
  observeMovementTrace,
  recordMovementCollision,
  recordMovementCommand,
  recordMovementDeath
} from "./movement-trace.js";
import {
  createSynergyTrace,
  finalizeSynergyTrace,
  markSynergySquadCacheDirty,
  observeSynergyOpportunities,
  recordSynergyChargeStarted,
  recordSynergyDamage,
  recordSynergyUnitDeath
} from "./synergy-trace.js";
import {
  createReplaySnapshotTrace,
  finalizeReplaySnapshotTrace,
  observeReplaySnapshots
} from "./replay-snapshots.js";

const GROUP_NAMES = {
  all: "all",
  infantry: "infantry",
  cavalry: "cavalry",
  spear: "spear",
  sword: "sword",
  archer: "archer",
  lancer: "lancer",
  horsearcher: "horsearcher"
};

export function createRng(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function summarizeSamples(samples) {
  if (!samples || samples.length === 0) {
    return { samples: 0, average: 0, median: 0, p95: 0 };
  }
  const sorted = [...samples].sort((first, second) => first - second);
  return {
    samples: sorted.length,
    average: Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(3)),
    median: Number(sorted[Math.floor(sorted.length * 0.5)].toFixed(3)),
    p95: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(3)),
    p99: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))].toFixed(3)),
    maximum: Number(sorted.at(-1).toFixed(3))
  };
}

function groupMatches(group, type) {
  if (group === "all") return true;
  const definition = UNIT_TYPES[type];
  if (!definition) return group === type;
  if (group === "infantry") return definition.role === "infantry";
  if (group === "cavalry") return definition.role === "cavalry";
  return group === type;
}

function typeCounts(roster) {
  return Object.fromEntries(TYPE_ORDER.map((type) => [type, roster[type] || 0]));
}

function spawnArmy({ side, roster, formation, rng, startingDistance }) {
  const units = [];
  let id = side === "player" ? 1 : 10000;
  for (const type of TYPE_ORDER) {
    for (let index = 0; index < (roster[type] || 0); index += 1) {
      const definition = UNIT_TYPES[type];
      units.push({
        id: id++,
        side,
        type,
        group: definition.role,
        formation,
        formationTarget: { x: 0, z: 0 },
        pos: { x: 0, z: 0 },
        home: { x: 0, z: 0 },
        velocity: { x: 0, z: 0 },
        facing: { x: 0, z: side === "player" ? -1 : 1 },
        hp: definition.hp,
        maxHp: definition.hp,
        speed: definition.speed,
        armor: definition.armor,
        shield: definition.shield,
        damage: definition.damage,
        rangedRange: definition.rangedRange || 0,
        chargeDamage: definition.chargeDamage || 0,
        attackInterval: definition.attackInterval,
        attackTimer: rng() * 0.5,
        pendingAttack: null,
        target: null,
        targetTimer: rng() * 0.6,
        ammo: definition.ammo || 0,
        initialAmmo: definition.ammo || 0,
        dead: false,
        slot: index,
        speedCurrent: 0,
        lastOrder: null,
        volleyStarted: null
      });
    }
  }
  const center = {
    x: 0,
    z: side === "player" ? startingDistance / 2 : -startingDistance / 2
  };
  const homes = formationHomesAtCenter(
    units,
    center,
    formation,
    side === "player" ? 1 : -1
  );
  for (const home of homes) {
    home.unit.pos = { x: home.x, z: home.z };
    home.unit.home = { x: home.x, z: home.z };
    home.unit.formationTarget = { x: home.x, z: home.z };
  }
  const commanderZ = side === "player"
    ? startingDistance / 2 + 11
    : -startingDistance / 2 - 11;
  units.push({
    id: side === "player" ? 900000 : 900001,
    side,
    type: "commander",
    group: "commander",
    formation,
    formationTarget: { x: 0, z: commanderZ },
    pos: { x: 0, z: commanderZ },
    home: { x: 0, z: commanderZ },
    velocity: { x: 0, z: 0 },
    facing: { x: 0, z: side === "player" ? -1 : 1 },
    hp: COMMANDER_STATS.hp,
    maxHp: COMMANDER_STATS.hp,
    speed: COMMANDER_STATS.speed,
    armor: COMMANDER_STATS.armor,
    shield: COMMANDER_STATS.shield,
    damage: COMMANDER_STATS.damage,
    chargeDamage: COMMANDER_STATS.chargeDamage,
    attackInterval: COMMANDER_STATS.attackInterval,
    attackTimer: 0,
    pendingAttack: null,
    target: null,
    targetTimer: 0,
    ammo: 0,
    initialAmmo: 0,
    dead: false,
    slot: 0,
    speedCurrent: 0,
    lastOrder: null,
    volleyStarted: null,
    externalDestination: null,
    followArmy: false
  });
  return units;
}

export function buildBalancedRoster(total) {
  const roster = Object.fromEntries(TYPE_ORDER.map((type) => [type, 0]));
  const weights = [0.3, 0.2, 0.22, 0.17, 0.11];
  let assigned = 0;
  TYPE_ORDER.forEach((type, index) => {
    const count = Math.floor(total * weights[index]);
    roster[type] = count;
    assigned += count;
  });
  let cursor = 0;
  while (assigned < total) {
    roster[TYPE_ORDER[cursor % TYPE_ORDER.length]] += 1;
    assigned += 1;
    cursor += 1;
  }
  return roster;
}

function createOrders() {
  const orders = { player: {}, enemy: {} };
  let version = 0;
  for (const side of ["player", "enemy"]) {
    for (const type of TYPE_ORDER) {
      const action = type === "archer"
        ? "volley"
        : type === "horsearcher"
          ? "skirmish"
          : "hold";
      setVersionedOrder(orders[side], type, action, null, ++version, 0);
    }
  }
  return { orders, version };
}

function effectiveFor(state, unit) {
  const globalOrder = resolveEffectiveOrder(state.orders[unit.side], unit);
  const individualOrder = state.unitOrders[unit.side]?.get(unit.id) || null;
  return resolveUnitOrder(
    globalOrder,
    individualOrder,
    state.manualControl[unit.side]?.has(unit.id) || false
  );
}

function applyCommand(state, side, command) {
  state.nextOrderVersion += 1;
  if (command.type === "commander_order") {
    const commander = state.units.find((unit) =>
      unit.side === side && unit.type === "commander"
    );
    if (!commander || commander.dead) return;
    if (command.action === "hold") {
      commander.home = { x: commander.pos.x, z: commander.pos.z };
    }
    state.commanderOrders[side] = {
      action: command.action,
      target: command.target || null,
      version: state.nextOrderVersion,
      issuedAt: state.time,
      source: command.agentId ? "agent" : "api",
      ...(command.agentId ? { agentId: command.agentId } : {}),
      commandId: command.commandId || null
    };
    return;
  }
  if (command.type === "formation") {
    const matching = state.units.filter((unit) =>
      unit.side === side && !unit.dead && groupMatches(command.group, unit.type)
    );
    if (matching.length === 0) return;
    const center = matching.reduce((sum, unit) => {
      sum.x += unit.pos.x;
      sum.z += unit.pos.z;
      return sum;
    }, { x: 0, z: 0 });
    center.x /= matching.length;
    center.z /= matching.length;
    reanchorFormation(
      matching,
      center,
      command.formation,
      side === "player" ? 1 : -1
    );
    return;
  }
  if (command.type === "unit_order") {
    const units = command.unitIds
      .map((unitId) => state.units.find((unit) => unit.id === unitId))
      .filter(Boolean);
    if (
      command.target &&
      Number.isFinite(command.target.x) &&
      Number.isFinite(command.target.z) &&
      ["move", "advance", "attackMove", "retreat", "regroup", "defendArea"].includes(command.action)
    ) {
      reanchorFormation(
        units,
        command.target,
        units[0]?.formation || "line",
        side === "player" ? 1 : -1
      );
    } else if (["holdPosition", "stopPursuit"].includes(command.action)) {
      for (const unit of units) {
        unit.home = { x: unit.pos.x, z: unit.pos.z };
        unit.formationTarget = { x: unit.pos.x, z: unit.pos.z };
        unit.formationOffset = { x: 0, z: 0 };
      }
    }
    const order = createUnitOrder({
      unitIds: units.map((unit) => unit.id),
      action: command.action,
      target: command.target || null,
      targetUnitId: command.target?.unitId ?? null,
      version: state.nextOrderVersion,
      source: command.agentId ? "agent" : "player",
      issuedAt: state.time,
      formation: units[0]?.formation || "line",
      direction: null
    });
    order.agentId = command.agentId || null;
    for (const unit of units) state.unitOrders[side].set(unit.id, order);
    return;
  }
  if (command.type === "unit_formation") {
    const units = command.unitIds
      .map((unitId) => state.units.find((unit) => unit.id === unitId))
      .filter((unit) => unit && unit.side === side && !unit.dead);
    if (!units.length) return;
    const center = units.reduce((sum, unit) => {
      sum.x += unit.pos.x;
      sum.z += unit.pos.z;
      return sum;
    }, { x: 0, z: 0 });
    center.x /= units.length;
    center.z /= units.length;
    reanchorFormation(
      units,
      center,
      command.formation,
      side === "player" ? 1 : -1
    );
    return;
  }
  if (["squad_create", "squad_update", "squad_delete"].includes(command.type)) {
    applySquadManagement(state.agentSquads, {
      side,
      agentId: command.agentId,
      battleId: state.battleId,
      command,
      now: state.time
    });
    markSynergySquadCacheDirty(state);
    return;
  }
  if (command.type === "squad_order") {
    applyCommand(state, side, {
      ...command,
      type: "unit_order"
    });
    return;
  }
  setVersionedOrder(
    state.orders[side],
    command.group,
    command.action,
    command.target || null,
    state.nextOrderVersion,
    state.time
  );
}

function nearestEnemy(state, unit, hash, maxDistance = 118) {
  return hash.nearest(
    unit.pos.x,
    unit.pos.z,
    maxDistance,
    (candidate) => !candidate.dead && candidate.side !== unit.side
  ).unit;
}

function refreshUnitTarget(state, unit, hash) {
  if (unit.targetTimer <= 0 || !unit.target || unit.target.dead) {
    unit.target = nearestEnemy(state, unit, hash);
    unit.priorityTarget = null;
    unit.targetTimer = 0.55 + state.rng() * 0.5;
    const order = effectiveFor(state, unit);
    const orderedTargetId = order?.targetUnitId ?? order?.target?.unitId;
    if (Number.isInteger(orderedTargetId)) {
      const orderedTarget = state.units.find((candidate) =>
        candidate.id === orderedTargetId &&
        !candidate.dead &&
        candidate.side !== unit.side
      );
      if (orderedTarget) unit.target = orderedTarget;
    }
    if (
      order &&
      !Number.isInteger(orderedTargetId) &&
      ["volley", "focus", "prioritize"].includes(order.action)
    ) {
      const priority = order.target?.priority || order.target?.type || "nearest";
      const area = order.target &&
        Number.isFinite(order.target.x) &&
        Number.isFinite(order.target.z)
        ? order.target
        : null;
      const range = UNIT_TYPES[unit.type]?.rangedRange || 118;
      const candidates = area
        ? hash.queryCircle(area.x, area.z, order.target.radius || 18)
        : hash.queryCircle(unit.pos.x, unit.pos.z, range);
      unit.target = selectPriorityTarget(
        unit,
        candidates,
        priority,
        range
      ) || unit.target;
    }
  }
}

function moveToward(unit, target, dt, pace = 1) {
  const dx = target.x - unit.pos.x;
  const dz = target.z - unit.pos.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.001) {
    unit.velocity.x = 0;
    unit.velocity.z = 0;
    unit.speedCurrent = 0;
    return;
  }
  const speed = unit.speed * pace;
  unit.velocity.x += ((dx / distance) * speed - unit.velocity.x) * Math.min(1, dt * 7);
  unit.velocity.z += ((dz / distance) * speed - unit.velocity.z) * Math.min(1, dt * 7);
  unit.pos.x += unit.velocity.x * dt;
  unit.pos.z += unit.velocity.z * dt;
  unit.facing.x = dx / distance;
  unit.facing.z = dz / distance;
  unit.speedCurrent = Math.hypot(unit.velocity.x, unit.velocity.z);
  unit.pos.x = Math.max(-87, Math.min(87, unit.pos.x));
  unit.pos.z = Math.max(-87, Math.min(87, unit.pos.z));
}

function stopMovement(unit, dt) {
  unit.velocity.x *= Math.max(0, 1 - dt * 8);
  unit.velocity.z *= Math.max(0, 1 - dt * 8);
  unit.speedCurrent = Math.hypot(unit.velocity.x, unit.velocity.z);
}

function fireSimArrow(state, unit, target) {
  if (unit.dead || target.dead || unit.ammo <= 0) return;
  const definition = UNIT_TYPES[unit.type];
  unit.ammo -= 1;
  unit.attackTimer = definition.arrowInterval * (0.88 + state.rng() * 0.24);
  const distance = Math.hypot(target.pos.x - unit.pos.x, target.pos.z - unit.pos.z);
  const dispersion = shotDispersion(
    unit,
    distance,
    state.rng(),
    state.rng()
  );
  const start = { x: unit.pos.x, y: 1.3, z: unit.pos.z };
  const end = {
    x: target.pos.x + dispersion.x,
    y: 0.8,
    z: target.pos.z + dispersion.z
  };
  state.projectiles.push({
    start,
    end,
    previous: start,
    elapsed: 0,
    duration: Math.max(0.16, Math.min(1.25, distance / definition.projectileSpeed)),
    arc: Math.min(6.2, distance * 0.065),
    sourceId: unit.id,
    sourceSide: unit.side,
    sourceType: unit.type,
    damage: definition.arrowDamage
  });
  recordArrowFired(state, unit, distance);
  state.ammoUsed[unit.side] += 1;
  state.volleyShots[unit.side] += 1;
}

function damageUnit(
  state,
  attacker,
  defender,
  damage,
  isCharge = false,
  diagnosticKind = isCharge ? "charge" : "melee"
) {
  if (!defender || defender.dead) return 0;
  const result = rollCombatDamage(
    defender,
    damage,
    isCharge,
    state.rng(),
    state.rng()
  );
  recordDamageDiagnostics(state, {
    attacker,
    defender,
    result,
    kind: diagnosticKind
  });
  recordTraceDamage(state.decisionTrace, state, attacker, defender, result);
  const hpBefore = defender.hp;
  if (result.blocked) {
    recordSynergyDamage(state, {
      attacker,
      defender,
      result,
      kind: diagnosticKind,
      hpBefore,
      hpAfter: defender.hp
    });
    return 0;
  }
  defender.hp -= result.damage;
  if (defender.hp <= 0) {
    defender.dead = true;
    state.casualties[defender.side] += 1;
    recordMovementDeath(state, defender);
    recordSynergyUnitDeath(state, defender);
  }
  recordSynergyDamage(state, {
    attacker,
    defender,
    result,
    kind: diagnosticKind,
    hpBefore,
    hpAfter: Math.max(0, defender.hp)
  });
  return result.damage;
}

function updateProjectiles(state, dt, hash) {
  for (let index = state.projectiles.length - 1; index >= 0; index -= 1) {
    const projectile = state.projectiles[index];
    projectile.elapsed += dt;
    const t = Math.min(1, projectile.elapsed / projectile.duration);
    const current = arrowPointAt(projectile.start, projectile.end, projectile.arc, t);
    const segmentRadius = Math.hypot(
      current.x - projectile.previous.x,
      current.z - projectile.previous.z
    ) * 0.5 + 2;
    const nearby = hash.queryCircle(
      (current.x + projectile.previous.x) * 0.5,
      (current.z + projectile.previous.z) * 0.5,
      segmentRadius
    );
    const collision = findArrowCollision(
      projectile.previous,
      current,
      nearby,
      projectile.sourceSide
    );
    writerHit: {
      if (collision) {
        const source = state.units.find((unit) => unit.id === projectile.sourceId);
        if (source) {
          damageUnit(
            state,
            source,
            collision.unit,
            projectile.damage,
            false,
            "arrow"
          );
        }
        state.projectiles.splice(index, 1);
        break writerHit;
      }
      if (t >= 1) {
        recordArrowMiss(state, projectile);
        state.projectiles.splice(index, 1);
        break writerHit;
      }
      projectile.previous = current;
    }
  }
}

function formationQualityFor(unit) {
  return Math.max(0, Math.min(1, 1 - Math.hypot(
    unit.pos.x - unit.formationTarget.x,
    unit.pos.z - unit.formationTarget.z
  ) / 12));
}

function updateHeadlessCommander(state, unit, target, dt) {
  const order = state.commanderOrders?.[unit.side] || effectiveFor(state, unit);
  const action = order?.action || (state.strategies?.[unit.side] ? "follow" : "focus");
  const targetDistance = target
    ? Math.hypot(target.pos.x - unit.pos.x, target.pos.z - unit.pos.z)
    : Infinity;
  let destination = null;

  if (action === "move" && order?.target) {
    destination = { x: order.target.x, z: order.target.z };
  } else if (action === "follow" || action === "regroup") {
    const army = state.units.filter((candidate) =>
      candidate.side === unit.side &&
      candidate.type !== "commander" &&
      !candidate.dead
    );
    if (army.length > 0) {
      destination = army.reduce((center, candidate) => {
        center.x += candidate.pos.x;
        center.z += candidate.pos.z;
        return center;
      }, { x: 0, z: 0 });
      destination.x /= army.length;
      destination.z /= army.length;
    }
  } else if (action === "hold") {
    destination = unit.home;
  } else if (target && targetDistance < 48) {
    destination = target.pos;
  }

  if (destination) {
    const distance = Math.hypot(
      destination.x - unit.pos.x,
      destination.z - unit.pos.z
    );
    const holdDistance = action === "hold" ? 1.2 : targetDistance < 3 ? 0 : 1.2;
    if (distance > holdDistance) {
      moveToward(unit, destination, dt, action === "hold" ? 0.55 : 1);
    } else {
      stopMovement(unit, dt);
    }
  } else {
    stopMovement(unit, dt);
  }

  if (
    target &&
    targetDistance <= weaponReach(unit) &&
    unit.attackTimer <= 0
  ) {
    unit.attackTimer = unit.attackInterval;
    damageUnit(state, unit, target, unit.damage);
  }
}

function updateUnit(state, unit, target, hash, dt) {
  const definition = UNIT_TYPES[unit.type];
  const order = effectiveFor(state, unit);
  const action = order?.action || "hold";
  const orderTargetId = order?.targetUnitId ?? order?.target?.unitId ?? null;
  if (Number.isInteger(orderTargetId)) {
    const orderedTarget = state.units.find((candidate) => candidate.id === orderTargetId);
    if (orderedTarget && !orderedTarget.dead) target = orderedTarget;
  }
  const distance = target
    ? Math.hypot(target.pos.x - unit.pos.x, target.pos.z - unit.pos.z)
    : Infinity;
  unit.attackTimer = Math.max(0, unit.attackTimer - dt);
  unit.targetTimer -= dt;

  if (unit.type === "commander") {
    updateHeadlessCommander(state, unit, target, dt);
    return;
  }

  if (unit.type === "lancer") {
    const previousPhase = unit.chargePhase;
    advanceChargeState(unit, {
      orderAction: action,
      targetAlive: Boolean(target),
      distanceToTarget: distance,
      speed: unit.speedCurrent
    }, dt);
    if (
      state.trace &&
      unit.side === "player" &&
      unit.id === state.traceUnitId &&
      unit.chargePhase !== previousPhase
    ) {
      state.trace.push({
        time: Number(state.time.toFixed(2)),
        phase: unit.chargePhase,
        distance: Number(distance.toFixed(2)),
        speed: Number(unit.speedCurrent.toFixed(2)),
        chargeDistance: Number(unit.chargeDistance.toFixed(2)),
        x: Number(unit.pos.x.toFixed(2)),
        z: Number(unit.pos.z.toFixed(2)),
        targetId: target?.id || null
      });
    }
    if (previousPhase !== "accelerating" && unit.chargePhase === "accelerating") {
      state.chargeAttempts[unit.side] += 1;
      recordChargeStarted(state, unit, target);
      recordSynergyChargeStarted(state, unit, target);
    }
    if (
      ["accelerating", "charging"].includes(previousPhase) &&
      unit.chargePhase === "recovering"
    ) {
      const reason = !target
        ? "target_lost"
        : unit.speedCurrent < 1.8
          ? "speed_lost"
          : "timeout";
      recordChargeFailure(state, unit, reason);
    }
    if (unit.chargePhase === "impact" && target) {
      const toAttacker = {
        x: unit.pos.x - target.pos.x,
        z: unit.pos.z - target.pos.z
      };
      const magnitude = Math.hypot(toAttacker.x, toAttacker.z) || 1;
      const frontal = (
        target.facing.x * (toAttacker.x / magnitude) +
        target.facing.z * (toAttacker.z / magnitude)
      ) > 0.45;
      const impact = evaluateChargeImpact(unit, target, {
        targetFormationQuality: formationQualityFor(target),
        targetFrontal: frontal,
        randomValue: state.rng()
      });
      if (impact.allowed) {
        damageUnit(state, unit, target, impact.damage, true);
        recordChargeImpact(state, {
          attacker: unit,
          target,
          impact,
          targetHpAfter: target.hp
        });
        if (impact.counterDamage > 0) {
          unit.hp -= impact.counterDamage;
          if (unit.hp <= 0) {
            unit.dead = true;
            state.casualties[unit.side] += 1;
          }
        }
        state.chargeImpacts[unit.side] += 1;
        state.chargeDamage[unit.side] += impact.damage;
        state.chargeBlocked[unit.side] += impact.blocked ? 1 : 0;
      }
      completeChargeImpact(unit);
      unit.velocity.x *= 0.12;
      unit.velocity.z *= 0.12;
    }
  }

  const unitSpecific = Boolean(order?.source);
  const orderedPosition = order?.target &&
    Number.isFinite(order.target.x) &&
    Number.isFinite(order.target.z)
    ? order.target
    : null;
  const moveToPosition = unitSpecific && orderedPosition &&
    ["move", "advance", "attackMove", "retreat", "defendArea"].includes(action)
    ? orderedPosition
    : null;
  if (moveToPosition) {
    const destinationDistance = Math.hypot(
      moveToPosition.x - unit.pos.x,
      moveToPosition.z - unit.pos.z
    );
    if (destinationDistance > 1.4) {
      moveToward(unit, moveToPosition, dt, action === "retreat" ? 0.9 : 0.78);
    } else {
      stopMovement(unit, dt);
    }
    if (
      ["attackMove", "defendArea"].includes(action) &&
      target &&
      distance <= weaponReach(unit) &&
      unit.attackTimer <= 0
    ) {
      unit.attackTimer = unit.attackInterval;
      damageUnit(state, unit, target, unit.damage);
    }
    return;
  }
  if (
    unitSpecific &&
    !definition.rangedRange &&
    ["holdPosition", "stopPursuit", "regroup", "follow"].includes(action)
  ) {
    const destinationDistance = Math.hypot(
      unit.formationTarget.x - unit.pos.x,
      unit.formationTarget.z - unit.pos.z
    );
    if (destinationDistance > 1.2) {
      moveToward(unit, unit.formationTarget, dt, 0.62);
    } else {
      stopMovement(unit, dt);
    }
    if (
      target &&
      distance <= weaponReach(unit) &&
      unit.attackTimer <= 0 &&
      action !== "holdPosition"
    ) {
      unit.attackTimer = unit.attackInterval;
      damageUnit(state, unit, target, unit.damage);
    }
    return;
  }
  if (unitSpecific && action === "protect" && orderTargetId) {
    const protectedUnit = state.units.find((candidate) => candidate.id === orderTargetId);
    if (protectedUnit && !protectedUnit.dead) {
      const followPoint = {
        x: protectedUnit.pos.x,
        z: protectedUnit.pos.z + (unit.side === "player" ? -2.2 : 2.2)
      };
      const followDistance = Math.hypot(
        followPoint.x - unit.pos.x,
        followPoint.z - unit.pos.z
      );
      if (followDistance > 2.2) {
        moveToward(unit, followPoint, dt, 0.88);
      } else {
        stopMovement(unit, dt);
      }
    }
    if (target && distance <= weaponReach(unit) && unit.attackTimer <= 0) {
      unit.attackTimer = unit.attackInterval;
      damageUnit(state, unit, target, unit.damage);
    }
    return;
  }
  if (unitSpecific && action === "flank") {
    const flankCenter = orderedPosition || (target
      ? { x: target.pos.x, z: target.pos.z }
      : unit.formationTarget);
    const sideSign = unit.slot % 2 === 0 ? 1 : -1;
    const flankPoint = {
      x: flankCenter.x + sideSign * 18,
      z: flankCenter.z + (unit.side === "player" ? -12 : 12)
    };
    if (distance > weaponReach(unit) * 0.9) {
      moveToward(unit, flankPoint, dt, 1);
    } else if (target) {
      stopMovement(unit, dt);
      if (unit.attackTimer <= 0) {
        unit.attackTimer = unit.attackInterval;
        damageUnit(state, unit, target, unit.damage);
      }
    }
    return;
  }

  if (!target && !moveToPosition) {
    stopMovement(unit, dt);
    return;
  }

  if (definition.rangedRange) {
    if (action === "ceasefire") {
      moveToward(unit, unit.formationTarget, dt, 0.65);
      return;
    }
    const range = definition.rangedRange;
    const priority = order?.target?.priority || "nearest";
    const area = order?.target &&
      Number.isFinite(order.target.x) &&
      Number.isFinite(order.target.z)
      ? order.target
      : null;
    if (!unit.priorityTarget || unit.priorityTarget.dead) {
      const candidates = area
        ? hash.queryCircle(area.x, area.z, order.target.radius || 18)
        : hash.queryCircle(unit.pos.x, unit.pos.z, range);
      unit.priorityTarget = selectPriorityTarget(unit, candidates, priority, range) || target;
    }
    const rangedTarget = unit.priorityTarget;
    const rangedDistance = Math.hypot(
      rangedTarget.pos.x - unit.pos.x,
      rangedTarget.pos.z - unit.pos.z
    );
    if (rangedDistance < (unit.group === "cavalry" ? 30 : 11)) {
      moveToward(unit, {
        x: unit.pos.x - (rangedTarget.pos.x - unit.pos.x),
        z: unit.pos.z - (rangedTarget.pos.z - unit.pos.z)
      }, dt, 0.9);
    } else if (rangedDistance > range * 0.88) {
      moveToward(unit, rangedTarget.pos, dt, 0.72);
    } else {
      moveToward(unit, unit.formationTarget, dt, 0.45);
    }
    if (
      rangedDistance <= range &&
      unit.ammo > 0 &&
      unit.attackTimer <= 0 &&
      canShootAtAngle(unit, rangedTarget)
    ) {
      fireSimArrow(state, unit, rangedTarget);
    }
    return;
  }

  let destination = target.pos;
  if (action === "hold" && unit.type === "spear") {
    destination = unit.formationTarget;
  } else if (action === "hold" && distance >= 20) {
    destination = unit.formationTarget;
  }
  if (action === "follow") destination = unit.formationTarget;
  const reach = weaponReach(unit);
  if (distance > reach * 0.88) {
    const pace = unit.chargePhase === "charging"
      ? 1.08
      : action === "charge" || action === "flank"
        ? 1
        : 0.75;
    moveToward(unit, destination, dt, pace);
  } else {
    stopMovement(unit, dt);
    const faceLength = distance || 1;
    unit.facing.x = (target.pos.x - unit.pos.x) / faceLength;
    unit.facing.z = (target.pos.z - unit.pos.z) / faceLength;
  }
  if (distance <= reach && unit.attackTimer <= 0) {
    unit.attackTimer = unit.attackInterval *
      (unit.type === "spear" ? 1 : 0.9 + state.rng() * 0.2);
    let damage = unit.damage;
    if (unit.type === "spear") {
      if (distance < 1.9) damage *= 0.58;
      if (formationQualityFor(unit) < 0.62) damage *= 0.7;
      if (target.group === "cavalry" && formationQualityFor(unit) > 0.55) damage *= 1.25;
    }
    if (unit.type === "lancer" && !["charging", "impact"].includes(unit.chargePhase)) {
      damage *= 0.72;
    }
    damageUnit(state, unit, target, damage);
  }
}

function headlessRawState(state) {
  const compactOrder = (order, unitId = null) => order
    ? {
        unitIds: unitId === null ? [...(order.unitIds || [])] : [unitId],
        action: order.action,
        target: order.target || null,
        targetUnitId: order.targetUnitId ?? order.target?.unitId ?? null,
        version: order.version ?? null,
        source: order.source ?? null,
        agentId: order.agentId ?? null,
        issuedAt: order.issuedAt ?? null,
        formation: order.formation ?? null,
        direction: order.direction || null,
        locked: Boolean(order.locked)
      }
    : null;
  const units = state.units.map((unit) => {
    const currentOrder = unit.type === "commander"
      ? state.commanderOrders?.[unit.side] || effectiveFor(state, unit)
      : effectiveFor(state, unit);
    return {
      id: unit.id,
      side: unit.side,
      type: unit.type,
      group: unit.group,
      x: Number(unit.pos.x.toFixed(2)),
      z: Number(unit.pos.z.toFixed(2)),
      hp: Math.max(0, Number(unit.hp.toFixed(1))),
      maxHp: unit.maxHp,
      formation: unit.formation,
      formationQuality: formationQualityFor(unit),
      formationTarget: {
        x: Number(unit.formationTarget.x.toFixed(2)),
        z: Number(unit.formationTarget.z.toFixed(2))
      },
      facing: {
        x: Number(unit.facing.x.toFixed(3)),
        z: Number(unit.facing.z.toFixed(3))
      },
      ammo: unit.ammo,
      maxAmmo: unit.initialAmmo,
      speed: Number(unit.speedCurrent.toFixed(2)),
      chargePhase: unit.chargePhase || null,
      chargeCooldown: unit.chargeCooldown || 0,
      attackTimer: unit.attackTimer,
      currentOrder: compactOrder(currentOrder, unit.id),
      orderVersion: currentOrder?.version ?? null,
      orderSource: currentOrder?.source ?? null,
      manualControlLocked: state.manualControl[unit.side]?.has(unit.id) || false,
      dead: unit.dead
    };
  });
  return {
    battleId: state.battleId,
    phase: "battle",
    elapsed: state.time,
    tick: state.tick,
    battlefieldSize: { width: 180, depth: 180 },
    control: Object.fromEntries(["player", "enemy"].map((side) => [
      side,
      state.strategies?.[side] ? "external" : "cpu"
    ])),
    casualties: { ...state.casualties },
    formationQuality: Object.fromEntries(["player", "enemy"].map((side) => [
      side,
      calculateFormationQuality(
        state.units.filter((unit) =>
          unit.side === side &&
          unit.type !== "commander" &&
          !unit.dead
        )
      )
    ])),
    orders: state.orders,
    commanderOrders: state.commanderOrders,
    unitOrders: {
      player: Object.fromEntries(
        [...state.unitOrders.player.entries()].map(([unitId, order]) => [
          unitId,
          compactOrder(order, unitId)
        ])
      ),
      enemy: Object.fromEntries(
        [...state.unitOrders.enemy.entries()].map(([unitId, order]) => [
          unitId,
          compactOrder(order, unitId)
        ])
      )
    },
    manualControl: {
      player: [...state.manualControl.player],
      enemy: [...state.manualControl.enemy]
    },
    agentSquads: state.agentSquads,
    commanders: {},
    units,
    chargeMetrics: {
      player: {
        attempts: state.chargeAttempts.player,
        impacts: state.chargeImpacts.player,
        damage: state.chargeDamage.player
      },
      enemy: {
        attempts: state.chargeAttempts.enemy,
        impacts: state.chargeImpacts.enemy,
        damage: state.chargeDamage.enemy
      }
    },
    volleyMetrics: {
      player: { volleys: 0, shots: state.volleyShots.player },
      enemy: { volleys: 0, shots: state.volleyShots.enemy }
    },
    collisionMetrics: null,
    aiAssessment: state.assessment
  };
}

function strategyProtocol(strategy, metadata) {
  return Number(metadata?.protocolVersion || strategy?.meta?.protocolVersion || 1);
}

function createStrategySnapshot(state, side, strategy, metadata) {
  const protocolVersion = strategyProtocol(strategy, metadata);
  const rawState = headlessRawState(state);
  return {
    protocolVersion,
    snapshot: protocolVersion === 2
      ? createAgentV2Snapshot(rawState, {
          controlledSide: side,
          agent: metadata
        })
      : createAgentSnapshot(rawState, {
          controlledSide: side,
          agent: metadata
        })
  };
}

function validateStrategyBatch(snapshot, side, protocolVersion, batch) {
  return protocolVersion === 2
    ? validateAgentV2Batch(snapshot, side, batch)
    : validateAgentBatch(snapshot, side, batch);
}

function applyValidatedStrategyCommands(
  state,
  side,
  commands,
  metadata,
  traceContext = null
) {
  for (const command of commands) {
    const tracedCommand = traceContext?.commandsByClientId.get(
      command.clientOrderId
    ) || null;
    const withAgent = {
      ...command,
      agentId: metadata.agentId,
      ...(tracedCommand
        ? {
            decisionId: tracedCommand.decisionId,
            commandId: tracedCommand.commandId
          }
        : {})
    };
    const previousOrders = new Map(
      (withAgent.unitIds || []).map((unitId) => [
        unitId,
        state.unitOrders[side]?.get(unitId) || null
      ])
    );
    if (tracedCommand) {
      recordCommandDispatch(
        traceContext.trace,
        tracedCommand,
        state,
        withAgent
      );
    }
    applyCommand(state, side, withAgent);
    if (tracedCommand) {
      annotateCommandOrders(
        traceContext.trace,
        tracedCommand,
        state,
        withAgent
      );
      recordMovementCommand(state, {
        side,
        command: withAgent,
        previousOrders
      });
    }
    state.commandLog.push({
      time: state.time,
      side,
      agentId: metadata.agentId,
      protocolVersion: strategyProtocol(state.strategies?.[side], metadata),
      group: command.group || null,
      action: command.action,
      type: command.type,
      squadId: command.squadId || null,
      unitIds: command.unitIds || [],
      commanderId: command.commanderId || null,
      target: command.target || null,
      decisionId: tracedCommand?.decisionId || null,
      commandId: tracedCommand?.commandId || null
    });
    if (state.commandLog.length > 5000) state.commandLog.shift();
  }
}

function applyAgentDecision(state, side) {
  const decisionStarted = performance.now();
  const strategy = state.strategies[side];
  const metadata = state.agentMetadata?.[side] || {
    agentId: `${side}-strategy`,
    name: strategy.meta?.name || "Strategy",
    version: strategy.meta?.version || "1",
    strategy: strategy.meta?.id || "custom",
    status: "online",
    bound: true
  };
  const { snapshot, protocolVersion } = createStrategySnapshot(
    state,
    side,
    strategy,
    metadata
  );
  state.decisions[side] += 1;
  const memoryBefore = {
    ...state.strategyMemory[side],
    history: [...(state.strategyMemory[side]?.history || [])]
  };
  const traceDecisionId = state.decisionTrace &&
    metadata.agentId === state.decisionTrace.agentId
    ? beginDecision(state.decisionTrace, {
        state,
        snapshot,
        decisionNumber: state.decisions[side],
        memory: memoryBefore
      })
    : null;
  const decision = strategy.decide(snapshot, {
    memory: state.strategyMemory[side],
    side,
    decisionNumber: state.decisions[side]
  });
  if (decision && typeof decision.then === "function") {
    throw new Error(
      "Async strategy detected. Use runBattleAsync() so decisions can run without blocking fixed simulation steps."
    );
  }
  state.strategyMemory[side] = decision.memory || state.strategyMemory[side];
  let commands = (decision.commands || []).map((command, index) => ({
    ...command,
    side,
    clientOrderId:
      command.clientOrderId ||
      `${metadata.agentId}-${state.seed}-${state.decisions[side]}-${index}`
  }));
  if (traceDecisionId) {
    commands = prepareDecisionCommands(
      state.decisionTrace,
      traceDecisionId,
      commands
    );
  }
  const validation = validateStrategyBatch(snapshot, side, protocolVersion, {
    protocolVersion,
    battleId: state.battleId,
    batchId: `${metadata.agentId}-${state.seed}-${state.decisions[side]}`,
    commands
  });
  if (traceDecisionId) {
    recordDecisionValidation(
      state.decisionTrace,
      traceDecisionId,
      commands,
      validation,
      state
    );
  }
  const commandsByClientId = new Map(
    commands.map((command) => [command.clientOrderId, command])
  );
  applyValidatedStrategyCommands(
    state,
    side,
    validation.accepted,
    metadata,
    traceDecisionId
      ? { trace: state.decisionTrace, commandsByClientId }
      : null
  );
  state.rejectedCommands[side] += validation.rejected.length;
  for (const rejection of validation.rejected) {
    state.rejectionLog.push({
      time: state.time,
      side,
      agentId: metadata.agentId,
      code: rejection.code,
      message: rejection.message,
      order: rejection.order || null
    });
    if (state.rejectionLog.length > 2000) state.rejectionLog.shift();
  }
  if (traceDecisionId) {
    completeDecisionTrace(state.decisionTrace, {
      decisionId: traceDecisionId,
      decision,
      validation,
      state,
      memoryBefore,
      memoryAfter: state.strategyMemory[side]
    });
  }
  if (state.collectPerf) {
    state.performanceSamples.agent.push(performance.now() - decisionStarted);
  }
}

function updateAiOrders(state) {
  state.aiTimer += state.fixedStep;
  if (state.aiTimer < state.decisionInterval) return;
  state.aiTimer = 0;
  for (const side of ["player", "enemy"]) {
    if (state.strategies?.[side]) {
      applyAgentDecision(state, side);
      continue;
    }
    if (!state.cpu) continue;
    const quality = calculateFormationQuality(
      state.units.filter((unit) =>
        unit.side === side &&
        unit.type !== "commander" &&
        !unit.dead
      )
    );
    const plan = planCpuTactics({
      units: state.units,
      side,
      elapsed: state.time,
      formationQuality: quality
    });
    state.assessment[side] = plan.assessment;
    for (const command of plan.commands) applyCommand(state, side, command);
  }
}

function createAsyncBattleState({
  seed,
  playerRoster,
  enemyRoster,
  playerFormation,
  enemyFormation,
  fixedStep,
  maxDuration,
  cpu,
  playerCommands,
  enemyCommands,
  startingDistance,
  strategies,
  agentMetadata,
  decisionIntervalMs,
  manualControlLocks,
  collectDiagnostics
}) {
  const rng = createRng(seed);
  const orderState = createOrders();
  const state = {
    seed,
    battleId: `headless-async-${seed}`,
    tick: 0,
    rng,
    units: [
      ...spawnArmy({
        side: "player",
        roster: playerRoster,
        formation: playerFormation,
        rng,
        startingDistance
      }),
      ...spawnArmy({
        side: "enemy",
        roster: enemyRoster,
        formation: enemyFormation,
        rng,
        startingDistance
      })
    ],
    projectiles: [],
    orders: orderState.orders,
    unitOrders: {
      player: new Map(),
      enemy: new Map()
    },
    manualControl: {
      player: new Set(),
      enemy: new Set()
    },
    agentSquads: createAgentSquadState(`headless-async-${seed}`),
    commanderOrders: { player: null, enemy: null },
    nextOrderVersion: orderState.version,
    time: 0,
    fixedStep,
    maxDuration,
    cpu,
    strategies,
    agentMetadata,
    decisionIntervalMs: Math.max(250, Number(decisionIntervalMs) || AGENT_DEFAULTS.decisionIntervalMs),
    decisionInterval: Math.max(250, Number(decisionIntervalMs) || AGENT_DEFAULTS.decisionIntervalMs) / 1000,
    strategyMemory: { player: {}, enemy: {} },
    decisions: { player: 0, enemy: 0 },
    rejectedCommands: { player: 0, enemy: 0 },
    rejectionLog: [],
    strategyErrors: { player: [], enemy: [] },
    commandLog: [],
    aiTimer: 0,
    casualties: { player: 0, enemy: 0 },
    ammoUsed: { player: 0, enemy: 0 },
    volleyShots: { player: 0, enemy: 0 },
    chargeAttempts: { player: 0, enemy: 0 },
    chargeImpacts: { player: 0, enemy: 0 },
    chargeDamage: { player: 0, enemy: 0 },
    chargeBlocked: { player: 0, enemy: 0 },
    assessment: { player: null, enemy: null },
    formationSamples: { player: [], enemy: [] },
    pendingDecisions: { player: null, enemy: null }
  };
  if (collectDiagnostics) initializeBattleTelemetry(state);
  for (const side of ["player", "enemy"]) {
    state.manualControl[side] = new Set(manualControlLocks?.[side] || []);
  }
  for (const unit of state.units) initializeChargeState(unit);
  for (const command of playerCommands) applyCommand(state, "player", command);
  for (const command of enemyCommands) applyCommand(state, "enemy", command);
  const initial = {
    player: typeCounts(playerRoster),
    enemy: typeCounts(enemyRoster)
  };
  return { state, initial };
}

function timeoutPromise(promise, timeoutMs, side) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(`${side} Agent decision timed out after ${timeoutMs} ms`);
        error.code = "DECISION_TIMEOUT";
        reject(error);
      }, timeoutMs);
    })
  ]).finally(() => clearTimeout(timer));
}

function startAsyncDecision(state, side) {
  if (state.pendingDecisions[side]) return;
  const strategy = state.strategies?.[side];
  if (!strategy) return;
  const metadata = state.agentMetadata?.[side] || {
    agentId: `${side}-strategy`,
    name: strategy.meta?.name || "Strategy",
    version: strategy.meta?.version || "1",
    strategy: strategy.meta?.id || "custom",
    status: "experiment",
    bound: true
  };
  const decisionNumber = state.decisions[side] + 1;
  const { snapshot, protocolVersion } = createStrategySnapshot(
    state,
    side,
    strategy,
    metadata
  );
  const pending = {
    decisionNumber,
    startedAt: state.time,
    protocolVersion,
    settled: null
  };
  state.pendingDecisions[side] = pending;
  const decisionPromise = Promise.resolve().then(() =>
    strategy.decide(snapshot, {
      memory: state.strategyMemory[side],
      side,
      decisionNumber
    })
  );
  timeoutPromise(
    decisionPromise,
    AGENT_DEFAULTS.decisionTimeoutMs,
    side
  ).then((decision) => {
    pending.settled = { decision };
  }).catch((error) => {
    pending.settled = { error };
  });
}

function applySettledAsyncDecisions(state) {
  for (const side of ["player", "enemy"]) {
    const pending = state.pendingDecisions[side];
    if (!pending?.settled) continue;
    state.pendingDecisions[side] = null;
    const { decision, error } = pending.settled;
    if (error) {
      state.strategyErrors[side].push({
        time: state.time,
        code: error.code || "DECISION_ERROR",
        message: error.message
      });
      continue;
    }
    if (!decision || !Array.isArray(decision.commands)) {
      state.strategyErrors[side].push({
        time: state.time,
        code: "INVALID_DECISION_RESULT",
        message: "strategy.decide must return { commands: [] } or a Promise of it"
      });
      continue;
    }
    state.strategyMemory[side] = decision.memory || state.strategyMemory[side];
    const metadata = state.agentMetadata?.[side] || {
      agentId: `${side}-strategy`
    };
    const commands = decision.commands.map((command, index) => ({
      ...command,
      side,
      clientOrderId:
        command.clientOrderId ||
        `${metadata.agentId}-${state.seed}-async-${pending.decisionNumber}-${index}`
    }));
    const strategy = state.strategies?.[side];
    const current = createStrategySnapshot(
      state,
      side,
      strategy,
      metadata
    );
    const validation = validateStrategyBatch(current.snapshot, side, current.protocolVersion, {
      protocolVersion: current.protocolVersion,
      battleId: state.battleId,
      batchId: `${metadata.agentId}-${state.seed}-async-${pending.decisionNumber}`,
      commands
    });
    applyValidatedStrategyCommands(
      state,
      side,
      validation.accepted,
      metadata
    );
    state.rejectedCommands[side] += validation.rejected.length;
    for (const rejection of validation.rejected) {
      state.rejectionLog.push({
        time: state.time,
        side,
        agentId: metadata.agentId,
        code: rejection.code,
        message: rejection.message,
        order: rejection.order || null
      });
      if (state.rejectionLog.length > 2000) state.rejectionLog.shift();
    }
    state.decisions[side] += 1;
  }
}

export async function runBattleAsync({
  seed = 1,
  playerRoster,
  enemyRoster,
  playerFormation = "line",
  enemyFormation = "line",
  maxDuration = 120,
  fixedStep = 1 / 30,
  cpu = true,
  playerCommands = [],
  enemyCommands = [],
  startingDistance = 52,
  strategies = null,
  agentMetadata = null,
  decisionIntervalMs = AGENT_DEFAULTS.decisionIntervalMs,
  realTime = true,
  manualControlLocks = null,
  collectDiagnostics = false
} = {}) {
  const { state, initial } = createAsyncBattleState({
    seed,
    playerRoster,
    enemyRoster,
    playerFormation,
    enemyFormation,
    fixedStep,
    maxDuration,
    cpu,
    playerCommands,
    enemyCommands,
    startingDistance,
    strategies,
    agentMetadata,
    decisionIntervalMs,
    manualControlLocks,
    collectDiagnostics
  });
  let steps = 0;
  while (state.time < maxDuration && steps < 100000) {
    steps += 1;
    const active = state.units.filter((unit) => !unit.dead);
    if (!active.some((unit) => unit.side === "player") ||
      !active.some((unit) => unit.side === "enemy")) break;
    const playerCommander = state.units.find((unit) =>
      unit.side === "player" && unit.type === "commander"
    );
    const enemyCommander = state.units.find((unit) =>
      unit.side === "enemy" && unit.type === "commander"
    );
    if (playerCommander?.dead || enemyCommander?.dead) break;

    state.aiTimer += fixedStep;
    if (state.aiTimer >= state.decisionInterval) {
      state.aiTimer = 0;
      for (const side of ["player", "enemy"]) {
        if (state.strategies?.[side]) startAsyncDecision(state, side);
      }
      if (cpu) {
        for (const side of ["player", "enemy"]) {
          if (state.strategies?.[side]) continue;
          const quality = calculateFormationQuality(
            state.units.filter((unit) =>
              unit.side === side && unit.type !== "commander" && !unit.dead
            )
          );
          const plan = planCpuTactics({
            units: state.units,
            side,
            elapsed: state.time,
            formationQuality: quality
          });
          state.assessment[side] = plan.assessment;
          for (const command of plan.commands) applyCommand(state, side, command);
        }
      }
    }
    await Promise.resolve();
    applySettledAsyncDecisions(state);

    const hash = new SpatialHash(2.4).rebuild(active);
    updateRangedRangeDiagnostics(state, hash, fixedStep);
    for (const unit of active) {
      if (unit.dead) continue;
      refreshUnitTarget(state, unit, hash);
      updateUnit(state, unit, unit.target, hash, fixedStep);
    }
    updateMovementDiagnostics(state, fixedStep, (unit) => effectiveFor(state, unit));
    observeDecisionTrace(state.decisionTrace, state);
    updateProjectiles(state, fixedStep, hash);
    const collision = computeCollisionCorrections(active);
    applyCollisionCorrections(active, collision, 0.12);
    recordMovementCollision(state, collision);
    observeMovementTrace(state);
    observeSynergyOpportunities(state);
    cleanupAgentSquads(state.agentSquads, state.units);
    state.time += fixedStep;
    state.tick += 1;
    if (steps % 30 === 0) {
      for (const side of ["player", "enemy"]) {
        state.formationSamples[side].push(
          calculateFormationQuality(
            state.units.filter((unit) =>
              unit.side === side && unit.type !== "commander" && !unit.dead
            )
          )
        );
      }
    }
    if (realTime && strategies) {
      await new Promise((resolveStep) =>
        setTimeout(resolveStep, fixedStep * 1000)
      );
    }
  }
  return summarizeBattleState(state, initial, {
    simulationMode: "async-real-time",
    strategyErrors: state.strategyErrors,
    steps
  });
}

function summarizeBattleState(state, initial, extra = {}) {
  const survivors = {
    player: state.units.filter((unit) =>
      unit.side === "player" && unit.type !== "commander" && !unit.dead
    ).length,
    enemy: state.units.filter((unit) =>
      unit.side === "enemy" && unit.type !== "commander" && !unit.dead
    ).length
  };
  const hp = {
    player: state.units
      .filter((unit) => unit.side === "player" && unit.type !== "commander" && !unit.dead)
      .reduce((sum, unit) => sum + unit.hp, 0),
    enemy: state.units
      .filter((unit) => unit.side === "enemy" && unit.type !== "commander" && !unit.dead)
      .reduce((sum, unit) => sum + unit.hp, 0)
  };
  const commanders = Object.fromEntries(["player", "enemy"].map((side) => {
    const commander = state.units.find((unit) =>
      unit.side === side && unit.type === "commander"
    );
    return [
      side,
      commander
        ? {
            id: commander.id,
            x: Number(commander.pos.x.toFixed(2)),
            z: Number(commander.pos.z.toFixed(2)),
            hp: Math.max(0, Number(commander.hp.toFixed(1))),
            maxHp: commander.maxHp,
            dead: commander.dead
          }
        : null
    ];
  }));
  let outcome = "draw";
  if (commanders.player?.dead && !commanders.enemy?.dead) outcome = "enemy";
  else if (commanders.enemy?.dead && !commanders.player?.dead) outcome = "player";
  else if (commanders.player?.dead && commanders.enemy?.dead) outcome = "draw";
  else if (survivors.player > 0 && survivors.enemy === 0) outcome = "player";
  else if (survivors.enemy > 0 && survivors.player === 0) outcome = "enemy";
  else if (hp.player > hp.enemy + 1) outcome = "player";
  else if (hp.enemy > hp.player + 1) outcome = "enemy";
  const termination = terminationInfo(state, extra.steps || null);
  let outcomeBasis = "remaining_hp";
  if (outcome === "draw") outcomeBasis = "draw";
  else if (
    termination.terminationReason === "commander_eliminated"
  ) outcomeBasis = "commander";
  else if (termination.terminationReason === "army_eliminated") {
    outcomeBasis = "elimination";
  }
  const finalizedDecisionTrace = finalizeDecisionTrace(
    state.decisionTrace,
    state,
    {
      outcome,
      outcomeBasis,
      terminationReason: termination.terminationReason,
      duration: Number(state.time.toFixed(2))
    }
  );
  const finalizedMovementTrace = finalizeMovementTrace(
    state.movementTrace,
    state,
    {
      outcome,
      outcomeBasis,
      terminationReason: termination.terminationReason,
      duration: Number(state.time.toFixed(2))
    }
  );
  const finalizedSynergyTrace = finalizeSynergyTrace(
    state.synergyTrace,
    state,
    {
      outcome,
      outcomeBasis,
      terminationReason: termination.terminationReason,
      duration: Number(state.time.toFixed(2))
    }
  );
  const finalizedReplayTrace = finalizeReplaySnapshotTrace(
    state.replaySnapshotTrace,
    state
  );
  const averageQuality = Object.fromEntries(["player", "enemy"].map((side) => {
    const samples = state.formationSamples[side];
    return [
      side,
      samples.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 1
    ];
  }));
  const survivorsByType = Object.fromEntries(["player", "enemy"].map((side) => [
    side,
    Object.fromEntries(TYPE_ORDER.map((type) => [
      type,
      state.units.filter((unit) =>
        unit.side === side && unit.type === type && !unit.dead
      ).length
    ]))
  ]));
  const lossesByType = Object.fromEntries(["player", "enemy"].map((side) => [
    side,
    Object.fromEntries(TYPE_ORDER.map((type) => [
      type,
      initial[side][type] - survivorsByType[side][type]
    ]))
  ]));
  const squadSummary = Object.fromEntries(["player", "enemy"].map((side) => [
    side,
    Object.fromEntries(
      Object.entries(state.agentSquads?.[side] || {}).map(([agentId, squads]) => [
        agentId,
        {
          count: Object.keys(squads).length,
          memberCount: Object.values(squads)
            .reduce((sum, squad) => sum + squad.unitIds.length, 0),
          squads: Object.values(squads).map((squad) => ({
            squadId: squad.squadId,
            name: squad.name,
            unitIds: [...squad.unitIds]
          }))
        }
      ])
    )
  ]));
  const squadCommandTypes = new Set([
    "squad_create",
    "squad_update",
    "squad_delete",
    "squad_order"
  ]);
  const diagnostics = finalizeBattleDiagnostics(state);
  return {
    seed: state.seed,
    duration: Number(state.time.toFixed(2)),
    actualSteps: Number.isFinite(extra.steps) ? extra.steps : state.tick,
    terminationReason: termination.terminationReason,
    outcomeBasis,
    ...(finalizedDecisionTrace
      ? { decisionTrace: finalizedDecisionTrace }
      : {}),
    ...(finalizedMovementTrace
      ? { movementTrace: finalizedMovementTrace }
      : {}),
    ...(finalizedSynergyTrace
      ? { synergyTrace: finalizedSynergyTrace }
      : {}),
    ...(finalizedReplayTrace
      ? { replaySnapshotTrace: finalizedReplayTrace }
      : {}),
    survivors,
    commanders,
    losses: { ...state.casualties },
    initial,
    survivorsByType,
    lossesByType,
    ammoUsed: { ...state.ammoUsed },
    volleyShots: { ...state.volleyShots },
    charge: {
      attempts: { ...state.chargeAttempts },
      effectiveImpacts: { ...state.chargeImpacts },
      blocked: { ...state.chargeBlocked },
      damage: {
        player: Number(state.chargeDamage.player.toFixed(2)),
        enemy: Number(state.chargeDamage.enemy.toFixed(2))
      }
    },
    formationQuality: {
      average: averageQuality,
      final: {
        player: calculateFormationQuality(
          state.units.filter((unit) =>
            unit.side === "player" &&
            unit.type !== "commander" &&
            !unit.dead
          )
        ),
        enemy: calculateFormationQuality(
          state.units.filter((unit) =>
            unit.side === "enemy" &&
            unit.type !== "commander" &&
            !unit.dead
          )
        )
      }
    },
    agents: {
      player: state.strategies?.player
        ? {
            ...(state.agentMetadata?.player || {}),
            meta: state.strategies.player.meta || null,
            decisions: state.decisions.player,
            rejectedCommands: state.rejectedCommands.player,
            errors: state.strategyErrors?.player || []
          }
        : null,
      enemy: state.strategies?.enemy
        ? {
            ...(state.agentMetadata?.enemy || {}),
            meta: state.strategies.enemy.meta || null,
            decisions: state.decisions.enemy,
            rejectedCommands: state.rejectedCommands.enemy,
            errors: state.strategyErrors?.enemy || []
          }
        : null
    },
    commandLog: state.commandLog,
    finalUnits: state.units.map((unit) => {
      const order = unit.type === "commander"
        ? state.commanderOrders?.[unit.side] || effectiveFor(state, unit)
        : effectiveFor(state, unit);
      return {
        id: unit.id,
        side: unit.side,
        type: unit.type,
        x: Number(unit.pos.x.toFixed(2)),
        z: Number(unit.pos.z.toFixed(2)),
        hp: Math.max(0, Number(unit.hp.toFixed(1))),
        dead: unit.dead,
        formation: unit.formation,
        formationTarget: {
          x: Number(unit.formationTarget.x.toFixed(2)),
          z: Number(unit.formationTarget.z.toFixed(2))
        },
        currentOrder: order
          ? {
              action: order.action,
              version: order.version,
              source: order.source || null,
              agentId: order.agentId || null,
              target: order.target || null
            }
          : null
      };
    }),
    squadSummary,
    unitOrderCommandCount: state.commandLog.filter((command) =>
      command.type === "unit_order" || command.type === "squad_order"
    ).length,
    commanderCommandCount: state.commandLog.filter((command) =>
      command.type === "commander_order"
    ).length,
    squadCommandCount: state.commandLog.filter((command) =>
      squadCommandTypes.has(command.type)
    ).length,
    rejectedCommandLog: state.rejectionLog,
    decisionIntervalMs: state.decisionIntervalMs,
    outcome,
    ...(diagnostics ? { diagnostics } : {}),
    ...extra
  };
}

function terminationInfo(state, steps = null, maxDuration = state.maxDuration) {
  const playerAlive = state.units.some((unit) =>
    unit.side === "player" && !unit.dead
  );
  const enemyAlive = state.units.some((unit) =>
    unit.side === "enemy" && !unit.dead
  );
  const playerCommander = state.units.find((unit) =>
    unit.side === "player" && unit.type === "commander"
  );
  const enemyCommander = state.units.find((unit) =>
    unit.side === "enemy" && unit.type === "commander"
  );
  if (!playerAlive || !enemyAlive) {
    return { terminationReason: "army_eliminated" };
  }
  if (playerCommander?.dead || enemyCommander?.dead) {
    return { terminationReason: "commander_eliminated" };
  }
  if (steps !== null && steps >= 100000) {
    return { terminationReason: "step_limit" };
  }
  if (state.time >= maxDuration) {
    return { terminationReason: "time_limit" };
  }
  return { terminationReason: "time_limit" };
}

export function runBattle({
  battleId = null,
  seed = 1,
  playerRoster,
  enemyRoster,
  playerFormation = "line",
  enemyFormation = "line",
  maxDuration = 120,
  fixedStep = 1 / 30,
  cpu = true,
  playerCommands = [],
  enemyCommands = [],
  startingDistance = 52,
  strategies = null,
  agentMetadata = null,
  decisionIntervalMs = AGENT_DEFAULTS.decisionIntervalMs,
  collectPerf = false,
  collectDiagnostics = false,
  decisionDiagnostics = false,
  decisionTraceEventSink = null,
  movementDiagnostics = false,
  movementTraceEventSink = null,
  synergyDiagnostics = false,
  synergyTraceEventSink = null,
  replayDiagnostics = false,
  replaySnapshotIntervalSeconds = 1,
  replayTraceEventSink = null,
  minimumSteps = 0,
  trace = false,
  manualControlLocks = null
} = {}) {
  const rng = createRng(seed);
  const orderState = createOrders();
  const state = {
    seed,
    battleId: battleId || `headless-${seed}`,
    tick: 0,
    rng,
    units: [
      ...spawnArmy({
        side: "player",
        roster: playerRoster,
        formation: playerFormation,
        rng,
        startingDistance
      }),
      ...spawnArmy({
        side: "enemy",
        roster: enemyRoster,
        formation: enemyFormation,
        rng,
        startingDistance
      })
    ],
    projectiles: [],
    orders: orderState.orders,
    unitOrders: {
      player: new Map(),
      enemy: new Map()
    },
    manualControl: {
      player: new Set(),
      enemy: new Set()
    },
    agentSquads: createAgentSquadState(battleId || `headless-${seed}`),
    commanderOrders: { player: null, enemy: null },
    nextOrderVersion: orderState.version,
    time: 0,
    fixedStep,
    maxDuration,
    cpu,
    strategies,
    agentMetadata,
    decisionIntervalMs: Math.max(
      250,
      Number(decisionIntervalMs) || AGENT_DEFAULTS.decisionIntervalMs
    ),
    decisionInterval: Math.max(
      250,
      Number(decisionIntervalMs) || AGENT_DEFAULTS.decisionIntervalMs
    ) / 1000,
    strategyMemory: { player: {}, enemy: {} },
    decisions: { player: 0, enemy: 0 },
    rejectedCommands: { player: 0, enemy: 0 },
    rejectionLog: [],
    commandLog: [],
    collectPerf,
    performanceSamples: {
      step: [],
      agent: []
    },
    aiTimer: 0,
    casualties: { player: 0, enemy: 0 },
    ammoUsed: { player: 0, enemy: 0 },
    volleyShots: { player: 0, enemy: 0 },
    chargeAttempts: { player: 0, enemy: 0 },
    chargeImpacts: { player: 0, enemy: 0 },
    chargeDamage: { player: 0, enemy: 0 },
    chargeBlocked: { player: 0, enemy: 0 },
    assessment: { player: null, enemy: null },
    formationSamples: { player: [], enemy: [] }
  };
  if (collectDiagnostics) initializeBattleTelemetry(state);
  for (const side of ["player", "enemy"]) {
    state.manualControl[side] = new Set(manualControlLocks?.[side] || []);
  }
  for (const unit of state.units) initializeChargeState(unit);
  if (decisionDiagnostics) {
    const tracedSide = ["player", "enemy"].find((side) =>
      state.strategies?.[side] &&
      strategyProtocol(
        state.strategies[side],
        state.agentMetadata?.[side]
      ) === 2
    );
    if (!tracedSide) {
      throw new Error("decisionDiagnostics requires a V2 Agent");
    }
    const tracedMetadata = state.agentMetadata?.[tracedSide] || {
      agentId: `${tracedSide}-v2-agent`
    };
    state.decisionTrace = createDecisionTrace({
      matchId: state.battleId,
      agentId: tracedMetadata.agentId,
      eventSink: decisionTraceEventSink
    });
  }
  if (movementDiagnostics) {
    if (!state.decisionTrace) {
      throw new Error("movementDiagnostics requires decisionDiagnostics");
    }
    const tracedSide = ["player", "enemy"].find((side) =>
      state.agentMetadata?.[side]?.agentId === state.decisionTrace.agentId
    ) || ["player", "enemy"].find((side) =>
      strategyProtocol(
        state.strategies?.[side],
        state.agentMetadata?.[side]
      ) === 2
    );
    state.movementTrace = createMovementTrace({
      matchId: state.battleId,
      agentId: state.decisionTrace.agentId,
      controlledSide: tracedSide,
      eventSink: movementTraceEventSink
    });
  }
  if (synergyDiagnostics) {
    if (!collectDiagnostics || !state.decisionTrace || !state.movementTrace) {
      throw new Error(
        "synergyDiagnostics requires telemetry, decisionDiagnostics and movementDiagnostics"
      );
    }
    state.synergyTrace = createSynergyTrace({
      matchId: state.battleId,
      agentId: state.decisionTrace.agentId,
      controlledSide: state.movementTrace.controlledSide,
      eventSink: synergyTraceEventSink
    });
  }
  if (replayDiagnostics) {
    state.replaySnapshotTrace = createReplaySnapshotTrace({
      matchId: state.battleId,
      eventSink: replayTraceEventSink,
      snapshotIntervalSeconds: Math.max(
        0.1,
        Number(replaySnapshotIntervalSeconds) || 1
      )
    });
  }
  if (trace) {
    state.trace = [];
    state.traceUnitId = state.units.find((unit) =>
      unit.side === "player" && unit.type === "lancer"
    )?.id;
  }
  for (const command of playerCommands) applyCommand(state, "player", command);
  for (const command of enemyCommands) applyCommand(state, "enemy", command);
  if (replayDiagnostics) observeReplaySnapshots(state, { force: true });
  const initial = {
    player: typeCounts(playerRoster),
    enemy: typeCounts(enemyRoster)
  };

  let steps = 0;
  while (
    (state.time < maxDuration || steps < minimumSteps) &&
    steps < 100000
  ) {
    steps += 1;
    const stepStarted = performance.now();
    const active = state.units.filter((unit) => !unit.dead);
    const playerAlive = active.some((unit) => unit.side === "player");
    const enemyAlive = active.some((unit) => unit.side === "enemy");
    if ((!playerAlive || !enemyAlive) && steps > minimumSteps) break;
    const playerCommander = state.units.find((unit) =>
      unit.side === "player" && unit.type === "commander"
    );
    const enemyCommander = state.units.find((unit) =>
      unit.side === "enemy" && unit.type === "commander"
    );
    if ((playerCommander?.dead || enemyCommander?.dead) && steps > minimumSteps) break;
    if (cpu || strategies) updateAiOrders(state);
    const hash = new SpatialHash(2.4).rebuild(active);
    updateRangedRangeDiagnostics(state, hash, fixedStep);
    for (const unit of active) {
      if (unit.dead) continue;
      refreshUnitTarget(state, unit, hash);
      updateUnit(state, unit, unit.target, hash, fixedStep);
    }
    updateMovementDiagnostics(state, fixedStep, (unit) => effectiveFor(state, unit));
    observeDecisionTrace(state.decisionTrace, state);
    updateProjectiles(state, fixedStep, hash);
    const collision = computeCollisionCorrections(active);
    applyCollisionCorrections(active, collision, 0.12);
    recordMovementCollision(state, collision);
    observeMovementTrace(state);
    observeSynergyOpportunities(state);
    cleanupAgentSquads(state.agentSquads, state.units);
    state.time += fixedStep;
    state.tick += 1;
    if (replayDiagnostics) observeReplaySnapshots(state);
    if (collectPerf) {
      state.performanceSamples.step.push(performance.now() - stepStarted);
    }
    if (steps % 30 === 0) {
      for (const side of ["player", "enemy"]) {
        state.formationSamples[side].push(
          calculateFormationQuality(
            state.units.filter((unit) =>
              unit.side === side &&
              unit.type !== "commander" &&
              !unit.dead
            )
          )
        );
      }
    }
  }

  const survivors = {
    player: state.units.filter((unit) =>
      unit.side === "player" && unit.type !== "commander" && !unit.dead
    ).length,
    enemy: state.units.filter((unit) =>
      unit.side === "enemy" && unit.type !== "commander" && !unit.dead
    ).length
  };
  const hp = {
    player: state.units
      .filter((unit) => unit.side === "player" && unit.type !== "commander" && !unit.dead)
      .reduce((sum, unit) => sum + unit.hp, 0),
    enemy: state.units
      .filter((unit) => unit.side === "enemy" && unit.type !== "commander" && !unit.dead)
      .reduce((sum, unit) => sum + unit.hp, 0)
  };
  const commanders = Object.fromEntries(["player", "enemy"].map((side) => {
    const commander = state.units.find((unit) =>
      unit.side === side && unit.type === "commander"
    );
    return [
      side,
      commander
        ? {
            id: commander.id,
            x: Number(commander.pos.x.toFixed(2)),
            z: Number(commander.pos.z.toFixed(2)),
            hp: Math.max(0, Number(commander.hp.toFixed(1))),
            maxHp: commander.maxHp,
            dead: commander.dead
          }
        : null
    ];
  }));
  let outcome = "draw";
  if (commanders.player?.dead && !commanders.enemy?.dead) outcome = "enemy";
  else if (commanders.enemy?.dead && !commanders.player?.dead) outcome = "player";
  else if (commanders.player?.dead && commanders.enemy?.dead) outcome = "draw";
  else if (survivors.player > 0 && survivors.enemy === 0) outcome = "player";
  else if (survivors.enemy > 0 && survivors.player === 0) outcome = "enemy";
  else if (hp.player > hp.enemy + 1) outcome = "player";
  else if (hp.enemy > hp.player + 1) outcome = "enemy";
  const averageQuality = Object.fromEntries(["player", "enemy"].map((side) => {
    const samples = state.formationSamples[side];
    return [
      side,
      samples.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 1
    ];
  }));
  if (trace) {
    const tracedUnit = state.units.find((unit) => unit.id === state.traceUnitId);
    state.trace.push({
      time: Number(state.time.toFixed(2)),
      phase: tracedUnit?.chargePhase || "gone",
      dead: tracedUnit?.dead ?? true,
      hp: tracedUnit?.hp ?? 0,
      distance: tracedUnit?.target
        ? Number(Math.hypot(
            tracedUnit.target.pos.x - tracedUnit.pos.x,
            tracedUnit.target.pos.z - tracedUnit.pos.z
          ).toFixed(2))
        : null,
      speed: Number((tracedUnit?.speedCurrent || 0).toFixed(2)),
      chargeDistance: Number((tracedUnit?.chargeDistance || 0).toFixed(2)),
      x: Number((tracedUnit?.pos.x || 0).toFixed(2)),
      z: Number((tracedUnit?.pos.z || 0).toFixed(2))
    });
  }
  const survivorsByType = Object.fromEntries(["player", "enemy"].map((side) => [
    side,
    Object.fromEntries(TYPE_ORDER.map((type) => [
      type,
      state.units.filter((unit) =>
        unit.side === side && unit.type === type && !unit.dead
      ).length
    ]))
  ]));
  const lossesByType = Object.fromEntries(["player", "enemy"].map((side) => [
    side,
    Object.fromEntries(TYPE_ORDER.map((type) => [
      type,
      initial[side][type] - survivorsByType[side][type]
    ]))
  ]));
  const squadSummary = Object.fromEntries(["player", "enemy"].map((side) => [
    side,
    Object.fromEntries(
      Object.entries(state.agentSquads?.[side] || {}).map(([agentId, squads]) => [
        agentId,
        {
          count: Object.keys(squads).length,
          memberCount: Object.values(squads)
            .reduce((sum, squad) => sum + squad.unitIds.length, 0),
          squads: Object.values(squads).map((squad) => ({
            squadId: squad.squadId,
            name: squad.name,
            unitIds: [...squad.unitIds]
          }))
        }
      ])
    )
  ]));
  const termination = terminationInfo(state, steps, maxDuration);
  let outcomeBasis = "remaining_hp";
  if (outcome === "draw") outcomeBasis = "draw";
  else if (termination.terminationReason === "commander_eliminated") {
    outcomeBasis = "commander";
  } else if (termination.terminationReason === "army_eliminated") {
    outcomeBasis = "elimination";
  }
  const finalizedDecisionTrace = finalizeDecisionTrace(
    state.decisionTrace,
    state,
    {
      outcome,
      outcomeBasis,
      terminationReason: termination.terminationReason,
      duration: Number(state.time.toFixed(2))
    }
  );
  const finalizedMovementTrace = finalizeMovementTrace(
    state.movementTrace,
    state,
    {
      outcome,
      outcomeBasis,
      terminationReason: termination.terminationReason,
      duration: Number(state.time.toFixed(2))
    }
  );
  const finalizedSynergyTrace = finalizeSynergyTrace(
    state.synergyTrace,
    state,
    {
      outcome,
      outcomeBasis,
      terminationReason: termination.terminationReason,
      duration: Number(state.time.toFixed(2))
    }
  );
  const finalizedReplayTrace = finalizeReplaySnapshotTrace(
    state.replaySnapshotTrace,
    state
  );
  const diagnostics = finalizeBattleDiagnostics(state);

  return {
    seed,
    duration: Number(state.time.toFixed(2)),
    actualSteps: steps,
    terminationReason: termination.terminationReason,
    outcomeBasis,
    ...(finalizedDecisionTrace
      ? { decisionTrace: finalizedDecisionTrace }
      : {}),
    ...(finalizedMovementTrace
      ? { movementTrace: finalizedMovementTrace }
      : {}),
    ...(finalizedSynergyTrace
      ? { synergyTrace: finalizedSynergyTrace }
      : {}),
    ...(finalizedReplayTrace
      ? { replaySnapshotTrace: finalizedReplayTrace }
      : {}),
    survivors,
    commanders,
    losses: { ...state.casualties },
    initial,
    survivorsByType,
    lossesByType,
    ammoUsed: { ...state.ammoUsed },
    volleyShots: { ...state.volleyShots },
    charge: {
      attempts: { ...state.chargeAttempts },
      effectiveImpacts: { ...state.chargeImpacts },
      blocked: { ...state.chargeBlocked },
      damage: {
        player: Number(state.chargeDamage.player.toFixed(2)),
        enemy: Number(state.chargeDamage.enemy.toFixed(2))
      }
    },
    formationQuality: {
      average: averageQuality,
      final: {
        player: calculateFormationQuality(
          state.units.filter((unit) =>
            unit.side === "player" &&
            unit.type !== "commander" &&
            !unit.dead
          )
        ),
        enemy: calculateFormationQuality(
          state.units.filter((unit) =>
            unit.side === "enemy" &&
            unit.type !== "commander" &&
            !unit.dead
          )
        )
      }
    },
    agents: {
      player: strategies?.player
        ? {
            ...(agentMetadata?.player || {}),
            meta: strategies.player.meta || null,
            decisions: state.decisions.player,
            rejectedCommands: state.rejectedCommands.player
          }
        : null,
      enemy: strategies?.enemy
        ? {
            ...(agentMetadata?.enemy || {}),
            meta: strategies.enemy.meta || null,
            decisions: state.decisions.enemy,
            rejectedCommands: state.rejectedCommands.enemy
          }
        : null
    },
    commandLog: state.commandLog,
    finalUnits: state.units.map((unit) => {
      const order = unit.type === "commander"
        ? state.commanderOrders?.[unit.side] || effectiveFor(state, unit)
        : effectiveFor(state, unit);
      return {
        id: unit.id,
        side: unit.side,
        type: unit.type,
        x: Number(unit.pos.x.toFixed(2)),
        z: Number(unit.pos.z.toFixed(2)),
        hp: Math.max(0, Number(unit.hp.toFixed(1))),
        dead: unit.dead,
        formation: unit.formation,
        formationTarget: {
          x: Number(unit.formationTarget.x.toFixed(2)),
          z: Number(unit.formationTarget.z.toFixed(2))
        },
        currentOrder: order
          ? {
              action: order.action,
              version: order.version,
              source: order.source || null,
              agentId: order.agentId || null,
              target: order.target || null
            }
          : null
      };
    }),
    squadSummary,
    unitOrderCommandCount: state.commandLog.filter((command) =>
      command.type === "unit_order" || command.type === "squad_order"
    ).length,
    commanderCommandCount: state.commandLog.filter((command) =>
      command.type === "commander_order"
    ).length,
    squadCommandCount: state.commandLog.filter((command) =>
      ["squad_create", "squad_update", "squad_delete", "squad_order"]
        .includes(command.type)
    ).length,
    rejectedCommandLog: state.rejectionLog,
    decisionIntervalMs: state.decisionIntervalMs,
    simulationMode: "sync-fast",
    ...(diagnostics ? { diagnostics } : {}),
    performance: collectPerf
      ? {
          simulation: summarizeSamples(state.performanceSamples.step),
          agent: summarizeSamples(state.performanceSamples.agent)
        }
      : null,
    ...(trace ? { trace: state.trace } : {}),
    outcome
  };
}

export const SCENARIOS = [
  {
    id: "spear-vs-sword",
    name: "100 长枪兵 vs 100 刀盾兵",
    playerRoster: { spear: 100 },
    enemyRoster: { sword: 100 },
    maxDuration: 110
  },
  {
    id: "lancer-vs-spear",
    name: "50 枪骑兵冲击 100 长枪兵",
    playerRoster: { lancer: 50 },
    enemyRoster: { spear: 100 },
    playerFormation: "wedge",
    startingDistance: 36,
    maxDuration: 90
  },
  {
    id: "lancer-vs-archer",
    name: "50 枪骑兵冲击 100 弓兵",
    playerRoster: { lancer: 50 },
    enemyRoster: { archer: 100 },
    playerFormation: "wedge",
    startingDistance: 30,
    maxDuration: 90
  },
  {
    id: "archer-vs-sword",
    name: "100 弓兵 vs 100 刀盾兵",
    playerRoster: { archer: 100 },
    enemyRoster: { sword: 100 },
    maxDuration: 110
  },
  {
    id: "horsearcher-vs-lancer",
    name: "50 弓骑兵 vs 50 枪骑兵",
    playerRoster: { horsearcher: 50 },
    enemyRoster: { lancer: 50 },
    playerFormation: "loose",
    enemyFormation: "wedge",
    startingDistance: 44,
    maxDuration: 90
  },
  {
    id: "mixed-armies",
    name: "50 对 50 五兵种混编",
    playerRoster: { spear: 15, sword: 10, archer: 11, lancer: 8, horsearcher: 6 },
    enemyRoster: { spear: 14, sword: 11, archer: 10, lancer: 9, horsearcher: 6 },
    maxDuration: 110
  },
  {
    id: "different-formations",
    name: "不同阵型混编对战",
    playerRoster: { spear: 15, sword: 10, archer: 11, lancer: 8, horsearcher: 6 },
    enemyRoster: { spear: 15, sword: 10, archer: 11, lancer: 8, horsearcher: 6 },
    playerFormation: "line",
    enemyFormation: "wedge",
    maxDuration: 110
  },
  {
    id: "different-orders",
    name: "不同军令混编对战",
    playerRoster: { spear: 15, sword: 10, archer: 11, lancer: 8, horsearcher: 6 },
    enemyRoster: { spear: 15, sword: 10, archer: 11, lancer: 8, horsearcher: 6 },
    playerFormation: "square",
    enemyFormation: "loose",
    cpu: false,
    playerCommands: [
      { type: "order", group: "infantry", action: "charge" },
      {
        type: "order",
        group: "archer",
        action: "volley",
        target: { priority: "archer" }
      }
    ],
    enemyCommands: [
      { type: "order", group: "infantry", action: "hold" },
      { type: "order", group: "archer", action: "ceasefire" }
    ],
    maxDuration: 110
  }
];

export function runPerformanceBenchmark(count, steps = 90) {
  const roster = buildBalancedRoster(count / 2);
  const started = performance.now();
  const result = runBattle({
    seed: 9000 + count,
    playerRoster: roster,
    enemyRoster: roster,
    playerFormation: "line",
    enemyFormation: "square",
    maxDuration: steps / 30,
    cpu: true
  });
  const elapsed = performance.now() - started;
  return {
    totalUnits: count,
    simulatedSteps: steps,
    durationMs: Number(elapsed.toFixed(1)),
    millisecondsPerStep: Number((elapsed / steps).toFixed(3)),
    survivors: result.survivors,
    losses: result.losses
  };
}
