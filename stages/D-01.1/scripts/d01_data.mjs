import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { STAGE } from './build_instrumentation.mjs';
export const RAW = path.join(STAGE, 'raw');
export const ANALYSIS = path.join(STAGE, 'analysis');
export const FIGURES = path.join(STAGE, 'figures');
export const TYPE_ORDER = ['spear', 'sword', 'archer', 'lancer', 'horsearcher'];
export const ACTION_ORDER = ['defendArea', 'volley', 'move', 'retreat', 'flank', 'charge', 'holdPosition', 'attackMove', 'focus', 'advance', 'regroup', 'fireAtWill', 'ceasefire', 'pursue', 'stopPursuit', 'prioritize', 'protect'];
export const DIST_BINS = [
  { label: '0–15m', min: 0, max: 15, maxInclusive: true },
  { label: '15–25m', min: 15, max: 25, maxInclusive: true },
  { label: '25–35m', min: 25, max: 35, maxInclusive: true },
  { label: '35–45m', min: 35, max: 45, maxInclusive: true },
  { label: '45–55m', min: 45, max: 55, maxInclusive: true },
  { label: '55–65m', min: 55, max: 65, maxInclusive: true },
  { label: '65–75m', min: 65, max: 75, maxInclusive: true },
  { label: '75–85m', min: 75, max: 85, maxInclusive: true },
  { label: '85m以上', min: 85, max: Infinity, maxInclusive: false },
];
export const r = (v, digits = 6) => { if (v === null || v === undefined || !Number.isFinite(Number(v))) return null; const f = 10 ** digits; return Math.round(Number(v) * f) / f; };
export function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
export function loadCore() {
  const config = readJson(path.join(RAW, 'experiment-config.json'));
  const runs = readJson(path.join(RAW, 'run-results.json'));
  const parity = readJson(path.join(ANALYSIS, 'behavior-parity.json'));
  const resultBy = new Map(runs.results.map((x) => [x.kind + ':' + x.matchId, x]));
  const agents = Object.fromEntries(config.strategyFiles.map((s) => [s.file.replace(/\.mjs$/, '').slice(0), s]));
  const metaById = new Map();
  for (const m of config.matchList) {
    const diag = resultBy.get('diag:' + m.matchId), control = resultBy.get('control:' + m.matchId);
    const player = config.strategyFiles.find((s) => s.file === m.playerFile);
    const enemy = config.strategyFiles.find((s) => s.file === m.enemyFile);
    metaById.set(m.matchId, { ...m, diag, control, playerStrategy: player, enemyStrategy: enemy });
  }
  return { config, runs, parity, resultBy, metaById };
}
export function readTelemetry(matchId) {
  const file = path.join(RAW, 'diagnostic', matchId + '.telemetry.json.gz');
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString());
}
export function readSamples(matchId) {
  const file = path.join(RAW, 'diagnostic', matchId + '.samples.jsonl.gz');
  return zlib.gunzipSync(fs.readFileSync(file)).toString().split('\n').filter(Boolean).map((x) => JSON.parse(x));
}
export function agentKeyFor(config, m, side) { return side === 'player' ? m.playerKey : m.enemyKey; }
export function agentLabel(key) { return key === 'apex' ? 'Apex' : key === 'minimax' ? 'MiniMax' : key === 'muse' ? 'Muse' : key; }
export function opponentKeyFor(m, side) { return side === 'player' ? m.enemyKey : m.playerKey; }
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const rank = (sorted.length - 1) * p;
  const lo = Math.floor(rank), hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}
export function summarize(values, digits = 6) {
  // Missing/failed observations stay missing. In particular do not let
  // Number(null) -> 0 manufacture a real zero observation.
  const a = values
    .filter((v) => v !== null && v !== undefined && !(typeof v === 'string' && v.trim() === ''))
    .map(Number).filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return { n: 0, mean: null, median: null, p10: null, p25: null, p75: null, p90: null, p95: null, min: null, max: null };
  const sum = a.reduce((s, x) => s + x, 0);
  return {
    n: a.length, mean: r(sum / a.length, digits), median: r(percentile(a, 0.5), digits),
    p10: r(percentile(a, 0.1), digits), p25: r(percentile(a, 0.25), digits),
    p75: r(percentile(a, 0.75), digits), p90: r(percentile(a, 0.9), digits), p95: r(percentile(a, 0.95), digits),
    min: r(a[0], digits), max: r(a[a.length - 1], digits), sum: r(sum, digits),
  };
}
export function ratio(n, d, digits = 6) { return d ? r(n / d, digits) : null; }
export function countBy(rows, keyFn) {
  const out = {};
  for (const row of rows) { const keys = keyFn(row); for (const k of Array.isArray(keys) ? keys : [keys]) out[k] = (out[k] || 0) + 1; }
  return out;
}
export function distBinIndex(d) {
  if (d === null || d === undefined || !Number.isFinite(d)) return -1;
  if (d <= 15) return 0;
  for (let i = 1; i < DIST_BINS.length; i++) if (d <= DIST_BINS[i].max) return i;
  return DIST_BINS.length - 1;
}
export function distanceBins(values) {
  const counts = DIST_BINS.map((b) => ({ label: b.label, lo: b.min, hi: Number.isFinite(b.max) ? b.max : null, upperInclusive: b.maxInclusive, count: 0, share: null }));
  let n = 0;
  for (const v of values) { if (!Number.isFinite(v)) continue; counts[distBinIndex(v)].count++; n++; }
  for (const b of counts) b.share = n ? r(b.count / n) : null;
  return { n, bins: counts };
}
export function csvEscape(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') value = JSON.stringify(value);
  const s = String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function writeCsv(file, header, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let out = header.map(csvEscape).join(',') + '\n';
  for (const row of rows) out += header.map((h) => csvEscape(row[h])).join(',') + '\n';
  fs.writeFileSync(file, out);
}
export function gzipFile(plain, gz) { fs.writeFileSync(gz, zlib.gzipSync(fs.readFileSync(plain), { level: 9 })); fs.unlinkSync(plain); }
export function mean(values) { const a = values.filter(Number.isFinite); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
export function groupSummary(rows, valueKey, groupKeys) {
  const groups = new Map();
  for (const row of rows) {
    const key = groupKeys.map((k) => row[k] ?? 'null').join('|');
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key).rows.push(row);
  }
  return Array.from(groups.values()).map((g) => ({ group: Object.fromEntries(groupKeys.map((k) => [k, g.rows[0][k] ?? null])), ...summarize(g.rows.map((x) => x[valueKey]).filter((x) => x !== null && x !== undefined && Number.isFinite(Number(x)))) }));
}
