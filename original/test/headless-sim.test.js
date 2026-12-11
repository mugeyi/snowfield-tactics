import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBalancedRoster,
  createRng,
  runBattle,
  runBattleAsync,
  runPerformanceBenchmark
} from "../src/headless-sim.js";

test("headless simulation is deterministic for a fixed seed", () => {
  const options = {
    seed: 4242,
    playerRoster: { spear: 20, archer: 10, lancer: 6 },
    enemyRoster: { sword: 20, archer: 10, horsearcher: 6 },
    maxDuration: 25
  };
  const first = runBattle(options);
  const second = runBattle(options);
  assert.deepEqual(second, first);
  assert.ok(Number.isFinite(first.duration));
  assert.ok(first.losses.player + first.losses.enemy > 0);
});

test("seeded random source is repeatable and bounded", () => {
  const first = createRng(17);
  const second = createRng(17);
  const values = Array.from({ length: 20 }, () => first());
  assert.deepEqual(values, Array.from({ length: 20 }, () => second()));
  assert.ok(values.every((value) => value >= 0 && value < 1));
});

test("headless lancer reaches a charge impact against an infantry formation", () => {
  const result = runBattle({
    seed: 21,
    playerRoster: { lancer: 8 },
    enemyRoster: { sword: 8 },
    playerFormation: "wedge",
    enemyFormation: "line",
    cpu: false,
    playerCommands: [
      { type: "order", group: "cavalry", action: "charge" }
    ],
    enemyCommands: [
      { type: "order", group: "infantry", action: "hold" }
    ],
    startingDistance: 24,
    maxDuration: 45,
    trace: true
  });
  assert.ok(result.charge.attempts.player > 0);
  assert.ok(result.charge.effectiveImpacts.player > 0, JSON.stringify(result.trace));
  assert.ok(result.charge.damage.player > 0);
});

test("headless 50/100/300/500 performance measurements remain bounded", {
  timeout: 60000
}, () => {
  for (const count of [50, 100, 300, 500]) {
    const roster = buildBalancedRoster(count / 2);
    assert.equal(
      Object.values(roster).reduce((sum, value) => sum + value, 0),
      count / 2
    );
    const result = runPerformanceBenchmark(count, 30);
    assert.equal(result.totalUnits, count);
    assert.ok(Number.isFinite(result.millisecondsPerStep));
    assert.ok(result.millisecondsPerStep < 120, `${count} units took ${result.millisecondsPerStep} ms/step`);
  }
});

test("headless simulation creates commanders with browser-equivalent stats and decision interval", () => {
  const result = runBattle({
    seed: 88,
    playerRoster: { spear: 4 },
    enemyRoster: { sword: 4 },
    maxDuration: 1,
    decisionIntervalMs: 1200
  });
  assert.equal(result.commanders.player.maxHp, 210);
  assert.equal(result.commanders.enemy.maxHp, 210);
  assert.equal(result.decisionIntervalMs, 1200);
  assert.equal(result.simulationMode, "sync-fast");
});

test("async strategies run without blocking simulation and complete commander orders", {
  timeout: 15000
}, async () => {
  const inFlight = { player: 0, enemy: 0 };
  const maxInFlight = { player: 0, enemy: 0 };
  const asyncStrategy = {
    meta: {
      id: "async-test",
      name: "Async Test",
      version: "1"
    },
    async decide(snapshot) {
      const side = snapshot.controlledSide;
      inFlight[side] += 1;
      maxInFlight[side] = Math.max(maxInFlight[side], inFlight[side]);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
      inFlight[side] -= 1;
      return {
        commands: [
          {
            type: "order",
            group: "commander",
            action: "move",
            target: {
              x: 0,
              z: snapshot.controlledSide === "player" ? 18 : -18
            },
            priority: 5
          },
          {
            type: "order",
            group: "infantry",
            action: "hold",
            priority: 4
          }
        ]
      };
    }
  };
  const result = await runBattleAsync({
    seed: 91,
    playerRoster: { spear: 5 },
    enemyRoster: { sword: 5 },
    strategies: {
      player: asyncStrategy,
      enemy: asyncStrategy
    },
    agentMetadata: {
      player: { agentId: "async-player", name: "Async P", version: "1" },
      enemy: { agentId: "async-enemy", name: "Async E", version: "1" }
    },
    decisionIntervalMs: 250,
    maxDuration: 1.2
  });
  assert.equal(result.simulationMode, "async-real-time");
  assert.equal(result.decisionIntervalMs, 250);
  assert.equal(maxInFlight.player, 1);
  assert.equal(maxInFlight.enemy, 1);
  assert.ok(result.agents.player.decisions > 0);
  assert.ok(result.agents.enemy.decisions > 0);
  assert.deepEqual(result.agents.player.errors, []);
  assert.equal(
    result.commandLog.some((command) =>
      command.group === "commander" && command.action === "move"
    ),
    true
  );
});

test("sync simulator rejects async strategies with an explicit error", () => {
  assert.throws(
    () => runBattle({
      seed: 92,
      playerRoster: { spear: 2 },
      enemyRoster: { sword: 2 },
      strategies: {
        player: { async decide() { return { commands: [] }; } }
      },
      maxDuration: 2
    }),
    /runBattleAsync/
  );
});

test("headless commander death ends the battle using the same settlement rule", () => {
  const result = runBattle({
    seed: 93,
    playerRoster: {},
    enemyRoster: {},
    cpu: false,
    startingDistance: 20,
    maxDuration: 20
  });
  assert.equal(result.survivors.player, 0);
  assert.equal(result.survivors.enemy, 0);
  assert.ok(
    result.commanders.player.dead || result.commanders.enemy.dead,
    JSON.stringify({ commanders: result.commanders, duration: result.duration })
  );
  assert.ok(["player", "enemy", "draw"].includes(result.outcome));
  assert.ok(result.duration < 20);
});
