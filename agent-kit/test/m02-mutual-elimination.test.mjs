// D2.2 M-02: both non-commander armies wiped at the end of one complete
// simulation tick while both commanders are alive => draw, reason
// both-armies-wiped. The principal fixture uses two real arrows that both land
// in the same tick. No terminal phase/result field is edited after it exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  EVALUATOR_ID, EVALUATOR_VERSION, RESULT_SCHEMA_VERSION, ENGINE_VERSION, RULES_VERSION,
  RULES_BASELINE_TAG, RULES_BASELINE_COMMIT, SUPPORTED_PROTOCOL_VERSIONS, DRAW_HP_THRESHOLD,
  runMatch, runMirrored,
} from '../sim/evaluator.mjs';
import { loadGame } from '../sim/loader.mjs';
import {
  KIT_ROOT, deterministicPart, fixtureStrategy, sha256FileCanonical,
} from './helpers.mjs';

const DT = 1 / 30;
const noop = fixtureStrategy('noop-strategy.mjs');
const moduleState = fixtureStrategy('module-state-strategy.mjs');
const MUTUAL_WIPE_REASON = '两军士卒尽没，双方主帅各自收兵，此战不分胜负。';

// Test-only state placement before the duel. It sets the last archers to 1 HP,
// 40 m apart, with ready shots. All damage, death, end checks and evaluator
// assembly below are performed by the real engine/evaluator.
function prepareArcherDuel(game, attackTimerBySide = { player: 0, enemy: 0 }) {
  const archers = game.units.filter((u) => u.type === 'archer');
  assert.equal(archers.length, 2);
  for (const unit of archers) {
    unit.hp = 1;
    unit.pos.x = 0;
    unit.pos.z = unit.side === 'player' ? 20 : -20;
    if (unit.formationTarget) { unit.formationTarget.x = 0; unit.formationTarget.z = unit.pos.z; }
    if (unit.home) { unit.home.x = 0; unit.home.z = unit.pos.z; }
    unit.attackTimer = attackTimerBySide[unit.side];
    unit.targetTimer = 0;
  }
}
function archerFacts(game) {
  const archers = game.units.filter((u) => u.type === 'archer');
  return {
    tick: game.tick,
    phase: game.phase,
    alive: game.units.filter((u) => u.type !== 'commander' && !u.dead).length,
    dead: archers.filter((u) => u.dead).length,
    hp: archers.map((u) => u.hp),
    shots: [game.combatStats.player.shots, game.combatStats.enemy.shots],
    hits: [game.combatStats.player.hits, game.combatStats.enemy.hits],
    projectiles: game.projectiles.length,
    commandersAlive: [!game.commanders.player.dead, !game.commanders.enemy.dead],
  };
}
function archerScenario(extra = {}) {
  return {
    seed: 12345,
    mode: 'cutoff',
    maxTicks: 100,
    roster: { archer: 1 },
    formations: { archer: 'line' },
    enemyFormations: { archer: 'line' },
    onTick({ tick, game }) {
      if (tick === 1) prepareArcherDuel(game);
    },
    ...extra,
  };
}
function setupManualArcherDuel(attackTimerBySide) {
  const { api, game } = loadGame();
  game.control.player = 'manual'; // test-only: take orders out of this scenario
  game.control.enemy = 'manual';
  game.roster = { archer: 1 };
  game.enemyRoster = { archer: 1 };
  game.seed = 12345;
  api.startBattle();
  prepareArcherDuel(game, attackTimerBySide);
  return { api, game };
}
function liveNonCommanders(game, side) {
  return game.units.filter((u) => u.side === side && u.type !== 'commander' && !u.dead);
}
function controlledEnd(setup, options = {}) {
  let applied = false;
  const result = runMatch({
    playerFile: noop, enemyFile: moduleState, seed: 33, mode: 'cutoff', maxTicks: 20,
    roster: { spear: 1 },
    onTick({ tick, game }) {
      if (tick !== 1 || applied) return;
      applied = true;
      setup(game);
    },
    ...options,
  });
  assert.equal(applied, true);
  return result;
}
function killOrdinary(game, side) {
  for (const unit of game.units) {
    if (unit.type === 'commander') continue;
    if (side && unit.side !== side) continue;
    unit.dead = true;
    unit.hp = 0;
  }
}
function killCommander(game, side) {
  const unit = game.commanders[side];
  unit.dead = true;
  unit.hp = 0;
}
function assertBothWipedDraw(result, tick) {
  assert.equal(result.termination.source, 'engine');
  assert.equal(result.termination.reason, 'engine-ended');
  assert.equal(result.termination.actualTick, tick);
  assert.equal(result.termination.engineEnded, true);
  assert.equal(result.termination.completed, true);
  assert.equal(result.termination.eligibleForStrength, true);
  assert.equal(result.engineResult.outcome, 'draw');
  assert.equal(result.engineResult.winner, 'draw');
  assert.equal(result.engineResult.reason, MUTUAL_WIPE_REASON);
  assert.equal(result.engineResult.tick, tick);
  assert.equal(result.evaluatorResult.winner, 'draw');
  assert.equal(result.evaluatorResult.reason, 'both-armies-wiped');
  assert.equal(result.outcome.winner, 'draw');
  assert.equal(result.outcome.endReason, 'both-armies-wiped');
  assert.equal(result.outcome.primarySource, 'engine');
  assert.equal(result.outcome.conflict, false);
  assert.equal(result.outcome.conflict, result.engineResult.winner !== result.evaluatorResult.winner);
  assert.ok(result.outcome.specialCases.includes('simultaneous-noncommander-army-wipe'));
  assert.deepEqual(result.finalState.survivors, { player: 0, enemy: 0 });
  assert.equal(result.finalState.commanders.player.dead, false);
  assert.equal(result.finalState.commanders.enemy.dead, false);
  assert.deepEqual(result.finalState.hpRaw, { player: 0, enemy: 0 });
  assert.equal(result.finalState.hpDecision.diffRaw, 0);
  assert.equal(result.finalState.hpDecision.threshold, DRAW_HP_THRESHOLD);
  assert.equal(result.finalState.hpDecision.usedByEvaluator, false);
}

test('D2.2 rules, evaluator, schema and protocol identities are exact', () => {
  assert.equal(EVALUATOR_ID, 'snowfield-tick-exact');
  assert.equal(EVALUATOR_VERSION, '1.2.0');
  assert.equal(RESULT_SCHEMA_VERSION, 'snowfield-eval-result/1');
  assert.equal(ENGINE_VERSION, 'd2.2');
  assert.equal(RULES_VERSION, 'd2.2-m02');
  assert.equal(RULES_BASELINE_TAG, 'stable-2026-12-15-d2.1');
  assert.equal(RULES_BASELINE_COMMIT, '372464d44d79b10063b34bed84492c021f0d6bf1');
  assert.deepEqual(SUPPORTED_PROTOCOL_VERSIONS, [1, 2]);
  const r = runMatch({ playerFile: noop, enemyFile: noop, seed: 9, mode: 'cutoff', maxTicks: 2 });
  assert.equal(r.rules.id, 'snowfield-tactics-headless');
  assert.equal(r.rules.version, RULES_VERSION);
  assert.equal(r.rules.engineVersion, ENGINE_VERSION);
  assert.equal(r.rules.baselineTag, RULES_BASELINE_TAG);
  assert.equal(r.rules.baselineCommit, RULES_BASELINE_COMMIT);
  assert.equal(r.rules.engineSha256, sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'game.js')));
  assert.equal(r.evaluator.sha256, sha256FileCanonical(path.join(KIT_ROOT, 'sim', 'evaluator.mjs')));
  assert.equal(r.evaluator.version, '1.2.0');
});

test('D2.2 real arrows from both last archers kill both inside one complete tick and end immediately', () => {
  const { api, game } = setupManualArcherDuel();
  assert.equal(game.phase, 'battle');
  assert.equal(JSON.stringify(game.units.filter((u) => u.type === 'archer').map((u) => [u.side, u.hp])), JSON.stringify([['player', 1], ['enemy', 1]]));
  let previous = archerFacts(game);
  for (let tick = 1; tick <= 30; tick++) {
    api.stepSimulationTick(DT);
    const current = archerFacts(game);
    if (tick === 1) assert.deepEqual(current.shots, [1, 1], 'both real arrows fired');
    if (tick === 24) {
      assert.equal(current.phase, 'battle');
      assert.equal(current.alive, 2);
      assert.deepEqual(current.hits, [0, 0]);
      assert.equal(current.projectiles, 2);
    }
    if (tick === 25) {
      assert.equal(previous.phase, 'battle');
      assert.equal(previous.alive, 2);
      assert.deepEqual(previous.hits, [0, 0]);
      assert.deepEqual(current.hits, [1, 1], 'both real arrow hits resolved in this tick');
      assert.equal(current.dead, 2, 'both last ordinary units died in this tick');
      assert.equal(current.alive, 0);
      assert.equal(current.projectiles, 0);
      assert.deepEqual(current.commandersAlive, [true, true]);
      assert.ok(current.hp.every((hp) => hp < 0));
      assert.equal(game.tick, 25);
      assert.equal(game.phase, 'result');
      assert.equal(game.resultShown, true);
      assert.equal(game.paused, true);
      assert.equal(game.engineResult.outcome, 'draw');
      assert.equal(game.engineResult.reason, MUTUAL_WIPE_REASON);
      assert.equal(game.engineResult.tick, 25);
      assert.equal(JSON.stringify(game.casualties), JSON.stringify({ player: 1, enemy: 1 }));
      assert.deepEqual([liveNonCommanders(game, 'player').length, liveNonCommanders(game, 'enemy').length], [0, 0]);
      assert.deepEqual([game.commanders.player.dead, game.commanders.enemy.dead], [false, false]);
      return;
    }
    previous = current;
  }
  assert.fail('simultaneous arrow-death tick was not reached');
});

test('D2.2 tick-exact evaluator records the actual mutual-arrow wipe as both-armies-wiped without conflict', () => {
  const first = runMatch({ ...archerScenario(), playerFile: noop, enemyFile: noop });
  assertBothWipedDraw(first, 26);
  assert.equal(first.termination.mode, 'cutoff');
  assert.equal(first.termination.completed, true);
  assert.equal(first.termination.eligibleForStrength, true);
  assert.deepEqual(first.combatStats.player.shots, 1);
  assert.deepEqual(first.combatStats.enemy.shots, 1);
  assert.deepEqual(first.combatStats.player.hits, 1);
  assert.deepEqual(first.combatStats.enemy.hits, 1);
  assert.equal(first.runtime.player.errors, 0);
  assert.equal(first.runtime.enemy.errors, 0);

  const second = runMatch({ ...archerScenario(), playerFile: noop, enemyFile: noop });
  assert.equal(first.resultDigest.value, second.resultDigest.value);
  assert.deepEqual(deterministicPart(first), deterministicPart(second));
});

test('D2.2 same-rule mirrored strategies are both draw, not blue-biased', () => {
  const mirrored = runMirrored({
    candidateFile: noop, opponentFile: moduleState, seeds: [12345], ...archerScenario(),
  });
  assert.equal(mirrored.entries.length, 2);
  assert.deepEqual(mirrored.entries.map((e) => e.candidateSide), ['player', 'enemy']);
  for (const entry of mirrored.entries) assertBothWipedDraw(entry.result, 26);
  assert.equal(mirrored.summary.n, 2);
  assert.equal(mirrored.summary.eligible, 2);
  assert.equal(mirrored.summary.excluded, 0);
  assert.deepEqual([mirrored.summary.w, mirrored.summary.d, mirrored.summary.l], [0, 2, 0]);
  assert.equal(mirrored.summary.score, 0.5);
});

test('D2.2 controlled terminal-state matrix keeps commander priority and single-army outcomes', () => {
  const scenarios = [
    {
      name: 'both ordinary wiped, both commanders alive',
      setup: (g) => killOrdinary(g), outcome: 'draw', reason: 'both-armies-wiped',
      engineReason: /两军士卒尽没，双方主帅各自收兵，此战不分胜负。/, engineOutcome: 'draw',
    },
    {
      name: 'only blue ordinary wiped', setup: (g) => killOrdinary(g, 'player'),
      outcome: 'player-army-wiped', winner: 'enemy', reason: 'player-army-wiped',
      engineReason: /玄甲军士卒尽没/, engineOutcome: 'defeat',
    },
    {
      name: 'only red ordinary wiped', setup: (g) => killOrdinary(g, 'enemy'),
      winner: 'player', reason: 'enemy-army-wiped', engineReason: /赤烬军阵已空/, engineOutcome: 'victory',
    },
    {
      name: 'both commanders dead with ordinary troops alive',
      setup: (g) => { killCommander(g, 'player'); killCommander(g, 'enemy'); },
      reason: 'both-commanders-dead', engineOutcome: 'draw', engineReason: /两军主帅同归于尽/,
    },
    {
      name: 'only blue commander dead and both ordinary armies wiped',
      setup: (g) => { killCommander(g, 'player'); killOrdinary(g); },
      winner: 'enemy', reason: 'player-commander-dead', engineOutcome: 'defeat', engineReason: /谢无咎落马/,
    },
    {
      name: 'only red commander dead and both ordinary armies wiped',
      setup: (g) => { killCommander(g, 'enemy'); killOrdinary(g); },
      winner: 'player', reason: 'enemy-commander-dead', engineOutcome: 'victory', engineReason: /赤烬主帅落马/,
    },
    {
      name: 'all commanders and ordinary troops dead',
      setup: (g) => { killCommander(g, 'player'); killCommander(g, 'enemy'); killOrdinary(g); },
      reason: 'both-commanders-dead', engineOutcome: 'draw', engineReason: /两军主帅同归于尽/,
    },
  ];
  for (const s of scenarios) {
    const r = controlledEnd(s.setup);
    assert.equal(r.termination.source, 'engine', s.name);
    assert.equal(r.termination.actualTick, 2, s.name);
    assert.equal(r.engineResult.outcome, s.engineOutcome, s.name);
    assert.match(r.engineResult.reason, s.engineReason, s.name);
    assert.equal(r.evaluatorResult.reason, s.reason, s.name);
    assert.equal(r.outcome.winner, s.winner || 'draw', s.name);
    assert.equal(r.outcome.endReason, s.reason, s.name);
    assert.equal(r.outcome.primarySource, 'engine', s.name);
    assert.equal(r.outcome.conflict, false, s.name);
    assert.equal(r.termination.completed, true, s.name);
    assert.equal(r.termination.eligibleForStrength, true, s.name);
    // The marker describes the battlefield state (both commanders alive and
    // both ordinary armies at zero), not an adjudication conflict; commander
    // death priority therefore does not get this non-commander-only marker.
    assert.equal(r.outcome.specialCases.includes('simultaneous-noncommander-army-wipe'),
      s.reason === 'both-armies-wiped', s.name);
  }
});

test('D2.2 adjacent-tick possible wipe does not wait for a later arrow', () => {
  // Enemy fires on tick 1, blue fires one tick later. Both arrows are identical
  // in flight time, so blue's would land on tick 26. Red's lands on tick 25 and
  // wipes blue immediately; the engine must end on tick 25 and not wait.
  const { api, game } = setupManualArcherDuel({ player: 0.05, enemy: 0 });
  let last = null;
  for (let tick = 1; tick <= 30; tick++) {
    api.stepSimulationTick(DT);
    last = { tick, phase: game.phase, shots: [game.combatStats.player.shots, game.combatStats.enemy.shots], hits: [game.combatStats.player.hits, game.combatStats.enemy.hits], projectiles: game.projectiles.map((p) => ({ side: p.source.side, elapsed: p.elapsed, duration: p.duration })), players: liveNonCommanders(game, 'player').length, enemies: liveNonCommanders(game, 'enemy').length };
    if (game.phase !== 'battle') break;
  }
  assert.equal(last.tick, 25);
  assert.equal(last.phase, 'result');
  assert.deepEqual(last.shots, [1, 1]);
  assert.deepEqual(last.hits, [0, 1]);
  assert.equal(last.players, 0);
  assert.equal(last.enemies, 1, 'enemy archer is still alive; no mutual wipe occurred');
  assert.equal(last.projectiles.length, 1, 'blue arrow is still in flight and would land next tick');
  assert.equal(last.projectiles[0].side, 'player');
  assert.ok(last.projectiles[0].elapsed < last.projectiles[0].duration);
  assert.equal(game.tick, 25);
  assert.equal(game.engineResult.outcome, 'defeat');
  assert.equal(game.engineResult.reason, '玄甲军士卒尽没，主帅已无力再战。');
  assert.equal(game.casualties.player, 1);
  assert.equal(game.casualties.enemy, 0);
});

test('D2.2 cutoff at the mutual-wipe tick preserves engine termination', () => {
  const r = runMatch({ ...archerScenario({ mode: 'cutoff', maxTicks: 26 }), playerFile: noop, enemyFile: noop });
  assert.equal(r.termination.mode, 'cutoff');
  assert.equal(r.termination.source, 'engine');
  assert.equal(r.termination.actualTick, 26);
  assert.equal(r.config.cutoffTicks, 26);
  assertBothWipedDraw(r, 26);
});

test('D2.2 native mode normally ends on the same mutual-wipe tick', () => {
  const options = archerScenario();
  delete options.maxTicks;
  Object.assign(options, { mode: 'native', safetyTicks: 50 });
  const r = runMatch({ ...options, playerFile: noop, enemyFile: noop });
  assert.equal(r.termination.mode, 'native');
  assert.equal(r.termination.source, 'engine');
  assert.equal(r.termination.reason, 'engine-ended');
  assert.equal(r.termination.actualTick, 26);
  assert.equal(r.termination.actualTick < 50, true);
  assertBothWipedDraw(r, 26);
});

test('D2.2 HP cutoff threshold is unchanged at below, equal and above 80 raw HP', () => {
  const runWithHp = (playerHp, enemyHp) => {
    let applied = false;
    const r = runMatch({
      playerFile: noop, enemyFile: noop, seed: 21, mode: 'cutoff', maxTicks: 2,
      roster: { spear: 1 },
      onTick({ tick, game }) {
        if (tick !== 1 || applied) return;
        applied = true;
        game.units.find((u) => u.side === 'player' && u.type === 'spear').hp = playerHp;
        game.units.find((u) => u.side === 'enemy' && u.type === 'spear').hp = enemyHp;
      },
    });
    assert.equal(applied, true);
    return r;
  };
  const cases = [
    [94.9, 15, 79.9, 'draw'],
    [95, 15, 80, 'player'],
    [95.1, 15, 80.1, 'player'],
    [15, 94.9, -79.9, 'draw'],
    [15, 95, -80, 'enemy'],
  ];
  for (const [playerHp, enemyHp, diff, winner] of cases) {
    const r = runWithHp(playerHp, enemyHp);
    assert.equal(r.termination.source, 'cutoff');
    assert.equal(r.termination.actualTick, 2);
    assert.ok(Math.abs(r.finalState.hpDecision.diffRaw - diff) < 1e-9, `diff ${diff}`);
    assert.equal(r.outcome.winner, winner, `winner at diff ${diff}`);
    assert.equal(r.outcome.endReason, 'hp-threshold');
    assert.equal(r.finalState.hpDecision.usedByEvaluator, true);
    assert.equal(r.outcome.conflict, false);
  }
});

test('D2.2 ordinary HP cutoff result does not trigger both-armies-wiped', () => {
  const r = runMatch({ ...archerScenario(), playerFile: noop, enemyFile: noop, onTick() {} });
  // No setup is applied: both archers remain far apart, alive, and out of range.
  assert.equal(r.termination.source, 'cutoff');
  assert.equal(r.termination.actualTick, 100);
  assert.equal(r.outcome.endReason, 'hp-threshold');
  assert.notEqual(r.outcome.endReason, 'both-armies-wiped');
  assert.equal(r.finalState.hpDecision.usedByEvaluator, true);
  assert.deepEqual(r.outcome.specialCases, []);
});
