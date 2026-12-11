import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMANDER_STATS,
  advanceCombatTimers,
  arrowPointAt,
  assignFormationHomes,
  beginArrowShot,
  findArrowCollision,
  resolveEffectiveOrder,
  rollCombatDamage,
  segmentHitsUnit,
  setVersionedOrder
} from "../src/battle-core.js";

function unit({
  id = 1,
  side = "player",
  type = "spear",
  group = "infantry",
  x = 0,
  z = 0,
  slot = 0,
  dead = false,
  hp = 100
} = {}) {
  return {
    id,
    side,
    type,
    group,
    pos: { x, z },
    slot,
    dead,
    hp,
    armor: 0.16,
    shield: 0.24
  };
}

test("M1 commander timers decrement once, remain alive, and reach zero", () => {
  const commander = {
    ...COMMANDER_STATS,
    type: "commander",
    attackTimer: COMMANDER_STATS.attackInterval,
    chargeCooldown: 1,
    dead: false
  };

  assert.equal(advanceCombatTimers(commander, 0.2), true);
  assert.ok(Math.abs(commander.attackTimer - 0.34) < 1e-9);
  assert.equal(advanceCombatTimers(commander, 0.2), true);
  assert.ok(Math.abs(commander.attackTimer - 0.14) < 1e-9);
  assert.equal(advanceCombatTimers(commander, 0.2), true);
  assert.equal(commander.attackTimer, 0);
  assert.ok(Math.abs(commander.chargeCooldown - 0.4) < 1e-9);
});

test("M1 commander retains configured attack values and can damage or be defeated", () => {
  assert.deepEqual(
    {
      hp: COMMANDER_STATS.hp,
      armor: COMMANDER_STATS.armor,
      shield: COMMANDER_STATS.shield,
      meleeRange: COMMANDER_STATS.meleeRange,
      damage: COMMANDER_STATS.damage,
      chargeDamage: COMMANDER_STATS.chargeDamage,
      attackInterval: COMMANDER_STATS.attackInterval
    },
    {
      hp: 210,
      armor: 0.34,
      shield: 0.12,
      meleeRange: 2.2,
      damage: 42,
      chargeDamage: 76,
      attackInterval: 0.54
    }
  );

  const soldier = unit({ hp: 100 });
  const hitSoldier = rollCombatDamage(soldier, COMMANDER_STATS.damage, false, 1, 0.5);
  assert.equal(hitSoldier.blocked, false);
  assert.ok(hitSoldier.damage > 0);

  const commanderDefender = {
    ...unit({ hp: 12 }),
    armor: COMMANDER_STATS.armor,
    shield: COMMANDER_STATS.shield
  };
  const hitCommander = rollCombatDamage(commanderDefender, 42, false, 1, 1);
  assert.equal(hitCommander.defeated, true);
  assert.ok(hitCommander.damage >= 12);
});

test("M1 dead commander timers do not advance", () => {
  const commander = {
    ...COMMANDER_STATS,
    type: "commander",
    attackTimer: 0.4,
    chargeCooldown: 0.8,
    dead: true
  };
  assert.equal(advanceCombatTimers(commander, 0.3), false);
  assert.equal(commander.attackTimer, 0.4);
  assert.equal(commander.chargeCooldown, 0.8);
});

test("M2 infantry and all-army orders override older unit defaults", () => {
  const orders = {};
  const spear = unit({ type: "spear", group: "infantry" });
  const sword = unit({ type: "sword", group: "infantry" });

  setVersionedOrder(orders, "spear", "hold", null, 1);
  setVersionedOrder(orders, "sword", "hold", null, 2);
  assert.equal(resolveEffectiveOrder(orders, spear).action, "hold");
  assert.equal(resolveEffectiveOrder(orders, sword).action, "hold");

  setVersionedOrder(orders, "infantry", "charge", null, 3);
  assert.equal(resolveEffectiveOrder(orders, spear).action, "charge");
  assert.equal(resolveEffectiveOrder(orders, sword).action, "charge");

  setVersionedOrder(orders, "spear", "hold", null, 4);
  assert.equal(resolveEffectiveOrder(orders, spear).action, "hold");
  assert.equal(resolveEffectiveOrder(orders, sword).action, "charge");

  setVersionedOrder(orders, "all", "regroup", { x: 12, z: -8 }, 5);
  assert.equal(resolveEffectiveOrder(orders, spear).action, "regroup");
  assert.equal(resolveEffectiveOrder(orders, sword).action, "regroup");
  assert.deepEqual(resolveEffectiveOrder(orders, spear).target, { x: 12, z: -8 });
});

test("M2 every group level participates in last-command-wins ordering", () => {
  const orders = {};
  const lancer = unit({ type: "lancer", group: "cavalry" });
  const archer = unit({ type: "archer", group: "archer" });

  setVersionedOrder(orders, "all", "follow", null, 10);
  setVersionedOrder(orders, "cavalry", "flank", null, 11);
  setVersionedOrder(orders, "lancer", "hold", null, 12);
  setVersionedOrder(orders, "all", "regroup", null, 13);
  assert.equal(resolveEffectiveOrder(orders, lancer).action, "regroup");
  assert.equal(resolveEffectiveOrder(orders, archer).action, "regroup");

  setVersionedOrder(orders, "cavalry", "skirmish", null, 14);
  assert.equal(resolveEffectiveOrder(orders, lancer).action, "skirmish");
  assert.equal(resolveEffectiveOrder(orders, archer).action, "regroup");
});

test("M3 mixed units occupy one complete non-overlapping formation", () => {
  const mixed = [];
  for (let index = 0; index < 12; index += 1) {
    mixed.push(unit({ id: index + 1, type: "spear", group: "infantry", x: -8 + index, z: 20, slot: index }));
  }
  for (let index = 0; index < 9; index += 1) {
    mixed.push(unit({ id: 20 + index, type: "sword", group: "infantry", x: 6 + index, z: 21, slot: index }));
  }
  for (let index = 0; index < 5; index += 1) {
    mixed.push(unit({ id: 40 + index, type: "archer", group: "archer", x: index, z: 27, slot: index }));
  }

  for (const formation of ["line", "wedge", "square", "loose"]) {
    const homes = assignFormationHomes(mixed, formation, 1);
    assert.equal(homes.length, mixed.length);
    const coordinates = new Set();
    for (let first = 0; first < homes.length; first += 1) {
      const key = `${homes[first].x.toFixed(3)}:${homes[first].z.toFixed(3)}`;
      assert.equal(coordinates.has(key), false, `${formation} duplicates ${key}`);
      coordinates.add(key);
      for (let second = first + 1; second < homes.length; second += 1) {
        const separation = Math.hypot(
          homes[first].x - homes[second].x,
          homes[first].z - homes[second].z
        );
        assert.ok(separation > 1, `${formation} has overlapping homes at ${separation}`);
      }
    }
    assert.ok(homes.some((home) => home.unit.type === "spear"));
    assert.ok(homes.some((home) => home.unit.type === "sword"));
  }
});

test("M3 formation direction mirrors correctly for the enemy", () => {
  const units = Array.from({ length: 8 }, (_, index) =>
    unit({ id: index + 1, x: index, z: 10, slot: index })
  );
  const playerHomes = assignFormationHomes(units, "wedge", 1);
  const enemyHomes = assignFormationHomes(units, "wedge", -1);
  const centerZ = units.reduce((sum, item) => sum + item.pos.z, 0) / units.length;
  const playerBackZ = Math.max(...playerHomes.map((home) => home.z));
  const enemyBackZ = Math.min(...enemyHomes.map((home) => home.z));

  assert.ok(playerBackZ > centerZ);
  assert.ok(enemyBackZ < centerZ);
  assert.equal(playerHomes.length, 8);
  assert.equal(enemyHomes.length, 8);
});

test("M4 static target and a target in the flight path are hit", () => {
  const start = { x: 0, y: 1, z: 0 };
  const end = { x: 10, y: 0.8, z: 0 };
  const target = unit({ id: 1, side: "enemy", x: 6, z: 0 });
  const hit = findArrowCollision(start, end, [target], "player");
  assert.equal(hit.unit, target);
  assert.ok(hit.t > 0 && hit.t < 1);
});

test("M4 a moving target can leave the precomputed trajectory and dodge", () => {
  const start = { x: 0, y: 1, z: 0 };
  const oldTargetPoint = { x: 10, y: 0.8, z: 0 };
  const movedTarget = unit({ id: 1, side: "enemy", x: 10, z: 4 });
  const hit = findArrowCollision(start, oldTargetPoint, [movedTarget], "player");
  assert.equal(hit, null);
});

test("M4 arrow can hit another enemy but never a friendly unit", () => {
  const start = { x: 0, y: 1, z: 0 };
  const end = { x: 12, y: 0.8, z: 0 };
  const ally = unit({ id: 1, side: "player", x: 4, z: 0 });
  const enemy = unit({ id: 2, side: "enemy", x: 8, z: 0 });
  const hit = findArrowCollision(start, end, [ally, enemy], "player");
  assert.equal(hit.unit, enemy);
  assert.equal(findArrowCollision(start, end, [ally], "player"), null);
});

test("M4 continuous segment detects low-frame-rate tunnelling without widening hitboxes", () => {
  const target = unit({ id: 1, side: "enemy", x: 10, z: 0 });
  const start = { x: 0, y: 1, z: 0 };
  const end = { x: 22, y: 0.8, z: 0 };
  assert.equal(findArrowCollision(start, end, [target], "player").unit, target);

  const inside = unit({ id: 2, side: "enemy", x: 10, z: 0.39 });
  const outside = unit({ id: 3, side: "enemy", x: 10, z: 0.41 });
  assert.notEqual(segmentHitsUnit(start, end, inside, 0.4), null);
  assert.equal(segmentHitsUnit(start, end, outside, 0.4), null);
});

test("M4 parabolic arrow sampling remains finite and ammunition stops at zero", () => {
  const start = { x: 0, y: 1, z: 0 };
  const end = { x: 30, y: 0.8, z: 0 };
  const apex = arrowPointAt(start, end, 3, 0.5);
  assert.ok(apex.y > 3.8 && apex.y < 4.1);

  const archer = { ammo: 2, attackTimer: 0, dead: false };
  assert.equal(beginArrowShot(archer, 2, 0.5), true);
  assert.equal(archer.ammo, 1);
  assert.equal(beginArrowShot(archer, 2, 0.5), true);
  assert.equal(archer.ammo, 0);
  assert.equal(beginArrowShot(archer, 2, 0.5), false);
  assert.equal(archer.ammo, 0);
});
