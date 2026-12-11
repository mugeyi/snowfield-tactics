export const EVENT_GROUPS = Object.freeze({
  command: [
    "command",
    "decision_complete",
    "decision_final_summary",
    "decision_result_snapshot"
  ],
  movement: [
    "movement",
    "movement_sample"
  ],
  attack: [
    "attack",
    "block",
    "charge"
  ],
  damage: [
    "death"
  ],
  synergy: [
    "synergy_opportunity",
    "synergy_interaction",
    "synergy_outcome"
  ],
  decision: [
    "agent_decision"
  ],
  keyframe: [
    "replay_snapshot"
  ]
});

export const KEY_EVENT_TYPES = Object.freeze(new Set([
  "agent_decision",
  "command",
  "movement",
  "attack",
  "death",
  "synergy_interaction",
  "synergy_outcome",
  "battle_end"
]));

function eventUnitIds(event) {
  const ids = new Set();
  if (event.unitId != null) ids.add(event.unitId);
  const data = event.data || {};
  for (const value of [
    data.unitId,
    data.attackerId,
    data.targetId,
    data.killerId,
    data.primaryTargetId
  ]) {
    if (value != null) ids.add(value);
  }
  for (const key of [
    "unitIds",
    "affectedUnitIds",
    "participatingUnitIds",
    "participantIds"
  ]) {
    if (Array.isArray(data[key])) {
      for (const id of data[key]) ids.add(id);
    }
  }
  return [...ids];
}

export function eventMatches(event, filters = {}) {
  if (filters.type) {
    const accepted = EVENT_GROUPS[filters.type] || [filters.type];
    if (!accepted.includes(event.eventType)) return false;
  }
  if (filters.side) {
    const data = event.data || {};
    const side = data.side || data.attackerSide || data.targetSide || null;
    if (side !== filters.side) return false;
  }
  if (filters.unitId != null) {
    if (!eventUnitIds(event).includes(Number(filters.unitId))) return false;
  }
  if (filters.squadId && event.squadId !== filters.squadId &&
      !event.data?.squadIds?.includes(filters.squadId)) return false;
  if (filters.commandId && event.commandId !== filters.commandId) return false;
  if (filters.decisionId && event.decisionId !== filters.decisionId) return false;
  return true;
}

export function filterEvents(events, filters = {}) {
  return events.filter((event) => eventMatches(event, filters));
}

export function keyEvents(events) {
  return events.filter((event) => KEY_EVENT_TYPES.has(event.eventType));
}

export function groupEventsByTime(events, precision = 4) {
  const groups = [];
  for (const event of events) {
    const time = Number(event.simTime.toFixed(precision));
    const last = groups.at(-1);
    if (last && last.simTime === time) last.events.push(event);
    else groups.push({ simTime: time, events: [event] });
  }
  return groups;
}

export function pageEvents(events, { page = 1, pageSize = 50 } = {}) {
  const safeSize = Math.max(1, Math.min(250, Number(pageSize) || 50));
  const pageCount = Math.max(1, Math.ceil(events.length / safeSize));
  const safePage = Math.max(1, Math.min(pageCount, Number(page) || 1));
  const start = (safePage - 1) * safeSize;
  return {
    items: events.slice(start, start + safeSize),
    page: safePage,
    pageCount,
    total: events.length,
    start
  };
}

export function eventsForUnit(events, unitId) {
  return events.filter((event) => eventMatches(event, { unitId }));
}

export function eventsForCommand(events, commandId) {
  return events.filter((event) => event.commandId === commandId);
}

export function eventUnits(event) {
  return eventUnitIds(event);
}
