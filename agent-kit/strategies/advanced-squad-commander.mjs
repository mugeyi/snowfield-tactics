export const meta = {
  id: "advanced-squad-commander",
  name: "Advanced Squad Commander",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Mixed-unit persistent squads, protection, flanking and adaptive archery."
};

const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];
const SQUAD_NAMES = {
  "spear-center": "长枪中央防线",
  "sword-guard": "刀盾保护队",
  "archer-rear": "弓兵后方火力队",
  "lancer-flank": "枪骑兵侧翼突击队",
  "horse-archer-mobile": "弓骑兵机动队",
  "lancer-left": "左翼枪骑兵",
  "lancer-right": "右翼枪骑兵"
};

function living(snapshot, side) {
  return (snapshot.units || []).filter((unit) => unit.side === side && !unit.dead);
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

function nearestUnit(unit, candidates) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = Math.hypot(candidate.x - unit.x, candidate.z - unit.z);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function commandId(context, label) {
  return `advanced-d${context.decisionNumber}-${label}`;
}

function targetMatches(orderTarget, desired) {
  if (!orderTarget || !desired) return !orderTarget && !desired;
  if (desired.unitId !== undefined) return orderTarget.unitId === desired.unitId;
  const closePosition =
    Math.abs((orderTarget.x ?? 0) - (desired.x ?? 0)) < 4 &&
    Math.abs((orderTarget.z ?? 0) - (desired.z ?? 0)) < 4;
  const samePriority =
    (orderTarget.priority ?? orderTarget.type ?? null) ===
    (desired.priority ?? desired.type ?? null);
  return closePosition && samePriority;
}

function needsOrder(squad, action, target) {
  const units = squad.units || [];
  return units.some((unit) =>
    unit.currentOrder?.action !== action ||
    !targetMatches(unit.currentOrder?.target, target)
  );
}

function squadCommand(snapshot, squadId, action, target, context, suffix = action) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad) return null;
  const units = living(snapshot, snapshot.controlledSide)
    .filter((unit) => squad.unitIds.includes(unit.id));
  if (!units.length || !needsOrder({ units }, action, target)) return null;
  return {
    clientOrderId: commandId(context, `${squadId}-${suffix}`),
    type: "squad_order",
    squadId,
    action,
    ...(target ? { target } : {})
  };
}

function desiredSquads(players, memory) {
  const squads = {};
  const spear = byType(players, "spear");
  const sword = byType(players, "sword");
  const archer = byType(players, "archer");
  const lancer = byType(players, "lancer");
  const horsearcher = byType(players, "horsearcher");
  if (spear.length) squads["spear-center"] = spear;
  if (sword.length) squads["sword-guard"] = sword;
  if (archer.length) squads["archer-rear"] = archer;
  if (lancer.length) {
    if (memory.splitLancers && lancer.length > 0) {
      const middle = Math.ceil(lancer.length / 2);
      squads["lancer-left"] = lancer.slice(0, middle);
      squads["lancer-right"] = lancer.slice(middle);
    } else {
      squads["lancer-flank"] = lancer;
    }
  }
  if (horsearcher.length) squads["horse-archer-mobile"] = horsearcher;
  return squads;
}

function syncSquads(snapshot, desired, context, commands) {
  const existing = snapshot.agentSquads || {};
  for (const squadId of Object.keys(existing)) {
    if (!desired[squadId]) {
      commands.push({
        clientOrderId: commandId(context, `delete-${squadId}`),
        type: "squad_delete",
        squadId
      });
    }
  }
  for (const [squadId, units] of Object.entries(desired)) {
    const unitIds = units.map((unit) => unit.id);
    const squad = existing[squadId];
    if (!squad) {
      commands.push({
        clientOrderId: commandId(context, `create-${squadId}`),
        type: "squad_create",
        squadId,
        name: SQUAD_NAMES[squadId] || squadId,
        unitIds
      });
    } else if (
      squad.unitIds.length !== unitIds.length ||
      squad.unitIds.some((unitId) => !unitIds.includes(unitId))
    ) {
      commands.push({
        clientOrderId: commandId(context, `update-${squadId}`),
        type: "squad_update",
        squadId,
        name: SQUAD_NAMES[squadId] || squad.name,
        unitIds
      });
    }
  }
}

function issueTacticalOrders(snapshot, context, commands, memory) {
  const side = snapshot.controlledSide;
  const own = living(snapshot, side);
  const enemies = living(snapshot, side === "player" ? "enemy" : "player");
  if (!enemies.length) return;
  const enemyCenter = centroid(enemies);
  const enemyArchers = byType(enemies, "archer");
  const enemyCavalry = [...byType(enemies, "lancer"), ...byType(enemies, "horsearcher")];
  const ownArchers = byType(own, "archer");
  const archerCenter = centroid(ownArchers);
  const threatToArchers = ownArchers.length
    ? nearestUnit({ x: archerCenter.x, z: archerCenter.z }, enemyCavalry)
    : null;

  const spear = squadCommand(snapshot, "spear-center", "holdPosition", null, context);
  if (spear) commands.push(spear);

  const swordUnits = snapshot.agentSquads?.["sword-guard"]?.unitIds || [];
  const guard = own.find((unit) => swordUnits.includes(unit.id) && unit.type === "sword");
  const protectedArcher = guard && ownArchers.length
    ? nearestUnit(guard, ownArchers)
    : null;
  const sword = protectedArcher && threatToArchers &&
      Math.hypot(threatToArchers.x - archerCenter.x, threatToArchers.z - archerCenter.z) < 42
    ? squadCommand(
        snapshot,
        "sword-guard",
        "protect",
        { unitId: protectedArcher.id },
        context
      )
    : squadCommand(
        snapshot,
        "sword-guard",
        "defendArea",
        {
          x: archerCenter.x,
          z: archerCenter.z,
          radius: 16
        },
        context
      );
  if (sword) commands.push(sword);

  const archerSquad = snapshot.agentSquads?.["archer-rear"];
  const archerQuality = archerSquad
    ? archerSquad.unitIds
        .map((id) => snapshot.units.find((unit) => unit.id === id))
        .filter(Boolean)
        .reduce((sum, unit) => sum + (unit.formationQuality ?? 1), 0) /
      Math.max(1, archerSquad.unitIds.length)
    : 1;
  const priority = enemyArchers.length
    ? "archer"
    : enemyCavalry.length
      ? (enemyCavalry[0].type === "lancer" ? "lancer" : "horsearcher")
      : "sword";
  const archer = archerQuality < 0.58
    ? squadCommand(
        snapshot,
        "archer-rear",
        "regroup",
        { x: archerCenter.x, z: archerCenter.z },
        context
      )
    : squadCommand(
        snapshot,
        "archer-rear",
        "volley",
        {
          x: enemyCenter.x,
          z: enemyCenter.z,
          priority,
          radius: 24
        },
        context
      );
  if (archer) commands.push(archer);

  const weakSide = enemies.reduce(
    (sum, unit) => {
      if (unit.x < enemyCenter.x) sum.left += 1;
      else sum.right += 1;
      return sum;
    },
    { left: 0, right: 0 }
  );
  const flankX = weakSide.left <= weakSide.right
    ? enemyCenter.x - 24
    : enemyCenter.x + 24;
  for (const squadId of ["lancer-flank", "lancer-left", "lancer-right"]) {
    if (
      (memory.splitLancers && squadId === "lancer-flank") ||
      (!memory.splitLancers && squadId !== "lancer-flank")
    ) continue;
    const lancer = squadCommand(
      snapshot,
      squadId,
      "flank",
      {
        x: Math.max(-80, Math.min(80, flankX)),
        z: Math.max(-80, Math.min(80, enemyCenter.z))
      },
      context
    );
    if (lancer) commands.push(lancer);
  }

  const horseArcher = squadCommand(
    snapshot,
    "horse-archer-mobile",
    "volley",
    {
      x: enemyCenter.x,
      z: enemyCenter.z,
      priority: enemyCavalry.length ? "horsearcher" : "archer",
      radius: 28
    },
    context
  );
  if (horseArcher) commands.push(horseArcher);
}

export function decide(snapshot, context) {
  const memory = snapshot.battleId === context.memory?.battleId
    ? { ...context.memory }
    : { battleId: snapshot.battleId };
  const players = living(snapshot, snapshot.controlledSide);
  if (!players.length) return { commands: [], memory };

  if (!memory.splitLancers) {
    const lancers = byType(players, "lancer");
    const enemies = living(snapshot, snapshot.controlledSide === "player" ? "enemy" : "player");
    const archerShare = enemies.length
      ? byType(enemies, "archer").length / enemies.length
      : 0;
    if (
      context.decisionNumber > 2 &&
      lancers.length >= 8 &&
      archerShare >= 0.12
    ) {
      memory.splitLancers = true;
    }
  }

  const desired = desiredSquads(players, memory);
  if (memory.splitLancers) {
    delete desired["lancer-flank"];
    delete desired["lancer-left"];
    delete desired["lancer-right"];
    const existingSplit = ["lancer-left", "lancer-right"]
      .map((squadId) => snapshot.agentSquads?.[squadId])
      .filter(Boolean);
    for (const squadId of ["lancer-left", "lancer-right"]) {
      const existing = snapshot.agentSquads?.[squadId];
      if (!existing) continue;
      desired[squadId] = existing.unitIds
        .map((unitId) => players.find((unit) => unit.id === unitId))
        .filter(Boolean);
      if (desired[squadId].length === 0) delete desired[squadId];
    }
    if (existingSplit.length === 0) {
      const lancers = byType(players, "lancer");
      if (lancers.length > 0) {
        const middle = Math.ceil(lancers.length / 2);
        desired["lancer-left"] = lancers.slice(0, middle);
        if (lancers.length > middle) {
          desired["lancer-right"] = lancers.slice(middle);
        }
      }
    }
  }
  const commands = [];
  syncSquads(snapshot, desired, context, commands);
  issueTacticalOrders(snapshot, context, commands, memory);
  return {
    commands: commands.slice(0, 36),
    memory
  };
}
