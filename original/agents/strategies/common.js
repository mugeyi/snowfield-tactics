export function oppositeSide(side) {
  return side === "player" ? "enemy" : "player";
}

export function livingUnits(snapshot, side = snapshot.controlledSide) {
  return snapshot.units.filter((unit) => unit.side === side && !unit.dead);
}

export function enemyUnits(snapshot) {
  return livingUnits(snapshot, oppositeSide(snapshot.controlledSide));
}

export function centerOf(units) {
  if (units.length === 0) return { x: 0, z: 0 };
  return {
    x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
    z: units.reduce((sum, unit) => sum + unit.z, 0) / units.length
  };
}

export function weakestEnemyGroup(snapshot) {
  const enemy = enemyUnits(snapshot);
  const groups = new Map();
  for (const unit of enemy) {
    const group = groups.get(unit.type) || [];
    group.push(unit);
    groups.set(unit.type, group);
  }
  return [...groups.entries()]
    .map(([type, units]) => ({
      type,
      units,
      center: centerOf(units),
      strength: units.reduce((sum, unit) => sum + unit.hp, 0)
    }))
    .sort((first, second) => first.strength - second.strength)[0] || null;
}

export function nearestEnemy(snapshot, ownUnits = livingUnits(snapshot)) {
  const enemy = enemyUnits(snapshot);
  if (ownUnits.length === 0 || enemy.length === 0) return null;
  const ownCenter = centerOf(ownUnits);
  return [...enemy].sort((first, second) =>
    Math.hypot(first.x - ownCenter.x, first.z - ownCenter.z) -
    Math.hypot(second.x - ownCenter.x, second.z - ownCenter.z)
  )[0];
}

export function command(command, priority = 0) {
  return { ...command, priority };
}
