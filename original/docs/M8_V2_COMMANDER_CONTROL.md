# M8 - V2 Commander Control

## Protocol design

Agent V2 uses a dedicated command type:

```json
{
  "clientOrderId": "commander-move-1",
  "type": "commander_order",
  "commanderId": 1,
  "action": "move",
  "target": { "x": 5, "z": 28 }
}
```

This type was selected instead of re-enabling the broad V1 `type: "order"`
shape inside V2. V2 already has a typed command namespace; `commander_order`
keeps permission and validation rules explicit without making arbitrary V1
group commands valid on the V2 endpoint.

Supported actions preserve V1 commander semantics:

- `move`: requires finite `x`/`z` inside the battlefield.
- `hold`: holds at the current commander position.
- `follow`: follows the army center.
- `regroup`: uses the existing regroup/follow-army behavior.

`move` is the only action that accepts a target. Other actions must omit it.

## Ownership and atomicity

- An Agent always controls `snapshot.commanders[controlledSide]`.
- `commanderId` is optional; when supplied it must equal the own commander ID.
- An enemy commander ID returns `COMMANDER_NOT_OWNED`.
- Missing and dead commanders return `COMMANDER_NOT_FOUND` and
  `COMMANDER_DEAD`.
- A batch may contain at most one commander command. A second command returns
  `CONFLICTING_COMMANDER_ORDERS` and the whole batch is rejected.
- Commander commands can coexist with unit, formation and squad commands.
- Server validation remains side-effect free and atomic.

## Execution

Browser execution reuses `issueOrder(side, "commander", ...)`. That path sets
the existing commander movement fields:

- `move`: `followArmy = false`, `externalDestination = target`;
- `hold`: both movement outputs are cleared;
- `follow`/`regroup`: `followArmy = true`, destination cleared.

Headless execution writes a dedicated `commanderOrders[side]` runtime field
consumed by the existing headless commander controller. This keeps V2 state
separate from legacy V1 group resolution and preserves the pre-M8 behavior of
V1 headless benchmarks. Commander speed, HP, attacks, targeting, charge damage
and battle-end rules are unchanged.

Both browser V1 and V2 commander commands converge on the same
`issueOrder(side, "commander", ...)` execution routine. V1 headless group
resolution is intentionally not repurposed as the V2 command store.

## Snapshot

V2 snapshots now expose, for both commanders:

```text
currentOrder
orderVersion
orderSource
```

`capabilities.commanderOrders` is `true`.

## Tracing and replay

M2 command tracing supports `commander_order`:

- generated;
- validated/accepted or rejected;
- received;
- dispatched;
- executing;
- overwritten;
- failed with `commander_dead`;
- completed with `target_reached`;
- active at battle end.

The browser battle recording also emits `command_dispatched`,
`command_executing`, `command_completed`, `command_overwritten` and
`command_failed` events for commander commands.

M6 replay normalization treats these decision events as timeline command
events and preserves command ID, commander ID and target. Old replay schema
files remain readable.

## Validation

- Real browser test sends commander, squad and formation commands in one V2
  batch.
- Headless tests verify actual commander movement, overwrite, death, active at
  battle end and V1/V2 move parity.
- API tests cover both sides and cross-side rejection.
- M6 tests cover commander target/lifecycle display.
- The complete baseline test suite is run again after implementation.
