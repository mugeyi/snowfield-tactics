import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { buildBalancedRoster, runBattle } from "./headless-sim.js";

export function benchmarkAgentBattle(totalUnits, steps = 120) {
  const roster = buildBalancedRoster(totalUnits / 2);
  const started = performance.now();
  const result = runBattle({
    seed: 7000 + totalUnits,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: BUILT_IN_STRATEGIES.defensive,
      enemy: BUILT_IN_STRATEGIES.aggressive
    },
    agentMetadata: {
      player: {
        agentId: "defensive",
        name: "Defensive",
        version: "1.0.0",
        strategy: "defensive",
        status: "experiment",
        bound: true
      },
      enemy: {
        agentId: "aggressive",
        name: "Aggressive",
        version: "1.0.0",
        strategy: "aggressive",
        status: "experiment",
        bound: true
      }
    },
    cpu: false,
    maxDuration: steps / 30
  });
  const durationMs = performance.now() - started;
  return {
    totalUnits,
    steps,
    durationMs: Number(durationMs.toFixed(1)),
    millisecondsPerStep: Number((durationMs / steps).toFixed(3)),
    decisions: {
      player: result.agents.player.decisions,
      enemy: result.agents.enemy.decisions
    },
    rejectedCommands: {
      player: result.agents.player.rejectedCommands,
      enemy: result.agents.enemy.rejectedCommands
    },
    survivors: result.survivors,
    losses: result.losses
  };
}
