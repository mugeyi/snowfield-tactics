// Generate deterministic SVG figures directly from the archived analysis/raw data.
import fs from 'node:fs';
import path from 'node:path';
import { FIGURES, ANALYSIS, TYPE_ORDER, DIST_BINS, loadCore, readSamples, readTelemetry, distanceBins } from './d01_data.mjs';
const { config, metaById } = loadCore();
const commandSummary = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'command-summary.json'), 'utf8'));
const latencySummary = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'latency-summary.json'), 'utf8'));
const windowSummary = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'window-summary.json'), 'utf8'));
fs.mkdirSync(FIGURES, { recursive: true });
fs.mkdirSync(path.join(FIGURES, 'trajectories'), { recursive: true });
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colors = { blue: '#2463a6', red: '#b33a3a', ink: '#1e2935', muted: '#637383', grid: '#d9e1e8', paper: '#fbfcfd', gold: '#c58a14', teal: '#0f8275' };
function svg(w, h, body, title) { return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><title>${esc(title)}</title><rect width="100%" height="100%" fill="#ffffff"/><style>text{font-family:Segoe UI,Microsoft YaHei,Arial,sans-serif;fill:${colors.ink}}.small{font-size:12px;fill:${colors.muted}}.title{font-size:20px;font-weight:700}.label{font-size:13px}.num{font-size:12px;font-variant-numeric:tabular-nums}</style>${body}</svg>\n`; }
function text(x, y, s, cls = '', anchor = 'start') { return `<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${esc(s)}</text>`; }
function line(x1, y1, x2, y2, stroke = colors.grid, width = 1, dash = '') { return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`; }
function rect(x, y, w, h, fill, stroke = 'none', opacity = 1) { return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" opacity="${opacity}"/>`; }
function leg(x, y, color, label, kind = 'line') { return (kind === 'line' ? line(x, y - 4, x + 22, y - 4, color, 3) : rect(x, y - 12, 14, 14, color)) + text(x + 30, y, label, 'label'); }
const AGENTS = ['apex','minimax','muse'];
const AGENT_LABEL = { apex: 'Apex 4.0.0', minimax: 'MiniMax 2.0.0', muse: 'Muse 0.7.1' };
// --- Heat maps: each side mapped to own perspective; raw world coordinates stay in raw/ and CSV.
{
  const W = 1140, H = 450, panelW = 340, field = 310, top = 80;
  const counts = Object.fromEntries(AGENTS.map((a) => [a, Array.from({ length: 18 }, () => Array(18).fill(0))]));
  for (const m of config.matchList) for (const s of readSamples(m.matchId)) for (const side of ['player','enemy']) {
    const c = s.sides[side].commander; if (c.dead) continue;
    const a = side === 'player' ? m.playerKey : m.enemyKey;
    const ox = side === 'player' ? c.x : -c.x, oz = side === 'player' ? c.z : -c.z;
    const ix = Math.max(0, Math.min(17, Math.floor((ox + 90) / 10))), iz = Math.max(0, Math.min(17, Math.floor((oz + 90) / 10)));
    counts[a][iz][ix]++;
  }
  let body = text(24, 32, '主帅位置热力图｜己方视角', 'title');
  body += text(24, 53, '每个兵种/策略的 0.5 秒生活样本；世界坐标 player=(x,z)，enemy=(-x,-z)；两方各自的本阵在下方。', 'small');
  AGENTS.forEach((a, ai) => {
    const x0 = 24 + ai * 370, y0 = top, max = Math.max(...counts[a].flat());
    body += text(x0, y0 - 12, AGENT_LABEL[a], 'label');
    body += rect(x0, y0, panelW, panelW + 22, '#f6f8fa', '#c7d0d8');
    const cell = field / 18;
    for (let iz = 0; iz < 18; iz++) for (let ix = 0; ix < 18; ix++) {
      const v = counts[a][iz][ix]; const alpha = v ? Math.min(0.95, 0.10 + 0.85 * Math.sqrt(v / max)) : 0;
      body += rect(x0 + ix * cell, y0 + iz * cell, cell + 0.2, cell + 0.2, v ? `rgba(15,110,126,${alpha})` : '#f6f8fa');
    }
    for (let k = 0; k <= 18; k += 3) { body += line(x0 + k * cell, y0, x0 + k * cell, y0 + field, '#8494a3', .6, '2 4'); body += line(x0, y0 + k * cell, x0 + field, y0 + k * cell, '#8494a3', .6, '2 4'); body += text(x0 + k * cell, y0 + field + 15, String(-90 + k * 10), 'small', 'middle'); }
    body += text(x0 + field / 2, y0 + field + 35, '己方视角 x（m）', 'small', 'middle');
    body += `<text x="${x0 - 9}" y="${y0 + field / 2}" class="small" text-anchor="middle" transform="rotate(-90 ${x0 - 9} ${y0 + field / 2})">己方视角 z（m；下方为己方后方）</text>`;
    body += text(x0 + 250, y0 - 12, `max cell=${max}`, 'small', 'end');
  });
  fs.writeFileSync(path.join(FIGURES, 'heatmap-commander-by-agent.svg'), svg(W, H, body, 'Commander position heatmaps by agent, own perspective'));
}
// --- Trajectory per match, own perspective.
for (const m of config.matchList) {
  const samples = readSamples(m.matchId);
  const W = 560, H = 600, x0 = 60, y0 = 80, size = 450;
  const map = (x, z) => [x0 + (x + 90) / 180 * size, y0 + (z + 90) / 180 * size];
  let body = text(20, 28, `主帅轨迹｜${m.pairId}｜seed ${m.seed}`, 'title');
  body += text(20, 48, `${m.playerKey} (蓝, player) vs ${m.enemyKey} (红, enemy)；均转到己方视角`, 'small');
  body += rect(x0, y0, size, size, '#f7fafc', '#c7d0d8');
  for (let k = 0; k <= 6; k++) { const v = k * 30; body += line(...map(-90, -90 + v), ...map(90, -90 + v)); body += line(...map(-90 + v, -90), ...map(-90 + v, 90)); body += text(x0 + size + 8, y0 + v / 180 * size + 4, String(-90 + v), 'small'); body += text(x0 + v / 180 * size, y0 + size + 18, String(-90 + v), 'small', 'middle'); }
  body += text(x0 + size / 2, y0 + size + 42, '己方视角 x（m）', 'small', 'middle');
  for (const side of ['player','enemy']) {
    const pts = samples.map((s) => s.sides[side].commander).filter((c) => !c.dead).map((c) => map(side === 'player' ? c.x : -c.x, side === 'player' ? c.z : -c.z));
    if (pts.length > 1) body += `<polyline fill="none" stroke="${side === 'player' ? colors.blue : colors.red}" stroke-width="1.8" stroke-opacity=".82" points="${pts.map((p) => p[0].toFixed(2) + ',' + p[1].toFixed(2)).join(' ')}"/>`;
    if (pts.length) { body += `<circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="3.6" fill="${side === 'player' ? colors.blue : colors.red}"/>`; const last = pts[pts.length - 1]; body += `<circle cx="${last[0]}" cy="${last[1]}" r="4.2" fill="none" stroke="${side === 'player' ? colors.blue : colors.red}" stroke-width="2"/>`; }
  }
  body += text(18, 565, '蓝 = player 原始坐标；红 = enemy 经 (x,z)→(-x,-z) 旋转。清 0.5s 采样折线；圆起点，空心圆末次存活样本。', 'small');
  fs.writeFileSync(path.join(FIGURES, 'trajectories', m.matchId + '.svg'), svg(W, H, body, 'Commander trajectory ' + m.matchId));
}
// --- Command distance histogram and by-type shares.
{
  const ds = [];
  for (const m of config.matchList) for (const c of readTelemetry(m.matchId).commands) if (c.latencyEligible) for (const id of c.actualRecipientIds) ds.push(c.commanderToRecipientDistance[id]);
  const bins = distanceBins(ds), W = 1000, H = 460, x0 = 85, y0 = 70, plotW = 850, plotH = 240;
  const max = Math.max(...bins.bins.map((b) => b.count));
  let body = text(24, 32, '军令距离分布｜发令瞬间主帅→实际接令单位', 'title');
  body += text(24, 53, `按实际单位接令事件等权，n=${bins.n}；半开约定：首区间 [0,15]，之后 (前界,上界]，>85 为最后一档。`, 'small');
  for (let k = 0; k <= 5; k++) { const yy = y0 + plotH - k / 5 * plotH; body += line(x0, yy, x0 + plotW, yy); body += text(x0 - 8, yy + 4, `${Math.round(max * k / 5)}`, 'small', 'end'); }
  bins.bins.forEach((b, i) => {
    const bw = plotW / bins.bins.length; const xx = x0 + i * bw; const hh = b.count / max * plotH;
    body += rect(xx + 4, y0 + plotH - hh, bw - 8, hh, colors.blue, 'none', .82);
    body += text(xx + bw / 2, y0 + plotH + 20, b.label, 'small', 'middle');
    body += text(xx + bw / 2, y0 + plotH - hh - 7, (b.share * 100).toFixed(1) + '%', 'num', 'middle');
  });
  body += text(x0 + plotW / 2, y0 + plotH + 44, '主帅→接令单位距离（m）', 'small', 'middle');
  body += text(24, 385, '各兵种远距离暴露（按接令事件）', 'label');
  const types = ['spear','sword','archer','lancer','horsearcher'];
  const cols = ['#2463a6','#4e89bd','#0f8275','#c58a14','#b33a3a'];
  body += text(260, 385, '≥45m', 'small') + text(380, 385, '≥65m', 'small') + text(500, 385, '≥85m', 'small');
  types.forEach((t, i) => { const s = commandSummary.farDistanceExposureByType.find((x) => x.type === t); const xx = 80 + i * 165; body += rect(xx, 401, 14, 14, cols[i]); body += text(xx + 20, 413, t, 'small'); body += text(260, 414, (s.shareGe45m * 100).toFixed(1) + '%', 'num'); body += text(380, 414, (s.shareGe65m * 100).toFixed(1) + '%', 'num'); body += text(500, 414, (s.shareGe85m * 100).toFixed(1) + '%', 'num'); });
  fs.writeFileSync(path.join(FIGURES, 'command-distance-distribution.svg'), svg(W, H, body, 'Command recipient distance distribution'));
}
// --- Commands by action.
{
  const entries = Object.entries(commandSummary.counts.byAction).sort((a, b) => b[1] - a[1]);
  const W = 900, H = 480, x0 = 150, y0 = 70, plotW = 680, rowH = 31, max = Math.max(...entries.map((e) => e[1]));
  let body = text(24, 32, '已接受军令分布｜动作 × 来源Agent', 'title');
  body += text(24, 53, '按命令等权；仅 unit_order（主帅自身命令另计，见 command-summary.json）。', 'small');
  for (let k = 0; k <= 4; k++) { const v = max * k / 4; const xx = x0 + plotW * k / 4; body += line(xx, y0 - 4, xx, y0 + entries.length * rowH, colors.grid); body += text(xx, y0 + entries.length * rowH + 17, String(Math.round(v)), 'small', 'middle'); }
  entries.forEach(([action, total], i) => { const y = y0 + i * rowH; body += text(x0 - 10, y + 18, action, 'label', 'end'); const w = total / max * plotW; body += rect(x0, y + 5, w, 17, colors.blue, 'none', .78); body += text(x0 + w + 7, y + 18, String(total), 'num'); });
  fs.writeFileSync(path.join(FIGURES, 'commands-by-action.svg'), svg(W, H, body, 'Accepted unit orders by action'));
}
// --- Latency curves + model metrics.
{
  const W = 1040, H = 450, x0 = 80, y0 = 64, plotW = 900, plotH = 285;
  const models = [{ id:'T1', cap:1.05, slope:.015, color:'#0f8275' },{ id:'T2', cap:2.10, slope:.030,color:'#c58a14' },{ id:'T3', cap:3.15, slope:.045,color:'#b33a3a' }];
  const X = (d) => x0 + d / 110 * plotW, Y = (t) => y0 + plotH - t / 3.4 * plotH;
  let body = text(24, 32, '三套候选距离→延迟模型｜静态离线投影', 'title');
  body += text(24, 52, 'T(d)=min(cap,max(0,d−15)×slope)；横轴主帅→实际接令单位距离，纵轴秒。实际模拟未施加延迟。', 'small');
  for (let t = 0; t <= 3; t += .6) { body += line(x0, Y(t), x0 + plotW, Y(t)); body += text(x0 - 10, Y(t) + 4, t.toFixed(1), 'small', 'end'); }
  for (const d of [0,15,25,35,45,55,65,75,85,95,105]) { body += line(X(d), y0, X(d), y0 + plotH, colors.grid, 1, '2 5'); body += text(X(d), y0 + plotH + 18, String(d), 'small', 'middle'); }
  for (const t of [0.6,1.2,2.4]) body += line(X(0), Y(t), X(110), Y(t), '#8e9aa7', 1, '5 5') + text(x0 + 6, Y(t) - 5, `≥${t.toFixed(1)}s`, 'small');
  for (const m of models) { const pts=[]; for (let d=0; d<=110; d+=1) pts.push(`${X(d).toFixed(2)},${Y(Math.min(m.cap,Math.max(0,d-15)*m.slope)).toFixed(2)}`); body += `<polyline fill="none" stroke="${m.color}" stroke-width="3" points="${pts.join(' ')}"/>`; const idx = models.indexOf(m); body += leg(x0 + idx * 250, 70 + 0, m.color, `${m.id} ${latencySummary.modelMetrics[m.id].name} (cap ${m.cap.toFixed(2)}s)`); }
  body += text(x0 + plotW / 2, y0 + plotH + 50, '主帅→实际接令单位距离 d（m）', 'small', 'middle');
  body += `<text x="23" y="${y0 + plotH / 2}" class="small" text-anchor="middle" transform="rotate(-90 23 ${y0 + plotH / 2})">延迟 T(d)（秒）</text>`;
  fs.writeFileSync(path.join(FIGURES, 'latency-model-curves.svg'), svg(W, H, body, 'Three candidate distance-latency formulas'));
}
{
  const W = 900, H = 440, x0 = 75, y0 = 72, plotW = 760, plotH = 260, max = 3.6;
  const models = ['T1','T2','T3'], metrics = ['mean','median','p90','p95'], colors = ['#2463a6','#0f8275','#c58a14','#b33a3a'];
  let body = text(24, 32, '候选延迟投影｜连续秒数分布（按接令事件等权）', 'title');
  body += text(24, 52, 'n=51,611 单位接令事件；仅为原始即时轨迹的静态投影，不表示实际失败或胜负变化。', 'small');
  for (let k = 0; k <= 4; k++) { const yy = y0 + plotH - k * plotH / 4; body += line(x0, yy, x0 + plotW, yy); body += text(x0 - 10, yy + 4, (max * k / 4).toFixed(1) + 's', 'small', 'end'); }
  metrics.forEach((m, mi) => { body += rect(x0 + mi * 180 + 10, 60, 14, 8, colors[mi]); body += text(x0 + mi * 180 + 30, 68, m, 'small'); });
  models.forEach((id, mi) => {
    const groupX = x0 + mi * plotW / 3 + 20;
    metrics.forEach((m, ji) => { const val = latencySummary.modelMetrics[id].continuousSeconds[m]; const bw = 38, xx = groupX + ji * 54, hh = val / max * plotH; body += rect(xx, y0 + plotH - hh, bw, hh, colors[ji], 'none', .86); body += text(xx + bw / 2, y0 + plotH - hh - 7, val.toFixed(2), 'num', 'middle'); });
    body += text(groupX + 105, y0 + plotH + 22, `${id} ${latencySummary.modelMetrics[id].name}`, 'label', 'middle');
  });
  body += text(x0 + plotW / 2, y0 + plotH + 52, '连续延迟（秒）', 'small', 'middle');
  fs.writeFileSync(path.join(FIGURES, 'latency-model-metrics.svg'), svg(W, H, body, 'Latency projection distributions'));
}
// --- Decision-batch synchronization (R2): L1 command, L2 multi-command batch, L3 multi-branch batch.
{
  const W = 1020, H = 520, x0 = 80, y0 = 82, plotW = 820, plotH = 300;
  const B = windowSummary.windows.B.batch.layers;
  const entries = [
    { label: 'L1 单条多单位命令', count: B.L1.count, mean: B.L1.metrics.T1.continuousSeconds.mean, p95: B.L1.metrics.T1.continuousSeconds.p95, color: '#0f8275' },
    { label: 'L2 同决策多条单位命令', count: B.L2.count, mean: B.L2.metrics.T1.continuousSeconds.mean, p95: B.L2.metrics.T1.continuousSeconds.p95, color: '#2463a6' },
    { label: 'L3 同决策多个普通兵种', count: B.L3.count, mean: B.L3.metrics.T1.continuousSeconds.mean, p95: B.L3.metrics.T1.continuousSeconds.p95, color: '#c58a14' },
  ];
  let body = text(24, 32, 'R2 决策批次级同步性｜T1连续理论时间差（B完整原生窗口）', 'title');
  body += text(24, 54, 'spread=max(T_i)−min(T_i)，仅静态投影；不同层级有包含关系，不可相加。批次不必然要求同步执行。', 'small');
  for (let k = 0; k <= 4; k++) { const yy = y0 + plotH - k * plotH / 4; body += line(x0, yy, x0 + plotW, yy); body += text(x0 - 10, yy + 4, (0.4 * k).toFixed(1) + 's', 'small', 'end'); }
  entries.forEach((e, i) => { const cx = x0 + i * plotW / 3 + 120; const w = 52; for (const [j, value, color] of [[0, e.mean, e.color], [1, e.p95, '#8fa6b8']]) { const hh = value / 1.6 * plotH; body += rect(cx + j * 70, y0 + plotH - hh, w, hh, color); body += text(cx + j * 70 + w / 2, y0 + plotH - hh - 7, value.toFixed(3) + 's', 'num', 'middle'); } body += text(cx + 45, y0 + plotH + 23, e.label, 'label', 'middle'); body += text(cx + 45, y0 + plotH + 43, `n=${e.count}`, 'small', 'middle'); });
  body += leg(x0, 424, '#0f8275', '均值') + leg(x0 + 220, 424, '#8fa6b8', 'P95');
  const l3 = B.L3.byAgent;
  body += text(24, 492, `L3按策略 T1：Apex mean ${l3.apex.metrics.T1.continuousSeconds.mean.toFixed(3)}s / P95 ${l3.apex.metrics.T1.continuousSeconds.p95.toFixed(3)}s；MiniMax ${l3.minimax.metrics.T1.continuousSeconds.mean.toFixed(3)}s / ${l3.minimax.metrics.T1.continuousSeconds.p95.toFixed(3)}s；Muse ${l3.muse.metrics.T1.continuousSeconds.mean.toFixed(3)}s / ${l3.muse.metrics.T1.continuousSeconds.p95.toFixed(3)}s。≥0.6s仅作半决策周期描述。`, 'small');
  fs.writeFileSync(path.join(FIGURES, 'batch-synchronization.svg'), svg(W, H, body, 'Decision-batch synchronization T1'));
}
console.log(JSON.stringify({ figures: fs.readdirSync(FIGURES).filter((f) => f.endsWith('.svg')).sort(), trajectoryCount: fs.readdirSync(path.join(FIGURES,'trajectories')).length }, null, 2));
