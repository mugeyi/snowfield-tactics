// Verifies stages/D2.1/MANIFEST.sha256 from the repository root.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..', '..');
const manifestFile = path.resolve(here, '..', 'MANIFEST.sha256');
const lines = fs.readFileSync(manifestFile, 'utf8').trim().split(/\r?\n/);
let bad = 0;
for (const line of lines) {
  const m = line.match(/^([0-9a-f]{64})  (.+)$/);
  if (!m) { bad++; console.error('malformed', line); continue; }
  const f = path.join(repo, m[2]);
  if (!fs.existsSync(f)) { bad++; console.error('missing', m[2]); continue; }
  const h = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  if (h !== m[1]) { bad++; console.error('mismatch', m[2]); }
}
console.log(JSON.stringify({ manifest: 'stages/D2.1/MANIFEST.sha256', entries: lines.length, mismatches: bad }));
if (bad) process.exit(1);
