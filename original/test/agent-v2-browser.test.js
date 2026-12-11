import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROJECT_ROOT,
  delay,
  getFreePort,
  postJson,
  startSnowfieldServer,
  stopProcess
} from "./test-helpers.mjs";

const BROWSER_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
];

function findBrowserExecutable() {
  const direct = BROWSER_CANDIDATES.find(existsSync);
  if (direct) return direct;
  const edgeRoot = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application";
  if (!existsSync(edgeRoot)) return null;
  const versions = readdirSync(edgeRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(entry.name))
    .map((entry) => entry.name)
    .sort((first, second) => second.localeCompare(first, "en", { numeric: true }));
  for (const version of versions) {
    const executable = join(edgeRoot, version, "msedge.exe");
    if (existsSync(executable)) return executable;
  }
  return existsSync(join(edgeRoot, "msedge.exe"))
    ? join(edgeRoot, "msedge.exe")
    : null;
}

class DevToolsClient {
  constructor(url) {
    this.url = url;
    this.socket = null;
    this.nextId = 0;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      } else if (message.method) {
        this.events.push(message);
      }
    });
    await new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        "Browser evaluation failed"
      );
    }
    return result.result?.value;
  }

  close() {
    this.socket?.close();
  }
}

async function waitForValue(read, predicate, timeout = 20000) {
  const started = Date.now();
  let value;
  while (Date.now() - started < timeout) {
    value = await read();
    if (predicate(value)) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting: ${JSON.stringify(value)}`);
}

async function launchBrowser(baseUrl) {
  const executable = findBrowserExecutable();
  if (!executable) return null;
  const debugPort = await getFreePort();
  const profile = await mkdtemp(join(tmpdir(), "snowfield-v2-browser-"));
  const browser = spawn(executable, [
    "--headless",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-extensions",
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--window-size=1440,900",
    baseUrl
  ], {
    stdio: ["ignore", "pipe", "pipe"]
  });
  let target;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
        .then((response) => response.json());
      target = targets.find((candidate) =>
        candidate.type === "page" &&
        candidate.webSocketDebuggerUrl &&
        String(candidate.url).startsWith(baseUrl)
      );
      if (target) break;
    } catch {
      // DevTools is starting.
    }
    await delay(100);
  }
  if (!target) {
    await stopProcess(browser);
    throw new Error("Browser target unavailable");
  }
  const client = new DevToolsClient(target.webSocketDebuggerUrl);
  await client.connect();
  await client.send("Runtime.enable");
  await client.send("Page.enable");
  await client.send("Log.enable");
  return {
    browser,
    client,
    close: async () => {
      try {
        await client.send("Browser.close");
      } catch {
        // Already closing.
      }
      client.close();
      await stopProcess(browser);
      await delay(400);
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    }
  };
}

function auth(token) {
  return {
    authorization: `Bearer ${token}`,
    "x-snowfield-protocol": "2"
  };
}

async function sendV2(server, token, body) {
  const response = await fetch(`${server.baseUrl}/api/agent/v2/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...auth(token)
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  assert.equal(response.status, 202, JSON.stringify(payload));
  return payload;
}

test("real browser executes Agent V2 unit movement, formations and persistent squads", {
  timeout: 90000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const browser = await launchBrowser(`${server.baseUrl}/?test=1`);
  if (!browser) {
    t.skip("Chrome or Edge is not installed");
    return;
  }
  t.after(() => browser.close());
  const { client } = browser;

  await waitForValue(
    () => client.evaluate("Boolean(window.Snowfield)"),
    Boolean
  );
  await client.evaluate(`(() => {
    Snowfield.start();
    Snowfield.setControl("player", "external");
    Snowfield.setControl("enemy", "external");
    return true;
  })()`);
  const battle = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.phase === "battle" && state.battleId
  );
  await waitForValue(
    () => fetch(`${server.baseUrl}/api/state`)
      .then((response) => response.json())
      .then((payload) => payload.state),
    (state) =>
      state?.battleId === battle.battleId &&
      state.control.player === "external" &&
      state.control.enemy === "external"
  );

  const playerRegistration = await postJson(
    `${server.baseUrl}/api/agent/v2/register`,
    {
      protocolVersion: 2,
      agentId: "browser-v2-player",
      name: "Browser V2 Player",
      version: "1.0.0",
      strategy: "advanced-squad-commander",
      side: "player"
    }
  );
  const enemyRegistration = await postJson(
    `${server.baseUrl}/api/agent/v2/register`,
    {
      protocolVersion: 2,
      agentId: "browser-v2-enemy",
      name: "Browser V2 Enemy",
      version: "1.0.0",
      strategy: "advanced-squad-commander",
      side: "enemy"
    }
  );
  assert.equal(playerRegistration.protocolVersion, 2);
  assert.equal(enemyRegistration.protocolVersion, 2);

  const initialState = await fetch(`${server.baseUrl}/api/state`)
    .then((response) => response.json())
    .then((payload) => payload.state);
  const playerUnits = initialState.units.filter((unit) =>
    unit.side === "player" && unit.type !== "commander"
  );
  const enemyUnits = initialState.units.filter((unit) =>
    unit.side === "enemy" && unit.type !== "commander"
  );
  const squadUnits = playerUnits.slice(0, 4).map((unit) => unit.id);
  const enemyUnit = enemyUnits[0];
  const playerCommander = initialState.commanders.player;

  await sendV2(server, playerRegistration.token, {
    protocolVersion: 2,
    battleId: battle.battleId,
    batchId: "browser-v2-create",
    commands: [{
      clientOrderId: "create-main",
      type: "squad_create",
      squadId: "browser-main",
      name: "Browser Main",
      unitIds: squadUnits
    }]
  });
  await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.agentSquads?.player?.["browser-v2-player"]?.["browser-main"]?.unitIds
        ?.length === squadUnits.length
  );
  await waitForValue(
    () => fetch(`${server.baseUrl}/api/state`)
      .then((response) => response.json())
      .then((payload) => payload.state),
    (state) =>
      state.agentSquads?.player?.["browser-v2-player"]?.["browser-main"]?.unitIds
        ?.length === squadUnits.length
  );

  const replacement = await postJson(
    `${server.baseUrl}/api/agent/v2/register`,
    {
      protocolVersion: 2,
      agentId: "browser-v2-replacement",
      name: "Replacement V2",
      version: "1.0.0",
      strategy: "advanced-squad-commander",
      side: "player"
    }
  );
  await postJson(`${server.baseUrl}/api/agent/v1/bind`, {
    side: "player",
    agentId: "browser-v2-replacement"
  });
  const replacementSnapshot = await fetch(
    `${server.baseUrl}/api/agent/v2/state`,
    { headers: auth(replacement.token) }
  ).then((response) => response.json());
  assert.deepEqual(replacementSnapshot.snapshot.agentSquads, {});
  await postJson(`${server.baseUrl}/api/agent/v1/bind`, {
    side: "player",
    agentId: "browser-v2-player"
  });

  const movingUnit = initialState.units.find((unit) => unit.id === squadUnits[0]);
  const moveTarget = {
    x: Math.max(-60, Math.min(60, movingUnit.x + 18)),
    z: Math.max(-60, Math.min(60, movingUnit.z - 10))
  };
  const commanderTarget = {
    x: Math.max(-60, Math.min(60, playerCommander.x + 6)),
    z: Math.max(-60, Math.min(60, playerCommander.z - 7))
  };
  const v1CommanderTarget = {
    x: Math.max(-60, Math.min(60, playerCommander.x + 3)),
    z: Math.max(-60, Math.min(60, playerCommander.z - 3))
  };
  await client.evaluate(`Snowfield.order(
    "player",
    "commander",
    "move",
    ${JSON.stringify(v1CommanderTarget)}
  ); true`);
  const v1CommanderOrder = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.orders?.player?.commander?.action === "move" &&
      state.orders.player.commander.target?.x === v1CommanderTarget.x &&
      state.orders.player.commander.target?.z === v1CommanderTarget.z
  );
  assert.deepEqual(v1CommanderOrder.orders.player.commander.target, v1CommanderTarget);
  await sendV2(server, playerRegistration.token, {
    protocolVersion: 2,
    battleId: battle.battleId,
    batchId: "browser-v2-orders",
    commands: [
      {
        clientOrderId: "main-square",
        type: "unit_formation",
        unitIds: squadUnits,
        formation: "square"
      },
      {
        clientOrderId: "squad-move",
        type: "squad_order",
        squadId: "browser-main",
        action: "move",
        target: moveTarget
      },
      {
        clientOrderId: "commander-screen",
        type: "commander_order",
        commanderId: playerCommander.id,
        action: "move",
        target: commanderTarget
      }
    ]
  });
  const executed = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => {
      const order = state.unitOrders?.player?.[String(squadUnits[0])];
      return order?.action === "move" && order.source === "agent";
    }
  );
  assert.deepEqual(
    executed.agentSquads.player["browser-v2-player"]["browser-main"].unitIds,
    squadUnits
  );
  assert.equal(
    executed.units.filter((unit) => squadUnits.includes(unit.id))
      .every((unit) => unit.formation === "square"),
    true
  );
  const moved = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => {
      const unit = state.units.find((candidate) => candidate.id === squadUnits[0]);
      return unit && Math.hypot(unit.x - movingUnit.x, unit.z - movingUnit.z) > 2
        ? state
        : false;
    }
  );
  const movedUnit = moved.units.find((unit) => unit.id === squadUnits[0]);
  assert.ok(
    Math.hypot(
      movedUnit.x - moveTarget.x,
      movedUnit.z - moveTarget.z
    ) <
    Math.hypot(
      movingUnit.x - moveTarget.x,
      movingUnit.z - moveTarget.z
    )
  );
  const commanderExecuting = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.orders?.player?.commander?.action === "move" &&
      state.orders?.player?.commander?.source === "agent"
  );
  assert.deepEqual(
    commanderExecuting.orders.player.commander.target,
    commanderTarget
  );
  const commanderMoved = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => {
      const commander = state.commanders.player;
      return commander &&
        Math.hypot(
          commander.x - playerCommander.x,
          commander.z - playerCommander.z
        ) > 2
        ? state
        : false;
    }
  );
  assert.ok(
    Math.hypot(
      commanderMoved.commanders.player.x - commanderTarget.x,
      commanderMoved.commanders.player.z - commanderTarget.z
    ) <
    Math.hypot(
      playerCommander.x - commanderTarget.x,
      playerCommander.z - commanderTarget.z
    )
  );

  await sendV2(server, enemyRegistration.token, {
    protocolVersion: 2,
    battleId: battle.battleId,
    batchId: "browser-v2-enemy",
    commands: [{
      clientOrderId: "enemy-move",
      type: "unit_order",
      unitIds: [enemyUnit.id],
      action: "retreat",
      target: {
        x: Math.max(-60, Math.min(60, enemyUnit.x - 12)),
        z: Math.max(-60, Math.min(60, enemyUnit.z - 8))
      }
    }]
  });
  const bothOrders = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.unitOrders?.player?.[String(squadUnits[0])]?.action === "move" &&
      state.unitOrders?.enemy?.[String(enemyUnit.id)]?.action === "retreat"
  );
  assert.equal(
    bothOrders.unitOrders.enemy[String(enemyUnit.id)].source,
    "agent"
  );

  const sessions = await fetch(`${server.baseUrl}/api/agent/v1/sessions`)
    .then((response) => response.json());
  assert.equal(
    sessions.agents.find((agent) => agent.agentId === "browser-v2-player")
      .protocolVersion,
    2
  );
  assert.equal(
    sessions.agents.find((agent) => agent.agentId === "browser-v2-enemy")
      .protocolVersion,
    2
  );

  const screenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await import("node:fs/promises").then(({ mkdir, writeFile }) =>
    mkdir(join(PROJECT_ROOT, "test-artifacts"), { recursive: true })
      .then(() => writeFile(
        join(PROJECT_ROOT, "test-artifacts", "browser-agent-v2.png"),
        Buffer.from(screenshot.data, "base64")
      ))
  );

  await client.evaluate("Snowfield.start(); true");
  const nextBattle = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.phase === "battle" &&
      state.battleId &&
      state.battleId !== battle.battleId
  );
  assert.deepEqual(Object.keys(nextBattle.agentSquads.player), []);
  assert.deepEqual(Object.keys(nextBattle.agentSquads.enemy), []);
  assert.deepEqual(nextBattle.unitOrders.player, {});
  assert.equal(nextBattle.agentSquads.battleId, nextBattle.battleId);

  const fatalEvents = client.events.filter((event) =>
    event.method === "Runtime.exceptionThrown" ||
    (event.method === "Log.entryAdded" && event.params?.entry?.level === "error")
  );
  assert.deepEqual(fatalEvents, []);
});
