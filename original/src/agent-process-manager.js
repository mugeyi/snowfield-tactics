import { spawn } from "node:child_process";
import { mkdir, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const ACTIVE_STATUSES = new Set(["starting", "running", "stopping"]);

export class ProcessManagerError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "ProcessManagerError";
    this.code = code;
    this.status = status;
  }
}

export class AgentProcessManager {
  constructor({
    root,
    port,
    strategyLibrary,
    nodeExecutable = process.execPath,
    runtimeScript = join(root, "agents", "runtime", "run-agent.mjs"),
    dataDirectory = join(root, "agent-data", "runtime"),
    logLimit = 500
  }) {
    this.root = root;
    this.port = port;
    this.strategyLibrary = strategyLibrary;
    this.nodeExecutable = nodeExecutable;
    this.runtimeScript = runtimeScript;
    this.dataDirectory = dataDirectory;
    this.tokenDirectory = join(dataDirectory, "tokens");
    this.logLimit = logLimit;
    this.instances = new Map();
    this.logSequence = 0;
    this.shuttingDown = false;
  }

  async initialize() {
    await mkdir(this.tokenDirectory, { recursive: true });
    return this;
  }

  async startSession() {
    // Registry tokens are in-memory. Tokens saved by an earlier server process
    // cannot authenticate against the new registry. Clear them only after this
    // server binds its port so a failed duplicate server cannot affect the
    // tokens used by the running instance.
    const entries = await readdir(this.tokenDirectory, { withFileTypes: true });
    await Promise.all(
      entries
        .filter((entry) => !entry.isDirectory() && entry.name.endsWith(".token"))
        .map((entry) => unlink(join(this.tokenDirectory, entry.name)))
    );
    return this;
  }

  sanitize(value) {
    return String(value)
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
      .replace(/(token\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]")
      .replace(/("token"\s*:\s*")[^"]+(")/gi, "$1[REDACTED]$2")
      .replace(/(x-snowfield-(?:admin|control|management)-key\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]");
  }

  appendLog(instance, stream, message) {
    const text = this.sanitize(message).slice(0, 4000);
    const entry = {
      sequence: ++this.logSequence,
      timestamp: new Date().toISOString(),
      instanceId: instance.instanceId,
      stream,
      message: text
    };
    instance.logs.push(entry);
    if (instance.logs.length > this.logLimit) instance.logs.shift();
    if (text.startsWith("SF_EVENT ")) {
      try {
        this.applyEvent(instance, JSON.parse(text.slice("SF_EVENT ".length)));
      } catch {
        // Keep malformed event lines in the raw log.
      }
    }
  }

  applyEvent(instance, event) {
    if (event.type === "decision_start") {
      instance.decisionInFlight = true;
      instance.lastDecisionStartedAt = event.timestamp || new Date().toISOString();
    } else if (event.type === "decision_complete") {
      instance.decisionInFlight = false;
      instance.decisions += 1;
      instance.lastDecisionAt = event.timestamp || new Date().toISOString();
      instance.lastDecisionMs = Number.isFinite(event.durationMs)
        ? Number(event.durationMs)
        : null;
    } else if (event.type === "order_rejected" || event.type === "error") {
      instance.lastError = this.sanitize(event.message || "Agent error").slice(0, 300);
    } else if (event.type === "registered") {
      instance.registered = true;
      instance.lastHeartbeatAt = event.timestamp || new Date().toISOString();
    } else if (event.type === "heartbeat") {
      instance.lastHeartbeatAt = event.timestamp || new Date().toISOString();
    } else if (event.type === "waiting_for_battle") {
      instance.waitingForBattle = true;
      instance.lastError = null;
    }
  }

  captureStream(instance, stream, chunk) {
    instance.streamBuffer[stream] += chunk.toString();
    const lines = instance.streamBuffer[stream].split(/\r?\n/);
    instance.streamBuffer[stream] = lines.pop() || "";
    for (const line of lines) {
      if (line.trim()) this.appendLog(instance, stream, line.trim());
    }
  }

  async start({
    strategyId,
    agentId,
    side,
    decisionMs = 1200,
    confirmCustomExecution = false
  }) {
    if (this.shuttingDown) {
      throw new ProcessManagerError("SERVER_SHUTTING_DOWN", "Server is shutting down", 503);
    }
    if (!["player", "enemy"].includes(side)) {
      throw new ProcessManagerError("INVALID_SIDE", "side must be player or enemy");
    }
    const safeAgentId = String(agentId || "");
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(safeAgentId)) {
      throw new ProcessManagerError(
        "INVALID_AGENT_ID",
        "Agent ID must contain only letters, numbers, dot, underscore or hyphen"
      );
    }
    for (const instance of this.instances.values()) {
      if (ACTIVE_STATUSES.has(instance.status) && instance.agentId === safeAgentId) {
        throw new ProcessManagerError(
          "AGENT_ALREADY_RUNNING",
          "an Agent with this ID is already running",
          409
        );
      }
    }
    const strategy = this.strategyLibrary.launchDescriptor(strategyId);
    if (!strategy.builtin && confirmCustomExecution !== true) {
      throw new ProcessManagerError(
        "CUSTOM_EXECUTION_CONFIRMATION_REQUIRED",
        "Custom JavaScript executes with local Node.js permissions and requires explicit confirmation",
        428
      );
    }
    const instanceId = `agent-instance-${randomUUID()}`;
    const tokenFile = join(this.tokenDirectory, `${safeAgentId}.token`);
    const args = [
      this.runtimeScript,
      `--api=http://127.0.0.1:${this.port}`,
      `--side=${side}`,
      `--agent-id=${safeAgentId}`,
      `--name=${strategy.name}`,
      `--protocol-version=${strategy.protocolVersion || 1}`,
      `--decision-ms=${Math.max(250, Math.min(60000, Number(decisionMs) || 1200))}`,
      `--token-file=${tokenFile}`,
      "--events=json"
    ];
    if (strategy.launchType === "module") {
      args.push(`--strategy-module=${strategy.absolutePath}`);
    } else {
      args.push(`--strategy=${strategy.strategyKey}`);
    }
    const instance = {
      instanceId,
      agentId: safeAgentId,
      strategyId,
      strategyName: strategy.name,
      strategyVersion: strategy.version,
      protocolVersion: Number(strategy.protocolVersion || 1),
      side,
      decisionMs: Math.max(250, Math.min(60000, Number(decisionMs) || 1200)),
      status: "starting",
      pid: null,
      startedAt: new Date().toISOString(),
      lastHeartbeatAt: null,
      lastDecisionStartedAt: null,
      lastDecisionAt: null,
      lastDecisionMs: null,
      lastError: null,
      decisions: 0,
      registered: false,
      decisionInFlight: false,
      waitingForBattle: false,
      exitCode: null,
      exitSignal: null,
      child: null,
      logs: [],
      streamBuffer: { stdout: "", stderr: "" },
      restartOf: null
    };
    this.instances.set(instanceId, instance);
    this.spawnInstance(instance, args);
    return this.publicInstance(instance);
  }

  spawnInstance(instance, args) {
    const child = spawn(this.nodeExecutable, args, {
      cwd: this.root,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        SNOWFIELD_MANAGED_AGENT: "1"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    instance.child = child;
    instance.pid = child.pid || null;
    instance.status = "running";
    instance.exitCode = null;
    instance.exitSignal = null;
    instance.lastError = null;
    child.stdout.on("data", (chunk) => this.captureStream(instance, "stdout", chunk));
    child.stderr.on("data", (chunk) => this.captureStream(instance, "stderr", chunk));
    child.once("error", (error) => {
      instance.status = "crashed";
      instance.lastError = this.sanitize(error.message);
      this.appendLog(instance, "system", `process error: ${error.message}`);
    });
    child.once("exit", (code, signal) => {
      for (const stream of ["stdout", "stderr"]) {
        const remainder = instance.streamBuffer[stream].trim();
        if (remainder) this.appendLog(instance, stream, remainder);
        instance.streamBuffer[stream] = "";
      }
      instance.exitCode = code;
      instance.exitSignal = signal;
      instance.status = instance.status === "stopping" ? "stopped" : "crashed";
      instance.child = null;
      this.appendLog(
        instance,
        "system",
        `process exited code=${code ?? "null"} signal=${signal ?? "none"}`
      );
    });
    this.appendLog(instance, "system", `process started pid=${instance.pid}`);
  }

  find(instanceId) {
    const instance = this.instances.get(instanceId);
    if (!instance) {
      throw new ProcessManagerError("AGENT_INSTANCE_NOT_FOUND", "Agent instance not found", 404);
    }
    return instance;
  }

  async stop(instanceId) {
    const instance = this.find(instanceId);
    if (!instance.child || instance.child.exitCode !== null) {
      instance.status = instance.status === "stopping" ? "stopped" : instance.status;
      return this.publicInstance(instance);
    }
    instance.status = "stopping";
    this.appendLog(instance, "system", "stop requested");
    const child = instance.child;
    await new Promise((resolveStop) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        resolveStop();
      };
      child.once("exit", finish);
      try {
        child.kill("SIGTERM");
      } catch {
        finish();
      }
      setTimeout(() => {
        if (!finished && child.exitCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Process may have exited during the timeout.
          }
        }
        finish();
      }, 4000);
    });
    if (instance.status === "stopping") instance.status = "stopped";
    return this.publicInstance(instance);
  }

  async restart(instanceId) {
    const old = this.find(instanceId);
    const config = {
      strategyId: old.strategyId,
      agentId: old.agentId,
      side: old.side,
      decisionMs: old.decisionMs,
      confirmCustomExecution: true
    };
    await this.stop(instanceId);
    const restarted = await this.start(config);
    const instance = this.find(restarted.instanceId);
    instance.restartOf = instanceId;
    this.appendLog(instance, "system", `restarted from ${instanceId}`);
    return this.publicInstance(instance);
  }

  list() {
    return [...this.instances.values()]
      .sort((first, second) => second.startedAt.localeCompare(first.startedAt))
      .map((instance) => this.publicInstance(instance));
  }

  getLogs(instanceId, after = 0, limit = 200) {
    const instance = this.find(instanceId);
    const entries = instance.logs.filter((entry) => entry.sequence > after)
      .slice(0, Math.max(1, Math.min(500, Number(limit) || 200)));
    return {
      instanceId,
      logs: entries,
      cursor: entries.length ? entries[entries.length - 1].sequence : after,
      latestSequence: this.logSequence
    };
  }

  hasRunningStrategy(strategyId) {
    return [...this.instances.values()].some((instance) =>
      instance.strategyId === strategyId && ACTIVE_STATUSES.has(instance.status)
    );
  }

  publicInstance(instance) {
    const alive = Boolean(instance.child && instance.child.exitCode === null);
    return {
      instanceId: instance.instanceId,
      agentId: instance.agentId,
      strategyId: instance.strategyId,
      strategyName: instance.strategyName,
      strategyVersion: instance.strategyVersion,
      protocolVersion: instance.protocolVersion,
      side: instance.side,
      decisionMs: instance.decisionMs,
      status: alive ? instance.status : instance.status,
      pid: instance.pid,
      startedAt: instance.startedAt,
      lastHeartbeatAt: instance.lastHeartbeatAt,
      lastDecisionStartedAt: instance.lastDecisionStartedAt,
      lastDecisionAt: instance.lastDecisionAt,
      lastDecisionMs: instance.lastDecisionMs,
      lastError: instance.lastError,
      decisions: instance.decisions,
      registered: instance.registered,
      decisionInFlight: instance.decisionInFlight,
      waitingForBattle: instance.waitingForBattle,
      exitCode: instance.exitCode,
      exitSignal: instance.exitSignal,
      restartOf: instance.restartOf,
      alive
    };
  }

  async shutdown() {
    this.shuttingDown = true;
    const active = [...this.instances.values()].filter((instance) =>
      instance.child && instance.child.exitCode === null
    );
    await Promise.all(active.map((instance) => this.stop(instance.instanceId)));
  }
}

export { ACTIVE_STATUSES };
