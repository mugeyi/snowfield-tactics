export const meta = {
  id: "async-fixture",
  name: "Async Fixture",
  version: "1.0.0"
};

export async function decide(snapshot) {
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
  return {
    commands: [
      {
        type: "order",
        group: "commander",
        action: "move",
        priority: 5,
        target: {
          x: 0,
          z: snapshot.controlledSide === "player" ? 20 : -20
        }
      },
      {
        type: "order",
        group: "infantry",
        action: "hold",
        priority: 4
      }
    ]
  };
}
