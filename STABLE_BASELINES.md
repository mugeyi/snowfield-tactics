# Stable baseline tags / 稳定基线标签

This file defines the naming and meaning of reviewed repository baselines.
Baseline tags are **annotated Git tags**, not semver package releases and not a
license to merge future development branches. New development still happens on
its own branch and waits for independent review.

## Naming

`stable-YYYY-MM-DD-<scope>` = the repository state archived after the listed
stages were independently accepted. The tag points at the archive commit that
also contains this file and `stages/README.md`. A baseline tag freezes code,
reports, evidence and file hashes together; moving or deleting it is forbidden.

## Tags

| Tag | Date | Scope | Rules identity | Meaning |
|---|---|---|---|---|
| `stable-2026-12-15-b-c-d1` | 2026-12-15 | A/B/C/D1 accepted | `snowfield-tactics-headless`, engine SHA-256 `774d85d48c28da6d3db02a4ed593c800bc38f1409761b38af760205ed00daae4` | First stable mainline baseline after independent acceptance of A, B, C and D1. Contains the B tick-exact evaluator (`snowfield-tick-exact` v1.0.0, result schema `snowfield-eval-result/1`), C 80-match baseline evidence, D1 endgame diagnosis and counterfactual, and preserved A/B stage materials. No D2.1 rules repair is included. |

## Separate version axes

- **Engine implementation (headless `agent-kit/sim/game.js` and synchronized web bundle)** — identified by source path and SHA-256 in each result; D2.1 will introduce a separately named repaired rules baseline.
- **Rules identity** — `rules.id` + `rules.engineSha256` etc. in the evaluator result. `stable-2026-12-15-b-c-d1` keeps the original rules identity above.
- **Evaluator version** — `snowfield-tick-exact` v1.0.0 in this baseline; changing evaluator logic or identity metadata is versioned independently of rules.
- **Agent protocol version** — `snowfield-agent` protocol versions 1 and 2; a rules fix does not change the protocol.

The rules baseline for the D2.1 repair (if accepted later) is tracked on its
development branch only; it is not a stable tag and must not be mixed with
these results.
