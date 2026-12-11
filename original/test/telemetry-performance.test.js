import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildBalancedRoster,
  runBattle
} from "../src/headless-sim.js";
import { PROJECT_ROOT } from "./test-helpers.mjs";

test("500-unit diagnostics preserve normal simulation budget and report telemetry overhead", {
  timeout: 120000
}, async () => {
  const roster = buildBalancedRoster(250);
  const baseOptions = {
    seed: 505,
    playerRoster: roster,
    enemyRoster: roster,
    cpu: false,
    collectPerf: true,
    minimumSteps: 1000,
    maxDuration: 40
  };
  const baseline = runBattle({
    ...baseOptions,
    collectDiagnostics: false
  });
  const instrumented = runBattle({
    ...baseOptions,
    collectDiagnostics: true
  });
  const report = {
    generatedAt: new Date().toISOString(),
    units: 500,
    requestedSteps: 1000,
    diagnosticsOff: baseline.performance.simulation,
    diagnosticsOn: instrumented.performance.simulation,
    overheadRatio: Number((
      instrumented.performance.simulation.average /
      Math.max(0.001, baseline.performance.simulation.average)
    ).toFixed(2)),
    note: "Ordinary simulation must remain under the 30Hz P95 budget. Instrumented P95 is reported separately because diagnostic sampling performs extra spatial range queries."
  };
  await mkdir(join(PROJECT_ROOT, "test-artifacts"), { recursive: true });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "v0.5.0-telemetry-performance.json"),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8"
  );
  assert.ok(
    baseline.performance.simulation.p95 < 33.33,
    JSON.stringify(report)
  );
  assert.ok(instrumented.performance.simulation.samples >= 1000);
  assert.ok(Number.isFinite(report.overheadRatio));
});
