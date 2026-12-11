// Gemini V2 Agent v1.0.0 — Snowfield Agent Protocol V2, single file, zero imports.

export const meta = {
  id: "gemini-v2-agent",
  name: "Gemini V2 Agent",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Synchronized spear-sword anvil with anti-stranding, range-gated anti-soft volley focus, dense-spear-aware lancer flank, and guard-ring commander."
};

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const SQUAD_OF = {
  spear: "apex-spear",
  sword: "apex-sword",
  archer: "apex-archer",
  lancer: "apex-lancer",
  horsearcher: "apex-ha"
};

function num(v, d = 0) { return Number.isFinite(v) ? v : d; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
function centroid(units) {
  if (!units.length) return null;
  let x = 0, z = 0;
  for (const u of units) { x += u.x; z += u.z; }
  return { x: x / units.length, z: z / units.length };
}
function hpSum(units) { return units.reduce((s, u) => s + Math.max(0, num(u.hp)), 0); }
function avgSpeed(units) {
  if (!units.length) return 0;
  return units.reduce((s, u) => s + Math.max(0, num(u.speed)), 0) / units.length;
}
function byType(units, t) { return units.filter(u => u.type === t); }
function nearestTo(point, units) {
  let best = null, bd = Infinity;
  for (const u of units) { const d = dist(point, u); if (d < bd) { bd = d; best = u; } }
  return best;
}
function countNear(point, units, r) {
  let n = 0;
  for (const u of units) if (dist(point, u) <= r) n++;
  return n;
}

export function decide(snapshot, context = {}) {
  const memory = (context.memory && context.memory.battleId === snapshot?.battleId)
    ? context.memory
    : {
        battleId: snapshot?.battleId,
        seq: 0,
        issued: {},
        squadsMade: false,
        cmdrMode: "stage",
        lancerMode: "stage"
      };
  memory.seq = (memory.seq || 0) + 1;
  const commands = [];
  try {
    plan(snapshot, memory, commands);
  } catch {
    return { commands: [], memory };
  }
  return { commands: commands.slice(0, 40), memory };
}

function plan(snapshot, memory, commands) {
  if (!snapshot || !Array.isArray(snapshot.units)) return;
  const side = snapshot.controlledSide === "enemy" ? "enemy" : "player";
  const foe = side === "player" ? "enemy" : "player";
  const fwd = side === "player" ? -1 : 1; // player moves toward -z, enemy toward +z
  const t = num(snapshot.simulationTime, 0);
  const halfW = clamp(num(snapshot.battlefieldSize?.width, 180) / 2 - 3, 20, 200);
  const halfD = clamp(num(snapshot.battlefieldSize?.depth, 180) / 2 - 3, 20, 200);
  const bound = p => ({ x: clamp(p.x, -halfW, halfW), z: clamp(p.z, -halfD, halfD) });

  const own = snapshot.units.filter(u => u && u.side === side && !u.dead && u.type !== "commander" && !u.manualControlLocked);
  const enemy = snapshot.units.filter(u => u && u.side === foe && !u.dead && u.type !== "commander");
  if (!own.length || !enemy.length) return;
  const ownCmdr = snapshot.commanders?.[side] || null;
  const foeCmdr = snapshot.commanders?.[foe] || null;

  const G = {}; for (const ty of TYPES) G[ty] = byType(own, ty);
  const E = {}; for (const ty of TYPES) E[ty] = byType(enemy, ty);
  const ownC = centroid(own), foeC = centroid(enemy);
  const ownInf = [...G.spear, ...G.sword];
  const foeInf = [...E.spear, ...E.sword];
  const ownInfC = centroid(ownInf) || ownC;
  const foeInfC = centroid(foeInf) || foeC;
  const hpRatio = hpSum(own) / Math.max(1, hpSum(own) + hpSum(enemy));
  const infGap = dist(ownInfC, foeInfC);
  const contact = infGap < 18;

  let counter = 0;
  const oid = label => `ax-${memory.seq}-${counter++}-${label}`;

  const existing = snapshot.agentSquads || {};
  if (!memory.squadsMade) {
    for (const ty of TYPES) {
      if (G[ty].length && !existing[SQUAD_OF[ty]]) {
        commands.push({
          clientOrderId: oid("sq"),
          type: "squad_create",
          squadId: SQUAD_OF[ty],
          name: SQUAD_OF[ty],
          unitIds: G[ty].map(u => u.id)
        });
      }
    }
    memory.squadsMade = true;
  }

  function orderUnits(key, units, action, target, sigExtra = "") {
    if (!units.length) return;
    const sig = action + "|" + sigExtra + "|" +
      (target ? [
        Number.isFinite(target.x) ? Math.round(target.x) : "",
        Number.isFinite(target.z) ? Math.round(target.z) : "",
        target.unitId ?? "",
        target.priority ?? "",
        target.radius ?? ""
      ].join(",") : "");
    if (memory.issued[key] === sig) return;
    memory.issued[key] = sig;
    commands.push({
      clientOrderId: oid(key),
      type: "unit_order",
      unitIds: units.map(u => u.id),
      action,
      ...(target ? { target } : {})
    });
  }

  function orderGroup(type, action, target, sigExtra = "") {
    const units = G[type];
    if (!units.length) return;
    const sig = action + "|" + sigExtra + "|" +
      (target ? [
        Number.isFinite(target.x) ? Math.round(target.x) : "",
        Number.isFinite(target.z) ? Math.round(target.z) : "",
        target.unitId ?? "",
        target.priority ?? "",
        target.radius ?? ""
      ].join(",") : "");
    if (memory.issued[type] === sig) return;
    memory.issued[type] = sig;
    const squadId = SQUAD_OF[type];
    const squad = existing[squadId];
    const livingIds = new Set(units.map(u => u.id));
    const squadCovers = squad && squad.unitIds.filter(id => livingIds.has(id)).length >=
      Math.max(1, Math.floor(units.length * 0.85));
    if (squadCovers) {
      commands.push({
        clientOrderId: oid(type),
        type: "squad_order",
        squadId,
        action,
        ...(target ? { target } : {})
      });
    } else {
      commands.push({
        clientOrderId: oid(type),
        type: "unit_order",
        unitIds: units.map(u => u.id),
        action,
        ...(target ? { target } : {})
      });
    }
  }

  const q = (p, step = 6) => bound({
    x: Math.round(p.x / step) * step,
    z: Math.round(p.z / step) * step
  });

  const foeCmdrDiving = foeCmdr && !foeCmdr.dead &&
    dist(ownInfC, foeCmdr) < 28 && dist(foeCmdr, foeInfC) > 7;
  const enemyRush = t < 16 && infGap < 40 && foeInfC.z * -fwd > -6;
  const losing = hpRatio < 0.44;
  const winning = hpRatio > 0.56;
  const endgame = t > 42;

  // 1. Ranged: Archer & Horsearcher (range-gated so they don't over-advance into cavalry)
  function planRanged(type, maxRange) {
    const allUnits = G[type];
    if (!allUnits.length) return;
    const shooters = allUnits.filter(u => num(u.ammo) > 0);
    const dry = allUnits.filter(u => num(u.ammo) <= 0);
    if (dry.length) {
      const safeRear = q({ x: ownC.x, z: ownInfC.z - fwd * 22 }, 6);
      orderUnits(`${type}-dry`, dry, "retreat", safeRear, "dry");
    }
    if (!shooters.length) return;

    const c = centroid(shooters);
    const slowLancers = E.lancer.filter(u => num(u.speed) < 3.0 && dist(c, u) <= maxRange + 5);
    const nearCav = [...E.lancer, ...E.horsearcher].filter(u => dist(c, u) < 30);

    let priority, area, radius = 16;
    if (foeCmdr && !foeCmdr.dead && (foeCmdrDiving || (num(foeCmdr.guardCount) <= 2 && foeCmdr.hp < 145)) && dist(c, foeCmdr) <= maxRange + 8) {
      priority = "nearest";
      area = { x: foeCmdr.x, z: foeCmdr.z };
      radius = 12;
    } else if (nearCav.length >= 3 && avgSpeed(nearCav) < 4.5) {
      priority = "cavalry";
      area = centroid(nearCav);
      radius = 16;
    } else if (slowLancers.length >= 3) {
      priority = "lancer";
      area = centroid(slowLancers);
      radius = 16;
    } else if (E.archer.length >= 3 && dist(c, centroid(E.archer)) <= maxRange + 10) {
      priority = "archer";
      area = centroid(E.archer);
      radius = 15;
    } else if (E.spear.length >= 3 && dist(c, centroid(E.spear)) <= maxRange + 8) {
      priority = "spear";
      area = centroid(E.spear);
      radius = 16;
    } else if (E.horsearcher.length >= 2 && dist(c, centroid(E.horsearcher)) <= maxRange + 6) {
      priority = "horsearcher";
      area = centroid(E.horsearcher);
      radius = 18;
    } else if (foeCmdr && !foeCmdr.dead && foeCmdr.hp < 95 && dist(c, foeCmdr) <= maxRange + 5) {
      priority = "nearest";
      area = { x: foeCmdr.x, z: foeCmdr.z };
      radius = 14;
    } else {
      priority = "infantry";
      area = foeInfC;
      radius = 20;
    }

    if (dry.length) {
      orderUnits(`${type}-shoot`, shooters, "volley", { ...q(area, 6), priority, radius });
    } else {
      orderGroup(type, "volley", { ...q(area, 6), priority, radius });
    }
  }
  planRanged("archer", 80);
  planRanged("horsearcher", 68);

  // 2. Spears: advance in formation to contact line, brace vs imminent lancer charge, never get stranded behind
  if (G.spear.length) {
    const spearC = centroid(G.spear);
    const foeMeleeNear = foeInf.filter(u => dist(spearC, u) < 14).length;
    const foeCavNear = [...E.lancer, ...E.horsearcher].filter(u => dist(spearC, u) < 26).length;
    const cavChargingUs = E.lancer.filter(u => dist(spearC, u) < 20 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" || num(u.speed) > 4.5));

    if (foeCmdrDiving) {
      orderGroup("spear", "defendArea", q({ x: foeCmdr.x, z: foeCmdr.z }, 4), "cmdr-dive");
    } else if (cavChargingUs.length >= 2 && foeMeleeNear < 2) {
      orderGroup("spear", "holdPosition", null, "brace");
    } else if (endgame && losing && foeCmdr && !foeCmdr.dead) {
      orderGroup("spear", "charge", null, "endgame");
    } else if (foeMeleeNear >= 3 || (dist(spearC, foeInfC) <= 18 && (enemyRush || (contact && foeCavNear >= 2)))) {
      orderGroup("spear", "defendArea", { ...q(spearC, 5), radius: 14 }, "settle");
    } else {
      const swordC0 = centroid(G.sword);
      let lineZ = ownInfC.z + fwd * clamp(infGap * 0.25, 3, 9);
      if (swordC0) {
        const cap = swordC0.z + fwd * 7;
        lineZ = fwd < 0 ? Math.max(lineZ, cap) : Math.min(lineZ, cap);
      }
      orderGroup("spear", "defendArea",
        { ...q({ x: clamp(foeInfC.x, ownInfC.x - 14, ownInfC.x + 14), z: lineZ }, 5), radius: 14 }, "advance");
    }
  }

  // 3. Swords: synchronized with spears, charge at contact
  if (G.sword.length) {
    const swordC = centroid(G.sword);
    const foeNear = enemy.filter(u => dist(swordC, u) < 24).length;
    if (foeCmdrDiving) {
      orderGroup("sword", "attackMove", q({ x: foeCmdr.x, z: foeCmdr.z }, 3), "cmdr-dive");
    } else if (contact || foeNear >= 4 || infGap < 34 || t > 16 || (endgame && losing)) {
      if (endgame && foeCmdr && !foeCmdr.dead && (losing || foeCmdr.hp < 85) && dist(swordC, foeCmdr) < 45) {
        orderGroup("sword", "attackMove", q({ x: foeCmdr.x, z: foeCmdr.z }, 4), "cmdr");
      } else {
        orderGroup("sword", "charge", null, "charge");
      }
    } else {
      const stage = { x: ownInfC.x, z: ownInfC.z - fwd * 2 };
      orderGroup("sword", "attackMove", q(stage, 5), "stage");
    }
  }

  // 4. Lancers: refuse dense stationary spear walls, hit archers/flank, disengage/recharge
  if (G.lancer.length) {
    const lanC = centroid(G.lancer);
    const recovering = G.lancer.filter(u => u.chargePhase === "recovering").length;
    const ready = G.lancer.filter(u => !u.chargePhase || u.chargePhase === "ready").length;
    const foeMeleeOnUs = foeInf.filter(u => dist(lanC, u) < 9).length;
    const archerC0 = centroid(E.archer);
    const nearSpears = archerC0 ? E.spear.filter(u => dist(archerC0, u) < 19) : [];
    const spearScreen = nearSpears.length >= 7 && avgSpeed(nearSpears) < 1.0;
    const targetPool = E.archer.length >= 3 ? E.archer
      : E.horsearcher.length >= 2 ? E.horsearcher
      : foeInf;
    let targetC = centroid(targetPool) || foeC;
    if (targetPool === E.archer && spearScreen) {
      const spearC0 = centroid(E.spear) || foeInfC;
      const sideSign = targetC.x >= spearC0.x ? 1 : -1;
      targetC = bound({ x: targetC.x + sideSign * 15, z: targetC.z - fwd * 5 });
    }
    const flankSign = targetC.x >= ownC.x ? 1 : -1;
    const stagePt = bound({ x: ownC.x + flankSign * 24, z: ownC.z + fwd * 4 });

    if (memory.lancerMode === "charge") {
      if ((recovering >= Math.ceil(G.lancer.length / 2) && foeMeleeOnUs >= 3) || !targetPool.length) {
        memory.lancerMode = "retreat";
      }
    } else if (memory.lancerMode === "retreat") {
      if (dist(lanC, stagePt) < 12 || (ready >= G.lancer.length * 0.7 && foeMeleeOnUs === 0)) {
        memory.lancerMode = "stage";
      }
    }
    if (memory.lancerMode === "stage") {
      const goTime = contact || t > 5.5 || enemyRush || foeCmdrDiving || dist(lanC, targetC) < 35 ||
        (endgame && foeCmdr && !foeCmdr.dead && foeCmdr.hp < 100);
      if (goTime && ready > 0) memory.lancerMode = "charge";
    }

    if (memory.lancerMode === "charge") {
      if (foeCmdrDiving || (endgame && foeCmdr && !foeCmdr.dead && (foeCmdr.hp < 100 || losing) && dist(lanC, foeCmdr) < 55)) {
        orderGroup("lancer", "flank", q({ x: foeCmdr.x, z: foeCmdr.z }, 4), "cmdr");
      } else {
        orderGroup("lancer", "flank", q(targetC, 7), "flank");
      }
    } else if (memory.lancerMode === "retreat") {
      orderGroup("lancer", "retreat", q(stagePt, 6), "retreat");
    } else {
      orderGroup("lancer", "flank", q(targetC, 7), "stage-flank");
    }
  }

  // 5. Commander: join melee edge with guard ring, hunt isolated enemy commander
  if (ownCmdr && !ownCmdr.dead && snapshot.capabilities?.commanderOrders !== false) {
    const cmd = { x: ownCmdr.x, z: ownCmdr.z };
    const hp = num(ownCmdr.hp, 210);
    const foeNearCmd = enemy.filter(u => dist(cmd, u) < 11);
    const chargingAtCmd = E.lancer.some(u =>
      (u.chargePhase === "charging" || u.chargePhase === "accelerating") && dist(cmd, u) < 26);
    const safePt = bound({
      x: ownInfC.x + (foeCmdr && foeCmdr.x > ownInfC.x ? -16 : 16),
      z: ownInfC.z - fwd * 16
    });
    const stagePt = bound({ x: ownInfC.x + 5, z: ownInfC.z - fwd * 7 });

    let mode = memory.cmdrMode || "stage";
    let dest = stagePt;

    const foeCmdrNear = foeCmdr && !foeCmdr.dead ? dist(cmd, foeCmdr) : Infinity;
    const ownNearFoeCmdr = foeCmdr ? countNear(foeCmdr, own, 15) : 0;
    const foeNearFoeCmdr = foeCmdr ? countNear(foeCmdr, enemy, 15) : 0;
    const engageDive = foeCmdrDiving && hp >= num(foeCmdr.hp, 0) - 15 &&
      ownNearFoeCmdr >= foeNearFoeCmdr + 2;
    const danger = (!engageDive && (foeNearCmd.length >= 4 || (chargingAtCmd && foeNearCmd.length >= 2))) ||
      hp < 95 || (foeCmdrNear < 16 && hp <= num(foeCmdr?.hp, 0) + 30);

    if (danger) mode = "safe";
    else if (mode === "safe" && foeNearCmd.length === 0 && foeCmdrNear > 24 && hp > 90) mode = "stage";

    if (engageDive) mode = "hunt";
    if (mode !== "safe" && foeCmdr && !foeCmdr.dead) {
      const dFoe = dist(cmd, foeCmdr);
      const foeGuard = countNear(foeCmdr, enemy, 13);
      const hunt = dFoe < 38 && hp > 110 &&
        (foeCmdr.hp < hp - 25 || foeCmdr.hp < 85 || ownNearFoeCmdr >= foeGuard + 2) &&
        (winning || foeCmdr.hp < 85 || ownNearFoeCmdr >= foeGuard + 3 || (endgame && losing));
      if (hunt) mode = "hunt";
      else if (mode === "hunt" && (dFoe > 48 || hp < 85)) mode = "stage";
    }
    if (mode !== "safe" && mode !== "hunt") {
      if (infGap < 27 && hp > 125 && (foeCmdrNear > 15 || !foeCmdr || foeCmdr.hp < hp - 40)) mode = "fight";
      else if (infGap >= 27) mode = "stage";
      else if (hp <= 100) mode = "stage";
    }
    memory.cmdrMode = mode;

    if (mode === "safe") dest = safePt;
    else if (mode === "hunt" && foeCmdr) dest = { x: foeCmdr.x, z: foeCmdr.z };
    else if (mode === "fight") {
      const front = nearestTo(ownInfC, foeInf) || foeInfC;
      dest = bound({ x: front.x + 3, z: front.z - fwd * 2 });
    } else dest = stagePt;

    const sig = mode + "|" + Math.round(dest.x / 4) + "," + Math.round(dest.z / 4);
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