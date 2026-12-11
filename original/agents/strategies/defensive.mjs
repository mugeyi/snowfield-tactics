import {
  command,
  enemyUnits,
  centerOf,
  weakestEnemyGroup
} from "./common.js";

export const meta = {
  id: "defensive",
  name: "正面阵地型",
  version: "1.0.0",
  description: "枪阵守正面，刀盾护中军，弓兵后置齐射，骑兵保护侧翼。"
};

export function decide(snapshot) {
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
