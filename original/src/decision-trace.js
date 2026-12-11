import { createHash } from "node:crypto";

export const DECISION_TRACE_VERSION = "snowfield-adaptive-decision-trace-v1";
const TERMINAL_COMMAND_STATES = new Set([
  "rejected",
  "completed",
  "failed",
  "target_invalid",
  "overwritten",
  "cancelled"
]);

function hashId(...parts) {
  return createHash("sha256")
    .update(parts.join("|"))
    .digest("hex")
    .slice(0, 24);
}

function typeCounts(units) {
  return Object.fromEntries(
    ["spear", "sword", "archer", "lancer", "horsearcher", "commander"]
      .map((type) => [type, units.filter((unit) => unit.type === type).length])
  );
}

function sideSummary(units, side) {
  const living = units.filter((unit) => unit.side === side && !unit.dead);
  return {
    alive: living.length,
    hp: Number(living.reduce((sum, unit) => sum + unit.hp, 0).toFixed(1)),
    byType: typeCounts(living)
  };
}

function compactState(state) {
  const squads = Object.fromEntries(["player", "enemy"].map((side) => [
    side,
    Object.values(state.agentSquads?.[side] || {}).reduce(
      (count, agentSquads) => count + Object.keys(agentSquads).length,
      0
    )
  ]));
  return {
    simTime: Number(state.time.toFixed(3)),
    simStep: state.tick,
    player: sideSummary(state.units, "player"),
    enemy: sideSummary(state.units, "enemy"),
    squads,
    activeUnitOrders: {
      player: state.unitOrders.player.size,
      enemy: state.unitOrders.enemy.size
    },
    formationQuality: Object.fromEntries(["player", "enemy"].map((side) => [
      side,
      Number((state.formationSamples?.[side]?.[
        state.formationSamples[side].length - 1
      ] ?? 1).toFixed(3))
    ]))
  };
}

export function createDecisionTrace({ matchId, agentId, eventSink = null }) {
  return {
    version: DECISION_TRACE_VERSION,
    matchId,
    agentId,
    createdAt: new Date().toISOString(),
    eventSequence: 0,
    events: [],
    decisions: [],
    commands: {},
    _activeDecisions: new Map(),
    _eventSink: eventSink
  };
}

function emit(trace, {
  eventType,
  simTime,
  simStep,
  decisionId = null,
  commandId = null,
  data = {}
}) {
  const event = {
    eventSequence: ++trace.eventSequence,
    eventType,
    matchId: trace.matchId,
    agentId: trace.agentId,
    decisionId,
    commandId,
    simTime: Number(Number(simTime).toFixed(3)),
    simStep,
    wallTime: new Date().toISOString(),
    data
  };
  trace.events.push(event);
  trace._eventSink?.(event);
  return event;
}

export function beginDecision(trace, {
  state,
  snapshot,
  decisionNumber,
  memory,
  triggerReason = "decision_interval_elapsed"
}) {
  if (!trace) return null;
  const decisionId = hashId(trace.matchId, trace.agentId, decisionNumber);
  const decision = {
    decisionId,
    decisionNumber,
    matchId: trace.matchId,
    agentId: trace.agentId,
    side: snapshot.controlledSide,
    simTime: Number(state.time.toFixed(3)),
    simStep: state.tick,
    wallStart: new Date().toISOString(),
    triggerReason,
    before: compactState(state),
    reasons: [],
    tacticalState: memory?.mode || null,
    previousTacticalState: null,
    target: null,
    targetPriority: null,
    commands: [],
    changeType: "unknown",
    memoryBefore: {
      mode: memory?.mode || null,
      observedBehavior: memory?.observedBehavior || null,
      noProgress: memory?.noProgress || 0
    },
    afterSnapshots: [],
    summary: null
  };
  trace.decisions.push(decision);
  trace._activeDecisions.set(decisionId, {
    decision,
    dueSnapshots: [1, 3, 5]
  });
  emit(trace, {
    eventType: "decision_start",
    simTime: state.time,
    simStep: state.tick,
    decisionId,
    data: {
      decisionNumber,
      triggerReason,
      tacticalState: decision.tacticalState,
      before: decision.before
    }
  });
  return decisionId;
}

export function prepareDecisionCommands(trace, decisionId, commands) {
  if (!trace || !decisionId) return commands;
  return commands.map((command, index) => {
    const commandId = hashId(
      decisionId,
      index,
      command.clientOrderId || `command-${index}`
    );
    const record = {
      commandId,
      decisionId,
      matchId: trace.matchId,
      agentId: trace.agentId,
      index,
      type: command.type,
      action: command.action || null,
      commanderId: command.commanderId ?? null,
      squadId: command.squadId || null,
      unitIds: [...(command.unitIds || [])],
      target: command.target || null,
      parameters: { ...command },
      status: "generated",
      history: [],
      observedDamage: 0,
      observedLosses: 0,
      unitsDead: 0,
      createdSimTime: null,
      createdSimStep: null
    };
    trace.commands[commandId] = record;
    const decision = trace.decisions.find((entry) => entry.decisionId === decisionId);
    decision?.commands.push(commandId);
    return {
      ...command,
      decisionId,
      commandId
    };
  });
}

function setCommandState(trace, commandId, state, eventType, data = {}, simTime, simStep) {
  const command = trace.commands[commandId];
  if (!command) return;
  if (TERMINAL_COMMAND_STATES.has(command.status)) return;
  command.status = state;
  command.history.push({
    status: state,
    simTime: Number(Number(simTime).toFixed(3)),
    simStep,
    wallTime: new Date().toISOString(),
    ...data
  });
  emit(trace, {
    eventType,
    simTime,
    simStep,
    decisionId: command.decisionId,
    commandId,
    data: {
      status: state,
      ...data
    }
  });
}

export function recordDecisionValidation(trace, decisionId, commands, validation, state) {
  if (!trace || !decisionId) return;
  const decision = trace.decisions.find((entry) => entry.decisionId === decisionId);
  if (decision) {
    decision.reasonTrace = state.strategyMemory?.[decision.side]?.lastDecisionTrace?.reasons || [
      { code: "reason_unavailable" }
    ];
    decision.reasons = decision.reasonTrace;
    decision.tacticalState =
      state.strategyMemory?.[decision.side]?.mode || decision.tacticalState;
    const targeted = commands.find((command) => command.target);
    decision.target = targeted?.target || null;
    decision.targetPriority =
      targeted?.target?.priority || targeted?.target?.type || null;
    decision.plannedActions = commands.map((command) => {
      const record = trace.commands[command.commandId];
      return {
        type: command.type,
        action: command.action || null,
        squadId: command.squadId || null,
        unitIds: record?.unitIds || command.unitIds || [],
        target: record?.target || command.target || null
      };
    });
  }
  const acceptedIds = new Set(validation.accepted.map((command) =>
    command.clientOrderId
  ).filter(Boolean));
  for (const command of commands) {
    const record = trace.commands[command.commandId];
    const accepted = acceptedIds.has(command.clientOrderId);
    record.createdSimTime = Number(state.time.toFixed(3));
    record.createdSimStep = state.tick;
    emit(trace, {
      eventType: "command_generated",
      simTime: state.time,
      simStep: state.tick,
      decisionId,
      commandId: command.commandId,
      data: {
        type: command.type,
        action: command.action || null,
        squadId: command.squadId || null,
        unitIds: command.unitIds || [],
        target: command.target || null,
        parameters: command
      }
    });
    if (accepted) {
      const normalized = validation.accepted.find((candidate) =>
        candidate.clientOrderId === command.clientOrderId
      );
      record.commanderId = normalized?.commanderId ?? record.commanderId;
      record.unitIds = [...(normalized?.unitIds || record.unitIds)];
      record.target = normalized?.target || record.target;
      setCommandState(
        trace,
        command.commandId,
        "accepted",
        "command_validated",
        { accepted: true },
        state.time,
        state.tick
      );
      setCommandState(
        trace,
        command.commandId,
        "received",
        "command_received",
        { queued: true },
        state.time,
        state.tick
      );
    } else {
      const rejection = validation.rejected.find((entry) =>
        entry.order?.clientOrderId === command.clientOrderId
      );
      setCommandState(
        trace,
        command.commandId,
        "rejected",
        "command_validation",
        {
          accepted: false,
          code: rejection?.code || "VALIDATION_REJECTED",
          message: rejection?.message || "command rejected"
        },
        state.time,
        state.tick
      );
    }
  }
  decision.after = compactState(state);
  decision.commandCount = commands.length;
}

export function recordCommandDispatch(trace, command, state, normalized) {
  if (!trace || !command?.commandId) return;
  const affected = normalized.unitIds || command.unitIds || [];
  if (normalized.type === "commander_order") {
    const current = state.commanderOrders?.[normalized.side];
    if (current?.traceCommandId && current.traceCommandId !== command.commandId) {
      setCommandState(
        trace,
        current.traceCommandId,
        "overwritten",
        "command_overwritten",
        {
          byCommandId: command.commandId,
          byDecisionId: command.decisionId
        },
        state.time,
        state.tick
      );
    }
  }
  for (const unitId of affected) {
    const current = state.unitOrders[normalized.side]?.get(unitId);
    if (current?.traceCommandId && current.traceCommandId !== command.commandId) {
      setCommandState(
        trace,
        current.traceCommandId,
        "overwritten",
        "command_overwritten",
        {
          byCommandId: command.commandId,
          byDecisionId: command.decisionId
        },
        state.time,
        state.tick
      );
    }
  }
  setCommandState(
    trace,
    command.commandId,
    "dispatched",
    "command_dispatched",
    {
      unitIds: affected,
      commanderId: normalized.commanderId ?? null,
      target: normalized.target || null
    },
    state.time,
    state.tick
  );
  setCommandState(
    trace,
    command.commandId,
    "executing",
    "command_executing",
    {
      unitIds: affected,
      commanderId: normalized.commanderId ?? null,
      target: normalized.target || null
    },
    state.time,
    state.tick
  );
}

export function annotateCommandOrders(trace, command, state, normalized) {
  if (!trace || !command?.commandId) return;
  if (normalized.type === "commander_order") {
    const order = state.commanderOrders?.[normalized.side];
    if (order) {
      order.traceCommandId = command.commandId;
      order.decisionId = command.decisionId;
      order.commandId = command.commandId;
    }
    return;
  }
  for (const unitId of normalized.unitIds || command.unitIds || []) {
    const order = state.unitOrders[normalized.side]?.get(unitId);
    if (!order) continue;
    order.traceCommandId = command.commandId;
    order.decisionId = command.decisionId;
  }
}

export function completeDecisionTrace(trace, {
  decisionId,
  decision,
  validation,
  state,
  memoryBefore,
  memoryAfter
}) {
  if (!trace || !decisionId) return;
  const entry = trace.decisions.find((candidate) => candidate.decisionId === decisionId);
  const accepted = validation.accepted.length;
  const rejected = validation.rejected.length;
  const signatures = validation.accepted.map((command) =>
    `${command.type}:${command.action || ""}:${command.squadId || ""}:${(command.unitIds || []).join(",")}:${command.target?.unitId || ""}:${command.target?.x ?? ""}:${command.target?.z ?? ""}`
  );
  const previous = trace.decisions.find((candidate) =>
    candidate.side === entry.side &&
    candidate.decisionNumber === entry.decisionNumber - 1
  );
  if (entry.commands.length === 0) entry.changeType = "no_commands";
  else if (accepted === 0) entry.changeType = "rejected_all";
  else if (!previous || previous.signature !== signatures.join("|")) {
    entry.changeType = previous ? "adjusted" : "new";
  } else entry.changeType = "continued";
  entry.signature = signatures.join("|");
  entry.previousTacticalState = memoryBefore?.mode || null;
  entry.tacticalState = memoryAfter?.mode || entry.tacticalState;
  entry.stateChanged =
    Boolean(memoryBefore?.mode && memoryAfter?.mode) &&
    memoryBefore.mode !== memoryAfter.mode;
  entry.memoryAfter = {
    mode: memoryAfter?.mode || null,
    observedBehavior: memoryAfter?.observedBehavior || null,
    noProgress: memoryAfter?.noProgress || 0,
    forceEngagement: Boolean(memoryAfter?.forceEngagement)
  };
  entry.after = compactState(state);
  entry.afterCommandCount = accepted;
  entry.summary = {
    generated: entry.commands.length,
    accepted,
    rejected,
    executing: validation.accepted.length,
    noValidCommands: accepted === 0
  };
  emit(trace, {
    eventType: "decision_complete",
    simTime: state.time,
    simStep: state.tick,
    decisionId,
    data: {
      tacticalState: entry.tacticalState,
      previousTacticalState: entry.previousTacticalState,
      stateChanged: entry.stateChanged,
      changeType: entry.changeType,
      reasons: entry.reasons,
      generated: entry.commands.length,
      accepted,
      rejected,
      memoryAfter: entry.memoryAfter,
      after: entry.after
    }
  });
}

export function recordTraceDamage(trace, state, attacker, defender, result) {
  if (!trace) return;
  const order = state.unitOrders[attacker.side]?.get(attacker.id);
  const commandId = order?.traceCommandId ||
    (attacker.type === "commander"
      ? state.commanderOrders?.[attacker.side]?.traceCommandId
      : null);
  const command = commandId ? trace.commands[commandId] : null;
  if (!command) return;
  command.observedDamage = Number((command.observedDamage + result.damage).toFixed(4));
  if (result.defeated) command.observedLosses += 1;
}

export function observeDecisionTrace(trace, state) {
  if (!trace) return;
  for (const command of Object.values(trace.commands)) {
    if (command.status !== "executing") continue;
    if (["unit_formation", "squad_create", "squad_update", "squad_delete"].includes(command.type)) {
      setCommandState(
        trace,
        command.commandId,
        "completed",
        "command_terminated",
        { reason: "state_applied" },
        state.time,
        state.tick
      );
      continue;
    }
    if (command.type === "commander_order") {
      const commander = state.units.find((unit) =>
        unit.type === "commander" &&
        unit.side === command.parameters?.side
      );
      if (!commander || commander.dead) {
        setCommandState(
          trace,
          command.commandId,
          "failed",
          "command_terminated",
          { reason: "commander_dead" },
          state.time,
          state.tick
        );
        continue;
      }
      const activeOrder = state.commanderOrders?.[command.parameters?.side];
      if (activeOrder?.traceCommandId !== command.commandId) {
        setCommandState(
          trace,
          command.commandId,
          "overwritten",
          "command_overwritten",
          { reason: "commander_order_replaced" },
          state.time,
          state.tick
        );
        continue;
      }
      if (command.action === "hold") {
        setCommandState(
          trace,
          command.commandId,
          "completed",
          "command_terminated",
          { reason: "state_applied" },
          state.time,
          state.tick
        );
        continue;
      }
      if (
        command.action === "move" &&
        Number.isFinite(command.target?.x) &&
        Number.isFinite(command.target?.z) &&
        Math.hypot(
          commander.pos.x - command.target.x,
          commander.pos.z - command.target.z
        ) <= 1.6
      ) {
        setCommandState(
          trace,
          command.commandId,
          "completed",
          "command_terminated",
          { reason: "target_reached" },
          state.time,
          state.tick
        );
      }
      continue;
    }
    const liveUnits = command.unitIds
      .map((unitId) => state.units.find((unit) => unit.id === unitId))
      .filter((unit) => unit && !unit.dead);
    if (liveUnits.length === 0) {
      setCommandState(
        trace,
        command.commandId,
        "failed",
        "command_terminated",
        { reason: "units_dead" },
        state.time,
        state.tick
      );
      continue;
    }
    const targetUnitId = command.target?.unitId;
    if (Number.isInteger(targetUnitId)) {
      const target = state.units.find((unit) => unit.id === targetUnitId);
      if (!target || target.dead) {
        setCommandState(
          trace,
          command.commandId,
          "target_invalid",
          "command_terminated",
          { reason: "target_invalid" },
          state.time,
          state.tick
        );
        continue;
      }
    }
    if (
      command.target &&
      Number.isFinite(command.target.x) &&
      Number.isFinite(command.target.z) &&
      ["move", "advance", "attackMove", "retreat", "regroup", "defendArea"]
        .includes(command.action)
    ) {
      const arrived = liveUnits.every((unit) =>
        Math.hypot(unit.pos.x - command.target.x, unit.pos.z - command.target.z) <= 1.6
      );
      if (arrived) {
        setCommandState(
          trace,
          command.commandId,
          "completed",
          "command_terminated",
          { reason: "target_reached" },
          state.time,
          state.tick
        );
        continue;
      }
    }
  }
  for (const [decisionId, active] of trace._activeDecisions.entries()) {
    const elapsed = state.time - active.decision.simTime;
    while (active.dueSnapshots.length && elapsed >= active.dueSnapshots[0]) {
      const window = active.dueSnapshots.shift();
      active.decision.afterSnapshots.push({
        afterSeconds: window,
        state: compactState(state),
        commandStates: active.decision.commands.map((commandId) => ({
          commandId,
          status: trace.commands[commandId]?.status || "unknown"
        }))
      });
      emit(trace, {
        eventType: "decision_result_snapshot",
        simTime: state.time,
        simStep: state.tick,
        decisionId,
        data: active.decision.afterSnapshots.at(-1)
      });
    }
  }
}

export function finalizeDecisionTrace(trace, state, finalResult) {
  if (!trace) return null;
  observeDecisionTrace(trace, state);
  for (const command of Object.values(trace.commands)) {
    if (["generated", "accepted", "received", "dispatched", "executing"].includes(command.status)) {
      setCommandState(
        trace,
        command.commandId,
        "active_at_battle_end",
        "command_terminated",
        { reason: finalResult.terminationReason || "battle_end" },
        state.time,
        state.tick
      );
    }
  }
  for (const decision of trace.decisions) {
    const commands = decision.commands.map((commandId) => trace.commands[commandId]);
    decision.finalSummary = {
      generated: commands.length,
      accepted: commands.filter((command) =>
        !["rejected"].includes(command.status)
      ).length,
      rejected: commands.filter((command) => command.status === "rejected").length,
      executed: commands.filter((command) =>
        command.history.some((entry) =>
          ["executing", "completed", "active_at_battle_end", "overwritten"]
            .includes(entry.status)
        )
      ).length,
      overwritten: commands.filter((command) => command.status === "overwritten").length,
      cancelled: commands.filter((command) => command.status === "cancelled").length,
      failed: commands.filter((command) =>
        ["failed", "target_invalid"].includes(command.status)
      ).length,
      activeAtBattleEnd: commands.filter((command) =>
        command.status === "active_at_battle_end"
      ).length,
      observedDamage: Number(commands.reduce((sum, command) =>
        sum + command.observedDamage, 0
      ).toFixed(3)),
      observedLosses: commands.reduce((sum, command) =>
        sum + command.observedLosses, 0
      )
    };
    emit(trace, {
      eventType: "decision_final_summary",
      simTime: state.time,
      simStep: state.tick,
      decisionId: decision.decisionId,
      data: decision.finalSummary
    });
  }
  trace.finalResult = finalResult;
  trace.finishedAt = new Date().toISOString();
  trace._eventSink?.flush?.();
  delete trace._activeDecisions;
  delete trace._eventSink;
  trace.integrity = validateDecisionTrace(trace);
  return trace;
}

export function validateDecisionTrace(trace) {
  const errors = [];
  const decisions = new Set();
  const commands = new Set();
  let previousSequence = 0;
  let previousSimTime = -Infinity;
  for (const decision of trace.decisions || []) {
    if (decisions.has(decision.decisionId)) errors.push("duplicate decisionId");
    decisions.add(decision.decisionId);
  }
  for (const command of Object.values(trace.commands || {})) {
    if (commands.has(command.commandId)) errors.push("duplicate commandId");
    commands.add(command.commandId);
    if (!decisions.has(command.decisionId)) errors.push("command decision missing");
  }
  for (const event of trace.events || []) {
    if (event.eventSequence <= previousSequence) errors.push("event sequence not increasing");
    previousSequence = event.eventSequence;
    if (event.simTime < previousSimTime) errors.push("event simulation time regressed");
    previousSimTime = event.simTime;
    if (event.decisionId && !decisions.has(event.decisionId)) {
      errors.push("event decision missing");
    }
    if (event.commandId && !commands.has(event.commandId)) {
      errors.push("event command missing");
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    decisionCount: decisions.size,
    commandCount: commands.size,
    eventCount: trace.events?.length || 0
  };
}

export function summarizeDecisionTrace(trace) {
  if (!trace) return null;
  const commands = Object.values(trace.commands);
  const commandTypes = {};
  for (const command of commands) {
    const entry = commandTypes[command.type] ||= {
      generated: 0,
      accepted: 0,
      rejected: 0,
      executing: 0,
      overwritten: 0,
      cancelled: 0,
      failed: 0,
      activeAtBattleEnd: 0
    };
    entry.generated += 1;
    if (command.status === "rejected") entry.rejected += 1;
    else entry.accepted += 1;
    if (command.history.some((item) => item.status === "executing")) entry.executing += 1;
    if (command.status === "overwritten") entry.overwritten += 1;
    if (command.status === "cancelled") entry.cancelled += 1;
    if (["failed", "target_invalid"].includes(command.status)) entry.failed += 1;
    if (command.status === "active_at_battle_end") entry.activeAtBattleEnd += 1;
  }
  const decisions = trace.decisions;
  return {
    version: "snowfield-adaptive-trace-summary-v1",
    matchId: trace.matchId,
    agentId: trace.agentId,
    decisionCount: decisions.length,
    decisionsPerSecond: trace.finalResult?.duration > 0
      ? Number((decisions.length / trace.finalResult.duration).toFixed(3))
      : null,
    decisionsWithoutCommands: decisions.filter((decision) =>
      decision.commands.length === 0
    ).length,
    tacticalStateChanges: decisions.filter((decision) => decision.stateChanged).length,
    commandCount: commands.length,
    commandsByType: commandTypes,
    integrity: trace.integrity,
    warning: "Observed post-decision changes are temporal associations, not causal proof."
  };
}
