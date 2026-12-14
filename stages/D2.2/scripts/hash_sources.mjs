// Writes canonical-LF hashes for D2.2 changed files and preserved old fixtures.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const REPO = path.resolve(STAGE, '..', '..');
const ev = await import(pathToFileURL(path.join(REPO, 'agent-kit/sim/evaluator.mjs')).href);
const changed = [
  'agent-kit/sim/game.js', 'agent-kit/sim/evaluator.mjs', 'docs/index.html', 'docs/assets/review-rules-compat.js',
  'agent-kit/EVALUATORS.md', 'agent-kit/RULES_IDENTITY.md', 'ISSUES.md', 'agent-kit/package.json',
  'agent-kit/test/evaluator-contract.test.mjs', 'agent-kit/test/evaluator-parity.test.mjs', 'agent-kit/test/review-rules-compat.test.mjs',
  'agent-kit/test/web-engine-rules-parity.test.mjs', 'agent-kit/test/m02-mutual-elimination.test.mjs', 'agent-kit/test/d2.1-m02-history.test.mjs',
  'agent-kit/test/fixtures/README.md', 'agent-kit/test/fixtures/generate-d2.2-fixtures.mjs',
  'agent-kit/test/fixtures/baseline-traces.pre-d2.2.json', 'agent-kit/test/fixtures/baseline-traces.json',
  'agent-kit/test/fixtures/d2.1-m02-conflict.json', 'agent-kit/test/fixtures/d2.2-rule-reference.json',
];
const preserved = [
  'agent-kit/test/fixtures/baseline-traces.pre-d2.1.json', 'agent-kit/test/fixtures/prototype-reference.pre-d2.1.json',
  'agent-kit/test/fixtures/d2.1-rule-reference.json', 'agent-kit/test/fixtures/generate-d2.1-fixtures.mjs',
  'stages/D2.1/REPORT.md', 'stages/D2.1/MANIFEST.sha256',
];
const canonical = (p) => {
  const text = fs.readFileSync(path.join(REPO, p), 'utf8');
  return crypto.createHash('sha256').update(Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8')).digest('hex');
};
const out = {
  hashConvention: 'SHA-256 of UTF-8 text after replacing CRLF with LF',
  identity: { rules: ev.RULES_VERSION, engineVersion: ev.ENGINE_VERSION, baselineTag: ev.RULES_BASELINE_TAG, baselineCommit: ev.RULES_BASELINE_COMMIT, evaluatorVersion: ev.EVALUATOR_VERSION, resultSchema: ev.RESULT_SCHEMA_VERSION },
  changed: Object.fromEntries(changed.map((p) => [p, canonical(p)])),
  preserved: Object.fromEntries(preserved.map((p) => [p, canonical(p)])),
};
fs.writeFileSync(path.join(STAGE, 'analysis', 'source-identities.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out.identity));
console.log(JSON.stringify({ game: out.changed['agent-kit/sim/game.js'], evaluator: out.changed['agent-kit/sim/evaluator.mjs'], index: out.changed['docs/index.html'], compat: out.changed['docs/assets/review-rules-compat.js'], loader: canonical('agent-kit/sim/loader.mjs'), newFixtures: out.changed['agent-kit/test/fixtures/baseline-traces.json'], newReference: out.changed['agent-kit/test/fixtures/d2.2-rule-reference.json'], oldD21Trace: out.changed['agent-kit/test/fixtures/baseline-traces.pre-d2.2.json'], oldD21Ref: out.preserved['agent-kit/test/fixtures/d2.1-rule-reference.json'], oldConflictFixture: out.changed['agent-kit/test/fixtures/d2.1-m02-conflict.json'] }, null, 2));
