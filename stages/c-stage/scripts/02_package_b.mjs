// Package the already-completed B-stage delivery. This copies existing files
// only; it does not run tests, evaluator matches, or modify source files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const REVIEW = path.resolve(STAGE, '..');
const DEST = path.join(STAGE, 'packaging', 'B阶段交付材料_20261214');
const reportName = 'B阶段_可信评测器交付报告_20261214.md';
const priorRootDocs = [
  '定向验证与小型基线计划_20261214.md',
  '审阅补充_20261214.md',
  '问题登记与合并清单_20261214.md',
  '雪原兵符_接手审阅与长期路线图.md',
  '最小评测器修复方案_20261214.md',
];
const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
  return condition;
}
function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function relInside(base, file) {
  return path.relative(base, file).split(path.sep).join('/');
}
if (fs.existsSync(DEST)) fs.rmSync(DEST, { recursive: true, force: true });
fs.mkdirSync(DEST, { recursive: true });

// 1. Complete repo snapshot at frozen B commit (without .git; patches are kept
// separately under b-stage/patches).
fs.cpSync(path.join(REVIEW, 'repo'), path.join(DEST, 'repo'), { recursive: true });
fs.rmSync(path.join(DEST, 'repo', '.git'), { recursive: true, force: true });

// 2. B-stage evidence/materials. Exclude only exploratory scratch that was
// never part of the final B manifest or report.
fs.cpSync(path.join(REVIEW, 'b-stage'), path.join(DEST, 'b-stage'), { recursive: true });
const scratch = path.join(DEST, 'b-stage', 'scratch');
if (fs.existsSync(scratch)) fs.rmSync(scratch, { recursive: true, force: true });

// 3. Prior evidence and review-root docs (so B report relative links resolve in
// the extracted archive).
fs.cpSync(path.join(REVIEW, 'evidence'), path.join(DEST, 'evidence'), { recursive: true });
fs.copyFileSync(path.join(REVIEW, reportName), path.join(DEST, reportName));
for (const doc of priorRootDocs) fs.copyFileSync(path.join(REVIEW, doc), path.join(DEST, doc));

// 4. Verify the B manifest inside the staged package (do not rerun tests).
function verifyManifest(base, manifestRel) {
  const manifestFile = path.join(base, manifestRel);
  const lines = fs.readFileSync(manifestFile, 'utf8').trim().split(/\r?\n/);
  let checked = 0, mismatches = 0;
  for (const line of lines) {
    const m = line.match(/^([0-9a-f]{64})  (.+)$/);
    if (!m) { mismatches++; continue; }
    const file = path.join(base, m[2]);
    if (!fs.existsSync(file) || sha256File(file) !== m[1]) mismatches++;
    checked++;
  }
  return { manifest: manifestRel, entries: lines.length, checked, mismatches };
}
const bManifest = verifyManifest(DEST, 'b-stage/MANIFEST.sha256');
const evidenceManifest = verifyManifest(DEST, 'evidence/MANIFEST.sha256');
check(bManifest.mismatches === 0, 'B manifest mismatch inside package');
check(evidenceManifest.mismatches === 0, 'prior evidence manifest mismatch inside package');
const required = [
  reportName,
  'b-stage/patches/0001-Add-tick-exact-isolated-evaluator-and-wire-CLIs.patch',
  'b-stage/patches/0002-Add-evaluator-regression-tests-and-usage-documentati.patch',
  'b-stage/raw/npm-test-final.log',
  'b-stage/raw/targeted-verification.json',
  'b-stage/baseline/baseline-traces.compact.json',
  'b-stage/targeted_verification.mjs',
  'b-stage/MANIFEST.sha256',
  'b-stage/上一轮审阅证据包_原样_20261214.zip',
  'evidence/MANIFEST.sha256',
  'repo/agent-kit/sim/evaluator.mjs',
  'repo/agent-kit/test/fixtures/baseline-traces.json',
];
for (const rel of required) check(fs.existsSync(path.join(DEST, rel)), 'missing package member ' + rel);

const readme = [
  '# B 阶段完整交付材料（为 C 阶段冻结打包）',
  '',
  `打包时间：${new Date().toISOString()}`,
  '',
  '本压缩包是 B 阶段收尾时已有交付材料的原样副本，目录结构对应审阅根目录：',
  '- `repo/`：B 冻结提交 `a85c1d48f3379adf743638c7644902ec936369b3` 的完整工作树（不含 `.git`；两个提交的补丁另见 `b-stage/patches/`）。',
  '- `b-stage/`：B 阶段报告所需的实现补丁、测试日志、状态 fixture、定向验证脚本、运行脚本、原始数据、MANIFEST、上一轮证据 zip。未包含探索性 `scratch/`。',
  '- `evidence/`：上一轮审阅原始证据目录（未改动）。',
  '- 根目录：B 阶段交付报告及上一轮审阅根文档。',
  '',
  '**打包过程没有重新运行任何 B 测试或比赛。** 仅复制已有文件并做哈希校验。',
  '',
  `- B 阶段 MANIFEST 校验：${bManifest.checked}/${bManifest.entries} 条通过（mismatches=${bManifest.mismatches}）。`,
  `- 上一轮 evidence MANIFEST 校验：${evidenceManifest.checked}/${evidenceManifest.entries} 条通过（mismatches=${evidenceManifest.mismatches}）。`,
  `- 打包主报告 SHA-256：${sha256File(path.join(DEST, reportName))}`,
  `- \`b-stage/MANIFEST.sha256\` SHA-256：${sha256File(path.join(DEST, 'b-stage/MANIFEST.sha256'))}`,
  `- 上一轮证据 zip SHA-256：${sha256File(path.join(DEST, 'b-stage/上一轮审阅证据包_原样_20261214.zip'))}`,
  '',
  '原始交接记录：',
  '- 分支 `feature/b-trusted-evaluator`；B 冻结 HEAD `a85c1d48f3379adf743638c7644902ec936369b3`；`main` 仍为 `bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8`。',
  '- 没有合并 main、没有推远端、没有创建标签；B 之后未修改 B 交付文件（本包只是读取/复制/压缩）。',
].join('\n') + '\n';
fs.writeFileSync(path.join(DEST, 'B阶段交付包_说明.md'), readme);

let fileCount = 0, totalBytes = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else { fileCount++; totalBytes += fs.statSync(full).size; }
  }
}
walk(DEST);
const metadata = {
  packagedAt: new Date().toISOString(), destination: relInside(REVIEW, DEST),
  files: fileCount, uncompressedBytes: totalBytes,
  bManifest, evidenceManifest, requiredMembersPresent: failures.length === 0,
  failures, testsRerunForPackaging: false,
  containsRepoSnapshotAtCommit: 'a85c1d48f3379adf743638c7644902ec936369b3',
  excludedFromBStageCopy: ['scratch'],
};
fs.writeFileSync(path.join(STAGE, 'manifest', 'b-package-staging.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
if (failures.length) process.exit(1);
