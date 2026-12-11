// Muse V2 Agent 0.4.1 — Snowfield Agent Protocol V2, single file, zero imports.
// 0.4.1: define avgSpeed() (was referenced but undefined in 0.4.0; the lancer
// disengage check threw and decide() returned empty commands that decision).
// Iterated for the P0+P1+P2 mechanics: maneuver-phase opening, spear brace
// vs cavalry charges, lancers that refuse braced spear fronts and keep their
// speed under arrow fire (moving targets are hard to hit), volleys aimed at
// slow/stationary targets and shield fronts (guard-break), flank/rear arcs,
// and a commander who fights inside his guard ring and only hunts an
// isolated enemy commander.

export const meta = {
  id: "muse-v2-agent",
  name: "Muse V2 Agent",
  version: "0.4.1",
  protocolVersion: 2,
  description: "Brace vs cavalry, momentum charges, guard-ring commander, speed-aware volleys."
};

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const SQUAD_OF = {
  spear: "muse-spear-line",
  sword: "muse-sword-guard",
  archer: "muse-archer-core",
  lancer: "muse-lancer-reserve",
  horsearcher: "muse-horse-screen"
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
    : { battleId: snapshot?.battleId, seq: 0, issued: {}, squadsMade: false, cmdrMode: "stage", lancerMode: "stage" };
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
  const fwd = side === "player" ? -1 : 1; // forward z direction
  const t = num(snapshot.simulationTime, 0);
  const half = clamp(num(snapshot.battlefieldSize?.width, 180) / 2 - 3, 20, 200);
  const bound = p => ({ x: clamp(p.x, -half, half), z: clamp(p.z, -half, half) });

  const own = snapshot.units.filter(u => u && u.side === side && !u.dead && u.type !== "commander");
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
  const contact = infGap < 17;

  let counter = 0;
  const oid = label => `m4-${memory.seq}-${counter++}-${label}`;

  // --- squads (create once; orders still go out as unit_orders immediately) ---
  const existing = snapshot.agentSquads || {};
  if (!memory.squadsMade) {
    for (const ty of TYPES) {
      if (G[ty].length && !existing[SQUAD_OF[ty]]) {
        commands.push({
          clientOrderId: oid("squad"), type: "squad_create",
          squadId: SQUAD_OF[ty], name: SQUAD_OF[ty],
          unitIds: G[ty].map(u => u.id)
        });
      }
    }
    memory.squadsMade = true;
  }

  // Issue an order to a type group only when its signature changes.
  function orderGroup(type, action, target, sigExtra = "") {
    const units = G[type];
    if (!units.length) return;
    const sig = action + "|" + sigExtra + "|" +
      (target ? [target.x?.toFixed(0), target.z?.toFixed(0), target.unitId ?? "", target.priority ?? ""].join(",") : "");
    if (memory.issued[type] === sig) return;
    memory.issued[type] = sig;
    const squadId = SQUAD_OF[type];
    const squad = existing[squadId];
    const livingIds = new Set(units.map(u => u.id));
    const squadCovers = squad && squad.unitIds.filter(id => livingIds.has(id)).length >=
      Math.max(1, Math.floor(units.length * 0.8));
    if (squadCovers) {
      commands.push({
        clientOrderId: oid(type), type: "squad_order", squadId, action,
        ...(target ? { target } : {})
      });
    } else {
      commands.push({
        clientOrderId: oid(type), type: "unit_order",
        unitIds: units.map(u => u.id), action,
        ...(target ? { target } : {})
      });
    }
  }
  // Order an explicit subset (detachments) via unit_order, own signature key.
  function orderUnits(key, units, action, target, sigExtra = "") {
    if (!units.length) return;
    const sig = action + "|" + sigExtra + "|" +
      (target ? [target.x?.toFixed(0), target.z?.toFixed(0), target.unitId ?? "", target.priority ?? ""].join(",") : "");
    if (memory.issued[key] === sig) return;
    memory.issued[key] = sig;
    commands.push({
      clientOrderId: oid(key), type: "unit_order",
      unitIds: units.map(u => u.id), action,
      ...(target ? { target } : {})
    });
  }
  // Quantize a point so small drift does not re-issue orders.
  const q = (p, step = 6) => bound({
    x: Math.round(p.x / step) * step,
    z: Math.round(p.z / step) * step
  });

  const foeCmdrDiving = foeCmdr && !foeCmdr.dead &&
    dist(ownInfC, foeCmdr) < 27 && dist(foeCmdr, foeInfC) > 7;
  const enemyRush = t < 16 && infGap < 40 && foeInfC.z * -fwd > -6;
  const losing = hpRatio < 0.44;
  const winning = hpRatio > 0.56;
  const endgame = t > 42;

  // --- ranged: volley with priority. Never position-order ranged units. ---
  function volleyPlan(type) {
    const units = G[type].filter(u => num(u.ammo) > 0);
    if (!units.length) return;
    const c = centroid(units);
    const nearCav = [...E.lancer, ...E.horsearcher].filter(u => dist(c, u) < 34);
    let priority, area;
    if (foeCmdrDiving && foeCmdr.hp < 145 && dist(c, foeCmdr) < 90) {
      priority = "nearest"; area = { x: foeCmdr.x, z: foeCmdr.z };
      orderGroup(type, "volley", { ...q(area, 4), priority, radius: 13 });
      return;
    } else if (contact && E.sword.length >= 5) {
      // focus the shield front to break guard stamina once lines are engaged
      priority = "sword"; area = centroid(E.sword);
    } else if (nearCav.length >= 3) {
      priority = "cavalry"; area = centroid(nearCav);
    } else if (enemyRush && infGap < 34) {
      priority = "infantry"; area = foeInfC;
    } else if (E.archer.length >= 4 && G.archer.length >= E.archer.length * 0.6) {
      priority = "archer"; area = centroid(E.archer);
    } else if (E.horsearcher.length >= 3 && !contact) {
      priority = "archer"; area = centroid(E.horsearcher);
    } else if (foeCmdr && !foeCmdr.dead && foeCmdr.hp < 90 && num(foeCmdr.guardCount) <= 2 && dist(c, foeCmdr) < 85) {
      priority = "infantry"; area = { x: foeCmdr.x, z: foeCmdr.z };
    } else {
      priority = "infantry"; area = foeInfC;
    }
    orderGroup(type, "volley", { ...q(area, 8), priority, radius: 20 });
  }
  volleyPlan("archer");
  volleyPlan("horsearcher");

  // --- spear line: advance in formation, then STOP and face cavalry to
  // trigger brace (still >0.6s, frontal) instead of being charged moving ---
  if (G.spear.length) {
    const spearC = centroid(G.spear);
    const foeMeleeNear = foeInf.filter(u => dist(spearC, u) < 15).length;
    const foeCav = [...E.lancer, ...E.horsearcher];
    const cavThreat = foeCav.filter(u => dist(spearC, u) < 34 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" || num(u.speed) > 4));
    const cavNear = foeCav.filter(u => dist(spearC, u) < 30).length;
    if (foeCmdrDiving) {
      orderGroup("spear", "defendArea", q({x:foeCmdr.x,z:foeCmdr.z},4), "cmdr-dive");
    } else if (cavThreat.length >= 2 && foeMeleeNear < 3) {
      // brace: hold position facing the cavalry; do not chase, do not drift
      orderGroup("spear", "holdPosition", null, "brace");
    } else if (G.archer.length && foeMeleeNear < 3 && (() => {
      const archC = centroid(G.archer);
      const cavToArch = E.lancer.filter(u => dist(archC, u) < 42 &&
        (u.chargePhase === "charging" || u.chargePhase === "accelerating" || num(u.speed) > 4.5));
      if (cavToArch.length < 2) return false;
      const cavC = centroid(cavToArch);
      const intercept = { x: (archC.x + cavC.x) / 2, z: (archC.z + cavC.z) / 2 };
      if (dist(spearC, intercept) < 9) {
        orderGroup("spear", "holdPosition", null, "brace-intercept");
      } else {
        orderGroup("spear", "defendArea", q(intercept, 4), "intercept");
      }
      return true;
    })()) {
      // handled above: spear screen moves to intercept cavalry bound for archers
    } else if (endgame && losing && foeCmdr && !foeCmdr.dead) {
      orderGroup("spear", "charge", null, "endgame");
    } else if (enemyRush || foeMeleeNear >= 3 || (contact && cavNear >= 2)) {
      orderGroup("spear", "defendArea", q(spearC, 5), "settle");
    } else {
      const swordC0 = centroid(G.sword);
      let lineZ = ownInfC.z + fwd * clamp(infGap * 0.22, 3, 8);
      if (swordC0) {
        const cap = swordC0.z + fwd * 7;
        lineZ = fwd < 0 ? Math.max(lineZ, cap) : Math.min(lineZ, cap);
      }
      orderGroup("spear", "defendArea",
        q({ x: clamp(foeInfC.x, ownInfC.x - 14, ownInfC.x + 14), z: lineZ }, 5), "advance");
    }
  }

  // --- sword guard: stage behind spears, charge on contact ---
  if (G.sword.length) {
    const swordC = centroid(G.sword);
    const foeNear = enemy.filter(u => dist(swordC, u) < 24).length;
    if (foeCmdrDiving) {
      orderGroup("sword", "attackMove", q({x:foeCmdr.x,z:foeCmdr.z},3), "cmdr-dive");
    } else if (contact || foeNear >= 4 || infGap < 36 || t > 16 || (endgame && losing)) {
      if (endgame && foeCmdr && !foeCmdr.dead && (losing || foeCmdr.hp < 80) &&
          dist(swordC, foeCmdr) < 45) {
        orderGroup("sword", "attackMove", q({x:foeCmdr.x,z:foeCmdr.z},4), "cmdr");
      } else {
        orderGroup("sword", "charge", null, "charge");
      }
    } else {
      const stage = { x: ownInfC.x, z: ownInfC.z - fwd * 3 };
      orderGroup("sword", "attackMove", q(stage, 5), "stage");
    }
  }

  // --- lancers: stage on a flank, charge archers/rear, disengage, repeat ---
  if (G.lancer.length) {
    const lanC = centroid(G.lancer);
    const recovering = G.lancer.filter(u => u.chargePhase === "recovering").length;
    const ready = G.lancer.filter(u => !u.chargePhase || u.chargePhase === "ready").length;
    const foeMeleeOnUs = foeInf.filter(u => dist(lanC, u) < 9).length;
    // refuse a formed spear front: if stationary spears screen the archers,
    // pick a softer target or hit the flank edge instead of impaling ourselves
    const archerC0 = centroid(E.archer);
    const spearScreen = archerC0
      ? E.spear.filter(u => dist(archerC0, u) < 20 && num(u.speed) < 1.2).length : 0;
    const targetPool = E.archer.length >= 3 ? E.archer
      : E.horsearcher.length >= 2 ? E.horsearcher
      : foeInf;
    let targetC = centroid(targetPool) || foeC;
    if (targetPool === E.archer && spearScreen >= 6) {
      // approach the archer line from its flank edge, away from the spears
      const spearC0 = centroid(E.spear) || foeInfC;
      const sideSign = targetC.x >= spearC0.x ? 1 : -1;
      targetC = bound({ x: targetC.x + sideSign * 13, z: targetC.z });
    }
    const flankSign = (targetC.x >= ownC.x ? 1 : -1);
    const stagePt = bound({ x: ownC.x + flankSign * 24, z: ownC.z + fwd * 4 });

    if (memory.lancerMode === "charge") {
      if ((recovering >= Math.ceil(G.lancer.length / 2) && foeMeleeOnUs >= 2) ||
          (foeMeleeOnUs >= 4 && avgSpeed(G.lancer) < 2.2)) {
        memory.lancerMode = "retreat";
      } else if (!targetPool.length) {
        memory.lancerMode = "retreat";
      }
    } else if (memory.lancerMode === "retreat") {
      if (dist(lanC, stagePt) < 12 || (ready >= G.lancer.length * 0.7 && foeMeleeOnUs === 0)) {
        memory.lancerMode = "stage";
      }
    }
    if (memory.lancerMode === "stage") {
      const goTime = contact || t > 7 || enemyRush || foeCmdrDiving || dist(lanC, targetC) < 38 ||
        (endgame && foeCmdr && !foeCmdr.dead && foeCmdr.hp < 100);
      if (goTime && ready > 0) memory.lancerMode = "charge";
    }

    if (memory.lancerMode === "charge") {
      if (foeCmdrDiving || (endgame && foeCmdr && !foeCmdr.dead && (foeCmdr.hp < 100 || losing) &&
          dist(lanC, foeCmdr) < 55)) {
        orderGroup("lancer", "flank", q({x:foeCmdr.x,z:foeCmdr.z},4), "cmdr");
      } else {
        orderGroup("lancer", "flank", q(targetC, 7), "flank");
      }
    } else if (memory.lancerMode === "retreat") {
      orderGroup("lancer", "retreat", q(stagePt, 6), "retreat");
    } else {
      orderGroup("lancer", "flank", q(targetC, 7), "stage-flank");
    }
  }

  // --- commander: conditional engagement ---
  if (ownCmdr && !ownCmdr.dead && snapshot.capabilities?.commanderOrders !== false) {
    const cmd = { x: ownCmdr.x, z: ownCmdr.z };
    const hp = num(ownCmdr.hp, 210);
    const foeNearCmd = enemy.filter(u => dist(cmd, u) < 11);
    const chargingAtCmd = E.lancer.some(u =>
      (u.chargePhase === "charging" || u.chargePhase === "accelerating") && dist(cmd, u) < 26);
    const ownGuard = num(ownCmdr.guardCount);
    const safePt = bound({ x: ownInfC.x + (foeCmdr && foeCmdr.x > ownInfC.x ? -16 : 16), z: ownInfC.z - fwd * 16 });
    const stagePt = bound({ x: ownInfC.x + 5, z: ownInfC.z - fwd * 7 });

    let mode = memory.cmdrMode || "stage";
    let dest = stagePt;

    const foeCmdrNear = foeCmdr && !foeCmdr.dead ? dist(cmd, foeCmdr) : Infinity;
    const ownNearFoeCmdr = foeCmdr ? countNear(foeCmdr, own, 15) : 0;
    const foeNearFoeCmdr = foeCmdr ? countNear(foeCmdr, enemy, 15) : 0;
    const engageDive = foeCmdrDiving && hp >= num(foeCmdr.hp,0) - 15 &&
      ownNearFoeCmdr >= foeNearFoeCmdr + 2;
    const danger = !engageDive && (foeNearCmd.length >= 4 || (chargingAtCmd && foeNearCmd.length >= 2)) ||
      hp < 95 || (foeCmdrNear < 16 && hp <= num(foeCmdr?.hp, 0) + 30);
    if (danger) mode = "safe";
    else if (mode === "safe" && foeNearCmd.length === 0 && foeCmdrNear > 24 && hp > 90) mode = "stage";

    if (engageDive) mode = "hunt";
    if (mode !== "safe" && foeCmdr && !foeCmdr.dead) {
      const dFoe = dist(cmd, foeCmdr);
      const foeGuard = countNear(foeCmdr, enemy, 13);
      const ownNearFoe = countNear(foeCmdr, own, 15);
      const foeGuardCount = num(foeCmdr.guardCount);
      const hunt = dFoe < 38 && hp > 110 && foeGuardCount <= 3 &&
        (foeCmdr.hp < hp - 25 || foeCmdr.hp < 85 || ownNearFoe >= foeGuard + 2) &&
        (winning || foeCmdr.hp < 85 || ownNearFoe >= foeGuard + 3 || (endgame && losing));
      if (hunt) mode = "hunt";
      else if (mode === "hunt" && (dFoe > 48 || hp < 85)) mode = "stage";
    }
    if (mode !== "safe" && mode !== "hunt") {
      // join the melee edge when the line is engaged and we are healthy
      if (infGap < 27 && hp > 125 && (foeCmdrNear > 15 || foeCmdr.hp < hp - 40)) mode = "fight";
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
        clientOrderId: oid("cmdr"), type: "commander_order",
        commanderId: ownCmdr.id, action: "move", target: bound(dest)
      });
    }
  }
}
