/* ============================================================
   DeepSeek Warlord v1.0.0 — Snowfield Agent Protocol V2.
   Single file, zero imports, synchronous decide().

   v2 fixes diagnosed in v1 (timeline analysis vs Muse 0.3.0):
   - v1 anchored the spear line 9 m ahead of the ARCHERS, so the infantry
     never advanced and the swords charged alone and were ground down.
     v2 advances the whole infantry body to a contact line in front of the
     enemy infantry: swords lead, spears 7 m behind, archers 30-40 m back.
   - v1 horse archers parked at max range shooting fast cavalry (worst
     target in the game). v2 points them at slow infantry/archer clumps and
     pulls them behind the friendly line when the enemy closes.
   - v1 lancer "stage" mode sent them at the enemy 90 m across the field.
     v2 stages them wide on a flank and only commits after contact.
   ============================================================ */

export const meta = {
  id: "deepseek-warlord",
  name: "DeepSeek Warlord",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Contact-line infantry advance, sword hammer, arrow-efficiency targeting, lancer flank, guarded commander.",
};

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const SQUAD_OF = {
  spear: "dw-spear-line",
  sword: "dw-sword-hammer",
  archer: "dw-archer-core",
  lancer: "dw-lancer-wing",
  horsearcher: "dw-horse-screen",
};
const ARROW_VALUE = { archer: 1.75, horsearcher: 1.4, spear: 1.0, lancer: 0.8, sword: 0.4 };

function num(v, d = 0) { return Number.isFinite(v) ? Number(v) : d; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
function centroid(units) {
  if (!units || !units.length) return null;
  let x = 0, z = 0;
  for (const u of units) { x += u.x; z += u.z; }
  return { x: x / units.length, z: z / units.length };
}
function hpSum(units) { let s = 0; for (const u of units) s += Math.max(0, num(u.hp)); return s; }
function speedOf(u) { return Math.abs(num(u.speed, 0)); }
function avgSpeed(units) { return units.length ? units.reduce((s, u) => s + speedOf(u), 0) / units.length : 0; }
function countNear(point, units, r) { let n = 0; for (const u of units) if (dist(point, u) <= r) n++; return n; }
function toward(from, to, len) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const m = Math.hypot(dx, dz) || 1;
  return { x: from.x + (dx / m) * len, z: from.z + (dz / m) * len };
}

function freshMemory(battleId) {
  return { battleId, seq: 0, issued: {}, squadsMade: false, cmdrMode: "follow", lancerMode: "stage", braceUntil: 0 };
}

export function decide(snapshot, context = {}) {
  const memory = (context.memory && context.memory.battleId === snapshot?.battleId)
    ? context.memory
    : freshMemory(snapshot?.battleId);
  memory.seq = (memory.seq || 0) + 1;
  const commands = [];
  try {
    plan(snapshot, memory, commands);
  } catch (err) {
    return { commands: [], memory };
  }
  return { commands: commands.slice(0, 40), memory };
}

function plan(snapshot, memory, commands) {
  if (!snapshot || !Array.isArray(snapshot.units)) return;
  const side = snapshot.controlledSide === "enemy" ? "enemy" : "player";
  const foeSide = side === "player" ? "enemy" : "player";
  const fwd = side === "player" ? -1 : 1;
  const t = num(snapshot.simulationTime, 0);
  const bound = (p) => ({
    x: clamp(Math.round(p.x * 2) / 2, -88, 88),
    z: clamp(Math.round(p.z * 2) / 2, -88, 88),
  });
  const q = (p, step = 6) => bound({
    x: Math.round(p.x / step) * step,
    z: Math.round(p.z / step) * step,
  });

  const own = snapshot.units.filter((u) => u && u.side === side && !u.dead && u.type !== "commander");
  const enemy = snapshot.units.filter((u) => u && u.side === foeSide && !u.dead && u.type !== "commander");
  if (!own.length || !enemy.length) return;

  const G = {}, E = {};
  for (const ty of TYPES) {
    G[ty] = own.filter((u) => u.type === ty);
    E[ty] = enemy.filter((u) => u.type === ty);
  }
  const ownC = centroid(own) || { x: 0, z: 0 };
  const foeC = centroid(enemy) || { x: 0, z: 0 };
  const ownInf = [...G.spear, ...G.sword];
  const foeInf = [...E.spear, ...E.sword];
  const ownInfC = centroid(ownInf) || ownC;
  const foeInfC = centroid(foeInf) || foeC;
  const ownArcC = centroid(G.archer) || { x: ownC.x, z: ownC.z + fwd * 20 };
  const spearC = centroid(G.spear);
  const swordC = centroid(G.sword);
  const enemyCav = [...E.lancer, ...E.horsearcher];
  const myHp = hpSum(own), foeHp = hpSum(enemy);
  const hpRatio = myHp / Math.max(1, myHp + foeHp);
  const infGap = dist(ownInfC, foeInfC);
  const contact = infGap < 18;

  let counter = 0;
  const oid = (label) => `dw-${memory.seq}-${counter++}-${label}`;

  /* ---------------- squads: create once ---------------- */
  const existing = snapshot.agentSquads || {};
  if (!memory.squadsMade) {
    for (const ty of TYPES) {
      if (G[ty].length && !existing[SQUAD_OF[ty]]) {
        commands.push({
          clientOrderId: oid("mk"),
          type: "squad_create",
          squadId: SQUAD_OF[ty],
          name: SQUAD_OF[ty],
          unitIds: G[ty].map((u) => u.id),
        });
      }
    }
    memory.squadsMade = true;
    if (commands.length) return;
  }

  function send(key, units, action, target, tag) {
    if (!units.length) return;
    const sig = action + "|" + (tag || "") + "|" + (target
      ? [target.x, target.z, target.unitId ?? "", target.priority ?? "", target.radius ?? ""].join(",")
      : "");
    if (memory.issued[key] === sig) return;
    memory.issued[key] = sig;
    const squadId = SQUAD_OF[key];
    const squad = squadId ? existing[squadId] : null;
    const living = new Set(units.map((u) => u.id));
    const covered = squad && squad.unitIds.filter((id) => living.has(id)).length >=
      Math.max(1, Math.floor(units.length * 0.8));
    if (covered) {
      commands.push({ clientOrderId: oid(key), type: "squad_order", squadId, action, ...(target ? { target } : {}) });
    } else {
      commands.push({
        clientOrderId: oid(key), type: "unit_order",
        unitIds: units.map((u) => u.id), action, ...(target ? { target } : {}),
      });
    }
  }
  const sendGroup = (type, action, target, tag) => send(type, G[type], action, target, tag);

  const ownCmdr = snapshot.commanders ? snapshot.commanders[side] : null;
  const foeCmdr = snapshot.commanders ? snapshot.commanders[foeSide] : null;
  const foeCmdrAlive = !!(foeCmdr && !foeCmdr.dead);
  const losing = hpRatio < 0.44;
  const winning = hpRatio > 0.55;
  const endgame = t > 42;

  /* Contact line: the infantry body walks to 13 m in front of the enemy
     infantry, so swords can reach while spears stay in support range. */
  const contactLine = bound(toward(foeInfC, ownInfC, 13));

  /* ------------------------- archers ------------------------- */
  let bestType = null, bestScore = -1, bestArea = null;
  for (const ty of TYPES) {
    const group = E[ty];
    if (!group.length) continue;
    const c = centroid(group);
    if (!c) continue;
    const reach = dist(ownArcC, c);
    if (reach > 92) continue;
    const clump = group.filter((u) => dist(u, c) < 13);
    const slow = clump.filter((u) => speedOf(u) < 1.8).length;
    const hit = 0.55 + (clump.length ? slow / clump.length : 0) * 0.7;
    const score = clump.length * (ARROW_VALUE[ty] || 0.8) * hit / (1 + reach / 110);
    if (score > bestScore) { bestScore = score; bestType = ty; bestArea = c; }
  }
  if (!bestArea) {
    /* nothing within 92 m: walk toward the nearest cluster of any kind */
    const anyNear = enemy.slice().sort((a, b) => dist(ownArcC, a) - dist(ownArcC, b))[0];
    if (anyNear) { bestArea = { x: anyNear.x, z: anyNear.z }; bestType = anyNear.type; }
  }
  const foeCmdrDiving = foeCmdrAlive && dist(ownInfC, foeCmdr) < 30 &&
    dist(foeCmdr, foeInfC) > 8;

  function archerPlan(type) {
    const shooters = G[type].filter((u) => num(u.ammo) > 0);
    if (!shooters.length) return;
    const c = centroid(shooters);
    const cavNear = enemyCav.filter((u) => dist(c, u) < 26);
    const meleeOnUs = foeInf.filter((u) => dist(c, u) < 16);
    if (type === "archer") {
      if (meleeOnUs.length >= 2 && spearC) {
        /* pull the battery behind the spear line instead of being farmed */
        const back = bound({ x: c.x, z: (spearC.z || c.z) + fwd * -16 });
        send(type, shooters, "retreat", q(back, 6), "retreat");
        return;
      }
    } else if (dist(c, foeInfC) < 30) {
      /* horse archers: keep out of infantry reach, otherwise shoot */
      const back = toward(foeInfC, c, 44);
      send(type, shooters, "retreat", q(back, 6), "kite");
      return;
    }
    let target;
    if (foeCmdrDiving && num(foeCmdr.hp) < 150 && dist(c, foeCmdr) < 88 &&
      num(foeCmdr.guardCount) <= 4) {
      target = { ...q({ x: foeCmdr.x, z: foeCmdr.z }, 4), priority: "nearest", radius: 10 };
    } else if (cavNear.length >= 2 && cavNear.filter((u) => speedOf(u) > 4).length >= 1) {
      target = { ...q(centroid(cavNear), 6), priority: "cavalry", radius: 16 };
    } else if (bestArea) {
      target = { ...q(bestArea, 6), priority: bestType, radius: 15 };
    }
    if (!target) return;
    send(type, shooters, "volley", target, "volley");
  }
  archerPlan("archer");
  archerPlan("horsearcher");

  /* --------------------------- swords ------------------------- */
  const spearTarget = toward(foeInfC, ownInfC, 21);
  if (G.sword.length) {
    const enemyAtSwords = foeInf.filter((u) => dist(swordC, u) < 9).length;
    if (endgame && winning) {
      sendGroup("sword", "holdPosition", null, "preserve");
    } else if (contact || enemyAtSwords >= 1 || infGap < 24) {
      sendGroup("sword", "charge", null, "charge");
    } else {
      sendGroup("sword", "attackMove", q(contactLine, 6), "advance");
    }
  }

  /* --------------------------- spears ------------------------- */
  if (G.spear.length) {
    const cavThreat = enemyCav.filter((u) => dist(spearC, u) < 28 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" ||
       (speedOf(u) > 4.2 && dist(u, spearC) < 22)));
    const meleeOnSpears = foeInf.filter((u) => dist(spearC, u) < 11).length;
    if (cavThreat.length >= 1 && meleeOnSpears < 2) {
      sendGroup("spear", "holdPosition", null, "brace");
    } else if (contact || meleeOnSpears >= 1) {
      sendGroup("spear", "holdPosition", null, "lock");
    } else {
      sendGroup("spear", "defendArea", { ...q(spearTarget, 6), radius: 16 }, "advance");
    }
  }

  /* ------------------------- lancers -------------------------- */
  if (G.lancer.length) {
    const lanC = centroid(G.lancer);
    const recovering = G.lancer.filter((u) => u.chargePhase === "recovering").length;
    const ready = G.lancer.filter((u) => !u.chargePhase || u.chargePhase === "ready").length;
    const meleeOnUs = foeInf.filter((u) => dist(lanC, u) < 11).length;
    const pool = E.archer.length >= 3 ? E.archer
      : E.horsearcher.length >= 2 ? E.horsearcher
      : E.spear.length >= 2 ? E.spear : foeInf;
    let targetC = centroid(pool) || foeC;
    if (pool === E.archer) {
      const screen = E.spear.filter((u) => dist(u, targetC) < 20 && speedOf(u) < 1.2).length;
      if (screen >= 5) {
        const spC = centroid(E.spear) || foeInfC;
        targetC = bound({ x: targetC.x + (spC.x >= targetC.x ? -15 : 15), z: targetC.z });
      }
    }
    const flankSide = targetC.x >= ownC.x ? 1 : -1;
    const stagePt = bound({ x: ownC.x + flankSide * 26, z: ownInfC.z + fwd * 2 });

    if (memory.lancerMode === "charge") {
      if (recovering >= Math.ceil(G.lancer.length / 2) && meleeOnUs >= 2) memory.lancerMode = "retreat";
      else if (meleeOnUs >= 3 && avgSpeed(G.lancer) < 2.4) memory.lancerMode = "retreat";
    } else if (memory.lancerMode === "retreat") {
      if (dist(lanC, stagePt) < 14 || (ready >= G.lancer.length * 0.7 && meleeOnUs === 0)) {
        memory.lancerMode = "stage";
      }
    } else if (memory.lancerMode === "stage") {
      const go = (ready > 0) && (contact || t > 9 || dist(lanC, targetC) < 40);
      if (go) memory.lancerMode = "charge";
    }
    if (memory.lancerMode === "charge") {
      sendGroup("lancer", "flank", q(targetC, 7), "flank");
    } else if (memory.lancerMode === "retreat") {
      sendGroup("lancer", "retreat", q(stagePt, 6), "retreat");
    } else {
      sendGroup("lancer", "attackMove", q(stagePt, 6), "stage");
    }
  }

  /* ------------------------- commander ------------------------ */
  const canOrderCmdr = ownCmdr && !ownCmdr.dead &&
    (!snapshot.capabilities || snapshot.capabilities.commanderOrders !== false);
  if (canOrderCmdr) {
    const cmd = { x: ownCmdr.x, z: ownCmdr.z };
    const hp = num(ownCmdr.hp, 210);
    const meleeOnCmd = enemy.filter((u) => dist(cmd, u) < 12).length;
    const lancerOnCmd = enemyCav.some((u) =>
      (u.chargePhase === "charging" || u.chargePhase === "accelerating") && dist(cmd, u) < 26);
    const guard = num(ownCmdr.guardCount, 0);
    const safe = bound({ x: ownC.x + (foeC.x > ownC.x ? -15 : 15), z: ownInfC.z + fwd * -20 });
    const stage = bound({ x: ownInfC.x + 5, z: ownInfC.z + fwd * -10 });
    let mode = memory.cmdrMode || "follow";
    let action = "follow";
    let dest = null;

    const dFoe = foeCmdrAlive ? dist(cmd, foeCmdr) : Infinity;
    const foeGuard = foeCmdrAlive ? countNear(foeCmdr, enemy, 13) : 0;
    const ownNearFoe = foeCmdrAlive ? countNear(foeCmdr, own, 15) : 0;

    const danger = (meleeOnCmd >= 3 && guard < 3) || hp < 110 ||
      (lancerOnCmd && meleeOnCmd >= 2);
    if (danger) mode = "safe";
    else if (mode === "safe" && meleeOnCmd === 0 && hp > 140) mode = "stage";

    if (mode !== "safe" && foeCmdrAlive && hp > 140 && dFoe < 32 && num(foeCmdr.guardCount) <= 2 &&
      ownNearFoe >= foeGuard + 2 && (num(foeCmdr.hp) < hp - 30 || winning || (endgame && losing))) {
      mode = "hunt";
    } else if (mode === "hunt" && (dFoe > 44 || hp < 120)) {
      mode = "stage";
    }
    /* Measured: sending the commander into the melee line cost 2-4 commander
       deaths per 20 games (v2.1) and 0.175 score vs Muse 0.3.0 (v2.3). He stays
       with the army as a guarded reserve and only commits to a clean hunt. */
    if (mode === "safe") { action = "move"; dest = safe; }
    else if (mode === "hunt") { action = "move"; dest = bound({ x: foeCmdr.x, z: foeCmdr.z }); }
    else if (mode === "stage") { action = "move"; dest = stage; }
    else { action = "follow"; dest = null; }

    const sig = action + "|" + (dest ? Math.round(dest.x / 4) + "," + Math.round(dest.z / 4) : "");
    if (memory.issued.cmdr !== sig) {
      memory.issued.cmdr = sig;
      commands.push({
        clientOrderId: oid("cmdr"), type: "commander_order", commanderId: ownCmdr.id,
        action, ...(dest ? { target: bound(dest) } : {}),
      });
    }
    memory.cmdrMode = mode;
  }
}
