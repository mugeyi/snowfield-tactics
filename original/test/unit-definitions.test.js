import test from "node:test";
import assert from "node:assert/strict";
import { TYPE_ORDER, UNIT_TYPES } from "../src/unit-definitions.js";

test("V0.1.1 unit economy and base attributes remain unchanged", () => {
  assert.deepEqual(TYPE_ORDER, ["spear", "sword", "archer", "lancer", "horsearcher"]);
  assert.deepEqual(
    Object.fromEntries(TYPE_ORDER.map((type) => [type, {
      price: UNIT_TYPES[type].price,
      hp: UNIT_TYPES[type].hp,
      damage: UNIT_TYPES[type].damage,
      speed: UNIT_TYPES[type].speed,
      armor: UNIT_TYPES[type].armor,
      shield: UNIT_TYPES[type].shield,
      range: UNIT_TYPES[type].meleeRange,
      rangedRange: UNIT_TYPES[type].rangedRange ?? null
    }])),
    {
      spear: { price: 50, hp: 95, damage: 13, speed: 3.15, armor: 0.16, shield: 0.24, range: 4.8, rangedRange: null },
      sword: { price: 72, hp: 178, damage: 24, speed: 3, armor: 0.46, shield: 0.19, range: 1.45, rangedRange: null },
      archer: { price: 56, hp: 68, damage: 9, speed: 3.35, armor: 0.08, shield: 0.05, range: 1.35, rangedRange: 100 },
      lancer: { price: 116, hp: 132, damage: 18, speed: 6.65, armor: 0.25, shield: 0.13, range: 4.3, rangedRange: null },
      horsearcher: { price: 138, hp: 106, damage: 12, speed: 6.25, armor: 0.18, shield: 0.09, range: 1.5, rangedRange: 72 }
    }
  );
  assert.equal(UNIT_TYPES.lancer.chargeDamage, 48);
  assert.equal(UNIT_TYPES.archer.ammo, 40);
  assert.equal(UNIT_TYPES.horsearcher.ammo, 40);
});
