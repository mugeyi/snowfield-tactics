import { createHash } from "node:crypto";

export const SYNERGY_TRACE_VERSION = "snowfield-synergy-trace-v1";
export const SYNERGY_SAMPLE_SECONDS = 0.5;
export const DEFAULT_SYNERGY_WINDOW_SECONDS = 3;
export const DEFAULT_SYNERGY_OUTCOME_SECONDS = 2;

export const SYNERGY_DEFINITIONS = Object.freeze([
  {
    id: "spear_archer_anti_cavalry",
    label: "Spear and archer anti-cavalry",
    roles: [
      { role: "anti_cavalry", types: ["spear"] },
      { role: "ranged_support", types: ["archer"], attackKinds: ["arrow"] }
    ],
    interactionTargetTypes: ["lancer", "horsearcher"],
    opportunityTargetTypes: ["lancer", "horsearcher"],
    opportunityRadius: 42,
    windowSeconds: 3
  },
  {
    id: "sword_archer_pin_volley",
    label: "Sword contact and archer fire",
    roles: [
      { role: "melee_pin", types: ["sword"] },
      { role: "ranged_support", types: ["archer"], attackKinds: ["arrow"] }
    ],
    interactionTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityRadius: 38,
    windowSeconds: 3
  },
  {
    id: "lancer_infantry_shock",
    label: "Infantry pin and lancer shock",
    roles: [
      { role: "infantry_pin", types: ["spear", "sword"] },
      { role: "shock_cavalry", types: ["lancer"], attackKinds: ["charge"] }
    ],
    interactionTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityRadius: 42,
    windowSeconds: 4
  },
  {
    id: "horsearcher_infantry_support",
    label: "Infantry contact and horse-archer fire",
    roles: [
      { role: "infantry_contact", types: ["spear", "sword"] },
      { role: "mobile_ranged", types: ["horsearcher"], attackKinds: ["arrow"] }
    ],
    interactionTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityRadius: 65,
    windowSeconds: 3
  },
  {
    id: "cavalry_combined_attack",
    label: "Lancer and horse-archer combined attack",
    roles: [
      { role: "shock_cavalry", types: ["lancer"] },
      { role: "mobile_ranged", types: ["horsearcher"], attackKinds: ["arrow"] }
    ],
    interactionTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityRadius: 70,
    windowSeconds: 3
  },
  {
    id: "mixed_infantry_roles",
    label: "Spear and sword mixed roles",
    roles: [
      { role: "anti_cavalry", types: ["spear"] },
      { role: "melee_contact", types: ["sword"] }
    ],
    interactionTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityTargetTypes: ["spear", "sword", "archer", "lancer", "horsearcher"],
    opportunityRadius: 40,
    windowSeconds: 3
  }
]);

const DEFINITION_BY_ID = Object.fromEntries(
  SYNERGY_DEFINITIONS.map((definition) => [definition.id, definition])
);
const ALL_COMBAT_TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];

function hashId(...parts) {
  return createHash("sha256")
    .update(parts.join("|"))
    .digest("hex")
    .slice(0, 24);
}

function rounded(value) {
  return Number(Number(value).toFixed(4));
}

function positionSnapshot(position) {
  return position
    ? { x: rounded(position.x), z: rounded(position.z) }
    : null;
}

function distance(first, second) {
  if (!first || !second) return Infinity;
  return Math.hypot(first.x - second.x, first.z - second.z);
}

function centroid(units) {
  if (!units.length) return null;
  return {
    x: units.reduce((sum, unit) => sum + unit.pos.x, 0) / units.length,
    z: units.reduce((sum, unit) => sum + unit.pos.z, 0) / units.length
  };
}

function centroidPositions(positions) {
  if (!positions.length) return null;
  return {
    x: positions.reduce((sum, position) => sum + position.x, 0) /
      positions.length,
    z: positions.reduce((sum, position) => sum + position.z, 0) /
      positions.length
  };
}

function unique(values) {
  return [...new Set(values.filter((value) => value != null && value !== ""))];
}

function squadIdsForUnit(state, unit) {
  const trace = state.synergyTrace;
  if (!trace) return [];
  if (!trace._squadIndex || trace._squadIndexDirty) {
    trace._squadIndex = new Map();
    for (const side of ["player", "enemy"]) {
      for (const [agentId, squads] of Object.entries(state.agentSquads?.[side] || {})) {
        for (const squad of Object.values(squads)) {
          for (const unitId of squad.unitIds) {
            const values = trace._squadIndex.get(unitId) || [];
            values.push(squad.squadId);
            trace._squadIndex.set(unitId, values);
          }
        }
      }
    }
    trace._squadIndexDirty = false;
  }
  return trace._squadIndex.get(unit.id) || [];
}

export function markSynergySquadCacheDirty(state) {
  const trace = state.synergyTrace;
  if (trace) trace._squadIndexDirty = true;
}

function orderContext(state, unitId, side) {
  const order = state.unitOrders?.[side]?.get(unitId) || null;
  return {
    order,
    decisionId: order?.decisionId || null,
    commandId: order?.traceCommandId || null
  };
}

function activeMovementTaskId(state, unitId) {
  const trace = state.movementTrace;
  if (!trace) return null;
  return trace._activeUnitTasks?.get(unitId) ||
    trace.unitTaskHistory?.[unitId]?.at(-1) ||
    null;
}

function emit(trace, {
  eventType,
  simTime,
  simStep,
  data = {}
}) {
  const event = {
    eventSequence: ++trace.eventSequence,
    eventType,
    matchId: trace.matchId,
    agentId: trace.agentId,
    simTime: rounded(simTime),
    simStep,
    wallTime: new Date().toISOString(),
    data
  };
  trace.events.push(event);
  trace._eventSink?.(event);
  return event;
}

export function createSynergyTrace({
  matchId,
  agentId,
  controlledSide,
  eventSink = null,
  interactionWindowSeconds = DEFAULT_SYNERGY_WINDOW_SECONDS,
  outcomeWindowSeconds = DEFAULT_SYNERGY_OUTCOME_SECONDS
}) {
  return {
    version: SYNERGY_TRACE_VERSION,
    matchId,
    agentId,
    controlledSide,
    interactionWindowSeconds,
    outcomeWindowSeconds,
    eventSequence: 0,
    combatSequence: 0,
    synergySequence: 0,
    events: [],
    combatAttacks: [],
    chargeStarts: [],
    unitDeaths: [],
    opportunities: [],
    interactions: [],
    _activeOpportunities: new Map(),
    _squadIndex: null,
    _squadIndexDirty: true,
    _sampleAccumulator: 0,
    _eventSink: eventSink
  };
}

export function recordSynergyDamage(state, {
  attacker,
  defender,
  result,
  kind = "melee",
  hpBefore,
  hpAfter
}) {
  const trace = state.synergyTrace;
  if (
    !trace ||
    !attacker ||
    !defender ||
    attacker.side !== trace.controlledSide
  ) return;
  const order = orderContext(state, attacker.id, attacker.side);
  const attack = {
    combatEventId: hashId(
      trace.matchId,
      attacker.id,
      defender.id,
      state.tick,
      kind,
      ++trace.combatSequence
    ),
    eventSequence: null,
    matchId: trace.matchId,
    agentId: trace.agentId,
    simTime: rounded(state.time),
    simStep: state.tick,
    attackerId: attacker.id,
    attackerType: attacker.type,
    attackerSide: attacker.side,
    attackerSquadIds: squadIdsForUnit(state, attacker),
    attackerDecisionId: order.decisionId,
    attackerCommandId: order.commandId,
    movementTaskId: activeMovementTaskId(state, attacker.id),
    startPosition: positionSnapshot(attacker.pos),
    targetId: defender.id,
    targetType: defender.type,
    targetSide: defender.side,
    targetSquadIds: squadIdsForUnit(state, defender),
    interactionPosition: positionSnapshot(defender.pos),
    attackKind: kind,
    blocked: Boolean(result.blocked),
    hit: !result.blocked && result.damage > 0,
    damage: rounded(result.blocked ? 0 : result.damage),
    defeated: Boolean(result.defeated),
    targetHpBefore: Number(hpBefore.toFixed(3)),
    targetHpAfter: Number(hpAfter.toFixed(3))
  };
  trace.combatAttacks.push(attack);
  const event = emit(trace, {
    eventType: "combat_attack",
    simTime: state.time,
    simStep: state.tick,
    data: attack
  });
  attack.eventSequence = event.eventSequence;
}

export function recordSynergyChargeStarted(state, attacker, target) {
  const trace = state.synergyTrace;
  if (
    !trace ||
    !attacker ||
    !target ||
    attacker.side !== trace.controlledSide
  ) return;
  const order = orderContext(state, attacker.id, attacker.side);
  const charge = {
    chargeEventId: hashId(
      trace.matchId,
      "charge",
      attacker.id,
      target.id,
      state.tick,
      ++trace.combatSequence
    ),
    matchId: trace.matchId,
    agentId: trace.agentId,
    simTime: rounded(state.time),
    simStep: state.tick,
    attackerId: attacker.id,
    attackerType: attacker.type,
    attackerSquadIds: squadIdsForUnit(state, attacker),
    decisionId: order.decisionId,
    commandId: order.commandId,
    movementTaskId: activeMovementTaskId(state, attacker.id),
    targetId: target.id,
    targetType: target.type,
    startPosition: positionSnapshot(attacker.pos),
    targetPosition: positionSnapshot(target.pos),
    distanceToTarget: rounded(distance(attacker.pos, target.pos))
  };
  trace.chargeStarts.push(charge);
  emit(trace, {
    eventType: "charge_started",
    simTime: state.time,
    simStep: state.tick,
    data: charge
  });
}

export function recordSynergyUnitDeath(state, unit) {
  const trace = state.synergyTrace;
  if (!trace || !unit || unit.side !== trace.controlledSide) return;
  const death = {
    unitId: unit.id,
    unitType: unit.type,
    simTime: rounded(state.time),
    simStep: state.tick,
    position: positionSnapshot(unit.pos)
  };
  trace.unitDeaths.push(death);
  emit(trace, {
    eventType: "unit_death",
    simTime: state.time,
    simStep: state.tick,
    data: death
  });
}

function roleMatches(role, attack) {
  return role.types.includes(attack.attackerType) &&
    (!role.attackKinds || role.attackKinds.includes(attack.attackKind));
}

function buildUnitTypeIndex(state) {
  const index = {
    player: {},
    enemy: {}
  };
  for (const unit of state.units) {
    if (unit.dead) continue;
    index[unit.side] ||= {};
    index[unit.side][unit.type] ||= [];
    index[unit.side][unit.type].push(unit);
  }
  return index;
}

function unitsForRole(index, side, role) {
  return role.types.flatMap((type) => index[side]?.[type] || []);
}

function opportunityForSide(state, side, definition, unitTypeIndex) {
  const roleUnits = definition.roles.map((role, index) => ({
    role,
    roleName: role.role,
    units: unitsForRole(unitTypeIndex, side, role),
    index
  }));
  if (roleUnits.some((entry) => entry.units.length === 0)) return null;
  const enemies = state.units.filter((unit) =>
    unit.side !== side &&
    !unit.dead &&
    (definition.opportunityTargetTypes || ALL_COMBAT_TYPES).includes(unit.type)
  );
  if (!enemies.length) return null;
  const candidates = [];
  for (const enemy of enemies) {
    const nearbyRoles = roleUnits.map((entry) => ({
      ...entry,
      units: entry.units.filter((unit) =>
        distance(unit.pos, enemy.pos) <= definition.opportunityRadius
      )
    }));
    if (nearbyRoles.some((entry) => entry.units.length === 0)) continue;
    const units = nearbyRoles.flatMap((entry) => entry.units);
    candidates.push({
      enemy,
      roles: nearbyRoles,
      units,
      distance: distance(centroid(units), enemy.pos)
    });
  }
  if (!candidates.length) return null;
  candidates.sort((first, second) => first.distance - second.distance);
  return candidates[0];
}

function startOpportunity(trace, state, side, definition, candidate) {
  const synergyEventId = hashId(
    trace.matchId,
    "opportunity",
    side,
    definition.id,
    state.tick,
    ++trace.synergySequence
  );
  const roles = candidate.roles.flatMap((entry) =>
    entry.units.map((unit) => ({
      unitId: unit.id,
      unitType: unit.type,
      role: entry.roleName,
      squadIds: squadIdsForUnit(state, unit)
    }))
  );
  const opportunity = {
    synergyEventId,
    level: "opportunity",
    matchId: trace.matchId,
    agentId: trace.agentId,
    side,
    synergyType: definition.id,
    label: definition.label,
    startTime: rounded(state.time),
    startStep: state.tick,
    endTime: null,
    endStep: null,
    lastSeenTime: rounded(state.time),
    participatingUnitIds: unique(roles.map((role) => role.unitId)),
    participatingSquadIds: unique(roles.flatMap((role) => role.squadIds)),
    participatingUnitTypes: unique(roles.map((role) => role.unitType)),
    roles,
    primaryTargetId: candidate.enemy.id,
    primaryTargetType: candidate.enemy.type,
    startPosition: positionSnapshot(centroid(candidate.units)),
    interactionPosition: positionSnapshot(candidate.enemy.pos),
    eventOutcome: "in_progress",
    evidence: {
      type: "spatial_and_type_condition",
      opportunityRadius: definition.opportunityRadius,
      observedDistance: rounded(candidate.distance),
      targetAlive: true
    },
    confidence: "low"
  };
  trace.opportunities.push(opportunity);
  trace._activeOpportunities.set(`${side}|${definition.id}`, opportunity);
  emit(trace, {
    eventType: "synergy_opportunity_start",
    simTime: state.time,
    simStep: state.tick,
    data: opportunity
  });
}

function endOpportunity(trace, opportunity, state, reason) {
  opportunity.endTime = rounded(state.time);
  opportunity.endStep = state.tick;
  opportunity.eventOutcome = reason;
  trace._activeOpportunities.delete(
    `${opportunity.side}|${opportunity.synergyType}`
  );
  emit(trace, {
    eventType: "synergy_opportunity_end",
    simTime: state.time,
    simStep: state.tick,
    data: {
      synergyEventId: opportunity.synergyEventId,
      side: opportunity.side,
      synergyType: opportunity.synergyType,
      endTime: opportunity.endTime,
      eventOutcome: opportunity.eventOutcome
    }
  });
}

export function observeSynergyOpportunities(state, { final = false } = {}) {
  const trace = state.synergyTrace;
  if (!trace) return;
  trace._sampleAccumulator += state.fixedStep || 0;
  if (
    trace._sampleAccumulator + 1e-9 < SYNERGY_SAMPLE_SECONDS &&
    !final
  ) return;
  if (trace._sampleAccumulator + 1e-9 >= SYNERGY_SAMPLE_SECONDS) {
    trace._sampleAccumulator = Math.max(
      0,
      trace._sampleAccumulator - SYNERGY_SAMPLE_SECONDS
    );
  }
  const unitTypeIndex = final ? null : buildUnitTypeIndex(state);
  for (const side of ["player", "enemy"]) {
    if (side !== trace.controlledSide) continue;
    for (const definition of SYNERGY_DEFINITIONS) {
      const key = `${side}|${definition.id}`;
      const active = trace._activeOpportunities.get(key);
      const candidate = final ? null : opportunityForSide(
        state,
        side,
        definition,
        unitTypeIndex
      );
      if (candidate) {
        if (active) {
          active.lastSeenTime = rounded(state.time);
          active.primaryTargetId = candidate.enemy.id;
          active.primaryTargetType = candidate.enemy.type;
          active.interactionPosition = positionSnapshot(candidate.enemy.pos);
        } else {
          startOpportunity(trace, state, side, definition, candidate);
        }
      } else if (active) {
        endOpportunity(
          trace,
          active,
          state,
          final ? "battle_end" : "condition_ended"
        );
      }
    }
  }
}

function participantMap(attacks, definition) {
  const participants = new Map();
  for (const attack of attacks) {
    const existing = participants.get(attack.attackerId) || {
      unitId: attack.attackerId,
      unitType: attack.attackerType,
      squadIds: [...attack.attackerSquadIds],
      roles: [],
      attacks: 0,
      damage: 0,
      decisionIds: [],
      commandIds: [],
      movementTaskIds: []
    };
    const role = definition.roles
      .find((candidate) => roleMatches(candidate, attack));
    if (role && !existing.roles.includes(role.role)) existing.roles.push(role.role);
    existing.attacks += 1;
    existing.damage = rounded(existing.damage + attack.damage);
    existing.decisionIds = unique([
      ...existing.decisionIds,
      attack.attackerDecisionId
    ]);
    existing.commandIds = unique([
      ...existing.commandIds,
      attack.attackerCommandId
    ]);
    existing.movementTaskIds = unique([
      ...existing.movementTaskIds,
      attack.movementTaskId
    ]);
    participants.set(attack.attackerId, existing);
  }
  return [...participants.values()];
}

function opportunityAtTime(trace, side, definition, startTime) {
  return trace.opportunities.find((opportunity) =>
    opportunity.side === side &&
    opportunity.synergyType === definition.id &&
    opportunity.startTime <= startTime &&
    (opportunity.endTime == null || opportunity.endTime >= startTime)
  ) || null;
}

function buildInteraction(trace, definition, side, targetId, cluster) {
  const roleA = definition.roles[0];
  const roleB = definition.roles[1];
  const firstA = cluster
    .filter((attack) => roleMatches(roleA, attack))
    .sort((first, second) => first.simTime - second.simTime)[0];
  const firstB = cluster
    .filter((attack) => roleMatches(roleB, attack))
    .sort((first, second) => first.simTime - second.simTime)[0];
  if (!firstA || !firstB || firstA.attackerId === firstB.attackerId) return null;
  const startTime = Math.min(firstA.simTime, firstB.simTime);
  const attacks = cluster;
  const currentRoleA = attacks.some((attack) => roleMatches(roleA, attack));
  const currentRoleB = attacks.some((attack) => roleMatches(roleB, attack));
  if (!currentRoleA || !currentRoleB) return null;
  const participants = participantMap(attacks, definition);
  const targetAttacks = attacks.filter((attack) => attack.targetId === targetId);
  if (!targetAttacks.length) return null;
  const targetType = targetAttacks[0].targetType;
  const targetDeath = targetAttacks.find((attack) => attack.defeated);
  const damage = rounded(targetAttacks.reduce((sum, attack) => sum + attack.damage, 0));
  const blocked = targetAttacks.filter((attack) => attack.blocked).length;
  const hits = targetAttacks.filter((attack) => attack.hit).length;
  const endTime = Math.max(...targetAttacks.map((attack) => attack.simTime));
  const interactionId = hashId(
    trace.matchId,
    "interaction",
    definition.id,
    side,
    targetId,
    startTime,
    ++trace.synergySequence
  );
  const opportunity = opportunityAtTime(trace, side, definition, startTime);
  const outcomeStatus = targetDeath
    ? "target_defeated"
    : damage > 0
      ? "target_damaged"
      : blocked > 0
        ? "attack_blocked"
        : "no_effect";
  const participantDeaths = trace.unitDeaths.filter((death) =>
    participants.some((participant) => participant.unitId === death.unitId) &&
    death.simTime >= startTime &&
    death.simTime <= endTime + trace.outcomeWindowSeconds
  );
  const startPositions = targetAttacks.map((attack) => ({
    x: attack.startPosition.x,
    z: attack.startPosition.z
  }));
  const targetPosition = targetAttacks[0].interactionPosition;
  return {
    synergyEventId: interactionId,
    level: "interaction",
    matchId: trace.matchId,
    agentId: trace.agentId,
    side,
    synergyType: definition.id,
    label: definition.label,
    opportunityId: opportunity?.synergyEventId || null,
    startTime,
    endTime,
    durationSeconds: rounded(endTime - startTime),
    participatingUnitIds: participants.map((participant) => participant.unitId),
    participatingSquadIds: unique(participants.flatMap((participant) =>
      participant.squadIds
    )),
    participatingUnitTypes: unique(participants.map((participant) =>
      participant.unitType
    )),
    participants,
    primaryTargetId: targetId,
    primaryTargetType: targetType,
    startPosition: positionSnapshot(centroidPositions(startPositions)),
    interactionPosition: targetPosition,
    attackEventIds: targetAttacks.map((attack) => attack.combatEventId),
    attacks: targetAttacks.map((attack) => ({
      combatEventId: attack.combatEventId,
      simTime: attack.simTime,
      attackerId: attack.attackerId,
      attackerType: attack.attackerType,
      attackKind: attack.attackKind,
      blocked: attack.blocked,
      hit: attack.hit,
      damage: attack.damage,
      defeated: attack.defeated
    })),
    attackCount: targetAttacks.length,
    hitCount: hits,
    blockedCount: blocked,
    directDamage: damage,
    rangedDamage: rounded(targetAttacks
      .filter((attack) => attack.attackKind === "arrow")
      .reduce((sum, attack) => sum + attack.damage, 0)),
    chargeDamage: rounded(targetAttacks
      .filter((attack) => attack.attackKind === "charge")
      .reduce((sum, attack) => sum + attack.damage, 0)),
    targetKills: targetDeath ? 1 : 0,
    participantLosses: participantDeaths.length,
    participantDeathIds: participantDeaths.map((death) => death.unitId),
    eventOutcome: outcomeStatus,
    effectiveOutcome: outcomeStatus === "target_damaged" ||
      outcomeStatus === "target_defeated",
    evidence: {
      sameTarget: true,
      interactionWindowSeconds: definition.windowSeconds,
      attackEvents: targetAttacks.map((attack) => attack.combatEventId),
      commandIds: unique(participants.flatMap((participant) =>
        participant.commandIds
      )),
      movementTaskIds: unique(participants.flatMap((participant) =>
        participant.movementTaskIds
      ))
    },
    confidence: "high"
  };
}

function detectInteractions(trace) {
  const attacksByTarget = new Map();
  for (const attack of trace.combatAttacks) {
    const values = attacksByTarget.get(attack.targetId) || [];
    values.push(attack);
    attacksByTarget.set(attack.targetId, values);
  }
  for (const [targetId, targetAttacks] of attacksByTarget.entries()) {
    targetAttacks.sort((first, second) => first.simTime - second.simTime);
    for (const definition of SYNERGY_DEFINITIONS) {
      const relevant = targetAttacks.filter((attack) =>
        (definition.interactionTargetTypes || ALL_COMBAT_TYPES)
          .includes(attack.targetType) &&
        definition.roles.some((role) => roleMatches(role, attack))
      );
      const clusters = [];
      for (const attack of relevant) {
        const current = clusters.at(-1);
        if (
          current &&
          attack.simTime - current.at(-1).simTime <= definition.windowSeconds
        ) {
          current.push(attack);
        } else {
          clusters.push([attack]);
        }
      }
      for (const cluster of clusters) {
        const interaction = buildInteraction(
          trace,
          definition,
          trace.controlledSide,
          targetId,
          cluster
        );
        if (interaction) trace.interactions.push(interaction);
      }
    }
  }
}

function summarizeDefinition(definitions, interactions) {
  const participatingUnits = new Set(interactions.flatMap((interaction) =>
    interaction.participatingUnitIds
  ));
  const participatingSquads = new Set(interactions.flatMap((interaction) =>
    interaction.participatingSquadIds
  ));
  const targets = new Set(interactions.map((interaction) =>
    interaction.primaryTargetId
  ));
  const effective = interactions.filter((interaction) =>
    interaction.effectiveOutcome
  );
  return {
    synergyType: definitions.id,
    label: definitions.label,
    opportunityCount: null,
    interactionCount: interactions.length,
    effectiveOutcomeCount: effective.length,
    ineffectiveOutcomeCount: interactions.length - effective.length,
    unknownOutcomeCount: 0,
    participatingUnitCount: participatingUnits.size,
    participatingSquadCount: participatingSquads.size,
    targetCount: targets.size,
    totalInteractionDurationSeconds: rounded(interactions.reduce((sum, interaction) =>
      sum + interaction.durationSeconds, 0
    )),
    averageDurationSeconds: interactions.length
      ? rounded(interactions.reduce((sum, interaction) =>
          sum + interaction.durationSeconds, 0
        ) / interactions.length)
      : 0,
    directDamage: rounded(interactions.reduce((sum, interaction) =>
      sum + interaction.directDamage, 0
    )),
    rangedDamage: rounded(interactions.reduce((sum, interaction) =>
      sum + interaction.rangedDamage, 0
    )),
    chargeDamage: rounded(interactions.reduce((sum, interaction) =>
      sum + interaction.chargeDamage, 0
    )),
    attackCount: interactions.reduce((sum, interaction) =>
      sum + interaction.attackCount, 0
    ),
    hitCount: interactions.reduce((sum, interaction) =>
      sum + interaction.hitCount, 0
    ),
    blockedCount: interactions.reduce((sum, interaction) =>
      sum + interaction.blockedCount, 0
    ),
    targetKills: interactions.reduce((sum, interaction) =>
      sum + interaction.targetKills, 0
    ),
    participantLosses: interactions.reduce((sum, interaction) =>
      sum + interaction.participantLosses, 0
    )
  };
}

export function validateSynergyTrace(trace) {
  const errors = [];
  const sequences = new Set();
  const combatIds = new Set(
    (trace.combatAttacks || []).map((event) => event.combatEventId)
  );
  const opportunityIds = new Set(
    (trace.opportunities || []).map((event) => event.synergyEventId)
  );
  const interactionIds = new Set(
    (trace.interactions || []).map((event) => event.synergyEventId)
  );
  let previousSequence = 0;
  for (const event of trace.events || []) {
    if (event.eventSequence <= previousSequence) {
      errors.push("event sequence not increasing");
    }
    previousSequence = event.eventSequence;
    if (sequences.has(event.eventSequence)) errors.push("duplicate event sequence");
    sequences.add(event.eventSequence);
    if (event.matchId !== trace.matchId) errors.push("event match mismatch");
  }
  for (const interaction of trace.interactions || []) {
    if (!interaction.attackEventIds.length) {
      errors.push("interaction has no attack evidence");
    }
    if (interaction.attackEventIds.length !== interaction.attacks.length) {
      errors.push("interaction attack count mismatch");
    }
    if (interaction.attackEventIds.some((id) => !combatIds.has(id))) {
      errors.push("interaction attack evidence missing");
    }
    const damage = interaction.attacks.reduce((sum, attack) =>
      sum + attack.damage, 0
    );
    if (Math.abs(damage - interaction.directDamage) > 0.01) {
      errors.push("interaction damage mismatch");
    }
    if (!interactionIds.has(interaction.synergyEventId)) {
      errors.push("interaction id missing");
    }
    if (
      interaction.opportunityId &&
      !opportunityIds.has(interaction.opportunityId)
    ) {
      errors.push("opportunity reference missing");
    }
    if (
      interaction.participatingUnitTypes.length < 2 &&
      !["spear_archer_anti_cavalry", "sword_archer_pin_volley",
        "lancer_infantry_shock", "horsearcher_infantry_support",
        "cavalry_combined_attack", "mixed_infantry_roles"]
        .includes(interaction.synergyType)
    ) {
      errors.push("interaction role validation failed");
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    opportunityCount: opportunityIds.size,
    interactionCount: interactionIds.size,
    combatAttackCount: trace.combatAttacks?.length || 0,
    eventCount: trace.events?.length || 0
  };
}

export function summarizeSynergyTrace(trace) {
  const byType = {};
  for (const definition of SYNERGY_DEFINITIONS) {
    const opportunities = trace.opportunities.filter((opportunity) =>
      opportunity.synergyType === definition.id
    );
    const interactions = trace.interactions.filter((interaction) =>
      interaction.synergyType === definition.id
    );
    const entry = summarizeDefinition(definition, interactions);
    entry.opportunityCount = opportunities.length;
    entry.opportunityToInteractionRate = opportunities.length > 0
      ? rounded(interactions.length / opportunities.length)
      : null;
    byType[definition.id] = entry;
  }
  return {
    version: "snowfield-synergy-summary-v1",
    matchId: trace.matchId,
    agentId: trace.agentId,
    controlledSide: trace.controlledSide,
    combatAttackCount: trace.combatAttacks.length,
    chargeStartCount: trace.chargeStarts.length,
    opportunityCount: trace.opportunities.length,
    interactionCount: trace.interactions.length,
    effectiveOutcomeCount: trace.interactions.filter((interaction) =>
      interaction.effectiveOutcome
    ).length,
    ineffectiveOutcomeCount: trace.interactions.filter((interaction) =>
      !interaction.effectiveOutcome
    ).length,
    byType,
    methodology: {
      opportunity: "relevant types alive and spatially eligible",
      interaction: "different unit types attack the same living enemy target within the type-specific time window",
      outcome: "direct damage from recorded attack events within the interaction",
      causality: "association only; no causal counterfactual is inferred"
    },
    caveat: "Spatial proximity alone never creates an interaction."
  };
}

export function emitSynergyDerivedEvents(trace) {
  for (const interaction of trace.interactions) {
    emit(trace, {
      eventType: "synergy_interaction",
      simTime: interaction.endTime,
      simStep: trace.finalState?.tick || 0,
      data: interaction
    });
    emit(trace, {
      eventType: "synergy_outcome",
      simTime: interaction.endTime,
      simStep: trace.finalState?.tick || 0,
      data: {
        synergyEventId: interaction.synergyEventId,
        synergyType: interaction.synergyType,
        eventOutcome: interaction.eventOutcome,
        directDamage: interaction.directDamage,
        hitCount: interaction.hitCount,
        blockedCount: interaction.blockedCount,
        targetKills: interaction.targetKills,
        participantLosses: interaction.participantLosses
      }
    });
  }
}

export function finalizeSynergyTrace(trace, state, finalResult) {
  if (!trace) return null;
  observeSynergyOpportunities(state, { final: true });
  detectInteractions(trace);
  trace.finalState = {
    tick: state.tick,
    time: state.time
  };
  emitSynergyDerivedEvents(trace);
  trace.finalResult = finalResult;
  trace.finishedAt = new Date().toISOString();
  trace.summary = summarizeSynergyTrace(trace);
  trace._eventSink?.flush?.();
  delete trace._activeOpportunities;
  delete trace._squadIndex;
  delete trace._squadIndexDirty;
  delete trace._sampleAccumulator;
  delete trace._eventSink;
  delete trace.finalState;
  trace.integrity = validateSynergyTrace(trace);
  return trace;
}
