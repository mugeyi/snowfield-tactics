import { injectStrategy, runMatch } from 'file:///D:/workspace/_snowfield_review_20261214/repo/agent-kit/sim/harness.mjs';
const base='D:/workspace/_snowfield_review_20261214/repo/agent-kit/strategies/';
injectStrategy('apex', base+'chatgpt-apex-4.0.0.mjs');
injectStrategy('muse071', base+'muse-v2-agent-0.7.1.mjs');
injectStrategy('minimax', base+'minimax-v2-agent-2.0.0.mjs');
function run(label){
  const r=runMatch({playerKey:'muse071', enemyKey:'apex', seed:357108, maxTime:60});
  console.log(label, 'winner', r.winner, 'hpDiff(candidate enemy - opponent player)', r.hpSum.enemy-r.hpSum.player, 'hp',JSON.stringify(r.hpSum),'duration',r.duration,'end',r.endReason);
}
for(let i=0;i<3;i++) run('repeat'+i);
for(let i=0;i<3;i++){ const r=runMatch({playerKey:'apex', enemyKey:'muse071', seed:357108, maxTime:60}); console.log('candidate player', 'winner',r.winner,'hpDiff',r.hpSum.player-r.hpSum.enemy,'duration',r.duration); }
for(let i=0;i<2;i++){ const r=runMatch({playerKey:'muse071', enemyKey:'apex', seed:357108, maxTime:60}); console.log('candidate enemy after other-side', 'winner', r.winner, 'hpDiff', r.hpSum.enemy-r.hpSum.player, 'duration', r.duration); }
