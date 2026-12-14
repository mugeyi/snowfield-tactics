// RERUN-02: same-seed repeated-match timing diagnostic.
//
// This is a rerun with the unmodified legacy frame harness, executed because
// the earlier run's stdout was not persisted to a file. It keeps the prior
// order: load the two strategies once, then run the same match eight times in
// one Node process, without loading a fresh game or process between matches.
// The seed/opponent/side configuration is the one reported in the review:
// Apex 4.0.0 (as enemy) vs Muse 0.7.0 (as player), seed 357108, 60 s cap.
//
// Historical, separate case (not reproduced here): the Apex 3.2.0 baseline
// report records +81 / +59 for the same seed/opponent on candidate-enemy edge.
// That is report-level evidence for a different candidate file version.
//
// Usage: node timing_diagnostic.mjs

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REVIEW_ROOT = path.resolve(HERE, '..', '..');
const REPO = path.join(REVIEW_ROOT, 'repo');
const KIT = path.join(REPO, 'agent-kit');
const OUT = path.join(REVIEW_ROOT, 'evidence', 'runs', 'RERUN-02-timing');
fs.mkdirSync(OUT, { recursive: true });
const RUN_ID = 'RERUN-02-timing';
const { injectStrategy, runMatch, game, ROSTER, FORMATIONS } = await import(
  pathToFileURL(path.join(KIT, 'sim', 'harness.mjs')).href
);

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

const apex = identity('agent-kit/strategies/chatgpt-apex-4.0.0.mjs');
const muse = identity('agent-kit/strategies/muse-v2-agent-0.7.0.mjs');
const metadata = {
  run_id: RUN_ID,
  purpose: 'Persist per-iteration tick, elapsed time, and HP results for the same-seed frame-harness timing diagnostic.',
  status: 'RERUN_LEGACY_FRAME_HARNESS',
  command: 'node evidence/scripts/timing_diagnostic.mjs',
  working_directory: process.cwd(),
  started_at_utc: new Date().toISOString(),
  node_version: process.version, platform: process.platform, arch: process.arch,
  os_release: os.release(), os_version: os.version(),
  git_head: git(['rev-parse', 'HEAD']),
  match_config: {
    player_key: 'muse070', enemy_key: 'apex',
    candidate: 'Apex 4.0.0', candidate_side: 'enemy',
    opponent: 'Muse V2 Agent 0.7.0', seed: 357108, seconds_limit: 60,
    roster: ROSTER, formations: FORMATIONS,
    injections_in_order: ['apex', 'muse070'],
    note: 'Eight sequential runMatch calls in one process; no fresh game/sandbox between iterations.',
  },
  engine: {
    harness: identity('agent-kit/sim/harness.mjs'),
    loader: identity('agent-kit/sim/loader.mjs'),
    game: identity('agent-kit/sim/game.js'),
  },
  strategy_identity: { apex, muse },
  historical_case_not_this_run: {
    source: 'strategies/chatgpt/REPORT-4.0.0.md §复现细节',
    candidate: 'Apex 3.2.0 baseline (report context)',
    seed: 357108, opponent: 'Muse 0.7.0', side: 'candidate enemy edge',
    observed: '+81 versus +59 depending on distribution/order',
    raw_availability: 'No raw per-match data found in the repository',
  },
};
fs.writeFileSync(path.join(OUT, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');

injectStrategy('apex', path.join(REPO, 'agent-kit/strategies/chatgpt-apex-4.0.0.mjs'));
injectStrategy('muse070', path.join(REPO, 'agent-kit/strategies/muse-v2-agent-0.7.0.mjs'));

const iterations = [];
for (let i = 0; i < 8; i++) {
  const result = runMatch({ playerKey: 'muse070', enemyKey: 'apex', seed: 357108, maxTime: 60 });
  iterations.push({
    run_id: RUN_ID,
    iteration: i,
    seed: 357108,
    player_key: 'muse070',
    enemy_key: 'apex',
    candidate_side: 'enemy',
    winner_abs: result.winner,
    winner_candidate_perspective: result.winner === 'draw' ? 'draw' : (result.winner === 'enemy' ? 'Apex win' : 'Muse win'),
    end_reason: result.endReason,
    actual_tick: game.tick,
    actual_elapsed_s: Number(game.elapsed.toFixed(6)),
    simulation_accumulator_after_match: game.simulationAccumulator,
    hp_player: result.hpSum.player,
    hp_enemy: result.hpSum.enemy,
    hp_enemy_minus_player: result.hpSum.enemy - result.hpSum.player,
    survivors: result.survivors,
    commander: result.commander,
    runtime_player: result.runtime.player,
    runtime_enemy: result.runtime.enemy,
  });
}
fs.writeFileSync(path.join(OUT, 'iterations.jsonl'), iterations.map(x => JSON.stringify(x)).join('\n') + '\n');
metadata.finished_at_utc = new Date().toISOString();
metadata.iteration_count = iterations.length;
metadata.tick_histogram = iterations.reduce((m, x) => { m[x.actual_tick] = (m[x.actual_tick] || 0) + 1; return m; }, {});
metadata.hp_diff_histogram = iterations.reduce((m, x) => { const k = String(x.hp_enemy_minus_player); m[k] = (m[k] || 0) + 1; return m; }, {});
fs.writeFileSync(path.join(OUT, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
for (const x of iterations) {
  console.log(`iter ${x.iteration}: tick=${x.actual_tick} elapsed=${x.actual_elapsed_s.toFixed(6)} hp_player=${x.hp_player} hp_enemy=${x.hp_enemy} enemy-minus-player=${x.hp_enemy_minus_player} winner=${x.winner_abs}`);
}
console.log('tick_histogram', JSON.stringify(metadata.tick_histogram));
console.log('hp_diff_histogram', JSON.stringify(metadata.hp_diff_histogram));
