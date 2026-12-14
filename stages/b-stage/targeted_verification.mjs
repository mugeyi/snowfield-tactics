import fs from 'node:fs';
import { runMatch } from 'file:///D:/workspace/_snowfield_review_20261214/repo/agent-kit/sim/evaluator.mjs';
import { captureState, fixtureStrategy, readJson, strategyPath, deterministicPart } from 'file:///D:/workspace/_snowfield_review_20261214/repo/agent-kit/test/helpers.mjs';

const baseline=readJson(fixtureStrategy('baseline-traces.json'));
const proto=readJson(fixtureStrategy('prototype-reference.json'));
const traceA=baseline.traces.find(t=>t.id==='seed991200-apex-player-minimax-enemy');
const traceB=baseline.traces.find(t=>t.id==='seed357108-muse070-player-apex-enemy');
const apex=strategyPath('chatgpt-apex-4.0.0.mjs'), minimax=strategyPath('minimax-v2-agent-2.0.0.mjs'), muse070=strategyPath('muse-v2-agent-0.7.0.mjs');
const noop=fixtureStrategy('noop-strategy.mjs'), asyncF=fixtureStrategy('async-strategy.mjs');
function collect(config, checkpoints){const samples=[];const result=runMatch({...config,onTick:({tick,game})=>{if(checkpoints.includes(tick)) samples.push(captureState(game));}});return {result,samples};}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
function stateCheck(samples, trace, ticks){return {ticks, matched:ticks.filter(t=>same(samples.find(s=>s.tick===t),trace.samples.find(s=>s.tick===t))).length, total:ticks.length};}
function summary(r){return {termination:r.termination,outcome:r.outcome,hpRaw:r.finalState.hpRaw,hpDisplay:r.finalState.hpDisplay,survivors:r.finalState.survivors,decisions:{player:r.runtime.player.decisions,enemy:r.runtime.enemy.decisions},errors:{player:r.runtime.player.errors,enemy:r.runtime.enemy.errors},digest:r.resultDigest};}

const a60=collect({playerFile:apex,enemyFile:minimax,seed:991200,mode:'cutoff',maxTicks:1800},[1,600,1200,1800]);
const a120=collect({playerFile:apex,enemyFile:minimax,seed:991200,mode:'cutoff',maxTicks:3600},[1,600,1200,1800,2316]);
const b60=collect({playerFile:muse070,enemyFile:apex,seed:357108,mode:'cutoff',maxTicks:1800},[1,600,1200,1800]);
const b60Repeat=runMatch({playerFile:muse070,enemyFile:apex,seed:357108,mode:'cutoff',maxTicks:1800});
const nativeOpts={playerFile:noop,enemyFile:noop,seed:5,mode:'native',safetyTicks:9000,roster:{spear:1}};
const n1=runMatch(nativeOpts),n2=runMatch(nativeOpts);
const safety=runMatch({playerFile:noop,enemyFile:noop,seed:5,mode:'native',safetyTicks:10,roster:{spear:1}});
const asyncR=runMatch({playerFile:asyncF,enemyFile:noop,seed:1,maxTicks:20});
let killed=false; const conflict=runMatch({playerFile:noop,enemyFile:noop,seed:33,maxTicks:20,roster:{spear:1},onTick:({tick,game})=>{if(tick===1&&!killed){killed=true;for(const u of game.units){if(u.type!=='commander'){u.dead=true;u.hp=0;}}}}});
const c60=proto.cases.find(c=>c.cutoff_seconds===60), c120=proto.cases.find(c=>c.cutoff_seconds===120);
const out={
 measuredAt:new Date().toISOString(),
 purpose:'B-stage targeted verification: final evaluator results and state-fixture checks. All values are from the final evaluator run, not the legacy harness.',
 identity:{evaluator:a60.result.evaluator,rules:a60.result.rules},
 stateParity:{a60:stateCheck(a60.samples,traceA,[1,600,1200,1800]),a120:stateCheck(a120.samples,traceA,[1,600,1200,1800,2316]),b60:stateCheck(b60.samples,traceB,[1,600,1200,1800])},
 prototypeComparison:{source:proto.provenance,a60:{actual:a60.result.termination.actualTick,expected:c60.ticks_executed,winner:a60.result.outcome.winner,expectedWinner:c60.winner_abs,hpDisplay:a60.result.finalState.hpDisplay,expectedHp:c60.hp,decisions:a60.result.runtime.player.decisions,expectedDecisions:c60.runtime.player.decisions},a120:{actual:a120.result.termination.actualTick,expected:c120.ticks_executed,winner:a120.result.outcome.winner,expectedWinner:c120.winner_abs,hpDisplay:a120.result.finalState.hpDisplay,expectedHp:c120.hp,decisions:a120.result.runtime.player.decisions,expectedDecisions:c120.runtime.player.decisions}},
 cases:{
   exact60ApexMiniMax:a60.result ? summary(a60.result) : null,
   earlyEndApexMiniMax120:{result:summary(a120.result),engineResult:a120.result.engineResult,evaluatorResult:a120.result.evaluatorResult},
   seed357108Muse070:summary(b60.result),
   seed357108Repeat:{digest:b60Repeat.resultDigest.value,equalDigest:b60.result.resultDigest.value===b60Repeat.resultDigest.value,equalDeterministic:same(deterministicPart(b60.result),deterministicPart(b60Repeat))},
   native:{first:{tick:n1.termination.actualTick,source:n1.termination.source,outcome:n1.outcome.winner,digest:n1.resultDigest.value,engineResult:n1.engineResult},second:{tick:n2.termination.actualTick,source:n2.termination.source,outcome:n2.outcome.winner,digest:n2.resultDigest.value,engineResult:n2.engineResult},sameTick:n1.termination.actualTick===n2.termination.actualTick,sameDigest:n1.resultDigest.value===n2.resultDigest.value},
   safetyLimit:summary(safety),
   unsupportedAsync:summary(asyncR),
   simultaneousWipe:{result:summary(conflict),engineResult:conflict.engineResult,evaluatorResult:conflict.evaluatorResult,specialCases:conflict.outcome.specialCases}
 }
};
fs.writeFileSync('D:/workspace/_snowfield_review_20261214/b-stage/raw/targeted-verification.json',JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({stateParity:out.stateParity,prototypeMatches:{a60:{tick:a60.result.termination.actualTick,winner:a60.result.outcome.winner,hp:a60.result.finalState.hpDisplay,decisions:a60.result.runtime.player.decisions,digest:a60.result.resultDigest.value},a120:{tick:a120.result.termination.actualTick,winner:a120.result.outcome.winner,hp:a120.result.finalState.hpDisplay,decisions:a120.result.runtime.player.decisions,digest:a120.result.resultDigest.value},b60:{winner:b60.result.outcome.winner,hp:b60.result.finalState.hpDisplay,decisions:b60.result.runtime.player.decisions,digest:b60.result.resultDigest.value,equalRepeat:b60.result.resultDigest.value===b60Repeat.resultDigest.value}}},null,2));
