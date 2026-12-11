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

export const meta = {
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

export function decide(snapshot, context = {}) {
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
