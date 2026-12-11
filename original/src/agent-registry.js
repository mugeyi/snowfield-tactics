import { createHash, randomUUID } from "node:crypto";
import {
  PROTOCOL_VERSION,
  publicAgentSession
} from "../agents/protocol/v1.js";
import { AGENT_DEFAULTS } from "../agents/protocol/config.js";

export class AgentProtocolError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "AgentProtocolError";
    this.code = code;
    this.status = status;
  }
}

export class AgentRegistry {
  constructor({ staleAfterMs = 6000, tokenFactory = randomUUID } = {}) {
    this.staleAfterMs = staleAfterMs;
    this.tokenFactory = tokenFactory;
    this.agents = new Map();
    this.tokens = new Map();
    this.bindings = { player: null, enemy: null };
    this.batches = new Map();
    this.executedOrderIds = new Map();
  }

  hashToken(token) {
    return createHash("sha256").update(String(token)).digest("hex");
  }

  register(input, { authorizedAgent = null, now = Date.now() } = {}) {
    const requestedProtocol = Number(input?.protocolVersion ?? PROTOCOL_VERSION);
    if (!AGENT_DEFAULTS.supportedProtocolVersions.includes(requestedProtocol)) {
      throw new AgentProtocolError(
        "PROTOCOL_VERSION_MISMATCH",
        "supported Agent protocols are 1 and 2"
      );
    }
    const agentId = String(input?.agentId || "").trim();
    const name = String(input?.name || agentId).trim();
    const version = String(input?.version || "0.3.0").trim();
    const side = input?.side;
    if (!agentId || agentId.length > 64) {
      throw new AgentProtocolError("INVALID_AGENT_ID", "agentId must be 1-64 characters");
    }
    if (!["player", "enemy"].includes(side)) {
      throw new AgentProtocolError("INVALID_SIDE", "side must be player or enemy");
    }
    let agent = this.agents.get(agentId);
    if (agent && agent.side !== side) {
      throw new AgentProtocolError(
        "AGENT_SIDE_CONFLICT",
        "an existing Agent ID cannot change sides without a new ID",
        409
      );
    }
    if (agent && agent.protocolVersion !== requestedProtocol) {
      throw new AgentProtocolError(
        "AGENT_PROTOCOL_CONFLICT",
        "an existing Agent ID cannot change protocol versions",
        409
      );
    }
    if (
      agent &&
      (!authorizedAgent ||
        authorizedAgent.agentId !== agentId ||
        authorizedAgent.tokenHash !== agent.tokenHash)
    ) {
      throw new AgentProtocolError(
        "AGENT_ALREADY_REGISTERED",
        "this Agent ID is already registered; reconnect with its bearer token or rotate the token through the admin API",
        409
      );
    }
    if (!agent && authorizedAgent) {
      throw new AgentProtocolError(
        "UNAUTHORIZED",
        "a registered Agent token cannot create a different Agent ID",
        401
      );
    }
    let issuedToken = null;
    if (!agent) {
      let token;
      let tokenHash;
      do {
        token = this.tokenFactory();
        tokenHash = this.hashToken(token);
      } while (this.tokens.has(tokenHash));
      agent = {
        agentId,
        tokenHash,
        name,
        version,
        strategy: String(input?.strategy || "custom").slice(0, 80),
        protocolVersion: requestedProtocol,
        side,
        status: "online",
        connectedAt: now,
        lastSeen: now,
        lastDecisionAt: null,
        lastOrderAt: null,
        lastError: null
      };
      this.agents.set(agentId, agent);
      this.tokens.set(tokenHash, agentId);
      issuedToken = token;
    } else {
      agent.name = name || agent.name;
      agent.version = version || agent.version;
      agent.strategy = String(input?.strategy || agent.strategy).slice(0, 80);
      agent.status = "online";
      agent.lastSeen = now;
      agent.lastError = null;
    }
    if (!this.bindings[side]) this.bindings[side] = agentId;
    agent.bound = this.bindings[side] === agentId;
    return {
      protocolVersion: agent.protocolVersion,
      ...(issuedToken ? { token: issuedToken } : {}),
      ...this.session(agent, now)
    };
  }

  authenticate(token, { touch = true, now = Date.now() } = {}) {
    if (!token) {
      throw new AgentProtocolError("UNAUTHORIZED", "invalid Agent token", 401);
    }
    const agentId = this.tokens.get(this.hashToken(token));
    const agent = agentId ? this.agents.get(agentId) : null;
    if (!agent) {
      throw new AgentProtocolError("UNAUTHORIZED", "invalid Agent token", 401);
    }
    if (touch) this.touch(agent, now);
    agent.bound = this.bindings[agent.side] === agent.agentId;
    return agent;
  }

  rotateToken(agentId) {
    const agent = this.agents.get(agentId);
    if (!agent) {
      throw new AgentProtocolError("AGENT_NOT_FOUND", "Agent is not registered", 404);
    }
    this.tokens.delete(agent.tokenHash);
    let token;
    let tokenHash;
    do {
      token = this.tokenFactory();
      tokenHash = this.hashToken(token);
    } while (this.tokens.has(tokenHash));
    agent.tokenHash = tokenHash;
    this.tokens.set(tokenHash, agentId);
    agent.status = "disconnected";
    agent.lastSeen = Date.now();
    return {
      agentId,
      token,
      protocolVersion: agent.protocolVersion
    };
  }

  touch(agent, now = Date.now()) {
    agent.status = "online";
    agent.lastSeen = now;
  }

  markDecision(agent, now = Date.now(), durationMs = null) {
    agent.lastDecisionAt = now;
    if (Number.isFinite(durationMs)) {
      agent.lastDecisionMs = Number(durationMs);
    }
    this.touch(agent, now);
  }

  markOrder(agent, now = Date.now()) {
    agent.lastOrderAt = now;
    agent.lastError = null;
    this.touch(agent, now);
  }

  markError(agent, message, now = Date.now()) {
    agent.lastError = String(message).slice(0, 240);
    agent.lastSeen = now;
  }

  disconnect(token, now = Date.now()) {
    const agent = this.authenticate(token, { touch: false, now });
    agent.status = "disconnected";
    agent.lastSeen = now;
    return this.session(agent, now);
  }

  bind(side, agentId) {
    if (!["player", "enemy"].includes(side)) {
      throw new AgentProtocolError("INVALID_SIDE", "side must be player or enemy");
    }
    const agent = this.agents.get(agentId);
    if (!agent) throw new AgentProtocolError("AGENT_NOT_FOUND", "Agent is not registered", 404);
    if (agent.side !== side) {
      throw new AgentProtocolError("SIDE_MISMATCH", "Agent is assigned to another side", 403);
    }
    this.bindings[side] = agentId;
    for (const candidate of this.agents.values()) {
      candidate.bound = this.bindings[candidate.side] === candidate.agentId;
    }
    return this.list();
  }

  assertBound(agent) {
    if (this.bindings[agent.side] !== agent.agentId) {
      throw new AgentProtocolError(
        "AGENT_NOT_BOUND",
        "another Agent is bound to this side",
        409
      );
    }
  }

  getBatch(agent, battleId, batchId) {
    return this.batches.get(`${agent.agentId}:${battleId}:${batchId}`) || null;
  }

  saveBatch(agent, battleId, result) {
    const key = `${agent.agentId}:${battleId}:${result.batchId}`;
    this.batches.set(key, result);
    if (this.batches.size > 1000) {
      this.batches.delete(this.batches.keys().next().value);
    }
    return result;
  }

  isOrderExecuted(agent, battleId, clientOrderId) {
    return this.executedOrderIds.has(
      `${agent.agentId}:${battleId}:${clientOrderId}`
    );
  }

  markExecuted(agent, battleId, clientOrderId) {
    const key = `${agent.agentId}:${battleId}:${clientOrderId}`;
    this.executedOrderIds.set(key, Date.now());
    if (this.executedOrderIds.size > 5000) {
      this.executedOrderIds.delete(this.executedOrderIds.keys().next().value);
    }
  }

  list(now = Date.now()) {
    return {
      protocolVersion: PROTOCOL_VERSION,
      supportedProtocolVersions: [...AGENT_DEFAULTS.supportedProtocolVersions],
      bindings: { ...this.bindings },
      agents: [...this.agents.values()].map((agent) =>
        publicAgentSession(agent, now, this.staleAfterMs)
      )
    };
  }

  session(agent, now = Date.now()) {
    return {
      ...publicAgentSession({
        ...agent,
        protocolVersion: agent.protocolVersion
      }, now, this.staleAfterMs),
      bound: this.bindings[agent.side] === agent.agentId
    };
  }
}
