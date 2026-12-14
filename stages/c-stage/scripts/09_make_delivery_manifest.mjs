// Final hash inventory for the C delivery (report + c-stage tree). The manifest
// itself is not included; all previously generated files must stay unchanged.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const REVIEW = path.resolve(STAGE, '..');
const manifestPath = path.join(STAGE, 'MANIFEST.sha256');
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const entries = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full); continue; }
    if (path.resolve(full).toLowerCase() === path.resolve(manifestPath).toLowerCase()) continue;
    if (path.resolve(full).toLowerCase() === path.resolve(path.join(STAGE, 'logs', '09-delivery-manifest.log')).toLowerCase()) continue;
    entries.push(path.relative(REVIEW, full).split(path.sep).join('/'));
  }
}
walk(STAGE);
const reportRel = 'C阶段_小型可信基线实验报告_20261214.md';
const reportFile = path.join(REVIEW, reportRel);
if (!fs.existsSync(reportFile)) throw new Error('C report missing');
entries.push(reportRel);
entries.sort();
const lines = entries.map((rel) => `${sha(path.join(REVIEW, rel))}  ${rel}`);
fs.writeFileSync(manifestPath, lines.join('\n') + '\n');
console.log(JSON.stringify({ manifest: 'c-stage/MANIFEST.sha256', sha256: sha(manifestPath), entries: lines.length, report: { path: reportRel, sha256: sha(reportFile) } }, null, 2));
