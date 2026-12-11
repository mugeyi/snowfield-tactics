export const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];

export function battleMemory(snapshot, context) {
  return snapshot.battleId === context.memory?.battleId
    ? { ...context.memory }
    : { battleId: snapshot.battleId, history: [] };
}

export function living(snapshot, side = snapshot.controlledSide) {
  return (snapshot.units || []).filter((unit) => unit.side === side && !unit.dead);
}

export function enemies(snapshot) {
  return living(snapshot, snapshot.controlledSide === "player" ? "enemy" : "player");
}

export function byType(units, type) {
  return units.filter((unit) => unit.type === type);
}

export function centroid(units) {
  if (!units.length) return { x: 0, z: 0 };
  return {
    x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
    z: units.reduce((sum, unit) => sum + unit.z, 0) / units.length
  };
}

export function distance(first, second) {
  return Math.hypot(first.x - second.x, first.z - second.z);
}

export function nearest(unit, candidates) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const value = distance(unit, candidate);
    if (value < bestDistance) {
      best = candidate;
      bestDistance = value;
    }
  }
  return best;
}

export function typeCounts(units) {
  return Object.fromEntries(TYPE_ORDER.map((type) => [
    type,
    units.filter((unit) => unit.type === type).length
  ]));
}

export function averageQuality(units) {
  if (!units.length) return 1;
  return units.reduce((sum, unit) =>
    sum + (unit.formationQuality ?? 1), 0
  ) / units.length;
}

export function totalAmmo(units, types = ["archer", "horsearcher"]) {
  return units
    .filter((unit) => types.includes(unit.type))
    .reduce((sum, unit) => sum + (unit.ammo || 0), 0);
}

export function splitEven(units, parts = 2) {
  if (!units.length) return [];
  const result = Array.from({ length: parts }, () => []);
  units.forEach((unit, index) => result[index % parts].push(unit));
  return result.filter((group) => group.length > 0);
}

export function rearPoint(side, x = 0, distanceFromCenter = 42) {
  return {
    x,
    z: side === "player" ? distanceFromCenter : -distanceFromCenter
  };
}

export function forwardPoint(side, x = 0) {
  return {
    x,
    z: side === "player" ? 8 : -8
  };
}

export function enemyWeakFlank(enemyUnits) {
  const center = centroid(enemyUnits);
  const counts = enemyUnits.reduce(
    (result, unit) => {
      if (unit.x < center.x) result.left += 1;
      else result.right += 1;
      return result;
    },
    { left: 0, right: 0 }
  );
  return {
    name: counts.left <= counts.right ? "left" : "right",
    x: counts.left <= counts.right ? center.x - 22 : center.x + 22,
    z: center.z
  };
}

export function threatNear(points, radius = 28) {
  const center = centroid(points);
  return (unit) => distance(unit, center) <= radius;
}

function squadSignature(unitIds) {
  return [...new Set(unitIds)].sort((first, second) => first - second).join(",");
}

function normalizedDesiredSquads(desired) {
  return Object.fromEntries(
    Object.entries(desired)
      .map(([squadId, value]) => {
        const unitIds = Array.isArray(value)
          ? value
          : value.unitIds || value.units?.map((unit) => unit.id) || [];
        const unique = [...new Set(unitIds)].filter(Number.isInteger);
        return [
          squadId,
          {
            squadId,
            name: value.name || squadId,
            unitIds: unique
          }
        ];
      })
      .filter(([, squad]) => squad.unitIds.length > 0)
  );
}

export function syncSquads(
  snapshot,
  desired,
  context,
  commands,
  prefix = "squad",
  { forceReorg = false } = {}
) {
  const existing = snapshot.agentSquads || {};
  const next = normalizedDesiredSquads(desired);
  if (!forceReorg) {
    const livingIds = new Set(living(snapshot).map((unit) => unit.id));
    if (Object.keys(existing).length > 0) {
      for (const squadId of Object.keys(next)) {
        if (!existing[squadId]) delete next[squadId];
      }
    }
    for (const [squadId, squad] of Object.entries(existing)) {
      if (!next[squadId]) continue;
      const preserved = squad.unitIds.filter((unitId) => livingIds.has(unitId));
      next[squadId] = {
        ...next[squadId],
        unitIds: preserved
      };
    }
  }
  const changedExisting = [];
  for (const [squadId, squad] of Object.entries(existing)) {
    const desiredSquad = next[squadId];
    if (
      !desiredSquad ||
      squadSignature(squad.unitIds) !== squadSignature(desiredSquad.unitIds)
    ) {
      changedExisting.push(squadId);
    }
  }
  const createOrUpdate = Object.values(next).filter((squad) =>
    !existing[squad.squadId] ||
    squadSignature(existing[squad.squadId].unitIds) !==
      squadSignature(squad.unitIds)
  );
  if (changedExisting.length === 0 && createOrUpdate.length === 0) {
    return false;
  }
  for (const squadId of changedExisting) {
    commands.push({
      clientOrderId: `${prefix}-d${context.decisionNumber}-delete-${squadId}`,
      type: "squad_delete",
      squadId
    });
  }
  for (const squad of createOrUpdate) {
    commands.push({
      clientOrderId: `${prefix}-d${context.decisionNumber}-create-${squad.squadId}`,
      type: "squad_create",
      squadId: squad.squadId,
      name: squad.name,
      unitIds: squad.unitIds
    });
  }
  return true;
}

export function squadUnits(snapshot, squadId) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad) return [];
  const unitIds = new Set(squad.unitIds);
  return living(snapshot).filter((unit) => unitIds.has(unit.id));
}

export function targetMatches(current, desired) {
  if (!current && !desired) return true;
  if (!current || !desired) return false;
  if (desired.unitId !== undefined) return current.unitId === desired.unitId;
  if (desired.priority !== undefined) {
    return (current.priority ?? current.type) === desired.priority;
  }
  return Math.abs((current.x ?? 0) - (desired.x ?? 0)) < 3 &&
    Math.abs((current.z ?? 0) - (desired.z ?? 0)) < 3;
}

function boundedTarget(snapshot, target) {
  if (!target || typeof target !== "object") return target || null;
  const result = { ...target };
  if (Number.isFinite(result.x) && Number.isFinite(result.z)) {
    const halfWidth = (snapshot.battlefieldSize?.width || 180) / 2 - 2;
    const halfDepth = (snapshot.battlefieldSize?.depth || 180) / 2 - 2;
    result.x = Math.max(-halfWidth, Math.min(halfWidth, result.x));
    result.z = Math.max(-halfDepth, Math.min(halfDepth, result.z));
  }
  return result;
}

export function squadOrderIfNeeded(
  snapshot,
  squadId,
  action,
  target,
  context,
  prefix = "order",
  suffix = action
) {
  const units = squadUnits(snapshot, squadId);
  if (!units.length) return null;
  const normalizedTarget = boundedTarget(snapshot, target);
  const unchanged = units.every((unit) =>
    unit.currentOrder?.action === action &&
    targetMatches(unit.currentOrder?.target, normalizedTarget)
  );
  if (unchanged) return null;
  return {
    clientOrderId: `${prefix}-d${context.decisionNumber}-${squadId}-${suffix}`,
    type: "squad_order",
    squadId,
    action,
    ...(normalizedTarget ? { target: normalizedTarget } : {})
  };
}

export function unitOrderIfNeeded(snapshot, unitIds, action, target, context, prefix = "unit") {
  if (!unitIds.length) return null;
  const ids = new Set(unitIds);
  const units = living(snapshot).filter((unit) => ids.has(unit.id));
  if (!units.length) return null;
  const normalizedTarget = boundedTarget(snapshot, target);
  const unchanged = units.every((unit) =>
    unit.currentOrder?.action === action &&
    targetMatches(unit.currentOrder?.target, normalizedTarget)
  );
  if (unchanged) return null;
  return {
    clientOrderId: `${prefix}-d${context.decisionNumber}-${action}`,
    type: "unit_order",
    unitIds: units.map((unit) => unit.id),
    action,
    ...(normalizedTarget ? { target: normalizedTarget } : {})
  };
}

export function formationIfNeeded(snapshot, units, formation, context, prefix = "formation") {
  if (!units.length) return null;
  if (units.every((unit) => unit.formation === formation)) return null;
  return {
    clientOrderId: `${prefix}-d${context.decisionNumber}-${formation}`,
    type: "unit_formation",
    unitIds: units.map((unit) => unit.id),
    formation
  };
}

export function preserveRemainingAssignments(desired, snapshot, prefix) {
  const result = { ...desired };
  for (const squad of Object.values(snapshot.agentSquads || {})) {
    if (!squad.squadId.startsWith(prefix)) continue;
    if (result[squad.squadId]) continue;
    const units = squad.unitIds
      .map((unitId) => living(snapshot).find((unit) => unit.id === unitId))
      .filter(Boolean);
    if (units.length) result[squad.squadId] = units;
  }
  return result;
}
