function interpolate(first, second, alpha) {
  return first + (second - first) * alpha;
}

function positionBetween(first, second, alpha) {
  if (!first?.position && !second?.position) return null;
  if (!first?.position) return second.position;
  if (!second?.position) return first.position;
  return {
    x: interpolate(first.position.x, second.position.x, alpha),
    y: interpolate(first.position.y || 0, second.position.y || 0, alpha),
    z: interpolate(first.position.z, second.position.z, alpha)
  };
}

function trackStateAt(track, time) {
  const samples = track.samples;
  if (!samples.length) return null;
  if (time < samples[0].simTime - 0.0001) {
    return null;
  }
  if (time <= samples[0].simTime) {
    return {
      ...samples[0],
      approximate: false,
      sampledAt: samples[0].simTime,
      stale: false
    };
  }
  for (let index = 1; index < samples.length; index += 1) {
    const next = samples[index];
    if (time <= next.simTime) {
      const previous = samples[index - 1];
      const span = next.simTime - previous.simTime;
      const alpha = span > 0
        ? Math.max(0, Math.min(1, (time - previous.simTime) / span))
        : 0;
      return {
        ...previous,
        position: positionBetween(previous, next, alpha),
        approximate: alpha > 0 && alpha < 1,
        leftSampleTime: previous.simTime,
        rightSampleTime: next.simTime,
        sampledAt: previous.simTime,
        stale: false
      };
    }
  }
  const last = samples.at(-1);
  return {
    ...last,
    approximate: false,
    sampledAt: last.simTime,
    stale: time - last.simTime > 0.75
  };
}

export class ReplayState {
  constructor(model) {
    this.model = model;
    this.snapshots = [...(model.snapshots || [])].sort((first, second) =>
      first.simTime - second.simTime
    );
    this.unitById = new Map(model.units.map((unit) => [unit.unitId, unit]));
    this.tracksByUnit = new Map();
    for (const track of Object.values(model.tracks || {})) {
      if (track.unitId == null) continue;
      const existing = this.tracksByUnit.get(track.unitId) || [];
      existing.push(track);
      this.tracksByUnit.set(track.unitId, existing);
    }
  }

  summaryAt(time) {
    const state = this.stateAt(time);
    const sides = {};
    for (const side of ["player", "enemy"]) {
      const units = state.units.filter((unit) => unit.side === side);
      sides[side] = {
        alive: units.filter((unit) => !unit.dead).length,
        hp: Number(units
          .filter((unit) => !unit.dead)
          .reduce((sum, unit) => sum + (unit.hp || 0), 0)
          .toFixed(1)),
        observed: units.filter((unit) => unit.position).length,
        total: units.length
      };
    }
    return sides;
  }

  stateAt(time) {
    const safeTime = Math.max(0, Number(time) || 0);
    if (this.snapshots.length >= 2) {
      if (safeTime <= this.snapshots[0].simTime) {
        return {
          ...this.snapshotState(this.snapshots[0]),
          exact: safeTime === this.snapshots[0].simTime,
          approximate: false,
          snapshotId: this.snapshots[0].snapshotId
        };
      }
      for (let index = 1; index < this.snapshots.length; index += 1) {
        const next = this.snapshots[index];
        if (safeTime <= next.simTime) {
          const previous = this.snapshots[index - 1];
          const span = next.simTime - previous.simTime;
          const alpha = span > 0
            ? Math.max(0, Math.min(1, (safeTime - previous.simTime) / span))
            : 0;
          if (alpha === 0) {
            return {
              ...this.snapshotState(previous),
              exact: true,
              approximate: false,
              snapshotId: previous.snapshotId
            };
          }
          if (alpha === 1) {
            return {
              ...this.snapshotState(next),
              exact: true,
              approximate: false,
              snapshotId: next.snapshotId
            };
          }
          return this.interpolateSnapshots(previous, next, alpha);
        }
      }
      const last = this.snapshots.at(-1);
      return {
        ...this.snapshotState(last),
        exact: safeTime === last.simTime,
        approximate: false,
        snapshotId: last.snapshotId
      };
    }
    return this.partialStateAt(safeTime);
  }

  snapshotState(snapshot) {
    return {
      simTime: snapshot.simTime,
      simStep: snapshot.simStep,
      source: "keyframe",
      exact: true,
      approximate: false,
      units: snapshot.units.map((unit) => ({
        ...unit,
        unitId: unit.unitId ?? unit.id,
        position: unit.position || null,
        sampledAt: snapshot.simTime
      }))
    };
  }

  interpolateSnapshots(previous, next, alpha) {
    const nextById = new Map(next.units.map((unit) => [unit.id, unit]));
    return {
      simTime: interpolate(previous.simTime, next.simTime, alpha),
      simStep: Math.round(interpolate(previous.simStep, next.simStep, alpha)),
      source: "interpolated_keyframes",
      exact: false,
      approximate: true,
      leftSnapshotId: previous.snapshotId,
      rightSnapshotId: next.snapshotId,
      alpha,
      units: previous.units.map((unit) => {
        const target = nextById.get(unit.id) || unit;
        return {
          ...unit,
          unitId: unit.unitId ?? unit.id,
          position: positionBetween(unit, target, alpha),
          hp: interpolate(unit.hp, target.hp, alpha),
          dead: unit.dead || target.dead,
          sampledAt: unit.dead ? previous.simTime : null
        };
      })
    };
  }

  partialStateAt(time) {
    const units = this.model.units.map((unit) => {
      const tracks = this.tracksByUnit.get(unit.unitId) || [];
      const sampled = tracks
        .map((track) => trackStateAt(track, time))
        .filter(Boolean)
        .sort((first, second) =>
          (second.simTime || 0) - (first.simTime || 0)
        )[0] || null;
      const position = sampled?.position || null;
      return {
        ...unit,
        position,
        sampledAt: position ? sampled.sampledAt ?? sampled.simTime : null,
        observed: Boolean(position),
        approximate: Boolean(sampled?.approximate),
        stale: Boolean(sampled?.stale),
        currentOrder: null
      };
    });
    return {
      simTime: time,
      simStep: null,
      source: "partial_movement_samples",
      exact: false,
      approximate: units.some((unit) => unit.approximate),
      units
    };
  }
}

export function eventsInWindow(events, time, radius = 0.25) {
  return events.filter((event) =>
    Math.abs(event.simTime - time) <= radius
  );
}

export function nextEvent(events, time, direction = 1, predicate = () => true) {
  const candidates = events.filter(predicate);
  if (direction > 0) {
    return candidates.find((event) => event.simTime > time + 0.0001) || null;
  }
  return [...candidates].reverse().find((event) =>
    event.simTime < time - 0.0001
  ) || null;
}
