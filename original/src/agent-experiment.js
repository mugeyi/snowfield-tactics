import { runBattle } from "./headless-sim.js";
import { AGENT_DEFAULTS } from "../agents/protocol/config.js";

export const DEFAULT_EXPERIMENT_ROSTER = {
  spear: 100,
  sword: 50,
  archer: 50,
  lancer: 20,
  horsearcher: 0
};

function strategyMetadata(strategy, fallbackId) {
  return {
    agentId: fallbackId,
    name: strategy.meta?.name || fallbackId,
    version: strategy.meta?.version || "1.0.0",
    strategy: strategy.meta?.id || fallbackId,
    status: "experiment",
    bound: true,
    protocolVersion: Number(strategy.meta?.protocolVersion || 1),
    config: strategy.meta?.config || null
  };
}

function perspective(result, side) {
  const other = side === "player" ? "enemy" : "player";
  const agentId = result.agents[side]?.agentId;
  const squadState = result.squadSummary?.[side]?.[agentId];
  const unitOrderCount = result.commandLog.filter((command) =>
    command.side === side &&
    (command.type === "unit_order" || command.type === "squad_order")
  ).length;
  const squadCommandCount = result.commandLog.filter((command) =>
    command.side === side &&
    ["squad_create", "squad_update", "squad_delete", "squad_order"]
      .includes(command.type)
  ).length;
  const movementCommandCount = result.commandLog.filter((command) =>
    command.side === side &&
    ["move", "advance", "attackMove", "retreat", "regroup", "flank"]
      .includes(command.action)
  ).length;
  const invalidMovementOrders = (result.rejectedCommandLog || []).filter((rejection) =>
    rejection.side === side &&
    ["UNIT_DEAD", "STALE_SQUAD", "EMPTY_SQUAD", "UNIT_MANUAL_CONTROLLED"]
      .includes(rejection.code)
  ).length;
  return {
    duration: result.duration,
    winner: result.outcome,
    survived: result.survivors[side],
    lost: result.losses[side],
    enemySurvived: result.survivors[other],
    enemyLost: result.losses[other],
    lossesByType: result.lossesByType[side],
    ammoUsed: result.ammoUsed[side],
    chargeAttempts: result.charge.attempts[side],
    chargeImpacts: result.charge.effectiveImpacts[side],
    formationQuality: result.formationQuality.average[side],
    decisions: result.agents[side]?.decisions || 0,
    rejectedCommands: result.agents[side]?.rejectedCommands || 0,
    squadCount: squadState?.count || 0,
    squadMembers: squadState?.memberCount || 0,
    unitOrderCommands: unitOrderCount,
    squadCommands: squadCommandCount,
    movementCommands: movementCommandCount,
    invalidMovementOrders
  };
}

function runOne({
  seed,
  agentA,
  agentB,
  roster,
  maxDuration,
  swap,
  decisionIntervalMs,
  collectDiagnostics
}) {
  const strategies = swap
    ? { player: agentB.module, enemy: agentA.module }
    : { player: agentA.module, enemy: agentB.module };
  const agentMetadata = swap
    ? {
        player: strategyMetadata(agentB.module, agentB.id),
        enemy: strategyMetadata(agentA.module, agentA.id)
      }
    : {
        player: strategyMetadata(agentA.module, agentA.id),
        enemy: strategyMetadata(agentB.module, agentB.id)
      };
  const result = runBattle({
    seed,
    playerRoster: roster,
    enemyRoster: roster,
    playerFormation: "line",
    enemyFormation: "line",
    cpu: false,
    strategies,
    agentMetadata,
    decisionIntervalMs,
    maxDuration,
    collectDiagnostics
  });
  let winner = "draw";
  if (result.outcome === "player") winner = swap ? agentB.id : agentA.id;
  if (result.outcome === "enemy") winner = swap ? agentA.id : agentB.id;
  return {
    seed,
    swapped: swap,
    sides: swap
      ? { player: agentB.id, enemy: agentA.id }
      : { player: agentA.id, enemy: agentB.id },
    winner,
    duration: result.duration,
    result,
    perspectiveA: perspective(result, swap ? "enemy" : "player"),
    perspectiveB: perspective(result, swap ? "player" : "enemy")
  };
}

function aggregateSide(matches, key) {
  const values = matches.map((match) => match[key]);
  const average = (read) => values.length
    ? values.reduce((sum, value) => sum + read(value), 0) / values.length
    : 0;
  const rounds = (value) => Number(value.toFixed(2));
  const lossesByType = {};
  for (const type of ["spear", "sword", "archer", "lancer", "horsearcher"]) {
    lossesByType[type] = rounds(average((value) => value.lossesByType[type] || 0));
  }
  return {
    matches: values.length,
    wins: values.filter((value) => value.winner === key).length,
    averageSurvived: rounds(average((value) => value.survived)),
    averageLost: rounds(average((value) => value.lost)),
    averageEnemyLost: rounds(average((value) => value.enemyLost)),
    averageLossesByType: lossesByType,
    averageAmmoUsed: rounds(average((value) => value.ammoUsed)),
    averageChargeAttempts: rounds(average((value) => value.chargeAttempts)),
    averageChargeImpacts: rounds(average((value) => value.chargeImpacts)),
    averageFormationQuality: rounds(average((value) => value.formationQuality)),
    averageDecisions: rounds(average((value) => value.decisions)),
    rejectedCommands: values.reduce((sum, value) => sum + value.rejectedCommands, 0),
    averageDuration: rounds(average((value) => value.duration)),
    averageSquads: rounds(average((value) => value.squadCount)),
    averageSquadMembers: rounds(average((value) => value.squadMembers)),
    unitOrderCommands: values.reduce(
      (sum, value) => sum + value.unitOrderCommands,
      0
    ),
    squadCommands: values.reduce(
      (sum, value) => sum + value.squadCommands,
      0
    ),
    movementCommands: values.reduce(
      (sum, value) => sum + value.movementCommands,
      0
    ),
    invalidMovementOrders: values.reduce(
      (sum, value) => sum + value.invalidMovementOrders,
      0
    )
  };
}

export function runAgentExperiment({
  agentA,
  agentB,
  seeds,
  roster = DEFAULT_EXPERIMENT_ROSTER,
  maxDuration = 110,
  decisionIntervalMs = AGENT_DEFAULTS.decisionIntervalMs,
  protocolVersion = 1,
  collectDiagnostics = false
}) {
  if (!agentA?.module?.decide || !agentB?.module?.decide) {
    throw new Error("agentA and agentB must expose a decide(snapshot) function");
  }
  if (!Array.isArray(seeds) || seeds.length === 0) {
    throw new Error("seeds must be a non-empty array");
  }
  const matches = [];
  for (const seed of seeds) {
    for (const swap of [false, true]) {
      matches.push(runOne({
        seed,
        agentA,
        agentB,
        roster,
        maxDuration,
        swap,
        decisionIntervalMs,
        collectDiagnostics
      }));
    }
  }
  const winsA = matches.filter((match) => match.winner === agentA.id).length;
  const winsB = matches.filter((match) => match.winner === agentB.id).length;
  const draws = matches.length - winsA - winsB;
  const summaryA = aggregateSide(matches, "perspectiveA");
  const summaryB = aggregateSide(matches, "perspectiveB");
  summaryA.wins = winsA;
  summaryB.wins = winsB;
  return {
    protocolVersion,
    generatedAt: new Date().toISOString(),
    roster: { ...roster },
    seeds: [...seeds],
    matches: matches.length,
    decisionIntervalMs,
    records: matches.map((match) => ({
      seed: match.seed,
      swapped: match.swapped,
      sides: match.sides,
      winner: match.winner,
      duration: match.duration,
      terminationReason: match.result.terminationReason,
      outcomeBasis: match.result.outcomeBasis,
      survivors: match.result.survivors,
      remainingHp: {
        player: Number(match.result.finalUnits
          .filter((unit) => unit.side === "player" && !unit.dead)
          .reduce((sum, unit) => sum + unit.hp, 0)
          .toFixed(1)),
        enemy: Number(match.result.finalUnits
          .filter((unit) => unit.side === "enemy" && !unit.dead)
          .reduce((sum, unit) => sum + unit.hp, 0)
          .toFixed(1))
      },
      losses: match.result.losses,
      lossesByType: match.result.lossesByType,
      ammoUsed: match.result.ammoUsed,
      charge: match.result.charge,
      formationQuality: match.result.formationQuality,
      decisions: {
        player: match.result.agents.player?.decisions || 0,
        enemy: match.result.agents.enemy?.decisions || 0
      },
      rejectedCommands: {
        player: match.result.agents.player?.rejectedCommands || 0,
        enemy: match.result.agents.enemy?.rejectedCommands || 0
      },
      commandCount: match.result.commandLog.length,
      unitOrderCommands: {
        player: match.result.commandLog.filter((command) =>
          command.side === "player" &&
          ["unit_order", "squad_order"].includes(command.type)
        ).length,
        enemy: match.result.commandLog.filter((command) =>
          command.side === "enemy" &&
          ["unit_order", "squad_order"].includes(command.type)
        ).length
      },
      squadCommands: {
        player: match.result.commandLog.filter((command) =>
          command.side === "player" &&
          ["squad_create", "squad_update", "squad_delete", "squad_order"]
            .includes(command.type)
        ).length,
        enemy: match.result.commandLog.filter((command) =>
          command.side === "enemy" &&
          ["squad_create", "squad_update", "squad_delete", "squad_order"]
            .includes(command.type)
        ).length
      },
      squadCounts: {
        player: Object.values(match.result.squadSummary?.player || {})
          .reduce((sum, state) => sum + (state.count || 0), 0),
        enemy: Object.values(match.result.squadSummary?.enemy || {})
          .reduce((sum, state) => sum + (state.count || 0), 0)
      },
      squadMembers: {
        player: Object.values(match.result.squadSummary?.player || {})
          .reduce((sum, state) => sum + (state.memberCount || 0), 0),
        enemy: Object.values(match.result.squadSummary?.enemy || {})
          .reduce((sum, state) => sum + (state.memberCount || 0), 0)
      },
      movementCommandCount: match.result.commandLog.filter((command) =>
        ["move", "advance", "attackMove", "retreat", "regroup", "flank"]
          .includes(command.action)
      ).length,
      squadMembershipChanges: match.result.commandLog.filter((command) =>
        ["squad_create", "squad_update", "squad_delete"].includes(command.type)
      ).length,
      invalidMovementOrders: (match.result.rejectedCommandLog || []).filter((rejection) =>
        ["UNIT_DEAD", "STALE_SQUAD", "EMPTY_SQUAD", "UNIT_MANUAL_CONTROLLED"]
          .includes(rejection.code)
      ).length,
      squadSummary: match.result.squadSummary,
      rejectedCommandDetails: match.result.rejectedCommandLog,
      diagnostics: match.result.diagnostics || null
    })),
    agents: {
      A: {
        id: agentA.id,
        ...strategyMetadata(agentA.module, agentA.id),
        summary: summaryA
      },
      B: {
        id: agentB.id,
        ...strategyMetadata(agentB.module, agentB.id),
        summary: summaryB
      }
    },
    outcomes: {
      agentAWins: winsA,
      agentBWins: winsB,
      draws,
      winRateA: Number((winsA / matches.length).toFixed(4)),
      winRateB: Number((winsB / matches.length).toFixed(4))
    }
  };
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text)
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

export function experimentToCsv(experiment) {
  const headers = [
    "seed",
    "swapped",
    "playerAgent",
    "enemyAgent",
    "winner",
    "duration",
    "playerSurvivors",
    "enemySurvivors",
    "playerLosses",
    "enemyLosses",
    "playerAmmo",
    "enemyAmmo",
    "playerChargeAttempts",
    "enemyChargeAttempts",
    "playerChargeImpacts",
    "enemyChargeImpacts",
    "playerFormation",
    "enemyFormation",
    "playerDecisions",
    "enemyDecisions",
    "terminationReason",
    "outcomeBasis",
    "playerDamage",
    "enemyDamage",
    "playerArrowHitRate",
    "enemyArrowHitRate",
    "playerInvalidMovementRatio",
    "enemyInvalidMovementRatio",
    "commandCount",
    "playerUnitOrderCommands",
    "enemyUnitOrderCommands",
    "playerSquadCommands",
    "enemySquadCommands",
    "playerSquads",
    "enemySquads",
    "playerSquadMembers",
    "enemySquadMembers",
    "movementCommands",
    "squadMembershipChanges",
    "invalidMovementOrders"
  ];
  const rows = experiment.records.map((record) => [
    record.seed,
    record.swapped,
    record.sides.player,
    record.sides.enemy,
    record.winner,
    record.duration,
    record.survivors.player,
    record.survivors.enemy,
    record.losses.player,
    record.losses.enemy,
    record.ammoUsed.player,
    record.ammoUsed.enemy,
    record.charge.attempts.player,
    record.charge.attempts.enemy,
    record.charge.effectiveImpacts.player,
    record.charge.effectiveImpacts.enemy,
    record.formationQuality.average.player,
    record.formationQuality.average.enemy,
    record.decisions.player,
    record.decisions.enemy,
    record.terminationReason,
    record.outcomeBasis,
    record.diagnostics?.summary?.totalDamage?.player || 0,
    record.diagnostics?.summary?.totalDamage?.enemy || 0,
    record.diagnostics?.ranged?.player?.archer?.hitRate || 0,
    record.diagnostics?.ranged?.enemy?.archer?.hitRate || 0,
    record.diagnostics?.movement?.player?.total?.invalidRatio || 0,
    record.diagnostics?.movement?.enemy?.total?.invalidRatio || 0,
    record.commandCount,
    record.unitOrderCommands.player,
    record.unitOrderCommands.enemy,
    record.squadCommands.player,
    record.squadCommands.enemy,
    record.squadCounts.player,
    record.squadCounts.enemy,
    record.squadMembers.player,
    record.squadMembers.enemy,
    record.movementCommandCount,
    record.squadMembershipChanges,
    record.invalidMovementOrders
  ]);
  return [
    headers.join(","),
    ...rows.map((row) => row.map(escapeCsv).join(","))
  ].join("\n") + "\n";
}
