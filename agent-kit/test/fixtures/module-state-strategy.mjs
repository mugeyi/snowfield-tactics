// Test-only fixture. Not an official strategy.
// Records module-level and context.memory counters into an optional global log
// so isolation tests can verify per-side and per-match module state.
let moduleCalls = 0;

export const meta = {
  id: "evaluator-test-module-state",
  name: "Evaluator Test Module State",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Test fixture with module-level mutable state.",
};

export function decide(snapshot, context) {
  moduleCalls += 1;
  const memory = context.memory || {};
  const log = globalThis.__SNOWFIELD_TEST_LOG__;
  if (Array.isArray(log)) {
    log.push({
      side: snapshot.controlledSide,
      simulationTick: snapshot.simulationTick,
      decisionNumber: context.decisionNumber,
      moduleCalls,
      memoryCallsBefore: memory.calls || 0,
    });
  }
  memory.calls = (memory.calls || 0) + 1;
  return { commands: [], memory };
}
