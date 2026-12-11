# M9-P0.4 Animation Mapping

## Runtime clips

| Clip | Duration | Loop | Runtime mapping |
| --- | ---: | --- | --- |
| `Idle` | 2.000 s | yes | actual speed near zero |
| `Walk` | 1.000 s | yes | moving below the Run blend band |
| `Run` | 0.833333 s | yes | moving above the Run blend band |
| `Attack` | 1.000 s | no | latest real sword attack start |
| `Block` | 1.000 s | yes | not connected; no real sustained state |
| `Death` | 1.500 s | no | real death timestamp; final pose clamped |

Priority is `Death > Attack > Run/Walk > Idle`. Block has an implemented rendering
input in the controller, but gameplay never sets it.

## Transition behavior

- Idle to movement blends from `0.054` to `0.66` game units/s.
- Walk to Run blends from `2.55` to `2.90` game units/s.
- Attack fades in over `0.08 s`, stays dominant through the strike, and fades
  out near the end.
- Death fades in over `0.12 s`; after that it cannot be overridden.
- Same-state samples do not reset action time.
- A new attack timestamp restarts Attack even when the previous clip has not
  fully finished.

## Gait reference and playback rate

`stride-analysis.json` samples the imported GLB at 24 FPS. Contact speed is
derived from support-foot displacement divided by support duration:

- Walk support cycle: 24 frames, 1.000 s.
- Walk reference speed: `0.468276630748402 m/s`.
- Run support cycle: 20 frames, 0.833333 s.
- Run reference speed: `0.7536942064762115 m/s`.

Runtime formula:

```text
walkRate = clamp(actualSpeed / 0.468276630748402, 0.75, 2.4)
runRate  = clamp(actualSpeed / 0.7536942064762115, 0.85, 2.7)
```

The sword soldier's base speed is `3.0` game units/s. Its normal tactical pace is
about `2.16` units/s and its charge pace reaches `3.0` units/s. These produce
uncapped ratios near `4.61x` and `3.98x`; the documented clamps prevent the
one-second walk clip from running at implausible frequency.

This is intentionally presentation-only. It never changes `unit.speedCurrent`,
movement, root position or simulation time. The residual foot-slide limitation
is stated in `INTEGRATION_REPORT.md`.

## Attack event mapping

The simulation creates a sword `pendingAttack` with an actual `0.11 s`
preparation window. At that moment the renderer stores:

- `attackStartedAt = game.elapsed`
- attack sequence number
- target ID
- actual hit timestamp from the pending attack remaining time

The renderer records a presentation event named `attack`; it does not alter the
combat attack or its result. Replay uses the latest attack event at or before the
requested replay time.

## Death mapping

- `killUnit` records the real death time and starts `Death` exactly once.
- HP depletion is unchanged.
- Battle termination is not delayed for the animation.
- A presentation-only result-phase clock lets an already dead model finish the
  fall after the result phase has frozen the simulation.
- New recordings add a replay presentation tail ending at `deathTime + 1.5 s`.
  This extends only the replay visualization, not the battle simulation record.

## Equipment

The browser QA observed sword and shield moving with the wrists through Attack
and Death. No equipment was re-parented, re-weighted or independently animated.

