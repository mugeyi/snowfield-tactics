// D-01.1 formal 18-match diagnostic set and 18 uninstrumented controls.
// No game file in the repository is modified; the diagnostic runtime is a
// temporary copy outside the checkout and is deleted when this run ends.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { captureState } from '../../../agent-kit/test/helpers.mjs';
import { prepareDiagnosticRuntime, HERE, STAGE, REPO, sha256, STRATEGY_FILES } from './build_instrumentation.mjs';

const SEEDS = [993100, 993101, 993102];
const ROSTER = { spear: 15, sword: 10, archer: 12, lancer: 8, horsearcher: 5 };
const FORMATIONS = { spear: 'line', sword: 'line', archer: 'line', lancer: 'wedge', horsearcher: 'loose' };
const PAIRS = [
  { pairId: 'apex-vs-minimax', left: 'apex', right: 'minimax' },
  { pairId: 'apex-vs-muse', left: 'apex', right: 'muse' },
  { pairId: 'minimax-vs-muse', left: 'minimax', right: 'muse' },
];
const AGENTS = {
  apex: 'chatgpt-apex-4.0.0.mjs',
  minimax: 'minimax-v2-agent-2.0.0.mjs',
  muse: 'muse-v2-agent-0.7.1.mjs',
};
// One complete mirrored pair: pair apex-vs-minimax, seed 993100, both orientations.
const TRAJECTORY_MATCH_IDS = new Set([
  'apex-vs-minimax__993100__player-apex',
  'apex-vs-minimax__993100__player-minimax',
]);
const FIXED_TRAJECTORY_TICKS = [1, 36, 72, 180, 360, 600, 900, 1200, 1500, 1800, 2400, 3000, 3600, 4200, 4800, 5400, 6000, 6600, 7200, 7800, 8400, 9000];

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { out: path.join(STAGE, 'raw'), only: null, kinds: ['diag', 'control'], keepRuntime: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') opts.out = path.resolve(args[++i]);
    else if (args[i] === '--only') opts.only = args[++i];
    else if (args[i] === '--kinds') opts.kinds = args[++i].split(',').filter(Boolean);
    else if (args[i] === '--keep-runtime') opts.keepRuntime = true;
    else throw new Error('unknown argument: ' + args[i]);
  }
  return opts;
}
function round6(v) { return Math.round(Number(v) * 1e6) / 1e6; }
function round4(v) { return Math.round(Number(v) * 1e4) / 1e4; }
function canonicalBytes(file) { return Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'utf8'); }
function writeGzip(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, zlib.gzipSync(Buffer.from(data), { level: 9 }));
}
function makeMatches() {
  const list = [];
  for (const pair of PAIRS) {
    for (const seed of SEEDS) {
      for (const orientation of [0, 1]) {
        const playerKey = orientation === 0 ? pair.left : pair.right;
        const enemyKey = orientation === 0 ? pair.right : pair.left;
        list.push({
          matchId: `${pair.pairId}__${seed}__player-${playerKey}`,
          pairId: pair.pairId, seed, orientation,
          playerKey, enemyKey,
          pairLeftKey: pair.left, pairRightKey: pair.right,
          playerFile: AGENTS[playerKey], enemyFile: AGENTS[enemyKey],
        });
      }
    }
  }
  return list;
}
function sampleGame(game, tick) {
  const sides = {};
  for (const side of ['player', 'enemy']) {
    const c = game.commanders[side];
    const order = game.commanderOrders[side] || null;
    sides[side] = {
      commander: {
        id: c.id, x: round6(c.pos.x), z: round6(c.pos.z), hp: round6(c.hp), dead: !!c.dead,
        order: order ? {
          action: order.action || null,
          target: order.target ? { x: round6(order.target.x), z: round6(order.target.z) } : null,
          version: order.version == null ? null : order.version,
          issuedAt: order.issuedAt == null ? null : round6(order.issuedAt),
          source: order.source || null, agentId: order.agentId || null,
        } : null,
      },
      units: game.units.filter((u) => u.side === side && u.type !== 'commander' && !u.dead).map((u) => ({
        id: u.id, type: u.type, x: round6(u.pos.x), z: round6(u.pos.z), hp: round6(u.hp),
        targetId: u.target && !u.target.dead ? u.target.id : null,
        targetAlive: !!(u.target && !u.target.dead),
        attackTimer: round6(u.attackTimer || 0),
        pendingAttack: !!u.pendingAttack,
        chargePhase: u.chargePhase || null,
        formation: u.formation || null,
      })),
    };
  }
  return { tick, elapsed: round6(game.elapsed), phase: game.phase, sides };
}
function compactOrderState(game) {
  const state = captureState(game);
  return {
    tick: state.tick, elapsed: state.elapsed, phase: state.phase,
    nextOrderVersion: game.nextOrderVersion,
    orders: state.orders, unitOrders: state.unitOrders, commanderOrders: state.commanderOrders,
    runtime: state.runtime,
  };
}
async function main() {
  const opts = parseArgs();
  const rawOut = opts.out;
  fs.mkdirSync(rawOut, { recursive: true });
  for (const sub of ['control', 'diagnostic', 'trajectory']) fs.mkdirSync(path.join(rawOut, sub), { recursive: true });
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snowfield-d011-runtime-'));
  const runtimeInfo = prepareDiagnosticRuntime(runtimeDir);
  const officialEvaluator = await import(pathToFileURL(path.join(REPO, 'agent-kit', 'sim', 'evaluator.mjs')).href);
  const diagnosticEvaluator = await import(pathToFileURL(runtimeInfo.evaluatorFile).href);
  const strategies = STRATEGY_FILES.map((file) => {
    const abs = path.join(REPO, 'agent-kit', 'strategies', file);
    const raw = fs.readFileSync(abs);
    const meta = officialEvaluator.inspectStrategy(abs);
    return {
      file, path: 'agent-kit/strategies/' + file, bytes: raw.length,
      rawSha256: sha256(raw), canonicalLfSha256: sha256(canonicalBytes(abs)),
      ...meta.identity,
    };
  });
  const allMatches = makeMatches();
  const matches = opts.only ? allMatches.filter((m) => m.matchId === opts.only) : allMatches;
  if (!matches.length) throw new Error('no matches selected');
  const config = {
    study: 'D-01.1', schema: 'd011-experiment-config/1', generatedAt: new Date().toISOString(),
    repo: 'mugeyi/snowfield-tactics', branch: 'research/d01-commander-diagnostics',
    baselineMain: '8d404b942477f92b743a185b03ffa3c9c7413387',
    officialReleaseTag: 'stable-2026-12-15-d2.2', officialReleaseCommit: '586348ff5d105048881c709946f7a8c392dfdcb7',
    officialEvaluator: {
      id: officialEvaluator.EVALUATOR_ID, version: officialEvaluator.EVALUATOR_VERSION,
      rulesVersion: officialEvaluator.RULES_VERSION, engineVersion: officialEvaluator.ENGINE_VERSION,
      resultSchema: officialEvaluator.RESULT_SCHEMA_VERSION,
      canonicalLfSha256: sha256(canonicalBytes(path.join(REPO, 'agent-kit', 'sim', 'evaluator.mjs'))),
    },
    officialIdentity: {
      rulesId: 'snowfield-tactics-headless', rulesVersion: 'd2.2-m02', engineVersion: 'd2.2',
      evaluator: 'snowfield-tick-exact', evaluatorVersion: '1.2.0', resultSchema: 'snowfield-eval-result/1',
      baselineTag: 'stable-2026-12-15-d2.1',
      baselineCommit: '372464d44d79b10063b34bed84492c021f0d6bf1',
      engineCanonicalLfSha256: '2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e',
      evaluatorCanonicalLfSha256: '22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd',
      loaderCanonicalLfSha256: 'f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112',
    },
    strategyFiles: strategies,
    roster: ROSTER, formations: FORMATIONS, seeds: SEEDS,
    pairs: PAIRS, orientations: [{ index: 0, player: 'pairLeft', enemy: 'pairRight' }, { index: 1, player: 'pairRight', enemy: 'pairLeft' }],
    mode: 'native', ticksPerSecond: 30, safetyTicks: 9000,
    statisticsWindowA: { kind: 'behavioral observation window only', ticks: 1800, seconds: 60, terminalIfEarlier: true },
    callItFormal60sCutoff: false,
    sampling: { everyTicks: 15, everySeconds: 0.5, startupTick: 1, terminalTickAlwaysIncluded: true },
    matchCount: matches.length,
    matchList: matches,
    instrumentation: runtimeInfo.instrumentation,
  };
  fs.writeFileSync(path.join(rawOut, 'experiment-config.json'), JSON.stringify(config, null, 2) + '\n');
  const started = Date.now();
  const runResults = [];
  try {
    for (let mi = 0; mi < matches.length; mi++) {
      const m = matches[mi];
      const hasTrajectory = TRAJECTORY_MATCH_IDS.has(m.matchId);
      for (const kind of opts.kinds) {
        const evaluator = kind === 'diag' ? diagnosticEvaluator : officialEvaluator;
        const kitRoot = kind === 'diag' ? path.join(runtimeDir, 'agent-kit') : path.join(REPO, 'agent-kit');
        const playerFile = path.join(kitRoot, 'strategies', m.playerFile);
        const enemyFile = path.join(kitRoot, 'strategies', m.enemyFile);
        let lastGame = null;
        const samples = [];
        const fixedStates = [];
        const orderStateTrajectory = [];
        let lastOrderVersion = -1;
        const onTick = ({ tick, game }) => {
          lastGame = game;
          if (kind === 'diag' && (tick === 1 || tick % 15 === 0 || game.phase !== 'battle')) {
            if (!samples.length || samples[samples.length - 1].tick !== tick) samples.push(sampleGame(game, tick));
          }
          if (hasTrajectory) {
            if (FIXED_TRAJECTORY_TICKS.includes(tick) || game.phase !== 'battle') {
              if (!fixedStates.length || fixedStates[fixedStates.length - 1].tick !== tick) {
                fixedStates.push({ tick, state: captureState(game) });
              }
            }
            if (game.nextOrderVersion !== lastOrderVersion) {
              lastOrderVersion = game.nextOrderVersion;
              orderStateTrajectory.push(compactOrderState(game));
            }
          }
        };
        const result = evaluator.runMatch({
          playerFile, enemyFile, seed: m.seed, mode: 'native', safetyTicks: 9000,
          roster: ROSTER, enemyRoster: ROSTER, formations: FORMATIONS, enemyFormations: FORMATIONS,
          onTick, runMeta: { study: 'D-01.1', matchId: m.matchId, kind },
        });
        const runInfo = {
          matchId: m.matchId, kind, seed: m.seed, playerKey: m.playerKey, enemyKey: m.enemyKey,
          totalMatchesInFormalSet: allMatches.length,
          durationMs: result.meta.wallDurationMs,
          term: result.termination, outcome: result.outcome, digest: result.resultDigest.value,
          engineSha: result.rules.engineSha256, evaluatorSha: result.evaluator.sha256,
        };
        if (kind === 'control') {
          fs.writeFileSync(path.join(rawOut, 'control', m.matchId + '.json'), JSON.stringify(result, null, 2) + '\n');
        } else {
          if (!lastGame || !lastGame.__d01) throw new Error('diagnostic trace missing for ' + m.matchId);
          const tr = lastGame.__d01;
          const telemetry = {
            schema: 'd01-telemetry/1', matchId: m.matchId, seed: m.seed,
            instrumentation: runtimeInfo.instrumentation,
            decisions: tr.decisions, commands: tr.commands, effective: tr.effective,
            commanderDamage: tr.commanderDamage, commanderIncoming: tr.commanderIncoming,
            commanderDeaths: tr.commanderDeaths, unitDeaths: tr.unitDeaths, movement: tr.movement,
          };
          const diagDir = path.join(rawOut, 'diagnostic');
          fs.writeFileSync(path.join(diagDir, m.matchId + '.result.json'), JSON.stringify(result, null, 2) + '\n');
          writeGzip(path.join(diagDir, m.matchId + '.telemetry.json.gz'), JSON.stringify(telemetry));
          writeGzip(path.join(diagDir, m.matchId + '.samples.jsonl.gz'), samples.map((s) => JSON.stringify(s)).join('\n') + '\n');
          runInfo.sampleCount = samples.length;
          runInfo.commandCount = tr.commands.length;
          runInfo.decisionCount = tr.decisions.length;
          runInfo.effectiveChanges = tr.effective.length;
        }
        if (hasTrajectory) {
          const td = path.join(rawOut, 'trajectory', m.matchId);
          fs.mkdirSync(td, { recursive: true });
          writeGzip(path.join(td, kind + '.json.gz'), JSON.stringify({
            matchId: m.matchId, kind, fixedTickSchedule: FIXED_TRAJECTORY_TICKS,
            fixedStates, orderStateTrajectory,
          }));
          runInfo.fixedStates = fixedStates.length;
          runInfo.orderStates = orderStateTrajectory.length;
        }
        runResults.push(runInfo);
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        console.log(`[${mi + 1}/${matches.length}] ${kind} ${m.matchId} -> ${result.termination.source}/${result.outcome.winner}/${result.outcome.endReason} tick=${result.termination.actualTick} (${elapsed}s)`);
      }
      fs.writeFileSync(path.join(rawOut, 'run-progress.json'), JSON.stringify({ complete: false, done: runResults.length, expected: matches.length * opts.kinds.length, results: runResults }, null, 2) + '\n');
    }
    fs.writeFileSync(path.join(rawOut, 'run-results.json'), JSON.stringify({
      schema: 'd011-run-results/1', complete: runResults.length === matches.length * opts.kinds.length,
      expected: matches.length * opts.kinds.length, completed: runResults.length,
      results: runResults,
    }, null, 2) + '\n');
    console.log(JSON.stringify({ complete: true, expected: matches.length * opts.kinds.length, completed: runResults.length, seconds: ((Date.now() - started) / 1000).toFixed(1) }, null, 2));
  } finally {
    if (opts.keepRuntime) console.log('KEEP_RUNTIME=' + runtimeDir);
    else fs.rmSync(runtimeDir, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error && error.stack || error); process.exit(1); });
