import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { LEGACY_FRAME_EVALUATOR } from 'file:///D:/workspace/_snowfield_review_20261214/repo/agent-kit/sim/evaluator.mjs';
const repo='D:/workspace/_snowfield_review_20261214/repo';
const sha=buf=>crypto.createHash('sha256').update(buf).digest('hex');
const canon=file=>sha(Buffer.from(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n'),'utf8'));
const gitShow=file=>execFileSync('git',['-C',repo,'show','bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8:'+file],{maxBuffer:20_000_000});
const files=['agent-kit/sim/harness.mjs','agent-kit/sim/loader.mjs','agent-kit/sim/game.js'];
const baseline={}; for(const f of files) baseline[f]=sha(gitShow(f));
const current={}; for(const f of files) current[f]=canon(repo+'/'+f);
const currentEval=canon(repo+'/agent-kit/sim/evaluator.mjs');
const baselineImports={}; for(const tool of ['agent-kit/tools/run-match.mjs','agent-kit/tools/evaluate.mjs']) { const text=gitShow(tool).toString('utf8'); baselineImports[tool]=/from\s+['"]\.\.\/sim\/harness\.mjs['"]/.test(text); }
const out={checkedAt:new Date().toISOString(),legacyId:LEGACY_FRAME_EVALUATOR.id,legacyBaselineCommit:LEGACY_FRAME_EVALUATOR.baselineCommit,baselineFilesFromGit:baseline,baselineEqualsLegacyConstant:files.every(f=>baseline[f]===LEGACY_FRAME_EVALUATOR.files[f]),currentCanonicalLf:current,harnessAndLoaderUnchanged:current[files[0]]===LEGACY_FRAME_EVALUATOR.files[files[0]] && current[files[1]]===LEGACY_FRAME_EVALUATOR.files[files[1]],gameChangedByEvaluationHooks:current[files[2]]!==LEGACY_FRAME_EVALUATOR.files[files[2]],currentEvaluatorSha256:currentEval,baselineToolsImportLegacyHarness:baselineImports};
if(!out.baselineEqualsLegacyConstant||!out.harnessAndLoaderUnchanged||!out.gameChangedByEvaluationHooks||!Object.values(baselineImports).every(Boolean)) throw new Error('identity check failed');
fs.writeFileSync('D:/workspace/_snowfield_review_20261214/b-stage/raw/identity-check.json',JSON.stringify(out,null,2)+'\n'); console.log(JSON.stringify(out,null,2));
