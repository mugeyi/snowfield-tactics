import test from 'node:test';
import assert from 'node:assert/strict';
import { runMatch } from '../sim/evaluator.mjs';
import {
  captureState, deterministicPart, fixtureStrategy, readJson, sampleAt, strategyPath,
} from './helpers.mjs';

const baseline = readJson(fixtureStrategy('baseline-traces.json'));
const prototype = readJson(fixtureStrategy('prototype-reference.json'));
const apex = strategyPath('chatgpt-apex-4.0.0.mjs');
const minimax = strategyPath('minimax-v2-agent-2.0.0.mjs');
const muse070 = strategyPath('muse-v2-agent-0.7.0.mjs');

const traceA = baseline.traces.find((trace) => trace.id === 'seed991200-apex-player-minimax-enemy');
const traceB = baseline.traces.find((trace) => trace.id === 'seed357108-muse070-player-apex-enemy');
assert.ok(traceA && traceB);

function runCollecting(config, checkpoints) {
  const samples = [];
  const result = runMatch({
    ...config,
    onTick: ({ tick, game }) => {
      if (checkpoints.includes(tick)) samples.push(captureState(game));
    },
  });
  assert.deepEqual(samples.map((sample) => sample.tick), checkpoints);
  return { result, samples };
}

// Apex (player) vs MiniMax 2.0.0 (enemy), seed 991200. These are the same
// inputs as the prior exact-tick prototype's Apex-protagonist trajectory.
const a60 = runCollecting({
  playerFile: apex, enemyFile: minimax, seed: 991200, mode: 'cutoff', maxTicks: 1800,
}, [1, 600, 1200, 1800]);
const a120 = runCollecting({
  playerFile: apex, enemyFile: minimax, seed: 991200, mode: 'cutoff', maxTicks: 3600,
}, [1, 600, 1200, 1800, 2316]);

// The user-directed original nondeterminism case: Muse 0.7.0 player, Apex
// enemy, seed 357108. One run observes process states; a second run verifies
// that fresh modules/environments produce the same deterministic result.
const b60 = runCollecting({
  playerFile: muse070, enemyFile: apex, seed: 357108, mode: 'cutoff', maxTicks: 1800,
}, [1, 600, 1200, 1800]);
const b60Repeat = runMatch({
  playerFile: muse070, enemyFile: apex, seed: 357108, mode: 'cutoff', maxTicks: 1800,
});

test('representative matches agree with the prior exact-tick prototype output', () => {
  const case60 = prototype.cases.find((entry) => entry.cutoff_seconds === 60);
  const case120 = prototype.cases.find((entry) => entry.cutoff_seconds === 120);
  assert.ok(case60 && case120);

  assert.equal(a60.result.termination.source, 'cutoff');
  assert.equal(a60.result.termination.actualTick, 1800);
  assert.equal(a60.result.termination.actualTick, case60.ticks_executed);
  assert.equal(a60.result.outcome.winner, case60.winner_abs);
  assert.deepEqual(a60.result.finalState.hpDisplay, case60.hp);
  assert.deepEqual(a60.result.finalState.survivors, case60.alive);
  assert.equal(a60.result.runtime.player.decisions, case60.runtime.player.decisions);
  assert.equal(a60.result.runtime.enemy.decisions, case60.runtime.enemy.decisions);
  assert.equal(a60.result.runtime.player.errors, 0);
  assert.equal(a60.result.runtime.enemy.errors, 0);
  assert.equal(a60.result.outcome.endReason, 'hp-threshold');

  assert.equal(a120.result.termination.source, 'engine');
  assert.equal(a120.result.termination.actualTick, 2316);
  assert.equal(a120.result.termination.actualTick, case120.ticks_executed);
  assert.equal(a120.result.outcome.winner, case120.winner_abs);
  assert.deepEqual(a120.result.finalState.hpDisplay, case120.hp);
  assert.deepEqual(a120.result.finalState.survivors, case120.alive);
  assert.equal(a120.result.runtime.player.decisions, case120.runtime.player.decisions);
  assert.equal(a120.result.runtime.enemy.decisions, case120.runtime.enemy.decisions);
  assert.equal(a120.result.runtime.player.errors, 0);
  assert.equal(a120.result.runtime.enemy.errors, 0);
  assert.equal(a120.result.outcome.endReason, 'enemy-army-wiped');
  assert.equal(a120.result.engineResult.outcome, 'victory');
  assert.equal(a120.result.outcome.primarySource, 'engine');
});

test('fixed-tick health, positions, orders, and decision states match the baseline trace', () => {
  for (const tick of [1, 600, 1200, 1800]) {
    assert.deepEqual(sampleAt(a60.samples, tick), sampleAt(traceA.samples, tick), `A60 tick ${tick}`);
  }
  for (const tick of [1, 600, 1200, 1800, 2316]) {
    assert.deepEqual(sampleAt(a120.samples, tick), sampleAt(traceA.samples, tick), `A120 tick ${tick}`);
  }
  for (const tick of [1, 600, 1200, 1800]) {
    assert.deepEqual(sampleAt(b60.samples, tick), sampleAt(traceB.samples, tick), `B60 tick ${tick}`);
  }
});

test('the seed 357108 Muse 0.7.0 vs Apex 4.0.0 case is repeatable', () => {
  assert.equal(b60.result.termination.source, 'cutoff');
  assert.equal(b60.result.termination.actualTick, 1800);
  assert.equal(b60.result.outcome.winner, 'enemy');
  assert.deepEqual(b60.result.finalState.hpDisplay, {
    player: Math.round(traceB.finalStateSummary.hpRaw.player),
    enemy: Math.round(traceB.finalStateSummary.hpRaw.enemy),
  });
  assert.deepEqual(b60.result.finalState.survivors, traceB.finalStateSummary.survivors);
  assert.equal(b60.result.runtime.player.decisions, 50);
  assert.equal(b60.result.runtime.enemy.decisions, 50);
  assert.equal(b60.result.runtime.player.errors, 0);
  assert.equal(b60.result.runtime.enemy.errors, 0);
  assert.equal(b60.result.resultDigest.value, b60Repeat.resultDigest.value);
  assert.deepEqual(deterministicPart(b60.result), deterministicPart(b60Repeat));
});
