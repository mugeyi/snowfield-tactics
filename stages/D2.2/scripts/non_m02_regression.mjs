// Small D2.1-vs-D2.2 behavior/regression comparison. These are existing
// deterministic scenarios (not a rerun of the 80-match C baseline).
// Usage: node stages/D2.2/scripts/non_m02_regression.mjs <out.json> [repeats=2]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const ev = await import(pathToFileURL(path.join(REPO, 'agent-kit/sim/evaluator.mjs')).href);
const out = process.argv[2];
const repeats = Math.max(1, Number(process.argv[3] || 2));
if (!out) throw new Error('usage: non_m02_regression.mjs <out.json> [repeats]');
const strategy = (name) => path.join(REPO, 'agent-kit/strategies', name);
const cases = [
  { id: 'template-self-121-cutoff1800', playerFile: strategy('template-agent.mjs'), enemyFile: strategy('template-agent.mjs'), options: { seed: 121, mode: 'cutoff', maxTicks: 1800 } },
  { id: 'template-self-124-cutoff3600', playerFile: strategy('template-agent.mjs'), enemyFile: strategy('template-agent.mjs'), options: { seed: 124, mode: 'cutoff', maxTicks: 3600 } },
  { id: 'muse070-player-apex-357108-cutoff1800', playerFile: strategy('muse-v2-agent-0.7.0.mjs'), enemyFile: strategy('chatgpt-apex-4.0.0.mjs'), options: { seed: 357108, mode: 'cutoff', maxTicks: 1800 } },
];
const stripMeta = (r) => { const { meta, ...rest } = r; return rest; };
const behaviorOf = (r) => {
  const d = stripMeta(r);
  delete d.evaluator;
  delete d.rules;
  delete d.resultDigest;
  return d;
};
const hash = (value) => crypto.createHash('sha256').update(ev.canonicalJson(value), 'utf8').digest('hex');
const records = [];
for (const c of cases) {
  const results = [];
  for (let i = 0; i < repeats; i++) results.push(ev.runMatch({ playerFile: c.playerFile, enemyFile: c.enemyFile, ...c.options }));
  const r = results[0];
  records.push({
    id: c.id, repeats, options: { ...c.options, player: path.relative(REPO, c.playerFile), enemy: path.relative(REPO, c.enemyFile) },
    evaluator: r.evaluator, rules: r.rules,
    resultDigest: r.resultDigest,
    repeatResultDigests: results.map((x) => x.resultDigest.value),
    repeatBehaviorDigests: results.map((x) => hash(behaviorOf(x))),
    behaviorDigest: hash(behaviorOf(r)),
    behaviorSummary: {
      termination: r.termination, engineResult: r.engineResult, evaluatorResult: r.evaluatorResult, outcome: r.outcome,
      finalState: r.finalState, combatStats: r.combatStats, runtime: r.runtime,
    },
    fullResult: r,
  });
}
const payload = {
  generatedAt: new Date().toISOString(),
  description: 'Small deterministic D2.1/D2.2 comparison. behaviorDigest strips evaluator/rules identity metadata and resultDigest; equality means no observed combat behavior, stopping or adjudication difference in these selected scenarios. Repeats should match.',
  cases: records,
};
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
for (const x of records) console.log(JSON.stringify({
  id: x.id, rulesVersion: x.rules.version, evaluatorVersion: x.evaluator.version,
  behaviorDigest: x.behaviorDigest, repeatBehaviorDigests: x.repeatBehaviorDigests,
  digest: x.resultDigest.value, repeatResultDigests: x.repeatResultDigests,
  termination: x.behaviorSummary.termination, outcome: x.behaviorSummary.outcome,
  survivors: x.behaviorSummary.finalState.survivors,
}));
