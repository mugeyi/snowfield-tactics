// Muse V2 Agent 0.6.0 — Snowfield Agent Protocol V2, single file, zero imports.
// Diagnosis-driven redesign (see REPORT.md): MiniMax 1.0.0 ground down every
// infantry-rush system after t=30s with a stationary spear wall, archer
// hunting and a late lancer strike, but its commander posts behind its
// archers and its lancers wait until t>22s. 0.6.0 answers with a patient
// combined-arms system plus an early counterpunch: persistent per-type
// squads (squad cohesion proved to be a hidden strength variable), spear
// wall in front (holdPosition at contact / cavalry threat for brace and
// formation quality), swords counter-charge from behind the wall, archers
// advance to firing range without crossing the spear line and pick targets
// by expected arrow value (type value x hittability x clump), horse archers
// kite and preserve themselves, lancers strike early (t~9s) via a side
// waypoint at the enemy horse archers / archers / exposed commander, and
// the commander stays in the archer guard ring, hunting only a clean kill.
// Orders are signature-deduped so formation quality is not destroyed by
// re-anchoring.
export const meta = {
  id: "muse-v2-agent",
  name: "Muse V2 Agent",
  version: "0.6.0",
  protocolVersion: 2,
  description: "Patient spear wall, value-targeted arrow fire, preserved ranged arm, early waypoint lancer counterpunch, guarded commander."
};

const P = {
  spearGap: 21,        // spear line stops this far in front of enemy infantry
  swordGap: 13,        // sword contact line distance
  swordChargeGap: 24,  // infantry gap at which swords charge
  swordBack: 4,        // swords stage behind spear anchor (anchor mode)
  anchorMode: 0,       // 1 = rolling anchor infantry, 0 = contact-line infantry
  closeAt: 16,         // anchor close-in time
  stageGap: 20, closeGap: 5, armyPace: 3.1,
  lancerGo: 9,        // earliest lancer route time
  lancerGoEarly: 6,   // if enemy lancers mostly gone
  lancerTargetHA: 1,   // prefer horsearchers over archers
  spearGuard: 0,       // spears detached to guard archers
  cmdrFight: 0,        // commander joins melee with superiority
  archerAdvance: 1,    // archers proactively advance to 68m of enemy archers
  haKiteDist: 30,      // horsearchers retreat if enemy infantry closer
  swordDelayWall: 0,   // delay sword charge vs stationary spear wall
  quant: 3,
  cmdrBackArch: 12,   // commander posts this far behind archer centroid
  archerEvade: 1,
  useSquads: 1,       // persistent squads per type, squad_order when full group     // archers step back from charging lancers
};
const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const ARROW_VALUE = { archer: 1.75, horsearcher: 1.4, spear: 1.0, lancer: 0.8, sword: 0.4 };

function num(v, d = 0) { return Number.isFinite(v) ? v : d; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
function centroid(units) {
  if (!units || !units.length) return null;
  let x = 0, z = 0;
  for (const u of units) { x += num(u.x); z += num(u.z); }
  return { x: x / units.length, z: z / units.length };
}
function hpSum(units) { let s = 0; for (const u of units) s += Math.max(0, num(u.hp)); return s; }
function avgSpeed(units) {
  return units.length ? units.reduce((s, u) => s + Math.abs(num(u.speed)), 0) / units.length : 0;
}
function countNear(point, units, r) { let n = 0; for (const u of units) if (dist(point, u) <= r) n++; return n; }
function toward(from, to, len) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const m = Math.hypot(dx, dz) || 1;
  return { x: from.x + (dx / m) * len, z: from.z + (dz / m) * len };
}

export function decide(snapshot, context = {}) {
  const memory = (context.memory && context.memory.battleId === snapshot?.battleId)
    ? context.memory
    : { battleId: snapshot?.battleId, seq: 0, issued: {}, lan: "stage", lanSide: 1, anchor: null, assign: null, cmdrMode: "stage" };
  memory.seq = (memory.seq || 0) + 1;
  const commands = [];
  try { plan(snapshot, memory, commands); }
  catch { return { commands: [], memory }; }
  return { commands: commands.slice(0, 40), memory };
}

function plan(snapshot, memory, commands) {
  if (!snapshot || !Array.isArray(snapshot.units)) return;
  const side = snapshot.controlledSide === "enemy" ? "enemy" : "player";
  const foe = side === "player" ? "enemy" : "player";
  const fwd = side === "player" ? -1 : 1;
  const t = num(snapshot.simulationTime, 0);
  const half = clamp(num(snapshot.battlefieldSize?.width, 180) / 2 - 2, 20, 200);
  const bound = p => ({ x: clamp(num(p.x), -half, half), z: clamp(num(p.z), -half, half) });
  const q = (p, step = P.quant) => bound({ x: Math.round(p.x / step) * step, z: Math.round(p.z / step) * step });

  const locked = new Set(Array.isArray(snapshot.manualControl) ? snapshot.manualControl : []);
  const own = snapshot.units.filter(u => u && u.side === side && !u.dead && u.type !== "commander" && !locked.has(u.id) && !u.manualControlLocked);
  const enemy = snapshot.units.filter(u => u && u.side === foe && !u.dead && u.type !== "commander");
  if (!own.length || !enemy.length) return;
  const G = {}, E = {};
  for (const ty of TYPES) { G[ty] = own.filter(u => u.type === ty); E[ty] = enemy.filter(u => u.type === ty); }
  const ownCmdr = snapshot.commanders?.[side] || null;
  const foeCmdr = snapshot.commanders?.[foe] || null;
  const foeCmdrAlive = !!(foeCmdr && !foeCmdr.dead);

  const ownC = centroid(own), foeC = centroid(enemy);
  const ownInf = [...G.spear, ...G.sword];
  const foeInf = [...E.spear, ...E.sword];
  const ownInfC = centroid(ownInf) || ownC;
  const foeInfC = centroid(foeInf) || centroid(E.archer) || foeC;
  const spearC = centroid(G.spear) || ownInfC;
  const swordC = centroid(G.sword) || ownInfC;
  const ownHp = hpSum(own), foeHp = hpSum(enemy);
  const hpRatio = ownHp / Math.max(1, ownHp + foeHp);
  const infGap = dist(ownInfC, foeInfC);
  const contact = infGap < 18;
  const winning = hpRatio > 0.55, losing = hpRatio < 0.44, endgame = t > 42;

  let counter = 0;
  const oid = label => `m6-${memory.seq}-${counter++}-${label}`;
  function order(key, units, action, target, tag = "") {
    if (!units.length) return;
    const sig = action + "|" + tag + "|" + (target
      ? [target.unitId ?? "", Number.isFinite(target.x) ? Math.round(target.x / P.quant) : "",
         Number.isFinite(target.z) ? Math.round(target.z / P.quant) : "",
         target.priority ?? "", target.radius ?? ""].join(",")
      : "");
    if (memory.issued[key] === sig) return;
    memory.issued[key] = sig;
    const squadId = P.useSquads ? SQUAD_OF[key] : null;
    const squad = squadId ? (snapshot.agentSquads || {})[squadId] : null;
    const living = new Set(units.map(u => u.id));
    const covered = squad && squad.unitIds.filter(id => living.has(id)).length >=
      Math.max(1, Math.floor(units.length * 0.8));
    if (covered) {
      commands.push({ clientOrderId: oid(key), type: "squad_order", squadId, action, ...(target ? { target } : {}) });
    } else {
      commands.push({ clientOrderId: oid(key), type: "unit_order",
        unitIds: units.map(u => u.id), action, ...(target ? { target } : {}) });
    }
  }

  // persistent squads (cohesion): create once, then squad_order full groups
  const SQUAD_OF = { spear: "m6-spear", sword: "m6-sword", archer: "m6-archer", lancer: "m6-lancer", horsearcher: "m6-ha" };
  if (P.useSquads && !memory.squadsMade) {
    const existing = snapshot.agentSquads || {};
    for (const ty of TYPES) {
      if (G[ty].length && !existing[SQUAD_OF[ty]]) {
        commands.push({ clientOrderId: `m6-${memory.seq}-mk-${ty}`, type: "squad_create",
          squadId: SQUAD_OF[ty], name: SQUAD_OF[ty], unitIds: G[ty].map(u => u.id) });
      }
    }
    memory.squadsMade = true;
    if (commands.length) return;
  }

  // spear guard detachment (stable ids)
  if (!memory.assign) {
    const archC0 = centroid(G.archer) || ownC;
    const byArch = [...G.spear].sort((a, b) => dist(a, archC0) - dist(b, archC0));
    memory.assign = { spearGuard: byArch.slice(0, P.spearGuard).map(u => u.id) };
  }
  const spearGuard = G.spear.filter(u => memory.assign.spearGuard.includes(u.id));
  const spearMain = G.spear.filter(u => !memory.assign.spearGuard.includes(u.id));

  // --- rolling anchor (optional infantry mode) ---
  let dx = foeInfC.x - ownInfC.x, dz = foeInfC.z - ownInfC.z;
  let dl = Math.hypot(dx, dz);
  if (dl < 0.001) { dx = 0; dz = fwd; dl = 1; }
  dx /= dl; dz /= dl;
  const passive = t > 6 && avgSpeed(foeInf) < 1.5;
  const gap = (t > P.closeAt || passive) ? P.closeGap : P.stageGap;
  const frontFinal = bound({ x: foeInfC.x - dx * gap, z: foeInfC.z - dz * gap });
  if (!memory.anchor) memory.anchor = { x: ownInfC.x, z: ownInfC.z };
  const A = memory.anchor;
  const ahead = (frontFinal.x - A.x) * dx + (frontFinal.z - A.z) * dz;
  if (ahead > 0) { const step = Math.min(ahead, P.armyPace * 1.2); A.x += dx * step; A.z += dz * step; }
  const lead = (A.x - spearC.x) * dx + (A.z - spearC.z) * dz;
  if (lead > 7) { A.x -= dx * (lead - 7); A.z -= dz * (lead - 7); }
  const at = back => ({ x: A.x - dx * back, z: A.z - dz * back });

  const foeCmdrExposed = foeCmdrAlive && num(foeCmdr.guardCount) <= 4 &&
    dist(swordC, foeCmdr) < 30 && G.sword.length >= 2 && ownHp > foeHp * 0.75;
  const foeCmdrDiving = foeCmdrAlive && dist(ownInfC, foeCmdr) < 30 && dist(foeCmdr, foeInfC) > 8;

  // --- spears: wall in front ---
  function planSpears(key, units, guardDuty) {
    if (!units.length) return;
    const c = centroid(units);
    const foeCav = [...E.lancer, ...E.horsearcher];
    const cavThreat = foeCav.filter(u => dist(c, u) < 28 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" ||
       (Math.abs(num(u.speed)) > 4.2 && dist(u, c) < 22)));
    const meleeOn = foeInf.filter(u => dist(c, u) < 11).length;
    if (guardDuty && G.archer.length) {
      const archC = centroid(G.archer);
      const cavToArch = E.lancer.filter(u => dist(archC, u) < 46 &&
        (u.chargePhase === "charging" || u.chargePhase === "accelerating" || Math.abs(num(u.speed)) > 4.2));
      const foeLancersGone = E.lancer.length <= 1;
      if (cavToArch.length >= 2) {
        const cavC = centroid(cavToArch);
        const intercept = { x: (archC.x + cavC.x) / 2, z: (archC.z + cavC.z) / 2 };
        if (dist(c, intercept) < 8) order(key, units, "holdPosition", null, "guard-brace");
        else order(key, units, "defendArea", { ...q(intercept, 4), radius: 12 }, "guard-intercept");
        return;
      }
      if (!foeLancersGone && t < 38 && !contact) {
        const post = { x: archC.x + (archC.x >= ownInfC.x ? 8 : -8), z: archC.z + fwd * 9 };
        order(key, units, "defendArea", { ...q(post, 5), radius: 12 }, "guard-post");
        return;
      }
      // else fall through and fight with the line
    }
    if (cavThreat.length >= 1 && meleeOn < 2) {
      order(key, units, "holdPosition", null, "brace");
    } else if (contact || meleeOn >= 1) {
      order(key, units, "holdPosition", null, "wall");
    } else if (P.anchorMode) {
      order(key, units, "defendArea", q(at(0)), "advance");
    } else {
      order(key, units, "defendArea", { ...q(toward(foeInfC, ownInfC, P.spearGap), 6), radius: 16 }, "advance");
    }
  }
  planSpears("spear", spearGuard.length && G.archer.length ? spearMain : G.spear, false);
  if (spearGuard.length && G.archer.length) planSpears("spear-guard", spearGuard, true);

  // --- swords: hammer behind the wall ---
  if (G.sword.length) {
    const enemyAtSwords = foeInf.filter(u => dist(swordC, u) < 9).length;
    const foeSpearWall = E.spear.length >= 8 && avgSpeed(E.spear) < 1.0 && infGap > 16;
    if (foeCmdrExposed) {
      order("sword", G.sword, "attackMove", q(foeCmdr, 4), "hunt");
    } else if (foeInf.length <= Math.max(2, Math.floor(ownInf.length * 0.2)) &&
               (E.archer.length + E.horsearcher.length) > 0) {
      const tgtC = centroid(E.archer) || centroid(E.horsearcher) || foeC;
      order("sword", G.sword, "attackMove", q(tgtC, 8), "mopup");
    } else if (endgame && winning && infGap > 20) {
      order("sword", G.sword, "holdPosition", null, "preserve");
    } else if (contact || enemyAtSwords >= 1 ||
               (infGap < P.swordChargeGap && !(P.swordDelayWall && foeSpearWall && t < 34))) {
      order("sword", G.sword, "charge", null, "charge");
    } else if (P.anchorMode) {
      const meleeOnSword = foeInf.filter(u => dist(swordC, u) < 12).length;
      const meleeOnSpear = foeInf.filter(u => dist(spearC, u) < 9).length;
      if (meleeOnSword >= 2 || (dist(swordC, foeInfC) < 20 && t > P.closeAt) ||
          (meleeOnSpear >= 2 && dist(swordC, foeInfC) < 30) || (passive && dist(swordC, foeInfC) < 26)) {
        order("sword", G.sword, "attackMove", q(foeInfC, 8), "commit");
      } else {
        order("sword", G.sword, "defendArea", q(at(P.swordBack)), "advance");
      }
    } else {
      order("sword", G.sword, "attackMove", q(toward(foeInfC, ownInfC, P.swordGap), 6), "advance");
    }
  }

  // --- ranged: expected-arrow-value target selection, refuse melee ---
  const archC0 = centroid(G.archer) || ownC;
  let bestType = null, bestScore = -1, bestArea = null;
  for (const ty of TYPES) {
    const group = E[ty];
    if (!group.length) continue;
    const c = centroid(group);
    const reach = dist(archC0, c);
    if (reach > 92) continue;
    const clump = group.filter(u => dist(u, c) < 13);
    const slow = clump.filter(u => Math.abs(num(u.speed)) < 1.8).length;
    const hit = 0.55 + (clump.length ? slow / clump.length : 0) * 0.7;
    const score = clump.length * (ARROW_VALUE[ty] || 0.8) * hit / (1 + reach / 110);
    if (score > bestScore) { bestScore = score; bestType = ty; bestArea = c; }
  }
  if (!bestArea) {
    const anyNear = [...enemy].sort((a, b) => dist(archC0, a) - dist(archC0, b))[0];
    if (anyNear) { bestArea = { x: anyNear.x, z: anyNear.z }; bestType = anyNear.type; }
  }
  function planRanged(type) {
    const shooters = G[type].filter(u => num(u.ammo) > 0);
    const dry = G[type].filter(u => num(u.ammo) <= 0);
    if (dry.length) order(type + "-dry", dry, "retreat", q({ x: ownC.x, z: ownInfC.z - fwd * 24 }, 6), "dry");
    if (!shooters.length) return;
    const c = centroid(shooters);
    const enemyCav = [...E.lancer, ...E.horsearcher];
    const cavNear = enemyCav.filter(u => dist(c, u) < 26);
    const meleeOnUs = foeInf.filter(u => dist(c, u) < 16);
    if (type === "archer") {
      if (meleeOnUs.length >= 2) {
        order(type, shooters, "retreat", q({ x: c.x, z: spearC.z - fwd * 16 }, 6), "retreat");
        return;
      }
      if (P.archerEvade) {
        const threat = E.lancer.filter(u => dist(c, u) < 34 &&
          (u.chargePhase === "charging" || u.chargePhase === "accelerating" || Math.abs(num(u.speed)) > 4.2));
        const screenNear = ownInf.filter(u => dist(c, u) < 20).length;
        if (threat.length >= 3 && screenNear < 5) {
          const tc = centroid(threat);
          order(type, shooters, "retreat",
            q({ x: c.x + (c.x >= tc.x ? 12 : -12), z: spearC.z - fwd * 12 }, 5), "evade");
          return;
        }
      }
      if (P.archerAdvance) {
        const foeArchC = centroid(E.archer);
        const ref = foeArchC || foeInfC;
        const dRef = dist(c, ref);
        if (dRef > 70) {
          const k = (dRef - 68) / dRef;
          const p = { x: c.x + (ref.x - c.x) * k, z: c.z + (ref.z - c.z) * k };
          const s = (p.x - spearC.x) * dx + (p.z - spearC.z) * dz;
          if (s > -10) { p.x -= dx * (s + 10); p.z -= dz * (s + 10); }
          if (dist(c, p) > 6 && countNear(p, enemy, 22) === 0) {
            order(type, shooters, "defendArea", q(bound(p)), "pos");
            return;
          }
        }
      }
    } else if (dist(c, foeInfC) < P.haKiteDist) {
      order(type, shooters, "retreat", q(toward(foeInfC, c, 44), 6), "kite");
      return;
    }
    let target;
    if (foeCmdrDiving && num(foeCmdr.hp) < 150 && dist(c, foeCmdr) < 88 && num(foeCmdr.guardCount) <= 4) {
      target = { ...q(foeCmdr, 4), priority: "nearest", radius: 10 };
    } else if (foeCmdrAlive && num(foeCmdr.hp) < 130 && num(foeCmdr.guardCount) <= 4 && dist(c, foeCmdr) < 78) {
      target = { ...q(foeCmdr, 4), priority: "nearest", radius: 10 };
    } else if (cavNear.length >= 2 && cavNear.some(u => Math.abs(num(u.speed)) > 4)) {
      target = { ...q(centroid(cavNear), 6), priority: "cavalry", radius: 16 };
    } else if (bestArea) {
      target = { ...q(bestArea, 6), priority: bestType, radius: 15 };
    }
    if (target) order(type, shooters, "volley", target, "volley");
  }
  planRanged("archer");
  planRanged("horsearcher");

  // --- lancers: stage wide, late waypoint strike, rally ---
  if (G.lancer.length) {
    const lanC = centroid(G.lancer);
    const recovering = G.lancer.filter(u => u.chargePhase === "recovering").length;
    const cooling = G.lancer.filter(u => num(u.chargeCooldown) > 0.5).length;
    const ready = G.lancer.length - Math.max(recovering, cooling);
    const foeArchC = centroid(E.archer), foeHaC = centroid(E.horsearcher);
    let tgt = null, tag = "";
    const archScreened = foeArchC && countNear(foeArchC, foeInf, 18) >= Math.max(3, Math.floor(foeInf.length * 0.35));
    if (foeCmdrAlive && num(foeCmdr.guardCount) <= 3 && dist(lanC, foeCmdr) < 45) { tgt = { x: foeCmdr.x, z: foeCmdr.z }; tag = "cmdr"; }
    else if (P.lancerTargetHA && foeHaC && E.horsearcher.length >= 2) { tgt = foeHaC; tag = "ha"; }
    else if (foeArchC && !archScreened) { tgt = foeArchC; tag = "arch"; }
    else if (foeHaC && countNear(foeHaC, foeInf, 14) < Math.max(2, Math.floor(foeInf.length * 0.25))) { tgt = foeHaC; tag = "ha"; }
    else if (foeArchC) { tgt = foeArchC; tag = "arch"; }
    else if (foeInf.length) { tgt = foeInfC; tag = "inf"; }

    const dTgt = tgt ? dist(lanC, tgt) : Infinity;
    const foeMeleeOnLan = foeInf.filter(u => dist(lanC, u) < 9).length;
    const foeLanC = centroid(E.lancer);
    const foeLanThreat = foeLanC ? dist(lanC, foeLanC) : Infinity;

    let way = null, waySign = memory.lanSide || 1;
    if (tgt) {
      let best = null;
      for (const s of [-1, 1]) {
        const w = bound({ x: tgt.x + s * 26, z: tgt.z - fwd * 4 });
        let score = countNear(w, enemy, 20) * 30 + dist(lanC, w) * 0.4;
        if (foeLanC && Math.sign(foeLanC.x - tgt.x) === s) score += 25;
        if (s === memory.lanSide) score -= 12;
        if (!best || score < best.score) best = { w, s, score };
      }
      way = best.w; waySign = best.s;
      if (memory.lan !== "rally") memory.lanSide = waySign;
    }
    const rallyPt = bound({ x: A.x + waySign * 30, z: A.z - dz * 6 });

    let mode = memory.lan || "stage";
    if (mode === "strike") {
      if (recovering >= Math.ceil(G.lancer.length * 0.6) || foeMeleeOnLan >= 3) mode = "rally";
    } else if (mode === "rally") {
      if (ready >= G.lancer.length * 0.7 && foeMeleeOnLan === 0) mode = "stage";
    } else if (mode === "stage") {
      const enemyLancersGone = !foeLanC || E.lancer.length <= 2;
      if (tgt && ready > 0 && (t > P.lancerGo || (t > P.lancerGoEarly && enemyLancersGone))) mode = "route";
    }
    if (mode === "route") {
      const nearWay = way && dist(lanC, way) < 14;
      const clear = tgt && dTgt < 34 && foeLanThreat > 18;
      if (nearWay || clear) mode = "strike";
      else if (!tgt) mode = "stage";
    }
    memory.lan = mode;

    if (mode === "strike" && tgt) order("lancer", G.lancer, "flank", q(tgt, 8), tag);
    else if (mode === "route" && way) order("lancer", G.lancer, "move", q(way, 8), "route");
    else if (mode === "rally") order("lancer", G.lancer, "retreat", q(rallyPt, 10), "rally");
    else order("lancer", G.lancer, "move", q(bound({ x: A.x + waySign * 24, z: A.z - dz * 10 }), 10), "stage");
  }

  // --- commander: guard ring, clean hunt only ---
  if (ownCmdr && !ownCmdr.dead && snapshot.capabilities?.commanderOrders !== false) {
    const cmd = { x: ownCmdr.x, z: ownCmdr.z };
    const hp = num(ownCmdr.hp, 210);
    const foeNear = countNear(cmd, enemy, 12);
    const ownNear = countNear(cmd, own, 14);
    const foeCmdrDist = foeCmdrAlive ? dist(cmd, foeCmdr) : Infinity;
    const cmdrPt = at(P.swordBack + 14 + 12);
    const archPost = centroid(G.archer) || ownInfC;
    let dest = P.anchorMode ? cmdrPt : bound({ x: archPost.x, z: archPost.z - fwd * P.cmdrBackArch });
    let mode = "back";
    const guard = num(ownCmdr.guardCount, 0);
    const lancerOnCmd = [...E.lancer].some(u =>
      (u.chargePhase === "charging" || u.chargePhase === "accelerating") && dist(cmd, u) < 26);
    if (hp < 120 || foeNear >= 3 || (foeCmdrDist < 14 && hp < 170) ||
        (foeNear >= 3 && guard < 3) || (lancerOnCmd && foeNear >= 2)) {
      mode = "flee";
      dest = bound({ x: ownInfC.x + (foeCmdr && foeCmdr.x > ownInfC.x ? -18 : 18), z: ownInfC.z - fwd * 20 });
    } else if (foeCmdrAlive && hp > 140 && foeCmdrDist < 32 && num(foeCmdr.guardCount) <= 2 &&
               countNear(foeCmdr, own, 15) >= countNear(foeCmdr, enemy, 15) + 2 &&
               (num(foeCmdr.hp) < hp - 30 || winning || (endgame && losing))) {
      mode = "hunt";
      dest = { x: foeCmdr.x, z: foeCmdr.z };
    } else if (P.cmdrFight && ownNear >= 4 && foeNear <= 2 && hp > 150 && dist(cmd, foeInfC) < 32 &&
               (ownHp > foeHp * 1.2 || (ownHp > foeHp * 1.05 && foeInf.length <= 3))) {
      mode = "fight";
      const front = [...foeInf].sort((a, b) => dist(ownInfC, a) - dist(ownInfC, b))[0] || foeInfC;
      dest = { x: front.x, z: front.z };
    }
    const sig = mode + "|" + Math.round(dest.x / 5) + "," + Math.round(dest.z / 5);
    if (memory.issued.cmdr !== sig) {
      memory.issued.cmdr = sig;
      commands.push({ clientOrderId: oid("cmdr"), type: "commander_order", commanderId: ownCmdr.id, action: "move", target: bound(dest) });
    }
  }
}
