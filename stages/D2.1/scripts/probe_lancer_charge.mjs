// D2.1 small-scale lancer-charge telemetry. Re-runs ONLY the four selected C2
// cases, keeping every input (strategies, roster, seed, side, native mode)
// unchanged. It never changes game state; the before run is on the stable tag,
// the after run is on the D2.1 repair branch.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const OUT = path.resolve(HERE, '..', 'raw');
const label = process.argv[2];
if (label !== 'before' && label !== 'after') {
  console.error('usage: node stages/D2.1/scripts/probe_lancer_charge.mjs before|after');
  process.exit(2);
}
const selected = [
  'C2-minimax-2.0.0-992101-player',
  'C2-minimax-2.0.0-992104-player',
  'C2-minimax-2.0.0-992104-enemy',
  'C2-minimax-2.0.0-992100-player',
];
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'stages/c-stage/manifest/experiment-manifest.json'), 'utf8'));
const originalRows = fs.readFileSync(path.join(REPO, 'stages/c-stage/results/C2.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse);
const originalById = new Map(originalRows.map((r) => [r.meta.run.caseId, r]));
const evaluator = await import(pathToFileURL(path.join(REPO, 'agent-kit/sim/evaluator.mjs')).href);
const { runMatch, EVALUATOR_ID, EVALUATOR_VERSION } = evaluator;
fs.mkdirSync(OUT, { recursive: true });
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const sideOf = (u) => u.side;
const eventLists = {};
const summary = [];
for (const caseId of selected) {
  const src = manifest.cases.find((c) => c.caseId === caseId);
  const original = originalById.get(caseId);
  if (!src || !original) throw new Error('missing case ' + caseId);
  // Same result shape for before/after: per-lancer attempts, completed impacts,
  // cooldown at impact and the next tick, and final combat state.
  const events = [];
  const intervals = new Map();
  const lastState = new Map();
  const previous = new Map();
  const previousBraces = { player: 0, enemy: 0 };
  let lastGame = null;
  let lastTick = null;
  let firstAttemptTickByUnit = new Map();
  const onTick = ({ tick, game }) => {
    lastGame = game; lastTick = tick;
    for (const side of ['player', 'enemy']) {
      const braces = game.combatStats[side].braces;
      if (braces > previousBraces[side]) events.push({ kind: 'brace', tick, side, count: braces - previousBraces[side] });
      previousBraces[side] = braces;
    }
    for (const u of game.units) {
      if (u.type !== 'lancer') continue;
      const state = {
        tick, id: u.id, side: u.side, hp: +u.hp.toFixed(6), dead: !!u.dead,
        chargePhase: u.chargePhase, chargePhaseTime: u.chargePhaseTime == null ? 0 : +u.chargePhaseTime.toFixed(6),
        chargeCooldown: u.chargeCooldown == null ? 0 : +u.chargeCooldown.toFixed(9),
        chargeDistance: u.chargeDistance == null ? 0 : +u.chargeDistance.toFixed(6),
        chargeImpacts: u.chargeImpacts == null ? 0 : u.chargeImpacts,
        chargeAttempts: u.chargeAttempts == null ? 0 : u.chargeAttempts,
      };
      lastState.set(u.id, state);
      const prev = previous.get(u.id) || { chargeAttempts: 0, chargeImpacts: 0 };
      if (state.chargeAttempts > prev.chargeAttempts) {
        for (let n = 0; n < state.chargeAttempts - prev.chargeAttempts; n++) {
          events.push({ kind: 'attempt', tick, side: u.side, unitId: u.id, chargePhase: state.chargePhase, chargeDistance: state.chargeDistance, chargeCooldown: state.chargeCooldown });
        }
      }
      if (state.chargeImpacts === 1 && prev.chargeImpacts === 0) {
        events.push({ kind: 'impact', tick, side: u.side, unitId: u.id, chargePhaseAfter: state.chargePhase, chargeCooldownAfter: state.chargeCooldown, chargePhaseTimeAfter: state.chargePhaseTime, hpAfter: state.hp, deadAfter: state.dead });
      }
      previous.set(u.id, { chargeAttempts: state.chargeAttempts, chargeImpacts: state.chargeImpacts });
    }
  };
  const result = runMatch({
    playerFile: path.join(REPO, src.playerFile), enemyFile: path.join(REPO, src.enemyFile),
    seed: src.seed, mode: src.mode, safetyTicks: src.safetyTicks,
    roster: src.roster, enemyRoster: src.enemyRoster, formations: src.formations, enemyFormations: src.enemyFormations,
    onTick, runMeta: { d2_1_probe: label, originalCaseId: caseId },
  });
  const lancers = lastGame.units.filter((u) => u.type === 'lancer');
  const roster = result.config.roster;
  const lancerInitial = { player: roster.player.lancer, enemy: roster.enemy.lancer };
  const lancerAlive = result.finalState.aliveByType;
  const lancerHp = { player: 0, enemy: 0 };
  const lancerAttempts = { player: 0, enemy: 0 };
  const lancerImpacts = { player: 0, enemy: 0 };
  for (const u of lancers) {
    const st = lastState.get(u.id);
    if (!st) continue;
    if (st.chargeAttempts > 0) lancerAttempts[st.side] += st.chargeAttempts;
    if (!u.dead) lancerHp[st.side] += u.hp;
    for (const ev of events.filter((e) => e.kind === 'impact' && e.unitId === u.id)) lancerImpacts[ev.side]++;
  }
  const attemptEvents = events.filter((e) => e.kind === 'attempt');
  const impactEvents = events.filter((e) => e.kind === 'impact');
  const braceEvents = events.filter((e) => e.kind === 'brace');
  for (const kind of ['attempt', 'impact']) {
    const list = kind === 'attempt' ? attemptEvents : impactEvents;
    const by = new Map();
    for (const e of list) { if (!by.has(e.unitId)) by.set(e.unitId, []); by.get(e.unitId).push(e.tick); }
    for (const [id, ticks] of by) {
      for (let i = 1; i < ticks.length; i++) {
        const key = `${id}:${JSON.stringify(ticks[i - 1])}->${ticks[i]}`;
        intervals.set(key, { unitId: id, fromTick: ticks[i - 1], toTick: ticks[i], ticks: ticks[i] - ticks[i - 1] });
      }
    }
  }
  const lancerHpLost = { player: 0, enemy: 0 };
  for (const side of ['player', 'enemy']) {
    const units = lancers.filter((u) => u.side === side);
    const maxHp = units.reduce((s, u) => s + u.maxHp, 0);
    lancerHpLost[side] = +(maxHp - lancerHp[side]).toFixed(6);
  }
  const perLancer = [...lastState.values()].sort((a, b) => a.id - b.id).map((s) => ({
    ...s,
    attempts: attemptEvents.filter((e) => e.unitId === s.id).map((e) => e.tick),
    impacts: impactEvents.filter((e) => e.unitId === s.id).map((e) => e.tick),
  }));
  const rec = {
    label, caseId, originalCaseId: caseId, seed: src.seed, candidateSide: src.candidateSide, opponentKey: src.opponentKey,
    input: { playerFile: src.playerFile, enemyFile: src.enemyFile, mode: src.mode, safetyTicks: src.safetyTicks, roster: src.roster, enemyRoster: src.enemyRoster, formations: src.formations, enemyFormations: src.enemyFormations },
    actualTick: result.termination.actualTick, elapsedSeconds: +result.termination.elapsedSeconds.toFixed(6),
    terminationSource: result.termination.source, outcome: result.outcome, finalState: result.finalState, runtime: result.runtime,
    combatStats: result.combatStats, resultDigest: result.resultDigest.value, originalDigest: original.resultDigest.value,
    digestMatchesOriginal: result.resultDigest.value === original.resultDigest.value,
    evaluator: result.evaluator, rules: result.rules,
    telemetry: {
      chargeAttemptsByLancerSide: lancerAttempts, impactEventsByLancerSide: lancerImpacts,
      impactEventsTotal: impactEvents.length, attemptEventsTotal: attemptEvents.length,
      braceEventsTotal: braceEvents.reduce((s, e) => s + e.count, 0),
      braceEventsByDefenderSide: { player: braceEvents.filter((e) => e.side === 'player').reduce((s, e) => s + e.count, 0), enemy: braceEvents.filter((e) => e.side === 'enemy').reduce((s, e) => s + e.count, 0) },
      unbracedImpactEvents: impactEvents.length - braceEvents.reduce((s, e) => s + e.count, 0),
      lancerInitialCount: lancerInitial, lancerFinalAlive: { player: lancerAlive.player.lancer, enemy: lancerAlive.enemy.lancer },
      lancerHp, lancerHpLost,
      intervals: [...intervals.values()],
      events, perLancer,
    },
  };
  const outfile = path.join(OUT, `D2.1-${label}-${caseId}.json`);
  fs.writeFileSync(outfile, JSON.stringify(rec, null, 2) + '\n');
  summary.push(rec);
  console.log(JSON.stringify({ label, caseId, tick: rec.actualTick, winner: rec.outcome.winner, endReason: rec.outcome.endReason, digestMatchesOriginal: rec.digestMatchesOriginal, attempts: rec.telemetry.attemptEventsTotal, impacts: rec.telemetry.impactEventsTotal, braces: rec.telemetry.braceEventsTotal, lancersFinal: rec.telemetry.lancerFinalAlive, lancerAttempts: lancerAttempts, lancerImpacts: lancerImpacts }));
}
fs.writeFileSync(path.join(OUT, `D2.1-${label}-index.json`), JSON.stringify({
  label, generatedAt: new Date().toISOString(), evaluator: { id: EVALUATOR_ID, version: EVALUATOR_VERSION },
  selectedCases: selected, results: summary.map((r) => ({
    caseId: r.caseId, actualTick: r.actualTick, outcome: r.outcome.winner, endReason: r.outcome.endReason,
    digestMatchesOriginal: r.digestMatchesOriginal, finalHpRaw: r.finalState.hpRaw,
    telemetry: { attempts: r.telemetry.attemptEventsTotal, impacts: r.telemetry.impactEventsTotal, braces: r.telemetry.braceEventsTotal, unbracedImpacts: r.telemetry.unbracedImpactEvents },
  })),
}, null, 2) + '\n');
