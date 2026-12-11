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
  splitEven,
  squadOrderIfNeeded,
  squadUnits,
  syncSquads,
  totalAmmo,
  typeCounts
} from "./v2-common.mjs";

export const meta = {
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

export function decide(snapshot, context) {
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
