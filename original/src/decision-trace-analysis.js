import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const EFFECT_WINDOWS = [1, 3, 5];
const FAILED_STATES = new Set(["failed", "target_invalid"]);

function ratio(numerator, denominator) {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : null;
}

function phaseAt(simTime, duration) {
  if (!(duration > 0)) return "unknown";
  if (simTime <= duration / 3) return "opening";
  if (simTime <= (duration * 2) / 3) return "middle";
  return "late";
}

function targetKey(target) {
  return target ? JSON.stringify(target) : null;
}

function emptyCommandCounts() {
  return {
    generated: 0,
    accepted: 0,
    rejected: 0,
    executing: 0,
    completed: 0,
    overwritten: 0,
    cancelled: 0,
    failed: 0,
    activeAtBattleEnd: 0,
    unknown: 0
  };
}

function countBy(rows, selector) {
  const counts = {};
  for (const row of rows) {
    const key = selector(row);
    if (key == null) continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function addEffect(effects, changeType, window, before, after, side) {
  if (!after) return;
  const ownAfter = after[side];
  const enemySide = side === "player" ? "enemy" : "player";
  const enemyAfter = after[enemySide];
  const ownBefore = before[side];
  const enemyBefore = before[enemySide];
  if (!ownAfter || !enemyAfter || !ownBefore || !enemyBefore) return;
  const entry = effects[changeType] ||= Object.fromEntries(
    EFFECT_WINDOWS.map((seconds) => [seconds, {
      samples: 0,
      ownHpLoss: 0,
      enemyHpLoss: 0,
      ownUnitLoss: 0,
      enemyUnitLoss: 0
    }]));
  const bucket = entry[window];
  bucket.samples += 1;
  bucket.ownHpLoss += Math.max(0, ownBefore.hp - ownAfter.hp);
  bucket.enemyHpLoss += Math.max(0, enemyBefore.hp - enemyAfter.hp);
  bucket.ownUnitLoss += Math.max(0, ownBefore.alive - ownAfter.alive);
  bucket.enemyUnitLoss += Math.max(0, enemyBefore.alive - enemyAfter.alive);
}

function finalizeEffects(effects) {
  return Object.fromEntries(Object.entries(effects).map(([changeType, windows]) => [
    changeType,
    Object.fromEntries(Object.entries(windows).map(([window, bucket]) => [
      window,
      {
        samples: bucket.samples,
        averageOwnHpLoss: bucket.samples
          ? Number((bucket.ownHpLoss / bucket.samples).toFixed(3))
          : null,
        averageEnemyHpLoss: bucket.samples
          ? Number((bucket.enemyHpLoss / bucket.samples).toFixed(3))
          : null,
        averageOwnUnitLoss: bucket.samples
          ? Number((bucket.ownUnitLoss / bucket.samples).toFixed(3))
          : null,
        averageEnemyUnitLoss: bucket.samples
          ? Number((bucket.enemyUnitLoss / bucket.samples).toFixed(3))
          : null
      }
    ]))
  ]));
}

function analyzeMatch(trace, events) {
  const decisions = trace.decisions || [];
  const commands = Object.values(trace.commands || {});
  const duration = Number(trace.finalResult?.duration || 0);
  const commandByType = {};
  const effects = {};
  let targetSwitches = 0;
  let repeatedTargetDecisions = 0;
  let previousTarget = null;
  let targetRunStart = null;
  const targetHoldDurations = [];

  for (const decision of decisions) {
    const currentTarget = targetKey(decision.target);
    if (currentTarget) {
      if (previousTarget && currentTarget !== previousTarget) {
        targetSwitches += 1;
        if (targetRunStart != null) {
          targetHoldDurations.push(Math.max(0, decision.simTime - targetRunStart));
        }
        targetRunStart = decision.simTime;
      } else if (currentTarget === previousTarget) {
        if (decision.commands.length > 0) repeatedTargetDecisions += 1;
      } else {
        targetRunStart = decision.simTime;
      }
      previousTarget = currentTarget;
    }
    for (const snapshot of decision.afterSnapshots || []) {
      addEffect(
        effects,
        decision.changeType,
        snapshot.afterSeconds,
        decision.before,
        snapshot.state,
        decision.side
      );
    }
  }
  if (targetRunStart != null && decisions.length > 0) {
    targetHoldDurations.push(Math.max(
      0,
      decisions.at(-1).simTime - targetRunStart
    ));
  }

  for (const command of commands) {
    const entry = commandByType[command.type] ||= emptyCommandCounts();
    entry.generated += 1;
    if (command.status === "rejected") entry.rejected += 1;
    else entry.accepted += 1;
    if (command.history.some((item) => item.status === "executing")) {
      entry.executing += 1;
    }
    if (command.status === "completed") entry.completed += 1;
    if (command.status === "overwritten") entry.overwritten += 1;
    if (command.status === "cancelled") entry.cancelled += 1;
    if (FAILED_STATES.has(command.status)) entry.failed += 1;
    if (command.status === "active_at_battle_end") {
      entry.activeAtBattleEnd += 1;
    }
    if (![
      "rejected",
      "completed",
      "overwritten",
      "cancelled",
      "failed",
      "target_invalid",
      "active_at_battle_end"
    ].includes(command.status)) {
      entry.unknown += 1;
    }
  }

  const generated = commands.length;
  const rejected = commands.filter((command) => command.status === "rejected").length;
  const accepted = generated - rejected;
  const executed = commands.filter((command) =>
    command.history.some((entry) => entry.status === "executing")
  ).length;
  const targetReached = commands.filter((command) =>
    command.history.some((entry) => entry.reason === "target_reached")
  ).length;
  return {
    matchId: trace.matchId,
    agentId: trace.agentId,
    durationSeconds: duration,
    decisionCount: decisions.length,
    decisionsPerSecond: ratio(decisions.length, duration),
    decisionsByPhase: countBy(decisions, (decision) =>
      phaseAt(decision.simTime, duration)
    ),
    noCommandDecisions: decisions.filter((decision) =>
      decision.commands.length === 0
    ).length,
    continuedDecisions: decisions.filter((decision) =>
      decision.changeType === "continued"
    ).length,
    adjustedDecisions: decisions.filter((decision) =>
      decision.changeType === "adjusted"
    ).length,
    newDecisions: decisions.filter((decision) =>
      decision.changeType === "new"
    ).length,
    targetSwitches,
    repeatedTargetDecisions,
    averageTargetHoldSeconds: targetHoldDurations.length
      ? Number((
          targetHoldDurations.reduce((sum, value) => sum + value, 0) /
          targetHoldDurations.length
        ).toFixed(3))
      : null,
    tacticalStateChanges: decisions.filter((decision) =>
      decision.stateChanged
    ).length,
    commandCount: generated,
    acceptedCommandCount: accepted,
    rejectedCommandCount: rejected,
    executedCommandCount: executed,
    overwrittenCommandCount: commands.filter((command) =>
      command.status === "overwritten"
    ).length,
    cancelledCommandCount: commands.filter((command) =>
      command.status === "cancelled"
    ).length,
    failedCommandCount: commands.filter((command) =>
      FAILED_STATES.has(command.status)
    ).length,
    activeAtBattleEndCommandCount: commands.filter((command) =>
      command.status === "active_at_battle_end"
    ).length,
    unknownCommandCount: Object.values(commandByType).reduce(
      (sum, entry) => sum + entry.unknown,
      0
    ),
    targetReachedCommandCount: targetReached,
    commandAcceptanceRate: ratio(accepted, generated),
    commandExecutionRate: ratio(executed, accepted),
    commandByType,
    completedCommandCount: commands.filter((command) =>
      command.status === "completed"
    ).length,
    eventCount: events.length,
    integrity: trace.integrity,
    decisionEffectsByWindow: finalizeEffects(effects)
  };
}

function aggregateCommandTypes(matches) {
  const aggregate = {};
  for (const match of matches) {
    for (const [type, counts] of Object.entries(match.commandByType)) {
      const target = aggregate[type] ||= emptyCommandCounts();
      for (const [key, value] of Object.entries(counts)) target[key] += value;
    }
  }
  return aggregate;
}

function aggregateEffects(matches) {
  const accumulated = {};
  for (const match of matches) {
    for (const [changeType, windows] of Object.entries(
      match.decisionEffectsByWindow
    )) {
      const target = accumulated[changeType] ||= {};
      for (const [window, values] of Object.entries(windows)) {
        const bucket = target[window] ||= {
          samples: 0,
          ownHpLoss: 0,
          enemyHpLoss: 0,
          ownUnitLoss: 0,
          enemyUnitLoss: 0
        };
        bucket.samples += values.samples;
        bucket.ownHpLoss += values.averageOwnHpLoss * values.samples || 0;
        bucket.enemyHpLoss += values.averageEnemyHpLoss * values.samples || 0;
        bucket.ownUnitLoss += values.averageOwnUnitLoss * values.samples || 0;
        bucket.enemyUnitLoss += values.averageEnemyUnitLoss * values.samples || 0;
      }
    }
  }
  return finalizeEffects(accumulated);
}

export async function readAdaptiveTraceArtifacts(directory) {
  const traceDirectory = join(directory, "decision-traces");
  const files = (await readdir(traceDirectory))
    .filter((file) => file.endsWith(".decisions.json"))
    .sort();
  const records = [];
  for (const file of files) {
    const trace = JSON.parse(await readFile(join(traceDirectory, file), "utf8"));
    const eventLines = (await readFile(
      join(traceDirectory, `${trace.matchId}.decision-events.jsonl`),
      "utf8"
    )).split(/\r?\n/).filter(Boolean);
    records.push({
      trace,
      events: eventLines.map((line) => JSON.parse(line))
    });
  }
  return records;
}

export function buildAdaptiveTraceAnalysis(records, generatedAt = new Date().toISOString()) {
  const matches = records.map(({ trace, events }) =>
    analyzeMatch(trace, events)
  );
  const decisions = records.flatMap(({ trace }) => trace.decisions || []);
  const commands = records.flatMap(({ trace }) =>
    Object.values(trace.commands || {})
  );
  const events = records.flatMap((record) => record.events);
  const duration = matches.reduce(
    (sum, match) => sum + match.durationSeconds,
    0
  );
  return {
    version: "snowfield-adaptive-trace-analysis-v2",
    generatedAt,
    matchCount: matches.length,
    decisionCount: decisions.length,
    commandCount: commands.length,
    eventCount: events.length,
    durationSeconds: Number(duration.toFixed(3)),
    decisionsPerSecond: ratio(decisions.length, duration),
    decisionsByTacticalState: countBy(decisions, (decision) =>
      decision.tacticalState
    ),
    decisionsByChangeType: countBy(decisions, (decision) =>
      decision.changeType
    ),
    decisionsByReason: Object.fromEntries([
      ...new Set(decisions.flatMap((decision) =>
        (decision.reasons || []).map((reason) => reason.code)
      ))
    ].sort().map((code) => [
      code,
      decisions.filter((decision) =>
        (decision.reasons || []).some((reason) => reason.code === code)
      ).length
    ])),
    eventsByType: countBy(events, (event) => event.eventType),
    commandByType: aggregateCommandTypes(matches),
    decisionEffects: aggregateEffects(matches),
    quality: {
      tracedMatches: matches.length,
      validMatches: matches.filter((match) => match.integrity?.ok).length,
      matchesWithUnknownCommandState: matches.filter((match) =>
        match.unknownCommandCount > 0
      ).length,
      incompleteCommandLifecycleMatches: matches.filter((match) =>
        match.unknownCommandCount > 0
      ).length
    },
    matches,
    methodology: {
      commandAcceptanceRate: "accepted / generated validated command requests",
      commandExecutionRate: "commands observed entering executing / accepted commands",
      targetSwitch: "a decision target changed from the previous non-null decision target",
      decisionEffects: "observed post-decision changes over 1/3/5 simulated seconds; not causal attribution"
    },
    caveat: "Post-decision changes are observed temporal associations, not causal attribution."
  };
}

export async function analyzeAdaptiveTraceDirectory(directory) {
  const records = await readAdaptiveTraceArtifacts(directory);
  return {
    summary: buildAdaptiveTraceAnalysis(records),
    decisionRows: records.flatMap(({ trace }) =>
      (trace.decisions || []).map((decision) => ({
        matchId: trace.matchId,
        agentId: trace.agentId,
        decisionId: decision.decisionId,
        decisionNumber: decision.decisionNumber,
        simTime: decision.simTime,
        simStep: decision.simStep,
        phase: phaseAt(
          decision.simTime,
          trace.finalResult?.duration || 0
        ),
        tacticalState: decision.tacticalState,
        previousTacticalState: decision.previousTacticalState,
        stateChanged: Boolean(decision.stateChanged),
        changeType: decision.changeType,
        reasons: (decision.reasons || []).map((reason) => reason.code).join("|"),
        target: JSON.stringify(decision.target || null),
        commandCount: decision.commands.length,
        generated: decision.finalSummary?.generated ?? null,
        accepted: decision.finalSummary?.accepted ?? null,
        rejected: decision.finalSummary?.rejected ?? null,
        executed: decision.finalSummary?.executed ?? null,
        overwritten: decision.finalSummary?.overwritten ?? null,
        activeAtBattleEnd: decision.finalSummary?.activeAtBattleEnd ?? null,
        observedDamage: decision.finalSummary?.observedDamage ?? null
      }))
    ),
    commandRows: records.flatMap(({ trace }) =>
      Object.values(trace.commands || {}).map((command) => ({
        matchId: trace.matchId,
        agentId: trace.agentId,
        decisionId: command.decisionId,
        commandId: command.commandId,
        type: command.type,
        action: command.action,
        squadId: command.squadId,
        unitCount: command.unitIds.length,
        target: JSON.stringify(command.target),
        status: command.status,
        observedDamage: command.observedDamage,
        observedLosses: command.observedLosses,
        transitionCount: command.history.length
      }))
    )
  };
}
