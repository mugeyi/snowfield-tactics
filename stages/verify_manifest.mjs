// Verifies the GitHub archive hash inventory. Run from the repository root.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const stages = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(stages, '..');
const lines = fs.readFileSync(path.join(stages, 'MANIFEST.sha256'), 'utf8').trim().split(/\r?\n/);
let bad = 0;
for (const line of lines) {
  const m = line.match(/^([0-9a-f]{64})  (.+)$/);
  if (!m) { bad++; console.error('malformed:', line); continue; }
  const file = path.join(repo, m[2]);
  if (!fs.existsSync(file)) { bad++; console.error('missing:', m[2]); continue; }
  const got = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (got !== m[1]) { bad++; console.error('mismatch:', m[2]); }
}
console.log(JSON.stringify({ manifest: 'stages/MANIFEST.sha256', entries: lines.length, mismatches: bad }));
if (bad) process.exit(1);
