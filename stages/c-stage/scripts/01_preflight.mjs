// C-stage preflight. Reads the frozen B-stage tree and the review evidence only.
// Writes no files inside repo/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const REVIEW = path.resolve(STAGE, '..');
const REPO = path.join(REVIEW, 'repo');
const EVIDENCE = path.join(REVIEW, 'evidence');

const EXPECTED = {
  branch: 'feature/b-trusted-evaluator',
  head: 'a85c1d48f3379adf743638c7644902ec936369b3',
  main: 'bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8',
  evaluator: 'be86fa6d5819a9f2d55b3f7de0db689e021017c645589fee105f27a69092d7df',
  engine: '774d85d48c28da6d3db02a4ed593c800bc38f1409761b38af760205ed00daae4',
  loader: 'f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112',
  harness: '8ac2d95f94c5e67daba68364cee79a49c7f80cc5070e80525c4468115874ec09',
  strategies: {
    apex: '5799171eee633bc480d694a853c7d78f70e1ecd8343f1d343a8e56020525331f',
    minimax: '7ae71887c98e30b3c34271b774ef17b46b7a7c0ee0aad052753827f3e9405c5f',
    muse071: 'dae511c854715ece8cec781c02ef6971db74b0b3f9284b84964a5effa759eaab',
  },
};
const CANDIDATE_SEEDS = Array.from({ length: 10 }, (_, i) => 992100 + i);
const RELATIVE_FILES = {
  evaluator: 'agent-kit/sim/evaluator.mjs',
  engine: 'agent-kit/sim/game.js',
  loader: 'agent-kit/sim/loader.mjs',
  harness: 'agent-kit/sim/harness.mjs',
  apex: 'agent-kit/strategies/chatgpt-apex-4.0.0.mjs',
  minimax: 'agent-kit/strategies/minimax-v2-agent-2.0.0.mjs',
  muse071: 'agent-kit/strategies/muse-v2-agent-0.7.1.mjs',
};
const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
  return condition;
}
function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}
function hashes(file) {
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8');
  return {
    sha256CanonicalLf: sha256(Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8')),
    sha256WorktreeBytes: sha256(bytes),
  };
}
function git(args) {
  return execFileSync('git', ['-C', REPO, ...args], { maxBuffer: 20_000_000 }).toString('utf8').trim();
}

const gitState = {
  branch: git(['branch', '--show-current']),
  head: git(['rev-parse', 'HEAD']),
  main: git(['rev-parse', 'main']),
  statusPorcelain: git(['status', '--porcelain']),
  worktrees: git(['worktree', 'list']),
  log: git(['log', '--format=%H %s', '-3']).split('\n'),
  tagsAtHead: git(['tag', '--points-at', 'HEAD']),
  remoteBranches: git(['branch', '-r']).split('\n').filter(Boolean),
};
check(gitState.branch === EXPECTED.branch, 'branch mismatch');
check(gitState.head === EXPECTED.head, 'HEAD mismatch');
check(gitState.main === EXPECTED.main, 'main mismatch');
check(gitState.statusPorcelain === '', 'working tree not clean');
check(!gitState.tagsAtHead, 'HEAD has tags');
check(gitState.worktrees.split('\n').length === 1, 'unexpected extra worktree');

const fileHashes = {};
for (const [key, rel] of Object.entries(RELATIVE_FILES)) {
  fileHashes[key] = { path: rel, ...hashes(path.join(REPO, rel)) };
}
check(fileHashes.evaluator.sha256CanonicalLf === EXPECTED.evaluator, 'evaluator hash mismatch');
check(fileHashes.engine.sha256CanonicalLf === EXPECTED.engine, 'engine hash mismatch');
check(fileHashes.loader.sha256CanonicalLf === EXPECTED.loader, 'loader hash mismatch');
check(fileHashes.harness.sha256CanonicalLf === EXPECTED.harness, 'harness hash mismatch');
check(fileHashes.apex.sha256CanonicalLf === EXPECTED.strategies.apex, 'Apex hash mismatch');
check(fileHashes.minimax.sha256CanonicalLf === EXPECTED.strategies.minimax, 'MiniMax hash mismatch');
check(fileHashes.muse071.sha256CanonicalLf === EXPECTED.strategies.muse071, 'Muse 0.7.1 hash mismatch');

const evaluatorModule = await import(pathToFileURL(path.join(REPO, RELATIVE_FILES.evaluator)).href);
const strategyInfo = {};
for (const [key, rel] of [['apex', RELATIVE_FILES.apex], ['minimax', RELATIVE_FILES.minimax], ['muse071', RELATIVE_FILES.muse071]]) {
  strategyInfo[key] = evaluatorModule.inspectStrategy(path.join(REPO, rel));
  check(strategyInfo[key].identity.sha256 === EXPECTED.strategies[key], `${key} inspect hash mismatch`);
  check(strategyInfo[key].identity.protocolVersion === 2, `${key} protocol is not V2`);
}
check(evaluatorModule.EVALUATOR_ID === 'snowfield-tick-exact', 'evaluator id mismatch');
check(evaluatorModule.EVALUATOR_VERSION === '1.0.0', 'evaluator version mismatch');
check(evaluatorModule.LEGACY_FRAME_EVALUATOR.files['agent-kit/sim/game.js'] === '1becccfe2128bd43ced6a2a4301fdc59a2c9abe479e527c4017b264f26ab5f46', 'legacy game identity changed');

// Verify unit prices / HP from the frozen engine exported types (no combat run).
const loaderModule = await import(pathToFileURL(path.join(REPO, RELATIVE_FILES.loader)).href);
const { api: loadedApi } = loaderModule.loadGame();
const types = loadedApi.types;
const TYPE_ORDER = ['spear', 'sword', 'archer', 'lancer', 'horsearcher'];
const TYPE_LABELS = { spear: '长枪', sword: '刀盾', archer: '弓兵', lancer: '枪骑', horsearcher: '弓骑' };
const unitStats = {};
for (const type of TYPE_ORDER) {
  unitStats[type] = {
    label: TYPE_LABELS[type], engineName: types[type].name,
    price: types[type].price, hp: types[type].hp,
    initialAmmo: types[type].ammo || 0,
  };
}
const ROSTERS = {
  standard: { spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5 },
  small: { spear: 8, sword: 4, archer: 6, lancer: 2, horsearcher: 1 },
};
const FORMATIONS = { spear: 'line', sword: 'line', archer: 'line', lancer: 'wedge', horsearcher: 'loose' };
function rosterMath(roster) {
  const cost = TYPE_ORDER.reduce((s, t) => s + roster[t] * unitStats[t].price, 0);
  const hp = TYPE_ORDER.reduce((s, t) => s + roster[t] * unitStats[t].hp, 0);
  const ammo = TYPE_ORDER.reduce((s, t) => s + roster[t] * unitStats[t].initialAmmo, 0);
  const totalUnits = TYPE_ORDER.reduce((s, t) => s + roster[t], 0);
  const initialHpByType = Object.fromEntries(TYPE_ORDER.map((t) => [t, roster[t] * unitStats[t].hp]));
  const initialCountByType = Object.fromEntries(TYPE_ORDER.map((t) => [t, roster[t]]));
  const initialAmmoByType = Object.fromEntries(TYPE_ORDER.map((t) => [t, roster[t] * unitStats[t].initialAmmo]));
  return { counts: roster, totalUnits, cost, initialHp: hp, initialAmmo: ammo, initialHpByType, initialCountByType, initialAmmoByType };
}
const rosterSpecs = { standard: rosterMath(ROSTERS.standard), small: rosterMath(ROSTERS.small) };
check(rosterSpecs.standard.totalUnits === 50, 'standard unit count mismatch');
check(rosterSpecs.standard.cost === 3816, 'standard cost mismatch');
check(rosterSpecs.standard.initialHp === 5567, 'standard HP mismatch');
check(rosterSpecs.small.totalUnits === 21, 'small unit count mismatch');
check(rosterSpecs.small.cost === 1422, 'small cost mismatch');
check(rosterSpecs.small.initialHp === 2230, 'small HP mismatch');
check(JSON.stringify(rosterSpecs.standard.counts) === JSON.stringify({ spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5 }), 'standard roster order/spec mismatch');
check(JSON.stringify(rosterSpecs.small.counts) === JSON.stringify({ spear: 8, sword: 4, archer: 6, lancer: 2, horsearcher: 1 }), 'small roster order/spec mismatch');

// Historical seed check: literal 6-digit occurrence and declared numeric ranges
// containing any planned seed. Scan only pre-C text files; c-stage is excluded.
const SKIP_DIRS = new Set(['c-stage', 'mirror.git', '.git']);
const TEXT_EXTS = new Set(['.md', '.json', '.jsonl', '.csv', '.txt', '.mjs', '.cjs', '.js', '.yaml', '.yml']);
const literalHits = [];
const rangeHits = [];
let filesScanned = 0;
function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { scan(full); continue; }
    if (!TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
    filesScanned++;
    const text = fs.readFileSync(full, 'utf8');
    const rel = path.relative(REVIEW, full).split(path.sep).join('/');
    for (const seed of CANDIDATE_SEEDS) {
      if (new RegExp(`(?<![0-9])${seed}(?![0-9])`).test(text)) literalHits.push({ seed, file: rel });
    }
    for (const match of text.matchAll(/(?<![0-9])([0-9]{5,6})\s*(?:–|—|-\s*|至|~)\s*([0-9]{5,6})(?![0-9])/g)) {
      const a = Number(match[1]), b = Number(match[2]);
      if (CANDIDATE_SEEDS.some((seed) => a <= seed && seed <= b)) rangeHits.push({ range: match[0], file: rel });
    }
  }
}
scan(REVIEW);
const uniqueLiteralHits = [...new Map(literalHits.map((x) => [x.file + '|' + x.seed, x])).values()];
const uniqueRangeHits = [...new Map(rangeHits.map((x) => [x.file + '|' + x.range, x])).values()];
const planningFiles = new Set([
  '定向验证与小型基线计划_20261214.md',
  '审阅补充_20261214.md',
]);
check(uniqueLiteralHits.every((x) => planningFiles.has(x.file)), 'candidate seed occurs outside prior planning documents');
check(uniqueRangeHits.every((x) => planningFiles.has(x.file)), 'candidate seed range occurs outside prior planning documents');
const knownExecutedEvidenceSeeds = new Set();
function collectSeeds(value) {
  if (Array.isArray(value)) { for (const x of value) collectSeeds(x); return; }
  if (!value || typeof value !== 'object') return;
  for (const [key, x] of Object.entries(value)) {
    if (key === 'seed' && typeof x === 'number') knownExecutedEvidenceSeeds.add(x);
    if (key === 'seeds' && Array.isArray(x)) for (const y of x) if (typeof y === 'number') knownExecutedEvidenceSeeds.add(y);
    collectSeeds(x);
  }
}
function walkEvidenceJson(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walkEvidenceJson(full); continue; }
    if (entry.name.endsWith('.json')) {
      try { collectSeeds(JSON.parse(fs.readFileSync(full, 'utf8'))); } catch (_) {}
    } else if (entry.name.endsWith('.jsonl')) {
      for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        try { collectSeeds(JSON.parse(line)); } catch (_) {}
      }
    }
  }
}
walkEvidenceJson(EVIDENCE);
const knownSeedValues = [...knownExecutedEvidenceSeeds].sort((a, b) => a - b);
for (const value of [357108, 991200, 991230, 991231, 991232, 991233, 991234]) {
  check(knownExecutedEvidenceSeeds.has(value), `known evidence seed ${value} not found in evidence JSON extraction`);
}
check(CANDIDATE_SEEDS.every((s) => !knownExecutedEvidenceSeeds.has(s)), 'candidate seed appears in extracted prior evidence seed fields');

const bManifestPath = path.join(STAGE, '..', 'b-stage', 'MANIFEST.sha256');
const bManifestExists = fs.existsSync(bManifestPath);
check(bManifestExists, 'B-stage manifest missing');

const report = {
  check: 'C-stage preflight',
  checkedAt: new Date().toISOString(),
  environment: {
    node: process.version, platform: process.platform, arch: process.arch,
    osRelease: os.release(), cpuModel: (os.cpus()[0] || {}).model || null,
  },
  git: gitState,
  frozen: {
    evaluator: { id: evaluatorModule.EVALUATOR_ID, version: evaluatorModule.EVALUATOR_VERSION,
      schema: evaluatorModule.RESULT_SCHEMA_VERSION, ...fileHashes.evaluator },
    rules: { baselineCommit: EXPECTED.main, engine: fileHashes.engine, loader: fileHashes.loader, harness: fileHashes.harness },
    strategies: {
      apex: { ...strategyInfo.apex.identity, ...fileHashes.apex },
      minimax: { ...strategyInfo.minimax.identity, ...fileHashes.minimax },
      muse071: { ...strategyInfo.muse071.identity, ...fileHashes.muse071 },
    },
  },
  unitStats, typeOrder: TYPE_ORDER, formations: FORMATIONS, rosterSpecs,
  seedHistory: {
    candidateSeeds: CANDIDATE_SEEDS,
    priorTextFilesScanned: filesScanned,
    literalHits: uniqueLiteralHits,
    literalHitClassification: 'Both files are prior C planning/review documents, not prior result records. No candidate seed occurs in any evidence JSON/JSONL, repo report, B test/fixture, or other scanned record.',
    declaredRangesContainingCandidates: uniqueRangeHits,
    priorEvidenceExecutedSeedValuesFromJson: knownSeedValues,
    conclusion: 'C seeds absent from known executed evaluation records; they are mentioned only in pre-C planning documents.',
  },
  bMaterialsPresent: { manifest: bManifestExists, manifestSha256: bManifestExists ? sha256(fs.readFileSync(bManifestPath)) : null },
  failures,
  passed: failures.length === 0,
};
const outFile = path.join(STAGE, 'manifest', 'preflight.json');
fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({
  passed: report.passed, failures, outFile,
  git: { branch: gitState.branch, head: gitState.head, main: gitState.main, status: gitState.statusPorcelain },
  hashes: Object.fromEntries(Object.entries(fileHashes).map(([k, v]) => [k, v.sha256CanonicalLf])),
  rosters: { standard: { units: rosterSpecs.standard.totalUnits, cost: rosterSpecs.standard.cost, hp: rosterSpecs.standard.initialHp }, small: { units: rosterSpecs.small.totalUnits, cost: rosterSpecs.small.cost, hp: rosterSpecs.small.initialHp } },
  seedHistory: { filesScanned, literalHits: uniqueLiteralHits.length, rangeHits: uniqueRangeHits.length, evidenceSeedValues: knownSeedValues },
}, null, 2));
if (!report.passed) process.exit(1);
