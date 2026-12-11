# Snowfield Agent Development Guide

Every Agent is a separate process. The game server does not import or `eval` uploaded strategy source. Since V0.3.3 it can spawn a verified strategy in a separate Agent child process after the user explicitly confirms that custom code runs with local Node.js permissions.

## Official Agents

```powershell
node agents/runtime/run-agent.mjs --strategy=defensive --side=player --agent-id=defensive-player
node agents/runtime/run-agent.mjs --strategy=aggressive --side=enemy --agent-id=aggressive-enemy
node agents/runtime/run-agent.mjs --strategy=evasive --side=enemy --agent-id=evasive-enemy
node agents/runtime/run-agent.mjs --strategy=advanced --side=player --agent-id=advanced-commander
node agents/runtime/run-agent.mjs --strategy=adaptive-v2 --side=player --agent-id=adaptive-commander
```

Options:

- `--api=http://127.0.0.1:4173`
- `--side=player|enemy`
- `--strategy=defensive|aggressive|evasive`
- `--strategy=advanced` (Agent V2 unit and squad protocol)
- `--strategy=defensive-v2|aggressive-v2|evasive-v2|apex-v2|adaptive-v2`
- `--strategy-module=./relative/path.mjs`
- `--agent-id=unique-id`
- `--name=display-name`
- `--decision-ms=1200`
- `--request-timeout-ms=3000`
- `--token-file=./agent-token.txt`
- `--once`

The runtime registers, reads the V1 snapshot, calls the strategy, submits a command batch, heartbeats, handles reconnects, and disconnects on `SIGINT`/`SIGTERM`. Use a token file when the process must reconnect after a crash. An Agent ID cannot recover its token without the original token or an administrator-issued rotation.

Strategies may return a Promise. The runtime awaits it with a configurable timeout; the game server keeps simulating and the last accepted orders remain active while the decision is pending. A strategy can set `meta.protocolVersion = 2`; otherwise the runtime uses V1.

## Custom strategy

A strategy module exports metadata and a `decide` function:

```js
export const meta = {
  id: "my-agent",
  name: "My Agent",
  version: "1.0.0"
};

export function decide(snapshot, context) {
  const side = snapshot.controlledSide;
  return {
    commands: [
      {
        type: "order",
        group: "infantry",
        action: "hold",
        priority: 2
      },
      {
        type: "formation",
        group: "archer",
        formation: "line",
        priority: 1
      }
    ],
    memory: {
      ...context.memory,
      lastBattleId: snapshot.battleId
    }
  };
}
```

Run it explicitly:

```powershell
node agents/runtime/run-agent.mjs `
  --strategy-module=./my-agent.mjs `
  --side=enemy `
  --agent-id=my-agent-1
```

For a V2 strategy, `decide(snapshot, context)` receives unit IDs and current unit control state, and can return `unit_order`, `unit_formation`, `squad_create`, `squad_update`, `squad_delete` and `squad_order` commands. See `docs/AGENT_PROTOCOL_V2.md`.

Or use the webpage `Agent` center. Uploads are stored under a server-generated ID and are not executed during upload. A custom strategy starts only after the first-run execution-risk confirmation. Uploading a `.mjs` file does not make it a sandboxed program.

The strategy receives a plain JSON snapshot. It must not access engine internals, modify units, or assume private opponent information. V0.3 intentionally gives both sides the same full battlefield observation.

See `docs/AGENT_PROTOCOL_V1.md` for the complete protocol and `agents/examples/example-counter-bot.mjs` for a minimal implementation.
