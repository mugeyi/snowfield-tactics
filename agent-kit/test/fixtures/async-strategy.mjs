// Test-only fixture. Not an official strategy.
// Returns a Promise and must be marked unsupported by the trusted evaluator.
export const meta = {
  id: "evaluator-test-async",
  name: "Evaluator Test Async",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Test fixture with async decide.",
};

export async function decide(snapshot, context) {
  return { commands: [], memory: context.memory };
}
