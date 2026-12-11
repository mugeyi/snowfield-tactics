import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_AGENT_SQUADS,
  PROTOCOL_VERSION,
  createAgentV2Snapshot,
  validateAgentV2Batch
} from "../agents/protocol/v2.js";
import { AgentProtocolError, AgentRegistry } from "../src/agent-registry.js";

function rawState() {
  return {
    battleId: "session-v2",
    phase: "battle",
    elapsed: 20,
    tick: 600,
    battlefieldSize: { width: 180, depth: 180 },
    control: { player: "external", enemy: "external" },
    casualties: { player: 0, enemy: 0 },
    formationQuality: { player: 0.8, enemy: 0.7 },
    orders: {
      player: {
        infantry: { action: "hold", target: null, version: 4 }
      },
      enemy: {}
    },
    unitOrders: {
      player: {
        10: {
          unitIds: [10],
          action: "holdPosition",
          target: null,
          version: 9,
          source: "agent",
          agentId: "v2-player"
        }
      },
      enemy: {}
    },
    manualControl: {
      player: [12],
      enemy: []
    },
    agentSquads: {
      battleId: "session-v2",
      player: {
        "v2-player": {
          guards: {
            squadId: "guards",
            name: "Guards",
            unitIds: [10, 11],
            createdAt: 1,
            updatedAt: 2
          }
        },
        rival: {
          hidden: {
            squadId: "hidden",
            name: "Hidden",
            unitIds: [12]
          }
        }
      },
      enemy: {}
    },
    commanders: {
      player: { id: 1, x: 0, z: 25, hp: 210, maxHp: 210, dead: false },
      enemy: { id: 2, x: 0, z: -25, hp: 210, maxHp: 210, dead: false }
    },
    units: [
      {
        id: 10,
        side: "player",
        type: "spear",
        group: "infantry",
        x: -8,
        z: 18,
        hp: 95,
        maxHp: 95,
        formation: "line",
        formationTarget: { x: -8, z: 18 },
        facing: { x: 0, z: -1 },
        ammo: 0,
        maxAmmo: null,
        speed: 0,
        dead: false
      },
      {
        id: 11,
        side: "player",
        type: "archer",
        group: "archer",
        x: -3,
        z: 20,
        hp: 68,
        maxHp: 68,
        formation: "line",
        formationTarget: { x: -3, z: 20 },
        facing: { x: 0, z: -1 },
        ammo: 31,
        maxAmmo: 40,
        speed: 0,
        dead: false
      },
      {
        id: 12,
        side: "player",
        type: "sword",
        group: "infantry",
        x: 4,
        z: 19,
        hp: 170,
        maxHp: 178,
        formation: "line",
        formationTarget: { x: 4, z: 19 },
        facing: { x: 0, z: -1 },
        ammo: 0,
        maxAmmo: null,
        speed: 0,
        dead: false
      },
      {
        id: 13,
        side: "player",
        type: "sword",
        group: "infantry",
        x: 8,
        z: 18,
        hp: 0,
        maxHp: 178,
        formation: "line",
        formationTarget: { x: 8, z: 18 },
        facing: { x: 0, z: -1 },
        ammo: 0,
        maxAmmo: null,
        speed: 0,
        dead: true
      },
      {
        id: 20,
        side: "enemy",
        type: "sword",
        group: "infantry",
        x: -5,
        z: -14,
        hp: 178,
        maxHp: 178,
        formation: "wedge",
        formationTarget: { x: -5, z: -14 },
        facing: { x: 0, z: 1 },
        ammo: 0,
        maxAmmo: null,
        speed: 0,
        dead: false
      },
      {
        id: 21,
        side: "enemy",
        type: "archer",
        group: "archer",
        x: 4,
        z: -18,
        hp: 68,
        maxHp: 68,
        formation: "line",
        formationTarget: { x: 4, z: -18 },
        facing: { x: 0, z: 1 },
        ammo: 40,
        maxAmmo: 40,
        speed: 0,
        dead: false
      }
    ],
    chargeMetrics: null,
    volleyMetrics: null,
    collisionMetrics: null,
    aiAssessment: null
  };
}

function agent() {
  return {
    agentId: "v2-player",
    name: "V2 Player",
    version: "1.0.0",
    strategy: "advanced",
    status: "online",
    bound: true,
    protocolVersion: 2
  };
}

function batch(commands, overrides = {}) {
  return {
    protocolVersion: PROTOCOL_VERSION,
    battleId: "session-v2",
    batchId: "batch-v2",
    commands,
    ...overrides
  };
}

test("V2 snapshot exposes complete unit control state without leaking rival squads", () => {
  const snapshot = createAgentV2Snapshot(rawState(), {
    controlledSide: "player",
    agent: agent()
  });
  assert.equal(snapshot.protocol.version, 2);
  assert.equal(snapshot.unitOrders === undefined, true);
  assert.deepEqual(snapshot.manualControl, [12]);
  assert.deepEqual(Object.keys(snapshot.agentSquads), ["guards"]);
  assert.deepEqual(snapshot.agentSquads.guards.unitIds, [10, 11]);
  const spear = snapshot.units.find((unit) => unit.id === 10);
  assert.equal(spear.currentOrder.action, "holdPosition");
  assert.deepEqual(spear.formationTarget, { x: -8, z: 18 });
  assert.deepEqual(spear.facing, { x: 0, z: -1 });
  assert.deepEqual(spear.squadIds, ["guards"]);
  assert.equal(
    snapshot.units.find((unit) => unit.id === 12).manualControlLocked,
    true
  );
  assert.equal(snapshot.capabilities.commanderOrders, true);
  assert.equal(snapshot.capabilities.persistentSquads, true);
});

test("V2 accepts independent unit orders and mixed formations atomically", () => {
  const snapshot = createAgentV2Snapshot(rawState(), {
    controlledSide: "player",
    agent: agent()
  });
  const result = validateAgentV2Batch(snapshot, "player", batch([
    {
      clientOrderId: "spear-move",
      type: "unit_order",
      unitIds: [10],
      action: "advance",
      target: { x: -4, z: 8 }
    },
    {
      clientOrderId: "mixed-hold",
      type: "unit_order",
      unitIds: [10, 11],
      action: "holdPosition"
    },
    {
      clientOrderId: "mixed-formation",
      type: "unit_formation",
      unitIds: [10, 11],
      formation: "square"
    },
    {
      clientOrderId: "archer-fire",
      type: "unit_order",
      unitIds: [10, 11],
      action: "volley",
      target: { x: 0, z: -16, priority: "archer", radius: 18 }
    }
  ]));
  assert.equal(result.ok, true);
  assert.equal(result.atomic, true);
  assert.equal(result.accepted.length, 4);
  assert.deepEqual(result.accepted[0].unitIds, [10]);
  assert.equal(result.accepted[3].target.priority, "archer");
});

test("V2 rejects an entire batch for invalid membership, control locks or versions", () => {
  const snapshot = createAgentV2Snapshot(rawState(), {
    controlledSide: "player",
    agent: agent()
  });
  const invalidCases = [
    {
      code: "UNIT_SIDE_MISMATCH",
      commands: [{
        clientOrderId: "enemy",
        type: "unit_order",
        unitIds: [20],
        action: "holdPosition"
      }]
    },
    {
      code: "INVALID_UNIT_ID",
      commands: [{
        clientOrderId: "missing",
        type: "unit_order",
        unitIds: [999],
        action: "holdPosition"
      }]
    },
    {
      code: "UNIT_DEAD",
      commands: [{
        clientOrderId: "dead",
        type: "unit_order",
        unitIds: [13],
        action: "holdPosition"
      }]
    },
    {
      code: "UNIT_MANUAL_CONTROLLED",
      commands: [{
        clientOrderId: "locked",
        type: "unit_order",
        unitIds: [12],
        action: "holdPosition"
      }]
    },
    {
      code: "CLIENT_ORDER_VERSION_FORBIDDEN",
      commands: [{
        clientOrderId: "version",
        type: "unit_order",
        unitIds: [10],
        action: "holdPosition",
        version: 999
      }]
    }
  ];
  for (const invalidCase of invalidCases) {
    const result = validateAgentV2Batch(snapshot, "player", batch([
      {
        clientOrderId: "valid",
        type: "unit_order",
        unitIds: [10],
        action: "holdPosition"
      },
      ...invalidCase.commands
    ]));
    assert.equal(result.ok, false);
    assert.equal(result.accepted.length, 0);
    assert.equal(result.rejected[0].code, invalidCase.code);
  }

  const mixedInvalid = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "mixed",
    type: "unit_order",
    unitIds: [10, 999],
    action: "holdPosition"
  }]));
  assert.equal(mixedInvalid.ok, false);
  assert.equal(mixedInvalid.rejected[0].code, "INVALID_UNIT_ID");

  const tooManyUnits = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "too-many",
    type: "unit_order",
    unitIds: Array.from({ length: 501 }, (_, index) => 1000 + index),
    action: "holdPosition"
  }]));
  assert.equal(tooManyUnits.ok, false);
  assert.equal(tooManyUnits.rejected[0].code, "UNIT_SELECTION_TOO_LARGE");
});

test("V2 validates target types, ranged ammunition and commander exclusion", () => {
  const snapshot = createAgentV2Snapshot(rawState(), {
    controlledSide: "player",
    agent: agent()
  });
  const focus = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "focus",
    type: "unit_order",
    unitIds: [10, 11],
    action: "focus",
    target: { unitId: 20 }
  }]));
  assert.equal(focus.ok, true);
  assert.deepEqual(focus.accepted[0].target, {
    unitId: 20,
    x: -5,
    z: -14,
    type: "sword"
  });

  const protect = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "protect",
    type: "unit_order",
    unitIds: [10],
    action: "protect",
    target: { unitId: 11 }
  }]));
  assert.equal(protect.ok, true);

  const noAmmo = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "no-ammo",
    type: "unit_order",
    unitIds: [10],
    action: "volley",
    target: { x: 0, z: -10 }
  }]));
  assert.equal(noAmmo.ok, false);
  assert.equal(noAmmo.rejected[0].code, "NO_RANGED_UNITS");

  const commander = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "commander",
    type: "unit_order",
    unitIds: [1],
    action: "holdPosition"
  }]));
  assert.equal(commander.ok, false);
  assert.equal(commander.rejected[0].code, "INVALID_UNIT_ID");
});

test("V2 commander orders validate ownership, actions and targets atomically", () => {
  const raw = rawState();
  raw.orders.player.commander = {
    action: "move",
    target: { x: 4, z: 10 },
    version: 12,
    source: "agent"
  };
  raw.agentSquads.player["v2-player"] = {};
  const snapshot = createAgentV2Snapshot(raw, {
    controlledSide: "player",
    agent: agent()
  });
  assert.deepEqual(snapshot.commanders.player.currentOrder.target, { x: 4, z: 10 });
  assert.equal(snapshot.commanders.player.orderSource, "agent");
  assert.equal(snapshot.commanders.player.orderVersion, 12);
  const valid = validateAgentV2Batch(snapshot, "player", batch([
    {
      clientOrderId: "commander-move",
      type: "commander_order",
      commanderId: 1,
      action: "move",
      target: { x: 8, z: 12 }
    },
    {
      clientOrderId: "unit-hold",
      type: "unit_order",
      unitIds: [10],
      action: "holdPosition"
    },
    {
      clientOrderId: "mixed-square",
      type: "unit_formation",
      unitIds: [10, 11],
      formation: "square"
    },
    {
      clientOrderId: "create-command-guard",
      type: "squad_create",
      squadId: "command-guard",
      unitIds: [10, 11]
    },
    {
      clientOrderId: "command-guard-hold",
      type: "squad_order",
      squadId: "command-guard",
      action: "holdPosition"
    }
  ]));
  assert.equal(valid.ok, true, JSON.stringify(valid.rejected));
  assert.equal(valid.accepted[0].type, "commander_order");
  assert.equal(valid.accepted[0].commanderId, 1);
  assert.deepEqual(valid.accepted[0].target, { x: 8, z: 12 });
  assert.deepEqual(
    valid.accepted.map((command) => command.type),
    [
      "commander_order",
      "unit_order",
      "unit_formation",
      "squad_create",
      "squad_order"
    ]
  );

  for (const action of ["hold", "follow", "regroup"]) {
    const result = validateAgentV2Batch(snapshot, "player", batch([{
      clientOrderId: `commander-${action}`,
      type: "commander_order",
      action
    }]));
    assert.equal(result.ok, true, action);
    assert.equal(result.accepted[0].target, null);
  }

  const cases = [
    {
      code: "INVALID_COMMANDER_ACTION",
      command: {
        clientOrderId: "bad-action",
        type: "commander_order",
        action: "charge"
      }
    },
    {
      code: "INVALID_COMMANDER_TARGET",
      command: {
        clientOrderId: "missing-target",
        type: "commander_order",
        action: "move"
      }
    },
    {
      code: "INVALID_COMMANDER_TARGET",
      command: {
        clientOrderId: "bad-target",
        type: "commander_order",
        action: "move",
        target: { x: 0, z: 0, radius: 10 }
      }
    },
    {
      code: "TARGET_OUT_OF_BOUNDS",
      command: {
        clientOrderId: "outside",
        type: "commander_order",
        action: "move",
        target: { x: 200, z: 0 }
      }
    },
    {
      code: "COMMANDER_NOT_OWNED",
      command: {
        clientOrderId: "enemy-commander",
        type: "commander_order",
        commanderId: 2,
        action: "hold"
      }
    },
    {
      code: "COMMANDER_NOT_FOUND",
      command: {
        clientOrderId: "missing-commander",
        type: "commander_order",
        commanderId: 999,
        action: "hold"
      }
    }
  ];
  for (const testCase of cases) {
    const result = validateAgentV2Batch(snapshot, "player", batch([
      {
        clientOrderId: "valid-unit",
        type: "unit_order",
        unitIds: [10],
        action: "holdPosition"
      },
      testCase.command
    ]));
    assert.equal(result.ok, false);
    assert.equal(result.accepted.length, 0);
    assert.equal(result.rejected[0].code, testCase.code);
  }

  const deadRaw = rawState();
  deadRaw.commanders.player.dead = true;
  const deadSnapshot = createAgentV2Snapshot(deadRaw, {
    controlledSide: "player",
    agent: agent()
  });
  const dead = validateAgentV2Batch(deadSnapshot, "player", batch([{
    clientOrderId: "dead-commander",
    type: "commander_order",
    action: "hold"
  }]));
  assert.equal(dead.ok, false);
  assert.equal(dead.rejected[0].code, "COMMANDER_DEAD");

  const conflicting = validateAgentV2Batch(snapshot, "player", batch([
    {
      clientOrderId: "commander-first",
      type: "commander_order",
      action: "hold"
    },
    {
      clientOrderId: "commander-second",
      type: "commander_order",
      action: "follow"
    }
  ]));
  assert.equal(conflicting.ok, false);
  assert.equal(conflicting.code, "INVALID_COMMAND_BATCH");
  assert.equal(conflicting.rejected[0].code, "CONFLICTING_COMMANDER_ORDERS");

  const noCommanderRaw = rawState();
  noCommanderRaw.commanders.player = null;
  const noCommanderSnapshot = createAgentV2Snapshot(noCommanderRaw, {
    controlledSide: "player",
    agent: agent()
  });
  const missing = validateAgentV2Batch(noCommanderSnapshot, "player", batch([{
    clientOrderId: "missing-own-commander",
    type: "commander_order",
    action: "hold"
  }]));
  assert.equal(missing.ok, false);
  assert.equal(missing.rejected[0].code, "COMMANDER_NOT_FOUND");
});

test("V2 persistent squads support create, update, order, delete and privacy", () => {
  const snapshot = createAgentV2Snapshot(rawState(), {
    controlledSide: "player",
    agent: agent()
  });
  const emptyRaw = rawState();
  emptyRaw.agentSquads.player["v2-player"] = {};
  const emptySnapshot = createAgentV2Snapshot(emptyRaw, {
    controlledSide: "player",
    agent: agent()
  });
  const management = validateAgentV2Batch(emptySnapshot, "player", batch([
    {
      clientOrderId: "create-left",
      type: "squad_create",
      squadId: "left",
      name: "Left",
      unitIds: [10]
    },
    {
      clientOrderId: "create-right",
      type: "squad_create",
      squadId: "right",
      name: "Right",
      unitIds: [11]
    }
  ]));
  assert.equal(management.ok, true);
  assert.equal(management.accepted.length, 2);

  const overlap = validateAgentV2Batch(emptySnapshot, "player", batch([
    {
      clientOrderId: "create-left-again",
      type: "squad_create",
      squadId: "left-again",
      unitIds: [10]
    },
    {
      clientOrderId: "create-overlap",
      type: "squad_create",
      squadId: "overlap",
      unitIds: [10]
    }
  ]));
  assert.equal(overlap.ok, false);
  assert.equal(overlap.rejected[0].code, "UNIT_ALREADY_IN_SQUAD");

  const squadOrder = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "squad-move",
    type: "squad_order",
    squadId: "guards",
    action: "flank",
    target: { x: 20, z: -12 }
  }]));
  assert.equal(squadOrder.ok, true);
  assert.deepEqual(squadOrder.accepted[0].unitIds, [10, 11]);

  const update = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "update",
    type: "squad_update",
    squadId: "guards",
    name: "New Guards",
    unitIds: [10]
  }]));
  assert.equal(update.ok, true);
  assert.deepEqual(update.accepted[0].unitIds, [10]);

  const remove = validateAgentV2Batch(snapshot, "player", batch([{
    clientOrderId: "delete",
    type: "squad_delete",
    squadId: "guards"
  }]));
  assert.equal(remove.ok, true);

  const rival = createAgentV2Snapshot(rawState(), {
    controlledSide: "player",
    agent: {
      ...agent(),
      agentId: "rival"
    }
  });
  assert.equal(rival.agentSquads.guards, undefined);
  assert.deepEqual(Object.keys(rival.agentSquads), ["hidden"]);
  assert.equal(MAX_AGENT_SQUADS, 16);
});

test("Agent registry supports V1 and V2 identities without protocol switching", () => {
  let tokenNumber = 0;
  const registry = new AgentRegistry({
    tokenFactory: () => `token-v2-${++tokenNumber}`
  });
  const registered = registry.register({
    protocolVersion: 2,
    agentId: "v2-agent",
    name: "V2",
    version: "1",
    strategy: "advanced",
    side: "enemy"
  }, 1000);
  assert.equal(registered.protocolVersion, 2);
  assert.equal(registry.agents.get("v2-agent").protocolVersion, 2);
  const authenticated = registry.authenticate(registered.token, {
    touch: false,
    now: 1001
  });
  assert.equal(authenticated.protocolVersion, 2);
  assert.equal(registry.session(authenticated, 1001).protocolVersion, 2);
  assert.throws(
    () => registry.register({
      protocolVersion: 1,
      agentId: "v2-agent",
      side: "enemy"
    }, {
      authorizedAgent: authenticated,
      now: 1002
    }),
    (error) =>
      error instanceof AgentProtocolError &&
      error.code === "AGENT_PROTOCOL_CONFLICT"
  );
});
