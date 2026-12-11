/* V2 Adaptive Commander（内置策略示例）
   原文件 adaptive-v2.mjs 依赖 v2-common.mjs，此处已把用到的辅助函数内联，
   使本文件单文件零导入、可直接上传网页版 Agent 库。策略逻辑未改动。 */

function battleMemory(snapshot, context) {
  return snapshot.battleId === context.memory?.battleId
    ? { ...context.memory }
    : { battleId: snapshot.battleId, history: [] };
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

function enemyWeakFlank(enemyUnits) {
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

function enemies(snapshot) {
  return living(snapshot, snapshot.controlledSide === "player" ? "enemy" : "player");
}

function formationIfNeeded(snapshot, units, formation, context, prefix = "formation") {
  if (!units.length) return null;
  if (units.every((unit) => unit.formation === formation)) return null;
  return {
    clientOrderId: `${prefix}-d${context.decisionNumber}-${formation}`,
    type: "unit_formation",
    unitIds: units.map((unit) => unit.id),
    formation
  };
}

function living(snapshot, side = snapshot.controlledSide) {
  return (snapshot.units || []).filter((unit) => unit.side === side && !unit.dead);
}

function nearest(unit, candidates) {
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

function splitEven(units, parts = 2) {
  if (!units.length) return [];
  const result = Array.from({ length: parts }, () => []);
  units.forEach((unit, index) => result[index % parts].push(unit));
  return result.filter((group) => group.length > 0);
}

function squadOrderIfNeeded(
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

function squadUnits(snapshot, squadId) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad) return [];
  const unitIds = new Set(squad.unitIds);
  return living(snapshot).filter((unit) => unitIds.has(unit.id));
}

function syncSquads(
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

function totalAmmo(units, types = ["archer", "horsearcher"]) {
  return units
    .filter((unit) => types.includes(unit.type))
    .reduce((sum, unit) => sum + (unit.ammo || 0), 0);
}

function typeCounts(units) {
  return Object.fromEntries(TYPE_ORDER.map((type) => [
    type,
    units.filter((unit) => unit.type === type).length
  ]));
}

function targetMatches(current, desired) {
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

const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];

export const meta = {
  id: "adaptive-v2",
  name: "V2 Adaptive Commander",
  version: "1.1.0",
  protocolVersion: 2,
  description: "Battlefield-behavior inference, target persistence and plan reassessment."
};

function inferBehavior(snapshot, own, enemy, memory) {
  const enemyCounts = typeCounts(enemy);
  const center = centroid(enemy);
  const ownCenter = centroid(own);
  const last = memory.lastEnemyCenter || center;
  const motion = distance(center, last);
  const dispersion = enemy.length
    ? enemy.reduce((sum, unit) => sum + distance(unit, center), 0) / enemy.length
    : 0;
  const cavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const cavalrySpeed = cavalry.length
    ? cavalry.reduce((sum, unit) => sum + (unit.speed || 0), 0) / cavalry.length
    : 0;
  const charging = cavalry.some((unit) => unit.chargePhase);
  const facingToward = enemy.filter((unit) => {
    const dx = ownCenter.x - unit.x;
    const dz = ownCenter.z - unit.z;
    const magnitude = Math.hypot(dx, dz) || 1;
    return ((unit.facing?.x || 0) * dx + (unit.facing?.z || 0) * dz) / magnitude > 0.45;
  }).length / Math.max(1, enemy.length);
  const formationQuality = snapshot.sides?.enemy?.formationQuality ?? 0.5;

  let mode = "frontal_assault";
  if (charging || (cavalry.length > enemy.length * 0.28 && cavalrySpeed > 1.5)) {
    mode = "cavalry_flank";
  } else if (enemyCounts.horsearcher > enemy.length * 0.18 && motion > 1.2) {
    mode = "mobile_harass";
  } else if (dispersion > 28) {
    mode = "split_attack";
  } else if (enemyCounts.archer > enemy.length * 0.28 && formationQuality > 0.58) {
    mode = "ranged_attrition";
  } else if (
    formationQuality > 0.78 &&
    motion < 0.8 &&
    facingToward > 0.55
  ) {
    mode = "defensive_wall";
  }
  memory.lastBehaviorEvidence = {
    mode,
    enemyCounts,
    motion,
    dispersion,
    cavalryCount: cavalry.length,
    cavalrySpeed,
    charging,
    facingToward,
    formationQuality
  };
  return mode;
}

function desiredSquads(own, mode) {
  const spear = byType(own, "spear");
  const sword = byType(own, "sword");
  const archer = byType(own, "archer");
  const lancer = byType(own, "lancer");
  const horsearcher = byType(own, "horsearcher");
  const squads = {};
  let screen = spear;
  let antiCav = [];
  if (mode === "cavalry_flank" && spear.length >= 4) {
    const groups = splitEven(spear, 4);
    screen = [...(groups[0] || []), ...(groups[1] || []), ...(groups[2] || [])];
    antiCav = groups[3] || [];
  }
  if (screen.length) squads["adap-spear-screen"] = {
    name: "Adaptive Spear Screen",
    units: screen
  };
  if (antiCav.length) squads["adap-anti-cavalry"] = {
    name: "Adaptive Anti-Cavalry Detachment",
    units: antiCav
  };
  if (sword.length) squads["adap-shield-guard"] = {
    name: "Adaptive Shield Guard",
    units: sword
  };
  if (archer.length) squads["adap-archer-core"] = {
    name: "Adaptive Archer Core",
    units: archer
  };
  const lancerGroups = mode === "ranged_attrition"
    ? splitEven(lancer, 2)
    : lancer.length ? [lancer] : [];
  lancerGroups.forEach((units, index) => {
    squads[lancerGroups.length === 1 ? "adap-mobile-reserve" : `adap-mobile-reserve-${index + 1}`] = {
      name: lancerGroups.length === 1
        ? "Adaptive Mobile Reserve"
        : `Adaptive Mobile Reserve ${index + 1}`,
      units
    };
  });
  if (horsearcher.length) squads["adap-horse-screen"] = {
    name: "Adaptive Horse Screen",
    units: horsearcher
  };
  return squads;
}

function reserveSquadIds(snapshot) {
  return Object.keys(snapshot.agentSquads || {})
    .filter((squadId) => squadId.startsWith("adap-mobile-reserve"))
    .sort();
}

function persistentTarget(memory, key, desired, context, {
  holdDecisions = 3,
  refreshDistance = 8
} = {}) {
  if (!desired || typeof desired !== "object") return desired;
  memory.persistentTargets ||= {};
  const previous = memory.persistentTargets[key];
  const hasPosition = Number.isFinite(desired.x) && Number.isFinite(desired.z);
  const moved = previous && hasPosition
    ? distance(previous.target, desired)
    : Infinity;
  const age = previous
    ? Math.max(0, Number(context.decisionNumber || 0) - previous.decision)
    : Infinity;
  const targetChanged =
    !previous ||
    (desired.unitId !== undefined &&
      previous.target.unitId !== desired.unitId) ||
    (desired.priority !== undefined &&
      previous.target.priority !== desired.priority) ||
    (hasPosition && age >= holdDecisions && moved > refreshDistance);
  if (targetChanged) {
    memory.persistentTargets[key] = {
      decision: context.decisionNumber,
      target: { ...desired }
    };
    return { ...desired };
  }
  return { ...previous.target };
}

export function decide(snapshot, context) {
  const memory = battleMemory(snapshot, context);
  const own = living(snapshot);
  const enemy = enemies(snapshot);
  if (!own.length || !enemy.length) return { commands: [], memory };
  const reasons = [];
  const reason = (code, values = {}) => reasons.push({ code, values });

  const observed = inferBehavior(snapshot, own, enemy, memory);
  const history = [...(memory.history || []), observed].slice(-6);
  memory.history = history;
  const recent = history.slice(-3);
  const consistent = recent.length >= 3 && recent.every((mode) => mode === recent[0]);
  const previousMode = memory.mode;
  if (consistent && memory.mode !== recent[0]) {
    memory.mode = recent[0];
    memory.modeChangedAt = context.decisionNumber;
  }
  memory.mode ||= observed;
  memory.observedBehavior = observed;
  const behaviorEvidence = memory.lastBehaviorEvidence || {};
  reason("behavior_inferred", {
    observed,
    consecutiveObservations: consistent ? recent.length : 0,
    enemyFormationQuality: behaviorEvidence.formationQuality ?? null,
    enemyMotion: behaviorEvidence.motion ?? null,
    enemyDispersion: behaviorEvidence.dispersion ?? null,
    enemyCavalry: behaviorEvidence.cavalryCount ?? null,
    enemyCavalrySpeed: behaviorEvidence.cavalrySpeed ?? null,
    enemyCavalryCharging: behaviorEvidence.charging ?? null,
    enemyFacingTowardOwnRatio: behaviorEvidence.facingToward ?? null,
    enemyArchers: behaviorEvidence.enemyCounts?.archer ?? null,
    enemyHorseArchers: behaviorEvidence.enemyCounts?.horsearcher ?? null
  });
  if (consistent && previousMode && previousMode !== recent[0]) {
    reason("tactical_state_changed", {
      previousMode,
      nextMode: recent[0]
    });
  }

  const enemyHp = enemy.reduce((sum, unit) => sum + unit.hp, 0);
  const ownHp = own.reduce((sum, unit) => sum + unit.hp, 0);
  if (Number.isFinite(memory.lastEnemyHp)) {
    if (enemyHp >= memory.lastEnemyHp - 0.5) memory.noProgress =
      (memory.noProgress || 0) + 1;
    else memory.noProgress = 0;
  } else {
    memory.noProgress = 0;
  }
  memory.lastEnemyHp = enemyHp;
  if ((memory.noProgress || 0) >= 4) {
    memory.forceEngagement = true;
    memory.noProgress = 0;
    reason("forced_engagement_no_progress", {
      thresholdDecisions: 4,
      enemyHp
    });
  }
  if (enemyHp < (memory.engagementTargetHp || Infinity) * 0.82) {
    memory.forceEngagement = false;
  }
  memory.engagementTargetHp = enemyHp;

  const commands = [];
  memory.lastDecisionTrace = {
    tacticalState: memory.mode,
    observedBehavior: observed,
    reasons: [...reasons],
    values: {
      ownHp,
      enemyHp,
      enemyFormationQuality: snapshot.sides?.enemy?.formationQuality ?? null
    }
  };
  if (syncSquads(
    snapshot,
    desiredSquads(own, memory.mode),
    context,
    commands,
    "adap",
    { forceReorg: Boolean(previousMode && previousMode !== memory.mode) }
  )) {
    return { commands, memory };
  }

  const enemyCenter = centroid(enemy);
  const ownCenter = centroid(own);
  const enemyCounts = typeCounts(enemy);
  const archers = squadUnits(snapshot, "adap-archer-core");
  const archerCenter = centroid(archers);
  const enemyCavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const closeCavalry = enemyCavalry.filter((unit) =>
    distance(unit, archerCenter) < 38
  );
  const mode = memory.forceEngagement ? "forced_engagement" : memory.mode;
  const observedWeak = enemyWeakFlank(enemy);
  const weak = persistentTarget(memory, "engagement-point", observedWeak, context, {
    holdDecisions: 3,
    refreshDistance: 8
  });
  if (weak.x !== observedWeak.x || weak.z !== observedWeak.z) {
    reason("engagement_point_persisted", {
      observed: { x: observedWeak.x, z: observedWeak.z },
      retained: { x: weak.x, z: weak.z }
    });
  }
  if (closeCavalry.length > 0) {
    reason("ranged_units_need_protection", {
      threateningCavalry: closeCavalry.length,
      distanceThreshold: 38
    });
  }
  if (mode === "cavalry_flank") {
    reason("cavalry_attack_opportunity", {
      enemyCavalry: enemyCavalry.length
    });
  }
  reason("target_flank_selected", {
    x: weak.x,
    z: weak.z
  });

  const formationPlan = [
    ["adap-spear-screen", [
      "cavalry_flank",
      "forced_engagement"
    ].includes(mode) ? "square" : mode === "defensive_wall" ? "wedge" : "line"],
    ["adap-anti-cavalry", "square"],
    ["adap-shield-guard", mode === "defensive_wall" ? "wedge" : "line"],
    ["adap-archer-core", [
      "ranged_attrition",
      "mobile_harass"
    ].includes(mode) ? "loose" : "line"],
    ["adap-horse-screen", "loose"]
  ];
  for (const [squadId, formation] of formationPlan) {
    const command = formationIfNeeded(
      snapshot,
      squadUnits(snapshot, squadId),
      formation,
      context,
      `adap-${squadId}`
    );
    if (command) commands.push(command);
  }

  let spearAction = "holdPosition";
  let spearTarget = null;
  if (mode === "defensive_wall" || mode === "forced_engagement") {
    spearAction = "attackMove";
    spearTarget = {
      x: weak.x,
      z: weak.z - (snapshot.controlledSide === "player" ? 8 : -8)
    };
  } else if (mode === "mobile_harass" || mode === "split_attack") {
    spearAction = "defendArea";
    spearTarget = { x: ownCenter.x, z: ownCenter.z, radius: 22 };
  }
  const spearOrder = squadOrderIfNeeded(
    snapshot,
    "adap-spear-screen",
    spearAction,
    spearTarget,
    context,
    "adap",
    `spear-${mode}`
  );
  if (spearOrder) commands.push(spearOrder);

  const antiCav = squadUnits(snapshot, "adap-anti-cavalry");
  if (antiCav.length) {
    const anchor = persistentTarget(
      memory,
      "anti-cavalry-anchor",
      { x: archerCenter.x, z: archerCenter.z, radius: 16 },
      context,
      { holdDecisions: 3, refreshDistance: 8 }
    );
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-anti-cavalry",
      "defendArea",
      anchor,
      context,
      "adap",
      "anti-cavalry"
    );
    if (command) commands.push(command);
  }

  const shields = squadUnits(snapshot, "adap-shield-guard");
  if (shields.length) {
    const protectedArcher = archers.length
      ? nearest(centroid(shields), archers)
      : null;
    const action = closeCavalry.length && protectedArcher
      ? "protect"
      : mode === "defensive_wall" || mode === "forced_engagement"
        ? "attackMove"
        : "defendArea";
    if (action === "protect" && protectedArcher) {
      reason("shield_guard_assigned_to_archer", {
        archerUnitId: protectedArcher.id,
        threateningCavalry: closeCavalry.length
      });
    }
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-shield-guard",
      action,
      action === "protect"
        ? { unitId: protectedArcher.id }
        : action === "attackMove"
          ? { x: weak.x, z: weak.z }
          : { x: ownCenter.x, z: ownCenter.z, radius: 19 },
      context,
      "adap",
      `shield-${mode}`
    );
    if (command) commands.push(command);
  }

  if (archers.length && totalAmmo(archers) > 0) {
    const priority = [
      "cavalry_flank",
      "mobile_harass"
    ].includes(mode)
      ? "cavalry"
      : mode === "ranged_attrition"
        ? "archer"
        : mode === "defensive_wall"
          ? "infantry"
          : enemyCounts.archer
            ? "archer"
            : "sword";
    reason("archer_target_priority_selected", {
      priority,
      mode,
      enemyCavalry: enemyCavalry.length,
      closeCavalry: closeCavalry.length
    });
    if (closeCavalry.length) {
      reason("archer_regroup_due_to_cavalry", {
        threateningCavalry: closeCavalry.length,
        distanceThreshold: 38
      });
    }
    const action = closeCavalry.length ? "regroup" : "volley";
    const desiredTarget = closeCavalry.length
      ? {
          x: archerCenter.x,
          z: archerCenter.z + (snapshot.controlledSide === "player" ? 5 : -5)
        }
      : {
          x: enemyCenter.x,
          z: enemyCenter.z,
          priority,
          radius: 25
        };
    const archerTarget = persistentTarget(
      memory,
      closeCavalry.length ? "archer-regroup" : "archer-fire",
      desiredTarget,
      context,
      {
        holdDecisions: 2,
        refreshDistance: 7
      }
    );
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-archer-core",
      action,
      archerTarget,
      context,
      "adap",
      `arsenal-${priority}`
    );
    if (command) commands.push(command);
  } else {
    reason("archer_ammo_exhausted", {
      archerCount: archers.length,
      remainingAmmo: totalAmmo(archers)
    });
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-archer-core",
      "holdPosition",
      null,
      context,
      "adap",
      "arsenal-empty"
    );
    if (command) commands.push(command);
  }

  const reserveIds = reserveSquadIds(snapshot);
  for (const [index, squadId] of reserveIds.entries()) {
    const units = squadUnits(snapshot, squadId);
    if (!units.length) continue;
    const target = mode === "ranged_attrition" || mode === "forced_engagement"
      ? {
          x: enemyCenter.x + (index % 2 === 0 ? -22 : 22),
          z: enemyCenter.z
        }
      : {
          x: ownCenter.x,
          z: ownCenter.z,
          radius: 20
        };
    if (mode === "ranged_attrition" || mode === "forced_engagement") {
      reason("reserve_flank_selected", {
        squadId,
        target,
        mode
      });
    }
    const command = squadOrderIfNeeded(
      snapshot,
      squadId,
      mode === "ranged_attrition" || mode === "forced_engagement"
        ? "flank"
        : "defendArea",
      target,
      context,
      "adap",
      `reserve-${mode}-${index}`
    );
    if (command) commands.push(command);
  }

  const horse = squadUnits(snapshot, "adap-horse-screen");
  if (horse.length) {
    const ammo = totalAmmo(horse, ["horsearcher"]);
    if (ammo <= 0) {
      reason("horse_archer_ammo_exhausted", {
        horseArcherCount: horse.length
      });
    }
    const action = ammo > 0 ? "volley" : "flank";
    const desiredTarget = ammo > 0
      ? {
          x: enemyCenter.x + (mode === "cavalry_flank" ? 20 : -20),
          z: enemyCenter.z,
          priority: mode === "cavalry_flank" ? "lancer" : "archer",
          radius: 26
        }
      : { x: enemyCenter.x, z: enemyCenter.z };
    const horseTarget = persistentTarget(
      memory,
      ammo > 0 ? "horse-fire" : "horse-charge",
      desiredTarget,
      context,
      {
        holdDecisions: 3,
        refreshDistance: 9
      }
    );
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-horse-screen",
      action,
      horseTarget,
      context,
      "adap",
      "horse-screen"
    );
    if (command) commands.push(command);
  }

  memory.lastEnemyCenter = enemyCenter;
  memory.lastOwnCenter = ownCenter;
  memory.lastArcherHp = archers.reduce((sum, unit) => sum + unit.hp, 0);
  memory.lastDecisionTrace = {
    tacticalState: mode,
    observedBehavior: observed,
    reasons,
    values: {
      ownHp,
      enemyHp,
      enemyFormationQuality: snapshot.sides?.enemy?.formationQuality ?? null,
      closeCavalry: closeCavalry.length,
      targetFlank: weak
    }
  };
  return { commands: commands.slice(0, 40), memory };
}
