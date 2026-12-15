// Create or verify stages/D-01.1/MANIFEST.sha256 (manifest itself excluded).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { STAGE, REPO } from './build_instrumentation.mjs';
function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else if (ent.isFile()) out.push(full);
  }
  return out;
}
const manifestFile = path.join(STAGE, 'MANIFEST.sha256');
const files = walk(STAGE).filter((f) => path.resolve(f) !== path.resolve(manifestFile)).map((f) => ({ full: f, rel: path.relative(REPO, f).replace(/\\/g, '/') })).sort((a, b) => a.rel.localeCompare(b.rel));
const lines = files.map((f) => crypto.createHash('sha256').update(fs.readFileSync(f.full)).digest('hex') + '  ' + f.rel);
if (process.argv.includes('--verify')) {
  if (!fs.existsSync(manifestFile)) { console.error('manifest missing'); process.exit(1); }
  const actual = fs.readFileSync(manifestFile, 'utf8').trimEnd().split(/\r?\n/);
  const missing = lines.filter((l) => !actual.includes(l)), extra = actual.filter((l) => !lines.includes(l));
  let mismatch = 0;
  for (const line of actual) {
    const m = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!m) { mismatch++; continue; }
    const f = path.join(REPO, m[2]);
    if (!fs.existsSync(f) || crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') !== m[1]) mismatch++;
  }
  console.log(JSON.stringify({ manifest: 'stages/D-01.1/MANIFEST.sha256', entries: actual.length, mismatches: mismatch, missingFromManifest: missing.length, extraInManifest: extra.length }));
  process.exit(mismatch || missing.length || extra.length ? 1 : 0);
}
fs.writeFileSync(manifestFile, lines.join('\n') + '\n');
console.log(JSON.stringify({ written: 'stages/D-01.1/MANIFEST.sha256', entries: lines.length }));
