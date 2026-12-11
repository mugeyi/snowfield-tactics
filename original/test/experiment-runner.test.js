import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMatchSchedule,
  executeHeadlessMatch,
  generateExperimentSummary,
  normalizeExperimentPlan,
  runExperimentPlan
} from "../src/experiment-runner.js";
import {
  createStrategySourceManifest,
  sourceManifestHash,
  STRATEGY_SOURCE_FILES
} from "../agents/strategies/source-manifest.js";
import { PROJECT_ROOT } from "./test-helpers.mjs";

const ROSTER = {
  spear: 5,
  sword: 3,
  archer: 3,
  lancer: 2,
  horsearcher: 1
};

function config(overrides = {}) {
  return {
    format: "snowfield-experiment-plan-v1",
    experimentId: "runner-test",
    configVersion: "1",
    strategyIds: ["defensive-v2", "aggressive-v2"],
    pairs: [["defensive-v2", "aggressive-v2"]],
    mirror: true,
    seeds: [1, 2],
    durations: [30, 60],
    roster: ROSTER,
    decisionIntervalMs: 1200,
    startingDistance: 52,
    collectDiagnostics: false,
    concurrency: 1,
    ...overrides
  };
}

function fakeRaw(match) {
  return {
    duration: match.duration,
    actualSteps: Math.round(match.duration * 30),
    outcome: match.seed % 2 === 0 ? "player" : "enemy",
    terminationReason: "time_limit",
    outcomeBasis: "remaining_hp",
    survivors: { player: 5, enemy: 5 },
    finalUnits: [
      { side: "player", dead: false, hp: 100 },
      { side: "enemy", dead: false, hp: 90 }
    ],
    lossesByType: {
      player: { spear: 0, sword: 0, archer: 0, lancer: 0, horsearcher: 0 },
      enemy: { spear: 0, sword: 0, archer: 0, lancer: 0, horsearcher: 0 }
    },
    formationQuality: { average: { player: 1, enemy: 1 } },
    commandLog: [],
    agents: {
      player: { decisions: 1, rejectedCommands: 0 },
      enemy: { decisions: 1, rejectedCommands: 0 }
    },
    diagnostics: null
  };
}

test("experiment plan creates stable, side-swapped, unique match IDs", () => {
  const plan = normalizeExperimentPlan(config(), { engineRevision: "rev-a" });
  const first = createMatchSchedule(plan);
  const second = createMatchSchedule(plan);
  assert.equal(first.length, 8);
  assert.deepEqual(first.map((match) => match.matchId), second.map((match) => match.matchId));
  assert.equal(new Set(first.map((match) => match.matchId)).size, 8);
  for (const seed of [1, 2]) {
    for (const duration of [30, 60]) {
      const matches = first.filter((match) =>
        match.seed === seed && match.duration === duration
      );
      assert.equal(matches.length, 2);
      assert.deepEqual(
        new Set(matches.map((match) => match.sides.player)),
        new Set(["defensive-v2", "aggressive-v2"])
      );
    }
  }
  const changedDuration = createMatchSchedule(normalizeExperimentPlan(
    config({ durations: [30] }),
    { engineRevision: "rev-a" }
  ));
  assert.notEqual(changedDuration[0].matchId, first[0].matchId);
});

test("strategy source hashes participate in plan and match identity", async () => {
  const manifest = await createStrategySourceManifest({
    root: PROJECT_ROOT,
    strategyIds: Object.keys(STRATEGY_SOURCE_FILES)
  });
  assert.equal(Object.keys(manifest).length, 10);
  assert.equal(
    Object.values(manifest).every((entry) =>
      entry.sourceHash.length === 64 &&
      entry.sourceFiles.length > 0 &&
      Object.values(entry.sourceFileHashes).every((hash) => hash.length === 64)
    ),
    true
  );
  const plan = normalizeExperimentPlan(config(), {
    engineRevision: "rev-source",
    strategySourceManifest: manifest
  });
  const schedule = createMatchSchedule(plan);
  const firstId = schedule[0].matchId;
  assert.equal(plan.strategies["defensive-v2"].protocolVersion, 2);
  assert.equal(plan.strategies["defensive-v2"].sourceHash, manifest["defensive-v2"].sourceHash);
  assert.equal(plan.strategies["defensive-v2"].capabilities.persistentSquads, true);
  const changedManifest = structuredClone(manifest);
  changedManifest["defensive-v2"].sourceHash = "f".repeat(64);
  const changed = normalizeExperimentPlan(config(), {
    engineRevision: "rev-source",
    strategySourceManifest: changedManifest
  });
  assert.notEqual(createMatchSchedule(changed)[0].matchId, firstId);
  assert.notEqual(sourceManifestHash(changedManifest), sourceManifestHash(manifest));
});

test("runner checkpoints, resumes without duplicates and skips completed matches", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-runner-resume-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan(config(), { engineRevision: "rev-a" });
  const executed = [];
  const execute = async (match) => {
    executed.push(match.matchId);
    return fakeRaw(match);
  };
  const first = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: execute,
    maxMatches: 2
  });
  assert.equal(first.manifest.status, "interrupted");
  assert.deepEqual(first.manifest.counts, {
    pending: 0,
    completed: 2,
    failed: 0,
    interrupted: 6
  });
  const second = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: execute,
    maxMatches: 3
  });
  assert.equal(second.manifest.counts.completed, 5);
  const final = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: execute
  });
  assert.equal(final.manifest.counts.completed, 8);
  assert.equal(new Set(executed).size, 8);
  const calls = executed.length;
  await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: execute
  });
  assert.equal(executed.length, calls);
  const summary = await generateExperimentSummary(directory);
  assert.equal(summary.completed, 8);
  assert.equal(summary.totalMatches, 8);
  const raw = JSON.parse(await readFile(join(directory, "raw-results.json"), "utf8"));
  const csv = await readFile(join(directory, "results.csv"), "utf8");
  assert.equal(raw.matches.length, 8);
  assert.equal(csv.trimEnd().split(/\r?\n/).length, 9);
});

test("failed matches remain distinct from draws and are retried without deleting failure evidence", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-runner-failure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan(config({
    seeds: [1],
    durations: [30]
  }), { engineRevision: "rev-a" });
  let fail = true;
  const execute = async (match) => {
    if (fail && match.sides.player === "defensive-v2" && match.seed === 1) {
      const error = new Error("synthetic match failure");
      error.code = "SYNTHETIC_FAILURE";
      throw error;
    }
    return fakeRaw(match);
  };
  const first = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: execute
  });
  assert.equal(first.manifest.counts.failed, 1);
  assert.equal(first.manifest.counts.completed, 1);
  const failuresBefore = await readdir(join(directory, "failures"));
  assert.equal(failuresBefore.length, 1);
  fail = false;
  const second = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: execute
  });
  assert.equal(second.manifest.counts.completed, 2);
  assert.equal(second.manifest.counts.failed, 0);
  assert.equal((await readdir(join(directory, "failures"))).length, 1);
  assert.match(
    await readFile(join(directory, "errors.jsonl"), "utf8"),
    /SYNTHETIC_FAILURE/
  );
});

test("real eight-match validation is reproducible and emits diagnostics", {
  timeout: 60000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-runner-real-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan(config({
    collectDiagnostics: true
  }), { engineRevision: "rev-real" });
  const result = await runExperimentPlan({
    plan,
    outputDirectory: directory
  });
  assert.equal(result.manifest.counts.completed, 8);
  assert.equal(result.manifest.counts.failed, 0);
  assert.ok(result.manifest.runStats.averageRuntimeMs > 0);
  const raw = JSON.parse(await readFile(join(directory, "raw-results.json"), "utf8"));
  assert.equal(raw.matches.length, 8);
  assert.equal(raw.matches.every((match) => match.diagnostics), true);
  assert.equal(raw.matches.every((match) => Number.isInteger(match.actualSteps)), true);
  assert.equal(
    raw.matches.every((match) =>
      ["army_eliminated", "commander_eliminated", "time_limit", "step_limit"]
        .includes(match.terminationReason)
    ),
    true
  );
  const selected = raw.matches.find((match) => match.seed === 2 && match.requestedDuration === 30);
  assert.ok(selected);
  const repeatDirectory = await mkdtemp(join(tmpdir(), "snowfield-runner-repeat-"));
  t.after(() => rm(repeatDirectory, { recursive: true, force: true }));
  await runExperimentPlan({
    plan,
    outputDirectory: repeatDirectory,
    executeMatch: executeHeadlessMatch
  });
  const repeatedRaw = JSON.parse(await readFile(
    join(repeatDirectory, "raw-results.json"),
    "utf8"
  ));
  const repeated = repeatedRaw.matches.find((match) =>
    match.matchId === selected.matchId
  );
  assert.equal(repeated.terminationReason, selected.terminationReason);
  assert.equal(repeated.outcome, selected.outcome);
  assert.deepEqual(repeated.survivors, selected.survivors);
  assert.equal(repeated.damage.player, selected.damage.player);
  assert.equal(repeated.damage.enemy, selected.damage.enemy);
});
