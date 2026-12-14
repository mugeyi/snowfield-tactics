# Evaluator test fixtures

These files exist only for evaluator tests. None is an official strategy or an
official historical match record.

## Shared test strategies

- `noop-strategy.mjs`: synchronous strategy with no orders (boundary tests).
- `module-state-strategy.mjs`: test-only module-level counter / context.memory
  logger used by isolation tests; it writes to the test-controlled global
  `__SNOWFIELD_TEST_LOG__`.
- `async-strategy.mjs` and `promise-returning-strategy.mjs`: test-only
  unsupported asynchronous strategies.
- `generate-d2.2-fixtures.mjs`: deterministic generator of the two active D2.2
  golden files below, using the D2.2 tick-exact evaluator and `captureState`.

## Active D2.2 golden files

- `baseline-traces.json`: fixed-tick state traces captured from the D2.2
  engine for the same two representative inputs as B:
  `seed=991200, Apex player vs MiniMax 2.0.0 enemy` (cutoff maxTicks=3600;
  checkpoints 1/600/1200/1800/2316/3600) and
  `seed=357108, Muse 0.7.0 player vs Apex 4.0.0 enemy` (cutoff maxTicks=1800;
  checkpoints 1/600/1200/1800). Snapshots include live unit HP/positions/
  facing/speed/ammo, commander HP/positions, group and per-unit orders,
  commander orders, agent runtime counters and tick/phase.
  Canonical-LF SHA-256: `e3833224fce1c90e4e7279756deeb8dc032c48dbbc392ccc579af6067c268c04`.
- `d2.2-rule-reference.json`: frozen expected outcome summaries for the three
  active representative runs (Apex vs MiniMax at 60 s, the same at 120 s
  cutoff, and Muse 0.7.0 vs Apex at 60 s), plus evaluator/rules identity.
  These three inputs are not simultaneous-wipe occurrences; their results are
  the same behavior as D2.1 while identity fields and resultDigest change.
  Canonical-LF SHA-256: `39042df7ee4c1f14e54b2e4ceea5d555cb64f787dfbffa0cfb419dbd13efef8e`.

## D2.1 fixtures (kept, not silently overwritten)

D2.1's active baseline file was renamed to `baseline-traces.pre-d2.2.json`
with its original bytes; its version-named files stay at their original paths.
The D2.1 generator is deliberately not modified; it is historical and should
not be run to overwrite the active D2.2 `baseline-traces.json`.

- `baseline-traces.pre-d2.2.json` (canonical-LF SHA-256
  `03f2bfad408a2f36b60ea900259a2f3f20b311e239a6859c2e10e0c042908855`):
  the D2.1 golden traces (M-01 fixed lancer cooldown; before D2.2).
- `d2.1-rule-reference.json` (canonical-LF SHA-256
  `fdea27ea489439f9f2c62cceaf2fbf9739717daaf328081506c3bceec9feba42`):
  D2.1 expected summaries and identity.
- `d2.1-m02-conflict.json` (SHA-256
  `390a5d05e2a9d757c23c153d5a77b632b009e700ace68488cda3a499656d64c1`):
  full actual D2.1 evaluator result for the controlled simultaneous-arrow
  case. Under D2.1 the engine said `victory`/`player`, the evaluator fell
  through to `hp-threshold` draw, and `outcome.conflict` was true. It is
  protected by `test/d2.1-m02-history.test.mjs` as historical evidence and
  must not be used as D2.2 expected behavior. D2.2's corresponding result is
  in `stages/D2.2/raw/after/m02-d2.2.json`.
- `generate-d2.1-fixtures.mjs`: historical D2.1 generator retained unchanged.

D2.1 successor M-01 and D2.2's M-02 only changed the specified rules; old
files remain available for provenance and before/after comparison. The active
`evaluator-parity.test.mjs` matches only the D2.2 golden files.

## Pre-D2.1 fixtures (also retained)

- `baseline-traces.pre-d2.1.json` (canonical-LF SHA-256
  `520d825ae6e1c7eb55eeb749399698a61c7a0af371944b3217698b810296ce1b`):
  old baseline trace under the double-decrement cooldown. It included the
  former early engine end at tick 2316 and old final state 39/0, HP 3147/0 for
  seed 991200.
- `prototype-reference.pre-d2.1.json` (canonical-LF SHA-256
  `372789b688ca0a69517e34d664204418cc00b1f4cb1e9e69834fd1fd84474d53`):
  the old review prototype summary. Under that old rule, Apex vs MiniMax at
  60 s was HP 3332/1245, alive 40/16; at 120 s it ended at tick 2316 with
  HP 3147/0, alive 39/0.

The trace fixture does not include wall-clock or process metadata. Its
`generatedAtUtc` is provenance only. Hashes above are SHA-256 of
CRLF-normalized content (same convention as `test/helpers.mjs`), except the
D2.1 M-02 conflict JSON which is already LF-only.
