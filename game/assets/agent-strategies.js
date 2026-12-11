/* Snowfield 内置 Agent 策略（浏览器版打包）
   来源：原工程 agents/strategies/ 下的策略文件与 common.js / v2-common.mjs 辅助库，
   仅做模块语法转换（import/export 改为闭包注入），策略逻辑未改动。
   每个策略仍是纯 decide(snapshot, context) 函数，协议与原版一致（V1 / V2）。 */
(function () {
"use strict";
function makeCommon() {
function oppositeSide(side) {
  return side === "player" ? "enemy" : "player";
}

function livingUnits(snapshot, side = snapshot.controlledSide) {
  return snapshot.units.filter((unit) => unit.side === side && !unit.dead);
}

function enemyUnits(snapshot) {
  return livingUnits(snapshot, oppositeSide(snapshot.controlledSide));
}

function centerOf(units) {
  if (units.length === 0) return { x: 0, z: 0 };
  return {
    x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
    z: units.reduce((sum, unit) => sum + unit.z, 0) / units.length
  };
}

function weakestEnemyGroup(snapshot) {
  const enemy = enemyUnits(snapshot);
  const groups = new Map();
  for (const unit of enemy) {
    const group = groups.get(unit.type) || [];
    group.push(unit);
    groups.set(unit.type, group);
  }
  return [...groups.entries()]
    .map(([type, units]) => ({
      type,
      units,
      center: centerOf(units),
      strength: units.reduce((sum, unit) => sum + unit.hp, 0)
    }))
    .sort((first, second) => first.strength - second.strength)[0] || null;
}

function nearestEnemy(snapshot, ownUnits = livingUnits(snapshot)) {
  const enemy = enemyUnits(snapshot);
  if (ownUnits.length === 0 || enemy.length === 0) return null;
  const ownCenter = centerOf(ownUnits);
  return [...enemy].sort((first, second) =>
    Math.hypot(first.x - ownCenter.x, first.z - ownCenter.z) -
    Math.hypot(second.x - ownCenter.x, second.z - ownCenter.z)
  )[0];
}

function command(command, priority = 0) {
  return { ...command, priority };
}

return { oppositeSide, livingUnits, enemyUnits, centerOf, weakestEnemyGroup, nearestEnemy, command };
}
function makeV2Common() {
const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];

function battleMemory(snapshot, context) {
  return snapshot.battleId === context.memory?.battleId
    ? { ...context.memory }
    : { battleId: snapshot.battleId, history: [] };
}

function living(snapshot, side = snapshot.controlledSide) {
  return (snapshot.units || []).filter((unit) => unit.side === side && !unit.dead);
}

function enemies(snapshot) {
  return living(snapshot, snapshot.controlledSide === "player" ? "enemy" : "player");
}

function byType(units, type) {
  return units.filter((unit) => unit.type === type);
}

function centroid(units) {
  if (!units.length) return { x: 0, z: 0 };
  return {
    x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
    z: units.reduce((sum, unit) => sum + unit.z, 0) / units.length
  };
}

function distance(first, second) {
  return Math.hypot(first.x - second.x, first.z - second.z);
}

function nearest(unit, candidates) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const value = distance(unit, candidate);
    if (value < bestDistance) {
      best = candidate;
      bestDistance = value;
    }
  }
  return best;
}

function typeCounts(units) {
  return Object.fromEntries(TYPE_ORDER.map((type) => [
    type,
    units.filter((unit) => unit.type === type).length
  ]));
}

function averageQuality(units) {
  if (!units.length) return 1;
  return units.reduce((sum, unit) =>
    sum + (unit.formationQuality ?? 1), 0
  ) / units.length;
}

function totalAmmo(units, types = ["archer", "horsearcher"]) {
  return units
    .filter((unit) => types.includes(unit.type))
    .reduce((sum, unit) => sum + (unit.ammo || 0), 0);
}

function splitEven(units, parts = 2) {
  if (!units.length) return [];
  const result = Array.from({ length: parts }, () => []);
  units.forEach((unit, index) => result[index % parts].push(unit));
  return result.filter((group) => group.length > 0);
}

function rearPoint(side, x = 0, distanceFromCenter = 42) {
  return {
    x,
    z: side === "player" ? distanceFromCenter : -distanceFromCenter
  };
}

function forwardPoint(side, x = 0) {
  return {
    x,
    z: side === "player" ? 8 : -8
  };
}

function enemyWeakFlank(enemyUnits) {
  const center = centroid(enemyUnits);
  const counts = enemyUnits.reduce(
    (result, unit) => {
      if (unit.x < center.x) result.left += 1;
      else result.right += 1;
      return result;
    },
    { left: 0, right: 0 }
  );
  return {
    name: counts.left <= counts.right ? "left" : "right",
    x: counts.left <= counts.right ? center.x - 22 : center.x + 22,
    z: center.z
  };
}

function threatNear(points, radius = 28) {
  const center = centroid(points);
  return (unit) => distance(unit, center) <= radius;
}

function squadSignature(unitIds) {
  return [...new Set(unitIds)].sort((first, second) => first - second).join(",");
}

function normalizedDesiredSquads(desired) {
  return Object.fromEntries(
    Object.entries(desired)
      .map(([squadId, value]) => {
        const unitIds = Array.isArray(value)
          ? value
          : value.unitIds || value.units?.map((unit) => unit.id) || [];
        const unique = [...new Set(unitIds)].filter(Number.isInteger);
        return [
          squadId,
          {
            squadId,
            name: value.name || squadId,
            unitIds: unique
          }
        ];
      })
      .filter(([, squad]) => squad.unitIds.length > 0)
  );
}

function syncSquads(
  snapshot,
  desired,
  context,
  commands,
  prefix = "squad",
  { forceReorg = false } = {}
) {
  const existing = snapshot.agentSquads || {};
  const next = normalizedDesiredSquads(desired);
  if (!forceReorg) {
    const livingIds = new Set(living(snapshot).map((unit) => unit.id));
    if (Object.keys(existing).length > 0) {
      for (const squadId of Object.keys(next)) {
        if (!existing[squadId]) delete next[squadId];
      }
    }
    for (const [squadId, squad] of Object.entries(existing)) {
      if (!next[squadId]) continue;
      const preserved = squad.unitIds.filter((unitId) => livingIds.has(unitId));
      next[squadId] = {
        ...next[squadId],
        unitIds: preserved
      };
    }
  }
  const changedExisting = [];
  for (const [squadId, squad] of Object.entries(existing)) {
    const desiredSquad = next[squadId];
    if (
      !desiredSquad ||
      squadSignature(squad.unitIds) !== squadSignature(desiredSquad.unitIds)
    ) {
      changedExisting.push(squadId);
    }
  }
  const createOrUpdate = Object.values(next).filter((squad) =>
    !existing[squad.squadId] ||
    squadSignature(existing[squad.squadId].unitIds) !==
      squadSignature(squad.unitIds)
  );
  if (changedExisting.length === 0 && createOrUpdate.length === 0) {
    return false;
  }
  for (const squadId of changedExisting) {
    commands.push({
      clientOrderId: `${prefix}-d${context.decisionNumber}-delete-${squadId}`,
      type: "squad_delete",
      squadId
    });
  }
  for (const squad of createOrUpdate) {
    commands.push({
      clientOrderId: `${prefix}-d${context.decisionNumber}-create-${squad.squadId}`,
      type: "squad_create",
      squadId: squad.squadId,
      name: squad.name,
      unitIds: squad.unitIds
    });
  }
  return true;
}

function squadUnits(snapshot, squadId) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad) return [];
  const unitIds = new Set(squad.unitIds);
  return living(snapshot).filter((unit) => unitIds.has(unit.id));
}

function targetMatches(current, desired) {
  if (!current && !desired) return true;
  if (!current || !desired) return false;
  if (desired.unitId !== undefined) return current.unitId === desired.unitId;
  if (desired.priority !== undefined) {
    return (current.priority ?? current.type) === desired.priority;
  }
  return Math.abs((current.x ?? 0) - (desired.x ?? 0)) < 3 &&
    Math.abs((current.z ?? 0) - (desired.z ?? 0)) < 3;
}

function boundedTarget(snapshot, target) {
  if (!target || typeof target !== "object") return target || null;
  const result = { ...target };
  if (Number.isFinite(result.x) && Number.isFinite(result.z)) {
    const halfWidth = (snapshot.battlefieldSize?.width || 180) / 2 - 2;
    const halfDepth = (snapshot.battlefieldSize?.depth || 180) / 2 - 2;
    result.x = Math.max(-halfWidth, Math.min(halfWidth, result.x));
    result.z = Math.max(-halfDepth, Math.min(halfDepth, result.z));
  }
  return result;
}

function squadOrderIfNeeded(
  snapshot,
  squadId,
  action,
  target,
  context,
  prefix = "order",
  suffix = action
) {
  const units = squadUnits(snapshot, squadId);
  if (!units.length) return null;
  const normalizedTarget = boundedTarget(snapshot, target);
  const unchanged = units.every((unit) =>
    unit.currentOrder?.action === action &&
    targetMatches(unit.currentOrder?.target, normalizedTarget)
  );
  if (unchanged) return null;
  return {
    clientOrderId: `${prefix}-d${context.decisionNumber}-${squadId}-${suffix}`,
    type: "squad_order",
    squadId,
    action,
    ...(normalizedTarget ? { target: normalizedTarget } : {})
  };
}

function unitOrderIfNeeded(snapshot, unitIds, action, target, context, prefix = "unit") {
  if (!unitIds.length) return null;
  const ids = new Set(unitIds);
  const units = living(snapshot).filter((unit) => ids.has(unit.id));
  if (!units.length) return null;
  const normalizedTarget = boundedTarget(snapshot, target);
  const unchanged = units.every((unit) =>
    unit.currentOrder?.action === action &&
    targetMatches(unit.currentOrder?.target, normalizedTarget)
  );
  if (unchanged) return null;
  return {
    clientOrderId: `${prefix}-d${context.decisionNumber}-${action}`,
    type: "unit_order",
    unitIds: units.map((unit) => unit.id),
    action,
    ...(normalizedTarget ? { target: normalizedTarget } : {})
  };
}

function formationIfNeeded(snapshot, units, formation, context, prefix = "formation") {
  if (!units.length) return null;
  if (units.every((unit) => unit.formation === formation)) return null;
  return {
    clientOrderId: `${prefix}-d${context.decisionNumber}-${formation}`,
    type: "unit_formation",
    unitIds: units.map((unit) => unit.id),
    formation
  };
}

function preserveRemainingAssignments(desired, snapshot, prefix) {
  const result = { ...desired };
  for (const squad of Object.values(snapshot.agentSquads || {})) {
    if (!squad.squadId.startsWith(prefix)) continue;
    if (result[squad.squadId]) continue;
    const units = squad.unitIds
      .map((unitId) => living(snapshot).find((unit) => unit.id === unitId))
      .filter(Boolean);
    if (units.length) result[squad.squadId] = units;
  }
  return result;
}

return { TYPE_ORDER, battleMemory, living, enemies, byType, centroid, distance, nearest, typeCounts, averageQuality, totalAmmo, splitEven, rearPoint, forwardPoint, enemyWeakFlank, threatNear, syncSquads, squadUnits, targetMatches, squadOrderIfNeeded, unitOrderIfNeeded, formationIfNeeded, preserveRemainingAssignments };
}
var helpers = { common: makeCommon(), v2Common: makeV2Common() };
var factories = {};

factories["defensive"] = function (helpers) {
const {
  command,
  enemyUnits,
  centerOf,
  weakestEnemyGroup
} = helpers.common;

const meta = {
  id: "defensive",
  name: "正面阵地型",
  version: "1.0.0",
  description: "枪阵守正面，刀盾护中军，弓兵后置齐射，骑兵保护侧翼。"
};

function decide(snapshot) {
  const own = snapshot.sides[snapshot.controlledSide];
  const enemy = enemyUnits(snapshot);
  const enemyCenter = centerOf(enemy);
  const weak = weakestEnemyGroup(snapshot);
  const ownCenter = own.position;
  const enemySide = snapshot.sides[snapshot.controlledSide === "player" ? "enemy" : "player"];
  const enemyCavalry = (enemySide.countByType.lancer || 0) +
    (enemySide.countByType.horsearcher || 0);
  const commands = [];
  commands.push(command({ type: "order", group: "commander", action: "follow" }, 9));

  if ((own.countByType.spear || 0) > 0) {
    commands.push(command({ type: "formation", group: "spear", formation: "line" }, 8));
    commands.push(command({ type: "order", group: "spear", action: "hold" }, 7));
  }
  if ((own.countByType.sword || 0) > 0) {
    commands.push(command({ type: "formation", group: "sword", formation: "square" }, 5));
    commands.push(command({ type: "order", group: "sword", action: "hold" }, 4));
  }
  if ((own.countByType.archer || 0) > 0) {
    commands.push(command({
      type: "order",
      group: "archer",
      action: "volley",
      target: {
        x: weak?.center.x ?? enemyCenter.x,
        z: weak?.center.z ?? enemyCenter.z,
        priority: enemyCavalry > 0
          ? "cavalry"
          : "archer",
        radius: 20
      }
    }, 6));
  }
  if ((own.countByType.lancer || 0) + (own.countByType.horsearcher || 0) > 0) {
    commands.push(command({
      type: "order",
      group: "cavalry",
      action: own.formationQuality < 0.45 ? "regroup" : "flank",
      target: weak
        ? { x: weak.center.x, z: weak.center.z }
        : { x: ownCenter.x + (snapshot.controlledSide === "player" ? -14 : 14), z: ownCenter.z }
    }, 3));
  }
  if (own.formationQuality < 0.35) {
    commands.push(command({ type: "order", group: "all", action: "regroup" }, 9));
  }
  return { commands };
}

return { meta: meta, decide: decide };
};

factories["aggressive"] = function (helpers) {
const {
  command,
  centerOf,
  enemyUnits,
  weakestEnemyGroup
} = helpers.common;

const meta = {
  id: "aggressive",
  name: "主动进攻型",
  version: "1.0.0",
  description: "步兵压上，弓兵集火，骑兵寻找最弱一翼。"
};

function decide(snapshot) {
  const own = snapshot.sides[snapshot.controlledSide];
  const enemy = enemyUnits(snapshot);
  const enemyCenter = centerOf(enemy);
  const weak = weakestEnemyGroup(snapshot);
  const commands = [];
  commands.push(command({
    type: "order",
    group: "commander",
    action: "move",
    target: { x: enemyCenter.x, z: enemyCenter.z }
  }, 9));

  if ((own.countByType.spear || 0) + (own.countByType.sword || 0) > 0) {
    commands.push(command({ type: "formation", group: "infantry", formation: "wedge" }, 5));
    commands.push(command({ type: "order", group: "infantry", action: "charge" }, 8));
  }
  if ((own.countByType.archer || 0) > 0) {
    commands.push(command({
      type: "order",
      group: "archer",
      action: "volley",
      target: {
        x: weak?.center.x ?? enemyCenter.x,
        z: weak?.center.z ?? enemyCenter.z,
        priority: "archer",
        radius: 18
      }
    }, 4));
  }
  if ((own.countByType.lancer || 0) > 0) {
    commands.push(command({
      type: "order",
      group: "lancer",
      action: "flank",
      target: weak
        ? { x: weak.center.x, z: weak.center.z }
        : { x: enemyCenter.x, z: enemyCenter.z }
    }, 7));
  }
  if ((own.countByType.horsearcher || 0) > 0) {
    commands.push(command({ type: "order", group: "horsearcher", action: "skirmish" }, 3));
  }
  return { commands };
}

return { meta: meta, decide: decide };
};

factories["evasive"] = function (helpers) {
const {
  command,
  centerOf,
  enemyUnits,
  weakestEnemyGroup
} = helpers.common;

const meta = {
  id: "evasive",
  name: "机动游击型",
  version: "1.0.0",
  description: "弓骑保持距离，骑兵包抄，优势不明时重整与避战。"
};

function decide(snapshot) {
  const own = snapshot.sides[snapshot.controlledSide];
  const enemy = enemyUnits(snapshot);
  const enemyCenter = centerOf(enemy);
  const weak = weakestEnemyGroup(snapshot);
  const commands = [];
  const outnumbered = own.alive < snapshot.sides[snapshot.controlledSide === "player" ? "enemy" : "player"].alive * 0.82;
  const ownInfantry = (own.countByType.spear || 0) + (own.countByType.sword || 0);
  commands.push(command({
    type: "order",
    group: "commander",
    action: outnumbered ? "move" : "follow",
    ...(outnumbered
      ? {
          target: {
            x: own.position.x,
            z: own.position.z + (snapshot.controlledSide === "player" ? 18 : -18)
          }
        }
      : {})
  }, 9));

  if ((own.countByType.horsearcher || 0) > 0) {
    commands.push(command({ type: "formation", group: "horsearcher", formation: "loose" }, 6));
    commands.push(command({ type: "order", group: "horsearcher", action: "skirmish" }, 8));
  }
  if ((own.countByType.lancer || 0) > 0) {
    commands.push(command({
      type: "order",
      group: "lancer",
      action: outnumbered ? "regroup" : "flank",
      target: weak
        ? { x: weak.center.x, z: weak.center.z }
        : { x: enemyCenter.x, z: enemyCenter.z }
    }, 5));
  }
  if ((own.countByType.archer || 0) > 0) {
    commands.push(command({
      type: "order",
      group: "archer",
      action: "volley",
      target: {
        x: enemyCenter.x,
        z: enemyCenter.z,
        priority: "cavalry",
        radius: 22
      }
    }, 4));
  }
  if (ownInfantry > 0) {
    commands.push(command({
      type: "order",
      group: "infantry",
      action: outnumbered ? "hold" : "charge"
    }, 3));
  }
  if (own.formationQuality < 0.3 || outnumbered) {
    commands.push(command({ type: "order", group: "all", action: "regroup" }, 9));
  }
  return { commands };
}

return { meta: meta, decide: decide };
};

factories["apex"] = function (helpers) {
/**
 * Snowfield Tactics - Apex Commander
 * Version: 1.0.0
 *
 * A self-contained rule-based strategy for Snowfield Agent Protocol v1.
 * Designed for the V0.3.0 decide(snapshot, context) contract.
 *
 * Doctrine:
 * - Spearmen anchor the front and preserve anti-cavalry formation.
 * - Sword-and-shield infantry protect the line and counterattack on contact.
 * - Archers use staggered volleys against the most dangerous reachable group.
 * - Lancers use flank orders to threaten archers and exposed formations.
 * - Horse archers remain loose and skirmish rather than entering a static melee.
 * - Local regrouping is used only when a group's formation quality collapses.
 *
 * This module does not call any external AI API and has no third-party dependencies.
 */

const meta = {
  id: "apex-commander",
  name: "Apex Commander",
  version: "1.0.0",
  description: "综合战术统帅：枪阵稳正面、刀盾护弓、弓兵优先打击威胁目标、枪骑侧击、弓骑游斗，并按战场状态动态调整。"
};

const TYPES = ["spear", "sword", "archer", "lancer", "horsearcher"];
const GROUPS = ["spear", "sword", "archer", "lancer", "horsearcher"];
const FORMATIONS = {
  spear: "line",
  sword: "square",
  archer: "line",
  lancer: "wedge",
  horsearcher: "loose"
};
const DEFAULT_BATTLEFIELD = { width: 180, depth: 180 };
const EPSILON = 0.001;

function isAlive(unit) {
  return Boolean(unit) && !unit.dead && Number(unit.hp ?? 1) > 0;
}

function distance(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot((a.x || 0) - (b.x || 0), (a.z || 0) - (b.z || 0));
}

function centerOf(units) {
  if (!units.length) return null;
  let x = 0;
  let z = 0;
  for (const unit of units) {
    x += Number(unit.x) || 0;
    z += Number(unit.z) || 0;
  }
  return { x: x / units.length, z: z / units.length };
}

function average(values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 1;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function livingBySide(snapshot, side) {
  return (snapshot.units || []).filter((unit) => unit.side === side && isAlive(unit));
}

function soldiers(units) {
  return units.filter((unit) => TYPES.includes(unit.type));
}

function byType(units, type) {
  return units.filter((unit) => unit.type === type);
}

function byTypes(units, types) {
  const wanted = new Set(types);
  return units.filter((unit) => wanted.has(unit.type));
}

function nearestDistanceBetween(first, second) {
  if (!first.length || !second.length) return Infinity;
  let best = Infinity;
  for (const a of first) {
    for (const b of second) {
      const d = distance(a, b);
      if (d < best) best = d;
    }
  }
  return best;
}

function averageHpRatio(units) {
  return average(units.map((unit) => {
    const maxHp = Number(unit.maxHp) || 1;
    return clamp((Number(unit.hp) || 0) / maxHp, 0, 1);
  }));
}

function currentOrder(own, group) {
  return own?.orders?.[group] || null;
}

function targetSameEnough(previous, next, threshold = 8) {
  if (!previous && !next) return true;
  if (!previous || !next) return false;
  if ((previous.priority || null) !== (next.priority || null)) return false;
  if ((previous.type || null) !== (next.type || null)) return false;
  if ((previous.unitId ?? null) !== (next.unitId ?? null)) return false;
  const prevHasPoint = Number.isFinite(previous.x) && Number.isFinite(previous.z);
  const nextHasPoint = Number.isFinite(next.x) && Number.isFinite(next.z);
  if (prevHasPoint !== nextHasPoint) return false;
  if (prevHasPoint && distance(previous, next) > threshold) return false;
  if (Number.isFinite(previous.radius) && Number.isFinite(next.radius) &&
      Math.abs(previous.radius - next.radius) > 4) return false;
  return true;
}

function orderCommand(own, group, action, target = null, priority = 10, force = false) {
  const existing = currentOrder(own, group);
  if (!force && existing?.action === action && targetSameEnough(existing.target || null, target)) {
    return null;
  }
  return {
    type: "order",
    group,
    action,
    ...(target ? { target } : {}),
    priority
  };
}

function formationCommand(units, group, formation, priority = 2) {
  const members = byType(units, group);
  if (!members.length) return null;
  const matchCount = members.filter((unit) => unit.formation === formation).length;
  if (matchCount / members.length >= 0.75) return null;
  return { type: "formation", group, formation, priority };
}

function targetGroupInfo(enemy, types, ownArchers) {
  const members = byTypes(enemy, types);
  if (!members.length) return null;
  const center = centerOf(members);
  const distanceToArchers = ownArchers.length
    ? nearestDistanceBetween(members, ownArchers)
    : Infinity;
  const totalHp = members.reduce((sum, unit) => sum + Math.max(0, Number(unit.hp) || 0), 0);
  return { members, center, distanceToArchers, totalHp };
}

function chooseArcherTarget(enemy, ownArchers) {
  const candidates = [
    { priority: "cavalry", types: ["lancer", "horsearcher"], base: 1.38 },
    { priority: "archer", types: ["archer", "horsearcher"], base: 1.30 },
    { priority: "spear", types: ["spear"], base: 0.98 },
    { priority: "sword", types: ["sword"], base: 0.88 }
  ];

  let best = null;
  for (const candidate of candidates) {
    const info = targetGroupInfo(enemy, candidate.types, ownArchers);
    if (!info) continue;
    const proximity = Number.isFinite(info.distanceToArchers)
      ? 0.72 * (1 - clamp(info.distanceToArchers / 125, 0, 1))
      : 0;
    const score = candidate.base + proximity;
    if (!best || score > best.score) {
      best = { ...info, priority: candidate.priority, score };
    }
  }
  return best;
}

function chooseLancerTarget(enemy, ownArchers) {
  const enemyCavalry = targetGroupInfo(enemy, ["lancer", "horsearcher"], ownArchers);
  const enemyArchers = targetGroupInfo(enemy, ["archer"], ownArchers);
  const enemyHorseArchers = targetGroupInfo(enemy, ["horsearcher"], ownArchers);
  const enemySwords = targetGroupInfo(enemy, ["sword"], ownArchers);
  const enemySpears = targetGroupInfo(enemy, ["spear"], ownArchers);

  // Intercept cavalry only when it is already threatening the friendly missile line.
  if (enemyCavalry && enemyCavalry.distanceToArchers < 38) return enemyCavalry;
  // Otherwise avoid driving lancers into the strongest spear frontage.
  return enemyArchers || enemyHorseArchers || enemySwords || enemyCavalry || enemySpears;
}

function retreatPoint(archerCenter, threatCenter, side, battlefield) {
  let dx = archerCenter.x - (threatCenter?.x ?? archerCenter.x);
  let dz = archerCenter.z - (threatCenter?.z ?? archerCenter.z);
  let length = Math.hypot(dx, dz);
  if (length < EPSILON) {
    dx = 0;
    dz = side === "player" ? 1 : -1;
    length = 1;
  }
  const halfWidth = (battlefield.width || DEFAULT_BATTLEFIELD.width) / 2;
  const halfDepth = (battlefield.depth || DEFAULT_BATTLEFIELD.depth) / 2;
  const retreatDistance = 22;
  return {
    x: Number(clamp(archerCenter.x + dx / length * retreatDistance, -halfWidth + 5, halfWidth - 5).toFixed(2)),
    z: Number(clamp(archerCenter.z + dz / length * retreatDistance, -halfDepth + 5, halfDepth - 5).toFixed(2))
  };
}

function groupFormationQuality(units, group) {
  const members = byType(units, group);
  if (!members.length) return 1;
  return average(members.map((unit) => Number.isFinite(unit.formationQuality)
    ? unit.formationQuality
    : 1));
}

function groupNeedsRecovery(units, group) {
  const members = byType(units, group);
  return members.length >= 3 && groupFormationQuality(units, group) < 0.24;
}

function boundedTarget(target, battlefield) {
  if (!target) return null;
  const halfWidth = (battlefield.width || DEFAULT_BATTLEFIELD.width) / 2;
  const halfDepth = (battlefield.depth || DEFAULT_BATTLEFIELD.depth) / 2;
  return {
    ...target,
    x: Number(clamp(target.x, -halfWidth + 2, halfWidth - 2).toFixed(2)),
    z: Number(clamp(target.z, -halfDepth + 2, halfDepth - 2).toFixed(2))
  };
}

function getSideName(snapshot, context) {
  return snapshot.controlledSide || context?.side || "player";
}

function decide(snapshot, context = {}) {
  const side = getSideName(snapshot, context);
  const enemySide = side === "player" ? "enemy" : "player";
  const allOwn = livingBySide(snapshot, side);
  const allEnemy = livingBySide(snapshot, enemySide);
  const ownUnits = soldiers(allOwn);
  const enemyUnits = soldiers(allEnemy);
  const own = snapshot.sides?.[side] || {};
  const commands = [];
  const memory = context.memory && typeof context.memory === "object"
    ? { ...context.memory }
    : {};
  const recovering = { ...(memory.recovering || {}) };
  const battlefield = snapshot.battlefieldSize || DEFAULT_BATTLEFIELD;
  const simulationTime = Number(snapshot.simulationTime) || 0;

  if (!ownUnits.length || !enemyUnits.length || snapshot.battlePhase !== "battle") {
    return { commands, memory: { ...memory, recovering } };
  }

  const ownSpears = byType(ownUnits, "spear");
  const ownSwords = byType(ownUnits, "sword");
  const ownArchers = byType(ownUnits, "archer");
  const ownLancers = byType(ownUnits, "lancer");
  const ownHorseArchers = byType(ownUnits, "horsearcher");

  const enemySpears = byType(enemyUnits, "spear");
  const enemySwords = byType(enemyUnits, "sword");
  const enemyArchers = byType(enemyUnits, "archer");
  const enemyLancers = byType(enemyUnits, "lancer");
  const enemyHorseArchers = byType(enemyUnits, "horsearcher");
  const enemyCavalry = [...enemyLancers, ...enemyHorseArchers];

  const ownCenter = centerOf(ownUnits);
  const enemyCenter = centerOf(enemyUnits);
  const archerCenter = centerOf(ownArchers);
  const ownInfantry = [...ownSpears, ...ownSwords];
  const enemyInfantry = [...enemySpears, ...enemySwords];
  const forceRatio = ownUnits.length / Math.max(1, enemyUnits.length);
  const nearestOverall = nearestDistanceBetween(ownUnits, enemyUnits);
  const infantryContact = nearestDistanceBetween(ownInfantry, enemyInfantry);
  const archerThreatDistance = nearestDistanceBetween(ownArchers, enemyUnits);
  const cavalryThreatDistance = nearestDistanceBetween(ownArchers, enemyCavalry);
  const enemyCavalryNearArchers = enemyCavalry.length > 0 && cavalryThreatDistance < 42;
  const enemyAtArcherLine = enemyUnits.length > 0 && archerThreatDistance < 15;

  // Opening deployment: establish each arm's intended formation once.
  for (const group of GROUPS) {
    const formation = FORMATIONS[group];
    const command = formationCommand(ownUnits, group, formation, 2);
    if (command) commands.push(command);
  }

  // Recovery has priority over the group's normal tactical order.
  const recoveryGroups = ["spear", "sword", "archer"];
  for (const group of recoveryGroups) {
    const quality = groupFormationQuality(ownUnits, group);
    const members = byType(ownUnits, group);
    if (!members.length) {
      recovering[group] = false;
      continue;
    }
    if (!recovering[group] && groupNeedsRecovery(ownUnits, group)) {
      const center = centerOf(members);
      const target = boundedTarget(center, battlefield);
      const command = orderCommand(own, group, "regroup", target, 15, true);
      if (command) commands.push(command);
      recovering[group] = true;
    } else if (recovering[group] && quality > 0.68) {
      recovering[group] = false;
    }
  }

  // Spearmen remain the fixed anti-cavalry anchor. They should not chase decoys.
  if (ownSpears.length && !recovering.spear) {
    const command = orderCommand(own, "spear", "hold", null, 12);
    if (command) commands.push(command);
  }

  // Shield infantry hold the second line until contact, then counterattack.
  if (ownSwords.length && !recovering.sword) {
    const currentSwordOrder = currentOrder(own, "sword");
    const urgentArchers = enemyAtArcherLine || (enemyCavalryNearArchers && archerThreatDistance < 27);
    const outnumbered = forceRatio < 0.72;
    let swordAction = "hold";
    if (urgentArchers) {
      swordAction = "charge";
    } else if (currentSwordOrder?.action === "charge") {
      swordAction = infantryContact < 48 && (!outnumbered || infantryContact < 25)
        ? "charge"
        : "hold";
    } else if (infantryContact < 34 && (!outnumbered || infantryContact < 22)) {
      swordAction = "charge";
    }
    const command = orderCommand(own, "sword", swordAction, null, 13);
    if (command) commands.push(command);
  }

  // Archers: switch target only when the threat profile materially changes.
  if (ownArchers.length && !recovering.archer) {
    const ammoUnits = ownArchers.filter((unit) => Number.isFinite(unit.ammo));
    const ammoRemaining = ammoUnits.length
      ? ammoUnits.reduce((sum, unit) => sum + Math.max(0, unit.ammo), 0)
      : ownArchers.length * 40;
    const currentArcherOrder = currentOrder(own, "archer");
    const alreadyRetreating = currentArcherOrder?.action === "move";
    const shouldRetreat = archerThreatDistance < (alreadyRetreating ? 23 : 13);

    if (ammoRemaining <= 1) {
      const command = orderCommand(own, "archer", "ceasefire", null, 14);
      if (command) commands.push(command);
    } else if (shouldRetreat && archerCenter) {
      const nearestThreat = [...enemyUnits].sort((a, b) =>
        distance(a, archerCenter) - distance(b, archerCenter)
      )[0];
      const target = boundedTarget(
        retreatPoint(archerCenter, nearestThreat, side, battlefield),
        battlefield
      );
      const command = orderCommand(own, "archer", "move", target, 18);
      if (command) commands.push(command);
    } else {
      const focus = chooseArcherTarget(enemyUnits, ownArchers);
      const target = focus?.center
        ? boundedTarget({
            x: focus.center.x,
            z: focus.center.z,
            priority: focus.priority,
            radius: 30
          }, battlefield)
        : boundedTarget(enemyCenter, battlefield);
      const command = orderCommand(own, "archer", "volley", target, 16);
      if (command) commands.push(command);
    }
  }

  // Lancers exploit exposed missile troops; intercept enemy cavalry only when it
  // has penetrated close to our archers. They avoid deliberate frontal spear attacks.
  if (ownLancers.length && !recovering.lancer) {
    const focus = chooseLancerTarget(enemyUnits, ownArchers);
    if (focus?.center) {
      const target = boundedTarget({ x: focus.center.x, z: focus.center.z }, battlefield);
      const command = orderCommand(own, "lancer", "flank", target, 11);
      if (command) commands.push(command);
    } else {
      const command = orderCommand(own, "lancer", "hold", null, 11);
      if (command) commands.push(command);
    }
  }

  // Horse archers stay dispersed and mobile. Skirmish naturally keeps distance
  // from nearby enemies and avoids the heavy cavalry's static formation.
  if (ownHorseArchers.length && !recovering.horsearcher) {
    const current = currentOrder(own, "horsearcher");
    const lowAmmo = ownHorseArchers.every((unit) => Number(unit.ammo ?? 40) <= 1);
    const action = lowAmmo ? "ceasefire" : "skirmish";
    const command = orderCommand(own, "horsearcher", action, null, 10);
    if (command) commands.push(command);

    if (current?.action === "regroup" && groupFormationQuality(ownUnits, "horsearcher") > 0.7) {
      recovering.horsearcher = false;
    }
  }

  memory.recovering = recovering;
  memory.lastDecisionAt = simulationTime;
  memory.lastBattleId = snapshot.battleId || memory.lastBattleId || null;
  memory.lastForceRatio = Number(forceRatio.toFixed(3));
  memory.lastNearestDistance = Number.isFinite(nearestOverall)
    ? Number(nearestOverall.toFixed(2))
    : null;
  memory.lastInfantryContact = Number.isFinite(infantryContact)
    ? Number(infantryContact.toFixed(2))
    : null;
  memory.lastEnemyComposition = {
    spear: enemySpears.length,
    sword: enemySwords.length,
    archer: enemyArchers.length,
    lancer: enemyLancers.length,
    horsearcher: enemyHorseArchers.length
  };

  return { commands, memory };
}

return { meta: meta, decide: decide };
};

factories["defensive-v2"] = function (helpers) {
const {
  averageQuality,
  battleMemory,
  byType,
  centroid,
  distance,
  enemyWeakFlank,
  enemies,
  formationIfNeeded,
  living,
  nearest,
  rearPoint,
  splitEven,
  squadOrderIfNeeded,
  squadUnits,
  syncSquads,
  totalAmmo,
  typeCounts
} = helpers.v2Common;

const meta = {
  id: "defensive-v2",
  name: "V2 Defensive Commander",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Layered defense, cavalry denial, protected archers and reserve plugging."
};

function desiredSquads(own) {
  const spear = byType(own, "spear");
  const sword = byType(own, "sword");
  const archer = byType(own, "archer");
  const lancer = byType(own, "lancer");
  const horsearcher = byType(own, "horsearcher");
  const squads = {};
  const [spearLeft, spearCenter, spearRight] = splitEven(spear, 3);
  if (spearCenter?.length) squads["def-spear-center"] = {
    name: "Central Spear Wall",
    units: spearCenter
  };
  if (spearLeft?.length) squads["def-spear-left"] = {
    name: "Left Spear Reserve",
    units: spearLeft
  };
  if (spearRight?.length) squads["def-spear-right"] = {
    name: "Right Spear Reserve",
    units: spearRight
  };
  if (sword.length) squads["def-sword-guard"] = {
    name: "Shield Guard",
    units: sword
  };
  if (archer.length) squads["def-archer-rear"] = {
    name: "Rear Archer Battery",
    units: archer
  };
  if (lancer.length) squads["def-cavalry-response"] = {
    name: "Cavalry Reaction Force",
    units: lancer
  };
  if (horsearcher.length) squads["def-horse-screen"] = {
    name: "Horse Archer Screen",
    units: horsearcher
  };
  return squads;
}

function decide(snapshot, context) {
  const memory = battleMemory(snapshot, context);
  const own = living(snapshot);
  const enemy = enemies(snapshot);
  if (!own.length || !enemy.length) return { commands: [], memory };
  const commands = [];
  if (syncSquads(snapshot, desiredSquads(own), context, commands, "def")) {
    return { commands, memory };
  }

  const ownCounts = typeCounts(own);
  const enemyCounts = typeCounts(enemy);
  const ownArchers = squadUnits(snapshot, "def-archer-rear");
  const archerCenter = centroid(ownArchers);
  const enemyCavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const closeCavalry = enemyCavalry.filter((unit) =>
    distance(unit, archerCenter) < 42
  );
  const enemyCenter = centroid(enemy);
  const cavalryThreat = enemyCavalry.length / Math.max(1, enemy.length);
  const centerQuality = averageQuality(
    squadUnits(snapshot, "def-spear-center")
  );
  const archerQuality = averageQuality(ownArchers);
  const enemyQuality = snapshot.sides?.enemy?.formationQuality ?? 0.5;
  const ownHp = own.reduce((sum, unit) => sum + unit.hp, 0);
  const enemyHp = enemy.reduce((sum, unit) => sum + unit.hp, 0);
  const counterattack = enemyQuality < 0.42 || enemyHp < ownHp * 0.7;
  const weak = enemyWeakFlank(enemy);

  const spearCenter = squadUnits(snapshot, "def-spear-center");
  const spearFormation = cavalryThreat > 0.18 ? "square" : "line";
  const formation = formationIfNeeded(
    snapshot,
    spearCenter,
    spearFormation,
    context,
    "def-spear"
  );
  if (formation) commands.push(formation);

  const centerOrder = squadOrderIfNeeded(
    snapshot,
    "def-spear-center",
    counterattack ? "attackMove" : "holdPosition",
    counterattack
      ? {
          x: weak.x,
          z: weak.z
        }
      : null,
    context,
    "def",
    counterattack ? "counterattack" : "hold"
  );
  if (centerOrder) commands.push(centerOrder);

  const leftReserve = squadUnits(snapshot, "def-spear-left");
  const rightReserve = squadUnits(snapshot, "def-spear-right");
  const leftThreats = enemy.filter((unit) =>
    leftReserve.length && distance(unit, centroid(leftReserve)) < 34
  );
  const rightThreats = enemy.filter((unit) =>
    rightReserve.length && distance(unit, centroid(rightReserve)) < 34
  );
  const breachSide = leftThreats.length > rightThreats.length ? "left" : "right";
  const breachedReserve =
    breachSide === "left" && leftReserve.length
      ? squadUnits(snapshot, "def-spear-left")
      : rightReserve;
  if (breachedReserve.length) {
    const center = centroid(breachedReserve);
    const reserveOrder = squadOrderIfNeeded(
      snapshot,
      breachSide === "left" ? "def-spear-left" : "def-spear-right",
      "defendArea",
      {
        x: center.x,
        z: center.z + (snapshot.controlledSide === "player" ? 5 : -5),
        radius: 13
      },
      context,
      "def",
      `plug-${breachSide}`
    );
    if (reserveOrder) commands.push(reserveOrder);
  }

  const guard = squadUnits(snapshot, "def-sword-guard");
  if (guard.length) {
    const protectedArcher = ownArchers.length
      ? nearest(centroid(guard), ownArchers)
      : null;
    const targetArcher = closeCavalry.length && protectedArcher
      ? protectedArcher
      : null;
    const guardOrder = squadOrderIfNeeded(
      snapshot,
      "def-sword-guard",
      targetArcher
        ? "protect"
        : counterattack
          ? "attackMove"
          : "defendArea",
      targetArcher
        ? { unitId: targetArcher.id }
        : counterattack
          ? { x: weak.x, z: weak.z }
        : {
            ...(ownArchers.length ? archerCenter : centroid(guard)),
            radius: 15
          },
      context,
      "def",
      targetArcher ? "protect-archers" : "hold-center"
    );
    if (guardOrder) commands.push(guardOrder);
  }

  if (ownArchers.length && totalAmmo(ownArchers) > 0) {
    const priority = enemyCounts.archer >= 4
      ? "archer"
      : enemyCavalry.length >= 3
        ? "cavalry"
        : enemyCounts.sword >= 4
          ? "sword"
          : "infantry";
    const archerOrder = squadOrderIfNeeded(
      snapshot,
      "def-archer-rear",
      archerQuality < 0.5 ? "regroup" : "volley",
      archerQuality < 0.5
        ? { x: archerCenter.x, z: archerCenter.z + (snapshot.controlledSide === "player" ? 3 : -3) }
        : {
            x: enemyCenter.x,
            z: enemyCenter.z,
            priority,
            radius: 24
          },
      context,
      "def",
      archerQuality < 0.5 ? "regroup-archers" : `fire-${priority}`
    );
    if (archerOrder) commands.push(archerOrder);
  } else {
    const ceasefire = squadOrderIfNeeded(
      snapshot,
      "def-archer-rear",
      "holdPosition",
      null,
      context,
      "def",
      "out-of-ammo"
    );
    if (ceasefire) commands.push(ceasefire);
  }

  const reaction = squadUnits(snapshot, "def-cavalry-response");
  if (reaction.length) {
    const enemySpears = byType(enemy, "spear");
    const lancerOrder = squadOrderIfNeeded(
      snapshot,
      "def-cavalry-response",
      enemySpears.length > reaction.length * 1.5 && !counterattack
        ? "defendArea"
        : "flank",
      enemySpears.length > reaction.length * 1.5 && !counterattack
        ? {
            x: archerCenter.x,
            z: archerCenter.z + (snapshot.controlledSide === "player" ? 2 : -2),
            radius: 18
          }
        : {
            x: enemyCenter.x + (enemyCenter.x >= 0 ? 20 : -20),
            z: enemyCenter.z
          },
      context,
      "def",
      "counterattack"
    );
    if (lancerOrder) commands.push(lancerOrder);
  }

  const screen = squadUnits(snapshot, "def-horse-screen");
  if (screen.length) {
    const screenOrder = squadOrderIfNeeded(
      snapshot,
      "def-horse-screen",
      totalAmmo(screen, ["horsearcher"]) > 0 ? "volley" : "ceasefire",
      totalAmmo(screen, ["horsearcher"]) > 0
        ? {
            x: enemyCenter.x,
            z: enemyCenter.z,
            priority: enemyCavalry.length ? "horsearcher" : "archer",
            radius: 26
          }
        : null,
      context,
      "def",
      "screen"
    );
    if (screenOrder) commands.push(screenOrder);
  }

  memory.ownArcherHp = ownArchers.reduce((sum, unit) => sum + unit.hp, 0);
  memory.enemyHp = enemy.reduce((sum, unit) => sum + unit.hp, 0);
  memory.cavalryThreat = cavalryThreat;
  return { commands: commands.slice(0, 36), memory };
}

return { meta: meta, decide: decide };
};

factories["aggressive-v2"] = function (helpers) {
const {
  battleMemory,
  byType,
  centroid,
  enemyWeakFlank,
  enemies,
  formationIfNeeded,
  living,
  squadOrderIfNeeded,
  squadUnits,
  syncSquads,
  totalAmmo,
  typeCounts
} = helpers.v2Common;

const meta = {
  id: "aggressive-v2",
  name: "V2 Aggressive Commander",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Multi-axis pressure, weak-flank concentration, cavalry exploitation and stalled-attack regrouping."
};

function desiredSquads(own) {
  const spear = byType(own, "spear");
  const sword = byType(own, "sword");
  const archer = byType(own, "archer");
  const lancer = byType(own, "lancer");
  const horsearcher = byType(own, "horsearcher");
  const mainSpear = spear.slice(0, Math.ceil(spear.length / 2));
  const coverSpear = spear.slice(Math.ceil(spear.length / 2));
  const mainSword = sword.slice(0, Math.ceil(sword.length / 2));
  const flankSword = sword.slice(Math.ceil(sword.length / 2));
  const squads = {};
  if (mainSpear.length || mainSword.length) squads["agg-main-assault"] = {
    name: "Central Assault Group",
    units: [...mainSpear, ...mainSword]
  };
  if (flankSword.length) squads["agg-left-push"] = {
    name: "Shield Push Wing",
    units: flankSword
  };
  if (coverSpear.length) squads["agg-right-cover"] = {
    name: "Spear Cover Wing",
    units: coverSpear
  };
  if (archer.length) squads["agg-archer-support"] = {
    name: "Fire Support",
    units: archer
  };
  if (lancer.length) squads["agg-lancer-break"] = {
    name: "Breakthrough Cavalry",
    units: lancer
  };
  if (horsearcher.length) squads["agg-horse-mobile"] = {
    name: "Mobile Horse Archers",
    units: horsearcher
  };
  return squads;
}

function decide(snapshot, context) {
  const memory = battleMemory(snapshot, context);
  const own = living(snapshot);
  const enemy = enemies(snapshot);
  if (!own.length || !enemy.length) return { commands: [], memory };
  const commands = [];
  if (syncSquads(snapshot, desiredSquads(own), context, commands, "agg")) {
    return { commands, memory };
  }

  const enemyHp = enemy.reduce((sum, unit) => sum + unit.hp, 0);
  let recovering = false;
  if (Number.isFinite(memory.lastEnemyHp)) {
    if (enemyHp >= memory.lastEnemyHp - 0.5) memory.stalledDecisions =
      (memory.stalledDecisions || 0) + 1;
    else memory.stalledDecisions = 0;
  } else {
    memory.stalledDecisions = 0;
  }
  memory.lastEnemyHp = enemyHp;

  const weak = enemyWeakFlank(enemy);
  if ((memory.stalledDecisions || 0) >= 3) {
    recovering = true;
    weak.name = weak.name === "left" ? "right" : "left";
    weak.x = centroid(enemy).x + (weak.name === "left" ? -24 : 24);
    memory.stalledDecisions = 0;
  }
  memory.attackSide = weak.name;

  const enemyCounts = typeCounts(enemy);
  const enemyCenter = centroid(enemy);
  const archers = squadUnits(snapshot, "agg-archer-support");
  const lancers = squadUnits(snapshot, "agg-lancer-break");
  const enemySpears = byType(enemy, "spear");
  const spearCluster = enemySpears.length >= Math.max(4, lancers.length);
  const objective = {
    x: Math.max(-80, Math.min(80, weak.x)),
    z: Math.max(-80, Math.min(80, weak.z))
  };

  const formationTargets = [
    ["agg-main-assault", "wedge"],
    ["agg-left-push", "line"],
    ["agg-right-cover", spearCluster ? "square" : "line"],
    ["agg-archer-support", enemyCounts.archer >= 3 ? "loose" : "line"],
    ["agg-lancer-break", "wedge"],
    ["agg-horse-mobile", "loose"]
  ];
  for (const [squadId, formation] of formationTargets) {
    const command = formationIfNeeded(
      snapshot,
      squadUnits(snapshot, squadId),
      formation,
      context,
      `agg-${squadId}`
    );
    if (command) commands.push(command);
  }

  const mainOrder = squadOrderIfNeeded(
    snapshot,
    "agg-main-assault",
    recovering ? "attackMove" : "advance",
    objective,
    context,
    "agg",
    `main-${weak.name}`
  );
  if (mainOrder) commands.push(mainOrder);

  const pushOrder = squadOrderIfNeeded(
    snapshot,
    "agg-left-push",
    "flank",
    {
      x: objective.x + (weak.name === "left" ? -18 : 18),
      z: objective.z
    },
    context,
    "agg",
    `push-${weak.name}`
  );
  if (pushOrder) commands.push(pushOrder);

  const coverOrder = squadOrderIfNeeded(
    snapshot,
    "agg-right-cover",
    spearCluster ? "holdPosition" : "attackMove",
    spearCluster
      ? null
      : {
          x: enemyCenter.x + (weak.name === "left" ? 16 : -16),
          z: enemyCenter.z
        },
    context,
    "agg",
    "cover"
  );
  if (coverOrder) commands.push(coverOrder);

  if (archers.length && totalAmmo(archers) > 0) {
    const priority = enemyCounts.spear >= 5
      ? "spear"
      : enemyCounts.archer >= 3
        ? "archer"
        : "infantry";
    const archerOrder = squadOrderIfNeeded(
      snapshot,
      "agg-archer-support",
      "volley",
      {
        x: objective.x,
        z: objective.z,
        priority,
        radius: 22
      },
      context,
      "agg",
      `support-${priority}`
    );
    if (archerOrder) commands.push(archerOrder);
  } else {
    const ceasefire = squadOrderIfNeeded(
      snapshot,
      "agg-archer-support",
      "holdPosition",
      null,
      context,
      "agg",
      "no-ammo"
    );
    if (ceasefire) commands.push(ceasefire);
  }

  if (lancers.length) {
    const targetArcher = byType(enemy, "archer").sort((first, second) =>
      Math.abs(first.x - weak.x) - Math.abs(second.x - weak.x)
    )[0];
    const exploitX = targetArcher?.x ?? enemyCenter.x;
    const lancerOrder = squadOrderIfNeeded(
      snapshot,
      "agg-lancer-break",
      "flank",
      spearCluster
        ? {
            x: exploitX + (exploitX < 0 ? -16 : 16),
            z: (targetArcher?.z ?? enemyCenter.z)
          }
        : objective,
      context,
      "agg",
      spearCluster ? "exploit-rear" : "break-front"
    );
    if (lancerOrder) commands.push(lancerOrder);
  }

  const horse = squadUnits(snapshot, "agg-horse-mobile");
  if (horse.length) {
    const horseOrder = squadOrderIfNeeded(
      snapshot,
      "agg-horse-mobile",
      totalAmmo(horse, ["horsearcher"]) > 0 ? "volley" : "flank",
      totalAmmo(horse, ["horsearcher"]) > 0
        ? {
            x: enemyCenter.x + (weak.name === "left" ? 26 : -26),
            z: enemyCenter.z,
            priority: enemyCounts.archer ? "archer" : "sword",
            radius: 24
          }
        : objective,
      context,
      "agg",
      "mobile"
    );
    if (horseOrder) commands.push(horseOrder);
  }

  return { commands: commands.slice(0, 40), memory };
}

return { meta: meta, decide: decide };
};

factories["evasive-v2"] = function (helpers) {
const {
  averageQuality,
  battleMemory,
  byType,
  centroid,
  distance,
  enemyWeakFlank,
  enemies,
  formationIfNeeded,
  living,
  nearest,
  splitEven,
  squadOrderIfNeeded,
  squadUnits,
  syncSquads,
  totalAmmo,
  typeCounts
} = helpers.v2Common;

const meta = {
  id: "evasive-v2",
  name: "V2 Evasive Commander",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Alternating horse-archer harassment, safe archery, cavalry evasion and explicit engagement thresholds."
};

function desiredSquads(own) {
  const horsearcher = byType(own, "horsearcher");
  const lancer = byType(own, "lancer");
  const archer = byType(own, "archer");
  const sword = byType(own, "sword");
  const spear = byType(own, "spear");
  const squads = {};
  const horseGroups = splitEven(horsearcher, Math.min(3, Math.max(1, horsearcher.length)));
  horseGroups.forEach((units, index) => {
    squads[`eva-horse-${index + 1}`] = {
      name: `Harassment Wing ${index + 1}`,
      units
    };
  });
  if (lancer.length) squads["eva-lancer-response"] = {
    name: "Lancer Reaction Force",
    units: lancer
  };
  if (archer.length) squads["eva-archer-support"] = {
    name: "Mobile Archer Support",
    units: archer
  };
  if (sword.length) squads["eva-sword-guard"] = {
    name: "Shield Guard",
    units: sword
  };
  if (spear.length) squads["eva-spear-anchor"] = {
    name: "Spear Anchor",
    units: spear
  };
  return squads;
}

function horseSquadIds(snapshot) {
  return Object.keys(snapshot.agentSquads || {})
    .filter((squadId) => squadId.startsWith("eva-horse-"))
    .sort();
}

function decide(snapshot, context) {
  const memory = battleMemory(snapshot, context);
  const own = living(snapshot);
  const enemy = enemies(snapshot);
  if (!own.length || !enemy.length) return { commands: [], memory };
  const commands = [];
  if (syncSquads(snapshot, desiredSquads(own), context, commands, "eva")) {
    return { commands, memory };
  }

  const enemyCenter = centroid(enemy);
  const ownCenter = centroid(own);
  const enemyCounts = typeCounts(enemy);
  const ownArchers = squadUnits(snapshot, "eva-archer-support");
  const archerCenter = centroid(ownArchers);
  const enemyCavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const closeCavalry = enemyCavalry.filter((unit) =>
    distance(unit, archerCenter) < 36
  );
  const horseIds = horseSquadIds(snapshot);
  const totalHorseAmmo = horseIds.reduce((sum, squadId) =>
    sum + totalAmmo(squadUnits(snapshot, squadId), ["horsearcher"]), 0
  );
  const ownHp = own.reduce((sum, unit) => sum + unit.hp, 0);
  const enemyHp = enemy.reduce((sum, unit) => sum + unit.hp, 0);
  const enemyQuality = snapshot.sides?.enemy?.formationQuality ?? 0.5;
  const enemyLossPotential =
    enemyQuality < 0.52 || ownHp > enemyHp * 1.18;
  const engage = totalHorseAmmo === 0 || enemyLossPotential ||
    enemyCounts.archer <= 2;
  const weak = enemyWeakFlank(enemy);

  memory.harassPhase = (context.decisionNumber - 1) % 6 === 0
    ? ((memory.harassPhase || 0) + 1) % 2
    : (memory.harassPhase || 0);

  horseIds.forEach((squadId, index) => {
    const units = squadUnits(snapshot, squadId);
    if (!units.length) return;
    const ammo = totalAmmo(units, ["horsearcher"]);
    const direction = (index + (memory.harassPhase || 0)) % 2 === 0 ? -1 : 1;
    const formation = formationIfNeeded(
      snapshot,
      units,
      "loose",
      context,
      `eva-${squadId}`
    );
    if (formation) commands.push(formation);
    if (ammo > 0) {
      const target = {
        x: enemyCenter.x + direction * (16 + index * 4),
        z: enemyCenter.z + (snapshot.controlledSide === "player" ? -6 : 6),
        priority: enemyCounts.archer
          ? "archer"
          : enemyCavalry.length
            ? "lancer"
            : "sword",
        radius: 26
      };
      const command = squadOrderIfNeeded(
        snapshot,
        squadId,
        ammo > 0 ? "volley" : "flank",
        ammo > 0
          ? engage
            ? { x: weak.x, z: weak.z }
            : target
          : { x: weak.x, z: weak.z },
        context,
        "eva",
        `harass-${index}`
      );
      if (command) commands.push(command);
    } else {
      const retreat = squadOrderIfNeeded(
        snapshot,
        squadId,
        "move",
        {
          x: Math.max(-75, Math.min(75, ownCenter.x + direction * 28)),
          z: snapshot.controlledSide === "player" ? 30 : -30
        },
        context,
        "eva",
        `reload-position-${index}`
      );
      if (retreat) commands.push(retreat);
    }
  });

  const archers = ownArchers;
  if (archers.length && totalAmmo(archers) > 0) {
    const threat = nearest(centroid(archers), enemyCavalry);
    const archerOrder = squadOrderIfNeeded(
      snapshot,
      "eva-archer-support",
      threat && distance(threat, archerCenter) < 30
        ? "retreat"
        : "volley",
      threat && distance(threat, archerCenter) < 30
        ? {
            x: archerCenter.x + (archerCenter.x >= 0 ? -16 : 16),
            z: snapshot.controlledSide === "player" ? 24 : -24
          }
        : {
            x: enemyCenter.x,
            z: enemyCenter.z,
            priority: enemyCounts.archer ? "archer" : "cavalry",
            radius: 25
          },
      context,
      "eva",
      "archer-support"
    );
    if (archerOrder) commands.push(archerOrder);
  } else {
    const ceasefire = squadOrderIfNeeded(
      snapshot,
      "eva-archer-support",
      "holdPosition",
      null,
      context,
      "eva",
      "archer-empty"
    );
    if (ceasefire) commands.push(ceasefire);
  }

  const guard = squadUnits(snapshot, "eva-sword-guard");
  if (guard.length) {
    const protectedArcher = archers.length
      ? nearest(centroid(guard), archers)
      : null;
    const guardOrder = squadOrderIfNeeded(
      snapshot,
      "eva-sword-guard",
      closeCavalry.length && protectedArcher ? "protect" : "defendArea",
      closeCavalry.length && protectedArcher
        ? { unitId: protectedArcher.id }
        : { x: archerCenter.x, z: archerCenter.z, radius: 17 },
      context,
      "eva",
      "guard-archers"
    );
    if (guardOrder) commands.push(guardOrder);
  }

  const anchor = squadUnits(snapshot, "eva-spear-anchor");
  if (anchor.length) {
    const formation = formationIfNeeded(
      snapshot,
      anchor,
      enemyCavalry.length >= 3 ? "square" : "line",
      context,
      "eva-anchor"
    );
    if (formation) commands.push(formation);
    const anchorOrder = squadOrderIfNeeded(
      snapshot,
      "eva-spear-anchor",
      engage ? "attackMove" : "defendArea",
      engage
        ? { x: weak.x, z: weak.z }
        : { x: ownCenter.x, z: ownCenter.z, radius: 18 },
      context,
      "eva",
      "anchor"
    );
    if (anchorOrder) commands.push(anchorOrder);
  }

  const lancers = squadUnits(snapshot, "eva-lancer-response");
  if (lancers.length) {
    const enemyArchers = byType(enemy, "archer");
    const enemySpears = byType(enemy, "spear");
    const isolatedArcher = enemyArchers.find((archer) =>
      nearest(archer, enemySpears) &&
      distance(archer, nearest(archer, enemySpears)) > 18
    );
    const lancerOrder = squadOrderIfNeeded(
      snapshot,
      "eva-lancer-response",
      engage && isolatedArcher ? "flank" : "defendArea",
      engage && isolatedArcher
        ? { x: isolatedArcher.x, z: isolatedArcher.z }
        : {
            x: ownCenter.x,
            z: ownCenter.z,
            radius: 20
          },
      context,
      "eva",
      engage ? "punish" : "screen"
    );
    if (lancerOrder) commands.push(lancerOrder);
  }

  memory.enemyHp = enemyHp;
  memory.ownArcherHp = archers.reduce((sum, unit) => sum + unit.hp, 0);
  memory.engage = engage;
  memory.horseAmmo = totalHorseAmmo;
  return { commands: commands.slice(0, 40), memory };
}

return { meta: meta, decide: decide };
};

factories["apex-v2"] = function (helpers) {
const {
  battleMemory,
  byType,
  centroid,
  distance,
  enemyWeakFlank,
  enemies,
  formationIfNeeded,
  living,
  nearest,
  splitEven,
  squadOrderIfNeeded,
  squadUnits,
  syncSquads,
  totalAmmo,
  typeCounts
} = helpers.v2Common;

const meta = {
  id: "apex-v2",
  name: "V2 Apex Commander",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Composition-aware combined arms with live squad redistribution and threat-specific formations."
};

function threatMode(enemyCounts, enemyTotal) {
  if (enemyCounts.lancer + enemyCounts.horsearcher > enemyTotal * 0.28) {
    return "anti-cavalry";
  }
  if (enemyCounts.archer > enemyTotal * 0.28) return "anti-ranged";
  if (enemyCounts.spear + enemyCounts.sword > enemyTotal * 0.62) {
    return "anti-infantry";
  }
  return "balanced";
}

function desiredSquads(own, mode) {
  const spear = byType(own, "spear");
  const sword = byType(own, "sword");
  const archer = byType(own, "archer");
  const lancer = byType(own, "lancer");
  const horsearcher = byType(own, "horsearcher");
  const squads = {};
  let wall = spear;
  let cavalryBlock = [];
  if (mode === "anti-cavalry" && spear.length >= 4) {
    const split = splitEven(spear, 4);
    wall = [...(split[0] || []), ...(split[1] || []), ...(split[2] || [])];
    cavalryBlock = split[3] || [];
  }
  if (wall.length) squads["apex-spear-wall"] = {
    name: "Apex Spear Wall",
    units: wall
  };
  if (cavalryBlock.length) squads["apex-cavalry-block"] = {
    name: "Cavalry Block Detachment",
    units: cavalryBlock
  };
  if (sword.length) squads["apex-shield-control"] = {
    name: "Shield Control Group",
    units: sword
  };
  if (archer.length) squads["apex-archer-core"] = {
    name: "Apex Archer Core",
    units: archer
  };
  const lancerGroups = mode === "anti-ranged"
    ? splitEven(lancer, 2)
    : lancer.length ? [lancer] : [];
  lancerGroups.forEach((units, index) => {
    squads[lancerGroups.length === 1 ? "apex-cavalry-wing" : `apex-cavalry-wing-${index + 1}`] = {
      name: lancerGroups.length === 1
        ? "Apex Cavalry Wing"
        : `Apex Cavalry Wing ${index + 1}`,
      units
    };
  });
  if (horsearcher.length) squads["apex-horse-screen"] = {
    name: "Apex Horse Screen",
    units: horsearcher
  };
  return squads;
}

function lancerSquadIds(snapshot) {
  return Object.keys(snapshot.agentSquads || {})
    .filter((squadId) => squadId.startsWith("apex-cavalry-wing"))
    .sort();
}

function decide(snapshot, context) {
  const memory = battleMemory(snapshot, context);
  const own = living(snapshot);
  const enemy = enemies(snapshot);
  if (!own.length || !enemy.length) return { commands: [], memory };
  const enemyCounts = typeCounts(enemy);
  const mode = threatMode(enemyCounts, enemy.length);
  const modeChanged = memory.mode !== mode;
  memory.mode = mode;
  const commands = [];
  if (syncSquads(
    snapshot,
    desiredSquads(own, mode),
    context,
    commands,
    "apex",
    { forceReorg: modeChanged }
  )) {
    return { commands, memory };
  }

  const enemyCenter = centroid(enemy);
  const ownCenter = centroid(own);
  const archers = squadUnits(snapshot, "apex-archer-core");
  const archerCenter = centroid(archers);
  const spears = squadUnits(snapshot, "apex-spear-wall");
  const shields = squadUnits(snapshot, "apex-shield-control");
  const enemyCavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const closeCavalry = enemyCavalry.filter((unit) =>
    distance(unit, archerCenter) < 38
  );
  const weak = enemyWeakFlank(enemy);

  const spearFormation = mode === "anti-cavalry" ? "square" :
    "line";
  for (const [squadId, formation] of [
    ["apex-spear-wall", spearFormation],
    ["apex-cavalry-block", "square"],
    ["apex-shield-control", "line"],
    ["apex-archer-core", mode === "anti-ranged" ? "loose" : "line"],
    ["apex-horse-screen", "loose"]
  ]) {
    const command = formationIfNeeded(
      snapshot,
      squadUnits(snapshot, squadId),
      formation,
      context,
      `apex-${squadId}`
    );
    if (command) commands.push(command);
  }

  const wallOrder = squadOrderIfNeeded(
    snapshot,
    "apex-spear-wall",
    mode === "anti-infantry" ? "advance" : "holdPosition",
    mode === "anti-infantry"
      ? { x: weak.x, z: weak.z }
      : null,
    context,
    "apex",
    `wall-${mode}`
  );
  if (wallOrder) commands.push(wallOrder);

  const block = squadUnits(snapshot, "apex-cavalry-block");
  if (block.length) {
    const blockOrder = squadOrderIfNeeded(
      snapshot,
      "apex-cavalry-block",
      "defendArea",
      { x: archerCenter.x, z: archerCenter.z, radius: 16 },
      context,
      "apex",
      "cavalry-block"
    );
    if (blockOrder) commands.push(blockOrder);
  }

  if (shields.length) {
    const protectedArcher = archers.length
      ? nearest(centroid(shields), archers)
      : null;
    const shieldOrder = squadOrderIfNeeded(
      snapshot,
      "apex-shield-control",
      closeCavalry.length && protectedArcher
        ? "protect"
        : mode === "anti-infantry"
          ? "attackMove"
          : "defendArea",
      closeCavalry.length && protectedArcher
        ? { unitId: protectedArcher.id }
        : mode === "anti-infantry"
          ? { x: weak.x, z: weak.z }
          : { x: ownCenter.x, z: ownCenter.z, radius: 20 },
      context,
      "apex",
      `shield-${mode}`
    );
    if (shieldOrder) commands.push(shieldOrder);
  }

  if (archers.length && totalAmmo(archers) > 0) {
    const priority = mode === "anti-ranged"
      ? "archer"
      : mode === "anti-cavalry"
        ? "cavalry"
        : mode === "anti-infantry"
          ? "infantry"
          : "nearest";
    const archerOrder = squadOrderIfNeeded(
      snapshot,
      "apex-archer-core",
      closeCavalry.length ? "regroup" : "volley",
      closeCavalry.length
        ? { x: archerCenter.x, z: archerCenter.z + (snapshot.controlledSide === "player" ? 6 : -6) }
        : {
            x: enemyCenter.x,
            z: enemyCenter.z,
            priority,
            radius: 26
          },
      context,
      "apex",
      `archer-${priority}`
    );
    if (archerOrder) commands.push(archerOrder);
  } else {
    const ceasefire = squadOrderIfNeeded(
      snapshot,
      "apex-archer-core",
      "holdPosition",
      null,
      context,
      "apex",
      "archer-empty"
    );
    if (ceasefire) commands.push(ceasefire);
  }

  for (const [index, squadId] of lancerSquadIds(snapshot).entries()) {
    const units = squadUnits(snapshot, squadId);
    if (!units.length) continue;
    const wingTarget = {
      x: enemyCenter.x + (index % 2 === 0 ? -24 : 24),
      z: enemyCenter.z + (mode === "anti-ranged" ? (snapshot.controlledSide === "player" ? 8 : -8) : 0)
    };
    const lancerOrder = squadOrderIfNeeded(
      snapshot,
      squadId,
      mode === "anti-cavalry" ? "defendArea" : "flank",
      mode === "anti-cavalry"
        ? { x: ownCenter.x, z: ownCenter.z, radius: 22 }
        : wingTarget,
      context,
      "apex",
      `cavalry-${mode}-${index}`
    );
    if (lancerOrder) commands.push(lancerOrder);
  }

  const horse = squadUnits(snapshot, "apex-horse-screen");
  if (horse.length) {
    const horseOrder = squadOrderIfNeeded(
      snapshot,
      "apex-horse-screen",
      totalAmmo(horse, ["horsearcher"]) > 0 ? "volley" : "flank",
      totalAmmo(horse, ["horsearcher"]) > 0
        ? {
            x: enemyCenter.x,
            z: enemyCenter.z,
            priority: enemyCavalry.length ? "horsearcher" : "archer",
            radius: 26
          }
        : { x: enemyCenter.x, z: enemyCenter.z },
      context,
      "apex",
      "horse-screen"
    );
    if (horseOrder) commands.push(horseOrder);
  }

  memory.enemyComposition = enemyCounts;
  memory.formations = {
    spear: spearFormation,
    archers: mode === "anti-ranged" ? "loose" : "line"
  };
  return { commands: commands.slice(0, 40), memory };
}

return { meta: meta, decide: decide };
};

factories["adaptive-v2"] = function (helpers) {
const {
  battleMemory,
  byType,
  centroid,
  distance,
  enemyWeakFlank,
  enemies,
  formationIfNeeded,
  living,
  nearest,
  splitEven,
  squadOrderIfNeeded,
  squadUnits,
  syncSquads,
  totalAmmo,
  typeCounts
} = helpers.v2Common;

const meta = {
  id: "adaptive-v2",
  name: "V2 Adaptive Commander",
  version: "1.1.0",
  protocolVersion: 2,
  description: "Battlefield-behavior inference, target persistence and plan reassessment."
};

function inferBehavior(snapshot, own, enemy, memory) {
  const enemyCounts = typeCounts(enemy);
  const center = centroid(enemy);
  const ownCenter = centroid(own);
  const last = memory.lastEnemyCenter || center;
  const motion = distance(center, last);
  const dispersion = enemy.length
    ? enemy.reduce((sum, unit) => sum + distance(unit, center), 0) / enemy.length
    : 0;
  const cavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const cavalrySpeed = cavalry.length
    ? cavalry.reduce((sum, unit) => sum + (unit.speed || 0), 0) / cavalry.length
    : 0;
  const charging = cavalry.some((unit) => unit.chargePhase);
  const facingToward = enemy.filter((unit) => {
    const dx = ownCenter.x - unit.x;
    const dz = ownCenter.z - unit.z;
    const magnitude = Math.hypot(dx, dz) || 1;
    return ((unit.facing?.x || 0) * dx + (unit.facing?.z || 0) * dz) / magnitude > 0.45;
  }).length / Math.max(1, enemy.length);
  const formationQuality = snapshot.sides?.enemy?.formationQuality ?? 0.5;

  let mode = "frontal_assault";
  if (charging || (cavalry.length > enemy.length * 0.28 && cavalrySpeed > 1.5)) {
    mode = "cavalry_flank";
  } else if (enemyCounts.horsearcher > enemy.length * 0.18 && motion > 1.2) {
    mode = "mobile_harass";
  } else if (dispersion > 28) {
    mode = "split_attack";
  } else if (enemyCounts.archer > enemy.length * 0.28 && formationQuality > 0.58) {
    mode = "ranged_attrition";
  } else if (
    formationQuality > 0.78 &&
    motion < 0.8 &&
    facingToward > 0.55
  ) {
    mode = "defensive_wall";
  }
  memory.lastBehaviorEvidence = {
    mode,
    enemyCounts,
    motion,
    dispersion,
    cavalryCount: cavalry.length,
    cavalrySpeed,
    charging,
    facingToward,
    formationQuality
  };
  return mode;
}

function desiredSquads(own, mode) {
  const spear = byType(own, "spear");
  const sword = byType(own, "sword");
  const archer = byType(own, "archer");
  const lancer = byType(own, "lancer");
  const horsearcher = byType(own, "horsearcher");
  const squads = {};
  let screen = spear;
  let antiCav = [];
  if (mode === "cavalry_flank" && spear.length >= 4) {
    const groups = splitEven(spear, 4);
    screen = [...(groups[0] || []), ...(groups[1] || []), ...(groups[2] || [])];
    antiCav = groups[3] || [];
  }
  if (screen.length) squads["adap-spear-screen"] = {
    name: "Adaptive Spear Screen",
    units: screen
  };
  if (antiCav.length) squads["adap-anti-cavalry"] = {
    name: "Adaptive Anti-Cavalry Detachment",
    units: antiCav
  };
  if (sword.length) squads["adap-shield-guard"] = {
    name: "Adaptive Shield Guard",
    units: sword
  };
  if (archer.length) squads["adap-archer-core"] = {
    name: "Adaptive Archer Core",
    units: archer
  };
  const lancerGroups = mode === "ranged_attrition"
    ? splitEven(lancer, 2)
    : lancer.length ? [lancer] : [];
  lancerGroups.forEach((units, index) => {
    squads[lancerGroups.length === 1 ? "adap-mobile-reserve" : `adap-mobile-reserve-${index + 1}`] = {
      name: lancerGroups.length === 1
        ? "Adaptive Mobile Reserve"
        : `Adaptive Mobile Reserve ${index + 1}`,
      units
    };
  });
  if (horsearcher.length) squads["adap-horse-screen"] = {
    name: "Adaptive Horse Screen",
    units: horsearcher
  };
  return squads;
}

function reserveSquadIds(snapshot) {
  return Object.keys(snapshot.agentSquads || {})
    .filter((squadId) => squadId.startsWith("adap-mobile-reserve"))
    .sort();
}

function persistentTarget(memory, key, desired, context, {
  holdDecisions = 3,
  refreshDistance = 8
} = {}) {
  if (!desired || typeof desired !== "object") return desired;
  memory.persistentTargets ||= {};
  const previous = memory.persistentTargets[key];
  const hasPosition = Number.isFinite(desired.x) && Number.isFinite(desired.z);
  const moved = previous && hasPosition
    ? distance(previous.target, desired)
    : Infinity;
  const age = previous
    ? Math.max(0, Number(context.decisionNumber || 0) - previous.decision)
    : Infinity;
  const targetChanged =
    !previous ||
    (desired.unitId !== undefined &&
      previous.target.unitId !== desired.unitId) ||
    (desired.priority !== undefined &&
      previous.target.priority !== desired.priority) ||
    (hasPosition && age >= holdDecisions && moved > refreshDistance);
  if (targetChanged) {
    memory.persistentTargets[key] = {
      decision: context.decisionNumber,
      target: { ...desired }
    };
    return { ...desired };
  }
  return { ...previous.target };
}

function decide(snapshot, context) {
  const memory = battleMemory(snapshot, context);
  const own = living(snapshot);
  const enemy = enemies(snapshot);
  if (!own.length || !enemy.length) return { commands: [], memory };
  const reasons = [];
  const reason = (code, values = {}) => reasons.push({ code, values });

  const observed = inferBehavior(snapshot, own, enemy, memory);
  const history = [...(memory.history || []), observed].slice(-6);
  memory.history = history;
  const recent = history.slice(-3);
  const consistent = recent.length >= 3 && recent.every((mode) => mode === recent[0]);
  const previousMode = memory.mode;
  if (consistent && memory.mode !== recent[0]) {
    memory.mode = recent[0];
    memory.modeChangedAt = context.decisionNumber;
  }
  memory.mode ||= observed;
  memory.observedBehavior = observed;
  const behaviorEvidence = memory.lastBehaviorEvidence || {};
  reason("behavior_inferred", {
    observed,
    consecutiveObservations: consistent ? recent.length : 0,
    enemyFormationQuality: behaviorEvidence.formationQuality ?? null,
    enemyMotion: behaviorEvidence.motion ?? null,
    enemyDispersion: behaviorEvidence.dispersion ?? null,
    enemyCavalry: behaviorEvidence.cavalryCount ?? null,
    enemyCavalrySpeed: behaviorEvidence.cavalrySpeed ?? null,
    enemyCavalryCharging: behaviorEvidence.charging ?? null,
    enemyFacingTowardOwnRatio: behaviorEvidence.facingToward ?? null,
    enemyArchers: behaviorEvidence.enemyCounts?.archer ?? null,
    enemyHorseArchers: behaviorEvidence.enemyCounts?.horsearcher ?? null
  });
  if (consistent && previousMode && previousMode !== recent[0]) {
    reason("tactical_state_changed", {
      previousMode,
      nextMode: recent[0]
    });
  }

  const enemyHp = enemy.reduce((sum, unit) => sum + unit.hp, 0);
  const ownHp = own.reduce((sum, unit) => sum + unit.hp, 0);
  if (Number.isFinite(memory.lastEnemyHp)) {
    if (enemyHp >= memory.lastEnemyHp - 0.5) memory.noProgress =
      (memory.noProgress || 0) + 1;
    else memory.noProgress = 0;
  } else {
    memory.noProgress = 0;
  }
  memory.lastEnemyHp = enemyHp;
  if ((memory.noProgress || 0) >= 4) {
    memory.forceEngagement = true;
    memory.noProgress = 0;
    reason("forced_engagement_no_progress", {
      thresholdDecisions: 4,
      enemyHp
    });
  }
  if (enemyHp < (memory.engagementTargetHp || Infinity) * 0.82) {
    memory.forceEngagement = false;
  }
  memory.engagementTargetHp = enemyHp;

  const commands = [];
  memory.lastDecisionTrace = {
    tacticalState: memory.mode,
    observedBehavior: observed,
    reasons: [...reasons],
    values: {
      ownHp,
      enemyHp,
      enemyFormationQuality: snapshot.sides?.enemy?.formationQuality ?? null
    }
  };
  if (syncSquads(
    snapshot,
    desiredSquads(own, memory.mode),
    context,
    commands,
    "adap",
    { forceReorg: Boolean(previousMode && previousMode !== memory.mode) }
  )) {
    return { commands, memory };
  }

  const enemyCenter = centroid(enemy);
  const ownCenter = centroid(own);
  const enemyCounts = typeCounts(enemy);
  const archers = squadUnits(snapshot, "adap-archer-core");
  const archerCenter = centroid(archers);
  const enemyCavalry = [...byType(enemy, "lancer"), ...byType(enemy, "horsearcher")];
  const closeCavalry = enemyCavalry.filter((unit) =>
    distance(unit, archerCenter) < 38
  );
  const mode = memory.forceEngagement ? "forced_engagement" : memory.mode;
  const observedWeak = enemyWeakFlank(enemy);
  const weak = persistentTarget(memory, "engagement-point", observedWeak, context, {
    holdDecisions: 3,
    refreshDistance: 8
  });
  if (weak.x !== observedWeak.x || weak.z !== observedWeak.z) {
    reason("engagement_point_persisted", {
      observed: { x: observedWeak.x, z: observedWeak.z },
      retained: { x: weak.x, z: weak.z }
    });
  }
  if (closeCavalry.length > 0) {
    reason("ranged_units_need_protection", {
      threateningCavalry: closeCavalry.length,
      distanceThreshold: 38
    });
  }
  if (mode === "cavalry_flank") {
    reason("cavalry_attack_opportunity", {
      enemyCavalry: enemyCavalry.length
    });
  }
  reason("target_flank_selected", {
    x: weak.x,
    z: weak.z
  });

  const formationPlan = [
    ["adap-spear-screen", [
      "cavalry_flank",
      "forced_engagement"
    ].includes(mode) ? "square" : mode === "defensive_wall" ? "wedge" : "line"],
    ["adap-anti-cavalry", "square"],
    ["adap-shield-guard", mode === "defensive_wall" ? "wedge" : "line"],
    ["adap-archer-core", [
      "ranged_attrition",
      "mobile_harass"
    ].includes(mode) ? "loose" : "line"],
    ["adap-horse-screen", "loose"]
  ];
  for (const [squadId, formation] of formationPlan) {
    const command = formationIfNeeded(
      snapshot,
      squadUnits(snapshot, squadId),
      formation,
      context,
      `adap-${squadId}`
    );
    if (command) commands.push(command);
  }

  let spearAction = "holdPosition";
  let spearTarget = null;
  if (mode === "defensive_wall" || mode === "forced_engagement") {
    spearAction = "attackMove";
    spearTarget = {
      x: weak.x,
      z: weak.z - (snapshot.controlledSide === "player" ? 8 : -8)
    };
  } else if (mode === "mobile_harass" || mode === "split_attack") {
    spearAction = "defendArea";
    spearTarget = { x: ownCenter.x, z: ownCenter.z, radius: 22 };
  }
  const spearOrder = squadOrderIfNeeded(
    snapshot,
    "adap-spear-screen",
    spearAction,
    spearTarget,
    context,
    "adap",
    `spear-${mode}`
  );
  if (spearOrder) commands.push(spearOrder);

  const antiCav = squadUnits(snapshot, "adap-anti-cavalry");
  if (antiCav.length) {
    const anchor = persistentTarget(
      memory,
      "anti-cavalry-anchor",
      { x: archerCenter.x, z: archerCenter.z, radius: 16 },
      context,
      { holdDecisions: 3, refreshDistance: 8 }
    );
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-anti-cavalry",
      "defendArea",
      anchor,
      context,
      "adap",
      "anti-cavalry"
    );
    if (command) commands.push(command);
  }

  const shields = squadUnits(snapshot, "adap-shield-guard");
  if (shields.length) {
    const protectedArcher = archers.length
      ? nearest(centroid(shields), archers)
      : null;
    const action = closeCavalry.length && protectedArcher
      ? "protect"
      : mode === "defensive_wall" || mode === "forced_engagement"
        ? "attackMove"
        : "defendArea";
    if (action === "protect" && protectedArcher) {
      reason("shield_guard_assigned_to_archer", {
        archerUnitId: protectedArcher.id,
        threateningCavalry: closeCavalry.length
      });
    }
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-shield-guard",
      action,
      action === "protect"
        ? { unitId: protectedArcher.id }
        : action === "attackMove"
          ? { x: weak.x, z: weak.z }
          : { x: ownCenter.x, z: ownCenter.z, radius: 19 },
      context,
      "adap",
      `shield-${mode}`
    );
    if (command) commands.push(command);
  }

  if (archers.length && totalAmmo(archers) > 0) {
    const priority = [
      "cavalry_flank",
      "mobile_harass"
    ].includes(mode)
      ? "cavalry"
      : mode === "ranged_attrition"
        ? "archer"
        : mode === "defensive_wall"
          ? "infantry"
          : enemyCounts.archer
            ? "archer"
            : "sword";
    reason("archer_target_priority_selected", {
      priority,
      mode,
      enemyCavalry: enemyCavalry.length,
      closeCavalry: closeCavalry.length
    });
    if (closeCavalry.length) {
      reason("archer_regroup_due_to_cavalry", {
        threateningCavalry: closeCavalry.length,
        distanceThreshold: 38
      });
    }
    const action = closeCavalry.length ? "regroup" : "volley";
    const desiredTarget = closeCavalry.length
      ? {
          x: archerCenter.x,
          z: archerCenter.z + (snapshot.controlledSide === "player" ? 5 : -5)
        }
      : {
          x: enemyCenter.x,
          z: enemyCenter.z,
          priority,
          radius: 25
        };
    const archerTarget = persistentTarget(
      memory,
      closeCavalry.length ? "archer-regroup" : "archer-fire",
      desiredTarget,
      context,
      {
        holdDecisions: 2,
        refreshDistance: 7
      }
    );
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-archer-core",
      action,
      archerTarget,
      context,
      "adap",
      `arsenal-${priority}`
    );
    if (command) commands.push(command);
  } else {
    reason("archer_ammo_exhausted", {
      archerCount: archers.length,
      remainingAmmo: totalAmmo(archers)
    });
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-archer-core",
      "holdPosition",
      null,
      context,
      "adap",
      "arsenal-empty"
    );
    if (command) commands.push(command);
  }

  const reserveIds = reserveSquadIds(snapshot);
  for (const [index, squadId] of reserveIds.entries()) {
    const units = squadUnits(snapshot, squadId);
    if (!units.length) continue;
    const target = mode === "ranged_attrition" || mode === "forced_engagement"
      ? {
          x: enemyCenter.x + (index % 2 === 0 ? -22 : 22),
          z: enemyCenter.z
        }
      : {
          x: ownCenter.x,
          z: ownCenter.z,
          radius: 20
        };
    if (mode === "ranged_attrition" || mode === "forced_engagement") {
      reason("reserve_flank_selected", {
        squadId,
        target,
        mode
      });
    }
    const command = squadOrderIfNeeded(
      snapshot,
      squadId,
      mode === "ranged_attrition" || mode === "forced_engagement"
        ? "flank"
        : "defendArea",
      target,
      context,
      "adap",
      `reserve-${mode}-${index}`
    );
    if (command) commands.push(command);
  }

  const horse = squadUnits(snapshot, "adap-horse-screen");
  if (horse.length) {
    const ammo = totalAmmo(horse, ["horsearcher"]);
    if (ammo <= 0) {
      reason("horse_archer_ammo_exhausted", {
        horseArcherCount: horse.length
      });
    }
    const action = ammo > 0 ? "volley" : "flank";
    const desiredTarget = ammo > 0
      ? {
          x: enemyCenter.x + (mode === "cavalry_flank" ? 20 : -20),
          z: enemyCenter.z,
          priority: mode === "cavalry_flank" ? "lancer" : "archer",
          radius: 26
        }
      : { x: enemyCenter.x, z: enemyCenter.z };
    const horseTarget = persistentTarget(
      memory,
      ammo > 0 ? "horse-fire" : "horse-charge",
      desiredTarget,
      context,
      {
        holdDecisions: 3,
        refreshDistance: 9
      }
    );
    const command = squadOrderIfNeeded(
      snapshot,
      "adap-horse-screen",
      action,
      horseTarget,
      context,
      "adap",
      "horse-screen"
    );
    if (command) commands.push(command);
  }

  memory.lastEnemyCenter = enemyCenter;
  memory.lastOwnCenter = ownCenter;
  memory.lastArcherHp = archers.reduce((sum, unit) => sum + unit.hp, 0);
  memory.lastDecisionTrace = {
    tacticalState: mode,
    observedBehavior: observed,
    reasons,
    values: {
      ownHp,
      enemyHp,
      enemyFormationQuality: snapshot.sides?.enemy?.formationQuality ?? null,
      closeCavalry: closeCavalry.length,
      targetFlank: weak
    }
  };
  return { commands: commands.slice(0, 40), memory };
}

return { meta: meta, decide: decide };
};

factories["advanced"] = function (helpers) {
const meta = {
  id: "advanced-squad-commander",
  name: "Advanced Squad Commander",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Mixed-unit persistent squads, protection, flanking and adaptive archery."
};

const TYPE_ORDER = ["spear", "sword", "archer", "lancer", "horsearcher"];
const SQUAD_NAMES = {
  "spear-center": "长枪中央防线",
  "sword-guard": "刀盾保护队",
  "archer-rear": "弓兵后方火力队",
  "lancer-flank": "枪骑兵侧翼突击队",
  "horse-archer-mobile": "弓骑兵机动队",
  "lancer-left": "左翼枪骑兵",
  "lancer-right": "右翼枪骑兵"
};

function living(snapshot, side) {
  return (snapshot.units || []).filter((unit) => unit.side === side && !unit.dead);
}

function byType(units, type) {
  return units.filter((unit) => unit.type === type);
}

function centroid(units) {
  if (!units.length) return { x: 0, z: 0 };
  return {
    x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
    z: units.reduce((sum, unit) => sum + unit.z, 0) / units.length
  };
}

function nearestUnit(unit, candidates) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = Math.hypot(candidate.x - unit.x, candidate.z - unit.z);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function commandId(context, label) {
  return `advanced-d${context.decisionNumber}-${label}`;
}

function targetMatches(orderTarget, desired) {
  if (!orderTarget || !desired) return !orderTarget && !desired;
  if (desired.unitId !== undefined) return orderTarget.unitId === desired.unitId;
  const closePosition =
    Math.abs((orderTarget.x ?? 0) - (desired.x ?? 0)) < 4 &&
    Math.abs((orderTarget.z ?? 0) - (desired.z ?? 0)) < 4;
  const samePriority =
    (orderTarget.priority ?? orderTarget.type ?? null) ===
    (desired.priority ?? desired.type ?? null);
  return closePosition && samePriority;
}

function needsOrder(squad, action, target) {
  const units = squad.units || [];
  return units.some((unit) =>
    unit.currentOrder?.action !== action ||
    !targetMatches(unit.currentOrder?.target, target)
  );
}

function squadCommand(snapshot, squadId, action, target, context, suffix = action) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad) return null;
  const units = living(snapshot, snapshot.controlledSide)
    .filter((unit) => squad.unitIds.includes(unit.id));
  if (!units.length || !needsOrder({ units }, action, target)) return null;
  return {
    clientOrderId: commandId(context, `${squadId}-${suffix}`),
    type: "squad_order",
    squadId,
    action,
    ...(target ? { target } : {})
  };
}

function desiredSquads(players, memory) {
  const squads = {};
  const spear = byType(players, "spear");
  const sword = byType(players, "sword");
  const archer = byType(players, "archer");
  const lancer = byType(players, "lancer");
  const horsearcher = byType(players, "horsearcher");
  if (spear.length) squads["spear-center"] = spear;
  if (sword.length) squads["sword-guard"] = sword;
  if (archer.length) squads["archer-rear"] = archer;
  if (lancer.length) {
    if (memory.splitLancers && lancer.length > 0) {
      const middle = Math.ceil(lancer.length / 2);
      squads["lancer-left"] = lancer.slice(0, middle);
      squads["lancer-right"] = lancer.slice(middle);
    } else {
      squads["lancer-flank"] = lancer;
    }
  }
  if (horsearcher.length) squads["horse-archer-mobile"] = horsearcher;
  return squads;
}

function syncSquads(snapshot, desired, context, commands) {
  const existing = snapshot.agentSquads || {};
  for (const squadId of Object.keys(existing)) {
    if (!desired[squadId]) {
      commands.push({
        clientOrderId: commandId(context, `delete-${squadId}`),
        type: "squad_delete",
        squadId
      });
    }
  }
  for (const [squadId, units] of Object.entries(desired)) {
    const unitIds = units.map((unit) => unit.id);
    const squad = existing[squadId];
    if (!squad) {
      commands.push({
        clientOrderId: commandId(context, `create-${squadId}`),
        type: "squad_create",
        squadId,
        name: SQUAD_NAMES[squadId] || squadId,
        unitIds
      });
    } else if (
      squad.unitIds.length !== unitIds.length ||
      squad.unitIds.some((unitId) => !unitIds.includes(unitId))
    ) {
      commands.push({
        clientOrderId: commandId(context, `update-${squadId}`),
        type: "squad_update",
        squadId,
        name: SQUAD_NAMES[squadId] || squad.name,
        unitIds
      });
    }
  }
}

function issueTacticalOrders(snapshot, context, commands, memory) {
  const side = snapshot.controlledSide;
  const own = living(snapshot, side);
  const enemies = living(snapshot, side === "player" ? "enemy" : "player");
  if (!enemies.length) return;
  const enemyCenter = centroid(enemies);
  const enemyArchers = byType(enemies, "archer");
  const enemyCavalry = [...byType(enemies, "lancer"), ...byType(enemies, "horsearcher")];
  const ownArchers = byType(own, "archer");
  const archerCenter = centroid(ownArchers);
  const threatToArchers = ownArchers.length
    ? nearestUnit({ x: archerCenter.x, z: archerCenter.z }, enemyCavalry)
    : null;

  const spear = squadCommand(snapshot, "spear-center", "holdPosition", null, context);
  if (spear) commands.push(spear);

  const swordUnits = snapshot.agentSquads?.["sword-guard"]?.unitIds || [];
  const guard = own.find((unit) => swordUnits.includes(unit.id) && unit.type === "sword");
  const protectedArcher = guard && ownArchers.length
    ? nearestUnit(guard, ownArchers)
    : null;
  const sword = protectedArcher && threatToArchers &&
      Math.hypot(threatToArchers.x - archerCenter.x, threatToArchers.z - archerCenter.z) < 42
    ? squadCommand(
        snapshot,
        "sword-guard",
        "protect",
        { unitId: protectedArcher.id },
        context
      )
    : squadCommand(
        snapshot,
        "sword-guard",
        "defendArea",
        {
          x: archerCenter.x,
          z: archerCenter.z,
          radius: 16
        },
        context
      );
  if (sword) commands.push(sword);

  const archerSquad = snapshot.agentSquads?.["archer-rear"];
  const archerQuality = archerSquad
    ? archerSquad.unitIds
        .map((id) => snapshot.units.find((unit) => unit.id === id))
        .filter(Boolean)
        .reduce((sum, unit) => sum + (unit.formationQuality ?? 1), 0) /
      Math.max(1, archerSquad.unitIds.length)
    : 1;
  const priority = enemyArchers.length
    ? "archer"
    : enemyCavalry.length
      ? (enemyCavalry[0].type === "lancer" ? "lancer" : "horsearcher")
      : "sword";
  const archer = archerQuality < 0.58
    ? squadCommand(
        snapshot,
        "archer-rear",
        "regroup",
        { x: archerCenter.x, z: archerCenter.z },
        context
      )
    : squadCommand(
        snapshot,
        "archer-rear",
        "volley",
        {
          x: enemyCenter.x,
          z: enemyCenter.z,
          priority,
          radius: 24
        },
        context
      );
  if (archer) commands.push(archer);

  const weakSide = enemies.reduce(
    (sum, unit) => {
      if (unit.x < enemyCenter.x) sum.left += 1;
      else sum.right += 1;
      return sum;
    },
    { left: 0, right: 0 }
  );
  const flankX = weakSide.left <= weakSide.right
    ? enemyCenter.x - 24
    : enemyCenter.x + 24;
  for (const squadId of ["lancer-flank", "lancer-left", "lancer-right"]) {
    if (
      (memory.splitLancers && squadId === "lancer-flank") ||
      (!memory.splitLancers && squadId !== "lancer-flank")
    ) continue;
    const lancer = squadCommand(
      snapshot,
      squadId,
      "flank",
      {
        x: Math.max(-80, Math.min(80, flankX)),
        z: Math.max(-80, Math.min(80, enemyCenter.z))
      },
      context
    );
    if (lancer) commands.push(lancer);
  }

  const horseArcher = squadCommand(
    snapshot,
    "horse-archer-mobile",
    "volley",
    {
      x: enemyCenter.x,
      z: enemyCenter.z,
      priority: enemyCavalry.length ? "horsearcher" : "archer",
      radius: 28
    },
    context
  );
  if (horseArcher) commands.push(horseArcher);
}

function decide(snapshot, context) {
  const memory = snapshot.battleId === context.memory?.battleId
    ? { ...context.memory }
    : { battleId: snapshot.battleId };
  const players = living(snapshot, snapshot.controlledSide);
  if (!players.length) return { commands: [], memory };

  if (!memory.splitLancers) {
    const lancers = byType(players, "lancer");
    const enemies = living(snapshot, snapshot.controlledSide === "player" ? "enemy" : "player");
    const archerShare = enemies.length
      ? byType(enemies, "archer").length / enemies.length
      : 0;
    if (
      context.decisionNumber > 2 &&
      lancers.length >= 8 &&
      archerShare >= 0.12
    ) {
      memory.splitLancers = true;
    }
  }

  const desired = desiredSquads(players, memory);
  if (memory.splitLancers) {
    delete desired["lancer-flank"];
    delete desired["lancer-left"];
    delete desired["lancer-right"];
    const existingSplit = ["lancer-left", "lancer-right"]
      .map((squadId) => snapshot.agentSquads?.[squadId])
      .filter(Boolean);
    for (const squadId of ["lancer-left", "lancer-right"]) {
      const existing = snapshot.agentSquads?.[squadId];
      if (!existing) continue;
      desired[squadId] = existing.unitIds
        .map((unitId) => players.find((unit) => unit.id === unitId))
        .filter(Boolean);
      if (desired[squadId].length === 0) delete desired[squadId];
    }
    if (existingSplit.length === 0) {
      const lancers = byType(players, "lancer");
      if (lancers.length > 0) {
        const middle = Math.ceil(lancers.length / 2);
        desired["lancer-left"] = lancers.slice(0, middle);
        if (lancers.length > middle) {
          desired["lancer-right"] = lancers.slice(middle);
        }
      }
    }
  }
  const commands = [];
  syncSquads(snapshot, desired, context, commands);
  issueTacticalOrders(snapshot, context, commands, memory);
  return {
    commands: commands.slice(0, 36),
    memory
  };
}

return { meta: meta, decide: decide };
};

factories["muse-v2-agent"] = function (helpers) {
// Muse V2 Agent 0.3.0 — Snowfield Agent Protocol V2, single file, zero imports.
// Design: cohesive infantry line (spear defendArea + sword charge), archer
// volley priority duels, timed lancer flank charges with disengage/recharge,
// horsearcher volley, and a commander that fights only with local superiority
// and hunts the enemy commander when the exchange allows it.

const meta = {
  id: "muse-v2-agent",
  name: "Muse V2 Agent",
  version: "0.3.0",
  protocolVersion: 2,
  description: "Cohesive line, volley priority, timed cavalry charges, conditional commander engagement."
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

function decide(snapshot, context = {}) {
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
  const oid = label => `m3-${memory.seq}-${counter++}-${label}`;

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
    } else if (nearCav.length >= 3) {
      priority = "cavalry"; area = centroid(nearCav);
    } else if (enemyRush && infGap < 34) {
      priority = "infantry"; area = foeInfC;
    } else if (E.archer.length >= 4 && G.archer.length >= E.archer.length * 0.6) {
      priority = "archer"; area = centroid(E.archer);
    } else if (E.horsearcher.length >= 3 && !contact) {
      priority = "archer"; area = centroid(E.horsearcher);
    } else if (foeCmdr && !foeCmdr.dead && foeCmdr.hp < 90 && dist(c, foeCmdr) < 85) {
      priority = "infantry"; area = { x: foeCmdr.x, z: foeCmdr.z };
    } else {
      priority = "infantry"; area = foeInfC;
    }
    orderGroup(type, "volley", { ...q(area, 8), priority, radius: 20 });
  }
  volleyPlan("archer");
  volleyPlan("horsearcher");

  // --- spear line: advance to a line, then settle and defend it ---
  if (G.spear.length) {
    const spearC = centroid(G.spear);
    const foeMeleeNear = foeInf.filter(u => dist(spearC, u) < 15).length;
    const foeCavNear = [...E.lancer, ...E.horsearcher].filter(u => dist(spearC, u) < 26).length;
    if (foeCmdrDiving) {
      orderGroup("spear", "defendArea", q({x:foeCmdr.x,z:foeCmdr.z},4), "cmdr-dive");
    } else if (endgame && losing && foeCmdr && !foeCmdr.dead) {
      orderGroup("spear", "charge", null, "endgame");
    } else if (enemyRush || foeMeleeNear >= 3 || (contact && foeCavNear >= 2)) {
      // settle where we stand: formation quality rises, spear reach covers front
      orderGroup("spear", "defendArea", q(spearC, 5), "settle");
    } else {
      const swordC0 = centroid(G.sword);
      let lineZ = ownInfC.z + fwd * clamp(infGap * 0.25, 3, 9);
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
    const targetPool = E.archer.length >= 3 ? E.archer
      : E.horsearcher.length >= 2 ? E.horsearcher
      : foeInf;
    const targetC = centroid(targetPool) || foeC;
    const flankSign = (targetC.x >= ownC.x ? 1 : -1);
    const stagePt = bound({ x: ownC.x + flankSign * 24, z: ownC.z + fwd * 4 });

    if (memory.lancerMode === "charge") {
      if (recovering >= Math.ceil(G.lancer.length / 2) && foeMeleeOnUs >= 3) {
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
      const goTime = contact || t > 6 || enemyRush || foeCmdrDiving || dist(lanC, targetC) < 34 ||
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
      const hunt = dFoe < 38 && hp > 110 &&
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

return { meta: meta, decide: decide };
};

factories["muse-v2-agent-v041"] = function (helpers) {
// Muse V2 Agent 0.4.1 — Snowfield Agent Protocol V2, single file, zero imports.
// 0.4.1: define avgSpeed() (was referenced but undefined in 0.4.0; the lancer
// disengage check threw and decide() returned empty commands that decision).
// Iterated for the P0+P1+P2 mechanics: maneuver-phase opening, spear brace
// vs cavalry charges, lancers that refuse braced spear fronts and keep their
// speed under arrow fire (moving targets are hard to hit), volleys aimed at
// slow/stationary targets and shield fronts (guard-break), flank/rear arcs,
// and a commander who fights inside his guard ring and only hunts an
// isolated enemy commander.

const meta = {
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

function decide(snapshot, context = {}) {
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

return { meta: meta, decide: decide };
};

factories["muse-v2-agent-v050"] = function (helpers) {
// Muse V2 Agent 0.5.0 — Snowfield Agent Protocol V2, single file, zero imports.
// Diagnosis-driven design (see REPORT.md): the old versions lost to Gemini
// mainly because horsearchers/archers advanced into the enemy ranged envelope
// chasing archer targets and were shot down by t=20s. 0.5.0 keeps ranged
// units behind the infantry screen until a safe duel exists, shoots slow /
// soft targets through a narrow volley window, retreats dry shooters,
// splits a spear guard for the archers (rejoining the line at contact),
// rushes the infantry line to pin the enemy, sends lancers at the enemy
// horsearchers first, and only commits the commander with local superiority.
// Ablated and rejected: HA flank-move, wounded pullback, loose archers,
// lancer split, sword focus/flank detachment, hold-line, line offset.
const meta = {
  id: "muse-v2-agent",
  name: "Muse V2 Agent",
  version: "0.5.0",
  protocolVersion: 2,
  description: "Screened ranged line, rushing anti-desync infantry, spear archer-guard, lancer anti-horsearcher flank."
};

// Tuning knobs (ablated during development; final values frozen here).
const T = {
  spearGuard: 4,          // spears detached to guard archers (0 = none)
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
  infTempo: 0,            // delay sword charge until this time (s)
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

function decide(snapshot, context = {}) {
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
  const spearGuard = inSet(G.spear, memory.assign.spearGuard);
  const spearMain = notInSet(G.spear, memory.assign.spearGuard);
  const lancerB = inSet(G.lancer, memory.assign.lancerB);
  const lancerA = notInSet(G.lancer, memory.assign.lancerB);
  const swordFlank = inSet(G.sword, memory.assign.swordFlank);
  const swordMain = notInSet(G.sword, memory.assign.swordFlank);

  function order(key, units, action, target, sigExtra = "") {
    if (!units.length) return;
    const sig = action + "|" + sigExtra + "|" + units.map(u => u.id).join(".") + "|" +
      (target ? [Number.isFinite(target.x) ? Math.round(target.x) : "",
        Number.isFinite(target.z) ? Math.round(target.z) : "",
        target.unitId ?? "", target.priority ?? "", target.radius ?? ""].join(",") : "");
    if (memory.issued[key] === sig) return;
    memory.issued[key] = sig;
    commands.push({ clientOrderId: oid(key), type: "unit_order",
      unitIds: units.map(u => u.id), action, ...(target ? { target } : {}) });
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
      order(type, shooters, "retreat", away, "evade");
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
    } else if (contact || t > T.guardJoinT) {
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
    } else if ((contact || foeNear >= 4 || infGap < T.swordChargeGap || t > 16 || (endgame && losing)) && t >= T.infTempo) {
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
      order(key, units, "attackMove", q({ x: ownInfC.x + T.lineOffset, z: ownInfC.z - fwd * 2 }, 5), "stage");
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
      const goTime = contact || t > Math.max(T.lancerGoTime, T.lancerLate ? 14 : 0) || enemyRush || foeCmdrDiving ||
        dist(lanC, targetC) < 35 || (endgame && foeCmdr && !foeCmdr.dead && foeCmdr.hp < 100);
      if (goTime && ready > 0) mode = "charge";
    }
    memory[modeKey] = mode;

    if (mode === "charge") {
      if (foeCmdrDiving || (endgame && foeCmdr && !foeCmdr.dead &&
          (foeCmdr.hp < 100 || losing) && dist(lanC, foeCmdr) < 55)) {
        order(key, units, "flank", q(foeCmdr, 4), "cmdr");
      } else {
        order(key, units, "flank", q(targetC, 7), "flank");
      }
    } else if (mode === "retreat") {
      order(key, units, "retreat", q(stagePt, 6), "retreat");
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
    const danger = preserve ||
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
      if (infGap < 27 && hp > T.cmdrFightHp && (foeCmdrNear > 15 || !foeCmdr || foeCmdr.hp < hp - 40)) mode = "fight";
      else if (infGap >= 27 || hp <= 100) mode = "stage";
    }
    memory.cmdrMode = mode;

    let dest;
    if (mode === "safe") dest = safePt;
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

return { meta: meta, decide: decide };
};

factories["muse-v2-agent-v060"] = function (helpers) {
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
const meta = {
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

function decide(snapshot, context = {}) {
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

return { meta: meta, decide: decide };
};

var catalog = [
  {
    "key": "defensive",
    "file": "defensive.mjs",
    "displayName": "正面阵地型 Defensive"
  },
  {
    "key": "aggressive",
    "file": "aggressive.mjs",
    "displayName": "主动进攻型 Aggressive"
  },
  {
    "key": "evasive",
    "file": "evasive.mjs",
    "displayName": "机动游击型 Evasive"
  },
  {
    "key": "apex",
    "file": "snowfield_apex_commander.mjs",
    "displayName": "Apex Commander"
  },
  {
    "key": "defensive-v2",
    "file": "defensive-v2.mjs",
    "displayName": "V2 Defensive Commander"
  },
  {
    "key": "aggressive-v2",
    "file": "aggressive-v2.mjs",
    "displayName": "V2 Aggressive Commander"
  },
  {
    "key": "evasive-v2",
    "file": "evasive-v2.mjs",
    "displayName": "V2 Evasive Commander"
  },
  {
    "key": "apex-v2",
    "file": "apex-v2.mjs",
    "displayName": "V2 Apex Commander"
  },
  {
    "key": "adaptive-v2",
    "file": "adaptive-v2.mjs",
    "displayName": "V2 Adaptive Commander"
  },
  {
    "key": "advanced",
    "file": "advanced-squad-commander.mjs",
    "displayName": "Advanced Squad Commander"
  },
  {
    "key": "muse-v2-agent",
    "file": "muse-v2-agent.mjs",
    "displayName": "Muse V2 Agent"
  },
  {
    "key": "muse-v2-agent-v041",
    "file": "muse-v2-agent-0.4.1.mjs",
    "displayName": "Muse V2 Agent"
  },
  {
    "key": "muse-v2-agent-v050",
    "file": "muse-v2-agent-0.5.0.mjs",
    "displayName": "Muse V2 Agent"
  },
  {
    "key": "muse-v2-agent-v060",
    "file": "muse-v2-agent-0.6.0.mjs",
    "displayName": "Muse V2 Agent"
  }
];
var list = catalog.map(function (entry) {
  var mod = factories[entry.key](helpers);
  return {
    key: entry.key,
    file: entry.file,
    displayName: entry.displayName,
    meta: mod.meta || {},
    decide: mod.decide,
    custom: false
  };
});
window.SnowfieldStrategies = { list: list, helpers: helpers };
})();
