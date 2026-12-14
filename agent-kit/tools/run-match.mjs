#!/usr/bin/env node
// 单场对局（tick-exact 评测器）：
//   node tools/run-match.mjs <策略A.mjs> <策略B.mjs> [seed] [seconds] [options]
// A 为蓝方（player），B 为红方（enemy）。等阵容默认 枪15/刀10/弓12/枪骑8/弓骑5。
// 默认是 cutoff：60 秒 = 1800 tick。
// 选项：
//   --mode=cutoff|native      默认 cutoff
//   --safety-ticks=N          native 模式必填；达到上限仍无引擎结果则标记为未完成
//   --jsonl=<path>            把完整结果 JSON 写到一行
// 例：
//   node tools/run-match.mjs strategies/template-agent.mjs strategies/muse-v2-agent-0.3.0.mjs 12345
//   node tools/run-match.mjs A.mjs B.mjs 12345 --mode=native --safety-ticks=18000
import fs from 'node:fs';
import path from 'node:path';
import { runMatch, secondsToTicks } from '../sim/evaluator.mjs';

function usage() {
  console.error('用法: node tools/run-match.mjs <策略A.mjs> <策略B.mjs> [seed=1] [seconds=60] [--mode=cutoff|native] [--safety-ticks=N] [--jsonl=path]');
  console.error('cutoff 模式用 seconds（默认 60）得到精确 tick 上限；native 模式必须用 --safety-ticks，不能再用 seconds。');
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

let parsed;
try {
  parsed = parseFlags(process.argv.slice(2), new Set(['mode', 'safety-ticks', 'jsonl']));
} catch (error) {
  console.error(error.message);
  usage();
  process.exit(2);
}
const { positional, flags } = parsed;
if (positional.length < 2 || positional.length > 4) {
  usage();
  process.exit(2);
}
const [fileA, fileB, seedArg, secondsArg] = positional;
const mode = flags.mode === undefined ? 'cutoff' : flags.mode;
if (mode !== 'cutoff' && mode !== 'native') {
  console.error('--mode must be cutoff or native');
  usage();
  process.exit(2);
}
let maxTicks;
let safetyTicks;
try {
  if (mode === 'cutoff') {
    if (flags['safety-ticks'] !== undefined) throw new Error('--safety-ticks is only valid with --mode=native');
    const seconds = secondsArg === undefined ? 60 : Number(secondsArg);
    maxTicks = secondsToTicks(seconds);
  } else {
    if (secondsArg !== undefined) throw new Error('native mode does not take positional seconds; use --safety-ticks=N');
    if (flags['safety-ticks'] === undefined) throw new Error('native mode requires --safety-ticks=N');
    const raw = flags['safety-ticks'];
    if (!/^\d+$/.test(raw) || Number(raw) < 1) throw new Error('--safety-ticks must be a positive integer');
    safetyTicks = Number(raw);
  }
  const seed = seedArg === undefined ? 1 : Number(seedArg);
  if (!Number.isFinite(seed)) throw new Error('seed must be a finite number');
  const jsonlPath = flags.jsonl === undefined ? null : path.resolve(flags.jsonl);
  const result = runMatch({
    playerFile: path.resolve(fileA),
    enemyFile: path.resolve(fileB),
    seed,
    mode,
    ...(mode === 'cutoff' ? { maxTicks } : { safetyTicks }),
  });
  if (jsonlPath) {
    fs.mkdirSync(path.dirname(jsonlPath), { recursive: true });
    fs.writeFileSync(jsonlPath, JSON.stringify(result) + '\n');
  }

  const s = result.config.strategies;
  const label = (strategy) => `${strategy.name || strategy.path}${strategy.version ? ' v' + strategy.version : ''}`;
  const nameA = `${label(s.player)}（蓝）`;
  const nameB = `${label(s.enemy)}（红）`;
  console.log(`${nameA} vs ${nameB}  seed=${seed}`);
  console.log(`评测器: ${result.evaluator.id} v${result.evaluator.version}  模式=${result.termination.mode}  ` +
    (mode === 'cutoff' ? `上限=${maxTicks} tick（${maxTicks / 30}s）` : `安全上限=${safetyTicks} tick`));
  console.log(`结束: ${result.termination.source} (${result.termination.reason})  tick=${result.termination.actualTick}  elapsed=${result.termination.elapsedSeconds.toFixed(6)}s`);
  console.log(`结果摘要: ${result.resultDigest.algorithm}:${result.resultDigest.value}`);
  if (result.termination.eligibleForStrength) {
    const w = result.outcome.winner;
    console.log(`胜者: ${w === 'player' ? nameA : w === 'enemy' ? nameB : w === 'draw' ? '平局' : '未知'}  裁决来源=${result.outcome.primarySource}  原因=${result.outcome.endReason}`);
    if (result.engineResult) {
      console.log(`引擎原始结果: ${result.engineResult.outcome} (${result.engineResult.winner})  ${result.engineResult.reason}`);
    }
    console.log(`评测器裁决: ${result.evaluatorResult.winner} (${result.evaluatorResult.reason})` +
      (result.outcome.conflict ? '  [与引擎原始结果冲突，已同时保留]' : ''));
    if (result.outcome.specialCases.length) console.log('特殊情形: ' + result.outcome.specialCases.join(', '));
    const hp = result.finalState;
    console.log(`存活: 蓝 ${hp.survivors.player} / 红 ${hp.survivors.enemy}`);
    console.log(`生命(非主帅存活): 蓝 raw=${hp.hpRaw.player} display=${hp.hpDisplay.player} / 红 raw=${hp.hpRaw.enemy} display=${hp.hpDisplay.enemy}`);
    console.log(`主帅: 蓝 ${hp.commanders.player.dead ? '阵亡' : '存活 hp=' + hp.commanders.player.hpDisplay} / 红 ${hp.commanders.enemy.dead ? '阵亡' : '存活 hp=' + hp.commanders.enemy.hpDisplay}`);
    for (const [zh, side] of [['蓝', 'player'], ['红', 'enemy']]) {
      const cs = result.combatStats[side] || {};
      const rt = result.runtime[side] || {};
      const arrow = cs.shots ? `${cs.hits || 0}/${cs.shots}（${((cs.hits || 0) / cs.shots * 100).toFixed(0)}%）` : '0/0';
      console.log(`${zh}: 决策 ${rt.decisions} 次, 执行命令 ${rt.acceptedCommands} 条（主帅令 ${rt.commanderOrders}）, 被拒批次 ${rt.rejectedBatches}, 错误 ${rt.errors}` +
        (rt.lastError ? `（最近错误: ${rt.lastError}）` : '') +
        `; 格挡 ${cs.blocks || 0}, 破防 ${cs.guardBreaks || 0}, 拒马 ${cs.braces || 0}, 侧背击 ${cs.flankHits || 0}, 护主分担 ${cs.guardRedirects || 0}, 箭命中 ${arrow}`);
    }
    if ((result.runtime.player.rejectedBatches || 0) + (result.runtime.enemy.rejectedBatches || 0) > 0) {
      console.log('警告: 存在被拒批次 —— 整批原子校验，一条命令非法则整批不执行。先修协议错误再谈战术。');
    }
  } else {
    console.log('未完成/不计入可信强度统计： ' + (result.termination.error || result.termination.reason));
    if (result.termination.asyncSides && result.termination.asyncSides.length) {
      console.log('不支持异步 decide（返回 Promise）： ' + result.termination.asyncSides.join('/') + '。本评测器只支持受信任的同步策略。');
    }
    process.exitCode = 1;
  }
  if (jsonlPath) console.log('完整结果 JSON 已写入: ' + jsonlPath);
} catch (error) {
  console.error(error && error.stack || error);
  process.exit(2);
}
