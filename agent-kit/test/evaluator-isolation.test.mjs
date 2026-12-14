import test from 'node:test';
import assert from 'node:assert/strict';
import { runMatch } from '../sim/evaluator.mjs';
import {
  deterministicPart, fixtureStrategy, strategyPath,
} from './helpers.mjs';

const stateful = fixtureStrategy('module-state-strategy.mjs');
const apex = strategyPath('chatgpt-apex-4.0.0.mjs');
const minimax = strategyPath('minimax-v2-agent-2.0.0.mjs');
const muse070 = strategyPath('muse-v2-agent-0.7.0.mjs');

function captureStatefulRun(seed, sideAwareTicks) {
  const log = [];
  globalThis.__SNOWFIELD_TEST_LOG__ = log;
  let result;
  try {
    result = runMatch({
      playerFile: stateful, enemyFile: stateful,
      seed, mode: 'cutoff', maxTicks: sideAwareTicks,
    });
  } finally {
    delete globalThis.__SNOWFIELD_TEST_LOG__;
  }
  const bySide = { player: [], enemy: [] };
  for (const entry of log) bySide[entry.side].push(entry);
  return { result, bySide };
}

test('first decision is at tick 1; later decisions are 36 ticks apart', () => {
  const { result, bySide } = captureStatefulRun(1, 73);
  for (const side of ['player', 'enemy']) {
    assert.deepEqual(
      bySide[side].map((entry) => [
        entry.simulationTick, entry.decisionNumber, entry.moduleCalls, entry.memoryCallsBefore,
      ]),
      [[1, 1, 1, 0], [37, 2, 2, 1], [73, 3, 3, 2]],
    );
  }
  assert.equal(result.runtime.player.decisions, 3);
  assert.equal(result.runtime.enemy.decisions, 3);
  assert.equal(result.runtime.player.errors, 0);
  assert.equal(result.runtime.enemy.errors, 0);
});

test('same-file self-play gives each side its own strategy module and context.memory', () => {
  const { bySide } = captureStatefulRun(1, 73);
  // If the two sides shared one loaded module, moduleCalls would run 1..6
  // across them. Here each side independently starts at 1.
  assert.equal(bySide.player[0].moduleCalls, 1);
  assert.equal(bySide.enemy[0].moduleCalls, 1);
  assert.deepEqual(bySide.player.map((entry) => entry.moduleCalls), [1, 2, 3]);
  assert.deepEqual(bySide.enemy.map((entry) => entry.moduleCalls), [1, 2, 3]);
  assert.deepEqual(bySide.player.map((entry) => entry.memoryCallsBefore), [0, 1, 2]);
  assert.deepEqual(bySide.enemy.map((entry) => entry.memoryCallsBefore), [0, 1, 2]);
});

test('strategy module state and context.memory reset for each new match', () => {
  const first = captureStatefulRun(1, 73);
  const second = captureStatefulRun(1, 73);
  for (const side of ['player', 'enemy']) {
    assert.deepEqual(first.bySide[side].map((entry) => entry.moduleCalls), [1, 2, 3]);
    assert.deepEqual(second.bySide[side].map((entry) => entry.moduleCalls), [1, 2, 3]);
    assert.deepEqual(second.bySide[side].map((entry) => entry.memoryCallsBefore), [0, 1, 2]);
  }
  assert.deepEqual(deterministicPart(first.result), deterministicPart(second.result));
});

test('results are independent of match order and batch position', () => {
  // Shortened but real matches preserve the engine's RNG, commands and module
  // loading paths while keeping this test fast.
  const a = {
    playerFile: apex, enemyFile: minimax,
    seed: 991200, mode: 'cutoff', maxTicks: 450,
  };
  const b = {
    playerFile: muse070, enemyFile: apex,
    seed: 357108, mode: 'cutoff', maxTicks: 450,
  };
  // B first, then A; then B again after A; then A again at the end.
  const bFirst = runMatch({ ...b, runMeta: { batchIndex: 0 } });
  const aAfterB = runMatch({ ...a, runMeta: { batchIndex: 1 } });
  const bAfterA = runMatch({ ...b, runMeta: { batchIndex: 2 } });
  const aAfterBAB = runMatch({ ...a, runMeta: { batchIndex: 3 } });

  assert.notEqual(aAfterB.meta.run.batchIndex, aAfterBAB.meta.run.batchIndex);
  assert.notEqual(bFirst.meta.run.batchIndex, bAfterA.meta.run.batchIndex);
  assert.equal(aAfterB.resultDigest.value, aAfterBAB.resultDigest.value);
  assert.deepEqual(deterministicPart(aAfterB), deterministicPart(aAfterBAB));
  assert.equal(bFirst.resultDigest.value, bAfterA.resultDigest.value);
  assert.deepEqual(deterministicPart(bFirst), deterministicPart(bAfterA));
});
