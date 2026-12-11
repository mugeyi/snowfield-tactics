import test from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { validateAgentBatch } from "../agents/protocol/v1.js";
import { validateAgentV2Batch } from "../agents/protocol/v2.js";

function snapshotSide(side, xMultiplier, countByType) {
  const units = [];
  let id = side === "player" ? 1 : 1000;
  for (const [type, count] of Object.entries(countByType)) {
    for (let index = 0; index < count; index += 1) {
      units.push({
        id: id++,
        side,
        type,
        group: ["lancer", "horsearcher"].includes(type)
          ? "cavalry"
          : type === "archer"
            ? "archer"
            : "infantry",
        x: xMultiplier * 15 + (index % 8) * 1.4,
        z: xMultiplier * 20 + Math.floor(index / 8) * 1.5,
        hp: type === "sword" ? 160 : 80,
        maxHp: type === "sword" ? 178 : 95,
        formation: "line",
        formationQuality: 0.7,
        ammo: type === "archer" || type === "horsearcher" ? 32 : null,
        maxAmmo: type === "archer" || type === "horsearcher" ? 40 : null,
        speed: 0,
        dead: false
      });
    }
  }
  return {
    alive: units.length,
    casualties: 0,
    countByType: {
      spear: countByType.spear || 0,
      sword: countByType.sword || 0,
      archer: countByType.archer || 0,
      lancer: countByType.lancer || 0,
      horsearcher: countByType.horsearcher || 0
    },
    lostByType: { spear: 0, sword: 0, archer: 0, lancer: 0, horsearcher: 0 },
    currentFormations: { line: units.length },
    orders: {},
    formationQuality: 0.7,
    position: {
      x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
      z: units.reduce((sum, unit) => sum + unit.z, 0) / units.length
    },
    units
  };
}

function snapshot(controlledSide = "player") {
  const roster = { spear: 12, sword: 8, archer: 8, lancer: 5, horsearcher: 4 };
  const player = snapshotSide("player", 1, roster);
  const enemy = snapshotSide("enemy", -1, roster);
  return {
    protocol: { name: "snowfield-agent", version: 1 },
    battleId: "session-1",
    simulationTime: 10,
    simulationTick: 300,
    battlePhase: "battle",
    battlefieldSize: { width: 180, depth: 180 },
    controlledSide,
    observation: { mode: "full-battlefield", fogOfWar: false },
    agent: { id: "test", bound: true, status: "online" },
    control: { player: "external", enemy: "external" },
    sides: { player, enemy },
    units: [...player.units, ...enemy.units],
    commanders: {},
    statistics: {},
    agentSquads: {},
    manualControl: [],
    capabilities: {}
  };
}

for (const [strategyId, strategy] of Object.entries(BUILT_IN_STRATEGIES)) {
  test(`${strategyId} strategy emits only protocol-valid commands for both sides`, () => {
    const protocolVersion = Number(strategy.meta?.protocolVersion || 1);
    for (const side of ["player", "enemy"]) {
      const state = snapshot(side);
      if (protocolVersion === 2) {
        state.protocol.version = 2;
        state.agent = {
          agentId: `test-${side}`,
          name: "Advanced",
          version: strategy.meta.version,
          strategy: strategy.meta.id,
          status: "online",
          bound: true
        };
      }
      const decision = strategy.decide(state, { memory: {}, side, decisionNumber: 1 });
      assert.ok(decision.commands.length > 0);
      const commands = decision.commands.map((command, index) => ({
        ...command,
        side,
        clientOrderId: `${strategyId}-${side}-${index}`
      }));
      const validate = protocolVersion === 2
        ? validateAgentV2Batch
        : validateAgentBatch;
      const validation = validate(state, side, {
        protocolVersion,
        battleId: "session-1",
        batchId: `${strategyId}-${side}`,
        commands
      });
      assert.equal(validation.ok, true);
      assert.equal(validation.rejected.length, 0);
    }
  });
}

test("official strategies have distinct tactical intent and metadata", () => {
  assert.equal(BUILT_IN_STRATEGIES.defensive.meta.name, "正面阵地型");
  assert.equal(BUILT_IN_STRATEGIES.aggressive.meta.name, "主动进攻型");
  assert.equal(BUILT_IN_STRATEGIES.evasive.meta.name, "机动游击型");
  assert.equal(BUILT_IN_STRATEGIES.apex.meta.name, "Apex Commander");
  assert.equal(
    BUILT_IN_STRATEGIES.advanced.meta.name,
    "Advanced Squad Commander"
  );
  assert.equal(BUILT_IN_STRATEGIES.advanced.meta.protocolVersion, 2);
  assert.equal(
    BUILT_IN_STRATEGIES["defensive-v2"].meta.name,
    "V2 Defensive Commander"
  );
  assert.equal(
    BUILT_IN_STRATEGIES["aggressive-v2"].meta.name,
    "V2 Aggressive Commander"
  );
  assert.equal(
    BUILT_IN_STRATEGIES["evasive-v2"].meta.name,
    "V2 Evasive Commander"
  );
  assert.equal(
    BUILT_IN_STRATEGIES["apex-v2"].meta.name,
    "V2 Apex Commander"
  );
  assert.equal(
    BUILT_IN_STRATEGIES["adaptive-v2"].meta.name,
    "V2 Adaptive Commander"
  );
  const defensive = BUILT_IN_STRATEGIES.defensive.decide(snapshot()).commands;
  const aggressive = BUILT_IN_STRATEGIES.aggressive.decide(snapshot()).commands;
  const evasive = BUILT_IN_STRATEGIES.evasive.decide(snapshot()).commands;
  assert.ok(defensive.some((command) => command.action === "hold"));
  assert.ok(aggressive.some((command) => command.action === "charge"));
  assert.ok(evasive.some((command) => command.action === "skirmish"));
});

test("Advanced Squad Commander recovers existing server squads after an Agent restart", () => {
  const state = snapshot("player");
  state.protocol.version = 2;
  state.agent = {
    agentId: "restarted-advanced",
    name: "Advanced",
    version: "1.0.0",
    strategy: "advanced-squad-commander",
    status: "online",
    bound: true
  };
  const byType = (type) => state.units
    .filter((unit) => unit.side === "player" && unit.type === type)
    .map((unit) => unit.id);
  state.agentSquads = {
    "spear-center": {
      squadId: "spear-center",
      name: "Spear",
      unitIds: byType("spear")
    },
    "sword-guard": {
      squadId: "sword-guard",
      name: "Sword",
      unitIds: byType("sword")
    },
    "archer-rear": {
      squadId: "archer-rear",
      name: "Archer",
      unitIds: byType("archer")
    },
    "lancer-flank": {
      squadId: "lancer-flank",
      name: "Lancer",
      unitIds: byType("lancer")
    },
    "horse-archer-mobile": {
      squadId: "horse-archer-mobile",
      name: "Horse Archer",
      unitIds: byType("horsearcher")
    }
  };
  const decision = BUILT_IN_STRATEGIES.advanced.decide(state, {
    memory: {},
    side: "player",
    decisionNumber: 1
  });
  assert.equal(
    decision.commands.some((command) => command.type === "squad_create"),
    false
  );
  assert.ok(decision.commands.some((command) =>
    command.type === "squad_order"
  ));
});
