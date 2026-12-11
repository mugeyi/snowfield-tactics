import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PROJECT_ROOT } from "./test-helpers.mjs";

const artifactDirectory = join(PROJECT_ROOT, "test-artifacts");

test("V0.5 final experiments preserve seeds, durations and per-match records", async () => {
  const report = JSON.parse(await readFile(
    join(artifactDirectory, "v0.5.0-strategy-experiments.json"),
    "utf8"
  ));
  assert.equal(report.format, "snowfield-v0.5.0-strategy-experiments-final");
  assert.deepEqual(report.durations, [30, 60, 90]);
  assert.deepEqual(report.seeds, Array.from({ length: 10 }, (_, index) => 9000 + index));
  assert.equal(report.matchCount.matchup, 1500);
  assert.equal(report.matchCount.mirror, 300);
  assert.equal(new Set(report.strategySummaries.map((entry) => entry.strategyId)).size, 5);
  assert.equal(report.strategySummaries.length, 15);
  assert.equal(
    report.strategySummaries.every((entry) => entry.rejectedCommands === 0),
    true
  );
  assert.equal(
    report.experiments.every((entry) =>
      entry.experiment.records.every((record) =>
        ["army_eliminated", "commander_eliminated", "time_limit", "step_limit"]
          .includes(record.terminationReason)
      )
    ),
    true
  );
  assert.equal(
    report.experiments.every((entry) =>
      entry.experiment.records.every((record) => record.diagnostics)
    ),
    true
  );
});

test("V0.5 JSON, CSV and preserved V0.4.1 artifacts are distinct", async () => {
  const csv = await readFile(
    join(artifactDirectory, "v0.5.0-strategy-experiments.csv"),
    "utf8"
  );
  assert.equal(csv.trimEnd().split(/\r?\n/).length, 1501);
  const oldJson = await readFile(
    join(artifactDirectory, "agent-v2-strategy-experiments.json"),
    "utf8"
  );
  const newJson = await readFile(
    join(artifactDirectory, "v0.5.0-strategy-experiments.json"),
    "utf8"
  );
  assert.notEqual(oldJson, newJson);
  assert.match(oldJson, /"experiments"/);
  assert.match(csv, /terminationReason,outcomeBasis/);
  assert.match(csv, /playerDamage,enemyDamage/);
});

test("V0.5 experiment mirror samples are side-symmetric", async () => {
  const report = JSON.parse(await readFile(
    join(artifactDirectory, "v0.5.0-strategy-experiments.json"),
    "utf8"
  ));
  for (const entry of report.mirror) {
    assert.equal(entry.matches, 20);
    assert.equal(entry.agentAWins, 10);
    assert.equal(entry.agentBWins, 10);
    assert.equal(entry.draws, 0);
    assert.equal(entry.rejectedCommands, 0);
  }
});
