import { injectStrategy, runMatch, game } from 'file:///D:/workspace/_snowfield_review_20261214/repo/agent-kit/sim/harness.mjs';
const base='D:/workspace/_snowfield_review_20261214/repo/agent-kit/strategies/';
injectStrategy('apex', base+'chatgpt-apex-4.0.0.mjs');
injectStrategy('muse070', base+'muse-v2-agent-0.7.0.mjs');
for(let i=0;i<6;i++){
  const r=runMatch({playerKey:'muse070', enemyKey:'apex', seed:357108, maxTime:60});
  console.log('iter',i,'tick',game.tick,'elapsed',game.elapsed.toFixed(6),'diff',r.hpSum.enemy-r.hpSum.player,'acc',game.simulationAccumulator);
}
