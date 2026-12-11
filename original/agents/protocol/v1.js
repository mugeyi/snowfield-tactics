export const PROTOCOL_VERSION = 1;
export const PROTOCOL_NAME = "snowfield-agent";

export const AGENT_GROUPS = new Set([
  "all",
  "infantry",
  "cavalry",
  "spear",
  "sword",
  "archer",
  "lancer",
  "horsearcher",
  "commander"
]);

export const AGENT_ACTIONS = new Set([
  "charge",
  "line",
  "hold",
  "skirmish",
  "flank",
  "focus",
  "follow",
  "regroup",
  "volley",
  "ceasefire",
  "move"
]);

export const COMMANDER_ACTIONS = new Set([
  "move",
  "hold",
  "follow",
  "regroup"
]);

export const AGENT_FORMATIONS = new Set(["line", "wedge", "square", "loose"]);
export const TARGET_PRIORITIES = new Set([
  "nearest",
  "infantry",
  "cavalry",
  "archer",
  "spear",
  "sword",
  "lancer",
  "horsearcher"
]);

const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];

function countTypes(units, side, dead = false) {
  const counts = Object.fromEntries(TYPE_ORDER.map((type) => [type, 0]));
  for (const unit of units) {
    if (unit.side !== side || unit.dead !== dead) continue;
    counts[unit.type] = (counts[unit.type] || 0) + 1;
  }
  return counts;
}

function averagePosition(units, side) {
  const living = units.filter((unit) => unit.side === side && !unit.dead);
  if (living.length === 0) return { x: 0, z: 0 };
  return {
    x: Number((living.reduce((sum, unit) => sum + unit.x, 0) / living.length).toFixed(2)),
    z: Number((living.reduce((sum, unit) => sum + unit.z, 0) / living.length).toFixed(2))
  };
}

function sideOrders(orders = {}) {
  return Object.fromEntries(
    Object.entries(orders).map(([group, order]) => [
      group,
      order
        ? {
            action: order.action,
            target: order.target || null,
            version: order.version ?? null,
            issuedAt: order.issuedAt ?? null,
            priority: order.priority ?? 0
          }
        : null
    ])
  );
}

export function createAgentSnapshot(rawState, {
  controlledSide,
  protocolVersion = PROTOCOL_VERSION,
  agent = null
}) {
  const commanderUnits = (rawState.units || []).filter((unit) =>
    unit.type === "commander"
  );
  const units = (rawState.units || []).filter((unit) =>
    unit.type !== "commander"
  ).map((unit) => ({
    id: unit.id,
    side: unit.side,
    type: unit.type,
    group: unit.group,
    x: unit.x,
    z: unit.z,
    hp: unit.hp,
    maxHp: unit.maxHp,
    state: unit.dead
      ? "dead"
      : unit.chargePhase
        ? `charge:${unit.chargePhase}`
        : unit.attackTimer > 0
          ? "engaged"
          : "active",
    speed: unit.speed ?? 0,
    formation: unit.formation,
    formationQuality: unit.formationQuality ?? null,
    dead: unit.dead,
    ammo: unit.ammo ?? null,
    maxAmmo: unit.maxAmmo ?? (
      unit.type === "archer" || unit.type === "horsearcher" ? 40 : null
    ),
    chargePhase: unit.chargePhase ?? null,
    chargeCooldown: unit.chargeCooldown ?? null
  }));
  const casualties = rawState.casualties || { player: 0, enemy: 0 };
  const commanders = { ...(rawState.commanders || {}) };
  for (const unit of commanderUnits) {
    commanders[unit.side] = {
      id: unit.id,
      side: unit.side,
      type: "commander",
      x: unit.x,
      z: unit.z,
      hp: unit.hp,
      maxHp: unit.maxHp,
      dead: unit.dead,
      state: unit.dead ? "dead" : "active"
    };
  }
  const sides = {};
  for (const side of ["player", "enemy"]) {
    const living = units.filter((unit) => unit.side === side && !unit.dead);
    const formations = {};
    for (const unit of living) {
      formations[unit.formation] = (formations[unit.formation] || 0) + 1;
    }
    sides[side] = {
      alive: living.length,
      casualties: casualties[side] || 0,
      countByType: countTypes(units, side),
      lostByType: countTypes(units, side, true),
      currentFormations: formations,
      orders: sideOrders(rawState.orders?.[side]),
      formationQuality: rawState.formationQuality?.[side] ?? 1,
      position: averagePosition(units, side)
    };
  }
  return {
    protocol: {
      name: PROTOCOL_NAME,
      version: protocolVersion
    },
    battleId: rawState.battleId || null,
    simulationTime: rawState.elapsed ?? 0,
    simulationTick: rawState.tick ?? null,
    battlePhase: rawState.phase,
    battlefieldSize: rawState.battlefieldSize || { width: 180, depth: 180 },
    controlledSide,
    observation: {
      mode: "full-battlefield",
      fogOfWar: false
    },
    agent: agent
      ? {
          id: agent.agentId,
          name: agent.name,
          version: agent.version,
          strategy: agent.strategy,
          status: agent.status,
          bound: agent.bound
        }
      : null,
    control: { ...(rawState.control || {}) },
    sides,
    units,
    commanders,
    statistics: {
      charge: rawState.chargeMetrics || null,
      volley: rawState.volleyMetrics || null,
      collision: rawState.collisionMetrics || null,
      formationQuality: rawState.formationQuality || null,
      aiAssessment: rawState.aiAssessment || null,
      aiAssessments: rawState.aiAssessments || null
    }
  };
}

function invalid(code, message, order = null) {
  return { ok: false, code, message, order };
}

function validateTarget(target, snapshot, side) {
  if (target === null || target === undefined) return { ok: true, target: null };
  if (typeof target !== "object" || Array.isArray(target)) {
    return invalid("INVALID_TARGET", "target must be an object");
  }
  const normalized = {};
  const halfWidth = (snapshot.battlefieldSize?.width || 180) / 2;
  const halfDepth = (snapshot.battlefieldSize?.depth || 180) / 2;
  if (target.x !== undefined || target.z !== undefined) {
    if (!Number.isFinite(target.x) || !Number.isFinite(target.z)) {
      return invalid("INVALID_TARGET", "target x and z must both be finite numbers");
    }
    if (
      Math.abs(target.x) > halfWidth ||
      Math.abs(target.z) > halfDepth
    ) {
      return invalid("TARGET_OUT_OF_BOUNDS", "target area is outside the battlefield");
    }
    normalized.x = Number(target.x);
    normalized.z = Number(target.z);
  }
  if (target.priority !== undefined) {
    if (!TARGET_PRIORITIES.has(target.priority)) {
      return invalid("INVALID_TARGET", `unknown target priority: ${target.priority}`);
    }
    normalized.priority = target.priority;
  }
  if (target.type !== undefined) {
    if (!TARGET_PRIORITIES.has(target.type) || target.type === "nearest") {
      return invalid("INVALID_TARGET", `unknown target type: ${target.type}`);
    }
    normalized.type = target.type;
  }
  if (target.radius !== undefined) {
    if (!Number.isFinite(target.radius) || target.radius <= 0 || target.radius > 90) {
      return invalid("INVALID_TARGET", "target radius must be between 0 and 90");
    }
    normalized.radius = Number(target.radius);
  }
  if (target.unitId !== undefined) {
    const unit = snapshot.units.find((candidate) => candidate.id === target.unitId);
    if (!unit) return invalid("INVALID_TARGET_UNIT", `unit ${target.unitId} does not exist`);
    if (unit.dead) return invalid("INVALID_TARGET_UNIT", `unit ${target.unitId} is dead`);
    if (unit.side === side) {
      return invalid("INVALID_TARGET_UNIT", "an Agent cannot target its own unit");
    }
    normalized.unitId = unit.id;
    normalized.x = unit.x;
    normalized.z = unit.z;
    normalized.type = unit.type;
  }
  return { ok: true, target: Object.keys(normalized).length ? normalized : null };
}

export function validateAgentBatch(snapshot, side, batch) {
  if (!batch || typeof batch !== "object" || Array.isArray(batch)) {
    return {
      ok: false,
      code: "INVALID_BATCH",
      message: "batch must be an object",
      accepted: [],
      rejected: []
    };
  }
  if ((batch.protocolVersion ?? PROTOCOL_VERSION) !== PROTOCOL_VERSION) {
    return {
      ok: false,
      code: "PROTOCOL_VERSION_MISMATCH",
      message: `protocol version ${PROTOCOL_VERSION} is required`,
      accepted: [],
      rejected: []
    };
  }
  if (!batch.battleId || batch.battleId !== snapshot.battleId) {
    return {
      ok: false,
      code: "STALE_BATTLE_SESSION",
      message: "battleId does not match the active battle",
      accepted: [],
      rejected: []
    };
  }
  if (!batch.batchId || typeof batch.batchId !== "string" || batch.batchId.length > 96) {
    return {
      ok: false,
      code: "INVALID_BATCH_ID",
      message: "batchId must be a non-empty string",
      accepted: [],
      rejected: []
    };
  }
  if (!Array.isArray(batch.commands) || batch.commands.length === 0) {
    return {
      ok: false,
      code: "EMPTY_BATCH",
      message: "commands must contain at least one command",
      accepted: [],
      rejected: []
    };
  }
  if (batch.commands.length > 40) {
    return {
      ok: false,
      code: "BATCH_TOO_LARGE",
      message: "a batch may contain at most 40 commands",
      accepted: [],
      rejected: []
    };
  }

  const accepted = [];
  const rejected = [];
  const seenIds = new Set();
  for (const raw of batch.commands) {
    const command = raw && typeof raw === "object" ? raw : {};
    const clientOrderId = command.clientOrderId;
    const base = {
      clientOrderId,
      type: command.type,
      group: command.group,
      action: command.action,
      priority: Number.isFinite(command.priority) ? command.priority : 0
    };
    if (!clientOrderId || typeof clientOrderId !== "string") {
      rejected.push(invalid("INVALID_ORDER_ID", "clientOrderId is required", base));
      continue;
    }
    if (seenIds.has(clientOrderId)) {
      rejected.push(invalid("DUPLICATE_ORDER_ID", "duplicate clientOrderId in batch", base));
      continue;
    }
    seenIds.add(clientOrderId);
    if (command.side !== undefined && command.side !== side) {
      rejected.push(invalid("SIDE_MISMATCH", "an Agent may only command its assigned side", base));
      continue;
    }
    if (command.type === "formation") {
      if (command.group === "commander") {
        rejected.push(invalid("INVALID_FORMATION", "commander does not use formation commands", base));
        continue;
      }
      if (!AGENT_GROUPS.has(command.group) || !AGENT_FORMATIONS.has(command.formation)) {
        rejected.push(invalid("INVALID_FORMATION", "formation command requires valid group and formation", base));
        continue;
      }
      accepted.push({
        ...base,
        type: "formation",
        side,
        formation: command.formation
      });
      continue;
    }
    if (command.type !== "order") {
      rejected.push(invalid("INVALID_COMMAND", "only order and formation commands are accepted", base));
      continue;
    }
    if (!AGENT_GROUPS.has(command.group) || !AGENT_ACTIONS.has(command.action)) {
      rejected.push(invalid("INVALID_ORDER", "unknown group or action", base));
      continue;
    }
    if (command.group === "commander") {
      if (!["move", "hold", "follow", "regroup"].includes(command.action)) {
        rejected.push(invalid(
          "INVALID_COMMANDER_ACTION",
          "commander supports move, hold, follow and regroup",
          base
        ));
        continue;
      }
      if (snapshot.commanders?.[side]?.dead) {
        rejected.push(invalid("COMMANDER_DEAD", "the commander is dead", base));
        continue;
      }
      if (command.action === "move" &&
        (!command.target || !Number.isFinite(command.target.x) || !Number.isFinite(command.target.z))) {
        rejected.push(invalid(
          "INVALID_COMMANDER_MOVE",
          "commander move requires a target x/z position",
          base
        ));
        continue;
      }
    }
    if (command.priority !== undefined &&
      (!Number.isFinite(command.priority) || command.priority < -100 || command.priority > 100)) {
      rejected.push(invalid("INVALID_PRIORITY", "priority must be between -100 and 100", base));
      continue;
    }
    const targetResult = validateTarget(command.target, snapshot, side);
    if (!targetResult.ok) {
      rejected.push({ ...targetResult, order: base });
      continue;
    }
    accepted.push({
      ...base,
      type: "order",
      side,
      target: targetResult.target
    });
  }
  if (accepted.length === 0) {
    return {
      ok: false,
      code: "NO_VALID_COMMANDS",
      message: "no valid commands were accepted",
      accepted,
      rejected
    };
  }
  accepted.sort((first, second) => first.priority - second.priority);
  return {
    ok: true,
    accepted,
    rejected,
    protocolVersion: PROTOCOL_VERSION
  };
}

export function publicAgentSession(agent, now = Date.now(), staleAfterMs = 6000) {
  const online = agent.status !== "disconnected" &&
    now - agent.lastSeen <= staleAfterMs;
  return {
    agentId: agent.agentId,
    name: agent.name,
    version: agent.version,
    strategy: agent.strategy,
    side: agent.side,
    status: agent.status === "disconnected"
      ? "disconnected"
      : online
        ? agent.status
        : "offline",
    bound: Boolean(agent.bound),
    lastSeen: agent.lastSeen,
    lastDecisionAt: agent.lastDecisionAt,
    lastDecisionMs: agent.lastDecisionMs ?? null,
    lastOrderAt: agent.lastOrderAt,
    lastError: agent.lastError,
    protocolVersion: agent.protocolVersion ?? PROTOCOL_VERSION
  };
}
