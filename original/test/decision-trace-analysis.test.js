import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeAdaptiveTraceDirectory } from "../src/decision-trace-analysis.js";
import { compareDiagnosticControl } from "../simulation/compare-v0.6-diagnostic-control.mjs";
import { writeAdaptiveTraceAnalysis } from "../simulation/analyze-v0.6-adaptive-trace.mjs";

const TRACE_DIRECTORY = fileURLToPath(new URL(
  "../test-artifacts/v0.6.0-m2-adaptive",
  import.meta.url
));
const CONTROL_DIRECTORY = fileURLToPath(new URL(
  "../test-artifacts/v0.6.0-m2-control-off",
  import.meta.url
));

test("M2 artifacts reconcile decisions, commands, events and manifest counts", async () => {
  const records = await analyzeAdaptiveTraceDirectory(TRACE_DIRECTORY);
  const stored = JSON.parse(await readFile(
    join(TRACE_DIRECTORY, "v0.6.0-adaptive-trace-summary.json"),
    "utf8"
  ));
  const manifest = JSON.parse(await readFile(
    join(TRACE_DIRECTORY, "manifest.json"),
    "utf8"
  ));
  assert.equal(records.summary.matchCount, 16);
  assert.equal(records.summary.decisionCount, stored.decisionCount);
  assert.equal(records.summary.commandCount, stored.commandCount);
  assert.equal(records.summary.eventCount, stored.eventCount);
  assert.equal(manifest.counts.completed, records.summary.matchCount);
  assert.equal(manifest.status, "completed");
  assert.equal(records.summary.quality.validMatches, 16);
  assert.equal(records.summary.quality.matchesWithUnknownCommandState, 0);

  const traceDirectory = join(TRACE_DIRECTORY, "decision-traces");
  const decisionFiles = (await readdir(traceDirectory))
    .filter((file) => file.endsWith(".decisions.json"))
    .sort();
  assert.equal(decisionFiles.length, 16);
  for (const file of decisionFiles) {
    const trace = JSON.parse(await readFile(join(traceDirectory, file), "utf8"));
    const events = (await readFile(
      join(traceDirectory, `${trace.matchId}.decision-events.jsonl`),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(trace.integrity.ok, true, basename(file));
    assert.equal(file, `${trace.matchId}.decisions.json`);
    assert.equal(events.length, trace.integrity.eventCount);
    assert.equal(events.every((event) => event.matchId === trace.matchId), true);
    assert.equal(
      events.every((event, index) =>
        index === 0 ||
        event.eventSequence > events[index - 1].eventSequence
      ),
      true
    );
    const decisionIds = new Set(trace.decisions.map((decision) =>
      decision.decisionId
    ));
    assert.equal(
      Object.values(trace.commands).every((command) =>
        decisionIds.has(command.decisionId) &&
        command.matchId === trace.matchId
      ),
      true
    );
  }
  assert.equal(
    Object.values(records.summary.commandByType)
      .reduce((sum, counts) => sum + counts.generated, 0),
    records.summary.commandCount
  );
  for (const counts of Object.values(records.summary.commandByType)) {
    assert.equal(
      counts.rejected +
        counts.completed +
        counts.overwritten +
        counts.cancelled +
        counts.failed +
        counts.activeAtBattleEnd +
        counts.unknown,
      counts.generated
    );
  }
});

test("M2 analysis report can be regenerated from raw event files", {
  timeout: 30000
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "snowfield-trace-analysis-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(TRACE_DIRECTORY, "decision-traces");
  const destination = join(directory, "decision-traces");
  await mkdir(destination, { recursive: true });
  for (const file of await readdir(source)) {
    await copyFile(join(source, file), join(destination, file));
  }
  const regenerated = await writeAdaptiveTraceAnalysis(directory);
  const stored = JSON.parse(await readFile(
    join(TRACE_DIRECTORY, "v0.6.0-adaptive-trace-summary.json"),
    "utf8"
  ));
  assert.equal(regenerated.summary.matchCount, stored.matchCount);
  assert.equal(regenerated.summary.decisionCount, stored.decisionCount);
  assert.equal(regenerated.summary.commandCount, stored.commandCount);
  assert.equal(regenerated.summary.eventCount, stored.eventCount);
  assert.deepEqual(
    regenerated.summary.commandByType,
    stored.commandByType
  );
  assert.deepEqual(
    regenerated.summary.decisionsByChangeType,
    stored.decisionsByChangeType
  );
  const decisionsHeader = await readFile(
    join(directory, "v0.6.0-adaptive-decisions.csv"),
    "utf8"
  );
  const commandsHeader = await readFile(
    join(directory, "v0.6.0-adaptive-commands.csv"),
    "utf8"
  );
  assert.match(decisionsHeader, /^matchId,agentId,decisionId/);
  assert.match(commandsHeader, /^matchId,agentId,decisionId,commandId/);
});

test("diagnostic-on and diagnostic-off control battles are behaviorally identical", async () => {
  const report = await compareDiagnosticControl({
    traceDirectory: TRACE_DIRECTORY,
    controlDirectory: CONTROL_DIRECTORY,
    write: false
  });
  assert.equal(report.tracedMatches, 16);
  assert.equal(report.controlMatches, 16);
  assert.equal(report.matches, 16);
  assert.equal(report.allEqual, true);
  assert.deepEqual(
    report.comparisons.filter((entry) => !entry.allEqual),
    []
  );
});
