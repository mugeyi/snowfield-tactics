// One-lancer deterministic probe for the M-01 before/after evidence.
// Usage: node single_lancer_trace.mjs <engineRepoRoot> <out.json>
// It runs the headless engine directly with manual control (test-only) and
// legal charge/move orders. No source state is changed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const engineRoot = path.resolve(process.argv[2]);
const outFile = path.resolve(process.argv[3]);
const { loadGame } = await import(pathToFileURL(path.join(engineRoot, 'agent-kit/sim/loader.mjs')).href);
const { api, game } = loadGame();
game.control.player = 'manual'; // test-only: disable AI/agent orders
game.control.enemy = 'manual';
game.roster = { lancer: 1 };
game.enemyRoster = { sword: 1 };
game.seed = 12345;
api.startBattle();
const lancer = game.units.find((u) => u.side === 'player' && u.type === 'lancer');
const initial = { chargePhase: lancer.chargePhase, chargeCooldown: lancer.chargeCooldown, chargeAttempts: lancer.chargeAttempts };
const DT = 1 / 30;
api.issueOrder('player', 'lancer', 'charge');
const trace = [];
let impactTick = null;
let firstZeroAfterImpact = null;
let firstReadyAfterImpact = null;
let firstAcceleratingAfterImpact = null;
let rechargeIssuedTick = null;
for (let tick = 1; tick <= 1000; tick++) {
  api.stepSimulationTick(DT);
  if (impactTick === null && lancer.chargeImpacts === 1) {
    impactTick = tick;
    // Legal order pull-away so the observer can observe the whole cooldown.
    if (!api.issueOrder('player', 'lancer', 'move', { x: -70, z: 70 })) throw new Error('move order rejected');
  }
  if (impactTick !== null) {
    if (firstZeroAfterImpact === null && lancer.chargeCooldown === 0) firstZeroAfterImpact = tick;
    if (firstReadyAfterImpact === null && lancer.chargePhase === 'ready') firstReadyAfterImpact = tick;
    if (firstAcceleratingAfterImpact === null && lancer.chargePhase === 'accelerating') firstAcceleratingAfterImpact = tick;
    if (rechargeIssuedTick === null && lancer.chargeCooldown === 0 && lancer.chargePhase === 'ready' &&
        lancer.chargeAttempts === 1 && lancer.target && !lancer.target.dead &&
        Math.hypot(lancer.pos.x - lancer.target.pos.x, lancer.pos.z - lancer.target.pos.z) > 7) {
      if (!api.issueOrder('player', 'lancer', 'charge')) throw new Error('recharge order rejected');
      rechargeIssuedTick = tick;
    }
  }
  trace.push({
    tick, phase: lancer.chargePhase, chargeCooldown: Number(lancer.chargeCooldown.toFixed(9)),
    chargePhaseTime: Number((lancer.chargePhaseTime || 0).toFixed(6)),
    chargeAttempts: lancer.chargeAttempts, chargeImpacts: lancer.chargeImpacts,
    hp: Number(lancer.hp.toFixed(4)), x: Number(lancer.pos.x.toFixed(3)), z: Number(lancer.pos.z.toFixed(3)),
    speed: Number((lancer.speedCurrent || 0).toFixed(4)), dead: !!lancer.dead,
    targetDistance: lancer.target && !lancer.target.dead ? Number(Math.hypot(lancer.pos.x - lancer.target.pos.x, lancer.pos.z - lancer.target.pos.z).toFixed(4)) : null,
  });
  if (firstAcceleratingAfterImpact !== null) break;
  if (tick >= (impactTick ?? 999999) + 600) break;
  if (game.phase !== 'battle') break;
}
const gameBytes = fs.readFileSync(path.join(engineRoot, 'agent-kit/sim/game.js'));
const gameCanonical = Buffer.from(gameBytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
const out = {
  description: 'D2.1 M-01 single-lancer real-engine trajectory; charge at tick 1; after the first impact a legal move order pulls the lancer away while the timer is observed.',
  engineRoot: path.basename(engineRoot), engineGameSha256: crypto.createHash('sha256').update(gameCanonical).digest('hex'),
  setup: { roster: { player: { lancer: 1 }, enemy: { sword: 1 } }, seed: 12345, controls: { player: 'manual', enemy: 'manual' }, firstOrder: 'charge' },
  initial,
  summary: {
    impactTick, impactCooldown: trace.find((r) => r.tick === impactTick)?.chargeCooldown,
    firstZeroAfterImpact, firstZeroDelayTicks: firstZeroAfterImpact === null || impactTick === null ? null : firstZeroAfterImpact - impactTick,
    firstReadyAfterImpact, firstReadyDelayTicks: firstReadyAfterImpact === null || impactTick === null ? null : firstReadyAfterImpact - impactTick,
    rechargeIssuedTick, rechargeIssueDelayTicks: rechargeIssuedTick === null || impactTick === null ? null : rechargeIssuedTick - impactTick,
    firstAcceleratingAfterImpact, firstAcceleratingDelayTicks: firstAcceleratingAfterImpact === null || impactTick === null ? null : firstAcceleratingAfterImpact - impactTick,
    traceTicks: trace.length, endedAtTick: game.phase === 'battle' ? null : game.tick,
  },
  trace,
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({ outFile, summary: out.summary, engineGameSha256: out.engineGameSha256 }, null, 2));
