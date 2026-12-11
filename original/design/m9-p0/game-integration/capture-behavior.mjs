import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runBattle } from "../../../src/headless-sim.js";

const seeds = [9101, 9102, 9103, 9104, 9105];
const roster = {
  spear: 15,
  sword: 10,
  archer: 12,
  lancer: 8,
  horsearcher: 5
};
const output = resolve(process.argv[2] || "behavior-results.json");

function sha256(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function compact(result) {
  const diagnostics = result.diagnostics || {};
  return {
    seed: result.seed,
    outcome: result.outcome,
    outcomeBasis: result.outcomeBasis,
    terminationReason: result.terminationReason,
    duration: result.duration,
    actualSteps: result.actualSteps,
    survivors: result.survivors,
    commanders: result.commanders,
    losses: result.losses,
    initial: result.initial,
    survivorsByType: result.survivorsByType,
    lossesByType: result.lossesByType,
    ammoUsed: result.ammoUsed,
    volleyShots: result.volleyShots,
    charge: result.charge,
    commandLog: result.commandLog,
    unitOrderCommandCount: result.unitOrderCommandCount,
    commanderCommandCount: result.commanderCommandCount,
    squadCommandCount: result.squadCommandCount,
    rejectedCommandLog: result.rejectedCommandLog,
    finalUnits: result.finalUnits,
    diagnostics: {
      summary: diagnostics.summary || null,
      damageByType: diagnostics.damageByType || null,
      damageTakenByType: diagnostics.damageTakenByType || null,
      ranged: diagnostics.ranged || null,
      charge: diagnostics.charge || null
    }
  };
}

const results = [];
for (const seed of seeds) {
  process.stderr.write(`running seed ${seed}\n`);
  const result = runBattle({
    seed,
    playerRoster: roster,
    enemyRoster: roster,
    fixedStep: 1 / 30,
    startingDistance: 52,
    maxDuration: 90,
    collectDiagnostics: true
  });
  results.push(compact(result));
}

const payload = {
  generatedAt: new Date().toISOString(),
  configuration: {
    fixedStep: 1 / 30,
    startingDistance: 52,
    maxDuration: 90,
    cpu: true,
    roster,
    seeds
  },
  results,
  combinedHash: sha256(results)
};

await writeFile(output, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
process.stdout.write(`${output}\n${payload.combinedHash}\n`);
