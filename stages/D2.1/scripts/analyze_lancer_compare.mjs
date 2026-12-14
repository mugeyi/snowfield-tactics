// D2.1 small-scale tactical comparison from saved before/after telemetry.
// No matches are run here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.resolve(HERE, '..');
const RAW = path.join(BASE, 'raw');
const OUT = path.join(BASE, 'analysis');
const cases = [
  'C2-minimax-2.0.0-992101-player',
  'C2-minimax-2.0.0-992104-player',
  'C2-minimax-2.0.0-992104-enemy',
  'C2-minimax-2.0.0-992100-player',
];
const stat = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return { n: xs.length, min: s[0], median: (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2, mean: Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2)), max: s[s.length - 1] };
};
const sideSums = (obj) => Number(obj.player || 0) + Number(obj.enemy || 0);
function metrics(raw) {
  const t = raw.telemetry;
  const attemptIntervals = [], impactIntervals = [], postImpactToNextAttempt = [];
  for (const p of t.perLancer) {
    for (let i = 1; i < p.attempts.length; i++) attemptIntervals.push(p.attempts[i] - p.attempts[i - 1]);
    for (let i = 1; i < p.impacts.length; i++) impactIntervals.push(p.impacts[i] - p.impacts[i - 1]);
    for (const hit of p.impacts) {
      const next = p.attempts.find((tick) => tick > hit);
      if (next !== undefined) postImpactToNextAttempt.push(next - hit);
    }
  }
  return {
    actualTick: raw.actualTick, elapsedSeconds: raw.elapsedSeconds, terminationSource: raw.terminationSource,
    winner: raw.outcome.winner, endReason: raw.outcome.endReason, conflict: raw.outcome.conflict,
    rawHp: raw.finalState.hpRaw, rawPlayerMinusEnemy: Number((raw.finalState.hpRaw.player - raw.finalState.hpRaw.enemy).toFixed(6)),
    survivors: raw.finalState.survivors,
    attempts: t.attemptEventsTotal, impacts: t.impactEventsTotal, bracedImpacts: t.braceEventsTotal,
    unbracedImpacts: t.unbracedImpactEvents,
    attemptsBySide: t.chargeAttemptsByLancerSide, impactsBySide: t.impactEventsByLancerSide,
    lancerInitial: t.lancerInitialCount, lancerAlive: t.lancerFinalAlive, lancerHp: t.lancerHp, lancerHpLost: t.lancerHpLost,
    attemptIntervals: stat(attemptIntervals), impactIntervals: stat(impactIntervals), postImpactToNextAttempt: stat(postImpactToNextAttempt),
    timingIntegrity: {
      attemptCountMatchesFinalCounters: sideSums(t.chargeAttemptsByLancerSide) === t.attemptEventsTotal,
      impactCountMatchesFinalCounters: sideSums(t.impactEventsByLancerSide) === t.impactEventsTotal,
      rejectedCommands: raw.runtime.player.rejectedCommands + raw.runtime.enemy.rejectedCommands,
      errors: raw.runtime.player.errors + raw.runtime.enemy.errors,
    },
  };
}
const rows = [];
for (const caseId of cases) {
  const before = JSON.parse(fs.readFileSync(path.join(RAW, `D2.1-before-${caseId}.json`), 'utf8'));
  const after = JSON.parse(fs.readFileSync(path.join(RAW, `D2.1-after-${caseId}.json`), 'utf8'));
  rows.push({
    caseId, candidateSide: before.candidateSide, opponentKey: before.opponentKey, seed: before.seed,
    beforeDigestMatchesC2: before.digestMatchesOriginal, afterDigestMatchesC2: after.digestMatchesOriginal,
    before: metrics(before), after: metrics(after),
    delta: { actualTick: after.actualTick - before.actualTick, attempts: after.telemetry.attemptEventsTotal - before.telemetry.attemptEventsTotal, impacts: after.telemetry.impactEventsTotal - before.telemetry.impactEventsTotal, bracedImpacts: after.telemetry.braceEventsTotal - before.telemetry.braceEventsTotal },
    afterRules: after.rules, beforeRules: before.rules,
  });
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'lancer-charge-comparison.json'), JSON.stringify({ generatedAt: new Date().toISOString(), selectedCases: cases, rows }, null, 2) + '\n');
const fmt = (n) => n === null || n === undefined ? '—' : String(n);
const md = [];
md.push('# D2.1 M-01 定向对照（修复前 C2 → 修复后同输入）', '');
md.push('四场是预先按 C2 原始 `combatStats.braces` 选出的高枪骑冲锋行为案例；输入保持策略、种子、阵营、阵容和 native 模式不变。修复前结果摘要逐字节等于原 C2；修复后是新规则。', '');
md.push('| 案例 | 版本 | tick | 胜者/结束 | player−enemy raw HP | 存活枪骑 P/E | 冲锋尝试 | 冲击 | 拒马 | 未拒马冲击 | 枪骑损失 HP P/E |', '|---|---|---:|---|---:|---|---:|---:|---:|---:|---|');
for (const r of rows) for (const label of ['before', 'after']) {
  const x = r[label];
  md.push(`| ${r.caseId} | ${label} | ${x.actualTick} | ${x.winner} / ${x.endReason} | ${x.rawPlayerMinusEnemy} | ${x.lancerAlive.player}/${x.lancerAlive.enemy} | ${x.attempts} | ${x.impacts} | ${x.bracedImpacts} | ${x.unbracedImpacts} | ${x.lancerHpLost.player}/${x.lancerHpLost.enemy} |`);
}
md.push('', '## 冲锋间隔（ticks，1 tick=1/30s）', '');
md.push('| 案例 | 版本 | 尝试→尝试 最小/中位 | 冲击→冲击 最小/中位(n) | 冲击→下一尝试 最小/中位(n) |', '|---|---|---|---|---|');
for (const r of rows) for (const label of ['before', 'after']) {
  const x = r[label];
  md.push(`| ${r.caseId} | ${label} | ${x.attemptIntervals?.min ?? '—'}/${x.attemptIntervals?.median ?? '—'} | ${x.impactIntervals?.min ?? '—'}/${x.impactIntervals?.median ?? '—'}(${x.impactIntervals?.n ?? 0}) | ${x.postImpactToNextAttempt?.min ?? '—'}/${x.postImpactToNextAttempt?.median ?? '—'}(${x.postImpactToNextAttempt?.n ?? 0}) |`);
}
md.push('', '注：尝试→尝试间隔不受 165 tick 冷却约束，因为未完成冲击的中断/落空尝试不设置冷却；冲击→下一尝试才是与冷却相关的恢复证据。不同规则下轨迹不同，整体样本仅 4 场，不能当成效应量估计或胜率结论。');
fs.writeFileSync(path.join(OUT, 'lancer-charge-comparison.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
for (const r of rows) for (const side of ['before', 'after']) {
  const x = r[side];
  if (!x.timingIntegrity.attemptCountMatchesFinalCounters || !x.timingIntegrity.impactCountMatchesFinalCounters || x.timingIntegrity.errors || x.timingIntegrity.rejectedCommands) throw new Error('telemetry integrity failed ' + r.caseId + ' ' + side);
}
if (!rows.every((r) => r.beforeDigestMatchesC2 && !r.afterDigestMatchesC2)) throw new Error('digest relationship unexpected');
