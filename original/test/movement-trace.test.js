import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { runBattle } from "../src/headless-sim.js";
import {
  validateMovementTrace,
  createMovementTrace,
  finalizeMovementTrace,
  observeMovementTrace,
  recordMovementCollision,
  recordMovementCommand,
  recordMovementDeath,
  summarizeMovementTrace
} from "../src/movement-trace.js";
import { reconstructMovementTrace } from "../src/movement-trace-analysis.js";
import {
  normalizeExperimentPlan,
  runExperimentPlan
} from "../src/experiment-runner.js";

let commandSequence = 0;

function unit(id, overrides = {}) {
  return {
    id,
    side: "player",
    type: "sword",
    speed: 3,
    speedCurrent: 0,
    dead: false,
    slot: id,
    pos: { x: 0, z: 0 },
    formationTarget: { x: 0, z: 0 },
    rangedRange: 0,
    target: null,
    ...overrides
  };
}

function command(unitIds, action, target, overrides = {}) {
  commandSequence += 1;
  return {
    commandId: `command-${commandSequence}`,
    decisionId: "decision-1",
    clientOrderId: `client-${commandSequence}`,
    type: "unit_order",
    side: "player",
    unitIds: [...unitIds],
    action,
    target,
    ...overrides
  };
}

function createState(units, matchId = "synthetic-match") {
  const movementTrace = createMovementTrace({
    matchId,
    agentId: "adaptive-v2",
    controlledSide: "player"
  });
  return {
    battleId: matchId,
    time: 0,
    tick: 0,
    fixedStep: 0.5,
    units,
    unitOrders: {
      player: new Map(),
      enemy: new Map()
    },
    movementTrace
  };
}

function applySyntheticCommand(state, cmd) {
  const order = {
    unitIds: [...cmd.unitIds],
    action: cmd.action,
    target: cmd.target || null,
    targetUnitId: cmd.target?.unitId ?? null,
    version: ++state.tick + 1,
    source: "agent",
    agentId: "adaptive-v2",
    issuedAt: state.time,
    traceCommandId: cmd.commandId,
    decisionId: cmd.decisionId
  };
  for (const unitId of cmd.unitIds) {
    state.unitOrders.player.set(unitId, order);
  }
  recordMovementCommand(state, {
    side: "player",
    command: cmd,
    previousOrders: new Map()
  });
}

function sample(state, x, z = 0) {
  state.time = Number((state.time + 0.5).toFixed(3));
  state.tick += 15;
  const primary = state.units.find((entry) =>
    entry.side === "player" && !entry.dead
  );
  if (primary) primary.pos = { x, z };
  observeMovementTrace(state);
}

function finish(state, terminationReason = "time_limit") {
  return finalizeMovementTrace(
    state.movementTrace,
    state,
    {
      outcome: "draw",
      outcomeBasis: "draw",
      terminationReason,
      duration: state.time
    }
  );
}

function comparableCommands(commands) {
  return Object.fromEntries(Object.entries(commands).map(([commandId, command]) => [
    commandId,
    {
      ...command,
      history: command.history.map(({ wallTime: _wallTime, ...entry }) => entry)
    }
  ]));
}

test("M3 movement IDs, command links and unit history remain stable and unique", () => {
  const state = createState([
    unit(1),
    unit(2, { pos: { x: 1, z: 0 } })
  ], "m3-links");
  const first = command([1, 2], "move", { x: 20, z: 0 });
  applySyntheticCommand(state, first);
  const trace = state.movementTrace;
  assert.equal(trace.integrity, undefined);
  assert.equal(Object.keys(trace.tasks).length, 2);
  assert.equal(new Set(Object.keys(trace.tasks)).size, 2);
  assert.equal(
    Object.values(trace.tasks).every((task) =>
      task.matchId === "m3-links" &&
      task.commandIds.includes(first.commandId) &&
      trace.squadTasks[task.squadMovementTaskId]
    ),
    true
  );
  assert.equal(trace.commandsToTasks[first.commandId].length, 2);
  assert.deepEqual(trace.unitTaskHistory[1].length, 1);
  assert.deepEqual(trace.unitTaskHistory[2].length, 1);

  const duplicate = command([1, 2], "move", { x: 20, z: 0 });
  applySyntheticCommand(state, duplicate);
  assert.equal(Object.keys(trace.tasks).length, 2);
  assert.equal(trace.commandsToTasks[duplicate.commandId].length, 2);

  state.time = 0.5;
  const replacement = command([1], "move", { x: 30, z: 0 });
  applySyntheticCommand(state, replacement);
  assert.equal(Object.keys(trace.tasks).length, 3);
  assert.equal(trace.unitTaskHistory[1].length, 2);
  const oldTask = trace.tasks[trace.unitTaskHistory[1][0]];
  assert.equal(oldTask.status, "superseded");
  assert.equal(oldTask.primaryDiagnosis, "order_overwritten");
  assert.equal(trace.integrity, undefined);
  assert.equal(finish(state).integrity.ok, true);
});

test("M3 moving, progressing and arrival lifecycle uses actual samples", () => {
  const state = createState([unit(1)]);
  applySyntheticCommand(state, command([1], "move", { x: 10, z: 0 }));
  const taskId = state.movementTrace.unitTaskHistory[1][0];
  sample(state, 1);
  sample(state, 3);
  sample(state, 6);
  sample(state, 9);
  const task = state.movementTrace.tasks[taskId];
  assert.ok(task.transitions.some((entry) =>
    ["started", "progressing"].includes(entry.to)
  ));
  assert.equal(task.status, "arrived");
  assert.equal(task.terminalReason, "target_reached");
  assert.ok(task.pathLength > 8);
  assert.ok(task.netDisplacement > 8);
  assert.ok(task.closingDistance > 7);
  assert.equal(task.samples.length, 4);
  assert.equal(task.samples.at(-1).simTime, 2);
  const trace = finish(state);
  assert.equal(trace.summary.statusCounts.arrived, 1);
  assert.equal(trace.summary.arrivalRate, 1);
});

test("M3 target invalidation, unit death and battle-end activity are distinct", () => {
  const target = unit(2, { side: "enemy", pos: { x: 20, z: 0 } });
  const state = createState([unit(1, { target }), target], "m3-terminal");
  applySyntheticCommand(state, command(
    [1],
    "focus",
    { unitId: 2 },
    { targetUnitId: 2 }
  ));
  const targetTaskId = state.movementTrace.unitTaskHistory[1][0];
  target.dead = true;
  recordMovementDeath(state, target);
  assert.equal(
    state.movementTrace.tasks[targetTaskId].status,
    "target_invalid"
  );
  assert.equal(
    state.movementTrace.tasks[targetTaskId].primaryDiagnosis,
    "target_invalid"
  );

  const secondState = createState([unit(3)], "m3-unit-dead");
  applySyntheticCommand(secondState, command([3], "move", { x: 20, z: 0 }));
  const dying = secondState.units[0];
  dying.dead = true;
  recordMovementDeath(secondState, dying);
  assert.equal(
    secondState.movementTrace.tasks[secondState.movementTrace.unitTaskHistory[3][0]]
      .status,
    "unit_dead"
  );

  const activeState = createState([unit(4)], "m3-active");
  applySyntheticCommand(activeState, command([4], "move", { x: 50, z: 0 }));
  const activeTrace = finish(activeState, "commander_eliminated");
  assert.equal(activeTrace.summary.statusCounts.active_at_battle_end, 1);
  assert.equal(
    Object.values(activeTrace.tasks)[0].terminalReason,
    "commander_eliminated"
  );
});

test("M3 stuck and collision-backed blocked classifications require evidence windows", () => {
  const stuckState = createState([unit(1)], "m3-stuck");
  applySyntheticCommand(stuckState, command([1], "move", { x: 20, z: 0 }));
  for (let index = 0; index < 4; index += 1) sample(stuckState, 0);
  const stuckTaskId = stuckState.movementTrace.unitTaskHistory[1][0];
  const stuckTask = stuckState.movementTrace.tasks[stuckTaskId];
  assert.equal(stuckTask.status, "stalled");
  assert.equal(stuckTask.primaryDiagnosis, "stuck");
  assert.ok(stuckTask.evidenceFlags.includes("stalled_window"));

  const blockedState = createState([unit(5)], "m3-blocked");
  applySyntheticCommand(blockedState, command([5], "move", { x: 20, z: 0 }));
  for (let index = 0; index < 4; index += 1) {
    recordMovementCollision(blockedState, {
      contacts: new Map([[5, { friend: 1, enemy: 0 }]]),
      corrections: new Map([[5, { dx: -0.1, dz: 0 }]])
    });
    blockedState.time = Number((blockedState.time + 0.5).toFixed(3));
    blockedState.tick += 15;
    observeMovementTrace(blockedState);
  }
  const blockedTask = blockedState.movementTrace.tasks[
    blockedState.movementTrace.unitTaskHistory[5][0]
  ];
  assert.equal(blockedTask.primaryDiagnosis, "blocked");
  assert.equal(blockedTask.confidence, "medium");
  assert.ok(blockedTask.evidenceFlags.includes("collision_contact"));
});

test("M3 wrong-direction and oscillating diagnoses use motion direction, not one sample", () => {
  const wrongState = createState([unit(1)], "m3-wrong");
  applySyntheticCommand(wrongState, command([1], "move", { x: 10, z: 0 }));
  sample(wrongState, -1);
  sample(wrongState, -2);
  sample(wrongState, -3);
  sample(wrongState, -4);
  const wrongTask = wrongState.movementTrace.tasks[
    wrongState.movementTrace.unitTaskHistory[1][0]
  ];
  assert.equal(wrongTask.primaryDiagnosis, "retreating_wrong_direction");

  const oscillatingState = createState([unit(7)], "m3-oscillating");
  applySyntheticCommand(
    oscillatingState,
    command([7], "move", { x: 20, z: 0 })
  );
  for (const position of [2, 4, 2, 0, 2, 4, 2]) {
    sample(oscillatingState, position);
  }
  const oscillatingTask = oscillatingState.movementTrace.tasks[
    oscillatingState.movementTrace.unitTaskHistory[7][0]
  ];
  assert.equal(oscillatingTask.primaryDiagnosis, "oscillating");
  assert.ok(oscillatingTask.reversalCount >= 3);
});

test("M3 almost-identical reposition is only reported as a candidate", () => {
  const state = createState([unit(1)], "m3-reposition");
  applySyntheticCommand(state, command([1], "move", { x: 3, z: 0 }));
  sample(state, 2);
  sample(state, 3);
  state.units[0].pos = { x: -1, z: 0 };
  state.time = 1.5;
  applySyntheticCommand(state, command([1], "move", { x: 3.5, z: 0 }));
  const latestTask = state.movementTrace.tasks[
    state.movementTrace.unitTaskHistory[1].at(-1)
  ];
  assert.equal(
    latestTask.primaryDiagnosis,
    "unnecessary_reposition_candidate"
  );
  assert.equal(latestTask.confidence, "low");
});

test("M3 squad summary allows partial arrival, overwrite and death per member", () => {
  const state = createState([
    unit(1),
    unit(2),
    unit(3)
  ], "m3-partial-squad");
  applySyntheticCommand(state, command([1, 2, 3], "move", { x: 20, z: 0 }));
  sample(state, 20);
  state.time = 0.5;
  const overwrite = command([2], "move", { x: -20, z: 0 });
  applySyntheticCommand(state, overwrite);
  const dying = state.units.find((entry) => entry.id === 3);
  dying.dead = true;
  recordMovementDeath(state, dying);
  const trace = finish(state);
  const firstSquad = trace.summary.squadTasks.find((squad) =>
    squad.commandIds.includes(trace.tasks[trace.unitTaskHistory[1][0]].commandId)
  );
  assert.equal(firstSquad.initialMembers, 3);
  assert.equal(firstSquad.arrivedMembers, 1);
  assert.equal(firstSquad.overwrittenMembers, 1);
  assert.equal(firstSquad.deadMembers, 1);
  assert.equal(
    firstSquad.statusCounts.arrived +
      firstSquad.statusCounts.superseded +
      firstSquad.statusCounts.unit_dead,
    3
  );
});

test("M3 moving target records target motion without blaming stationary unit", () => {
  const target = unit(2, { side: "enemy", pos: { x: 10, z: 0 } });
  const state = createState([unit(1, { target }), target], "m3-moving-target");
  applySyntheticCommand(state, command(
    [1],
    "focus",
    { unitId: 2 },
    { targetUnitId: 2 }
  ));
  target.pos = { x: 11, z: 0 };
  sample(state, 0);
  target.pos = { x: 12, z: 0 };
  sample(state, 0);
  const task = state.movementTrace.tasks[
    state.movementTrace.unitTaskHistory[1][0]
  ];
  assert.ok(task.samples.at(-1).targetMoved >= 0.9);
  assert.notEqual(task.primaryDiagnosis, "retreating_wrong_direction");
});

test("M3 diagnostics do not change a deterministic Adaptive battle", () => {
  const roster = {
    spear: 5,
    sword: 3,
    archer: 3,
    lancer: 2,
    horsearcher: 1
  };
  const base = {
    battleId: "m3-invariance",
    seed: 991,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: BUILT_IN_STRATEGIES["adaptive-v2"],
      enemy: BUILT_IN_STRATEGIES["defensive-v2"]
    },
    agentMetadata: {
      player: { agentId: "adaptive-v2", protocolVersion: 2 },
      enemy: { agentId: "defensive-v2", protocolVersion: 2 }
    },
    cpu: false,
    maxDuration: 5,
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true
  };
  const control = runBattle(base);
  const traced = runBattle({ ...base, movementDiagnostics: true });
  assert.equal(traced.outcome, control.outcome);
  assert.equal(traced.terminationReason, control.terminationReason);
  assert.equal(traced.actualSteps, control.actualSteps);
  assert.deepEqual(traced.survivors, control.survivors);
  assert.deepEqual(traced.lossesByType, control.lossesByType);
  assert.deepEqual(
    comparableCommands(traced.decisionTrace.commands),
    comparableCommands(control.decisionTrace.commands)
  );
  assert.ok(traced.movementTrace.summary.taskCount > 0);
  assert.equal(traced.movementTrace.integrity.ok, true);
});

test("M3 experiment runner writes attempt-isolated movement logs", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-movement-runner-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "m3-runner",
    configVersion: "3",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [5],
    durations: [3],
    roster: {
      spear: 5,
      sword: 3,
      archer: 3,
      lancer: 2,
      horsearcher: 1
    },
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "m3-test" });
  const result = await runExperimentPlan({
    plan,
    outputDirectory: directory
  });
  assert.equal(result.manifest.counts.completed, 1);
  assert.equal(result.summary.movementDiagnostics.tracedMatches, 1);
  const [match] = Object.values(result.manifest.matches);
  const normalized = JSON.parse(await readFile(
    join(directory, match.resultFile),
    "utf8"
  ));
  assert.equal(normalized.movementDiagnostics.enabled, true);
  assert.ok(normalized.movementDiagnostics.taskCount > 0);
  const events = await readFile(
    join(directory, normalized.movementDiagnostics.eventsFile),
    "utf8"
  );
  assert.equal(
    events.trimEnd().split(/\r?\n/).length,
    normalized.movementDiagnostics.eventCount
  );
  const taskFiles = await readdir(join(directory, "movement-traces"));
  assert.equal(taskFiles.some((file) => file.includes(".partial.")), false);
  const tasks = JSON.parse(await readFile(
    join(directory, normalized.movementDiagnostics.tasksFile),
    "utf8"
  ));
  assert.equal(tasks.integrity.ok, true);
  assert.equal(
    tasks.summary.taskCount,
    normalized.movementDiagnostics.taskCount
  );
});

test("M3 raw events reconstruct the same task and diagnosis counts", () => {
  const state = createState([unit(1)], "m3-replay");
  applySyntheticCommand(state, command([1], "move", { x: 20, z: 0 }));
  for (let index = 0; index < 4; index += 1) sample(state, 0);
  const finalized = finish(state);
  const reconstructed = reconstructMovementTrace(
    finalized.events,
    {
      matchId: finalized.matchId,
      agentId: finalized.agentId,
      controlledSide: finalized.controlledSide,
      sampleInterval: finalized.sampleInterval,
      finalResult: finalized.finalResult
    }
  );
  assert.equal(reconstructed.summary.taskCount, finalized.summary.taskCount);
  assert.equal(
    reconstructed.summary.squadTaskCount,
    finalized.summary.squadTaskCount
  );
  assert.equal(
    reconstructed.summary.statusCounts.stalled,
    finalized.summary.statusCounts.stalled
  );
  assert.equal(
    reconstructed.summary.diagnosisCounts.stuck,
    finalized.summary.diagnosisCounts.stuck
  );
  assert.equal(
    Object.values(reconstructed.tasks)[0].samples.length,
    Object.values(finalized.tasks)[0].samples.length
  );
});

test("M3 validation rejects incomplete event order and orphan tasks", () => {
  const state = createState([unit(1)], "m3-invalid");
  applySyntheticCommand(state, command([1], "move", { x: 20, z: 0 }));
  const trace = structuredClone(finish(state));
  trace.events[1].eventSequence = trace.events[0].eventSequence;
  const brokenOrder = validateMovementTrace(trace);
  assert.equal(brokenOrder.ok, false);
  assert.match(brokenOrder.errors.join(" "), /event sequence not increasing/);

  const secondState = createState([unit(1)], "m3-orphan");
  applySyntheticCommand(
    secondState,
    command([1], "move", { x: 20, z: 0 })
  );
  const orphaned = structuredClone(finish(secondState));
  const task = Object.values(orphaned.tasks)[0];
  delete orphaned.squadTasks[task.squadMovementTaskId];
  const brokenLink = validateMovementTrace(orphaned);
  assert.equal(brokenLink.ok, false);
  assert.match(brokenLink.errors.join(" "), /missing squad task/);
});

test("M3 interrupted movement attempts remain isolated from successful retry", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-movement-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "m3-recovery",
    configVersion: "3",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [13],
    durations: [2],
    roster: { spear: 4, sword: 3, archer: 3, lancer: 2, horsearcher: 1 },
    decisionIntervalMs: 1000,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "m3-recovery-test" });
  const { writeFile } = await import("node:fs/promises");
  const first = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: async (_match, _plan, _strategies, context) => {
      await writeFile(context.traceAttemptFile, "{}\n", "utf8");
      await writeFile(context.movementTraceAttemptFile, "{}\n", "utf8");
      throw new Error("synthetic movement interruption");
    }
  });
  assert.equal(first.manifest.counts.failed, 1);
  const failures = await readdir(join(directory, "failures"));
  assert.ok(failures.some((file) => file.endsWith(".partial.jsonl")));
  const recovered = await runExperimentPlan({
    plan,
    outputDirectory: directory
  });
  assert.equal(recovered.manifest.counts.completed, 1);
  assert.equal(recovered.manifest.counts.failed, 0);
  const movementFiles = await readdir(join(directory, "movement-traces"));
  assert.equal(movementFiles.some((file) => file.includes(".partial.")), false);
});
