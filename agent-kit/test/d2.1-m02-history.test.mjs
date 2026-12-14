// Historical-evidence protection test, not a D2.2 current-behavior test.
// The archived evaluator JSON below was produced by the actual D2.1 release
// engine/evaluator on the controlled simultaneous-arrow scenario before the
// D2.2 code change. Its old verdict (blue win vs evaluator draw, conflict) is
// intentionally preserved as evidence and must never be used as D2.2 expected
// behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureStrategy, readJson, sha256FileCanonical } from './helpers.mjs';

const historical = readJson(fixtureStrategy('d2.1-m02-conflict.json'));
const oldReference = readJson(fixtureStrategy('d2.1-rule-reference.json'));
const oldTrace = fixtureStrategy('baseline-traces.pre-d2.2.json');

test('D2.1 M-02 conflict evidence is frozen historical evidence, not current behavior', () => {
  assert.equal(sha256FileCanonical(fixtureStrategy('d2.1-m02-conflict.json')),
    '390a5d05e2a9d757c23c153d5a77b632b009e700ace68488cda3a499656d64c1');
  assert.equal(historical.rules.version, 'd2.1-m01');
  assert.equal(historical.rules.engineVersion, 'd2.1');
  assert.equal(historical.evaluator.version, '1.1.0');
  assert.equal(historical.termination.source, 'engine');
  assert.equal(historical.termination.actualTick, 26);
  assert.equal(historical.engineResult.outcome, 'victory');
  assert.equal(historical.engineResult.winner, 'player');
  assert.match(historical.engineResult.reason, /赤烬军阵已空/);
  assert.deepEqual(historical.evaluatorResult, { winner: 'draw', reason: 'hp-threshold' });
  assert.equal(historical.outcome.winner, 'draw');
  assert.equal(historical.outcome.endReason, 'hp-threshold');
  assert.equal(historical.outcome.primarySource, 'evaluator');
  assert.equal(historical.outcome.conflict, true);
  assert.deepEqual(historical.outcome.specialCases, ['simultaneous-noncommander-army-wipe']);
  assert.deepEqual(historical.finalState.survivors, { player: 0, enemy: 0 });
  assert.equal(historical.finalState.commanders.player.dead, false);
  assert.equal(historical.finalState.commanders.enemy.dead, false);
  assert.equal(historical.finalState.hpDecision.usedByEvaluator, true);
  assert.deepEqual(historical.finalState.hpRaw, { player: 0, enemy: 0 });
});

test('D2.1 golden rule reference and trace were preserved rather than overwritten', () => {
  assert.equal(oldReference.provenance.rulesVersion, 'd2.1-m01');
  assert.equal(oldReference.provenance.engineVersion, 'd2.1');
  assert.equal(sha256FileCanonical(fixtureStrategy('d2.1-rule-reference.json')),
    'fdea27ea489439f9f2c62cceaf2fbf9739717daaf328081506c3bceec9feba42');
  assert.equal(sha256FileCanonical(oldTrace),
    '03f2bfad408a2f36b60ea900259a2f3f20b311e239a6859c2e10e0c042908855');
});
