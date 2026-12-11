import { createHash } from "node:crypto";
import { weaponReach } from "./tactics-core.js";

export const MOVEMENT_TRACE_VERSION = "snowfield-unit-movement-trace-v1";
export const MOVEMENT_SAMPLE_SECONDS = 0.5;
export const MOVEMENT_STALL_SECONDS = 2;
export const MOVEMENT_OSCILLATION_REVERSALS = 3;

const TERMINAL_STATES = new Set([
  "arrived",
  "superseded",
  "cancelled",
  "target_invalid",
  "unit_dead",
  "failed",
  "active_at_battle_end"
]);
const POSITION_ACTIONS = new Set([
  "move",
  "advance",
  "attackMove",
  "retreat",
  "defendArea"
]);
const FORMATION_ACTIONS = new Set([
  "holdPosition",
  "follow",
  "regroup",
  "stopPursuit",
  "ceasefire"
]);
const DIRECT_TARGET_ACTIONS = new Set([
  "charge",
  "focus",
  "pursue"
]);
const RANGED_ACTIONS = new Set([
  "volley",
  "fireAtWill",
  "prioritize"
]);
const DIAGNOSIS_PRIORITY = {
  unknown: 0,
  unnecessary_reposition_candidate: 1,
  stuck: 2,
  retreating_wrong_direction: 3,
  oscillating: 4,
  blocked: 5,
  target_invalid: 6,
  order_overwritten: 7
};
const ANOMALY_DIAGNOSES = new Set([
  "stuck",
  "retreating_wrong_direction",
  "oscillating",
  "target_invalid",
  "order_overwritten",
  "blocked",
  "unnecessary_reposition_candidate"
]);
const ANOMALY_EVIDENCE_FLAGS = new Set([
  "stalled_window",
  "sustained_wrong_direction",
  "oscillating_window",
  "unnecessary_reposition_candidate"
]);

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
  if (!first || !second) return null;
  return Math.hypot(first.x - second.x, first.z - second.z);
}

function movementThreshold(unit, interval = MOVEMENT_SAMPLE_SECONDS) {
  return Math.max(0.08, Number(unit.speed || 0) * interval * 0.12);
}

function unitById(state, unitId) {
  const trace = state.movementTrace;
  if (!trace) return state.units.find((unit) => unit.id === unitId) || null;
  if (!trace._unitIndex) {
    trace._unitIndex = new Map(state.units.map((unit) => [unit.id, unit]));
  }
  return trace._unitIndex.get(unitId) || null;
}

function orderForUnit(state, task) {
  return state.unitOrders[task.side]?.get(task.unitId) || null;
}

function targetUnit(state, order) {
  const targetId = order?.targetUnitId ?? order?.target?.unitId;
  if (!Number.isInteger(targetId)) return null;
  return unitById(state, targetId);
}

function rangedMovementTarget(unit, order, state) {
  const target = unit.priorityTarget && !unit.priorityTarget.dead
    ? unit.priorityTarget
    : unit.target && !unit.target.dead
      ? unit.target
      : targetUnit(state, order);
  if (!target) {
    return {
      type: "formation_slot",
      position: unit.formationTarget,
      targetUnitId: null,
      tolerance: 1.2
    };
  }
  const targetDistance = distance(unit.pos, target.pos);
  const retreatDistance = unit.group === "cavalry" ? 30 : 11;
  const range = unit.rangedRange || 0;
  if (targetDistance < retreatDistance) {
    return {
      type: "ranged_retreat",
      position: {
        x: unit.pos.x - (target.pos.x - unit.pos.x),
        z: unit.pos.z - (target.pos.z - unit.pos.z)
      },
      targetUnitId: target.id,
      tolerance: 1.5
    };
  }
  if (targetDistance > range * 0.88) {
    return {
      type: "ranged_approach",
      position: target.pos,
      targetUnitId: target.id,
      tolerance: 1.5
    };
  }
  return {
    type: "formation_slot",
    position: unit.formationTarget,
    targetUnitId: null,
    tolerance: 1.2
  };
}

export function movementTargetForUnit(state, unit, order) {
  if (!unit || !order || unit.dead) return null;
  const action = order.action;
  if (POSITION_ACTIONS.has(action)) {
    if (
      !order.target ||
      !Number.isFinite(order.target.x) ||
      !Number.isFinite(order.target.z)
    ) return null;
    return {
      type: "position",
      position: { x: order.target.x, z: order.target.z },
      targetUnitId: null,
      tolerance: 1.4
    };
  }
  if (FORMATION_ACTIONS.has(action)) {
    return {
      type: "formation_slot",
      position: unit.formationTarget,
      targetUnitId: null,
      tolerance: 1.2
    };
  }
  if (action === "protect") {
    const protectedUnit = targetUnit(state, order);
    if (!protectedUnit || protectedUnit.dead) {
      return {
        type: "ally",
        position: null,
        targetUnitId: order.target?.unitId ?? null,
        tolerance: 2.2,
        invalidReason: "protected_ally_missing"
      };
    }
    return {
      type: "ally",
      position: {
        x: protectedUnit.pos.x,
        z: protectedUnit.pos.z + (unit.side === "player" ? -2.2 : 2.2)
      },
      targetUnitId: protectedUnit.id,
      tolerance: 2.2
    };
  }
  if (action === "flank") {
    const center = order.target &&
      Number.isFinite(order.target.x) &&
      Number.isFinite(order.target.z)
      ? order.target
      : unit.target?.pos || unit.formationTarget;
    const sideSign = unit.slot % 2 === 0 ? 1 : -1;
    const enemyDistance = unit.target && !unit.target.dead
      ? distance(unit.pos, unit.target.pos)
      : Infinity;
    if (
      unit.target &&
      enemyDistance <= weaponReach(unit) * 0.9
    ) {
      return {
        type: "flank_point",
        position: {
          x: center.x + sideSign * 18,
          z: center.z + (unit.side === "player" ? -12 : 12)
        },
        targetUnitId: unit.target.id,
        tolerance: 1.4,
        noMovementBecauseEngaged: true
      };
    }
    return {
      type: "flank_point",
      position: {
        x: center.x + sideSign * 18,
        z: center.z + (unit.side === "player" ? -12 : 12)
      },
      targetUnitId: unit.target?.id ?? null,
      tolerance: 1.4
    };
  }
  if (RANGED_ACTIONS.has(action) && unit.rangedRange) {
    return rangedMovementTarget(unit, order, state);
  }
  if (DIRECT_TARGET_ACTIONS.has(action)) {
    const target = unit.target && !unit.target.dead
      ? unit.target
      : targetUnit(state, order);
    if (!target) {
      return {
        type: "unit",
        position: null,
        targetUnitId: order.targetUnitId ?? order.target?.unitId ?? null,
        tolerance: 1.5,
        invalidReason: "target_unit_missing"
      };
    }
    return {
      type: "unit",
      position: target.pos,
      targetUnitId: target.id,
      tolerance: Math.max(1.5, weaponReach(unit) * 0.88)
    };
  }
  return null;
}

function targetSignature(target) {
  if (!target) return null;
  if (Number.isInteger(target.targetUnitId)) {
    return `${target.type}|${target.targetUnitId}`;
  }
  const x = Number.isFinite(target.position?.x)
    ? Math.round(target.position.x * 2) / 2
    : null;
  const z = Number.isFinite(target.position?.z)
    ? Math.round(target.position.z * 2) / 2
    : null;
  return [
    target.type,
    target.targetUnitId ?? "",
    x ?? "",
    z ?? ""
  ].join("|");
}

function targetDistance(unit, target) {
  if (!unit || !target?.position) return null;
  return distance(unit.pos, target.position);
}

function taskShouldForm(state, unit, target) {
  if (!target || target.invalidReason || target.noMovementBecauseEngaged) return false;
  const currentDistance = targetDistance(unit, target);
  return Number.isFinite(currentDistance) && currentDistance > target.tolerance;
}

function emit(trace, {
  eventType,
  simTime,
  simStep,
  task = null,
  squadTask = null,
  data = {}
}) {
  const event = {
    eventSequence: ++trace.eventSequence,
    eventType,
    matchId: trace.matchId,
    agentId: trace.agentId,
    decisionId: task?.decisionId || data.decisionId || null,
    commandId: task?.commandId || data.commandId || null,
    squadMovementTaskId:
      task?.squadMovementTaskId || squadTask?.squadMovementTaskId || null,
    unitMovementTaskId: task?.unitMovementTaskId || null,
    unitId: task?.unitId ?? null,
    squadId: task?.squadId ?? squadTask?.squadId ?? null,
    simTime: rounded(simTime),
    simStep,
    wallTime: new Date().toISOString(),
    data
  };
  trace.events.push(event);
  trace._eventSink?.(event);
  return event;
}

export function createMovementTrace({
  matchId,
  agentId,
  controlledSide = null,
  eventSink = null,
  sampleInterval = MOVEMENT_SAMPLE_SECONDS
}) {
  return {
    version: MOVEMENT_TRACE_VERSION,
    matchId,
    agentId,
    controlledSide,
    createdAt: new Date().toISOString(),
    sampleInterval,
    eventSequence: 0,
    taskSequence: 0,
    events: [],
    tasks: {},
    squadTasks: {},
    unitTaskHistory: {},
    commandsToTasks: {},
    _activeUnitTasks: new Map(),
    _eventSink: eventSink,
    _sampleAccumulator: 0,
    _collisionEvidence: new Map()
  };
}

function setTaskState(trace, task, status, reason, state, extra = {}) {
  if (!task || task.status === status || TERMINAL_STATES.has(task.status)) return;
  const previousStatus = task.status;
  task.status = status;
  const transition = {
    from: previousStatus,
    to: status,
    reason,
    simTime: rounded(state.time),
    simStep: state.tick,
    ...extra
  };
  task.transitions.push(transition);
  emit(trace, {
    eventType: "movement_task_state",
    simTime: state.time,
    simStep: state.tick,
    task,
    data: transition
  });
}

function addEvidence(task, code, values = {}) {
  if (!task.evidenceFlags.includes(code)) task.evidenceFlags.push(code);
  task.evidence[code] ||= [];
  task.evidence[code].push(values);
}

function setDiagnosis(task, diagnosis, confidence = "medium", evidence = {}) {
  if (
    (DIAGNOSIS_PRIORITY[diagnosis] || 0) >=
    (DIAGNOSIS_PRIORITY[task.primaryDiagnosis] || 0)
  ) {
    task.primaryDiagnosis = diagnosis;
    task.confidence = confidence;
    task.diagnosisEvidence = evidence;
  }
}

function previousTaskForUnit(trace, unitId) {
  const history = trace.unitTaskHistory[unitId] || [];
  const taskId = history.at(-1);
  return taskId ? trace.tasks[taskId] || null : null;
}

function mapCommandToTask(trace, commandId, task) {
  if (!commandId) return;
  const ids = trace.commandsToTasks[commandId] ||= [];
  if (!ids.includes(task.unitMovementTaskId)) ids.push(task.unitMovementTaskId);
}

function createSquadTask(trace, {
  state,
  command,
  squadId,
  initialMembers
}) {
  const squadMovementTaskId = hashId(
    trace.matchId,
    command.commandId,
    squadId || "direct",
    ++trace.taskSequence
  );
  const squadTask = {
    squadMovementTaskId,
    matchId: trace.matchId,
    agentId: trace.agentId,
    decisionId: command.decisionId,
    commandId: command.commandId,
    commandIds: [command.commandId],
    side: command.side,
    squadId,
    commandType: command.type,
    action: command.action,
    createdSimTime: rounded(state.time),
    createdSimStep: state.tick,
    initialMembers,
    actualMembers: 0,
    unitTaskIds: [],
    target: command.target || null
  };
  trace.squadTasks[squadMovementTaskId] = squadTask;
  emit(trace, {
    eventType: "squad_movement_task_created",
    simTime: state.time,
    simStep: state.tick,
    squadTask,
    data: {
      side: command.side,
      initialMembers,
      commandType: command.type,
      action: command.action,
      target: command.target || null
    }
  });
  return squadTask;
}

function createUnitTask(trace, {
  state,
  command,
  squadTask,
  unit,
  target
}) {
  const unitMovementTaskId = hashId(
    squadTask.squadMovementTaskId,
    unit.id,
    ++trace.taskSequence
  );
  const startPosition = positionSnapshot(unit.pos);
  const initialDistance = targetDistance(unit, target);
  const task = {
    unitMovementTaskId,
    squadMovementTaskId: squadTask.squadMovementTaskId,
    matchId: trace.matchId,
    agentId: trace.agentId,
    decisionId: command.decisionId,
    commandId: command.commandId,
    commandIds: [command.commandId],
    side: command.side,
    unitId: unit.id,
    unitType: unit.type,
    squadId: squadTask.squadId,
    commandType: command.type,
    action: command.action,
    createdSimTime: rounded(state.time),
    createdSimStep: state.tick,
    startPosition,
    initialTarget: {
      type: target.type,
      unitId: target.targetUnitId ?? null,
      position: positionSnapshot(target.position)
    },
    currentTarget: {
      type: target.type,
      unitId: target.targetUnitId ?? null,
      position: positionSnapshot(target.position)
    },
    speed: Number(unit.speed || 0),
    status: "assigned",
    terminalReason: null,
    endedSimTime: null,
    endedSimStep: null,
    startDistance: rounded(initialDistance),
    currentDistance: rounded(initialDistance),
    minimumDistance: rounded(initialDistance),
    maximumDistance: rounded(initialDistance),
    pathLength: 0,
    netDisplacement: 0,
    closingDistance: 0,
    lastPosition: startPosition,
    lastDistance: rounded(initialDistance),
    lastTargetPosition: positionSnapshot(target.position),
    consecutiveStalledSamples: 0,
    consecutiveWrongDirectionSamples: 0,
    reversalCount: 0,
    collisionSamples: 0,
    directionHistory: [],
    samples: [],
    transitions: [],
    evidenceFlags: [],
    evidence: {},
    primaryDiagnosis: "unknown",
    confidence: "low",
    diagnosisEvidence: {},
    signature: movementSignature(orderForUnit(state, {
      side: command.side,
      unitId: unit.id
    }), target)
  };
  const prior = previousTaskForUnit(trace, unit.id);
  trace.tasks[unitMovementTaskId] = task;
  trace.unitTaskHistory[unit.id] ||= [];
  trace.unitTaskHistory[unit.id].push(unitMovementTaskId);
  trace._activeUnitTasks.set(unit.id, unitMovementTaskId);
  squadTask.unitTaskIds.push(unitMovementTaskId);
  squadTask.actualMembers += 1;
  mapCommandToTask(trace, command.commandId, task);
  if (
    prior &&
    prior.unitMovementTaskId !== task.unitMovementTaskId &&
    prior.status === "arrived" &&
    Number.isFinite(prior.endedSimTime) &&
    state.time - prior.endedSimTime <= 1.5 &&
    distance(prior.currentTarget?.position, target.position) <= 1
  ) {
    addEvidence(task, "unnecessary_reposition_candidate", {
      priorTaskId: prior.unitMovementTaskId,
      elapsedSinceArrival: rounded(state.time - prior.endedSimTime),
      targetChange: rounded(distance(
        prior.currentTarget?.position,
        target.position
      ))
    });
    setDiagnosis(task, "unnecessary_reposition_candidate", "low", {
      priorTaskId: prior.unitMovementTaskId,
      elapsedSinceArrival: rounded(state.time - prior.endedSimTime)
    });
  }
  emit(trace, {
    eventType: "movement_task_created",
    simTime: state.time,
    simStep: state.tick,
    task,
    data: {
      side: unit.side,
      action: command.action,
      commandType: command.type,
      squadMovementTaskId: squadTask.squadMovementTaskId,
      unitType: unit.type,
      startPosition,
      startDistance: task.startDistance,
      speed: task.speed,
      targetType: target.type,
      target: task.initialTarget
    }
  });
  emit(trace, {
    eventType: "movement_task_state",
    simTime: state.time,
    simStep: state.tick,
    task,
    data: {
      from: "created",
      to: "assigned",
      reason: "command_applied",
      simTime: rounded(state.time),
      simStep: state.tick
    }
  });
  return task;
}

function terminateTask(trace, task, {
  state,
  status,
  reason,
  diagnosis = null,
  confidence = "medium",
  data = {}
}) {
  if (!task || TERMINAL_STATES.has(task.status)) return;
  const previous = task.status;
  task.status = status;
  task.terminalReason = reason;
  task.endedSimTime = rounded(state.time);
  task.endedSimStep = state.tick;
  if (diagnosis) setDiagnosis(task, diagnosis, confidence, data);
  task.observed = task.observed || task.samples.length > 0 ||
    task.transitions.some((entry) =>
      ["started", "moving", "progressing", "stalled"].includes(entry.to)
    );
  task.diagnosisDisposition = movementDiagnosisDisposition(task);
  task.transitions.push({
    from: previous,
    to: status,
    reason,
    simTime: task.endedSimTime,
    simStep: state.tick,
    ...data
  });
  if (trace._activeUnitTasks.get(task.unitId) === task.unitMovementTaskId) {
    trace._activeUnitTasks.delete(task.unitId);
  }
  emit(trace, {
    eventType: "movement_task_terminated",
    simTime: state.time,
    simStep: state.tick,
    task,
    data: {
      from: previous,
      to: status,
      reason,
      primaryDiagnosis: task.primaryDiagnosis,
      diagnosisDisposition: task.diagnosisDisposition,
      confidence: task.confidence,
      evidenceFlags: [...task.evidenceFlags],
      evidence: task.evidence,
      ...data
    }
  });
}

function movementSignature(order, target) {
  return `${order?.action || ""}|${targetSignature(target) || ""}`;
}

export function recordMovementCommand(state, {
  side,
  command,
  previousOrders = new Map()
}) {
  const trace = state.movementTrace;
  if (!trace || !command?.commandId || !command?.decisionId) return;
  if (trace.controlledSide && side !== trace.controlledSide) return;
  const unitIds = [...new Set(command.unitIds || [])];
  if (unitIds.length === 0) return;
  let squadTask = null;
  for (const unitId of unitIds) {
    const unit = unitById(state, unitId);
    if (!unit || unit.dead || unit.side !== side) continue;
    const order = state.unitOrders[side]?.get(unitId) || null;
    if (!order) continue;
    const target = movementTargetForUnit(state, unit, order);
    if (!target) continue;
    const activeId = trace._activeUnitTasks.get(unitId);
    const activeTask = activeId ? trace.tasks[activeId] : null;
    const signature = movementSignature(order, target);
    if (
      activeTask &&
      !TERMINAL_STATES.has(activeTask.status) &&
      activeTask.signature === signature
    ) {
      if (!activeTask.commandIds.includes(command.commandId)) {
        activeTask.commandIds.push(command.commandId);
        mapCommandToTask(trace, command.commandId, activeTask);
        const owningSquadTask = trace.squadTasks[activeTask.squadMovementTaskId];
        if (owningSquadTask && !owningSquadTask.commandIds.includes(command.commandId)) {
          owningSquadTask.commandIds.push(command.commandId);
        }
      }
      emit(trace, {
        eventType: "movement_task_reused",
        simTime: state.time,
        simStep: state.tick,
        task: activeTask,
        data: {
          commandId: command.commandId,
          reason: "same_action_and_target",
          signature
        }
      });
      continue;
    }
    if (activeTask) {
      terminateTask(trace, activeTask, {
        state,
        status: "superseded",
        reason: "new_movement_command",
        diagnosis: "order_overwritten",
        confidence: "high",
        data: {
          byCommandId: command.commandId,
          byDecisionId: command.decisionId,
          previousCommandId: activeTask.commandId,
          previousDecisionId: activeTask.decisionId,
          previousStatus: activeTask.status,
          distanceAtOverwrite: activeTask.currentDistance
        }
      });
    }
    if (!taskShouldForm(state, unit, target)) continue;
    if (!squadTask) {
      squadTask = createSquadTask(trace, {
        state,
        command,
        squadId: command.squadId || null,
        initialMembers: unitIds.length
      });
    }
    createUnitTask(trace, {
      state,
      command,
      squadTask,
      unit,
      target
    });
  }
}

function currentOrderForTask(state, task) {
  return orderForUnit(state, task);
}

function activeTargetForTask(state, unit, task) {
  const order = currentOrderForTask(state, task);
  if (!order) return null;
  return movementTargetForUnit(state, unit, order);
}

function targetInvalidReason(target) {
  if (!target) return "target_resolution_failed";
  return target.invalidReason || null;
}

function compactSample(task, {
  state,
  unit,
  target,
  moved,
  deltaDistance,
  targetMoved,
  collision
}) {
  return {
    sampleIndex: task.samples.length,
    simTime: rounded(state.time),
    simStep: state.tick,
    position: positionSnapshot(unit.pos),
    speed: rounded(unit.speedCurrent || 0),
    targetType: target.type,
    targetPosition: positionSnapshot(target.position),
    targetUnitId: target.targetUnitId ?? null,
    targetMoved: targetMoved == null ? null : rounded(targetMoved),
    distance: rounded(task.currentDistance),
    deltaDistance: rounded(deltaDistance),
    moved: rounded(moved),
    pathLength: rounded(task.pathLength),
    netDisplacement: rounded(task.netDisplacement),
    closingDistance: rounded(task.closingDistance),
    collisionContacts: collision || null,
    status: task.status
  };
}

function updateDiagnosisAtSample(trace, task, {
  state,
  unit,
  target,
  moved,
  deltaDistance,
  collision
}) {
  const threshold = movementThreshold(unit, MOVEMENT_SAMPLE_SECONDS);
  const meaningful = moved > threshold;
  const previousPosition = task.lastPosition;
  const previousTargetPosition = task.lastTargetPosition;
  const targetMoved = distance(previousTargetPosition, target.position);

  if (meaningful && previousTargetPosition) {
    const movementX = unit.pos.x - previousPosition.x;
    const movementZ = unit.pos.z - previousPosition.z;
    const targetX = previousTargetPosition.x - previousPosition.x;
    const targetZ = previousTargetPosition.z - previousPosition.z;
    const magnitude = Math.hypot(movementX, movementZ) || 1;
    const targetMagnitude = Math.hypot(targetX, targetZ) || 1;
    const dot = (
      movementX * targetX +
      movementZ * targetZ
    ) / (magnitude * targetMagnitude);
    const direction = {
      x: movementX / magnitude,
      z: movementZ / magnitude,
      distance: task.currentDistance,
      pathLength: task.pathLength,
      simTime: state.time
    };
    const previousDirection = task.directionHistory.at(-1);
    if (
      previousDirection &&
      direction.x * previousDirection.x + direction.z * previousDirection.z < -0.5
    ) {
      task.reversalCount += 1;
    }
    task.directionHistory.push(direction);
    if (task.directionHistory.length > 12) task.directionHistory.shift();

    if (task.action !== "retreat" && dot < -0.5 && deltaDistance < -0.03) {
      task.consecutiveWrongDirectionSamples += 1;
    } else {
      task.consecutiveWrongDirectionSamples = 0;
    }

    const history = task.directionHistory;
    if (history.length >= 4) {
      const first = history[0];
      const last = history.at(-1);
      const path = last.pathLength - first.pathLength;
      const net = distance(first, last);
      const closing = first.distance - last.distance;
      const recentReversals = history.slice(1).filter((entry, index) =>
        entry.x * history[index].x + entry.z * history[index].z < -0.5
      ).length;
      if (
        recentReversals >= MOVEMENT_OSCILLATION_REVERSALS &&
        path > Math.max(2, task.speed * 2) &&
        net <= path * 0.3 &&
        closing < Math.max(0.8, task.speed * 0.7)
      ) {
        addEvidence(task, "oscillating_window", {
          reversals: recentReversals,
          path: rounded(path),
          netDisplacement: rounded(net),
          closingDistance: rounded(closing),
          simTime: rounded(state.time)
        });
        setDiagnosis(task, "oscillating", "medium", {
          reversals: recentReversals,
          path: rounded(path),
          netDisplacement: rounded(net)
        });
      }
    }
  }

  if (task.consecutiveWrongDirectionSamples >= 4) {
    addEvidence(task, "sustained_wrong_direction", {
      samples: task.consecutiveWrongDirectionSamples,
      distance: rounded(task.currentDistance),
      startDistance: task.startDistance,
      targetMoved: rounded(targetMoved || 0),
      simTime: rounded(state.time)
    });
    setDiagnosis(task, "retreating_wrong_direction", "medium", {
      samples: task.consecutiveWrongDirectionSamples,
      targetMoved: rounded(targetMoved || 0),
      action: task.action
    });
  }

  const targetImprovement = Math.abs(deltaDistance) > 0.03;
  if (moved <= threshold && !targetImprovement) {
    task.consecutiveStalledSamples += 1;
  } else {
    task.consecutiveStalledSamples = 0;
  }
  const requiredSamples = Math.ceil(
    MOVEMENT_STALL_SECONDS / MOVEMENT_SAMPLE_SECONDS
  );
  if (collision && (collision.friend || collision.enemy)) {
    task.collisionSamples += 1;
    addEvidence(task, "collision_contact", {
      friend: collision.friend,
      enemy: collision.enemy,
      simTime: rounded(state.time)
    });
  }
  if (task.consecutiveStalledSamples >= requiredSamples) {
    const stuckValues = {
      samples: task.consecutiveStalledSamples,
      threshold: rounded(threshold),
      moved,
      distance: rounded(task.currentDistance),
      targetMoved: rounded(targetMoved || 0),
      collisionSamples: task.collisionSamples,
      simTime: rounded(state.time)
    };
    addEvidence(task, "stalled_window", stuckValues);
    if (task.collisionSamples >= 2) {
      setDiagnosis(task, "blocked", "medium", stuckValues);
    } else {
      setDiagnosis(task, "stuck", "high", stuckValues);
    }
  }
}

function updateLifecycleAtSample(trace, task, {
  state,
  unit,
  moved,
  deltaDistance
}) {
  const threshold = movementThreshold(unit, MOVEMENT_SAMPLE_SECONDS);
  if (task.status === "assigned" && moved > 0.02) {
    setTaskState(trace, task, "started", "first_observed_motion", state);
  }
  if (moved > threshold) {
    if (deltaDistance > 0.03) {
      setTaskState(trace, task, "progressing", "distance_decreasing", state);
    } else {
      setTaskState(trace, task, "moving", "position_changed", state);
    }
  } else if (
    task.consecutiveStalledSamples >=
      Math.ceil(MOVEMENT_STALL_SECONDS / MOVEMENT_SAMPLE_SECONDS)
  ) {
    setTaskState(trace, task, "stalled", "stall_window_observed", state);
  }
}

function sampleUnitTask(trace, task, state) {
  const unit = unitById(state, task.unitId);
  if (!unit || unit.dead) {
    terminateTask(trace, task, {
      state,
      status: "unit_dead",
      reason: "unit_dead",
      confidence: "high"
    });
    return;
  }
  task.observed = true;
  const order = currentOrderForTask(state, task);
  if (!order) {
    terminateTask(trace, task, {
      state,
      status: "superseded",
      reason: "order_no_longer_effective",
      diagnosis: "order_overwritten",
      confidence: "medium"
    });
    return;
  }
  const currentCommandId = order.traceCommandId || null;
  if (
    currentCommandId &&
    !task.commandIds.includes(currentCommandId)
  ) {
    terminateTask(trace, task, {
      state,
      status: "superseded",
      reason: "new_order_observed",
      diagnosis: "order_overwritten",
      confidence: "high",
      data: { byCommandId: currentCommandId }
    });
    return;
  }
  const target = activeTargetForTask(state, unit, task);
  const invalidReason = targetInvalidReason(target);
  if (invalidReason) {
    terminateTask(trace, task, {
      state,
      status: "target_invalid",
      reason: invalidReason,
      diagnosis: "target_invalid",
      confidence: "high",
      data: { targetType: target?.type || null }
    });
    return;
  }
  const currentDistance = targetDistance(unit, target);
  if (!Number.isFinite(currentDistance)) {
    terminateTask(trace, task, {
      state,
      status: "failed",
      reason: "target_resolution_failed",
      confidence: "high"
    });
    return;
  }
  const previousPosition = task.lastPosition;
  const previousTargetPosition = task.lastTargetPosition;
  const moved = distance(previousPosition, unit.pos) || 0;
  const deltaDistance = task.lastDistance - currentDistance;
  const targetMoved = distance(previousTargetPosition, target.position);
  task.pathLength = rounded(task.pathLength + moved);
  task.netDisplacement = rounded(distance(task.startPosition, unit.pos));
  task.currentDistance = rounded(currentDistance);
  task.minimumDistance = Math.min(task.minimumDistance, task.currentDistance);
  task.maximumDistance = Math.max(task.maximumDistance, task.currentDistance);
  task.closingDistance = rounded(task.startDistance - task.currentDistance);
  task.currentTarget = {
    type: target.type,
    unitId: target.targetUnitId ?? null,
    position: positionSnapshot(target.position)
  };
  const collision = trace._collisionEvidence.get(task.unitId) || null;
  updateDiagnosisAtSample(trace, task, {
    state,
    unit,
    target,
    moved,
    deltaDistance,
    collision
  });
  const arrived = currentDistance <= target.tolerance;
  if (arrived) {
    terminateTask(trace, task, {
      state,
      status: "arrived",
      reason: "target_reached",
      confidence: "high",
      data: {
        distance: rounded(currentDistance),
        tolerance: target.tolerance,
        targetType: target.type
      }
    });
  } else {
    updateLifecycleAtSample(trace, task, {
      state,
      unit,
      moved,
      deltaDistance
    });
  }
  const sample = compactSample(task, {
    state,
    unit,
    target,
    moved,
    deltaDistance,
    targetMoved,
    collision
  });
  task.samples.push(sample);
  task.lastPosition = positionSnapshot(unit.pos);
  task.lastTargetPosition = positionSnapshot(target.position);
  task.lastDistance = task.currentDistance;
  emit(trace, {
    eventType: "movement_sample",
    simTime: state.time,
    simStep: state.tick,
    task,
    data: sample
  });
}

export function observeMovementTrace(state, { final = false } = {}) {
  const trace = state.movementTrace;
  if (!trace) return;
  trace._sampleAccumulator += state.fixedStep || 0;
  const due = trace._sampleAccumulator + 1e-9 >= trace.sampleInterval;
  if (!due && !final) return;
  if (due) {
    trace._sampleAccumulator = Math.max(
      0,
      trace._sampleAccumulator - trace.sampleInterval
    );
  }
  for (const taskId of [...trace._activeUnitTasks.values()]) {
    const task = trace.tasks[taskId];
    if (task) sampleUnitTask(trace, task, state);
  }
}

export function recordMovementCollision(state, collision) {
  const trace = state.movementTrace;
  if (!trace || !collision) return;
  trace._collisionEvidence = new Map(
    [...collision.contacts.entries()].map(([unitId, contacts]) => [
      unitId,
      {
        friend: contacts.friend || 0,
        enemy: contacts.enemy || 0,
        correction: collision.corrections.get(unitId) || null
      }
    ])
  );
}

export function recordMovementDeath(state, unit) {
  const trace = state.movementTrace;
  if (!trace || !unit) return;
  const ownTaskId = trace._activeUnitTasks.get(unit.id);
  if (ownTaskId) {
    terminateTask(trace, trace.tasks[ownTaskId], {
      state,
      status: "unit_dead",
      reason: "unit_dead",
      confidence: "high"
    });
  }
  for (const taskId of [...trace._activeUnitTasks.values()]) {
    const task = trace.tasks[taskId];
    if (task.currentTarget?.unitId !== unit.id) continue;
    terminateTask(trace, task, {
      state,
      status: "target_invalid",
      reason: "target_unit_died",
      diagnosis: "target_invalid",
      confidence: "high",
      data: { targetUnitId: unit.id }
    });
  }
}

function finalizeTaskDiagnosis(trace, task, finalResult) {
  if (task.primaryDiagnosis === "unknown") {
    if (task.collisionSamples >= 2 && task.status === "stalled") {
      setDiagnosis(task, "blocked", "medium");
    } else if (task.consecutiveStalledSamples >= 4) {
      setDiagnosis(task, "stuck", "high");
    }
  }
  if (task.status === "arrived") task.terminalReason = "target_reached";
  if (task.status === "active_at_battle_end") {
    task.terminalReason = finalResult.terminationReason || "battle_end";
  }
  task.durationSeconds = Number((
    (task.endedSimTime ?? trace.finalResult?.duration ?? 0) -
    task.createdSimTime
  ).toFixed(3));
  task.effectiveClosingSpeed = task.durationSeconds > 0
    ? rounded(Math.max(0, task.closingDistance) / task.durationSeconds)
    : null;
  task.sampleCount = task.samples.length;
  task.observed = task.sampleCount > 0 ||
    task.transitions.some((entry) =>
      ["started", "moving", "progressing", "stalled"].includes(entry.to)
    );
  task.diagnosisDisposition = movementDiagnosisDisposition(task);
}

export function movementDiagnosisDisposition(task) {
  const anomalousDiagnosis = ANOMALY_DIAGNOSES.has(task.primaryDiagnosis);
  const anomalousEvidence = (task.evidenceFlags || []).some((flag) =>
    ANOMALY_EVIDENCE_FLAGS.has(flag)
  );
  if (anomalousDiagnosis || anomalousEvidence) return "anomaly_detected";
  if (!task.observed) return "not_applicable";
  if (["unit_dead", "failed"].includes(task.status)) {
    return "insufficient_evidence";
  }
  return "no_anomaly_detected";
}

export function finalizeMovementTrace(trace, state, finalResult) {
  if (!trace) return null;
  observeMovementTrace(state, { final: true });
  for (const taskId of [...trace._activeUnitTasks.values()]) {
    const task = trace.tasks[taskId];
    if (!task) continue;
    terminateTask(trace, task, {
      state,
      status: "active_at_battle_end",
      reason: finalResult.terminationReason || "battle_end",
      confidence: task.primaryDiagnosis === "unknown" ? "low" : task.confidence
    });
  }
  trace.finalResult = finalResult;
  trace.finishedAt = new Date().toISOString();
  for (const task of Object.values(trace.tasks)) {
    finalizeTaskDiagnosis(trace, task, finalResult);
  }
  trace.summary = summarizeMovementTrace(trace);
  trace._eventSink?.flush?.();
  delete trace._activeUnitTasks;
  delete trace._eventSink;
  delete trace._sampleAccumulator;
  delete trace._collisionEvidence;
  delete trace._unitIndex;
  trace.integrity = validateMovementTrace(trace);
  return trace;
}

export function validateMovementTrace(trace) {
  const errors = [];
  const taskIds = new Set();
  const squadIds = new Set();
  let previousSequence = 0;
  let previousSimTime = -Infinity;
  for (const task of Object.values(trace.tasks || {})) {
    if (taskIds.has(task.unitMovementTaskId)) {
      errors.push("duplicate unitMovementTaskId");
    }
    taskIds.add(task.unitMovementTaskId);
    if (!trace.squadTasks?.[task.squadMovementTaskId]) {
      errors.push(`missing squad task for ${task.unitMovementTaskId}`);
    }
    if (!task.commandIds.includes(task.commandId)) {
      errors.push(`missing primary command for ${task.unitMovementTaskId}`);
    }
  }
  for (const squadTask of Object.values(trace.squadTasks || {})) {
    if (squadIds.has(squadTask.squadMovementTaskId)) {
      errors.push("duplicate squadMovementTaskId");
    }
    squadIds.add(squadTask.squadMovementTaskId);
    if (squadTask.actualMembers !== squadTask.unitTaskIds.length) {
      errors.push(`member mismatch for ${squadTask.squadMovementTaskId}`);
    }
  }
  for (const event of trace.events || []) {
    if (event.eventSequence <= previousSequence) {
      errors.push("event sequence not increasing");
    }
    previousSequence = event.eventSequence;
    if (event.simTime < previousSimTime) {
      errors.push("event simulation time regressed");
    }
    previousSimTime = event.simTime;
    if (event.eventType === undefined || event.eventType === null) {
      errors.push("event type missing");
    }
    if (event.unitMovementTaskId && !taskIds.has(event.unitMovementTaskId)) {
      errors.push(`event task missing: ${event.unitMovementTaskId}`);
    }
    if (
      event.squadMovementTaskId &&
      !squadIds.has(event.squadMovementTaskId)
    ) {
      errors.push(`event squad task missing: ${event.squadMovementTaskId}`);
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    taskCount: taskIds.size,
    squadTaskCount: squadIds.size,
    eventCount: trace.events?.length || 0
  };
}

function averagePairwiseDistance(units) {
  if (units.length < 2) return 0;
  let sum = 0;
  let pairs = 0;
  for (let first = 0; first < units.length; first += 1) {
    for (let second = first + 1; second < units.length; second += 1) {
      sum += distance(units[first], units[second]);
      pairs += 1;
    }
  }
  return rounded(sum / pairs);
}

function statusCounts(tasks) {
  const counts = {
    assigned: 0,
    started: 0,
    moving: 0,
    progressing: 0,
    stalled: 0,
    arrived: 0,
    superseded: 0,
    cancelled: 0,
    target_invalid: 0,
    unit_dead: 0,
    failed: 0,
    active_at_battle_end: 0
  };
  for (const task of tasks) counts[task.status] = (counts[task.status] || 0) + 1;
  return counts;
}

function diagnosisCounts(tasks) {
  const counts = {
    stuck: 0,
    retreating_wrong_direction: 0,
    oscillating: 0,
    target_invalid: 0,
    order_overwritten: 0,
    blocked: 0,
    unnecessary_reposition_candidate: 0,
    unknown: 0
  };
  for (const task of tasks) {
    counts[task.primaryDiagnosis] =
      (counts[task.primaryDiagnosis] || 0) + 1;
  }
  return counts;
}

function diagnosisDispositionCounts(tasks) {
  const counts = {
    no_anomaly_detected: 0,
    anomaly_detected: 0,
    insufficient_evidence: 0,
    not_applicable: 0
  };
  for (const task of tasks) {
    const disposition = task.diagnosisDisposition || "not_applicable";
    counts[disposition] = (counts[disposition] || 0) + 1;
  }
  return counts;
}

function observedStateCounts(tasks) {
  const counts = {
    started: 0,
    moving: 0,
    progressing: 0,
    stalled: 0
  };
  for (const state of Object.keys(counts)) {
    counts[state] = tasks.filter((task) =>
      task.transitions.some((entry) => entry.to === state)
    ).length;
  }
  return counts;
}

function evidenceFlagCounts(tasks) {
  const counts = {};
  for (const task of tasks) {
    for (const flag of task.evidenceFlags || []) {
      counts[flag] = (counts[flag] || 0) + 1;
    }
  }
  return counts;
}

function summarizeSquadTask(trace, squadTask) {
  const tasks = squadTask.unitTaskIds.map((id) => trace.tasks[id]).filter(Boolean);
  const statuses = statusCounts(tasks);
  const arrivalTimes = tasks
    .filter((task) => task.status === "arrived")
    .map((task) => task.durationSeconds)
    .sort((first, second) => first - second);
  const targetDistanceChange = tasks.length
    ? rounded(tasks.reduce((sum, task) => sum + task.closingDistance, 0) / tasks.length)
    : null;
  const startPositions = tasks
    .map((task) => task.startPosition)
    .filter(Boolean);
  const finalPositions = tasks
    .map((task) => task.samples.at(-1)?.position || task.startPosition)
    .filter(Boolean);
  return {
    ...squadTask,
    actualMembers: tasks.length,
    statusCounts: statuses,
    arrivedMembers: statuses.arrived,
    stillMovingMembers: statuses.assigned +
      statuses.started +
      statuses.moving +
      statuses.progressing +
      statuses.stalled,
    overwrittenMembers: statuses.superseded,
    targetInvalidMembers: statuses.target_invalid,
    deadMembers: statuses.unit_dead,
    activeAtBattleEndMembers: statuses.active_at_battle_end,
    averageTargetDistanceChange: targetDistanceChange,
    startAverageSpacing: averagePairwiseDistance(startPositions),
    finalAverageSpacing: averagePairwiseDistance(finalPositions),
    spacingChange: rounded(
      averagePairwiseDistance(finalPositions) -
      averagePairwiseDistance(startPositions)
    ),
    arrivalTimes
  };
}

function summarizeCommandTasks(trace, commandId) {
  const taskIds = trace.commandsToTasks[commandId] || [];
  const tasks = taskIds.map((id) => trace.tasks[id]).filter(Boolean);
  return {
    commandId,
    affectedUnits: tasks.length,
    arrived: tasks.filter((task) => task.status === "arrived").length,
    superseded: tasks.filter((task) => task.status === "superseded").length,
    targetInvalid: tasks.filter((task) => task.status === "target_invalid").length,
    unitDead: tasks.filter((task) => task.status === "unit_dead").length,
    activeAtBattleEnd: tasks.filter((task) =>
      task.status === "active_at_battle_end"
    ).length,
    diagnoses: diagnosisCounts(tasks)
  };
}

export function summarizeMovementTrace(trace) {
  const tasks = Object.values(trace.tasks || {});
  const statuses = statusCounts(tasks);
  const diagnoses = diagnosisCounts(tasks);
  const dispositions = diagnosisDispositionCounts(tasks);
  const observedStates = observedStateCounts(tasks);
  const executed = tasks.filter((task) =>
    task.samples.length > 0 ||
    task.transitions.some((entry) =>
      ["started", "moving", "progressing", "stalled"].includes(entry.to)
    )
  );
  const terminal = tasks.filter((task) =>
    ["arrived", "superseded", "target_invalid", "unit_dead", "failed"]
      .includes(task.status)
  );
  const durations = tasks
    .map((task) => task.durationSeconds)
    .filter(Number.isFinite);
  const uniqueUnits = new Set(tasks.map((task) => task.unitId));
  const commandIds = new Set(Object.keys(trace.commandsToTasks || {}));
  const squadTasks = Object.values(trace.squadTasks || {}).map((squadTask) =>
    summarizeSquadTask(trace, squadTask)
  );
  const commandTasks = [...commandIds].map((commandId) =>
    summarizeCommandTasks(trace, commandId)
  );
  return {
    version: "snowfield-movement-summary-v2",
    matchId: trace.matchId,
    agentId: trace.agentId,
    taskCount: tasks.length,
    totalMovementTasks: tasks.length,
    assignedTasks: tasks.filter((task) =>
      task.transitions?.some((entry) => entry.to === "assigned") ||
      task.status !== "created"
    ).length,
    startedTasks: observedStates.started,
    observedTasks: executed.length,
    eligibleMetricTasks: executed.length,
    excludedBeforeObservation: tasks.length - executed.length,
    squadTaskCount: squadTasks.length,
    movementCommandCount: commandIds.size,
    unitsWithMovementTasks: uniqueUnits.size,
    unitsWithMultipleTasks: [...uniqueUnits].filter((unitId) =>
      (trace.unitTaskHistory?.[unitId] || []).length > 1
    ).length,
    executedTaskCount: executed.length,
    everStartedTaskCount: observedStates.started,
    observedStateCounts: observedStates,
    terminalTaskCount: terminal.length,
    statusCounts: statuses,
    diagnosisCounts: diagnoses,
    diagnosisDispositionCounts: dispositions,
    evidenceFlagCounts: evidenceFlagCounts(tasks),
    arrivalRate: executed.length > 0
      ? rounded(statuses.arrived / executed.length)
      : 0,
    overwriteRate: executed.length > 0
      ? rounded(statuses.superseded / executed.length)
      : 0,
    arrivalMetric: {
      numerator: statuses.arrived,
      denominator: executed.length,
      excludedBeforeObservation: tasks.length - executed.length,
      rate: executed.length > 0
        ? rounded(statuses.arrived / executed.length)
        : null
    },
    overwriteMetric: {
      numerator: statuses.superseded,
      denominator: executed.length,
      excludedBeforeObservation: tasks.length - executed.length,
      rate: executed.length > 0
        ? rounded(statuses.superseded / executed.length)
        : null
    },
    averageTaskDurationSeconds: durations.length
      ? Number((
          durations.reduce((sum, value) => sum + value, 0) /
          durations.length
        ).toFixed(3))
      : 0,
    totalPathLength: rounded(tasks.reduce((sum, task) =>
      sum + task.pathLength, 0
    )),
    totalNetDisplacement: rounded(tasks.reduce((sum, task) =>
      sum + task.netDisplacement, 0
    )),
    averageSampleCount: tasks.length
      ? Number((
          tasks.reduce((sum, task) => sum + task.samples.length, 0) /
          tasks.length
        ).toFixed(3))
      : 0,
    squadTasks,
    commandTasks,
    methodology: {
      sampleIntervalSeconds: trace.sampleInterval,
      stallWindowSeconds: MOVEMENT_STALL_SECONDS,
      oscillationReversals: MOVEMENT_OSCILLATION_REVERSALS,
      arrivalRateDenominator: "tasks with observed execution samples or movement transitions",
      squadTargetDistanceChange: "mean of member start-distance minus current-distance, not sum",
      pathLength: "sum of per-sample planar displacement after movement and collision correction",
      unknownMeaning: "primaryDiagnosis unknown is partitioned by diagnosisDisposition",
      excludedBeforeObservation: "tasks terminated before their first movement sample; kept in totalMovementTasks but excluded from observed-only rates"
    },
    warning: "Diagnoses describe observed motion evidence and are not proof that the strategic order was wrong."
  };
}
