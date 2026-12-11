import test from "node:test";
import assert from "node:assert/strict";
import {
  PROTOCOL_VERSION,
  createAgentSnapshot,
  validateAgentBatch
} from "../agents/protocol/v1.js";
import { AgentProtocolError, AgentRegistry } from "../src/agent-registry.js";

function rawState() {
  return {
    battleId: "session-7",
    phase: "battle",
    elapsed: 12.5,
    tick: 375,
    battlefieldSize: { width: 180, depth: 180 },
    control: { player: "external", enemy: "cpu" },
    formationQuality: { player: 0.8, enemy: 0.65 },
    casualties: { player: 2, enemy: 3 },
    orders: {
      player: {
        archer: { action: "volley", target: { priority: "cavalry" }, version: 5 }
      },
      enemy: {
        infantry: { action: "charge", target: null, version: 6 }
      }
    },
    commanders: {
      player: { id: 1, x: 0, z: 20, hp: 210, maxHp: 210, dead: false },
      enemy: { id: 2, x: 0, z: -20, hp: 190, maxHp: 210, dead: false }
    },
    units: [
      {
        id: 10,
        side: "player",
        type: "archer",
        group: "archer",
        x: -3,
        z: 18,
        hp: 68,
        maxHp: 68,
        formation: "line",
        formationQuality: 0.91,
        ammo: 37,
        speed: 0,
        dead: false
      },
      {
        id: 11,
        side: "enemy",
        type: "lancer",
        group: "cavalry",
        x: 4,
        z: -12,
        hp: 120,
        maxHp: 132,
        formation: "wedge",
        formationQuality: 0.7,
        ammo: 0,
        speed: 5,
        chargePhase: "charging",
        dead: false
      },
      {
        id: 12,
        side: "enemy",
        type: "sword",
        group: "infantry",
        x: 10,
        z: -10,
        hp: 0,
        maxHp: 178,
        formation: "line",
        ammo: 0,
        speed: 0,
        dead: true
      }
    ],
    chargeMetrics: {
      player: { attempts: 1, impacts: 1, damage: 20 },
      enemy: { attempts: 3, impacts: 2, damage: 40 }
    },
    volleyMetrics: {
      player: { volleys: 2, shots: 6 },
      enemy: { volleys: 0, shots: 0 }
    },
    collisionMetrics: { pairChecks: 10 },
    aiAssessment: null
  };
}

function batch(overrides = {}) {
  return {
    protocolVersion: PROTOCOL_VERSION,
    battleId: "session-7",
    batchId: "batch-1",
    commands: [
      {
        clientOrderId: "order-a",
        type: "order",
        side: "player",
        group: "archer",
        action: "volley",
        priority: 2,
        target: { x: 0, z: -15, priority: "cavalry", radius: 18 }
      }
    ],
    ...overrides
  };
}

test("Agent V1 snapshot contains both complete armies and no engine objects", () => {
  const snapshot = createAgentSnapshot(rawState(), {
    controlledSide: "player",
    agent: {
      agentId: "a",
      name: "Defensive",
      version: "1.0",
      strategy: "defensive",
      status: "online",
      bound: true
    }
  });
  assert.equal(snapshot.protocol.version, 1);
  assert.equal(snapshot.battleId, "session-7");
  assert.equal(snapshot.controlledSide, "player");
  assert.equal(snapshot.observation.fogOfWar, false);
  assert.equal(snapshot.sides.player.alive, 1);
  assert.equal(snapshot.sides.enemy.alive, 1);
  assert.equal(snapshot.sides.player.countByType.archer, 1);
  assert.equal(snapshot.sides.enemy.lostByType.sword, 1);
  assert.deepEqual(snapshot.sides.enemy.orders.infantry.target, null);
  assert.equal(snapshot.units[0].maxAmmo, 40);
  assert.equal(snapshot.units[1].state, "charge:charging");
  assert.equal(JSON.stringify(snapshot).includes("THREE"), false);
});

test("Agent batch accepts multiple commands and applies priority order", () => {
  const snapshot = createAgentSnapshot(rawState(), { controlledSide: "player" });
  const result = validateAgentBatch(snapshot, "player", batch({
    commands: [
      {
        clientOrderId: "low",
        type: "order",
        group: "infantry",
        action: "hold",
        priority: 1
      },
      {
        clientOrderId: "high",
        type: "order",
        group: "infantry",
        action: "charge",
        priority: 9
      },
      {
        clientOrderId: "form",
        type: "formation",
        group: "infantry",
        formation: "wedge",
        priority: 5
      }
    ]
  }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.accepted.map((command) => command.clientOrderId), [
    "low",
    "form",
    "high"
  ]);
});

test("Agent batch rejects wrong side, stale session, protocol mismatch and duplicates", () => {
  const snapshot = createAgentSnapshot(rawState(), { controlledSide: "player" });
  const wrongSide = validateAgentBatch(snapshot, "player", batch({
    commands: [{
      clientOrderId: "bad",
      type: "order",
      side: "enemy",
      group: "all",
      action: "charge"
    }]
  }));
  assert.equal(wrongSide.ok, false);
  assert.equal(wrongSide.rejected[0].code, "SIDE_MISMATCH");

  const stale = validateAgentBatch(snapshot, "player", batch({ battleId: "session-6" }));
  assert.equal(stale.code, "STALE_BATTLE_SESSION");

  const protocol = validateAgentBatch(snapshot, "player", batch({ protocolVersion: 2 }));
  assert.equal(protocol.code, "PROTOCOL_VERSION_MISMATCH");

  const duplicate = validateAgentBatch(snapshot, "player", batch({
    commands: [
      { clientOrderId: "same", type: "order", group: "all", action: "hold" },
      { clientOrderId: "same", type: "order", group: "all", action: "charge" }
    ]
  }));
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.rejected[0].code, "DUPLICATE_ORDER_ID");
});

test("Agent target unit is validated and cannot target friendlies", () => {
  const snapshot = createAgentSnapshot(rawState(), { controlledSide: "player" });
  const valid = validateAgentBatch(snapshot, "player", batch({
    commands: [{
      clientOrderId: "target",
      type: "order",
      group: "archer",
      action: "focus",
      target: { unitId: 11 }
    }]
  }));
  assert.equal(valid.ok, true);
  assert.equal(valid.accepted[0].target.unitId, 11);
  assert.equal(valid.accepted[0].target.x, 4);

  const friendly = validateAgentBatch(snapshot, "player", batch({
    commands: [{
      clientOrderId: "friendly",
      type: "order",
      group: "archer",
      action: "focus",
      target: { unitId: 10 }
    }]
  }));
  assert.equal(friendly.ok, false);
  assert.equal(friendly.rejected[0].code, "INVALID_TARGET_UNIT");

  const outside = validateAgentBatch(snapshot, "player", batch({
    commands: [{
      clientOrderId: "outside",
      type: "order",
      group: "archer",
      action: "volley",
      target: { x: 999, z: 0, priority: "archer" }
    }]
  }));
  assert.equal(outside.ok, false);
  assert.equal(outside.rejected[0].code, "TARGET_OUT_OF_BOUNDS");
});

test("Agent commander commands are side-bound, positional and stop after death", () => {
  const state = rawState();
  state.commanders.player = {
    id: 1,
    side: "player",
    type: "commander",
    x: 0,
    z: 30,
    hp: 210,
    maxHp: 210,
    dead: false
  };
  state.commanders.enemy = {
    id: 2,
    side: "enemy",
    type: "commander",
    x: 0,
    z: -30,
    hp: 210,
    maxHp: 210,
    dead: false
  };
  const snapshot = createAgentSnapshot(state, { controlledSide: "player" });
  const move = validateAgentBatch(snapshot, "player", batch({
    commands: [{
      clientOrderId: "commander-move",
      type: "order",
      group: "commander",
      action: "move",
      target: { x: 10, z: 20 }
    }]
  }));
  assert.equal(move.ok, true);
  assert.deepEqual(move.accepted[0].target, { x: 10, z: 20 });

  const wrongSide = validateAgentBatch(snapshot, "player", batch({
    commands: [{
      clientOrderId: "enemy-commander",
      type: "order",
      side: "enemy",
      group: "commander",
      action: "move",
      target: { x: -10, z: -20 }
    }]
  }));
  assert.equal(wrongSide.ok, false);
  assert.equal(wrongSide.rejected[0].code, "SIDE_MISMATCH");

  state.commanders.player.dead = true;
  const deadSnapshot = createAgentSnapshot(state, { controlledSide: "player" });
  const deadCommand = validateAgentBatch(deadSnapshot, "player", batch({
    commands: [{
      clientOrderId: "dead-commander",
      type: "order",
      group: "commander",
      action: "move",
      target: { x: 0, z: 10 }
    }]
  }));
  assert.equal(deadCommand.ok, false);
  assert.equal(deadCommand.rejected[0].code, "COMMANDER_DEAD");
});

test("Agent registry binds a side, restarts, disconnects and rejects side changes", () => {
  let tokenNumber = 0;
  const registry = new AgentRegistry({
    tokenFactory: () => `token-${++tokenNumber}`
  });
  const registered = registry.register({
    protocolVersion: 1,
    agentId: "agent-a",
    name: "A",
    version: "1",
    strategy: "defensive",
    side: "player"
  }, 1000);
  assert.equal(registered.token, "token-1");
  assert.equal(registry.agents.get("agent-a").token, undefined);
  assert.equal(registry.tokens.has("token-1"), false);
  assert.equal(registry.authenticate("token-1", { now: 1100 }).side, "player");
  const validAgent = registry.authenticate("token-1", { touch: false, now: 1200 });
  const restarted = registry.register({
    protocolVersion: 1,
    agentId: "agent-a",
    name: "A2",
    version: "1.1",
    strategy: "defensive",
    side: "player"
  }, { authorizedAgent: validAgent, now: 1200 });
  assert.equal(restarted.token, undefined);
  assert.equal(registry.authenticate("token-1").name, "A2");
  assert.equal(registry.list(1300).bindings.player, "agent-a");
  assert.throws(
    () => registry.register({
      protocolVersion: 1,
      agentId: "agent-a",
      name: "Impostor",
      version: "9",
      strategy: "custom",
      side: "player"
    }, { now: 1350 }),
    (error) => error instanceof AgentProtocolError && error.code === "AGENT_ALREADY_REGISTERED"
  );
  assert.throws(
    () => registry.register({
      protocolVersion: 1,
      agentId: "agent-a",
      name: "A",
      version: "1",
      side: "enemy"
    }, 1400),
    (error) => error instanceof AgentProtocolError && error.code === "AGENT_SIDE_CONFLICT"
  );
  const disconnected = registry.disconnect("token-1", 1500);
  assert.equal(disconnected.status, "disconnected");
  assert.equal(registry.list(9000).agents[0].status, "disconnected");
  const rotated = registry.rotateToken("agent-a");
  assert.notEqual(rotated.token, "token-1");
  assert.throws(
    () => registry.authenticate("token-1"),
    (error) => error.code === "UNAUTHORIZED"
  );
  const reconnected = registry.register({
    protocolVersion: 1,
    agentId: "agent-a",
    name: "A3",
    version: "1.2",
    strategy: "defensive",
    side: "player"
  }, {
    authorizedAgent: registry.authenticate(rotated.token, { touch: false, now: 9100 }),
    now: 9100
  });
  assert.equal(reconnected.status, "online");
  assert.equal(registry.list(9200).agents[0].status, "online");
});

test("Agent registry prevents unbound simultaneous commanders on one side", () => {
  let tokenNumber = 0;
  const registry = new AgentRegistry({
    tokenFactory: () => `token-${++tokenNumber}`
  });
  registry.register({
    protocolVersion: 1,
    agentId: "agent-a",
    side: "player",
    name: "A",
    version: "1"
  });
  registry.register({
    protocolVersion: 1,
    agentId: "agent-b",
    side: "player",
    name: "B",
    version: "1"
  });
  assert.equal(registry.bindings.player, "agent-a");
  assert.throws(
    () => registry.assertBound(registry.agents.get("agent-b")),
    (error) => error.code === "AGENT_NOT_BOUND"
  );
  registry.bind("player", "agent-b");
  assert.doesNotThrow(() => registry.assertBound(registry.agents.get("agent-b")));
});
