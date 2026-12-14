import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
const HERE=path.dirname(fileURLToPath(import.meta.url));
const REVIEW=path.resolve(HERE,'..','..');
const REPO=path.join(REVIEW,'repo');
const EVID=path.join(REVIEW,'evidence');
const { loadGame } = await import(pathToFileURL(path.join(EVID,'scripts','exact-tick','loader.mjs')).href);
const baselineGame=path.join(EVID,'scripts','exact-tick','game.js');
const baselineLoader=path.join(EVID,'scripts','exact-tick','loader.mjs');
const baselineGameHash=crypto.createHash('sha256').update(fs.readFileSync(baselineGame)).digest('hex');
const baselineLoaderHash=crypto.createHash('sha256').update(fs.readFileSync(baselineLoader)).digest('hex');
const baselineGameLF=crypto.createHash('sha256').update(Buffer.from(fs.readFileSync(baselineGame,'utf8').replace(/\r\n/g,'\n'))).digest('hex');
const ROSTER={spear:15,sword:10,archer:12,lancer:8,horsearcher:5};
const FORMATIONS={spear:'line',sword:'line',archer:'line',lancer:'wedge',horsearcher:'loose'};
const round6=v=>Number(v.toFixed(6));
function plain(value){
  if(Array.isArray(value)) return value.map(plain);
  if(value instanceof Map) return Object.fromEntries([...value.entries()].sort((a,b)=>a[0]-b[0]).map(([k,v])=>[String(k),plain(v)]));
  if(value && typeof value==='object'){
    const out={}; for(const k of Object.keys(value).sort()){ if(value[k]===undefined||typeof value[k]==='function') continue; out[k]=plain(value[k]); } return out;
  }
  return value;
}
function runtime(r){ if(!r)return null; return {decisions:r.decisions,acceptedCommands:r.acceptedCommands,commanderOrders:r.commanderOrders,rejectedBatches:r.rejectedBatches,rejectedCommands:r.rejectedCommands,errors:r.errors,lastError:r.lastError,timer:round6(r.timer),pending:r.pending,lastDecisionAt:r.lastDecisionAt===null?null:round6(r.lastDecisionAt)}; }
function captureState(game){
  const units=game.units.filter(u=>!u.dead).map(u=>({id:u.id,side:u.side,type:u.type,hp:round6(u.hp),x:round6(u.pos.x),z:round6(u.pos.z),facingX:round6(u.facing.x),facingZ:round6(u.facing.z),speed:round6(u.speedCurrent||0),ammo:u.ammo,formation:u.formation,chargePhase:u.chargePhase||null,chargeCooldown:round6(u.chargeCooldown||0)})).sort((a,b)=>a.id-b.id);
  const cmdr=side=>{const c=game.commanders[side];return c?{dead:c.dead,hp:round6(c.hp),x:round6(c.pos.x),z:round6(c.pos.z)}:null;};
  return {tick:game.tick,elapsed:round6(game.elapsed),phase:game.phase,
    runtime:{player:runtime(game.agentRuntime.player),enemy:runtime(game.agentRuntime.enemy)},
    commanders:{player:cmdr('player'),enemy:cmdr('enemy')},
    units,
    orders:plain(game.orders),
    unitOrders:{player:plain(game.unitOrders.player),enemy:plain(game.unitOrders.enemy)},
    commanderOrders:plain(game.commanderOrders)};
}
function loadSource(file){let src=fs.readFileSync(file,'utf8');if(/^\s*import\s/m.test(src))throw new Error('import not allowed');src=src.replace(/export\s+const\s+meta/,'const meta').replace(/export\s+let\s+meta/,'let meta').replace(/export\s+function\s+decide/,'function decide').replace(/export\s+const\s+decide/,'const decide').replace(/export\s*\{[^}]*\};?/g,'');return new Function(src+'\nreturn { meta, decide };')();}
function runTrace({id,seed,playerFile,enemyFile,maxTicks,checkpoints,stopOnPhase=true}){
  const {api,game,sandbox}=loadGame();
  const player=loadSource(path.join(REPO,playerFile)); const enemy=loadSource(path.join(REPO,enemyFile));
  sandbox.SnowfieldStrategies.list.push({key:'eval-player',file:path.basename(playerFile),displayName:player.meta.name||'p',meta:player.meta,custom:true,decide:player.decide});
  sandbox.SnowfieldStrategies.list.push({key:'eval-enemy',file:path.basename(enemyFile),displayName:enemy.meta.name||'e',meta:enemy.meta,custom:true,decide:enemy.decide});
  game.roster={...ROSTER};game.enemyRoster={...ROSTER};game.formations={...FORMATIONS};game.enemyFormations={...FORMATIONS};game.seed=seed;
  api.setController('player','strategy:eval-player'); api.setController('enemy','strategy:eval-enemy'); api.startBattle();
  const wanted=new Set(checkpoints); const samples=[];
  let executed=0, endedEarly=false;
  for(let i=0;i<maxTicks;i++){
    api.stepSimulationTick ? api.stepSimulationTick(1/30) : api.updateBattle(1/30);
    executed++;
    if(wanted.has(executed)) samples.push(captureState(game));
    if(stopOnPhase && game.phase!=='battle'){ endedEarly=true; break; }
  }
  const last=captureState(game);
  return {id,seed,playerFile,enemyFile,maxTicks,checkpoints,executedTicks:executed,endedEarly,
    finalTick:game.tick,phase:game.phase,
    finalStateSummary:{survivors:{player:game.units.filter(u=>u.side==='player'&&u.type!=='commander'&&!u.dead).length,enemy:game.units.filter(u=>u.side==='enemy'&&u.type!=='commander'&&!u.dead).length},
      hpRaw:{player:Number(game.units.filter(u=>u.side==='player'&&u.type!=='commander'&&!u.dead).reduce((s,u)=>s+u.hp,0).toFixed(6)),enemy:Number(game.units.filter(u=>u.side==='enemy'&&u.type!=='commander'&&!u.dead).reduce((s,u)=>s+u.hp,0).toFixed(6))},
      commanderDead:{player:game.commanders.player.dead,enemy:game.commanders.enemy.dead}},
    samples};
}
// The engine step hook on the evidence prototype was named updateBattle; useStep hook fallback above.
const traceA=runTrace({id:'seed991200-apex-player-minimax-enemy',seed:991200,playerFile:'agent-kit/strategies/chatgpt-apex-4.0.0.mjs',enemyFile:'agent-kit/strategies/minimax-v2-agent-2.0.0.mjs',maxTicks:3600,checkpoints:[1,30,180,600,1200,1800,2316]});
const traceB=runTrace({id:'seed357108-muse070-player-apex-enemy',seed:357108,playerFile:'agent-kit/strategies/muse-v2-agent-0.7.0.mjs',enemyFile:'agent-kit/strategies/chatgpt-apex-4.0.0.mjs',maxTicks:1800,checkpoints:[1,30,180,600,1200,1800]});
const out={generatedAt:new Date().toISOString(),purpose:'B-stage baseline state trace for verifying that the new evaluator preserves the fixed-tick simulation path.',
  baseline:{commit:'bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8',gameFile:baselineGame,gameFileSha256:baselineGameHash,gameFileSha256CanonicalLf:baselineGameLF,loaderFile:baselineLoader,loaderFileSha256:baselineLoaderHash,note:'Old exact-tick prototype engine copy with only an exported updateBattle reference; no combat rule changes.'},
  roster:ROSTER,formations:FORMATIONS,
  traces:[traceA,traceB]};
fs.writeFileSync(path.join(HERE,'baseline-traces.generated.json'),JSON.stringify(out,null,2));
console.log(JSON.stringify({out:path.join(HERE,'baseline-traces.generated.json'),traceA:{executed:traceA.executedTicks,phase:traceA.phase,final:traceA.finalStateSummary},traceB:{executed:traceB.executedTicks,phase:traceB.phase,final:traceB.finalStateSummary}},null,2));
