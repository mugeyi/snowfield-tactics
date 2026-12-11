import test from "node:test";
import assert from "node:assert/strict";
import { benchmarkCommandScale } from "../src/command-performance.js";

test("selection, mixed formation and unit order creation stay below 30Hz budget at 50-500 units", {
  timeout: 30000
}, () => {
  for (const count of [50, 100, 300, 500]) {
    const result = benchmarkCommandScale(count, 100);
    assert.ok(result.selection.p95 < 33.33, `${count} selection ${result.selection.p95}`);
    assert.ok(result.formation.p95 < 33.33, `${count} formation ${result.formation.p95}`);
    assert.ok(result.orderCreation.p95 < 33.33, `${count} order ${result.orderCreation.p95}`);
  }
});
