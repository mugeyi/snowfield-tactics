import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));

export function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function getFreePort() {
  return new Promise((resolve, reject) => {
    const socket = createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const address = socket.address();
      socket.close(() => resolve(address.port));
    });
  });
}

export async function startSnowfieldServer(requestedPort, {
  agentDataDirectory: suppliedAgentDataDirectory
} = {}) {
  const port = requestedPort ?? await getFreePort();
  const ownsAgentDataDirectory = !suppliedAgentDataDirectory;
  const agentDataDirectory = suppliedAgentDataDirectory ||
    await mkdtemp(join(tmpdir(), "snowfield-agent-data-"));
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      SNOWFIELD_CONTROL_KEY: "test-control-key",
      SNOWFIELD_ADMIN_KEY: "test-admin-key",
      SNOWFIELD_AGENT_DATA_DIR: agentDataDirectory
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  let lastError;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited before startup:\n${output}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        return {
          child,
          port,
          baseUrl,
          agentDataDirectory,
          output: () => output,
          stop: async () => {
            await stopProcess(child);
            if (ownsAgentDataDirectory) {
              await rm(agentDataDirectory, { recursive: true, force: true });
            }
          }
        };
      }
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  await stopProcess(child);
  if (ownsAgentDataDirectory) {
    await rm(agentDataDirectory, { recursive: true, force: true });
  }
  throw new Error(`Server did not start: ${lastError?.message}\n${output}`);
}

export async function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    delay(2000)
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

export async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    throw new Error(`${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

export function postJson(url, value) {
  return jsonRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-snowfield-control-key": "test-control-key"
    },
    body: JSON.stringify(value)
  });
}
