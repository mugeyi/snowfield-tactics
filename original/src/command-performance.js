import {
  createUnitOrder,
  selectProjectedUnits,
  screenRect
} from "./command-core.js";
import { formationHomesAtCenter } from "./tactics-core.js";

function percentile(values, ratio) {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor((sorted.length - 1) * ratio)];
}

export function benchmarkCommandScale(count, iterations = 100) {
  const projected = Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    x: 100 + (index % 25) * 22,
    y: 120 + Math.floor(index / 25) * 18,
    visible: true,
    dead: false
  }));
  const units = Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    side: "player",
    type: ["spear", "sword", "archer", "lancer", "horsearcher"][index % 5],
    group: "infantry",
    slot: index,
    pos: { x: (index % 25) * 1.5, z: Math.floor(index / 25) * 1.5 },
    dead: false
  }));
  const rectangle = screenRect({ x: 90, y: 100 }, { x: 800, y: 600 });
  const selectionSamples = [];
  const formationSamples = [];
  const orderSamples = [];

  for (let index = 0; index < iterations; index += 1) {
    let started = performance.now();
    selectProjectedUnits(projected, rectangle);
    selectionSamples.push(performance.now() - started);

    started = performance.now();
    formationHomesAtCenter(units, { x: 0, z: 20 }, "wedge", 1);
    formationSamples.push(performance.now() - started);

    started = performance.now();
    createUnitOrder({
      unitIds: units.map((unit) => unit.id),
      action: "move",
      target: { x: 0, z: -10 },
      version: index + 1,
      source: "player"
    });
    orderSamples.push(performance.now() - started);
  }

  const summary = (values) => ({
    average: Number(
      (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)
    ),
    median: Number(percentile(values, 0.5).toFixed(3)),
    p95: Number(percentile(values, 0.95).toFixed(3))
  });
  return {
    units: count,
    iterations,
    selection: summary(selectionSamples),
    formation: summary(formationSamples),
    orderCreation: summary(orderSamples)
  };
}
