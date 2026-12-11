# Snowfield Agent Protocol V2

Protocol name: `snowfield-agent`  
Protocol version: `2`

V2 adds exact soldier selection, arbitrary unit sets, mixed-unit formations,
persistent Agent-owned squads and explicit command of the Agent's own
commander. It uses the same Agent identity, Bearer Token, side binding and
security model as V1.

## Routes

- `POST /api/agent/v2/register`
- `GET /api/agent/v2/state`
- `POST /api/agent/v2/orders`
- `POST /api/agent/v2/heartbeat`
- `POST /api/agent/v2/disconnect`

All requests carry `x-snowfield-protocol: 2`. Registered routes carry `authorization: Bearer <token>`.

Registering an existing Agent ID requires its original Token. An Agent ID cannot change side or protocol version.

## Observation

`GET /api/agent/v2/state` returns the V1 battlefield shape plus V2 control data:

```json
{
  "snapshot": {
    "protocol": { "name": "snowfield-agent", "version": 2 },
    "battleId": "session-12",
    "simulationTime": 18.4,
    "simulationTick": 552,
    "battlePhase": "battle",
    "controlledSide": "player",
    "units": [
      {
        "id": 31,
        "side": "player",
        "type": "spear",
        "group": "infantry",
        "x": -8.5,
        "z": 21.2,
        "hp": 95,
        "maxHp": 95,
        "speed": 3.2,
        "formation": "line",
        "formationQuality": 0.88,
        "formationTarget": { "x": -8, "z": 22 },
        "facing": { "x": 0, "z": -1 },
        "dead": false,
        "ammo": null,
        "maxAmmo": null,
        "chargePhase": null,
        "chargeCooldown": 0,
        "currentOrder": {
          "action": "advance",
          "version": 44,
          "source": "agent",
          "agentId": "squad-agent"
        },
        "orderVersion": 44,
        "orderSource": "agent",
        "manualControlLocked": false,
        "squadIds": ["spear-center"]
      }
    ],
    "agentSquads": {
      "spear-center": {
        "squadId": "spear-center",
        "name": "Spear Center",
        "unitIds": [31, 32, 33]
      }
    },
    "manualControl": [],
    "capabilities": {
      "commanderOrders": true,
      "unitOrders": true,
      "unitFormations": true,
      "persistentSquads": true,
      "maxUnitsPerCommand": 500,
      "maxSquads": 16,
      "atomicBatches": true
    }
  }
}
```

Both armies remain fully observable. Commander entities stay exclusively in
`commanders`; ordinary `unitIds` cannot include them. V1 Agents retain their
existing `group: "commander"` route, while V2 Agents use `commander_order`.

Each commander object includes its readable current command state:

```json
{
  "id": 1,
  "side": "player",
  "type": "commander",
  "x": 0,
  "z": 30,
  "hp": 210,
  "maxHp": 210,
  "dead": false,
  "currentOrder": {
    "action": "move",
    "target": { "x": 4, "z": 22 },
    "version": 18,
    "source": "agent"
  },
  "orderVersion": 18,
  "orderSource": "agent"
}
```

Squads are private. `agentSquads` and `squadIds` only contain squads owned by the authenticated Agent ID. A replacement Agent does not inherit another Agent's private squads.

## Batch format

```json
{
  "protocolVersion": 2,
  "battleId": "session-12",
  "batchId": "decision-004",
  "commands": []
}
```

V2 batches are atomic. Every command is validated before any command is queued. One invalid command rejects the entire batch. A batch may contain at most 40 commands.

`clientOrderId` is required and unique within a battle for that Agent. `batchId` and `clientOrderId` provide idempotency. Clients cannot set the engine's internal order `version`.

## Unit orders

```json
{
  "clientOrderId": "move-spears",
  "type": "unit_order",
  "unitIds": [1, 2, 3, 7, 9],
  "action": "move",
  "target": { "x": 15, "z": 25 }
}
```

Supported actions match `src/command-core.js`:

- Movement: `move`, `advance`, `attackMove`, `retreat`, `holdPosition`, `follow`, `regroup`
- Combat: `charge`, `flank`, `focus`, `prioritize`, `protect`, `pursue`, `stopPursuit`, `defendArea`
- Ranged: `volley`, `fireAtWill`, `ceasefire`

Target rules:

- Position actions require finite `target.x` and `target.z`.
- `focus` and `pursue` require `target.unitId` of a living enemy.
- `protect` requires `target.unitId` of a living ally.
- `prioritize` requires `target.priority` such as `archer`, `cavalry` or `lancer`.
- Ranged commands require at least one selected archer or horse archer with ammunition.
- No-target actions must omit the target.

Every unit ID must be an integer, unique, currently alive, owned by the Agent's side, present in the current battle and not manually locked by the player. A maximum of 500 IDs is allowed.

## Commander orders

V2 commander control uses the dedicated command type:

```json
{
  "clientOrderId": "commander-flank-001",
  "type": "commander_order",
  "commanderId": 1,
  "action": "move",
  "target": { "x": 12, "z": 24 }
}
```

Supported actions:

- `move`: requires finite `target.x` and `target.z` within the battlefield.
- `hold`: hold the current position; omit the target.
- `follow`: follow the army center; omit the target.
- `regroup`: follow/rejoin the army; omit the target.

Rules:

- The command always controls the authenticated Agent's own commander.
- `commanderId` is optional. If supplied, it must equal the own commander ID.
- Supplying the enemy commander ID returns `COMMANDER_NOT_OWNED`.
- A missing own commander returns `COMMANDER_NOT_FOUND`.
- A dead own commander returns `COMMANDER_DEAD`.
- Commander movement target accepts only finite `x` and `z`; other target
  fields are rejected.
- A V2 batch may contain at most one commander command. Multiple commander
  commands reject with `CONFLICTING_COMMANDER_ORDERS`.

Commander orders can be mixed in one atomic V2 batch with `unit_order`,
`unit_formation`, `squad_create`, `squad_update`, `squad_delete` and
`squad_order`.

Execution reuses the existing commander order path. A `move` command writes an
external destination; `hold`, `follow` and `regroup` update the same commander
mode fields used by V1. Commander attack, movement speed, HP and combat rules are
unchanged.

## Unit formations

```json
{
  "clientOrderId": "form-square",
  "type": "unit_formation",
  "unitIds": [1, 2, 3, 20, 21],
  "formation": "square"
}
```

Supported formations: `line`, `wedge`, `square`, `loose`. Mixed types are arranged by the same unified formation algorithm used by player field commands.

## Persistent squads

Create:

```json
{
  "clientOrderId": "create-left",
  "type": "squad_create",
  "squadId": "left-guard",
  "name": "Left Guard",
  "unitIds": [1, 2, 3, 7]
}
```

Update:

```json
{
  "clientOrderId": "update-left",
  "type": "squad_update",
  "squadId": "left-guard",
  "name": "Left Guard - Reformed",
  "unitIds": [1, 2, 3, 8, 9]
}
```

Delete:

```json
{
  "clientOrderId": "delete-left",
  "type": "squad_delete",
  "squadId": "left-guard"
}
```

Order:

```json
{
  "clientOrderId": "flank-left",
  "type": "squad_order",
  "squadId": "left-guard",
  "action": "flank",
  "target": { "x": 25, "z": -10 }
}
```

Limits and lifecycle:

- Maximum 16 squads per Agent.
- Maximum 500 units per squad.
- A unit can belong to only one squad owned by the same Agent.
- Squads contain unit IDs only.
- Dead or missing units are removed automatically.
- New battles reset all squads and reject old unit IDs.
- Different Agent IDs cannot read or reference one another's squads.

Because V2 server validation is atomic against the current snapshot, create a squad in one accepted batch and submit `squad_order` after a later state snapshot confirms it exists.

## Execution semantics

Successful HTTP submission returns `202` with `executionStatus: "queued"`. It does not claim that the browser has applied the command.

The browser polls the queue and validates the command again against current state. Death, side changes, manual-control locks, battle-session changes, deleted squads or changed squad membership reject the whole command. Agents confirm execution through the next V2 state snapshot.

The browser assigns the real engine order version from the same monotonically increasing sequence used by the player and CPU.

## Common errors

- `PROTOCOL_VERSION_MISMATCH`
- `STALE_BATTLE_SESSION`
- `INVALID_COMMAND_BATCH`
- `INVALID_UNIT_ID`
- `UNIT_SIDE_MISMATCH`
- `UNIT_DEAD`
- `UNIT_MANUAL_CONTROLLED`
- `UNIT_ALREADY_IN_SQUAD`
- `COMMANDER_NOT_FOUND`
- `COMMANDER_NOT_OWNED`
- `COMMANDER_DEAD`
- `INVALID_COMMANDER_ID`
- `INVALID_COMMANDER_ACTION`
- `INVALID_COMMANDER_TARGET`
- `CONFLICTING_COMMANDER_ORDERS`
- `SQUAD_NOT_FOUND`
- `SQUAD_ALREADY_EXISTS`
- `SQUAD_LIMIT_REACHED`
- `NO_RANGED_UNITS`
- `CLIENT_ORDER_VERSION_FORBIDDEN`
- `DUPLICATE_ORDER_ID`
- `STALE_SQUAD`

See `agents/strategies/advanced-squad-commander.mjs` for a complete V2 strategy.
