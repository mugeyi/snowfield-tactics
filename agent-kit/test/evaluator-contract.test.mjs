import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  EVALUATOR_ID, EVALUATOR_VERSION, ENGINE_VERSION, RULES_VERSION, RULES_BASELINE_TAG,
  RULES_BASELINE_COMMIT, LEGACY_FRAME_EVALUATOR, RESULT_SCHEMA_VERSION,
  TICKS_PER_SECOND,
  runMatch, runMirrored, secondsToTicks,
} from '../sim/evaluator.mjs';
import {
  KIT_ROOT, deterministicPart, fixtureStrategy, sha256FileCanonical, strategyPath,
} from './helpers.mjs';

const noop = fixtureStrategy('noop-strategy.mjs');
const asyncStrategy = fixtureStrategy('async-strategy.mjs');
const promiseStrategy = fixtureStrategy('promise-returning-strategy.mjs');
const template = strategyPath('template-agent.mjs');

test('60 s cutoff is exactly 1800 ticks and 50 synchronous decisions per side', () => {
  assert.equal(secondsToTicks(60), 1800);
  assert.equal(TICKS_PER_SECOND, 30);
  // template-agent.mjs is an existing synchronous entrant and has module-level
  // call state, so self-play also exercises the per-side module boundary.
  // Seed 121 reaches the cutoff under D2.1; seed 123 now ends early (1424).
  const result = runMatch({
    playerFile: template, enemyFile: template,
    seed: 121, mode: 'cutoff', maxTicks: 1800,
  });
  assert.equal(result.termination.mode, 'cutoff');
  assert.equal(result.termination.source, 'cutoff');
  assert.equal(result.termination.reason, 'tick-cutoff');
  assert.equal(result.termination.actualTick, 1800);
  assert.equal(result.termination.engineEnded, false);
  assert.equal(result.termination.completed, true);
  assert.equal(result.termination.eligibleForStrength, true);
  assert.equal(result.runtime.player.decisions, 50);
  assert.equal(result.runtime.enemy.decisions, 50);
  assert.equal(result.runtime.player.rejectedBatches, 0);
  assert.equal(result.runtime.enemy.rejectedBatches, 0);
  assert.equal(result.runtime.player.errors, 0);
  assert.equal(result.runtime.enemy.errors, 0);
  assert.equal(result.outcome.primarySource, 'cutoff');
  assert.equal(result.outcome.endReason, 'hp-threshold');
  assert.equal(result.engineResult, null);
  assert.equal(result.evaluatorResult.reason, 'hp-threshold');
});

test('engine termination before the cutoff keeps its actual tick and is not padded', () => {
  // D2.1 golden scenario: template self-play seed 124 ends early, by
  // enemy-army-wiped at tick 1766, under the repaired M-01 rules. (The old
  // Apex seed-991200 120 s case no longer ends early: it reaches cutoff 3600.)
  const result = runMatch({
    playerFile: template,
    enemyFile: template,
    seed: 124, mode: 'cutoff', maxTicks: 3600,
  });
  assert.equal(result.termination.mode, 'cutoff');
  assert.equal(result.termination.source, 'engine');
  assert.equal(result.termination.reason, 'engine-ended');
  assert.equal(result.termination.engineEnded, true);
  assert.equal(result.termination.completed, true);
  assert.equal(result.termination.eligibleForStrength, true);
  assert.equal(result.termination.actualTick, 1766);
  assert.ok(result.termination.actualTick < 3600);
  assert.equal(result.outcome.winner, 'player');
  assert.equal(result.outcome.endReason, 'enemy-army-wiped');
  assert.equal(result.outcome.primarySource, 'engine');
  assert.equal(result.runtime.player.decisions, 50);
  assert.equal(result.runtime.enemy.decisions, 50);
  assert.deepEqual(result.finalState.survivors, { player: 26, enemy: 0 });
  assert.deepEqual(result.finalState.hpDisplay, { player: 2157, enemy: 0 });
  assert.equal(result.engineResult.outcome, 'victory');
  assert.equal(result.engineResult.winner, 'player');
  assert.match(result.engineResult.reason, /赤烬军阵已空/);
  assert.equal(result.termination.error, undefined);
});

test('native mode runs to the engine end and records a stable observed tick', (t) => {
  // Same roster/seed but a single spearman per side and no orders: no combat
  // termination occurs, so the engine's own >240 s HP rule must end the match.
  const options = {
    playerFile: noop, enemyFile: noop, seed: 5,
    mode: 'native', safetyTicks: 9000, roster: { spear: 1 },
  };
  const first = runMatch(options);
  const second = runMatch(options);
  assert.equal(first.termination.mode, 'native');
  assert.equal(first.termination.source, 'engine');
  assert.equal(first.termination.engineEnded, true);
  assert.equal(first.termination.eligibleForStrength, true);
  assert.ok(first.termination.actualTick > 240 * TICKS_PER_SECOND);
  assert.ok(first.termination.actualTick < options.safetyTicks);
  assert.equal(first.outcome.winner, 'draw');
  assert.equal(first.outcome.endReason, 'hp-threshold');
  assert.equal(first.termination.actualTick, second.termination.actualTick);
  assert.equal(first.resultDigest.value, second.resultDigest.value);
  assert.deepEqual(deterministicPart(first), deterministicPart(second));
  t.diagnostic(`native engine endpoint observed at tick ${first.termination.actualTick}`);
});

test('safety limit is abnormal and is not counted in strength statistics', () => {
  const result = runMatch({
    playerFile: noop, enemyFile: noop, seed: 5,
    mode: 'native', safetyTicks: 10, roster: { spear: 1 },
  });
  assert.equal(result.termination.mode, 'native');
  assert.equal(result.termination.source, 'safety_limit');
  assert.equal(result.termination.reason, 'safety-limit');
  assert.equal(result.termination.actualTick, 10);
  assert.equal(result.termination.completed, false);
  assert.equal(result.termination.eligibleForStrength, false);
  assert.equal(result.outcome.winner, null);
  assert.equal(result.outcome.primarySource, null);
  assert.equal(result.engineResult, null);
  assert.equal(result.evaluatorResult, null);
});

test('Promise-returning strategies are marked unsupported and excluded', () => {
  for (const file of [asyncStrategy, promiseStrategy]) {
    const result = runMatch({
      playerFile: file, enemyFile: noop, seed: 1, maxTicks: 20,
    });
    assert.equal(result.termination.source, 'unsupported_async');
    assert.equal(result.termination.reason, 'unsupported-async-strategy');
    assert.equal(result.termination.completed, false);
    assert.equal(result.termination.eligibleForStrength, false);
    assert.deepEqual(result.termination.asyncSides, ['player']);
    assert.equal(result.termination.actualTick, 1);
    assert.equal(result.engineResult, null);
    assert.equal(result.evaluatorResult, null);
    assert.equal(result.outcome.winner, null);
    assert.equal(result.outcome.primarySource, null);
    assert.equal(result.runtime.player.decisions, 1);
    assert.equal(result.runtime.player.errors, 1);
    assert.match(result.runtime.player.lastError, /UNSUPPORTED_ASYNC_DECISION/);
  }
  const mirrored = runMirrored({
    candidateFile: asyncStrategy, opponentFile: noop,
    seeds: [11], mode: 'cutoff', maxTicks: 20,
  });
  assert.equal(mirrored.summary.n, 2);
  assert.equal(mirrored.summary.eligible, 0);
  assert.equal(mirrored.summary.excluded, 2);
  assert.equal(mirrored.summary.score, null);
  assert.deepEqual(mirrored.summary.excludedBy, { unsupported_async: 2 });
  assert.equal(mirrored.summary.w, 0);
  assert.equal(mirrored.summary.d, 0);
  assert.equal(mirrored.summary.l, 0);
});

test('result schema, hashes, deterministic digest, and run metadata are separated', () => {
  const common = {
    playerFile: noop, enemyFile: noop, seed: 9, mode: 'cutoff', maxTicks: 30,
  };
  const a = runMatch({ ...common, runMeta: { batchIndex: 7, label: 'A' } });
  const b = runMatch({ ...common, runMeta: { batchIndex: 99, label: 'B' } });
  const c = runMatch({ ...common, seed: 10, runMeta: { batchIndex: 7, label: 'A' } });
  assert.equal(RESULT_SCHEMA_VERSION, 'snowfield-eval-result/1');
  assert.equal(a.schemaVersion, RESULT_SCHEMA_VERSION);
  assert.equal(a.evaluator.id, EVALUATOR_ID);
  assert.equal(a.evaluator.version, EVALUATOR_VERSION);
  assert.equal(a.rules.id, 'snowfield-tactics-headless');
  assert.equal(a.rules.version, RULES_VERSION);
  assert.equal(a.rules.engineVersion, ENGINE_VERSION);
  assert.equal(a.rules.baselineTag, RULES_BASELINE_TAG);
  assert.equal(a.rules.baselineCommit, RULES_BASELINE_COMMIT);
  assert.notEqual(a.rules.version, a.evaluator.version);
  assert.equal(a.evaluator.sha256, sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'evaluator.mjs')));
  assert.equal(a.rules.engineSha256, sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'game.js')));
  assert.equal(a.rules.loaderSha256, sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'loader.mjs')));
  assert.equal(a.protocol.player, 2);
  assert.equal(a.protocol.enemy, 2);
  assert.equal(a.config.strategies.player.sha256, sha256FileCanonical(noop));
  assert.equal(a.config.strategies.enemy.sha256, sha256FileCanonical(noop));
  assert.equal(a.config.strategies.player.path, 'agent-kit/test/fixtures/noop-strategy.mjs');
  assert.equal(a.termination.source, 'cutoff');
  assert.equal(a.outcome.primarySource, 'cutoff');
  assert.deepEqual(Object.keys(a.finalState).sort(), [
    'aliveByType', 'commanders', 'hpDecision', 'hpDisplay', 'hpRaw', 'phase', 'survivors',
  ]);
  assert.equal(a.finalState.hpRaw.player, a.finalState.hpDecision.playerRaw);
  assert.equal(a.finalState.hpRaw.enemy, a.finalState.hpDecision.enemyRaw);
  assert.equal(typeof a.finalState.hpDisplay.player, 'number');
  assert.equal(typeof a.runtime.player.decisions, 'number');
  assert.equal(typeof a.combatStats.player.shots, 'number');
  assert.equal(a.resultDigest.algorithm, 'sha256');
  assert.match(a.resultDigest.value, /^[0-9a-f]{64}$/);
  assert.equal(a.resultDigest.value, b.resultDigest.value);
  assert.deepEqual(deterministicPart(a), deterministicPart(b));
  assert.notDeepEqual(a.meta.run, b.meta.run);
  assert.notEqual(a.resultDigest.value, c.resultDigest.value);
  assert.ok(a.meta.startedAt && a.meta.finishedAt);
  assert.ok(a.meta.wallDurationMs >= 0);
  assert.equal(typeof a.meta.timings.loadGameMs, 'number');
  assert.equal(typeof a.meta.timings.strategyLoadMs, 'number');
  assert.equal(typeof a.meta.timings.battleSetupMs, 'number');
  assert.equal(typeof a.meta.timings.simulationMs, 'number');
  assert.equal(typeof a.meta.environment.node, 'string');
  assert.equal(a.meta.run.batchIndex, 7);
});

test('HP draw adjudication uses raw HP, not rounded display HP', () => {
  // Test-only observer mutation: keep two player spearmen and one enemy
  // spearman, with raw sums 100.6 / 20.9. Raw diff = 79.7 < 80 => draw.
  // Rounded display would be 101 / 21 => diff 80, which must not decide.
  let applied = false;
  const result = runMatch({
    playerFile: noop, enemyFile: noop, seed: 21,
    mode: 'cutoff', maxTicks: 2, roster: { spear: 2 },
    onTick: ({ tick, game }) => {
      if (tick !== 1 || applied) return;
      applied = true;
      const players = game.units.filter((u) => u.side === 'player' && u.type === 'spear');
      const enemies = game.units.filter((u) => u.side === 'enemy' && u.type === 'spear');
      players[0].hp = 60.3;
      players[1].hp = 40.3;
      enemies[0].hp = 20.9;
      enemies[1].dead = true;
      enemies[1].hp = 0;
    },
  });
  assert.equal(applied, true);
  assert.equal(result.termination.source, 'cutoff');
  assert.equal(result.outcome.winner, 'draw');
  assert.equal(result.outcome.endReason, 'hp-threshold');
  assert.equal(result.finalState.hpDisplay.player, 101);
  assert.equal(result.finalState.hpDisplay.enemy, 21);
  assert.equal(result.finalState.hpDisplay.player - result.finalState.hpDisplay.enemy, 80);
  assert.ok(Math.abs(result.finalState.hpDecision.diffRaw - 79.7) < 1e-9);
  assert.equal(result.finalState.hpDecision.usedByEvaluator, true);
  assert.equal(result.finalState.hpDecision.threshold, 80);
});

test('D2.2 simultaneous non-commander wipe is a consistent both-armies-wiped draw', () => {
  let killed = false;
  const result = runMatch({
    playerFile: noop, enemyFile: noop, seed: 33,
    mode: 'cutoff', maxTicks: 20, roster: { spear: 1 },
    onTick: ({ tick, game }) => {
      if (tick !== 1 || killed) return;
      killed = true;
      for (const unit of game.units) {
        if (unit.type !== 'commander') {
          unit.dead = true;
          unit.hp = 0;
        }
      }
    },
  });
  assert.equal(result.termination.source, 'engine');
  assert.equal(result.termination.engineEnded, true);
  assert.equal(result.termination.completed, true);
  assert.equal(result.termination.eligibleForStrength, true);
  assert.ok(result.termination.actualTick < 20);
  assert.equal(result.engineResult.outcome, 'draw');
  assert.equal(result.engineResult.winner, 'draw');
  assert.match(result.engineResult.reason, /两军士卒尽没/);
  assert.equal(result.evaluatorResult.winner, 'draw');
  assert.equal(result.evaluatorResult.reason, 'both-armies-wiped');
  assert.equal(result.outcome.winner, 'draw');
  assert.equal(result.outcome.endReason, 'both-armies-wiped');
  assert.equal(result.outcome.primarySource, 'engine');
  assert.equal(result.outcome.conflict, false);
  assert.ok(result.outcome.specialCases.includes('simultaneous-noncommander-army-wipe'));
  assert.deepEqual(result.finalState.hpRaw, { player: 0, enemy: 0 });
  assert.equal(result.finalState.hpDecision.usedByEvaluator, false);
  assert.equal(result.finalState.commanders.player.dead, false);
  assert.equal(result.finalState.commanders.enemy.dead, false);
});

test('an engine exception is classified as abnormal and does not produce a winner', () => {
  // Test-only fault injection through the diagnostic hook: make the next
  // updateBattle() throw inside the engine. The evaluator must not count this
  // as a normal result.
  const result = runMatch({
    playerFile: noop, enemyFile: noop, seed: 4,
    mode: 'cutoff', maxTicks: 20, roster: { spear: 1 },
    onTick: ({ tick, game }) => {
      if (tick === 1) game.projectiles = null;
    },
  });
  assert.equal(result.termination.source, 'engine_error');
  assert.equal(result.termination.reason, 'engine-exception');
  assert.equal(result.termination.completed, false);
  assert.equal(result.termination.eligibleForStrength, false);
  assert.equal(result.termination.actualTick, 2);
  assert.match(result.termination.error, /length/);
  assert.equal(result.outcome.winner, null);
  assert.equal(result.outcome.primarySource, null);
  assert.equal(result.engineResult, null);
  assert.equal(result.evaluatorResult, null);
});

test('runMirrored counts both sides from the candidate perspective', () => {
  const mirrored = runMirrored({
    candidateFile: noop, opponentFile: noop, seeds: [3], maxTicks: 30,
    runMeta: { opponentKey: 'self' },
  });
  assert.equal(mirrored.entries.length, 2);
  assert.deepEqual(mirrored.entries.map((entry) => entry.candidateSide), ['player', 'enemy']);
  assert.deepEqual(mirrored.entries.map((entry) => entry.result.meta.run.batchIndex), [0, 1]);
  assert.deepEqual(mirrored.entries.map((entry) => entry.result.meta.run.opponentKey), ['self', 'self']);
  assert.deepEqual(
    mirrored.entries.map((entry) => entry.result.config.strategies.player.id),
    ['evaluator-test-noop', 'evaluator-test-noop'],
  );
  assert.equal(mirrored.summary.n, 2);
  assert.equal(mirrored.summary.eligible, 2);
  assert.equal(mirrored.summary.excluded, 0);
  assert.deepEqual(
    [mirrored.summary.w, mirrored.summary.d, mirrored.summary.l],
    [0, 2, 0],
  );
  assert.equal(mirrored.summary.score, 0.5);
});

test('legacy frame evaluator identity stays pinned to the baseline commit', () => {
  assert.equal(LEGACY_FRAME_EVALUATOR.id, 'legacy-frame-harness');
  assert.equal(LEGACY_FRAME_EVALUATOR.baselineCommit, 'bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8');
  assert.equal(
    LEGACY_FRAME_EVALUATOR.files['agent-kit/sim/harness.mjs'],
    sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'harness.mjs')),
  );
  assert.equal(
    LEGACY_FRAME_EVALUATOR.files['agent-kit/sim/loader.mjs'],
    sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'loader.mjs')),
  );
  assert.equal(
    LEGACY_FRAME_EVALUATOR.files['agent-kit/sim/game.js'],
    '1becccfe2128bd43ced6a2a4301fdc59a2c9abe479e527c4017b264f26ab5f46',
  );
  // B-stage evaluation hooks intentionally give the current headless game a
  // new hash. The legacy identity above must remain the old hash.
  assert.notEqual(
    sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'game.js')),
    LEGACY_FRAME_EVALUATOR.files['agent-kit/sim/game.js'],
  );
});
