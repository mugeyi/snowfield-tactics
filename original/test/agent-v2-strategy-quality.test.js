import test from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { runBattle } from "../src/headless-sim.js";

const IDS = [
  "defensive-v2",
  "aggressive-v2",
  "evasive-v2",
  "apex-v2",
  "adaptive-v2"
];
const ROSTER = {
  spear: 10,
  sword: 8,
  archer: 8,
  lancer: 5,
  horsearcher: 4
};

function validateSquadLifecycle(commands, side) {
  const alive = new Set();
  for (const command of commands.filter((entry) => entry.side === side)) {
    if (command.type === "squad_create") {
      assert.equal(alive.has(command.squadId), false, command.squadId);
      alive.add(command.squadId);
    } else if (command.type === "squad_update") {
      assert.equal(alive.has(command.squadId), true, command.squadId);
    } else if (command.type === "squad_delete") {
      assert.equal(alive.has(command.squadId), true, command.squadId);
      alive.delete(command.squadId);
    }
  }
}

test("advanced V2 strategies sustain real battle behavior without command churn", {
  timeout: 30000
}, () => {
  const signatures = new Set();
  for (const id of IDS) {
    const result = runBattle({
      seed: 881,
      playerRoster: ROSTER,
      enemyRoster: ROSTER,
      strategies: {
        player: BUILT_IN_STRATEGIES[id],
        enemy: BUILT_IN_STRATEGIES.defensive
      },
      agentMetadata: {
        player: {
          agentId: id,
          name: id,
          version: "1",
          protocolVersion: 2
        },
        enemy: {
          agentId: "defensive-baseline",
          name: "Defensive",
          version: "1",
          protocolVersion: 1
        }
      },
      cpu: false,
      maxDuration: 15,
      decisionIntervalMs: 1200
    });
    assert.equal(result.agents.player.rejectedCommands, 0, id);
    assert.equal(result.rejectedCommandLog.length, 0, id);
    assert.ok(result.unitOrderCommandCount > 0, id);
    assert.ok(result.squadSummary.player[id].count >= 4, id);
    validateSquadLifecycle(result.commandLog, "player");

    const finalById = new Map(result.finalUnits.map((unit) => [unit.id, unit]));
    for (const squad of result.squadSummary.player[id].squads) {
      for (const unitId of squad.unitIds) {
        assert.equal(finalById.get(unitId)?.dead, false, `${id} ${squad.squadId}`);
      }
    }
    const actions = new Set(result.commandLog
      .filter((command) => command.side === "player")
      .map((command) => command.action)
      .filter(Boolean));
    signatures.add([...actions].sort().join(","));
    assert.ok(
      result.commandLog.filter((command) =>
        command.side === "player" &&
        ["unit_order", "squad_order"].includes(command.type)
      ).length < result.agents.player.decisions * 15,
      `${id} command churn`
    );
  }
  assert.ok(signatures.size >= 3, JSON.stringify([...signatures]));
});
