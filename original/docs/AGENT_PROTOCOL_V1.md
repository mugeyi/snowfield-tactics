# Snowfield Agent Protocol V1

Protocol identifier: `snowfield-agent`  
Version: `1`  
Default server: `http://127.0.0.1:4173`

## Registration

`POST /api/agent/v1/register`

```json
{
  "protocolVersion": 1,
  "agentId": "defensive-a",
  "name": "Defensive A",
  "version": "1.0.0",
  "strategy": "defensive",
  "side": "player"
}
```

The first successful registration returns a bearer token. The Agent ID cannot later change sides. Re-registering an existing ID requires the original bearer token; an ID alone cannot reclaim credentials.

Authenticated requests use:

```text
Authorization: Bearer <token>
X-Snowfield-Protocol: 1
```

## Observation

`GET /api/agent/v1/state`

Top-level fields:

- `protocol`
- `battleId`
- `simulationTime`
- `simulationTick`
- `battlePhase`
- `battlefieldSize`
- `controlledSide`
- `observation`
- `agent`
- `control`
- `sides.player`, `sides.enemy`
- `units`
- `commanders`
- `statistics`

Both sides receive complete living-unit and casualty information. V0.3 has no fog-of-war.

Each unit includes:

- `id`, `side`, `type`, `group`
- `x`, `z`
- `hp`, `maxHp`
- `state`, `speed`
- `formation`, `formationQuality`
- `dead`
- `ammo`, `maxAmmo` when applicable
- `chargePhase`, `chargeCooldown` when applicable

Army summaries include alive counts, casualties, per-type counts/losses, current formations, effective orders, formation quality, and center position.

## Batch orders

`POST /api/agent/v1/orders`

```json
{
  "protocolVersion": 1,
  "battleId": "session-4",
  "batchId": "decision-18",
  "commands": [
    {
      "clientOrderId": "volley-1",
      "type": "order",
      "side": "player",
      "group": "archer",
      "action": "volley",
      "priority": 5,
      "target": {
        "x": 0,
        "z": -20,
        "priority": "cavalry",
        "radius": 18
      }
    },
    {
      "clientOrderId": "spear-line-1",
      "type": "formation",
      "group": "spear",
      "formation": "line",
      "priority": 2
    }
  ]
}
```

Higher numeric command priority is submitted later within the batch and therefore wins when commands target the same group.

Supported groups:

`all`, `infantry`, `cavalry`, `spear`, `sword`, `archer`, `lancer`, `horsearcher`

Commander control uses `group: "commander"` with `move`, `hold`, `follow`, or `regroup`. `move` requires a target `x/z`. The commander continues autonomous combat while following Agent movement orders, and movement commands are rejected after death.

Supported actions:

`charge`, `line`, `hold`, `skirmish`, `flank`, `focus`, `follow`, `regroup`, `volley`, `ceasefire`, `move`

Supported formations:

`line`, `wedge`, `square`, `loose`

Targets may contain an area (`x`, `z`, `radius`), a priority (`nearest`, `infantry`, `cavalry`, `archer`, or a unit type), and `unitId`.

## Lifecycle

- `POST /api/agent/v1/heartbeat`
- `POST /api/agent/v1/disconnect`
- `GET /api/agent/v1/sessions`
- `POST /api/agent/v1/bind`

`bind` allows the UI to choose which registered Agent controls a side when more than one Agent is assigned there.

Reconnect using the original token. Token rotation is an administrative operation:

```text
POST /api/admin/agent/v1/rotate-token
X-Snowfield-Admin-Key: <SNOWFIELD_ADMIN_KEY>
{ "agentId": "my-agent" }
```

Tokens are stored by SHA-256 digest on the server and are never accepted from URL query parameters.

## Rejections

Errors contain `ok: false`, a stable `code`, and a human-readable `error`.

- `PROTOCOL_VERSION_MISMATCH`
- `UNAUTHORIZED`
- `AGENT_SIDE_CONFLICT`
- `SIDE_MISMATCH`
- `AGENT_NOT_BOUND`
- `AGENT_RATE_LIMIT`
- `STALE_BATTLE_SESSION`
- `SIDE_NOT_EXTERNAL`
- `BATTLE_ENDED`
- `INVALID_ORDER`
- `INVALID_TARGET`
- `INVALID_TARGET_UNIT`
- `TARGET_OUT_OF_BOUNDS`
- `DUPLICATE_ORDER_ID`
- `BATCH_TOO_LARGE`

The server never applies unit-health, position, speed, ammunition, or simulation-time fields from a command payload.

## Local control authorization

Legacy browser/control writes require the local control key returned by same-origin `GET /api/capabilities`:

- `POST /api/state`
- `POST /api/orders`
- `POST /api/session`
- `POST /api/replays`
- `POST /api/agent/v1/bind`

Cross-origin access is restricted to the local game origin. Agent V1 combat routes use the registered bearer token instead.

## Decision timing

`agents/protocol/config.js` defines the shared default of 1200 ms between decisions and a 5000 ms decision timeout. Experiments record the configured interval. Synchronous rule strategies can use the fast deterministic simulator; asynchronous strategies must use `runBattleAsync()` or the independent realtime Agent runtime.
