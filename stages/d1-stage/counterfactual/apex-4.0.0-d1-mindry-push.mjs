// Snowfield Tactics · Apex 4
export const meta = {
  id: "d1-counterfactual-apex-mindry-push",
  name: "D1 counterfactual — NOT a contender",
  version: "4.0.0-d1-counterfactual",
  protocolVersion: 2,
  description: "TEMPORARY D1 counterfactual only: + mindry + ahead -> all-unit charge. NOT a strategy submission."
};

function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
function center(group) {
  if (!group.length) return null;
  let x = 0, z = 0;
  for (const u of group) { x += u.x; z += u.z; }
  return { x: x / group.length, z: z / group.length };
}
function toward(a, b, step) {
  const d = dist(a, b) || 1;
  return { x: a.x + (b.x - a.x) / d * step, z: a.z + (b.z - a.z) / d * step };
}
function clamp(n) { return Math.max(-88, Math.min(88, n)); }
function bound(p) { return {x: clamp(p.x), z: clamp(p.z)}; }

// 主帅把身位留在侧后方。逼近时兼顾下一次决策前的路径与远端净空。
function escapePoint(cmd, threats, forward) {
  function clearance(p) {
    let best = Infinity;
    for (const e of threats) best = Math.min(best, dist(e, p));
    return best;
  }
  const home = { x: 71, z: -forward * 80 };
  if (clearance(cmd) >= 58 && clearance(home) >= 60) return home;
  let score = -Infinity, dest = home;
  for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI / 12;
    const p = bound({x: cmd.x + 16 * Math.sin(angle), z: cmd.z + 16 * Math.cos(angle)});
    const value = clearance(p) + 0.25 * clearance(toward(cmd, p, 7)) - 0.08 * dist(home, p);
    if (value > score) { score = value; dest = p; }
  }
  return dest;
}

export function decide(snapshot, context = {}) {
  const { controlledSide: side, battleId, capabilities, commanders } = snapshot;
  const foe = side === "player" ? "enemy" : "player";
  const fwd = side === "player" ? -1 : 1;
  const memory = context.memory?.battleId === battleId && context.memory?.side === side
    ? context.memory : { battleId, side, turn: 0 };
  memory.turn++;
  const commands = [];
  const result = { commands, memory };
  // 首帧可能就在部署时。等开局站稳后执行第一组调动。
  if (snapshot.simulationTime < 1) return result;

  const own = {spear: [], sword: [], archer: [], lancer: [], horsearcher: []};
  const locked = new Set(snapshot.manualControl || []);
  const enemy = [];
  for (const u of snapshot.units) {
    if (u.dead || u.type === "commander") continue;
    if (u.side === foe) enemy.push(u);
    else if (u.side === side && !u.manualControlLocked && !locked.has(u.id)) own[u.type]?.push(u);
  }
  if (!enemy.length) return result;

  function emit(command) {
    if (commands.length < 40) commands.push({clientOrderId: "a" + memory.turn + "-" + commands.length, ...command});
  }
  const cmd = commanders?.[side], rival = commanders?.[foe];
  if (cmd && !cmd.dead && capabilities?.commanderOrders === true) {
    const target = escapePoint(cmd, rival && !rival.dead ? enemy.concat(rival) : enemy, fwd);
    const last = cmd.currentOrder;
    if (last?.action !== "move" || !last.target || dist(last.target, target) > 1)
      emit({type: "commander_order", action: "move", target});
  }

  // 直接核对逐兵有效军令。只有阵位、动作或选靶意图变化才重新锚定。
  function order(group, action, target) {
    if (!group.length || capabilities?.unitOrders === false) return;
    const cell = n => Math.round(n / 3);
    if (group.every(u => {
      const o = u.currentOrder, p = o?.target;
      return o?.action === action && (!target || (p && cell(p.x) === cell(target.x) &&
        cell(p.z) === cell(target.z) && p.priority === target.priority && p.radius === target.radius));
    })) return;
    const limit = Math.max(1, Math.min(500, capabilities?.maxUnitsPerCommand || 500));
    for (let i = 0; i < group.length && commands.length < 40; i += limit) {
      const unitIds = group.slice(i, i + limit).map(u => u.id);
      emit({type: "unit_order", unitIds, action, ...(target ? {target} : {})});
    }
  }

  const wave = memory.turn % 2 ? 1 : -1;
  const base = {x: 0, z: -fwd * 59};
  const post = (ahead, x = 0) => bound({x, z: base.z + fwd * ahead});

  // 远时让整队交替侧移，近时收拢枪阵并放出刀盾。
  const close = enemy.some(e => dist(e, base) < 19 && (e.type === "lancer" || e.group === "infantry"));
  if (close) {
    order(own.spear, "defendArea", {...post(6), radius: 9});
    order(own.sword, "charge");
  } else {
    order(own.spear, "retreat", post(6, wave * 10));
    order(own.sword, "retreat", post(6, wave * 10 + 9));
  }

  // 只对已进入有效射程的弓兵群齐射。其余时间原位射击接近的目标。
  const shooters = own.archer.filter(u => u.ammo > 0);
  const ac = center(shooters) || base;
  const targets = enemy.filter(e => e.type === "archer" && dist(e, ac) < 80);
  if (targets.length && shooters.length)
    order(shooters, "volley", {...bound(center(targets)), radius: 12, priority: "archer"});
  else order(shooters, "defendArea", {...post(0), radius: 1});
  order(own.archer.filter(u => !(u.ammo > 0)), "retreat", post(-7, 20));

  // 弓骑侧移时保持射击，枪骑从后方加速拦截。
  order(own.horsearcher, "defendArea", {...post(8, -14 + wave * 12), radius: 1});
  const lc = center(own.lancer);
  if (lc) {
    const rush = enemy.some(e => e.type !== "spear" && dist(e, base) < 29 && dist(e, lc) < 32);
    if (rush) order(own.lancer, "charge");
    else order(own.lancer, "retreat", post(-6, -7));
  }

  // D1 TEMPORARY COUNTERFACTUAL ONLY (not for league / not a proposed strategy).
  // Single "no-ammo + ahead -> push" probe applied uniformly to all cases.
  // Emit directly (not via the snapshot-cached order() helper) so the push
  // command is sent every decision while the condition holds. It adds no
  // new targeting, positioning, or tuning parameters.
  const allOwn = [...own.spear, ...own.sword, ...own.archer, ...own.lancer, ...own.horsearcher];
  const ownHp = allOwn.reduce((sum, u) => sum + (Number(u.hp) || 0), 0);
  const enemyHp = enemy.reduce((sum, u) => sum + (Number(u.hp) || 0), 0);
  const anyOwnAmmo = [...own.archer, ...own.horsearcher].some(u => Number(u.ammo) > 0);
  if (allOwn.length && enemyHp > 0 && !anyOwnAmmo && ownHp > enemyHp * 1.5) {
    const limit = Math.max(1, Math.min(500, capabilities?.maxUnitsPerCommand || 500));
    for (let i = 0; i < allOwn.length && commands.length < 40; i += limit) {
      emit({ type: "unit_order", unitIds: allOwn.slice(i, i + limit).map(u => u.id), action: "charge" });
    }
  }
  return result;
}

