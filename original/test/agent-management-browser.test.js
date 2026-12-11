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
  startSnowfieldServer,
  stopProcess
} from "./test-helpers.mjs";

const BROWSER_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
];

const CUSTOM_STRATEGY = `export const meta = {
  id: "browser-uploaded-agent",
  name: "Browser Uploaded Agent",
  version: "2.0.0",
  description: "Loaded through the real browser management center"
};

export function decide() {
  return { commands: [] };
}
`;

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
    await delay(120);
  }
  throw new Error(`Timed out waiting for browser value: ${JSON.stringify(value)}`);
}

async function launchBrowser(baseUrl) {
  const executable = findBrowserExecutable();
  if (!executable) return null;
  const debugPort = await getFreePort();
  const profileDirectory = await mkdtemp(join(tmpdir(), "snowfield-admin-browser-"));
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
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
        .then((response) => response.json());
      target = targets.find((candidate) =>
        candidate.type === "page" &&
        candidate.webSocketDebuggerUrl &&
        String(candidate.url).startsWith(baseUrl)
      );
      if (target) break;
    } catch {
      // DevTools is still starting.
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
        // Browser is already closing.
      }
      client.close();
      await stopProcess(browser);
      await delay(400);
      await rm(profileDirectory, { recursive: true, force: true }).catch(() => {});
    }
  };
}

async function setFileInput(client, selector, name, content) {
  return client.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    const transfer = new DataTransfer();
    transfer.items.add(new File(
      [${JSON.stringify(content)}],
      ${JSON.stringify(name)},
      { type: "text/javascript" }
    ));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return input.files[0]?.name || "";
  })()`);
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("real browser manages uploaded strategies and full Agent process lifecycle", {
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

  const capabilities = await fetch(`${server.baseUrl}/api/capabilities`)
    .then((response) => response.json());
  assert.ok(capabilities.managementKey);

  try {
    await waitForValue(
      () => client.evaluate(
        "Boolean(window.Snowfield && window.SnowfieldAgentAdmin)"
      ),
      Boolean
    );
  } catch (error) {
    const pageState = await client.evaluate(`JSON.stringify({
      href: location.href,
      title: document.title,
      readyState: document.readyState,
      text: document.body?.innerText?.slice(0, 300) || ""
    })`);
    const logs = client.events
      .filter((event) =>
        event.method === "Runtime.exceptionThrown" ||
        event.method === "Log.entryAdded"
      )
      .map((event) => event.params);
    throw new Error(
      `${error.message}\n${pageState}\n${browser.output()}\n${JSON.stringify(logs)}`
    );
  }
  await client.evaluate(`(() => {
    window.__confirmMessages = [];
    window.confirm = (message) => {
      window.__confirmMessages.push(String(message));
      return true;
    };
    document.getElementById("agent-center-button").click();
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().strategies.length"),
    (count) => count >= 10
  );
  for (const name of [
    "V2 Defensive Commander",
    "V2 Aggressive Commander",
    "V2 Evasive Commander",
    "V2 Apex Commander",
    "V2 Adaptive Commander"
  ]) {
    assert.equal(
      await client.evaluate(
        `SnowfieldAgentAdmin.getState().strategies.some((entry) => entry.name === ${JSON.stringify(name)})`
      ),
      true,
      name
    );
  }
  assert.equal(
    await client.evaluate("SnowfieldAgentAdmin.getState().hasManagementKey"),
    true
  );
  assert.deepEqual(
    await client.evaluate("SnowfieldAgentAdmin.getState().instances.length"),
    0
  );

  assert.equal(
    await setFileInput(
      client,
      "#strategy-file",
      "browser-uploaded.mjs",
      CUSTOM_STRATEGY
    ),
    "browser-uploaded.mjs"
  );
  await client.evaluate(
    "document.getElementById('strategy-upload-form').requestSubmit(); true"
  );
  const uploaded = await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().strategies"),
    (strategies) => strategies.some((strategy) =>
      strategy.name === "Browser Uploaded Agent"
    )
  );
  const custom = uploaded.find((strategy) => strategy.name === "Browser Uploaded Agent");
  assert.equal(custom.builtin, false);
  assert.equal(custom.fileName, "browser-uploaded.mjs");
  assert.deepEqual(
    await client.evaluate("SnowfieldAgentAdmin.getState().instances.length"),
    0,
    "uploading a strategy must not launch it"
  );

  await client.evaluate(`(() => {
    const strategySelect = document.getElementById("agent-strategy-select");
    strategySelect.value = ${JSON.stringify(custom.id)};
    strategySelect.dispatchEvent(new Event("change", { bubbles: true }));
    const idInput = document.getElementById("agent-id-input");
    idInput.value = "browser-custom-player";
    idInput.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("agent-side-select").value = "player";
    document.getElementById("agent-decision-select").value = "600";
    document.getElementById("agent-start-form").requestSubmit();
    return true;
  })()`);
  const customInstances = await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().instances"),
    (instances) => instances.find((instance) =>
      instance.agentId === "browser-custom-player" &&
      instance.alive &&
      instance.registered &&
      instance.lastHeartbeatAt
    )
  );
  const customInstance = customInstances.find((instance) =>
    instance.agentId === "browser-custom-player"
  );
  assert.ok(
    Number(customInstance.pid) > 0,
    JSON.stringify(customInstance)
  );
  assert.match(
    await client.evaluate("window.__confirmMessages.join('\\n')"),
    /本机用户|Node\.js 权限|安全沙箱/
  );

  await client.evaluate(`(() => {
    const strategySelect = document.getElementById("agent-strategy-select");
    strategySelect.value = "builtin-defensive-v2";
    strategySelect.dispatchEvent(new Event("change", { bubbles: true }));
    const idInput = document.getElementById("agent-id-input");
    idInput.value = "browser-defensive-enemy";
    idInput.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("agent-side-select").value = "enemy";
    document.getElementById("agent-decision-select").value = "600";
    document.getElementById("agent-start-form").requestSubmit();
    return true;
  })()`);
  const twoRunning = await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().instances"),
    (instances) => {
      const alive = instances.filter((instance) => instance.alive);
      return alive.length === 2 &&
        alive.every((instance) => instance.registered && instance.lastHeartbeatAt);
    }
  );
  const defensive = twoRunning.find((instance) =>
    instance.agentId === "browser-defensive-enemy"
  );
  assert.ok(defensive?.registered);
  assert.equal(defensive.protocolVersion, 2);

  await client.evaluate(`(() => {
    window.Snowfield.setControl("player", "external");
    window.Snowfield.setControl("enemy", "external");
    const playerSelect = document.getElementById("player-admin-agent-select");
    playerSelect.value = "browser-custom-player";
    playerSelect.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('[data-bind-agent="player"]').click();
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().bindings.player"),
    (value) => value === "browser-custom-player"
  );
  await client.evaluate(`(() => {
    const enemySelect = document.getElementById("enemy-admin-agent-select");
    enemySelect.value = "browser-defensive-enemy";
    enemySelect.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('[data-bind-agent="enemy"]').click();
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().bindings"),
    (bindings) =>
      bindings.player === "browser-custom-player" &&
      bindings.enemy === "browser-defensive-enemy"
  );
  const gameControl = await client.evaluate("Snowfield.getState().control");
  assert.equal(gameControl.player, "external");
  assert.equal(gameControl.enemy, "external");

  await client.evaluate("Snowfield.start(); true");
  await waitForValue(
    () => client.evaluate("Snowfield.getState().phase"),
    (phase) => phase === "battle"
  );
  const v2Decision = await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().instances"),
    (instances) => instances.find((instance) =>
      instance.agentId === "browser-defensive-enemy" &&
      instance.protocolVersion === 2 &&
      instance.decisions > 0
    ),
    20000
  );
  assert.ok(v2Decision.some((instance) =>
    instance.agentId === "browser-defensive-enemy" && instance.decisions > 0
  ));
  const runtimeSquads = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) =>
      Object.keys(
        state.agentSquads?.enemy?.["browser-defensive-enemy"] || {}
      ).length > 0,
    20000
  );
  assert.ok(
    Object.keys(runtimeSquads.agentSquads.enemy["browser-defensive-enemy"])
      .length >= 5
  );
  const runtimeOrders = await waitForValue(
    () => client.evaluate("Snowfield.getState()"),
    (state) => Object.values(state.unitOrders?.enemy || {}).some((order) =>
      order.agentId === "browser-defensive-enemy" &&
      ["holdPosition", "volley", "flank", "protect", "defendArea"]
        .includes(order.action)
    ),
    20000
  );
  assert.ok(Object.values(runtimeOrders.unitOrders.enemy).some((order) =>
    order.agentId === "browser-defensive-enemy"
  ));

  await client.evaluate(`(() => {
    const row = [...document.querySelectorAll(".instance-row")]
      .find((candidate) => candidate.textContent.includes("browser-custom-player"));
    row.querySelector('[data-instance-action="logs"]').click();
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate("document.getElementById('agent-log-output').textContent"),
    (text) => /registered|waiting_for_battle|heartbeat/.test(text)
  );
  const pageText = await client.evaluate("document.body.innerText");
  assert.doesNotMatch(pageText, /Bearer\s+[A-Za-z0-9._~+/=-]+/i);
  assert.equal(pageText.includes(capabilities.managementKey), false);

  await mkdir(join(PROJECT_ROOT, "test-artifacts"), { recursive: true });
  const screenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "browser-agent-center.png"),
    Buffer.from(screenshot.data, "base64")
  );

  const unexpectedPid = defensive.pid;
  process.kill(unexpectedPid, "SIGKILL");
  await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().instances"),
    (instances) => instances.some((instance) =>
      instance.instanceId === defensive.instanceId &&
      !instance.alive &&
      instance.status === "crashed"
    )
  );
  assert.equal(processExists(unexpectedPid), false);
  await client.evaluate(`(() => {
    const row = [...document.querySelectorAll(".instance-row")]
      .find((candidate) =>
        candidate.textContent.includes("browser-defensive-enemy") &&
        candidate.textContent.includes("crashed")
      );
    row.querySelector('[data-instance-action="restart"]').click();
    return true;
  })()`);
  const defensiveAfterRestart = await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().instances"),
    (instances) => instances.find((instance) =>
      instance.restartOf === defensive.instanceId &&
      instance.alive &&
      instance.registered
    )
  );
  assert.ok(defensiveAfterRestart.some((instance) =>
    instance.restartOf === defensive.instanceId &&
    instance.agentId === "browser-defensive-enemy"
  ));

  const deleteWhileRunning = await client.evaluate(`(() => {
    const row = [...document.querySelectorAll(".strategy-row")]
      .find((candidate) => candidate.textContent.includes("Browser Uploaded Agent"));
    row.querySelector('[data-strategy-action="delete"]').click();
    return true;
  })()`);
  assert.equal(deleteWhileRunning, true);
  await waitForValue(
    () => client.evaluate("document.getElementById('agent-center-status').textContent"),
    (text) => /STRATEGY_IN_USE|Stop every Agent|删除失败/.test(text)
  );
  assert.ok(
    await client.evaluate(
      "SnowfieldAgentAdmin.getState().strategies.some((entry) => entry.name === 'Browser Uploaded Agent')"
    )
  );

  const firstPid = customInstance.pid;
  await client.evaluate(`(() => {
    const row = [...document.querySelectorAll(".instance-row")]
      .find((candidate) => candidate.textContent.includes("browser-custom-player"));
    row.querySelector('[data-instance-action="restart"]').click();
    return true;
  })()`);
  const restartedInstances = await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().instances"),
    (instances) => instances.find((instance) =>
      instance.restartOf === customInstance.instanceId &&
      instance.alive
    )
  );
  const restarted = restartedInstances.find((instance) =>
    instance.restartOf === customInstance.instanceId
  );
  assert.notEqual(restarted.pid, firstPid);
  await waitForValue(
    async () => processExists(firstPid),
    (exists) => exists === false
  );

  await client.send("Page.reload", { ignoreCache: true });
  await delay(1200);
  await waitForValue(
    () => client.evaluate("Boolean(window.SnowfieldAgentAdmin)"),
    Boolean
  );
  await client.evaluate(`(() => {
    window.__confirmMessages = [];
    window.confirm = (message) => {
      window.__confirmMessages.push(String(message));
      return true;
    };
    document.getElementById("agent-center-button").click();
    return true;
  })()`);
  const afterReload = await waitForValue(
    () => client.evaluate(
      "window.SnowfieldAgentAdmin ? SnowfieldAgentAdmin.getState().instances : null"
    ),
    (instances) => Array.isArray(instances) &&
      instances.filter((instance) => instance.alive).length >= 2
  );
  assert.ok(afterReload.some((instance) =>
    instance.agentId === "browser-custom-player" && instance.alive
  ));
  assert.ok(afterReload.some((instance) =>
    instance.agentId === "browser-defensive-enemy" && instance.alive
  ));

  for (const agentId of ["browser-custom-player", "browser-defensive-enemy"]) {
    await client.evaluate(`(() => {
      const row = [...document.querySelectorAll(".instance-row")]
        .find((candidate) =>
          candidate.textContent.includes(${JSON.stringify(agentId)}) &&
          candidate.querySelector('[data-instance-action="stop"]:not(:disabled)')
        );
      row.querySelector('[data-instance-action="stop"]').click();
      return true;
    })()`);
    await waitForValue(
      () => client.evaluate("SnowfieldAgentAdmin.getState().instances"),
      (instances) => {
        const matching = instances.filter((instance) =>
          instance.agentId === agentId
        );
        return matching.length > 0 && matching.every((instance) => !instance.alive);
      }
    );
  }

  await client.evaluate(`(() => {
    const row = [...document.querySelectorAll(".strategy-row")]
      .find((candidate) => candidate.textContent.includes("Browser Uploaded Agent"));
    row.querySelector('[data-strategy-action="delete"]').click();
    return true;
  })()`);
  await waitForValue(
    () => client.evaluate("SnowfieldAgentAdmin.getState().strategies"),
    (strategies) => !strategies.some((strategy) =>
      strategy.name === "Browser Uploaded Agent"
    )
  );

  const fatalEvents = client.events.filter((event) =>
    event.method === "Runtime.exceptionThrown" ||
    (
      event.method === "Log.entryAdded" &&
      event.params?.entry?.level === "error" &&
      !(
        event.params.entry.source === "network" &&
        event.params.entry.text?.includes("status of 409") &&
        event.params.entry.url?.includes("/api/admin/agents/strategies/")
      )
    )
  );
  assert.deepEqual(fatalEvents, []);
});
