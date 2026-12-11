import {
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
} from "./v2-common.mjs";

export const meta = {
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

export function decide(snapshot, context) {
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
