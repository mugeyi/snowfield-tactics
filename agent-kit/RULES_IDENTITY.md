# Rules, engine, evaluator and protocol identity (D2.2)

D2.2 is the released M-02 repair, independently accepted at commit
`c17615edab959a2d4ecf9d16ba1b46b1bfe301e0` and released as
`stable-2026-12-15-d2.2`. It fixes only the simultaneous
non-commander army wipe: with both commanders alive and both ordinary armies
at zero after all combat/damage resolution of one complete tick, the engine
and evaluator now both declare a draw; the evaluator's machine reason is
`both-armies-wiped`. The source baseline of the D2.2 rule is
`stable-2026-12-15-d2.1` (`372464d44d79b10063b34bed84492c021f0d6bf1`);
the D2.2 release itself is `stable-2026-12-15-d2.2`. Older
`stable-2026-12-15-b-c-d1` is also preserved. The release follow-up adds only
an English translation entry and release documentation/evidence; these
frozen identity values and rule behavior are unchanged.

## Axes

| Axis | D2.1 stable `stable-2026-12-15-d2.1` | D2.2 stable `stable-2026-12-15-d2.2` |
|---|---|---|
| Engine implementation | `agent-kit/sim/game.js` canonical SHA-256 `17aeaa8fd07f6c720c8f3ad532428c0fba555198f1f69e8257aab873177cbb73` | Same file + M-02 terminal-draw branch; engineVersion `d2.2`; SHA-256 `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e` |
| Rules identity | `snowfield-tactics-headless`, rulesVersion `d2.1-m01`, engineVersion `d2.1`, baselineTag `stable-2026-12-15-b-c-d1`, baselineCommit `fa586d34…` | id `snowfield-tactics-headless`, rulesVersion `d2.2-m02`, engineVersion `d2.2`, baselineTag `stable-2026-12-15-d2.1`, baselineCommit `372464d44d79b10063b34bed84492c021f0d6bf1` |
| Evaluator | `snowfield-tick-exact` v1.1.0; canonical SHA-256 `ff5f3301…` | `snowfield-tick-exact` v1.2.0; canonical SHA-256 `22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd` |
| Agent protocol | `snowfield-agent` v1 and v2 | unchanged: `snowfield-agent` v1 and v2; strategy files and `protocolVersion` values unchanged |
| Result schema | `snowfield-eval-result/1` | unchanged `snowfield-eval-result/1` |

The pre-D2.1 baseline (`stable-2026-12-15-b-c-d1`, engine SHA-256 `774d85d4…`,
evaluator v1.0.0) is still retained; its old C/D1 results belong only to that
old rule. Do not mix results across rule identities.

D2.2 results report `rules.version`, `rules.engineVersion`, `rules.baselineTag`,
`rules.baselineCommit`, `rules.engineSha256` and the evaluator version/source
hash. Raw engine results and independent evaluator results remain separately
recorded. `outcome.conflict` is still derived from actual winner comparison;
it is not forced false. `outcome.specialCases` keeps
`simultaneous-noncommander-army-wipe` as a battlefield-state marker.

`LEGACY_FRAME_EVALUATOR` remains pinned to the original pre-B harness commit
`bd1f259…`; it is not the D2.1 or D2.2 rules identity. The legacy frame
harness is intentionally left unchanged and is not the current evaluator.

Source hashes above are canonical-LF SHA-256 (same convention as evaluator
`engineSha256`). Web and headless engines keep `checkBattleEnd` identical
(after line-ending normalization); the D2.1 charge-cooldown functions also
remain identical and unchanged. The web file's whole-document hash is not a
rules identity; evaluator `rules.engineSha256` uses the headless canonical
source.

## Web battle-record rules identity

New D2.2 browser battle records store the D2.2 rules identity in
`record.rulesIdentity` and in exported review JSON (top-level and under
`battle`): `id=snowfield-tactics-headless`, `version=d2.2-m02`,
`engineVersion=d2.2`, `baselineTag=stable-2026-12-15-d2.1`. The
`baselineTag` names the stable baseline from which D2.2 is derived, not the
later release tag `stable-2026-12-15-d2.2`.

The browser treats a record as deterministically replayable only when all four
fields match the page's current identity. Missing/partial fields are
`unknown`; another id/version/engine/baseline (including every D2.1 record)
is `incompatible`. Both preserve the recorded ledger, HP curves, damage ledger,
outcome and export data, while the replay button/timeline jumps are disabled
and `startReplay` refuses replay with a visible message. Old records are never
backfilled with the current identity. This is a compatibility guard only, not
a multi-version engine loader; no Agent protocol or adjudication fields other
than the M-02 rule were changed.

The D2.1 report and evidence remain under `stages/D2.1/`; D2.2 evidence,
release notes and the round report are under `stages/D2.2/`.
