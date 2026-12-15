// Build a temporary, isolated observational runtime from the official D2.2
// evaluator/loader and a patched copy of game.js. Formal files are never written.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STAGE = path.resolve(HERE, '..');
export const REPO = path.resolve(STAGE, '..', '..');
export const STRATEGY_FILES = [
  'chatgpt-apex-4.0.0.mjs',
  'minimax-v2-agent-2.0.0.mjs',
  'muse-v2-agent-0.7.1.mjs',
];
export function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
export function replaceOnce(source, needle, replacement, label) {
  const first = source.indexOf(needle);
  if (first < 0) throw new Error('anchor missing: ' + label);
  if (source.indexOf(needle, first + needle.length) >= 0) throw new Error('anchor not unique: ' + label);
  return source.slice(0, first) + replacement + source.slice(first + needle.length);
}
export function instrumentGameSource(official, hooks) {
  let out = official;
  out = replaceOnce(out, 'function resolveAttack(attacker,defender,damage,kind){', 'function __d01ResolveAttackCore(attacker,defender,damage,kind){', 'resolveAttack rename');
  out = replaceOnce(out, '(function(){\n"use strict";\n', '(function(){\n"use strict";\n' + hooks + '\n', 'use strict');
  out = replaceOnce(out,
    '  if(validation.rejected.length>0||!validation.ok){\n',
    '  __d01OnDecision(side,runtime,strategy,decisionNumber,commands,validation);\n  if(validation.rejected.length>0||!validation.ok){\n',
    'decision hook');
  out = replaceOnce(out,
    '  validation.accepted.forEach(function(command){\n    applyAgentCommand(side,command,runtime);\n    runtime.acceptedCommands++;\n',
    '  validation.accepted.forEach(function(command){\n    __d01ApplyObserved(side,command,runtime,commands,decisionNumber);\n    runtime.acceptedCommands++;\n',
    'apply hook');
  out = replaceOnce(out,
    '  if(unit.dead)return;\n  unit.dead=true;\n  unit.deathT=0;\n',
    '  if(unit.dead)return;\n  unit.dead=true;\n  __d01UnitDeath(unit,killer);\n  unit.deathT=0;\n',
    'commander death hook');
  out = replaceOnce(out,
    'function updateUnits(dt){\n  var active=game.units.filter(function(u){return !u.dead;});\n',
    'function updateUnits(dt){\n  var active=game.units.filter(function(u){return !u.dead;});\n  __d01ObserveEffectivePhase();\n  __d01MovementStart();\n',
    'effective/movement start hook');
  out = replaceOnce(out,
    '  game.nearestEnemyDistance=nearestAcross;\n}\nfunction updateProjectiles(dt){\n',
    '  game.nearestEnemyDistance=nearestAcross;\n  __d01MovementEnd();\n}\nfunction updateProjectiles(dt){\n',
    'movement end hook');
  return out;
}
export function prepareDiagnosticRuntime(runtimeDir) {
  const officialSim = path.join(REPO, 'agent-kit', 'sim');
  const officialStrategies = path.join(REPO, 'agent-kit', 'strategies');
  const gameBytes = fs.readFileSync(path.join(officialSim, 'game.js'));
  const hooks = fs.readFileSync(path.join(STAGE, 'instrumentation', 'd01-hooks.js'), 'utf8').replace(/\r\n/g, '\n');
  const officialGameRawSha = sha256(gameBytes);
  const officialGameCanonicalSha = sha256(Buffer.from(gameBytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
  const instrumented = instrumentGameSource(gameBytes.toString('utf8').replace(/\r\n/g, '\n'), hooks);
  const outKit = path.join(runtimeDir, 'agent-kit');
  const outSim = path.join(outKit, 'sim');
  const outStrategies = path.join(outKit, 'strategies');
  fs.mkdirSync(outSim, { recursive: true });
  fs.mkdirSync(outStrategies, { recursive: true });
  // evaluator.mjs and loader.mjs are byte-for-byte untouched official copies.
  for (const name of ['evaluator.mjs', 'loader.mjs']) fs.copyFileSync(path.join(officialSim, name), path.join(outSim, name));
  fs.writeFileSync(path.join(outSim, 'game.js'), instrumented, 'utf8');
  for (const name of STRATEGY_FILES) fs.copyFileSync(path.join(officialStrategies, name), path.join(outStrategies, name));
  return {
    runtimeDir,
    evaluatorFile: path.join(outSim, 'evaluator.mjs'),
    officialGameFile: path.join(officialSim, 'game.js'),
    instrumentedGameFile: path.join(outSim, 'game.js'),
    instrumentation: {
      schema: 'd01-diagnostic-instrumentation/1',
      officialEngineRawSha256: officialGameRawSha,
      officialEngineCanonicalSha256: officialGameCanonicalSha,
      instrumentedEngineRawSha256: sha256(Buffer.from(instrumented, 'utf8')),
      instrumentedEngineSha256: sha256(Buffer.from(instrumented, 'utf8')),
      evaluatorSourceSha256: sha256(fs.readFileSync(path.join(officialSim, 'evaluator.mjs'))),
      loaderSourceSha256: sha256(fs.readFileSync(path.join(officialSim, 'loader.mjs'))),
      hooksSha256: sha256(Buffer.from(hooks, 'utf8')),
      officialEngineBytes: gameBytes.length,
      instrumentedEngineBytes: Buffer.byteLength(instrumented, 'utf8'),
      method: 'temporary source copy; passive JSON-clone telemetry and read-only hooks; no RNG or game-state write',
      hooks: [
        'finishAgentDecision: record validation summary and wrap already-accepted apply for before/after snapshots',
        'updateUnits: read effective orders at start of phase, accumulate commander displacement start/end',
        'resolveAttack: renamed core plus passive pre/post HP snapshot wrapper for commander damage',
        'killUnit: record all-unit death (and the commander-death subset) after the existing dead flag is set',
      ],
    },
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = process.argv[2] || path.join(STAGE, 'instrumentation', 'generated');
  fs.mkdirSync(outDir, { recursive: true });
  const runtimeDir = path.join(outDir, 'runtime');
  fs.rmSync(runtimeDir, { recursive: true, force: true });
  const info = prepareDiagnosticRuntime(runtimeDir);
  fs.writeFileSync(path.join(outDir, 'instrumentation-info.json'), JSON.stringify(info, null, 2) + '\n');
  // Preserve a reviewable, exact textual diff of the isolated game copy.
  const official = fs.readFileSync(info.officialGameFile, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const patched = fs.readFileSync(info.instrumentedGameFile, 'utf8').split('\n');
  fs.writeFileSync(path.join(outDir, 'instrumented-game.js'), patched.join('\n'));
  console.log(JSON.stringify(info.instrumentation, null, 2));
}
