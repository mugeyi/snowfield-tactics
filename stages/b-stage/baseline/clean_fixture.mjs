import fs from 'node:fs';
const j=JSON.parse(fs.readFileSync('D:/workspace/_snowfield_review_20261214/b-stage/baseline/baseline-traces.compact.json','utf8'));
const clean={
  provenance:{
    description:'Fixed-tick state trace captured before B-stage changes, for verifying that the new evaluator preserves the baseline simulation path at specific ticks.',
    baselineCommit:'bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8',
    prototypeEngineSourceSha256CanonicalLf:j.baseline.gameFileSha256CanonicalLf,
    prototypeLoaderSourceSha256CanonicalLf:'f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112',
    generatedAtUtc:j.generatedAt,
    note:'Generated from the review evidence exact-tick prototype engine copy (baseline game.js plus one exported updateBattle reference, no combat rule changes). This fixture is test data, not an official match record.'
  },
  roster:j.roster,
  formations:j.formations,
  traces:j.traces
};
fs.mkdirSync('D:/workspace/_snowfield_review_20261214/repo/agent-kit/test/fixtures',{recursive:true});
fs.writeFileSync('D:/workspace/_snowfield_review_20261214/repo/agent-kit/test/fixtures/baseline-traces.json',JSON.stringify(clean));
console.log('wrote',fs.statSync('D:/workspace/_snowfield_review_20261214/repo/agent-kit/test/fixtures/baseline-traces.json').size);
