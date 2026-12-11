import {
  makeFormationOffsets,
  unitCollisionRadius
} from "./battle-core.js";

const TYPE_RANK = {
  spear: 0,
  sword: 1,
  archer: 2,
  lancer: 3,
  horsearcher: 4
};

export class SpatialHash {
  constructor(cellSize = 2.4) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.unitCount = 0;
    this.lastQueryCandidates = 0;
  }

  key(x, z) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  rebuild(units) {
    this.cells.clear();
    this.unitCount = 0;
    this.lastQueryCandidates = 0;
    for (const unit of units) {
      if (!unit || unit.dead) continue;
      const key = this.key(unit.pos.x, unit.pos.z);
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = [];
        this.cells.set(key, bucket);
      }
      bucket.push(unit);
      this.unitCount += 1;
    }
    return this;
  }

  queryCircle(x, z, radius) {
    const minX = Math.floor((x - radius) / this.cellSize);
    const maxX = Math.floor((x + radius) / this.cellSize);
    const minZ = Math.floor((z - radius) / this.cellSize);
    const maxZ = Math.floor((z + radius) / this.cellSize);
    const found = [];
    const seen = new Set();
    for (let cellX = minX; cellX <= maxX; cellX += 1) {
      for (let cellZ = minZ; cellZ <= maxZ; cellZ += 1) {
        const bucket = this.cells.get(`${cellX},${cellZ}`);
        if (!bucket) continue;
        for (const unit of bucket) {
          if (seen.has(unit.id)) continue;
          seen.add(unit.id);
          this.lastQueryCandidates += 1;
          const dx = unit.pos.x - x;
          const dz = unit.pos.z - z;
          if (dx * dx + dz * dz <= radius * radius) found.push(unit);
        }
      }
    }
    return found;
  }

  nearest(x, z, maxDistance, predicate = () => true) {
    const centerX = Math.floor(x / this.cellSize);
    const centerZ = Math.floor(z / this.cellSize);
    const maxRing = Math.ceil(maxDistance / this.cellSize);
    let best = null;
    let bestDistance = maxDistance;
    for (let ring = 0; ring <= maxRing; ring += 1) {
      const minX = centerX - ring;
      const maxX = centerX + ring;
      const minZ = centerZ - ring;
      const maxZ = centerZ + ring;
      const cells = [];
      if (ring === 0) {
        cells.push([centerX, centerZ]);
      } else {
        for (let cellX = minX; cellX <= maxX; cellX += 1) {
          cells.push([cellX, minZ], [cellX, maxZ]);
        }
        for (let cellZ = minZ + 1; cellZ < maxZ; cellZ += 1) {
          cells.push([minX, cellZ], [maxX, cellZ]);
        }
      }
      for (const [cellX, cellZ] of cells) {
          const bucket = this.cells.get(`${cellX},${cellZ}`);
          if (!bucket) continue;
          for (const unit of bucket) {
            if (!predicate(unit)) continue;
            const distance = Math.hypot(unit.pos.x - x, unit.pos.z - z);
            if (distance < bestDistance) {
              best = unit;
              bestDistance = distance;
            }
          }
      }
      if (best && ring * this.cellSize > bestDistance) break;
    }
    return best
      ? { unit: best, distance: bestDistance }
      : { unit: null, distance: Infinity };
  }
}

export function computeCollisionCorrections(units, {
  cellSize = 2.4,
  friendSpacing = 1.05,
  enemySpacing = 0.96
} = {}) {
  const hash = new SpatialHash(cellSize).rebuild(units);
  const corrections = new Map();
  const contacts = new Map();
  let pairChecks = 0;
  let friendContacts = 0;
  let enemyContacts = 0;

  for (const unit of units) {
    if (unit.dead) continue;
    const unitRadius = unitCollisionRadius(unit);
    const neighbors = hash.queryCircle(unit.pos.x, unit.pos.z, 1.8);
    for (const other of neighbors) {
      if (other.id <= unit.id || other.dead) continue;
      pairChecks += 1;
      const dx = other.pos.x - unit.pos.x;
      const dz = other.pos.z - unit.pos.z;
      let distance = Math.hypot(dx, dz);
      const sameSide = unit.side === other.side;
      const required = (unitRadius + unitCollisionRadius(other)) *
        (sameSide ? friendSpacing : enemySpacing);
      if (distance >= required) continue;

      let nx;
      let nz;
      if (distance > 0.0001) {
        nx = dx / distance;
        nz = dz / distance;
      } else {
        const angle = ((unit.id * 37 + other.id * 71) % 360) * Math.PI / 180;
        nx = Math.cos(angle);
        nz = Math.sin(angle);
        distance = 0;
      }
      const overlap = required - distance;
      const push = overlap * 0.54;
      const unitCorrection = corrections.get(unit.id) || { dx: 0, dz: 0 };
      const otherCorrection = corrections.get(other.id) || { dx: 0, dz: 0 };
      unitCorrection.dx -= nx * push;
      unitCorrection.dz -= nz * push;
      otherCorrection.dx += nx * push;
      otherCorrection.dz += nz * push;
      corrections.set(unit.id, unitCorrection);
      corrections.set(other.id, otherCorrection);

      const unitContacts = contacts.get(unit.id) || { friend: 0, enemy: 0 };
      const otherContacts = contacts.get(other.id) || { friend: 0, enemy: 0 };
      if (sameSide) {
        unitContacts.friend += 1;
        otherContacts.friend += 1;
        friendContacts += 1;
      } else {
        unitContacts.enemy += 1;
        otherContacts.enemy += 1;
        enemyContacts += 1;
      }
      contacts.set(unit.id, unitContacts);
      contacts.set(other.id, otherContacts);
    }
  }

  return {
    corrections,
    contacts,
    metrics: {
      pairChecks,
      friendContacts,
      enemyContacts,
      occupiedCells: hash.cells.size,
      queryCandidates: hash.lastQueryCandidates
    }
  };
}

export function applyCollisionCorrections(units, result, maxDisplacement = 0.16) {
  for (const unit of units) {
    if (unit.dead) continue;
    const correction = result.corrections.get(unit.id);
    if (!correction) continue;
    const magnitude = Math.hypot(correction.dx, correction.dz);
    if (magnitude < 0.0001) continue;
    const scale = Math.min(1, maxDisplacement / magnitude);
    unit.pos.x += correction.dx * scale;
    unit.pos.z += correction.dz * scale;
    unit.pos.x = Math.max(-87, Math.min(87, unit.pos.x));
    unit.pos.z = Math.max(-87, Math.min(87, unit.pos.z));
  }
}

export function formationHomesAtCenter(units, center, formation, facingSign = 1) {
  const ordered = [...units].sort((a, b) => {
    const typeDifference = (TYPE_RANK[a.type] ?? 99) - (TYPE_RANK[b.type] ?? 99);
    if (typeDifference !== 0) return typeDifference;
    const slotDifference = (a.slot ?? 0) - (b.slot ?? 0);
    if (slotDifference !== 0) return slotDifference;
    return String(a.id).localeCompare(String(b.id), "en", { numeric: true });
  });
  const offsets = makeFormationOffsets(ordered.length, formation);
  return ordered.map((unit, index) => ({
    unit,
    x: center.x + offsets[index].x,
    z: center.z + offsets[index].z * facingSign,
    formation
  }));
}

export function reanchorFormation(units, center, formation, facingSign = 1) {
  const homes = formationHomesAtCenter(units, center, formation, facingSign);
  for (const home of homes) {
    if (!home.unit.formationTarget) home.unit.formationTarget = { x: 0, z: 0 };
    if (!home.unit.home) home.unit.home = { x: 0, z: 0 };
    home.unit.formation = formation;
    home.unit.home.x = home.x;
    home.unit.home.z = home.z;
    home.unit.formationTarget.x = home.x;
    home.unit.formationTarget.z = home.z;
    home.unit.formationOffset = {
      x: home.x - center.x,
      z: home.z - center.z
    };
  }
  return homes;
}

export function calculateFormationQuality(units) {
  const active = units.filter((unit) => !unit.dead && unit.formationTarget);
  if (active.length === 0) return 1;
  let total = 0;
  for (const unit of active) {
    total += Math.hypot(
      unit.pos.x - unit.formationTarget.x,
      unit.pos.z - unit.formationTarget.z
    );
  }
  const average = total / active.length;
  return Math.max(0, Math.min(1, 1 - average / 12));
}

export const WEAPON_RULES = Object.freeze({
  spear: {
    reach: 4.8,
    prepare: 0.34,
    closeRange: 1.9,
    closeDamageFactor: 0.58,
    disorderThreshold: 0.62,
    disorderDamageFactor: 0.7
  },
  sword: {
    reach: 1.45,
    prepare: 0.11
  },
  archer: {
    reach: 1.35,
    prepare: 0.12
  },
  lancer: {
    mountedReach: 4.3,
    dismountedReach: 1.45,
    prepare: 0.17
  },
  horsearcher: {
    reach: 1.5,
    prepare: 0.13
  },
  commander: {
    reach: 2.2,
    prepare: 0.1
  }
});

export function weaponReach(unit) {
  if (unit.type === "lancer") {
    return unit.chargePhase === "charging" || unit.chargePhase === "impact"
      ? WEAPON_RULES.lancer.mountedReach
      : WEAPON_RULES.lancer.dismountedReach;
  }
  return WEAPON_RULES[unit.type]?.reach || unit.meleeRange || 1.4;
}

export function createPreparedAttack(unit, target, distance, {
  formationQuality = 1,
  randomValue = Math.random()
} = {}) {
  if (!unit || !target || unit.dead || target.dead) return null;
  const rules = WEAPON_RULES[unit.type] || WEAPON_RULES.commander;
  const reach = weaponReach(unit);
  if (distance > reach) return null;
  let damageFactor = 1;
  if (unit.type === "spear" && distance < rules.closeRange) {
    damageFactor *= rules.closeDamageFactor;
  }
  if (unit.type === "spear" && formationQuality < rules.disorderThreshold) {
    damageFactor *= rules.disorderDamageFactor;
  }
  if (unit.type === "spear" && target.group === "cavalry" && formationQuality > 0.55) {
    damageFactor *= 1.25;
  }
  if (unit.type === "lancer" && !["charging", "impact"].includes(unit.chargePhase)) {
    damageFactor *= 0.72;
  }
  const prepared = rules.prepare || 0.12;
  return {
    targetId: target.id,
    remaining: prepared,
    reach,
    damage: unit.damage * damageFactor,
    hitChance: Math.max(0.55, Math.min(0.98, 0.9 - prepared * 0.2 + randomValue * 0.08))
  };
}

export function resolvePreparedAttack(pending, attacker, target, distance, randomValue = Math.random()) {
  if (!pending || !attacker || !target || attacker.dead || target.dead) {
    return { hit: false, damage: 0, reason: "invalid" };
  }
  if (distance > pending.reach * 1.08) {
    return { hit: false, damage: 0, reason: "out_of_reach" };
  }
  if (randomValue > pending.hitChance) {
    return { hit: false, damage: 0, reason: "evaded" };
  }
  return { hit: true, damage: pending.damage, reason: "hit" };
}

export function initializeChargeState(unit) {
  if (!unit || unit.type !== "lancer") return;
  unit.chargePhase ??= "ready";
  unit.chargePhaseTime ??= 0;
  unit.chargeCooldown ??= 0;
  unit.chargeDistance ??= 0;
  unit.chargeImpacts ??= 0;
  unit.chargeAttempts ??= 0;
  unit.chargeTravel ??= 0;
}

export function advanceChargeState(unit, {
  orderAction = "hold",
  targetAlive = false,
  distanceToTarget = Infinity,
  speed = 0
}, dt) {
  if (!unit || unit.type !== "lancer" || unit.dead) return "unavailable";
  initializeChargeState(unit);
  unit.chargeCooldown = Math.max(0, unit.chargeCooldown - dt);
  unit.chargePhaseTime = Math.max(0, unit.chargePhaseTime - dt);
  const chargeOrdered = orderAction === "charge" || orderAction === "flank";

  if (unit.chargePhase === "recovering") {
    if (unit.chargePhaseTime <= 0) unit.chargePhase = "ready";
    return unit.chargePhase;
  }

  if (!chargeOrdered || !targetAlive) {
    if (unit.chargePhase === "charging" || unit.chargePhase === "accelerating") {
      unit.chargePhase = "recovering";
      unit.chargePhaseTime = 0.7;
    } else if (unit.chargePhase !== "impact") {
      unit.chargePhase = "ready";
    }
    return unit.chargePhase;
  }

  if (unit.chargePhase === "ready") {
    if (unit.chargeCooldown <= 0 && distanceToTarget > 7) {
      unit.chargePhase = "accelerating";
      unit.chargePhaseTime = 1.1;
      unit.chargeDistance = 0;
      unit.chargeImpacts = 0;
      unit.chargeAttempts += 1;
    }
  } else if (unit.chargePhase === "accelerating") {
    unit.chargeDistance += Math.max(0, speed) * dt;
    if (speed >= 4.35 && unit.chargeDistance >= 4 && distanceToTarget <= 18) {
      unit.chargePhase = "charging";
      unit.chargePhaseTime = 3.6;
    } else if (speed < 1.8 && unit.chargePhaseTime <= 0) {
      unit.chargePhase = "recovering";
      unit.chargePhaseTime = 0.65;
    }
  } else if (unit.chargePhase === "charging") {
    unit.chargeDistance += Math.max(0, speed) * dt;
    if (distanceToTarget <= Math.max(2.2, weaponReach(unit) * 0.88)) {
      unit.chargePhase = "impact";
      unit.chargePhaseTime = 0;
    } else if (speed < 2.8 || unit.chargePhaseTime <= 0) {
      unit.chargePhase = "recovering";
      unit.chargePhaseTime = 1.1;
    }
  }
  return unit.chargePhase;
}

export function evaluateChargeImpact(attacker, target, {
  targetFormationQuality = 1,
  targetFrontal = true,
  randomValue = Math.random()
} = {}) {
  if (!attacker || !target || attacker.type !== "lancer" || attacker.chargeImpacts > 0) {
    return { allowed: false, damage: 0, counterDamage: 0, blocked: true };
  }
  const speedFactor = Math.max(0.35, Math.min(1.2, (attacker.speedCurrent || 0) / 5.5));
  const distanceFactor = Math.max(0.35, Math.min(1.15, (attacker.chargeDistance || 0) / 12));
  const targetFactors = {
    archer: 1.65,
    horsearcher: 1.35,
    sword: 0.55,
    spear: 0.42,
    lancer: 0.62,
    commander: 0.7
  };
  const targetFactor = targetFactors[target.type] || 0.8;
  const frontFactor = targetFrontal ? 0.68 : 1.32;
  const formationFactor = target.type === "spear"
    ? 0.45 + (1 - targetFormationQuality) * 0.55
    : 0.72 + (1 - targetFormationQuality) * 0.42;
  const variance = 0.9 + randomValue * 0.2;
  const damage = attacker.chargeDamage *
    speedFactor * distanceFactor * targetFactor * frontFactor * formationFactor * variance;
  const spearRisk = target.type === "spear" && targetFrontal && targetFormationQuality > 0.45;
  const counterDamage = spearRisk
    ? attacker.chargeDamage * 0.8 * targetFormationQuality * (1 - attacker.armor)
    : 0;
  return {
    allowed: true,
    damage,
    counterDamage,
    blocked: target.type === "spear" && targetFormationQuality > 0.55,
    brokenLine: damage >= Math.max(35, target.hp * 0.55),
    factors: {
      speedFactor,
      distanceFactor,
      targetFactor,
      frontFactor,
      formationFactor
    }
  };
}

export function completeChargeImpact(unit, cooldown = 5.5) {
  if (!unit) return;
  unit.chargeImpacts = (unit.chargeImpacts || 0) + 1;
  unit.chargeCooldown = cooldown;
  unit.chargePhase = "recovering";
  unit.chargePhaseTime = 1.35;
  unit.speedCurrent = 0;
}

function priorityBonus(type, priority) {
  if (!priority || priority === "nearest") return 0;
  if (priority === type) return 100;
  if (priority === "infantry" && ["spear", "sword"].includes(type)) return 80;
  if (priority === "cavalry" && ["lancer", "horsearcher"].includes(type)) return 85;
  if (priority === "archer" && ["archer", "horsearcher"].includes(type)) return 75;
  return 0;
}

export function selectPriorityTarget(shooter, candidates, priority = "nearest", maxRange = Infinity) {
  let best = null;
  let bestScore = Infinity;
  for (const target of candidates) {
    if (!target || target.dead || target.side === shooter.side) continue;
    const distance = Math.hypot(target.pos.x - shooter.pos.x, target.pos.z - shooter.pos.z);
    if (distance > maxRange) continue;
    const score = distance - priorityBonus(target.type, priority) * 0.9;
    if (score < bestScore) {
      bestScore = score;
      best = target;
    }
  }
  return best;
}

export function volleyShotDue(unit, order, now, stagger = 0.11) {
  if (!order || order.action !== "volley") return false;
  const issuedAt = Number(order.issuedAt) || 0;
  const slot = Number(unit.slot) || 0;
  return now >= issuedAt + (slot % 8) * stagger;
}

export function shotDispersion(unit, distance, randomX = 0.5, randomZ = 0.5) {
  const moving = (unit.speedCurrent || 0) > 0.8;
  const base = 0.08 + distance * 0.004 + (moving ? 0.52 : 0);
  return {
    x: (randomX - 0.5) * base * 2,
    z: (randomZ - 0.5) * base * 2
  };
}

export function shotAngleDot(unit, target) {
  const dx = target.pos.x - unit.pos.x;
  const dz = target.pos.z - unit.pos.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.0001) return 1;
  return unit.facing.x * (dx / length) + unit.facing.z * (dz / length);
}

export function canShootAtAngle(unit, target) {
  const minimum = unit.type === "horsearcher" ? -0.2 : 0.35;
  return shotAngleDot(unit, target) >= minimum;
}

export function assessArmy(units, side) {
  const alive = units.filter((unit) => unit.side === side && !unit.dead && unit.type !== "commander");
  const enemy = units.filter((unit) => unit.side !== side && !unit.dead && unit.type !== "commander");
  const countByType = Object.fromEntries(Object.keys(TYPE_RANK).map((type) => [type, 0]));
  let hp = 0;
  let enemyHp = 0;
  for (const unit of alive) {
    countByType[unit.type] += 1;
    hp += Math.max(0, unit.hp);
  }
  for (const unit of enemy) enemyHp += Math.max(0, unit.hp);
  const centers = {};
  for (const type of Object.keys(TYPE_RANK)) {
    const group = enemy.filter((unit) => unit.type === type);
    centers[type] = group.length
      ? {
          x: group.reduce((sum, unit) => sum + unit.pos.x, 0) / group.length,
          z: group.reduce((sum, unit) => sum + unit.pos.z, 0) / group.length,
          count: group.length
        }
      : null;
  }
  return {
    side,
    own: {
      total: alive.length,
      hp,
      countByType
    },
    enemy: {
      total: enemy.length,
      hp: enemyHp,
      countByType: Object.fromEntries(Object.keys(TYPE_RANK).map((type) => [
        type,
        enemy.filter((unit) => unit.type === type).length
      ])),
      centers
    },
    hpRatio: hp / Math.max(1, hp + enemyHp)
  };
}

export function planCpuTactics({
  units,
  side,
  elapsed = 0,
  formationQuality = 1
}) {
  const assessment = assessArmy(units, side);
  if (assessment.own.total === 0 || assessment.enemy.total === 0) {
    return { assessment, commands: [] };
  }
  const commands = [];
  const enemy = assessment.enemy;
  const own = assessment.own;
  const enemyCavalry = enemy.countByType.lancer + enemy.countByType.horsearcher;
  const ownSpear = own.countByType.spear;
  const ownInfantry = own.countByType.spear + own.countByType.sword;
  const ownArchers = own.countByType.archer;
  const ownCavalry = own.countByType.lancer + own.countByType.horsearcher;
  const weakEnemyType = ["archer", "horsearcher", "sword", "spear", "lancer"]
    .filter((type) => enemy.countByType[type] > 0)
    .sort((first, second) => enemy.countByType[first] - enemy.countByType[second])[0];
  const weakTarget = enemy.centers[weakEnemyType];
  const nearestCenter = Object.values(enemy.centers)
    .filter(Boolean)
    .sort((first, second) => Math.hypot(first.x, first.z) - Math.hypot(second.x, second.z))[0];

  if (formationQuality < 0.48 && elapsed > 5) {
    commands.push({ type: "order", group: "all", action: "regroup" });
  }

  if (ownSpear > 0 && enemyCavalry > 0) {
    commands.push({ type: "formation", group: "spear", formation: "line" });
    commands.push({ type: "order", group: "spear", action: "hold" });
  } else if (ownSpear > 0) {
    commands.push({ type: "formation", group: "spear", formation: "line" });
    commands.push({ type: "order", group: "spear", action: "hold" });
  }

  if (ownArchers > 0) {
    commands.push({
      type: "order",
      group: "archer",
      action: "volley",
      target: {
        x: weakTarget?.x || nearestCenter?.x || 0,
        z: weakTarget?.z || nearestCenter?.z || 0,
        priority: enemy.countByType.archer > 0
          ? "archer"
          : enemyCavalry > 0
            ? "cavalry"
            : "infantry"
      }
    });
  }

  if (own.countByType.sword > 0) {
    const swordAction = ownInfantry > enemyCavalry || assessment.hpRatio > 0.55
      ? "charge"
      : "hold";
    commands.push({ type: "order", group: "sword", action: swordAction });
  }

  if (ownCavalry > 0 && weakTarget) {
    commands.push({
      type: "order",
      group: "cavalry",
      action: "flank",
      target: { x: weakTarget.x, z: weakTarget.z }
    });
  }

  return { assessment, commands };
}
