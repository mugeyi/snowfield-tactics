import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StrategyLibrary } from "../src/strategy-library.js";
import {
  PROJECT_ROOT,
  delay,
  startSnowfieldServer
} from "./test-helpers.mjs";

const CUSTOM_STRATEGY = `
export const meta = {
  id: "uploaded-agent",
  name: "Uploaded Test Agent",
  version: "1.2.3",
  description: "Test strategy uploaded through the web management API"
};

export function decide() {
  return { commands: [] };
}
`;

async function managementRequest(server, path, {
  method = "GET",
  key,
  body,
  headers = {}
} = {}) {
  const response = await fetch(`${server.baseUrl}${path}`, {
    method,
    headers: {
      ...(method === "GET" ? {} : { "content-type": "application/json" }),
      ...(key ? { "x-snowfield-admin-key": key } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { response, payload };
}

async function managementKey(server) {
  const response = await fetch(`${server.baseUrl}/api/capabilities`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.ok(payload.managementKey);
  return payload.managementKey;
}

async function waitFor(read, predicate, timeout = 10000) {
  const started = Date.now();
  let value;
  while (Date.now() - started < timeout) {
    value = await read();
    if (predicate(value)) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for management state: ${JSON.stringify(value)}`);
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("strategy upload validates, stores, replaces and deletes without executing", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "snowfield-strategies-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const library = await new StrategyLibrary({ root }).initialize();

  assert.equal(library.list().length, 10);
  const executionMarker = join(root, "strategy-executed.marker");
  const sideEffectStrategy = `
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(executionMarker)}, "executed");
export function decide() {
  return { commands: [] };
}
`;
  const uploaded = await library.upload({
    fileName: "nested/uploaded.mjs",
    content: sideEffectStrategy
  });
  assert.equal(uploaded.fileName, "uploaded.mjs");
  assert.equal(uploaded.protocolVersion, 1);
  await assert.rejects(
    () => readFile(executionMarker),
    (error) => error.code === "ENOENT"
  );
  assert.equal(library.list().length, 11);

  const descriptor = library.launchDescriptor(uploaded.id);
  assert.equal(descriptor.launchType, "module");
  assert.equal(await readFile(descriptor.absolutePath, "utf8"), sideEffectStrategy);

  await assert.rejects(
    () => library.upload({ fileName: "bad.js", content: CUSTOM_STRATEGY }),
    (error) => error.code === "INVALID_STRATEGY_EXTENSION"
  );
  await assert.rejects(
    () => library.upload({
      fileName: "bad.mjs",
      content: "export function decide( {"
    }),
    (error) => error.code === "STRATEGY_SYNTAX_ERROR"
  );

  const replaced = await library.replace(uploaded.id, {
    fileName: "replacement.mjs",
    content: CUSTOM_STRATEGY.replace("1.2.3", "1.2.4")
  });
  assert.equal(replaced.version, "1.2.4");
  assert.equal(library.get(uploaded.id).version, "1.2.4");

  assert.equal(await library.delete(uploaded.id), true);
  assert.equal(library.get(uploaded.id), null);
});

test("Agent management API protects strategies, processes, logs and side binding", {
  timeout: 45000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const key = await managementKey(server);

  const unauthorized = await managementRequest(
    server,
    "/api/admin/agents/strategies"
  );
  assert.equal(unauthorized.response.status, 401);
  assert.equal(unauthorized.payload.code, "MANAGEMENT_UNAUTHORIZED");

  const crossOrigin = await managementRequest(
    server,
    "/api/admin/agents/strategies",
    {
      key,
      headers: { origin: "http://evil.example" }
    }
  );
  assert.equal(crossOrigin.response.status, 403);
  assert.equal(crossOrigin.payload.code, "ORIGIN_NOT_ALLOWED");

  const invalidType = await managementRequest(
    server,
    "/api/admin/agents/strategies",
    {
      method: "POST",
      key,
      headers: { "content-type": "text/plain" },
      body: { fileName: "x.mjs", content: CUSTOM_STRATEGY }
    }
  );
  assert.equal(invalidType.response.status, 415);
  assert.equal(invalidType.payload.code, "INVALID_CONTENT_TYPE");

  const uploadedResponse = await managementRequest(
    server,
    "/api/admin/agents/strategies",
    {
      method: "POST",
      key,
      body: { fileName: "uploaded-agent.mjs", content: CUSTOM_STRATEGY }
    }
  );
  assert.equal(uploadedResponse.response.status, 201);
  const strategy = uploadedResponse.payload.strategy;

  const listed = await managementRequest(
    server,
    "/api/admin/agents/strategies",
    { key }
  );
  assert.ok(listed.payload.strategies.some((entry) => entry.id === strategy.id));
  assert.ok(listed.payload.strategies.some((entry) => entry.id === "builtin-apex"));
  assert.ok(listed.payload.strategies.some((entry) =>
    entry.id === "builtin-advanced-squad-commander" &&
    entry.protocolVersion === 2
  ));
  for (const id of [
    "builtin-defensive-v2",
    "builtin-aggressive-v2",
    "builtin-evasive-v2",
    "builtin-apex-v2",
    "builtin-adaptive-v2"
  ]) {
    assert.ok(listed.payload.strategies.some((entry) =>
      entry.id === id && entry.protocolVersion === 2
    ), id);
  }
  const uploadedV2 = await managementRequest(
    server,
    "/api/admin/agents/strategies",
    {
      method: "POST",
      key,
      body: {
        fileName: "uploaded-v2.mjs",
        protocolVersion: 2,
        content: CUSTOM_STRATEGY.replace(
          "Uploaded Test Agent",
          "Uploaded V2 Agent"
        )
      }
    }
  );
  assert.equal(uploadedV2.response.status, 201);
  assert.equal(uploadedV2.payload.strategy.protocolVersion, 2);

  const invalidUpload = await managementRequest(
    server,
    "/api/admin/agents/strategies",
    {
      method: "POST",
      key,
      body: { fileName: "invalid.js", content: CUSTOM_STRATEGY }
    }
  );
  assert.equal(invalidUpload.response.status, 400);
  assert.equal(invalidUpload.payload.code, "INVALID_STRATEGY_EXTENSION");

  const registration = await fetch(`${server.baseUrl}/api/agent/v1/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-snowfield-protocol": "1"
    },
    body: JSON.stringify({
      protocolVersion: 1,
      agentId: "management-permission-probe",
      name: "Permission Probe",
      version: "1.0.0",
      strategy: "probe",
      side: "enemy"
    })
  });
  assert.equal(registration.status, 201);
  const registeredAgent = await registration.json();
  assert.ok(registeredAgent.token);
  const bearerOnly = await managementRequest(
    server,
    "/api/admin/agents/strategies",
    {
      headers: { authorization: `Bearer ${registeredAgent.token}` }
    }
  );
  assert.equal(bearerOnly.response.status, 401);
  assert.equal(bearerOnly.payload.code, "MANAGEMENT_UNAUTHORIZED");

  const unconfirmed = await managementRequest(
    server,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key,
      body: {
        strategyId: strategy.id,
        agentId: "uploaded-test-agent",
        side: "player"
      }
    }
  );
  assert.equal(unconfirmed.response.status, 428);
  assert.equal(
    unconfirmed.payload.code,
    "CUSTOM_EXECUTION_CONFIRMATION_REQUIRED"
  );

  const startedResponse = await managementRequest(
    server,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key,
      body: {
        strategyId: strategy.id,
        agentId: "uploaded-test-agent",
        side: "player",
        decisionMs: 400,
        confirmCustomExecution: true
      }
    }
  );
  assert.equal(startedResponse.response.status, 201);
  const instance = startedResponse.payload.instance;
  assert.ok(instance.pid > 0);
  assert.equal(instance.status, "running");
  assert.equal(instance.protocolVersion, 1);

  const duplicate = await managementRequest(
    server,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key,
      body: {
        strategyId: strategy.id,
        agentId: "uploaded-test-agent",
        side: "player",
        confirmCustomExecution: true
      }
    }
  );
  assert.equal(duplicate.response.status, 409);
  assert.equal(duplicate.payload.code, "AGENT_ALREADY_RUNNING");

  await waitFor(
    async () => {
      const response = await managementRequest(
        server,
        "/api/admin/agents/instances",
        { key }
      );
      return response.payload.instances.find(
        (candidate) => candidate.instanceId === instance.instanceId
      );
    },
    (candidate) => candidate?.registered && candidate?.lastHeartbeatAt
  );

  const advancedResponse = await managementRequest(
    server,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key,
      body: {
        strategyId: "builtin-advanced-squad-commander",
        agentId: "advanced-management-v2",
        side: "enemy",
        decisionMs: 400
      }
    }
  );
  assert.equal(advancedResponse.response.status, 201);
  assert.equal(advancedResponse.payload.instance.protocolVersion, 2);
  await waitFor(
    async () => fetch(`${server.baseUrl}/api/agent/v1/sessions`)
      .then((response) => response.json()),
    (sessions) => sessions.agents?.some((agent) =>
      agent.agentId === "advanced-management-v2" &&
      agent.protocolVersion === 2 &&
      agent.status === "online"
    )
  );
  const restartedAdvanced = await managementRequest(
    server,
    `/api/admin/agents/instances/${advancedResponse.payload.instance.instanceId}/restart`,
    {
      method: "POST",
      key,
      body: {}
    }
  );
  assert.equal(restartedAdvanced.response.status, 200);
  assert.equal(restartedAdvanced.payload.instance.protocolVersion, 2);
  assert.notEqual(restartedAdvanced.payload.instance.pid, advancedResponse.payload.instance.pid);
  await managementRequest(
    server,
    `/api/admin/agents/instances/${restartedAdvanced.payload.instance.instanceId}/stop`,
    {
      method: "POST",
      key,
      body: {}
    }
  );

  const logs = await managementRequest(
    server,
    `/api/admin/agents/instances/${instance.instanceId}/logs`,
    { key }
  );
  assert.ok(logs.payload.logs.length > 0);
  assert.doesNotMatch(JSON.stringify(logs.payload), /Bearer\s+[A-Za-z0-9._~+/=-]+/i);

  const tokenPath = `/agent-data/runtime/tokens/uploaded-test-agent.token`;
  const tokenResponse = await fetch(`${server.baseUrl}${tokenPath}`);
  assert.equal(tokenResponse.status, 404);

  const bound = await managementRequest(
    server,
    "/api/admin/agents/bind",
    {
      method: "POST",
      key,
      headers: { "x-snowfield-protocol": "1" },
      body: { side: "player", agentId: "uploaded-test-agent" }
    }
  );
  assert.equal(bound.response.status, 200);
  assert.equal(bound.payload.bindings.player, "uploaded-test-agent");

  const wrongSide = await managementRequest(
    server,
    "/api/admin/agents/bind",
    {
      method: "POST",
      key,
      headers: { "x-snowfield-protocol": "1" },
      body: { side: "enemy", agentId: "uploaded-test-agent" }
    }
  );
  assert.equal(wrongSide.response.status, 403);
  assert.equal(wrongSide.payload.code, "SIDE_MISMATCH");

  const inUse = await managementRequest(
    server,
    `/api/admin/agents/strategies/${strategy.id}`,
    {
      method: "DELETE",
      key,
      body: {}
    }
  );
  assert.equal(inUse.response.status, 409);
  assert.equal(inUse.payload.code, "STRATEGY_IN_USE");

  const restarted = await managementRequest(
    server,
    `/api/admin/agents/instances/${instance.instanceId}/restart`,
    {
      method: "POST",
      key,
      body: {}
    }
  );
  assert.equal(restarted.response.status, 200);
  assert.notEqual(restarted.payload.instance.instanceId, instance.instanceId);
  assert.equal(restarted.payload.instance.restartOf, instance.instanceId);

  const restartedPid = restarted.payload.instance.pid;
  const stopped = await managementRequest(
    server,
    `/api/admin/agents/instances/${restarted.payload.instance.instanceId}/stop`,
    {
      method: "POST",
      key,
      body: {}
    }
  );
  assert.equal(stopped.response.status, 200);
  assert.equal(stopped.payload.instance.alive, false);
  await waitFor(
    async () => processExists(restartedPid),
    (exists) => exists === false
  );

  await managementRequest(
    server,
    `/api/admin/agents/strategies/${strategy.id}`,
    {
      method: "DELETE",
      key,
      body: {}
    }
  );
});

test("server shutdown terminates managed Agent children", {
  timeout: 20000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const key = await managementKey(server);
  const started = await managementRequest(
    server,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key,
      body: {
        strategyId: "builtin-defensive",
        agentId: "shutdown-cleanup-agent",
        side: "enemy",
        decisionMs: 400
      }
    }
  );
  assert.equal(started.response.status, 201);
  const pid = started.payload.instance.pid;
  assert.equal(processExists(pid), true);

  await server.stop();
  await waitFor(
    async () => processExists(pid),
    (exists) => exists === false
  );
});

test("managed Agent startup discards tokens from a previous server session", {
  timeout: 30000
}, async (t) => {
  const agentDataDirectory = await mkdtemp(
    join(tmpdir(), "snowfield-agent-restart-")
  );
  t.after(() => rm(agentDataDirectory, { recursive: true, force: true }));

  const firstServer = await startSnowfieldServer(undefined, {
    agentDataDirectory
  });
  let secondServer = null;
  t.after(async () => {
    await firstServer.stop();
    if (secondServer) await secondServer.stop();
  });

  const firstKey = await managementKey(firstServer);
  const firstStart = await managementRequest(
    firstServer,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key: firstKey,
      body: {
        strategyId: "builtin-evasive",
        agentId: "evasive-enemy",
        side: "enemy",
        decisionMs: 400
      }
    }
  );
  assert.equal(firstStart.response.status, 201);
  await waitFor(
    async () => {
      const response = await managementRequest(
        firstServer,
        "/api/admin/agents/instances",
        { key: firstKey }
      );
      return response.payload.instances.find(
        (candidate) => candidate.instanceId === firstStart.payload.instance.instanceId
      );
    },
    (candidate) => candidate?.registered
  );

  const tokenPath = join(
    agentDataDirectory,
    "runtime",
    "tokens",
    "evasive-enemy.token"
  );
  assert.ok((await readFile(tokenPath, "utf8")).trim().length > 0);

  await firstServer.stop();
  secondServer = await startSnowfieldServer(undefined, {
    agentDataDirectory
  });
  await assert.rejects(
    () => readFile(tokenPath),
    (error) => error.code === "ENOENT"
  );

  const secondKey = await managementKey(secondServer);
  const secondStart = await managementRequest(
    secondServer,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key: secondKey,
      body: {
        strategyId: "builtin-evasive",
        agentId: "evasive-enemy",
        side: "enemy",
        decisionMs: 400
      }
    }
  );
  assert.equal(secondStart.response.status, 201);

  const registeredAgain = await waitFor(
    async () => {
      const response = await managementRequest(
        secondServer,
        "/api/admin/agents/instances",
        { key: secondKey }
      );
      return response.payload.instances.find(
        (candidate) => candidate.instanceId === secondStart.payload.instance.instanceId
      );
    },
    (candidate) => candidate?.registered || candidate?.status === "crashed"
  );
  assert.equal(registeredAgain.registered, true, registeredAgain.lastError);
  assert.equal(registeredAgain.status, "running");

  const logs = await managementRequest(
    secondServer,
    `/api/admin/agents/instances/${secondStart.payload.instance.instanceId}/logs`,
    { key: secondKey }
  );
  assert.doesNotMatch(
    logs.payload.logs.map((entry) => entry.message).join("\n"),
    /invalid Agent token/i
  );
});

test("a duplicate server cannot clear tokens used by the running server", {
  timeout: 30000
}, async (t) => {
  const agentDataDirectory = await mkdtemp(
    join(tmpdir(), "snowfield-agent-duplicate-")
  );
  t.after(() => rm(agentDataDirectory, { recursive: true, force: true }));

  const server = await startSnowfieldServer(undefined, {
    agentDataDirectory
  });
  t.after(() => server.stop());
  const key = await managementKey(server);
  const started = await managementRequest(
    server,
    "/api/admin/agents/instances",
    {
      method: "POST",
      key,
      body: {
        strategyId: "builtin-evasive",
        agentId: "evasive-duplicate-guard",
        side: "enemy",
        decisionMs: 400
      }
    }
  );
  assert.equal(started.response.status, 201);
  await waitFor(
    async () => {
      const response = await managementRequest(
        server,
        "/api/admin/agents/instances",
        { key }
      );
      return response.payload.instances.find(
        (candidate) => candidate.instanceId === started.payload.instance.instanceId
      );
    },
    (candidate) => candidate?.registered
  );

  const tokenPath = join(
    agentDataDirectory,
    "runtime",
    "tokens",
    "evasive-duplicate-guard.token"
  );
  const tokenBefore = await readFile(tokenPath, "utf8");

  const duplicate = spawn(process.execPath, ["server.mjs"], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: String(server.port),
      SNOWFIELD_AGENT_DATA_DIR: agentDataDirectory
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let duplicateOutput = "";
  duplicate.stdout.on("data", (chunk) => {
    duplicateOutput += chunk.toString();
  });
  duplicate.stderr.on("data", (chunk) => {
    duplicateOutput += chunk.toString();
  });
  const code = await new Promise((resolveExit) => {
    duplicate.once("exit", resolveExit);
  });
  assert.notEqual(code, 0, duplicateOutput);
  assert.match(duplicateOutput, /EADDRINUSE|address already in use/i);
  assert.equal(await readFile(tokenPath, "utf8"), tokenBefore);

  const health = await fetch(`${server.baseUrl}/api/health`);
  assert.equal(health.status, 200);
});

test("all five advanced V2 strategies launch through the process manager", {
  timeout: 30000
}, async (t) => {
  const server = await startSnowfieldServer();
  t.after(() => server.stop());
  const key = await managementKey(server);
  const strategies = [
    "builtin-defensive-v2",
    "builtin-aggressive-v2",
    "builtin-evasive-v2",
    "builtin-apex-v2",
    "builtin-adaptive-v2"
  ];
  for (const [index, strategyId] of strategies.entries()) {
    const agentId = `managed-${strategyId.replace("builtin-", "")}`;
    const side = index % 2 === 0 ? "player" : "enemy";
    const started = await managementRequest(
      server,
      "/api/admin/agents/instances",
      {
        method: "POST",
        key,
        body: {
          strategyId,
          agentId,
          side,
          decisionMs: 400
        }
      }
    );
    assert.equal(started.response.status, 201, JSON.stringify(started.payload));
    assert.equal(started.payload.instance.protocolVersion, 2);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const sessions = await fetch(`${server.baseUrl}/api/agent/v1/sessions`)
      .then((response) => response.json());
    assert.equal(
      sessions.agents.some((agent) =>
        agent.agentId === agentId &&
        agent.protocolVersion === 2 &&
        agent.status === "online"
      ),
      true,
      agentId
    );
    const stopped = await managementRequest(
      server,
      `/api/admin/agents/instances/${started.payload.instance.instanceId}/stop`,
      {
        method: "POST",
        key,
        body: {}
      }
    );
    assert.equal(stopped.payload.instance.alive, false);
  }
});
