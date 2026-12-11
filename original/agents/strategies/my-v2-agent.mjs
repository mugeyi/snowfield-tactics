export const meta = {
  id: "my-v2-agent",
  name: "My V2 Agent",
  version: "0.2.0",
  protocolVersion: 2,
  description: "Deterministic adaptive V2 commander and squad controller with protected command positioning, infantry defense, ranged fire and mobile cavalry."
};

const MAX_COMMANDS = 40;
const MAX_UNIT_IDS = 500;
const MAX_SQUADS = 16;
const ROLE = Object.freeze({
  line: "myv2-infantry-line",
  guard: "myv2-ranged-guard",
  archers: "myv2-archer-fire",
  lancers: "myv2-lancer-wing",
  horseArchers: "myv2-horse-archer-mobile"
});

const SQUAD_NAMES = Object.freeze({
  [ROLE.line]: "My V2 Infantry Line",
  [ROLE.guard]: "My V2 Ranged Guard",
  [ROLE.archers]: "My V2 Archer Fire",
  [ROLE.lancers]: "My V2 Lancer Wing",
  [ROLE.horseArchers]: "My V2 Horse Archer Mobile"
});

const ROLE_IDS = new Set(Object.values(ROLE));
const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];
const VALID_SIDES = new Set(["player", "enemy"]);

function sameIds(left = [], right = []) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
    return false;
  }
  const a = [...new Set(left)].sort((x, y) => x - y);
  const b = [...new Set(right)].sort((x, y) => x - y);
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function signature(ids) {
  return [...new Set(ids)].sort((a, b) => a - b).join(",");
}

function living(snapshot, side) {
  const manual = new Set(snapshot.manualControl || []);
  const commanderIds = new Set(
    Object.values(snapshot.commanders || {})
      .map((commander) => commander?.id)
      .filter(Number.isInteger)
  );
  return (snapshot.units || []).filter((unit) =>
    unit &&
    unit.side === side &&
    !unit.dead &&
    Number.isInteger(unit.id) &&
    Number.isFinite(unit.hp) &&
    unit.hp > 0 &&
    !commanderIds.has(unit.id) &&
    !unit.manualControlLocked &&
    !manual.has(unit.id)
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

function nearest(unit, candidates) {
  let closest = null;
  let closestDistance = Infinity;
  for (const candidate of candidates) {
    const candidateDistance = distance(unit, candidate);
    if (candidateDistance < closestDistance) {
      closest = candidate;
      closestDistance = candidateDistance;
    }
  }
  return closest;
}

function average(units, selector) {
  if (!units.length) return 0;
  return units.reduce((sum, unit) => sum + selector(unit), 0) / units.length;
}

function typeCounts(units) {
  return Object.fromEntries(TYPE_ORDER.map((type) => [
    type,
    units.filter((unit) => unit.type === type).length
  ]));
}

function clampTarget(snapshot, target) {
  if (!target) return null;
  const halfWidth = (snapshot.battlefieldSize?.width || 180) / 2 - 2;
  const halfDepth = (snapshot.battlefieldSize?.depth || 180) / 2 - 2;
  return {
    ...target,
    ...(Number.isFinite(target.x)
      ? { x: Math.max(-halfWidth, Math.min(halfWidth, target.x)) }
      : {}),
    ...(Number.isFinite(target.z)
      ? { z: Math.max(-halfDepth, Math.min(halfDepth, target.z)) }
      : {})
  };
}

function targetEquivalent(current, desired) {
  if (!current && !desired) return true;
  if (!current || !desired) return false;

  if (desired.unitId !== undefined) {
    return current.unitId === desired.unitId;
  }

  if (desired.priority !== undefined &&
      (current.priority ?? current.type) !== desired.priority) {
    return false;
  }

  if (Number.isFinite(desired.x) && Number.isFinite(desired.z)) {
    if (Math.abs((current.x ?? 0) - desired.x) >= 3 ||
        Math.abs((current.z ?? 0) - desired.z) >= 3) {
      return false;
    }
  }

  if (desired.radius !== undefined &&
      Math.abs((current.radius ?? 0) - desired.radius) > 0.01) {
    return false;
  }
  return true;
}

function orderNeeded(snapshot, squadId, action, target, side) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad || !Array.isArray(squad.unitIds)) return false;
  const own = new Map(living(snapshot, side)
    .map((unit) => [unit.id, unit]));
  const members = squad.unitIds.map((id) => own.get(id)).filter(Boolean);
  if (!members.length) return false;
  return members.some((unit) =>
    unit.currentOrder?.action !== action ||
    !targetEquivalent(unit.currentOrder?.target, target)
  );
}

function nextMemory(snapshot, context) {
  const previous = context.memory;
  if (previous?.battleId !== snapshot.battleId) {
    return {
      battleId: snapshot.battleId,
      serial: 0,
      pendingSquads: {},
      targets: {},
      modeHistory: [],
      observedMode: null,
      tacticalMode: null,
      lastEnemyCenter: null,
      lastEnemyCounts: null,
      commanderMode: null,
      commanderEvidence: null
    };
  }
  return {
    battleId: snapshot.battleId,
    serial: Number.isInteger(previous.serial) ? previous.serial : 0,
    pendingSquads: { ...(previous.pendingSquads || {}) },
    targets: { ...(previous.targets || {}) },
    modeHistory: [...(previous.modeHistory || [])],
    observedMode: previous.observedMode || null,
    tacticalMode: previous.tacticalMode || null,
    lastEnemyCenter: previous.lastEnemyCenter || null,
    lastEnemyCounts: previous.lastEnemyCounts || null,
    commanderMode: previous.commanderMode || null,
    commanderEvidence: previous.commanderEvidence || null
  };
}

function rememberedTarget(memory, key, desired, serial, {
  holdDecisions = 2,
  refreshDistance = 7
} = {}) {
  const previous = memory.targets[key];
  if (!previous) {
    memory.targets[key] = { serial, target: { ...desired } };
    return { ...desired };
  }

  const hasPosition = Number.isFinite(desired.x) && Number.isFinite(desired.z);
  const moved = hasPosition && Number.isFinite(previous.target?.x) &&
    Number.isFinite(previous.target?.z)
    ? distance(previous.target, desired)
    : Infinity;
  const age = Math.max(0, serial - previous.serial);
  const priorityChanged = desired.priority !== undefined &&
    previous.target?.priority !== desired.priority;
  const unitChanged = desired.unitId !== undefined &&
    previous.target?.unitId !== desired.unitId;
  const nonPositionChanged = desired.radius !== undefined &&
    previous.target?.radius !== desired.radius;

  if (priorityChanged || unitChanged || nonPositionChanged ||
      (hasPosition && age >= holdDecisions && moved > refreshDistance)) {
    memory.targets[key] = { serial, target: { ...desired } };
  }
  return { ...memory.targets[key].target };
}

function inferMode(snapshot, own, enemy, memory) {
  const counts = typeCounts(enemy);
  const total = Math.max(1, enemy.length);
  const center = centroid(enemy);
  const ownCenter = centroid(own);
  const previousCenter = memory.lastEnemyCenter || center;
  const enemyMotion = distance(center, previousCenter);
  const dispersion = enemy.length
    ? average(enemy, (unit) => distance(unit, center))
    : 0;
  const cavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const cavalryRatio = cavalry.length / total;
  const cavalrySpeed = average(cavalry, (unit) => Number(unit.speed) || 0);
  const cavalryCharging = cavalry.some((unit) => Boolean(unit.chargePhase));
  const facingTowardOwn = enemy.filter((unit) => {
    const dx = ownCenter.x - unit.x;
    const dz = ownCenter.z - unit.z;
    const magnitude = Math.hypot(dx, dz) || 1;
    const dot = (Number(unit.facing?.x) || 0) * dx +
      (Number(unit.facing?.z) || 0) * dz;
    return dot / magnitude > 0.45;
  }).length / total;
  const enemyFormationQuality = snapshot.sides?.[
    snapshot.controlledSide === "player" ? "enemy" : "player"
  ]?.formationQuality ?? average(enemy, (unit) => unit.formationQuality ?? 0.5);

  let mode = "frontal-advance";
  if (cavalryCharging || (cavalryRatio >= 0.24 && cavalrySpeed > 1.5)) {
    mode = "cavalry-pressure";
  } else if (counts.horsearcher / total > 0.16 && enemyMotion > 1.1) {
    mode = "mobile-harassment";
  } else if (counts.archer / total > 0.25 && enemyFormationQuality > 0.58) {
    mode = "ranged-pressure";
  } else if (dispersion > 25) {
    mode = "dispersed-attack";
  } else if (enemyFormationQuality > 0.78 && enemyMotion < 0.8 &&
      facingTowardOwn > 0.55) {
    mode = "defensive-wall";
  }

  memory.observedMode = mode;
  memory.modeHistory = [...memory.modeHistory, mode].slice(-3);
  // Immediate cavalry/harassment threats are not delayed by the hysteresis.
  if (["cavalry-pressure", "mobile-harassment"].includes(mode)) {
    memory.tacticalMode = mode;
  } else {
    const recent = memory.modeHistory.slice(-2);
    if (recent.length === 2 && recent[0] === recent[1]) {
      memory.tacticalMode = mode;
    }
    memory.tacticalMode ||= mode;
  }
  memory.lastEnemyCenter = center;
  memory.lastEnemyCounts = counts;
  memory.enemyBehaviorEvidence = {
    mode,
    enemyMotion,
    dispersion,
    cavalryRatio,
    cavalrySpeed,
    cavalryCharging,
    facingTowardOwn,
    enemyFormationQuality,
    counts
  };
  return memory.tacticalMode;
}

function weakFlank(enemy) {
  const center = centroid(enemy);
  const left = enemy.filter((unit) => unit.x < center.x).length;
  const right = enemy.length - left;
  const direction = left <= right ? -1 : 1;
  return {
    x: center.x + direction * 22,
    z: center.z
  };
}

function desiredSquads(own) {
  const spears = byType(own, "spear").sort((a, b) => a.id - b.id);
  const swords = byType(own, "sword").sort((a, b) => a.id - b.id);
  const archers = byType(own, "archer").sort((a, b) => a.id - b.id);
  const lancers = byType(own, "lancer").sort((a, b) => a.id - b.id);
  const horseArchers = byType(own, "horsearcher").sort((a, b) => a.id - b.id);
  const squads = {};

  let line = spears;
  let guard = swords;
  // If no spears exist, split a larger sword body into a front element and a
  // smaller guard element. A lone sword remains with the guard role.
  if (!spears.length && swords.length >= 2) {
    const frontCount = Math.ceil(swords.length / 2);
    line = swords.slice(0, frontCount);
    guard = swords.slice(frontCount);
  }

  const entries = [
    [ROLE.line, line],
    [ROLE.guard, guard],
    [ROLE.archers, archers],
    [ROLE.lancers, lancers],
    [ROLE.horseArchers, horseArchers]
  ];
  for (const [squadId, units] of entries) {
    const unitIds = units.map((unit) => unit.id).slice(0, MAX_UNIT_IDS);
    if (unitIds.length) squads[squadId] = unitIds;
  }
  return squads;
}

function membershipByUnit(snapshot) {
  const result = new Map();
  for (const [squadId, squad] of Object.entries(snapshot.agentSquads || {})) {
    for (const unitId of squad.unitIds || []) {
      if (!result.has(unitId)) result.set(unitId, squadId);
    }
  }
  return result;
}

function createCommandId(snapshot, side, serial, squadId, action) {
  const tick = Number.isInteger(snapshot.simulationTick)
    ? snapshot.simulationTick
    : Math.max(0, Math.floor((Number(snapshot.simulationTime) || 0) * 30));
  return `my-v2-agent.${side}.t${tick}.d${serial}.${squadId}.${action}`;
}

function syncPersistentSquads(snapshot, desired, memory, side, serial) {
  const commands = [];
  const existing = snapshot.agentSquads || {};
  const pending = memory.pendingSquads;
  const allMembership = membershipByUnit(snapshot);

  // Do not take units away from squads that are not owned by this strategy.
  for (const [squadId, unitIds] of Object.entries(desired)) {
    desired[squadId] = unitIds.filter((unitId) => {
      const owner = allMembership.get(unitId);
      return !owner || owner === squadId || ROLE_IDS.has(owner);
    });
    if (!desired[squadId].length) delete desired[squadId];
  }

  let waitingForConfirmation = false;
  for (const [squadId, pendingEntry] of Object.entries(pending)) {
    const current = existing[squadId];
    const confirmed = pendingEntry.action === "delete"
      ? !current
      : Boolean(current) && signature(current.unitIds || []) === pendingEntry.signature;
    if (confirmed) {
      delete pending[squadId];
    } else if (serial <= pendingEntry.issuedSerial + 1) {
      waitingForConfirmation = true;
    } else {
      // The later snapshot did not reflect the queued operation. Permit a retry.
      delete pending[squadId];
    }
  }

  const operations = [];
  for (const squadId of Object.keys(existing)) {
    if (!ROLE_IDS.has(squadId)) continue;
    const desiredIds = desired[squadId];
    const current = existing[squadId];
    if (desiredIds && sameIds(current.unitIds, desiredIds)) continue;
    if (!desiredIds && !current) continue;
    if (pending[squadId] && serial <= pending[squadId].issuedSerial + 1) {
      waitingForConfirmation = true;
      continue;
    }

    const action = desiredIds ? "update" : "delete";
    operations.push({
      action,
      squadId,
      unitIds: desiredIds || [],
      removesMembers: !desiredIds ||
        current.unitIds.some((id) => !desiredIds.includes(id)),
      signature: desiredIds ? signature(desiredIds) : ""
    });
  }

  for (const [squadId, unitIds] of Object.entries(desired)) {
    if (existing[squadId]) continue;
    if (pending[squadId] && serial <= pending[squadId].issuedSerial + 1) {
      waitingForConfirmation = true;
      continue;
    }
    operations.push({
      action: "create",
      squadId,
      unitIds,
      removesMembers: false,
      signature: signature(unitIds)
    });
  }

  // Release old memberships before assigning those units to another squad.
  operations.sort((a, b) => Number(b.removesMembers) - Number(a.removesMembers));
  let projectedSquadCount = Object.keys(existing).length -
    operations.filter((operation) => operation.action === "delete").length;

  for (const operation of operations) {
    if (commands.length >= MAX_COMMANDS) break;
    if (operation.action === "create" && projectedSquadCount >= MAX_SQUADS) {
      continue;
    }
    const actionLabel = operation.action;
    commands.push({
      clientOrderId: createCommandId(snapshot, side, serial, operation.squadId, actionLabel),
      type: operation.action === "create"
        ? "squad_create"
        : operation.action === "update"
          ? "squad_update"
          : "squad_delete",
      squadId: operation.squadId,
      ...(operation.action === "create"
        ? { name: SQUAD_NAMES[operation.squadId] || operation.squadId }
        : {}),
      ...(operation.action === "create" || operation.action === "update"
        ? { unitIds: operation.unitIds }
        : {})
    });
    pending[operation.squadId] = {
      action: actionLabel,
      signature: operation.signature,
      issuedSerial: serial
    };
    waitingForConfirmation = true;
    if (operation.action === "create") projectedSquadCount += 1;
    if (operation.action === "delete") projectedSquadCount -= 1;
  }

  // A later snapshot must confirm each structural change before any squad order.
  return { commands, waitingForConfirmation };
}

function formationCommand(snapshot, squadId, formation, side, serial) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad) return null;
  const ownById = new Map(living(snapshot, side).map((unit) => [unit.id, unit]));
  const members = (squad.unitIds || []).map((id) => ownById.get(id)).filter(Boolean);
  if (!members.length || members.every((unit) => unit.formation === formation)) return null;
  return {
    clientOrderId: createCommandId(snapshot, side, serial, squadId, `formation-${formation}`),
    type: "unit_formation",
    unitIds: members.map((unit) => unit.id),
    formation
  };
}

function squadOrder(snapshot, squadId, action, target, side, serial) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad || !orderNeeded(snapshot, squadId, action, target, side)) return null;
  return {
    clientOrderId: createCommandId(snapshot, side, serial, squadId, `order-${action}`),
    type: "squad_order",
    squadId,
    action,
    ...(target ? { target } : {})
  };
}

function commanderOrderMatches(current, action, target) {
  if (!current || current.action !== action) return false;
  if (action !== "move") return current.target == null;
  if (!current.target || !target) return false;
  return Math.abs((current.target.x ?? 0) - target.x) < 5 &&
    Math.abs((current.target.z ?? 0) - target.z) < 5;
}

function commanderSafeTarget(snapshot, point) {
  const halfWidth = (snapshot.battlefieldSize?.width || 180) / 2 - 5;
  const halfDepth = (snapshot.battlefieldSize?.depth || 180) / 2 - 5;
  return {
    x: Math.max(-halfWidth, Math.min(halfWidth, point.x)),
    z: Math.max(-halfDepth, Math.min(halfDepth, point.z))
  };
}

function commanderCommand(snapshot, side, own, enemy, memory, serial) {
  if (snapshot.capabilities?.commanderOrders !== true) return null;
  const commander = snapshot.commanders?.[side];
  if (!commander || commander.dead || !Number.isInteger(commander.id)) return null;

  const sideForward = side === "player" ? 1 : -1;
  const ownCenter = centroid(own);
  const closestEnemy = nearest(commander, enemy);
  const closestEnemyDistance = closestEnemy
    ? distance(commander, closestEnemy)
    : Infinity;
  const cavalry = enemy.filter((unit) =>
    unit.type === "lancer" || unit.type === "horsearcher"
  );
  const closestCavalry = nearest(commander, cavalry);
  const closestCavalryDistance = closestCavalry
    ? distance(commander, closestCavalry)
    : Infinity;
  const commanderHealth = commander.maxHp > 0
    ? commander.hp / commander.maxHp
    : 1;
  const commanderToArmy = distance(commander, ownCenter);

  let action;
  let target = null;
  let mode;

  // Close cavalry or any close enemy is an immediate command-post evacuation.
  const directThreat = closestEnemyDistance < 25 || closestCavalryDistance < 32;
  if (directThreat) {
    const threat = closestCavalryDistance < closestEnemyDistance
      ? closestCavalry
      : closestEnemy;
    let dx = commander.x - threat.x;
    let dz = commander.z - threat.z;
    let magnitude = Math.hypot(dx, dz);
    if (magnitude < 0.001) {
      dx = 0;
      dz = sideForward;
      magnitude = 1;
    }
    dx /= magnitude;
    dz /= magnitude;
    // Bias toward the own rear only when it does not point back toward the threat.
    if (dz * sideForward > -0.15) {
      dz += sideForward * 0.35;
    }
    magnitude = Math.hypot(dx, dz) || 1;
    target = commanderSafeTarget(snapshot, {
      x: commander.x + (dx / magnitude) * 30,
      z: commander.z + (dz / magnitude) * 30
    });
    action = "move";
    mode = "threat-evacuation";
  } else if (commanderHealth < 0.34) {
    // A badly damaged commander takes the deepest safe rear position available.
    target = commanderSafeTarget(snapshot, {
      x: ownCenter.x,
      z: sideForward * ((snapshot.battlefieldSize?.depth || 180) / 2 - 12)
    });
    action = "move";
    mode = "low-health-retreat";
  } else if (commanderToArmy > 54 && closestEnemyDistance > 52) {
    action = "regroup";
    mode = "isolated-regroup";
  } else if (commanderToArmy > 36 && closestEnemyDistance > 44) {
    action = "follow";
    mode = "safe-follow";
  } else {
    const archers = own.filter((unit) => unit.type === "archer");
    const archerCenter = archers.length ? centroid(archers) : ownCenter;
    const post = commanderSafeTarget(snapshot, {
      x: ownCenter.x * 0.7 + archerCenter.x * 0.3,
      z: ownCenter.z + sideForward * 18
    });
    target = rememberedTarget(memory, "commander-command-post", post, serial, {
      holdDecisions: 3,
      refreshDistance: 9
    });
    if (distance(commander, target) <= 6) {
      action = "hold";
      target = null;
    } else {
      action = "move";
    }
    mode = action === "hold" ? "command-post-hold" : "rear-command-post";
  }

  memory.commanderMode = mode;
  memory.commanderEvidence = {
    commanderToArmy,
    closestEnemyDistance: Number.isFinite(closestEnemyDistance)
      ? closestEnemyDistance
      : null,
    closestCavalryDistance: Number.isFinite(closestCavalryDistance)
      ? closestCavalryDistance
      : null,
    healthRatio: commanderHealth,
    mode
  };

  if (commanderOrderMatches(commander.currentOrder, action, target)) return null;
  return {
    clientOrderId: createCommandId(snapshot, side, serial, "commander", action),
    type: "commander_order",
    commanderId: commander.id,
    action,
    ...(action === "move" ? { target } : {})
  };
}

export function decide(snapshot, context = {}) {
  const side = snapshot?.controlledSide || context.side;
  let memory = nextMemory(snapshot || {}, context || {});
  const suppliedDecision = Number.isInteger(context.decisionNumber)
    ? context.decisionNumber
    : 0;
  const serial = Math.max(suppliedDecision, memory.serial + 1);
  memory.serial = serial;

  if (!VALID_SIDES.has(side) || !snapshot || snapshot.battlePhase === "result") {
    return { commands: [], memory };
  }

  const own = living(snapshot, side);
  const enemySide = side === "player" ? "enemy" : "player";
  const enemy = (snapshot.units || []).filter((unit) =>
    unit && unit.side === enemySide && !unit.dead &&
    Number.isFinite(unit.hp) && unit.hp > 0
  );
  if (!own.length || !enemy.length || snapshot.battlePhase === "deploy") {
    return { commands: [], memory };
  }

  const commands = [];
  const commanderOrder = commanderCommand(snapshot, side, own, enemy, memory, serial);
  if (commanderOrder) commands.push(commanderOrder);

  const desired = desiredSquads(own);
  const structureResult = syncPersistentSquads(
    snapshot,
    desired,
    memory,
    side,
    serial
  );
  commands.push(...structureResult.commands);
  if (structureResult.waitingForConfirmation) {
    return { commands: commands.slice(0, MAX_COMMANDS), memory };
  }

  const enemyCenter = centroid(enemy);
  const ownCenter = centroid(own);
  const enemyCounts = typeCounts(enemy);
  const ownCounts = typeCounts(own);
  const enemyCavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const enemyRanged = [...byType(enemy, "archer"), ...byType(enemy, "horsearcher")];
  const ownArchers = byType(own, "archer");
  const ownHorseArchers = byType(own, "horsearcher");
  const archerCenter = centroid(ownArchers.length ? ownArchers : ownHorseArchers);
  const closestCavalry = ownArchers.length
    ? enemyCavalry.reduce((best, unit) => Math.min(best, distance(unit, archerCenter)), Infinity)
    : Infinity;
  const cavalryNearArchers = closestCavalry < 38;
  const mode = inferMode(snapshot, own, enemy, memory);
  const flank = weakFlank(enemy);
  const gap = distance(ownCenter, enemyCenter);
  const sideForward = side === "player" ? 1 : -1;
  const target = clampTarget(snapshot, {
    x: enemyCenter.x,
    z: enemyCenter.z
  });
  const flankTarget = clampTarget(snapshot, flank);
  const lineAnchor = clampTarget(snapshot, {
    x: (ownCenter.x + enemyCenter.x) / 2,
    z: (ownCenter.z + enemyCenter.z) / 2
  });

  const lineSquad = snapshot.agentSquads?.[ROLE.line];
  if (lineSquad) {
    const lineMembers = (lineSquad.unitIds || [])
      .map((id) => snapshot.units.find((unit) => unit.id === id))
      .filter((unit) => unit && unit.side === side && !unit.dead);
    const lineQuality = average(lineMembers, (unit) => unit.formationQuality ?? 1);
    const lineFormation = mode === "cavalry-pressure" || cavalryNearArchers
      ? "square"
      : "line";
    const formation = formationCommand(snapshot, ROLE.line, lineFormation, side, serial);
    if (formation) commands.push(formation);

    let lineAction = "advance";
    let lineTarget = target;
    if (cavalryNearArchers || (mode === "cavalry-pressure" && gap < 48)) {
      lineAction = "defendArea";
      lineTarget = {
        x: ownArchers.length ? archerCenter.x : ownCenter.x,
        z: ownArchers.length ? archerCenter.z : lineAnchor.z,
        radius: 24
      };
    } else if (gap < 30) {
      lineAction = "attackMove";
      lineTarget = target;
    } else if (lineQuality < 0.58) {
      lineAction = "regroup";
      lineTarget = lineAnchor;
    }
    const order = squadOrder(
      snapshot,
      ROLE.line,
      lineAction,
      clampTarget(snapshot, lineTarget),
      side,
      serial
    );
    if (order) commands.push(order);
  }

  const guardSquad = snapshot.agentSquads?.[ROLE.guard];
  if (guardSquad) {
    const guardFormation = formationCommand(
      snapshot,
      ROLE.guard,
      "line",
      side,
      serial
    );
    if (guardFormation) commands.push(guardFormation);

    let guardAction;
    let guardTarget;
    const protectedArcher = nearest(centroid(
      (guardSquad.unitIds || [])
        .map((id) => snapshot.units.find((unit) => unit.id === id))
        .filter((unit) => unit && unit.side === side && !unit.dead)
    ), ownArchers.filter((unit) => !unit.manualControlLocked));
    if (protectedArcher && cavalryNearArchers) {
      guardAction = "protect";
      guardTarget = { unitId: protectedArcher.id };
    } else if (ownArchers.length) {
      guardAction = "defendArea";
      guardTarget = {
        x: archerCenter.x,
        z: archerCenter.z,
        radius: 18
      };
    } else if (lineSquad) {
      guardAction = gap < 34 ? "attackMove" : "defendArea";
      guardTarget = gap < 34
        ? target
        : { x: ownCenter.x, z: ownCenter.z, radius: 22 };
    } else {
      guardAction = "advance";
      guardTarget = target;
    }
    const order = squadOrder(
      snapshot,
      ROLE.guard,
      guardAction,
      guardTarget ? clampTarget(snapshot, guardTarget) : null,
      side,
      serial
    );
    if (order) commands.push(order);
  }

  const archerSquad = snapshot.agentSquads?.[ROLE.archers];
  if (archerSquad) {
    const archerFormation = formationCommand(
      snapshot,
      ROLE.archers,
      cavalryNearArchers || mode === "mobile-harassment" ? "loose" : "line",
      side,
      serial
    );
    if (archerFormation) commands.push(archerFormation);

    const armedArchers = (archerSquad.unitIds || [])
      .map((id) => snapshot.units.find((unit) => unit.id === id))
      .filter((unit) => unit && unit.side === side && !unit.dead &&
        !unit.manualControlLocked && unit.ammo > 0);
    let archerAction;
    let archerTarget;
    if (armedArchers.length) {
      const priority = cavalryNearArchers && enemyCavalry.length
        ? "cavalry"
        : enemyCounts.archer > 0
          ? "archer"
          : enemyCavalry.length
            ? "cavalry"
            : enemyCounts.sword > 0
              ? "sword"
              : "spear";
      archerAction = cavalryNearArchers
        ? "regroup"
        : "volley";
      const desiredTarget = cavalryNearArchers
        ? {
            x: archerCenter.x,
            z: archerCenter.z + sideForward * 5
          }
        : {
            x: enemyCenter.x,
            z: enemyCenter.z,
            priority,
            radius: 26
          };
      archerTarget = rememberedTarget(
        memory,
        cavalryNearArchers ? "archer-regroup" : "archer-volley",
        desiredTarget,
        serial,
        { holdDecisions: 2, refreshDistance: 7 }
      );
    } else {
      archerAction = "holdPosition";
      archerTarget = null;
    }
    const order = squadOrder(
      snapshot,
      ROLE.archers,
      archerAction,
      clampTarget(snapshot, archerTarget),
      side,
      serial
    );
    if (order) commands.push(order);
  }

  const lancerSquad = snapshot.agentSquads?.[ROLE.lancers];
  if (lancerSquad) {
    const formation = formationCommand(snapshot, ROLE.lancers, "wedge", side, serial);
    if (formation) commands.push(formation);
    const lancerMembers = (lancerSquad.unitIds || [])
      .map((id) => snapshot.units.find((unit) => unit.id === id))
      .filter((unit) => unit && unit.side === side && !unit.dead);
    const rangedThreats = enemyRanged.length > 0;
    const action = gap < 27 && mode !== "defensive-wall" && !rangedThreats
      ? "charge"
      : "flank";
    const lancerTarget = action === "flank"
      ? rememberedTarget(memory, "lancer-flank", flankTarget, serial, {
          holdDecisions: 3,
          refreshDistance: 9
        })
      : null;
    if (lancerMembers.length) {
      const order = squadOrder(
        snapshot,
        ROLE.lancers,
        action,
        action === "flank" ? lancerTarget : null,
        side,
        serial
      );
      if (order) commands.push(order);
    }
  }

  const horseSquad = snapshot.agentSquads?.[ROLE.horseArchers];
  if (horseSquad) {
    const formation = formationCommand(snapshot, ROLE.horseArchers, "loose", side, serial);
    if (formation) commands.push(formation);
    const armedHorseArchers = (horseSquad.unitIds || [])
      .map((id) => snapshot.units.find((unit) => unit.id === id))
      .filter((unit) => unit && unit.side === side && !unit.dead &&
        !unit.manualControlLocked && unit.ammo > 0);
    const horseAction = armedHorseArchers.length ? "volley" : "flank";
    const horseTarget = horseAction === "volley"
      ? rememberedTarget(memory, "horse-archer-volley", {
          x: enemyCenter.x + (mode === "cavalry-pressure" ? 18 : -18),
          z: enemyCenter.z,
          priority: enemyCounts.archer > 0 ? "archer" :
            enemyCavalry.length > 0 ? "cavalry" : "spear",
          radius: 28
        }, serial, { holdDecisions: 3, refreshDistance: 9 })
      : rememberedTarget(memory, "horse-archer-flank", flankTarget, serial, {
          holdDecisions: 3,
          refreshDistance: 9
        });
    const order = squadOrder(
      snapshot,
      ROLE.horseArchers,
      horseAction,
      horseAction === "volley" ? clampTarget(snapshot, horseTarget) :
        clampTarget(snapshot, horseTarget),
      side,
      serial
    );
    if (order) commands.push(order);
  }

  memory.lastOwnCenter = ownCenter;
  memory.lastEnemyCenter = enemyCenter;
  memory.lastOwnCounts = ownCounts;
  memory.lastEnemyCounts = enemyCounts;
  memory.lastThreatAssessment = {
    mode,
    cavalryNearArchers,
    closestCavalryToArchers: Number.isFinite(closestCavalry)
      ? closestCavalry
      : null,
    enemyCavalry: enemyCavalry.length,
    enemyRanged: enemyRanged.length,
    enemyFormationQuality: snapshot.sides?.[enemySide]?.formationQuality ?? null,
    ownFormationQuality: snapshot.sides?.[side]?.formationQuality ?? null
  };

  return { commands: commands.slice(0, MAX_COMMANDS), memory };
}
