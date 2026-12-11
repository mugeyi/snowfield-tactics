import {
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
} from "./v2-common.mjs";

export const meta = {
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

export function decide(snapshot, context) {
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
