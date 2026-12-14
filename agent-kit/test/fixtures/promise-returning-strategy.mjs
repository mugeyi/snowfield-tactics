// Test-only fixture. Not an official strategy.
// Synchronous function that returns a Promise; the evaluator must detect the
// runtime thenable, not only the AsyncFunction declaration form.
export const meta = {
  id: "evaluator-test-promise",
  name: "Evaluator Test Promise",
  version: "1.0.0",
  protocolVersion: 2,
  description: "Test fixture that returns a Promise from a sync function.",
};

export function decide(snapshot, context) {
  return Promise.resolve({ commands: [], memory: context.memory });
}
