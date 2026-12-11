import test from "node:test";
import assert from "node:assert/strict";
import {
  jsonRequest,
  postJson,
  startSnowfieldServer
} from "./test-helpers.mjs";

function stateFor(battleId, control = { player: "external", enemy: "external" }) {
  return {
    battleId,
    phase: "battle",
    elapsed: 8,
    tick: 240,
    battlefieldSize: { width: 180, depth: 180 },
    control,
    casualties: { player: 0, enemy: 0 },
    formationQuality: { player: 0.82, enemy: 0.74 },
    orders: {
      player: { infantry: { action: "hold", version: 2 } },
      enemy: {}
    },
    unitOrders: {
      player: {},
      enemy: {}
    },
    manualControl: {
      player: [12],
      enemy: []
    },
    agentSquads: {
      battleId,
      player: {},
      enemy: {}
    },
    commanders: {
      player: { id: 1, x: 0, z: 30, hp: 210, maxHp: 210, dead: false },
      enemy: { id: 2, x: 0, z: -30, hp: 210, maxHp: 210, dead: false }
    },
    units: [
      {
        id: 10,
        side: "player",
        type: "spear",
        group: "infantry",
        x: -8,
        z: 20,
        hp: 95,
        maxHp: 95,
        formation: "line",
        formationTarget: { x: -8, z: 20 },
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
        x: -2,
        z: 22,
        hp: 68,
        maxHp: 68,
        formation: "line",
        formationTarget: { x: -2, z: 22 },
        facing: { x: 0, z: -1 },
        ammo: 40,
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
        z: 21,
        hp: 178,
        maxHp: 178,
        formation: "line",
        formationTarget: { x: 4, z: 21 },
        facing: { x: 0, z: -1 },
        ammo: 0,
        maxAmmo: null,
        speed: 0,
        dead: false
      },
      {
        id: 20,
        side: "enemy",
        type: "sword",
        group: "infantry",
        x: -4,
        z: -16,
        hp: 178,
        maxHp: 178,
        formation: "wedge",
        formationTarget: { x: -4, z: -16 },
        facing: { x: 0, z: 1 },
        ammo: 0,
        maxAmmo: null,
        speed: 0,
        dead: false
      },
      {
        id: 21,
        side: "enemy",
        type: "lancer",
        group: "cavalry",
        x: 8,
        z: -18,
        hp: 132,
        maxHp: 132,
        formation: "wedge",
        formationTarget: { x: 8, z: -18 },
        facing: { x: 0, z: 1 },
        ammo: 0,
        maxAmmo: null,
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

function headers(token, version = 2) {
  return {
    authorization: `Bearer ${token}`,
    "x-snowfield-protocol": String(version)
  };
}

async function postAgent(url, token, version, body) {
  return jsonRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers(token, version)
    },
    body: JSON.stringify(body)
  });
}

test("Agent V2 registers, observes unit control state and queues unit commands", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  await postJson(`${api}/state`, stateFor(session.session));

  const registered = await postJson(`${api}/agent/v2/register`, {
    protocolVersion: 2,
    agentId: "v2-player",
    name: "Advanced Player",
    version: "1.0.0",
    strategy: "advanced-squad-commander",
    side: "player"
  });
  assert.ok(registered.token);
  assert.equal(registered.protocolVersion, 2);

  const observationResponse = await fetch(`${api}/agent/v2/state`, {
    headers: headers(registered.token)
  });
  assert.equal(observationResponse.status, 200);
  const observation = await observationResponse.json();
  assert.equal(observation.snapshot.protocol.version, 2);
  assert.equal(observation.snapshot.units[0].formationTarget.z, 20);
  assert.equal(observation.snapshot.units[0].manualControlLocked, false);
  assert.equal(
    observation.snapshot.units.find((unit) => unit.id === 12).manualControlLocked,
    true
  );
  assert.equal(observation.snapshot.capabilities.unitOrders, true);

  const batch = {
    protocolVersion: 2,
    battleId: session.session,
    batchId: "v2-batch-1",
    commands: [
      {
        clientOrderId: "spear-advance",
        type: "unit_order",
        unitIds: [10],
        action: "advance",
        target: { x: -6, z: 6 }
      },
      {
        clientOrderId: "archer-fire",
        type: "unit_order",
        unitIds: [11],
        action: "volley",
        target: { x: 0, z: -18, priority: "lancer", radius: 20 }
      },
      {
        clientOrderId: "mixed-square",
        type: "unit_formation",
        unitIds: [10, 11],
        formation: "square"
      },
      {
        clientOrderId: "create-guards",
        type: "squad_create",
        squadId: "guards",
        name: "Guards",
        unitIds: [10, 11]
      }
    ]
  };
  const submitted = await postAgent(
    `${api}/agent/v2/orders`,
    registered.token,
    2,
    batch
  );
  assert.equal(submitted.ok, true);
  assert.equal(submitted.accepted.length, 4);
  assert.equal(submitted.executionStatus, "queued");
  assert.equal(submitted.atomic, true);

  const duplicate = await postAgent(
    `${api}/agent/v2/orders`,
    registered.token,
    2,
    batch
  );
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.latestSequence, submitted.latestSequence);

  const conflict = await fetch(`${api}/agent/v2/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers(registered.token)
    },
    body: JSON.stringify({
      ...batch,
      batchId: "v2-batch-conflict",
      commands: [{
        clientOrderId: "spear-advance",
        type: "unit_order",
        unitIds: [10],
        action: "retreat",
        target: { x: -6, z: 30 }
      }]
    })
  });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "DUPLICATE_ORDER_ID");

  const queue = await fetch(`${api}/orders?after=0&limit=20`)
    .then((response) => response.json());
  assert.equal(queue.orders.length, 4);
  assert.equal(queue.orders.every((order) => order.agentProtocolVersion === 2), true);
  assert.deepEqual(queue.orders[0].unitIds, [10]);

  const invalid = await fetch(`${api}/agent/v2/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers(registered.token)
    },
    body: JSON.stringify({
      protocolVersion: 2,
      battleId: session.session,
      batchId: "v2-invalid-atomic",
      commands: [
        {
          clientOrderId: "valid",
          type: "unit_order",
          unitIds: [10],
          action: "holdPosition"
        },
        {
          clientOrderId: "enemy",
          type: "unit_order",
          unitIds: [20],
          action: "holdPosition"
        }
      ]
    })
  });
  assert.equal(invalid.status, 400);
  const invalidPayload = await invalid.json();
  assert.equal(invalidPayload.code, "INVALID_COMMAND_BATCH");
  assert.equal(invalidPayload.accepted.length, 0);
  assert.equal(invalidPayload.rejected[0].code, "UNIT_SIDE_MISMATCH");
});

test("Agent V2 accepts mixed commander and unit batches for both sides", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  await postJson(`${api}/state`, stateFor(session.session));

  const player = await postJson(`${api}/agent/v2/register`, {
    protocolVersion: 2,
    agentId: "v2-commander-player",
    name: "V2 Commander Player",
    version: "1.0.0",
    strategy: "commander-test",
    side: "player"
  });
  const enemy = await postJson(`${api}/agent/v2/register`, {
    protocolVersion: 2,
    agentId: "v2-commander-enemy",
    name: "V2 Commander Enemy",
    version: "1.0.0",
    strategy: "commander-test",
    side: "enemy"
  });

  const playerBatch = {
    protocolVersion: 2,
    battleId: session.session,
    batchId: "commander-mixed-player",
    commands: [
      {
        clientOrderId: "commander-player-move",
        type: "commander_order",
        commanderId: 1,
        action: "move",
        target: { x: 6, z: 12 }
      },
      {
        clientOrderId: "player-spear-advance",
        type: "unit_order",
        unitIds: [10],
        action: "advance",
        target: { x: -4, z: 8 }
      },
      {
        clientOrderId: "player-create-guard",
        type: "squad_create",
        squadId: "player-guard",
        unitIds: [10, 11]
      }
    ]
  };
  const submitted = await postAgent(
    `${api}/agent/v2/orders`,
    player.token,
    2,
    playerBatch
  );
  assert.equal(submitted.ok, true);
  assert.equal(submitted.accepted.length, 3);
  assert.equal(submitted.accepted[0].type, "commander_order");
  assert.equal(submitted.accepted[0].commanderId, 1);
  assert.deepEqual(submitted.accepted[0].target, { x: 6, z: 12 });

  const enemyResult = await postAgent(
    `${api}/agent/v2/orders`,
    enemy.token,
    2,
    {
      protocolVersion: 2,
      battleId: session.session,
      batchId: "commander-enemy",
      commands: [{
        clientOrderId: "commander-enemy-move",
        type: "commander_order",
        commanderId: 2,
        action: "move",
        target: { x: -6, z: -12 }
      }]
    }
  );
  assert.equal(enemyResult.ok, true);
  assert.equal(enemyResult.accepted[0].commanderId, 2);

  const crossSideResponse = await fetch(`${api}/agent/v2/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers(player.token)
    },
    body: JSON.stringify({
      protocolVersion: 2,
      battleId: session.session,
      batchId: "commander-cross-side",
      commands: [{
        clientOrderId: "commander-enemy-from-player",
        type: "commander_order",
        commanderId: 2,
        action: "hold"
      }]
    })
  });
  assert.equal(crossSideResponse.status, 400);
  const crossSide = await crossSideResponse.json();
  assert.equal(crossSide.code, "INVALID_COMMAND_BATCH");
  assert.equal(crossSide.rejected[0].code, "COMMANDER_NOT_OWNED");

  const queue = await fetch(`${api}/orders?after=0&limit=20`)
    .then((response) => response.json());
  assert.equal(queue.orders.length, 4);
  assert.equal(queue.orders.filter((order) =>
    order.agentProtocolVersion === 2 && order.type === "commander_order"
  ).length, 2);

  const endedState = stateFor(session.session);
  endedState.phase = "result";
  await postJson(`${api}/state`, endedState);
  const ended = await fetch(`${api}/agent/v2/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers(player.token)
    },
    body: JSON.stringify({
      protocolVersion: 2,
      battleId: session.session,
      batchId: "commander-after-battle",
      commands: [{
        clientOrderId: "commander-after-battle",
        type: "commander_order",
        action: "hold"
      }]
    })
  });
  assert.equal(ended.status, 409);
  assert.equal((await ended.json()).code, "BATTLE_ENDED");
});

test("V1 and V2 routes enforce their registered protocol and keep tokens separate", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  await postJson(`${api}/state`, stateFor(session.session));

  const v1 = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "v1-agent",
    name: "V1",
    version: "1",
    strategy: "defensive",
    side: "player"
  });
  const v2 = await postJson(`${api}/agent/v2/register`, {
    protocolVersion: 2,
    agentId: "v2-agent",
    name: "V2",
    version: "1",
    strategy: "advanced",
    side: "enemy"
  });

  const v1OnV2State = await fetch(`${api}/agent/v2/state`, {
    headers: headers(v1.token)
  });
  assert.equal(v1OnV2State.status, 409);
  assert.equal((await v1OnV2State.json()).code, "PROTOCOL_VERSION_MISMATCH");

  const v2OnV1State = await fetch(`${api}/agent/v1/state`, {
    headers: headers(v2.token, 1)
  });
  assert.equal(v2OnV1State.status, 409);
  assert.equal((await v2OnV1State.json()).code, "PROTOCOL_VERSION_MISMATCH");

  const sessions = await fetch(`${api}/agent/v1/sessions`)
    .then((response) => response.json());
  assert.equal(
    sessions.agents.find((agent) => agent.agentId === "v1-agent").protocolVersion,
    1
  );
  assert.equal(
    sessions.agents.find((agent) => agent.agentId === "v2-agent").protocolVersion,
    2
  );

  const wrongRegistration = await fetch(`${api}/agent/v2/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-snowfield-protocol": "1"
    },
    body: JSON.stringify({
      protocolVersion: 1,
      agentId: "wrong-route",
      side: "player"
    })
  });
  assert.equal(wrongRegistration.status, 400);
  assert.equal(
    (await wrongRegistration.json()).code,
    "PROTOCOL_VERSION_MISMATCH"
  );
});

test("two V2 Agents queue independent command sets on opposing sides", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  await postJson(`${api}/state`, stateFor(session.session));
  const player = await postJson(`${api}/agent/v2/register`, {
    protocolVersion: 2,
    agentId: "v2-player-duel",
    name: "Player V2",
    version: "1",
    strategy: "advanced",
    side: "player"
  });
  const enemy = await postJson(`${api}/agent/v2/register`, {
    protocolVersion: 2,
    agentId: "v2-enemy-duel",
    name: "Enemy V2",
    version: "1",
    strategy: "advanced",
    side: "enemy"
  });
  const playerResult = await postAgent(
    `${api}/agent/v2/orders`,
    player.token,
    2,
    {
      protocolVersion: 2,
      battleId: session.session,
      batchId: "p-v2",
      commands: [{
        clientOrderId: "p-move",
        type: "unit_order",
        unitIds: [10],
        action: "move",
        target: { x: 2, z: 12 }
      }]
    }
  );
  const enemyResult = await postAgent(
    `${api}/agent/v2/orders`,
    enemy.token,
    2,
    {
      protocolVersion: 2,
      battleId: session.session,
      batchId: "e-v2",
      commands: [{
        clientOrderId: "e-flank",
        type: "unit_order",
        unitIds: [21],
        action: "flank",
        target: { x: 16, z: -8 }
      }]
    }
  );
  assert.equal(playerResult.ok, true);
  assert.equal(enemyResult.ok, true);
  const queue = await fetch(`${api}/orders?after=0&limit=10`)
    .then((response) => response.json());
  assert.equal(
    queue.orders.some((order) => order.agentId === "v2-player-duel"),
    true
  );
  assert.equal(
    queue.orders.some((order) => order.agentId === "v2-enemy-duel"),
    true
  );
});
