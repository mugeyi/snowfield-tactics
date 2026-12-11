/* ============================================================
   Snowfield V2 策略模板 —— 从这里开始写你自己的 Agent。
   约束（与网页版上传加载器一致）：
   - 单文件、零 import；只导出 meta 与 decide。
   - decide(snapshot, context) 同步返回命令批次；每 1.2 秒被调用一次。
   - 批次格式见 PROTOCOL.md；一条命令非法 = 整批被拒（原子校验）。
   这个模板本身是一个合法但很弱的策略：整队推进、弓兵齐射、
   骑兵侧击、主帅跟随。先跑通它，再逐步替换成你的战术。
   ============================================================ */

export const meta = {
  id: "my-agent",            // 唯一标识（小写字母/数字/连字符）
  name: "My Agent",          // 显示名
  version: "0.1.0",
  protocolVersion: 2,        // 必须为 2（V1 是旧的群体军令协议）
  description: "模板策略：整队推进 + 齐射 + 骑兵侧击。",
};

let orderSeq = 0;
function oid(prefix) {
  // clientOrderId 在同一批次内必须唯一
  return prefix + "-" + (++orderSeq);
}

function living(snapshot, side) {
  return snapshot.units.filter((u) => u.side === side && !u.dead);
}
function centroid(units) {
  if (!units.length) return { x: 0, z: 0 };
  return {
    x: units.reduce((s, u) => s + u.x, 0) / units.length,
    z: units.reduce((s, u) => s + u.z, 0) / units.length,
  };
}
function clampTarget(p) {
  // 战场坐标范围 x/z ∈ [-90, 90]，越界整批被拒，务必钳制
  return {
    x: Math.max(-88, Math.min(88, p.x)),
    z: Math.max(-88, Math.min(88, p.z)),
  };
}

export function decide(snapshot, context) {
  const side = snapshot.controlledSide;              // "player"（蓝）或 "enemy"（红）
  const foeSide = side === "player" ? "enemy" : "player";
  const own = living(snapshot, side);
  const foe = living(snapshot, foeSide);
  if (!own.length || !foe.length) return { commands: [] };

  // context.memory 跨决策保留（同一局内）；换局时 battleId 变化，自己重置
  const memory = context.memory || {};
  if (memory.battleId !== snapshot.battleId) {
    memory.battleId = snapshot.battleId;
    memory.decisions = 0;
  }
  memory.decisions++;

  const commands = [];
  const foeCenter = centroid(foe);
  const ownCenter = centroid(own);
  const byType = (t) => own.filter((u) => u.type === t);
  const ids = (units) => units.map((u) => u.id);

  // 步兵（长枪+刀盾）攻击前进到敌军中心
  const infantry = [...byType("spear"), ...byType("sword")];
  if (infantry.length) {
    commands.push({
      clientOrderId: oid("inf"),
      type: "unit_order",
      unitIds: ids(infantry),
      action: "attackMove",
      target: clampTarget(foeCenter),
    });
  }

  // 弓兵齐射敌军中心。注意陷阱：volley/fireAtWill/ceasefire 要求
  // 选中单位里至少有一名有箭的远程单位，否则整批 NO_RANGED_UNITS 被拒。
  const archers = byType("archer").filter((u) => (u.ammo || 0) > 0);
  if (archers.length) {
    commands.push({
      clientOrderId: oid("volley"),
      type: "unit_order",
      unitIds: ids(archers),
      action: "volley",
      target: clampTarget(foeCenter),
    });
  }

  // 枪骑兵侧翼包抄（flank 需要 position 目标；给敌军侧后方一点）
  const lancers = byType("lancer");
  if (lancers.length) {
    const sideSign = ownCenter.x <= foeCenter.x ? -1 : 1;
    commands.push({
      clientOrderId: oid("flank"),
      type: "unit_order",
      unitIds: ids(lancers),
      action: "flank",
      target: clampTarget({ x: foeCenter.x + sideSign * 18, z: foeCenter.z }),
    });
  }

  // 弓骑兵跟随主帅游斗（follow 不接受 target，传了整批被拒）
  const horseArchers = byType("horsearcher");
  if (horseArchers.length) {
    commands.push({
      clientOrderId: oid("ha"),
      type: "unit_order",
      unitIds: ids(horseArchers),
      action: "follow",
    });
  }

  // 主帅命令：每批至多一条；move 必须带 target{x,z}（只允许 x/z 两个键），
  // hold/follow/regroup 必须省略 target。主帅不在 snapshot.units 里，
  // 只能通过 commander_order 指挥，也不能被 focus（见 PROTOCOL.md 陷阱）。
  const commander = snapshot.commanders[side];
  if (commander && !commander.dead) {
    commands.push({
      clientOrderId: oid("cmd"),
      type: "commander_order",
      action: "follow",
    });
  }

  // 返回契约：引擎只取 decision.commands（批次信封 protocolVersion/
  // battleId/batchId 由引擎自动补齐，你返回的同名字段会被忽略）；
  // commands 为空数组 = 本次不下令，合法。非空时 1–40 条、整批原子校验。
  // 返回 memory 会替换 context.memory（跨决策状态放这里）。
  // 注意：命令里不要带 version 字段（引擎的命令版本，客户端设置会被拒）。
  return { commands: commands.slice(0, 40), memory };
}
