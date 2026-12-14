// RERUN-03: exact-tick 60/120/240 cut-off sweep.
//
// Source of this script: a rerun implementation of the earlier review's
// exact-test.mjs, preserving its match order and its direct one-step
// `updateBattle(1/30)` execution path. The only engine-copy change is one
// export key (`updateBattle:updateBattle`) in the `window.__snowfield` object;
// see game.patch.txt. loader.mjs is byte-identical to the repository copy.
//
// The earlier run's stdout was not persisted to a file. This rerun writes
// structured per-combination raw records and a repeat control. It is not the
// same artifact as the earlier terminal-only run.
//
// Important experimental-design note: for a fixed seed, opponent, and side,
// the 60/120/240 s rows replay the same deterministic prefix. They are cut-off
// views of one trajectory, not independent samples.
//
// Usage: node run_exact_sweep.mjs

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadGame } from './loader.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REVIEW_ROOT = path.resolve(HERE, '..', '..', '..');
const REPO = path.join(REVIEW_ROOT, 'repo');
const OUT = path.join(REVIEW_ROOT, 'evidence', 'runs', 'RERUN-03-exact-tick');
const RUN_ID = 'RERUN-03-exact-tick';
fs.mkdirSync(OUT, { recursive: true });
const { api, game, sandbox } = loadGame();

// Values mirror agent-kit/sim/harness.mjs; kept explicit here for the raw record.
const ROSTER = { spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5 };
const FORMATIONS = { spear: 'line', sword: 'line', archer: 'line', lancer: 'wedge', horsearcher: 'loose' };

function sha(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
function identity(rel) {
  const abs = path.join(REPO, rel);
  const bytes = fs.readFileSync(abs);
  return {
    path: abs, relative_path: rel,
    sha256_worktree_bytes: sha(bytes),
    sha256_canonical_lf: sha(Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')),
  };
}
function git(args) { return execFileSync('git', ['-C', REPO, ...args], { encoding: 'utf8' }).trim(); }
function loadSource(file) {
  let src = fs.readFileSync(file, 'utf8');
  if (/^\s*import\s/m.test(src)) throw new Error('import not allowed: ' + file);
  src = src.replace(/export\s+const\s+meta/, 'const meta')
    .replace(/export\s+let\s+meta/, 'let meta')
    .replace(/export\s+function\s+decide/, 'function decide')
    .replace(/export\s+const\s+decide/, 'const decide')
    .replace(/export\s*\{[^}]*\};?/g, '');
  return new Function(src + '\nreturn { meta, decide };')();
}
function inject(key, rel) {
  const mod = loadSource(path.join(REPO, rel));
  sandbox.SnowfieldStrategies.list.push({
    key, file: path.basename(rel), displayName: mod.meta.name || key,
    meta: mod.meta, custom: true, decide: mod.decide,
  });
  return mod;
}

const STRATEGIES = {
  apex: 'agent-kit/strategies/chatgpt-apex-4.0.0.mjs',
  muse071: 'agent-kit/strategies/muse-v2-agent-0.7.1.mjs',
  minimax: 'agent-kit/strategies/minimax-v2-agent-2.0.0.mjs',
};
const mods = {};
for (const [key, rel] of Object.entries(STRATEGIES)) mods[key] = inject(key, rel);

const startedAt = new Date().toISOString();
const metadata = {
  run_id: RUN_ID,
  purpose: 'Per-combination raw CSV/JSONL for the exact-tick 60/120/240 s cut-off sweep.',
  status: 'RERUN_EXACT_TICK_PROTOTYPE',
  engine_lineage: 'repo/agent-kit/sim/game.js + one window.__snowfield export key; repo loader.mjs unchanged',
  modification_summary: {
    game_copy_vs_repo: 'one inserted export key: updateBattle:updateBattle; no game rule, RNG, scheduling, command, or end-check code changed',
    loader_copy_vs_repo: 'byte-identical',
    runner_vs_legacy_harness: 'bypasses stepFrame/animate and the 8x frame accumulator; calls api.updateBattle(1/30) exactly once per tick; sets game.speed=1 after startBattle (unused by updateBattle)',
    first_agent_decision_effect: 'unchanged engine updateAgents code and updateBattle order; first decision remains on the first update tick',
    rng_calls: 'direct updateBattle sequence only; presentation/animate is not called',
    end_checks: 'same updateBattle call path, therefore the same engine checkBattleEnd order; runner then applies its own outcome resolver at the cut-off',
  },
  command: 'node evidence/scripts/exact-tick/run_exact_sweep.mjs',
  working_directory: process.cwd(),
  started_at_utc: startedAt,
  node_version: process.version, platform: process.platform, arch: process.arch,
  os_release: os.release(), os_version: os.version(),
  git_head: git(['rev-parse', 'HEAD']),
  engine: {
    repo_game: identity('agent-kit/sim/game.js'),
    repo_loader: identity('agent-kit/sim/loader.mjs'),
    copy_game: { path: path.join(HERE, 'game.js'), sha256: sha(fs.readFileSync(path.join(HERE, 'game.js'))) },
    copy_loader: { path: path.join(HERE, 'loader.mjs'), sha256: sha(fs.readFileSync(path.join(HERE, 'loader.mjs'))) },
    patch_file: path.join(HERE, 'game.patch.txt'),
  },
  strategies: Object.fromEntries(Object.entries(STRATEGIES).map(([k, rel]) => [k, identity(rel)])),
  strategy_meta: Object.fromEntries(Object.entries(mods).map(([k, m]) => [k, m.meta])),
  match_config: {
    seed: 991200, seconds_cutoffs: [60, 120, 240], candidate_side_order: ['player', 'enemy'],
    opponent_order: ['minimax', 'muse071'],
    roster: ROSTER, formations: FORMATIONS,
    formula: 'cutoff ticks = seconds * 30; stop early if game.phase !== "battle"; otherwise stop exactly at cutoff ticks',
    outcome_resolver: 'legacy harness-style commander/army/HP resolver at the cut-off',
    design_note: 'At exactly 240.000 s the engine checkBattleEnd condition elapsed>240 has not fired (it fires after 240 s); this runner records its own cut-off outcome.',
    independence_note: 'For each (opponent, candidate side), 60/120/240 rows belong to one deterministic trajectory; do not count them as independent samples.',
  },
};
fs.writeFileSync(path.join(OUT, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');

function hpSum(side) {
  return game.units.filter(u => u.side === side && u.type !== 'commander' && !u.dead).reduce((s, u) => s + u.hp, 0);
}
function alive(side) {
  return game.units.filter(u => u.side === side && u.type !== 'commander' && !u.dead).length;
}
function run({ playerKey, enemyKey, seed, seconds, trajectoryId, label }) {
  game.roster = { ...ROSTER };
  game.enemyRoster = { ...ROSTER };
  game.formations = { ...FORMATIONS };
  game.enemyFormations = { ...FORMATIONS };
  game.seed = seed;
  api.setController('player', 'strategy:' + playerKey);
  api.setController('enemy', 'strategy:' + enemyKey);
  api.startBattle();
  const cutoffTicks = Math.round(seconds * 30);
  let executed = 0;
  game.speed = 1;
  for (; executed < cutoffTicks && game.phase === 'battle'; executed++) api.updateBattle(1 / 30);
  const pc = game.commanders.player, ec = game.commanders.enemy;
  let winner;
  if (ec.dead && !pc.dead) winner = 'player';
  else if (pc.dead && !ec.dead) winner = 'enemy';
  else if (pc.dead && ec.dead) winner = 'draw';
  else if (alive('enemy') === 0 && alive('player') > 0) winner = 'player';
  else if (alive('player') === 0 && alive('enemy') > 0) winner = 'enemy';
  else {
    const diff = hpSum('player') - hpSum('enemy');
    winner = Math.abs(diff) < 80 ? 'draw' : (diff > 0 ? 'player' : 'enemy');
  }
  const out = {
    run_id: RUN_ID,
    label,
    trajectory_id: trajectoryId,
    seed,
    opponent: playerKey === 'apex' ? enemyKey : playerKey,
    candidate: 'apex',
    candidate_side: playerKey === 'apex' ? 'player' : 'enemy',
    player_key: playerKey, enemy_key: enemyKey,
    cutoff_seconds: seconds, cutoff_ticks: cutoffTicks,
    winner_abs: winner,
    winner_candidate_perspective: winner === 'draw' ? 'draw' : (winner === (playerKey === 'apex' ? 'player' : 'enemy') ? 'Apex win' : 'Apex loss'),
    phase_after_stop: game.phase,
    ticks_executed: executed,
    elapsed_s_after_stop: Number(game.elapsed.toFixed(6)),
    stopped_by: executed < cutoffTicks ? 'early_engine_end' : 'cutoff_boundary',
    early_engine_end_tick: executed < cutoffTicks ? executed : null,
    hp: { player: Math.round(hpSum('player')), enemy: Math.round(hpSum('enemy')) },
    hp_diff_player_minus_enemy: Math.round(hpSum('player') - hpSum('enemy')),
    commander_dead: { player: pc.dead, enemy: ec.dead },
    alive: { player: alive('player'), enemy: alive('enemy') },
    survivors: { player: alive('player'), enemy: alive('enemy') },
    runtime: {
      player: game.agentRuntime.player ? {
        decisions: game.agentRuntime.player.decisions,
        rejectedBatches: game.agentRuntime.player.rejectedBatches,
        errors: game.agentRuntime.player.errors,
      } : null,
      enemy: game.agentRuntime.enemy ? {
        decisions: game.agentRuntime.enemy.decisions,
        rejectedBatches: game.agentRuntime.enemy.rejectedBatches,
        errors: game.agentRuntime.enemy.errors,
      } : null,
    },
  };
  return out;
}

const controls = [];
for (let i = 0; i < 2; i++) {
  controls.push(run({
    playerKey: 'muse071', enemyKey: 'apex', seed: 357108, seconds: 60,
    trajectoryId: 'repeat-control-357108-muse071-enemy', label: `repeat_control_${i}`,
  }));
}
const rows = [];
for (const opponent of ['minimax', 'muse071']) {
  for (const seconds of [60, 120, 240]) {
    for (const candSide of ['player', 'enemy']) {
      const playerKey = candSide === 'player' ? 'apex' : opponent;
      const enemyKey = candSide === 'enemy' ? 'apex' : opponent;
      rows.push(run({
        playerKey, enemyKey, seed: 991200, seconds,
        trajectoryId: `seed991200-${opponent}-${candSide}`,
        label: `${opponent}-${candSide}-${seconds}s`,
      }));
    }
  }
}
fs.writeFileSync(path.join(OUT, 'combinations.jsonl'), rows.map(x => JSON.stringify(x)).join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'repeat-control.jsonl'), controls.map(x => JSON.stringify(x)).join('\n') + '\n');
metadata.finished_at_utc = new Date().toISOString();
metadata.combination_count = rows.length;
metadata.repeat_control_count = controls.length;
fs.writeFileSync(path.join(OUT, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log('REPEAT CONTROLS');
for (const c of controls) console.log(JSON.stringify({ iteration: c.label, winner: c.winner_abs, ticks: c.ticks_executed, hp: c.hp, hpDiff: c.hp_diff_player_minus_enemy, phase: c.phase_after_stop }));
console.log('COMBINATIONS');
for (const r of rows) {
  console.log(JSON.stringify({
    opponent: r.opponent, cutoff_s: r.cutoff_seconds, candidate_side: r.candidate_side,
    winner: r.winner_abs, candidate_result: r.winner_candidate_perspective,
    ticks: r.ticks_executed, elapsed: r.elapsed_s_after_stop, hp: r.hp,
    hpDiffPlayerMinusEnemy: r.hp_diff_player_minus_enemy, phase: r.phase_after_stop,
    stopped_by: r.stopped_by, early_engine_end_tick: r.early_engine_end_tick,
    commander_dead: r.commander_dead, alive: r.alive, runtime: r.runtime,
  }));
}
