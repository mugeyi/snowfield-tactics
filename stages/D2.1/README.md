# D2.1 evidence index — M-01 lancer charge cooldown repair

Status: **D2.1 independently accepted (commit `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba`); released as `stable-2026-12-15-d2.1` together with the battle-record rules compatibility guard.**

The full development report is [REPORT.md](REPORT.md). Stable baseline
`stable-2026-12-15-b-c-d1` (main `fa586d34b81b5ec260431e214c0e939afab5a257`) is
the parent; its archived A/B/C/D1 evidence and summary are under
[`../README.md`](../README.md) and [`../../STABLE_BASELINES.md`](../../STABLE_BASELINES.md).

## Evidence map

| Path | What it contains |
|---|---|
| [REPORT.md](REPORT.md) | Round report: stable archive, M-01 root cause, minimal fix, identity, tests, tactical impact, known issues |
| [RELEASE_NOTES.md](RELEASE_NOTES.md) | Formal D2.1 release notes: old/new tags, contents, verification, evidence, unsolved issues |
| [COMPATIBILITY.md](COMPATIBILITY.md) | Brief description and test evidence for web battle-record rules identity protection |
| [MANIFEST.sha256](MANIFEST.sha256) | SHA-256 inventory of all files under `stages/D2.1/` (self excluded) |
| [`analysis/source-identities.json`](analysis/source-identities.json) | Canonical-LF SHA-256 of the D2.1 changed source/test/fixture/doc files |
| [`browser-smoke/`](browser-smoke) | Real Chrome 159 smoke run: 26/26 checks, 7 screenshots, JSON result, zero captured browser errors; `console.log`/Chrome stderr |
| [`raw/`](raw) | Selected C2 cases: pre-fix `D2.1-before-*` (resultDigests identical to C2), post-fix `D2.1-after-*`, before/after indexes, and full per-tick one-lancer trajectories |
| [`analysis/lancer-charge-comparison.json`](analysis/lancer-charge-comparison.json) / [.md](analysis/lancer-charge-comparison.md) | Derived attempts, impacts, braces, lancer survival/loss, HP, outcome and interval statistics for the four selected cases |
| [`test-output/full-npm-test.log`](test-output/full-npm-test.log) | Final `npm test`: **29/29 pass** (existing evaluator tests + 6 M-01 tests + 2 web/headless parity tests + 3 record-compatibility tests) |
| [`test-output/cooldown-tests-on-stable-tag.log`](test-output/cooldown-tests-on-stable-tag.log) | The new M-01 tests run against the unmodified stable-tag engine: **4 fail, 2 pass** (the two invariant checks pass) |
| [`test-output/cooldown-tests-fixed.log`](test-output/cooldown-tests-fixed.log), [web-engine-parity.log](test-output/web-engine-parity.log), [fixture-generation.log](test-output/fixture-generation.log), [stable-baseline-tests.log](test-output/stable-baseline-tests.log) | Focused test output, fixture regeneration and pre-change 18/18 baseline evidence |
| [`scripts/`](scripts) | `probe_lancer_charge.mjs`, `analyze_lancer_compare.mjs`, `single_lancer_trace.mjs`, `browser_smoke.mjs`, `verify_manifest.mjs`; commands and usage are in REPORT.md / COMPATIBILITY.md |
| `../../agent-kit/test/lancer-charge-cooldown.test.mjs` | Six M-01 regression tests (initial zero, impact set, single decrement, 165-tick boundary, recharge gating, braced/interrupted/death edges) |
| `../../agent-kit/test/web-engine-rules-parity.test.mjs` | Web vs headless identical state-machine functions and single-decrement invariants |
| `../../agent-kit/test/review-rules-compat.test.mjs` | Rules identity classification, legacy preservation and page-wiring checks; log in `test-output/review-rules-compat-tests.log` |
| `../../agent-kit/test/fixtures/*.pre-d2.1.json` | Preserved old-rule fixtures (not silently overwritten) |

## Verification from repository root

```bash
node stages/D2.1/scripts/verify_manifest.mjs
cd agent-kit && npm test
node stages/D2.1/scripts/browser_smoke.mjs
```

The old stable baseline and old C/D1 results remain on
`stable-2026-12-15-b-c-d1`; the accepted D2.1 release is `stable-2026-12-15-d2.1`.
D2.1 results use rules
`snowfield-tactics-headless` / `d2.1-m01`, engineVersion `d2.1`, evaluator
`snowfield-tick-exact` v1.1.0. **Do not mix D2.1 results into old-rule
standings.** Both tags are preserved.
