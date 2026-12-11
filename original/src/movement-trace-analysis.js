import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  movementDiagnosisDisposition,
  summarizeMovementTrace
} from "./movement-trace.js";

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

function taskFromCreation(event) {
  return {
    unitMovementTaskId: event.unitMovementTaskId,
    squadMovementTaskId: event.squadMovementTaskId,
    matchId: event.matchId,
    agentId: event.agentId,
    decisionId: event.decisionId,
    commandId: event.commandId,
    commandIds: [event.commandId],
    side: event.data.side || null,
    unitId: event.unitId,
    unitType: event.data.unitType,
    squadId: event.squadId,
    action: event.data.action || null,
    commandType: event.data.commandType || null,
    createdSimTime: event.simTime,
    createdSimStep: event.simStep,
    startPosition: event.data.startPosition,
    startDistance: event.data.startDistance,
    speed: event.data.speed,
    initialTarget: event.data.target,
    currentTarget: event.data.target,
    status: "created",
    terminalReason: null,
    endedSimTime: null,
    endedSimStep: null,
    currentDistance: event.data.startDistance,
    minimumDistance: event.data.startDistance,
    maximumDistance: event.data.startDistance,
    pathLength: 0,
    netDisplacement: 0,
    closingDistance: 0,
    samples: [],
    transitions: [],
    evidenceFlags: [],
    evidence: {},
    primaryDiagnosis: "unknown",
    confidence: "low",
    diagnosisEvidence: {}
  };
}

function squadFromEvent(event) {
  return {
    squadMovementTaskId: event.squadMovementTaskId,
    matchId: event.matchId,
    agentId: event.agentId,
    decisionId: event.decisionId,
    commandId: event.commandId,
    commandIds: [event.commandId],
    side: event.data.side || null,
    squadId: event.squadId,
    createdSimTime: event.simTime,
    createdSimStep: event.simStep,
    initialMembers: event.data.initialMembers,
    actualMembers: 0,
    unitTaskIds: [],
    target: event.data.target || null,
    action: event.data.action || null,
    commandType: event.data.commandType || null
  };
}

export function reconstructMovementTrace(events, {
  matchId,
  agentId,
  controlledSide = null,
  sampleInterval = 0.5,
  finalResult = null
} = {}) {
  const trace = {
    matchId: matchId || events[0]?.matchId || null,
    agentId: agentId || events[0]?.agentId || null,
    controlledSide,
    sampleInterval,
    events,
    tasks: {},
    squadTasks: {},
    unitTaskHistory: {},
    commandsToTasks: {},
    finalResult
  };
  for (const event of events) {
    if (event.eventType === "squad_movement_task_created") {
      trace.squadTasks[event.squadMovementTaskId] = squadFromEvent(event);
      continue;
    }
    if (event.eventType === "movement_task_created") {
      const task = taskFromCreation(event);
      trace.tasks[event.unitMovementTaskId] = task;
      trace.unitTaskHistory[event.unitId] ||= [];
      trace.unitTaskHistory[event.unitId].push(event.unitMovementTaskId);
      const squadTask = trace.squadTasks[event.squadMovementTaskId];
      if (squadTask && !squadTask.unitTaskIds.includes(event.unitMovementTaskId)) {
        squadTask.unitTaskIds.push(event.unitMovementTaskId);
      }
      const commandIds = trace.commandsToTasks[event.commandId] ||= [];
      if (!commandIds.includes(event.unitMovementTaskId)) {
        commandIds.push(event.unitMovementTaskId);
      }
      continue;
    }
    const task = event.unitMovementTaskId
      ? trace.tasks[event.unitMovementTaskId]
      : null;
    if (!task) continue;
    if (event.eventType === "movement_task_reused") {
      if (event.commandId && !task.commandIds.includes(event.commandId)) {
        task.commandIds.push(event.commandId);
        const commandIds = trace.commandsToTasks[event.commandId] ||= [];
        if (!commandIds.includes(task.unitMovementTaskId)) {
          commandIds.push(task.unitMovementTaskId);
        }
        const squadTask = trace.squadTasks[task.squadMovementTaskId];
        if (squadTask && !squadTask.commandIds.includes(event.commandId)) {
          squadTask.commandIds.push(event.commandId);
        }
      }
    } else if (event.eventType === "movement_task_state") {
      task.transitions.push({
        ...event.data,
        simTime: event.simTime,
        simStep: event.simStep
      });
      task.status = event.data.to;
    } else if (event.eventType === "movement_sample") {
      task.samples.push(event.data);
      task.currentDistance = event.data.distance;
      task.minimumDistance = Math.min(
        task.minimumDistance,
        event.data.distance
      );
      task.maximumDistance = Math.max(
        task.maximumDistance,
        event.data.distance
      );
      task.pathLength = event.data.pathLength;
      task.netDisplacement = event.data.netDisplacement;
      task.closingDistance = event.data.closingDistance;
      task.currentTarget = {
        type: event.data.targetType,
        unitId: event.data.targetUnitId,
        position: event.data.targetPosition
      };
    } else if (event.eventType === "movement_task_terminated") {
      task.transitions.push({
        ...event.data,
        simTime: event.simTime,
        simStep: event.simStep
      });
      task.status = event.data.to;
      task.terminalReason = event.data.reason;
      task.endedSimTime = event.simTime;
      task.endedSimStep = event.simStep;
      task.primaryDiagnosis =
        event.data.primaryDiagnosis || task.primaryDiagnosis;
      task.confidence = event.data.confidence || task.confidence;
      task.evidenceFlags = event.data.evidenceFlags || task.evidenceFlags;
      task.evidence = event.data.evidence || task.evidence;
    }
  }
  for (const squadTask of Object.values(trace.squadTasks)) {
    squadTask.actualMembers = squadTask.unitTaskIds.length;
  }
  for (const task of Object.values(trace.tasks)) {
    const lastSample = task.samples.at(-1);
    const duration = (task.endedSimTime ?? lastSample?.simTime ?? task.createdSimTime) -
      task.createdSimTime;
    task.durationSeconds = Number(Math.max(0, duration).toFixed(3));
    task.sampleCount = task.samples.length;
    task.observed = task.sampleCount > 0 ||
      task.transitions.some((entry) =>
        ["started", "moving", "progressing", "stalled"].includes(entry.to)
      );
    task.diagnosisDisposition = movementDiagnosisDisposition(task);
    task.effectiveClosingSpeed = task.durationSeconds > 0
      ? Number(
          (Math.max(0, task.closingDistance) / task.durationSeconds).toFixed(4)
        )
      : null;
  }
  trace.summary = summarizeMovementTrace(trace);
  return trace;
}

export async function readMovementTraceArtifacts(directory) {
  const movementDirectory = join(directory, "movement-traces");
  const files = (await readdir(movementDirectory))
    .filter((file) => file.endsWith(".movement-events.jsonl"))
    .sort();
  const records = [];
  for (const file of files) {
    const events = (await readFile(
      join(movementDirectory, file),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const matchId = file.replace(".movement-events.jsonl", "");
    let stored = null;
    try {
      stored = JSON.parse(await readFile(
        join(movementDirectory, `${matchId}.movement-tasks.json`),
        "utf8"
      ));
    } catch {
      // A trace without task metadata can still be reconstructed from events.
    }
    const trace = reconstructMovementTrace(events, {
      matchId,
      agentId: stored?.agentId || events[0]?.agentId || null,
      controlledSide: stored?.controlledSide || null,
      sampleInterval: stored?.sampleInterval || 0.5,
      finalResult: stored?.finalResult || null
    });
    records.push({ trace, stored });
  }
  return records;
}

function aggregateCounts(matches, selector) {
  const totals = {};
  for (const match of matches) {
    for (const [key, value] of Object.entries(selector(match))) {
      totals[key] = (totals[key] || 0) + value;
    }
  }
  return totals;
}

function markdownReport(analysis) {
  const rows = analysis.matches.map((match) =>
    `| \`${match.matchId}\` | ${match.taskCount} | ${match.squadTaskCount} | ${match.statusCounts.arrived} | ${match.statusCounts.superseded} | ${match.statusCounts.target_invalid} | ${match.statusCounts.unit_dead} | ${match.statusCounts.active_at_battle_end} | ${match.diagnosisCounts.stuck} | ${match.diagnosisCounts.oscillating} |`
  );
  return [
    "# Snowfield V0.6.0 M3 Movement Diagnostics v2",
    "",
    "This report is regenerated from raw `movement-events.jsonl` files.",
    "",
    "## Totals",
    "",
    `- Matches: ${analysis.matchCount}`,
    `- Total movement tasks: ${analysis.taskCount}`,
    `- Assigned tasks: ${analysis.matches.reduce((sum, match) => sum + match.assignedTasks, 0)}`,
    `- Started tasks: ${analysis.matches.reduce((sum, match) => sum + match.startedTasks, 0)}`,
    `- Observed tasks: ${analysis.matches.reduce((sum, match) => sum + match.observedTasks, 0)}`,
    `- Excluded before observation: ${analysis.matches.reduce((sum, match) => sum + match.excludedBeforeObservation, 0)}`,
    `- Unit movement tasks: ${analysis.taskCount}`,
    `- Squad movement tasks: ${analysis.squadTaskCount}`,
    `- Movement events: ${analysis.eventCount}`,
    `- Units with movement tasks: ${analysis.unitsWithMovementTasks}`,
    `- Tasks observed entering started: ${analysis.observedStateTotals.started}`,
    `- Tasks observed entering progressing: ${analysis.observedStateTotals.progressing}`,
    `- Tasks observed entering stalled: ${analysis.observedStateTotals.stalled}`,
    `- Arrival rate: ${analysis.arrivalRate}`,
    `- Overwrite rate: ${analysis.overwriteRate}`,
    `- Diagnosis dispositions: ${JSON.stringify(analysis.diagnosisDispositionTotals)}`,
    "",
    "## Per match",
    "",
    "| Match | Tasks | Squads | Arrived | Overwritten | Target invalid | Unit dead | Active at end | Stuck | Oscillating |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows,
    "",
    "## Interpretation",
    "",
    "Movement diagnoses are evidence classifications, not judgments about the",
    "strategic correctness of an Agent order. A stalled unit is not automatically",
    "classified as blocked; collision contacts are required for the blocked label.",
    ""
  ].join("\n");
}

export async function analyzeMovementTraceDirectory(directory) {
  const records = await readMovementTraceArtifacts(directory);
  const matches = records.map((record) => record.trace.summary);
  const taskCount = matches.reduce((sum, match) => sum + match.taskCount, 0);
  const squadTaskCount = matches.reduce((sum, match) =>
    sum + match.squadTaskCount, 0
  );
  const eventCount = records.reduce((sum, record) =>
    sum + record.trace.events.length, 0
  );
  const executed = matches.reduce((sum, match) =>
    sum + match.executedTaskCount, 0
  );
  const arrived = matches.reduce((sum, match) =>
    sum + match.statusCounts.arrived, 0
  );
  const superseded = matches.reduce((sum, match) =>
    sum + match.statusCounts.superseded, 0
  );
  const summary = {
    version: "snowfield-movement-analysis-v1",
    generatedAt: new Date().toISOString(),
    matchCount: matches.length,
    taskCount,
    squadTaskCount,
    eventCount,
    movementCommandCount: matches.reduce((sum, match) =>
      sum + match.movementCommandCount, 0
    ),
    unitsWithMovementTasks: matches.reduce((sum, match) =>
      sum + match.unitsWithMovementTasks, 0
    ),
    statusTotals: aggregateCounts(matches, (match) => match.statusCounts),
    diagnosisDispositionTotals: aggregateCounts(matches, (match) =>
      match.diagnosisDispositionCounts
    ),
    observedStateTotals: aggregateCounts(matches, (match) =>
      match.observedStateCounts
    ),
    diagnosisTotals: aggregateCounts(matches, (match) => match.diagnosisCounts),
    evidenceFlagTotals: aggregateCounts(matches, (match) =>
      match.evidenceFlagCounts
    ),
    arrivalRate: executed > 0 ? Number((arrived / executed).toFixed(4)) : 0,
    overwriteRate: executed > 0 ? Number((superseded / executed).toFixed(4)) : 0,
    methodology: {
      arrivalRateDenominator: "unit tasks with observed samples or movement transitions",
      overwriteRateDenominator: "unit tasks with observed samples or movement transitions"
    },
    matches,
    caveat: "Movement classifications describe observed evidence; they do not prove a tactical decision was wrong."
  };
  const unitRows = records.flatMap(({ trace }) =>
    Object.values(trace.tasks).map((task) => ({
      matchId: trace.matchId,
      agentId: trace.agentId,
      decisionId: task.decisionId,
      commandId: task.commandId,
      squadMovementTaskId: task.squadMovementTaskId,
      unitMovementTaskId: task.unitMovementTaskId,
      unitId: task.unitId,
      unitType: task.unitType,
      squadId: task.squadId,
      action: task.action,
      status: task.status,
      terminalReason: task.terminalReason,
      primaryDiagnosis: task.primaryDiagnosis,
      confidence: task.confidence,
      evidenceFlags: (task.evidenceFlags || []).join("|"),
      durationSeconds: task.durationSeconds,
      sampleCount: task.sampleCount,
      pathLength: task.pathLength,
      netDisplacement: task.netDisplacement,
      closingDistance: task.closingDistance,
      effectiveClosingSpeed: task.effectiveClosingSpeed
    }))
  );
  const squadRows = matches.flatMap((match) =>
    match.squadTasks.map((squad) => ({
      matchId: match.matchId,
      squadMovementTaskId: squad.squadMovementTaskId,
      decisionId: squad.decisionId,
      commandId: squad.commandId,
      squadId: squad.squadId,
      action: squad.action,
      initialMembers: squad.initialMembers,
      actualMembers: squad.actualMembers,
      arrivedMembers: squad.arrivedMembers,
      overwrittenMembers: squad.overwrittenMembers,
      targetInvalidMembers: squad.targetInvalidMembers,
      deadMembers: squad.deadMembers,
      activeAtBattleEndMembers: squad.activeAtBattleEndMembers,
      averageTargetDistanceChange: squad.averageTargetDistanceChange,
      spacingChange: squad.spacingChange
    }))
  );
  return { summary, unitRows, squadRows, records };
}

export async function writeMovementAnalysis(directory) {
  const analysis = await analyzeMovementTraceDirectory(directory);
  await writeFile(
    join(directory, "v0.6.0-movement-summary-v2.json"),
    `${JSON.stringify(analysis.summary, null, 2)}\n`,
    "utf8"
  );
  await writeFile(
    join(directory, "v0.6.0-unit-movement-summary-v2.csv"),
    csv(analysis.unitRows),
    "utf8"
  );
  await writeFile(
    join(directory, "v0.6.0-squad-movement-summary-v2.csv"),
    csv(analysis.squadRows),
    "utf8"
  );
  await writeFile(
    join(directory, "v0.6.0-movement-diagnostics-v2.md"),
    markdownReport(analysis.summary),
    "utf8"
  );
  return analysis;
}
