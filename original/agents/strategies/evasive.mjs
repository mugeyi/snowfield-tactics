import {
  command,
  centerOf,
  enemyUnits,
  weakestEnemyGroup
} from "./common.js";

export const meta = {
  id: "evasive",
  name: "机动游击型",
  version: "1.0.0",
  description: "弓骑保持距离，骑兵包抄，优势不明时重整与避战。"
};

export function decide(snapshot) {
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
