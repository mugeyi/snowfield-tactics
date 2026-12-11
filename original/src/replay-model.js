import { createHash } from "node:crypto";

export const REPLAY_SCHEMA_VERSION = "snowfield-replay-v1";

function hash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function integrityPayload(model) {
  return {
    manifest: model.manifest,
    units: model.units,
    snapshots: model.snapshots,
    events: model.events,
    decisions: model.decisions,
    commands: model.commands,
    movementTasks: model.movementTasks,
    interactions: model.interactions,
    opportunities: model.opportunities,
    tracks: model.tracks,
    result: model.result,
    counts: model.integrity.counts
  };
}

function fixed(value, digits = 4) {
  return Number(Number(value).toFixed(digits));
}

function normalizeUnit(source, fallback = null) {
  if (!source) return fallback;
  const position = source.position || (
    Number.isFinite(source.x) && Number.isFinite(source.z)
      ? { x: source.x, y: 0, z: source.z }
      : null
  );
  return {
    unitId: source.id ?? source.unitId ?? fallback?.unitId ?? null,
    side: source.side ?? fallback?.side ?? null,
    type: source.type ?? fallback?.type ?? null,
    group: source.group ?? fallback?.group ?? null,
    formation: source.formation ?? fallback?.formation ?? null,
    initialPosition: fallback?.initialPosition || position,
    position,
    initialHp: fallback?.initialHp ?? source.hp ?? null,
    maxHp: source.maxHp ?? fallback?.maxHp ?? null,
    dead: Boolean(source.dead),
    observedAt: source.observedAt ?? null
  };
}

function eventTypeFor(stream, eventType, data = {}) {
  if (stream === "decision") {
    if (eventType === "decision_start") return "agent_decision";
    if (eventType.startsWith("command_")) return "command";
    return eventType;
  }
  if (stream === "movement") {
    if (eventType === "movement_sample") return "movement_sample";
    if (eventType.startsWith("movement_task")) return "movement";
    if (eventType.startsWith("squad_movement")) return "movement";
    return eventType;
  }
  if (stream === "synergy") {
    if (eventType === "combat_attack") return data.blocked ? "block" : "attack";
    if (eventType === "charge_started") return "charge";
    if (eventType === "unit_death") return "death";
    if (eventType === "synergy_opportunity_start" ||
      eventType === "synergy_opportunity_end") return "synergy_opportunity";
    if (eventType === "synergy_interaction") return "synergy_interaction";
    if (eventType === "synergy_outcome") return "synergy_outcome";
    return eventType;
  }
  if (stream === "replay") return "replay_snapshot";
  return eventType;
}

function sourceSchemaFor(stream) {
  if (stream === "decision") return "snowfield-adaptive-decision-trace-v1";
  if (stream === "movement") return "snowfield-unit-movement-trace-v1";
  if (stream === "synergy") return "snowfield-synergy-trace-v1";
  return "snowfield-replay-snapshots-v1";
}

function normalizeEvent(stream, event) {
  const data = event.data || {};
  const sourceIdentity =
    event.eventSequence ??
    event.snapshotId ??
    hash({
      eventType: event.eventType,
      simTime: event.simTime,
      simStep: event.simStep,
      data
    });
  return {
    replayEventId: `${stream}:${event.eventType}:${sourceIdentity}`,
    matchId: event.matchId,
    eventType: eventTypeFor(stream, event.eventType, data),
    rawEventType: event.eventType,
    simTime: fixed(event.simTime ?? data.simTime ?? 0, 4),
    simStep: event.simStep ?? data.simStep ?? null,
    eventSequence: event.eventSequence ?? null,
    sourceStream: stream,
    sourceSchemaVersion: sourceSchemaFor(stream),
    decisionId: event.decisionId ?? data.decisionId ?? null,
    commandId: event.commandId ?? data.commandId ?? null,
    squadId: event.squadId ?? data.squadId ?? null,
    unitId: event.unitId ?? data.unitId ?? null,
    movementTaskId:
      event.unitMovementTaskId ?? data.unitMovementTaskId ?? null,
    synergyEventId:
      data.synergyEventId ?? event.synergyEventId ?? null,
    snapshotId: event.snapshotId ?? null,
    data,
    raw: event
  };
}

function firstRecordedWallTime(streams) {
  for (const events of streams) {
    const event = events.find((candidate) =>
      typeof candidate.wallTime === "string" && candidate.wallTime
    );
    if (event) return event.wallTime;
  }
  return null;
}

function buildTracks(movementEvents) {
  const tracks = {};
  for (const event of movementEvents) {
    const taskId = event.unitMovementTaskId;
    if (!taskId) continue;
    const data = event.data || {};
    const track = tracks[taskId] ||= {
      movementTaskId: taskId,
      unitId: event.unitId ?? data.unitId ?? null,
      samples: []
    };
    if (event.eventType === "movement_task_created" && data.startPosition) {
      track.samples.push({
        simTime: fixed(event.simTime, 4),
        simStep: event.simStep,
        position: data.startPosition,
        status: "assigned",
        kind: "start"
      });
    } else if (event.eventType === "movement_sample" && data.position) {
      track.samples.push({
        simTime: fixed(event.simTime, 4),
        simStep: event.simStep,
        position: data.position,
        targetPosition: data.targetPosition || null,
        distance: data.distance ?? null,
        status: data.status || null,
        moved: data.moved ?? null,
        kind: "sample"
      });
    }
  }
  for (const track of Object.values(tracks)) {
    track.samples.sort((first, second) =>
      first.simTime - second.simTime || (first.simStep || 0) - (second.simStep || 0)
    );
  }
  return tracks;
}

function sourceReferences(result) {
  return {
    result: `results/${result.matchId}.json`,
    decisionEvents: result.decisionDiagnostics?.eventsFile || null,
    decisions: result.decisionDiagnostics?.file || null,
    movementEvents: result.movementDiagnostics?.eventsFile || null,
    movementTasks: result.movementDiagnostics?.tasksFile || null,
    synergyEvents: result.synergyDiagnostics?.eventsFile || null,
    synergySummary: result.synergyDiagnostics?.summaryFile || null,
    replayEvents: result.replayDiagnostics?.eventsFile || null,
    replaySummary: result.replayDiagnostics?.summaryFile || null
  };
}

export function buildReplayModel({
  experimentId,
  attemptId,
  result,
  decisionData = null,
  movementData = null,
  synergyData = null,
  replayData = null,
  loadWarnings = []
}) {
  const decisionEvents = decisionData?.events || [];
  const movementEvents = movementData?.events || [];
  const synergyEvents = synergyData?.events || [];
  const replayEvents = replayData?.events || [];
  const snapshots = (replayData?.summary?.snapshots || []).slice().sort((first, second) =>
    first.simTime - second.simTime || first.simStep - second.simStep
  );
  const unitsById = new Map();
  for (const unit of result.finalUnits || []) {
    unitsById.set(unit.id, normalizeUnit(unit));
  }
  for (const task of Object.values(movementData?.tasks?.tasks || {})) {
    if (task.unitId == null) continue;
    const existing = unitsById.get(task.unitId);
    unitsById.set(task.unitId, normalizeUnit({
      id: task.unitId,
      side: task.side,
      type: task.unitType,
      group: null,
      formation: null,
      position: task.startPosition || null,
      hp: null,
      maxHp: null,
      dead: false
    }, existing));
  }
  if (snapshots[0]?.units) {
    for (const unit of snapshots[0].units) {
      unitsById.set(unit.id, normalizeUnit(unit, unitsById.get(unit.id)));
    }
  }
  const tracks = buildTracks(movementEvents);
  for (const track of Object.values(tracks)) {
    const unit = unitsById.get(track.unitId);
    if (unit && track.samples.length && !unit.initialPosition) {
      unit.initialPosition = track.samples[0].position;
    }
  }
  const events = [
    normalizeEvent("match", {
      eventSequence: null,
      matchId: result.matchId,
      eventType: "battle_start",
      simTime: 0,
      simStep: 0,
      data: { derivedFrom: "result" }
    }),
    ...decisionEvents.map((event) => normalizeEvent("decision", event)),
    ...movementEvents.map((event) => normalizeEvent("movement", event)),
    ...synergyEvents.map((event) => normalizeEvent("synergy", event)),
    ...replayEvents.map((event) => normalizeEvent("replay", event)),
    normalizeEvent("match", {
      eventSequence: null,
      matchId: result.matchId,
      eventType: "battle_end",
      simTime: result.actualSimulationTime,
      simStep: result.actualSteps,
      data: {
        derivedFrom: "result",
        terminationReason: result.terminationReason,
        outcome: result.outcome
      }
    })
  ].sort((first, second) =>
    first.simTime - second.simTime ||
    (first.simStep ?? 0) - (second.simStep ?? 0) ||
    first.sourceStream.localeCompare(second.sourceStream) ||
    (first.eventSequence ?? 0) - (second.eventSequence ?? 0)
  );
  for (const event of events) {
    if (event.unitId == null || unitsById.has(event.unitId)) continue;
    unitsById.set(event.unitId, {
      unitId: event.unitId,
      side: event.data?.side || null,
      type: event.data?.unitType || event.data?.attackerType || null,
      group: null,
      formation: null,
      initialPosition: event.data?.startPosition || event.data?.position || null,
      position: null,
      initialHp: null,
      maxHp: null,
      dead: Boolean(event.data?.dead),
      observedAt: null
    });
  }
  const capabilities = [];
  if (decisionEvents.length) capabilities.push("event_complete");
  if (snapshots.length > 1) {
    capabilities.push("state_complete", "sampled_state", "approximate_interpolation");
  } else {
    capabilities.push("partial_replay");
    if (Object.values(tracks).some((track) => track.samples.length)) {
      capabilities.push("sampled_state");
    }
  }
  const warnings = [...loadWarnings];
  if (!snapshots.length) warnings.push("full_battlefield_snapshots_missing");
  if (!decisionEvents.length) warnings.push("decision_events_missing");
  if (!movementEvents.length) warnings.push("movement_events_missing");
  if (!synergyEvents.length) warnings.push("synergy_events_missing");
  if ([...unitsById.values()].some((unit) => unit.side == null)) {
    warnings.push("some_event_units_have_incomplete_metadata");
  }
  const manifest = {
    replaySchemaVersion: REPLAY_SCHEMA_VERSION,
    matchId: result.matchId,
    experimentId,
    attemptId,
    configVersion: result.configVersion,
    engineRevision: result.engineRevision,
    playerStrategy: result.sides.player,
    enemyStrategy: result.sides.enemy,
    seed: result.seed,
    requestedDuration: result.requestedDuration,
    actualDuration: result.actualSimulationTime,
    actualSteps: result.actualSteps,
    terminationReason: result.terminationReason,
    outcome: result.outcome,
    outcomeBasis: result.outcomeBasis,
    diagnostics: {
      m2: Boolean(result.decisionDiagnostics?.enabled),
      m3: Boolean(result.movementDiagnostics?.enabled),
      m4: Boolean(result.synergyDiagnostics?.enabled),
      m6Snapshots: Boolean(result.replayDiagnostics?.enabled)
    },
    snapshotIntervalSeconds:
      result.replayDiagnostics?.snapshotIntervalSeconds || null,
    generatedAt: firstRecordedWallTime([
      replayEvents,
      decisionEvents,
      movementEvents,
      synergyEvents
    ]),
    sourceFiles: sourceReferences(result),
    capabilities,
    warnings
  };
  const replayId = hash({
    matchId: result.matchId,
    attemptId,
    schema: REPLAY_SCHEMA_VERSION,
    snapshots: snapshots.length,
    decisionEvents: decisionEvents.length,
    movementEvents: movementEvents.length,
    synergyEvents: synergyEvents.length
  }).slice(0, 32);
  const model = {
    format: REPLAY_SCHEMA_VERSION,
    manifest: { ...manifest, replayId },
    units: [...unitsById.values()].filter((unit) => unit.unitId != null),
    snapshots,
    events,
    decisions: decisionData?.trace?.decisions || [],
    commands: Object.values(decisionData?.trace?.commands || {}),
    movementTasks: Object.values(movementData?.tasks?.tasks || {}),
    interactions: synergyData?.summary?.interactions || [],
    opportunities: synergyData?.summary?.opportunities || [],
    tracks,
    result: {
      survivors: result.survivors,
      lossesByType: result.lossesByType,
      remainingHp: result.remainingHp,
      damage: result.damage,
      strategyStats: null
    },
    integrity: {
      counts: {
        units: unitsById.size,
        snapshots: snapshots.length,
        normalizedEvents: events.length,
        decisionEvents: decisionEvents.length,
        movementEvents: movementEvents.length,
        synergyEvents: synergyEvents.length
      },
      warnings,
      checksum: null
    }
  };
  model.integrity.checksum = hash(integrityPayload(model));
  return model;
}

export function validateReplayModel(model) {
  const errors = [];
  if (model?.format !== REPLAY_SCHEMA_VERSION) {
    errors.push(`unsupported replay schema: ${model?.format || "missing"}`);
    return { ok: false, errors };
  }
  const matchId = model.manifest?.matchId;
  if (!matchId) errors.push("manifest matchId missing");
  for (const field of ["events", "units", "snapshots"]) {
    if (!Array.isArray(model[field])) errors.push(`${field} must be an array`);
  }
  if (errors.length) return { ok: false, errors };
  if (model.events.some((event) => event.matchId !== matchId)) {
    errors.push("normalized event matchId mismatch");
  }
  const units = new Set(model.units.map((unit) => unit.unitId));
  const decisions = new Set(model.decisions?.map((decision) => decision.decisionId));
  const commands = new Set(model.commands?.map((command) => command.commandId));
  const movementTasks = new Set(model.movementTasks?.map((task) =>
    task.unitMovementTaskId
  ));
  const synergyEvents = new Set([
    ...(model.opportunities || []).map((event) => event.synergyEventId),
    ...(model.interactions || []).map((event) => event.synergyEventId)
  ]);
  const eventIds = new Set();
  const streamSequences = new Set();
  let previousEventOrder = -Infinity;
  for (const event of model.events) {
    if (eventIds.has(event.replayEventId)) {
      errors.push(`duplicate normalized event id: ${event.replayEventId}`);
    }
    eventIds.add(event.replayEventId);
    if (event.eventSequence != null) {
      const scope = `${event.sourceStream}:${event.eventSequence}`;
      if (streamSequences.has(scope)) {
        errors.push(`duplicate source event sequence: ${scope}`);
      }
      streamSequences.add(scope);
    }
    if (event.unitId != null && !units.has(event.unitId)) {
      errors.push(`event unit missing: ${event.unitId}`);
      break;
    }
    if (event.decisionId != null && !decisions.has(event.decisionId)) {
      errors.push(`event decision missing: ${event.decisionId}`);
      break;
    }
    if (event.commandId != null && !commands.has(event.commandId)) {
      errors.push(`event command missing: ${event.commandId}`);
      break;
    }
    if (event.movementTaskId != null && !movementTasks.has(event.movementTaskId)) {
      errors.push(`event movement task missing: ${event.movementTaskId}`);
      break;
    }
    if (event.synergyEventId != null && !synergyEvents.has(event.synergyEventId)) {
      errors.push(`event synergy missing: ${event.synergyEventId}`);
      break;
    }
    const order = event.simTime * 1_000_000 + (event.simStep || 0);
    if (order < previousEventOrder) errors.push("normalized event order invalid");
    previousEventOrder = order;
  }
  const snapshotIds = new Set();
  let previous = -Infinity;
  for (const snapshot of model.snapshots) {
    if (snapshot.matchId && snapshot.matchId !== matchId) {
      errors.push(`snapshot matchId mismatch: ${snapshot.snapshotId}`);
    }
    if (snapshotIds.has(snapshot.snapshotId)) errors.push("duplicate snapshotId");
    snapshotIds.add(snapshot.snapshotId);
    if (snapshot.simTime < previous) errors.push("snapshot order invalid");
    if (snapshot.simTime > model.manifest.actualDuration + 0.02) {
      errors.push(`snapshot outside match duration: ${snapshot.snapshotId}`);
    }
    previous = snapshot.simTime;
  }
  if (model.integrity?.counts) {
    const expected = {
      units: model.units.length,
      snapshots: model.snapshots.length,
      normalizedEvents: model.events.length
    };
    for (const [field, value] of Object.entries(expected)) {
      if (model.integrity.counts[field] !== value) {
        errors.push(`integrity count mismatch: ${field}`);
      }
    }
  }
  const checksum = hash(integrityPayload(model));
  if (checksum !== model.integrity.checksum) errors.push("replay checksum mismatch");
  return { ok: errors.length === 0, errors };
}
