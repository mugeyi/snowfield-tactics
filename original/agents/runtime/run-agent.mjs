#!/usr/bin/env node
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { BUILT_IN_STRATEGIES } from "../strategies/index.mjs";
import { AGENT_DEFAULTS } from "../protocol/config.js";

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith("--")) continue;
    const [rawKey, inlineValue] = argument.slice(2).split("=", 2);
    const key = rawKey.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (inlineValue !== undefined) {
      options[key] = inlineValue;
    } else if (argv[index + 1] && !argv[index + 1].startsWith("--")) {
      options[key] = argv[++index];
    } else {
      options[key] = true;
    }
  }
  return options;
}

async function loadStrategy(options) {
  let strategy;
  if (options.strategyModule) {
    strategy = await import(pathToFileURL(resolve(process.cwd(), options.strategyModule)).href);
  } else {
    strategy = BUILT_IN_STRATEGIES[options.strategy || "defensive"];
  }
  if (!strategy) {
    throw new Error(`Unknown built-in strategy: ${options.strategy}`);
  }
  if (typeof strategy.decide !== "function") {
    throw new Error("Strategy module must export decide(snapshot, context)");
  }
  return strategy;
}

class AgentApi {
  constructor(baseUrl, protocolVersion) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.token = null;
    this.protocolVersion = protocolVersion;
  }

  route(path) {
    return `/api/agent/v${this.protocolVersion}${path}`;
  }

  async request(path, {
    method = "GET",
    body = null,
    timeoutMs = 3000
  } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "x-snowfield-protocol": String(this.protocolVersion),
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {})
        },
        body: body === null ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      const text = await response.text();
      let payload;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = text;
      }
      if (!response.ok) {
        const error = new Error(payload?.error || `HTTP ${response.status}`);
        error.status = response.status;
        error.code = payload?.code;
        throw error;
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  register(config) {
    return this.request(this.route("/register"), {
      method: "POST",
      body: {
        protocolVersion: this.protocolVersion,
        ...config
      }
    }).then((result) => {
      if (result.token) this.token = result.token;
      return result;
    });
  }

  state() {
    return this.request(this.route("/state")).then((result) => result.snapshot);
  }

  heartbeat(decision = false, error = null, decisionMs = null) {
    return this.request(this.route("/heartbeat"), {
      method: "POST",
      body: { decision, error, decisionMs }
    });
  }

  orders(batch) {
    return this.request(this.route("/orders"), {
      method: "POST",
      body: batch
    });
  }

  disconnect() {
    return this.request(this.route("/disconnect"), { method: "POST", body: {} });
  }
}

const options = parseArguments(process.argv.slice(2));
const side = options.side || "player";
if (!["player", "enemy"].includes(side)) {
  console.error("--side must be player or enemy");
  process.exit(2);
}
const strategy = await loadStrategy(options);
const meta = strategy.meta || {
  id: options.strategy || "custom",
  name: options.name || "Custom Agent",
  version: "0.0.0"
};
const agentId = options.agentId || `${meta.id}-${side}`;
const protocolVersion = Number(
  options.protocolVersion ||
  meta.protocolVersion ||
  AGENT_DEFAULTS.protocolVersion
);
if (!AGENT_DEFAULTS.supportedProtocolVersions.includes(protocolVersion)) {
  console.error("--protocol-version must be 1 or 2");
  process.exit(2);
}
if (
  meta.protocolVersion &&
  Number(meta.protocolVersion) !== protocolVersion
) {
  console.error(
    `strategy ${meta.id} requires protocol ${meta.protocolVersion}, not ${protocolVersion}`
  );
  process.exit(2);
}
const api = new AgentApi(
  options.api ||
  process.env.SNOWFIELD_API_ROOT ||
  "http://127.0.0.1:4173",
  protocolVersion
);
const decisionMs = Math.max(
  250,
  Number(options.decisionMs || AGENT_DEFAULTS.decisionIntervalMs)
);
const timeoutMs = Math.max(
  500,
  Number(options.requestTimeoutMs || AGENT_DEFAULTS.requestTimeoutMs)
);
const decisionTimeoutMs = Math.max(
  250,
  Number(options.decisionTimeoutMs || AGENT_DEFAULTS.decisionTimeoutMs)
);
const once = Boolean(options.once);
const eventStream = options.events === "json" || process.env.SNOWFIELD_AGENT_EVENTS === "json";
const tokenFile = options.tokenFile ||
  process.env.SNOWFIELD_AGENT_TOKEN_FILE ||
  null;

if (tokenFile && !api.token) {
  try {
    api.token = (await readFile(resolve(process.cwd(), tokenFile), "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

let running = true;
let memory = {};
let decisionNumber = 0;
let previousBattleId = null;
let started = false;
const runtimeInstanceId = randomUUID().slice(0, 8);

function emitEvent(type, data = {}) {
  if (!eventStream) return;
  console.log(`SF_EVENT ${JSON.stringify({
    type,
    timestamp: new Date().toISOString(),
    ...data
  })}`);
}

async function withTimeout(promise, timeoutMs, label) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`${label} timed out after ${timeoutMs} ms`);
          error.code = "DECISION_TIMEOUT";
          reject(error);
        }, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function stop() {
  running = false;
  try {
    if (api.token) await api.disconnect();
  } catch {
    // The server may already be gone.
  }
}

process.on("SIGINT", async () => {
  await stop();
  process.exit(0);
});
process.on("SIGTERM", async () => {
  await stop();
  process.exit(0);
});

async function register() {
  const registered = await api.register({
    agentId,
    name: options.name || meta.name,
    version: meta.version,
    strategy: meta.id,
    side,
    requestTimeoutMs: timeoutMs
  });
  if (tokenFile && api.token) {
    const absoluteTokenFile = resolve(process.cwd(), tokenFile);
    await mkdir(dirname(absoluteTokenFile), { recursive: true });
    await writeFile(absoluteTokenFile, api.token, { mode: 0o600 });
  }
  started = true;
  console.log(
    `[${meta.name}] registered as ${agentId} on ${side}; status=${registered.status}`
  );
  emitEvent("registered", {
    agentId,
    side,
    protocolVersion,
    status: registered.status
  });
}

async function loop() {
  await register();
  while (running) {
    const tickStarted = Date.now();
    let didDecide = false;
    let decisionDurationMs = null;
    try {
      const snapshot = await api.state();
      if (previousBattleId && previousBattleId !== snapshot.battleId) {
        memory = {};
        decisionNumber = 0;
      }
      previousBattleId = snapshot.battleId;
      if (
        snapshot.battlePhase === "battle" &&
        snapshot.control[side] === "external" &&
        snapshot.agent?.bound
      ) {
        decisionNumber += 1;
        didDecide = true;
        emitEvent("decision_start", {
          agentId,
          side,
          decisionNumber,
          simulationTime: snapshot.simulationTime
        });
        const decisionStarted = performance.now();
        const decision = await withTimeout(
          strategy.decide(snapshot, {
            memory,
            side,
            decisionNumber
          }),
          decisionTimeoutMs,
          "Agent decision"
        );
        decisionDurationMs = performance.now() - decisionStarted;
        emitEvent("decision_complete", {
          agentId,
          side,
          decisionNumber,
          durationMs: Number(decisionDurationMs.toFixed(2))
        });
        memory = decision.memory || memory;
        const commands = (decision.commands || []).map((command, index) => ({
          ...command,
          side,
          clientOrderId:
            command.clientOrderId ||
            `${agentId}-${runtimeInstanceId}-${snapshot.battleId}-${decisionNumber}-${index}`
        }));
        if (commands.length > 0) {
          const result = await api.orders({
            protocolVersion,
            battleId: snapshot.battleId,
            batchId: `${agentId}-${runtimeInstanceId}-${snapshot.battleId}-${decisionNumber}`,
            commands
          });
          console.log(
            `[${meta.name}] t=${snapshot.simulationTime.toFixed(1)} ` +
            `accepted=${result.accepted.length} rejected=${result.rejected.length}`
          );
          emitEvent("order_submitted", {
            agentId,
            side,
            batchId: `${agentId}-${runtimeInstanceId}-${snapshot.battleId}-${decisionNumber}`,
            accepted: result.accepted.length,
            rejected: result.rejected.length
          });
          if (result.rejected.length > 0) {
            console.warn(`[${meta.name}] rejected`, result.rejected);
            emitEvent("order_rejected", {
              agentId,
              side,
              message: result.rejected.map((item) => item.code).join(", "),
              rejected: result.rejected
            });
          }
        }
      }
      await api.heartbeat(didDecide, null, decisionDurationMs);
      emitEvent("heartbeat", {
        agentId,
        side
      });
    } catch (error) {
      console.error(`[${meta.name}] loop error:`, error.code || error.message);
      emitEvent(error.code === "AGENT_WAITING_FOR_BATTLE" ? "waiting_for_battle" : "error", {
        agentId,
        side,
        code: error.code || "AGENT_ERROR",
        message: error.message
      });
      try {
        if (api.token) {
          await api.heartbeat(false, error.message, null);
          emitEvent("heartbeat", {
            agentId,
            side
          });
        }
      } catch {
        // A failed error heartbeat must not stop the Agent loop.
      }
      if (error.status === 401) {
        try {
          await register();
        } catch (registerError) {
          console.error(`[${meta.name}] reconnect failed:`, registerError.message);
        }
      }
    }
    if (once) break;
    const elapsed = Date.now() - tickStarted;
    await new Promise((resolveDelay) =>
      setTimeout(resolveDelay, Math.max(0, decisionMs - elapsed))
    );
  }
  if (started) await stop();
}

loop().catch(async (error) => {
  console.error(`[${meta.name}] fatal:`, error);
  await stop();
  process.exitCode = 1;
});
