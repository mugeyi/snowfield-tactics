import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROJECT_ROOT,
  delay,
  postJson,
  startSnowfieldServer,
  stopProcess
} from "./test-helpers.mjs";

function state(battleId) {
  return {
    battleId,
    phase: "battle",
    elapsed: 4,
    tick: 120,
    battlefieldSize: { width: 180, depth: 180 },
    control: { player: "external", enemy: "external" },
    casualties: { player: 0, enemy: 0 },
    formationQuality: { player: 0.8, enemy: 0.75 },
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
        x: -10,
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
        side: "player",
        type: "archer",
        group: "archer",
        x: 0,
        z: 24,
        hp: 68,
        maxHp: 68,
        formation: "line",
        ammo: 40,
        speed: 0,
        dead: false
      },
      {
        id: 12,
        side: "enemy",
        type: "sword",
        group: "infantry",
        x: 10,
        z: -14,
        hp: 178,
        maxHp: 178,
        formation: "wedge",
        ammo: 0,
        speed: 0,
        dead: false
      },
      {
        id: 13,
        side: "enemy",
        type: "horsearcher",
        group: "cavalry",
        x: 15,
        z: -18,
        hp: 106,
        maxHp: 106,
        formation: "loose",
        ammo: 40,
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

function spawnAgent(server, {
  side,
  strategy,
  strategyModule,
  agentId,
  once = true
}) {
  const tokenFile = join(
    tmpdir(),
    "snowfield-agent-tokens",
    `${server.port}-${agentId}.token`
  );
  return spawn(process.execPath, [
    "agents/runtime/run-agent.mjs",
    `--api=${server.baseUrl}`,
    `--side=${side}`,
    ...(strategyModule
      ? [`--strategy-module=${strategyModule}`]
      : [`--strategy=${strategy}`]),
    `--agent-id=${agentId}`,
    `--token-file=${tokenFile}`,
    "--decision-ms=250",
    ...(once ? ["--once"] : [])
  ], {
    cwd: PROJECT_ROOT,
    stdio: ["ignore", "pipe", "pipe"]
  });
}

async function waitForOrders(server, minimum, timeoutMs = 8000, predicate = null) {
  const started = Date.now();
  let page;
  while (Date.now() - started < timeoutMs) {
    page = await fetch(`${server.baseUrl}/api/orders?after=0&limit=100`)
      .then((response) => response.json());
    if (page.orders.length >= minimum && (!predicate || predicate(page))) return page;
    await delay(100);
  }
  return page;
}

test("two independent built-in Agent processes command opposing armies", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const session = await postJson(`${server.baseUrl}/api/session`, {});
  await postJson(`${server.baseUrl}/api/state`, state(session.session));

  const defensive = spawnAgent(server, {
    side: "player",
    strategy: "defensive",
    agentId: "runtime-defensive"
  });
  const aggressive = spawnAgent(server, {
    side: "enemy",
    strategy: "aggressive",
    agentId: "runtime-aggressive"
  });
  t.after(() => stopProcess(defensive));
  t.after(() => stopProcess(aggressive));

  const page = await waitForOrders(server, 4, 8000, (candidate) =>
    candidate.orders.some((order) => order.agentId === "runtime-defensive") &&
    candidate.orders.some((order) => order.agentId === "runtime-aggressive") &&
    candidate.orders.some((order) =>
      order.agentId === "runtime-defensive" &&
      order.group === "commander"
    )
  );
  assert.ok(page.orders.length >= 4);
  assert.ok(page.orders.some((order) => order.agentId === "runtime-defensive"));
  assert.ok(page.orders.some((order) => order.agentId === "runtime-aggressive"));
  assert.ok(page.orders.some((order) =>
    order.agentId === "runtime-defensive" &&
    order.group === "commander"
  ));
  await Promise.all([stopProcess(defensive), stopProcess(aggressive)]);

  const sessions = await fetch(`${server.baseUrl}/api/agent/v1/sessions`)
    .then((response) => response.json());
  assert.equal(sessions.bindings.player, "runtime-defensive");
  assert.equal(sessions.bindings.enemy, "runtime-aggressive");
});

test("an Agent crash does not stop the server and reconnect can resume control", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const session = await postJson(`${server.baseUrl}/api/session`, {});
  await postJson(`${server.baseUrl}/api/state`, state(session.session));

  const first = spawnAgent(server, {
    side: "player",
    strategy: "evasive",
    agentId: "reconnect-agent",
    once: false
  });
  t.after(() => stopProcess(first));
  await waitForOrders(server, 1);
  first.kill("SIGKILL");
  await delay(250);

  const health = await fetch(`${server.baseUrl}/api/health`).then((response) => response.json());
  assert.equal(health.ok, true);

  const second = spawnAgent(server, {
    side: "player",
    strategy: "evasive",
    agentId: "reconnect-agent",
    once: true
  });
  t.after(() => stopProcess(second));
  const resumedPage = await waitForOrders(server, 2);
  assert.ok(resumedPage.orders.length >= 2);
  const sessions = await fetch(`${server.baseUrl}/api/agent/v1/sessions`)
    .then((response) => response.json());
  const resumed = sessions.agents.find((agent) => agent.agentId === "reconnect-agent");
  assert.equal(resumed.side, "player");
  assert.equal(resumed.version, "1.0.0");
});

test("async strategy runs in the Agent process while the battle server stays responsive", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const session = await postJson(`${server.baseUrl}/api/session`, {});
  await postJson(`${server.baseUrl}/api/state`, state(session.session));

  const agent = spawnAgent(server, {
    side: "player",
    strategyModule: "test/fixtures/async-strategy.mjs",
    agentId: "async-runtime-agent",
    once: true
  });
  t.after(() => stopProcess(agent));
  const page = await waitForOrders(server, 1);
  assert.ok(page.orders.some((order) =>
    order.agentId === "async-runtime-agent" &&
    order.group === "commander" &&
    order.action === "move"
  ));
  const health = await fetch(`${server.baseUrl}/api/health`).then((response) => response.json());
  assert.equal(health.ok, true);
});
