# Evaluator test fixtures

These files exist only for B-stage evaluator tests. None is an official strategy
or an official historical match record.

- `noop-strategy.mjs`: synchronous strategy with no orders (boundary tests).
- `module-state-strategy.mjs`: test-only module-level counter / context.memory
  logger used by isolation tests; it writes to the test-controlled global
  `__SNOWFIELD_TEST_LOG__`.
- `async-strategy.mjs` and `promise-returning-strategy.mjs`: test-only
  unsupported asynchronous strategies.
- `baseline-traces.json`: fixed-tick state trace captured **before** the B-stage
  code changes from baseline commit `bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8`
  with the review evidence's old exact-tick prototype engine copy (baseline
  `game.js` plus one exported `updateBattle` reference; no combat rule change).
  It contains snapshots at ticks 1/600/1200/1800/2316 for
  `seed=991200, Apex player vs MiniMax 2.0.0 enemy`, and at
  ticks 1/600/1200/1800 for
  `seed=357108, Muse 0.7.0 player vs Apex 4.0.0 enemy`.
  Snapshots include live unit HP/positions/facing/speed/ammo, commander
  HP/positions, group and per-unit orders, commander orders, agent runtime
  decision/rejection counters, and tick/phase. The new evaluator's state after
  each tick must equal these snapshots. The fixture is JSON-normalized (object
  keys sorted, signed zero represented as 0); the test helper round-trips new
  snapshots through JSON for the same representation.
- `prototype-reference.json`: a two-row subset copied unchanged from review
  evidence `RERUN-03-exact-tick/combinations.jsonl` (seed 991200, Apex player vs
  MiniMax 2.0.0 enemy, cutoff 60 and 120 seconds). It is the authoritative
  prior exact-tick prototype output the new evaluator's representative match
  test compares against.

The trace fixture does not include wall-clock or process metadata. Its
`generatedAtUtc` is provenance only.
