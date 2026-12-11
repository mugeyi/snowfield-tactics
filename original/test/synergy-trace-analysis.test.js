import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalizeExperimentPlan,
  runExperimentPlan
} from "../src/experiment-runner.js";
import {
  analyzeSynergyDirectory,
  readSynergyTraceArtifacts,
  writeSynergyAnalysis
} from "../src/synergy-trace-analysis.js";

const M4_DIRECTORY = fileURLToPath(new URL(
  "../test-artifacts/v0.6.0-m4-adaptive",
  import.meta.url
));

test("M4 raw event logs regenerate synergy summaries and CSVs", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-synergy-analysis-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "m4-analysis",
    configVersion: "4",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [8],
    durations: [3],
    roster: { spear: 5, sword: 3, archer: 3, lancer: 2, horsearcher: 1 },
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    synergyDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "m4-analysis" });
  const result = await runExperimentPlan({ plan, outputDirectory: directory });
  const analysis = await writeSynergyAnalysis(directory);
  assert.equal(analysis.summary.matchCount, 1);
  assert.equal(
    analysis.summary.opportunityCount,
    result.summary.synergyDiagnostics.opportunities
  );
  assert.equal(
    analysis.summary.interactionCount,
    result.summary.synergyDiagnostics.interactions
  );
  assert.equal(
    Object.keys(analysis.summary.byType).length,
    6
  );
  const analysisAgain = await analyzeSynergyDirectory(directory);
  assert.deepEqual(
    analysisAgain.summary.byType,
    analysis.summary.byType
  );
});

test("M4 delivered logs reconcile attacks, interactions and control results", async () => {
  const analysis = await analyzeSynergyDirectory(M4_DIRECTORY);
  const stored = JSON.parse(await readFile(
    join(M4_DIRECTORY, "v0.6.0-synergy-summary.json"),
    "utf8"
  ));
  const control = JSON.parse(await readFile(
    join(M4_DIRECTORY, "v0.6.0-m4-synergy-control-comparison.json"),
    "utf8"
  ));
  assert.equal(analysis.summary.matchCount, 16);
  assert.equal(analysis.summary.combatAttackCount, 2487);
  assert.equal(analysis.summary.opportunityCount, 105);
  assert.equal(analysis.summary.interactionCount, 60);
  assert.deepEqual(analysis.summary.byType, stored.byType);
  assert.equal(control.comparedMatches, 16);
  assert.equal(control.allEqual, true);
  const records = await readSynergyTraceArtifacts(M4_DIRECTORY);
  assert.equal(records.length, 16);
  for (const { trace } of records) {
    assert.equal(trace.integrity.ok, true);
    assert.equal(
      trace.events.every((event) => event.matchId === trace.matchId),
      true
    );
    for (const interaction of trace.interactions) {
      const attacks = new Set(trace.combatAttacks.map((event) =>
        event.combatEventId
      ));
      assert.equal(
        interaction.attackEventIds.every((id) => attacks.has(id)),
        true
      );
    }
  }
});
