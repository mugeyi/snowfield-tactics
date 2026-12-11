import {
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
} from "./v2-common.mjs";

export const meta = {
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

export function decide(snapshot, context) {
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
