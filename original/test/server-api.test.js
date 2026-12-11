import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  PROJECT_ROOT,
  delay,
  postJson,
  startSnowfieldServer,
  stopProcess
} from "./test-helpers.mjs";

test("M5 real HTTP API delivers 30 commands in 25+5 pages and isolates battles", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const api = `${server.baseUrl}/api`;
  const sessionOne = await postJson(`${api}/session`, {});
  assert.equal(sessionOne.session, "session-1");

  const expectedIds = [];
  for (let index = 1; index <= 30; index += 1) {
    const customId = `custom-command-${index}`;
    expectedIds.push(customId);
    const accepted = await postJson(`${api}/orders`, {
      id: customId,
      type: "order",
      side: index % 2 ? "enemy" : "player",
      group: "infantry",
      action: index % 3 ? "charge" : "hold"
    });
    assert.equal(accepted.accepted.length, 1);
    assert.equal(accepted.accepted[0].id, customId);
    assert.equal(accepted.accepted[0].sequence, index);
    assert.equal(accepted.session, "session-1");
  }

  const firstPage = await fetch(`${api}/orders?after=0&limit=25`).then((response) => response.json());
  assert.equal(firstPage.orders.length, 25);
  assert.equal(firstPage.cursor, 25);
  assert.equal(firstPage.latestSequence, 30);

  const secondPage = await fetch(`${api}/orders?after=${firstPage.cursor}&limit=25`).then((response) => response.json());
  assert.equal(secondPage.orders.length, 5);
  assert.equal(secondPage.cursor, 30);
  assert.equal(secondPage.latestSequence, 30);

  const ids = [...firstPage.orders, ...secondPage.orders].map((order) => order.id);
  assert.deepEqual(ids, expectedIds);
  assert.equal(new Set(ids).size, 30);

  const sessionTwo = await postJson(`${api}/session`, {});
  assert.equal(sessionTwo.session, "session-2");
  const noReplay = await fetch(`${api}/orders?after=0&limit=25`).then((response) => response.json());
  assert.equal(noReplay.orders.length, 0);
  assert.equal(noReplay.session, "session-2");

  const newBattleOrder = await postJson(`${api}/orders`, {
    type: "order",
    side: "enemy",
    group: "cavalry",
    action: "flank"
  });
  assert.equal(newBattleOrder.accepted[0].sequence, 31);
  assert.equal(newBattleOrder.accepted[0].session, "session-2");
  const current = await fetch(`${api}/orders?after=0&limit=25`).then((response) => response.json());
  assert.equal(current.orders.length, 1);
  assert.equal(current.orders[0].sequence, 31);
  assert.equal(current.orders[0].id, "order-31");
});

test("existing external-agent example starts and posts a control command", {
  timeout: 20000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const agent = spawn(process.execPath, ["external-agent.mjs"], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      SNOWFIELD_API: `${server.baseUrl}/api`,
      SNOWFIELD_SIDE: "enemy"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(() => stopProcess(agent));

  let page;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    page = await fetch(`${server.baseUrl}/api/orders?after=0&limit=25`).then((response) => response.json());
    if (page.orders.length > 0) break;
    await delay(100);
  }
  assert.ok(page.orders.length > 0, "external agent did not submit a command");
  assert.equal(page.orders[0].type, "setcontrol");
  assert.equal(page.orders[0].side, "enemy");
  assert.equal(page.orders[0].mode, "external");
});
