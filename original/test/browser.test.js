import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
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
  const versionDirectories = readdirSync(edgeRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(entry.name))
    .map((entry) => entry.name)
    .sort((first, second) => second.localeCompare(first, "en", { numeric: true }));
  for (const directory of versionDirectories) {
    const executable = join(edgeRoot, directory, "msedge.exe");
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
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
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

async function waitForValue(read, predicate, timeout = 15000) {
  const started = Date.now();
  let value;
  while (Date.now() - started < timeout) {
    value = await read();
    if (predicate(value)) return value;
    await delay(120);
  }
  throw new Error(`Timed out waiting for browser value: ${JSON.stringify(value)}`);
}

function spawnRuntimeAgent(server, {
  side,
  strategy,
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
    `--strategy=${strategy}`,
    `--agent-id=${agentId}`,
    `--token-file=${tokenFile}`,
    "--decision-ms=350",
    ...(once ? ["--once"] : [])
  ], {
    cwd: PROJECT_ROOT,
    stdio: ["ignore", "pipe", "pipe"]
  });
}

async function launchBrowser(baseUrl) {
  const executable = findBrowserExecutable();
  if (!executable) return null;
  const debugPort = await getFreePort();
  const profileDirectory = await mkdtemp(join(tmpdir(), "snowfield-browser-"));
  const browser = spawn(executable, [
    "--headless",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDirectory}`,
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
  let output = "";
  browser.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  browser.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });

  let target;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((response) => response.json());
      target = targets.find((candidate) =>
        candidate.type === "page" &&
        candidate.webSocketDebuggerUrl &&
        String(candidate.url).startsWith(baseUrl)
      );
      if (target) break;
    } catch {
      // DevTools HTTP endpoint is not ready yet.
    }
    await delay(100);
  }
  if (!target) {
    await stopProcess(browser);
    throw new Error(`Browser page target was not available:\n${output}`);
  }

  const client = new DevToolsClient(target.webSocketDebuggerUrl);
  await client.connect();
  await client.send("Runtime.enable");
  await client.send("Page.enable");
  await client.send("Log.enable");
  return {
    browser,
    client,
    executable,
    output: () => output,
    close: async () => {
      try {
        await client.send("Browser.close");
      } catch {
        // The browser may already be closing.
      }
      client.close();
      await stopProcess(browser);
      await delay(500);
      const resolvedProfile = profileDirectory.toLowerCase();
      const resolvedTemp = tmpdir().toLowerCase();
      if (resolvedProfile.startsWith(resolvedTemp)) {
        for (let attempt = 0; attempt < 8; attempt += 1) {
          try {
            await rm(profileDirectory, { recursive: true, force: true });
            break;
          } catch (error) {
            if (attempt === 7 || !["EBUSY", "EPERM"].includes(error.code)) break;
            await delay(250);
          }
        }
      }
    }
  };
}

test("real browser battle keeps movement, orders, pause, restart, and session isolation working", {
  timeout: 120000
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
    Boolean,
    20000
  );

  const deployment = await client.evaluate(`(() => ({
    phase: Snowfield.getState().phase,
    unitRows: document.querySelectorAll("[data-unit-type]").length,
    canvasWidth: document.getElementById("battlefield").width,
    canvasHeight: document.getElementById("battlefield").height,
    budget: Number(document.getElementById("budget-input").value)
  }))()`);
  assert.equal(deployment.phase, "deploy");
  assert.equal(deployment.unitRows, 5);
  assert.ok(deployment.canvasWidth > 0 && deployment.canvasHeight > 0);
  assert.equal(deployment.budget, 2000);
  const rosterBeforePurchase = await client.evaluate(
    "Number(document.querySelector('[data-unit-type=\"spear\"] output').textContent)"
  );
  await client.evaluate(
    "document.querySelector('[data-unit-type=\"spear\"] [data-step=\"-1\"]').click(); true"
  );
  const rosterAfterRemoval = await client.evaluate(
    "Number(document.querySelector('[data-unit-type=\"spear\"] output').textContent)"
  );
  assert.equal(rosterAfterRemoval, rosterBeforePurchase - 1);
  await client.evaluate(
    "document.querySelector('[data-unit-type=\"spear\"] [data-step=\"1\"]').click(); true"
  );
  const rosterAfterPurchase = await client.evaluate(
    "Number(document.querySelector('[data-unit-type=\"spear\"] output').textContent)"
  );
  assert.equal(rosterAfterPurchase, rosterBeforePurchase);
  assert.equal(await client.evaluate("document.querySelectorAll('.unit-formation select').length"), 5);
  assert.match(await client.evaluate("document.getElementById('enemy-summary').textContent"), /长枪兵|刀盾兵|弓兵/);

  await client.evaluate(`(() => {
    window.__snowfieldErrors = [];
    window.addEventListener("error", (event) => {
      window.__snowfieldErrors.push(String(event.error?.stack || event.message));
    });
    window.addEventListener("unhandledrejection", (event) => {
      window.__snowfieldErrors.push(String(event.reason?.stack || event.reason));
    });
    document.getElementById("start-battle").click();
    return true;
  })()`);
  await delay(500);
  const earlyErrors = await client.evaluate("window.__snowfieldErrors || []");
  assert.deepEqual(earlyErrors, []);
  const firstBattle = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.phase === "battle" && Boolean(state.battleId),
    20000
  );
  assert.ok(firstBattle.units.length >= 20);
  assert.ok(firstBattle.commanders.player && firstBattle.commanders.enemy);

  assert.equal(await client.evaluate("Snowfield._test.isolateCommanders()"), true);
  await client.evaluate(`(() => {
    Snowfield.setControl("player", "external");
    Snowfield.order("player", "commander", "move", { x: 0, z: -2 });
    return true;
  })()`);
  const duel = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.commanders.player.hp < state.commanders.player.maxHp &&
      state.commanders.enemy.hp < state.commanders.enemy.maxHp,
    5000
  );
  assert.ok(duel.commanders.player.hp < duel.commanders.player.maxHp);
  assert.ok(duel.commanders.enemy.hp < duel.commanders.enemy.maxHp);

  await client.evaluate("Snowfield.start(); Snowfield.setControl('player', 'manual'); true");
  const chargeBattle = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.phase === "battle" && state.battleId && state.battleId !== firstBattle.battleId,
    20000
  );
  const chargePair = await client.evaluate(
    "Snowfield._test.isolatePair('lancer', 'archer', true)"
  );
  assert.ok(chargePair?.playerId);
  await client.evaluate(`(() => {
    Snowfield.order("player", "cavalry", "charge", { x: 0, z: 0 });
    return true;
  })()`);
  const chargeResult = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.chargeMetrics.player.impacts > 0,
    8000
  );
  assert.ok(chargeResult.chargeMetrics.player.attempts > 0);
  assert.ok(chargeResult.chargeMetrics.player.impacts > 0);
  assert.ok(chargeResult.chargeMetrics.player.damage > 0);

  await client.evaluate("Snowfield.start(); Snowfield.setControl('player', 'manual'); true");
  const normalBattle = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.phase === "battle" && state.battleId && state.battleId !== chargeBattle.battleId,
    20000
  );

  await client.evaluate("Snowfield.setCameraMode('free'); true");
  await client.evaluate("Snowfield.setControl('player', 'cpu'); Snowfield.setControl('enemy', 'cpu'); true");
  const cpuDuel = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.control.player === "cpu" &&
      state.control.enemy === "cpu" &&
      Boolean(state.aiAssessments?.player) &&
      Boolean(state.aiAssessments?.enemy),
    8000
  );
  assert.equal(cpuDuel.control.player, "cpu");
  assert.equal(cpuDuel.control.enemy, "cpu");
  assert.equal((await client.evaluate("Snowfield._test.getCamera()")).mode, "free");

  await client.evaluate("Snowfield.setControl('player', 'external'); true");
  await client.evaluate("Snowfield.setControl('enemy', 'cpu'); true");
  await delay(900);
  const playerAgentOnce = spawnRuntimeAgent(server, {
    side: "player",
    strategy: "defensive",
    agentId: "browser-agent-vs-cpu"
  });
  t.after(() => stopProcess(playerAgentOnce));
  await waitForValue(
    () => fetch(`${server.baseUrl}/api/agent/v1/sessions`)
      .then((response) => response.json()),
    (sessions) => sessions.agents.some((agent) =>
      agent.agentId === "browser-agent-vs-cpu" &&
      agent.lastOrderAt !== null
    ),
    10000
  );
  const agentVsCpuState = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.control.player === "external" &&
      state.orders.player.archer?.action === "volley",
    10000
  );
  assert.equal(agentVsCpuState.control.enemy, "cpu");
  assert.equal((await client.evaluate("Snowfield._test.getCamera()")).mode, "free");
  const agentQueue = await fetch(`${server.baseUrl}/api/orders?after=0&limit=100`)
    .then((response) => response.json());
  assert.ok(agentQueue.orders.some((order) =>
    order.agentId === "browser-agent-vs-cpu" &&
    order.group === "commander" &&
    order.action === "follow"
  ), JSON.stringify(agentQueue.orders.map((order) => ({
    agentId: order.agentId,
    group: order.group,
    action: order.action
  }))));
  await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.commanders.player.z < normalBattle.commanders.player.z - 1,
    5000
  );
  await waitForValue(
    () => client.evaluate("Boolean(document.querySelector('#player-agent-select option[value=\"browser-agent-vs-cpu\"]'))"),
    Boolean,
    5000
  );

  await client.evaluate("Snowfield.setControl('player', 'manual'); true");
  await client.evaluate("Snowfield.setControl('enemy', 'external'); true");
  await delay(900);
  const enemyAgentOnce = spawnRuntimeAgent(server, {
    side: "enemy",
    strategy: "aggressive",
    agentId: "browser-agent-vs-player"
  });
  t.after(() => stopProcess(enemyAgentOnce));
  const playerVsAgentState = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.control.player === "manual" &&
      state.control.enemy === "external" &&
      state.orders.enemy.archer?.action === "volley",
    10000
  );
  assert.equal(playerVsAgentState.control.player, "manual");
  assert.equal((await client.evaluate("Snowfield._test.getCamera()")).mode, "free");

  await client.evaluate("Snowfield.setControl('player', 'external'); true");
  await delay(700);
  const dualPlayer = spawnRuntimeAgent(server, {
    side: "player",
    strategy: "defensive",
    agentId: "browser-duel-player",
    once: false
  });
  const dualEnemy = spawnRuntimeAgent(server, {
    side: "enemy",
    strategy: "evasive",
    agentId: "browser-duel-enemy",
    once: false
  });
  t.after(() => stopProcess(dualPlayer));
  t.after(() => stopProcess(dualEnemy));
  const dualSessions = await waitForValue(
    () => fetch(`${server.baseUrl}/api/agent/v1/sessions`)
      .then((response) => response.json()),
    (sessions) =>
      sessions.agents.some((agent) => agent.agentId === "browser-duel-player" && agent.status === "online") &&
      sessions.agents.some((agent) => agent.agentId === "browser-duel-enemy" && agent.status === "online"),
    10000
  );
  await client.evaluate(`Promise.all([
    Snowfield.bindAgent("player", "browser-duel-player"),
    Snowfield.bindAgent("enemy", "browser-duel-enemy")
  ])`);
  const boundDuel = await waitForValue(
    () => fetch(`${server.baseUrl}/api/agent/v1/sessions`)
      .then((response) => response.json()),
    (sessions) =>
      sessions.bindings.player === "browser-duel-player" &&
      sessions.bindings.enemy === "browser-duel-enemy",
    5000
  );
  assert.equal(boundDuel.bindings.player, "browser-duel-player");
  assert.equal(boundDuel.bindings.enemy, "browser-duel-enemy");
  await stopProcess(dualPlayer);
  await stopProcess(dualEnemy);
  const reconnect = spawnRuntimeAgent(server, {
    side: "player",
    strategy: "defensive",
    agentId: "browser-duel-player"
  });
  t.after(() => stopProcess(reconnect));
  await waitForValue(
    () => fetch(`${server.baseUrl}/api/agent/v1/sessions`)
      .then((response) => response.json()),
    (sessions) =>
      sessions.agents.some((agent) =>
        agent.agentId === "browser-duel-player" &&
        agent.lastOrderAt !== null &&
        agent.version === "1.0.0"
      ),
    10000
  );

  await client.evaluate("Snowfield.setControl('player', 'manual'); true");
  await client.evaluate("Snowfield.setControl('enemy', 'cpu'); true");
  await delay(800);
  const beforeMovement = normalBattle.commanders.player.z;
  const cameraBefore = await client.evaluate("Snowfield._test.getCamera()");
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: 720,
    y: 430,
    button: "right",
    buttons: 2,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: 810,
    y: 470,
    button: "right",
    buttons: 2
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: 810,
    y: 470,
    button: "right",
    buttons: 0,
    clickCount: 1
  });
  const cameraAfter = await client.evaluate("Snowfield._test.getCamera()");
  assert.notEqual(cameraAfter.yaw, cameraBefore.yaw);
  assert.notEqual(cameraAfter.pitch, cameraBefore.pitch);

  await client.evaluate(`Snowfield._test.setCamera({
    mode: "free",
    focusX: 0,
    focusZ: 0,
    yaw: 0,
    pitch: 0.62,
    distance: 72
  })`);
  await delay(450);
  const freeCameraBefore = await client.evaluate("Snowfield._test.getCamera()");
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: 700,
    y: 420,
    button: "middle",
    buttons: 4,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: 780,
    y: 460,
    button: "middle",
    buttons: 4
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: 780,
    y: 460,
    button: "middle",
    buttons: 0,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: 700,
    y: 420,
    deltaY: -120,
    deltaX: 0
  });
  const freeCameraAfter = await client.evaluate("Snowfield._test.getCamera()");
  assert.equal(freeCameraAfter.mode, "free");
  assert.notDeepEqual(freeCameraAfter.focus, freeCameraBefore.focus);
  assert.notEqual(freeCameraAfter.distance, freeCameraBefore.distance);

  const commanderBeforeFreeMove = await client.evaluate("Snowfield.getState().commanders.player");
  const focusBeforeCommanderMove = freeCameraAfter.focus;
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "w",
    code: "KeyW",
    windowsVirtualKeyCode: 87,
    nativeVirtualKeyCode: 87
  });
  await delay(500);
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "w",
    code: "KeyW",
    windowsVirtualKeyCode: 87,
    nativeVirtualKeyCode: 87
  });
  const afterFreeMove = await client.evaluate("Snowfield.getState()");
  assert.notEqual(afterFreeMove.commanders.player.z, commanderBeforeFreeMove.z);
  assert.deepEqual(
    (await client.evaluate("Snowfield._test.getCamera()")).focus,
    focusBeforeCommanderMove
  );

  await client.evaluate(`Snowfield._test.setCamera({
    mode: "free",
    focusX: 0,
    focusZ: 20,
    yaw: 0.25,
    pitch: 0.7,
    distance: 74
  })`);
  await delay(400);
  const projectedOne = await waitForValue(
    () => client.evaluate("Snowfield._test.projectedUnit(3)"),
    (point) => Boolean(point?.visible),
    4000
  );
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: projectedOne.x,
    y: projectedOne.y,
    button: "left",
    buttons: 1,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: projectedOne.x,
    y: projectedOne.y,
    button: "left",
    buttons: 0,
    clickCount: 1
  });
  assert.deepEqual(await client.evaluate("Snowfield.getSelection()"), [3]);

  const projectedFour = await client.evaluate("Snowfield._test.projectedUnit(4)");
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: projectedFour.x,
    y: projectedFour.y,
    button: "left",
    buttons: 1,
    modifiers: 8,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: projectedFour.x,
    y: projectedFour.y,
    button: "left",
    buttons: 0,
    modifiers: 8,
    clickCount: 1
  });
  assert.deepEqual((await client.evaluate("Snowfield.getSelection()")).sort(), [3, 4]);

  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: projectedOne.x,
    y: projectedOne.y,
    button: "left",
    buttons: 1,
    modifiers: 8,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: projectedOne.x,
    y: projectedOne.y,
    button: "left",
    buttons: 0,
    modifiers: 8,
    clickCount: 1
  });
  assert.deepEqual(await client.evaluate("Snowfield.getSelection()"), [4]);

  const enemyPoint = await waitForValue(
    () => client.evaluate("Snowfield._test.projectedUnitAny(31)"),
    (point) => Boolean(point?.visible),
    3000
  );
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: enemyPoint.x,
    y: enemyPoint.y,
    button: "left",
    buttons: 1,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: enemyPoint.x,
    y: enemyPoint.y,
    button: "left",
    buttons: 0,
    clickCount: 1
  });
  assert.equal((await client.evaluate("Snowfield.getSelection()")).length, 0);

  await client.evaluate("Snowfield._test.setSelection([15, 16, 17]); document.querySelector('[data-unit-command=\"focus\"]').click(); true");
  assert.equal(await client.evaluate("document.getElementById('target-command-banner').hidden"), false);
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: enemyPoint.x,
    y: enemyPoint.y,
    button: "left",
    buttons: 1,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: enemyPoint.x,
    y: enemyPoint.y,
    button: "left",
    buttons: 0,
    clickCount: 1
  });
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).targetUnitId, 31);
  assert.equal(await client.evaluate("document.getElementById('target-command-banner').hidden"), true);

  const archerPoints = [];
  for (const id of [15, 16, 17, 18]) {
    const point = await client.evaluate(`Snowfield._test.projectedUnit(${id})`);
    if (point?.visible) archerPoints.push(point);
  }
  assert.ok(archerPoints.length >= 2);
  const rectangleStart = {
    x: Math.min(...archerPoints.map((point) => point.x)) - 12,
    y: Math.min(...archerPoints.map((point) => point.y)) - 12
  };
  const rectangleEnd = {
    x: Math.max(...archerPoints.map((point) => point.x)) + 12,
    y: Math.max(...archerPoints.map((point) => point.y)) + 12
  };
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: rectangleStart.x,
    y: rectangleStart.y,
    button: "left",
    buttons: 1,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: rectangleEnd.x,
    y: rectangleEnd.y,
    button: "left",
    buttons: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: rectangleEnd.x,
    y: rectangleEnd.y,
    button: "left",
    buttons: 0,
    clickCount: 1
  });
  const boxSelection = await client.evaluate("Snowfield.getSelection()");
  assert.ok(boxSelection.length >= 2);
  assert.equal(await client.evaluate("document.getElementById('selection-panel').hidden"), false);
  assert.equal(await client.evaluate("document.getElementById('command-context').hidden"), false);
  await mkdir(join(PROJECT_ROOT, "test-artifacts"), { recursive: true });
  const commandScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-command.png"),
    Buffer.from(commandScreenshot.data, "base64")
  );
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "f",
    code: "KeyF",
    windowsVirtualKeyCode: 70,
    nativeVirtualKeyCode: 70
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "f",
    code: "KeyF",
    windowsVirtualKeyCode: 70,
    nativeVirtualKeyCode: 70
  });
  assert.equal((await client.evaluate("Snowfield._test.getCamera()")).mode, "selection");
  const selectedCameraFocus = (await client.evaluate("Snowfield._test.getCamera()")).focus;
  await client.evaluate("Snowfield._test.setSelection([]); true");
  const cancelledSelectionCamera = await client.evaluate("Snowfield._test.getCamera()");
  assert.equal(cancelledSelectionCamera.mode, "free");
  assert.deepEqual(cancelledSelectionCamera.focus, selectedCameraFocus);
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Home",
    code: "Home",
    windowsVirtualKeyCode: 36,
    nativeVirtualKeyCode: 36
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Home",
    code: "Home",
    windowsVirtualKeyCode: 36,
    nativeVirtualKeyCode: 36
  });
  const homeCamera = await client.evaluate("Snowfield._test.getCamera()");
  assert.equal(homeCamera.mode, "free");
  assert.equal(homeCamera.distance, 72);
  assert.deepEqual(homeCamera.focus, { x: 0, z: 0 });

  await client.evaluate("Snowfield._test.setSelection([3]); Snowfield._test.eliminateUnit(3); true");
  assert.equal((await client.evaluate("Snowfield._test.getSelection()")).count, 0);

  await client.evaluate("Snowfield._test.reviveUnits([4, 5, 11, 12, 15, 16, 17, 18, 31]); true");
  await client.evaluate("Snowfield._test.setSelection([15, 16, 17, 18]); Snowfield._test.saveSelectedFormation(1); document.querySelector('[data-unit-formation=\"wedge\"]').click(); true");
  const formationState = await client.evaluate("Snowfield._test.getSelection()");
  assert.equal(formationState.formations[1].length, 4);
  for (const id of [15, 16, 17, 18]) {
    assert.equal((await client.evaluate(`Snowfield._test.getUnit(${id})`)).formation, "wedge");
  }
  const beforeMoveUnit = await client.evaluate("Snowfield._test.getUnit(15)");
  await client.evaluate("document.querySelector('[data-unit-command=\"move\"]').click(); true");
  assert.equal(
    (await client.evaluate("Snowfield._test.getSelection()")).pendingCommand.action,
    "move"
  );
  const targetingScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-targeting.png"),
    Buffer.from(targetingScreenshot.data, "base64")
  );
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: 720,
    y: 400,
    button: "left",
    buttons: 1,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: 720,
    y: 400,
    button: "left",
    buttons: 0,
    clickCount: 1
  });
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "move");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).source, "player");
  await client.evaluate("Snowfield.setPaused(true); true");
  await delay(350);
  const afterMoveUnit = await client.evaluate("Snowfield._test.getUnit(15)");
  assert.ok(
    Math.hypot(
      afterMoveUnit.formationTarget.x - beforeMoveUnit.formationTarget.x,
      afterMoveUnit.formationTarget.z - beforeMoveUnit.formationTarget.z
    ) > 1 ||
    Math.hypot(
      afterMoveUnit.x - beforeMoveUnit.x,
      afterMoveUnit.z - beforeMoveUnit.z
    ) > 0.1
  );
  await client.evaluate("Snowfield._test.issueSelectionCommand('holdPosition'); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "holdPosition");

  await client.evaluate("Snowfield._test.setSelection([15, 16, 17]); Snowfield._test.issueSelectionCommand('volley', { x: 0, z: -20, radius: 14 }); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "volley");
  await client.evaluate("Snowfield._test.setSelection([11]); true");
  assert.equal(
    await client.evaluate("Snowfield._test.issueSelectionCommand('volley', { x: 0, z: -20 })"),
    false
  );
  await client.evaluate("Snowfield._test.setSelection([15, 16, 17]); true");
  await client.evaluate("Snowfield._test.issueSelectionCommand('ceasefire'); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "ceasefire");
  await client.evaluate("Snowfield._test.issueSelectionCommand('flank', { x: 0, z: -25 }); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "flank");
  await client.evaluate("Snowfield._test.setSelection([15, 16, 17]); Snowfield._test.issueSelectionCommand('attackMove', { x: 0, z: 0 }); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "attackMove");
  await client.evaluate("Snowfield._test.issueSelectionCommand('retreat', { x: 0, z: 30 }); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "retreat");
  await client.evaluate("Snowfield._test.issueSelectionCommand('focus', { unitId: 31 }); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).targetUnitId, 31);
  await client.evaluate("Snowfield._test.issueSelectionCommand('protect', { unitId: 18 }); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).targetUnitId, 18);

  const remainingCommands = [
    ["advance", { x: 0, z: -10 }],
    ["follow", null],
    ["regroup", { x: 0, z: 20 }],
    ["charge", null],
    ["flank", { x: 0, z: -20 }],
    ["pursue", { unitId: 31 }],
    ["stopPursuit", null],
    ["defendArea", { x: 0, z: 15, radius: 14 }],
    ["fireAtWill", null],
    ["prioritize", { priority: "archer" }]
  ];
  for (const [action, target] of remainingCommands) {
    assert.equal(
      await client.evaluate(`Snowfield._test.issueSelectionCommand(
        ${JSON.stringify(action)},
        ${JSON.stringify(target)}
      )`),
      true,
      action
    );
    assert.equal(
      (await client.evaluate("Snowfield._test.getUnitOrder(15)")).action,
      action
    );
  }

  await client.evaluate("Snowfield._test.setSelection([16, 17]); Snowfield._test.saveSelectedFormation(2); true");
  assert.equal((await client.evaluate("Snowfield._test.getSelection()")).formations[2].length, 2);
  await client.evaluate("Snowfield._test.setSelection([15, 16, 17, 18]); Snowfield._test.issueSelectionCommand('holdPosition'); Snowfield._test.setSelection([16, 17]); Snowfield._test.issueSelectionCommand('retreat', { x: 0, z: 34 }); true");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(15)")).action, "holdPosition");
  assert.equal((await client.evaluate("Snowfield._test.getUnitOrder(16)")).action, "retreat");
  await client.evaluate("Snowfield._test.setSelection([]); true");
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "1",
    code: "Digit1",
    windowsVirtualKeyCode: 49,
    nativeVirtualKeyCode: 49
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "1",
    code: "Digit1",
    windowsVirtualKeyCode: 49,
    nativeVirtualKeyCode: 49
  });
  assert.deepEqual((await client.evaluate("Snowfield.getSelection()")).sort(), [15, 16, 17, 18]);

  const infantryIds = await client.evaluate(`Snowfield.getState().units
    .filter((unit) => unit.side === "player" && !unit.dead && (unit.type === "spear" || unit.type === "sword"))
    .map((unit) => unit.id)`);
  assert.ok(infantryIds.length >= 3);
  const manualIds = infantryIds.slice(0, 2);
  const unmanagedId = infantryIds[2];
  await client.evaluate(`Snowfield.setControl('player', 'cpu'); Snowfield._test.setSelection(${JSON.stringify(manualIds)}); document.getElementById('intervention-toggle').click(); document.querySelector('[data-unit-command="holdPosition"]').click(); true`);
  await client.evaluate("Snowfield.order('player', 'infantry', 'charge'); true");
  assert.equal((await client.evaluate(`Snowfield._test.getEffectiveOrder(${manualIds[0]})`)).action, "holdPosition");
  await client.evaluate("document.getElementById('intervention-toggle').click(); true");
  assert.equal((await client.evaluate(`Snowfield._test.getEffectiveOrder(${manualIds[0]})`)).action, "charge");
  assert.equal((await client.evaluate(`Snowfield._test.getEffectiveOrder(${unmanagedId})`)).action, "charge");
  await client.evaluate("Snowfield.setControl('player', 'manual'); true");
  await client.evaluate("Snowfield.setPaused(false); true");
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Shift",
    code: "ShiftLeft",
    windowsVirtualKeyCode: 16,
    nativeVirtualKeyCode: 16
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "w",
    code: "KeyW",
    windowsVirtualKeyCode: 87,
    nativeVirtualKeyCode: 87
  });
  await delay(700);
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "w",
    code: "KeyW",
    windowsVirtualKeyCode: 87,
    nativeVirtualKeyCode: 87
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Shift",
    code: "ShiftLeft",
    windowsVirtualKeyCode: 16,
    nativeVirtualKeyCode: 16
  });
  const moved = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.commanders.player.z < beforeMovement - 0.2,
    4000
  );
  assert.ok(moved.commanders.player.z < beforeMovement - 0.2);

  await client.evaluate(`(() => {
    Snowfield.order("player", "infantry", "charge");
    return true;
  })()`);
  const orderState = await client.evaluate("Snowfield.getState()");
  assert.equal(orderState.orders.player.infantry.action, "charge");
  assert.match(
    await client.evaluate("document.getElementById('log-lines').textContent"),
    /步兵/
  );
  const volleyCommand = await client.evaluate(`(() => {
    Snowfield.order("player", "archer", "volley", {
      x: 0,
      z: -20,
      priority: "archer",
      radius: 18
    });
    return Snowfield.getState();
  })()`);
  assert.equal(volleyCommand.orders.player.archer.action, "volley");
  assert.equal(volleyCommand.orders.player.archer.target.priority, "archer");
  const volleyResult = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.volleyMetrics.player.shots > 0,
    5000
  );
  assert.ok(volleyResult.volleyMetrics.player.volleys > 0);
  assert.ok(volleyResult.volleyMetrics.player.shots > 0);

  await client.evaluate("Snowfield.order('player', 'archer', 'ceasefire'); true");
  await delay(450);
  const ceasefireStart = await client.evaluate("Snowfield.getState()");
  await delay(1300);
  const ceasefireEnd = await client.evaluate("Snowfield.getState()");
  const archerAmmo = (state) => state.units
    .filter((unit) => unit.side === "player" && unit.type === "archer")
    .reduce((sum, unit) => sum + unit.ammo, 0);
  assert.equal(
    archerAmmo(ceasefireEnd),
    archerAmmo(ceasefireStart),
    "the archer ceasefire command must stop ordinary archer ammunition use"
  );
  await delay(3500);
  const combatState = await client.evaluate("Snowfield.getState()");
  assert.ok(
    combatState.units.some((unit) => unit.dead || unit.hp < unit.maxHp),
    "autonomous combat did not produce casualties or damage"
  );
  assert.ok(
    combatState.units.some((unit) =>
      (unit.type === "archer" || unit.type === "horsearcher") && unit.ammo < 40
    ),
    "archers did not consume ammunition"
  );
  assert.ok(
    ["charge", "hold"].includes(
      combatState.orders.enemy.infantry?.action ||
      combatState.orders.enemy.sword?.action ||
      combatState.orders.enemy.spear?.action
    )
  );
  assert.equal(combatState.orders.enemy.archer.action, "volley");
  assert.ok(combatState.aiAssessment?.enemy?.total > 0);

  await client.evaluate("Snowfield.setPaused(true); true");
  const pausedStart = await client.evaluate("Snowfield.getState()");
  await delay(400);
  const pausedEnd = await client.evaluate("Snowfield.getState()");
  assert.equal(pausedEnd.paused, true);
  assert.equal(pausedEnd.elapsed, pausedStart.elapsed);
  await client.evaluate("Snowfield.setPaused(false); true");

  const apiOrder = await postJson(`${server.baseUrl}/api/orders`, {
    id: "browser-integration-first-battle",
    type: "order",
    side: "player",
    group: "archer",
    action: "volley",
    target: { x: 0, z: -20, priority: "cavalry", radius: 16 }
  });
  assert.equal(apiOrder.accepted[0].session, normalBattle.battleId);
  await postJson(`${server.baseUrl}/api/orders`, {
    id: "browser-integration-player-control",
    type: "setcontrol",
    side: "player",
    mode: "external"
  });
  await postJson(`${server.baseUrl}/api/orders`, {
    id: "browser-integration-enemy-control",
    type: "setcontrol",
    side: "enemy",
    mode: "external"
  });
  await postJson(`${server.baseUrl}/api/orders`, {
    id: "browser-integration-enemy-order",
    type: "order",
    side: "enemy",
    group: "cavalry",
    action: "skirmish"
  });
  await delay(1000);
  const bridgeStatus = await client.evaluate("Snowfield.getApiStatus()");
  assert.equal(bridgeStatus.online, true, JSON.stringify(bridgeStatus));
  assert.equal(bridgeStatus.ready, true, JSON.stringify(bridgeStatus));
  assert.equal(bridgeStatus.session, normalBattle.battleId);
  const apiDelivered = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      state.orders.player.archer.action === "volley" &&
      state.orders.player.archer.target.priority === "cavalry" &&
      state.orders.enemy.cavalry.action === "skirmish" &&
      state.control.player === "external" &&
      state.control.enemy === "external",
    5000
  );
  assert.equal(apiDelivered.orders.player.archer.action, "volley");
  assert.equal(apiDelivered.orders.player.archer.target.priority, "cavalry");
  assert.equal(apiDelivered.orders.enemy.cavalry.action, "skirmish");
  await postJson(`${server.baseUrl}/api/orders`, {
    id: "browser-integration-ceasefire",
    type: "order",
    side: "player",
    group: "archer",
    action: "ceasefire"
  });
  const ceasefireApi = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.orders.player.archer.action === "ceasefire",
    5000
  );
  assert.equal(ceasefireApi.orders.player.archer.action, "ceasefire");

  await mkdir(join(PROJECT_ROOT, "test-artifacts"), { recursive: true });
  const screenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-battle.png"),
    Buffer.from(screenshot.data, "base64")
  );

  assert.equal(await client.evaluate("Snowfield._test.endBattle('victory', '自动化验收结束')"), "result");
  await waitForValue(
    () => client.evaluate("Snowfield.getState().phase"),
    (phase) => phase === "result",
    3000
  );
  assert.equal(await client.evaluate("document.getElementById('result-screen').hidden"), false);
  await waitForValue(
    () => fetch(`${server.baseUrl}/api/replays`)
      .then((response) => response.json())
      .then((payload) => payload.replays.length),
    (count) => count > 0,
    5000
  );
  await client.evaluate("document.getElementById('replay-library-button').click(); true");
  await waitForValue(
    () => client.evaluate("document.querySelectorAll('.replay-library-item').length"),
    (count) => count > 0,
    5000
  );
  assert.doesNotMatch(
    await client.evaluate("document.getElementById('replay-library-list').textContent"),
    /未知/
  );
  const libraryScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-replay-library.png"),
    Buffer.from(libraryScreenshot.data, "base64")
  );
  await client.evaluate("document.querySelector('.replay-library-item').click(); true");
  const replayState = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.phase === "replay",
    3000
  );
  assert.equal(replayState.phase, "replay");
  assert.equal(await client.evaluate("document.getElementById('replay-hud').hidden"), false);
  assert.doesNotMatch(
    await client.evaluate("document.getElementById('replay-events').textContent"),
    /undefined/
  );
  await client.evaluate("document.getElementById('replay-next-event').click(); true");
  await client.evaluate("document.getElementById('replay-play').click(); true");
  await client.evaluate(`(() => {
    const progress = document.getElementById("replay-progress");
    progress.value = Math.floor(Number(progress.max) / 2);
    progress.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  assert.match(await client.evaluate("document.getElementById('replay-time').textContent"), /\d{2}:\d{2}/);
  const replayScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-replay.png"),
    Buffer.from(replayScreenshot.data, "base64")
  );
  await client.evaluate("document.getElementById('exit-replay').click(); true");
  await waitForValue(
    () => client.evaluate("Snowfield.getState().phase"),
    (phase) => phase === "result",
    3000
  );
  assert.equal(await client.evaluate("document.getElementById('result-screen').hidden"), false);
  await client.evaluate("document.getElementById('rematch').click(); true");
  const secondBattle = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.phase === "battle" && state.battleId && state.battleId !== normalBattle.battleId,
    20000
  );
  assert.equal(secondBattle.orders.player.archer.action, "line");
  assert.notEqual(secondBattle.orders.player.archer.action, "ceasefire");
  assert.deepEqual((await client.evaluate("Snowfield._test.getSelection()")).formations, {});
  assert.equal((await client.evaluate("Snowfield._test.getCamera()")).mode, "commander");

  const secondApiOrder = await postJson(`${server.baseUrl}/api/orders`, {
    id: "browser-integration-second-battle",
    type: "order",
    side: "player",
    group: "archer",
    action: "hold"
  });
  assert.equal(secondApiOrder.accepted[0].session, secondBattle.battleId);
  const secondDelivered = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => state.orders.player.archer.action === "hold",
    5000
  );
  assert.equal(secondDelivered.orders.player.archer.action, "hold");

  const performanceState = await client.evaluate("Snowfield.getState().performance");
  assert.ok(performanceState.simulation.count > 0);
  assert.ok(performanceState.render.count > 0);
  assert.ok(performanceState.api.count > 0);
  assert.ok(performanceState.render.p95 < 100, JSON.stringify(performanceState.render));
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-performance.json"),
    `${JSON.stringify(performanceState, null, 2)}\n`,
    "utf8"
  );

  const fatalEvents = client.events.filter((event) =>
    event.method === "Runtime.exceptionThrown" ||
    (event.method === "Log.entryAdded" && event.params?.entry?.level === "error")
  );
  assert.deepEqual(fatalEvents, []);
});
