// Summarizes the D1 read-only traces at key ticks. No game replay here.
const fs = require('fs');
const path = require('path');
const D = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(D, 'diagnostic-manifest.json'), 'utf8'));
const index = JSON.parse(fs.readFileSync(path.join(D, 'diagnostic-index.json'), 'utf8'));
const readJsonl = (file) => fs.readFileSync(file, 'utf8').trim().split(/\n/).map(JSON.parse);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const center = (us) => us.length
  ? { x: us.reduce((s, u) => s + u.x, 0) / us.length, z: us.reduce((s, u) => s + u.z, 0) / us.length }
  : null;
const TYPES = ['spear', 'sword', 'archer', 'lancer', 'horsearcher'];
const out = [];
for (const [i, original] of manifest.cases.entries()) {
  const summary = index.cases[i];
  const id = summary.diagnosticId;
  const snaps = readJsonl(path.join(D, 'traces', `${id}.snapshots.jsonl`));
  const last = summary.lastDamageEvent.tick;
  const final = summary.termination.actualTick;
  const caseOut = {
    diagnosticId: id, originalCaseId: summary.originalCaseId, role: summary.role,
    lastDamageTick: last, finalTick: final, keySnapshots: [],
  };
  for (const tick of [...new Set([last, final - 1, final])].filter((t) => t > 0 && t <= final)) {
    const s = snaps.find((x) => x.tick === tick);
    if (!s) continue;
    const ap = original.candidateSide, op = ap === 'player' ? 'enemy' : 'player';
    const fwd = ap === 'player' ? -1 : 1;
    const base = { x: 0, z: -fwd * 59 };
    const apex = s.units.filter((u) => u.side === ap && !u.isCommander);
    const enemy = s.units.filter((u) => u.side === op && !u.isCommander);
    const perSide = {};
    for (const side of ['player', 'enemy']) {
      perSide[side] = {};
      for (const type of TYPES) {
        const us = s.units.filter((u) => u.side === side && !u.isCommander && u.type === type);
        const orderCounts = {};
        for (const u of us) {
          const a = u.currentOrder ? u.currentOrder.action : 'none';
          orderCounts[a] = (orderCounts[a] || 0) + 1;
        }
        perSide[side][type] = {
          n: us.length, hp: +us.reduce((a, u) => a + u.hp, 0).toFixed(2),
          ammo: us.reduce((a, u) => a + u.ammo, 0),
          withAmmo: us.filter((u) => u.ammo > 0).length,
          orderCounts,
          targets: us.filter((u) => u.target).length,
          minTargetDistance: us.some((u) => u.target)
            ? +Math.min(...us.filter((u) => u.target).map((u) => u.target.distance)).toFixed(2) : null,
          centroid: center(us),
        };
      }
    }
    const baseDist = enemy.map((u) => ({ d: +dist(u, base).toFixed(2), type: u.type, group: u.group })).sort((a, b) => a.d - b.d);
    const close = baseDist.some((e) => e.d < 19 && (e.type === 'lancer' || e.group === 'infantry'));
    const apexArchersWithAmmo = apex.filter((u) => u.type === 'archer' && u.ammo > 0);
    const apexHorsearchers = apex.filter((u) => u.type === 'horsearcher');
    const apexLancers = apex.filter((u) => u.type === 'lancer');
    const lc = center(apexLancers);
    const lancerRush = apexLancers.length > 0 && enemy.some((u) => u.type !== 'spear' && dist(u, base) < 29 && dist(u, lc) < 32);
    const rec = {
      tick, elapsed: s.elapsed, captureReason: s.captureReason,
      perSide,
      apexLogic: {
        base, close, nearestEnemyToBase: baseDist[0], enemyWithin19Count: baseDist.filter((e) => e.d < 19).length,
        apexArchersWithAmmo: apexArchersWithAmmo.length,
        apexArcherAmmo: apexArchersWithAmmo.reduce((a, u) => a + u.ammo, 0),
        apexHorsearchers: apexHorsearchers.length,
        apexHorsearchersWithin24OfOpponentSpearCentroid: null,
        apexLancers: apexLancers.length, lancerRush,
        enemyArchersWithin80OfApexArcherCenter: null,
      },
    };
    const oppSpears = enemy.filter((u) => u.type === 'spear');
    const sc = center(oppSpears);
    if (sc) {
      rec.apexLogic.apexHorsearchersWithin24OfOpponentSpearCentroid =
        apexHorsearchers.filter((u) => dist(u, sc) < 24).length;
    }
    const ac = center(apexArchersWithAmmo);
    if (ac) rec.apexLogic.enemyArchersWithin80OfApexArcherCenter = enemy.filter((u) => u.type === 'archer' && dist(u, ac) < 80).length;
    if (original.opponentKey.startsWith('minimax')) {
      const apexCav = apex.filter((u) => u.type === 'lancer' || u.type === 'horsearcher');
      rec.minimaxLogic = {
        spearCentroid: sc,
        cavThreat: sc ? apexCav.filter((u) => dist(u, sc) < 24 && (u.speedCurrent > 3.5 || (u.chargePhase && u.chargePhase !== 'ready'))).length : null,
        cavDetails: sc ? apexCav.filter((u) => dist(u, sc) < 24).map((u) => ({ type: u.type, d: +dist(u, sc).toFixed(2), speedCurrent: +u.speedCurrent.toFixed(2) })) : [],
        meleeOnSpear: sc ? apex.filter((u) => (u.type === 'spear' || u.type === 'sword') && dist(u, sc) < 9).length : null,
      };
    }
    if (original.opponentKey.startsWith('muse')) {
      rec.museHorsearchers = enemy.filter((u) => u.type === 'horsearcher').map((u) => ({
        id: u.id, hp: u.hp, ammo: u.ammo, x: u.x, z: u.z, speedCurrent: u.speedCurrent,
        order: u.currentOrder ? u.currentOrder.action : null, target: u.target,
      }));
    }
    rec.commander = s.sides[ap].commander;
    rec.opponentCommander = s.sides[op].commander;
    rec.runtime = s.runtime;
    caseOut.keySnapshots.push(rec);
  }
  out.push(caseOut);
}
fs.writeFileSync(path.join(D, 'analysis', 'state-summary.json'), JSON.stringify(out, null, 2) + '\n');
for (const c of out) {
  console.log('\n===', c.diagnosticId, c.originalCaseId, 'role', c.role, 'lastDamage', c.lastDamageTick, 'final', c.finalTick);
  for (const s of c.keySnapshots) {
    const ap = manifest.cases.find((x) => x.diagnosticId === c.diagnosticId).candidateSide;
    const op = ap === 'player' ? 'enemy' : 'player';
    console.log('\nTICK', s.tick, 'elapsed', s.elapsed, s.captureReason);
    console.log('apex', ap, 'perType', JSON.stringify(s.perSide[ap]));
    console.log('opponent', op, 'perType', JSON.stringify(s.perSide[op]));
    console.log('apexLogic', JSON.stringify(s.apexLogic));
    if (s.minimaxLogic) console.log('minimaxLogic', JSON.stringify(s.minimaxLogic));
    if (s.museHorsearchers) console.log('museHorsearchers', JSON.stringify(s.museHorsearchers));
  }
}
