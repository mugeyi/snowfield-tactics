import test from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { buildBalancedRoster } from "../src/headless-sim.js";
import { runBattle } from "../src/headless-sim.js";

function longRun(steps) {
  const roster = buildBalancedRoster(250);
  return runBattle({
    seed: 8800 + steps,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: BUILT_IN_STRATEGIES.defensive,
      enemy: BUILT_IN_STRATEGIES.aggressive
    },
    agentMetadata: {
      player: { agentId: "long-defensive", name: "Long D", version: "1" },
      enemy: { agentId: "long-aggressive", name: "Long A", version: "1" }
    },
    cpu: false,
    decisionIntervalMs: 1200,
    maxDuration: (steps + 2) / 30,
    minimumSteps: steps,
    collectPerf: true
  });
}

test("500-unit battles remain within the 30Hz p95 budget for 1000 and 3000 steps", {
  timeout: 180000
}, () => {
  const initialHeap = process.memoryUsage().heapUsed;
  const thousand = longRun(1000);
  const threeThousand = longRun(3000);
  const finalHeap = process.memoryUsage().heapUsed;

  assert.ok(thousand.performance.simulation.samples >= 1000);
  assert.ok(threeThousand.performance.simulation.samples >= 3000);
  assert.ok(
    thousand.performance.simulation.p95 < 33.33,
    `1000-step p95=${thousand.performance.simulation.p95}`
  );
  assert.ok(
    threeThousand.performance.simulation.p95 < 33.33,
    `3000-step p95=${threeThousand.performance.simulation.p95}`
  );
  assert.ok(thousand.performance.agent.samples > 0);
  assert.ok(threeThousand.performance.agent.samples > 0);
  assert.ok(threeThousand.commandLog.length <= 5000);

  const heapGrowthMb = (finalHeap - initialHeap) / 1024 / 1024;
  assert.ok(heapGrowthMb < 128, `heap growth=${heapGrowthMb.toFixed(1)}MB`);
});
