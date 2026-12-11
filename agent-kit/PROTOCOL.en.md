# Snowfield Agent Protocol V2 (Precise Specification)

This document was written by checking item by item against the current web version of the game code (`buildAgentSnapshot` /
`validateAgentBatchV2` / `finishAgentDecision` in `sim/game.js`).
Where it conflicts with the old project documentation, this document takes precedence.

## Strategy File Contract

- A single-file ES Module, **zero imports** (both the web version's upload loader and this kit's harness reject imports).
- Export a `meta` object and a `decide(snapshot, context)` function:

```js
export const meta = {
  id: "my-agent",          // unique identifier
  name: "My Agent",        // display name
  version: "0.1.0",
  protocolVersion: 2,      // 2 = this protocol; 1 = the old group-orders protocol (see end of document)
  description: "optional description",
};
export function decide(snapshot, context) {
  return { commands: [ /* see below */ ], memory: context.memory };
}
```

- `decide` is called once every **1.2 seconds** (the first decision after battle starts is at about 1.2 seconds;
  this kit's harness matches the web version). It should return synchronously and quickly (target p95 < 50ms).
  Returning a Promise is also accepted (validated against the snapshot at decision time when it completes asynchronously), but is not recommended.
- Return-value contract: the engine only takes `decision.commands` (an array) and the optional
  `decision.memory` (if provided, it replaces `context.memory`).
  The batch envelope (protocolVersion/battleId/batchId) is filled in automatically by the engine;
  fields of the same name that you return are ignored. `commands: []` = issue no orders this time, a legal no-op.
- `context = { memory, side, decisionNumber }`. `memory` persists across decisions
  (within the same battle and the same command assignment); it is reset when the battle or the commander changes. Use
  `snapshot.battleId` yourself to detect a new battle and clean up state.
- If `decide` throws or returns an illegal structure: no commands this time, one error is recorded, and the match does not crash.
  But rejected batches / errors count toward the statistics; a strong Agent should have zero.

## Snapshot Fields

```js
{
  protocol: { name: "snowfield-agent", version: 2 },
  battleId: string,              // unique id for this battle
  simulationTime: number,        // seconds elapsed
  simulationTick: number,        // simulation tick (30/second)
  battlePhase: "battle",
  battlefieldSize: { width: 180, depth: 180 },
  controlledSide: "player" | "enemy",   // the side you command (blue/red)
  observation: { mode: "full-battlefield", fogOfWar: false },
  agent: { id, name, version, strategy, status, bound },
  control: { player: "manual"|"cpu"|"external", enemy: ... },
  sides: {
    player: SideSummary, enemy: SideSummary
  },
  units: [ Unit, ... ],          // all non-Commander units of both sides (including dead ones, dead:true)
  commanders: { player: Commander, enemy: Commander },
  statistics: { charge: null, volley: null, collision: null,
                formationQuality: { player, enemy },
                aiAssessment: null, aiAssessments: null },
  // The following are V2 only:
  agentSquads: { [squadId]: { squadId, name, unitIds, createdAt, updatedAt } },
  manualControl: [unitId, ...],  // friendly units locked by a manual player (cannot be commanded)
  capabilities: {
    commanderOrders: true, unitOrders: true, unitFormations: true,
    commanderGuard: { radius: 14, damageShare: 0.5 },
    persistentSquads: true, maxUnitsPerCommand: 500,
    maxSquads: 16, atomicBatches: true
  }
}
```

`SideSummary = { alive, casualties, countByType, lostByType,
currentFormations, orders, formationQuality, position: {x, z} }`
(position is the centroid of living units; orders is the current group-orders table.)

`Unit` (complete V2 fields):

```js
{
  id: number,                    // globally unique integer id
  side: "player" | "enemy",
  type: "spear"|"sword"|"archer"|"lancer"|"horsearcher",
  group: "infantry"|"archer"|"cavalry",
  x, z: number,                  // position (meters), x/z ∈ [-90, 90]
  hp, maxHp: number,
  state: "active"|"engaged"|"charge:accelerating"|"charge:charging"|
         "charge:impact"|"charge:recovering"|"dead",
  speed: number,                 // current speed m/s (very useful for judging arrow hits / Brace)
  formation: "line"|"wedge"|"square"|"loose",
  formationQuality: number,      // 0~1, this unit's formation integrity
  dead: boolean,
  ammo, maxAmmo: number|null,    // arrow count for ranged units, null for the rest
  chargePhase: string|null, chargeCooldown: number,
  formationTarget: { x, z },     // formation anchor point
  facing: { x, z },              // unit facing vector (basis for Block / flank-and-rear determination)
  currentOrder: Order|null,      // currently effective order (see below)
  orderVersion, orderSource,
  manualControlLocked: boolean,
  squadIds: [squadId, ...]       // only friendly units have values; enemies are always []
}
```

`Commander = { id, side, type: "commander", x, z, hp, maxHp, dead,
state, guardCount, guardRadius: 14, guardDamageShare: 0.5,
currentOrder, orderVersion, orderSource }`
Note: **the Commander is not in the `units` array**, only in `commanders`.

`currentOrder = { action, target, targetUnitId, version, source,
agentId, issuedAt, formation, direction, unitIds }`.

## Command Types (V2)

Every command must have a `clientOrderId` (a string, unique within the batch).
Optional `priority` (-100~100, execution order). **Carrying a `version` field is forbidden**
(`CLIENT_ORDER_VERSION_FORBIDDEN`). If `side` is carried, it must equal your own side.

### unit_order — issue an order to a group of friendly units

```js
{ clientOrderId, type: "unit_order", unitIds: [id, ...], action, target? }
```

- `unitIds`: non-empty, ≤500, no duplicates, all living friendly units, not manually locked.
  Including a dead unit / enemy / Commander id → the whole batch is rejected. **The Commander id must not be put into unitIds.**
- `action` and target requirements (a malformed target = the whole batch is rejected):

| action | target | meaning |
|---|---|---|
| `move` | position `{x,z}` | Move to the position (does not actively engage) |
| `advance` | position | Keep advancing |
| `attackMove` | position | Attack-move (engage along the way) |
| `retreat` | position | Retreat to the position |
| `holdPosition` | **none** | Hold fast in place (Brace relies on it; note it is not `hold`) |
| `follow` | **none** | Follow the Commander |
| `regroup` | position | Regroup at the position |
| `charge` | **none** | Charge (cavalry builds momentum; infantry charges into engagement) |
| `flank` | position | Flank around toward the target point |
| `focus` | enemy `{unitId}` | Concentrate attacks on an enemy unit (**cannot be the enemy Commander**) |
| `prioritize` | `{priority: type}` or position+priority | Prioritize attacking a unit type |
| `protect` | ally `{unitId}` | Protect an allied unit |
| `pursue` | enemy `{unitId}` | Pursue an enemy unit |
| `stopPursuit` | **none** | Stop pursuing |
| `defendArea` | position | Defend an area (may carry radius) |
| `volley` | position | Volley the target area |
| `fireAtWill` | **none** | Continuous free shooting |
| `ceasefire` | **none** | Stop shooting |

- position target: `{x, z}` finite numbers with |x|,|z| ≤ 90; may carry
  `priority` (nearest/infantry/cavalry/archer/spear/sword/lancer/horsearcher)
  and `radius` (0~90).
- `volley`/`fireAtWill`/`ceasefire` additionally require: at least one of the selected units is
  an archer/horsearcher **with arrows**, otherwise `NO_RANGED_UNITS` and the whole batch is rejected.
  This is the most common trap: issuing ceasefire after the Archers have all died / shot all their arrows = the whole batch goes down with it.
- If an action with no target carries a target (even `{}`) → `UNEXPECTED_TARGET`, rejected.

### unit_formation — set formation

```js
{ clientOrderId, type: "unit_formation", unitIds, formation }
```
formation ∈ `line` (line formation) / `wedge` (wedge formation) / `square` (square formation) / `loose` (loose formation).

### squad_create / squad_update / squad_delete / squad_order — persistent squads

```js
{ clientOrderId, type: "squad_create", squadId, name?, unitIds }
{ clientOrderId, type: "squad_update", squadId, name?, unitIds? }
{ clientOrderId, type: "squad_delete", squadId }
{ clientOrderId, type: "squad_order", squadId, action, target? }
```

- `squadId`: 1–64 characters `[A-Za-z0-9_.-]`; at most 16 squads;
  a unit can belong to only one squad at a time (`UNIT_ALREADY_IN_SQUAD`).
- `snapshot.agentSquads` is the authoritative state: read it first at every decision before deciding to create/update/order,
  and do not assume squads in your own memory are still alive (dead members are cleaned up automatically,
  and empty squads are deleted).
- Within the same batch you can first `squad_create` and then `squad_order` it
  (the validator processes them in order using a working copy); but referencing a nonexistent squadId across batches will be rejected.
- The action/target rules for `squad_order` are the same as for unit_order,
  applied to the squad's living members; a squad with no living members → `EMPTY_SQUAD`, rejected.

### commander_order — Commander orders

```js
{ clientOrderId, type: "commander_order", action: "move", target: { x, z } }
{ clientOrderId, type: "commander_order", action: "hold" }    // no target
{ clientOrderId, type: "commander_order", action: "follow" }  // no target
{ clientOrderId, type: "commander_order", action: "regroup" } // no target
```

- At most **one** commander_order per batch (from the second one on, the whole batch is rejected).
- The target of `move` may only have the two keys `{x, z}` (carrying extra keys is rejected), |x|,|z| ≤ 90.
- `hold`/`follow`/`regroup` carrying any target are rejected.
- Optional `commanderId`: if carried, it must be your own Commander's id; commanding the enemy Commander is rejected.
- Issuing a commander_order after the Commander has died is rejected (`COMMANDER_DEAD`).
- Only use it when `snapshot.capabilities.commanderOrders === true`
  (always true in the current version; defensive coding is still recommended to check).

## Batch Validation (Atomicity)

- When `commands` is non-empty, 1–40 commands; **if any one is illegal, the entire batch is not executed at all**
  (`INVALID_COMMAND_BATCH`), and one rejectedBatch is recorded.
- Quick reference for common rejection reasons: `DUPLICATE_ORDER_ID`, `UNIT_DEAD`,
  `UNIT_SIDE_MISMATCH`, `INVALID_UNIT_ID` (including a Commander id),
  `NO_RANGED_UNITS`, `UNEXPECTED_TARGET`, `TARGET_OUT_OF_BOUNDS`,
  `CONFLICTING_COMMANDER_ORDERS`, `CLIENT_ORDER_VERSION_FORBIDDEN`,
  `SQUAD_NOT_FOUND`, `UNIT_ALREADY_IN_SQUAD`.
- Defensive coding: filter with the snapshot before issuing orders (alive, friendly, type, ammo),
  clamp coordinates to ±88, and deduplicate command signatures to avoid meaningless resends.

## Known Pitfalls (All Actually Stepped On)

1. The hold-fast action name is `holdPosition`, not `hold` (`hold` is only legal in
   commander_order and V1). Using the wrong one = the whole batch is rejected.
2. `focus`/`pursue` cannot target the enemy Commander: the Commander is not in units, and
   `target.unitId` pointing at the Commander id → `INVALID_TARGET_UNIT`, the whole batch is rejected.
   To hunt the Commander, use attackMove to the Commander's coordinates + prioritize.
3. Issuing volley/fireAtWill/ceasefire after the Archers have no arrows / have all died → `NO_RANGED_UNITS`.
4. An action with no target carrying a target, or a move-type action carrying no target, are both rejected.
5. A command carrying a `version` field is rejected; out-of-bounds coordinates (>90) are rejected.
6. Mixing the Commander id into unitIds is rejected; two commander_orders in one batch are rejected.
7. Duplicate squad membership and referencing a deleted squad are rejected; go by the snapshot's agentSquads.
8. Fields such as `statistics.charge/volley` are always null; do not rely on them.

## V1 Protocol (Old, Only for Understanding the Examples)

With `meta.protocolVersion: 1` it uses group orders: commands
`{type:"order", group, action, target?}` and
`{type:"formation", group, formation}`, group ∈
all/infantry/cavalry/spear/sword/archer/lancer/horsearcher/commander,
action ∈ charge/line/hold/skirmish/flank/focus/follow/regroup/volley/
ceasefire/move. V1 is non-atomic (legal commands execute, illegal ones are rejected individually).
Write new strategies in V2: squad/unit-level control precision is far higher than V1.

## Determinism and Seeds

The simulation uses a seeded RNG (mulberry32); the same seed + the same strategy = exact reproduction.
When evaluating, use mirrored sides to eliminate deployment bias; use different seed ranges for tuning and for reporting,
and do not script against a fixed seed — it breaks as soon as the seed changes, and does not fit this game's testing purpose.
