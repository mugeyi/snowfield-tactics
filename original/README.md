# Snowfield Tactics / 雪原兵符 V0.6.0

A minimal 3D battle simulation built around stick figures, a blank white field,
budget-based army construction, formation orders, direct commander movement,
and V1/V2 HTTP control APIs for external agents.

Agent V2 gives external programs the same unit-level foundation used by player
mouse selection. V0.6.0 adds resumable paired experiments, decision and command
tracing, movement-task diagnosis, cross-unit synergy analysis, a unified
high-throughput telemetry pipeline, an interactive battle replay system, and an
independently validated adaptive-commander improvement. Agent V1 remains fully
available and the battlefield rules remain compatible with V0.5.0.

## Run

```powershell
cd <project-root>
node server.mjs
```

Open `http://127.0.0.1:4173`.

On Windows, double-click `start-snowfield.cmd` instead. It starts the local server and opens the browser, so normal Agent management needs no terminal or Node.js command.

Three.js `0.180.0` is vendored under `vendor/three.module.js` and `vendor/three.core.js`, so the battlefield does not depend on a CDN at startup.

## Controls

- `W A S D`: move the commander
- `Shift`: sprint
- Mouse wheel: zoom
- Right mouse drag: orbit camera
- `1`: infantry charge
- `2`: archers loose
- `3`: infantry hold
- `4`: cavalry flank
- `5`: follow commander
- `6`: regroup
- `Esc`: pause or release the pointer
- `F`: focus selected troops, or the commander when nothing is selected
- `Home`: reset to the default battlefield view
- Right drag: rotate camera
- Middle drag: pan camera
- Mouse wheel: zoom
- Left click/drag: select friendly soldiers
- Shift click/drag: add or toggle selection
- `Ctrl+1..4`: save current selection as a temporary formation
- `1..4`: recall an existing formation, otherwise preserve the original quick-order shortcut

The commander moves on player input and chooses nearby enemies automatically. The player never directly controls individual attacks.

## Field command

The camera can follow the commander, remain fully free, or follow the center of the selected troops. WASD continues to move the commander in every camera mode.

Select friendly soldiers, then use the contextual panel for:

- Move, advance, attack-move, retreat, hold, follow and regroup
- Charge, flank, focus target, pursue, protect ally and defend area
- Prioritize an enemy type
- Volley, continuous fire and ceasefire
- Line, wedge, square and loose formations

Commands that need a location or unit enter a targeting state; click the battlefield or a valid unit, or press Escape to cancel.

When the player side is controlled by CPU or an Agent, the default mode is observation. Enable temporary manual takeover to command selected soldiers without replacing the controller for the rest of the army. Restoring control removes their player lock and returns them to the CPU/Agent order stream.

## Agent API

The recommended V0.3 protocol is documented in [docs/AGENT_PROTOCOL_V1.md](docs/AGENT_PROTOCOL_V1.md). Three official Agents run as separate processes:

```powershell
node agents/runtime/run-agent.mjs --strategy=defensive --side=player --agent-id=defensive-player
node agents/runtime/run-agent.mjs --strategy=aggressive --side=enemy --agent-id=aggressive-enemy
node agents/runtime/run-agent.mjs --strategy=evasive --side=enemy --agent-id=evasive-enemy
node agents/runtime/run-agent.mjs --strategy=apex --side=player --agent-id=apex-commander
node agents/runtime/run-agent.mjs --strategy=advanced --side=player --agent-id=advanced-commander
node agents/runtime/run-agent.mjs --strategy=defensive-v2 --side=player --agent-id=defensive-v2
```

Start a battle, switch the desired side to `托管 / API`, and the UI will list and bind registered Agent instances. You may run two independent Agents simultaneously on opposite sides.

### Web Agent management

Open `Agent` in the top bar to use the browser management center:

- Upload, replace and delete `.mjs` strategies.
- Launch built-in Defensive, Aggressive, Evasive and Apex Commander strategies.
- Launch the V2 Advanced Squad Commander and uploaded V1/V2 strategies.
- Launch five advanced V2 commanders: Defensive, Aggressive, Evasive, Apex and Adaptive.
- Launch a custom strategy only after an explicit local-code execution warning.
- Run multiple independent Agent processes with separate PIDs and decisions.
- Stop and restart individual processes and inspect stdout, stderr, heartbeats, decision counts and errors.
- Bind one live Agent to each side; the selected side switches to external control.

Uploading stores and syntax-checks a strategy but does not execute it. Starting custom code explicitly uses a Node.js child process with the current user's permissions. It is not a security sandbox.

Use `--token-file=./agent-token.txt` when the Agent must reconnect after a process restart. An existing Agent ID cannot reclaim its token without that token or an administrator rotation.

The local server exposes:

- `GET /api/health`
- `GET /api/state`
- `POST /api/session`
- `POST /api/orders`
- browser-to-server state at `POST /api/state`
- `POST /api/agent/v1/register`
- `GET /api/agent/v1/state`
- `POST /api/agent/v1/orders`
- `POST /api/agent/v1/heartbeat`
- `POST /api/agent/v1/disconnect`
- `GET /api/agent/v1/sessions`
- `POST /api/agent/v1/bind`
- `POST /api/agent/v2/register`, `GET /api/agent/v2/state`
- `POST /api/agent/v2/orders`, `POST /api/agent/v2/heartbeat`
- `POST /api/agent/v2/disconnect`
- `GET /api/admin/agents/strategies`, `POST /api/admin/agents/strategies`
- `PUT|DELETE /api/admin/agents/strategies/:id`
- `GET|POST /api/admin/agents/instances`
- `POST /api/admin/agents/instances/:id/stop|restart`
- `GET /api/admin/agents/instances/:id/logs`
- `POST /api/admin/agents/bind`
- `POST /api/replays`, `GET /api/replays`, `GET /api/replays/:id`

Browser and legacy write APIs require the local control key obtained from `GET /api/capabilities`; CORS is restricted to the local game origin. Management APIs additionally require the same-origin management capability and JSON CSRF headers. Agent bearer tokens are never returned to the browser or written to management logs. To enable administrator token rotation, start the server with an administrator key:

```powershell
$env:SNOWFIELD_ADMIN_KEY = "replace-with-a-long-random-secret"
node server.mjs
```

Orders are consumed by the game through the same bridge used by the included external agent.

```js
await fetch("http://127.0.0.1:4173/api/orders", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    type: "order",
    side: "enemy",
    group: "cavalry",
    action: "flank"
  })
});
```

Supported groups:

- `all`
- `infantry`
- `cavalry`
- `spear`
- `sword`
- `archer`
- `lancer`
- `horsearcher`

Supported actions:

- `charge`
- `line`
- `hold`
- `skirmish`
- `flank`
- `focus`
- `follow`
- `regroup`
- `volley`
- `ceasefire`

Other control messages:

```js
{ "type": "setcontrol", "side": "enemy", "mode": "external" }
{ "type": "setcontrol", "side": "enemy", "mode": "cpu" }
{ "type": "formation", "side": "enemy", "group": "infantry", "formation": "wedge" }
{ "type": "order", "side": "enemy", "group": "all", "action": "regroup", "target": { "x": 0, "z": -20 } }
{ "type": "order", "side": "player", "group": "archer", "action": "volley", "target": { "x": 0, "z": -20, "priority": "cavalry", "radius": 18 } }
{ "type": "order", "side": "player", "group": "archer", "action": "ceasefire" }
```

Run the example agent in another terminal:

```powershell
node external-agent.mjs
```

An agent-written battle system only needs to read state, decide, and post orders. It can control either `enemy` or `player`.

### Agent V2 unit and squad commands

V2 registration uses the same Bearer Token, side binding and rate limits as V1:

```javascript
await fetch("http://127.0.0.1:4173/api/agent/v2/register", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-snowfield-protocol": "2"
  },
  body: JSON.stringify({
    protocolVersion: 2,
    agentId: "squad-agent",
    side: "player",
    strategy: "advanced-squad-commander"
  })
});
```

`GET /api/agent/v2/state` adds exact unit IDs, current order/version/source, manual-control locks, squad IDs, formation targets, facing and full control state. A V2 batch can move different unit sets independently:

```javascript
await fetch("http://127.0.0.1:4173/api/agent/v2/orders", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-snowfield-protocol": "2",
    authorization: `Bearer ${token}`
  },
  body: JSON.stringify({
    protocolVersion: 2,
    battleId,
    batchId: "decision-001",
    commands: [
      {
        clientOrderId: "spears-advance",
        type: "unit_order",
        unitIds: [1, 2, 3],
        action: "advance",
        target: { x: 10, z: 8 }
      },
      {
        clientOrderId: "archers-fire",
        type: "unit_order",
        unitIds: [20, 21, 22],
        action: "volley",
        target: { x: 0, z: -18, priority: "lancer", radius: 18 }
      },
      {
        clientOrderId: "mixed-square",
        type: "unit_formation",
        unitIds: [1, 2, 3, 20, 21, 22],
        formation: "square"
      }
    ]
  })
});
```

V2 batches are atomic: one invalid member rejects the whole batch. A successful HTTP `202` means the commands are queued, not yet executed in the browser. Use the next V2 state snapshot to confirm unit orders, positions and squad state.

Persistent squads use `squad_create`, `squad_update`, `squad_delete` and `squad_order`. Squads are private to the Agent ID that created them and are cleared for a new battle.

V2 also controls the Agent's own commander without mixing V1 and V2 routes:

```json
{
  "clientOrderId": "commander-move-1",
  "type": "commander_order",
  "commanderId": 1,
  "action": "move",
  "target": { "x": 5, "z": 28 }
}
```

Supported actions are `move`, `hold`, `follow` and `regroup`. Commander
commands may be mixed with unit and squad commands in one V2 batch, but a batch
may contain at most one commander command.

See [Agent V2 protocol](docs/AGENT_PROTOCOL_V2.md) for all fields, actions and errors.

### Ordered delivery

Every accepted command receives a server-generated `sequence` and a `session` identifier. Client-provided `id` values are preserved but never used for queue ordering.

```text
GET /api/orders?after=25&limit=25
```

The response shape remains compatible and adds delivery metadata:

```json
{
  "orders": [],
  "cursor": 50,
  "latestSequence": 73,
  "oldestSequence": 26,
  "session": "session-4"
}
```

`cursor` means "last command actually delivered in this page", not the server's newest command. Clients should pass it as the next `after` value. `latestSequence` is informational and must not be assigned directly to the cursor.

The browser starts each battle with `POST /api/session`. That clears commands from earlier battles and returns the active session. Orders posted for the new battle are accepted normally. If the bounded command history is full, the server rejects new commands with HTTP `507` instead of silently discarding pending ones.

## Browser API

The page exposes `window.Snowfield`:

```js
Snowfield.getState()
Snowfield.order("player", "archer", "line")
Snowfield.setControl("enemy", "external")
Snowfield.setFormation("enemy", "cavalry", "wedge")
Snowfield.setPaused(true)
```

This is useful for rapid experimentation from DevTools. For persistent Agent control, use the HTTP API.

## Tests

The test suite uses Node's built-in test runner. The browser regression launches an installed Chrome or Edge in headless mode and writes `test-artifacts/browser-battle.png`.

```powershell
npm.cmd test
```

On PowerShell systems that block `npm.ps1`, `npm.cmd` avoids the execution-policy
error. If Node's test entry is preferred directly:

```powershell
node --test test/battle-core.test.js test/order-broker.test.js test/server-api.test.js test/tactics-core.test.js test/headless-sim.test.js test/unit-definitions.test.js test/agent-protocol.test.js test/agent-api.test.js test/agent-runtime.test.js test/agent-strategies.test.js test/agent-experiment.test.js test/agent-performance.test.js test/browser.test.js
```

The tests cover the V0.2 regression suite plus Agent snapshots, side isolation, order validation/deduplication, stale sessions, simultaneous rival Agents, process crash/reconnect, strategy validity, experiments, replay storage, browser Agent combinations, replay controls, and Agent-enabled 50–500 soldier performance.

## Multi-seed simulation

```powershell
npm run simulate
```

This runs the eight V0.2 scenarios with three seeds each and writes:

- `test-artifacts/simulation-report.json`
- `test-artifacts/simulation-report.md`

The report records survivors, losses, duration, ammunition, charge attempts/impacts, formation quality, outcome, and 50/100/300/500 soldier performance.

## Agent experiments

```powershell
npm run experiment:agents -- --agent-a=defensive --agent-b=aggressive --matches=12
npm run benchmark:agents
```

The experiment runner swaps sides for every seed and writes JSON/CSV with win rates, average survivors/losses, per-type casualties, duration, ammunition, charge success, formation quality, Agent decisions and command counts.

Custom strategies are loaded only by the independently launched Agent process:

```powershell
node agents/runtime/run-agent.mjs --strategy-module=./my-agent.mjs --side=enemy
```

An uploaded or local strategy may declare `meta.protocolVersion = 2`. Without that metadata the runtime defaults to V1 for compatibility.

For crash recovery, persist the bearer token in an explicit local file:

```powershell
node agents/runtime/run-agent.mjs --strategy=apex --side=player --agent-id=apex-1 --token-file=./.apex-agent-token
```

See [agents/README.md](agents/README.md). The game server never executes uploaded strategy code.
Uploaded code runs only in a separately launched Agent child process, and only after the user confirms the risk.

For V2 multi-seed experiments:

```powershell
npm run experiment:agents:v2
```

Results are written to `test-artifacts/agent-v2-experiments.json` and `.csv`.

For the five-strategy screening and finalist retest suite:

```powershell
npm run experiment:strategies:v2
```

This writes `agent-v2-strategy-experiments.json` and `.csv`, including per-side results, squad metrics, invalid movement orders and mirror fairness.

For the V0.5 multi-duration telemetry experiments:

```powershell
npm run experiment:strategies:v2:v0.5
npm run experiment:strategies:v2:v0.5:finalize
```

The full run uses common seeds, side swapping and 30/60/90-second battles. It writes independent `v0.5.0-strategy-experiments-*.json` and `.csv` files.

## Security and history

- [V0.3.1 security changes](docs/V0.3.1_SECURITY.md)
- [V0.3.1 API compatibility](docs/API_COMPATIBILITY_V0.3.1.md)
- [V0.3.3 security boundary](docs/V0.3.3_SECURITY.md)
- [V0.3.3 API compatibility](docs/API_COMPATIBILITY_V0.3.3.md)
- [V0.4 V1/V2 compatibility](docs/API_COMPATIBILITY_V0.4.md)
- [V0.4 test report](docs/V0.4_TEST_REPORT.md)
- [V0.4.1 strategy library](docs/V0.4.1_STRATEGY_LIBRARY.md)
- [V0.4.1 experiments](docs/V0.4.1_EXPERIMENTS.md)
- [V0.4.1 test report](docs/V0.4.1_TEST_REPORT.md)
- [V0.5 overview](docs/V0.5.0_OVERVIEW.md)
- [V0.5 telemetry](docs/V0.5.0_TELEMETRY.md)
- [V0.5 experiments](docs/V0.5.0_EXPERIMENTS.md)
- [V0.5 strategy analysis](docs/V0.5.0_STRATEGY_ANALYSIS.md)
- [V0.5 test report](docs/V0.5.0_TEST_REPORT.md)
- [V0.6.0 M1 experiment runner](docs/V0.6.0_M1_EXPERIMENT_RUNNER.md)
- [V0.6.0 M1 test report](docs/V0.6.0_M1_TEST_REPORT.md)
- [V0.6.0 M2 decision trace](docs/V0.6.0_M2_DECISION_TRACE.md)
- [V0.6.0 M3 movement task trace](docs/V0.6.0_M3_MOVEMENT_TASK_TRACE.md)
- [V0.6.0 M4 synergy analysis](docs/V0.6.0_M4_SYNERGY_ANALYSIS.md)
- [V0.6.0 M5 performance optimization](docs/V0.6.0_M5_PERFORMANCE_OPTIMIZATION.md)
- [V0.6.0 M6 replay architecture](docs/V0.6.0_M6_REPLAY_ARCHITECTURE.md)
- [V0.6.0 M7 validation](docs/V0.6.0_M7_VALIDATION.md)
- [V0.6.0 M7 statistical audit](docs/V0.6.0_M7_STATISTICAL_AUDIT.md)
- [V0.6.0 release notes](docs/RELEASE_NOTES_V0.6.0.md)
- [M8 V2 commander control](docs/M8_V2_COMMANDER_CONTROL.md)
- [M8 test report](docs/M8_TEST_REPORT.md)

The top-bar `战录` button opens the saved battle library. Replay supports pause, speed, timeline scrubbing and previous/next-event navigation.
