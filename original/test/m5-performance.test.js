import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MatchEventWriter } from "../src/match-event-writer.js";
import {
  DiagnosticEventAggregator
} from "../src/diagnostic-event-aggregator.js";
import {
  compareIncrementalDiagnostics
} from "../src/diagnostic-consistency.js";
import { runBattle } from "../src/headless-sim.js";
import { readSynergyTraceArtifacts } from "../src/synergy-trace-analysis.js";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";
import {
  normalizeExperimentPlan,
  runExperimentPlan
} from "../src/experiment-runner.js";

function events(stream, count) {
  return Array.from({ length: count }, (_, index) => ({
    eventSequence: index + 1,
    eventType: `${stream}_event_${index}`,
    data: { stream, index }
  }));
}

test("M5 writer preserves stream order, bounds buffers and reports metrics", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-m5-writer-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const writer = new MatchEventWriter({
    streams: {
      decision: join(directory, "decision.jsonl"),
      movement: join(directory, "movement.jsonl"),
      synergy: join(directory, "synergy.jsonl")
    },
    maxEventsPerBatch: 4,
    maxBytesPerBatch: 1024,
    resetFiles: true
  });
  const sinks = {
    decision: writer.sink("decision"),
    movement: writer.sink("movement"),
    synergy: writer.sink("synergy")
  };
  const inputs = {
    decision: events("decision", 13),
    movement: events("movement", 9),
    synergy: events("synergy", 7)
  };
  for (let index = 0; index < 13; index += 1) {
    for (const stream of Object.keys(sinks)) {
      const event = inputs[stream][index];
      if (event) sinks[stream](event);
    }
  }
  const metrics = writer.finish();
  for (const stream of Object.keys(inputs)) {
    const lines = (await readFile(
      join(directory, `${stream}.jsonl`),
      "utf8"
    )).trimEnd().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.deepEqual(
      lines.map((event) => event.eventSequence),
      inputs[stream].map((event) => event.eventSequence)
    );
    assert.equal(
      metrics.streams[stream].eventsWritten,
      inputs[stream].length
    );
    assert.ok(metrics.streams[stream].peakBufferedEvents <= 4);
    assert.equal(metrics.streams[stream].openCount, 1);
    assert.equal(metrics.streams[stream].closeCount, 1);
  }
});

test("M5 aggregator is idempotent by stream event sequence", () => {
  const aggregator = new DiagnosticEventAggregator();
  const event = {
    eventSequence: 1,
    eventType: "decision_start",
    decisionId: "decision-a",
    data: {}
  };
  assert.equal(aggregator.add("decision", event), true);
  assert.equal(aggregator.add("decision", event), false);
  const summary = aggregator.summary();
  assert.equal(summary.decisions.starts, 1);
  assert.equal(summary.streamEventCounts.decision, 1);
});

test("M5 writer failure is explicit and does not report success", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-m5-writer-fail-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const blockedPath = join(directory, "directory-as-file");
  await mkdir(blockedPath);
  const writer = new MatchEventWriter({
    streams: { decision: blockedPath },
    maxEventsPerBatch: 1,
    maxBytesPerBatch: 1024,
    resetFiles: false
  });
  assert.throws(
    () => writer.sink("decision")({
      eventSequence: 1,
      eventType: "decision_start",
      data: {}
    }),
    /EISDIR|EPERM|EACCES/
  );
});

test("M5 incremental aggregate matches full scan for all diagnostic layers", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-m5-incremental-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const streams = {
    decision: join(directory, "decision.jsonl"),
    movement: join(directory, "movement.jsonl"),
    synergy: join(directory, "synergy.jsonl")
  };
  const writer = new MatchEventWriter({
    streams,
    aggregator: new DiagnosticEventAggregator(),
    maxEventsPerBatch: 32,
    maxBytesPerBatch: 16 * 1024,
    resetFiles: true
  });
  const roster = {
    spear: 8,
    sword: 6,
    archer: 6,
    lancer: 4,
    horsearcher: 3
  };
  const result = runBattle({
    battleId: "m5-incremental-match",
    seed: 8801,
    playerRoster: roster,
    enemyRoster: roster,
    strategies: {
      player: BUILT_IN_STRATEGIES["adaptive-v2"],
      enemy: BUILT_IN_STRATEGIES["aggressive-v2"]
    },
    agentMetadata: {
      player: { agentId: "adaptive-v2", protocolVersion: 2 },
      enemy: { agentId: "aggressive-v2", protocolVersion: 2 }
    },
    cpu: false,
    maxDuration: 12,
    decisionIntervalMs: 1200,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    synergyDiagnostics: true,
    decisionTraceEventSink: writer.sink("decision"),
    movementTraceEventSink: writer.sink("movement"),
    synergyTraceEventSink: writer.sink("synergy")
  });
  result.eventWriterMetrics = writer.finish();
  result.incrementalDiagnostics = result.eventWriterMetrics.aggregator;
  const consistency = compareIncrementalDiagnostics(result);
  assert.equal(consistency.ok, true, JSON.stringify(consistency.differences));
  assert.equal(
    result.incrementalDiagnostics.streamEventCounts.decision,
    result.decisionTrace.events.length
  );
  assert.equal(
    result.incrementalDiagnostics.streamEventCounts.movement,
    result.movementTrace.events.length
  );
  assert.equal(
    result.incrementalDiagnostics.streamEventCounts.synergy,
    result.synergyTrace.events.length
  );
});

test("M5 incomplete final JSONL line is rejected, not silently accepted", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-m5-jsonl-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const traces = join(directory, "synergy-traces");
  await mkdir(traces, { recursive: true });
  await writeFile(
    join(traces, "broken.synergy-events.jsonl"),
    '{"eventSequence":1,"eventType":"combat_attack","data":{}}\n{"eventSequence":',
    "utf8"
  );
  await assert.rejects(
    () => readSynergyTraceArtifacts(directory),
    /JSON|Unexpected|end of JSON/
  );
});

test("M5 resume does not double-count incremental diagnostics", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-m5-resume-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = normalizeExperimentPlan({
    format: "snowfield-experiment-plan-v1",
    experimentId: "m5-resume",
    configVersion: "5",
    strategyIds: ["adaptive-v2", "defensive-v2"],
    pairs: [["adaptive-v2", "defensive-v2"]],
    mirror: false,
    seeds: [101, 102],
    durations: [2],
    roster: { spear: 4, sword: 3, archer: 3, lancer: 2, horsearcher: 1 },
    decisionIntervalMs: 1000,
    collectDiagnostics: true,
    decisionDiagnostics: true,
    movementDiagnostics: true,
    synergyDiagnostics: true,
    concurrency: 1
  }, { engineRevision: "m5-resume" });
  const first = await runExperimentPlan({
    plan,
    outputDirectory: directory,
    maxMatches: 1
  });
  assert.equal(first.manifest.counts.completed, 1);
  const resumed = await runExperimentPlan({
    plan,
    outputDirectory: directory
  });
  assert.equal(resumed.manifest.counts.completed, 2);
  assert.equal(resumed.summary.incrementalDiagnostics.aggregatedMatches, 2);
  const totalEvents = resumed.summary.incrementalDiagnostics.totalEvents;
  assert.ok(totalEvents > 0);
  const again = await runExperimentPlan({
    plan,
    outputDirectory: directory
  });
  assert.equal(
    again.summary.incrementalDiagnostics.totalEvents,
    totalEvents
  );
});
