# M9-P0.4 Replay QA

## Time source

Animation state is reconstructed from the simulation/replay timeline:

- normal battle: `game.elapsed`
- paused battle: no mixer advance
- replay: interpolated checkpoint display time
- attack/death: latest real event timestamp at or before display time
- result death hold: a separate presentation clock after simulation freeze

The controller does not accumulate an independent wall-clock attack timer.

## Browser checks

| Check | Result |
| --- | --- |
| Pause freezes Idle | pass; action time unchanged over 500 ms |
| Resume continues from simulation time | pass |
| Replay playback at 0.5x | pass; replay time advanced |
| Replay playback at 2x | pass; materially faster than 0.5x |
| Timeline jump to attack | pass; controller selected Attack |
| Backward jump before death | pass; Death was not retained |
| Seek to death final hold | pass; Death action time reached >= 1.49 s |
| Repeat the same replay time | pass; sampled weights/action times were identical |
| New recording death tail | pass; visual replay reaches the 1.5 s final pose |

The 2x-versus-0.5x comparison is intentionally inequality-based because the
headless SwiftShader browser has variable frame delivery. The controller remains
driven by replay time, not browser elapsed time.

## Death tail behavior

`saveBattleRecord` stores `presentationDuration` as the larger of the normal
battle duration and `swordDeathEvent.time + 1.5`. It does not change:

- battle result,
- simulation duration,
- death time,
- result tick,
- recorded combat events.

Older recordings without `presentationDuration` remain loadable and fall back to
their original recorded duration.

The recording event cap now evicts the oldest `attack` presentation event first.
Death and command events are retained when high-frequency sword attacks would
otherwise fill the existing 2,000-event ring.

## Screenshots

- Replay jump to the real attack event:
  `renders/replay-jump-attack.png`
- Live death final pose:
  `renders/death.png`

Evidence JSON: `renders/browser-qa.json`.

