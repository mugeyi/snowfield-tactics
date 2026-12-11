import test from "node:test";
import assert from "node:assert/strict";
import {
  auditHoldout,
  buildConditionPairs,
  clusterBootstrap95,
  exactSignFlip,
  exactSignTest,
  scoreForResult,
  summarizeAuditMetrics,
  tInterval95
} from "../src/m7-statistical-audit.js";

const PLAN = {
  engineRevision: "engine-a",
  configVersion: "config-a",
  roster: { spear: 2, sword: 1 },
  decisionIntervalMs: 1200,
  startingDistance: 52,
  collectDiagnostics: true,
  mirror: true
};

function makeResult({
  seed,
  opponent = "defensive",
  duration = 60,
  side = "player",
  version = "1.0.0",
  adaptiveHash = "adaptive-a",
  outcome = "player",
  engine = "engine-a",
  suffix = ""
}) {
  const opponentSide = side === "player" ? "enemy" : "player";
  const playerStrategy = side === "player" ? "adaptive-v2" : opponent;
  const enemyStrategy = side === "player" ? opponent : "adaptive-v2";
  return {
    matchId: `m-${seed}-${opponent}-${duration}-${side}-${suffix}`,
    seed,
    requestedDuration: duration,
    engineRevision: engine,
    strategyA: {
      id: "adaptive-v2",
      version,
      sourceHash: adaptiveHash
    },
    strategyB: {
      id: opponent,
      version: "1.0.0",
      sourceHash: "v1-hash"
    },
    sides: {
      player: playerStrategy,
      enemy: enemyStrategy
    },
    outcome,
    winnerStrategy: outcome === "draw" ? null : outcome === "player" ? playerStrategy : enemyStrategy,
    terminationReason: "time_limit",
    damage: {
      player: 100,
      enemy: 200
    }
  };
}

function fixtures() {
  const baselineMatches = [];
  const candidateMatches = [];
  for (const seed of [1, 2]) {
    for (const opponent of ["defensive", "aggressive"]) {
      for (const duration of [30, 60, 90]) {
        for (const side of ["player", "enemy"]) {
          baselineMatches.push(makeResult({
            seed,
            opponent,
            duration,
            side,
            suffix: "base",
            outcome: side === "player" ? "enemy" : "player"
          }));
          candidateMatches.push(makeResult({
            seed,
            opponent,
            duration,
            side,
            version: "1.1.0",
            adaptiveHash: "adaptive-b",
            suffix: "candidate",
            outcome: side
          }));
        }
      }
    }
  }
  return { baselineMatches, candidateMatches };
}

test("pairing uses conditions rather than matchId and preserves every seed cluster", () => {
  const { baselineMatches, candidateMatches } = fixtures();
  const built = buildConditionPairs({
    baselineMatches,
    candidateMatches,
    baselinePlan: PLAN,
    candidatePlan: PLAN
  });
  assert.deepEqual(built.errors, []);
  assert.equal(built.pairs.length, 24);
  assert.equal(built.pairs.every((pair) => pair.delta === 1), true);
  const conditions = new Map();
  for (const pair of built.pairs) {
    conditions.set(pair.seed, (conditions.get(pair.seed) || 0) + 1);
  }
  assert.deepEqual([...conditions.entries()], [[1, 12], [2, 12]]);
  assert.notEqual(
    built.pairs[0].baselineMatchId,
    built.pairs[0].candidateMatchId
  );
});

test("pairing detects missing, duplicate and engine-mismatched matches", () => {
  const { baselineMatches, candidateMatches } = fixtures();
  const missing = candidateMatches.slice(1);
  const missingBuilt = buildConditionPairs({
    baselineMatches,
    candidateMatches: missing,
    baselinePlan: PLAN,
    candidatePlan: PLAN
  });
  assert.equal(missingBuilt.pairs.length, 23);
  assert.match(missingBuilt.errors.join("; "), /missing candidate pair/);

  const duplicate = [
    ...candidateMatches,
    { ...candidateMatches[0], seed: 99 }
  ];
  duplicate.at(-1).matchId = duplicate[0].matchId;
  const duplicateBuilt = buildConditionPairs({
    baselineMatches,
    candidateMatches: duplicate,
    baselinePlan: PLAN,
    candidatePlan: PLAN
  });
  assert.match(duplicateBuilt.errors.join("; "), /duplicate matchId/);
  const duplicatePair = [
    ...candidateMatches,
    { ...candidateMatches[0], matchId: "different-id-same-condition" }
  ];
  const duplicatePairBuilt = buildConditionPairs({
    baselineMatches,
    candidateMatches: duplicatePair,
    baselinePlan: PLAN,
    candidatePlan: PLAN
  });
  assert.match(duplicatePairBuilt.errors.join("; "), /duplicate pairing key/);

  const engineChanged = structuredClone(candidateMatches);
  engineChanged[0].engineRevision = "engine-b";
  const engineBuilt = buildConditionPairs({
    baselineMatches,
    candidateMatches: engineChanged,
    baselinePlan: PLAN,
    candidatePlan: PLAN
  });
  assert.ok(engineBuilt.pairs.length < candidateMatches.length);
  assert.match(engineBuilt.errors.join("; "), /missing candidate pair/);
});

test("score rules and small audit metrics use explicit denominators", () => {
  const baseline = [
    {
      ...makeResult({ seed: 1, outcome: "enemy", suffix: "b1" }),
      terminationReason: "commander_eliminated",
      damage: { player: 100, enemy: 400 }
    },
    {
      ...makeResult({ seed: 2, outcome: "player", suffix: "b2" }),
      terminationReason: "commander_eliminated",
      damage: { player: 500, enemy: 100 }
    },
    {
      ...makeResult({ seed: 3, outcome: "draw", suffix: "b3" }),
      terminationReason: "time_limit",
      damage: { player: 200, enemy: 100 }
    }
  ];
  assert.equal(scoreForResult(baseline[0], "adaptive-v2"), 0);
  assert.equal(scoreForResult(baseline[1], "adaptive-v2"), 1);
  assert.equal(scoreForResult(baseline[2], "adaptive-v2"), 0.5);
  const metrics = summarizeAuditMetrics(baseline);
  assert.equal(metrics.scoreRate, 0.5);
  assert.ok(Math.abs(metrics.timeoutRate - 1 / 3) < 0.000001);
  assert.equal(metrics.damageDealtTotal, 800);
  assert.equal(metrics.damageTakenTotal, 600);
  assert.equal(metrics.damageExchangeRatio, 1.333333);
  assert.equal(metrics.commanderEndingCount, 2);
  assert.equal(metrics.ownCommanderDeaths, 1);
  assert.equal(metrics.enemyCommanderDeaths, 1);
  assert.equal(metrics.missingDamageMatches, 0);
});

test("cluster bootstrap is reproducible and resamples seed clusters", () => {
  const values = [0.1, 0.2, 0.3, 0.4];
  const first = clusterBootstrap95(values, { iterations: 5000, seed: 77 });
  const second = clusterBootstrap95(values, { iterations: 5000, seed: 77 });
  assert.equal(first.low95, second.low95);
  assert.equal(first.high95, second.high95);
  assert.ok(first.low95 >= 0.1 && first.low95 < 0.25);
  assert.ok(first.high95 <= 0.4 && first.high95 > 0.25);
  assert.deepEqual(first.seedValues, values);
});

test("t interval, exact sign test and exact sign flip agree on a unanimous result", () => {
  const t = tInterval95([1, 2, 3]);
  assert.equal(t.degreesOfFreedom, 2);
  assert.equal(t.mean, 2);
  assert.equal(t.standardDeviation, 1);
  assert.ok(t.low95 < 2 && t.high95 > 2);
  const sign = exactSignTest([0.1, 0.2, 0.3, 0.4]);
  assert.equal(sign.oneSidedImprovementP, 1 / 16);
  assert.equal(sign.twoSidedP, 1 / 8);
  const flip = exactSignFlip([0.1, 0.2, 0.3, 0.4]);
  assert.equal(flip.permutations, 16);
  assert.equal(flip.exactP, 1 / 8);
});

test("full audit detects an incomplete condition matrix", () => {
  const { baselineMatches, candidateMatches } = fixtures();
  const audit = auditHoldout({
    baselineMatches,
    candidateMatches: candidateMatches.slice(1),
    baselinePlan: PLAN,
    candidatePlan: PLAN,
    expectedSeeds: [1, 2],
    expectedPairs: 24,
    expectedConditionsPerSeed: 12
  });
  assert.equal(audit.pairing.complete, false);
  assert.match(audit.pairing.errors.join("; "), /missing candidate pair/);
});
