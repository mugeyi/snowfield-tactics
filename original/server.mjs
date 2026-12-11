import { createServer } from "node:http";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { OrderBroker, OrderQueueCapacityError } from "./src/order-broker.js";
import { AgentProtocolError, AgentRegistry } from "./src/agent-registry.js";
import { StrategyLibrary, StrategyLibraryError } from "./src/strategy-library.js";
import {
  AgentProcessManager,
  ProcessManagerError
} from "./src/agent-process-manager.js";
import {
  PROTOCOL_VERSION,
  createAgentSnapshot,
  validateAgentBatch
} from "./agents/protocol/v1.js";
import {
  PROTOCOL_VERSION as PROTOCOL_VERSION_V2,
  createAgentV2Snapshot,
  validateAgentV2Batch
} from "./agents/protocol/v2.js";
import { AGENT_DEFAULTS } from "./agents/protocol/config.js";
import { MAX_REPLAY_BYTES, ReplayLoader } from "./src/replay-loader.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 4173);
const replayDirectory = join(root, "replays");
await mkdir(replayDirectory, { recursive: true });
const agentDataDirectory = process.env.SNOWFIELD_AGENT_DATA_DIR ||
  join(root, "agent-data");
const controlKey = process.env.SNOWFIELD_CONTROL_KEY ||
  randomBytes(32).toString("base64url");
const adminKey = process.env.SNOWFIELD_ADMIN_KEY || null;
const managementKey = process.env.SNOWFIELD_MANAGEMENT_KEY ||
  randomBytes(32).toString("base64url");
const allowedOrigins = new Set([
  `http://127.0.0.1:${port}`,
  `http://localhost:${port}`
]);

let worldState = null;
let stateRevision = 0;
let stateUpdatedAt = null;
const orderBroker = new OrderBroker();
const agentRegistry = new AgentRegistry();
const agentRateWindows = new Map();
const strategyLibrary = await new StrategyLibrary({
  root,
  directory: join(agentDataDirectory, "strategies")
}).initialize();
const agentProcessManager = await new AgentProcessManager({
  root,
  port,
  strategyLibrary,
  dataDirectory: join(agentDataDirectory, "runtime")
}).initialize();
const replayLoader = new ReplayLoader({ root });

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8"
};

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers":
      "content-type,authorization,x-snowfield-protocol,x-snowfield-control-key,x-snowfield-admin-key"
  };
  if (response.corsOrigin) {
    headers["access-control-allow-origin"] = response.corsOrigin;
    headers.vary = "Origin";
  }
  response.writeHead(status, headers);
  response.end(body);
}

function secureTextEqual(first, second) {
  if (!first || !second) return false;
  const firstBuffer = Buffer.from(String(first));
  const secondBuffer = Buffer.from(String(second));
  if (firstBuffer.length !== secondBuffer.length) return false;
  return timingSafeEqual(firstBuffer, secondBuffer);
}

function requireControlKey(request) {
  const supplied = request.headers["x-snowfield-control-key"];
  if (!secureTextEqual(supplied, controlKey)) {
    throw new AgentProtocolError(
      "CONTROL_UNAUTHORIZED",
      "a valid local control key is required",
      401
    );
  }
}

function requireAdminKey(request) {
  if (!adminKey) {
    throw new AgentProtocolError(
      "ADMIN_AUTH_NOT_CONFIGURED",
      "set SNOWFIELD_ADMIN_KEY to enable administrative token rotation",
      503
    );
  }
  if (!secureTextEqual(request.headers["x-snowfield-admin-key"], adminKey)) {
    throw new AgentProtocolError(
      "ADMIN_UNAUTHORIZED",
      "a valid administrator key is required",
      401
    );
  }
}

function requireManagementAccess(request) {
  const remoteAddress = request.socket.remoteAddress || "";
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remoteAddress)) {
    throw new AgentProtocolError(
      "MANAGEMENT_LOCAL_ONLY",
      "Agent management is restricted to the local machine",
      403
    );
  }
  if (!secureTextEqual(request.headers["x-snowfield-admin-key"], managementKey)) {
    throw new AgentProtocolError(
      "MANAGEMENT_UNAUTHORIZED",
      "a valid local management key is required",
      401
    );
  }
  if (request.method !== "GET") {
    const contentType = String(request.headers["content-type"] || "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      throw new AgentProtocolError(
        "INVALID_CONTENT_TYPE",
        "management writes require application/json",
        415
      );
    }
    const fetchSite = request.headers["sec-fetch-site"];
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      throw new AgentProtocolError(
        "CSRF_ORIGIN_REJECTED",
        "management requests must originate from the local game page",
        403
      );
    }
  }
}

function requireLocalReplayAccess(request) {
  const remoteAddress = request.socket.remoteAddress || "";
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remoteAddress)) {
    throw new AgentProtocolError(
      "REPLAY_LOCAL_ONLY",
      "replay data is available only on the local machine",
      403
    );
  }
}

async function readJson(request, { maxBytes = 10_000_000 } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new Error(`Request body exceeds ${Math.floor(maxBytes / 1_000_000)} MB`);
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function bearerToken(request, url) {
  const authorization = request.headers.authorization || "";
  if (authorization.startsWith("Bearer ")) return authorization.slice(7).trim();
  return "";
}

function requireProtocol(
  request,
  expectedVersion = PROTOCOL_VERSION,
  bodyVersion = expectedVersion
) {
  const headerVersion = request.headers["x-snowfield-protocol"];
  const version = Number(headerVersion ?? bodyVersion ?? expectedVersion);
  if (version !== expectedVersion) {
    throw new AgentProtocolError(
      "PROTOCOL_VERSION_MISMATCH",
      `protocol version ${expectedVersion} is required`
    );
  }
}

function requireAgent(request, url) {
  const token = bearerToken(request, url);
  if (!token) throw new AgentProtocolError("UNAUTHORIZED", "Agent token is required", 401);
  return agentRegistry.authenticate(token);
}

function requireAgentProtocol(request, url, expectedVersion) {
  const agent = requireAgent(request, url);
  if (agent.protocolVersion !== expectedVersion) {
    throw new AgentProtocolError(
      "PROTOCOL_VERSION_MISMATCH",
      `this Agent uses protocol ${agent.protocolVersion} and cannot use V${expectedVersion} routes`,
      409
    );
  }
  return agent;
}

function requireBattleState() {
  if (!worldState || !worldState.battleId) {
    throw new AgentProtocolError(
      "AGENT_WAITING_FOR_BATTLE",
      "no active battle snapshot is available",
      409
    );
  }
  if (worldState.battleId !== orderBroker.session) {
    throw new AgentProtocolError(
      "STALE_BATTLE_SESSION",
      "the browser battle session does not match the command bridge",
      409
    );
  }
  return worldState;
}

function checkAgentRate(agent, now = Date.now()) {
  const previous = (agentRateWindows.get(agent.agentId) || [])
    .filter((timestamp) => now - timestamp < 10_000);
  if (previous.length >= 30) {
    throw new AgentProtocolError(
      "AGENT_RATE_LIMIT",
      "at most 30 order batches are accepted in 10 seconds",
      429
    );
  }
  previous.push(now);
  agentRateWindows.set(agent.agentId, previous);
}

function sendAgentError(response, error) {
  if (error instanceof AgentProtocolError) {
    sendJson(response, error.status, {
      ok: false,
      code: error.code,
      error: error.message,
      protocolVersion: PROTOCOL_VERSION
    });
    return;
  }
  sendJson(response, 400, {
    ok: false,
    code: "BAD_REQUEST",
    error: error.message
  });
}

async function serveFile(request, response, pathname) {
  const relative = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const safePath = normalize(relative).replace(/^(\.\.[/\\])+/, "");
  if (safePath === "agent-data" || safePath.startsWith("agent-data/") || safePath.startsWith("agent-data\\")) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }
  const filePath = join(root, safePath);
  try {
    const body = await readFile(filePath);
    response.writeHead(200, {
      "content-type": contentTypes[extname(filePath)] || "application/octet-stream",
      "cache-control": "no-cache"
    });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
}

let releaseSessionReady;
const sessionReady = new Promise((resolveReady) => {
  releaseSessionReady = resolveReady;
});

const server = createServer(async (request, response) => {
  await sessionReady;
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const origin = request.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    sendJson(response, 403, {
      ok: false,
      code: "ORIGIN_NOT_ALLOWED",
      error: "cross-origin access is restricted to the local game origin"
    });
    return;
  }
  response.corsOrigin = origin || null;

  if (request.method === "OPTIONS") {
    sendJson(response, 204, {});
    return;
  }

  try {
    if (url.pathname === "/api/health" && request.method === "GET") {
      const brokerHealth = orderBroker.health();
      sendJson(response, 200, {
        ok: true,
        service: "snowfield-command-bridge",
        ...brokerHealth,
        stateRevision,
        stateUpdatedAt
      });
      return;
    }

    if (url.pathname === "/api/replay/experiments" && request.method === "GET") {
      requireLocalReplayAccess(request);
      sendJson(response, 200, {
        ok: true,
        experiments: await replayLoader.listExperiments()
      });
      return;
    }

    const replayMatchesRoute = url.pathname.match(
      /^\/api\/replay\/experiments\/([^/]+)\/matches$/
    );
    if (replayMatchesRoute && request.method === "GET") {
      requireLocalReplayAccess(request);
      const experimentId = decodeURIComponent(replayMatchesRoute[1]);
      sendJson(response, 200, {
        ok: true,
        experimentId,
        matches: await replayLoader.listMatches(experimentId)
      });
      return;
    }

    const replayMatchRoute = url.pathname.match(
      /^\/api\/replay\/experiments\/([^/]+)\/matches\/([^/]+)$/
    );
    if (replayMatchRoute && request.method === "GET") {
      requireLocalReplayAccess(request);
      const replay = await replayLoader.loadMatch(
        decodeURIComponent(replayMatchRoute[1]),
        decodeURIComponent(replayMatchRoute[2])
      );
      sendJson(response, 200, { ok: true, replay });
      return;
    }

    const replayExportRoute = url.pathname.match(
      /^\/api\/replay\/export\/([^/]+)\/([^/]+)$/
    );
    if (replayExportRoute && request.method === "GET") {
      requireLocalReplayAccess(request);
      const exported = await replayLoader.exportMatch(
        decodeURIComponent(replayExportRoute[1]),
        decodeURIComponent(replayExportRoute[2])
      );
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${exported.filename}"`,
        "cache-control": "no-store"
      });
      response.end(exported.body);
      return;
    }

    if (url.pathname === "/api/replay/validate" && request.method === "POST") {
      requireLocalReplayAccess(request);
      const replay = await replayLoader.loadImportedPackage(
        await readJson(request, { maxBytes: MAX_REPLAY_BYTES })
      );
      sendJson(response, 200, {
        ok: true,
        valid: true,
        manifest: replay.manifest
      });
      return;
    }

    if (url.pathname === "/api/capabilities" && request.method === "GET") {
      sendJson(response, 200, {
        ok: true,
        protocolVersion: PROTOCOL_VERSION,
        supportedAgentProtocols: [...AGENT_DEFAULTS.supportedProtocolVersions],
        controlKey,
        managementKey
      });
      return;
    }

    if (url.pathname === "/api/admin/agents/strategies" && request.method === "GET") {
      requireManagementAccess(request);
      sendJson(response, 200, {
        ok: true,
        strategies: strategyLibrary.list()
      });
      return;
    }

    if (url.pathname === "/api/admin/agents/strategies" && request.method === "POST") {
      requireManagementAccess(request);
      const body = await readJson(request);
      const strategy = await strategyLibrary.upload(body);
      sendJson(response, 201, { ok: true, strategy });
      return;
    }

    if (
      url.pathname.startsWith("/api/admin/agents/strategies/") &&
      ["PUT", "DELETE"].includes(request.method)
    ) {
      requireManagementAccess(request);
      const strategyId = decodeURIComponent(
        url.pathname.slice("/api/admin/agents/strategies/".length)
      );
      if (!strategyId || strategyId.includes("/")) {
        throw new StrategyLibraryError("INVALID_STRATEGY_ID", "Invalid strategy ID");
      }
      if (agentProcessManager.hasRunningStrategy(strategyId)) {
        throw new ProcessManagerError(
          "STRATEGY_IN_USE",
          "Stop every Agent using this strategy before replacing or deleting it",
          409
        );
      }
      if (request.method === "DELETE") {
        await strategyLibrary.delete(strategyId);
        sendJson(response, 200, { ok: true, deletedId: strategyId });
      } else {
        const strategy = await strategyLibrary.replace(strategyId, await readJson(request));
        sendJson(response, 200, { ok: true, strategy });
      }
      return;
    }

    if (url.pathname === "/api/admin/agents/instances" && request.method === "GET") {
      requireManagementAccess(request);
      const sessions = agentRegistry.list();
      sendJson(response, 200, {
        ok: true,
        instances: agentProcessManager.list(),
        bindings: sessions.bindings,
        registeredAgents: sessions.agents
      });
      return;
    }

    if (url.pathname === "/api/admin/agents/instances" && request.method === "POST") {
      requireManagementAccess(request);
      const instance = await agentProcessManager.start(await readJson(request));
      sendJson(response, 201, { ok: true, instance });
      return;
    }

    if (
      url.pathname.startsWith("/api/admin/agents/instances/") &&
      request.method === "POST"
    ) {
      requireManagementAccess(request);
      const suffix = decodeURIComponent(
        url.pathname.slice("/api/admin/agents/instances/".length)
      );
      const match = suffix.match(/^([^/]+)\/(stop|restart)$/);
      if (!match) {
        throw new ProcessManagerError(
          "INVALID_MANAGEMENT_ROUTE",
          "unknown Agent instance operation",
          404
        );
      }
      await readJson(request);
      const instance = match[2] === "stop"
        ? await agentProcessManager.stop(match[1])
        : await agentProcessManager.restart(match[1]);
      sendJson(response, 200, { ok: true, instance });
      return;
    }

    if (
      url.pathname.startsWith("/api/admin/agents/instances/") &&
      url.pathname.endsWith("/logs") &&
      request.method === "GET"
    ) {
      requireManagementAccess(request);
      const encodedId = url.pathname.slice(
        "/api/admin/agents/instances/".length,
        -"/logs".length
      );
      const instanceId = decodeURIComponent(encodedId);
      const logs = agentProcessManager.getLogs(
        instanceId,
        Number(url.searchParams.get("after") || 0),
        Number(url.searchParams.get("limit") || 200)
      );
      sendJson(response, 200, { ok: true, ...logs });
      return;
    }

    if (url.pathname === "/api/admin/agents/bind" && request.method === "POST") {
      requireManagementAccess(request);
      requireProtocol(request);
      const body = await readJson(request);
      sendJson(response, 200, {
        ok: true,
        ...agentRegistry.bind(body.side, body.agentId)
      });
      return;
    }

    if (url.pathname === "/api/state" && request.method === "GET") {
      sendJson(response, 200, {
        revision: stateRevision,
        updatedAt: stateUpdatedAt,
        state: worldState
      });
      return;
    }

    if (url.pathname === "/api/state" && request.method === "POST") {
      requireControlKey(request);
      worldState = await readJson(request);
      stateRevision += 1;
      stateUpdatedAt = Date.now();
      sendJson(response, 200, { ok: true, revision: stateRevision });
      return;
    }

    if (
      ["/api/agent/v1/register", "/api/agent/v2/register"].includes(url.pathname) &&
      request.method === "POST"
    ) {
      const expectedVersion = url.pathname.includes("/v2/")
        ? PROTOCOL_VERSION_V2
        : PROTOCOL_VERSION;
      const body = await readJson(request);
      requireProtocol(request, expectedVersion, body.protocolVersion);
      const suppliedToken = bearerToken(request, url);
      const authorizedAgent = suppliedToken
        ? agentRegistry.authenticate(suppliedToken, { touch: false })
        : null;
      const registered = agentRegistry.register(body, { authorizedAgent });
      agentRateWindows.delete(registered.agentId);
      sendJson(response, 201, {
        ok: true,
        ...registered
      });
      return;
    }

    if (url.pathname === "/api/admin/agent/v1/rotate-token" && request.method === "POST") {
      requireAdminKey(request);
      const body = await readJson(request);
      sendJson(response, 200, {
        ok: true,
        ...agentRegistry.rotateToken(body.agentId)
      });
      return;
    }

    if (
      ["/api/agent/v1/heartbeat", "/api/agent/v2/heartbeat"].includes(url.pathname) &&
      request.method === "POST"
    ) {
      const expectedVersion = url.pathname.includes("/v2/")
        ? PROTOCOL_VERSION_V2
        : PROTOCOL_VERSION;
      requireProtocol(request, expectedVersion);
      const agent = requireAgentProtocol(request, url, expectedVersion);
      const body = await readJson(request);
      agentRegistry.touch(agent);
      if (body.decision) {
        agentRegistry.markDecision(agent, Date.now(), body.decisionMs);
      }
      if (body.error) agentRegistry.markError(agent, body.error);
      sendJson(response, 200, {
        ok: true,
        ...agentRegistry.session(agent),
        latestSequence: orderBroker.sequence,
        session: orderBroker.session
      });
      return;
    }

    if (
      ["/api/agent/v1/disconnect", "/api/agent/v2/disconnect"].includes(url.pathname) &&
      request.method === "POST"
    ) {
      const expectedVersion = url.pathname.includes("/v2/")
        ? PROTOCOL_VERSION_V2
        : PROTOCOL_VERSION;
      requireProtocol(request, expectedVersion);
      const agent = requireAgentProtocol(request, url, expectedVersion);
      const token = bearerToken(request, url);
      await readJson(request);
      sendJson(response, 200, {
        ok: true,
        ...agentRegistry.disconnect(token)
      });
      return;
    }

    if (
      ["/api/agent/v1/state", "/api/agent/v2/state"].includes(url.pathname) &&
      request.method === "GET"
    ) {
      const expectedVersion = url.pathname.includes("/v2/")
        ? PROTOCOL_VERSION_V2
        : PROTOCOL_VERSION;
      requireProtocol(request, expectedVersion);
      const agent = requireAgentProtocol(request, url, expectedVersion);
      const state = requireBattleState();
      sendJson(response, 200, {
        ok: true,
        revision: stateRevision,
        updatedAt: stateUpdatedAt,
        snapshot: expectedVersion === PROTOCOL_VERSION_V2
          ? createAgentV2Snapshot(state, {
              controlledSide: agent.side,
              agent: agentRegistry.session(agent)
            })
          : createAgentSnapshot(state, {
              controlledSide: agent.side,
              agent: agentRegistry.session(agent)
            })
      });
      return;
    }

    if (url.pathname === "/api/agent/v1/orders" && request.method === "POST") {
      requireProtocol(request);
      const agent = requireAgentProtocol(request, url, PROTOCOL_VERSION);
      checkAgentRate(agent);
      const body = await readJson(request);
      requireProtocol(request, body.protocolVersion);
      const state = requireBattleState();
      if (state.phase !== "battle") {
        throw new AgentProtocolError(
          "BATTLE_ENDED",
          "the battle no longer accepts operational orders",
          409
        );
      }
      if (state.control?.[agent.side] !== "external") {
        throw new AgentProtocolError(
          "SIDE_NOT_EXTERNAL",
          "the assigned side is not in external Agent control mode",
          409
        );
      }
      agentRegistry.assertBound(agent);
      const cached = agentRegistry.getBatch(agent, state.battleId, body.batchId);
      if (cached) {
        sendJson(response, 200, { ...cached, duplicate: true });
        return;
      }
      const snapshot = createAgentSnapshot(state, { controlledSide: agent.side });
      const validation = validateAgentBatch(snapshot, agent.side, body);
      const duplicateOrders = validation.accepted.filter((command) =>
        agentRegistry.isOrderExecuted(
          agent,
          state.battleId,
          command.clientOrderId
        )
      );
      const acceptedCommands = validation.accepted.filter((command) =>
        !agentRegistry.isOrderExecuted(
          agent,
          state.battleId,
          command.clientOrderId
        )
      );
      for (const command of duplicateOrders) {
        validation.rejected.push({
          ok: false,
          code: "DUPLICATE_ORDER_ID",
          message: "clientOrderId was already executed in this battle",
          order: {
            clientOrderId: command.clientOrderId,
            type: command.type,
            group: command.group,
            action: command.action
          }
        });
      }
      if (acceptedCommands.length === 0) {
        agentRegistry.markError(
          agent,
          validation.rejected[0]?.message || validation.message || "command rejected"
        );
        const result = {
          ok: false,
          code: validation.code || "NO_VALID_COMMANDS",
          error: validation.message || "no new commands were accepted",
          batchId: body.batchId,
          accepted: [],
          rejected: validation.rejected,
          session: state.battleId
        };
        agentRegistry.saveBatch(agent, state.battleId, result);
        sendJson(response, validation.ok ? 409 : 400, result);
        return;
      }
      const queued = orderBroker.submit(acceptedCommands.map((command) => ({
        ...command,
        id: `agent:${agent.agentId}:${state.battleId}:${command.clientOrderId}`,
        agentId: agent.agentId,
        agentName: agent.name,
        agentVersion: agent.version
      })));
      for (const command of acceptedCommands) {
        agentRegistry.markExecuted(agent, state.battleId, command.clientOrderId);
      }
      agentRegistry.markOrder(agent);
      agentRegistry.markDecision(agent);
      const result = {
        ok: true,
        protocolVersion: PROTOCOL_VERSION,
        batchId: body.batchId,
        session: state.battleId,
        accepted: queued.map((command) => ({
          sequence: command.sequence,
          clientOrderId: command.clientOrderId,
          type: command.type,
          group: command.group,
          action: command.action,
          priority: command.priority
        })),
        rejected: validation.rejected,
        latestSequence: orderBroker.sequence
      };
      if (validation.rejected.length > 0) {
        agentRegistry.markError(
          agent,
          `${validation.rejected.length} command(s) rejected: ` +
          `${validation.rejected.map((item) => item.code).join(", ")}`
        );
      }
      agentRegistry.saveBatch(agent, state.battleId, result);
      sendJson(response, 202, result);
      return;
    }

    if (url.pathname === "/api/agent/v2/orders" && request.method === "POST") {
      requireProtocol(request, PROTOCOL_VERSION_V2);
      const agent = requireAgentProtocol(request, url, PROTOCOL_VERSION_V2);
      checkAgentRate(agent);
      const body = await readJson(request);
      requireProtocol(request, PROTOCOL_VERSION_V2, body.protocolVersion);
      const state = requireBattleState();
      if (state.phase !== "battle") {
        throw new AgentProtocolError(
          "BATTLE_ENDED",
          "the battle no longer accepts operational orders",
          409
        );
      }
      if (state.control?.[agent.side] !== "external") {
        throw new AgentProtocolError(
          "SIDE_NOT_EXTERNAL",
          "the assigned side is not in external Agent control mode",
          409
        );
      }
      agentRegistry.assertBound(agent);
      const cached = agentRegistry.getBatch(agent, state.battleId, body.batchId);
      if (cached) {
        sendJson(response, 200, { ...cached, duplicate: true });
        return;
      }
      const snapshot = createAgentV2Snapshot(state, {
        controlledSide: agent.side,
        agent: agentRegistry.session(agent)
      });
      const validation = validateAgentV2Batch(snapshot, agent.side, body);
      if (!validation.ok) {
        const result = {
          ok: false,
          code: validation.code,
          error: validation.message,
          batchId: body.batchId,
          accepted: [],
          rejected: validation.rejected,
          session: state.battleId,
          atomic: true
        };
        agentRegistry.markError(
          agent,
          validation.rejected[0]?.message || validation.message || "V2 command rejected"
        );
        agentRegistry.saveBatch(agent, state.battleId, result);
        sendJson(response, 400, result);
        return;
      }
      const duplicateOrders = validation.accepted.filter((command) =>
        agentRegistry.isOrderExecuted(agent, state.battleId, command.clientOrderId)
      );
      if (duplicateOrders.length > 0) {
        const result = {
          ok: false,
          code: "DUPLICATE_ORDER_ID",
          error: "one or more clientOrderId values were already executed in this battle",
          batchId: body.batchId,
          accepted: [],
          rejected: duplicateOrders.map((command) => ({
            ok: false,
            code: "DUPLICATE_ORDER_ID",
            message: "clientOrderId was already executed in this battle",
            order: {
              clientOrderId: command.clientOrderId,
              type: command.type,
              action: command.action
            }
          })),
          session: state.battleId,
          atomic: true
        };
        agentRegistry.markError(agent, result.error);
        agentRegistry.saveBatch(agent, state.battleId, result);
        sendJson(response, 409, result);
        return;
      }
      const queued = orderBroker.submit(validation.accepted.map((command) => ({
        ...command,
        battleId: state.battleId,
        id: `agent:${agent.agentId}:${state.battleId}:${command.clientOrderId}`,
        agentId: agent.agentId,
        agentName: agent.name,
        agentVersion: agent.version,
        agentProtocolVersion: PROTOCOL_VERSION_V2
      })));
      for (const command of validation.accepted) {
        agentRegistry.markExecuted(agent, state.battleId, command.clientOrderId);
      }
      agentRegistry.markOrder(agent);
      agentRegistry.markDecision(agent);
      const result = {
        ok: true,
        protocolVersion: PROTOCOL_VERSION_V2,
        batchId: body.batchId,
        session: state.battleId,
        accepted: queued.map((command) => ({
          sequence: command.sequence,
          clientOrderId: command.clientOrderId,
          type: command.type,
          action: command.action,
          squadId: command.squadId ?? null,
          unitIds: command.unitIds || [],
          commanderId: command.commanderId ?? null,
          target: command.target || null,
          priority: command.priority
        })),
        rejected: [],
        latestSequence: orderBroker.sequence,
        atomic: true,
        executionStatus: "queued"
      };
      agentRegistry.saveBatch(agent, state.battleId, result);
      sendJson(response, 202, result);
      return;
    }

    if (url.pathname === "/api/agent/v1/sessions" && request.method === "GET") {
      sendJson(response, 200, {
        ok: true,
        ...agentRegistry.list()
      });
      return;
    }

    if (url.pathname === "/api/agent/v1/bind" && request.method === "POST") {
      requireControlKey(request);
      requireProtocol(request);
      const body = await readJson(request);
      sendJson(response, 200, {
        ok: true,
        ...agentRegistry.bind(body.side, body.agentId)
      });
      return;
    }

    if (url.pathname === "/api/orders" && request.method === "POST") {
      requireControlKey(request);
      try {
        const accepted = orderBroker.submit(await readJson(request));
        sendJson(response, 202, {
          ok: true,
          accepted,
          latestSequence: orderBroker.sequence,
          session: orderBroker.session
        });
      } catch (error) {
        if (error instanceof OrderQueueCapacityError) {
          sendJson(response, 507, {
            ok: false,
            error: error.message,
            code: error.code,
            latestSequence: orderBroker.sequence
          });
          return;
        }
        throw error;
      }
      return;
    }

    if (url.pathname === "/api/orders" && request.method === "GET") {
      const after = Number(url.searchParams.get("after") || 0);
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 100);
      sendJson(response, 200, orderBroker.read(after, limit));
      return;
    }

    if (url.pathname === "/api/session" && request.method === "POST") {
      requireControlKey(request);
      sendJson(response, 201, {
        ok: true,
        ...orderBroker.startSession()
      });
      return;
    }

    if (url.pathname === "/api/replays" && request.method === "POST") {
      requireControlKey(request);
      const record = await readJson(request);
      if (!record?.battleId || !Array.isArray(record.frames) || !record.result) {
        sendJson(response, 400, {
          ok: false,
          code: "INVALID_REPLAY",
          error: "replay requires battleId, frames and result"
        });
        return;
      }
      const replayId = `${Date.now()}-${randomUUID().slice(0, 8)}`;
      const payload = {
        replayId,
        savedAt: Date.now(),
        ...record
      };
      await writeFile(
        join(replayDirectory, `${replayId}.json`),
        JSON.stringify(payload),
        "utf8"
      );
      sendJson(response, 201, {
        ok: true,
        replayId,
        savedAt: payload.savedAt
      });
      return;
    }

    if (url.pathname === "/api/replays" && request.method === "GET") {
      const files = (await readdir(replayDirectory))
        .filter((file) => file.endsWith(".json"))
        .sort()
        .reverse()
        .slice(0, 100);
      const summaries = [];
      for (const file of files) {
        try {
          const record = JSON.parse(
            await readFile(join(replayDirectory, file), "utf8")
          );
          summaries.push({
            replayId: record.replayId,
            savedAt: record.savedAt,
            battleId: record.battleId,
            result: record.result,
            duration: record.duration,
            seed: record.seed,
            controls: record.controls,
            agents: record.agents,
            frameCount: record.frames?.length || 0
          });
        } catch {
          // Ignore a partial or manually corrupted replay file.
        }
      }
      sendJson(response, 200, { ok: true, replays: summaries });
      return;
    }

    if (url.pathname.startsWith("/api/replays/") && request.method === "GET") {
      const replayId = decodeURIComponent(url.pathname.slice("/api/replays/".length));
      if (!/^[a-zA-Z0-9-]+$/.test(replayId)) {
        sendJson(response, 400, {
          ok: false,
          code: "INVALID_REPLAY_ID",
          error: "invalid replay id"
        });
        return;
      }
      try {
        const record = JSON.parse(
          await readFile(join(replayDirectory, `${replayId}.json`), "utf8")
        );
        sendJson(response, 200, { ok: true, replay: record });
      } catch {
        sendJson(response, 404, {
          ok: false,
          code: "REPLAY_NOT_FOUND",
          error: "replay not found"
        });
      }
      return;
    }

    if (request.method !== "GET") {
      sendJson(response, 405, { ok: false, error: "Method not allowed" });
      return;
    }

    await serveFile(request, response, url.pathname);
  } catch (error) {
    if (error instanceof AgentProtocolError) {
      sendAgentError(response, error);
    } else if (error instanceof StrategyLibraryError || error instanceof ProcessManagerError) {
      sendJson(response, error.status || 400, {
        ok: false,
        code: error.code,
        error: error.message
      });
    } else {
      sendJson(response, 400, { ok: false, error: error.message });
    }
  }
});

server.listen(port, "127.0.0.1", async () => {
  try {
    await agentProcessManager.startSession();
    releaseSessionReady();
    console.log(`Snowfield running at http://127.0.0.1:${port}`);
    console.log(`Agent V1 API: http://127.0.0.1:${port}/api/agent/v1/state`);
    if (process.env.SNOWFIELD_OPEN_BROWSER === "1") {
      const url = `http://127.0.0.1:${port}/`;
      const command = process.platform === "win32"
        ? ["cmd.exe", ["/c", "start", "", url]]
        : process.platform === "darwin"
          ? ["open", [url]]
          : ["xdg-open", [url]];
      execFile(command[0], command[1], {
        windowsHide: true
      }, () => {});
    }
  } catch (error) {
    console.error("Snowfield failed to initialize its server session:", error);
    server.close(() => {
      process.exitCode = 1;
    });
  }
});

server.once("error", (error) => {
  console.error(`Snowfield could not listen on 127.0.0.1:${port}: ${error.message}`);
  process.exitCode = 1;
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Stopping Snowfield (${signal})`);
  try {
    await agentProcessManager.shutdown();
  } finally {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
