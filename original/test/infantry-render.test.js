import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROJECT_ROOT,
  delay,
  getFreePort,
  startSnowfieldServer,
  stopProcess
} from "./test-helpers.mjs";

const BROWSER_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
];
const OUTPUT_DIRECTORY = join(
  PROJECT_ROOT,
  "design",
  "m9-p0",
  "game-integration",
  "renders"
);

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

async function waitForValue(read, predicate, timeout = 20000) {
  const started = Date.now();
  let value;
  while (Date.now() - started < timeout) {
    value = await read();
    if (predicate(value)) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for browser value: ${JSON.stringify(value)}`);
}

async function launchBrowser(baseUrl) {
  const executable = findBrowserExecutable();
  if (!executable) return null;
  const debugPort = await getFreePort();
  const profileDirectory = await mkdtemp(join(tmpdir(), "snowfield-infantry-"));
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
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const targets = await fetch(
        `http://127.0.0.1:${debugPort}/json/list`
      ).then((response) => response.json());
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
    output: () => output,
    close: async () => {
      try {
        await client.send("Browser.close");
      } catch {
        // The browser may already be closing.
      }
      client.close();
      await stopProcess(browser);
      await delay(400);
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

async function screenshot(client, name) {
  const capture = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false
  });
  const path = join(OUTPUT_DIRECTORY, `${name}.png`);
  await writeFile(path, Buffer.from(capture.data, "base64"));
  return path;
}

test("standard infantry GLB renders with independent animation state in a real browser", {
  timeout: 180000
}, async (t) => {
  await mkdir(OUTPUT_DIRECTORY, { recursive: true });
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
  await client.evaluate("Snowfield.start(); true");
  await waitForValue(
    () => client.evaluate(`(() => {
      const state = Snowfield.getState();
      return {
        status: state.infantryRendering.status,
        ready: state.infantryRendering.readyUnits,
        total: state.units.filter((unit) => unit.type === 'sword').length
      };
    })()`),
    (value) => value?.status === "ready" &&
      value.total > 0 &&
      value.ready === value.total
  );

  const diagnostics = await client.evaluate(
    "Snowfield.getState().infantryRendering"
  );
  assert.equal(diagnostics.status, "ready");
  assert.equal(diagnostics.loadCount, 1);
  assert.deepEqual(
    diagnostics.clips,
    ["Attack", "Block", "Death", "Idle", "Run", "Walk"]
  );
  assert.equal(diagnostics.blockConnected, false);
  assert.ok(diagnostics.materialVariantCount >= 2);
  const dummyId = await client.evaluate(`Snowfield.getState().units.find(
    (unit) => unit.side === 'enemy' && unit.type === 'spear'
  )?.id`);
  assert.ok(dummyId);

  await client.evaluate("Snowfield.setPaused(true); true");
  const pair = await client.evaluate("Snowfield._test.isolatePair('sword', 'sword')");
  assert.ok(pair?.playerId && pair?.enemyId);
  await client.evaluate(`(() => {
    Snowfield._test.placeUnit(${pair.playerId}, {
      x: -0.9, z: 0, facingX: 0, facingZ: -1, attackTimer: 10
    });
    Snowfield._test.placeUnit(${pair.enemyId}, {
      x: 0.9, z: 0, facingX: 0, facingZ: 1, attackTimer: 10
    });
    Snowfield._test.hideOtherVisuals([${pair.playerId}, ${pair.enemyId}]);
    const playerPoint = Snowfield._test.getUnit(${pair.playerId});
    const enemyPoint = Snowfield._test.getUnit(${pair.enemyId});
    Snowfield._test.setCamera({
      yaw: 0,
      pitch: 0.24,
      distance: Math.max(5, Math.abs(playerPoint.x - enemyPoint.x) * 2.8),
      mode: "free",
      focusX: (playerPoint.x + enemyPoint.x) / 2,
      focusZ: (playerPoint.z + enemyPoint.z) / 2
    });
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate(`[
      Snowfield._test.getInfantryAnimation(${pair.playerId}).state,
      Snowfield._test.getInfantryAnimation(${pair.enemyId}).state
    ]`),
    (states) => states?.every((state) => state === "Idle")
  );
  await delay(800);
  const blue = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.playerId})`
  );
  const red = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.enemyId})`
  );
  assert.equal(blue.ready, true);
  assert.equal(red.ready, true);
  assert.ok(blue.skeletonRootId);
  assert.notEqual(blue.skeletonRootId, red.skeletonRootId);
  const blueArmor = blue.materials.find((material) => material.name === "BlueTeam_Armor");
  const redArmor = red.materials.find((material) => material.name === "BlueTeam_Armor");
  assert.ok(blueArmor && redArmor);
  assert.notEqual(blueArmor.uuid, redArmor.uuid);
  assert.notEqual(blueArmor.color, redArmor.color);
  await client.evaluate(
    "document.getElementById('pause-veil').hidden = true; true"
  );
  const idleScreenshot = await screenshot(client, "blue-red-idle");

  const pauseStart = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.playerId})`
  );
  await delay(500);
  const pauseEnd = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.playerId})`
  );
  assert.equal(
    pauseEnd.sample.actionTimes.Idle,
    pauseStart.sample.actionTimes.Idle
  );

  await client.evaluate(`(() => {
    Snowfield.setPaused(false);
    Snowfield._test.placeUnit(${pair.playerId}, {
      x: 0, z: 10, facingX: 0, facingZ: 1, attackTimer: 10
    });
    Snowfield._test.placeUnit(${pair.enemyId}, {
      x: 0, z: -24, facingX: 0, facingZ: -1, attackTimer: 10
    });
    Snowfield._test.setSelection([${pair.playerId}]);
    Snowfield._test.issueSelectionCommand('move', { x: 0, z: 15 });
    Snowfield._test.setCamera({
      yaw: 0, pitch: 0.28, distance: 6.5, mode: "free", focusX: 0, focusZ: 11
    });
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate(
      `Snowfield._test.getInfantryAnimation(${pair.playerId})`
    ),
    (state) => state?.state === "Walk" && state.sample.speed > 1
  );
  const walkScreenshot = await screenshot(client, "walk");

  await client.evaluate(
    `Snowfield._test.issueSelectionCommand('charge'); true`
  );
  await waitForValue(
    () => client.evaluate(
      `Snowfield._test.getInfantryAnimation(${pair.playerId})`
    ),
    (state) => state?.state === "Run" && state.sample.speed > 2.7
  );
  const runScreenshot = await screenshot(client, "run");

  await client.evaluate(`(() => {
    Snowfield._test.issueSelectionCommand('holdPosition');
    Snowfield._test.placeUnit(${pair.playerId}, {
      x: 0, z: 0, facingX: 0, facingZ: -1, attackTimer: 0
    });
    Snowfield._test.placeUnit(${pair.enemyId}, {
      x: 0, z: -1.35, facingX: 0, facingZ: 1, attackTimer: 0
    });
    Snowfield._test.setCamera({
      yaw: 0, pitch: 0.22, distance: 4.8, mode: "free", focusX: 0, focusZ: -0.65
    });
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate(
      `Snowfield._test.getInfantryAnimation(${pair.playerId})`
    ),
    (state) => state?.state === "Attack" &&
      state.sample.actionTimes.Attack >= 0.32 &&
      state.sample.actionTimes.Attack <= 0.72,
    30000
  );
  const attackScreenshot = await screenshot(client, "attack");

  await client.evaluate(`(() => {
    Snowfield._test.reviveUnits([${dummyId}]);
    Snowfield._test.placeUnit(${dummyId}, {
      x: 80,
      z: 80,
      facingX: 0,
      facingZ: 1,
      attackTimer: 10
    });
    return true;
  })()`);
  await client.evaluate(
    `Snowfield._test.eliminateUnit(${pair.enemyId}); true`
  );
  await waitForValue(
    () => client.evaluate(
      `Snowfield._test.getInfantryAnimation(${pair.enemyId})`
    ),
    (state) => state?.state === "Death" && state.sample.actionTimes.Death >= 0.55
  );
  await client.evaluate(`(() => {
    Snowfield._test.placeUnit(${pair.playerId}, {
      x: 5, z: 5, facingX: 0, facingZ: -1, attackTimer: 10
    });
    Snowfield._test.setCamera({
      yaw: 1.05,
      pitch: 0.26,
      distance: 4.3,
      mode: "free",
      focusX: 0,
      focusZ: -1.35
    });
    return true;
  })()`);
  await delay(900);
  const deathScreenshot = await screenshot(client, "death");

  const attackEvents = await client.evaluate(
    "Snowfield._test.replayEvents('attack')"
  );
  const deathEvents = await client.evaluate(
    "Snowfield._test.replayEvents('death')"
  );
  assert.ok(attackEvents.some((event) => event.unitId === pair.playerId));
  assert.ok(deathEvents.some((event) => event.unitId === pair.enemyId));

  await client.evaluate(
    "Snowfield.setPaused(true); Snowfield._test.endBattle('victory', '视觉验收结束'); true"
  );
  await waitForValue(
    () => client.evaluate("Snowfield.getState().phase"),
    (phase) => phase === "result"
  );
  await client.evaluate(
    "document.getElementById('replay-battle').click(); true"
  );
  await waitForValue(
    () => client.evaluate("Snowfield.getState().phase"),
    (phase) => phase === "replay"
  );
  const replayAttack = attackEvents.find(
    (event) => event.unitId === pair.playerId
  );
  await client.evaluate(
    `Snowfield._test.seekReplay(${replayAttack.time + 0.3}); true`
  );
  const replayState = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.playerId})`
  );
  assert.equal(replayState.state, "Attack");
  await client.evaluate(`(() => {
    Snowfield.setPaused(true);
    Snowfield._test.setCamera({
      yaw: 0,
      pitch: 0.3,
      distance: 7,
      mode: "free",
      focusX: Snowfield._test.getUnit(${pair.playerId}).x,
      focusZ: Snowfield._test.getUnit(${pair.playerId}).z
    });
    return true;
  })()`);
  await delay(900);
  const replayScreenshot = await screenshot(client, "replay-jump-attack");
  const firstReplayFrame = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.playerId})`
  );
  await client.evaluate(
    `Snowfield._test.seekReplay(${replayAttack.time + 0.3}); true`
  );
  const repeatedReplayFrame = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.playerId})`
  );
  assert.deepEqual(
    repeatedReplayFrame.sample,
    firstReplayFrame.sample
  );

  const replayDeath = deathEvents.find(
    (event) => event.unitId === pair.enemyId
  );
  await client.evaluate(
    `Snowfield._test.seekReplay(${Math.max(0, replayDeath.time - 0.4)}); true`
  );
  const beforeDeathState = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.enemyId})`
  );
  assert.notEqual(beforeDeathState.state, "Death");
  await client.evaluate(
    `Snowfield._test.seekReplay(${replayDeath.time + 1.7}); true`
  );
  const deathHoldState = await client.evaluate(
    `Snowfield._test.getInfantryAnimation(${pair.enemyId})`
  );
  assert.equal(deathHoldState.state, "Death");
  assert.ok(deathHoldState.sample.actionTimes.Death >= 1.49);

  const transportStart = 0.1;
  await client.evaluate(
    `Snowfield._test.seekReplay(${transportStart});
     document.getElementById('replay-speed').value = '0.5';
     document.getElementById('replay-speed').dispatchEvent(new Event('change', { bubbles: true }));
     document.getElementById('replay-play').click(); true`
  );
  const slowStart = await client.evaluate("Snowfield._test.replayClock()");
  await delay(1000);
  await client.evaluate("document.getElementById('replay-play').click(); true");
  const slowEnd = await client.evaluate("Snowfield._test.replayClock()");
  assert.ok(slowEnd.playTime > slowStart.playTime);

  await client.evaluate(
    `Snowfield._test.seekReplay(${transportStart});
     document.getElementById('replay-speed').value = '2';
     document.getElementById('replay-speed').dispatchEvent(new Event('change', { bubbles: true }));
     document.getElementById('replay-play').click(); true`
  );
  const fastStart = await client.evaluate("Snowfield._test.replayClock()");
  await delay(1000);
  await client.evaluate("document.getElementById('replay-play').click(); true");
  const fastEnd = await client.evaluate("Snowfield._test.replayClock()");
  assert.ok(
    fastEnd.playTime - fastStart.playTime >
      (slowEnd.playTime - slowStart.playTime) * 1.5
  );

  await client.evaluate(
    "Snowfield.returnToDeployment(); Snowfield.start(); true"
  );
  await waitForValue(
    () => client.evaluate(`(() => {
      const state = Snowfield.getState();
      return {
        status: state.infantryRendering.status,
        ready: state.infantryRendering.readyUnits,
        total: state.units.filter((unit) => unit.type === 'sword').length
      };
    })()`),
    (value) => value?.status === "ready" &&
      value.total > 0 &&
      value.ready === value.total
  );
  await delay(9000);
  await client.evaluate(`(() => {
    const live = Snowfield.getState().units.filter((unit) => !unit.dead);
    const center = live.reduce((sum, unit) => ({
      x: sum.x + unit.x,
      z: sum.z + unit.z
    }), { x: 0, z: 0 });
    center.x /= Math.max(1, live.length);
    center.z /= Math.max(1, live.length);
    Snowfield.setCameraMode('free');
    Snowfield._test.setCamera({
      yaw: 0.38,
      pitch: 0.48,
      distance: 62,
      mode: 'free',
      focusX: center.x,
      focusZ: center.z
    });
    return true;
  })()`);
  await delay(800);
  const combatScreenshot = await screenshot(client, "multi-unit-combat");

  const state = await client.evaluate("Snowfield.getState()");
  const errors = await client.evaluate("window.__snowfieldErrors || []");
  assert.deepEqual(errors, []);
  assert.equal(state.infantryRendering.loadCount, 1);
  assert.equal(
    state.infantryRendering.activeAnimationControllers,
    state.units.filter((unit) => unit.type === "sword").length
  );
  assert.equal(
    state.infantryRendering.readyUnits,
    state.units.filter((unit) => unit.type === "sword").length
  );

  await writeFile(
    join(OUTPUT_DIRECTORY, "browser-qa.json"),
    `${JSON.stringify({
      generatedAt: new Date().toISOString(),
      browser: browser.executable,
      screenshots: {
        idle: idleScreenshot,
        walk: walkScreenshot,
        run: runScreenshot,
        attack: attackScreenshot,
        death: deathScreenshot,
        replay: replayScreenshot,
        multiUnitCombat: combatScreenshot
      },
      diagnostics,
      skeletonIndependence: {
        player: blue.skeletonRootId,
        enemy: red.skeletonRootId
      },
      factionMaterials: {
        blue: blueArmor,
        red: redArmor
      },
      idlePresentation: {
        blue,
        red
      },
      pauseFrozenAt: pauseStart.sample.actionTimes.Idle,
      attackEvents,
      deathEvents,
      replayRepeatSampleStable: true,
      finalRenderingState: state.infantryRendering,
      browserErrors: errors
    }, null, 2)}\n`,
    "utf8"
  );
});
