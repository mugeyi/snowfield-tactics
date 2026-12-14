#!/usr/bin/env node
// 镜像评估（tick-exact 评测器）：
//   node tools/evaluate.mjs <你的策略.mjs> [种子数=10] [起始种子=10000] [seconds=60] [options]
// 对当前强度梯队 6 个对手，每种 种子数×2 场（每种子红蓝互换）。
// 默认 cutoff：seconds=60 → 恰好 1800 tick。native 模式必须用 --safety-ticks。
// 选项：
//   --mode=cutoff|native
//   --safety-ticks=N         native 模式必填；不能用 positional seconds
//   --jsonl=<path>           写出全部逐场完整结果
// 例：
//   node tools/evaluate.mjs strategies/template-agent.mjs 10 10000
//   node tools/evaluate.mjs strategies/template-agent.mjs 10 10000 60
//   node tools/evaluate.mjs strategies/template-agent.mjs 10 10000 --mode=native --safety-ticks=18000
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EVALUATOR_ID, EVALUATOR_VERSION, TICKS_PER_SECOND,
  inspectStrategy, runMirrored, secondsToTicks,
} from '../sim/evaluator.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function usage() {
  console.error('用法: node tools/evaluate.mjs <你的策略.mjs> [种子数=10] [起始种子=10000] [seconds=60] [--mode=cutoff|native] [--safety-ticks=N] [--jsonl=path]');
  console.error('cutoff 模式用 seconds（默认 60）；native 模式必须用 --safety-ticks，不能再用 seconds。');
}
function parseFlags(argv, allowed) {
  const positional = [];
  const flags = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const at = arg.indexOf('=');
    if (at < 0) throw new Error('flag must be --name=value: ' + arg);
    const key = arg.slice(2, at);
    if (!allowed.has(key)) throw new Error('unknown flag: --' + key);
    flags[key] = arg.slice(at + 1);
  }
  return { positional, flags };
}
function labelOf(meta) {
  return `${meta.name || meta.id || 'strategy'}${meta.version ? ' v' + meta.version : ''}`;
}
function fmt(value, digits = 2, signed = false) {
  if (value === null || value === undefined) return '-';
  const text = signed && value > 0 ? '+' + value : String(value);
  return digits === null ? text : Number(value).toFixed(digits);
}

let parsed;
try {
  parsed = parseFlags(process.argv.slice(2), new Set(['mode', 'safety-ticks', 'jsonl']));
} catch (error) {
  console.error(error.message);
  usage();
  process.exit(2);
}
const { positional, flags } = parsed;
const [file, seedsArg, startArg, secondsArg] = positional;
if (!file || positional.length > 4) {
  usage();
  process.exit(2);
}
const mode = flags.mode === undefined ? 'cutoff' : flags.mode;
if (mode !== 'cutoff' && mode !== 'native') {
  console.error('--mode must be cutoff or native');
  usage();
  process.exit(2);
}

try {
  const seedCount = seedsArg === undefined ? 10 : Number(seedsArg);
  const startSeed = startArg === undefined ? 10000 : Number(startArg);
  if (!Number.isInteger(seedCount) || seedCount < 1) throw new Error('种子数必须为正整数');
  if (!Number.isInteger(startSeed)) throw new Error('起始种子必须为整数');
  const seeds = Array.from({ length: seedCount }, (_, i) => startSeed + i);
  let maxTicks;
  let safetyTicks;
  if (mode === 'cutoff') {
    if (flags['safety-ticks'] !== undefined) throw new Error('--safety-ticks is only valid with --mode=native');
    maxTicks = secondsToTicks(secondsArg === undefined ? 60 : Number(secondsArg));
  } else {
    if (secondsArg !== undefined) throw new Error('native mode does not take positional seconds; use --safety-ticks=N');
    if (flags['safety-ticks'] === undefined) throw new Error('native mode requires --safety-ticks=N');
    const raw = flags['safety-ticks'];
    if (!/^\d+$/.test(raw) || Number(raw) < 1) throw new Error('--safety-ticks must be a positive integer');
    safetyTicks = Number(raw);
  }
  const jsonlPath = flags.jsonl === undefined ? null : path.resolve(flags.jsonl);

  const candidateFile = path.resolve(file);
  const candidateInfo = inspectStrategy(candidateFile);
  console.log(`评估 ${labelOf(candidateInfo.meta)}（协议 V${candidateInfo.identity.protocolVersion}）`);
  console.log(`评测器 ${EVALUATOR_ID} v${EVALUATOR_VERSION}；模式 ${mode}` +
    (mode === 'cutoff'
      ? `；精确上限 ${maxTicks} tick（${(maxTicks / TICKS_PER_SECOND).toFixed(3)} s）`
      : `；安全上限 ${safetyTicks} tick，引擎自行结束时优先采用引擎结果`));
  console.log(`默认阵容 枪15/刀10/弓12/枪骑8/弓骑5，双方相同并红蓝镜像；每对手 ${seedCount} 种子×2 边=${seedCount * 2} 场，种子 ${startSeed}–${startSeed + seedCount - 1}\n`);

  const opponents = [
    ['minimax-2.0.0', 'strategies/minimax-v2-agent-2.0.0.mjs'],
    ['muse-0.7.1', 'strategies/muse-v2-agent-0.7.1.mjs'],
    ['deepseek-warlord-1.1.0', 'strategies/deepseek-warlord-1.1.0.mjs'],
    ['gemini-2.7.0', 'strategies/gemini-v2-agent-2.7.0.mjs'],
    ['muse-0.7.0', 'strategies/muse-v2-agent-0.7.0.mjs'],
    ['adaptive-v2', 'strategies/adaptive-v2.mjs'],
  ];

  console.log('对手                          胜-平-负   得分率  生命差/场  斩将/场  己帅亡/场  均时长  存活我/敌  拒马/场  箭命中  被拒批  有效/总');
  let totW = 0, totD = 0, totL = 0, totEligible = 0, totExcluded = 0, totRejected = 0;
  let globalBatchIndex = 0;
  const allEntries = [];
  for (const [key, rel] of opponents) {
    const oppFile = path.join(HERE, '..', rel);
    if (!fs.existsSync(oppFile)) {
      console.log(`${labelOf({ name: key })}: 文件缺失，跳过`);
      continue;
    }
    const info = inspectStrategy(oppFile);
    const { entries, summary: s } = runMirrored({
      candidateFile, opponentFile: oppFile, seeds,
      ...(mode === 'cutoff' ? { maxTicks } : { safetyTicks }),
      batchIndexStart: globalBatchIndex,
      runMeta: { opponentKey: key },
    });
    globalBatchIndex += entries.length;
    allEntries.push(...entries);
    totW += s.w; totD += s.d; totL += s.l;
    totEligible += s.eligible; totExcluded += s.excluded; totRejected += s.rejected;
    const label = labelOf(info.meta).padEnd(30);
    const score = s.score === null ? '-' : s.score.toFixed(3);
    const hp = s.avgHpDiff === null ? '-' : (s.avgHpDiff >= 0 ? '+' : '') + s.avgHpDiff.toFixed(2);
    const wdl = s.eligible ? `${s.w}-${s.d}-${s.l}` : '-';
    console.log(
      `${label}  ${wdl.padEnd(9)}  ${score.padEnd(7)}  ${hp.padEnd(10)}  ` +
      `${s.eligible ? `${s.cmdrKills}/${s.eligible}` : '-'}`.padEnd(8) + '  ' +
      `${s.eligible ? `${s.cmdrDeaths}/${s.eligible}` : '-'}`.padEnd(9) + '  ' +
      `${s.avgDuration === null ? '-' : s.avgDuration.toFixed(1) + 's'}`.padEnd(7) + '  ' +
      `${s.avgSurvOwn === null ? '-' : s.avgSurvOwn.toFixed(1)}/${s.avgSurvFoe === null ? '-' : s.avgSurvFoe.toFixed(1)}`.padEnd(10) + '  ' +
      `${fmt(s.bracesOwn)}`.padEnd(7) + '  ' +
      `${s.arrowHitOwn === null ? '-' : (s.arrowHitOwn * 100).toFixed(0) + '%'}`.padEnd(6) + '  ' +
      `${s.rejected}`.padEnd(6) + '  ' +
      `${s.eligible}/${s.n}`
    );
    if (s.excluded) {
      console.log(`  注意: ${s.excluded} 场未计入该对手的有效战绩（${JSON.stringify(s.excludedBy)}）`);
    }
  }
  const total = totEligible + totExcluded;
  const totalScore = totEligible ? ((totW + 0.5 * totD) / totEligible).toFixed(3) : '-';
  console.log(`\n总计 ${totW}-${totD}-${totL}（有效 ${totEligible} 场，排除 ${totExcluded} 场，运行 ${total} 场）` +
    ` 得分率 ${totalScore}，被拒批次合计 ${totRejected}`);
  if (totExcluded) {
    console.log(`警告: 有 ${totExcluded} 场异常/未完成，未计入正常强度统计。`);
    process.exitCode = 1;
  }
  if (jsonlPath) {
    fs.mkdirSync(path.dirname(jsonlPath), { recursive: true });
    fs.writeFileSync(jsonlPath, allEntries.map((entry) => JSON.stringify(entry.result)).join('\n') + (allEntries.length ? '\n' : ''));
    console.log('逐场完整结果 JSONL 已写入: ' + jsonlPath);
  }
} catch (error) {
  console.error(error && error.stack || error);
  process.exit(2);
}
