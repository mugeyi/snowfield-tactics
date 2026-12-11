import {
  command,
  enemyUnits,
  weakestEnemyGroup
} from "../strategies/common.js";

export const meta = {
  id: "example-counter-bot",
  name: "示例反制 Agent",
  version: "0.1.0",
  description: "示例：枪兵压制骑兵，己方骑兵攻击远程单位。"
};

export function decide(snapshot) {
  const own = snapshot.sides[snapshot.controlledSide];
  const enemy = enemyUnits(snapshot);
  const weak = weakestEnemyGroup(snapshot);
  const commands = [];

  if ((own.countByType.spear || 0) > 0) {
    commands.push(command({ type: "order", group: "spear", action: "hold" }, 8));
  }
  if ((own.countByType.archer || 0) > 0 && enemy.length > 0) {
    commands.push(command({
      type: "order",
      group: "archer",
      action: "volley",
      target: {
        x: weak?.center.x || 0,
        z: weak?.center.z || 0,
        priority: "archer",
        radius: 18
      }
    }, 5));
  }
  if ((own.countByType.lancer || 0) > 0 && weak) {
    commands.push(command({
      type: "order",
      group: "lancer",
      action: "flank",
      target: { x: weak.center.x, z: weak.center.z }
    }, 6));
  }
  return { commands };
}
