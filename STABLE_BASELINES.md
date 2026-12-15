# Stable baseline tags / 稳定基线标签

This file defines the naming and meaning of reviewed repository baselines.
Baseline tags are **annotated Git tags**, not semver package releases and not a
license to merge future development branches. New development still happens on
its own branch and waits for independent review.

## Naming

`stable-YYYY-MM-DD-<scope>` = the repository state archived after the listed
stages were independently accepted. The tag points at the archive commit that
also contains this file, the current stage index and evidence. A baseline tag
freezes code, reports, evidence and file hashes together; moving or deleting it
is forbidden. Older tags remain intact when a later baseline is released.

## Tags

| Tag | Date | Scope | Rules identity | Meaning |
|---|---|---|---|---|
| `stable-2026-12-15-b-c-d1` | 2026-12-15 | A/B/C/D1 accepted | `snowfield-tactics-headless`, engine SHA-256 `774d85d48c28da6d3db02a4ed593c800bc38f1409761b38af760205ed00daae4` | First stable mainline baseline after independent acceptance of A, B, C and D1. Contains the B tick-exact evaluator (`snowfield-tick-exact` v1.0.0, result schema `snowfield-eval-result/1`), C 80-match baseline evidence, D1 endgame diagnosis and counterfactual, and preserved A/B stage materials. No D2.1/D2.2 rules repair is included. |
| `stable-2026-12-15-d2.1` | 2026-12-15 | D2.1 accepted and released | `snowfield-tactics-headless`, rulesVersion `d2.1-m01`, engineVersion `d2.1`, engine SHA-256 `17aeaa8fd07f6c720c8f3ad532428c0fba555198f1f69e8257aab873177cbb73` | Formal D2.1 release. Includes the independently accepted M-01 lancer `chargeCooldown` repair (accepted commit `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba`), `snowfield-tick-exact` v1.1.0, D2.1 tests/evidence, and the minimal web battle-record rules-identity compatibility guard. Does not rerun or rewrite old C/D1 results. |
| `stable-2026-12-15-d2.2` | 2026-12-15 | D2.2 accepted and released | `snowfield-tactics-headless`, rulesVersion `d2.2-m02`, engineVersion `d2.2`, engine SHA-256 `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e` | Formal D2.2 release. Contains the independently accepted M-02 simultaneous non-commander army wipe fix (accepted D2.2 commit `c17615edab959a2d4ecf9d16ba1b46b1bfe301e0`), evaluator v1.2.0, D2.2 tests/evidence, and the release translation-completeness follow-up. Old-rule results are not rewritten; no D2.3. |

## Separate version axes

- **Engine implementation** — headless `agent-kit/sim/game.js` and the
  synchronized web inline engine. Old A/B/C/D1 baseline: SHA-256 `774d85d4…`;
  D2.1: `17aeaa8f…`; D2.2: `2e9d39df…`. The web `advanceChargeState` /
  `completeChargeImpact` / `updateUnitCombat` functions remain identical to
  headless, and D2.2's `checkBattleEnd` is identical in both copies.
- **Rules identity** — old C/D1 results report `snowfield-tactics-headless` with
  no separate rulesVersion. D2.1 results report `version=d2.1-m01`,
  `engineVersion=d2.1`, `baselineTag=stable-2026-12-15-b-c-d1`. D2.2 results
  report `version=d2.2-m02`, `engineVersion=d2.2`,
  `baselineTag=stable-2026-12-15-d2.1`,
  `baselineCommit=372464d44d79b10063b34bed84492c021f0d6bf1`. The baselineTag
  names the stable baseline from which the repair was derived, **not the later
  release tag**; do not change it retroactively. Do not mix old/D2.1/D2.2
  standings.
- **Evaluator** — `snowfield-tick-exact` v1.0.0 in the old A/B/C/D1 baseline;
  v1.1.0 in D2.1; **v1.2.0 in D2.2** (explicit `both-armies-wiped` draw branch;
  other adjudication/stop logic unchanged). Result schema
  `snowfield-eval-result/1` and the agent protocol are unchanged by the D2.2
  release follow-up.
- **Agent protocol** — `snowfield-agent` v1 and v2, unchanged by D2.1/D2.2.
- **Web battle records** — D2.2 records and exported review JSON carry
  `rulesIdentity {id, version:"d2.2-m02", engineVersion:"d2.2",
  baselineTag:"stable-2026-12-15-d2.1"}`. Only an exact four-field match with
  the page's current identity can enter deterministic replay. D2.1 records are
  `incompatible`; older records without an identity are `unknown`. Both keep
  their recorded result, HP curves, damage ledger, statistics and export, but
  replay is explicitly blocked and old records are never relabelled. No
  historical multi-engine loader is built.

## Archive map and application

The pre-D2.1 archive under `stages/` remains covered by its original manifest
and tag. D2.1's report, release notes and evidence are under
[`stages/D2.1/`](stages/D2.1/README.md); D2.2's accepted report, release notes,
tests and evidence are under [`stages/D2.2/`](stages/D2.2/README.md). Old
C/D1 results remain old-rule results and must not be mixed into D2.1 or D2.2
standings. The live issue status is [`ISSUES.md`](ISSUES.md): M-01 and M-02
are closed; other listed matters remain open or unchanged. This release stops
at D2.2; D2.3 was not started.
