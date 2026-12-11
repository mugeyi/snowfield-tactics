import test from "node:test";
import assert from "node:assert/strict";
import {
  postJson,
  startSnowfieldServer
} from "./test-helpers.mjs";

function p95(values) {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length * 0.95)];
}

function battleState(battleId) {
  return {
    battleId,
    phase: "battle",
    elapsed: 1,
    tick: 30,
    battlefieldSize: { width: 180, depth: 180 },
    control: { player: "external", enemy: "external" },
    casualties: { player: 0, enemy: 0 },
    formationQuality: { player: 1, enemy: 1 },
    orders: { player: {}, enemy: {} },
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
        x: 0,
        z: 20,
        hp: 95,
        maxHp: 95,
        formation: "line",
        ammo: 0,
        speed: 0,
        dead: false
      },
      {
        id: 11,
        side: "enemy",
        type: "sword",
        group: "infantry",
        x: 0,
        z: -20,
        hp: 178,
        maxHp: 178,
        formation: "line",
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

test("Agent API batch submission and observation latency stays bounded", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const session = await postJson(`${api}/session`, {});
  const registration = await postJson(`${api}/agent/v1/register`, {
    protocolVersion: 1,
    agentId: "performance-agent",
    name: "Performance Agent",
    version: "1",
    side: "player"
  });
  await postJson(`${api}/state`, battleState(session.session));
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${registration.token}`,
    "x-snowfield-protocol": "1"
  };

  const orderLatencies = [];
  for (let index = 0; index < 20; index += 1) {
    const started = performance.now();
    const response = await fetch(`${api}/agent/v1/orders`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        protocolVersion: 1,
        battleId: session.session,
        batchId: `perf-batch-${index}`,
        commands: [{
          clientOrderId: `perf-order-${index}`,
          type: "order",
          group: "infantry",
          action: "hold"
        }]
      })
    });
    assert.equal(response.status, 202);
    await response.text();
    orderLatencies.push(performance.now() - started);
  }
  const observationLatencies = [];
  for (let index = 0; index < 20; index += 1) {
    const started = performance.now();
    const response = await fetch(`${api}/agent/v1/state`, { headers });
    assert.equal(response.status, 200);
    await response.text();
    observationLatencies.push(performance.now() - started);
  }
  assert.ok(p95(orderLatencies) < 500, `order p95=${p95(orderLatencies)}ms`);
  assert.ok(p95(observationLatencies) < 500, `state p95=${p95(observationLatencies)}ms`);
});
