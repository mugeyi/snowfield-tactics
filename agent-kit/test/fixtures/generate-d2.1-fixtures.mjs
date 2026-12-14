// Generates the D2.1 rules golden fixtures. The pre-D2.1 fixtures remain in
// this directory as *.pre-d2.1.json and are deliberately not overwritten.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMatch, EVALUATOR_ID, EVALUATOR_VERSION, RULES_VERSION, ENGINE_VERSION, RULES_BASELINE_TAG, RULES_BASELINE_COMMIT } from '../../sim/evaluator.mjs';
import { captureState } from '../helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = path.resolve(HERE, '..', '..');
const ROSTER = { spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5 };
const FORMATIONS = { spear: 'line', sword: 'line', archer: 'line', lancer: 'wedge', horsearcher: 'loose' };
const apex = path.join(KIT_ROOT, 'strategies', 'chatgpt-apex-4.0.0.mjs');
const minimax = path.join(KIT_ROOT, 'strategies', 'minimax-v2-agent-2.0.0.mjs');
const muse070 = path.join(KIT_ROOT, 'strategies', 'muse-v2-agent-0.7.0.mjs');
const relStrategy = (name) => `agent-kit/strategies/${name}`;
function collect(label, playerFile, enemyFile, seed, maxTicks, checkpoints) {
  const wanted = new Set(checkpoints);
  const samples = [];
  let lastGame = null;
  const result = runMatch({
    playerFile, enemyFile, seed, mode: 'cutoff', maxTicks,
    roster: ROSTER, formations: FORMATIONS,
    onTick: ({ tick, game }) => {
      lastGame = game;
      if (wanted.has(tick)) samples.push(captureState(game));
    },
  });
  return { label, result, samples, lastGame, checkpoints, maxTicks };
}
function traceFrom(run) {
  const { result, samples, lastGame, checkpoints, maxTicks, label } = run;
  return {
    id: label,
    seed: result.config.seed,
    playerFile: result.config.strategies.player.path,
    enemyFile: result.config.strategies.enemy.path,
    maxTicks, checkpoints,
    executedTicks: result.termination.actualTick,
    endedEarly: result.termination.source === 'engine',
    finalTick: result.termination.actualTick,
    phase: lastGame.phase,
    finalStateSummary: {
      survivors: result.finalState.survivors,
      hpRaw: result.finalState.hpRaw,
      commanderDead: { player: result.finalState.commanders.player.dead, enemy: result.finalState.commanders.enemy.dead },
    },
    samples,
  };
}
const a120 = collect('seed991200-apex-player-minimax-enemy', apex, minimax, 991200, 3600, [1, 600, 1200, 1800, 2316, 3600]);
const b60 = collect('seed357108-muse070-player-apex-enemy', muse070, apex, 357108, 1800, [1, 600, 1200, 1800]);
const a60 = collect('d2.1-reference-a60', apex, minimax, 991200, 1800, [1, 600, 1200, 1800]);
const baseline = {
  provenance: {
    description: 'D2.1 rules golden fixed-tick state traces for the tick-exact evaluator. Intentionally replaces the active matcher from the pre-D2.1 fixture; old fixtures are preserved as *.pre-d2.1.json.',
    rulesVersion: RULES_VERSION,
    engineVersion: ENGINE_VERSION,
    evaluatorId: EVALUATOR_ID,
    evaluatorVersion: EVALUATOR_VERSION,
    baselineTag: RULES_BASELINE_TAG,
    baselineCommit: RULES_BASELINE_COMMIT,
    generatedAtUtc: new Date().toISOString(),
    note: 'Test data only, not an official match record. Captured with the current (D2.1 fixed) tick-exact evaluator; the only rule change vs pre-D2.1 is M-01 lancer chargeCooldown.',
  },
  roster: ROSTER,
  formations: FORMATIONS,
  traces: [traceFrom(a120), traceFrom(b60)],
};
fs.writeFileSync(path.join(HERE, 'baseline-traces.json'), JSON.stringify(baseline));
const reference = {
  provenance: baseline.provenance,
  cases: [a60, a120, b60].map(({ label, result }) => ({
    label, terminationSource: result.termination.source, actualTick: result.termination.actualTick,
    winner: result.outcome.winner, endReason: result.outcome.endReason,
    hpDisplay: result.finalState.hpDisplay, survivors: result.finalState.survivors,
    decisions: { player: result.runtime.player.decisions, enemy: result.runtime.enemy.decisions },
    resultDigest: result.resultDigest.value,
  })),
};
fs.writeFileSync(path.join(HERE, 'd2.1-rule-reference.json'), JSON.stringify(reference, null, 2) + '\n');
console.log(JSON.stringify({ baseline: [traceFrom(a120).id, traceFrom(b60).id], reference: reference.cases }, null, 2));
