# Rules, engine, evaluator and protocol identity (D2.1)

D2.1 changes one combat rule: the lancer `chargeCooldown` timer is advanced
exactly once per simulation tick, with the impact tick ending at nominal 5.5s
and the 165th subsequent tick reaching zero. The old stable baseline remains
available at tag `stable-2026-12-15-b-c-d1`; old and D2.1 results must not be
combined as if they used the same rules. D2.1 was independently accepted at
commit `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba` and is released under the
new stable tag `stable-2026-12-15-d2.1` (the tag also includes the web
battle-record compatibility guard). The rules identity values below were not
changed by that guard.

## Axes

| Axis | Stable baseline `stable-2026-12-15-b-c-d1` | D2.1 stable `stable-2026-12-15-d2.1` |
|---|---|---|
| Engine implementation | `agent-kit/sim/game.js` sha256 `774d85d48c28da6d3db02a4ed593c800bc38f1409761b38af760205ed00daae4` | same file + M-01 repair; engineVersion `d2.1`; sha256 `17aeaa8fd07f6c720c8f3ad532428c0fba555198f1f69e8257aab873177cbb73` |
| Rules identity | `snowfield-tactics-headless` (no separate rulesVersion; baselineCommit `bd1f259…`) | id `snowfield-tactics-headless`, rulesVersion `d2.1-m01`, engineVersion `d2.1`, baselineTag `stable-2026-12-15-b-c-d1`, baselineCommit `fa586d34b81b5ec260431e214c0e939afab5a257` |
| Evaluator | `snowfield-tick-exact` v1.0.0 | `snowfield-tick-exact` v1.1.0 (additive identity metadata; adjudication/stop logic unchanged) |
| Agent protocol | `snowfield-agent` v1 and v2 | unchanged: `snowfield-agent` v1 and v2; strategy files and `protocolVersion` values unchanged |

The D2.1 evaluator result now reports `rules.version`, `rules.engineVersion`,
`rules.baselineTag` and `rules.baselineCommit` in addition to the existing
`rules.id`, source paths and source hashes. A result digest from this branch
therefore differs from B/C/D1 results for two independent reasons: the rules
actually changed (M-01) and the evaluator's identity/version metadata changed.
Do not compare raw resultDigests across the two rules baselines.

The current evaluator's `LEGACY_FRAME_EVALUATOR` identity remains pinned to the
original pre-B `bd1f259…` harness and is not the legacy rules identity of this
branch. The old rules are recovered from `stable-2026-12-15-b-c-d1` (or its
predecessor commits), not from that constant.

Source hashes above are canonical-LF SHA-256 (same convention as evaluator
`engineSha256`). Web and headless implementations of M-01 are kept in sync:
`docs/index.html` contains the same two changes around its inline
`advanceChargeState` / `updateUnitCombat`. The web file's whole-document hash is
not a rules identity; the result rules identity uses the headless canonical
source hash.

The detailed before/after evidence is under `stages/D2.1/`.

## Web battle-record rules identity

The browser's new battle records store the D2.1 rules identity in
`record.rulesIdentity` and in exported review JSON (top-level and under
`battle`). The four fields mirror the evaluator's rule version:
`id=snowfield-tactics-headless`, `version=d2.1-m01`, `engineVersion=d2.1`,
`baselineTag=stable-2026-12-15-b-c-d1`. The last value intentionally names the
stable baseline from which the M-01 repair was developed; it is not renamed
retroactively to the later release tag. D2.1's release tag
`stable-2026-12-15-d2.1` contains these same rule semantics and identity.

The browser only treats a record as deterministically replayable when all four
fields match the page's current identity. Missing/partial fields are
`unknown`; another id/version/engine/baseline is `incompatible`. Both keep
their recorded ledger, HP curves, damage ledger, outcome and export data
untouched, but the replay button/timeline jumps are disabled and the
`startReplay` entry point refuses replay with a visible message. Old records
are never backfilled with the current identity. This is a compatibility guard
only, not a multi-version engine loader; no evaluator adjudication, Agent
protocol or M-01 rule value was changed.
