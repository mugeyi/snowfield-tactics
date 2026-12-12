// Muse V2 Agent 0.7.1 — Snowfield Agent Protocol V2, single file, zero imports.
// Diagnosis-driven design (see REPORT.md): MiniMax 2.0.0 fixed decapitation
// with a threat-aware mobile commander and grinds frontal systems down after
// t=30s (swords die into the spear wall, archers get hunted). 0.7.0 answers
// with a delayed-hammer system built on the 0.5.0 screened-ranged base:
// swords stage behind the spear screen and only commit at t~30s (early vs
// rush / spear distress / losing), a 7-spear archer guard that stays while
// enemy lancers live, lancers held at their stage point until t~16s when
// enemy lancers raid early (otherwise the usual anti-horsearcher flank),
// archers evading via defendArea (shooting while retreating), dry shooters
// retreat, and a threat-aware mobile commander (16-direction flee scoring)
// that still fights/hunts with local superiority. Ablated and rejected:
// hold-line turtle, lancer waypoint routing, spear wall holdPosition,
// persistent squads, archer-first lancers, tighter adaptive thresholds.
export const meta = {
  id: "muse-v2-agent",
  name: "Muse V2 Agent",
  version: "0.7.1",
  protocolVersion: 2,
  description: "Delayed-hammer swords, adaptive spear-guard release vs advancing anchor, adaptive lancer hold, screened ranged line, mobile commander."
};

// Tuning knobs (ablated during development; final values frozen here).
const T = {
  spearGuard: 7,          // spears detached to guard archers (0 = none)
  lancerSplit: 0,         // 1 = two lancer wings
  swordFlank: 0,          // swords detached to flank at contact
  woundedPullback: 0,  // hp fraction below which melee units pull back (0=off)
  archerLoose: 0,         // set archers to loose formation at start
  haFlank: 0,             // horsearchers shoot from the flank after contact
  focusWeak: 1,           // archers focus weakest enemy archer in safe range
  endgamePreserve: 1,     // winning + late: pull wounded/dry back, commander safe
  swordChargeGap: 45,     // infantry gap at which swords charge
  lancerGoTime: 6.5,      // earliest lancer commitment (s)
  cmdrFightHp: 118,       // commander joins melee above this hp
  spearAdvance: 0.6,     // spear line advance factor toward enemy infantry
  spearCharge: 0,         // 1 = spears charge at contact instead of defendArea
  volleyRadius: 14,       // base volley window radius
  lancerSplitT: 0,        // (alias guard) unused
  haStage: 0,             // 1 = horsearchers stage on flank before contact
  archerPref: 0,          // 0=spear-first volley, 1=archer-first when in gate
  swordFocus: 0,          // 1 = swords focus weakest enemy infantry at contact
  cmdrDeep: 0,            // commander fight destination depth bonus (m)
  lancerLate: 0,          // extra delay: lancers wait for infantry contact
  infTempo: 30,            // delay sword charge until this time (s)
  guardJoinT: 14,         // spear guard rejoins line after this time
  archerEvade: 1,         // archers retreat from lancer threat
  focusGap: 46,           // max infantry gap for archer focus-weak duel
  lancerTargetHA: 1,      // lancers prefer horsearchers over archers
  cmdrHuntAggro: 0,       // aggressive commander hunting
  spearSettleDist: 18,    // spear settle distance to enemy infantry
  swordAttackMove: 0,     // swords attackMove instead of charge
  volleySwordEarly: 0,    // volley sword front before contact
  lineOffset: 0,          // lateral offset of infantry advance (m)
  holdLine: 0,            // hold infantry line, let enemy advance into arrows
  cmdrMobile: 1,          // threat-aware commander mobility (flee scoring)
  archerEvadeDefend: 1,   // archers evade via defendArea (shoot while retreating)
  guardStay: 1,           // spear guard stays with archers while enemy lancers live
  cmdrFightOff: 0,        // commander never joins melee
  spearWall: 0,           // spears holdPosition at contact (wall)
  useSquads: 0,           // persistent squads
  tempoGate: 1,           // swords commit early vs rush / spear distress / losing
  swordStageFlank: 0,     // swords stage offset to flank while waiting
  lancerHardDelay: 0,     // lancers never commit before lancerGoTime
  lancerWaypoint: 0,      // lancers route via side waypoint before striking
  lancerRetreatHp: 0,     // retreat lancers when group hp fraction below this
  lancerStageHold: 0,     // lancers hold at stage point until commit
  lancerCounter: 0,       // lancers intercept enemy lancers near our archers
  lancerAdaptive: 1,      // hold lancers only if enemy lancers raid early
  lancerAdaptiveDist: 78, // enemy lancer centroid distance to our archers triggering hold
  lancerAdaptiveT: 16,    // hold lancers until this time when triggered
  guardFlex: 3,           // guard spears released to main line vs advancing non-raiding foe
};

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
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
  return units.length ? units.reduce((s, u) => s + Math.max(0, num(u.speed)), 0) / units.length : 0;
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
    : { battleId: snapshot?.battleId, seq: 0, issued: {}, assign: null,
        cmdrMode: "stage", lancerMode: "stage", lancerModeB: "stage", formed: false };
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
  const half = clamp(num(snapshot.battlefieldSize?.width, 180) / 2 - 3, 20, 200);
  const bound = p => ({ x: clamp(p.x, -half, half), z: clamp(p.z, -half, half) });

  const own = snapshot.units.filter(u => u && u.side === side && !u.dead &&
    u.type !== "commander" && !u.manualControlLocked);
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
  const losing = hpRatio < 0.44, winning = hpRatio > 0.56, endgame = t > 42;
  const foeCmdrDiving = foeCmdr && !foeCmdr.dead &&
    dist(ownInfC, foeCmdr) < 28 && dist(foeCmdr, foeInfC) > 7;
  const enemyRush = t < 16 && infGap < 40 && foeInfC.z * -fwd > -6;

  let counter = 0;
  const oid = label => `m5-${memory.seq}-${counter++}-${label}`;
  const q = (p, step = 6) => bound({ x: Math.round(p.x / step) * step, z: Math.round(p.z / step) * step });

  // --- one-time detachments (stable by unit id) ---
  if (!memory.assign) {
    const archC0 = centroid(G.archer) || ownC;
    const spearsByArch = [...G.spear].sort((a, b) => dist(a, archC0) - dist(b, archC0));
    const lancersByX = [...G.lancer].sort((a, b) => a.x - b.x);
    const swordsByX = [...G.sword].sort((a, b) => Math.abs(b.x) - Math.abs(a.x));
    memory.assign = {
      spearGuard: spearsByArch.slice(0, T.spearGuard).map(u => u.id),
      lancerB: T.lancerSplit ? lancersByX.slice(0, Math.floor(lancersByX.length / 2)).map(u => u.id) : [],
      swordFlank: swordsByX.slice(0, T.swordFlank).map(u => u.id),
    };
  }
  const inSet = (units, ids) => units.filter(u => ids.includes(u.id));
  const notInSet = (units, ids) => units.filter(u => !ids.includes(u.id));
  // Adaptive guard release: 7-spear guard was tuned vs early lancer raids,
  // but starves the main spear line vs a steadily advancing anchor system
  // (MiniMax 2.0.0), especially on the player side. If by t~10s the enemy
  // infantry has advanced >=14m and no enemy lancer has closed on our
  // archers, release the flex spears to the main line (guard 7 -> 4).
  if (memory.foeInfStartZ === undefined) memory.foeInfStartZ = foeInfC.z;
  const archC0 = centroid(G.archer) || ownC;
  if (t < 14 && E.lancer.some(u => dist(u, archC0) < 75)) memory.raidSeen = true;
  if (!memory.guardReleased && t >= 10 && !memory.raidSeen &&
      (foeInfC.z - memory.foeInfStartZ) * -fwd >= 14) memory.guardReleased = true;
  const guardIds = memory.guardReleased
    ? memory.assign.spearGuard.slice(0, Math.max(0, T.spearGuard - T.guardFlex))
    : memory.assign.spearGuard;
  const spearGuard = inSet(G.spear, guardIds);
  const spearMain = notInSet(G.spear, guardIds);
  const lancerB = inSet(G.lancer, memory.assign.lancerB);
  const lancerA = notInSet(G.lancer, memory.assign.lancerB);
  const swordFlank = inSet(G.sword, memory.assign.swordFlank);
  const swordMain = notInSet(G.sword, memory.assign.swordFlank);

  const SQUAD_OF = { spear: "m7-spear", sword: "m7-sword", archer: "m7-archer", lancer: "m7-lancer", horsearcher: "m7-ha" };
  if (T.useSquads && !memory.squadsMade) {
    const existing = snapshot.agentSquads || {};
    for (const ty of TYPES) {
      if (G[ty].length && !existing[SQUAD_OF[ty]]) {
        commands.push({ clientOrderId: `m7-${memory.seq}-mk-${ty}`, type: "squad_create",
          squadId: SQUAD_OF[ty], name: SQUAD_OF[ty], unitIds: G[ty].map(u => u.id) });
      }
    }
    memory.squadsMade = true;
    if (commands.length) return;
  }
  function order(key, units, action, target, sigExtra = "") {
    if (!units.length) return;
    const sig = action + "|" + sigExtra + "|" + units.map(u => u.id).join(".") + "|" +
      (target ? [Number.isFinite(target.x) ? Math.round(target.x) : "",
        Number.isFinite(target.z) ? Math.round(target.z) : "",
        target.unitId ?? "", target.priority ?? "", target.radius ?? ""].join(",") : "");
    if (memory.issued[key] === sig) return;
    memory.issued[key] = sig;
    const squadId = T.useSquads ? SQUAD_OF[key] : null;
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

  if (!memory.formed) {
    memory.formed = true;
    if (T.archerLoose && G.archer.length > 3) {
      commands.push({ clientOrderId: oid("form"), type: "unit_formation",
        unitIds: G.archer.map(u => u.id), formation: "loose" });
    }
  }

  // --- wounded preservation: pull nearly-dead melee out of the line ---
  const wounded = [];
  if (T.woundedPullback > 0 && t > 14 && !(endgame && losing)) {
    for (const u of ownInf) {
      if (u.hp < u.maxHp * T.woundedPullback && countNear(u, foeInf, 7) === 0) wounded.push(u);
    }
    if (wounded.length) {
      order("wounded", wounded, "retreat",
        q({ x: ownInfC.x, z: ownInfC.z - fwd * 20 }, 6), "wounded");
    }
  }
  const woundedIds = new Set(wounded.map(u => u.id));
  const fresh = units => units.filter(u => !woundedIds.has(u.id));

  // --- ranged: screened, range-gated, narrow-window volleys ---
  function planRanged(type, maxRange) {
    const all = G[type];
    if (!all.length) return;
    const shooters = all.filter(u => num(u.ammo) > 0);
    const dry = all.filter(u => num(u.ammo) <= 0);
    if (dry.length) {
      order(type + "-dry", dry, "retreat",
        q({ x: ownC.x, z: ownInfC.z - fwd * 24 }, 6), "dry");
    }
    if (!shooters.length) return;
    const c = centroid(shooters);

    // Self-protection: enemy lancers closing on us with no infantry screen
    // between -> step back behind the line instead of being charged standing.
    const threatCav = E.lancer.filter(u => dist(c, u) < 36 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" || num(u.speed) > 4.2));
    const screenNear = ownInf.filter(u => dist(c, u) < 20).length;
    if (type === "archer" && T.archerEvade && threatCav.length >= 3 && screenNear < 4 && !contact) {
      const away = q({ x: c.x + (c.x >= centroid(threatCav).x ? 10 : -10),
        z: ownInfC.z - fwd * 14 }, 5);
      order(type, shooters, T.archerEvadeDefend ? "defendArea" : "retreat", T.archerEvadeDefend ? { ...away, radius: 14 } : away, "evade");
      return;
    }

    // Horsearchers: after infantry contact, swing to the flank and shoot
    // into the side/rear of the enemy line (no frontal block, +15% rear).
    if (type === "horsearcher" && T.haFlank && contact && !foeCmdrDiving) {
      const flankSign = c.x >= foeInfC.x ? 1 : -1;
      const flankPt = bound({ x: foeInfC.x + flankSign * 34, z: foeInfC.z - fwd * 6 });
      const cavNearUs = [...E.lancer, ...E.horsearcher].filter(u => dist(c, u) < 24).length;
      if (dist(c, flankPt) > 16 && cavNearUs < 3) {
        order(type, shooters, "move", q(flankPt, 6), "ha-flank-move");
        return;
      }
    }

    if (type === "horsearcher" && T.haStage && !contact && t < 14) {
      const sign = c.x >= ownInfC.x ? 1 : -1;
      const stagePt = bound({ x: ownInfC.x + sign * 34, z: ownInfC.z + fwd * 8 });
      if (dist(c, stagePt) > 14) { order(type, shooters, "move", q(stagePt, 6), "ha-stage"); return; }
    }
    const slowCav = [...E.lancer, ...E.horsearcher]
      .filter(u => num(u.speed) < 3.2 && dist(c, u) <= maxRange + 4);
    let priority, area, radius = T.volleyRadius;
    if (foeCmdr && !foeCmdr.dead && dist(c, foeCmdr) <= maxRange + 6 &&
        (foeCmdrDiving || (num(foeCmdr.guardCount) <= 2 && foeCmdr.hp < 140) ||
         foeCmdr.hp < 80 || (endgame && losing && foeCmdr.hp < 120))) {
      priority = "nearest"; area = { x: foeCmdr.x, z: foeCmdr.z }; radius = 11;
    } else if (slowCav.length >= 3) {
      priority = "cavalry"; area = centroid(slowCav); radius = 14;
    } else if (type === "archer" && T.focusWeak && E.archer.length >= 3 &&
        dist(c, centroid(E.archer)) <= maxRange + 4 && infGap < T.focusGap) {
      // Safe duel window: infantry screens are close, focus the weakest
      // enemy archer to win the duel by kills, not by trading evenly.
      const weak = [...E.archer].sort((a, b) => a.hp - b.hp)[0];
      if (weak && dist(c, weak) <= maxRange + 6) {
        order(type, shooters, "focus", { unitId: weak.id }, "focus-weak");
        return;
      }
      priority = "archer"; area = centroid(E.archer); radius = 13;
    } else if (T.archerPref && E.archer.length >= 3 && dist(c, centroid(E.archer)) <= maxRange + 8) {
      priority = "archer"; area = centroid(E.archer); radius = 13;
    } else if (E.spear.length >= 3 && dist(c, centroid(E.spear)) <= maxRange + 8) {
      priority = "spear"; area = centroid(E.spear); radius = 14;
    } else if (E.archer.length >= 3 && dist(c, centroid(E.archer)) <= maxRange + 2) {
      priority = "archer"; area = centroid(E.archer); radius = 13;
    } else if ((contact || (T.volleySwordEarly && infGap < 34)) && E.sword.length >= 4) {
      // Lines engaged: hammer the shield front to force guard breaks.
      priority = "sword"; area = centroid(E.sword); radius = 13;
    } else {
      priority = "infantry"; area = foeInfC; radius = 16;
    }
    order(type, shooters, "volley", { ...q(area, 5), priority, radius });
  }
  planRanged("archer", 80);
  planRanged("horsearcher", 68);

  // --- spears: main line anti-desync + archer guard detachment ---
  if (spearGuard.length && G.archer.length) {
    const archC = centroid(G.archer);
    const guardC = centroid(spearGuard);
    const cavToArch = E.lancer.filter(u => dist(archC, u) < 44 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" || num(u.speed) > 4.2));
    if (cavToArch.length >= 2) {
      const cavC = centroid(cavToArch);
      const intercept = { x: (archC.x + cavC.x) / 2, z: (archC.z + cavC.z) / 2 };
      if (dist(guardC, intercept) < 8) order("spear-guard", fresh(spearGuard), "holdPosition", null, "guard-brace");
      else order("spear-guard", fresh(spearGuard), "defendArea", { ...q(intercept, 4), radius: 12 }, "guard-intercept");
    } else if ((contact || t > T.guardJoinT) && !(T.guardStay && E.lancer.length >= 3 && t < 44)) {
      // No cavalry threat and lines engaged: guard rejoins the fight.
      order("spear-guard", fresh(spearGuard), "defendArea",
        { ...q({ x: ownInfC.x, z: ownInfC.z + fwd * 2 }, 5), radius: 14 }, "guard-join");
    } else {
      const post = { x: archC.x + (archC.x >= ownInfC.x ? 8 : -8), z: archC.z + fwd * 9 };
      order("spear-guard", fresh(spearGuard), "defendArea", { ...q(post, 5), radius: 12 }, "guard-post");
    }
  }
  const spearLine = spearGuard.length && G.archer.length ? spearMain : G.spear;
  if (spearLine.length) {
    const units = fresh(spearLine);
    const spearC = centroid(spearLine);
    const foeMeleeNear = foeInf.filter(u => dist(spearC, u) < 14).length;
    const cavChargingUs = E.lancer.filter(u => dist(spearC, u) < 20 &&
      (u.chargePhase === "charging" || u.chargePhase === "accelerating" || num(u.speed) > 4.5));
    if (foeCmdrDiving) {
      order("spear", units, "defendArea", { ...q(foeCmdr, 4), radius: 12 }, "cmdr-dive");
    } else if (cavChargingUs.length >= 2 && foeMeleeNear < 2) {
      order("spear", units, "holdPosition", null, "brace");
    } else if (endgame && losing && foeCmdr && !foeCmdr.dead) {
      order("spear", units, "charge", null, "endgame");
    } else if (T.spearCharge && contact && foeMeleeNear >= 2) {
      order("spear", units, "charge", null, "spear-charge");
    } else if (T.spearWall && (contact || foeMeleeNear >= 1)) {
      order("spear", units, "holdPosition", null, "wall");
    } else if (foeMeleeNear >= 3 || (dist(spearC, foeInfC) <= T.spearSettleDist && (enemyRush || contact))) {
      order("spear", units, "defendArea", { ...q(spearC, 5), radius: 14 }, "settle");
    } else {
      const swordC0 = centroid(G.sword);
      let lineZ = ownInfC.z + fwd * clamp(infGap * T.spearAdvance, 3, 12);
      if (T.holdLine && infGap > 30 && t < 22) lineZ = ownInfC.z + fwd * 2;
      if (swordC0) {
        const cap = swordC0.z + fwd * 7;
        lineZ = fwd < 0 ? Math.max(lineZ, cap) : Math.min(lineZ, cap);
      }
      order("spear", units, "defendArea",
        { ...q({ x: clamp(foeInfC.x + T.lineOffset, ownInfC.x - 14 + T.lineOffset, ownInfC.x + 14 + T.lineOffset), z: lineZ }, 5), radius: 14 }, "advance");
    }
  }

  // --- swords: synchronized charge; optional flank detachment ---
  function planSwords(key, units0, flank) {
    if (!units0.length) return;
    const units = fresh(units0);
    if (!units.length) return;
    const swordC = centroid(units0);
    const foeNear = enemy.filter(u => dist(swordC, u) < 24).length;
    if (foeCmdrDiving) {
      order(key, units, "attackMove", q(foeCmdr, 3), "cmdr-dive");
    } else if (flank && contact) {
      const sign = swordC.x >= foeInfC.x ? 1 : -1;
      const pt = bound({ x: foeInfC.x + sign * 20, z: foeInfC.z - fwd * 4 });
      order(key, units, "flank", q(pt, 5), "sword-flank");
    } else if ((contact || foeNear >= 4 || infGap < T.swordChargeGap || t > 16 || (endgame && losing)) &&
        (t >= T.infTempo || (T.tempoGate && (enemyRush || losing ||
          foeInf.filter(u => dist(centroid(G.spear) || ownInfC, u) < 10).length >= 4 ||
          hpSum(G.spear) < hpSum(E.spear) * 0.55)))) {
      if (endgame && foeCmdr && !foeCmdr.dead && (losing || foeCmdr.hp < 85) &&
          dist(swordC, foeCmdr) < 45) {
        order(key, units, "attackMove", q(foeCmdr, 4), "cmdr");
      } else if (T.swordFocus && contact) {
        const pool = foeInf.filter(u => dist(swordC, u) < 26);
        const weak = pool.length ? [...pool].sort((a, b) => a.hp - b.hp)[0] : null;
        if (weak) order(key, units, "focus", { unitId: weak.id }, "sword-focus");
        else order(key, units, "charge", null, "charge");
      } else if (T.swordAttackMove) {
        order(key, units, "attackMove", q(foeInfC, 5), "attack-move");
      } else {
        order(key, units, "charge", null, "charge");
      }
    } else {
      order(key, units, "attackMove", q({ x: ownInfC.x + T.lineOffset + (T.swordStageFlank ? (swordC.x >= ownInfC.x ? 16 : -16) : 0), z: ownInfC.z - fwd * 2 }, 5), "stage");
    }
  }
  planSwords("sword", swordMain, false);
  planSwords("sword-flank", swordFlank, true);

  // --- lancers: refuse spear screens, timed flank, disengage/recharge ---
  function planLancers(key, units, modeKey, wingSign) {
    if (!units.length) return;
    const lanC = centroid(units);
    const recovering = units.filter(u => u.chargePhase === "recovering").length;
    const ready = units.filter(u => !u.chargePhase || u.chargePhase === "ready").length;
    const foeMeleeOnUs = foeInf.filter(u => dist(lanC, u) < 9).length;
    const archerC0 = centroid(E.archer);
    const nearSpears = archerC0 ? E.spear.filter(u => dist(archerC0, u) < 19) : [];
    const spearScreen = nearSpears.length >= 7 && avgSpeed(nearSpears) < 1.0;
    const targetPool = T.lancerTargetHA && E.horsearcher.length >= 2 ? E.horsearcher
      : E.archer.length >= 3 ? E.archer
      : E.horsearcher.length >= 2 ? E.horsearcher : foeInf;
    let targetC = centroid(targetPool) || foeC;
    if (targetPool === E.archer && spearScreen) {
      const spearC0 = centroid(E.spear) || foeInfC;
      const sideSign = wingSign || (targetC.x >= spearC0.x ? 1 : -1);
      targetC = bound({ x: targetC.x + sideSign * 15, z: targetC.z - fwd * 5 });
    }
    if (wingSign) targetC = bound({ x: targetC.x + wingSign * 8, z: targetC.z });
    const flankSign = wingSign || (targetC.x >= ownC.x ? 1 : -1);
    const stagePt = bound({ x: ownC.x + flankSign * 24, z: ownC.z + fwd * 4 });

    let mode = memory[modeKey] || "stage";
    if (mode === "charge") {
      if ((recovering >= Math.ceil(units.length / 2) && foeMeleeOnUs >= 3) || !targetPool.length ||
          (T.endgamePreserve && t > 52 && winning && foeMeleeOnUs >= 2)) mode = "retreat";
    } else if (mode === "retreat") {
      if (dist(lanC, stagePt) < 12 || (ready >= units.length * 0.7 && foeMeleeOnUs === 0)) mode = "stage";
    }
    if (mode === "stage") {
      const archC1 = centroid(G.archer) || ownC;
      const foeLanC1 = centroid(E.lancer);
      if (T.lancerAdaptive && t < 16 && foeLanC1 &&
          (dist(foeLanC1, archC1) < T.lancerAdaptiveDist || E.lancer.filter(u => dist(u, archC1) < 60).length >= 3)) {
        memory.lancerHold = true;
      }
      const holdActive = T.lancerStageHold || (T.lancerAdaptive && memory.lancerHold);
      const goTime = (T.lancerHardDelay || holdActive)
        ? (t >= (holdActive && T.lancerAdaptive ? T.lancerAdaptiveT : T.lancerGoTime) || foeCmdrDiving)
        : (contact || t > Math.max(T.lancerGoTime, T.lancerLate ? 14 : 0) || enemyRush || foeCmdrDiving ||
          dist(lanC, targetC) < 35 || (endgame && foeCmdr && !foeCmdr.dead && foeCmdr.hp < 100));
      if (goTime && ready > 0) mode = "charge";
    }
    memory[modeKey] = mode;

    if (mode === "charge" && T.lancerWaypoint && !foeCmdrDiving && dist(lanC, targetC) > 30) {
      const way = bound({ x: targetC.x + flankSign * 26, z: targetC.z - fwd * 4 });
      if (dist(lanC, way) > 13) { order(key, units, "move", q(way, 8), "waypoint"); return; }
    }
    if (mode === "charge" && T.lancerRetreatHp > 0 && t > 16 &&
        hpSum(units) < units.length * 132 * T.lancerRetreatHp && foeMeleeOnUs >= 2) {
      order(key, units, "retreat", q(stagePt, 6), "preserve");
      return;
    }
    if (mode === "charge") {
      if (foeCmdrDiving || (endgame && foeCmdr && !foeCmdr.dead &&
          (foeCmdr.hp < 100 || losing) && dist(lanC, foeCmdr) < 55)) {
        order(key, units, "flank", q(foeCmdr, 4), "cmdr");
      } else {
        order(key, units, "flank", q(targetC, 7), "flank");
      }
    } else if (mode === "retreat") {
      order(key, units, "retreat", q(stagePt, 6), "retreat");
    } else if (T.lancerStageHold || (T.lancerAdaptive && memory.lancerHold)) {
      order(key, units, "move", q(stagePt, 6), "stage-hold");
    } else {
      order(key, units, "flank", q(targetC, 7), "stage-flank");
    }
  }
  planLancers("lancer", lancerA, "lancerMode", T.lancerSplit ? 1 : 0);
  planLancers("lancer-b", lancerB, "lancerModeB", -1);

  // --- commander: guard-ring fighter, conditional hunter, late preservation ---
  if (ownCmdr && !ownCmdr.dead && snapshot.capabilities?.commanderOrders !== false) {
    const cmd = { x: ownCmdr.x, z: ownCmdr.z };
    const hp = num(ownCmdr.hp, 210);
    const foeNearCmd = enemy.filter(u => dist(cmd, u) < 11);
    const chargingAtCmd = E.lancer.some(u =>
      (u.chargePhase === "charging" || u.chargePhase === "accelerating") && dist(cmd, u) < 26);
    const safePt = bound({ x: ownInfC.x + (foeCmdr && foeCmdr.x > ownInfC.x ? -16 : 16),
      z: ownInfC.z - fwd * 16 });
    const stagePt = bound({ x: ownInfC.x + 5, z: ownInfC.z - fwd * 7 });
    const foeCmdrNear = foeCmdr && !foeCmdr.dead ? dist(cmd, foeCmdr) : Infinity;
    const ownNearFoeCmdr = foeCmdr ? countNear(foeCmdr, own, 15) : 0;
    const foeNearFoeCmdr = foeCmdr ? countNear(foeCmdr, enemy, 15) : 0;
    const engageDive = foeCmdrDiving && hp >= num(foeCmdr.hp, 0) - 15 &&
      ownNearFoeCmdr >= foeNearFoeCmdr + 2;
    const preserve = T.endgamePreserve && t > 50 && winning && hp < 140;
    const lanThreatCmd = E.lancer.filter(u => dist(cmd, u) < 46 ||
      ((u.chargePhase === "charging" || u.chargePhase === "accelerating") && dist(cmd, u) < 70)).length;
    const danger = preserve || (T.cmdrMobile && (lanThreatCmd >= 1 || foeNearCmd.length >= 2 || hp < 130)) ||
      (!engageDive && (foeNearCmd.length >= 4 || (chargingAtCmd && foeNearCmd.length >= 2))) ||
      hp < 95 || (foeCmdrNear < 16 && hp <= num(foeCmdr?.hp, 0) + 30);

    let mode = memory.cmdrMode || "stage";
    if (danger) mode = "safe";
    else if (mode === "safe" && foeNearCmd.length === 0 && foeCmdrNear > 24 && hp > 90) mode = "stage";
    if (engageDive) mode = "hunt";
    if (mode !== "safe" && foeCmdr && !foeCmdr.dead) {
      const dFoe = dist(cmd, foeCmdr);
      const foeGuard = countNear(foeCmdr, enemy, 13);
      const hunt = dFoe < (T.cmdrHuntAggro ? 48 : 38) && hp > (T.cmdrHuntAggro ? 92 : 110) &&
        (foeCmdr.hp < hp - 25 || foeCmdr.hp < 85 || ownNearFoeCmdr >= foeGuard + 2) &&
        (winning || foeCmdr.hp < 85 || ownNearFoeCmdr >= foeGuard + 3 || (endgame && losing));
      if (hunt) mode = "hunt";
      else if (mode === "hunt" && (dFoe > 48 || hp < 85)) mode = "stage";
    }
    if (mode !== "safe" && mode !== "hunt") {
      if (!T.cmdrFightOff && infGap < 27 && hp > T.cmdrFightHp && (foeCmdrNear > 15 || !foeCmdr || foeCmdr.hp < hp - 40)) mode = "fight";
      else if (infGap >= 27 || hp <= 100) mode = "stage";
    }
    memory.cmdrMode = mode;

    let dest;
    if (mode === "safe" && T.cmdrMobile) {
      let best = null;
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        const cand = bound({ x: cmd.x + Math.cos(ang) * 34, z: cmd.z + Math.sin(ang) * 34 });
        let nearLan = Infinity;
        for (const u of E.lancer) nearLan = Math.min(nearLan, dist(cand, u));
        if (!E.lancer.length) nearLan = 60;
        let score = Math.min(nearLan, 60) - countNear(cand, enemy, 20) * 8 +
          Math.min(countNear(cand, own, 14), 4) * 4;
        const edge = Math.max(Math.abs(cand.x), Math.abs(cand.z));
        if (edge > 70) score -= (edge - 70) * 1.5;
        if (memory.fleePt && dist(cand, memory.fleePt) < 12) score += 6;
        if (!best || score > best.score) best = { cand, score };
      }
      dest = best.cand; memory.fleePt = dest;
    } else if (mode === "safe") dest = safePt;
    else if (mode === "hunt" && foeCmdr) dest = { x: foeCmdr.x, z: foeCmdr.z };
    else if (mode === "fight") {
      const front = nearestTo(ownInfC, foeInf) || foeInfC;
      dest = bound({ x: front.x + 3, z: front.z + fwd * (T.cmdrDeep - 2) });
    } else dest = stagePt;

    const sig = mode + "|" + Math.round(dest.x / 4) + "," + Math.round(dest.z / 4);
    if (memory.issued.cmdr !== sig) {
      memory.issued.cmdr = sig;
      commands.push({ clientOrderId: oid("cmdr"), type: "commander_order",
        commanderId: ownCmdr.id, action: "move", target: bound(dest) });
    }
  }
}
