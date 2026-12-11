import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBalancedRoster,
  runBattle,
  runBattleAsync
} from "../src/headless-sim.js";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";

function metadata(agentId, protocolVersion) {
  return {
    agentId,
    name: agentId,
    version: "1.0.0",
    protocolVersion
  };
}

test("headless V2 executes persistent squads, unit ordering and dynamic splitting", () => {
  const roster = buildBalancedRoster(100);
  const result = runBattle({
    seed: 411,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: BUILT_IN_STRATEGIES.advanced,
      enemy: BUILT_IN_STRATEGIES.defensive
    },
    agentMetadata: {
      player: metadata("advanced-player", 2),
      enemy: metadata("defensive-enemy", 1)
    },
    cpu: false,
    maxDuration: 12,
    decisionIntervalMs: 1200
  });

  assert.equal(result.agents.player.rejectedCommands, 0);
  assert.equal(result.rejectedCommandLog.length, 0);
  assert.ok(result.squadSummary.player["advanced-player"].count >= 5);
  assert.ok(result.squadCommandCount >= 5);
  assert.ok(result.unitOrderCommandCount > 0);
  assert.ok(result.commandLog.some((command) =>
    command.type === "squad_order" &&
    command.side === "player" &&
    command.unitIds.length > 0
  ));
  assert.ok(result.commandLog.some((command) =>
    command.type === "squad_create" &&
    command.squadId === "lancer-left"
  ));
  assert.ok(result.finalUnits.some((unit) =>
    unit.side === "player" &&
    unit.currentOrder?.source === "agent" &&
    unit.currentOrder?.agentId === "advanced-player"
  ));
  const deadIds = new Set(
    result.finalUnits.filter((unit) => unit.dead).map((unit) => unit.id)
  );
  for (const squad of result.squadSummary.player["advanced-player"].squads) {
    assert.equal(
      squad.unitIds.some((unitId) => deadIds.has(unitId)),
      false,
      `dead unit remained in ${squad.squadId}`
    );
  }
});

test("two headless V2 Agents run squad systems concurrently on both sides", () => {
  const roster = buildBalancedRoster(60);
  const result = runBattle({
    seed: 412,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: BUILT_IN_STRATEGIES.advanced,
      enemy: BUILT_IN_STRATEGIES.advanced
    },
    agentMetadata: {
      player: metadata("advanced-player", 2),
      enemy: metadata("advanced-enemy", 2)
    },
    cpu: false,
    maxDuration: 8,
    decisionIntervalMs: 1200
  });
  assert.equal(result.agents.player.rejectedCommands, 0);
  assert.equal(result.agents.enemy.rejectedCommands, 0);
  assert.ok(result.squadSummary.player["advanced-player"].count >= 5);
  assert.ok(result.squadSummary.enemy["advanced-enemy"].count >= 5);
  assert.ok(result.commandLog.some((command) => command.side === "player"));
  assert.ok(result.commandLog.some((command) => command.side === "enemy"));
});

test("headless V2 direct unit movement and formation are applied to the same units", () => {
  const directStrategy = {
    meta: {
      id: "direct-v2",
      name: "Direct V2",
      version: "1.0.0",
      protocolVersion: 2
    },
    decide(snapshot, context) {
      if (context.decisionNumber > 1) return { commands: [], memory: context.memory };
      const spearIds = snapshot.units
        .filter((unit) => unit.side === "player" && unit.type === "spear")
        .slice(0, 3)
        .map((unit) => unit.id);
      return {
        commands: [
          {
            clientOrderId: "direct-move",
            type: "unit_order",
            unitIds: [spearIds[0]],
            action: "move",
            target: { x: 42, z: 0 }
          },
          {
            clientOrderId: "direct-wedge",
            type: "unit_formation",
            unitIds: spearIds,
            formation: "wedge"
          }
        ],
        memory: { ...context.memory, moved: true }
      };
    }
  };
  const roster = { spear: 3, sword: 2, archer: 2, lancer: 1, horsearcher: 1 };
  const result = runBattle({
    seed: 413,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: directStrategy,
      enemy: BUILT_IN_STRATEGIES.defensive
    },
    agentMetadata: {
      player: metadata("direct-player", 2),
      enemy: metadata("defensive-enemy", 1)
    },
    cpu: false,
    maxDuration: 8,
    decisionIntervalMs: 1200
  });
  const moved = result.finalUnits.find((unit) =>
    !unit.dead &&
    unit.side === "player" &&
    unit.currentOrder?.action === "move" &&
    unit.currentOrder?.agentId === "direct-player"
  );
  assert.ok(moved);
  assert.ok(moved.x > 8, `unit should move toward x=42, received x=${moved.x}`);
  const wedged = result.finalUnits.filter((unit) =>
    unit.side === "player" && unit.type === "spear"
  );
  assert.ok(wedged.every((unit) => unit.formation === "wedge"));
});

test("headless V2 executes commander movement in mixed batches and traces completion", () => {
  const mixedCommanderStrategy = {
    meta: {
      id: "mixed-commander-v2",
      name: "Mixed Commander V2",
      version: "1.0.0",
      protocolVersion: 2
    },
    decide(snapshot, context) {
      if (context.decisionNumber > 1) return { commands: [], memory: context.memory };
      const ownUnits = snapshot.units
        .filter((unit) => unit.side === "player" && !unit.dead);
      const spear = ownUnits.find((unit) => unit.type === "spear");
      const sword = ownUnits.find((unit) => unit.type === "sword");
      return {
        commands: [
          {
            clientOrderId: "m8-commander-move",
            type: "commander_order",
            action: "move",
            target: { x: 4, z: 30 }
          },
          {
            clientOrderId: "m8-unit-move",
            type: "unit_order",
            unitIds: [spear.id],
            action: "move",
            target: { x: 12, z: 8 }
          },
          {
            clientOrderId: "m8-formation",
            type: "unit_formation",
            unitIds: [spear.id, sword.id],
            formation: "square"
          },
          {
            clientOrderId: "m8-create-squad",
            type: "squad_create",
            squadId: "m8-guard",
            unitIds: [sword.id]
          }
        ],
        memory: { ...context.memory, issued: true }
      };
    }
  };
  const roster = { spear: 3, sword: 3, archer: 2, lancer: 1, horsearcher: 1 };
  const result = runBattle({
    battleId: "m8-commander-mixed",
    seed: 417,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: mixedCommanderStrategy,
      enemy: BUILT_IN_STRATEGIES.defensive
    },
    agentMetadata: {
      player: metadata("mixed-commander-player", 2),
      enemy: metadata("defensive-enemy", 1)
    },
    cpu: false,
    maxDuration: 6,
    decisionIntervalMs: 250,
    decisionDiagnostics: true
  });
  assert.equal(result.agents.player.rejectedCommands, 0);
  assert.equal(result.commanderCommandCount, 1);
  assert.ok(result.commandLog.some((command) =>
    command.type === "commander_order" &&
    command.commanderId === 900000 &&
    command.action === "move" &&
    command.target?.x === 4 &&
    command.target?.z === 30
  ));
  const commander = result.finalUnits.find((unit) =>
    unit.side === "player" && unit.type === "commander"
  );
  assert.equal(commander.currentOrder.action, "move");
  assert.equal(commander.currentOrder.source, "agent");
  assert.equal(commander.currentOrder.agentId, "mixed-commander-player");
  assert.ok(Math.hypot(commander.x - 4, commander.z - 30) <= 1.6);
  assert.equal(result.decisionTrace.integrity.ok, true);
  const command = Object.values(result.decisionTrace.commands)
    .find((entry) => entry.type === "commander_order");
  assert.ok(command);
  assert.equal(command.commanderId, 900000);
  assert.equal(command.status, "completed");
  assert.ok(command.history.some((entry) =>
    entry.status === "dispatched"
  ));
  assert.ok(command.history.some((entry) =>
    entry.status === "completed" &&
    entry.reason === "target_reached"
  ));
});

test("a later V2 commander command overwrites the active command deterministically", () => {
  const overwriteStrategy = {
    meta: {
      id: "commander-overwrite-v2",
      name: "Commander Overwrite V2",
      version: "1.0.0",
      protocolVersion: 2
    },
    decide(snapshot, context) {
      if (context.decisionNumber === 1) {
        return {
          commands: [{
            clientOrderId: "long-commander-move",
            type: "commander_order",
            action: "move",
            target: { x: 70, z: -40 }
          }],
          memory: context.memory
        };
      }
      if (context.decisionNumber === 2) {
        return {
          commands: [{
            clientOrderId: "replace-with-hold",
            type: "commander_order",
            action: "hold"
          }],
          memory: context.memory
        };
      }
      return { commands: [], memory: context.memory };
    }
  };
  const roster = { spear: 2, sword: 2, archer: 1, lancer: 1, horsearcher: 1 };
  const result = runBattle({
    battleId: "m8-commander-overwrite",
    seed: 419,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: overwriteStrategy,
      enemy: BUILT_IN_STRATEGIES.defensive
    },
    agentMetadata: {
      player: metadata("commander-overwrite-player", 2),
      enemy: metadata("defensive-enemy", 1)
    },
    cpu: false,
    maxDuration: 4,
    decisionIntervalMs: 1000,
    decisionDiagnostics: true
  });
  const commands = Object.values(result.decisionTrace.commands);
  const first = commands.find((command) =>
    command.parameters?.clientOrderId === "long-commander-move"
  );
  const second = commands.find((command) =>
    command.parameters?.clientOrderId === "replace-with-hold"
  );
  assert.equal(first.status, "overwritten");
  assert.ok(first.history.some((entry) =>
    entry.status === "overwritten" &&
    entry.byCommandId === second.commandId
  ));
  assert.equal(second.status, "completed");
});

test("commander death terminates an active V2 movement as failed", () => {
  const deathStrategy = {
    meta: {
      id: "commander-death-v2",
      name: "Commander Death V2",
      version: "1.0.0",
      protocolVersion: 2
    },
    decide(_snapshot, context) {
      if (context.decisionNumber > 1) return { commands: [], memory: context.memory };
      return {
        commands: [{
          clientOrderId: "death-commander-move",
          type: "commander_order",
          action: "move",
          target: { x: 0, z: -80 }
        }],
        memory: context.memory
      };
    }
  };
  const result = runBattle({
    battleId: "m8-commander-death",
    seed: 1,
    playerRoster: { spear: 1 },
    enemyRoster: { spear: 20 },
    strategies: {
      player: deathStrategy,
      enemy: BUILT_IN_STRATEGIES.aggressive
    },
    agentMetadata: {
      player: metadata("commander-death-player", 2),
      enemy: metadata("aggressive-enemy", 1)
    },
    cpu: false,
    maxDuration: 30,
    decisionIntervalMs: 1000,
    decisionDiagnostics: true
  });
  assert.equal(result.terminationReason, "commander_eliminated");
  assert.equal(result.commanders.player.dead, true);
  const command = Object.values(result.decisionTrace.commands)
    .find((entry) => entry.type === "commander_order");
  assert.equal(command.status, "failed");
  assert.ok(command.history.some((entry) =>
    entry.status === "failed" &&
    entry.reason === "commander_dead"
  ));
});

test("an ongoing commander follow command is marked active at battle end", () => {
  const followStrategy = {
    meta: {
      id: "commander-follow-v2",
      name: "Commander Follow V2",
      version: "1.0.0",
      protocolVersion: 2
    },
    decide(_snapshot, context) {
      if (context.decisionNumber > 1) return { commands: [], memory: context.memory };
      return {
        commands: [{
          clientOrderId: "commander-follow",
          type: "commander_order",
          action: "follow"
        }],
        memory: context.memory
      };
    }
  };
  const roster = { spear: 4, sword: 3, archer: 2, lancer: 1, horsearcher: 1 };
  const result = runBattle({
    battleId: "m8-commander-active-end",
    seed: 2,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: followStrategy,
      enemy: BUILT_IN_STRATEGIES["defensive-v2"]
    },
    agentMetadata: {
      player: metadata("commander-follow-player", 2),
      enemy: metadata("defensive-v2-enemy", 2)
    },
    cpu: false,
    maxDuration: 2,
    decisionIntervalMs: 1000,
    decisionDiagnostics: true
  });
  const command = Object.values(result.decisionTrace.commands)
    .find((entry) => entry.type === "commander_order");
  assert.equal(command.status, "active_at_battle_end");
  assert.equal(result.decisionTrace.integrity.ok, true);
});

test("headless manual-control lock keeps unit orders above later CPU globals", () => {
  const roster = buildBalancedRoster(20);
  const result = runBattle({
    seed: 414,
    playerRoster: roster,
    enemyRoster: roster,
    playerCommands: [{
      type: "unit_order",
      side: "player",
      unitIds: [1],
      action: "holdPosition",
      target: null,
      agentId: "manual-player"
    }],
    manualControlLocks: {
      player: [1],
      enemy: []
    },
    cpu: true,
    maxDuration: 3,
    decisionIntervalMs: 1200
  });
  const locked = result.finalUnits.find((unit) =>
    unit.side === "player" && unit.id === 1
  );
  assert.equal(locked.currentOrder.action, "holdPosition");
  assert.equal(locked.currentOrder.source, "agent");
  assert.equal(locked.currentOrder.agentId, "manual-player");
});

test("headless V2 accepts and installs every existing unit command action", () => {
  const actions = [
    "move",
    "advance",
    "attackMove",
    "retreat",
    "holdPosition",
    "follow",
    "regroup",
    "charge",
    "flank",
    "focus",
    "prioritize",
    "protect",
    "pursue",
    "stopPursuit",
    "defendArea",
    "volley",
    "fireAtWill",
    "ceasefire"
  ];
  const actionStrategy = {
    meta: {
      id: "all-actions-v2",
      name: "All Actions V2",
      version: "1.0.0",
      protocolVersion: 2
    },
    decide(snapshot, context) {
      if (context.decisionNumber > 1) return { commands: [], memory: context.memory };
      const allied = snapshot.units.filter((unit) =>
        unit.side === "player" && !unit.dead
      );
      const enemies = snapshot.units.filter((unit) =>
        unit.side === "enemy" && !unit.dead
      );
      const ranged = allied.filter((unit) =>
        unit.type === "archer" || unit.type === "horsearcher"
      );
      const assigned = new Set();
      const nextUnit = (pool = allied) =>
        pool.find((unit) => !assigned.has(unit.id)) ||
        pool[0] ||
        allied[0];
      const commands = actions.map((action, index) => {
        const rangedAction = ["volley", "fireAtWill", "ceasefire"].includes(action);
        const unit = nextUnit(rangedAction ? ranged : allied);
        assigned.add(unit.id);
        let target = null;
        if (["move", "advance", "attackMove", "retreat", "regroup", "flank", "defendArea"].includes(action)) {
          target = { x: 10 + index, z: 5 - index };
        } else if (["volley"].includes(action)) {
          target = { x: 0, z: -15, priority: "sword", radius: 18 };
        } else if (action === "prioritize") {
          target = { priority: "archer" };
        } else if (["focus", "pursue"].includes(action)) {
          target = { unitId: enemies[index % enemies.length].id };
        } else if (action === "protect") {
          target = { unitId: allied[(index + 1) % allied.length].id };
        }
        return {
          clientOrderId: `action-${action}`,
          type: "unit_order",
          unitIds: [unit.id],
          action,
          ...(target ? { target } : {})
        };
      });
      commands.push({
        clientOrderId: "all-action-formation",
        type: "unit_formation",
        unitIds: allied.slice(0, 3).map((unit) => unit.id),
        formation: "loose"
      });
      return { commands, memory: { ...context.memory, issued: true } };
    }
  };
  const roster = {
    spear: 8,
    sword: 6,
    archer: 8,
    lancer: 5,
    horsearcher: 5
  };
  const result = runBattle({
    seed: 416,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: actionStrategy,
      enemy: BUILT_IN_STRATEGIES.defensive
    },
    agentMetadata: {
      player: metadata("all-actions-player", 2),
      enemy: metadata("defensive-enemy", 1)
    },
    cpu: false,
    maxDuration: 2,
    decisionIntervalMs: 250
  });
  assert.equal(result.agents.player.rejectedCommands, 0);
  const installedActions = new Set(
    result.finalUnits
      .filter((unit) =>
        unit.side === "player" &&
        unit.currentOrder?.agentId === "all-actions-player"
      )
      .map((unit) => unit.currentOrder.action)
  );
  for (const action of actions) {
    assert.equal(installedActions.has(action), true, `missing ${action}`);
  }
  assert.ok(result.finalUnits
    .filter((unit) => unit.side === "player")
    .some((unit) => unit.formation === "loose"));
});

test("headless async V2 decisions keep the simulation running with persistent squads", async () => {
  const asyncAdvanced = {
    meta: {
      ...BUILT_IN_STRATEGIES.advanced.meta
    },
    async decide(snapshot, context) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      return BUILT_IN_STRATEGIES.advanced.decide(snapshot, context);
    }
  };
  const roster = buildBalancedRoster(40);
  const result = await runBattleAsync({
    seed: 415,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: asyncAdvanced,
      enemy: BUILT_IN_STRATEGIES.defensive
    },
    agentMetadata: {
      player: metadata("advanced-async", 2),
      enemy: metadata("defensive-enemy", 1)
    },
    cpu: false,
    maxDuration: 3,
    decisionIntervalMs: 900,
    realTime: true
  });
  assert.equal(result.simulationMode, "async-real-time");
  assert.equal(result.agents.player.rejectedCommands, 0);
  assert.ok(result.agents.player.decisions >= 2);
  assert.ok(result.squadSummary.player["advanced-async"].count >= 4);
  assert.ok(result.commandLog.some((command) =>
    command.type === "squad_create" && command.side === "player"
  ));
});
