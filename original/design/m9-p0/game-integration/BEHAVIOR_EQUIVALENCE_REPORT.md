# M9-P0.4 Behavior Equivalence

## Method

The comparison uses the pure headless simulation with:

- fixed step `1/30 s`
- starting distance `52`
- maximum duration `90 s`
- CPU-controlled default armies
- roster `15 spear / 10 sword / 12 archer / 8 lancer / 5 horse archer`
- seeds `9101–9105` (M7 Holdout `7500–7509` was not used)

The before and after JSON files contain final units, losses, commander state,
damage diagnostics, attack/hit/blocked counts, charge data, command/result fields
and the complete final unit list.

| Seed | Outcome | Reason | Duration | Steps | Loss P/E | Attacks P/E | Damage P/E |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 9101 | player | time_limit | 90.03 | 2701 | 30/31 | 384/402 | 4566.004/4534.931 |
| 9102 | player | commander_eliminated | 56.63 | 1700 | 21/36 | 407/302 | 4796.537/3594.051 |
| 9103 | player | commander_eliminated | 66.07 | 1983 | 25/39 | 416/361 | 5239.940/4150.543 |
| 9104 | enemy | commander_eliminated | 14.13 | 425 | 11/8 | 166/175 | 2017.786/2138.431 |
| 9105 | enemy | commander_eliminated | 79.80 | 2395 | 36/26 | 343/410 | 4050.735/4922.193 |

## Exact result

The complete compact result hashes are identical:

```text
before: f30591517ab4a2bc55aba0916a994d82fe6a1db72bf38ad8ddd10bc06b6d02ac
after:  f30591517ab4a2bc55aba0916a994d82fe6a1db72bf38ad8ddd10bc06b6d02ac
```

This covers outcome, termination reason, steps/duration, survivors, commander
state, losses, per-type losses, ammo, charge results, diagnostics, final unit
positions/HP/orders and rejected command data.

## Command and commander scope

This CPU baseline records zero explicit Agent command batches both before and
after, because CPU orders are not appended to the result's `commandLog` on that
path. The compared commander control result is nevertheless present through
commander death, HP, position and termination reason in every seed. The command
and Agent regression suites also pass unchanged.

No gameplay files were edited:

- `src/battle-core.js`
- `src/tactics-core.js`
- `src/headless-sim.js`
- unit definitions
- Agent protocol/runtime
- commander control and order resolution

Artifacts:

- `behavior-before.json`
- `behavior-after.json`
- `capture-behavior.mjs`

