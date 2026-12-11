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
  return null;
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
  throw new Error(`Timed out waiting for browser value: ${JSON.stringify(value)}`);
}

async function launchBrowser(baseUrl) {
  const executable = findBrowserExecutable();
  if (!executable) return null;
  const debugPort = await getFreePort();
  const profileDirectory = await mkdtemp(join(tmpdir(), "snowfield-replay-browser-"));
  const browser = spawn(executable, [
    "--headless",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDirectory}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-features=CalculateNativeWinOcclusion",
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
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
        .then((response) => response.json());
      target = targets.find((candidate) =>
        candidate.type === "page" &&
        candidate.webSocketDebuggerUrl &&
        String(candidate.url).startsWith(baseUrl)
      );
      if (target) break;
    } catch {
      // The DevTools listener is still starting.
    }
    await delay(100);
  }
  if (!target) {
    await stopProcess(browser);
    throw new Error(`Replay browser target unavailable:\n${output}`);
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
        // The browser may already be closed.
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

test("real browser replay loads, seeks, inspects, imports, exports and preserves live pages", {
  timeout: 180000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const browser = await launchBrowser(`${server.baseUrl}/replay.html?test=1`);
  if (!browser) {
    t.skip("Chrome or Edge is not installed");
    return;
  }
  t.after(() => browser.close());
  const { client } = browser;

  const loaded = await waitForValue(
    () => client.evaluate(`(() => {
      const state = window.SnowfieldReplay?.getState?.();
      return state ? {
        ...state,
        readyState: document.readyState,
        canvas: {
          width: document.getElementById("replay-field")?.width || 0,
          height: document.getElementById("replay-field")?.height || 0
        }
      } : null;
    })()`),
    (state) => state?.ready && !state.loading && Boolean(state.matchId),
    30000
  );
  assert.equal(loaded.experimentId, "v0.6.0-m6-replay");
  assert.equal(loaded.matchId, "f1ab02c6126fdd5114b2160e");
  assert.ok(loaded.capabilities.includes("state_complete"));
  assert.ok(loaded.capabilities.includes("partial_replay") === false);
  assert.ok(loaded.canvas.width > 0 && loaded.canvas.height > 0);
  assert.equal(loaded.frame.source, "keyframe");
  assert.equal(loaded.frame.observedUnits, 102);
  assert.equal(loaded.frame.totalUnits, 102);

  const pageMetrics = await client.evaluate(`(() => {
    const navigation = performance.getEntriesByType("navigation")[0];
    return {
      domContentLoadedMs: navigation?.domContentLoadedEventEnd || 0,
      loadEventMs: navigation?.loadEventEnd || 0,
      eventRows: document.querySelectorAll(".event-row").length,
      statusText: document.getElementById("replay-status").textContent
    };
  })()`);
  assert.ok(pageMetrics.eventRows > 0 && pageMetrics.eventRows <= 50);
  assert.doesNotMatch(pageMetrics.statusText, /失败/);
  await client.evaluate("document.getElementById('compare-replay').click(); true");
  assert.equal(await client.evaluate("document.getElementById('clear-compare').hidden"), false);

  await client.evaluate("SnowfieldReplay.pause(); SnowfieldReplay.seek(0); true");
  let state = await client.evaluate("SnowfieldReplay.getState()");
  assert.equal(state.frame.exact, true);
  assert.equal(state.frame.source, "keyframe");
  assert.equal(state.frame.observedUnits, 102);

  await client.evaluate("SnowfieldReplay.seek(0.5); true");
  state = await client.evaluate("SnowfieldReplay.getState()");
  assert.equal(state.frame.exact, false);
  assert.equal(state.frame.approximate, true);
  assert.equal(state.frame.source, "interpolated_keyframes");
  assert.match(
    await client.evaluate("document.getElementById('frame-kind').textContent"),
    /近似插值/
  );

  const seekMs = await client.evaluate(`(() => {
    const start = performance.now();
    SnowfieldReplay.seek(12);
    return performance.now() - start;
  })()`);
  state = await client.evaluate("SnowfieldReplay.getState()");
  assert.ok(Math.abs(state.time - 12) < 0.05);

  await client.evaluate("document.getElementById('replay-speed').value = '4'; document.getElementById('replay-speed').dispatchEvent(new Event('change', { bubbles: true })); SnowfieldReplay.play(); true");
  const beforePlay = await client.evaluate("SnowfieldReplay.getState().time");
  await delay(450);
  const afterPlay = await client.evaluate("SnowfieldReplay.getState().time");
  assert.ok(afterPlay > beforePlay);
  assert.equal(await client.evaluate("SnowfieldReplay.getState().speed"), 4);
  await client.evaluate("SnowfieldReplay.pause(); true");

  await client.evaluate(`(() => {
    const timeline = document.getElementById("replay-timeline");
    timeline.value = "8.5";
    timeline.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  state = await client.evaluate("SnowfieldReplay.getState()");
  assert.ok(Math.abs(state.time - 8.5) < 0.05, JSON.stringify(state));

  await client.evaluate("SnowfieldReplay.activateTab('decision'); true");
  const decisionText = await client.evaluate("document.getElementById('detail-body').textContent");
  assert.match(decisionText, /决策序列/);
  assert.match(decisionText, /真实记录/);
  assert.doesNotMatch(decisionText, /undefined/);
  await client.evaluate(`(() => {
    const commandEvent = SnowfieldReplay.getModel().events.find((event) =>
      event.eventType === "command"
    );
    SnowfieldReplay.selectEvent(commandEvent);
    SnowfieldReplay.activateTab("decision");
    return true;
  })()`);
  const commandClick = await client.evaluate(`(() => {
    const row = document.querySelector(".command-row");
    if (row) row.click();
    return {
      rowCount: document.querySelectorAll(".command-row").length,
      clicked: Boolean(row),
      text: row?.textContent || ""
    };
  })()`);
  const highlighted = await client.evaluate("SnowfieldReplay._test.highlightedUnitIds()");
  assert.ok(highlighted.length > 0, JSON.stringify({ commandClick, highlighted }));
  assert.match(
    await client.evaluate("document.getElementById('detail-body').textContent"),
    /命令列表/
  );

  await client.evaluate("SnowfieldReplay.selectUnit(4); true");
  const unitText = await client.evaluate("document.getElementById('detail-body').textContent");
  assert.match(unitText, /单位基础信息/);
  assert.match(unitText, /长枪兵/);
  assert.doesNotMatch(unitText, /undefined/);

  await client.evaluate("SnowfieldReplay.activateTab('formation'); true");
  assert.match(
    await client.evaluate("document.getElementById('detail-body').textContent"),
    /当前阵型分布/
  );
  await client.evaluate("SnowfieldReplay.activateTab('movement'); true");
  assert.match(
    await client.evaluate("document.getElementById('detail-body').textContent"),
    /防御|移动|路径/
  );
  await client.evaluate("SnowfieldReplay.activateTab('synergy'); true");
  const synergyText = await client.evaluate("document.getElementById('detail-body').textContent");
  assert.match(synergyText, /协同概览/);
  assert.match(synergyText, /真实互动/);
  await client.evaluate("document.querySelector('.synergy-card-head')?.click(); true");
  assert.ok(await client.evaluate("SnowfieldReplay._test.overlayCount()") > 0);
  assert.match(
    await client.evaluate("document.getElementById('detail-body').textContent"),
    /参与单位/
  );
  await client.evaluate(`(() => {
    const blockEvent = SnowfieldReplay.getModel().events.find((event) =>
      event.eventType === "block"
    );
    SnowfieldReplay.selectEvent(blockEvent);
    SnowfieldReplay.activateTab("events");
    return true;
  })()`);
  assert.match(
    await client.evaluate("document.getElementById('detail-body').textContent"),
    /格挡/
  );

  const formCamera = await client.evaluate("SnowfieldReplay._test.camera()");
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: 690,
    y: 330,
    button: "right",
    buttons: 2,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: 760,
    y: 370,
    button: "right",
    buttons: 2
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: 760,
    y: 370,
    button: "right",
    buttons: 0,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: 690,
    y: 330,
    button: "middle",
    buttons: 4,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: 730,
    y: 360,
    button: "middle",
    buttons: 4
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: 730,
    y: 360,
    button: "middle",
    buttons: 0,
    clickCount: 1
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: 690,
    y: 330,
    deltaX: 0,
    deltaY: -120
  });
  const movedCamera = await client.evaluate("SnowfieldReplay._test.camera()");
  assert.notEqual(movedCamera.yaw, formCamera.yaw);
  assert.notDeepEqual(movedCamera.focus, formCamera.focus);
  assert.notEqual(movedCamera.distance, formCamera.distance);

  await client.evaluate("SnowfieldReplay.resetCamera(); SnowfieldReplay.seek(22.6); SnowfieldReplay.activateTab('synergy'); true");
  await mkdir(join(PROJECT_ROOT, "test-artifacts"), { recursive: true });
  const screenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-v0.6.0-replay.png"),
    Buffer.from(screenshot.data, "base64")
  );

  const exportResult = await client.evaluate(`(async () => {
    const start = performance.now();
    window.__snowfieldReplayExport = await SnowfieldReplay.exportCurrent();
    return {
      ms: performance.now() - start,
      bytes: new Blob([window.__snowfieldReplayExport]).size
    };
  })()`);
  assert.ok(exportResult.bytes > 1_000_000);

  const importStarted = Date.now();
  await client.evaluate(`(() => {
    const file = new File(
      [window.__snowfieldReplayExport],
      "roundtrip.snowfield-replay.json",
      { type: "application/json" }
    );
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const input = document.getElementById("import-replay-file");
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate("SnowfieldReplay._test.importedSeen()"),
    (count) => count >= 1,
    40000
  );
  const importMs = Date.now() - importStarted;
  assert.match(
    await client.evaluate("document.getElementById('match-list').textContent"),
    /导入/
  );
  await client.evaluate("SnowfieldReplay.activateTab('stats'); true");
  assert.match(
    await client.evaluate("document.getElementById('detail-body').textContent"),
    /历史比赛对比/
  );
  await client.evaluate("document.getElementById('clear-compare').click(); true");
  assert.equal(await client.evaluate("document.getElementById('clear-compare').hidden"), true);

  await client.evaluate("SnowfieldReplay.loadExperiment('v0.6.0-m5-adaptive').then(() => SnowfieldReplay.loadMatch('v0.6.0-m5-adaptive', 'f2627abf7b46536d6554d292'))");
  const partial = await waitForValue(
    () => client.evaluate("SnowfieldReplay.getState()"),
    (value) => value.matchId === "f2627abf7b46536d6554d292" && !value.loading,
    30000
  );
  assert.ok(partial.capabilities.includes("partial_replay"));
  assert.ok(partial.frame.observedUnits < partial.frame.totalUnits);
  assert.match(
    await client.evaluate("document.getElementById('frame-kind').textContent"),
    /部分采样/
  );
  const partialScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-v0.6.0-replay-partial.png"),
    Buffer.from(partialScreenshot.data, "base64")
  );

  await client.evaluate("SnowfieldReplay.loadMatch('v0.6.0-m6-replay', 'f1ab02c6126fdd5114b2160e'); true");
  await waitForValue(
    () => client.evaluate("SnowfieldReplay.getState()"),
    (value) => value.matchId === "f1ab02c6126fdd5114b2160e" && !value.loading,
    30000
  );
  await client.evaluate("SnowfieldReplay.seek(10); SnowfieldReplay.setSpeed(1); SnowfieldReplay.play(); true");
  const frameCost = await client.evaluate("SnowfieldReplay._test.frameCost(10)");
  const fps = await client.evaluate(`new Promise((resolve) => {
    let frames = 0;
    const started = performance.now();
    function sample(timestamp) {
      frames += 1;
      if (timestamp - started >= 1200) {
        resolve({ frames, elapsed: timestamp - started });
      } else {
        requestAnimationFrame(sample);
      }
    }
    requestAnimationFrame(sample);
  })`);
  await client.evaluate("SnowfieldReplay.pause(); true");
  const renderFps = fps.frames / (fps.elapsed / 1000);
  assert.ok(renderFps >= 8, JSON.stringify({ fps, frameCost }));
  const memory = await client.evaluate(`({
    usedJSHeapSize: performance.memory?.usedJSHeapSize || null,
    totalJSHeapSize: performance.memory?.totalJSHeapSize || null
  })`);

  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "v0.6.0-m6-browser-performance.json"),
    `${JSON.stringify({
      generatedAt: new Date().toISOString(),
      pageMetrics,
      seekMs,
      export: exportResult,
      importMs,
      frameCost,
      playback: { ...fps, fps: renderFps },
      memory
    }, null, 2)}\n`,
    "utf8"
  );

  await client.evaluate("SnowfieldReplay.loadExperiment('v0.6.0-m7-replay-cases-candidate'); true");
  const m7Replay = await waitForValue(
    () => client.evaluate(`(() => {
      const model = SnowfieldReplay?.getModel();
      const state = SnowfieldReplay?.getState();
      return model && state ? {
        experimentId: state.experimentId,
        matchId: state.matchId,
        loading: state.loading,
        playerStrategy: model.manifest.playerStrategy,
        strategyVersion: model.plan?.strategies?.["adaptive-v2"]?.version || null,
        eventCount: model.events.length,
        persistedReasons: model.decisions.filter((decision) =>
          decision.reasonTrace?.some((reason) =>
            reason.code === "engagement_point_persisted"
          )
        ).length
      } : null;
    })()`),
    (value) =>
      value?.experimentId === "v0.6.0-m7-replay-cases-candidate" &&
      !value.loading,
    30000
  );
  assert.equal(m7Replay.playerStrategy, "adaptive-v2");
  assert.ok(m7Replay.eventCount > 0);
  assert.ok(m7Replay.persistedReasons > 0);
  await client.evaluate(`(() => {
    const decision = SnowfieldReplay.getModel().decisions.find((candidate) =>
      candidate.reasonTrace?.some((reason) =>
        reason.code === "engagement_point_persisted"
      )
    );
    SnowfieldReplay.pause();
    SnowfieldReplay.seek(decision.simTime);
    SnowfieldReplay.activateTab("decision");
    return true;
  })()`);
  assert.match(
    await client.evaluate("document.getElementById('detail-body').textContent"),
    /engagement_point_persisted/
  );
  const m7Screenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-v0.6.0-m7-adaptive.png"),
    Buffer.from(m7Screenshot.data, "base64")
  );

  await client.send("Page.navigate", { url: `${server.baseUrl}/?test=1` });
  await waitForValue(
    () => client.evaluate("document.readyState === 'complete' && Boolean(window.Snowfield)"),
    Boolean,
    30000
  );
  assert.equal(await client.evaluate("Snowfield.getState().phase"), "deploy");
  assert.equal(
    await client.evaluate("document.querySelector('a[href=\"/replay.html\"]')?.textContent"),
    "实验复盘"
  );
  await client.evaluate("document.getElementById('agent-center-button').click(); true");
  assert.equal(await client.evaluate("document.getElementById('agent-center').hidden"), false);

  const fatalErrors = client.events.filter((event) =>
    event.method === "Runtime.exceptionThrown"
  );
  assert.deepEqual(fatalErrors, []);
});
