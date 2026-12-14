// RERUN-01: per-match raw evidence for the Apex 4.0.0 60-match retest.
//
// This is a rerun. The earlier 60-match run used the unmodified
// `agent-kit/tools/evaluate.mjs` command and its terminal summary was observed
// in the review session, but per-match stdout was not persisted to a file.
// This wrapper reproduces the same command's loop and match order using the
// official, unmodified harness, captures per-match fields, and writes them to
// JSONL. It does not modify the repository and it does not fix the known
// frame-harness timing issue: this is deliberately a legacy-harness rerun.
//
// Usage: node run_apex60_raw.mjs
// Output directory: ../runs/RERUN-01-apex60/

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
const OUT = path.join(REVIEW_ROOT, 'evidence', 'runs', 'RERUN-01-apex60');
fs.mkdirSync(OUT, { recursive: true });

const harness = await import(pathToFileURL(path.join(KIT, 'sim', 'harness.mjs')).href);
const { injectStrategy, runMatch, game, ROSTER, FORMATIONS } = harness;

const RUN_ID = 'RERUN-01-apex60';
const SECONDS = 60;
const SEEDS = [991230, 991231, 991232, 991233, 991234];
const CANDIDATE_REL = 'agent-kit/strategies/chatgpt-apex-4.0.0.mjs';
// Same opponent order and keys as agent-kit/tools/evaluate.mjs.
const OPPONENTS = [
  ['minimax-2.0.0', 'agent-kit/strategies/minimax-v2-agent-2.0.0.mjs'],
  ['muse-0.7.1', 'agent-kit/strategies/muse-v2-agent-0.7.1.mjs'],
  ['deepseek-warlord-1.1.0', 'agent-kit/strategies/deepseek-warlord-1.1.0.mjs'],
  ['gemini-2.7.0', 'agent-kit/strategies/gemini-v2-agent-2.7.0.mjs'],
  ['muse-0.7.0', 'agent-kit/strategies/muse-v2-agent-0.7.0.mjs'],
  ['adaptive-v2', 'agent-kit/strategies/adaptive-v2.mjs'],
];

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
function identity(rel) {
  const abs = path.join(REPO, rel);
  const bytes = fs.readFileSync(abs);
  const text = bytes.toString('utf8');
  return {
    path: abs,
    relative_path: rel,
    sha256_worktree_bytes: sha256Buffer(bytes),
    sha256_canonical_lf: sha256Buffer(Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8')),
  };
}
function git(args) {
  return execFileSync('git', ['-C', REPO, ...args], { encoding: 'utf8' }).trim();
}
const startedAt = new Date().toISOString();

// Preserve the exact source of both Apex copies as part of file identity.
const candidate = identity(CANDIDATE_REL);
const candidateMirror = identity('strategies/chatgpt/chatgpt-apex-4.0.0.mjs');
const opponents = OPPONENTS.map(([key, rel]) => ({ key, ...identity(rel) }));

const metadata = {
  run_id: RUN_ID,
  purpose: 'Per-match raw evidence for the Apex 4.0.0 60-match retest; rerun because earlier stdout was not persisted.',
  status: 'RERUN_LEGACY_FRAME_HARNESS',
  note: 'Official harness behavior is unchanged. It still stops on elapsed-driven frame stepping; tick counts can be 1807/1808 and are recorded, not repaired.',
  command: 'node evidence/scripts/run_apex60_raw.mjs',
  working_directory: process.cwd(),
  started_at_utc: startedAt,
  node_version: process.version,
  platform: process.platform,
  arch: process.arch,
  os_release: os.release(),
  os_version: os.version(),
  cpu_model: os.cpus()[0]?.model || null,
  git_head: git(['rev-parse', 'HEAD']),
  git_status_short: git(['status', '--short']),
  engine: {
    harness: identity('agent-kit/sim/harness.mjs'),
    loader: identity('agent-kit/sim/loader.mjs'),
    game: identity('agent-kit/sim/game.js'),
    evaluate_cli: identity('agent-kit/tools/evaluate.mjs'),
  },
  strategy_identity: {
    candidate,
    candidate_mirror_in_strategies_tree: candidateMirror,
    opponents,
  },
  match_config: {
    seeds: SEEDS,
    profiles: ['player', 'enemy'],
    seconds_limit: SECONDS,
    roster: ROSTER,
    formations: FORMATIONS,
    mirrored: true,
    legacy_original_command: 'cd agent-kit && node tools/evaluate.mjs strategies/chatgpt-apex-4.0.0.mjs 5 991230 60',
    candidate_file_relative_to_kit_cwd: 'strategies/chatgpt-apex-4.0.0.mjs',
    opponent_files_relative_to_kit_cwd: OPPONENTS.map(([, rel]) => 'strategies/' + rel.split('/').slice(2).join('/')),
  },
};
fs.writeFileSync(path.join(OUT, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');

injectStrategy('candidate', path.join(REPO, CANDIDATE_REL));
for (const { key } of opponents) {
  injectStrategy(key, path.join(REPO, OPPONENTS.find(([k]) => k === key)[1]));
}

const matches = [];
let matchSeq = 0;
for (const { key: oppKey } of opponents) {
  for (const seed of SEEDS) {
    for (const candidateSide of ['player', 'enemy']) {
      const playerKey = candidateSide === 'player' ? 'candidate' : oppKey;
      const enemyKey = candidateSide === 'enemy' ? 'candidate' : oppKey;
      const result = runMatch({ playerKey, enemyKey, seed, maxTime: SECONDS });
      const actualTick = game.tick;
      const actualElapsed = game.elapsed;
      const candidateResult = result.winner === 'draw'
        ? 'draw'
        : (result.winner === candidateSide ? 'win' : 'loss');
      const opponentSide = candidateSide === 'player' ? 'enemy' : 'player';
      matches.push({
        run_id: RUN_ID,
        match_seq: ++matchSeq,
        opponent_key: oppKey,
        seed,
        candidate_side: candidateSide,
        player_key: playerKey,
        enemy_key: enemyKey,
        winner_abs: result.winner,
        candidate_result: candidateResult,
        end_reason: result.endReason,
        harness_duration_rounded_s: result.duration,
        actual_tick: actualTick,
        actual_elapsed_s: Number(actualElapsed.toFixed(6)),
        simulation_accumulator_after_match: game.simulationAccumulator,
        phase_after_loop: game.phase,
        result_shown_after_loop: game.resultShown,
        roster: ROSTER,
        formations: FORMATIONS,
        survivors: result.survivors,
        non_commander_hp: result.hpSum,
        candidate_hp: result.hpSum[candidateSide],
        opponent_hp: result.hpSum[opponentSide],
        candidate_hp_diff: result.hpSum[candidateSide] - result.hpSum[opponentSide],
        commander: result.commander,
        combat_stats: result.combatStats,
        runtime_by_side: result.runtime,
        candidate_runtime: result.runtime[candidateSide],
        opponent_runtime: result.runtime[opponentSide],
      });
      if (matchSeq % 10 === 0) {
        console.log(`[${RUN_ID}] ${matchSeq}/60 completed`);
      }
    }
  }
}

fs.writeFileSync(path.join(OUT, 'matches.jsonl'), matches.map(m => JSON.stringify(m)).join('\n') + '\n');
const summary = [];
for (const { key } of opponents) {
  const rows = matches.filter(m => m.opponent_key === key);
  const w = rows.filter(m => m.candidate_result === 'win').length;
  const d = rows.filter(m => m.candidate_result === 'draw').length;
  const l = rows.filter(m => m.candidate_result === 'loss').length;
  summary.push({
    opponent_key: key,
    n: rows.length, wins: w, draws: d, losses: l,
    score_rate: (w + 0.5 * d) / rows.length,
    avg_hp_diff: rows.reduce((s, m) => s + m.candidate_hp_diff, 0) / rows.length,
    ticks: [...new Set(rows.map(m => m.actual_tick))].sort((a, b) => a - b),
    rejected_batches_candidate: rows.reduce((s, m) => s + (m.candidate_runtime?.rejectedBatches || 0), 0),
    rejected_batches_opponent: rows.reduce((s, m) => s + (m.opponent_runtime?.rejectedBatches || 0), 0),
    errors_candidate: rows.reduce((s, m) => s + (m.candidate_runtime?.errors || 0), 0),
    errors_opponent: rows.reduce((s, m) => s + (m.opponent_runtime?.errors || 0), 0),
  });
}
const totalW = summary.reduce((s, x) => s + x.wins, 0);
const totalD = summary.reduce((s, x) => s + x.draws, 0);
const totalL = summary.reduce((s, x) => s + x.losses, 0);
metadata.finished_at_utc = new Date().toISOString();
metadata.total_matches = matches.length;
metadata.total_wins = totalW;
metadata.total_draws = totalD;
metadata.total_losses = totalL;
metadata.total_score_rate = (totalW + 0.5 * totalD) / matches.length;
metadata.tick_histogram = matches.reduce((map, m) => {
  map[m.actual_tick] = (map[m.actual_tick] || 0) + 1;
  return map;
}, {});
fs.writeFileSync(path.join(OUT, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ run_id: RUN_ID, total_wins: totalW, total_draws: totalD, total_losses: totalL, total_score_rate: metadata.total_score_rate, opponents: summary }, null, 2) + '\n');
console.log(JSON.stringify({ run_id: RUN_ID, total_wins: totalW, total_draws: totalD, total_losses: totalL, total_score_rate: metadata.total_score_rate, tick_histogram: metadata.tick_histogram }, null, 2));
for (const s of summary) console.log(`${s.opponent_key}: ${s.wins}-${s.draws}-${s.losses}/${s.n} score=${s.score_rate.toFixed(3)} avgHpDiff=${s.avg_hp_diff.toFixed(0)} ticks=${s.ticks.join('/')}`);
