import fs from 'node:fs';
import { runMatch } from 'file:///D:/workspace/_snowfield_review_20261214/repo/agent-kit/sim/evaluator.mjs';
const noop='D:/workspace/_snowfield_review_20261214/repo/agent-kit/test/fixtures/noop-strategy.mjs';
const count=12;
const matches=[];
for(let i=0;i<count;i++){
  const r=runMatch({playerFile:noop,enemyFile:noop,seed:8001+i,mode:'cutoff',maxTicks:180,runMeta:{batchIndex:i}});
  matches.push({index:i,seed:8001+i,timings:r.meta.timings,wallDurationMs:r.meta.wallDurationMs,wallSumComponents:r.meta.timings.loadGameMs+r.meta.timings.strategyLoadMs+r.meta.timings.battleSetupMs+r.meta.timings.simulationMs+r.meta.timings.resultAssemblyMs,termination:r.termination.source,actualTick:r.termination.actualTick});
}
function stats(values){const s=[...values].sort((a,b)=>a-b); const n=s.length; const median=n%2?s[(n-1)/2]:(s[n/2-1]+s[n/2])/2; const mean=s.reduce((a,b)=>a+b,0)/n; return {min:+s[0].toFixed(3),median:+median.toFixed(3),max:+s[n-1].toFixed(3),mean:+mean.toFixed(3)};}
const keys=['loadGameMs','strategyLoadMs','battleSetupMs','simulationMs','resultAssemblyMs'];
const summary={}; for(const k of keys) summary[k]=stats(matches.map(m=>m.timings[k]));
summary.wallDurationMs=stats(matches.map(m=>m.wallDurationMs));
const warm=matches.slice(1); const warmSummary={}; for(const k of keys) warmSummary[k]=stats(warm.map(m=>m.timings[k])); warmSummary.wallDurationMs=stats(warm.map(m=>m.wallDurationMs));
const out={measuredAt:new Date().toISOString(),purpose:'B-stage measurement of per-match fresh environment and run overhead (meta.timings, not part of deterministic result).',config:{playerFile:noop,enemyFile:noop,count,seedRange:[8001,8001+count-1],mode:'cutoff',maxTicks:180,roster:'default'},environment:{node:process.version,platform:process.platform,arch:process.arch,pid:process.pid},note:'Sequential in one Node process. loadGameMs includes VM/sandbox/game creation; strategyLoadMs includes reading/compiling both strategy files; battleSetupMs covers controller binding and startBattle; simulationMs covers the 180-tick loop (including the no-op strategy calls and observer hook plumbing); resultAssemblyMs covers result assembly. wallDurationMs is total inside runMatch. Timings include warm caches after the first match.',summary,warmSummary:Object.keys(warm).length?warmSummary:undefined,matches};
fs.writeFileSync('D:/workspace/_snowfield_review_20261214/b-stage/raw/overhead.json',JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({summary,warmSummary,first:matches[0]},null,2));
