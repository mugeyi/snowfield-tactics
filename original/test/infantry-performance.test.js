import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
const OUTPUT = join(
  PROJECT_ROOT,
  "design",
  "m9-p0",
  "game-integration",
  "performance-browser.json"
);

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
    this.nextId = 0;
    this.pending = new Map();
  }

  async connect() {
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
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
  const profileDirectory = await mkdtemp(join(tmpdir(), "snowfield-perf-"));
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
  await client.send("Performance.enable");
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

function metricValue(metrics, name) {
  return Number(metrics.metrics.find((metric) => metric.name === name)?.value || 0);
}

function percentile(values, quantile) {
  if (!values.length) return 0;
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * quantile))];
}

test("1/10/30/50 standard infantry stay bounded and release cleanly", {
  timeout: 180000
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

  const results = [];
  for (const requested of [1, 10, 30, 50]) {
    await client.evaluate(
      "Snowfield.returnToDeployment(); true"
    );
    await client.evaluate(
      `Snowfield._test.setStandardInfantryScenario(${requested}); Snowfield.start(); Snowfield.setPaused(true); true`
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
        value.total === requested &&
        value.ready === requested
    );
    await client.evaluate(`(() => {
      Snowfield.setCameraMode('free');
      Snowfield._test.setCamera({
        yaw: 0,
        pitch: 0.62,
        distance: ${requested >= 30 ? 70 : 38},
        mode: 'free',
        focusX: 0,
        focusZ: 0
      });
      return true;
    })()`);
    await delay(1500);

    const beforeMetrics = await client.send("Performance.getMetrics");
    const frameTimes = await client.evaluate(`new Promise((resolve) => {
      const samples = [];
      let previous = null;
      const started = performance.now();
      function frame(timestamp) {
        if (previous !== null) samples.push(timestamp - previous);
        previous = timestamp;
        if (timestamp - started < 3000) requestAnimationFrame(frame);
        else resolve(samples);
      }
      requestAnimationFrame(frame);
    })`);
    const afterMetrics = await client.send("Performance.getMetrics");
    const state = await client.evaluate("Snowfield.getState()");
    const renderStats = await client.evaluate("Snowfield._test.renderStats()");
    const elapsedSeconds =
      (metricValue(afterMetrics, "Timestamp") -
        metricValue(beforeMetrics, "Timestamp")) || 2;
    const cpuPercent =
      ((metricValue(afterMetrics, "TaskDuration") -
        metricValue(beforeMetrics, "TaskDuration")) /
        elapsedSeconds) * 100;
    const fps = frameTimes.length / elapsedSeconds;
    const result = {
      standardInfantry: requested,
      sceneUnits: state.units.length,
      idleOnlySimulationPaused: true,
      fps: Number(fps.toFixed(2)),
      rafFrameTimeMs: {
        p50: Number(percentile(frameTimes, 0.5).toFixed(3)),
        p95: Number(percentile(frameTimes, 0.95).toFixed(3))
      },
      rendererRenderMs: state.performance.render,
      drawCalls: renderStats.drawCalls,
      triangles: renderStats.triangles,
      glbLoadCount: state.infantryRendering.loadCount,
      activeAnimationControllers:
        state.infantryRendering.activeAnimationControllers,
      jsHeapBytes: renderStats.jsHeapBytes,
      mainThreadCpuPercent: Number(cpuPercent.toFixed(2)),
      geometries: renderStats.geometries,
      textures: renderStats.textures
    };
    assert.equal(result.glbLoadCount, 1);
    assert.equal(result.activeAnimationControllers, requested);
    assert.ok(result.rafFrameTimeMs.p95 < 350, JSON.stringify(result));
    results.push(result);

    await client.evaluate("Snowfield.returnToDeployment(); true");
    await delay(250);
    const released = await client.evaluate(`(() => {
      const state = Snowfield.getState();
      const render = Snowfield._test.renderStats();
      return {
        active: state.infantryRendering.activeAnimationControllers,
        ready: state.infantryRendering.readyUnits,
        loadCount: state.infantryRendering.loadCount,
        textures: render.textures,
        geometries: render.geometries
      };
    })()`);
    assert.equal(released.active, 0);
    assert.equal(released.ready, 0);
    assert.equal(released.loadCount, 1);
    assert.ok(released.textures <= 5, JSON.stringify(released));
    results[results.length - 1].releasedRenderResources = released;
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    browser: browser.executable,
    note: "Paused Idle render baseline to isolate skeletal rendering cost.",
    results
  };
  await writeFile(OUTPUT, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
});
