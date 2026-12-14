import test from 'node:test';
import assert from 'node:assert/strict';
import { runMatch, RULES_VERSION, ENGINE_VERSION } from '../sim/evaluator.mjs';
import {
  captureState, deterministicPart, fixtureStrategy, readJson, sampleAt, strategyPath,
} from './helpers.mjs';

// D2.2 intentionally changes only the M-02 simultaneous-wipe adjudication.
// The D2.1 and pre-D2.1 fixtures remain beside these files for provenance;
// the active matcher below is the D2.2 rules golden fixture. These three
// representative inputs are not M-02 occurrences, so their behavior is
// unchanged; only identity/version metadata and resultDigest differ.
const baseline = readJson(fixtureStrategy('baseline-traces.json'));
const reference = readJson(fixtureStrategy('d2.2-rule-reference.json'));
const apex = strategyPath('chatgpt-apex-4.0.0.mjs');
const minimax = strategyPath('minimax-v2-agent-2.0.0.mjs');
const muse070 = strategyPath('muse-v2-agent-0.7.0.mjs');
const [refA60, refA120, refB60] = reference.cases;

const traceA = baseline.traces.find((trace) => trace.id === 'seed991200-apex-player-minimax-enemy');
const traceB = baseline.traces.find((trace) => trace.id === 'seed357108-muse070-player-apex-enemy');
assert.ok(traceA && traceB);
assert.equal(refA60.label, 'd2.2-reference-a60');
assert.equal(refA120.label, 'seed991200-apex-player-minimax-enemy');
assert.equal(refB60.label, 'seed357108-muse070-player-apex-enemy');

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

// Same inputs as B's representative matches, re-frozen under D2.2 rules.
const a60 = runCollecting({
  playerFile: apex, enemyFile: minimax, seed: 991200, mode: 'cutoff', maxTicks: 1800,
}, [1, 600, 1200, 1800]);
const a120 = runCollecting({
  playerFile: apex, enemyFile: minimax, seed: 991200, mode: 'cutoff', maxTicks: 3600,
}, [1, 600, 1200, 1800, 2316, 3600]);
const b60 = runCollecting({
  playerFile: muse070, enemyFile: apex, seed: 357108, mode: 'cutoff', maxTicks: 1800,
}, [1, 600, 1200, 1800]);
const b60Repeat = runMatch({
  playerFile: muse070, enemyFile: apex, seed: 357108, mode: 'cutoff', maxTicks: 1800,
});

test('representative D2.2 matches agree with the frozen D2.2 rule reference', () => {
  assert.equal(reference.provenance.rulesVersion, RULES_VERSION);
  assert.equal(reference.provenance.engineVersion, ENGINE_VERSION);
  for (const [run, ref] of [[a60.result, refA60], [a120.result, refA120], [b60.result, refB60]]) {
    assert.equal(run.termination.source, ref.terminationSource);
    assert.equal(run.termination.actualTick, ref.actualTick);
    assert.equal(run.outcome.winner, ref.winner);
    assert.equal(run.outcome.endReason, ref.endReason);
    assert.deepEqual(run.finalState.hpDisplay, ref.hpDisplay);
    assert.deepEqual(run.finalState.survivors, ref.survivors);
    assert.deepEqual({ player: run.runtime.player.decisions, enemy: run.runtime.enemy.decisions }, ref.decisions);
    assert.equal(run.runtime.player.errors, 0);
    assert.equal(run.runtime.enemy.errors, 0);
  }
  // D2.2 keeps the D2.1 M-01 consequence in the former early-engine-end case.
  assert.equal(a120.result.termination.actualTick, 3600);
  assert.equal(a120.result.termination.source, 'cutoff');
  assert.equal(a120.result.engineResult, null);
  assert.equal(a120.result.outcome.primarySource, 'cutoff');
});

test('D2.2 fixed-tick health, positions, orders, and decision states match the new baseline trace', () => {
  for (const tick of [1, 600, 1200, 1800]) {
    assert.deepEqual(sampleAt(a60.samples, tick), sampleAt(traceA.samples, tick), `A60 tick ${tick}`);
  }
  for (const tick of [1, 600, 1200, 1800, 2316, 3600]) {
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
