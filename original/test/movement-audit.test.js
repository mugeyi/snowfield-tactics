import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { auditMovementStatistics } from "../src/movement-audit.js";

const M3_DIRECTORY = fileURLToPath(new URL(
  "../test-artifacts/v0.6.0-m3-adaptive",
  import.meta.url
));

test("M3 audit identifies all 16 pre-observation exclusions", async () => {
  const audit = await auditMovementStatistics(M3_DIRECTORY);
  assert.equal(audit.metrics.totalMovementTasks, 3216);
  assert.equal(audit.metrics.assignedTasks, 3216);
  assert.equal(audit.metrics.startedTasks, 3124);
  assert.equal(audit.metrics.observedTasks, 3200);
  assert.equal(audit.metrics.excludedBeforeObservation, 16);
  assert.equal(audit.exclusionAudit.count, 16);
  assert.deepEqual(audit.exclusionAudit.byReason, {
    superseded_before_first_sample: 7,
    target_invalid_before_first_sample: 6,
    unit_dead_before_first_sample: 3
  });
  assert.equal(
    audit.exclusionAudit.tasks.every((task) =>
      task.matchId &&
      task.unitMovementTaskId &&
      task.commandId &&
      task.reason &&
      task.sampleCount === 0
    ),
    true
  );
});

test("M3 audit reports explicit arrival and overwrite denominators", async () => {
  const audit = await auditMovementStatistics(M3_DIRECTORY);
  assert.deepEqual(audit.rates.arrival, {
    numerator: 1462,
    denominator: 3200,
    excludedBeforeObservation: 16,
    value: 0.4569
  });
  assert.deepEqual(audit.rates.overwrite, {
    numerator: 1460,
    denominator: 3200,
    excludedBeforeObservation: 16,
    value: 0.4562
  });
  assert.equal(audit.metrics.arrivedTasks, 1462);
  assert.equal(audit.metrics.supersededTasks, 1460);
  assert.equal(audit.metrics.targetInvalidTasks, 12);
  assert.equal(audit.metrics.unitDeadTasks, 22);
  assert.equal(audit.metrics.activeAtBattleEndTasks, 260);
});

test("M3 unknown diagnosis is partitioned by evidence disposition", async () => {
  const audit = await auditMovementStatistics(M3_DIRECTORY);
  assert.equal(audit.unknownAudit.originalUnknownPrimaryDiagnosis, 1724);
  assert.deepEqual(audit.unknownAudit.byDisposition, {
    no_anomaly_detected: 1702,
    anomaly_detected: 0,
    insufficient_evidence: 19,
    not_applicable: 3
  });
});
