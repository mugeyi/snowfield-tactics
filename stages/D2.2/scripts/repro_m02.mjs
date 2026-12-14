// Controlled, repeatable M-02 reproduction on the real tick-exact evaluator.
// Two last archers (one per side) are placed 40 m apart with 1 HP each and
// ready shots. Their arrows are both fired on the same real simulation tick and
// both land on a later real tick. No terminal state or result field is edited.
//
// Usage: node stages/D2.2/scripts/repro_m02.mjs <result-out.json> <observations-out.json> [mirrored-out.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const ev = await import(pathToFileURL(path.join(REPO, 'agent-kit/sim/evaluator.mjs')).href);
const noop = path.join(REPO, 'agent-kit/test/fixtures/noop-strategy.mjs');
const moduleState = path.join(REPO, 'agent-kit/test/fixtures/module-state-strategy.mjs');
const DT = 1 / 30;
const [resultOut, obsOut, mirrorOut] = process.argv.slice(2);
if (!resultOut || !obsOut) throw new Error('usage: repro_m02.mjs <result-out.json> <observations-out.json> [mirrored-out.json]');

function prepareArcherDuel(game) {
  for (const unit of game.units) {
    if (unit.type !== 'archer') continue;
    unit.hp = 1;
    unit.pos.x = 0;
    unit.pos.z = unit.side === 'player' ? 20 : -20;
    if (unit.formationTarget) { unit.formationTarget.x = 0; unit.formationTarget.z = unit.pos.z; }
    if (unit.home) { unit.home.x = 0; unit.home.z = unit.pos.z; }
    unit.attackTimer = 0;
    unit.targetTimer = 0;
  }
}
function now(game) {
  const archers = game.units.filter((u) => u.type === 'archer');
  return {
    tick: game.tick,
    elapsed: game.elapsed,
    phase: game.phase,
    survivors: {
      player: game.units.filter((u) => u.side === 'player' && !u.dead && u.type !== 'commander').length,
      enemy: game.units.filter((u) => u.side === 'enemy' && !u.dead && u.type !== 'commander').length,
    },
    commanderAlive: { player: !game.commanders.player.dead, enemy: !game.commanders.enemy.dead },
    archers: archers.map((u) => ({ side: u.side, dead: u.dead, hp: u.hp, attackTimer: u.attackTimer, target: u.target && u.target.id, ammo: u.ammo })),
    projectiles: game.projectiles.length,
    shots: { player: game.combatStats.player.shots, enemy: game.combatStats.enemy.shots },
    hits: { player: game.combatStats.player.hits, enemy: game.combatStats.enemy.hits },
    engineResult: game.engineResult ? JSON.parse(JSON.stringify(game.engineResult)) : null,
  };
}
function scenarioOptions(observations = [], extra = {}) {
  return {
    seed: 12345,
    mode: 'cutoff',
    maxTicks: 100,
    roster: { archer: 1 },
    formations: { archer: 'line' },
    enemyFormations: { archer: 'line' },
    onTick({ tick, game }) {
      if (tick === 1) {
        prepareArcherDuel(game);
        observations.push({ kind: 'setup-applied-after-tick-1', ...now(game) });
      }
      if (tick >= 23 || game.phase !== 'battle') observations.push({ kind: 'after-simulation-tick', ...now(game) });
    },
    ...extra,
  };
}

const observations = [];
const result = ev.runMatch({
  playerFile: noop, enemyFile: noop,
  ...scenarioOptions(observations),
});
fs.mkdirSync(path.dirname(resultOut), { recursive: true });
fs.writeFileSync(resultOut, JSON.stringify(result, null, 2) + '\n');
fs.writeFileSync(obsOut, JSON.stringify({
  description: 'D2.2 M-02 controlled simultaneous-arrow duel observations. Archers are set to HP 1 and placed 40m apart after tick 1; both shoot on tick 2 and both real arrows land in the same later tick. No state is edited after an end result exists.',
  setup: { roster: { player: { archer: 1 }, enemy: { archer: 1 } }, seed: 12345, mode: 'cutoff', maxTicks: 100 },
  rules: result.rules, evaluator: result.evaluator,
  summary: { termination: result.termination, engineResult: result.engineResult, evaluatorResult: result.evaluatorResult, outcome: result.outcome, survivors: result.finalState.survivors, commanders: result.finalState.commanders, hpRaw: result.finalState.hpRaw, hpDecision: result.finalState.hpDecision },
  observations,
}, null, 2) + '\n');

let mirrored = null;
if (mirrorOut) {
  mirrored = ev.runMirrored({
    candidateFile: noop, opponentFile: moduleState, seeds: [12345],
    ...scenarioOptions([]),
  });
  fs.writeFileSync(mirrorOut, JSON.stringify(mirrored, null, 2) + '\n');
}
console.log(JSON.stringify({
  rules: result.rules, evaluator: result.evaluator,
  termination: result.termination, engineResult: result.engineResult,
  evaluatorResult: result.evaluatorResult, outcome: result.outcome,
  survivors: result.finalState.survivors, commandersAlive: [result.finalState.commanders.player.dead, result.finalState.commanders.enemy.dead].map((d) => !d),
  hpDecision: result.finalState.hpDecision,
  mirrored: mirrored && mirrored.entries.map((e) => ({ candidateSide: e.candidateSide, termination: e.result.termination, engineResult: e.result.engineResult, evaluatorResult: e.result.evaluatorResult, outcome: e.result.outcome })),
  observationsTicks: observations.map((o) => o.tick),
}, null, 2));
