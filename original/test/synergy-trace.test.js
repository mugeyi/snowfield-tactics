import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { runBattle } from "../src/headless-sim.js";
import { createMovementTrace } from "../src/movement-trace.js";
import {
  createSynergyTrace,
  finalizeSynergyTrace,
  observeSynergyOpportunities,
  recordSynergyDamage,
  SYNERGY_DEFINITIONS,
  validateSynergyTrace
} from "../src/synergy-trace.js";
import {
  normalizeExperimentPlan,
  runExperimentPlan
} from "../src/experiment-runner.js";

let unitId = 1;

function makeUnit({
  type,
  side = "player",
  x = 0,
  z = 0
}) {
  return {
    id: unitId++,
    type,
    side,
    group: ["lancer", "horsearcher"].includes(type) ? "cavalry" : "infantry",
    pos: { x, z },
    dead: false,
    speed: 3
  };
}

function makeState(units, matchId = "synthetic-synergy") {
  const trace = createSynergyTrace({
    matchId,
    agentId: "adaptive-v2",
    controlledSide: "player"
  });
  return {
    matchId,
    time: 0,
    tick: 0,
    fixedStep: 0.5,
    units,
    unitOrders: {
      player: new Map(),
      enemy: new Map()
    },
    agentSquads: {
      battleId: matchId,
      player: {
        "adaptive-v2": {}
      },
      enemy: {
        "adaptive-v2": {}
      }
    },
    movementTrace: createMovementTrace({
      matchId,
      agentId: "adaptive-v2",
      controlledSide: "player"
    }),
    synergyTrace: trace
  };
}

function squad(state, squadId, units) {
  state.agentSquads.player["adaptive-v2"][squadId] = {
    squadId,
    name: squadId,
    unitIds: units.map((unit) => unit.id),
    createdAt: 0,
    updatedAt: 0
  };
}

function commandOrder(state, attacker, commandId, decisionId) {
  state.unitOrders.player.set(attacker.id, {
    unitIds: [attacker.id],
    action: "attackMove",
    target: null,
    version: attacker.id,
    source: "agent",
    agentId: "adaptive-v2",
    traceCommandId: commandId,
    decisionId
  });
}

function attack(state, attacker, target, {
  time,
  kind = "melee",
  damage = 10,
  blocked = false,
  defeated = false,
  commandId = `command-${attacker.id}`,
  decisionId = "decision-1"
}) {
  state.time = time;
  state.tick = Math.round(time * 30);
  commandOrder(state, attacker, commandId, decisionId);
  recordSynergyDamage(state, {
    attacker,
    defender: target,
    result: {
      blocked,
      damage: blocked ? 0 : damage,
      defeated
    },
    kind,
    hpBefore: target.hpBefore ?? 100,
    hpAfter: defeated ? 0 : (target.hpBefore ?? 100) - damage
  });
}

function finish(state) {
  return finalizeSynergyTrace(state.synergyTrace, state, {
    outcome: "draw",
    outcomeBasis: "draw",
    terminationReason: "time_limit",
    duration: state.time
  });
}

const pairCases = [
  ["spear_archer_anti_cavalry", "spear", "archer", "lancer", "melee", "arrow"],
  ["sword_archer_pin_volley", "sword", "archer", "spear", "melee", "arrow"],
  ["lancer_infantry_shock", "spear", "lancer", "sword", "melee", "charge"],
  ["horsearcher_infantry_support", "sword", "horsearcher", "spear", "melee", "arrow"],
  ["cavalry_combined_attack", "lancer", "horsearcher", "spear", "melee", "arrow"],
  ["mixed_infantry_roles", "spear", "sword", "archer", "melee", "melee"]
];

for (const [
  synergyType,
  firstType,
  secondType,
  targetType,
  firstKind,
  secondKind
] of pairCases) {
  test(`M4 detects ${synergyType} only from same-target attacks`, () => {
    const first = makeUnit({ type: firstType, x: 0, z: 0 });
    const second = makeUnit({ type: secondType, x: 2, z: 0 });
    const target = makeUnit({ type: targetType, side: "enemy", x: 5, z: 0 });
    const state = makeState([first, second, target], `m4-${synergyType}`);
    squad(state, "group-a", [first]);
    squad(state, "group-b", [second]);
    attack(state, first, target, {
      time: 1,
      kind: firstKind,
      damage: 8,
      commandId: `command-${synergyType}-a`
    });
    attack(state, second, target, {
      time: 2,
      kind: secondKind,
      damage: 12,
      commandId: `command-${synergyType}-b`
    });
    const trace = finish(state);
    const interaction = trace.interactions.find((event) =>
      event.synergyType === synergyType
    );
    assert.ok(interaction);
    assert.equal(interaction.primaryTargetId, target.id);
    assert.equal(interaction.attackEventIds.length, 2);
    assert.equal(interaction.directDamage, 20);
    assert.equal(interaction.eventOutcome, "target_damaged");
    assert.equal(interaction.confidence, "high");
    assert.ok(interaction.participatingUnitTypes.includes(firstType));
    assert.ok(interaction.participatingUnitTypes.includes(secondType));
    assert.ok(trace.events.some((event) =>
      event.eventType === "synergy_outcome" &&
      event.data.synergyEventId === interaction.synergyEventId
    ));
    assert.equal(trace.integrity.ok, true);
  });
}

test("M4 type coexistence and spatial proximity create only an opportunity", () => {
  const spear = makeUnit({ type: "spear", x: 0, z: 0 });
  const archer = makeUnit({ type: "archer", x: 2, z: 0 });
  const cavalry = makeUnit({ type: "lancer", side: "enemy", x: 10, z: 0 });
  const state = makeState([spear, archer, cavalry], "m4-opportunity-only");
  observeSynergyOpportunities(state);
  const trace = finish(state);
  assert.ok(trace.opportunities.some((event) =>
    event.synergyType === "spear_archer_anti_cavalry"
  ));
  assert.equal(trace.interactions.length, 0);
  assert.ok(trace.summary.byType.spear_archer_anti_cavalry.opportunityCount > 0);
  assert.equal(trace.summary.byType.spear_archer_anti_cavalry.interactionCount, 0);
});

test("M4 common movement or shared side alone does not create interaction", () => {
  const spear = makeUnit({ type: "spear", x: 0, z: 0 });
  const archer = makeUnit({ type: "archer", x: 2, z: 0 });
  const cavalry = makeUnit({ type: "lancer", side: "enemy", x: 8, z: 0 });
  const state = makeState([spear, archer, cavalry], "m4-no-attack");
  state.time = 5;
  const trace = finish(state);
  assert.equal(trace.combatAttacks.length, 0);
  assert.equal(trace.interactions.length, 0);
});

test("M4 requires the same target and enforces the type-specific time window", () => {
  const spear = makeUnit({ type: "spear", x: 0, z: 0 });
  const archer = makeUnit({ type: "archer", x: 2, z: 0 });
  const cavalryA = makeUnit({ type: "lancer", side: "enemy", x: 5, z: 0 });
  const cavalryB = makeUnit({ type: "lancer", side: "enemy", x: 6, z: 0 });
  const state = makeState([spear, archer, cavalryA, cavalryB], "m4-window");
  attack(state, spear, cavalryA, { time: 1, damage: 6 });
  attack(state, archer, cavalryB, { time: 2, kind: "arrow", damage: 7 });
  assert.equal(finish(state).interactions.length, 0);

  const lateState = makeState([
    makeUnit({ type: "spear" }),
    makeUnit({ type: "archer", x: 1 }),
    makeUnit({ type: "lancer", side: "enemy", x: 4 })
  ], "m4-late");
  attack(lateState, lateState.units[0], lateState.units[2], {
    time: 1,
    damage: 5
  });
  attack(lateState, lateState.units[1], lateState.units[2], {
    time: 5,
    kind: "arrow",
    damage: 5
  });
  assert.equal(finish(lateState).interactions.length, 0);
});

test("M4 repeated same-target attacks are grouped into one interaction", () => {
  const spear = makeUnit({ type: "spear" });
  const archer = makeUnit({ type: "archer", x: 2 });
  const cavalry = makeUnit({ type: "lancer", side: "enemy", x: 5 });
  const state = makeState([spear, archer, cavalry], "m4-dedup");
  attack(state, spear, cavalry, { time: 1, damage: 5 });
  attack(state, archer, cavalry, { time: 1.5, kind: "arrow", damage: 6 });
  attack(state, spear, cavalry, { time: 2, damage: 7 });
  attack(state, archer, cavalry, { time: 2.5, kind: "arrow", damage: 8 });
  const trace = finish(state);
  const interactions = trace.interactions.filter((event) =>
    event.synergyType === "spear_archer_anti_cavalry"
  );
  assert.equal(interactions.length, 1);
  assert.equal(interactions[0].attackCount, 4);
  assert.equal(interactions[0].directDamage, 26);
});

test("M4 outcome records actual defeat and participant losses", () => {
  const spear = makeUnit({ type: "spear" });
  const archer = makeUnit({ type: "archer", x: 2 });
  const cavalry = makeUnit({ type: "lancer", side: "enemy", x: 5 });
  const state = makeState([spear, archer, cavalry], "m4-outcome");
  attack(state, spear, cavalry, { time: 1, damage: 5 });
  attack(state, archer, cavalry, {
    time: 1.5,
    kind: "arrow",
    damage: 20,
    defeated: true
  });
  state.synergyTrace.unitDeaths.push({
    unitId: spear.id,
    unitType: spear.type,
    simTime: 2,
    simStep: 60,
    position: { x: 0, z: 0 }
  });
  const trace = finish(state);
  const interaction = trace.interactions.find((event) =>
    event.synergyType === "spear_archer_anti_cavalry"
  );
  assert.equal(interaction.eventOutcome, "target_defeated");
  assert.equal(interaction.targetKills, 1);
  assert.equal(interaction.participantLosses, 1);
});

test("M4 diagnostics do not alter deterministic battle behavior", () => {
  const roster = { spear: 6, sword: 4, archer: 4, lancer: 3, horsearcher: 2 };
  const base = {
    battleId: "m4-invariance",
    seed: 9100,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: BUILT_IN_STRATEGIES["adaptive-v2"],
      enemy: BUILT_IN_STRATEGIES["aggressive-v2"]
    },
    agentMetadata: {
      player: { agentId: "adaptive-v2", protocolVersion: 2 },
      enemy: { agentId: "aggressive-v2", protocolVersion: 2 }
    },
    cpu: false,
    maxDuration: 8,
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true
  };
  const control = runBattle(base);
  const traced = runBattle({ ...base, synergyDiagnostics: true });
  assert.equal(traced.outcome, control.outcome);
  assert.equal(traced.terminationReason, control.terminationReason);
  assert.equal(traced.actualSteps, control.actualSteps);
  assert.deepEqual(traced.survivors, control.survivors);
  assert.deepEqual(traced.lossesByType, control.lossesByType);
  assert.deepEqual(traced.damage, control.damage);
  assert.deepEqual(
    Object.keys(traced.movementTrace.tasks),
    Object.keys(control.movementTrace.tasks)
  );
  assert.deepEqual(
    Object.values(traced.movementTrace.tasks).map((task) => task.status),
    Object.values(control.movementTrace.tasks).map((task) => task.status)
  );
  assert.ok(traced.synergyTrace.integrity.ok);
});

test("M4 experiment runner writes isolated synergy logs", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-synergy-runner-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "m4-runner",
    configVersion: "4",
    strategyIds: ["adaptive-v2", "aggressive-v2"],
    pairs: [["adaptive-v2", "aggressive-v2"]],
    mirror: false,
    seeds: [7],
    durations: [3],
    roster: { spear: 5, sword: 3, archer: 3, lancer: 2, horsearcher: 1 },
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    synergyDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "m4-test" });
  const result = await runExperimentPlan({ plan, outputDirectory: directory });
  assert.equal(result.manifest.counts.completed, 1);
  const [entry] = Object.values(result.manifest.matches);
  const normalized = JSON.parse(await readFile(
    join(directory, entry.resultFile),
    "utf8"
  ));
  assert.equal(normalized.synergyDiagnostics.enabled, true);
  const eventFile = await readFile(
    join(directory, normalized.synergyDiagnostics.eventsFile),
    "utf8"
  );
  assert.equal(
    eventFile.trimEnd().split(/\r?\n/).length,
    normalized.synergyDiagnostics.eventCount
  );
  const files = await readdir(join(directory, "synergy-traces"));
  assert.equal(files.some((file) => file.includes(".partial.")), false);
});

test("M4 validation rejects missing attack evidence and mismatched damage", () => {
  const spear = makeUnit({ type: "spear" });
  const archer = makeUnit({ type: "archer", x: 2 });
  const cavalry = makeUnit({ type: "lancer", side: "enemy", x: 5 });
  const state = makeState([spear, archer, cavalry], "m4-invalid-trace");
  attack(state, spear, cavalry, { time: 1, damage: 5 });
  attack(state, archer, cavalry, { time: 1.5, kind: "arrow", damage: 6 });
  const trace = structuredClone(finish(state));
  trace.interactions[0].attackEventIds = [];
  const broken = validateSynergyTrace(trace);
  assert.equal(broken.ok, false);
  assert.match(broken.errors.join(" "), /no attack evidence/);
});

test("M4 interrupted attempts remain isolated from successful retry", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-synergy-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "m4-recovery",
    configVersion: "4",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [12],
    durations: [2],
    roster: { spear: 4, sword: 3, archer: 3, lancer: 2, horsearcher: 1 },
    decisionIntervalMs: 1000,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    synergyDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "m4-recovery" });
  const { writeFile } = await import("node:fs/promises");
  const first = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: async (_match, _plan, _strategies, context) => {
      await writeFile(context.traceAttemptFile, "{}\n", "utf8");
      await writeFile(context.movementTraceAttemptFile, "{}\n", "utf8");
      await writeFile(context.synergyTraceAttemptFile, "{}\n", "utf8");
      throw new Error("synthetic synergy interruption");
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
  const synergyFiles = await readdir(join(directory, "synergy-traces"));
  assert.equal(synergyFiles.some((file) => file.includes(".partial.")), false);
});
