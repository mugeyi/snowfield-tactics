export const REPLAY_SPEEDS = Object.freeze([0.25, 0.5, 1, 2, 4, 8]);
export const KEY_EVENT_TYPES = new Set([
  "agent_decision",
  "attack",
  "death",
  "synergy_interaction",
  "synergy_outcome",
  "battle_end"
]);

export class ReplayController {
  constructor({ duration, events = [] }) {
    this.duration = Math.max(0, Number(duration) || 0);
    this.events = events;
    this.time = 0;
    this.speed = 1;
    this.playing = false;
  }

  play() {
    if (this.time >= this.duration) this.time = 0;
    this.playing = true;
  }

  pause() {
    this.playing = false;
  }

  reset() {
    this.playing = false;
    this.time = 0;
  }

  seek(time) {
    this.time = Math.max(0, Math.min(this.duration, Number(time) || 0));
    return this.time;
  }

  setSpeed(speed) {
    const value = Number(speed);
    if (!REPLAY_SPEEDS.includes(value)) {
      throw new Error(`unsupported replay speed: ${speed}`);
    }
    this.speed = value;
  }

  tick(deltaSeconds) {
    if (!this.playing) return this.time;
    this.time = Math.min(
      this.duration,
      this.time + Math.max(0, Number(deltaSeconds) || 0) * this.speed
    );
    if (this.time >= this.duration) this.playing = false;
    return this.time;
  }

  stepEvent(direction = 1, keyOnly = false) {
    const predicate = keyOnly
      ? (event) => KEY_EVENT_TYPES.has(event.eventType)
      : () => true;
    const sorted = this.events.filter(predicate);
    const event = direction > 0
      ? sorted.find((candidate) => candidate.simTime > this.time + 0.0001)
      : [...sorted].reverse().find((candidate) =>
          candidate.simTime < this.time - 0.0001
        );
    if (event) this.seek(event.simTime);
    return event || null;
  }

  toEnd() {
    this.seek(this.duration);
  }
}
