// Test-only fixture. Not an official strategy.
// Synchronous, deterministic, never issues commands.
export const meta = {
  id: "evaluator-test-noop",
  name: "Evaluator Test No-op",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Test fixture that returns no orders.",
};

export function decide(snapshot, context) {
  return { commands: [], memory: context.memory };
}
