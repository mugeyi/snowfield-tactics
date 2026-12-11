/* ============================================================================
   MiniMax V2 Agent — 《雪原兵符 Snowfield Tactics》AI 策略（协议 V2）
   单文件、零依赖；导出 meta 与同步 decide(snapshot, context)。

   战术骨架（每一条都对应 sim/game.js 的真实机制）：
   1. 全军一个"滚动锚点"：以步兵速度向敌推进，只进不退；各兵种站位由锚点推出，
      命令只在签名变化时重发（重锚会打乱 formationQuality）。
   2. 长枪在前、刀盾在后 4m：长枪 holdPosition 原地成墙 —— 静止 >0.6s 且正面
      对敌即拒马（冲锋伤害 ×0.12、骑兵自损），阵型质量保在 1 以上，长枪伤害不被 ×0.7；
      刀盾在接敌瞬间 attackMove 反冲。
   3. 弓兵：优先射敌弓兵（每箭期望 16.6，约 4 箭一个），其次长枪（9.8），绝不正面
      射刀盾（4.3）；主动前出到敌弓兵 68m 处开火，但不越过本方枪线后 10m。
   4. 枪骑：先走"侧向航点"绕到敌弓兵侧面（侧/背击 ×1.32，弓兵 ×1.65 → 一撞一个），
      攒够助跑动量再 flank；撞完穿阵脱离到侧翼重整，冷却好了再来。
      目标有刀盾护卫时不硬撞，改打弓骑。
   5. 主帅：始终待在弓兵身后 12m 的亲卫圈内（14m 内友军分担 50% 伤害），
      只在兵力优势且自身安全时参战；被集火立刻横向脱离。
   6. 敌主帅落单（guardCount 低）时，刀盾 attackMove 贴上去、弓兵齐射、枪骑冲锋
      —— 斩将即胜。
   ========================================================================== */

export const meta = {
  id: "minimax-v2-agent",
  name: "MiniMax V2 Agent",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Cohesive spear wall, archer-hunting volleys, screened-target lancer charges, opportunistic commander kill.",
};

const P = {
  stageGap: 20,
  closeGap: 5,
  closeAt: 16,
  swordBack: 4,
  archerBack: 14,
  cmdrBack: 12,
  armyPace: 3.1,
  commitDist: 20,
  quant: 3,
  spearsFront: true,
};

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];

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
function avgSpeed(units) { if (!units.length) return 0; let s = 0; for (const u of units) s += Math.max(0, num(u.speed)); return s / units.length; }
function countNear(point, units, r) { let n = 0; for (const u of units) if (dist(point, u) <= r) n++; return n; }
function nearestTo(point, units) {
  let best = null, bd = Infinity;
  for (const u of units) { const d = dist(point, u); if (d < bd) { bd = d; best = u; } }
  return best ? { unit: best, distance: bd } : { unit: null, distance: Infinity };
}
function spread(units) {
  const c = centroid(units);
  if (!c) return 0;
  let m = 0;
  for (const u of units) m = Math.max(m, dist(c, u));
  return m;
}

export function decide(snapshot, context) {
  let memory = (context && context.memory) || {};
  try {
    if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.units)) {
      return { commands: [], memory };
    }
    if (memory.battleId !== snapshot.battleId) {
      memory = { battleId: snapshot.battleId, seq: 0, issued: {}, lan: "stage", anchor: null };
    }
    memory.seq = (memory.seq || 0) + 1;
    const commands = [];
    plan(snapshot, memory, commands);
    return { commands: commands.slice(0, 40), memory };
  } catch (err) {
    return { commands: [], memory };
  }
}

function plan(snapshot, memory, commands) {
  const side = snapshot.controlledSide === "enemy" ? "enemy" : "player";
  const foe = side === "player" ? "enemy" : "player";
  const fwd = side === "player" ? -1 : 1;
  const t = num(snapshot.simulationTime, 0);
  const half = clamp(num(snapshot.battlefieldSize && snapshot.battlefieldSize.width, 180) / 2 - 2, 20, 200);
  const bound = (p) => ({ x: clamp(num(p.x), -half, half), z: clamp(num(p.z), -half, half) });

  const locked = new Set(Array.isArray(snapshot.manualControl) ? snapshot.manualControl : []);
  const own = [], enemy = [];
  for (const u of snapshot.units) {
    if (!u || u.dead || u.type === "commander") continue;
    if (u.side === side) { if (!locked.has(u.id)) own.push(u); }
    else if (u.side === foe) enemy.push(u);
  }
  if (!own.length) return;
  const G = {}, E = {};
  for (const ty of TYPES) { G[ty] = own.filter((u) => u.type === ty); E[ty] = enemy.filter((u) => u.type === ty); }
  const ownCmdr = (snapshot.commanders && snapshot.commanders[side]) || null;
  const foeCmdr = (snapshot.commanders && snapshot.commanders[foe]) || null;
  const foeCmdrAlive = !!(foeCmdr && !foeCmdr.dead);
  const ownCmdrAlive = !!(ownCmdr && !ownCmdr.dead);

  const ownInf = [...G.spear, ...G.sword];
  const foeInf = [...E.spear, ...E.sword];
  const ownC = centroid(own) || { x: 0, z: 0 };
  const foeC = centroid(enemy) || { x: 0, z: 0 };
  const ownInfC = centroid(ownInf) || ownC;
  const foeInfC = centroid(foeInf) || centroid(E.archer) || foeC;
  const spearC = centroid(G.spear) || ownInfC;
  const swordC = centroid(G.sword) || ownInfC;
  const ownHp = hpSum(own), foeHp = hpSum(enemy);

  let counter = 0;
  const oid = (label) => "mm-" + memory.seq + "-" + (counter++) + "-" + label;

  function sigOf(action, target, extra) {
    if (!target) return action + "|" + (extra || "");
    const parts = [action];
    if (target.unitId !== undefined) parts.push("u" + target.unitId);
    else parts.push(Math.round(num(target.x) / P.quant) + "," + Math.round(num(target.z) / P.quant));
    if (target.priority) parts.push(target.priority);
    if (target.radius !== undefined) parts.push("r" + Math.round(target.radius));
    if (extra) parts.push(extra);
    return parts.join("|");
  }
  function issue(key, units, action, target, extra) {
    if (!units || !units.length) return false;
    const sig = sigOf(action, target, extra);
    if (memory.issued[key] === sig) return false;
    memory.issued[key] = sig;
    const cmd = { clientOrderId: oid(key), type: "unit_order", unitIds: units.map((u) => u.id), action };
    if (target) cmd.target = target;
    commands.push(cmd);
    return true;
  }
  const q = (p, step) => bound({ x: Math.round(p.x / (step || P.quant)) * (step || P.quant), z: Math.round(p.z / (step || P.quant)) * (step || P.quant) });

  // ---- direction + rolling anchor (never retreats) --------------------------
  let dx = foeInfC.x - ownInfC.x, dz = foeInfC.z - ownInfC.z;
  let dl = Math.hypot(dx, dz);
  if (dl < 0.001) { dx = 0; dz = fwd; dl = 1; }
  dx /= dl; dz /= dl;

  const foeInfSlow = avgSpeed(foeInf) < 1.5;
  const passive = t > 6 && foeInfSlow;
  const gap = (t > P.closeAt || passive) ? P.closeGap : P.stageGap;
  const frontFinal = bound({ x: foeInfC.x - dx * gap, z: foeInfC.z - dz * gap });
  if (!memory.anchor) memory.anchor = { x: ownInfC.x, z: ownInfC.z };
  const A = memory.anchor;
  const ahead = (frontFinal.x - A.x) * dx + (frontFinal.z - A.z) * dz;
  if (ahead > 0) {
    const step = Math.min(ahead, P.armyPace * 1.2);
    A.x += dx * step; A.z += dz * step;
  }
  const lead = (A.x - spearC.x) * dx + (A.z - spearC.z) * dz;
  if (lead > 7) { A.x -= dx * (lead - 7); A.z -= dz * (lead - 7); }

  const at = (back) => ({ x: A.x - dx * back, z: A.z - dz * back });
  const spearPt = at(P.spearsFront ? 0 : P.swordBack);
  const swordPt = at(P.spearsFront ? P.swordBack : 0);
  const archerPt = at(P.swordBack + P.archerBack);
  const cmdrPt = at(P.swordBack + P.archerBack + P.cmdrBack);

  const foeCav = [...E.lancer, ...E.horsearcher];
  const spearToFoe = dist(spearC, foeInfC);
  const swordToFoe = dist(swordC, foeInfC);
  const meleeOnSpear = foeInf.filter((u) => dist(spearC, u) < 9).length;
  const meleeOnSword = foeInf.filter((u) => dist(swordC, u) < 12).length;

  const foeCmdrExposed = foeCmdrAlive && num(foeCmdr.guardCount) <= 4 &&
    dist(swordC, foeCmdr) < 30 && G.sword.length >= Math.max(2, Math.floor(ownInf.length * 0.15)) && ownHp > foeHp * 0.75;

  // ---- spears ----------------------------------------------------------------
  if (G.spear.length) {
    const cavThreat = foeCav.filter((u) => dist(spearC, u) < 24 && (num(u.speed) > 3.5 || (u.chargePhase && u.chargePhase !== "ready"))).length;
    if (cavThreat >= 2 && meleeOnSpear < 3) {
      issue("spear", G.spear, "holdPosition", null, "brace");
    } else if (meleeOnSpear >= 2) {
      issue("spear", G.spear, "holdPosition", null, "wall");
    } else {
      issue("spear", G.spear, "defendArea", q(spearPt), "advance");
    }
  }

  // ---- swords ----------------------------------------------------------------
  if (G.sword.length) {
    if (foeCmdrExposed) {
      issue("sword", G.sword, "attackMove", q({ x: foeCmdr.x, z: foeCmdr.z }, 4), "hunt");
    } else if (foeInf.length <= Math.max(2, Math.floor(ownInf.length * 0.2)) && (E.archer.length + E.horsearcher.length) > 0) {
      // 敌步兵已残：转火弓兵（弓兵是剩余最大威胁）
      const tgtC = centroid(E.archer) || centroid(E.horsearcher) || foeC;
      issue("sword", G.sword, "attackMove", q(tgtC, 8), "mopup");
    } else if (meleeOnSword >= 2 || (swordToFoe < P.commitDist && t > P.closeAt) || (meleeOnSpear >= 2 && swordToFoe < 30) || (passive && swordToFoe < 26)) {
      issue("sword", G.sword, "attackMove", q(foeInfC, 8), "commit");
    } else {
      issue("sword", G.sword, "defendArea", q(swordPt), "advance");
    }
  }

  // ---- archers ---------------------------------------------------------------
  const archers = G.archer.filter((u) => num(u.ammo) > 0);
  if (archers.length) {
    const arC = centroid(archers);
    const foeArchC = centroid(E.archer);
    const foeHaC = centroid(E.horsearcher);
    const foeSpearC = centroid(E.spear);
    // 只有骑兵真正逼近（<28m 或正在冲锋）才转火，否则保持对敌弓兵的压制
    const lanThreat = E.lancer.filter((u) => {
      const d = dist(arC, u);
      return d < 28 || (d < 42 && (u.chargePhase === "accelerating" || u.chargePhase === "charging"));
    });
    const myPow = G.archer.length + G.horsearcher.length * 0.8;
    const theirPow = E.archer.length + E.horsearcher.length * 0.8;
    let area = null, priority = "infantry", radius = 18, tag = "inf";
    if (foeCmdrAlive && (num(foeCmdr.hp) < 130 || foeCmdrExposed) && dist(arC, foeCmdr) < 78 && num(foeCmdr.guardCount) <= 4) {
      area = { x: foeCmdr.x, z: foeCmdr.z }; priority = "nearest"; radius = 10; tag = "cmdr";
    } else if (lanThreat.length >= Math.max(1, Math.ceil(E.lancer.length * 0.25))) {
      area = centroid(lanThreat); priority = "cavalry"; radius = 16; tag = "lan";
    } else if (foeArchC && dist(arC, foeArchC) < 76 && myPow >= theirPow * 0.8) {
      area = foeArchC; priority = "archer"; radius = spread(E.archer) + 6; tag = "arch";
    } else if (foeSpearC && dist(arC, foeSpearC) < 76) {
      area = foeSpearC; priority = "spear"; radius = spread(E.spear) + 6; tag = "spear";
    } else if (foeHaC && dist(arC, foeHaC) < 74 && avgSpeed(E.horsearcher) < 4.5) {
      area = foeHaC; priority = "horsearcher"; radius = spread(E.horsearcher) + 6; tag = "ha";
    } else if (foeInf.length) {
      area = foeInfC; priority = "infantry"; radius = 20; tag = "inf";
    }
    // 开火阵位：推进到距敌弓兵约 68m，但绝不越过本方枪线后方 10m
    const ref = foeArchC || foeInfC;
    let firePt = archerPt;
    const dRef = dist(arC, ref);
    if (dRef > 70) {
      const k = (dRef - 68) / dRef;
      const p = { x: arC.x + (ref.x - arC.x) * k, z: arC.z + (ref.z - arC.z) * k };
      const s = (p.x - spearC.x) * dx + (p.z - spearC.z) * dz;
      if (s > -10) { p.x -= dx * (s + 10); p.z -= dz * (s + 10); }
      firePt = bound(p);
    } else {
      firePt = arC;
    }
    if (dist(arC, archerPt) > 28) firePt = archerPt;
    const lag = dist(arC, firePt);
    const dangerAtPost = countNear(firePt, enemy, 22);
    if (lag > 6 && dangerAtPost === 0) {
      issue("archer", archers, "defendArea", q(firePt), "pos");
    } else if (area) {
      const tg = q(area, 8);
      issue("archer", archers, "volley", { x: tg.x, z: tg.z, priority, radius: clamp(radius, 6, 40) }, tag);
    }
  }

  // ---- horse archers ----------------------------------------------------------
  const has = G.horsearcher.filter((u) => num(u.ammo) > 0);
  if (has.length) {
    const haC = centroid(has);
    const foeArchC = centroid(E.archer);
    const foeSpearC = centroid(E.spear);
    let area = foeInfC, priority = "spear", radius = 22, tag = "inf";
    if (foeArchC && dist(haC, foeArchC) < 66) { area = foeArchC; priority = "archer"; radius = spread(E.archer) + 6; tag = "arch"; }
    else if (foeSpearC && dist(haC, foeSpearC) < 66) { area = foeSpearC; priority = "spear"; radius = spread(E.spear) + 6; tag = "spear"; }
    const tg = q(area, 8);
    issue("ha", has, "volley", { x: tg.x, z: tg.z, priority, radius: clamp(radius, 6, 40) }, tag);
  }

  // ---- lancers ----------------------------------------------------------------
  if (G.lancer.length) {
    const lanC = centroid(G.lancer);
    const recovering = G.lancer.filter((u) => u.chargePhase === "recovering").length;
    const cooling = G.lancer.filter((u) => num(u.chargeCooldown) > 0.5).length;
    const ready = G.lancer.length - Math.max(recovering, cooling);
    const foeArchC = centroid(E.archer);
    const foeHaC = centroid(E.horsearcher);
    let tgt = null, tag = "";
    const archScreened = foeArchC && countNear(foeArchC, foeInf, 18) >= Math.max(3, Math.floor(foeInf.length * 0.35));
    if (foeCmdrAlive && num(foeCmdr.guardCount) <= 3 && dist(lanC, foeCmdr) < 45) { tgt = { x: foeCmdr.x, z: foeCmdr.z }; tag = "cmdr"; }
    else if (foeArchC && !archScreened) { tgt = foeArchC; tag = "arch"; }
    else if (foeHaC && countNear(foeHaC, foeInf, 14) < Math.max(2, Math.floor(foeInf.length * 0.25))) { tgt = foeHaC; tag = "ha"; }
    else if (foeArchC) { tgt = foeArchC; tag = "arch"; }
    else if (foeInf.length) { tgt = foeInfC; tag = "inf"; }

    const dTgt = tgt ? dist(lanC, tgt) : Infinity;
    const foeMeleeOnLan = foeInf.filter((u) => dist(lanC, u) < 9).length;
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
      if (tgt && ready > 0 && (t > 22 || (t > 12 && enemyLancersGone))) mode = "route";
    }
    if (mode === "route") {
      const nearWay = way && dist(lanC, way) < 14;
      const clear = tgt && dTgt < 34 && foeLanThreat > 18;
      if (nearWay || clear) mode = "strike";
      else if (!tgt) mode = "stage";
    }
    memory.lan = mode;

    if (mode === "strike" && tgt) issue("lancer", G.lancer, "flank", q(tgt, 8), tag);
    else if (mode === "route" && way) issue("lancer", G.lancer, "move", q(way, 8), "route");
    else if (mode === "rally") issue("lancer", G.lancer, "retreat", q(rallyPt, 10), "rally");
    else issue("lancer", G.lancer, "move", q(bound({ x: A.x + waySign * 24, z: A.z - dz * 10 }), 10), "stage");
  }

  // ---- commander --------------------------------------------------------------
  if (ownCmdrAlive && !(snapshot.capabilities && snapshot.capabilities.commanderOrders === false)) {
    const cmd = { x: ownCmdr.x, z: ownCmdr.z };
    const hp = num(ownCmdr.hp, 210);
    const foeNear = countNear(cmd, enemy, 12);
    const ownNear = countNear(cmd, own, 14);
    const foeCmdrDist = foeCmdrAlive ? dist(cmd, foeCmdr) : Infinity;
    let dest = cmdrPt;
    let mode = "back";
    if (hp < 120 || foeNear >= 3 || (foeCmdrDist < 14 && hp < 170)) {
      mode = "flee";
      dest = bound({ x: ownInfC.x + (foeCmdr && foeCmdr.x > ownInfC.x ? -18 : 18), z: ownInfC.z - dz * 30 });
    } else if (ownNear >= 4 && foeNear <= 2 && hp > 150 && dist(cmd, foeInfC) < 32 &&
               (ownHp > foeHp * 1.2 || (ownHp > foeHp * 1.05 && foeInf.length <= 3))) {
      mode = "fight";
      const front = nearestTo(ownInfC, foeInf).unit || foeInfC;
      dest = { x: front.x, z: front.z };
    }
    const sig = mode + "|" + Math.round(dest.x / 5) + "," + Math.round(dest.z / 5);
    if (memory.issued.cmdr !== sig) {
      memory.issued.cmdr = sig;
      commands.push({ clientOrderId: oid("cmdr"), type: "commander_order", action: "move", target: bound(dest) });
    }
  }
}
