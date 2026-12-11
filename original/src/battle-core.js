export const COMMANDER_STATS = Object.freeze({
  name: "主帅",
  role: "commander",
  hp: 210,
  speed: 7.2,
  armor: 0.34,
  shield: 0.12,
  meleeRange: 2.2,
  damage: 42,
  chargeDamage: 76,
  attackInterval: 0.54,
  horse: true
});

export const ORDER_GROUP_ALIASES = Object.freeze({
  infantry: "infantry",
  cavalry: "cavalry",
  spear: "spear",
  sword: "sword",
  archer: "archer",
  lancer: "lancer",
  horsearcher: "horsearcher",
  all: "all"
});

export function advanceCombatTimers(unit, dt) {
  if (!unit || unit.dead) return false;
  const step = Math.max(0, Number(dt) || 0);
  unit.attackTimer = Math.max(0, (unit.attackTimer || 0) - step);
  unit.chargeCooldown = Math.max(0, (unit.chargeCooldown || 0) - step);
  return true;
}

export function calculateDamage(damage, armor, randomValue = Math.random()) {
  if (!Number.isFinite(damage) || damage <= 0) return 0;
  const safeArmor = Number.isFinite(armor) ? Math.max(0, Math.min(0.95, armor)) : 0;
  const safeRandom = Number.isFinite(randomValue) ? Math.max(0, Math.min(1, randomValue)) : 0.5;
  const randomFactor = 0.84 + safeRandom * 0.32;
  return damage * randomFactor * (1 - safeArmor);
}

export function rollCombatDamage(
  defender,
  damage,
  isCharge = false,
  blockRandom = Math.random(),
  damageRandom = Math.random()
) {
  if (!defender || defender.dead) {
    return { blocked: false, damage: 0, defeated: Boolean(defender?.dead) };
  }
  const blockChance = (defender.shield || 0) * (isCharge ? 0.45 : 0.65);
  if (blockRandom < blockChance) {
    return { blocked: true, damage: 0, defeated: false };
  }
  const applied = calculateDamage(damage, defender.armor || 0, damageRandom);
  return {
    blocked: false,
    damage: applied,
    defeated: defender.hp - applied <= 0
  };
}

export function resolveEffectiveOrder(orders, unit) {
  if (!orders || !unit) return null;
  const keys = ["all", unit.group, unit.type].filter(Boolean);
  let effective = null;
  for (const key of keys) {
    const candidate = orders[key];
    if (!candidate || typeof candidate.action !== "string") continue;
    const version = Number(candidate.version);
    if (!Number.isFinite(version)) continue;
    if (!effective || version > effective.version) {
      effective = {
        ...candidate,
        key,
        version
      };
    }
  }
  return effective;
}

export function setVersionedOrder(orders, group, action, target, version, issuedAt = 0) {
  if (!orders || !ORDER_GROUP_ALIASES[group] || !action || !Number.isFinite(version)) {
    return false;
  }
  orders[group] = {
    action,
    target: target || null,
    version,
    issuedAt
  };
  return true;
}

export function makeFormationOffsets(count, formation) {
  const safeCount = Math.max(0, Math.floor(Number(count) || 0));
  const offsets = [];
  if (safeCount === 0) return offsets;

  if (formation === "wedge") {
    let row = 0;
    let placed = 0;
    while (placed < safeCount) {
      const width = Math.min(safeCount - placed, row + 1);
      for (let column = 0; column < width; column += 1) {
        offsets.push({
          x: (column - (width - 1) / 2) * 1.75,
          z: row * 1.9
        });
      }
      placed += width;
      row += 1;
    }
    return offsets;
  }

  let columns;
  let spacingX;
  let spacingZ;
  if (formation === "square") {
    columns = Math.ceil(Math.sqrt(safeCount));
    spacingX = 1.55;
    spacingZ = 1.55;
  } else if (formation === "loose") {
    columns = Math.min(8, Math.max(3, Math.ceil(safeCount / 4)));
    spacingX = 3.1;
    spacingZ = 3.0;
  } else {
    columns = Math.min(11, Math.max(2, Math.ceil(Math.sqrt(safeCount * 2.4))));
    spacingX = 1.75;
    spacingZ = 1.9;
  }

  for (let index = 0; index < safeCount; index += 1) {
    const row = Math.floor(index / columns);
    const column = index % columns;
    offsets.push({
      x: (column - (columns - 1) / 2) * spacingX,
      z: row * spacingZ
    });
  }
  return offsets;
}

export function assignFormationHomes(units, formation, facingSign = 1) {
  if (!Array.isArray(units) || units.length === 0) return [];
  const typeRank = {
    spear: 0,
    sword: 1,
    archer: 2,
    lancer: 3,
    horsearcher: 4
  };
  const ordered = [...units].sort((a, b) => {
    const typeDifference = (typeRank[a.type] ?? 99) - (typeRank[b.type] ?? 99);
    if (typeDifference !== 0) return typeDifference;
    const slotDifference = (a.slot ?? 0) - (b.slot ?? 0);
    if (slotDifference !== 0) return slotDifference;
    return String(a.id).localeCompare(String(b.id), "en", { numeric: true });
  });
  const center = ordered.reduce((sum, unit) => {
    sum.x += unit.pos.x;
    sum.z += unit.pos.z;
    return sum;
  }, { x: 0, z: 0 });
  center.x /= ordered.length;
  center.z /= ordered.length;
  const offsets = makeFormationOffsets(ordered.length, formation);

  return ordered.map((unit, index) => ({
    unit,
    x: center.x + offsets[index].x,
    z: center.z + offsets[index].z * facingSign,
    formation
  }));
}

export function unitCollisionRadius(unit) {
  return unit?.type === "commander" || unit?.group === "cavalry" ? 0.56 : 0.4;
}

export function unitCollisionHeight(unit) {
  return unit?.type === "commander" || unit?.group === "cavalry" ? 2.45 : 1.95;
}

export function arrowPointAt(start, end, arc, t) {
  const clamped = Math.max(0, Math.min(1, t));
  return {
    x: start.x + (end.x - start.x) * clamped,
    y: start.y + (end.y - start.y) * clamped + Math.sin(clamped * Math.PI) * arc,
    z: start.z + (end.z - start.z) * clamped
  };
}

export function segmentHitsUnit(start, end, unit, radius = unitCollisionRadius(unit)) {
  if (!unit || unit.dead) return null;
  const deltaX = end.x - start.x;
  const deltaZ = end.z - start.z;
  const lengthSquared = deltaX * deltaX + deltaZ * deltaZ;
  let t = lengthSquared === 0
    ? 0
    : ((unit.pos.x - start.x) * deltaX + (unit.pos.z - start.z) * deltaZ) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  const closestX = start.x + deltaX * t;
  const closestZ = start.z + deltaZ * t;
  const horizontalDistance = Math.hypot(closestX - unit.pos.x, closestZ - unit.pos.z);
  if (horizontalDistance > radius) return null;
  const y = start.y + (end.y - start.y) * t;
  if (y < 0.04 || y > unitCollisionHeight(unit)) return null;
  return t;
}

export function findArrowCollision(start, end, units, shooterSide) {
  let hit = null;
  for (const unit of units) {
    if (!unit || unit.dead || unit.side === shooterSide) continue;
    const t = segmentHitsUnit(start, end, unit);
    if (t !== null && (!hit || t < hit.t)) {
      hit = { unit, t };
    }
  }
  return hit;
}

export function beginArrowShot(unit, arrowInterval, randomValue = Math.random()) {
  if (!unit || unit.dead || !(unit.ammo > 0)) return false;
  unit.ammo -= 1;
  unit.attackTimer = arrowInterval * (0.88 + randomValue * 0.24);
  return true;
}
