import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { runBattle } from "../src/headless-sim.js";
import {
  normalizeExperimentPlan,
  runExperimentPlan
} from "../src/experiment-runner.js";
import {
  analyzeMovementTraceDirectory,
  writeMovementAnalysis
} from "../src/movement-trace-analysis.js";
import { validateMovementTrace } from "../src/movement-trace.js";

const M3_DIRECTORY = fileURLToPath(new URL(
  "../test-artifacts/v0.6.0-m3-adaptive",
  import.meta.url
));

test("M3 analysis regenerates unit and squad summaries from raw events", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-m3-analysis-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "m3-analysis",
    configVersion: "3",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [19],
    durations: [3],
    roster: { spear: 5, sword: 3, archer: 3, lancer: 2, horsearcher: 1 },
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "m3-analysis-test" });
  const result = await runExperimentPlan({ plan, outputDirectory: directory });
  const [entry] = Object.values(result.manifest.matches);
  const normalized = JSON.parse(await readFile(
    join(directory, entry.resultFile),
    "utf8"
  ));
  const analysis = await writeMovementAnalysis(directory);
  assert.equal(analysis.summary.matchCount, 1);
  assert.equal(
    analysis.summary.taskCount,
    normalized.movementDiagnostics.taskCount
  );
  assert.equal(
    analysis.summary.squadTaskCount,
    normalized.movementDiagnostics.squadTaskCount
  );
  assert.equal(
    analysis.summary.eventCount,
    normalized.movementDiagnostics.eventCount
  );
  assert.equal(
    analysis.unitRows.length,
    normalized.movementDiagnostics.taskCount
  );
  const stored = JSON.parse(await readFile(
    join(directory, normalized.movementDiagnostics.tasksFile),
    "utf8"
  ));
  assert.equal(analysis.summary.taskCount, stored.summary.taskCount);
  assert.deepEqual(
    analysis.summary.diagnosisTotals,
    stored.summary.diagnosisCounts
  );
  const summaryFile = await readFile(
    join(directory, "v0.6.0-movement-summary-v2.json"),
    "utf8"
  );
  assert.match(summaryFile, /snowfield-movement-analysis-v1/);
});

test("M3 diagnostic mode retains battle and command behavior", () => {
  const roster = { spear: 4, sword: 3, archer: 3, lancer: 2, horsearcher: 1 };
  const base = {
    battleId: "m3-behavior-analysis",
    seed: 44,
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
    maxDuration: 4,
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true
  };
  const control = runBattle(base);
  const traced = runBattle({ ...base, movementDiagnostics: true });
  assert.equal(control.outcome, traced.outcome);
  assert.equal(control.terminationReason, traced.terminationReason);
  assert.deepEqual(control.survivors, traced.survivors);
  assert.deepEqual(control.lossesByType, traced.lossesByType);
  assert.deepEqual(control.damage, traced.damage);
  assert.equal(control.actualSteps, traced.actualSteps);
  assert.equal(control.decisionTrace.decisions.length, traced.decisionTrace.decisions.length);
});

test("M3 delivered artifacts reconcile raw events, tasks and control results", async () => {
  const analysis = await analyzeMovementTraceDirectory(M3_DIRECTORY);
  const stored = JSON.parse(await readFile(
    join(M3_DIRECTORY, "v0.6.0-movement-summary-v2.json"),
    "utf8"
  ));
  const manifest = JSON.parse(await readFile(
    join(M3_DIRECTORY, "manifest.json"),
    "utf8"
  ));
  const control = JSON.parse(await readFile(
    join(M3_DIRECTORY, "v0.6.0-m3-movement-control-comparison.json"),
    "utf8"
  ));
  assert.equal(analysis.summary.matchCount, 16);
  assert.equal(manifest.counts.completed, 16);
  assert.equal(analysis.summary.taskCount, stored.taskCount);
  assert.equal(analysis.summary.squadTaskCount, stored.squadTaskCount);
  assert.equal(analysis.summary.eventCount, stored.eventCount);
  assert.deepEqual(
    analysis.summary.statusTotals,
    stored.statusTotals
  );
  assert.deepEqual(
    analysis.summary.diagnosisTotals,
    stored.diagnosisTotals
  );
  assert.deepEqual(
    analysis.summary.diagnosisDispositionTotals,
    stored.diagnosisDispositionTotals
  );
  assert.equal(control.comparedMatches, 16);
  assert.equal(control.allEqual, true);

  const taskFiles = (await readdir(join(
    M3_DIRECTORY,
    "movement-traces"
  ))).filter((file) => file.endsWith(".movement-tasks.json"));
  assert.equal(taskFiles.length, 16);
  for (const file of taskFiles) {
    const storedTrace = JSON.parse(await readFile(
      join(M3_DIRECTORY, "movement-traces", file),
      "utf8"
    ));
    const events = (await readFile(
      join(
        M3_DIRECTORY,
        "movement-traces",
        `${storedTrace.matchId}.movement-events.jsonl`
      ),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const integrity = validateMovementTrace({ ...storedTrace, events });
    assert.equal(integrity.ok, true, file);
    assert.equal(events.length, storedTrace.integrity.eventCount);
    assert.equal(
      events.every((event) => event.matchId === storedTrace.matchId),
      true
    );
    assert.equal(
      Object.values(storedTrace.tasks).every((task) =>
        task.commandIds.every((commandId) =>
          storedTrace.commandsToTasks[commandId]?.includes(
            task.unitMovementTaskId
          )
        )
      ),
      true
    );
  }
});
