import {
  command,
  centerOf,
  enemyUnits,
  weakestEnemyGroup
} from "./common.js";

export const meta = {
  id: "aggressive",
  name: "主动进攻型",
  version: "1.0.0",
  description: "步兵压上，弓兵集火，骑兵寻找最弱一翼。"
};

export function decide(snapshot) {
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
