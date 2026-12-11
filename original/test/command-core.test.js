import test from "node:test";
import assert from "node:assert/strict";
import {
  CAMERA_MODES,
  applySelection,
  cameraModeAfterSelectionChange,
  cameraPose,
  cleanupFormations,
  cleanupSelection,
  createUnitOrder,
  nearestProjectedUnit,
  panCameraFocus,
  pointInRect,
  resolveUnitOrder,
  saveFormation,
  screenRect,
  selectProjectedUnits,
  selectionSummary
} from "../src/command-core.js";

function unit(id, type = "spear", overrides = {}) {
  return {
    id,
    side: "player",
    type,
    dead: false,
    pos: { x: id, z: id * 0.5 },
    ...overrides
  };
}

test("screen selection normalizes drag direction and selects projected units", () => {
  const rectangle = screenRect({ x: 180, y: 120 }, { x: 40, y: 30 });
  assert.deepEqual(rectangle, {
    left: 40,
    right: 180,
    top: 30,
    bottom: 120,
    width: 140,
    height: 90
  });
  assert.equal(pointInRect({ x: 100, y: 80 }, rectangle), true);
  assert.equal(pointInRect({ x: 20, y: 80 }, rectangle), false);

  const projected = [
    { id: 1, x: 50, y: 40, visible: true, dead: false },
    { id: 2, x: 90, y: 80, visible: true, dead: false },
    { id: 3, x: 240, y: 80, visible: true, dead: false },
    { id: 4, x: 70, y: 60, visible: false, dead: false },
    { id: 5, x: 75, y: 65, visible: true, dead: true }
  ];
  assert.deepEqual(selectProjectedUnits(projected, rectangle), [1, 2]);
  assert.deepEqual(
    selectProjectedUnits(projected, rectangle, { selected: [9], mode: "add" }),
    [9, 1, 2]
  );
  assert.deepEqual(applySelection([1, 2], [2, 3], "toggle"), [1, 3]);
  assert.equal(
    nearestProjectedUnit({ x: 88, y: 79 }, projected, 16).id,
    2
  );
});

test("selection excludes dead, enemy and commander units after cleanup", () => {
  const units = [
    unit(1),
    unit(2, "sword", { dead: true }),
    unit(3, "archer", { side: "enemy" }),
    unit(4, "commander")
  ];
  assert.deepEqual(cleanupSelection([1, 2, 3, 4], units), [1]);
});

test("temporary formations preserve multiple independent ID sets and clean dead refs", () => {
  let formations = {};
  formations = saveFormation(formations, 1, [1, 2, 3]);
  formations = saveFormation(formations, 2, [4, 5]);
  assert.deepEqual(formations[1], [1, 2, 3]);
  assert.deepEqual(formations[2], [4, 5]);
  const cleaned = cleanupFormations(formations, [
    unit(1),
    unit(2, "sword", { dead: true }),
    unit(3, "archer"),
    unit(4),
    unit(5, "sword", { dead: true })
  ]);
  assert.deepEqual(cleaned, { 1: [1, 3], 2: [4] });
});

test("selection summary counts mixed types and computes center", () => {
  const units = [
    unit(1, "spear", { pos: { x: 0, z: 0 } }),
    unit(2, "sword", { pos: { x: 4, z: 2 } }),
    unit(3, "archer", { pos: { x: 2, z: 4 } })
  ];
  const summary = selectionSummary([1, 2, 3], units, { 1: [1, 2], 2: [3] });
  assert.equal(summary.count, 3);
  assert.equal(summary.counts.spear, 1);
  assert.equal(summary.counts.sword, 1);
  assert.equal(summary.counts.archer, 1);
  assert.deepEqual(summary.center, { x: 2, z: 2 });
  assert.deepEqual(summary.formations, { 1: 2, 2: 1 });
});

test("unit orders use versions while manual takeover outranks later global orders", () => {
  const individual = createUnitOrder({
    unitIds: [1, 2],
    action: "retreat",
    target: { x: 0, z: 30 },
    version: 10,
    source: "player"
  });
  const global = {
    action: "charge",
    target: null,
    version: 20
  };
  assert.equal(resolveUnitOrder(global, individual, true), individual);
  assert.equal(resolveUnitOrder(global, individual, false), global);
  individual.version = 30;
  global.version = 20;
  assert.equal(resolveUnitOrder(global, individual, false), individual);
});

test("camera pose remains independent from commander and pan uses view orientation", () => {
  const pose = cameraPose({ x: 5, y: 0, z: 7 }, 0, 0.4, 20);
  assert.ok(pose.position.z > 7);
  assert.deepEqual(pose.target, { x: 5, y: 0.8, z: 7 });
  const panned = panCameraFocus({ x: 0, y: 0, z: 0 }, 100, 50, Math.PI / 2);
  assert.ok(panned.x < 0);
  assert.notEqual(panned.z, 0);
  assert.equal(
    cameraModeAfterSelectionChange(CAMERA_MODES.SELECTION, 0),
    CAMERA_MODES.FREE
  );
  assert.equal(
    cameraModeAfterSelectionChange(CAMERA_MODES.FREE, 0),
    CAMERA_MODES.FREE
  );
});
