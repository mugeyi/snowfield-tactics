// 对局 harness：把策略 .mjs 文件注入游戏注册表并无头运行对局。
// 与网页版相同的快照构建、批次校验与命令执行路径；同种子可复现。
import fs from 'node:fs';
import path from 'node:path';
import { loadGame } from './loader.mjs';

// 默认评估阵容（等阵容镜像评估的通行配置；网页版默认编军是 spear8/sword4/archer6/lancer2/horsearcher1，军费 2000）
export const ROSTER = { spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5 };
export const FORMATIONS = { spear: 'line', sword: 'line', archer: 'line', lancer: 'wedge', horsearcher: 'loose' };

const { api, game, stepFrame, sandbox } = loadGame();
export { api, game };

// 读取一个单文件零导入策略模块（export const meta + export function decide）。
// 与网页版上传加载器相同的约束：不允许 import，meta/decide 必须导出。
export function loadStrategySource(file) {
  let src = fs.readFileSync(file, 'utf8');
  if (/^\s*import\s/m.test(src)) {
    throw new Error(`${file}: 策略必须是单文件零导入（发现 import 语句）。请把辅助函数内联进同一文件。`);
  }
  src = src.replace(/export\s+const\s+meta/, 'const meta')
           .replace(/export\s+let\s+meta/, 'let meta')
           .replace(/export\s+function\s+decide/, 'function decide')
           .replace(/export\s+const\s+decide/, 'const decide')
           .replace(/export\s*\{[^}]*\};?/g, '');
  const factory = new Function(src + '\nreturn { meta, decide };');
  const mod = factory();
  if (!mod.meta || typeof mod.decide !== 'function') {
    throw new Error(`${file}: 必须导出 meta 对象与 decide(snapshot, context) 函数。`);
  }
  return mod;
}

// 把策略文件注册进游戏（key 任意唯一字符串；重复注册同 key 会替换）。
export function injectStrategy(key, file) {
  const mod = loadStrategySource(file);
  const list = sandbox.SnowfieldStrategies.list;
  const entry = {
    key, file: path.basename(file),
    displayName: mod.meta.name || key,
    meta: mod.meta, custom: true, decide: mod.decide,
  };
  const existing = list.findIndex((s) => s.key === key);
  if (existing >= 0) list[existing] = entry; else list.push(entry);
  return mod;
}

function hpSum(side) {
  return game.units.filter((u) => u.side === side && u.type !== 'commander' && !u.dead)
    .reduce((s, u) => s + u.hp, 0);
}
function alive(side) {
  return game.units.filter((u) => u.side === side && u.type !== 'commander' && !u.dead).length;
}

// 运行一局：playerKey（蓝）vs enemyKey（红）。maxTime 到时按剩余生命裁决（差 <80 判平），
// 与既往评估协议一致；主帅阵亡/全军覆没立即结束（与网页版胜负规则一致）。
export function runMatch({ playerKey, enemyKey, seed = 1, roster = ROSTER, enemyRoster = null, maxTime = 60 }) {
  game.roster = { ...roster };
  game.enemyRoster = { ...(enemyRoster || roster) };
  game.formations = { ...FORMATIONS };
  game.enemyFormations = { ...FORMATIONS };
  game.seed = seed;
  api.setController('player', 'strategy:' + playerKey);
  api.setController('enemy', 'strategy:' + enemyKey);
  api.startBattle();
  game.speed = 8; // 无头加速；模拟步长仍为固定 1/30s，结果与 1x 一致
  let guard = 0;
  while (game.phase === 'battle' && game.elapsed < maxTime && guard++ < 30 * maxTime * 2) {
    stepFrame();
  }
  const pCmd = game.commanders.player, eCmd = game.commanders.enemy;
  let winner, endReason;
  if (eCmd.dead && !pCmd.dead) { winner = 'player'; endReason = 'enemy-commander-dead'; }
  else if (pCmd.dead && !eCmd.dead) { winner = 'enemy'; endReason = 'player-commander-dead'; }
  else if (pCmd.dead && eCmd.dead) { winner = 'draw'; endReason = 'both-commanders-dead'; }
  else if (alive('enemy') === 0 && alive('player') > 0) { winner = 'player'; endReason = 'enemy-army-wiped'; }
  else if (alive('player') === 0 && alive('enemy') > 0) { winner = 'enemy'; endReason = 'player-army-wiped'; }
  else {
    const diff = hpSum('player') - hpSum('enemy');
    winner = Math.abs(diff) < 80 ? 'draw' : (diff > 0 ? 'player' : 'enemy');
    endReason = 'time-cap-hp-judged';
  }
  const rt = (s) => {
    const r = game.agentRuntime[s];
    return r ? {
      decisions: r.decisions, accepted: r.acceptedCommands,
      commanderOrders: r.commanderOrders, rejectedBatches: r.rejectedBatches,
      errors: r.errors, lastError: r.lastError,
    } : null;
  };
  return {
    seed, playerKey, enemyKey, winner, endReason,
    duration: +Math.min(game.elapsed, maxTime).toFixed(1),
    survivors: { player: alive('player'), enemy: alive('enemy') },
    hpSum: { player: Math.round(hpSum('player')), enemy: Math.round(hpSum('enemy')) },
    commander: {
      playerDead: pCmd.dead, enemyDead: eCmd.dead,
      playerHp: Math.round(Math.max(0, pCmd.hp)), enemyHp: Math.round(Math.max(0, eCmd.hp)),
    },
    combatStats: JSON.parse(JSON.stringify(game.combatStats)),
    runtime: { player: rt('player'), enemy: rt('enemy') },
  };
}

// 镜像评估：candidateKey 对 oppKey，每个种子红蓝各打一场。
export function mirrored(candidateKey, oppKey, seeds, maxTime = 60) {
  const matches = [];
  for (const seed of seeds) {
    matches.push({ ...runMatch({ playerKey: candidateKey, enemyKey: oppKey, seed, maxTime }), opp: oppKey, candSide: 'player' });
    matches.push({ ...runMatch({ playerKey: oppKey, enemyKey: candidateKey, seed, maxTime }), opp: oppKey, candSide: 'enemy' });
  }
  return { summary: summarize(matches), matches };
}

export function summarize(matches) {
  const w = matches.filter((m) => m.winner === m.candSide).length;
  const d = matches.filter((m) => m.winner === 'draw').length;
  const l = matches.length - w - d;
  const avg = (f) => +(matches.reduce((s, m) => s + f(m), 0) / matches.length).toFixed(2);
  const foe = (m) => (m.candSide === 'player' ? 'enemy' : 'player');
  const stat = (m, side, k) => (m.combatStats[side] && m.combatStats[side][k]) || 0;
  return {
    n: matches.length, w, d, l,
    score: +((w + 0.5 * d) / matches.length).toFixed(3),
    cmdrKills: matches.filter((m) => m.commander[foe(m) + 'Dead']).length,
    cmdrDeaths: matches.filter((m) => m.commander[m.candSide + 'Dead']).length,
    avgDuration: avg((m) => m.duration),
    avgHpDiff: Math.round(matches.reduce((a,m)=>a+(m.hpSum[m.candSide]-m.hpSum[foe(m)]),0)/matches.length),
    avgSurvOwn: avg((m) => m.survivors[m.candSide]),
    avgSurvFoe: avg((m) => m.survivors[foe(m)]),
    bracesOwn: avg((m) => stat(m, m.candSide, 'braces')),
    guardRedirectsOwn: avg((m) => stat(m, m.candSide, 'guardRedirects')),
    flankOwn: avg((m) => stat(m, m.candSide, 'flankHits')),
    blocksOwn: avg((m) => stat(m, m.candSide, 'blocks')),
    arrowHitOwn: (() => {
      const s = matches.reduce((a, m) => a + stat(m, m.candSide, 'shots'), 0);
      const h = matches.reduce((a, m) => a + stat(m, m.candSide, 'hits'), 0);
      return s ? +(h / s).toFixed(3) : null;
    })(),
    rejected: matches.reduce((s, m) => s + (m.runtime.player?.rejectedBatches || 0) + (m.runtime.enemy?.rejectedBatches || 0), 0),
    errors: matches.reduce((s, m) => s + (m.runtime.player?.errors || 0) + (m.runtime.enemy?.errors || 0), 0),
  };
}
