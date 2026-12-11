# Snowfield V0.6.0 Release Notes

Release date: 2026-12-09

## Overview

Snowfield V0.6.0 turns the simulator into a reproducible battle-analysis
platform. It adds a resumable paired experiment runner, Agent decision and
command tracing, unit movement lifecycle diagnostics, cross-type synergy
analysis, an optimized unified event pipeline, and an interactive replay
browser.

The release also contains the first included V2 strategy change supported by a
pre-committed, independently evaluated holdout. Adaptive V2 1.1.0 is a
human-designed rule-strategy change, not machine learning or reinforcement
learning.

All five unit types, their prices, health, speed, attack values, ranges and the
V0.5-compatible battle rules remain unchanged.

## Delivered milestones

### M1 - Resumable experiment runner

- Explicit and all-pair strategy matrices.
- Fixed seeds, multiple durations and mirrored side assignment.
- Stable match identity and result-affecting configuration hashes.
- Atomic results, checkpoints, failed-attempt evidence and resume support.
- JSON, CSV and Markdown summaries.

### M2 - Decision and command tracing

- Stable decision and command IDs.
- Structured decision reasons and observed post-decision states.
- Full command lifecycle events, including accepted, overwritten, failed and
  battle-end states.
- Opt-in trace files and deterministic diagnostic-on/off comparison.

### M3 - Unit movement diagnostics

- Squad and unit movement task IDs.
- Fixed-simulation-time movement samples.
- Arrival, overwrite, death, target loss, stall, collision and wrong-direction
  evidence.
- Explicit post-audit denominators and diagnosis dispositions.

### M4 - Synergy analysis

- Six cross-type opportunity/interaction definitions.
- Opportunity, actual interaction and outcome remain separate.
- Same-target attack links to decisions, commands and movement tasks.
- Damage, blocking, kills and participant losses.

### M5 - Telemetry performance

- One bounded writer for decision, movement, synergy and replay streams.
- Incremental aggregation with full-scan consistency verification.
- Failure propagation without silently reporting successful writes.
- Reduced three-stream writer median from `101.010 ms` to `28.965 ms`.
- Full M2+M3+M4 median runtime improved by `3.74%`.
- 500-unit and 100-match long-running evidence retained.

### M6 - Interactive battle replay

Open `http://127.0.0.1:4173/replay.html`.

- Experiment, match and capability browsing.
- Three.js battlefield with both armies, unit selection and camera controls.
- Playback, speed, timeline scrubbing, event and key-event navigation.
- Decision, command, unit, formation, movement, synergy and statistics panels.
- Exact keyframe, sampled state and explicitly approximate interpolation.
- Standalone replay JSON import/export and historical partial replay.
- Local-only read APIs, path confinement and a 50 MB import limit.

### M7 - Strategy diagnosis and validation

- Complete ten-strategy registry: four V1 and six V2.
- 288-match V2/V1 screening matrix.
- Adaptive V2 version `1.0.0` → `1.1.0`.
- One targeted mechanism: hysteretic target persistence for squad objectives.
- Original and candidate source hashes are embedded in experiment identity.
- Original baseline is preserved in an independent Git worktree.

## Ten strategies

V1:

- Defensive
- Aggressive
- Evasive
- Apex Commander

V2:

- Defensive V2
- Aggressive V2
- Evasive V2
- Apex V2
- Adaptive V2 1.1.0
- Advanced Squad Commander

V1 remains frozen. Adaptive V2 is the only strategy modified in V0.6.0.

## Adaptive V2 holdout

The final holdout used seeds `7500–7509`, four V1 opponents, 30/60/90-second
durations, mirrored sides and 240 complete pairs per version.

| Metric | 1.0.0 | 1.1.0 |
| --- | ---: | ---: |
| Wins | 35 | 101 |
| Draws | 0 | 0 |
| Losses | 205 | 139 |
| Score rate | 0.145833 | 0.420833 |
| Timeout rate | 0.6000 | 0.4875 |
| Damage exchange ratio | 0.482794 | 0.666321 |
| Adaptive commander deaths | 44 | 16 |

Primary result:

- paired score improvement: `+0.275000`;
- 100,000-draw seed-cluster bootstrap 95% interval:
  `+0.216667–+0.333333`;
- seed-level t 95% interval: `+0.204465–+0.345535`;
- all 10 seeds improved;
- both spawn positions improved;
- both 60- and 90-second primary durations improved;
- no V1 opponent had a negative paired point estimate.

The statistical audit re-established all 240 pairs directly from 480 raw match
records. It corrected the earlier commander metric: Adaptive commander deaths
decreased from 44 to 16, while enemy commander deaths increased from 35 to 100.

## Technical architecture

- `src/battle-core.js`, `src/tactics-core.js`: battlefield rules.
- `src/headless-sim.js`: fixed-step headless simulation and Agent dispatch.
- `src/experiment-runner.js`: reproducible experiment lifecycle.
- `src/command-core.js`, `src/order-broker.js`: order validation and delivery.
- M2/M3/M4 trace and analysis modules: diagnostics.
- `src/match-event-writer.js`: bounded unified stream writer.
- Replay Model/Loader/Timeline/State/Controller and `/replay.html`: read-only
  historical analysis.
- Player, CPU and external Agents remain decision-layer clients over the same
  tactical and simulation execution code.

## Performance

- Fixed simulation rate: 30 Hz.
- 500-unit ordinary simulation committed baseline P95: `25.54 ms`.
- Five-stream event-writer median: `28.965 ms`.
- Full M2+M3+M4 benchmark median runtime improvement: `3.74%`.
- Replay page committed load measurement: about `1.15 s`.
- Replay seek: about `1 ms`.
- Replay export: about `80 ms`; sample package about `8.41 MB`.
- Replay import plus validation: about `0.5 s`.

The committed replay playback FPS measurement used headless software WebGL
(SwiftShader) and is not representative of a hardware-GPU browser.

## Validation

Final release gate:

```text
npm.cmd test
198/198 passed
```

The suite includes real-browser coverage of live battle controls, selection,
formations, command execution, pause/restart, Agent V1/V2 management, battle
records, replay playback, decision panels, import/export, and both the M6 and
M7 replay data paths.

## Compatibility

- Agent V1 protocol remains available unchanged.
- Agent V2 protocol and existing command shapes remain available.
- Existing HTTP endpoints and legacy battle-record APIs remain in place.
- Existing external agents still start using their previous command-line form.
- V0.5.0 historical data and rules are preserved.
- The original Adaptive V2 1.0.0 remains reproducible from the baseline
  worktree.

## Known limitations

- Adaptive V2 improvement is mainly observed at 60/90 seconds.
- Defensive V1 remains difficult for Adaptive V2.
- Generalization against unseen V2 opponents has not been validated.
- Seeds `7500–7509` are no longer blind and cannot be reused for future tuning.
- Replay coordinates between keyframes are approximate interpolation.
- Replay is sampled-state history, not a deterministic per-tick physics record.
- The browser replay performance sample was measured with software WebGL.
- CPU/Agent experimentation remains single-process in the M1 runner.

## Run

From the project directory:

```powershell
node server.mjs
```

Open:

```text
http://127.0.0.1:4173/
http://127.0.0.1:4173/replay.html
```

On Windows, `npm.cmd test` is available when PowerShell script execution policy
blocks `npm.ps1`.
