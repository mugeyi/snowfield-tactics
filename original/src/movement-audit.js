import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readMovementTraceArtifacts } from "./movement-trace-analysis.js";

function exclusionReason(task) {
  if (task.status === "target_invalid") return "target_invalid_before_first_sample";
  if (task.status === "unit_dead") return "unit_dead_before_first_sample";
  if (task.status === "superseded") return "superseded_before_first_sample";
  if (task.status === "failed") return "failed_before_first_sample";
  return "no_observation_before_terminal_state";
}

export async function auditMovementStatistics(directory) {
  const records = await readMovementTraceArtifacts(directory);
  const matches = [];
  const excludedTasks = [];
  const unknownByDisposition = {
    no_anomaly_detected: 0,
    anomaly_detected: 0,
    insufficient_evidence: 0,
    not_applicable: 0
  };
  let totalMovementTasks = 0;
  let assignedTasks = 0;
  let startedTasks = 0;
  let observedTasks = 0;
  let arrivedTasks = 0;
  let supersededTasks = 0;
  let targetInvalidTasks = 0;
  let unitDeadTasks = 0;
  let activeAtBattleEndTasks = 0;
  let unknownTasks = 0;
  for (const { trace } of records) {
    const tasks = Object.values(trace.tasks);
    const matchObserved = tasks.filter((task) => task.observed);
    const matchExcluded = tasks.filter((task) => !task.observed);
    const matchAssigned = tasks.filter((task) =>
      task.transitions?.some((entry) => entry.to === "assigned") ||
      task.status !== "created"
    ).length;
    const matchStarted = tasks.filter((task) =>
      task.transitions?.some((entry) => entry.to === "started")
    ).length;
    const matchUnknown = tasks.filter((task) =>
      task.primaryDiagnosis === "unknown"
    );
    totalMovementTasks += tasks.length;
    assignedTasks += matchAssigned;
    startedTasks += matchStarted;
    observedTasks += matchObserved.length;
    arrivedTasks += tasks.filter((task) => task.status === "arrived").length;
    supersededTasks += tasks.filter((task) => task.status === "superseded").length;
    targetInvalidTasks += tasks.filter((task) =>
      task.status === "target_invalid"
    ).length;
    unitDeadTasks += tasks.filter((task) => task.status === "unit_dead").length;
    activeAtBattleEndTasks += tasks.filter((task) =>
      task.status === "active_at_battle_end"
    ).length;
    unknownTasks += matchUnknown.length;
    for (const task of matchUnknown) {
      const disposition = task.diagnosisDisposition || "not_applicable";
      unknownByDisposition[disposition] =
        (unknownByDisposition[disposition] || 0) + 1;
    }
    for (const task of matchExcluded) {
      excludedTasks.push({
        matchId: trace.matchId,
        decisionId: task.decisionId,
        commandId: task.commandId,
        unitMovementTaskId: task.unitMovementTaskId,
        unitId: task.unitId,
        unitType: task.unitType,
        squadId: task.squadId,
        action: task.action,
        status: task.status,
        terminalReason: task.terminalReason,
        transition: task.transitions.at(-1) || null,
        sampleCount: task.sampleCount,
        startDistance: task.startDistance,
        reason: exclusionReason(task)
      });
    }
    matches.push({
      matchId: trace.matchId,
      totalMovementTasks: tasks.length,
      assignedTasks: matchAssigned,
      startedTasks: matchStarted,
      observedTasks: matchObserved.length,
      excludedBeforeObservation: matchExcluded.length,
      arrivedTasks: tasks.filter((task) => task.status === "arrived").length,
      supersededTasks: tasks.filter((task) => task.status === "superseded").length,
      targetInvalidTasks: tasks.filter((task) =>
        task.status === "target_invalid"
      ).length,
      unitDeadTasks: tasks.filter((task) => task.status === "unit_dead").length,
      activeAtBattleEndTasks: tasks.filter((task) =>
        task.status === "active_at_battle_end"
      ).length,
      diagnosisDispositionCounts: matchUnknown.reduce((counts, task) => {
        const disposition = task.diagnosisDisposition || "not_applicable";
        counts[disposition] = (counts[disposition] || 0) + 1;
        return counts;
      }, {
        no_anomaly_detected: 0,
        anomaly_detected: 0,
        insufficient_evidence: 0,
        not_applicable: 0
      })
    });
  }
  const excludedByReason = Object.fromEntries(
    [...new Set(excludedTasks.map((task) => task.reason))].sort().map((reason) => [
      reason,
      excludedTasks.filter((task) => task.reason === reason).length
    ])
  );
  return {
    version: "snowfield-m3-data-audit-v1",
    generatedAt: new Date().toISOString(),
    matchCount: records.length,
    metrics: {
      totalMovementTasks,
      assignedTasks,
      startedTasks,
      observedTasks,
      eligibleMetricTasks: observedTasks,
      excludedBeforeObservation: totalMovementTasks - observedTasks,
      arrivedTasks,
      supersededTasks,
      targetInvalidTasks,
      unitDeadTasks,
      activeAtBattleEndTasks
    },
    rates: {
      arrival: {
        numerator: arrivedTasks,
        denominator: observedTasks,
        excludedBeforeObservation: totalMovementTasks - observedTasks,
        value: observedTasks > 0
          ? Number((arrivedTasks / observedTasks).toFixed(4))
          : null
      },
      overwrite: {
        numerator: supersededTasks,
        denominator: observedTasks,
        excludedBeforeObservation: totalMovementTasks - observedTasks,
        value: observedTasks > 0
          ? Number((supersededTasks / observedTasks).toFixed(4))
          : null
      }
    },
    exclusionAudit: {
      count: excludedTasks.length,
      byReason: excludedByReason,
      tasks: excludedTasks
    },
    unknownAudit: {
      originalUnknownPrimaryDiagnosis: unknownTasks,
      byDisposition: unknownByDisposition,
      interpretation: {
        no_anomaly_detected: "observed task with no anomaly diagnosis or anomaly-specific evidence",
        anomaly_detected: "task has a primary anomaly diagnosis",
        insufficient_evidence: "observed unit-death/failure task without a unique movement anomaly",
        not_applicable: "task has no movement observation and no direct terminal anomaly"
      }
    },
    matches,
    note: "Historical M3 raw event and report files are not rewritten. This is a versioned derived audit."
  };
}

function csv(rows) {
  if (rows.length === 0) return "\n";
  const keys = Object.keys(rows[0]);
  return `${[
    keys.join(","),
    ...rows.map((row) =>
      keys.map((key) => JSON.stringify(row[key] ?? "")).join(",")
    )
  ].join("\n")}\n`;
}

export async function writeMovementAudit(directory) {
  const audit = await auditMovementStatistics(directory);
  await writeFile(
    join(directory, "v0.6.0-m3-data-audit.json"),
    `${JSON.stringify(audit, null, 2)}\n`,
    "utf8"
  );
  await writeFile(
    join(directory, "v0.6.0-m3-excluded-tasks.csv"),
    csv(audit.exclusionAudit.tasks),
    "utf8"
  );
  return audit;
}
