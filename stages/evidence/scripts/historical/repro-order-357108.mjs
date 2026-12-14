import { injectStrategy, runMatch } from 'file:///D:/workspace/_snowfield_review_20261214/repo/agent-kit/sim/harness.mjs';
const base='D:/workspace/_snowfield_review_20261214/repo/agent-kit/strategies/';
injectStrategy('apex', base+'chatgpt-apex-4.0.0.mjs');
injectStrategy('muse070', base+'muse-v2-agent-0.7.0.mjs');
const seen=new Map();
for(let i=0;i<8;i++){
  const r=runMatch({playerKey:'muse070', enemyKey:'apex', seed:357108, maxTime:60});
  const diff=r.hpSum.enemy-r.hpSum.player;
  console.log('iter',i,'winner',r.winner,'diff',diff,'hp',JSON.stringify(r.hpSum),'duration',r.duration);
  seen.set(diff,(seen.get(diff)||0)+1);
}
console.log([...seen.entries()]);
