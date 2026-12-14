// Final integrity check after all C matches and analysis. Read-only with
// respect to repo/ and the locked experiment manifest.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const REVIEW = path.resolve(STAGE, '..');
const REPO = path.join(REVIEW, 'repo');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const bytesHash = (file) => sha256(fs.readFileSync(file));
const textHash = (file) => sha256(Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'utf8'));
const git = (args) => execFileSync('git', ['-C', REPO, ...args], { maxBuffer: 20_000_000 }).toString('utf8').trim();
const manifestPath = path.join(STAGE, 'manifest', 'experiment-manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const manifestSha = bytesHash(manifestPath);
const lines = fs.readFileSync(path.join(STAGE, 'manifest', 'experiment-manifest.sha256'), 'utf8').trim().split(/\s+/);
const checks = [];
function check(name, pass, detail) { checks.push({ name, pass: !!pass, detail: detail === undefined ? null : detail }); }
check('experiment manifest SHA matches lock', manifestSha === lines[0], { actual: manifestSha, locked: lines[0] });
check('preflight file SHA matches manifest', bytesHash(path.join(STAGE, manifest.preflight.file)) === manifest.preflight.sha256);
const gitNow = {
  branch: git(['branch', '--show-current']), head: git(['rev-parse', 'HEAD']), main: git(['rev-parse', 'main']),
  statusPorcelain: git(['status', '--porcelain']), worktrees: git(['worktree', 'list']),
  tagsAtHead: git(['tag', '--points-at', 'HEAD']),
};
check('branch still frozen', gitNow.branch === manifest.frozenInputs.branch);
check('HEAD still frozen', gitNow.head === manifest.frozenInputs.head);
check('main still baseline', gitNow.main === manifest.frozenInputs.main);
check('working tree still clean', gitNow.statusPorcelain === '');
check('no extra worktrees', gitNow.worktrees.split('\n').length === 1);
check('no tags at HEAD', gitNow.tagsAtHead === '');
const fileChecks = [];
const frozenFiles = [
  ['evaluator', manifest.frozenInputs.evaluator.path, manifest.frozenInputs.evaluator.sha256CanonicalLf],
  ['engine', manifest.frozenInputs.rules.engine.path, manifest.frozenInputs.rules.engine.sha256CanonicalLf],
  ['loader', manifest.frozenInputs.rules.loader.path, manifest.frozenInputs.rules.loader.sha256CanonicalLf],
  ['harness', manifest.frozenInputs.rules.harness.path, manifest.frozenInputs.rules.harness.sha256CanonicalLf],
  ['Apex 4.0.0', manifest.frozenInputs.strategies.apex.path, manifest.frozenInputs.strategies.apex.sha256CanonicalLf],
  ['MiniMax 2.0.0', manifest.frozenInputs.strategies.minimax.path, manifest.frozenInputs.strategies.minimax.sha256CanonicalLf],
  ['Muse 0.7.1', manifest.frozenInputs.strategies.muse071.path, manifest.frozenInputs.strategies.muse071.sha256CanonicalLf],
];
for (const [label, rel, expected] of frozenFiles) {
  const actual = textHash(path.join(REPO, rel));
  fileChecks.push({ label, path: rel, expectedCanonicalLf: expected, actualCanonicalLf: actual, pass: actual === expected });
  check('frozen hash unchanged: ' + label, actual === expected);
}
// Re-verify result/analysis invariants.
const validation = JSON.parse(fs.readFileSync(path.join(STAGE, 'analysis', 'validation.json'), 'utf8'));
check('80 raw result lines', validation.rawResultLines === 80);
check('all 80 eligible', validation.excludedMatches === 0);
check('zero rejected batches', validation.rejectedBatchesTotal === 0);
check('zero runtime errors', validation.runtimeErrorsTotal === 0);
check('no engine/evaluator conflicts', validation.conflicts.length === 0);
check('no timeline HP increases', validation.timelineIncreases.length === 0);
check('20 C1/C2 tick-1800 paired states consistent', validation.c2ContinuedPairs === 20);
check('analysis validation has no problems', validation.valid === true && validation.problems.length === 0);
const combined = fs.readFileSync(path.join(STAGE, 'results', 'all-80.jsonl'), 'utf8').trim().split(/\r?\n/);
check('combined all-80 file has 80 lines', combined.length === 80, combined.length);
const linesByBlock = {};
for (const b of ['C1', 'C2', 'C3']) linesByBlock[b] = fs.readFileSync(path.join(STAGE, 'results', `${b}.jsonl`), 'utf8').trim().split(/\r?\n/).length;
check('block result line counts 40/20/20', linesByBlock.C1 === 40 && linesByBlock.C2 === 20 && linesByBlock.C3 === 20, linesByBlock);

// Build a hash inventory of every C-stage file except this output file and the
// later top-level C MANIFEST.sha256. The C report (at review root) is included
// when present.
const exclude = new Set([
  path.join(STAGE, 'analysis', 'final-integrity.json').toLowerCase(),
  path.join(STAGE, 'MANIFEST.sha256').toLowerCase(),
  // Outputs written by this check itself or by the later manifest step; their
  // hashes are captured in c-stage/MANIFEST.sha256 instead.
  path.join(STAGE, 'manifest', 'anomaly-register.json').toLowerCase(),
  path.join(STAGE, 'logs', '08-final-integrity.log').toLowerCase(),
  path.join(STAGE, 'logs', '09-delivery-manifest.log').toLowerCase(),
]);
const artifacts = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full); continue; }
    const normalized = full.toLowerCase();
    if (exclude.has(normalized)) continue;
    artifacts.push({ path: path.relative(REVIEW, full).split(path.sep).join('/'), sha256: bytesHash(full), bytes: fs.statSync(full).size });
  }
}
walk(STAGE);
const reportPath = path.join(REVIEW, 'C阶段_小型可信基线实验报告_20261214.md');
if (fs.existsSync(reportPath)) artifacts.push({ path: path.relative(REVIEW, reportPath).split(path.sep).join('/'), sha256: bytesHash(reportPath), bytes: fs.statSync(reportPath).size });
artifacts.sort((a, b) => a.path.localeCompare(b.path));
const failed = checks.filter((x) => !x.pass);
const integrity = {
  checkedAt: new Date().toISOString(),
  stage: 'C completed; stopped before D',
  git: gitNow,
  manifest: { path: 'manifest/experiment-manifest.json', sha256: manifestSha, locked: lines[0] },
  frozenFileChecks: fileChecks,
  resultCounts: linesByBlock,
  checks, failedChecks: failed,
  valid: failed.length === 0,
  artifacts,
};
fs.writeFileSync(path.join(STAGE, 'analysis', 'final-integrity.json'), JSON.stringify(integrity, null, 2) + '\n');

const anomaly = {
  registeredAt: new Date().toISOString(),
  scope: 'C1/C2/C3 formal 80-match run',
  measurementAnomalies: [],
  rawVerdictConflicts: validation.conflicts,
  checks: {
    expectedResults: 80,
    actualResults: validation.rawResultLines,
    eligibleSentinelStats: validation.excludedMatches === 0,
    excludedMatches: validation.excludedMatches,
    rejectedBatchesTotal: validation.rejectedBatchesTotal,
    runtimeErrorsTotal: validation.runtimeErrorsTotal,
    terminationSources: { C1: 'cutoff x40', C2: 'engine x20', C3: 'cutoff x20' },
    safetyLimitMatches: 0,
    C1C2Tick1800PairedStatesConsistent: validation.c2ContinuedPairs,
    timelineHPIncreases: validation.timelineIncreases,
    frozenFileIdentityFailuresAtFinalCheck: failed.map((x) => x.name),
  },
  legitimateNotableOutcomes: [
    'C3 has one draw: C3-minimax-2.0.0-992100-player (raw HP 470.9727 vs 542.7506, difference -71.778; 80 HP rule).',
    'C2 has three engine time-rule endings at tick 7201 (240.033 s), all reached naturally before safetyTicks=9000.',
    'C2 has three cases with a long post-damage tail (146-149 s) detected by the 1-second read-only timeline; this is an observation to research, not an evaluator failure.',
  ],
  toolingCorrectionNote: 'The first analysis-script version referenced a non-existent derived flag in an internal consistency check and printed 20 false positive "internal continued flag error" messages. The check was corrected before final analysis; raw results, manifest, and preflight were not modified. Final validation is clean.',
  nonAnomalies: [
    'C2 native time endings are normal engine endings; they were not substituted by a 7200-tick external cutoff.',
    'C3 one draw and the opponent-specific small-roster shifts are legitimate results and were retained.',
    'No B-stage tests were rerun for this C-stage packaging.',
  ],
};
fs.writeFileSync(path.join(STAGE, 'manifest', 'anomaly-register.json'), JSON.stringify(anomaly, null, 2) + '\n');
console.log(JSON.stringify({ valid: integrity.valid, failedChecks: failed, resultCounts: linesByBlock, artifacts: artifacts.length, anomalyRegister: 'manifest/anomaly-register.json' }, null, 2));
if (failed.length) process.exit(1);
