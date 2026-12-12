// Gemini V2 Agent v2.7.0 — Snowfield Agent Protocol V2, single file, zero imports.

export const meta = {
  id: "gemini-v2-agent",
  name: "Gemini V2 Agent",
  version: "2.7.0",
  protocolVersion: 2,
  description: "Dynamic anti-raid spear intercept, cohesive spear wall, synchronized sword hammer, value-targeted kiting ranged arm, waypoint lancer strike, and zero-feed commander."
};

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const SQUAD_OF = {
  spear: "gem-spear",
  sword: "gem-sword",
  archer: "gem-archer",
  lancer: "gem-lancer",
  horsearcher: "gem-ha"
};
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
function countNear(point, units, r) {
  let n = 0;
  for (const u of units) if (dist(point, u) <= r) n++;
  return n;
}
function toward(from, to, len) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const m = Math.hypot(dx, dz) || 1;
  return { x: from.x + (dx / m) * len, z: from.z + (dz / m) * len };
}

export function decide(snapshot, context = {}) {
  let memory = (context && context.memory) || {};
  try {
    if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.units)) {
      return { commands: [], memory };
    }
    if (memory.battleId !== snapshot.battleId) {
      memory = {
        battleId: snapshot.battleId,
        seq: 0,
        issued: {},
        squadsMade: false,
        lan: "stage",
        lanSide: 1,
        guardIds: null
      };
    }
    memory.seq = (memory.seq || 0) + 1;
    const commands = [];
    plan(snapshot, memory, commands);
    return { commands: commands.slice(0, 40), memory };
  } catch {
    return { commands: [], memory };
  }
}

function plan(snapshot, memory, commands) {
  const side = snapshot.controlledSide === "enemy" ? "enemy" : "player";
  const foe = side === "player" ? "enemy" : "player";
  const fwd = side === "player" ? -1 : 1;
  const t = num(snapshot.simulationTime, 0);
  const half = clamp(num(snapshot.battlefieldSize && snapshot.battlefieldSize.width, 180) / 2 - 2, 20, 200);
  const bound = p => ({ x: clamp(num(p.x), -half, half), z: clamp(num(p.z), -half, half) });
  const q = (p, step = 4) => bound({
    x: Math.round(num(p.x) / step) * step,
    z: Math.round(num(p.z) / step) * step
  });

  const locked = new Set(Array.isArray(snapshot.manualControl) ? snapshot.manualControl : []);
  const own = [];
  const enemy = [];
  for (const u of snapshot.units) {
    if (!u || u.dead || u.type === "commander") continue;
    if (u.side === side) {
      if (!locked.has(u.id) && !u.manualControlLocked) own.push(u);
    } else if (u.side === foe) {
      enemy.push(u);
    }
  }
  if (!own.length || !enemy.length) return;

  const G = {}, E = {};
  for (const ty of TYPES) {
    G[ty] = own.filter(u => u.type === ty);
    E[ty] = enemy.filter(u => u.type === ty);
  }
  const ownCmdr = (snapshot.commanders && snapshot.commanders[side]) || null;
  const foeCmdr = (snapshot.commanders && snapshot.commanders[foe]) || null;
  const ownCmdrAlive = !!(ownCmdr && !ownCmdr.dead);
  const foeCmdrAlive = !!(foeCmdr && !foeCmdr.dead);

  const ownC = centroid(own);
  const foeC = centroid(enemy);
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
  const winning = hpRatio > 0.55;
  const losing = hpRatio < 0.44;
  const endgame = t > 42;

  let counter = 0;
  const oid = label => `g2-${memory.seq}-${counter++}-${label}`;

  const existing = snapshot.agentSquads || {};
  if (!memory.squadsMade) {
    for (const ty of TYPES) {
      if (G[ty].length && !existing[SQUAD_OF[ty]]) {
        commands.push({
          clientOrderId: oid("mk-" + ty),
          type: "squad_create",
          squadId: SQUAD_OF[ty],
          name: SQUAD_OF[ty],
          unitIds: G[ty].map(u => u.id)
        });
      }
    }
    memory.squadsMade = true;
    if (commands.length) return;
  }

  function order(key, units, action, target, tag = "") {
    if (!units || !units.length) return;
    const sig = action + "|" + tag + "|" + (target
      ? [
          target.unitId ?? "",
          Number.isFinite(target.x) ? Math.round(target.x / 3) : "",
          Number.isFinite(target.z) ? Math.round(target.z / 3) : "",
          target.priority ?? "",
          target.radius ?? ""
        ].join(",")
      : "");
    if (memory.issued[key] === sig) return;
    memory.issued[key] = sig;
    const squadId = SQUAD_OF[key];
    const squad = squadId ? existing[squadId] : null;
    const living = new Set(units.map(u => u.id));
    const covered = squad && squad.unitIds.filter(id => living.has(id)).length >=
      Math.max(1, Math.floor(units.length * 0.8));
    if (covered) {
      commands.push({
        clientOrderId: oid(key),
        type: "squad_order",
        squadId,
        action,
        ...(target ? { target } : {})
      });
    } else {
      commands.push({
        clientOrderId: oid(key),
        type: "unit_order",
        unitIds: units.map(u => u.id),
        action,
        ...(target ? { target } : {})
      });
    }
  }

  let dx = foeInfC.x - ownInfC.x, dz = foeInfC.z - ownInfC.z;
  let dl = Math.hypot(dx, dz);
  if (dl < 0.001) { dx = 0; dz = fwd; dl = 1; }
  dx /= dl; dz /= dl;

  const foeCmdrExposed = foeCmdrAlive && num(foeCmdr.guardCount) <= 4 &&
    dist(swordC, foeCmdr) < 30 && G.sword.length >= 2 && ownHp > foeHp * 0.75;
  const foeCmdrDiving = foeCmdrAlive && dist(ownInfC, foeCmdr) < 30 && dist(foeCmdr, foeInfC) > 8;

  // 1. Spears: cohesive main wall + dynamic 4-spear anti-raid intercept when lancers dive archers
  if (G.spear.length) {
    const archC = centroid(G.archer);
    const cavToArch = archC && t < 38 ? E.lancer.filter(u => dist(archC, u) < 44 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" || Math.abs(num(u.speed)) > 4.0)) : [];

    if (!memory.guardIds && G.spear.length >= 8 && archC) {
      const sorted = [...G.spear].sort((a, b) => dist(a, archC) - dist(b, archC));
      memory.guardIds = sorted.slice(0, 4).map(u => u.id);
    }
    const guardSet = new Set(memory.guardIds || []);
    const spearGuard = G.spear.filter(u => guardSet.has(u.id));
    const spearMain = G.spear.filter(u => !guardSet.has(u.id));

    if (cavToArch.length >= 2 && spearGuard.length >= 2 && spearMain.length >= 6) {
      const cavC = centroid(cavToArch);
      const intercept = { x: (archC.x + cavC.x) / 2, z: (archC.z + cavC.z) / 2 };
      const gC = centroid(spearGuard);
      if (dist(gC, intercept) < 8) {
        order("spear-guard", spearGuard, "holdPosition", null, "guard-brace");
      } else {
        order("spear-guard", spearGuard, "defendArea", { ...q(intercept, 4), radius: 12 }, "guard-intercept");
      }
      const mC = centroid(spearMain);
      const meleeMain = foeInf.filter(u => dist(mC, u) < 11).length;
      if (meleeMain >= 1) {
        order("spear-main", spearMain, "holdPosition", null, "wall");
      } else {
        order("spear-main", spearMain, "defendArea", { ...q(toward(foeInfC, ownInfC, 18), 5), radius: 14 }, "advance");
      }
    } else {
      const cavThreat = E.lancer.filter(u => dist(spearC, u) < 23 &&
        (u.chargePhase === "charging" || u.chargePhase === "accelerating" || Math.abs(num(u.speed)) > 4.5));
      const meleeOn = foeInf.filter(u => dist(spearC, u) < 11).length;

      if (foeCmdrDiving && meleeOn < 2) {
        order("spear", G.spear, "defendArea", q(foeCmdr, 4), "cmdr-dive");
      } else if (cavThreat.length >= 2 && meleeOn < 2) {
        order("spear", G.spear, "holdPosition", null, "brace");
      } else if (meleeOn >= 1) {
        order("spear", G.spear, "holdPosition", null, "wall");
      } else {
        const advPt = toward(foeInfC, ownInfC, 18);
        order("spear", G.spear, "defendArea", { ...q(advPt, 5), radius: 14 }, "advance");
      }
    }
  }

  // 2. Swords: stage behind spears, counter-charge at contact
  if (G.sword.length) {
    const enemyAtSwords = foeInf.filter(u => dist(swordC, u) < 10).length;
    if (foeCmdrExposed) {
      order("sword", G.sword, "attackMove", q(foeCmdr, 4), "hunt");
    } else if (foeInf.length <= Math.max(2, Math.floor(ownInf.length * 0.2)) &&
               (E.archer.length + E.horsearcher.length) > 0) {
      const tgtC = centroid(E.archer) || centroid(E.horsearcher) || foeC;
      order("sword", G.sword, "attackMove", q(tgtC, 8), "mopup");
    } else if (endgame && winning && infGap > 20) {
      order("sword", G.sword, "holdPosition", null, "preserve");
    } else if (contact || enemyAtSwords >= 1 || infGap < 23) {
      order("sword", G.sword, "charge", null, "charge");
    } else {
      order("sword", G.sword, "attackMove", q(toward(foeInfC, ownInfC, 14), 5), "advance");
    }
  }

  // 3. Ranged: expected-arrow-value targeting + spear-line cap + evade + horsearcher 30m kite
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
    if (dry.length) {
      order(type + "-dry", dry, "retreat", q({ x: ownC.x, z: ownInfC.z - fwd * 24 }, 6), "dry");
    }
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
      const threat = E.lancer.filter(u => dist(c, u) < 34 &&
        (u.chargePhase === "charging" || u.chargePhase === "accelerating" || Math.abs(num(u.speed)) > 4.2));
      const screenNear = ownInf.filter(u => dist(c, u) < 20).length;
      if (threat.length >= 2 && screenNear < 5) {
        const tc = centroid(threat);
        order(type, shooters, "retreat",
          q({ x: c.x + (c.x >= tc.x ? 12 : -12), z: spearC.z - fwd * 12 }, 5), "evade");
        return;
      }
      const foeArchC = centroid(E.archer);
      const ref = foeArchC || foeInfC;
      const dRef = dist(c, ref);
      if (dRef > 70) {
        const k = (dRef - 68) / dRef;
        const p = { x: c.x + (ref.x - c.x) * k, z: c.z + (ref.z - c.z) * k };
        const s = (p.x - spearC.x) * dx + (p.z - spearC.z) * dz;
        if (s > -10) { p.x -= dx * (s + 10); p.z -= dz * (s + 10); }
        if (dist(c, p) > 6 && countNear(p, enemy, 22) === 0) {
          order(type, shooters, "defendArea", q(bound(p), 4), "pos");
          return;
        }
      }
    } else {
      const nearThreat = [...foeInf, ...E.lancer.filter(u => Math.abs(num(u.speed)) > 3.5)]
        .filter(u => dist(c, u) < 30);
      if (nearThreat.length >= 2 || dist(c, foeInfC) < 28) {
        const tc = centroid(nearThreat) || foeInfC;
        order(type, shooters, "retreat", q(toward(tc, c, 44), 6), "kite");
        return;
      }
    }

    let target = null;
    if (foeCmdrDiving && num(foeCmdr.hp) < 150 && dist(c, foeCmdr) < 88 && num(foeCmdr.guardCount) <= 4) {
      target = { ...q(foeCmdr, 4), priority: "nearest", radius: 10 };
    } else if (foeCmdrAlive && num(foeCmdr.hp) < 130 && num(foeCmdr.guardCount) <= 4 && dist(c, foeCmdr) < 78) {
      target = { ...q(foeCmdr, 4), priority: "nearest", radius: 10 };
    } else if (cavNear.length >= 2 && cavNear.some(u => Math.abs(num(u.speed)) > 4)) {
      target = { ...q(centroid(cavNear), 6), priority: "cavalry", radius: 16 };
    } else if (bestArea) {
      target = { ...q(bestArea, 6), priority: bestType, radius: 15 };
    }
    if (target) {
      order(dry.length ? type + "-shoot" : type, shooters, "volley", target, "volley");
    }
  }
  planRanged("archer");
  planRanged("horsearcher");

  // 4. Lancers: early side-waypoint strike (t > 9s)
  if (G.lancer.length) {
    const lanC = centroid(G.lancer);
    const recovering = G.lancer.filter(u => u.chargePhase === "recovering").length;
    const cooling = G.lancer.filter(u => num(u.chargeCooldown) > 0.5).length;
    const ready = G.lancer.length - Math.max(recovering, cooling);
    const foeArchC = centroid(E.archer);
    const foeHaC = centroid(E.horsearcher);

    let tgt = null, tag = "";
    const archScreened = foeArchC && countNear(foeArchC, foeInf, 18) >= Math.max(3, Math.floor(foeInf.length * 0.35));
    if (foeCmdrAlive && num(foeCmdr.guardCount) <= 3 && dist(lanC, foeCmdr) < 46) {
      tgt = { x: foeCmdr.x, z: foeCmdr.z }; tag = "cmdr";
    } else if (foeHaC && E.horsearcher.length >= 2 && countNear(foeHaC, E.spear, 16) < 4) {
      tgt = foeHaC; tag = "ha";
    } else if (foeArchC && !archScreened) {
      tgt = foeArchC; tag = "arch";
    } else if (foeHaC && countNear(foeHaC, foeInf, 14) < Math.max(2, Math.floor(foeInf.length * 0.25))) {
      tgt = foeHaC; tag = "ha";
    } else if (foeArchC) {
      tgt = foeArchC; tag = "arch";
    } else if (foeInf.length) {
      tgt = foeInfC; tag = "inf";
    }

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
    const rallyPt = bound({ x: ownInfC.x + waySign * 28, z: ownInfC.z - dz * 6 });

    let mode = memory.lan || "stage";
    if (mode === "strike") {
      if (recovering >= Math.ceil(G.lancer.length * 0.6) || foeMeleeOnLan >= 3) mode = "rally";
    } else if (mode === "rally") {
      if (ready >= G.lancer.length * 0.7 && foeMeleeOnLan === 0) mode = "stage";
    } else if (mode === "stage") {
      const enemyLancersGone = !foeLanC || E.lancer.length <= 2;
      if (tgt && ready > 0 && (t > 9 || (t > 6 && enemyLancersGone))) mode = "route";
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
    else if (mode === "rally") order("lancer", G.lancer, "retreat", q(rallyPt, 8), "rally");
    else order("lancer", G.lancer, "move", q(bound({ x: ownInfC.x + waySign * 24, z: ownInfC.z - dz * 8 }), 8), "stage");
  }

  // 5. Commander: guard-ring behind archers, zero-feed safety
  if (ownCmdrAlive && !(snapshot.capabilities && snapshot.capabilities.commanderOrders === false)) {
    const cmd = { x: ownCmdr.x, z: ownCmdr.z };
    const hp = num(ownCmdr.hp, 210);
    const foeNear = countNear(cmd, enemy, 12);
    const guard = num(ownCmdr.guardCount, 0);
    const foeCmdrDist = foeCmdrAlive ? dist(cmd, foeCmdr) : Infinity;
    const archPost = centroid(G.archer) || ownInfC;
    const lancerOnCmd = E.lancer.some(u =>
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" || Math.abs(num(u.speed)) > 4.5) && dist(cmd, u) < 26);

    let dest = bound({ x: archPost.x, z: archPost.z - fwd * 6 });
    let mode = "back";

    if (hp < 135 || foeNear >= 3 || (foeCmdrDist < 14 && hp < 175) ||
        (foeNear >= 2 && guard < 3) || (lancerOnCmd && guard < 4)) {
      mode = "flee";
      dest = bound(toward(archPost, spearC, 5));
    } else if (foeCmdrAlive && hp > 165 && foeCmdrDist < 24 && num(foeCmdr.guardCount) <= 1 &&
               countNear(foeCmdr, own, 15) >= countNear(foeCmdr, enemy, 15) + 2 &&
               (num(foeCmdr.hp) < hp - 35 || winning || (endgame && losing))) {
      mode = "hunt";
      dest = { x: foeCmdr.x, z: foeCmdr.z };
    }

    const sig = mode + "|" + Math.round(dest.x / 5) + "," + Math.round(dest.z / 5);
    if (memory.issued.cmdr !== sig) {
      memory.issued.cmdr = sig;
      commands.push({
        clientOrderId: oid("cmdr"),
        type: "commander_order",
        commanderId: ownCmdr.id,
        action: "move",
        target: bound(dest)
      });
    }
  }
}