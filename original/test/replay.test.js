import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createReplaySnapshotTrace,
  finalizeReplaySnapshotTrace,
  observeReplaySnapshots,
  validateReplaySnapshotTrace
} from "../src/replay-snapshots.js";
import { ReplayLoader } from "../src/replay-loader.js";
import { ReplayState } from "../src/replay-state.js";
import { ReplayController, REPLAY_SPEEDS } from "../src/replay-controller.js";
import { buildReplayModel, validateReplayModel } from "../src/replay-model.js";
import {
  filterEvents,
  groupEventsByTime,
  keyEvents,
  pageEvents
} from "../src/replay-timeline.js";
import {
  PROJECT_ROOT,
  startSnowfieldServer
} from "./test-helpers.mjs";

const ARTIFACTS = join(PROJECT_ROOT, "test-artifacts");
const M6_EXPERIMENT = "v0.6.0-m6-replay";
const M6_MATCH = "f1ab02c6126fdd5114b2160e";
const M5_EXPERIMENT = "v0.6.0-m5-adaptive";
const M5_MATCH = "f2627abf7b46536d6554d292";
const M7_EXPERIMENT = "v0.6.0-m7-replay-cases-candidate";

function mockUnit(id, side = "player") {
  return {
    id,
    side,
    type: "spear",
    group: "infantry",
    formation: "line",
    formationTarget: { x: id, y: 0, z: 2 },
    pos: { x: id, y: 0, z: 2 },
    facing: { x: 0, z: -1 },
    hp: 95,
    maxHp: 95,
    dead: false,
    speedCurrent: 0,
    ammo: 0,
    chargePhase: null
  };
}

test("replay snapshots capture initial, interval and final states without mutation", () => {
  const trace = createReplaySnapshotTrace({
    matchId: "snapshot-test",
    snapshotIntervalSeconds: 1
  });
  const units = [mockUnit(1), mockUnit(2)];
  const state = {
    tick: 0,
    time: 0,
    units,
    unitOrders: {
      player: new Map(),
      enemy: new Map()
    },
    replaySnapshotTrace: trace
  };
  const unitBefore = structuredClone(state.units[0]);
  const initial = observeReplaySnapshots(state, { force: true });
  assert.equal(initial.snapshotKind, "initial");
  assert.deepEqual(state.units[0], unitBefore);
  state.time = 0.5;
  state.tick = 15;
  assert.equal(observeReplaySnapshots(state), null);
  state.time = 1;
  state.tick = 30;
  const keyframe = observeReplaySnapshots(state);
  assert.equal(keyframe.snapshotKind, "keyframe");
  state.time = 2;
  state.tick = 60;
  state.units[1].dead = true;
  state.units[1].hp = 0;
  const final = observeReplaySnapshots(state, { force: true, final: true });
  assert.equal(final.snapshotKind, "final");
  const summary = finalizeReplaySnapshotTrace(trace, state);
  assert.equal(summary.summary.snapshotCount, 3);
  assert.equal(summary.summary.unitStateRecords, 6);
  assert.equal(validateReplaySnapshotTrace(trace).ok, true);
  assert.equal(trace.events.every((event) => event.matchId === "snapshot-test"), true);
});

test("M6 replay model is complete, identity-stable and export/import round-trips", async () => {
  const loader = new ReplayLoader({ root: PROJECT_ROOT });
  const experiments = await loader.listExperiments();
  const experiment = experiments.find((entry) => entry.experimentId === M6_EXPERIMENT);
  assert.ok(experiment);
  assert.equal(experiment.completed, 16);
  assert.equal(experiment.failed, 0);
  assert.equal(experiment.replayEnabled, true);

  const matches = await loader.listMatches(M6_EXPERIMENT);
  assert.equal(matches.length, 16);
  assert.equal(matches.every((match) => match.replayCapability === "sampled_state"), true);

  const model = await loader.loadMatch(M6_EXPERIMENT, M6_MATCH);
  assert.deepEqual(
    new Set(model.manifest.capabilities),
    new Set([
      "event_complete",
      "state_complete",
      "sampled_state",
      "approximate_interpolation"
    ])
  );
  assert.equal(model.snapshots.length, 32);
  assert.equal(model.snapshots[0].simTime, 0);
  assert.equal(model.snapshots.at(-1).simTime, 30);
  assert.equal(model.units.length, 102);
  assert.equal(new Set(model.events.map((event) => event.replayEventId)).size, model.events.length);
  assert.equal(validateReplayModel(model).ok, true, validateReplayModel(model).errors.join("; "));

  const replayState = new ReplayState(model);
  const initial = replayState.stateAt(0);
  const midpoint = replayState.stateAt(0.5);
  const nextKeyframe = replayState.stateAt(1);
  assert.equal(initial.exact, true);
  assert.equal(initial.source, "keyframe");
  assert.equal(initial.units.length, 102);
  assert.equal(midpoint.exact, false);
  assert.equal(midpoint.approximate, true);
  assert.equal(midpoint.source, "interpolated_keyframes");
  assert.equal(nextKeyframe.exact, true);
  assert.equal(nextKeyframe.source, "keyframe");
  assert.equal(initial.units.every((unit) => unit.position), true);
  assert.equal(midpoint.units.every((unit) => unit.sampledAt === null), true);

  const exported = await loader.exportMatch(M6_EXPERIMENT, M6_MATCH);
  assert.ok(exported.body.length > 1_000_000);
  const imported = await loader.loadImportedPackage(JSON.parse(exported.body));
  assert.equal(imported.manifest.matchId, model.manifest.matchId);
  assert.equal(imported.manifest.replayId, model.manifest.replayId);
  assert.equal(imported.integrity.checksum, model.integrity.checksum);
  assert.equal(imported.integrity.counts.normalizedEvents, model.events.length);
});

test("replay timeline preserves V2 commander command target and lifecycle", () => {
  const command = {
    commandId: "commander-command-1",
    decisionId: "decision-1",
    matchId: "commander-replay",
    agentId: "commander-agent",
    index: 0,
    type: "commander_order",
    action: "move",
    commanderId: 900000,
    squadId: null,
    unitIds: [],
    target: { x: 8, z: 22 },
    parameters: {
      clientOrderId: "commander-move",
      type: "commander_order",
      action: "move",
      target: { x: 8, z: 22 }
    },
    status: "completed",
    history: [],
    observedDamage: 0,
    observedLosses: 0,
    unitsDead: 0,
    createdSimTime: 1,
    createdSimStep: 30
  };
  const result = {
    matchId: "commander-replay",
    sides: { player: "commander-agent", enemy: "defensive" },
    finalUnits: [{
      id: 900000,
      side: "player",
      type: "commander",
      group: "commander",
      formation: "line",
      x: 8,
      z: 22,
      hp: 210,
      maxHp: 210,
      dead: false
    }],
    actualSimulationTime: 3,
    requestedDuration: 3,
    actualSteps: 90,
    terminationReason: "time_limit",
    outcome: "draw",
    outcomeBasis: "remaining_hp",
    configVersion: "commander-replay-v1",
    engineRevision: "test",
    seed: 1,
    survivors: { player: 0, enemy: 0 },
    lossesByType: { player: {}, enemy: {} },
    remainingHp: { player: 0, enemy: 0 },
    damage: { player: 0, enemy: 0 },
    decisionDiagnostics: { enabled: true },
    movementDiagnostics: { enabled: false },
    synergyDiagnostics: { enabled: false },
    replayDiagnostics: { enabled: true, snapshotIntervalSeconds: 1 }
  };
  const model = buildReplayModel({
    experimentId: "commander-replay",
    attemptId: "attempt-1",
    result,
    decisionData: {
      trace: {
        decisions: [{
          decisionId: "decision-1",
          commands: ["commander-command-1"]
        }],
        commands: {
          "commander-command-1": command
        }
      },
      events: [
        {
          eventSequence: 1,
          eventType: "command_dispatched",
          matchId: "commander-replay",
          simTime: 1,
          simStep: 30,
          decisionId: "decision-1",
          commandId: "commander-command-1",
          data: {
            status: "dispatched",
            commanderId: 900000,
            target: { x: 8, z: 22 }
          }
        },
        {
          eventSequence: 2,
          eventType: "command_terminated",
          matchId: "commander-replay",
          simTime: 2,
          simStep: 60,
          decisionId: "decision-1",
          commandId: "commander-command-1",
          data: {
            status: "completed",
            reason: "target_reached"
          }
        }
      ]
    },
    replayData: {
      summary: {
        snapshots: [
          {
            snapshotId: "snapshot-0",
            simTime: 0,
            simStep: 0,
            units: [{ ...result.finalUnits[0], x: 0, z: 30 }]
          },
          {
            snapshotId: "snapshot-1",
            simTime: 3,
            simStep: 90,
            units: [result.finalUnits[0]]
          }
        ]
      }
    }
  });
  assert.equal(validateReplayModel(model).ok, true);
  assert.equal(model.commands[0].type, "commander_order");
  const events = filterEvents(model.events, { type: "command" });
  assert.equal(events.length, 2);
  assert.equal(events.every((event) =>
    event.commandId === "commander-command-1"
  ), true);
  assert.deepEqual(events[0].data.target, { x: 8, z: 22 });
  assert.equal(events[1].data.reason, "target_reached");
});

test("M5 history opens as partial replay without fabricated enemy positions", async () => {
  const loader = new ReplayLoader({ root: PROJECT_ROOT });
  const model = await loader.loadMatch(M5_EXPERIMENT, M5_MATCH);
  assert.equal(model.manifest.capabilities.includes("partial_replay"), true);
  assert.equal(model.manifest.capabilities.includes("sampled_state"), true);
  assert.equal(model.manifest.capabilities.includes("state_complete"), false);
  assert.equal(model.snapshots.length, 0);
  assert.equal(model.manifest.warnings.includes("full_battlefield_snapshots_missing"), true);
  assert.ok(model.units.length < 102);

  const replayState = new ReplayState(model);
  const state = replayState.stateAt(8);
  assert.equal(state.source, "partial_movement_samples");
  assert.equal(state.exact, false);
  assert.equal(state.units.some((unit) => unit.position === null), true);
  assert.equal(
    state.units.filter((unit) => unit.position).every((unit) =>
      Number.isFinite(unit.sampledAt)
    ),
    true
  );
});

test("M7 diagnostic replays load with final-keyframe rounding tolerance", async () => {
  const loader = new ReplayLoader({ root: PROJECT_ROOT });
  const matches = await loader.listMatches(M7_EXPERIMENT);
  assert.ok(matches.length >= 16);
  const loaded = [];
  for (const match of matches.slice(0, 3)) {
    const model = await loader.loadMatch(M7_EXPERIMENT, match.matchId);
    assert.ok(model.events.length > 0);
    assert.ok(model.snapshots.length > 1);
    assert.equal(model.manifest.playerStrategy !== undefined, true);
    loaded.push(model.manifest.matchId);
  }
  assert.equal(new Set(loaded).size, loaded.length);
});

test("timeline filtering, ordering, pagination and controller remain read-only", async () => {
  const loader = new ReplayLoader({ root: PROJECT_ROOT });
  const model = await loader.loadMatch(M6_EXPERIMENT, M6_MATCH);
  const commands = filterEvents(model.events, { type: "command" });
  assert.ok(commands.length > 0);
  assert.equal(commands.every((event) => [
    "command",
    "decision_complete",
    "decision_final_summary",
    "decision_result_snapshot"
  ].includes(event.eventType)), true);
  const unitEvents = filterEvents(model.events, { unitId: 4 });
  assert.ok(unitEvents.length > 0);
  assert.equal(unitEvents.every((event) =>
    event.unitId === 4 ||
    event.data?.attackerId === 4 ||
    event.data?.targetId === 4 ||
    event.data?.unitIds?.includes(4) ||
    event.data?.participatingUnitIds?.includes(4)
  ), true);
  const groups = groupEventsByTime(model.events.slice(0, 30));
  assert.equal(groups.every((group) => group.events.length > 0), true);
  const page = pageEvents(model.events, { page: 2, pageSize: 50 });
  assert.equal(page.page, 2);
  assert.equal(page.items.length, 50);
  assert.equal(page.total, model.events.length);
  assert.ok(keyEvents(model.events).length > 0);
  assert.ok(filterEvents(model.events, { type: "block" }).length > 0);

  const controller = new ReplayController({
    duration: model.manifest.actualDuration,
    events: model.events
  });
  controller.play();
  assert.equal(controller.tick(0.5), 0.5);
  controller.pause();
  assert.equal(controller.tick(2), 0.5);
  controller.setSpeed(4);
  controller.play();
  assert.equal(controller.tick(1), 4.5);
  controller.seek(12);
  assert.equal(controller.time, 12);
  const next = controller.stepEvent(1, true);
  assert.ok(next);
  assert.ok(controller.time > 12);
  const previous = controller.stepEvent(-1);
  assert.ok(previous);
  controller.reset();
  assert.equal(controller.time, 0);
  assert.equal(controller.playing, false);
  assert.deepEqual(REPLAY_SPEEDS, [0.25, 0.5, 1, 2, 4, 8]);
});

test("partial state never invents coordinates before first observation", () => {
  const result = {
    matchId: "partial-unit-test",
    sides: { player: "a", enemy: "b" },
    finalUnits: [],
    actualSimulationTime: 10,
    actualSteps: 300,
    outcome: "draw",
    requestDuration: 10,
    decisionDiagnostics: { enabled: false },
    movementDiagnostics: { enabled: false },
    synergyDiagnostics: { enabled: false },
    replayDiagnostics: { enabled: false }
  };
  const model = buildReplayModel({
    experimentId: "test",
    attemptId: "attempt-1",
    result,
    movementData: {
      tasks: {
        tasks: {
          task: {
            unitMovementTaskId: "movement-1",
            unitId: 7,
            side: "player",
            unitType: "spear",
            startPosition: { x: 1, z: 1 }
          }
        }
      },
      events: [
        {
          eventSequence: 1,
          eventType: "movement_sample",
          matchId: "partial-unit-test",
          simTime: 5,
          simStep: 150,
          unitId: 7,
          unitMovementTaskId: "movement-1",
          data: {
            unitId: 7,
            position: { x: 2, z: 2 },
            targetPosition: { x: 3, z: 3 },
            distance: 1.4,
            status: "moving"
          }
        }
      ]
    }
  });
  const replayState = new ReplayState(model);
  assert.equal(replayState.stateAt(0).units[0].position, null);
  const observed = replayState.stateAt(5).units[0];
  assert.deepEqual(observed.position, { x: 2, z: 2 });
  assert.equal(observed.sampledAt, 5);
  const stale = replayState.stateAt(9).units[0];
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.position, { x: 2, z: 2 });
});

test("invalid, corrupt and incompatible replay packages are rejected explicitly", async () => {
  const loader = new ReplayLoader({ root: PROJECT_ROOT });
  await assert.rejects(
    () => loader.loadImportedPackage(null),
    /must be an object/
  );
  await assert.rejects(
    () => loader.loadImportedPackage({ format: "snowfield-replay-v999" }),
    /unsupported replay schema/
  );
  await assert.rejects(
    () => loader.loadImportedPackage({
      format: "snowfield-replay-v1",
      manifest: {},
      units: [],
      snapshots: [],
      events: [],
      integrity: {}
    }),
    /checksum|matchId|integrity/
  );
  await assert.rejects(
    () => loader.loadMatch(M6_EXPERIMENT, "../package"),
    /invalid match id/
  );
  await assert.rejects(
    () => loader.loadMatch("../outside", M6_MATCH),
    /invalid experiment id/
  );
  const model = await loader.loadMatch(M6_EXPERIMENT, M6_MATCH);
  const tampered = structuredClone(model);
  tampered.events[0].data.injected = "not-recorded";
  const tamperedValidation = validateReplayModel(tampered);
  assert.equal(tamperedValidation.ok, false);
  assert.match(tamperedValidation.errors.join("; "), /checksum mismatch/);
});

test("replay server routes are local, read-only and reject path traversal", async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const experiments = await fetch(`${server.baseUrl}/api/replay/experiments`)
    .then((response) => response.json());
  assert.equal(experiments.ok, true);
  assert.equal(experiments.experiments.some((entry) =>
    entry.experimentId === M6_EXPERIMENT
  ), true);

  const matches = await fetch(
    `${server.baseUrl}/api/replay/experiments/${M6_EXPERIMENT}/matches`
  ).then((response) => response.json());
  assert.equal(matches.matches.length, 16);

  const replay = await fetch(
    `${server.baseUrl}/api/replay/experiments/${M6_EXPERIMENT}/matches/${M6_MATCH}`
  ).then((response) => response.json());
  assert.equal(replay.replay.manifest.capabilities.includes("state_complete"), true);

  const traversals = [
    "/api/replay/experiments/..%2F..%2Fpackage/matches",
    "/api/replay/experiments/v0.6.0-m6-replay/matches/..%2Fmanifest"
  ];
  for (const path of traversals) {
    const response = await fetch(`${server.baseUrl}${path}`);
    assert.equal(response.ok, false);
    assert.ok([400, 404].includes(response.status));
  }

  const packageResult = JSON.parse(await readFile(
    join(ARTIFACTS, M6_EXPERIMENT, "results", `${M6_MATCH}.json`),
    "utf8"
  ));
  assert.equal(packageResult.replayDiagnostics.enabled, true);
});

test("M6 snapshots preserve the M5 control-match behavior", async () => {
  const comparison = JSON.parse(await readFile(
    join(ARTIFACTS, M6_EXPERIMENT, "v0.6.0-m4-synergy-control-comparison.json"),
    "utf8"
  ));
  assert.equal(comparison.tracedMatches, 16);
  assert.equal(comparison.controlMatches, 16);
  assert.equal(comparison.comparedMatches, 16);
  assert.equal(comparison.allEqual, true);
  assert.equal(comparison.comparisons.every((entry) =>
    entry.allEqual && Object.values(entry.same).every(Boolean)
  ), true);
});
