# Snowfield Tactics V0.1.1 Test Report

Date: 2026-12-08  
Environment: Windows, Node.js 24.22.3, Microsoft Edge 158 headless via DevTools protocol

## Automated result

Command:

```powershell
node --test test/battle-core.test.js test/order-broker.test.js test/server-api.test.js test/browser.test.js
```

Result:

```text
tests 21
pass 21
fail 0
cancelled 0
skipped 0
```

The environment did not expose an `npm` executable on `PATH`. `package.json` contains the requested `npm test` alias, pointing to the exact test command above.

## Requirement coverage

| Requirement | Verification |
| --- | --- |
| M1 commander timer | Pure timer tests assert three 0.2 s ticks reduce 0.54 s to zero exactly once; dead timers remain frozen. |
| M1 commander damage and death | Damage tests confirm configured stats damage soldiers and can defeat a low-health commander. Browser duel confirms both commanders lose HP in the live game loop. |
| M2 command priority | Tests cover defaults, infantry override, single-type override, all-army override, then cavalry override. Versions increase monotonically. |
| M3 mixed formation | 26 mixed units are assigned through line, wedge, square, and loose. Tests assert complete assignment, unique positions, more than 1 m spacing, and player/enemy direction. |
| M4 arrow hit and miss | Tests cover static hit, moving-target miss, other-enemy hit, ally exclusion, continuous low-FPS segment collision, exact 0.4 m boundary, parabolic sampling, and ammunition zero. |
| M5 30-command pagination | Pure broker and real HTTP API each submit 30 custom-ID commands, read 25 then 5, check strict sequence order and no duplicates. |
| M5 custom IDs | Tests use string IDs including `not-a-number` and `999999`; delivery remains based on server `sequence`. |
| M5 new battle isolation | Broker and HTTP tests start a new session and confirm old commands are absent while new sequence numbers continue globally. |
| M5 queue integrity | Capacity and oversized-batch tests confirm commands are rejected explicitly rather than silently dropped or partially accepted. |
| Regression | Real browser test covers budget stepper, five unit selectors, enemy roster, WASD, right-drag camera, manual order, CPU order, archer ammo, casualties, pause, result screen, rematch, player API control, enemy API control, and state API. |
| External agent | Integration test launches `external-agent.mjs` and confirms it posts `setcontrol` through the unchanged orders endpoint. |

## Browser battle record

The real browser test performs these deterministic steps:

1. Loads the deployment screen and checks all five unit rows and formation selectors.
2. Performs a budgeted remove/add transaction.
3. Starts a battle, isolates the two commanders, and orders the player commander toward the enemy commander.
4. Confirms both commanders take damage through the normal combat loop.
5. Restarts a normal 30-vs-enemy battle and tests WASD plus right-drag camera control.
6. Issues an infantry charge and confirms the battle log update.
7. Allows autonomous combat, then verifies unit HP loss and archer ammunition consumption.
8. Pauses and confirms elapsed time does not advance.
9. Delivers player and enemy control/order messages through the HTTP API.
10. Ends the battle, confirms the result screen, clicks rematch, and confirms old commands are not replayed.
11. Delivers a new order successfully in the new battle.
12. Checks that no runtime exception or browser error log occurred.

Screenshot: `test-artifacts/browser-battle.png`

## API delivery record

The HTTP integration submitted exactly 30 commands with IDs `custom-command-1` through `custom-command-30`.

```text
First page:  25 commands, cursor 25, latestSequence 30
Second page: 5 commands, cursor 30, latestSequence 30
IDs:         exact order, 30 unique values
New session: first GET returns 0 old commands
New order:   sequence 31 in session-2
```

The capacity test confirms a full queue returns `ORDER_QUEUE_FULL` and leaves existing pending commands intact.

## Known limitations

- The project still loads Three.js from jsDelivr, so the first browser load requires network access.
- The browser regression requires an installed Chrome or Edge with DevTools support; it skips only when neither executable is found.
- Headless Edge can briefly retain a temporary profile lock during cleanup. The test retries cleanup and does not affect game behavior.
- No new gameplay systems were added. Terrain, weather, morale, supply, and additional unit types remain out of scope.
