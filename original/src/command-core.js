export const CAMERA_MODES = Object.freeze({
  COMMANDER: "commander",
  FREE: "free",
  SELECTION: "selection"
});

export const UNIT_COMMANDS = Object.freeze({
  move: { category: "movement", target: "position" },
  advance: { category: "movement", target: "position" },
  attackMove: { category: "movement", target: "position" },
  retreat: { category: "movement", target: "position" },
  holdPosition: { category: "movement", target: "none" },
  follow: { category: "movement", target: "none" },
  regroup: { category: "movement", target: "position" },
  charge: { category: "combat", target: "none" },
  flank: { category: "combat", target: "position" },
  focus: { category: "combat", target: "enemy" },
  prioritize: { category: "combat", target: "position" },
  protect: { category: "combat", target: "ally" },
  pursue: { category: "combat", target: "enemy" },
  stopPursuit: { category: "combat", target: "none" },
  defendArea: { category: "defense", target: "position" },
  volley: { category: "ranged", target: "position" },
  fireAtWill: { category: "ranged", target: "none" },
  ceasefire: { category: "ranged", target: "none" }
});

export function screenRect(start, end) {
  return {
    left: Math.min(start.x, end.x),
    right: Math.max(start.x, end.x),
    top: Math.min(start.y, end.y),
    bottom: Math.max(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  };
}

export function pointInRect(point, rectangle) {
  return point.x >= rectangle.left &&
    point.x <= rectangle.right &&
    point.y >= rectangle.top &&
    point.y <= rectangle.bottom;
}

export function nearestProjectedUnit(point, projectedUnits, maxDistance = 16) {
  let best = null;
  let bestDistance = maxDistance;
  for (const unit of projectedUnits) {
    if (!unit.visible || unit.dead) continue;
    const distance = Math.hypot(unit.x - point.x, unit.y - point.y);
    if (distance < bestDistance) {
      best = unit;
      bestDistance = distance;
    }
  }
  return best;
}

export function selectProjectedUnits(projectedUnits, rectangle, {
  selected = [],
  mode = "replace"
} = {}) {
  const hits = projectedUnits
    .filter((unit) => unit.visible && !unit.dead && pointInRect(unit, rectangle))
    .map((unit) => unit.id);
  return applySelection(selected, hits, mode);
}

export function applySelection(selected, ids, mode = "replace") {
  const current = new Set(selected);
  if (mode === "replace") {
    return [...new Set(ids)];
  }
  if (mode === "add") {
    for (const id of ids) current.add(id);
    return [...current];
  }
  if (mode === "toggle") {
    for (const id of ids) {
      if (current.has(id)) current.delete(id);
      else current.add(id);
    }
    return [...current];
  }
  throw new Error(`Unknown selection mode: ${mode}`);
}

export function cleanupSelection(selected, units) {
  const aliveFriendly = new Set(units
    .filter((unit) => unit.side === "player" && unit.type !== "commander" && !unit.dead)
    .map((unit) => unit.id));
  return selected.filter((id) => aliveFriendly.has(id));
}

export function selectionSummary(selected, units, formations) {
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const selectedUnits = selected.map((id) => byId.get(id)).filter(Boolean);
  const counts = { spear: 0, sword: 0, archer: 0, lancer: 0, horsearcher: 0 };
  let x = 0;
  let z = 0;
  for (const unit of selectedUnits) {
    counts[unit.type] = (counts[unit.type] || 0) + 1;
    x += unit.pos.x;
    z += unit.pos.z;
  }
  return {
    count: selectedUnits.length,
    counts,
    center: selectedUnits.length
      ? { x: x / selectedUnits.length, z: z / selectedUnits.length }
      : null,
    formations: Object.fromEntries(
      Object.entries(formations || {}).map(([number, ids]) => [
        number,
        ids.length
      ])
    )
  };
}

export function saveFormation(formations, number, selected) {
  if (!Number.isInteger(number) || number < 1 || number > 4) {
    throw new Error("Formation number must be 1-4");
  }
  if (!selected.length) throw new Error("Cannot save an empty formation");
  return {
    ...formations,
    [number]: [...new Set(selected)]
  };
}

export function cleanupFormations(formations, units) {
  const valid = new Set(units
    .filter((unit) => unit.side === "player" && unit.type !== "commander" && !unit.dead)
    .map((unit) => unit.id));
  return Object.fromEntries(
    Object.entries(formations)
      .map(([number, ids]) => [number, ids.filter((id) => valid.has(id))])
      .filter(([, ids]) => ids.length > 0)
  );
}

export function createUnitOrder({
  unitIds,
  action,
  target = null,
  targetUnitId = null,
  version,
  source = "player",
  issuedAt = 0,
  formation = null,
  direction = null
}) {
  const profile = UNIT_COMMANDS[action];
  if (!profile) throw new Error(`Unknown unit command: ${action}`);
  return {
    unitIds: [...new Set(unitIds)].filter(Number.isFinite),
    action,
    target,
    targetUnitId,
    version,
    source,
    issuedAt,
    formation,
    direction,
    locked: source === "player"
  };
}

export function resolveUnitOrder(globalOrder, individualOrder, manuallyControlled = false) {
  if (manuallyControlled && individualOrder) return individualOrder;
  if (!individualOrder) return globalOrder;
  if (!globalOrder) return individualOrder;
  return individualOrder.version > globalOrder.version
    ? individualOrder
    : globalOrder;
}

export function cameraPose(focus, yaw, pitch, distance) {
  const horizontal = Math.cos(pitch) * distance;
  return {
    position: {
      x: focus.x + Math.sin(yaw) * horizontal,
      y: focus.y + Math.sin(pitch) * distance + 1.2,
      z: focus.z + Math.cos(yaw) * horizontal
    },
    target: {
      x: focus.x,
      y: focus.y + 0.8,
      z: focus.z
    }
  };
}

export function panCameraFocus(focus, deltaX, deltaY, yaw, scale = 0.055) {
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  const forwardX = -Math.sin(yaw);
  const forwardZ = -Math.cos(yaw);
  return {
    x: focus.x - rightX * deltaX * scale + forwardX * deltaY * scale,
    y: focus.y,
    z: focus.z - rightZ * deltaX * scale + forwardZ * deltaY * scale
  };
}

export function cameraModeAfterSelectionChange(mode, selectedCount) {
  if (mode === CAMERA_MODES.SELECTION && selectedCount === 0) {
    return CAMERA_MODES.FREE;
  }
  return mode;
}
