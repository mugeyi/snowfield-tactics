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
| `stable-2026-12-15-b-c-d1` | 2026-12-15 | A/B/C/D1 accepted | `snowfield-tactics-headless`, engine SHA-256 `774d85d48c28da6d3db02a4ed593c800bc38f1409761b38af760205ed00daae4` | First stable mainline baseline after independent acceptance of A, B, C and D1. Contains the B tick-exact evaluator (`snowfield-tick-exact` v1.0.0, result schema `snowfield-eval-result/1`), C 80-match baseline evidence, D1 endgame diagnosis and counterfactual, and preserved A/B stage materials. No D2.1 rules repair is included. |
| `stable-2026-12-15-d2.1` | 2026-12-15 | D2.1 accepted and released | `snowfield-tactics-headless`, rulesVersion `d2.1-m01`, engineVersion `d2.1`, engine SHA-256 `17aeaa8fd07f6c720c8f3ad532428c0fba555198f1f69e8257aab873177cbb73` | Formal D2.1 release. Includes the independently accepted M-01 lancer `chargeCooldown` repair (accepted commit `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba`), `snowfield-tick-exact` v1.1.0, D2.1 tests/evidence, and the minimal web battle-record rules-identity compatibility guard. Does not rerun or rewrite old C/D1 results; no D2.2. |

## Separate version axes

- **Engine implementation** — headless `agent-kit/sim/game.js` and synchronized
  web inline charge functions. Old stable baseline: SHA-256 `774d85d4…`; D2.1
  release: SHA-256 `17aeaa8f…`. The web state-machine functions for M-01 remain
  identical to headless after line-ending normalization.
- **Rules identity** — old C/D1 baseline reports `snowfield-tactics-headless`
  with no separate rulesVersion and `baselineCommit=bd1f259…`. D2.1 results
  report `id=snowfield-tactics-headless`, `version=d2.1-m01`,
  `engineVersion=d2.1`, `baselineTag=stable-2026-12-15-b-c-d1`,
  `baselineCommit=fa586d34…`. `baselineTag` names the stable baseline from which
  the M-01 repair was derived, not the later release tag. The release tag
  `stable-2026-12-15-d2.1` contains these same D2.1 rule values; do not mix
  them with old-rule results.
- **Evaluator** — `snowfield-tick-exact` v1.0.0 in the old baseline; v1.1.0 in
  D2.1 (adds identity metadata; adjudication/stop logic unchanged). The web
  battle-record compatibility guard does not change the evaluator or protocol.
- **Agent protocol** — `snowfield-agent` v1 and v2, unchanged by D2.1.
- **Web battle records** — new records and exported review JSON carry the
  four-field D2.1 `rulesIdentity`. Only an exact match with the current page's
  identity can enter deterministic replay. Legacy records without an identity
  (`unknown`) and differing identities (`incompatible`) keep their recorded
  result, HP curves, damage ledger, statistics and export, but replay is
  explicitly blocked. Old records are never silently relabelled. No historical
  multi-engine loader is built.

## Archive map and application

The pre-D2.1 archive under `stages/` (reports, manifests, scripts, raw evidence)
remains covered by its original hashes and tag. D2.1's report, release notes and
evidence are under [`stages/D2.1/`](stages/D2.1/README.md); the live issue status
is [`ISSUES.md`](ISSUES.md) (M-01 closed on D2.1 acceptance). Old C/D1 results
remain old-rule results and must not be mixed into D2.1 standings. This release
stopped at D2.1; D2.2 was not started.
