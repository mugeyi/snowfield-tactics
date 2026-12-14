// Final read-only integrity gate for D1. Does not rerun matches or modify repo/C.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const D = path.resolve(__dirname, '..');
const REVIEW = path.resolve(D, '..');
const REPO = path.join(REVIEW, 'repo');
const C = path.join(REVIEW, 'c-stage');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const failed = [];
const add = (name, ok, detail) => { if (!ok) failed.push({ check: name, detail }); };
const git = (args) => execFileSync('git', ['-C', REPO, ...args]).toString('utf8').trim();

const branch = git(['branch', '--show-current']);
const head = git(['rev-parse', 'HEAD']);
const main = git(['rev-parse', 'main']);
const clean = git(['status', '--porcelain']) === '';
const expected = {
  branch: 'feature/d1-endgame-resolution',
  head: 'a85c1d48f3379adf743638c7644902ec936369b3',
  main: 'bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8',
  cManifest: 'a25cf2a73561ac990d3b238d3641bc6759064990fee8d42babe238ac1dad5721',
  c2Results: '6d07acb6d6992a83b3b4846794f5d183af0422f51a6bfa54373583817c350906',
  experimentManifest: '4e1d473bd15fc3609e4597e60ccd87e78d062f9cc610a3f417b0d545293198f5',
  d1DiagnosticManifest: '6c43a5b679fdc2391567d4e70b70f63e48442eb6b6ddf327af0b037e398d09eb',
};
add('d1 branch', branch === expected.branch, branch);
add('head unchanged from baseline', head === expected.head, head);
add('main unchanged', main === expected.main, main);
add('worktree clean', clean, git(['status', '--porcelain']));

const cManifestPath = path.join(C, 'MANIFEST.sha256');
const cManifestSha = shaFile(cManifestPath);
add('C manifest unchanged (no edits to C deliverables)', cManifestSha === expected.cManifest, cManifestSha);
if (fs.existsSync(cManifestPath)) {
  const cLines = fs.readFileSync(cManifestPath, 'utf8').trim().split(/\r?\n/);
  let cBad = [];
  for (const line of cLines) {
    const m = line.match(/^([0-9a-f]{64})  (.+)$/);
    if (!m) { cBad.push(line); continue; }
    const p = path.join(REVIEW, m[2]);
    if (!fs.existsSync(p) || shaFile(p) !== m[1]) cBad.push(m[2]);
  }
  add('C manifest entries still verify (80-case evidence + C report)', cBad.length === 0, cBad.slice(0, 10));
}
add('C2 results unchanged by D1', shaFile(path.join(C, 'results', 'C2.jsonl')) === expected.c2Results);
add('C experiment manifest unchanged', shaFile(path.join(C, 'manifest', 'experiment-manifest.json')) === expected.experimentManifest);

const diagManifestPath = path.join(D, 'diagnostic-manifest.json');
const diagManifest = readJson(diagManifestPath);
const diagManifestSha = shaFile(diagManifestPath);
add('D1 diagnostic manifest unchanged', diagManifestSha === expected.d1DiagnosticManifest, diagManifestSha);
add('D1 diagnostic manifest lock matches', fs.readFileSync(path.join(D, 'diagnostic-manifest.sha256'), 'utf8').trim().split(/\s+/)[0] === diagManifestSha);
const diagIndex = readJson(path.join(D, 'diagnostic-index.json'));
add('D1 diagnostic index has four cases', diagIndex.cases.length === 4, diagIndex.cases.length);
add('D1 index all digests match', diagIndex.allDigestsMatchOriginal === true);
let diagOK = 0;
const diagSummary = [];
for (const c of diagManifest.cases) {
  const p = path.join(D, 'reruns', `${c.diagnosticId}.result.json`);
  const r = readJson(p);
  const ok = r.resultDigest.value === c.originalResultDigest &&
    r.termination.actualTick === c.originalActualTick && r.outcome.winner === c.originalOutcome &&
    r.outcome.endReason === c.originalEndReason && r.termination.source === 'engine' && r.outcome.conflict === false;
  if (ok) diagOK++; else add(`diagnostic ${c.diagnosticId} digest/outcome validation`, false, { diagnostic: r.resultDigest.value, expected: c.originalResultDigest });
  diagSummary.push({ diagnosticId: c.diagnosticId, originalCaseId: c.originalCaseId, digest: r.resultDigest.value, originalDigest: c.originalResultDigest, match: ok, actualTick: r.termination.actualTick });
}
add('all four D1 diagnostic results match original C2 digest/outcome', diagOK === 4, diagOK);
const findings = readJson(path.join(D, 'analysis', 'd1-findings.json'));
add('findings say no engine defect and all digests match', findings.findings.engineDefectFound === false && findings.diagnosticValidation.allDigestsMatchOriginal === true, findings.diagnosticValidation);

const cfManifest = readJson(path.join(D, 'counterfactual', 'counterfactual-manifest.json'));
const cfIndex = readJson(path.join(D, 'counterfactual', 'counterfactual-index.json'));
const copyPath = path.join(D, 'counterfactual', 'apex-4.0.0-d1-mindry-push.mjs');
add('counterfactual copy matches its manifest hash', shaFile(copyPath) === cfManifest.copySha256, shaFile(copyPath));
add('original Apex 4.0.0 unchanged', shaFile(path.join(REPO, 'agent-kit', 'strategies', 'chatgpt-apex-4.0.0.mjs')) === cfManifest.originalApexSha256);
add('counterfactual index records the final copy hash', cfIndex.copySha256 === cfManifest.copySha256, cfIndex.copySha256);
add('counterfactual index has four cases', cfIndex.results.length === 4, cfIndex.results.length);
let cfTailsOK = 0, cfControlOK = 0;
const cfSummary = [];
for (const cf of cfIndex.results) {
  if (cf.role === 'tail') {
    const orig = findings.cases.find((x) => x.diagnosticId === cf.fromDiagnostic);
    const ok = cf.termination.source === 'engine' && cf.termination.actualTick < orig.actualTick &&
      cf.outcome.winner === orig.outcome.winner && cf.firstAllApexChargeTick !== null &&
      cf.outcome.endReason !== 'hp-threshold' && cf.allApexChargeTicks > 0;
    if (ok) cfTailsOK++;
    else add(`counterfactual tail ${cf.counterfactualId}`, false, { actualTick: cf.termination.actualTick, outcome: cf.outcome, trigger: cf.firstAllApexChargeTick, ticks: cf.allApexChargeTicks });
    cfSummary.push({ counterfactualId: cf.counterfactualId, role: cf.role, originalCaseId: cf.originalCaseId, tick: cf.termination.actualTick, outcome: cf.outcome.winner, endReason: cf.outcome.endReason, firstAllApexChargeTick: cf.firstAllApexChargeTick });
  } else {
    const orig = findings.cases.find((x) => x.diagnosticId === cf.fromDiagnostic);
    const ok = cf.termination.actualTick === orig.actualTick && cf.outcome.winner === orig.outcome.winner &&
      cf.outcome.endReason === orig.outcome.endReason && cf.firstAllApexChargeTick === null && cf.allApexChargeTicks === 0 &&
      cf.comparedToOriginalDiagnostic && cf.comparedToOriginalDiagnostic.nonIdentityFieldsEqual === true;
    if (ok) cfControlOK++;
    else add('counterfactual control invariance', false, cf.comparedToOriginalDiagnostic);
    cfSummary.push({ counterfactualId: cf.counterfactualId, role: cf.role, originalCaseId: cf.originalCaseId, tick: cf.termination.actualTick, outcome: cf.outcome.winner, triggered: cf.firstAllApexChargeTick !== null, nonIdentityFieldsEqual: cf.comparedToOriginalDiagnostic && cf.comparedToOriginalDiagnostic.nonIdentityFieldsEqual });
  }
}
add('three counterfactual tails end by combat with unchanged winner', cfTailsOK === 3, cfTailsOK);
add('counterfactual normal-wipe control is unchanged and never triggered', cfControlOK === 1, cfControlOK);

const reportPath = path.join(REVIEW, 'D1_残局机制诊断与设计决策_20261215.md');
add('D1 report exists', fs.existsSync(reportPath) && fs.statSync(reportPath).size > 1000, fs.existsSync(reportPath) ? fs.statSync(reportPath).size : null);
add('D1 commands log exists', fs.existsSync(path.join(D, 'logs', 'commands.txt')));
const out = {
  checkedAt: new Date().toISOString(),
  valid: failed.length === 0,
  failedChecks: failed,
  branch, head, main, worktreeClean: clean,
  cManifestSha256: cManifestSha, cManifestEntriesVerified: fs.existsSync(cManifestPath) ? fs.readFileSync(cManifestPath, 'utf8').trim().split(/\r?\n/).length : 0,
  c2ResultsSha256: expected.c2Results, d1DiagnosticManifestSha256: diagManifestSha,
  diagnosticDigestsMatched: diagOK, diagnosticSummary: diagSummary,
  counterfactualSummary: cfSummary,
  report: fs.existsSync(reportPath) ? { file: path.relative(REVIEW, reportPath), sha256: shaFile(reportPath) } : null,
};
fs.writeFileSync(path.join(D, 'analysis', 'final-integrity.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({ valid: out.valid, failedChecks: out.failedChecks, branch, head, main, worktreeClean: clean, cManifestEntriesVerified: out.cManifestEntriesVerified, diagnosticDigestsMatched: out.diagnosticDigestsMatched, counterfactualSummary: out.counterfactualSummary, report: out.report }, null, 2));
if (!out.valid) process.exit(1);
