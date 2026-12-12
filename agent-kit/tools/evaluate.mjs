#!/usr/bin/env node
// 镜像评估：node tools/evaluate.mjs <你的策略.mjs> [种子数=10] [起始种子=10000] [seconds=60]
// 对当前强度梯队 6 个对手（MiniMax 2.0.0/Muse 0.7.1/DeepSeek 1.1.0/Gemini 2.7.0/Muse 0.7.0/Adaptive）
// 各打 种子数×2 场（每种子红蓝互换），等阵容，打印胜-平-负表。接近的对局请用 20 种子=40 场。
// 例：node tools/evaluate.mjs strategies/template-agent.mjs 10 10000
// 评估卫生：调参用一组种子、汇报用另一组没见过的种子（改起始种子即可），不要对着固定种子过拟合。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { injectStrategy, mirrored } from '../sim/harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [file, seedsArg, startArg, secondsArg] = process.argv.slice(2);
if (!file) {
  console.error('用法: node tools/evaluate.mjs <你的策略.mjs> [种子数=10] [起始种子=10000] [seconds=60]');
  process.exit(2);
}
const seedCount = seedsArg === undefined ? 10 : Number(seedsArg);
const startSeed = startArg === undefined ? 10000 : Number(startArg);
const seconds = secondsArg === undefined ? 60 : Number(secondsArg);
const seeds = Array.from({ length: seedCount }, (_, i) => startSeed + i);

const candidate = injectStrategy('candidate', path.resolve(file));
console.log(`评估 ${candidate.meta.name} v${candidate.meta.version}（协议 V${candidate.meta.protocolVersion || 1}）`);
console.log(`阵容 枪15/刀10/弓12/枪骑8/弓骑5 等阵容镜像，每对手 ${seedCount} 种子×2 边=${seedCount * 2} 场，${seconds}s 上限，种子 ${startSeed}–${startSeed + seedCount - 1}\n`);

const opponents = [
  ['minimax-2.0.0', 'strategies/minimax-v2-agent-2.0.0.mjs'],
  ['muse-0.7.1', 'strategies/muse-v2-agent-0.7.1.mjs'],
  ['deepseek-warlord-1.1.0', 'strategies/deepseek-warlord-1.1.0.mjs'],
  ['gemini-2.7.0', 'strategies/gemini-v2-agent-2.7.0.mjs'],
  ['muse-0.7.0', 'strategies/muse-v2-agent-0.7.0.mjs'],
  ['adaptive-v2', 'strategies/adaptive-v2.mjs'],
];

let totW = 0, totD = 0, totL = 0, totRejected = 0;
console.log('对手                胜-平-负   得分率  生命差/场  斩将  己帅亡  均时长  存活我/敌  拒马/场  箭命中  被拒批');
for (const [key, rel] of opponents) {
  const oppFile = path.join(HERE, '..', rel);
  if (!fs.existsSync(oppFile)) { console.log(`${key}: 文件缺失，跳过`); continue; }
  const mod = injectStrategy(key, oppFile);
  const { summary: s } = mirrored('candidate', key, seeds, seconds);
  totW += s.w; totD += s.d; totL += s.l; totRejected += s.rejected;
  const label = `${mod.meta.name} v${mod.meta.version}`.padEnd(28);
  console.log(`${label}${s.w}-${s.d}-${s.l}     ${s.score.toFixed(3)}   ${s.avgHpDiff >= 0 ? '+' : ''}${s.avgHpDiff}      ${s.cmdrKills}/${s.n}   ${s.cmdrDeaths}/${s.n}    ${s.avgDuration}s   ${s.avgSurvOwn}/${s.avgSurvFoe}    ${s.bracesOwn}     ${s.arrowHitOwn === null ? '-' : (s.arrowHitOwn * 100).toFixed(0) + '%'}     ${s.rejected}`);
}
const total = totW + totD + totL;
console.log(`\n总计 ${totW}-${totD}-${totL}（${total} 场）得分率 ${total ? ((totW + 0.5 * totD) / total).toFixed(3) : '-'}，被拒批次合计 ${totRejected}（应为 0）`);
