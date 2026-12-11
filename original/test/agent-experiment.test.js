import test from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import {
  experimentToCsv,
  runAgentExperiment
} from "../src/agent-experiment.js";

test("agent experiment swaps sides, runs multiple seeds and exports JSON/CSV data", {
  timeout: 30000
}, () => {
  const experiment = runAgentExperiment({
    agentA: {
      id: "defensive",
      module: BUILT_IN_STRATEGIES.defensive
    },
    agentB: {
      id: "aggressive",
      module: BUILT_IN_STRATEGIES.aggressive
    },
    seeds: [11, 12],
    roster: { spear: 12, sword: 8, archer: 8, lancer: 5, horsearcher: 3 },
    maxDuration: 45
  });
  assert.equal(experiment.matches, 4);
  assert.equal(experiment.decisionIntervalMs, 1200);
  assert.deepEqual(new Set(experiment.records.map((record) => record.seed)), new Set([11, 12]));
  assert.ok(experiment.records.some((record) => record.swapped === false));
  assert.ok(experiment.records.some((record) => record.swapped === true));
  assert.equal(
    experiment.outcomes.agentAWins +
    experiment.outcomes.agentBWins +
    experiment.outcomes.draws,
    4
  );
  assert.ok(experiment.records.every((record) =>
    record.decisions.player > 0 && record.decisions.enemy > 0
  ), JSON.stringify(experiment.records.map((record) => record.decisions)));
  assert.ok(experiment.records.every((record) => record.commandCount > 0));
  assert.ok(experiment.agents.A.summary.averageDuration >= 0);
  assert.equal(
    Object.values(experiment.agents.A.summary.averageLossesByType).every(Number.isFinite),
    true
  );

  const json = JSON.stringify(experiment);
  assert.ok(json.length > 1000);
  const csv = experimentToCsv(experiment);
  assert.equal(csv.split("\n").filter(Boolean).length, 5);
  assert.match(csv, /seed,swapped,playerAgent,enemyAgent/);
});

test("V2 experiments record squad, unit-order and rejection data", {
  timeout: 30000
}, () => {
  const experiment = runAgentExperiment({
    agentA: {
      id: "advanced-a",
      module: BUILT_IN_STRATEGIES.advanced
    },
    agentB: {
      id: "advanced-b",
      module: BUILT_IN_STRATEGIES.advanced
    },
    seeds: [501],
    roster: {
      spear: 8,
      sword: 6,
      archer: 6,
      lancer: 4,
      horsearcher: 3
    },
    maxDuration: 12,
    protocolVersion: 2
  });
  assert.equal(experiment.protocolVersion, 2);
  assert.equal(experiment.matches, 2);
  assert.equal(
    experiment.records.every((record) =>
      record.unitOrderCommands.player > 0 &&
      record.unitOrderCommands.enemy > 0
    ),
    true
  );
  assert.equal(
    experiment.records.every((record) =>
      record.squadCounts.player > 0 &&
      record.squadCounts.enemy > 0
    ),
    true
  );
  assert.equal(
    experiment.records.every((record) =>
      Array.isArray(record.rejectedCommandDetails)
    ),
    true
  );
  const csv = experimentToCsv(experiment);
  assert.match(csv, /playerUnitOrderCommands,enemyUnitOrderCommands/);
  assert.match(csv, /playerSquads,enemySquads/);
});
