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
    elapsed: 6,
    tick: 180,
    battlefieldSize: { width: 180, depth: 180 },
    control,
    casualties: { player: 0, enemy: 0 },
    formationQuality: { player: 0.8, enemy: 0.7 },
    orders: { player: {}, enemy: {} },
    commanders: {
      player: { id: 1, x: 0, z: 30, hp: 210, maxHp: 210, dead: false },
      enemy: { id: 2, x: 0, z: -30, hp: 210, maxHp: 210, dead: false }
    },
    units: [
      {
        id: 10,
        side: "player",
        type: "archer",
        group: "archer",
        x: -2,
        z: 20,
        hp: 68,
        maxHp: 68,
        formation: "line",
        ammo: 40,
        speed: 0,
        dead: false
      },
      {
        id: 11,
        side: "enemy",
        type: "sword",
        group: "infantry",
        x: 2,
        z: -15,
        hp: 178,
        maxHp: 178,
        formation: "wedge",
        ammo: 0,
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

function auth(token) {
  return {
    authorization: `Bearer ${token}`,
    "x-snowfield-protocol": "1"
  };
}

async function postAgent(url, token, body) {
  return jsonRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...auth(token)
    },
    body: JSON.stringify(body)
  });
}

test("Agent V1 API authenticates, observes, validates and deduplicates batches", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});

  const registered = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "agent-a",
    name: "Defensive A",
    version: "1.0.0",
    strategy: "defensive",
    side: "player"
  });
  assert.ok(registered.token);
  assert.equal(registered.bound, true);
  const token = registered.token;

  await postJson(`${api}/state`, stateFor(session.session));
  const observationResponse = await fetch(`${api}/agent/v1/state`, {
    headers: auth(token)
  });
  assert.equal(observationResponse.status, 200);
  const observation = await observationResponse.json();
  assert.equal(observation.snapshot.protocol.version, 1);
  assert.equal(observation.snapshot.controlledSide, "player");
  assert.equal(observation.snapshot.sides.enemy.alive, 1);
  assert.equal(observation.snapshot.observation.fogOfWar, false);

  const batch = {
    protocolVersion: 1,
    battleId: session.session,
    batchId: "batch-001",
    commands: [
      {
        clientOrderId: "archer-volley",
        type: "order",
        side: "player",
        group: "archer",
        action: "volley",
        priority: 5,
        target: { x: 2, z: -15, priority: "infantry", radius: 12 }
      },
      {
        clientOrderId: "spear-wall",
        type: "order",
        group: "spear",
        action: "hold",
        priority: 1
      },
      {
        clientOrderId: "formation",
        type: "formation",
        group: "infantry",
        formation: "line",
        priority: 3
      },
      {
        clientOrderId: "commander-move",
        type: "order",
        group: "commander",
        action: "move",
        priority: 7,
        target: { x: 8, z: 24 }
      }
    ]
  };
  const submitted = await postAgent(`${api}/agent/v1/orders`, token, batch);
  assert.equal(submitted.ok, true);
  assert.equal(submitted.accepted.length, 4);
  const firstSequence = submitted.latestSequence;

  const duplicate = await postAgent(`${api}/agent/v1/orders`, token, batch);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.latestSequence, firstSequence);

  const queue = await fetch(`${api}/orders?after=0&limit=20`).then((response) => response.json());
  assert.equal(queue.orders.length, 4);
  assert.deepEqual(queue.orders.map((order) => order.clientOrderId), [
    "spear-wall",
    "formation",
    "archer-volley",
    "commander-move"
  ]);

  const forbiddenMutation = await postAgent(`${api}/agent/v1/orders`, token, {
    protocolVersion: 1,
    battleId: session.session,
    batchId: "batch-mutate",
    commands: [{
      clientOrderId: "hack",
      type: "set-unit",
      unitId: 11,
      hp: 0
    }]
  }).catch((error) => error);
  assert.match(forbiddenMutation.message, /400/);

  const sessions = await fetch(`${api}/agent/v1/sessions`).then((response) => response.json());
  assert.equal(sessions.agents[0].agentId, "agent-a");
  assert.equal(sessions.agents[0].lastOrderAt !== null, true);
});

test("Agent V1 rejects wrong side, stale sessions, protocol mismatch and post-battle orders", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;

  const mismatch = await fetch(`${api}/agent/v1/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      protocolVersion: 99,
      agentId: "version-agent",
      side: "player"
    })
  });
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).code, "PROTOCOL_VERSION_MISMATCH");

  const session = await postJson(`${api}/session`, {});
  const registration = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "player-bot",
    name: "Player Bot",
    version: "1",
    side: "player"
  });
  await postJson(`${api}/state`, stateFor(session.session, {
    player: "external",
    enemy: "cpu"
  }));
  const stateProtocolMismatch = await fetch(`${api}/agent/v1/state`, {
    headers: {
      authorization: `Bearer ${registration.token}`,
      "x-snowfield-protocol": "2"
    }
  });
  assert.equal(stateProtocolMismatch.status, 400);
  assert.equal((await stateProtocolMismatch.json()).code, "PROTOCOL_VERSION_MISMATCH");

  const wrongSide = await fetch(`${api}/agent/v1/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...auth(registration.token)
    },
    body: JSON.stringify({
      protocolVersion: 1,
      battleId: session.session,
      batchId: "wrong-side",
      commands: [{
        clientOrderId: "bad",
        type: "order",
        side: "enemy",
        group: "all",
        action: "charge"
      }]
    })
  });
  assert.equal(wrongSide.status, 400);
  assert.equal((await wrongSide.json()).code, "NO_VALID_COMMANDS");

  const stale = await fetch(`${api}/agent/v1/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...auth(registration.token)
    },
    body: JSON.stringify({
      protocolVersion: 1,
      battleId: "session-old",
      batchId: "stale",
      commands: [{
        clientOrderId: "stale",
        type: "order",
        group: "all",
        action: "hold"
      }]
    })
  });
  assert.equal(stale.status, 400);
  assert.equal((await stale.json()).code, "STALE_BATTLE_SESSION");

  const endedState = stateFor(session.session);
  endedState.phase = "result";
  await postJson(`${api}/state`, endedState);
  const ended = await fetch(`${api}/agent/v1/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...auth(registration.token)
    },
    body: JSON.stringify({
      protocolVersion: 1,
      battleId: session.session,
      batchId: "ended",
      commands: [{
        clientOrderId: "ended",
        type: "order",
        group: "all",
        action: "hold"
      }]
    })
  });
  assert.equal(ended.status, 409);
  assert.equal((await ended.json()).code, "BATTLE_ENDED");
});

test("two separate Agents can simultaneously command opposing sides", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  const playerAgent = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "defensive-a",
    name: "Defensive A",
    version: "1",
    strategy: "defensive",
    side: "player"
  });
  const enemyAgent = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "aggressive-b",
    name: "Aggressive B",
    version: "1",
    strategy: "aggressive",
    side: "enemy"
  });
  await postJson(`${api}/state`, stateFor(session.session));

  const playerResult = await postAgent(`${api}/agent/v1/orders`, playerAgent.token, {
    protocolVersion: 1,
    battleId: session.session,
    batchId: "p-1",
    commands: [{
      clientOrderId: "p-1",
      type: "order",
      group: "archer",
      action: "volley",
      target: { priority: "cavalry" }
    }]
  });
  const enemyResult = await postAgent(`${api}/agent/v1/orders`, enemyAgent.token, {
    protocolVersion: 1,
    battleId: session.session,
    batchId: "e-1",
    commands: [{
      clientOrderId: "e-1",
      type: "order",
      group: "infantry",
      action: "charge"
    }]
  });
  assert.equal(playerResult.accepted[0].clientOrderId, "p-1");
  assert.equal(enemyResult.accepted[0].clientOrderId, "e-1");
  const sessions = await fetch(`${api}/agent/v1/sessions`).then((response) => response.json());
  assert.equal(sessions.bindings.player, "defensive-a");
  assert.equal(sessions.bindings.enemy, "aggressive-b");

  const disconnected = await jsonRequest(`${api}/agent/v1/disconnect`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...auth(playerAgent.token)
    },
    body: "{}"
  });
  assert.equal(disconnected.status, "disconnected");
  const resumed = await jsonRequest(`${api}/agent/v1/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...auth(playerAgent.token)
    },
    body: JSON.stringify({
      protocolVersion: 1,
      agentId: "defensive-a",
      name: "Defensive A",
      version: "1.1",
      strategy: "defensive",
      side: "player"
    })
  });
  assert.equal(resumed.token, undefined);
  assert.equal(resumed.status, "online");
});

test("battle records save, list and load through the replay API", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const record = {
    format: "snowfield-replay-v1",
    battleId: "session-replay",
    seed: 1234,
    duration: 2.5,
    controls: { player: "manual", enemy: "external" },
    agents: {
      player: null,
      enemy: { agentId: "enemy-a", name: "Enemy A", version: "1" }
    },
    initial: {
      playerRoster: { spear: 1 },
      enemyRoster: { sword: 1 }
    },
    commands: [{
      time: 0.5,
      side: "enemy",
      group: "infantry",
      action: "charge"
    }],
    events: [{
      type: "command",
      time: 0.5,
      side: "enemy",
      group: "infantry",
      action: "charge"
    }],
    frames: [
      { time: 0, tick: 0, units: [[1, 0, 20, 95, 0, 0]] },
      { time: 2.5, tick: 75, units: [[1, 0, 10, 70, 0, 0]] }
    ],
    result: {
      outcome: "enemy",
      reason: "test"
    }
  };
  const saved = await postJson(`${server.baseUrl}/api/replays`, record);
  assert.ok(saved.replayId);
  const list = await fetch(`${server.baseUrl}/api/replays`).then((response) => response.json());
  assert.ok(list.replays.some((replay) => replay.replayId === saved.replayId));
  const loaded = await fetch(`${server.baseUrl}/api/replays/${saved.replayId}`)
    .then((response) => response.json());
  assert.equal(loaded.replay.battleId, "session-replay");
  assert.equal(loaded.replay.frames.length, 2);
  assert.equal(loaded.replay.result.outcome, "enemy");
});

test("Agent batch frequency is bounded without blocking the battle server", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  const registration = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "rate-agent",
    name: "Rate Agent",
    version: "1",
    side: "player"
  });
  await postJson(`${api}/state`, stateFor(session.session, {
    player: "external",
    enemy: "cpu"
  }));

  let lastStatus = 0;
  let lastPayload;
  for (let index = 0; index < 31; index += 1) {
    const response = await fetch(`${api}/agent/v1/orders`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...auth(registration.token)
      },
      body: JSON.stringify({
        protocolVersion: 1,
        battleId: session.session,
        batchId: `rate-${index}`,
        commands: [{
          clientOrderId: `rate-order-${index}`,
          type: "order",
          group: "all",
          action: "hold"
        }]
      })
    });
    lastStatus = response.status;
    lastPayload = await response.json();
  }
  assert.equal(lastStatus, 429);
  assert.equal(lastPayload.code, "AGENT_RATE_LIMIT");
  const health = await fetch(`${api}/health`).then((response) => response.json());
  assert.equal(health.ok, true);
});

test("Agent tokens cannot be reclaimed and control writes require local authorization", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  const registration = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "secure-agent",
    name: "Secure Agent",
    version: "1",
    side: "player"
  });
  const originalToken = registration.token;

  const duplicateRegistration = await fetch(`${api}/agent/v1/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      protocolVersion: 1,
      agentId: "secure-agent",
      name: "Impostor",
      version: "9",
      side: "player"
    })
  });
  assert.equal(duplicateRegistration.status, 409);
  assert.equal((await duplicateRegistration.json()).code, "AGENT_ALREADY_REGISTERED");

  await postJson(`${api}/state`, stateFor(session.session, {
    player: "external",
    enemy: "cpu"
  }));
  const queryToken = await fetch(
    `${api}/agent/v1/state?token=${encodeURIComponent(originalToken)}`,
    { headers: { "x-snowfield-protocol": "1" } }
  );
  assert.equal(queryToken.status, 401);

  const unsignedControlWrite = await fetch(`${api}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(stateFor(session.session))
  });
  assert.equal(unsignedControlWrite.status, 401);
  assert.equal((await unsignedControlWrite.json()).code, "CONTROL_UNAUTHORIZED");

  const deniedOrigin = await fetch(`${api}/capabilities`, {
    headers: { origin: "http://evil.example" }
  });
  assert.equal(deniedOrigin.status, 403);
  assert.equal((await deniedOrigin.json()).code, "ORIGIN_NOT_ALLOWED");

  const allowedOrigin = await fetch(`${api}/capabilities`, {
    headers: { origin: server.baseUrl }
  });
  assert.equal(allowedOrigin.status, 200);
  assert.equal(
    allowedOrigin.headers.get("access-control-allow-origin"),
    server.baseUrl
  );

  const deniedRotation = await fetch(`${api}/admin/agent/v1/rotate-token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agentId: "secure-agent" })
  });
  assert.equal(deniedRotation.status, 401);
  assert.equal((await deniedRotation.json()).code, "ADMIN_UNAUTHORIZED");

  const rotatedResponse = await fetch(`${api}/admin/agent/v1/rotate-token`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-snowfield-admin-key": "test-admin-key"
    },
    body: JSON.stringify({ agentId: "secure-agent" })
  });
  assert.equal(rotatedResponse.status, 200);
  const rotated = await rotatedResponse.json();
  assert.notEqual(rotated.token, originalToken);

  const oldTokenState = await fetch(`${api}/agent/v1/state`, {
    headers: auth(originalToken)
  });
  assert.equal(oldTokenState.status, 401);
  const newTokenState = await fetch(`${api}/agent/v1/state`, {
    headers: auth(rotated.token)
  });
  assert.equal(newTokenState.status, 200);
});
