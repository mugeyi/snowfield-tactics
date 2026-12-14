// Human-readable summary and paired tables generated from analysis.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const analysis = JSON.parse(fs.readFileSync(path.join(STAGE, 'analysis', 'analysis.json'), 'utf8'));
const oppLabel = { 'minimax-2.0.0': 'MiniMax 2.0.0', 'muse-0.7.1': 'Muse 0.7.1' };
const opps = ['minimax-2.0.0', 'muse-0.7.1'];
const pct = (x) => x === null || x === undefined ? '-' : (x * 100).toFixed(1) + '%';
const num = (x, d = 4) => x === null || x === undefined ? '-' : (x >= 0 && d >= 3 ? '+' : '') + Number(x).toFixed(d);
const plain = (x, d = 4) => x === null || x === undefined ? '-' : Number(x).toFixed(d);
const wdl = (s) => `${s.w}-${s.d}-${s.l}`;
const cats = (s) => Object.entries(s.endCategoryCounts).map(([k, v]) => `${k} ${v}`).join(', ') || '-';
const lines = [];
lines.push('# C 阶段汇总与配对表（自动由 analysis.json 生成）', '');
lines.push('得分率按 `(W + 0.5D) / n` 计算。标准优势是 `(Apex hpRaw − 对手 hpRaw) / 单方初始非主帅总生命`（标准 5567，小 2230）。余血百分比的分母为对应阵容的单方初始非主帅总生命。', '');

lines.push('## C1（精确60秒，标准阵容，40场）', '');
lines.push('| 对手 | Apex 边 | n | W-D-L | 得分率 | 标准优势均值 | 中位数 | Apex余血 | 对手余血 |');
lines.push('|---|---|---:|---|---:|---:|---:|---:|---:|');
for (const opp of opps) {
  const s = analysis.summaries.C1.byOpponent[opp];
  lines.push(`| ${oppLabel[opp]} | 合并 | ${s.n} | ${wdl(s)} | ${plain(s.score, 3)} | ${num(s.meanStandardizedAdvantage)} | ${num(s.medianStandardizedAdvantage)} | ${pct(s.meanApexRemainingFraction)} | ${pct(s.meanOpponentRemainingFraction)} |`);
  for (const side of ['player', 'enemy']) {
    const t = analysis.summaries.C1.byOpponentSide[opp][side];
    lines.push(`| ${oppLabel[opp]} | ${side === 'player' ? '蓝(player)' : '红(enemy)'} | ${t.n} | ${wdl(t)} | ${plain(t.score, 3)} | ${num(t.meanStandardizedAdvantage)} | ${num(t.medianStandardizedAdvantage)} | ${pct(t.meanApexRemainingFraction)} | ${pct(t.meanOpponentRemainingFraction)} |`);
  }
}
const c1o = analysis.summaries.C1.overall;
lines.push(`| **合计** | — | ${c1o.n} | ${wdl(c1o)} | ${plain(c1o.score, 3)} | ${num(c1o.meanStandardizedAdvantage)} | ${num(c1o.medianStandardizedAdvantage)} | ${pct(c1o.meanApexRemainingFraction)} | ${pct(c1o.meanOpponentRemainingFraction)} |`, '');
lines.push(`C1 全部 ${c1o.n} 场：` + cats(c1o) + '；平均 raw HP 差 ' + plain(c1o.meanRawHpMargin, 2) + '；所有场次均正好 1800 tick。', '');

lines.push('## C2（native，标准阵容，20场）', '');
lines.push('| 对手 | Apex 边 | n | W-D-L | 得分率 | 标准优势均值 | Apex余血 | 对手余血 | 结束类别 | 均时长(s) |');
lines.push('|---|---|---:|---|---:|---:|---:|---:|---|---:|');
for (const opp of opps) {
  const s = analysis.summaries.C2.byOpponent[opp];
  lines.push(`| ${oppLabel[opp]} | 合并 | ${s.n} | ${wdl(s)} | ${plain(s.score, 3)} | ${num(s.meanStandardizedAdvantage)} | ${pct(s.meanApexRemainingFraction)} | ${pct(s.meanOpponentRemainingFraction)} | ${cats(s)} | ${plain(s.meanDurationSeconds, 2)} |`);
  for (const side of ['player', 'enemy']) {
    const t = analysis.summaries.C2.byOpponentSide[opp][side];
    lines.push(`| ${oppLabel[opp]} | ${side === 'player' ? '蓝(player)' : '红(enemy)'} | ${t.n} | ${wdl(t)} | ${plain(t.score, 3)} | ${num(t.meanStandardizedAdvantage)} | ${pct(t.meanApexRemainingFraction)} | ${pct(t.meanOpponentRemainingFraction)} | ${cats(t)} | ${plain(t.meanDurationSeconds, 2)} |`);
  }
}
const c2o = analysis.summaries.C2.overall;
lines.push(`| **合计** | — | ${c2o.n} | ${wdl(c2o)} | ${plain(c2o.score, 3)} | ${num(c2o.meanStandardizedAdvantage)} | ${pct(c2o.meanApexRemainingFraction)} | ${pct(c2o.meanOpponentRemainingFraction)} | ${cats(c2o)} | ${plain(c2o.meanDurationSeconds, 2)} |`, '');
lines.push('C2 结束类别占比：' + Object.entries(c2o.endCategoryShares).map(([k, v]) => `${k} ${pct(v)}`).join('，') + `。时长中位数 ${plain(c2o.medianDurationSeconds, 2)} s，最小 ${plain(c2o.minDurationSeconds, 2)} s，最大 ${plain(c2o.maxDurationSeconds, 2)} s。`, '');
lines.push('## C2 与 C1 前5种子配对（20对，key=对手+种子+边）', '');
lines.push('胜负类别翻转（Apex 视角）总计：' + JSON.stringify(analysis.C2.pairedVsC1.transitions) + `；发生任何类别变化的配对 ${analysis.C2.pairedVsC1.changedPairs}/20。`, '');
lines.push('| 对手 | n | 60s标准优势均值 | 终局标准优势均值 | 配对Δ均值 | 配对Δ中位数 | 扩大/缩小/不变 |');
lines.push('|---|---:|---:|---:|---:|---:|---|');
for (const opp of opps) {
  const d = analysis.C2.after60.byOpponent[opp];
  lines.push(`| ${oppLabel[opp]} | ${d.n} | ${num(d.meanAdvantageAt60)} | ${num(d.meanFinalAdvantage)} | ${num(d.meanDeltaAfter60)} | ${num(d.medianDeltaAfter60)} | ${d.increased}/${d.decreased}/${d.unchanged} |`);
}
const all60 = analysis.C2.after60;
lines.push(`| **合计** | ${all60.n} | ${num(all60.meanAdvantageAt60)} | ${num(all60.meanFinalAdvantage)} | ${num(all60.meanDeltaAfter60)} | ${num(all60.medianDeltaAfter60)} | ${all60.increased}/${all60.decreased}/${all60.unchanged} |`, '');
lines.push(`C2 实际时长（tick/30）：20场全部超过60s；17场战斗结束（70.90–86.43s，均值约80.11s），3场引擎自身时间规则在 tick 7201（240.033s）结束。`, '');
lines.push('| C2 长时无有效伤害筛查 | 值 |');
lines.push('|---|---|');
lines.push(`| 阈值 | ≥30 s 的连续1s采样段（HP不变） |`);
lines.push(`| 命中案例 | ${analysis.C2.timelineScreen.longNoDamageCaseIds.join(', ')} |`);
for (const id of analysis.C2.timelineScreen.longNoDamageCaseIds) {
  const x = analysis.C2.timelineAnalysis[id]; const s = x.stalls;
  lines.push(`| ${id} | ${x.finalSeconds.toFixed(3)} s 终局；最后一次采样到HP下降 tick ${s.lastDamageTickAfter60}（${(s.lastDamageTickAfter60 / 30).toFixed(1)} s）；其后 ${s.trailingSilentSeconds} s 无HP下降；尾部combatStats变化合计 ${s.trailingCombatStatsAbsChange} |`);
}
lines.push('');

lines.push('## C3（精确60秒，小型阵容，20场）与 C1 前5种子配对', '');
lines.push('| 对手 | Apex 边 | n | W-D-L | 得分率 | 标准优势均值 | 中位数 | Apex余血 | 对手余血 |');
lines.push('|---|---|---:|---|---:|---:|---:|---:|---:|');
for (const opp of opps) {
  const s = analysis.summaries.C3.byOpponent[opp];
  lines.push(`| ${oppLabel[opp]} | 合并 | ${s.n} | ${wdl(s)} | ${plain(s.score, 3)} | ${num(s.meanStandardizedAdvantage)} | ${num(s.medianStandardizedAdvantage)} | ${pct(s.meanApexRemainingFraction)} | ${pct(s.meanOpponentRemainingFraction)} |`);
  for (const side of ['player', 'enemy']) {
    const t = analysis.summaries.C3.byOpponentSide[opp][side];
    lines.push(`| ${oppLabel[opp]} | ${side === 'player' ? '蓝(player)' : '红(enemy)'} | ${t.n} | ${wdl(t)} | ${plain(t.score, 3)} | ${num(t.meanStandardizedAdvantage)} | ${num(t.medianStandardizedAdvantage)} | ${pct(t.meanApexRemainingFraction)} | ${pct(t.meanOpponentRemainingFraction)} |`);
  }
}
const c3o = analysis.summaries.C3.overall;
lines.push(`| **合计** | — | ${c3o.n} | ${wdl(c3o)} | ${plain(c3o.score, 3)} | ${num(c3o.meanStandardizedAdvantage)} | ${num(c3o.medianStandardizedAdvantage)} | ${pct(c3o.meanApexRemainingFraction)} | ${pct(c3o.meanOpponentRemainingFraction)} |`, '');
const ref = analysis.C3.c1FirstFiveReference.overall;
lines.push(`C1 前5种子参考（20场）：W-D-L ${wdl(ref)}，得分率 ${plain(ref.score, 3)}，标准优势均值 ${num(ref.meanStandardizedAdvantage)}，Apex余血 ${pct(ref.meanApexRemainingFraction)}，对手余血 ${pct(ref.meanOpponentRemainingFraction)}。`, '');
lines.push('C3 对 C1 前5配对：transitions=' + JSON.stringify(analysis.C3.pairedVsC1.transitions) + `，平均配对优势差 ${num(analysis.C3.pairedVsC1.meanAdvantageDeltaFinal)}，中位数 ${num(analysis.C3.pairedVsC1.medianAdvantageDeltaFinal)}。`, '');
lines.push('| 对手 | C1前5标准优势 | C3标准优势 | 配对Δ均值 | 增加/减少配对数 | 结果变化 |');
lines.push('|---|---:|---:|---:|---|---|');
for (const opp of opps) {
  const p = analysis.pairsC3.filter((x) => x.opponentKey === opp);
  const c1s = p.reduce((s, x) => s + x.c1StandardizedAdvantage, 0) / p.length;
  const c3s = p.reduce((s, x) => s + x.targetStandardizedAdvantage, 0) / p.length;
  const ds = p.map((x) => x.advantageDeltaFinal);
  lines.push(`| ${oppLabel[opp]} | ${num(c1s)} | ${num(c3s)} | ${num(ds.reduce((a, b) => a + b, 0) / ds.length)} | ${ds.filter((x) => x > 0).length}/${ds.filter((x) => x < 0).length} | ${Object.entries(p.reduce((o, x) => { o[x.transition] = (o[x.transition] || 0) + 1; return o; }, {})).map(([k, v]) => k + ' ' + v).join(', ')} |`);
}
lines.push('');
lines.push('C3 唯一结果变化：C3-minimax-2.0.0-992100-player 由 C1 的 W 变为 D；Apex final HP 470.9727 / 对手 542.7506（展示 471/543），原始差 -71.778（<80）判平。', '');
lines.push('C3 兵种存续/耗损代理（C1前5与C3各20场，两个对手合并、按Apex/对手方分表；不是逐兵种伤害归因）：', '');
for (const ds of ['C1-first5', 'C3']) {
  for (const persp of ['apex', 'opponent']) {
    lines.push(`### ${ds} — ${persp === 'apex' ? 'Apex' : '对手'}`, '');
    lines.push('| 兵种 | 初始HP份额 | 初始数 | 存活数 | 存活率 | HP留存率 | 总损血份额 | 耗弹 |');
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
    const agg = analysis.C3.typeContribution[ds][persp].all;
    for (const t of ['spear', 'sword', 'archer', 'lancer', 'horsearcher']) {
      const x = agg[t];
      const label = { spear: '长枪', sword: '刀盾', archer: '弓兵', lancer: '枪骑', horsearcher: '弓骑' }[t];
      lines.push(`| ${label} | ${pct(x.initialHpShare)} | ${x.initialCount} | ${x.finalAliveCount} | ${pct(x.survivalRate)} | ${pct(x.hpRetentionRate)} | ${pct(x.hpLossShare)} | ${x.ammoSpent} |`);
    }
    lines.push('');
  }
}
lines.push('## 自动校验摘要', '');
lines.push(JSON.stringify({
  valid: analysis.validation.valid, problems: analysis.validation.problems, counts: analysis.validation.counts,
  conflicts: analysis.validation.conflicts, rejectedBatchesTotal: analysis.validation.rejectedBatchesTotal,
  runtimeErrorsTotal: analysis.validation.runtimeErrorsTotal, timelineIncreases: analysis.validation.timelineIncreases,
  c2ContinuedPairs: analysis.validation.c2ContinuedPairs, longNoDamageCaseIds: analysis.validation.longNoDamageCaseIds,
}, null, 2));
lines.push('');
const out = path.join(STAGE, 'analysis', 'summary-tables.md');
fs.writeFileSync(out, lines.join('\n'));
console.log(JSON.stringify({ out, lines: lines.length }, null, 2));
