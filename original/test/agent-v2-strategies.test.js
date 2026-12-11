import test from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { validateAgentV2Batch } from "../agents/protocol/v2.js";

const NEW_STRATEGIES = [
  "defensive-v2",
  "aggressive-v2",
  "evasive-v2",
  "apex-v2",
  "adaptive-v2"
];
const ROSTER = { spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5 };

function addArmy(units, side, roster, idStart, options = {}) {
  let id = idStart;
  for (const [type, count] of Object.entries(roster)) {
    for (let index = 0; index < count; index += 1) {
      const ranged = type === "archer" || type === "horsearcher";
      units.push({
        id: id++,
        side,
        type,
        group: ["lancer", "horsearcher"].includes(type)
          ? "cavalry"
          : type === "archer"
            ? "archer"
            : "infantry",
        x: side === "player"
          ? -15 + (index % 10) * 3
          : -15 + (index % 10) * 3,
        z: side === "player"
          ? 22 + Math.floor(index / 10) * 2
          : -22 - Math.floor(index / 10) * 2,
        hp: 95,
        maxHp: 95,
        speed: 0,
        formation: "line",
        formationQuality: options.formationQuality ?? 0.8,
        formationTarget: {
          x: -15 + (index % 10) * 3,
          z: side === "player" ? 22 : -22
        },
        facing: { x: 0, z: side === "player" ? -1 : 1 },
        ammo: ranged ? 40 : null,
        maxAmmo: ranged ? 40 : null,
        chargePhase: options.chargePhase ?? null,
        chargeCooldown: 0,
        dead: false,
        currentOrder: null
      });
    }
  }
  return id;
}

function makeSnapshot({
  ownRoster = ROSTER,
  enemyRoster = ROSTER,
  enemyFormationQuality = 0.7,
  enemyChargePhase = null,
  enemySpeed = 0,
  memory = null
} = {}) {
  const units = [];
  let nextId = addArmy(units, "player", ownRoster, 1);
  nextId = addArmy(units, "enemy", enemyRoster, nextId, {
    formationQuality: enemyFormationQuality,
    chargePhase: enemyChargePhase
  });
  for (const unit of units) {
    if (unit.side === "enemy") unit.speed = enemySpeed;
  }
  return {
    protocol: { name: "snowfield-agent", version: 2 },
    battleId: "v2-strategy-test",
    simulationTime: 2,
    simulationTick: 60,
    battlePhase: "battle",
    battlefieldSize: { width: 180, depth: 180 },
    controlledSide: "player",
    observation: { mode: "full-battlefield", fogOfWar: false },
    agent: {
      agentId: "strategy-tester",
      name: "Strategy Tester",
      version: "1",
      strategy: "test",
      status: "online",
      bound: true
    },
    control: { player: "external", enemy: "external" },
    sides: {
      player: { formationQuality: 0.82 },
      enemy: { formationQuality: enemyFormationQuality }
    },
    units,
    commanders: {},
    agentSquads: {},
    manualControl: [],
    capabilities: {
      unitOrders: true,
      unitFormations: true,
      persistentSquads: true
    },
    memory
  };
}

function applyAccepted(snapshot, accepted) {
  for (const command of accepted) {
    if (command.type === "squad_create") {
      snapshot.agentSquads[command.squadId] = {
        squadId: command.squadId,
        name: command.name,
        unitIds: [...command.unitIds]
      };
      continue;
    }
    if (command.type === "squad_update") {
      snapshot.agentSquads[command.squadId] = {
        ...snapshot.agentSquads[command.squadId],
        name: command.name,
        unitIds: [...command.unitIds]
      };
      continue;
    }
    if (command.type === "squad_delete") {
      delete snapshot.agentSquads[command.squadId];
      continue;
    }
    if (command.type === "unit_formation") {
      for (const unit of snapshot.units) {
        if (command.unitIds.includes(unit.id)) unit.formation = command.formation;
      }
      continue;
    }
    if (command.type === "unit_order" || command.type === "squad_order") {
      for (const unit of snapshot.units) {
        if (command.unitIds.includes(unit.id)) {
          unit.currentOrder = {
            action: command.action,
            target: command.target || null,
            version: 100,
            source: "agent",
            agentId: snapshot.agent.agentId
          };
        }
      }
    }
  }
}

function runDecision(strategy, snapshot, memory, decisionNumber) {
  const decision = strategy.decide(snapshot, {
    memory: memory || {},
    side: "player",
    decisionNumber
  });
  const commands = (decision.commands || []).map((command, index) => ({
    ...command,
    side: "player",
    clientOrderId: command.clientOrderId || `test-${decisionNumber}-${index}`
  }));
  if (commands.length === 0) {
    return { decision, validation: { ok: true, accepted: [], rejected: [] } };
  }
  const validation = validateAgentV2Batch(snapshot, "player", {
    protocolVersion: 2,
    battleId: snapshot.battleId,
    batchId: `test-${decisionNumber}`,
    commands
  });
  assert.equal(validation.ok, true, JSON.stringify(validation.rejected));
  applyAccepted(snapshot, validation.accepted);
  return { decision, validation };
}

function prepareSecondDecision(strategy) {
  const snapshot = makeSnapshot();
  const first = runDecision(strategy, snapshot, null, 1);
  assert.ok(first.validation.accepted.some((command) =>
    command.type === "squad_create"
  ));
  const second = runDecision(strategy, snapshot, first.decision.memory, 2);
  return { snapshot, first, second };
}

test("all five advanced V2 strategies create persistent multi-squad plans", () => {
  for (const id of NEW_STRATEGIES) {
    const strategy = BUILT_IN_STRATEGIES[id];
    assert.equal(strategy.meta.protocolVersion, 2);
    const { snapshot, second } = prepareSecondDecision(strategy);
    assert.ok(Object.keys(snapshot.agentSquads).length >= 4, id);
    assert.equal(
      second.validation.accepted.some((command) => command.type === "squad_create"),
      false,
      `${id} recreated unchanged squads`
    );
    assert.ok(second.validation.accepted.some((command) =>
      command.type === "squad_order"
    ), `${id} did not issue squad-level orders`);
  }
});

test("the five strategies produce materially different tactical command plans", () => {
  const actionSignatures = {};
  const roleSignatures = {};
  for (const id of NEW_STRATEGIES) {
    const strategy = BUILT_IN_STRATEGIES[id];
    const { snapshot, second } = prepareSecondDecision(strategy);
    const actions = second.validation.accepted
      .filter((command) => command.action)
      .map((command) => command.action)
      .sort();
    actionSignatures[id] = actions.join(",");
    roleSignatures[id] = Object.keys(snapshot.agentSquads).sort().join(",");
  }
  assert.equal(
    new Set(Object.values(actionSignatures)).size >= 4,
    true,
    JSON.stringify(actionSignatures)
  );
  assert.equal(
    new Set(Object.values(roleSignatures)).size,
    NEW_STRATEGIES.length
  );
});

test("defensive V2 forms reserves and protects ranged troops under cavalry threat", () => {
  const strategy = BUILT_IN_STRATEGIES["defensive-v2"];
  const snapshot = makeSnapshot({
    enemyChargePhase: "charging",
    enemyFormationQuality: 0.8
  });
  const first = runDecision(strategy, snapshot, null, 1);
  for (const unit of snapshot.units) {
    if (unit.side === "enemy" && ["lancer", "horsearcher"].includes(unit.type)) {
      unit.z = 12;
    }
  }
  runDecision(strategy, snapshot, first.decision.memory, 2);
  assert.ok(Object.keys(snapshot.agentSquads).some((id) =>
    id.includes("spear-left") || id.includes("spear-right")
  ));
  const guard = snapshot.agentSquads["def-sword-guard"];
  assert.ok(guard);
  const protectedOrder = guard.unitIds.some((unitId) =>
    snapshot.units.find((unit) => unit.id === unitId)?.currentOrder?.action ===
      "protect"
  );
  assert.equal(protectedOrder, true);
});

test("evasive V2 splits horse archers into multiple alternating harassment wings", () => {
  const strategy = BUILT_IN_STRATEGIES["evasive-v2"];
  const { snapshot, second } = prepareSecondDecision(strategy);
  const horseSquads = Object.keys(snapshot.agentSquads)
    .filter((id) => id.startsWith("eva-horse-"));
  assert.ok(horseSquads.length >= 2);
  assert.ok(second.validation.accepted.some((command) =>
    horseSquads.includes(command.squadId) &&
    ["volley", "fireAtWill"].includes(command.action)
  ));
});

test("Apex V2 changes squad composition for an archer-heavy enemy", () => {
  const strategy = BUILT_IN_STRATEGIES["apex-v2"];
  const snapshot = makeSnapshot({
    enemyRoster: {
      spear: 6,
      sword: 5,
      archer: 25,
      lancer: 4,
      horsearcher: 2
    }
  });
  const first = runDecision(strategy, snapshot, null, 1);
  assert.equal(first.decision.memory.mode, "anti-ranged");
  const cavalryWings = Object.keys(snapshot.agentSquads)
    .filter((id) => id.startsWith("apex-cavalry-wing"));
  assert.ok(cavalryWings.length >= 2);
});

test("Adaptive V2 infers cavalry behavior from multiple snapshots", () => {
  const strategy = BUILT_IN_STRATEGIES["adaptive-v2"];
  const snapshot = makeSnapshot({
    enemyRoster: {
      spear: 8,
      sword: 5,
      archer: 5,
      lancer: 18,
      horsearcher: 12
    },
    enemyChargePhase: "charging",
    enemySpeed: 4
  });
  let memory = {};
  for (let decisionNumber = 1; decisionNumber <= 4; decisionNumber += 1) {
    const result = runDecision(strategy, snapshot, memory, decisionNumber);
    memory = result.decision.memory;
    for (const unit of snapshot.units) {
      if (unit.side === "enemy") unit.z += snapshot.controlledSide === "player" ? 1 : -1;
    }
  }
  assert.equal(memory.observedBehavior, "cavalry_flank");
  assert.equal(memory.mode, "cavalry_flank");
  assert.ok(Object.keys(snapshot.agentSquads).includes("adap-anti-cavalry"));
});

test("Adaptive V2 retains nearby objectives before refreshing after a material move", () => {
  const strategy = BUILT_IN_STRATEGIES["adaptive-v2"];
  assert.equal(strategy.meta.version, "1.1.0");
  const { snapshot, second } = prepareSecondDecision(strategy);
  const initial = second.decision.memory.persistentTargets["engagement-point"];
  assert.ok(initial);
  for (const unit of snapshot.units) {
    if (unit.side === "enemy") unit.x += 4;
  }
  const third = runDecision(strategy, snapshot, second.decision.memory, 3);
  const retained = third.decision.memory.persistentTargets["engagement-point"];
  assert.equal(retained.target.x, initial.target.x);
  assert.equal(retained.decision, initial.decision);
  assert.equal(
    third.decision.commands.some((command) =>
      command.squadId === "adap-spear-screen" && command.type === "squad_order"
    ),
    false
  );
  for (const unit of snapshot.units) {
    if (unit.side === "enemy") unit.x += 12;
  }
  const fourth = runDecision(strategy, snapshot, third.decision.memory, 4);
  assert.equal(
    fourth.decision.memory.persistentTargets["engagement-point"].target.x,
    initial.target.x
  );
  const fifth = runDecision(strategy, snapshot, fourth.decision.memory, 5);
  assert.notEqual(
    fifth.decision.memory.persistentTargets["engagement-point"].target.x,
    initial.target.x
  );
});

test("advanced strategies remove dead squad members without recreating dead IDs", () => {
  for (const id of NEW_STRATEGIES) {
    const strategy = BUILT_IN_STRATEGIES[id];
    const { snapshot, second } = prepareSecondDecision(strategy);
    const firstSquad = Object.values(snapshot.agentSquads)[0];
    const deadUnit = snapshot.units.find((unit) =>
      firstSquad.unitIds.includes(unit.id)
    );
    deadUnit.dead = true;
    const deadDecision = runDecision(strategy, snapshot, second.decision.memory, 3);
    const createdIds = deadDecision.validation.accepted
      .filter((command) => command.type === "squad_create")
      .flatMap((command) => command.unitIds);
    assert.equal(createdIds.includes(deadUnit.id), false, id);
  }
});

test("a restarted strategy recovers squads without recreating them", () => {
  for (const id of NEW_STRATEGIES) {
    const strategy = BUILT_IN_STRATEGIES[id];
    const { snapshot, second } = prepareSecondDecision(strategy);
    const restarted = strategy.decide(snapshot, {
      memory: {},
      side: "player",
      decisionNumber: 3
    });
    assert.equal(
      restarted.commands.some((command) => command.type === "squad_create"),
      false,
      `${id} recreated squads after restart`
    );
    assert.ok(second.validation.accepted.length > 0);
  }
});
