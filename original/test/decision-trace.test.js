import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import { runBattle } from "../src/headless-sim.js";
import {
  normalizeExperimentPlan,
  runExperimentPlan
} from "../src/experiment-runner.js";
import { validateDecisionTrace } from "../src/decision-trace.js";

const ROSTER = {
  spear: 5,
  sword: 3,
  archer: 3,
  lancer: 2,
  horsearcher: 1
};

function adaptiveBattle(decisionDiagnostics = true) {
  return runBattle({
    battleId: "trace-test-match",
    seed: 91,
    playerRoster: ROSTER,
    enemyRoster: ROSTER,
    strategies: {
      player: BUILT_IN_STRATEGIES["adaptive-v2"],
      enemy: BUILT_IN_STRATEGIES["defensive-v2"]
    },
    agentMetadata: {
      player: {
        agentId: "adaptive-player",
        name: "Adaptive V2",
        version: "1.0.0",
        protocolVersion: 2
      },
      enemy: {
        agentId: "defensive-enemy",
        name: "Defensive V2",
        version: "1.0.0",
        protocolVersion: 2
      }
    },
    cpu: false,
    maxDuration: 6,
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics
  });
}

test("Adaptive decision trace links unique decisions and commands", () => {
  const result = adaptiveBattle(true);
  const trace = result.decisionTrace;
  assert.ok(trace);
  assert.equal(trace.integrity.ok, true);
  assert.ok(trace.decisions.length > 1);
  assert.equal(
    new Set(trace.decisions.map((decision) => decision.decisionId)).size,
    trace.decisions.length
  );
  assert.equal(
    Object.values(trace.commands).every((command) =>
      trace.decisions.some((decision) => decision.decisionId === command.decisionId)
    ),
    true
  );
  assert.equal(
    trace.events.every((event, index, events) =>
      index === 0 || event.eventSequence > events[index - 1].eventSequence
    ),
    true
  );
  assert.ok(trace.decisions.some((decision) =>
    decision.reasons.some((reason) => reason.code !== "reason_unavailable")
  ));
});

test("diagnostics do not change deterministic battle behavior", () => {
  const off = adaptiveBattle(false);
  const on = adaptiveBattle(true);
  assert.equal("decisionTrace" in off, false);
  assert.equal(on.outcome, off.outcome);
  assert.equal(on.terminationReason, off.terminationReason);
  assert.equal(on.outcomeBasis, off.outcomeBasis);
  assert.equal(on.actualSteps, off.actualSteps);
  assert.deepEqual(on.survivors, off.survivors);
  assert.deepEqual(on.lossesByType, off.lossesByType);
  assert.deepEqual(on.diagnostics.summary.totalDamage, off.diagnostics.summary.totalDamage);
});

test("rejected and no-command Adaptive decisions are recorded honestly", () => {
  const invalidAdaptive = {
    meta: {
      id: "adaptive-v2",
      name: "Invalid Adaptive Probe",
      version: "test",
      protocolVersion: 2
    },
    decide(snapshot, context) {
      if (context.decisionNumber > 1) return { commands: [], memory: context.memory };
      return {
        commands: [{
          clientOrderId: "invalid-unit",
          type: "unit_order",
          unitIds: [99999],
          action: "holdPosition"
        }],
        memory: context.memory
      };
    }
  };
  const result = runBattle({
    battleId: "trace-reject-match",
    seed: 3,
    playerRoster: ROSTER,
    enemyRoster: ROSTER,
    strategies: {
      player: invalidAdaptive,
      enemy: BUILT_IN_STRATEGIES["defensive-v2"]
    },
    agentMetadata: {
      player: { agentId: "invalid-adaptive", protocolVersion: 2 },
      enemy: { agentId: "defensive-enemy", protocolVersion: 2 }
    },
    cpu: false,
    maxDuration: 3,
    decisionIntervalMs: 1000,
    collectDiagnostics: true,
    decisionDiagnostics: true
  });
  const commands = Object.values(result.decisionTrace.commands);
  assert.equal(commands[0].status, "rejected");
  assert.equal(result.decisionTrace.decisions[0].changeType, "rejected_all");
  assert.ok(result.decisionTrace.decisions.some((decision) =>
    decision.commands.length === 0
  ));
});

test("trace validation rejects incomplete or out-of-order event streams", () => {
  const trace = structuredClone(adaptiveBattle(true).decisionTrace);
  trace.events[1].eventSequence = trace.events[0].eventSequence;
  const duplicateSequence = validateDecisionTrace(trace);
  assert.equal(duplicateSequence.ok, false);
  assert.match(duplicateSequence.errors.join(" "), /event sequence not increasing/);

  const missingDecision = structuredClone(adaptiveBattle(true).decisionTrace);
  Object.values(missingDecision.commands)[0].decisionId = "missing-decision";
  const orphanedCommand = validateDecisionTrace(missingDecision);
  assert.equal(orphanedCommand.ok, false);
  assert.match(orphanedCommand.errors.join(" "), /command decision missing/);
});

test("M1 runner writes isolated decision logs and restores summary", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-trace-runner-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "trace-runner",
    configVersion: "2",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [5],
    durations: [3],
    roster: ROSTER,
    decisionIntervalMs: 1000,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "trace-test" });
  const result = await runExperimentPlan({
    plan,
    outputDirectory: directory
  });
  assert.equal(result.manifest.counts.completed, 1);
  const resultFile = Object.values(result.manifest.matches)
    .find((entry) => entry.status === "completed");
  const match = JSON.parse(await readFile(
    join(directory, resultFile.resultFile),
    "utf8"
  ));
  assert.equal(match.decisionDiagnostics.enabled, true);
  assert.ok(match.decisionDiagnostics.decisionCount > 0);
  const events = await readFile(
    join(directory, match.decisionDiagnostics.eventsFile),
    "utf8"
  );
  assert.equal(
    events.trimEnd().split(/\r?\n/).length,
    match.decisionDiagnostics.eventCount
  );
  const decisions = JSON.parse(await readFile(
    join(directory, match.decisionDiagnostics.file),
    "utf8"
  ));
  assert.equal(decisions.matchId, match.matchId);
  assert.equal(decisions.integrity.ok, true);
});

test("interrupted trace attempts are quarantined before a clean retry", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-trace-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "trace-recovery",
    configVersion: "2",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [17],
    durations: [2],
    roster: ROSTER,
    decisionIntervalMs: 1000,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "trace-recovery-test" });
  const interrupted = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    executeMatch: async (_match, _plan, _strategies, context) => {
      await writeFile(
        context.traceAttemptFile,
        `${JSON.stringify({ eventType: "partial" })}\n`,
        "utf8"
      );
      throw new Error("synthetic interruption");
    }
  });
  assert.equal(interrupted.manifest.counts.failed, 1);
  const failuresAfterInterruption = await readdir(join(directory, "failures"));
  assert.equal(failuresAfterInterruption.length, 2);
  assert.ok(failuresAfterInterruption.some((file) => file.endsWith(".partial.jsonl")));

  const recovered = await runExperimentPlan({
    plan,
    outputDirectory: directory
  });
  assert.equal(recovered.manifest.counts.completed, 1);
  assert.equal(recovered.manifest.counts.failed, 0);
  const match = Object.values(recovered.manifest.matches)[0];
  assert.equal(match.attempts, 2);
  const failuresAfterRecovery = await readdir(join(directory, "failures"));
  assert.deepEqual(failuresAfterRecovery, failuresAfterInterruption);
  const traceFiles = await readdir(join(directory, "decision-traces"));
  assert.equal(traceFiles.some((file) => file.includes(".partial.")), false);
});
