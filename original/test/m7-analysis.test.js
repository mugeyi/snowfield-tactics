import test from "node:test";
import assert from "node:assert/strict";
import {
  buildScreeningAnalysis,
  clusterBootstrapMean,
  compareStrategyVersions,
  scoreForStrategy,
  screeningCsvRows,
  summarizeStrategy
} from "../src/m7-analysis.js";

function record({
  id,
  outcome,
  seed,
  duration = 60,
  player = "adaptive-v2",
  enemy = "defensive"
}) {
  const playerScore = outcome === "draw" ? 0.5 : outcome === "player" ? 1 : 0;
  return {
    matchId: `${id}-${seed}-${duration}`,
    seed,
    requestedDuration: duration,
    sides: { player, enemy },
    outcome,
    terminationReason: "time_limit",
    outcomeBasis: "remaining_hp",
    survivors: { player: playerScore ? 30 : 20, enemy: playerScore ? 20 : 30 },
    remainingHp: { player: playerScore ? 3000 : 2000, enemy: playerScore ? 2000 : 3000 },
    damage: { player: playerScore ? 4000 : 2500, enemy: playerScore ? 2500 : 4000 },
    lossesByType: {
      player: { spear: playerScore ? 5 : 10 },
      enemy: { spear: playerScore ? 10 : 5 }
    },
    commandCounts: { total: 20 },
    rejectedCommands: { player: 0, enemy: 0 },
    decisions: null,
    diagnostics: { summary: {} }
  };
}

test("M7 score and screening summaries use explicit 1/0.5/0 scoring", () => {
  assert.equal(scoreForStrategy(record({ id: "a", outcome: "player", seed: 1 }), "adaptive-v2"), 1);
  assert.equal(scoreForStrategy(record({ id: "a", outcome: "draw", seed: 1 }), "adaptive-v2"), 0.5);
  assert.equal(scoreForStrategy(record({ id: "a", outcome: "enemy", seed: 1 }), "adaptive-v2"), 0);
  const records = [
    record({ id: "a", outcome: "player", seed: 1 }),
    record({ id: "b", outcome: "draw", seed: 2 }),
    record({ id: "c", outcome: "enemy", seed: 2, enemy: "aggressive" })
  ];
  const summary = summarizeStrategy(records, "adaptive-v2");
  assert.equal(summary.matches, 3);
  assert.equal(summary.wins, 1);
  assert.equal(summary.draws, 1);
  assert.equal(summary.losses, 1);
  assert.equal(summary.scoreRate, 0.5);
  assert.equal(summary.byOpponent.defensive.matches, 2);
  assert.equal(summary.byOpponent.aggressive.matches, 1);
  assert.equal(summary.damageExchangeRatio > 0, true);
});

test("cluster bootstrap returns a bounded interval and paired comparison classifies improvement", () => {
  const bootstrap = clusterBootstrapMean(
    [0, 1, 1, 0, 1, 1],
    { clusters: [1, 1, 2, 2, 3, 3], iterations: 500, seed: 11 }
  );
  assert.ok(bootstrap.low95 <= bootstrap.mean);
  assert.ok(bootstrap.high95 >= bootstrap.mean);

  const baseline = [
    record({ id: "base", outcome: "enemy", seed: 1 }),
    record({ id: "base", outcome: "enemy", seed: 2 }),
    record({ id: "base", outcome: "draw", seed: 3 })
  ];
  const candidate = [
    record({ id: "candidate", outcome: "player", seed: 1 }),
    record({ id: "candidate", outcome: "player", seed: 2 }),
    record({ id: "candidate", outcome: "player", seed: 3 })
  ];
  const comparison = compareStrategyVersions(baseline, candidate, "adaptive-v2");
  assert.equal(comparison.matchedPairs, 3);
  assert.ok(Math.abs(comparison.baselineScoreRate - 1 / 6) < 0.0001);
  assert.equal(comparison.candidateScoreRate, 1);
  assert.ok(Math.abs(comparison.pairedDelta - 5 / 6) < 0.0001);
  assert.ok(comparison.pairedDelta95.low >= 0.5);
  assert.ok(comparison.pairedDelta95.low < comparison.pairedDelta);
  assert.ok(comparison.pairedDelta95.high >= comparison.pairedDelta);
  assert.equal(comparison.classification, "improved");
});

test("screening analysis and CSV preserve strategy, opponent and sample caveat", () => {
  const records = [
    record({ id: "a", outcome: "player", seed: 1, enemy: "defensive" }),
    record({ id: "b", outcome: "enemy", seed: 2, enemy: "aggressive" })
  ];
  const analysis = buildScreeningAnalysis(
    { matches: records },
    { v2Ids: ["adaptive-v2"] }
  );
  assert.equal(analysis.matches, 2);
  assert.match(analysis.note, /exploratory/);
  assert.equal(analysis.strategies["adaptive-v2"].sampleClassification, "exploratory");
  const rows = screeningCsvRows(analysis);
  assert.equal(rows[0].includes("scoreLow95"), true);
  assert.equal(rows.length, 3);
});
