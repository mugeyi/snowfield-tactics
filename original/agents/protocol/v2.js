import {
  AGENT_FORMATIONS,
  COMMANDER_ACTIONS,
  PROTOCOL_NAME,
  TARGET_PRIORITIES,
  createAgentSnapshot
} from "./v1.js";
import { UNIT_COMMANDS } from "../../src/command-core.js";

export const PROTOCOL_VERSION = 2;
export const MAX_UNIT_IDS = 500;
export const MAX_AGENT_SQUADS = 16;
export const UNIT_ACTIONS = new Set(Object.keys(UNIT_COMMANDS));
export const COMMANDER_COMMAND_TYPE = "commander_order";
export const SQUAD_ID_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

function compactOrder(order) {
  if (!order) return null;
  return {
    action: order.action,
    target: order.target || null,
    targetUnitId: order.targetUnitId ?? order.target?.unitId ?? null,
    version: order.version ?? null,
    source: order.source ?? null,
    agentId: order.agentId ?? null,
    issuedAt: order.issuedAt ?? null,
    formation: order.formation ?? null,
    direction: order.direction || null,
    unitIds: Array.isArray(order.unitIds) ? [...order.unitIds] : []
  };
}

function normalizeSquads(rawSquads = {}) {
  return Object.fromEntries(
    Object.entries(rawSquads).map(([squadId, squad]) => [
      squadId,
      {
        squadId,
        name: squad.name || squadId,
        unitIds: Array.isArray(squad.unitIds)
          ? squad.unitIds.filter(Number.isInteger)
          : [],
        createdAt: squad.createdAt ?? null,
        updatedAt: squad.updatedAt ?? null
      }
    ])
  );
}

export function createAgentV2Snapshot(rawState, {
  controlledSide,
  agent = null
} = {}) {
  const base = createAgentSnapshot(rawState, {
    controlledSide,
    protocolVersion: PROTOCOL_VERSION,
    agent
  });
  const rawById = new Map((rawState.units || []).map((unit) => [unit.id, unit]));
  const ownOrders = rawState.unitOrders?.[controlledSide] || {};
  const manualControl = {
    player: new Set(rawState.manualControl?.player || []),
    enemy: new Set(rawState.manualControl?.enemy || [])
  };
  const squads = agent?.agentId
    ? normalizeSquads(rawState.agentSquads?.[controlledSide]?.[agent.agentId])
    : {};
  const unitSquads = new Map();
  for (const squad of Object.values(squads)) {
    for (const unitId of squad.unitIds) {
      const list = unitSquads.get(unitId) || [];
      list.push(squad.squadId);
      unitSquads.set(unitId, list);
    }
  }

  base.units = base.units.map((unit) => {
    const raw = rawById.get(unit.id) || {};
    const individualOrder = ownOrders[String(unit.id)] || ownOrders[unit.id] || null;
    return {
      ...unit,
      formationTarget: raw.formationTarget || null,
      facing: raw.facing || null,
      currentOrder: compactOrder(raw.currentOrder || individualOrder),
      orderVersion: raw.orderVersion ?? individualOrder?.version ?? null,
      orderSource: raw.orderSource ?? individualOrder?.source ?? null,
      manualControlLocked: manualControl[unit.side]?.has(unit.id) || false,
      squadIds: unit.side === controlledSide
        ? [...(unitSquads.get(unit.id) || [])]
        : []
    };
  });
  base.agentSquads = squads;
  base.manualControl = [...manualControl[controlledSide]];
  for (const side of ["player", "enemy"]) {
    const commander = base.commanders?.[side];
    if (!commander) continue;
    const order = rawState.orders?.[side]?.commander ||
      rawState.commanderOrders?.[side] ||
      commander.currentOrder ||
      null;
    base.commanders[side] = {
      ...commander,
      side,
      currentOrder: compactOrder(order),
      orderVersion: order?.version ?? null,
      orderSource: order?.source ?? null
    };
  }
  base.capabilities = {
    commanderOrders: true,
    unitOrders: true,
    unitFormations: true,
    persistentSquads: true,
    maxUnitsPerCommand: MAX_UNIT_IDS,
    maxSquads: MAX_AGENT_SQUADS,
    atomicBatches: true
  };
  return base;
}

function invalid(code, message, order = null) {
  return { ok: false, code, message, order };
}

function validateBatchEnvelope(batch) {
  if (!batch || typeof batch !== "object" || Array.isArray(batch)) {
    return invalid("INVALID_BATCH", "batch must be an object");
  }
  if (Number(batch.protocolVersion) !== PROTOCOL_VERSION) {
    return invalid(
      "PROTOCOL_VERSION_MISMATCH",
      `protocol version ${PROTOCOL_VERSION} is required`
    );
  }
  if (!batch.battleId || typeof batch.battleId !== "string") {
    return invalid("INVALID_BATTLE_ID", "battleId is required");
  }
  if (!batch.batchId || typeof batch.batchId !== "string" || batch.batchId.length > 96) {
    return invalid("INVALID_BATCH_ID", "batchId must be a non-empty string");
  }
  if (!Array.isArray(batch.commands) || batch.commands.length === 0) {
    return invalid("EMPTY_BATCH", "commands must contain at least one command");
  }
  if (batch.commands.length > 40) {
    return invalid("BATCH_TOO_LARGE", "a batch may contain at most 40 commands");
  }
  return null;
}

function selectionError(snapshot, side, unitIds) {
  if (!Array.isArray(unitIds) || unitIds.length === 0) {
    return invalid("INVALID_UNIT_IDS", "unitIds must be a non-empty array");
  }
  if (unitIds.length > MAX_UNIT_IDS) {
    return invalid(
      "UNIT_SELECTION_TOO_LARGE",
      `unitIds may contain at most ${MAX_UNIT_IDS} units`
    );
  }
  if (unitIds.some((id) => !Number.isInteger(id))) {
    return invalid("INVALID_UNIT_ID", "every unit ID must be an integer");
  }
  if (new Set(unitIds).size !== unitIds.length) {
    return invalid("DUPLICATE_UNIT_ID", "unitIds must not contain duplicates");
  }
  for (const unitId of unitIds) {
    const unit = snapshot.units.find((candidate) => candidate.id === unitId);
    if (!unit) return invalid("INVALID_UNIT_ID", `unit ${unitId} does not exist`);
    if (unit.side !== side) {
      return invalid("UNIT_SIDE_MISMATCH", `unit ${unitId} belongs to another side`);
    }
    if (unit.dead) return invalid("UNIT_DEAD", `unit ${unitId} is dead`);
    if (unit.manualControlLocked) {
      return invalid(
        "UNIT_MANUAL_CONTROLLED",
        `unit ${unitId} is locked by manual player control`
      );
    }
  }
  return null;
}

function validateTarget(target, snapshot, side, action) {
  const profile = UNIT_COMMANDS[action];
  if (!profile) return invalid("INVALID_UNIT_ACTION", `unknown action: ${action}`);
  if (profile.target === "none") {
    if (target !== null && target !== undefined) {
      return invalid("UNEXPECTED_TARGET", `${action} does not accept a target`);
    }
    return { ok: true, target: null };
  }
  if (action === "prioritize") {
    if (!target || typeof target !== "object" || Array.isArray(target)) {
      return invalid("INVALID_PRIORITY_TARGET", "prioritize requires an object target");
    }
    const priority = target.priority ?? target.type;
    if (!TARGET_PRIORITIES.has(priority) || priority === "nearest") {
      return invalid(
        "INVALID_PRIORITY_TARGET",
        "prioritize requires a concrete target type"
      );
    }
    return {
      ok: true,
      target: {
        priority,
        type: priority
      }
    };
  }
  if (profile.target === "enemy" || profile.target === "ally") {
    if (!target || !Number.isInteger(target.unitId)) {
      return invalid(
        "INVALID_TARGET_UNIT",
        `${action} requires target.unitId`
      );
    }
    const unit = snapshot.units.find((candidate) => candidate.id === target.unitId);
    if (!unit) {
      return invalid("INVALID_TARGET_UNIT", `unit ${target.unitId} does not exist`);
    }
    if (unit.dead) {
      return invalid("INVALID_TARGET_UNIT", `unit ${target.unitId} is dead`);
    }
    if (profile.target === "enemy" && unit.side === side) {
      return invalid("INVALID_TARGET_UNIT", "target must be an enemy unit");
    }
    if (profile.target === "ally" && unit.side !== side) {
      return invalid("INVALID_TARGET_UNIT", "target must be a friendly unit");
    }
    return {
      ok: true,
      target: {
        unitId: unit.id,
        x: unit.x,
        z: unit.z,
        type: unit.type
      }
    };
  }
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.z)) {
    return invalid(
      "INVALID_TARGET",
      `${action} requires finite target x and z coordinates`
    );
  }
  const halfWidth = (snapshot.battlefieldSize?.width || 180) / 2;
  const halfDepth = (snapshot.battlefieldSize?.depth || 180) / 2;
  if (Math.abs(target.x) > halfWidth || Math.abs(target.z) > halfDepth) {
    return invalid("TARGET_OUT_OF_BOUNDS", "target area is outside the battlefield");
  }
  const normalized = {
    x: Number(target.x),
    z: Number(target.z)
  };
  if (target.priority !== undefined) {
    if (!TARGET_PRIORITIES.has(target.priority)) {
      return invalid("INVALID_TARGET", "unknown target priority");
    }
    normalized.priority = target.priority;
  }
  if (target.radius !== undefined) {
    if (!Number.isFinite(target.radius) || target.radius <= 0 || target.radius > 90) {
      return invalid("INVALID_TARGET", "target radius must be between 0 and 90");
    }
    normalized.radius = Number(target.radius);
  }
  return { ok: true, target: normalized };
}

function validateUnitAction(snapshot, side, unitIds, action, target) {
  const selection = selectionError(snapshot, side, unitIds);
  if (selection) return selection;
  if (!UNIT_ACTIONS.has(action)) {
    return invalid("INVALID_UNIT_ACTION", `unknown action: ${action}`);
  }
  if (["volley", "fireAtWill", "ceasefire"].includes(action)) {
    const ranged = unitIds
      .map((id) => snapshot.units.find((unit) => unit.id === id))
      .filter((unit) =>
        unit &&
        (unit.type === "archer" || unit.type === "horsearcher") &&
        unit.ammo > 0
      );
    if (ranged.length === 0) {
      return invalid(
        "NO_RANGED_UNITS",
        "the selection contains no ranged unit with ammunition"
      );
    }
  }
  return validateTarget(target, snapshot, side, action);
}

function validateCommanderTarget(snapshot, target) {
  if (!target || typeof target !== "object" || Array.isArray(target)) {
    return invalid("INVALID_COMMANDER_TARGET", "move requires a target object");
  }
  const extraFields = Object.keys(target).filter((key) => !["x", "z"].includes(key));
  if (extraFields.length > 0) {
    return invalid(
      "INVALID_COMMANDER_TARGET",
      "commander move target accepts only finite x and z coordinates"
    );
  }
  if (!Number.isFinite(target.x) || !Number.isFinite(target.z)) {
    return invalid(
      "INVALID_COMMANDER_TARGET",
      "commander move requires finite x and z coordinates"
    );
  }
  const halfWidth = (snapshot.battlefieldSize?.width || 180) / 2;
  const halfDepth = (snapshot.battlefieldSize?.depth || 180) / 2;
  if (Math.abs(target.x) > halfWidth || Math.abs(target.z) > halfDepth) {
    return invalid("TARGET_OUT_OF_BOUNDS", "target area is outside the battlefield");
  }
  return {
    ok: true,
    target: {
      x: Number(target.x),
      z: Number(target.z)
    }
  };
}

function validateCommanderOrder(snapshot, side, command, base) {
  const ownCommander = snapshot.commanders?.[side] || null;
  if (!ownCommander) {
    return invalid("COMMANDER_NOT_FOUND", "the assigned side has no commander", base);
  }
  if (command.commanderId !== undefined) {
    if (!Number.isInteger(command.commanderId)) {
      return invalid("INVALID_COMMANDER_ID", "commanderId must be an integer", base);
    }
    if (command.commanderId !== ownCommander.id) {
      const enemySide = side === "player" ? "enemy" : "player";
      if (snapshot.commanders?.[enemySide]?.id === command.commanderId) {
        return invalid(
          "COMMANDER_NOT_OWNED",
          "an Agent cannot command the opposing commander",
          base
        );
      }
      return invalid("COMMANDER_NOT_FOUND", "commander does not exist", base);
    }
  }
  if (ownCommander.dead) {
    return invalid("COMMANDER_DEAD", "the commander is dead", base);
  }
  if (!COMMANDER_ACTIONS.has(command.action)) {
    return invalid(
      "INVALID_COMMANDER_ACTION",
      "commander supports move, hold, follow and regroup",
      base
    );
  }
  let target = null;
  if (command.action === "move") {
    const result = validateCommanderTarget(snapshot, command.target);
    if (!result.ok) return { ...result, order: base };
    target = result.target;
  } else if (command.target !== undefined && command.target !== null) {
    return invalid(
      "INVALID_COMMANDER_TARGET",
      `${command.action} does not accept a target`,
      base
    );
  }
  return {
    ok: true,
    command: {
      ...base,
      type: COMMANDER_COMMAND_TYPE,
      side,
      commanderId: ownCommander.id,
      target
    }
  };
}

function findSquad(snapshot, squadId) {
  return snapshot.agentSquads?.[squadId] || null;
}

function squadMembership(snapshot) {
  const membership = new Map();
  for (const squad of Object.values(snapshot.agentSquads || {})) {
    for (const unitId of squad.unitIds) {
      membership.set(unitId, squad.squadId);
    }
  }
  return membership;
}

function validateSquadMembership(snapshot, side, unitIds, exceptSquadId = null) {
  const selection = selectionError(snapshot, side, unitIds);
  if (selection) return selection;
  const membership = squadMembership(snapshot);
  for (const unitId of unitIds) {
    const existing = membership.get(unitId);
    if (existing && existing !== exceptSquadId) {
      return invalid(
        "UNIT_ALREADY_IN_SQUAD",
        `unit ${unitId} already belongs to squad ${existing}`
      );
    }
  }
  return null;
}

function validateSquadId(squadId) {
  if (typeof squadId !== "string" || !SQUAD_ID_PATTERN.test(squadId)) {
    return invalid(
      "INVALID_SQUAD_ID",
      "squadId must contain 1-64 letters, digits, dot, underscore or hyphen"
    );
  }
  return null;
}

function validateSquadName(name, squadId) {
  if (name === undefined) return squadId;
  if (typeof name !== "string" || name.trim().length === 0 || name.length > 80) {
    return null;
  }
  return name.trim();
}

function validateCommand(snapshot, side, command) {
  const base = {
    clientOrderId: command.clientOrderId,
    type: command.type,
    action: command.action,
    commanderId: command.commanderId,
    squadId: command.squadId,
    priority: Number.isFinite(command.priority) ? command.priority : 0
  };
  if (!command.clientOrderId || typeof command.clientOrderId !== "string") {
    return invalid("INVALID_ORDER_ID", "clientOrderId is required", base);
  }
  if (command.side !== undefined && command.side !== side) {
    return invalid("SIDE_MISMATCH", "an Agent may only command its assigned side", base);
  }
  if (command.version !== undefined) {
    return invalid(
      "CLIENT_ORDER_VERSION_FORBIDDEN",
      "clients cannot set the engine order version",
      base
    );
  }
  if (
    command.priority !== undefined &&
    (!Number.isFinite(command.priority) || command.priority < -100 || command.priority > 100)
  ) {
    return invalid("INVALID_PRIORITY", "priority must be between -100 and 100", base);
  }

  if (command.type === COMMANDER_COMMAND_TYPE) {
    return validateCommanderOrder(snapshot, side, command, base);
  }
  if (command.type === "unit_order") {
    const target = validateUnitAction(
      snapshot,
      side,
      command.unitIds,
      command.action,
      command.target
    );
    if (!target.ok) return { ...target, order: base };
    return {
      ok: true,
      command: {
        ...base,
        type: "unit_order",
        side,
        unitIds: [...command.unitIds],
        target: target.target
      }
    };
  }
  if (command.type === "unit_formation") {
    const selection = selectionError(snapshot, side, command.unitIds);
    if (selection) return { ...selection, order: base };
    if (!AGENT_FORMATIONS.has(command.formation)) {
      return {
        ...invalid("INVALID_FORMATION", "unknown formation", base)
      };
    }
    return {
      ok: true,
      command: {
        ...base,
        type: "unit_formation",
        side,
        unitIds: [...command.unitIds],
        formation: command.formation
      }
    };
  }
  if (command.type === "squad_create") {
    const squadIdError = validateSquadId(command.squadId);
    if (squadIdError) return { ...squadIdError, order: base };
    if (findSquad(snapshot, command.squadId)) {
      return {
        ...invalid("SQUAD_ALREADY_EXISTS", "squadId already exists", base)
      };
    }
    if (Object.keys(snapshot.agentSquads || {}).length >= MAX_AGENT_SQUADS) {
      return {
        ...invalid("SQUAD_LIMIT_REACHED", `an Agent may create ${MAX_AGENT_SQUADS} squads`, base)
      };
    }
    const membership = validateSquadMembership(snapshot, side, command.unitIds);
    if (membership) return { ...membership, order: base };
    const name = validateSquadName(command.name, command.squadId);
    if (!name) {
      return { ...invalid("INVALID_SQUAD_NAME", "squad name is invalid", base) };
    }
    return {
      ok: true,
      command: {
        ...base,
        type: "squad_create",
        side,
        squadId: command.squadId,
        name,
        unitIds: [...command.unitIds]
      }
    };
  }
  if (command.type === "squad_update") {
    const squadIdError = validateSquadId(command.squadId);
    if (squadIdError) return { ...squadIdError, order: base };
    if (!findSquad(snapshot, command.squadId)) {
      return { ...invalid("SQUAD_NOT_FOUND", "squad does not exist", base) };
    }
    const unitIds = command.unitIds === undefined
      ? findSquad(snapshot, command.squadId).unitIds
      : command.unitIds;
    const membership = validateSquadMembership(
      snapshot,
      side,
      unitIds,
      command.squadId
    );
    if (membership) return { ...membership, order: base };
    const name = command.name === undefined
      ? findSquad(snapshot, command.squadId).name
      : validateSquadName(command.name, command.squadId);
    if (!name) {
      return { ...invalid("INVALID_SQUAD_NAME", "squad name is invalid", base) };
    }
    return {
      ok: true,
      command: {
        ...base,
        type: "squad_update",
        side,
        squadId: command.squadId,
        name,
        unitIds: [...unitIds]
      }
    };
  }
  if (command.type === "squad_delete") {
    const squadIdError = validateSquadId(command.squadId);
    if (squadIdError) return { ...squadIdError, order: base };
    if (!findSquad(snapshot, command.squadId)) {
      return { ...invalid("SQUAD_NOT_FOUND", "squad does not exist", base) };
    }
    return {
      ok: true,
      command: {
        ...base,
        type: "squad_delete",
        side,
        squadId: command.squadId
      }
    };
  }
  if (command.type === "squad_order") {
    const squadIdError = validateSquadId(command.squadId);
    if (squadIdError) return { ...squadIdError, order: base };
    const squad = findSquad(snapshot, command.squadId);
    if (!squad) {
      return { ...invalid("SQUAD_NOT_FOUND", "squad does not exist", base) };
    }
    const liveMembers = squad.unitIds.filter((unitId) => {
      const unit = snapshot.units.find((candidate) => candidate.id === unitId);
      return unit && !unit.dead;
    });
    if (liveMembers.length === 0) {
      return { ...invalid("EMPTY_SQUAD", "squad has no living members", base) };
    }
    const target = validateUnitAction(
      snapshot,
      side,
      liveMembers,
      command.action,
      command.target
    );
    if (!target.ok) return { ...target, order: base };
    return {
      ok: true,
      command: {
        ...base,
        type: "squad_order",
        side,
        squadId: command.squadId,
        unitIds: liveMembers,
        target: target.target
      }
    };
  }
  return {
    ...invalid(
      "INVALID_COMMAND",
      "unsupported V2 command type",
      base
    )
  };
}

export function validateAgentV2Batch(snapshot, side, batch) {
  const envelopeError = validateBatchEnvelope(batch);
  if (envelopeError) {
    return {
      ok: false,
      ...envelopeError,
      accepted: [],
      rejected: []
    };
  }
  if (batch.battleId !== snapshot.battleId) {
    return {
      ok: false,
      code: "STALE_BATTLE_SESSION",
      message: "battleId does not match the active battle",
      accepted: [],
      rejected: []
    };
  }
  const accepted = [];
  const rejected = [];
  const seenIds = new Set();
  let commanderOrderSeen = false;
  const workingSnapshot = {
    ...snapshot,
    agentSquads: Object.fromEntries(
      Object.entries(snapshot.agentSquads || {}).map(([squadId, squad]) => [
        squadId,
        { ...squad, unitIds: [...squad.unitIds] }
      ])
    )
  };
  for (const raw of batch.commands) {
    const command = raw && typeof raw === "object" && !Array.isArray(raw)
      ? raw
      : {};
    if (seenIds.has(command.clientOrderId)) {
      rejected.push(invalid("DUPLICATE_ORDER_ID", "duplicate clientOrderId in batch"));
      continue;
    }
    if (command.clientOrderId) seenIds.add(command.clientOrderId);
    if (command.type === COMMANDER_COMMAND_TYPE) {
      if (commanderOrderSeen) {
        rejected.push(invalid(
          "CONFLICTING_COMMANDER_ORDERS",
          "a batch may contain at most one commander command"
        ));
        continue;
      }
      commanderOrderSeen = true;
    }
    const result = validateCommand(workingSnapshot, side, command);
    if (result.ok) {
      accepted.push(result.command);
      if (result.command.type === "squad_create") {
        workingSnapshot.agentSquads[result.command.squadId] = {
          squadId: result.command.squadId,
          name: result.command.name,
          unitIds: [...result.command.unitIds]
        };
      } else if (result.command.type === "squad_update") {
        workingSnapshot.agentSquads[result.command.squadId] = {
          ...workingSnapshot.agentSquads[result.command.squadId],
          name: result.command.name,
          unitIds: [...result.command.unitIds]
        };
      } else if (result.command.type === "squad_delete") {
        delete workingSnapshot.agentSquads[result.command.squadId];
      }
    } else rejected.push(result);
  }
  if (rejected.length > 0) {
    return {
      ok: false,
      code: "INVALID_COMMAND_BATCH",
      message: "the entire V2 batch was rejected because at least one command is invalid",
      accepted: [],
      rejected,
      protocolVersion: PROTOCOL_VERSION,
      atomic: true
    };
  }
  accepted.sort((first, second) => first.priority - second.priority);
  return {
    ok: true,
    accepted,
    rejected: [],
    protocolVersion: PROTOCOL_VERSION,
    atomic: true
  };
}

export { AGENT_FORMATIONS, COMMANDER_ACTIONS, PROTOCOL_NAME, TARGET_PRIORITIES };
