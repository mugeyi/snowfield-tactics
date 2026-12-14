// D1-only hash inventory. Do not include the manifest itself. No ZIP, no history repackaging.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const D = path.resolve(HERE, '..');
const REVIEW = path.resolve(D, '..');
const manifestPath = path.join(D, 'MANIFEST.sha256');
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const files = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { walk(full); continue; }
    if (path.resolve(full).toLowerCase() === path.resolve(manifestPath).toLowerCase()) continue;
    files.push(path.relative(REVIEW, full).split(path.sep).join('/'));
  }
}
walk(D);
const reportRel = 'D1_残局机制诊断与设计决策_20261215.md';
if (!fs.existsSync(path.join(REVIEW, reportRel))) throw new Error('D1 report missing');
files.push(reportRel);
files.sort();
const lines = files.map((rel) => `${sha(path.join(REVIEW, rel))}  ${rel}`);
fs.writeFileSync(manifestPath, lines.join('\n') + '\n');
console.log(JSON.stringify({ manifest: path.relative(REVIEW, manifestPath), sha256: sha(manifestPath), entries: lines.length, reportSha256: sha(path.join(REVIEW, reportRel)) }, null, 2));
