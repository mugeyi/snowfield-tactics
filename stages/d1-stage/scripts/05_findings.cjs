// Derives the D1 acceptance facts from the saved traces and counterfactual index.
// Deterministic, read-only; does not run matches.
const fs = require('fs');
const path = require('path');
const D = path.resolve(__dirname, '..');
const diagManifest = JSON.parse(fs.readFileSync(path.join(D, 'diagnostic-manifest.json'), 'utf8'));
const diagIndex = JSON.parse(fs.readFileSync(path.join(D, 'diagnostic-index.json'), 'utf8'));
const stateSummary = JSON.parse(fs.readFileSync(path.join(D, 'analysis', 'state-summary.json'), 'utf8'));
const cfManifest = JSON.parse(fs.readFileSync(path.join(D, 'counterfactual', 'counterfactual-manifest.json'), 'utf8'));
const cfIndex = JSON.parse(fs.readFileSync(path.join(D, 'counterfactual', 'counterfactual-index.json'), 'utf8'));
const readJsonl = (file) => fs.readFileSync(file, 'utf8').trim().split(/\n/).map(JSON.parse);
const round = (v, d = 4) => v == null ? null : Number(v.toFixed(d));
const cases = [];
for (const [i, c] of diagIndex.cases.entries()) {
  const m = diagManifest.cases[i];
  const state = stateSummary.find((x) => x.diagnosticId === c.diagnosticId);
  const snaps = readJsonl(path.join(D, 'traces', `${c.diagnosticId}.snapshots.jsonl`));
  const history = readJsonl(path.join(D, 'traces', `${c.diagnosticId}.command-history.jsonl`));
  const last = c.lastDamageEvent.tick;
  const final = c.termination.actualTick;
  const post = history.filter((h) => h.tick > last);
  const grouped = {};
  for (const h of post) {
    const key = `${h.side}|${h.kind}|${h.action}`;
    grouped[key] = (grouped[key] || 0) + 1;
  }
  const after = snaps.filter((s) => s.tick > last);
  const projectiledTicks = after.filter((s) => s.projectiles.length).map((s) => s.tick);
  const lastSnap = snaps.find((s) => s.tick === last);
  const preFinalSnap = snaps.find((s) => s.tick === final - 1) || null;
  const tailSeconds = round((final - last) / 30, 3);
  const lastDamage = { tick: last, elapsedSeconds: round(last / 30, 4), totalHpDrop: c.lastDamageEvent.totalHpDrop, unitChanges: c.lastDamageEvent.unitChanges };
  const entry = {
    diagnosticId: c.diagnosticId, originalCaseId: c.originalCaseId, role: c.role,
    source: c.termination.source, actualTick: final, elapsedSeconds: round(c.termination.elapsedSeconds, 4),
    outcome: c.outcome, engineResult: c.engineResult, evaluatorResult: c.evaluatorResult,
    originalResultDigest: c.originalResultDigest, diagnosticResultDigest: c.diagnosticResultDigest,
    digestMatchesOriginal: c.digestMatchesOriginal,
    lastDamage, tailSeconds,
    lastDamageSnapshot: {
      tick: last, sides: lastSnap.sides, orders: state.keySnapshots[0].perSide,
      apexLogic: state.keySnapshots[0].apexLogic,
      minimaxLogic: state.keySnapshots[0].minimaxLogic || null,
      museHorsearchers: state.keySnapshots[0].museHorsearchers || null,
    },
    preFinalDecisionSnapshot: preFinalSnap ? {
      tick: preFinalSnap.tick, elapsed: round(preFinalSnap.elapsed, 4),
      sides: preFinalSnap.sides, orders: state.keySnapshots[1].perSide,
      apexLogic: state.keySnapshots[1].apexLogic,
      minimaxLogic: state.keySnapshots[1].minimaxLogic || null,
      museHorsearchers: state.keySnapshots[1].museHorsearchers || null,
    } : null,
    postLastDamageCommands: { total: post.length, grouped },
    tailChecks: {
      snapshotsAfterLastDamage: after.length,
      pendingAttackSnapshotTicks: after.filter((s) => s.units.some((u) => u.pendingAttack)).map((s) => s.tick),
      staggerSnapshotTicks: after.filter((s) => s.units.some((u) => u.staggerT > 0)).map((s) => s.tick),
      guardBrokenSnapshotTicks: after.filter((s) => s.units.some((u) => u.guardBrokenT > 0)).map((s) => s.tick),
      projectileSnapshotsAfterLastDamage: projectiledTicks,
    },
  };
  if (c.role === 'tail') {
    const apexSide = m.candidateSide, opponentSide = apexSide === 'player' ? 'enemy' : 'player';
    const tailSnaps = snaps.filter((s) => s.tick >= last);
    const motion = { samples: tailSnaps.length, movingRange: null, maxSpeedByType: {}, maxStillTime: 0 };
    let minMoving = Infinity, maxMoving = 0;
    for (const s of tailSnaps) {
      const own = s.units.filter((u) => u.side === apexSide && !u.isCommander);
      const moving = own.filter((u) => u.speedCurrent > 0.2).length;
      minMoving = Math.min(minMoving, moving); maxMoving = Math.max(maxMoving, moving);
      for (const u of own) {
        motion.maxSpeedByType[u.type] = Math.max(motion.maxSpeedByType[u.type] || 0, u.speedCurrent);
        motion.maxStillTime = Math.max(motion.maxStillTime, u.stillTime || 0);
      }
    }
    motion.movingRange = [minMoving, maxMoving];
    entry.apexMotionAfterLastDamage = motion;
    if (m.opponentKey.startsWith('minimax')) {
      const samples = snaps.filter((s) => s.tick > last).map((s) => {
        const spear = s.units.filter((u) => u.side === opponentSide && u.type === 'spear');
        if (!spear.length) return { tick: s.tick, cavThreat: null };
        const sc = { x: spear.reduce((a, u) => a + u.x, 0) / spear.length, z: spear.reduce((a, u) => a + u.z, 0) / spear.length };
        const cav = s.units.filter((u) => u.side === apexSide && (u.type === 'lancer' || u.type === 'horsearcher') &&
          Math.hypot(u.x - sc.x, u.z - sc.z) < 24 && (u.speedCurrent > 3.5 || (u.chargePhase && u.chargePhase !== 'ready')));
        return { tick: s.tick, cavThreat: cav.length };
      });
      const hist = {};
      for (const x of samples) hist[x.cavThreat] = (hist[x.cavThreat] || 0) + 1;
      entry.minimaxTailCavThreatSamplesAfterLastDamage = { count: samples.length, histogram: hist, below2: samples.filter((x) => x.cavThreat !== null && x.cavThreat < 2).map((x) => x.tick) };
    }
  }
  cases.push(entry);
}
const cfs = cfIndex.results.map((r) => {
  const orig = cases.find((c) => c.diagnosticId === r.fromDiagnostic);
  const f = r.finalState;
  return {
    counterfactualId: r.counterfactualId, originalCaseId: r.originalCaseId, role: r.role,
    originalActualTick: orig.actualTick, counterfactualActualTick: r.termination.actualTick,
    secondsSaved: round((orig.actualTick - r.termination.actualTick) / 30, 3),
    originalOutcome: orig.outcome, counterfactualOutcome: r.outcome,
    originalEndReason: orig.outcome.endReason, counterfactualEndReason: r.outcome.endReason,
    firstAllApexChargeTick: r.firstAllApexChargeTick, afterTriggerSeconds: r.firstAllApexChargeTick == null ? null : round((r.termination.actualTick - r.firstAllApexChargeTick) / 30, 3),
    finalHpRaw: f.hpRaw, survivors: f.survivors, aliveByType: f.aliveByType, commanders: f.commanders,
    nonIdentityFieldsEqualForControl: r.comparedToOriginalDiagnostic ? r.comparedToOriginalDiagnostic.nonIdentityFieldsEqual : null,
  };
});
const out = {
  generatedAt: new Date().toISOString(),
  baseline: { branch: diagManifest.branch, head: diagManifest.baselineHead, main: diagManifest.baselineMain },
  diagnosticManifestSha256: fs.readFileSync(path.join(D, 'diagnostic-manifest.sha256'), 'utf8').trim().split(/\s+/)[0],
  diagnosticValidation: { cases: cases.length, allDigestsMatchOriginal: cases.every((c) => c.digestMatchesOriginal) },
  reconciliationWithC2: {
    note: 'C2 sampled every 1s (30 ticks); D1 per-tick HP tracking refines the exact last HP-drop tick. These are not new baseline samples.',
    c2SampledLastDropTick: { 'D1-diag-001': 2820, 'D1-diag-002': 2790, 'D1-diag-003': 2730 },
    d1ExactLastDropTick: { 'D1-diag-001': 2791, 'D1-diag-002': 2776, 'D1-diag-003': 2727 },
  },
  findings: {
    engineDefectFound: false,
    summary: 'After all surviving ranged ammunition is exhausted, Apex has only local defensive orders (retreat / defendArea). MiniMax spears are held by their own anti-cavalry cavThreat rule triggered by Apex horsearchers; Muse horsearchers with zero ammo retreat away. No unit has both an attack-capable target within reach/range and an order+ammo permitting attack. The engine executes those legal orders; the resulting 240s time-rule endings are therefore a strategy/game-design gap, not an order-execution defect.',
    allowedButNotDone: ['No engine.js edits', 'No evaluator edits', 'No strategy edits in repo', 'No new official win condition'],
  },
  cases, counterfactuals: cfs,
};
fs.mkdirSync(path.join(D, 'analysis'), { recursive: true });
fs.writeFileSync(path.join(D, 'analysis', 'd1-findings.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({
  diagnosticValidation: out.diagnosticValidation,
  cases: cases.map((c) => ({ id: c.diagnosticId, last: c.lastDamage.tick, tailSeconds: c.tailSeconds, post: c.postLastDamageCommands.grouped, checks: c.tailChecks })),
  counterfactuals: cfs.map((c) => ({ id: c.counterfactualId, origTick: c.originalActualTick, cfTick: c.counterfactualActualTick, saved: c.secondsSaved, origReason: c.originalEndReason, cfReason: c.counterfactualEndReason, trigger: c.firstAllApexChargeTick, after: c.afterTriggerSeconds, controlEq: c.nonIdentityFieldsEqualForControl })),
}, null, 2));
