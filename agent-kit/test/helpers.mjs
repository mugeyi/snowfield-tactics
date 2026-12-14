// Shared helpers for the B-stage evaluator tests. Test-only code.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
export const KIT_ROOT = path.resolve(TEST_DIR, '..');
export const REPO_ROOT = path.resolve(KIT_ROOT, '..');
export const FIXTURE_DIR = path.join(TEST_DIR, 'fixtures');
export const STRATEGY_DIR = path.join(KIT_ROOT, 'strategies');

export function strategyPath(name) {
  return path.join(STRATEGY_DIR, name);
}
export function fixtureStrategy(name) {
  return path.join(FIXTURE_DIR, name);
}
export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
export function sha256FileCanonical(file) {
  const text = fs.readFileSync(file, 'utf8');
  return crypto.createHash('sha256')
    .update(Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8')).digest('hex');
}
export function round6(value) {
  return Number(value.toFixed(6));
}
function plain(value) {
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].sort((a, b) => a[0] - b[0])
      .map(([key, entry]) => [String(key), plain(entry)]));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined || typeof value[key] === 'function') continue;
      out[key] = plain(value[key]);
    }
    return out;
  }
  return value;
}
function runtime(runtimeValue) {
  if (!runtimeValue) return null;
  return {
    decisions: runtimeValue.decisions,
    acceptedCommands: runtimeValue.acceptedCommands,
    commanderOrders: runtimeValue.commanderOrders,
    rejectedBatches: runtimeValue.rejectedBatches,
    rejectedCommands: runtimeValue.rejectedCommands,
    errors: runtimeValue.errors,
    lastError: runtimeValue.lastError,
    timer: round6(runtimeValue.timer),
    pending: runtimeValue.pending,
    lastDecisionAt: runtimeValue.lastDecisionAt === null ? null : round6(runtimeValue.lastDecisionAt),
  };
}

// This must stay byte-for-byte equivalent in shape to the function used to
// create test/fixtures/baseline-traces.json from the baseline prototype.
export function captureState(game) {
  const units = game.units.filter((u) => !u.dead).map((u) => ({
    id: u.id, side: u.side, type: u.type,
    hp: round6(u.hp),
    x: round6(u.pos.x), z: round6(u.pos.z),
    facingX: round6(u.facing.x), facingZ: round6(u.facing.z),
    speed: round6(u.speedCurrent || 0),
    ammo: u.ammo,
    formation: u.formation,
    chargePhase: u.chargePhase || null,
    chargeCooldown: round6(u.chargeCooldown || 0),
  })).sort((a, b) => a.id - b.id);
  const commander = (side) => {
    const c = game.commanders[side];
    return c ? { dead: c.dead, hp: round6(c.hp), x: round6(c.pos.x), z: round6(c.pos.z) } : null;
  };
  const state = {
    tick: game.tick,
    elapsed: round6(game.elapsed),
    phase: game.phase,
    runtime: { player: runtime(game.agentRuntime.player), enemy: runtime(game.agentRuntime.enemy) },
    commanders: { player: commander('player'), enemy: commander('enemy') },
    units,
    orders: plain(game.orders),
    unitOrders: {
      player: plain(game.unitOrders.player),
      enemy: plain(game.unitOrders.enemy),
    },
    commanderOrders: plain(game.commanderOrders),
  };
  // The checked-in baseline fixture is JSON data. Normalize through JSON so
  // signed zero (for example a computed -0 target x) compares identically to
  // the value persisted by the fixture, without changing any numeric state.
  return JSON.parse(JSON.stringify(state));
}

export function deterministicPart(result) {
  const { meta, ...remaining } = result;
  return remaining;
}

export function sampleAt(samples, tick) {
  const sample = samples.find((candidate) => candidate.tick === tick);
  if (!sample) throw new Error(`missing state sample at tick ${tick}`);
  return sample;
}
