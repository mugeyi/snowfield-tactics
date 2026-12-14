// Build a compact, reviewable summary from already-saved raw D2.1/D2.2 JSON.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(STAGE, p), 'utf8'));
const before = read('raw/before/m02-d2.1.json');
const after = read('raw/after/m02-d2.2.json');
const beforeMirror = read('raw/before/m02-d2.1-mirrored.json');
const afterMirror = read('raw/after/m02-d2.2-mirrored.json');
const beforeObs = read('raw/before/m02-d2.1-observations.json');
const afterObs = read('raw/after/m02-d2.2-observations.json');
const beforeNon = read('raw/before/non-m02-d2.1.json');
const afterNon = read('raw/after/non-m02-d2.2.json');
const select = (r) => ({
  rules: { id: r.rules.id, version: r.rules.version, engineVersion: r.rules.engineVersion, baselineTag: r.rules.baselineTag, baselineCommit: r.rules.baselineCommit, engineSha256: r.rules.engineSha256 },
  evaluator: { id: r.evaluator.id, version: r.evaluator.version, sha256: r.evaluator.sha256 },
  termination: r.termination, engineResult: r.engineResult, evaluatorResult: r.evaluatorResult,
  outcome: r.outcome, survivors: r.finalState.survivors, commanders: r.finalState.commanders,
  hpRaw: r.finalState.hpRaw, hpDecision: r.finalState.hpDecision,
  combatStats: r.combatStats, resultDigest: r.resultDigest.value,
});
const nonMap = (doc) => Object.fromEntries(doc.cases.map((c) => [c.id, {
  rulesVersion: c.rules.version, evaluatorVersion: c.evaluator.version,
  behaviorDigest: c.behaviorDigest, repeatBehaviorDigests: c.repeatBehaviorDigests,
  resultDigest: c.resultDigest.value, repeats: c.repeats, termination: c.behaviorSummary.termination,
  outcome: c.behaviorSummary.outcome, survivors: c.behaviorSummary.finalState.survivors,
}]));
const bn = nonMap(beforeNon), an = nonMap(afterNon);
const nonM02 = Object.keys(bn).map((id) => ({
  id, behaviorDigestBefore: bn[id].behaviorDigest, behaviorDigestAfter: an[id].behaviorDigest,
  behaviorSame: bn[id].behaviorDigest === an[id].behaviorDigest,
  repeatBehaviorSameBefore: new Set(bn[id].repeatBehaviorDigests).size === 1,
  repeatBehaviorSameAfter: new Set(an[id].repeatBehaviorDigests).size === 1,
  resultDigestBefore: bn[id].resultDigest, resultDigestAfter: an[id].resultDigest,
  resultDigestChanged: bn[id].resultDigest !== an[id].resultDigest,
  terminationSame: JSON.stringify(bn[id].termination) === JSON.stringify(an[id].termination),
  outcomeSame: JSON.stringify(bn[id].outcome) === JSON.stringify(an[id].outcome),
  survivorsSame: JSON.stringify(bn[id].survivors) === JSON.stringify(an[id].survivors),
}));
const summary = {
  generatedAt: new Date().toISOString(),
  m02: {
    before: select(before), after: select(after),
    observationsBefore: beforeObs.observations.map((o) => ({ tick: o.tick, phase: o.phase, survivors: o.survivors, hits: o.hits, projectiles: o.projectiles, engineOutcome: o.engineResult && o.engineResult.outcome })),
    observationsAfter: afterObs.observations.map((o) => ({ tick: o.tick, phase: o.phase, survivors: o.survivors, hits: o.hits, projectiles: o.projectiles, engineOutcome: o.engineResult && o.engineResult.outcome })),
    mirrorBefore: beforeMirror.entries.map((e) => ({ candidateSide: e.candidateSide, engineWinner: e.result.engineResult.winner, evaluatorWinner: e.result.evaluatorResult.winner, evaluatorReason: e.result.evaluatorResult.reason, outcome: e.result.outcome })),
    mirrorAfter: afterMirror.entries.map((e) => ({ candidateSide: e.candidateSide, engineWinner: e.result.engineResult.winner, evaluatorWinner: e.result.evaluatorResult.winner, evaluatorReason: e.result.evaluatorResult.reason, outcome: e.result.outcome })),
  },
  nonM02,
  checks: {
    allNonM02BehaviorSame: nonM02.every((x) => x.behaviorSame && x.terminationSame && x.outcomeSame && x.survivorsSame),
    allNonM02RepeatsMatch: nonM02.every((x) => x.repeatBehaviorSameBefore && x.repeatBehaviorSameAfter),
    allNonM02ResultDigestsChangedByIdentity: nonM02.every((x) => x.resultDigestChanged),
  },
};
fs.mkdirSync(path.join(STAGE, 'analysis'), { recursive: true });
fs.writeFileSync(path.join(STAGE, 'analysis', 'evidence-summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ m02Before: { outcome: before.outcome, engineResult: before.engineResult, evaluatorResult: before.evaluatorResult }, m02After: { outcome: after.outcome, engineResult: after.engineResult, evaluatorResult: after.evaluatorResult }, nonM02, checks: summary.checks }, null, 2));
