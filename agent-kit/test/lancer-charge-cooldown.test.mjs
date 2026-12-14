// D2.1 M-01: lancer chargeCooldown is a lancer-only timer advanced once per
// simulation tick in advanceChargeState. These tests use loadGame directly
// with a test-only manual controller so one lancer's real engine state machine
// can be observed without agent/AI orders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGame } from '../sim/loader.mjs';

const DT = 1 / 30;
const TOL = 1e-9;
const close = (actual, expected, message) => {
  assert.ok(Math.abs(actual - expected) < TOL, `${message || 'close'}: expected ${expected}, got ${actual}`);
};

function setup(enemyType = 'sword', extraPlayer = {}) {
  const env = loadGame();
  const { api, game } = env;
  // Test-only: disable CPU/AI so the fixture controls every order.
  game.control.player = 'manual';
  game.control.enemy = 'manual';
  game.roster = { lancer: 1, ...extraPlayer };
  game.enemyRoster = { [enemyType]: 1 };
  game.seed = 12345;
  api.startBattle();
  assert.equal(game.phase, 'battle');
  const lancer = game.units.find((u) => u.side === 'player' && u.type === 'lancer');
  assert.ok(lancer);
  return { api, game, lancer };
}
function charge(api) {
  assert.equal(api.issueOrder('player', 'lancer', 'charge'), true, 'charge order accepted');
}
function stepUntil(api, predicate, limit, message) {
  for (let i = 1; i <= limit; i++) {
    api.stepSimulationTick(DT);
    if (predicate(i)) return i;
  }
  assert.fail(`${message || 'condition'} not reached in ${limit} ticks`);
}
function distanceToTarget(unit) {
  if (!unit.target || unit.target.dead) return Infinity;
  return Math.hypot(unit.pos.x - unit.target.pos.x, unit.pos.z - unit.target.pos.z);
}

test('M-01: initial charge cooldown is zero and first charge accelerates immediately', () => {
  const { api, game, lancer } = setup('sword');
  assert.equal(lancer.chargeCooldown, 0);
  assert.equal(lancer.chargePhase, 'ready');
  assert.equal(lancer.chargeAttempts, 0);
  charge(api);
  api.stepSimulationTick(DT);
  assert.equal(lancer.chargePhase, 'accelerating');
  assert.equal(lancer.chargeAttempts, 1);
  assert.equal(lancer.chargeCooldown, 0);
  assert.equal(game.phase, 'battle');
});

test('M-01: impact sets 5.5s, each later tick decrements once, zero is reached at exactly 165 ticks, then recharge works', () => {
  const { api, game, lancer } = setup('sword');
  charge(api);
  const T = stepUntil(api, () => lancer.chargeImpacts === 1, 700, 'first charge impact');
  // The impact tick itself ends with 5.5s: no same-tick decrement.
  assert.equal(lancer.chargePhase, 'recovering');
  assert.equal(lancer.chargeCooldown, 5.5);
  assert.equal(lancer.chargePhaseTime, 1.35);
  assert.equal(lancer.chargeAttempts, 1);
  // Pull the single lancer away in a legal order; do not change any state directly.
  assert.equal(api.issueOrder('player', 'lancer', 'move', { x: -70, z: 70 }), true);

  for (let k = 1; k <= 166; k++) {
    api.stepSimulationTick(DT);
    assert.equal(lancer.chargeAttempts, 1, `no recharge before cooldown ends (k=${k})`);
    assert.equal(game.phase, 'battle');
    if (k === 1) close(lancer.chargeCooldown, 5.5 - DT, 'first decrement');
    if (k === 40) assert.equal(lancer.chargePhase, 'recovering');
    if (k === 41) assert.equal(lancer.chargePhase, 'ready');
    if (k < 165) {
      assert.ok(lancer.chargeCooldown > 0, `cooldown positive at k=${k}`);
      close(lancer.chargeCooldown, 5.5 - k * DT, `single decrement per tick k=${k}`);
    }
    if (k === 165) {
      assert.equal(lancer.chargeCooldown, 0, 'exactly 165 subsequent ticks to zero');
      assert.equal(lancer.chargePhase, 'ready');
    }
    if (k === 166) assert.equal(lancer.chargeCooldown, 0);
  }

  // Other re-charge conditions: target alive, order charge, distance > 7m.
  const reissued = stepUntil(api, () => {
    if (lancer.chargeCooldown === 0 && lancer.chargePhase === 'ready' &&
        lancer.chargeAttempts === 1 && distanceToTarget(lancer) > 7) {
      assert.equal(api.issueOrder('player', 'lancer', 'charge'), true);
      return true;
    }
    return false;
  }, 900, 'distance > 7 after impact retreat');
  assert.ok(reissued > 0);
  api.stepSimulationTick(DT);
  assert.equal(lancer.chargeAttempts, 2, 'recharge after cooldown and other conditions');
  assert.equal(lancer.chargePhase, 'accelerating');
  assert.equal(lancer.chargeCooldown, 0);
});

test('M-01: while cooldown is positive, charge order with ready phase and distant target cannot re-accelerate', () => {
  const { api, game, lancer } = setup('sword');
  lancer.chargeCooldown = 1; // controlled initial state: test the timer gate itself
  charge(api);
  for (let tick = 1; tick < 30; tick++) {
    api.stepSimulationTick(DT);
    assert.equal(lancer.chargePhase, 'ready', `still blocked at tick ${tick}`);
    assert.equal(lancer.chargeAttempts, 0);
    assert.ok(lancer.chargeCooldown > 0);
    assert.ok(distanceToTarget(lancer) > 7);
  }
  api.stepSimulationTick(DT); // 30th tick: 1.0s of 1/30 single decrements
  assert.equal(lancer.chargeCooldown, 0);
  assert.equal(lancer.chargePhase, 'accelerating');
  assert.equal(lancer.chargeAttempts, 1);
});

test('M-01: braced/blocked impact still sets 5.5s exactly once and extends recovery to 2.2s unchanged', () => {
  const { api, game, lancer } = setup('spear');
  charge(api);
  stepUntil(api, () => lancer.chargeImpacts === 1, 700, 'braced charge impact');
  assert.equal(game.combatStats.enemy.braces, 1);
  assert.equal(lancer.chargePhase, 'recovering');
  assert.equal(lancer.chargeCooldown, 5.5);
  close(lancer.chargePhaseTime, 2.2, 'braced recovery duration');
  api.stepSimulationTick(DT);
  close(lancer.chargeCooldown, 5.5 - DT, 'blocked impact cooldown decrements once');
  close(lancer.chargePhaseTime, 2.2 - DT, 'braced recovery timer decrements once');
  assert.equal(lancer.chargeAttempts, 1);
  assert.equal(lancer.chargeImpacts, 1);
});

test('M-01: interrupting a charging lancer enters 0.7s recovery without setting a cooldown', () => {
  const { api, game, lancer } = setup('sword');
  charge(api);
  const abortTick = stepUntil(api, () => lancer.chargePhase === 'charging' && lancer.chargeImpacts === 0, 600, 'charging before interrupt');
  assert.equal(lancer.chargeCooldown, 0);
  assert.equal(lancer.chargeAttempts, 1);
  assert.equal(api.issueOrder('player', 'lancer', 'move', { x: -70, z: 70 }), true);
  api.stepSimulationTick(DT);
  assert.equal(lancer.chargePhase, 'recovering', `interrupt after tick ${abortTick}`);
  close(lancer.chargePhaseTime, 0.7, 'interrupt recovery duration');
  assert.equal(lancer.chargeCooldown, 0, 'interrupted charge does not start cooldown');
  assert.equal(lancer.chargeImpacts, 0);
  let ready = false;
  for (let i = 0; i < 60; i++) {
    api.stepSimulationTick(DT);
    assert.equal(lancer.chargeCooldown, 0, 'no cooldown while recovering from interrupt');
    if (lancer.chargePhase === 'ready') { ready = true; break; }
  }
  assert.equal(ready, true);
  assert.equal(lancer.chargeCooldown, 0);
  assert.equal(lancer.chargeAttempts, 1);
  assert.equal(lancer.chargeImpacts, 0);
  assert.equal(game.phase, 'battle');
});

test('M-01: dead lancer no longer advances its cooldown or starts another charge', () => {
  const { api, game, lancer } = setup('sword', { spear: 1 });
  charge(api);
  stepUntil(api, () => lancer.chargeImpacts === 1, 700, 'impact before death boundary');
  assert.equal(lancer.chargeCooldown, 5.5);
  lancer.dead = true;
  lancer.hp = 0;
  const attempts = lancer.chargeAttempts;
  for (let i = 0; i < 10; i++) api.stepSimulationTick(DT);
  assert.equal(game.phase, 'battle', 'other player unit keeps the battle alive');
  assert.equal(lancer.chargeCooldown, 5.5, 'dead lancer timer is frozen');
  assert.equal(lancer.chargeAttempts, attempts);
});
