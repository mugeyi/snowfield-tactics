// D1 read-only diagnostic manifest. These four reruns are NOT new experiment
// samples: they must reproduce the original C2 resultDigest and only add
// read-only state traces around the known tail.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const D1 = path.resolve(HERE, '..');
const REVIEW = path.resolve(D1, '..');
const REPO = path.join(REVIEW, 'repo');
const C = path.join(REVIEW, 'c-stage');
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const git = (args) => execFileSync('git', ['-C', REPO, ...args]).toString('utf8').trim();
const cmanifest = JSON.parse(fs.readFileSync(path.join(C, 'manifest', 'experiment-manifest.json'), 'utf8'));
const orig = new Map();
for (const block of ['C1', 'C2', 'C3']) {
  for (const line of fs.readFileSync(path.join(C, 'results', `${block}.jsonl`), 'utf8').trim().split(/\r?\n/)) {
    const r = JSON.parse(line); orig.set(r.meta.run.caseId, r);
  }
}
const selected = [
  ['C2-minimax-2.0.0-992101-enemy', 'tail'],
  ['C2-minimax-2.0.0-992103-player', 'tail'],
  ['C2-muse-0.7.1-992103-player', 'tail'],
  ['C2-minimax-2.0.0-992100-player', 'control-normal-army-wipe'],
];
const cases = selected.map(([originalCaseId, role], i) => {
  const c = cmanifest.cases.find((x) => x.caseId === originalCaseId);
  const r = orig.get(originalCaseId);
  if (!c || !r) throw new Error('missing original case ' + originalCaseId);
  if (r.termination.source !== 'engine' || r.terminal !== undefined) throw new Error('unexpected original source');
  return {
    diagnosticId: `D1-diag-${String(i + 1).padStart(3, '0')}`,
    originalCaseId, role,
    seed: c.seed, opponentKey: c.opponentKey, candidateSide: c.candidateSide,
    mode: c.mode, safetyTicks: c.safetyTicks, roster: c.roster, enemyRoster: c.enemyRoster,
    formations: c.formations, enemyFormations: c.enemyFormations,
    playerFile: c.playerFile, enemyFile: c.enemyFile,
    originalResultDigest: r.resultDigest.value,
    originalActualTick: r.termination.actualTick,
    originalOutcome: r.outcome.winner,
    originalEndReason: r.outcome.endReason,
  };
});
const manifest = {
  manifestVersion: 'snowfield-d1-diagnostic-manifest/1',
  experimentId: 'D1-endgame-cause-20261215',
  createdAt: new Date().toISOString(),
  purpose: 'Read-only D1 causal diagnosis of the three C2 long no-effective-damage tails plus one normal army-wipe control. Diagnostic reruns are not new baseline samples.',
  branch: git(['branch', '--show-current']),
  baselineHead: git(['rev-parse', 'HEAD']),
  baselineMain: git(['rev-parse', 'main']),
  statusPorcelain: git(['status', '--porcelain']),
  sourceC: {
    resultsDir: 'c-stage/results', manifest: 'c-stage/manifest/experiment-manifest.json',
    manifestSha256: sha(path.join(C, 'manifest', 'experiment-manifest.json')),
    c2ResultsSha256: sha(path.join(C, 'results', 'C2.jsonl')),
    c2TimelineSha256: sha(path.join(C, 'diagnostics', 'C2-timeline.jsonl')),
  },
  caseSelection: 'Three C2 cases whose C2 timeline had a long no-effective-damage tail; control = first C2 normal full-wipe case (seed 992100, MiniMax, Apex player, ends tick 2363 by enemy-army-wiped).',
  probe: {
    kind: 'read-only onTick state observation',
    writesGame: false,
    periodicSnapshots: 'every 30 ticks from tick 1500 onward plus final; also on every tick from 1500 onward with an observed HP decrease',
    perTick: 'HP change events for exact last-effective-damage tick, and new order versions (command history)',
    capturedFields: ['unit hp/ammo/position/facing/velocity/speed', 'current effective unit order and commander order', 'current target and distance', 'pending attack/attack timers/stagger', 'formationTarget/home and formation', 'side HP totals/survivors/commanders', 'combatStats', 'projectiles summary', 'agent runtime counters', 'nextOrderVersion'],
  },
  validation: 'Diagnostic resultDigest must equal originalResultDigest for every case; mismatch aborts D1.',
  cases,
};
const out = path.join(D1, 'diagnostic-manifest.json');
fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
const hash = sha(out);
fs.writeFileSync(path.join(D1, 'diagnostic-manifest.sha256'), `${hash}  diagnostic-manifest.json\n`);
console.log(JSON.stringify({ manifest: 'diagnostic-manifest.json', sha256: hash, branch: manifest.branch, head: manifest.baselineHead, status: manifest.statusPorcelain, cases }, null, 2));
