const V1_IDS = new Set(["defensive", "aggressive", "evasive", "apex"]);

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value, digits = 4) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function sideFor(record, strategyId) {
  if (record.sides?.player === strategyId) return "player";
  if (record.sides?.enemy === strategyId) return "enemy";
  return null;
}

function opponentFor(record, strategyId) {
  const side = sideFor(record, strategyId);
  if (!side) return null;
  return record.sides[side === "player" ? "enemy" : "player"];
}

export function scoreForStrategy(record, strategyId) {
  const side = sideFor(record, strategyId);
  if (!side) return null;
  if (record.outcome === "draw") return 0.5;
  return record.outcome === side ? 1 : 0;
}

function percentile(sorted, probability) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

export function clusterBootstrapMean(values, {
  clusters = null,
  iterations = 2000,
  seed = 7
} = {}) {
  if (!values.length) return { mean: null, low95: null, high95: null };
  const grouped = new Map();
  values.forEach((value, index) => {
    const cluster = clusters?.[index] ?? index;
    if (!grouped.has(cluster)) grouped.set(cluster, []);
    grouped.get(cluster).push(value);
  });
  const groups = [...grouped.values()];
  const samples = [];
  let randomState = seed >>> 0;
  const random = () => {
    randomState = (randomState + 0x6d2b79f5) >>> 0;
    let value = randomState;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const resampled = [];
    for (let index = 0; index < groups.length; index += 1) {
      const selected = Math.floor(random() * groups.length);
      resampled.push(...groups[Math.min(groups.length - 1, selected)]);
    }
    samples.push(mean(resampled));
  }
  samples.sort((first, second) => first - second);
  return {
    mean: round(mean(values)),
    low95: round(percentile(samples, 0.025)),
    high95: round(percentile(samples, 0.975))
  };
}

function damageFor(record, side) {
  const value = record.damage?.[side];
  return Number.isFinite(value) ? value : null;
}

function addValue(target, key, value) {
  if (!Number.isFinite(value)) return;
  target[key] ??= { count: 0, sum: 0 };
  target[key].count += 1;
  target[key].sum += value;
}

export function summarizeStrategyRecords(records, strategyId) {
  const sides = records.map((record) => sideFor(record, strategyId));
  const scores = records.map((record) => scoreForStrategy(record, strategyId));
  const validScores = scores.filter(Number.isFinite);
  const seedClusters = records.map((record) => record.seed);
  const scoreStats = clusterBootstrapMean(validScores, {
    clusters: seedClusters,
    seed: strategyId.length * 97 + records.length
  });
  const wins = validScores.filter((score) => score === 1).length;
  const draws = validScores.filter((score) => score === 0.5).length;
  const losses = validScores.filter((score) => score === 0).length;
  const metrics = {
    survivors: [],
    remainingHp: [],
    damageDealt: [],
    damageTaken: [],
    commandCounts: [],
    rejectedCommands: [],
    decisions: []
  };
  const terminationReasons = {};
  const outcomeBases = {};
  const lossesByType = {};
  const diagnostics = {
    telemetry: 0,
    decisions: 0,
    movement: 0,
    synergy: 0
  };
  records.forEach((record, index) => {
    const side = sides[index];
    const opponent = side === "player" ? "enemy" : "player";
    metrics.survivors.push(record.survivors?.[side]);
    metrics.remainingHp.push(record.remainingHp?.[side]);
    metrics.damageDealt.push(damageFor(record, side));
    metrics.damageTaken.push(damageFor(record, opponent));
    metrics.commandCounts.push(record.commandCounts?.total);
    metrics.rejectedCommands.push(record.rejectedCommands?.[side]);
    metrics.decisions.push(record.decisions?.[side]?.decisions);
    terminationReasons[record.terminationReason] =
      (terminationReasons[record.terminationReason] || 0) + 1;
    outcomeBases[record.outcomeBasis] = (outcomeBases[record.outcomeBasis] || 0) + 1;
    if (record.diagnostics) diagnostics.telemetry += 1;
    if (record.decisionDiagnostics?.enabled) diagnostics.decisions += 1;
    if (record.movementDiagnostics?.enabled) diagnostics.movement += 1;
    if (record.synergyDiagnostics?.enabled) diagnostics.synergy += 1;
    for (const [type, count] of Object.entries(record.lossesByType?.[side] || {})) {
      addValue(lossesByType, type, count);
    }
  });
  const average = Object.fromEntries(Object.entries(metrics).map(([key, values]) => [
    key,
    round(mean(values.filter(Number.isFinite)))
  ]));
  const dealt = average.damageDealt;
  const taken = average.damageTaken;
  const lossSummary = Object.fromEntries(Object.entries(lossesByType).map(([key, value]) => [
    key,
    round(value.sum / value.count)
  ]));
  return {
    strategyId,
    matches: records.length,
    wins,
    draws,
    losses,
    winRate: round(validScores.length ? wins / validScores.length : null),
    drawRate: round(validScores.length ? draws / validScores.length : null),
    lossRate: round(validScores.length ? losses / validScores.length : null),
    scoreRate: scoreStats.mean,
    scoreRate95: {
      low: scoreStats.low95,
      high: scoreStats.high95
    },
    average,
    averageLossesByType: lossSummary,
    damageExchangeRatio:
      Number.isFinite(dealt) && Number.isFinite(taken) && taken > 0
        ? round(dealt / taken)
        : null,
    terminationReasons,
    outcomeBases,
    diagnostics,
    sampleClassification: "exploratory"
  };
}

function grouped(records, strategyId, groupKey) {
  const groups = new Map();
  for (const record of records) {
    const side = sideFor(record, strategyId);
    if (!side) continue;
    const value = groupKey(record, side);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(record);
  }
  return Object.fromEntries(
    [...groups.entries()]
      .sort(([first], [second]) => String(first).localeCompare(String(second)))
      .map(([key, items]) => [key, summarizeStrategyRecords(items, strategyId)])
  );
}

export function summarizeStrategy(records, strategyId) {
  const own = records.filter((record) => sideFor(record, strategyId));
  const overall = summarizeStrategyRecords(own, strategyId);
  return {
    ...overall,
    byOpponent: grouped(own, strategyId, (record) =>
      opponentFor(record, strategyId)
    ),
    byDuration: grouped(own, strategyId, (record) => record.requestedDuration),
    bySide: grouped(own, strategyId, (_, side) => side),
    bySeed: grouped(own, strategyId, (record) => record.seed)
  };
}

function pairKey(record, strategyId) {
  const side = sideFor(record, strategyId);
  return [
    opponentFor(record, strategyId),
    record.seed,
    record.requestedDuration,
    side
  ].join("|");
}

export function compareStrategyVersions(
  baselineRecords,
  candidateRecords,
  strategyId
) {
  const baseline = new Map();
  const candidate = new Map();
  for (const record of baselineRecords) {
    if (!sideFor(record, strategyId)) continue;
    baseline.set(pairKey(record, strategyId), record);
  }
  for (const record of candidateRecords) {
    if (!sideFor(record, strategyId)) continue;
    candidate.set(pairKey(record, strategyId), record);
  }
  const pairs = [];
  for (const [key, baselineRecord] of baseline) {
    const candidateRecord = candidate.get(key);
    if (!candidateRecord) continue;
    const baselineScore = scoreForStrategy(baselineRecord, strategyId);
    const candidateScore = scoreForStrategy(candidateRecord, strategyId);
    pairs.push({
      key,
      seed: baselineRecord.seed,
      duration: baselineRecord.requestedDuration,
      side: sideFor(baselineRecord, strategyId),
      opponent: opponentFor(baselineRecord, strategyId),
      baselineScore,
      candidateScore,
      delta: candidateScore - baselineScore,
      baselineMatchId: baselineRecord.matchId,
      candidateMatchId: candidateRecord.matchId
    });
  }
  const deltas = pairs.map((pair) => pair.delta);
  const stats = clusterBootstrapMean(deltas, {
    clusters: pairs.map((pair) => pair.seed),
    seed: strategyId.length * 131 + pairs.length
  });
  const group = (key) => Object.fromEntries(
    [...new Set(pairs.map(key))]
      .sort()
      .map((value) => {
        const selected = pairs.filter((pair) => key(pair) === value);
        const selectedStats = clusterBootstrapMean(
          selected.map((pair) => pair.delta),
          {
            clusters: selected.map((pair) => pair.seed),
            seed: strategyId.length * 173 + selected.length + String(value).length
          }
        );
        return [value, {
          pairs: selected.length,
          baselineScoreRate: round(mean(selected.map((pair) => pair.baselineScore))),
          candidateScoreRate: round(mean(selected.map((pair) => pair.candidateScore))),
          pairedDelta: selectedStats.mean,
          pairedDelta95: {
            low: selectedStats.low95,
            high: selectedStats.high95
          }
        }];
      })
  );
  const uniqueBaseline = new Set(pairs.map((pair) => pair.baselineMatchId)).size;
  const uniqueCandidate = new Set(pairs.map((pair) => pair.candidateMatchId)).size;
  let classification = "inconclusive";
  if (stats.low95 != null && stats.low95 > 0) classification = "improved";
  else if (stats.high95 != null && stats.high95 < 0) classification = "regressed";
  return {
    strategyId,
    baselinePairs: uniqueBaseline,
    candidatePairs: uniqueCandidate,
    matchedPairs: pairs.length,
    missingBaseline: candidate.size - pairs.length,
    missingCandidate: baseline.size - pairs.length,
    baselineScoreRate: round(mean(pairs.map((pair) => pair.baselineScore))),
    candidateScoreRate: round(mean(pairs.map((pair) => pair.candidateScore))),
    pairedDelta: stats.mean,
    pairedDelta95: {
      low: stats.low95,
      high: stats.high95
    },
    classification,
    byOpponent: group((pair) => pair.opponent),
    byDuration: group((pair) => pair.duration),
    bySide: group((pair) => pair.side),
    bySeed: group((pair) => pair.seed),
    pairs
  };
}

export function buildScreeningAnalysis(rawResults, { v2Ids } = {}) {
  const records = rawResults.matches || [];
  const candidateIds = v2Ids || [...new Set(records.flatMap((record) =>
    [record.sides?.player, record.sides?.enemy].filter((id) =>
      id && !V1_IDS.has(id)
    )
  ))];
  const strategies = Object.fromEntries(candidateIds.sort().map((strategyId) => [
    strategyId,
    summarizeStrategy(records, strategyId)
  ]));
  const sameArchetype = {};
  for (const strategyId of candidateIds) {
    const baseId = strategyId === "advanced" ? "apex" : strategyId.replace(/-v2$/, "");
    if (!V1_IDS.has(baseId)) continue;
    const selected = records.filter((record) =>
      sideFor(record, strategyId) && opponentFor(record, strategyId) === baseId
    );
    if (selected.length) {
      sameArchetype[strategyId] = summarizeStrategyRecords(selected, strategyId);
    }
  }
  return {
    version: "snowfield-v0.6.0-m7-screening-v1",
    generatedAt: new Date().toISOString(),
    matches: records.length,
    strategies,
    sameArchetype,
    note: "Screening results are exploratory; two seeds are not sufficient for a formal strategy ranking."
  };
}

export function screeningCsvRows(analysis) {
  const rows = [[
    "strategyId",
    "opponent",
    "matches",
    "wins",
    "draws",
    "losses",
    "winRate",
    "scoreRate",
    "scoreLow95",
    "scoreHigh95",
    "damageExchangeRatio",
    "timeoutRate"
  ]];
  for (const strategy of Object.values(analysis.strategies)) {
    for (const [opponent, summary] of Object.entries(strategy.byOpponent)) {
      rows.push([
        strategy.strategyId,
        opponent,
        summary.matches,
        summary.wins,
        summary.draws,
        summary.losses,
        summary.winRate,
        summary.scoreRate,
        summary.scoreRate95.low,
        summary.scoreRate95.high,
        summary.damageExchangeRatio,
        summary.terminationReasons.time_limit == null
          ? 0
          : round(summary.terminationReasons.time_limit / summary.matches)
      ]);
    }
  }
  return rows;
}

export function csvText(rows) {
  return `${rows.map((row) => row.map((value) => {
    const text = value == null ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(",")).join("\n")}\n`;
}
