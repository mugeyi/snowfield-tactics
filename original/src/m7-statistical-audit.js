import { createHash } from "node:crypto";

const ADAPTIVE_ID = "adaptive-v2";
const T_CRITICAL_95_DF9 = 2.2621571627409915;

export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableValue(value[key])])
    );
  }
  return value;
}

export function sha256Value(value) {
  return createHash("sha256")
    .update(JSON.stringify(stableValue(value)))
    .digest("hex");
}

export function scoreForResult(result, strategyId) {
  const side = result.sides?.player === strategyId
    ? "player"
    : result.sides?.enemy === strategyId
      ? "enemy"
      : null;
  if (!side) throw new Error(`Strategy ${strategyId} is not in match ${result.matchId}`);
  if (result.outcome === "draw") return 0.5;
  return result.outcome === side ? 1 : 0;
}

function sideFor(result, strategyId) {
  if (result.sides?.player === strategyId) return "player";
  if (result.sides?.enemy === strategyId) return "enemy";
  return null;
}

function opposite(side) {
  return side === "player" ? "enemy" : "player";
}

function strategyDescriptor(result, strategyId) {
  if (result.strategyA?.id === strategyId) return result.strategyA;
  if (result.strategyB?.id === strategyId) return result.strategyB;
  return null;
}

export function battleConfiguration(plan) {
  return {
    engineRevision: plan.engineRevision,
    configVersion: plan.configVersion,
    roster: plan.roster,
    decisionIntervalMs: plan.decisionIntervalMs,
    startingDistance: plan.startingDistance,
    collectDiagnostics: plan.collectDiagnostics,
    mirror: plan.mirror
  };
}

export function battleConfigurationHash(plan) {
  return sha256Value(battleConfiguration(plan));
}

export function pairingKey(result, {
  configurationHash,
  canonicalSourceHashes = {}
}) {
  const side = sideFor(result, ADAPTIVE_ID);
  if (!side) throw new Error(`Adaptive side missing for ${result.matchId}`);
  const opponentSide = opposite(side);
  const opponentId = result.sides[opponentSide];
  const opponent = strategyDescriptor(result, opponentId);
  if (!opponent) throw new Error(`Opponent descriptor missing for ${result.matchId}`);
  const opponentHash = canonicalSourceHashes[opponentId] || opponent.sourceHash;
  return JSON.stringify([
    result.seed,
    opponentId,
    opponent.version,
    opponentHash,
    result.requestedDuration,
    side,
    result.engineRevision,
    configurationHash
  ]);
}

export function buildConditionPairs({
  baselineMatches,
  candidateMatches,
  baselinePlan,
  candidatePlan,
  baselineCanonicalHashes = {},
  candidateCanonicalHashes = {}
}) {
  const baselineConfig = battleConfiguration(baselinePlan);
  const candidateConfig = battleConfiguration(candidatePlan);
  const baselineConfigHash = battleConfigurationHash(baselinePlan);
  const candidateConfigHash = battleConfigurationHash(candidatePlan);
  const errors = [];
  if (JSON.stringify(stableValue(baselineConfig)) !==
      JSON.stringify(stableValue(candidateConfig))) {
    errors.push("battle configuration differs between versions");
  }
  const index = (matches, label) => {
    const map = new Map();
    const matchIds = new Set();
    for (const result of matches) {
      if (matchIds.has(result.matchId)) {
        errors.push(`${label} duplicate matchId: ${result.matchId}`);
      }
      matchIds.add(result.matchId);
      const key = pairingKey(result, {
        configurationHash: battleConfigurationHash(label === "baseline"
          ? baselinePlan
          : candidatePlan),
        canonicalSourceHashes: label === "baseline"
          ? baselineCanonicalHashes
          : candidateCanonicalHashes
      });
      if (map.has(key)) errors.push(`${label} duplicate pairing key`);
      map.set(key, result);
    }
    return map;
  };
  const baseline = index(baselineMatches, "baseline");
  const candidate = index(candidateMatches, "candidate");
  const pairs = [];
  for (const [key, baselineResult] of baseline) {
    const candidateResult = candidate.get(key);
    if (!candidateResult) {
      errors.push(`missing candidate pair: ${baselineResult.matchId}`);
      continue;
    }
    const baselineSide = sideFor(baselineResult, ADAPTIVE_ID);
    const candidateSide = sideFor(candidateResult, ADAPTIVE_ID);
    const opponentSide = opposite(baselineSide);
    const opponentId = baselineResult.sides[opponentSide];
    const opponent = strategyDescriptor(baselineResult, opponentId);
    const baselineAdaptive = strategyDescriptor(baselineResult, ADAPTIVE_ID);
    const candidateAdaptive = strategyDescriptor(candidateResult, ADAPTIVE_ID);
    const baselineOpponentHash = baselineCanonicalHashes[opponentId] ||
      opponent.sourceHash;
    const candidateOpponent = strategyDescriptor(candidateResult, opponentId);
    const candidateOpponentHash = candidateCanonicalHashes[opponentId] ||
      candidateOpponent?.sourceHash;
    if (baselineSide !== candidateSide) errors.push(`side mismatch: ${key}`);
    if (baselineResult.seed !== candidateResult.seed) errors.push(`seed mismatch: ${key}`);
    if (baselineResult.requestedDuration !== candidateResult.requestedDuration) {
      errors.push(`duration mismatch: ${key}`);
    }
    if (baselineResult.engineRevision !== candidateResult.engineRevision) {
      errors.push(`engine mismatch: ${key}`);
    }
    if (opponent.version !== candidateOpponent?.version) {
      errors.push(`opponent version mismatch: ${key}`);
    }
    if (baselineOpponentHash !== candidateOpponentHash) {
      errors.push(`opponent source mismatch: ${key}`);
    }
    const baselineAdaptiveHash = baselineCanonicalHashes[ADAPTIVE_ID] ||
      baselineAdaptive.sourceHash;
    const candidateAdaptiveHash = candidateCanonicalHashes[ADAPTIVE_ID] ||
      candidateAdaptive.sourceHash;
    if (
      baselineAdaptive.version === candidateAdaptive.version ||
      baselineAdaptiveHash === candidateAdaptiveHash
    ) {
      errors.push(`adaptive versions are not distinct: ${key}`);
    }
    pairs.push({
      key,
      seed: baselineResult.seed,
      opponentId,
      opponentVersion: opponent.version,
      opponentSourceHash: opponent.sourceHash,
      canonicalOpponentSourceHash: baselineOpponentHash,
      duration: baselineResult.requestedDuration,
      side: baselineSide,
      engineRevision: baselineResult.engineRevision,
      battleConfigurationHash: baselineConfigHash,
      baselineMatchId: baselineResult.matchId,
      candidateMatchId: candidateResult.matchId,
      baselineScore: scoreForResult(baselineResult, ADAPTIVE_ID),
      candidateScore: scoreForResult(candidateResult, ADAPTIVE_ID),
      delta: scoreForResult(candidateResult, ADAPTIVE_ID) -
        scoreForResult(baselineResult, ADAPTIVE_ID),
      baselineResult,
      candidateResult
    });
  }
  for (const [key, candidateResult] of candidate) {
    if (!baseline.has(key)) errors.push(`missing baseline pair: ${candidateResult.matchId}`);
  }
  return {
    pairs,
    errors,
    baselineConfigHash,
    candidateConfigHash
  };
}

export function mean(values) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
}

function round(value, digits = 6) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function sampleStandardDeviation(values) {
  if (values.length < 2) return 0;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) =>
    sum + (value - average) ** 2, 0
  ) / (values.length - 1));
}

function percentile(sorted, probability) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] * (upper - index) + sorted[upper] * (index - lower);
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

export function clusterBootstrap95(seedValues, {
  iterations = 100_000,
  seed = 0x75007500
} = {}) {
  const random = mulberry32(seed);
  const samples = new Array(iterations);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let sum = 0;
    for (let draw = 0; draw < seedValues.length; draw += 1) {
      const index = Math.floor(random() * seedValues.length);
      sum += seedValues[Math.min(seedValues.length - 1, index)];
    }
    samples[iteration] = sum / seedValues.length;
  }
  samples.sort((first, second) => first - second);
  return {
    method: "seed_cluster_percentile_bootstrap",
    iterations,
    rng: "mulberry32",
    randomSeed: seed,
    percentileMethod: "linear_type_7",
    low95: round(percentile(samples, 0.025)),
    high95: round(percentile(samples, 0.975)),
    samples,
    seedValues
  };
}

export function tInterval95(seedValues) {
  const average = mean(seedValues);
  const standardDeviation = sampleStandardDeviation(seedValues);
  const standardError = standardDeviation / Math.sqrt(seedValues.length);
  const margin = T_CRITICAL_95_DF9 * standardError;
  return {
    method: "seed_level_t_interval",
    degreesOfFreedom: seedValues.length - 1,
    mean: round(average),
    standardDeviation: round(standardDeviation),
    standardError: round(standardError),
    criticalValue: T_CRITICAL_95_DF9,
    low95: round(average - margin),
    high95: round(average + margin)
  };
}

function combinations(n, k) {
  if (k < 0 || k > n) return 0;
  let value = 1;
  for (let index = 1; index <= k; index += 1) {
    value = value * (n - index + 1) / index;
  }
  return value;
}

export function exactSignTest(seedValues) {
  const positives = seedValues.filter((value) => value > 0).length;
  const negatives = seedValues.filter((value) => value < 0).length;
  const zeros = seedValues.filter((value) => value === 0).length;
  const nonZero = positives + negatives;
  const oneSidedCount = positives;
  const oneSided = nonZero
    ? Array.from({ length: nonZero - oneSidedCount + 1 }, (_, index) =>
        combinations(nonZero, oneSidedCount + index)
      ).reduce((sum, value) => sum + value, 0) / 2 ** nonZero
    : 1;
  const observed = Math.abs(positives - nonZero / 2);
  let twoSidedCount = 0;
  for (let index = 0; index <= nonZero; index += 1) {
    if (Math.abs(index - nonZero / 2) >= observed) {
      twoSidedCount += combinations(nonZero, index);
    }
  }
  return {
    method: "exact_seed_sign_test",
    positives,
    negatives,
    zeros,
    nullHypothesis: "each non-zero seed delta is equally likely to be positive or negative",
    oneSidedImprovementP: oneSided,
    twoSidedP: nonZero ? twoSidedCount / 2 ** nonZero : 1
  };
}

export function exactSignFlip(seedValues) {
  const observed = mean(seedValues);
  const threshold = Math.abs(observed) - 1e-12;
  let extreme = 0;
  for (let mask = 0; mask < 2 ** seedValues.length; mask += 1) {
    const statistic = mean(seedValues.map((value, index) =>
      mask & (1 << index) ? -value : value
    ));
    if (Math.abs(statistic) >= threshold) extreme += 1;
  }
  return {
    method: "exact_cluster_sign_flip",
    clusterCount: seedValues.length,
    permutations: 2 ** seedValues.length,
    statistic: "mean_seed_delta",
    alternative: "two-sided",
    exactP: extreme / 2 ** seedValues.length
  };
}

export function scoreSummary(pairs, version) {
  const scores = pairs.map((pair) => pair[`${version}Score`]);
  const wins = scores.filter((score) => score === 1).length;
  const draws = scores.filter((score) => score === 0.5).length;
  const losses = scores.filter((score) => score === 0).length;
  return {
    matches: scores.length,
    wins,
    draws,
    losses,
    scoreRate: round(mean(scores))
  };
}

function seedDeltas(pairs) {
  const grouped = new Map();
  for (const pair of pairs) {
    if (!grouped.has(pair.seed)) grouped.set(pair.seed, []);
    grouped.get(pair.seed).push(pair.delta);
  }
  return [...grouped.entries()]
    .sort(([first], [second]) => first - second)
    .map(([seed, deltas]) => ({
      seed,
      conditions: deltas.length,
      delta: round(mean(deltas))
    }));
}

function groupAnalysis(pairs, selector, { iterations = 100_000 } = {}) {
  const groups = new Map();
  for (const pair of pairs) {
    const key = String(selector(pair));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pair);
  }
  return Object.fromEntries([...groups.entries()].sort(([first], [second]) =>
    first.localeCompare(second, "en", { numeric: true })
  ).map(([key, selected]) => {
    const perSeed = new Map();
    for (const pair of selected) {
      if (!perSeed.has(pair.seed)) perSeed.set(pair.seed, []);
      perSeed.get(pair.seed).push(pair.delta);
    }
    const values = [...perSeed.entries()]
      .sort(([first], [second]) => first - second)
      .map(([seed, deltas]) => ({ seed, delta: mean(deltas) }));
    const bootstrap = clusterBootstrap95(
      values.map((entry) => entry.delta),
      { iterations, seed: 0x75007500 + [...key].reduce((sum, char) => sum + char.charCodeAt(0), 0) }
    );
    return [key, {
      pairs: selected.length,
      baseline: scoreSummary(selected, "baseline"),
      candidate: scoreSummary(selected, "candidate"),
      pairedDelta: round(mean(selected.map((pair) => pair.delta))),
      bootstrap95: { low: bootstrap.low95, high: bootstrap.high95 },
      seedDeltas: values
    }];
  }));
}

export function summarizeAuditMetrics(matches) {
  const scores = matches.map((match) => scoreForResult(match, ADAPTIVE_ID));
  const terminations = {};
  let dealt = 0;
  let taken = 0;
  let missingDamage = 0;
  let ownCommanderDeaths = 0;
  let enemyCommanderDeaths = 0;
  let commanderEndingCount = 0;
  for (const match of matches) {
    const side = sideFor(match, ADAPTIVE_ID);
    const opponentSide = opposite(side);
    terminations[match.terminationReason] =
      (terminations[match.terminationReason] || 0) + 1;
    const dealtDamage = match.damage?.[side];
    const takenDamage = match.damage?.[opponentSide];
    if (!Number.isFinite(dealtDamage) || !Number.isFinite(takenDamage)) {
      missingDamage += 1;
    } else {
      dealt += dealtDamage;
      taken += takenDamage;
    }
    if (match.terminationReason === "commander_eliminated") {
      commanderEndingCount += 1;
      if (match.outcome === "draw") {
        ownCommanderDeaths += 1;
        enemyCommanderDeaths += 1;
      } else if (match.winnerStrategy === ADAPTIVE_ID) {
        enemyCommanderDeaths += 1;
      } else {
        ownCommanderDeaths += 1;
      }
    }
  }
  return {
    matches: matches.length,
    wins: scores.filter((score) => score === 1).length,
    draws: scores.filter((score) => score === 0.5).length,
    losses: scores.filter((score) => score === 0).length,
    scoreRate: round(mean(scores)),
    terminationReasons: terminations,
    timeoutRate: round((terminations.time_limit || 0) / matches.length),
    damageDealtTotal: round(dealt, 3),
    damageTakenTotal: round(taken, 3),
    damageExchangeRatio: taken > 0 ? round(dealt / taken) : null,
    missingDamageMatches: missingDamage,
    commanderEndingCount,
    ownCommanderDeaths,
    enemyCommanderDeaths
  };
}

function commanderGroupCounts(pairs, version, selector) {
  const groups = new Map();
  for (const pair of pairs) {
    const result = pair[`${version}Result`];
    const side = sideFor(result, ADAPTIVE_ID);
    const isDeath = result.terminationReason === "commander_eliminated" &&
      result.outcome !== "draw" &&
      result.winnerStrategy !== ADAPTIVE_ID;
    const key = String(selector(pair, side));
    const entry = groups.get(key) || { matches: 0, ownCommanderDeaths: 0 };
    entry.matches += 1;
    if (isDeath) entry.ownCommanderDeaths += 1;
    groups.set(key, entry);
  }
  return Object.fromEntries([...groups.entries()].sort(([first], [second]) =>
    first.localeCompare(second, "en", { numeric: true })
  ).map(([key, value]) => [
    key,
    {
      ...value,
      commanderDeathRate: round(value.ownCommanderDeaths / value.matches)
    }
  ]));
}

export function auditHoldout({
  baselineMatches,
  candidateMatches,
  baselinePlan,
  candidatePlan,
  expectedSeeds,
  baselineCanonicalHashes = {},
  candidateCanonicalHashes = {},
  expectedPairs = 240,
  expectedConditionsPerSeed = 24
}) {
  const built = buildConditionPairs({
    baselineMatches,
    candidateMatches,
    baselinePlan,
    candidatePlan,
    baselineCanonicalHashes,
    candidateCanonicalHashes
  });
  const pairs = built.pairs;
  const seeds = [...new Set(pairs.map((pair) => pair.seed))].sort((a, b) => a - b);
  const expected = [...new Set(expectedSeeds)].sort((a, b) => a - b);
  if (JSON.stringify(seeds) !== JSON.stringify(expected)) {
    built.errors.push(`unexpected seeds: ${seeds.join(",")}`);
  }
  const perSeed = seedDeltas(pairs);
  if (perSeed.some((entry) => entry.conditions !== expectedConditionsPerSeed)) {
    built.errors.push(
      `one or more seeds do not contain exactly ${expectedConditionsPerSeed} conditions`
    );
  }
  if (pairs.length !== expectedPairs) {
    built.errors.push(`expected ${expectedPairs} pairs, got ${pairs.length}`);
  }
  const seedValues = perSeed.map((entry) => entry.delta);
  const overallFromPairs = mean(pairs.map((pair) => pair.delta));
  const overallFromSeeds = mean(seedValues);
  if (Math.abs(overallFromPairs - overallFromSeeds) > 1e-9) {
    built.errors.push("pair-weighted and seed-weighted overall deltas differ");
  }
  const oldBootstrap = clusterBootstrap95(seedValues, {
    iterations: 2000,
    seed: 1812
  });
  const bootstrap = clusterBootstrap95(seedValues, {
    iterations: 100_000,
    seed: 0x75007500
  });
  const tInterval = tInterval95(seedValues);
  const signTest = exactSignTest(seedValues);
  const signFlip = exactSignFlip(seedValues);
  return {
    version: "snowfield-v0.6.0-m7-statistical-audit-v1",
    generatedAt: new Date().toISOString(),
    pairing: {
      pairs: pairs.length,
      baselineMatches: baselineMatches.length,
      candidateMatches: candidateMatches.length,
      seeds,
      conditionsPerSeed: perSeed.map((entry) => ({
        seed: entry.seed,
        conditions: entry.conditions
      })),
      baselineConfigurationHash: built.baselineConfigHash,
      candidateConfigurationHash: built.candidateConfigHash,
      errors: built.errors,
      complete: built.errors.length === 0
    },
    points: {
      baseline: scoreSummary(pairs, "baseline"),
      candidate: scoreSummary(pairs, "candidate"),
      pairMeanDelta: round(overallFromPairs),
      seedMeanDelta: round(overallFromSeeds)
    },
    seedDeltas: perSeed,
    intervals: {
      previousMethod: {
        method: "seed_cluster_percentile_bootstrap",
        iterations: 2000,
        randomSeed: 1812,
        low95: oldBootstrap.low95,
        high95: oldBootstrap.high95
      },
      clusterBootstrap: {
        method: bootstrap.method,
        iterations: bootstrap.iterations,
        rng: bootstrap.rng,
        randomSeed: bootstrap.randomSeed,
        percentileMethod: bootstrap.percentileMethod,
        low95: bootstrap.low95,
        high95: bootstrap.high95
      },
      tInterval,
      signTest,
      signFlip
    },
    groups: {
      byOpponent: groupAnalysis(pairs, (pair) => pair.opponentId),
      byDuration: groupAnalysis(pairs, (pair) => pair.duration),
      bySide: groupAnalysis(pairs, (pair) => pair.side)
    },
    metrics: {
      baseline: summarizeAuditMetrics(baselineMatches),
      candidate: summarizeAuditMetrics(candidateMatches),
      ownCommanderDeaths: {
        baselineByOpponent: commanderGroupCounts(pairs, "baseline", (pair) => pair.opponentId),
        candidateByOpponent: commanderGroupCounts(pairs, "candidate", (pair) => pair.opponentId),
        baselineByDuration: commanderGroupCounts(pairs, "baseline", (pair) => pair.duration),
        candidateByDuration: commanderGroupCounts(pairs, "candidate", (pair) => pair.duration),
        baselineBySide: commanderGroupCounts(pairs, "baseline", (pair) => pair.side),
        candidateBySide: commanderGroupCounts(pairs, "candidate", (pair) => pair.side),
        baselineBySeed: commanderGroupCounts(pairs, "baseline", (pair) => pair.seed),
        candidateBySeed: commanderGroupCounts(pairs, "candidate", (pair) => pair.seed)
      },
      clarification: {
        previousCommanderEndingCountDidNotIdentifyWhichCommanderDied: true,
        baselineOwnCommanderDeaths:
          summarizeAuditMetrics(baselineMatches).ownCommanderDeaths,
        candidateOwnCommanderDeaths:
          summarizeAuditMetrics(candidateMatches).ownCommanderDeaths,
        change:
          summarizeAuditMetrics(candidateMatches).ownCommanderDeaths -
          summarizeAuditMetrics(baselineMatches).ownCommanderDeaths
      }
    },
    pairs: pairs.map((pair) => ({
      key: pair.key,
      seed: pair.seed,
      opponentId: pair.opponentId,
      opponentVersion: pair.opponentVersion,
      opponentSourceHash: pair.opponentSourceHash,
      duration: pair.duration,
      side: pair.side,
      engineRevision: pair.engineRevision,
      battleConfigurationHash: pair.battleConfigurationHash,
      baselineMatchId: pair.baselineMatchId,
      candidateMatchId: pair.candidateMatchId,
      baselineScore: pair.baselineScore,
      candidateScore: pair.candidateScore,
      delta: pair.delta
    }))
  };
}
