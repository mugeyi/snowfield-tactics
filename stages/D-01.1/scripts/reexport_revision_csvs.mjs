// Offline errata re-export: derive the two corrected CSV companions from the
// already archived window-summary.json. Reads/writes only analysis/; never
// rewrites or touches window-summary.json or any other study JSON.
import fs from 'node:fs';
import path from 'node:path';
import { ANALYSIS, writeCsv, r } from './d01_data.mjs';
const AGENTS = ['apex', 'minimax', 'muse'];
const MODELS = [{ id: 'T1' }, { id: 'T2' }, { id: 'T3' }];
const windowSummary = JSON.parse(fs.readFileSync(path.join(ANALYSIS, 'window-summary.json'), 'utf8'));
const windows = windowSummary.windows;

// E2: make every applicable continuous/tick field present. The header must
// be the full union of all rows, not Object.keys(first continuous row).
const batchCsv = [];
for (const wn of ['A', 'B']) {
  const w = windows[wn];
  for (const layer of ['L1', 'L2', 'L3']) {
    const l = w.batch.layers[layer];
    for (const scope of ['all', ...AGENTS]) {
      const x = scope === 'all' ? l : l.byAgent[scope];
      for (const mm of MODELS) for (const kind of ['continuousSeconds', 'tickSpread']) {
        batchCsv.push({ window: wn, layer, agent: scope, model: mm.id, spreadKind: kind, ...x.metrics[mm.id][kind] });
      }
    }
  }
}
const batchHeaders = [...new Set(batchCsv.flatMap((row) => Object.keys(row)))];
writeCsv(path.join(ANALYSIS, 'batch-synchronization.csv'), batchHeaders, batchCsv);

// E1: completedPairs belongs to the pending scope (window x agent), not to a
// per-model pending object. All three model rows share the scope denominator.
const windowCsv = [];
for (const wn of ['A', 'B']) {
  const w = windows[wn];
  for (const scope of ['all', ...AGENTS]) {
    const pendingScope = scope === 'all' ? w.pending : w.byAgent[scope].pending;
    for (const mm of MODELS) {
      const d = scope === 'all' ? w.delay[mm.id] : w.byAgent[scope].delay[mm.id];
      const p = pendingScope[mm.id];
      windowCsv.push({
        window: wn, agent: scope, model: mm.id, n: d.continuous.n,
        distanceMean: scope === 'all' ? r(w.meanIssueDistanceMeters) : r(w.byAgent[scope].meanDistance),
        continuousMeanSec: d.continuous.mean, medianSec: d.continuous.median, p90Sec: d.continuous.p90, p95Sec: d.continuous.p95, maxSec: d.continuous.max,
        zeroShare: d.continuous.zeroShare, ge1_2sShare: d.continuous.ge1_2sShare,
        tickMean: d.tick.mean, tickMedian: d.tick.median, tickP90: d.tick.p90, tickP95: d.tick.p95, tickMax: d.tick.max,
        completedPairs: pendingScope.pairs, previousPending: p.pending, previousPendingShare: p.pendingShare,
        previousPendingTick: p.pendingTick, previousPendingTickShare: p.pendingTickShare,
        overtake: p.overtake, overtakeTick: p.overtakeTick, maxPendingDepth: p.maxPendingDepth, atLeastTwoEarlier: p.atLeastTwoEarlier,
      });
    }
  }
}
writeCsv(path.join(ANALYSIS, 'window-latency-summary.csv'), Object.keys(windowCsv[0]), windowCsv);
console.log(JSON.stringify({ batchRows: batchCsv.length, tickSpreadRows: batchCsv.filter((r) => r.spreadKind === 'tickSpread').length, windowLatencyRows: windowCsv.length, changedJsonInputs: 0 }, null, 2));
