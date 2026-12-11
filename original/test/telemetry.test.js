import test from "node:test";
import assert from "node:assert/strict";
import { runBattle } from "../src/headless-sim.js";

function close(first, second, tolerance = 0.01) {
  assert.ok(Math.abs(first - second) <= tolerance, `${first} != ${second}`);
}

test("diagnostics are opt-in and preserve the V0.4.1 result shape", () => {
  const result = runBattle({
    seed: 120,
    playerRoster: { spear: 2 },
    enemyRoster: { sword: 2 },
    maxDuration: 1,
    collectDiagnostics: false
  });
  assert.equal("diagnostics" in result, false);
  assert.ok(result.terminationReason);
  assert.ok(result.outcomeBasis);
  assert.ok(result.survivors && result.losses && result.commandLog);
  assert.deepEqual(Object.keys(result.income || {}), []);
});

test("damage attribution reconciles actual damage and blocked attacks", () => {
  const result = runBattle({
    seed: 9,
    playerRoster: { spear: 10, archer: 15, lancer: 2 },
    enemyRoster: { sword: 10, archer: 5, lancer: 2 },
    maxDuration: 20,
    collectDiagnostics: true
  });
  const diagnostics = result.diagnostics;
  for (const side of ["player", "enemy"]) {
    for (const bucket of Object.values(diagnostics.damageByType[side])) {
      assert.equal(bucket.attacks, bucket.hits + bucket.blocked);
      assert.ok(bucket.damage >= 0);
      close(
        bucket.damage,
        bucket.meleeDamage + bucket.chargeDamage + bucket.rangedDamage,
        0.02
      );
    }
  }
  close(
    diagnostics.summary.totalDamage.player,
    Object.values(diagnostics.damageByType.player)
      .reduce((sum, bucket) => sum + bucket.damage, 0),
    0.02
  );
  close(
    diagnostics.summary.totalDamage.player,
    Object.values(diagnostics.damageTakenByType.enemy)
      .reduce((sum, bucket) => sum + bucket.damage, 0),
    0.02
  );
  const blocked = Object.values(diagnostics.damageByType.enemy)
    .reduce((sum, bucket) => sum + bucket.blocked, 0);
  assert.ok(blocked > 0);
});

test("ranged telemetry separates hits, misses and arrows still in flight", () => {
  const result = runBattle({
    seed: 9,
    playerRoster: { spear: 10, archer: 15, lancer: 2 },
    enemyRoster: { sword: 10, archer: 5, lancer: 2 },
    maxDuration: 20,
    collectDiagnostics: true
  });
  for (const side of ["player", "enemy"]) {
    for (const type of ["archer", "horsearcher"]) {
      const bucket = result.diagnostics.ranged[side][type];
      assert.equal(bucket.shots, bucket.hits + bucket.misses + bucket.inFlightAtEnd);
      assert.ok(bucket.averageShotDistance >= 0);
      assert.ok(bucket.timeInRange >= 0);
      assert.ok(bucket.timeOutOfRange >= 0);
      assert.ok(bucket.hitRate >= 0 && bucket.hitRate <= 1);
      assert.ok(bucket.effectiveHitRate <= bucket.hitRate);
    }
  }
  assert.ok(result.diagnostics.ranged.player.archer.shots > 0);
  assert.ok(result.diagnostics.summary.arrowsRemainingInFlight > 0);
});

test("charge attempts, contacts, target types and damage are distinct", () => {
  const result = runBattle({
    seed: 9,
    playerRoster: { spear: 10, archer: 5, lancer: 2 },
    enemyRoster: { sword: 10, archer: 5, lancer: 2 },
    maxDuration: 20,
    collectDiagnostics: true
  });
  for (const side of ["player", "enemy"]) {
    const charge = result.diagnostics.charge[side];
    assert.ok(charge.started >= charge.effectiveImpacts);
    assert.ok(charge.damage >= 0);
    const typeDamage = Object.values(charge.byType)
      .reduce((sum, bucket) => sum + bucket.damage, 0);
    close(typeDamage, charge.damage, 0.02);
    assert.ok(charge.targets.lancer.contacts >= 0);
  }
  assert.ok(
    result.diagnostics.charge.player.started +
    result.diagnostics.charge.enemy.started > 0
  );
});

test("movement diagnostics classify stable movement samples", () => {
  const result = runBattle({
    seed: 9,
    playerRoster: { spear: 10, archer: 5, lancer: 2 },
    enemyRoster: { sword: 10, archer: 5, lancer: 2 },
    maxDuration: 20,
    collectDiagnostics: true
  });
  const movement = result.diagnostics.movement;
  for (const side of ["player", "enemy"]) {
    const total = movement[side].total;
    assert.ok(total.trackedTime > 0);
    close(
      total.trackedTime,
      total.effectiveTime + total.stalledTime + total.regressingTime,
      0.01
    );
    const typedTracked = Object.values(movement[side].byType)
      .reduce((sum, bucket) => sum + bucket.trackedTime, 0);
    close(total.trackedTime, typedTracked, 0.01);
    assert.ok(total.effectiveRatio >= 0 && total.effectiveRatio <= 1);
    assert.ok(total.invalidRatio >= 0 && total.invalidRatio <= 1);
  }
});

test("time limit and commander termination are reported separately", () => {
  const timeLimited = runBattle({
    seed: 121,
    playerRoster: { spear: 3 },
    enemyRoster: { spear: 3 },
    startingDistance: 160,
    maxDuration: 1.5,
    collectDiagnostics: true
  });
  assert.equal(timeLimited.terminationReason, "time_limit");
  assert.ok(["remaining_hp", "draw"].includes(timeLimited.outcomeBasis));

  const commanderEnded = runBattle({
    seed: 9,
    playerRoster: { spear: 10, archer: 5, lancer: 2 },
    enemyRoster: { sword: 10, archer: 5, lancer: 2 },
    maxDuration: 20,
    collectDiagnostics: true
  });
  if (commanderEnded.terminationReason !== "army_eliminated") {
    assert.equal(commanderEnded.terminationReason, "commander_eliminated");
    assert.equal(commanderEnded.outcomeBasis, "commander");
  }
});
