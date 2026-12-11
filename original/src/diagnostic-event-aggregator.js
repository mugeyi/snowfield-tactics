export const DIAGNOSTIC_AGGREGATION_VERSION = "snowfield-diagnostic-aggregation-v1";

function counter() {
  return {};
}

function increment(object, key) {
  object[key] = (object[key] || 0) + 1;
}

export class DiagnosticEventAggregator {
  constructor() {
    this.version = DIAGNOSTIC_AGGREGATION_VERSION;
    this.streamEventCounts = counter();
    this.eventTypeCounts = counter();
    this.seenSequences = {
      decision: new Set(),
      movement: new Set(),
      synergy: new Set(),
      replay: new Set()
    };
    this.decisions = {
      ids: new Set(),
      starts: 0,
      completes: 0,
      commands: new Set(),
      commandGenerated: 0,
      commandAccepted: 0,
      commandRejected: 0,
      commandExecuting: 0,
      commandTerminalStates: counter()
    };
    this.movement = {
      taskIds: new Set(),
      created: 0,
      started: 0,
      observedTaskIds: new Set(),
      sampleEvents: 0,
      terminated: 0,
      terminalStates: counter(),
      dispositions: counter(),
      evidenceFlags: counter()
    };
    this.synergy = {
      combatAttacks: 0,
      hits: 0,
      blocked: 0,
      damage: 0,
      chargeStarts: 0,
      unitDeaths: 0,
      opportunities: new Set(),
      interactions: new Set(),
      outcomes: 0,
      effectiveOutcomes: 0,
      byType: counter()
    };
    this.replay = {
      snapshots: 0,
      unitStateRecords: 0
    };
  }

  add(stream, event) {
    const sequence = event?.eventSequence;
    if (!Number.isInteger(sequence)) return false;
    const seen = this.seenSequences[stream];
    if (!seen || seen.has(sequence)) return false;
    seen.add(sequence);
    increment(this.streamEventCounts, stream);
    increment(this.eventTypeCounts, event.eventType);
    if (stream === "decision") this.addDecision(event);
    if (stream === "movement") this.addMovement(event);
    if (stream === "synergy") this.addSynergy(event);
    if (stream === "replay") this.addReplay(event);
    return true;
  }

  addDecision(event) {
    const data = event.data || {};
    if (event.eventType === "decision_start") {
      this.decisions.starts += 1;
      this.decisions.ids.add(event.decisionId);
    } else if (event.eventType === "decision_complete") {
      this.decisions.completes += 1;
    } else if (event.eventType === "command_generated") {
      this.decisions.commandGenerated += 1;
      this.decisions.commands.add(event.commandId);
    } else if (
      event.eventType === "command_validated" ||
      event.eventType === "command_validation"
    ) {
      if (data.accepted) this.decisions.commandAccepted += 1;
      else {
        this.decisions.commandRejected += 1;
        increment(this.decisions.commandTerminalStates, "rejected");
      }
    } else if (event.eventType === "command_executing") {
      this.decisions.commandExecuting += 1;
    } else if (event.eventType === "command_terminated") {
      increment(this.decisions.commandTerminalStates, data.status);
    } else if (event.eventType === "command_overwritten") {
      increment(this.decisions.commandTerminalStates, "overwritten");
    }
  }

  addMovement(event) {
    const data = event.data || {};
    if (event.eventType === "movement_task_created") {
      this.movement.created += 1;
      this.movement.taskIds.add(event.unitMovementTaskId);
    } else if (event.eventType === "movement_task_state") {
      if (data.to === "started") this.movement.started += 1;
      if (["started", "moving", "progressing", "stalled"].includes(data.to)) {
        this.movement.observedTaskIds.add(event.unitMovementTaskId);
      }
    } else if (event.eventType === "movement_sample") {
      this.movement.sampleEvents += 1;
      this.movement.observedTaskIds.add(event.unitMovementTaskId);
    } else if (event.eventType === "movement_task_terminated") {
      this.movement.terminated += 1;
      increment(this.movement.terminalStates, data.to);
      if (data.diagnosisDisposition) {
        increment(this.movement.dispositions, data.diagnosisDisposition);
      }
      for (const flag of data.evidenceFlags || []) {
        increment(this.movement.evidenceFlags, flag);
      }
    }
  }

  addSynergy(event) {
    const data = event.data || {};
    if (event.eventType === "combat_attack") {
      this.synergy.combatAttacks += 1;
      if (data.hit) this.synergy.hits += 1;
      if (data.blocked) this.synergy.blocked += 1;
      this.synergy.damage += data.damage || 0;
    } else if (event.eventType === "charge_started") {
      this.synergy.chargeStarts += 1;
    } else if (event.eventType === "unit_death") {
      this.synergy.unitDeaths += 1;
    } else if (event.eventType === "synergy_opportunity_start") {
      this.synergy.opportunities.add(data.synergyEventId);
    } else if (event.eventType === "synergy_interaction") {
      if (this.synergy.interactions.has(data.synergyEventId)) return;
      this.synergy.interactions.add(data.synergyEventId);
      increment(this.synergy.byType, data.synergyType);
    } else if (event.eventType === "synergy_outcome") {
      this.synergy.outcomes += 1;
      if (data.eventOutcome === "target_damaged" ||
        data.eventOutcome === "target_defeated") {
        this.synergy.effectiveOutcomes += 1;
      }
    }
  }

  addReplay(event) {
    if (event.eventType !== "replay_snapshot") return;
    this.replay.snapshots += 1;
    this.replay.unitStateRecords += event.data?.units?.length || 0;
  }

  summary() {
    return {
      version: this.version,
      streamEventCounts: { ...this.streamEventCounts },
      eventTypeCounts: { ...this.eventTypeCounts },
      totalEvents: Object.values(this.streamEventCounts)
        .reduce((sum, value) => sum + value, 0),
      decisions: {
        uniqueDecisions: this.decisions.ids.size,
        starts: this.decisions.starts,
        completes: this.decisions.completes,
        uniqueCommands: this.decisions.commands.size,
        commandGenerated: this.decisions.commandGenerated,
        commandAccepted: this.decisions.commandAccepted,
        commandRejected: this.decisions.commandRejected,
        commandExecuting: this.decisions.commandExecuting,
        commandTerminalStates: { ...this.decisions.commandTerminalStates }
      },
      movement: {
        totalMovementTasks: this.movement.taskIds.size,
        created: this.movement.created,
        startedTasks: this.movement.started,
        observedTasks: this.movement.observedTaskIds.size,
        sampleEvents: this.movement.sampleEvents,
        terminated: this.movement.terminated,
        terminalStates: { ...this.movement.terminalStates },
        diagnosisDispositions: { ...this.movement.dispositions },
        evidenceFlags: { ...this.movement.evidenceFlags }
      },
      synergy: {
        combatAttacks: this.synergy.combatAttacks,
        hits: this.synergy.hits,
        blocked: this.synergy.blocked,
        damage: Number(this.synergy.damage.toFixed(4)),
        chargeStarts: this.synergy.chargeStarts,
        unitDeaths: this.synergy.unitDeaths,
        opportunities: this.synergy.opportunities.size,
        interactions: this.synergy.interactions.size,
        outcomes: this.synergy.outcomes,
        effectiveOutcomes: this.synergy.effectiveOutcomes,
        interactionsByType: { ...this.synergy.byType }
      },
      replay: { ...this.replay }
    };
  }
}
