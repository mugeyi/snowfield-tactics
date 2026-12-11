import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const STRATEGY_SOURCE_FILES = Object.freeze({
  defensive: ["defensive.mjs", "common.js"],
  aggressive: ["aggressive.mjs", "common.js"],
  evasive: ["evasive.mjs", "common.js"],
  apex: ["snowfield_apex_commander.mjs", "common.js"],
  advanced: ["advanced-squad-commander.mjs", "v2-common.mjs"],
  "defensive-v2": ["defensive-v2.mjs", "v2-common.mjs"],
  "aggressive-v2": ["aggressive-v2.mjs", "v2-common.mjs"],
  "evasive-v2": ["evasive-v2.mjs", "v2-common.mjs"],
  "apex-v2": ["apex-v2.mjs", "v2-common.mjs"],
  "adaptive-v2": ["adaptive-v2.mjs", "v2-common.mjs"]
});

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function capabilitiesFor(mainSource) {
  return {
    unitCommands:
      /\bunitOrderIfNeeded\b/.test(mainSource) ||
      /["']unit_order["']/.test(mainSource),
    unitFormations:
      /\bformationIfNeeded\b/.test(mainSource) ||
      /["']unit_formation["']/.test(mainSource),
    persistentSquads:
      /\b(syncSquads|squadOrderIfNeeded|squadUnits)\b/.test(mainSource) ||
      /["']squad_(create|update|delete|order)["']/.test(mainSource),
    groupOrders: /["']order["']/.test(mainSource),
    commanderOrders: /["']commander["']/.test(mainSource),
    hasProtocolCommands: /["'](squad_|unit_)/.test(mainSource)
  };
}

export async function createStrategySourceManifest({
  root,
  strategyIds = Object.keys(STRATEGY_SOURCE_FILES),
  strategyDirectory = join(root, "agents", "strategies")
}) {
  const manifest = {};
  for (const strategyId of strategyIds) {
    const fileNames = STRATEGY_SOURCE_FILES[strategyId];
    if (!fileNames) throw new Error(`No source manifest for strategy: ${strategyId}`);
    const sources = [];
    for (const fileName of fileNames) {
      const content = await readFile(join(strategyDirectory, fileName), "utf8");
      sources.push({
        fileName,
        path: `agents/strategies/${fileName}`,
        hash: sha256(content),
        content
      });
    }
    const main = sources[0];
    manifest[strategyId] = {
      sourceFiles: sources.map((source) => source.path),
      sourceFileHashes: Object.fromEntries(sources.map((source) => [
        source.path,
        source.hash
      ])),
      sourceHash: sha256(JSON.stringify(sources.map((source) => ({
        path: source.path,
        hash: source.hash
      })))),
      capabilities: capabilitiesFor(main.content)
    };
  }
  return manifest;
}

export function sourceManifestHash(manifest) {
  const stable = Object.keys(manifest || {}).sort().map((strategyId) => ({
    strategyId,
    sourceHash: manifest[strategyId]?.sourceHash || null,
    sourceFiles: manifest[strategyId]?.sourceFiles || [],
    capabilities: manifest[strategyId]?.capabilities || {}
  }));
  return sha256(JSON.stringify(stable));
}
