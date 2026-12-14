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
- `generate-d2.1-fixtures.mjs`: deterministic generator of the two D2.1 golden
  files below, using the D2.1 fixed tick-exact evaluator and `captureState`.

## Active D2.1 golden files

- `baseline-traces.json`: fixed-tick state traces captured from the D2.1 fixed
  engine for the same two representative inputs as B:
  `seed=991200, Apex player vs MiniMax 2.0.0 enemy` (cutoff maxTicks=3600;
  checkpoints 1/600/1200/1800/2316/3600) and
  `seed=357108, Muse 0.7.0 player vs Apex 4.0.0 enemy` (cutoff maxTicks=1800;
  checkpoints 1/600/1200/1800). Snapshots include live unit HP/positions/
  facing/speed/ammo, commander HP/positions, group and per-unit orders,
  commander orders, agent runtime counters and tick/phase.
- `d2.1-rule-reference.json`: frozen expected outcome summaries for the three
  active representative runs (Apex vs MiniMax at 60 s, the same at 120 s
  cutoff, and Muse 0.7.0 vs Apex at 60 s), plus evaluator/rules identity.
  Under D2.1 the formerly early-ending 120 s run no longer ends at tick 2316;
  it reaches the 3600-tick cutoff. This is an intentional rule consequence,
  not an evaluator glitch.

## Pre-D2.1 fixtures (kept, not silently overwritten)

The B-stage fixtures are retained with `.pre-d2.1.json` suffixes exactly as
they were before the M-01 repair:

- `baseline-traces.pre-d2.1.json` (canonical-LF SHA-256
  `520d825ae6e1c7eb55eeb749399698a61c7a0af371944b3217698b810296ce1b`):
  old baseline trace under the double-decrement cooldown. It included the
  former early engine end at tick 2316 and old final state 39/0, HP 3147/0 for
  seed 991200.
- `prototype-reference.pre-d2.1.json` (canonical-LF SHA-256
  `372789b688ca0a69517e34d664204418cc00b1f4cb1e9e69834fd1fd84474d53`):
  the old review prototype summary. Under that old rule, Apex vs MiniMax at
  60 s was HP 3332/1245, alive 40/16; at 120 s it ended at tick 2316 with
  HP 3147/0, alive 39/0. D2.1 new values are in `d2.1-rule-reference.json`:
  at 60 s HP 4055/2169, survivors 43/20; at 120 s cutoff tick 3600,
  HP 3481/517, survivors 37/6 (same winner `player`). Muse 0.7.0 vs Apex
  at 60 s keeps winner `enemy` and rounded HP 2410/3029 and survivors 27/36,
  but intermediate unit states differ from tick 600 onward.

`baseline-traces.pre-d2.1.json` first differs under D2.1 at tick 1200
(67 surviving unit records differ, and orders differ); `prototype` pre-D2.1
summary is therefore no longer an assertion target on this branch. The old
files stay available for provenance and for checking before/after behavior.
The active `evaluator-parity.test.mjs` matches the new golden files only.

The trace fixture does not include wall-clock or process metadata. Its
`generatedAtUtc` is provenance only. Text hashes above are SHA-256 of
CRLF-normalized content (same convention as `test/helpers.mjs`).
