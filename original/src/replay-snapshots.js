import { createHash } from "node:crypto";

export const REPLAY_SNAPSHOT_VERSION = "snowfield-replay-snapshots-v1";

function hashId(...parts) {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 24);
}

function rounded(value) {
  return Number(Number(value).toFixed(4));
}

function position(position) {
  return position
    ? { x: rounded(position.x), y: rounded(position.y || 0), z: rounded(position.z) }
    : null;
}

function compactOrder(order) {
  return order
    ? {
        action: order.action || null,
        target: order.target || null,
        source: order.source || null,
        version: order.version ?? null,
        issuedAt: order.issuedAt ?? null
      }
    : null;
}

function emit(trace, event) {
  const payload = {
    eventSequence: ++trace.eventSequence,
    eventType: event.eventType,
    matchId: trace.matchId,
    simTime: rounded(event.snapshot.simTime),
    simStep: event.snapshot.simStep,
    snapshotId: event.snapshot.snapshotId,
    wallTime: new Date().toISOString(),
    data: event.snapshot
  };
  trace.events.push(payload);
  trace.snapshots.push(event.snapshot);
  trace._eventSink?.(payload);
  return payload;
}

function buildSnapshot(trace, state, kind) {
  return {
    snapshotId: hashId(
      trace.matchId,
      state.tick,
      kind,
      ++trace.snapshotSequence
    ),
    snapshotKind: kind,
    matchId: trace.matchId,
    simTime: rounded(state.time),
    simStep: state.tick,
    battlefieldSize: { width: 180, depth: 180 },
    units: state.units.map((unit) => {
      const order = state.unitOrders[unit.side]?.get(unit.id) || null;
      return {
        id: unit.id,
        side: unit.side,
        type: unit.type,
        group: unit.group,
        formation: unit.formation,
        formationTarget: position(unit.formationTarget),
        position: position(unit.pos),
        facing: {
          x: rounded(unit.facing?.x || 0),
          z: rounded(unit.facing?.z || 0)
        },
        hp: rounded(Math.max(0, unit.hp)),
        maxHp: rounded(unit.maxHp),
        dead: Boolean(unit.dead),
        speed: rounded(unit.speedCurrent || 0),
        ammo: unit.ammo || 0,
        chargePhase: unit.chargePhase || null,
        currentOrder: compactOrder(order)
      };
    })
  };
}

export function createReplaySnapshotTrace({
  matchId,
  eventSink = null,
  snapshotIntervalSeconds = 1
}) {
  return {
    version: REPLAY_SNAPSHOT_VERSION,
    matchId,
    snapshotIntervalSeconds,
    createdAt: new Date().toISOString(),
    eventSequence: 0,
    snapshotSequence: 0,
    events: [],
    snapshots: [],
    _eventSink: eventSink,
    _lastSnapshotTime: -Infinity,
    _finalized: false
  };
}

export function observeReplaySnapshots(state, { force = false, final = false } = {}) {
  const trace = state.replaySnapshotTrace;
  if (!trace || (trace._finalized && !final)) return null;
  if (
    !force &&
    state.time - trace._lastSnapshotTime + 1e-9 < trace.snapshotIntervalSeconds
  ) return null;
  let kind = "keyframe";
  if (trace.snapshots.length === 0) kind = "initial";
  else if (final) kind = "final";
  const snapshot = buildSnapshot(trace, state, kind);
  trace._lastSnapshotTime = state.time;
  emit(trace, { eventType: "replay_snapshot", snapshot });
  if (final) trace._finalized = true;
  return snapshot;
}

export function finalizeReplaySnapshotTrace(trace, state) {
  if (!trace) return null;
  if (!trace._finalized) observeReplaySnapshots(state, { force: true, final: true });
  trace.finishedAt = new Date().toISOString();
  trace.summary = {
    version: REPLAY_SNAPSHOT_VERSION,
    matchId: trace.matchId,
    snapshotIntervalSeconds: trace.snapshotIntervalSeconds,
    snapshotCount: trace.snapshots.length,
    initialSnapshotId: trace.snapshots[0]?.snapshotId || null,
    finalSnapshotId: trace.snapshots.at(-1)?.snapshotId || null,
    initialSimTime: trace.snapshots[0]?.simTime ?? null,
    finalSimTime: trace.snapshots.at(-1)?.simTime ?? null,
    unitStateRecords: trace.snapshots.reduce((sum, snapshot) =>
      sum + snapshot.units.length, 0
    )
  };
  trace._eventSink?.flush?.();
  delete trace._eventSink;
  delete trace._lastSnapshotTime;
  delete trace._finalized;
  trace.integrity = validateReplaySnapshotTrace(trace);
  return trace;
}

export function validateReplaySnapshotTrace(trace) {
  const errors = [];
  const ids = new Set();
  let previousTime = -Infinity;
  let previousSequence = 0;
  for (const snapshot of trace.snapshots || []) {
    if (ids.has(snapshot.snapshotId)) errors.push("duplicate snapshotId");
    ids.add(snapshot.snapshotId);
    if (snapshot.simTime < previousTime) errors.push("snapshot time regressed");
    previousTime = snapshot.simTime;
    if (!Array.isArray(snapshot.units)) errors.push("snapshot units missing");
  }
  for (const event of trace.events || []) {
    if (event.eventSequence <= previousSequence) errors.push("event sequence invalid");
    previousSequence = event.eventSequence;
    if (event.matchId !== trace.matchId) errors.push("event match mismatch");
  }
  return {
    ok: errors.length === 0,
    errors,
    snapshotCount: ids.size,
    eventCount: trace.events?.length || 0
  };
}
