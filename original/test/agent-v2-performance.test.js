import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createAgentV2Snapshot,
  validateAgentV2Batch
} from "../agents/protocol/v2.js";
import {
  applySquadManagement,
  createAgentSquadState
} from "../src/agent-squads.js";
import { PROJECT_ROOT } from "./test-helpers.mjs";

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];

function syntheticState(total) {
  const units = [];
  for (const side of ["player", "enemy"]) {
    const count = total / 2;
    for (let index = 0; index < count; index += 1) {
      const type = TYPES[index % TYPES.length];
      const id = side === "player" ? index + 1 : 10000 + index;
      units.push({
        id,
        side,
        type,
        group: ["lancer", "horsearcher"].includes(type) ? "cavalry" : type === "archer" ? "archer" : "infantry",
        x: (index % 20) - 10,
        z: side === "player" ? 20 + Math.floor(index / 20) : -20 - Math.floor(index / 20),
        hp: 100,
        maxHp: 100,
        speed: 3,
        formation: "line",
        formationTarget: { x: 0, z: 20 },
        facing: { x: 0, z: side === "player" ? -1 : 1 },
        formationQuality: 0.9,
        ammo: type === "archer" || type === "horsearcher" ? 40 : null,
        maxAmmo: type === "archer" || type === "horsearcher" ? 40 : null,
        chargePhase: null,
        chargeCooldown: 0,
        dead: false
      });
    }
  }
  return {
    battleId: `perf-${total}`,
    phase: "battle",
    elapsed: 1,
    tick: 30,
    battlefieldSize: { width: 180, depth: 180 },
    control: { player: "external", enemy: "external" },
    casualties: { player: 0, enemy: 0 },
    formationQuality: { player: 0.9, enemy: 0.9 },
    orders: { player: {}, enemy: {} },
    unitOrders: { player: {}, enemy: {} },
    manualControl: { player: [], enemy: [] },
    agentSquads: {
      battleId: `perf-${total}`,
      player: {},
      enemy: {}
    },
    units,
    commanders: {}
  };
}

function summarize(samples) {
  const sorted = [...samples].sort((first, second) => first - second);
  return {
    count: sorted.length,
    average: Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(3)),
    median: Number(sorted[Math.floor(sorted.length / 2)].toFixed(3)),
    p95: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(3))
  };
}

function timed(operation) {
  const started = performance.now();
  operation();
  return performance.now() - started;
}

test("Agent V2 snapshots, validation and squad management stay within the 30Hz budget", {
  timeout: 30000
}, async () => {
  const results = [];
  for (const total of [50, 100, 300, 500]) {
    const raw = syntheticState(total);
    const agent = {
      agentId: `v2-perf-${total}`,
      name: "V2 Performance",
      version: "1",
      strategy: "advanced",
      status: "online",
      bound: true,
      protocolVersion: 2
    };
    const snapshot = createAgentV2Snapshot(raw, {
      controlledSide: "player",
      agent
    });
    const playerIds = snapshot.units
      .filter((unit) => unit.side === "player")
      .slice(0, 10)
      .map((unit) => unit.id);
    const allPlayerIds = snapshot.units
      .filter((unit) => unit.side === "player")
      .map((unit) => unit.id);
    const snapshotSamples = [];
    const validationSamples = [];
    const squadSamples = [];

    for (let iteration = 0; iteration < 100; iteration += 1) {
      snapshotSamples.push(timed(() => {
        const current = createAgentV2Snapshot(raw, {
          controlledSide: "player",
          agent
        });
        JSON.stringify(current);
      }));
      validationSamples.push(timed(() => {
        const result = validateAgentV2Batch(snapshot, "player", {
          protocolVersion: 2,
          battleId: snapshot.battleId,
          batchId: `perf-${iteration}`,
          commands: [{
            clientOrderId: `move-${iteration}`,
            type: "unit_order",
            unitIds: playerIds,
            action: "advance",
            target: { x: 12, z: 8 }
          }]
        });
        if (!result.ok) throw new Error(JSON.stringify(result.rejected[0]));
      }));
      squadSamples.push(timed(() => {
        const store = createAgentSquadState(snapshot.battleId);
        applySquadManagement(store, {
          side: "player",
          agentId: agent.agentId,
          battleId: snapshot.battleId,
          command: {
            type: "squad_create",
            squadId: `perf-squad-${iteration}`,
            name: "Perf Squad",
            unitIds: allPlayerIds
          }
        });
      }));
    }
    results.push({
      units: total,
      snapshotBytes: Buffer.byteLength(JSON.stringify(snapshot)),
      snapshot: summarize(snapshotSamples),
      unitValidation: summarize(validationSamples),
      squadCreate: summarize(squadSamples)
    });
  }
  await mkdir(join(PROJECT_ROOT, "test-artifacts"), { recursive: true });
  await writeFile(
    join(PROJECT_ROOT, "test-artifacts", "agent-v2-performance.json"),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2)}\n`,
    "utf8"
  );
  for (const result of results) {
    assert.ok(result.snapshot.p95 < 33.33, JSON.stringify(result));
    assert.ok(result.unitValidation.p95 < 33.33, JSON.stringify(result));
    assert.ok(result.squadCreate.p95 < 33.33, JSON.stringify(result));
    assert.ok(result.snapshotBytes < 2_000_000);
  }
});
