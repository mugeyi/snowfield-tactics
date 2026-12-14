import fs from 'node:fs';
import { loadGame } from './loader.mjs';
const {api,game,sandbox}=loadGame();
const base='D:/workspace/_snowfield_review_20261214/repo/agent-kit/strategies/';
function loadSource(file){
  let src=fs.readFileSync(file,'utf8');
  if(/^\s*import\s/m.test(src)) throw new Error('import not allowed: '+file);
  src=src.replace(/export\s+const\s+meta/,'const meta').replace(/export\s+let\s+meta/,'let meta')
    .replace(/export\s+function\s+decide/,'function decide').replace(/export\s+const\s+decide/,'const decide')
    .replace(/export\s*\{[^}]*\};?/g,'');
  return new Function(src+'\nreturn { meta, decide };')();
}
function inject(key,file){
  const mod=loadSource(file);
  sandbox.SnowfieldStrategies.list.push({key,file,displayName:mod.meta.name||key,meta:mod.meta,custom:true,decide:mod.decide});
  return mod;
}
const strategies={apex:'chatgpt-apex-4.0.0.mjs',muse071:'muse-v2-agent-0.7.1.mjs',minimax:'minimax-v2-agent-2.0.0.mjs'};
for(const [k,f] of Object.entries(strategies)) inject(k,base+f);
function hpSum(side){return game.units.filter(u=>u.side===side&&u.type!=='commander'&&!u.dead).reduce((s,u)=>s+u.hp,0);}
function alive(side){return game.units.filter(u=>u.side===side&&u.type!=='commander'&&!u.dead).length;}
function run({playerKey,enemyKey,seed,seconds}){
  const roster={spear:15,sword:10,archer:12,lancer:8,horsearcher:5};
  const formations={spear:'line',sword:'line',archer:'line',lancer:'wedge',horsearcher:'loose'};
  game.roster={...roster}; game.enemyRoster={...roster}; game.formations={...formations}; game.enemyFormations={...formations};
  game.seed=seed; api.setController('player','strategy:'+playerKey); api.setController('enemy','strategy:'+enemyKey);
  api.startBattle();
  const ticks=Math.round(seconds*30); let t=0;
  game.speed=1;
  for(;t<ticks&&game.phase==='battle';t++) api.updateBattle(1/30);
  const pc=game.commanders.player, ec=game.commanders.enemy; let winner;
  if(ec.dead&&!pc.dead) winner='player'; else if(pc.dead&&!ec.dead) winner='enemy'; else if(pc.dead&&ec.dead) winner='draw';
  else if(alive('enemy')===0&&alive('player')>0) winner='player'; else if(alive('player')===0&&alive('enemy')>0) winner='enemy';
  else { const diff=hpSum('player')-hpSum('enemy'); winner=Math.abs(diff)<80?'draw':(diff>0?'player':'enemy'); }
  return {winner,phase:game.phase,ticks:t,elapsed:+game.elapsed.toFixed(4),hp:{player:Math.round(hpSum('player')),enemy:Math.round(hpSum('enemy'))},hpDiff:Math.round(hpSum('player')-hpSum('enemy')),cmdDead:{player:pc.dead,enemy:ec.dead},alive:{player:alive('player'),enemy:alive('enemy')},runtime:{p:game.agentRuntime.player?.rejectedBatches,e:game.agentRuntime.enemy?.rejectedBatches}};
}
// determinism: same match twice
for(let i=0;i<2;i++) console.log('repeat',i,JSON.stringify(run({playerKey:'muse071',enemyKey:'apex',seed:357108,seconds:60})));
// official seed and duration sweep
for(const opponent of ['minimax','muse071']){
  for(const seconds of [60,120,240]){
    for(const candSide of ['player','enemy']){
      const out=run({playerKey:candSide==='player'?'apex':opponent, enemyKey:candSide==='enemy'?'apex':opponent, seed:991200, seconds});
      const candHp=out.hp[candSide]; const oppHp=out.hp[candSide==='player'?'enemy':'player'];
      console.log(JSON.stringify({opponent,seconds,candSide,winner:out.winner,candDelta:candHp-oppHp,phase:out.phase,ticks:out.ticks,commanderDead:out.cmdDead,alive:out.alive,runtime:out.runtime}));
    }
  }
}
