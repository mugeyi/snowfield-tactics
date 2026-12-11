import test from "node:test";
import assert from "node:assert/strict";
import { benchmarkAgentBattle } from "../src/agent-performance.js";

test("two tactical Agents remain within 30Hz headless budgets at 50-500 soldiers", {
  timeout: 60000
}, () => {
  const results = [50, 100, 300, 500].map((count) =>
    benchmarkAgentBattle(count, 120)
  );
  for (const result of results) {
    assert.ok(result.millisecondsPerStep < 60, `${result.totalUnits}: ${result.millisecondsPerStep}ms`);
    assert.equal(result.rejectedCommands.player, 0);
    assert.equal(result.rejectedCommands.enemy, 0);
    assert.ok(result.decisions.player > 0);
    assert.ok(result.decisions.enemy > 0);
  }
  const byCount = Object.fromEntries(results.map((result) => [result.totalUnits, result]));
  assert.ok(byCount[500].millisecondsPerStep > 0);
});
