import test from "node:test";
import assert from "node:assert/strict";
import {
  SpatialHash,
  advanceChargeState,
  canShootAtAngle,
  calculateFormationQuality,
  completeChargeImpact,
  computeCollisionCorrections,
  createPreparedAttack,
  evaluateChargeImpact,
  formationHomesAtCenter,
  initializeChargeState,
  planCpuTactics,
  resolvePreparedAttack,
  selectPriorityTarget,
  shotAngleDot,
  shotDispersion,
  volleyShotDue,
  weaponReach
} from "../src/tactics-core.js";

function unit(id, type, side = "player", x = 0, z = 0, extra = {}) {
  const stats = {
    spear: { hp: 95, damage: 13, armor: 0.16, shield: 0.24, speed: 3.15 },
    sword: { hp: 178, damage: 24, armor: 0.46, shield: 0.19, speed: 3 },
    archer: { hp: 68, damage: 9, armor: 0.08, shield: 0.05, speed: 3.35 },
    lancer: {
      hp: 132,
      damage: 18,
      chargeDamage: 48,
      armor: 0.25,
      shield: 0.13,
      speed: 6.65
    },
    horsearcher: { hp: 106, damage: 12, armor: 0.18, shield: 0.09, speed: 6.25 }
  }[type];
  return {
    id,
    side,
    type,
    group: ["lancer", "horsearcher"].includes(type)
      ? "cavalry"
      : type === "archer"
        ? "archer"
        : "infantry",
    pos: { x, z },
    facing: { x: 0, z: side === "player" ? -1 : 1 },
    ...stats,
    dead: false,
    slot: id,
    speedCurrent: 0,
    attackTimer: 0,
    formationTarget: { x, z },
    ...extra
  };
}

test("M1 spatial hash returns the same local neighbors as a brute-force scan", () => {
  const units = Array.from({ length: 200 }, (_, index) =>
    unit(index + 1, "spear", index % 2 ? "player" : "enemy", index % 20, Math.floor(index / 20))
  );
  const hash = new SpatialHash(2.4).rebuild(units);
  for (const probe of [units[0], units[73], units[199]]) {
    const radius = 3.2;
    const expected = units
      .filter((candidate) =>
        Math.hypot(candidate.pos.x - probe.pos.x, candidate.pos.z - probe.pos.z) <= radius
      )
      .map((candidate) => candidate.id)
      .sort((a, b) => a - b);
    const actual = hash.queryCircle(probe.pos.x, probe.pos.z, radius)
      .map((candidate) => candidate.id)
      .sort((a, b) => a - b);
    assert.deepEqual(actual, expected);
  }
});

test("M1 spatial hash nearest query matches brute-force nearest enemy", () => {
  const units = Array.from({ length: 250 }, (_, index) =>
    unit(
      index + 1,
      "spear",
      index % 2 ? "player" : "enemy",
      (index % 25) * 3.1 - 35,
      Math.floor(index / 25) * 3.1 - 15
    )
  );
  const hash = new SpatialHash(2.4).rebuild(units);
  const probe = units[0];
  const expected = units
    .filter((candidate) => candidate.side !== probe.side)
    .map((candidate) => ({
      candidate,
      distance: Math.hypot(
        candidate.pos.x - probe.pos.x,
        candidate.pos.z - probe.pos.z
      )
    }))
    .sort((first, second) => first.distance - second.distance)[0];
  const actual = hash.nearest(
    probe.pos.x,
    probe.pos.z,
    120,
    (candidate) => candidate.side !== probe.side
  );
  assert.equal(actual.unit, expected.candidate);
  assert.ok(Math.abs(actual.distance - expected.distance) < 1e-9);
});

test("M1 collision corrections prevent stacked units and expose enemy contact", () => {
  const units = [
    unit(1, "sword", "player", 10, 10),
    unit(2, "sword", "player", 10, 10),
    unit(3, "spear", "enemy", 10, 10.2)
  ];
  const first = computeCollisionCorrections(units);
  assert.ok(first.metrics.friendContacts > 0);
  assert.ok(first.metrics.enemyContacts > 0);
  for (const item of units) {
    const correction = first.corrections.get(item.id);
    assert.ok(correction && Math.hypot(correction.dx, correction.dz) > 0);
  }
  for (const item of units) {
    const correction = first.corrections.get(item.id);
    item.pos.x += correction.dx;
    item.pos.z += correction.dz;
  }
  assert.ok(
    Math.hypot(units[0].pos.x - units[1].pos.x, units[0].pos.z - units[1].pos.z) > 0
  );
});

test("M1 formation movement uses individual slots and can regroup after disorder", () => {
  const units = Array.from({ length: 36 }, (_, index) =>
    unit(
      index + 1,
      index < 18 ? "spear" : "sword",
      "player",
      -3 + (index % 6) * 1.1,
      4 + Math.floor(index / 6) * 0.8,
      { formationOffset: { x: 0, z: 0 } }
    )
  );
  const homes = formationHomesAtCenter(units, { x: 20, z: 15 }, "wedge", 1);
  assert.equal(homes.length, 36);
  assert.equal(new Set(homes.map((home) => `${home.x}:${home.z}`)).size, 36);
  for (const home of homes) {
    home.unit.formationTarget.x = home.x;
    home.unit.formationTarget.z = home.z;
  }
  assert.ok(calculateFormationQuality(units) < 0.7);
  for (const home of homes) {
    home.unit.pos.x = home.x;
    home.unit.pos.z = home.z;
  }
  assert.ok(calculateFormationQuality(units) > 0.95);
});

test("M1 all four formations stay separated while moving as one group", () => {
  const types = ["spear", "sword", "archer", "lancer", "horsearcher"];
  for (const formation of ["line", "square", "wedge", "loose"]) {
    const units = Array.from({ length: 60 }, (_, index) =>
      unit(index + 1, types[index % types.length], "player", 0, 0)
    );
    const homes = formationHomesAtCenter(units, { x: 0, z: 20 }, formation, 1);
    const positions = new Set(homes.map((home) => `${home.x}:${home.z}`));
    assert.equal(positions.size, units.length);
    for (let first = 0; first < homes.length; first += 1) {
      for (let second = first + 1; second < homes.length; second += 1) {
        const gap = Math.hypot(
          homes[first].x - homes[second].x,
          homes[first].z - homes[second].z
        );
        assert.ok(gap > 1, `${formation} overlap ${gap}`);
      }
    }
  }
});

test("M2 weapon reach, preparation, close penalty, and formation disorder are distinct", () => {
  const spear = unit(1, "spear", "player", 0, 0);
  const sword = unit(2, "sword", "enemy", 3, 0);
  const closeTarget = unit(3, "sword", "enemy", 1.2, 0);
  assert.equal(weaponReach(spear), 4.8);
  assert.equal(weaponReach(sword), 1.45);
  assert.notEqual(createPreparedAttack(spear, sword, 3), null);
  assert.equal(createPreparedAttack(sword, spear, 3.5), null);

  const longSpear = createPreparedAttack(spear, sword, 4.2, { formationQuality: 1 });
  const closeSpear = createPreparedAttack(spear, closeTarget, 1.2, { formationQuality: 1 });
  const disorderedSpear = createPreparedAttack(spear, sword, 4.2, { formationQuality: 0.3 });
  assert.ok(longSpear.remaining > WEAPON_PREPARE_FLOOR);
  assert.ok(closeSpear.damage < longSpear.damage);
  assert.ok(disorderedSpear.damage < longSpear.damage);

  const pending = createPreparedAttack(sword, spear, 1.2);
  assert.equal(resolvePreparedAttack(pending, sword, spear, 2.4, 0).reason, "out_of_reach");
});

const WEAPON_PREPARE_FLOOR = 0.2;

test("M2 lancer uses lance reach while charging and sword reach after impact", () => {
  const lancer = unit(1, "lancer", "player", 0, 0);
  initializeChargeState(lancer);
  assert.equal(weaponReach(lancer), 1.45);
  lancer.chargePhase = "charging";
  assert.equal(weaponReach(lancer), 4.3);
  lancer.chargePhase = "recovering";
  assert.equal(weaponReach(lancer), 1.45);
});

test("M3 charge state follows preparation, acceleration, impact, and recovery", () => {
  const lancer = unit(1, "lancer", "player", 0, 0);
  initializeChargeState(lancer);
  assert.equal(
    advanceChargeState(lancer, {
      orderAction: "charge",
      targetAlive: true,
      distanceToTarget: 30,
      speed: 1
    }, 1 / 30),
    "accelerating"
  );
  lancer.speedCurrent = 5.2;
  advanceChargeState(lancer, {
    orderAction: "charge",
    targetAlive: true,
    distanceToTarget: 15,
    speed: 5.2
  }, 1);
  assert.equal(lancer.chargePhase, "charging");
  lancer.speedCurrent = 5.2;
  assert.equal(advanceChargeState(lancer, {
    orderAction: "charge",
    targetAlive: true,
    distanceToTarget: 1.2,
    speed: 5.2
  }, 1 / 30), "impact");
  completeChargeImpact(lancer);
  assert.equal(lancer.chargeImpacts, 1);
  assert.equal(lancer.chargePhase, "recovering");
  assert.equal(lancer.chargeCooldown, 5.5);
});

test("M3 charge impact rewards open bowmen but punishes frontal organized spears", () => {
  const lancer = unit(1, "lancer", "player", 0, 0, {
    speedCurrent: 5.4,
    chargeDistance: 16,
    chargeImpacts: 0
  });
  const archer = unit(2, "archer", "enemy", 0, 3, { hp: 68 });
  const spear = unit(3, "spear", "enemy", 0, 3, { hp: 95 });
  const openArcher = evaluateChargeImpact(lancer, archer, {
    targetFormationQuality: 0.2,
    targetFrontal: true,
    randomValue: 0.5
  });
  const spearWall = evaluateChargeImpact(lancer, spear, {
    targetFormationQuality: 1,
    targetFrontal: true,
    randomValue: 0.5
  });
  assert.ok(openArcher.damage > spearWall.damage * 3);
  assert.ok(spearWall.counterDamage > 0);
  assert.equal(spearWall.blocked, true);

  lancer.chargeImpacts = 1;
  assert.equal(evaluateChargeImpact(lancer, archer).allowed, false);
});

test("M4 volley timing, target priority, and moving shot dispersion are deterministic", () => {
  const shooter = unit(1, "archer", "player", 0, 0, { slot: 12 });
  const enemyArcher = unit(2, "archer", "enemy", 0, 50);
  const enemyLancer = unit(3, "lancer", "enemy", 0, 20);
  const enemySword = unit(4, "sword", "enemy", 0, 10);
  const target = selectPriorityTarget(
    shooter,
    [enemySword, enemyLancer, enemyArcher],
    "archer",
    100
  );
  assert.equal(target, enemyArcher);

  const order = { action: "volley", issuedAt: 10 };
  assert.equal(volleyShotDue(shooter, order, 10.2), false);
  assert.equal(volleyShotDue(shooter, order, 10.5), true);

  const stationary = unit(5, "archer", "player", 0, 0, { speedCurrent: 0 });
  const moving = unit(6, "horsearcher", "player", 0, 0, { speedCurrent: 5 });
  const stationarySpread = shotDispersion(stationary, 70, 0.1, 0.9);
  const movingSpread = shotDispersion(moving, 70, 0.1, 0.9);
  assert.ok(Math.abs(movingSpread.x) > Math.abs(stationarySpread.x));

  const angledTarget = unit(7, "spear", "enemy", 0, -30);
  assert.ok(shotAngleDot(shooter, angledTarget) > 0.9);
  assert.equal(canShootAtAngle(shooter, angledTarget), true);
  shooter.facing = { x: 0, z: 1 };
  assert.equal(canShootAtAngle(shooter, angledTarget), false);
});

test("M5 CPU produces the same public order and formation command shapes", () => {
  const units = [
    ...Array.from({ length: 20 }, (_, index) => unit(index + 1, "spear", "enemy", -8, 15 + index * 0.1)),
    ...Array.from({ length: 15 }, (_, index) => unit(100 + index, "archer", "enemy", 0, 25 + index * 0.1)),
    ...Array.from({ length: 12 }, (_, index) => unit(200 + index, "sword", "player", 0, -12 + index * 0.1)),
    ...Array.from({ length: 8 }, (_, index) => unit(300 + index, "archer", "player", 0, -20 + index * 0.1)),
    ...Array.from({ length: 6 }, (_, index) => unit(400 + index, "lancer", "player", 12, -8 + index * 0.1))
  ];
  const plan = planCpuTactics({
    units,
    side: "player",
    elapsed: 12,
    formationQuality: 0.8
  });
  assert.ok(plan.commands.length >= 3);
  assert.ok(plan.commands.every((command) =>
    command.type === "order" || command.type === "formation"
  ));
  assert.ok(plan.commands.some((command) =>
    command.group === "archer" && command.action === "volley"
  ));
  assert.ok(plan.commands.some((command) =>
    command.group === "cavalry" && command.action === "flank"
  ));
  assert.ok(plan.assessment.enemy.countByType.archer === 15);
});
