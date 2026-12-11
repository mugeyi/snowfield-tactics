export const MAX_AGENT_SQUADS = 16;
export const MAX_SQUAD_UNITS = 500;

export function createAgentSquadState(battleId = null) {
  return {
    battleId,
    player: {},
    enemy: {}
  };
}

export function agentSquadMap(store, side, agentId) {
  if (!store || !["player", "enemy"].includes(side) || !agentId) {
    return null;
  }
  store[side] ||= {};
  store[side][agentId] ||= {};
  return store[side][agentId];
}

function currentAgentSquadOwnership(store, side, agentId) {
  const squads = agentSquadMap(store, side, agentId);
  const ownership = new Map();
  for (const squad of Object.values(squads)) {
    for (const unitId of squad.unitIds) ownership.set(unitId, squad.squadId);
  }
  return ownership;
}

export function applySquadManagement(store, {
  side,
  agentId,
  battleId,
  command,
  now = Date.now()
}) {
  if (!store || store.battleId !== battleId) {
    return { ok: false, code: "STALE_SQUAD_BATTLE" };
  }
  const squads = agentSquadMap(store, side, agentId);
  if (!squads) return { ok: false, code: "INVALID_SQUAD_OWNER" };
  const unitIds = Array.isArray(command.unitIds) ? [...new Set(command.unitIds)] : [];

  if (command.type === "squad_create") {
    if (squads[command.squadId]) {
      return { ok: false, code: "SQUAD_ALREADY_EXISTS" };
    }
    if (Object.keys(squads).length >= MAX_AGENT_SQUADS) {
      return { ok: false, code: "SQUAD_LIMIT_REACHED" };
    }
    if (unitIds.length === 0 || unitIds.length > MAX_SQUAD_UNITS) {
      return { ok: false, code: "INVALID_SQUAD_MEMBERS" };
    }
    const ownership = currentAgentSquadOwnership(store, side, agentId);
    const conflict = unitIds.find((unitId) => ownership.has(unitId));
    if (conflict !== undefined) {
      return {
        ok: false,
        code: "UNIT_ALREADY_IN_SQUAD",
        unitId: conflict
      };
    }
    squads[command.squadId] = {
      squadId: command.squadId,
      name: String(command.name || command.squadId).slice(0, 80),
      unitIds,
      createdAt: now,
      updatedAt: now
    };
    return { ok: true, squad: { ...squads[command.squadId] } };
  }

  const existing = squads[command.squadId];
  if (!existing) return { ok: false, code: "SQUAD_NOT_FOUND" };
  if (command.type === "squad_update") {
    const nextUnitIds = command.unitIds === undefined
      ? [...existing.unitIds]
      : unitIds;
    if (nextUnitIds.length === 0 || nextUnitIds.length > MAX_SQUAD_UNITS) {
      return { ok: false, code: "INVALID_SQUAD_MEMBERS" };
    }
    const ownership = currentAgentSquadOwnership(store, side, agentId);
    const conflict = nextUnitIds.find((unitId) => {
      const owner = ownership.get(unitId);
      return owner && owner !== command.squadId;
    });
    if (conflict !== undefined) {
      return {
        ok: false,
        code: "UNIT_ALREADY_IN_SQUAD",
        unitId: conflict
      };
    }
    existing.name = String(command.name ?? existing.name).slice(0, 80);
    existing.unitIds = nextUnitIds;
    existing.updatedAt = now;
    return { ok: true, squad: { ...existing, unitIds: [...existing.unitIds] } };
  }
  if (command.type === "squad_delete") {
    delete squads[command.squadId];
    return { ok: true, deletedSquadId: command.squadId };
  }
  return { ok: false, code: "INVALID_SQUAD_COMMAND" };
}

export function cleanupAgentSquads(store, units) {
  if (!store) return store;
  const aliveBySide = {
    player: new Set(units
      .filter((unit) => unit.side === "player" && unit.type !== "commander" && !unit.dead)
      .map((unit) => unit.id)),
    enemy: new Set(units
      .filter((unit) => unit.side === "enemy" && unit.type !== "commander" && !unit.dead)
      .map((unit) => unit.id))
  };
  for (const side of ["player", "enemy"]) {
    for (const [agentId, squads] of Object.entries(store[side] || {})) {
      for (const [squadId, squad] of Object.entries(squads)) {
        squad.unitIds = squad.unitIds.filter((unitId) =>
          aliveBySide[side].has(unitId)
        );
        if (squad.unitIds.length === 0) delete squads[squadId];
      }
      if (Object.keys(squads).length === 0) delete store[side][agentId];
    }
  }
  return store;
}
