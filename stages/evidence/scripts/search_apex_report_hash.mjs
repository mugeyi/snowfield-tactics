// Static provenance search for the SHA-256 recorded in REPORT-4.0.0.md.
// Scope is restricted to this review's repository clone and review artifacts.
// It does not search other projects on the machine.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REVIEW_ROOT = path.resolve(HERE, '..', '..');
const REPO = path.join(REVIEW_ROOT, 'repo');
const TARGET = 'd06d0711e04660516a95bcfe47511987ac68574b8d0936d3bdbfe27f6b46e27a';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const hits = [];
let regularFiles = 0;
let lfChecked = 0;

function walk(dir, stats) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'mirror.git') continue;
    const p = path.join(dir, e.name);
    let st;
    try { st = fs.lstatSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, stats);
    else if (st.isFile()) {
      stats.files++;
      const b = fs.readFileSync(p);
      if (sha(b) === TARGET) hits.push('raw-bytes: ' + p);
      const s = b.toString('utf8');
      if (s.includes('\r\n')) {
        const lf = Buffer.from(s.replace(/\r\n/g, '\n'), 'utf8');
        if (sha(lf) === TARGET) hits.push('lf-normalized: ' + p);
        stats.lfChecked++;
      }
    }
  }
}
const stats = { files: 0, lfChecked: 0 };
walk(REPO, stats);
// Review artifacts are under the review root, excluding repo and mirror.git.
for (const e of fs.readdirSync(REVIEW_ROOT, { withFileTypes: true })) {
  if (e.name === 'repo' || e.name === 'mirror.git') continue;
  const p = path.join(REVIEW_ROOT, e.name);
  const st = fs.lstatSync(p);
  if (st.isDirectory()) walk(p, stats);
  else if (st.isFile()) {
    stats.files++;
    const b = fs.readFileSync(p);
    if (sha(b) === TARGET) hits.push('raw-bytes: ' + p);
    const s = b.toString('utf8');
    if (s.includes('\r\n')) {
      const lf = Buffer.from(s.replace(/\r\n/g, '\n'), 'utf8');
      if (sha(lf) === TARGET) hits.push('lf-normalized: ' + p);
      stats.lfChecked++;
    }
  }
}
const objects = execFileSync('git', ['-C', REPO, 'rev-list', '--objects', '--all'])
  .toString().split('\n').filter(Boolean);
let blobs = 0;
for (const line of objects) {
  const m = line.match(/^([0-9a-f]{40}) (.+)$/);
  if (!m) continue;
  const type = execFileSync('git', ['-C', REPO, 'cat-file', '-t', m[1]]).toString().trim();
  if (type !== 'blob') continue;
  blobs++;
  const b = execFileSync('git', ['-C', REPO, 'cat-file', '-p', m[1]], { maxBuffer: 50_000_000 });
  if (sha(b) === TARGET) hits.push('git-blob raw: ' + m[1] + ' ' + m[2]);
  const s = b.toString('utf8');
  if (s.includes('\r\n')) {
    const lf = Buffer.from(s.replace(/\r\n/g, '\n'), 'utf8');
    if (sha(lf) === TARGET) hits.push('git-blob lf: ' + m[1] + ' ' + m[2]);
  }
}
const result = {
  target: TARGET,
  scope: { repo: REPO, review_root: REVIEW_ROOT, skipped_dirs: ['.git', 'mirror.git'] },
  files_scanned: stats.files,
  files_with_crlf_also_checked_lf_normalized: stats.lfChecked,
  reachable_git_blobs_scanned: blobs,
  hits,
};
console.log(JSON.stringify(result, null, 2));
