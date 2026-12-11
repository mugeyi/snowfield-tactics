#!/usr/bin/env node
// 单场对局：node tools/run-match.mjs <策略A.mjs> <策略B.mjs> [seed] [seconds]
// A 为蓝方（player），B 为红方（enemy）。等阵容（枪15/刀10/弓12/枪骑8/弓骑5）。
// 例：node tools/run-match.mjs strategies/template-agent.mjs strategies/muse-v2-agent-0.3.0.mjs 12345
import path from 'node:path';
import { injectStrategy, runMatch } from '../sim/harness.mjs';

const [fileA, fileB, seedArg, secondsArg] = process.argv.slice(2);
if (!fileA || !fileB) {
  console.error('用法: node tools/run-match.mjs <策略A.mjs> <策略B.mjs> [seed=1] [seconds=60]');
  process.exit(2);
}
const seed = seedArg === undefined ? 1 : Number(seedArg);
const seconds = secondsArg === undefined ? 60 : Number(secondsArg);

const modA = injectStrategy('candidate-a', path.resolve(fileA));
const modB = injectStrategy('candidate-b', path.resolve(fileB));
const r = runMatch({ playerKey: 'candidate-a', enemyKey: 'candidate-b', seed, maxTime: seconds });

const nameA = `${modA.meta.name} v${modA.meta.version}（蓝）`;
const nameB = `${modB.meta.name} v${modB.meta.version}（红）`;
console.log(`${nameA} vs ${nameB}  seed=${seed}  上限=${seconds}s`);
console.log(`胜者: ${r.winner === 'player' ? nameA : r.winner === 'enemy' ? nameB : '平局'}  结束方式: ${r.endReason}  时长: ${r.duration}s`);
console.log(`存活: 蓝 ${r.survivors.player}（生命和 ${r.hpSum.player}） / 红 ${r.survivors.enemy}（生命和 ${r.hpSum.enemy}）`);
console.log(`主帅: 蓝 ${r.commander.playerDead ? '阵亡' : '存活 hp=' + r.commander.playerHp} / 红 ${r.commander.enemyDead ? '阵亡' : '存活 hp=' + r.commander.enemyHp}`);
for (const [label, side] of [['蓝', 'player'], ['红', 'enemy']]) {
  const cs = r.combatStats[side] || {};
  const rt = r.runtime[side] || {};
  const arrow = cs.shots ? `${cs.hits || 0}/${cs.shots}（${((cs.hits || 0) / cs.shots * 100).toFixed(0)}%）` : '0/0';
  console.log(`${label}: 决策 ${rt.decisions} 次, 执行命令 ${rt.accepted} 条（主帅令 ${rt.commanderOrders}）, 被拒批次 ${rt.rejectedBatches}` +
    (rt.lastError ? `（最近错误: ${rt.lastError}）` : '') +
    `; 格挡 ${cs.blocks || 0}, 破防 ${cs.guardBreaks || 0}, 拒马 ${cs.braces || 0}, 侧背击 ${cs.flankHits || 0}, 护主分担 ${cs.guardRedirects || 0}, 箭命中 ${arrow}`);
}
if ((r.runtime.player?.rejectedBatches || 0) + (r.runtime.enemy?.rejectedBatches || 0) > 0) {
  console.log('警告: 存在被拒批次 —— 整批原子校验，一条命令非法则整批不执行。先修协议错误再谈战术。');
}
