function counts(values) {
  const result = {};
  for (const value of values) result[value] = (result[value] || 0) + 1;
  return result;
}

function equalJson(first, second) {
  const stable = (value) => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [
        key,
        stable(value[key])
      ]));
    }
    return value;
  };
  return JSON.stringify(stable(first)) === JSON.stringify(stable(second));
}

function pruneZeros(value) {
  return Object.fromEntries(Object.entries(value || {}).filter(([, count]) => count !== 0));
}

export function compareIncrementalDiagnostics(raw) {
  const incremental = raw.incrementalDiagnostics;
  const differences = [];
  if (!incremental) {
    return {
      ok: false,
      differences: [{ field: "incrementalDiagnostics", expected: "object", actual: null }]
    };
  }
  if (raw.decisionTrace) {
    const commands = Object.values(raw.decisionTrace.commands);
    const expected = {
      uniqueDecisions: raw.decisionTrace.decisions.length,
      starts: raw.decisionTrace.decisions.length,
      completes: raw.decisionTrace.decisions.length,
      uniqueCommands: commands.length,
      commandGenerated: commands.length,
      commandAccepted: commands.filter((command) => command.status !== "rejected").length,
      commandRejected: commands.filter((command) => command.status === "rejected").length,
      commandExecuting: commands.filter((command) =>
        command.history.some((entry) => entry.status === "executing")
      ).length,
      commandTerminalStates: counts(commands.map((command) => command.status))
    };
    for (const [field, value] of Object.entries(expected)) {
      if (!equalJson(incremental.decisions[field], value)) {
        differences.push({
          field: `decisions.${field}`,
          expected: value,
          actual: incremental.decisions[field]
        });
      }
    }
  }
  if (raw.movementTrace) {
    const summary = raw.movementTrace.summary;
    const expected = {
      totalMovementTasks: summary.totalMovementTasks,
      created: summary.totalMovementTasks,
      startedTasks: summary.startedTasks,
      observedTasks: summary.observedTasks,
      sampleEvents: Object.values(raw.movementTrace.tasks)
        .reduce((sum, task) => sum + task.samples.length, 0),
      terminated: summary.totalMovementTasks,
      terminalStates: pruneZeros(summary.statusCounts),
      diagnosisDispositions: pruneZeros(summary.diagnosisDispositionCounts),
      evidenceFlags: summary.evidenceFlagCounts
    };
    for (const [field, value] of Object.entries(expected)) {
      if (!equalJson(incremental.movement[field], value)) {
        differences.push({
          field: `movement.${field}`,
          expected: value,
          actual: incremental.movement[field]
        });
      }
    }
  }
  if (raw.synergyTrace) {
    const summary = raw.synergyTrace.summary;
    const attacks = raw.synergyTrace.combatAttacks;
    const expected = {
      combatAttacks: attacks.length,
      hits: attacks.filter((attack) => attack.hit).length,
      blocked: attacks.filter((attack) => attack.blocked).length,
      damage: Number(attacks.reduce((sum, attack) => sum + attack.damage, 0).toFixed(4)),
      chargeStarts: raw.synergyTrace.chargeStarts.length,
      unitDeaths: raw.synergyTrace.unitDeaths.length,
      opportunities: raw.synergyTrace.opportunities.length,
      interactions: raw.synergyTrace.interactions.length,
      outcomes: raw.synergyTrace.interactions.length,
      effectiveOutcomes: summary.effectiveOutcomeCount,
      interactionsByType: Object.fromEntries(Object.entries(summary.byType)
        .map(([type, entry]) => [type, entry.interactionCount])
        .filter(([, value]) => value > 0))
    };
    for (const [field, value] of Object.entries(expected)) {
      if (!equalJson(incremental.synergy[field], value)) {
        differences.push({
          field: `synergy.${field}`,
          expected: value,
          actual: incremental.synergy[field]
        });
      }
    }
  }
  if (raw.replaySnapshotTrace) {
    const expected = {
      snapshots: raw.replaySnapshotTrace.snapshots.length,
      unitStateRecords: raw.replaySnapshotTrace.snapshots.reduce(
        (sum, snapshot) => sum + snapshot.units.length,
        0
      )
    };
    for (const [field, value] of Object.entries(expected)) {
      if (incremental.replay?.[field] !== value) {
        differences.push({
          field: `replay.${field}`,
          expected: value,
          actual: incremental.replay?.[field]
        });
      }
    }
  }
  return {
    ok: differences.length === 0,
    differences,
    incremental
  };
}
