# M8 Test Report

## Baseline

- Branch before M8: `fix/agent-token-session-reset`
- Baseline commit: `2139b0f75c7477121769c37e6de77aa8390df827`
- Baseline tests: 200 passed, 0 failed
- Baseline log: `test-artifacts/m8-baseline-test.log`

## Added coverage

M8 adds seven test cases:

1. V2 commander ownership/action/target validation.
2. Mixed V2 commander/unit API batches on both sides.
3. Mixed commander/unit/formation/squad creation and ordering.
4. Headless commander movement and M2 completion.
5. Commander command overwrite.
6. Commander death terminates active movement.
7. Ongoing follow command remains active at battle end.

The M6 replay regression adds commander target/lifecycle coverage to the
existing replay test file.

## Behavior invariance

The pre-M8 worktree was created at:

```text
C:\Users\shawe\.codex\worktrees\snowfield\m8-pre-control
```

Comparison:

- Advanced Squad Commander V2 vs Defensive V2
- 10 seeds: `8300–8309`
- both sides
- 30 seconds
- identical roster and decision interval
- 20 paired matches

Result: `allEqual = true`, 0 mismatches.

Mean match time:

- pre-M8: `1179.37 ms`
- M8: `1170.88 ms`

No new commander command was sent in this control comparison.

## V1/V2 command parity

Browser V1 commander movement continues through `Snowfield.order(...)`, while
V2 supplies `commander_order`. Both converge on the same browser
`issueOrder(side, "commander", ...)` routine. The browser regression now sends a
V1 move first and then a V2 move, verifying both update the external commander
destination and source state.

The headless V2 implementation uses a dedicated commander-order state. This was
chosen after the full performance benchmark showed that routing V1 commander
orders into the generic V1 headless order resolver changed the baseline
500-unit battle behavior. The dedicated V2 state preserves existing V1 and
30 Hz performance behavior.

## Commander-control performance

Commander-control workload:

- 10 seeds: `8400–8409`
- 30 seconds each
- one commander order per decision
- 250 total commander commands
- decision diagnostics enabled
- no command rejection

Results:

| Metric | Result |
| --- | ---: |
| Average match time | 1244.5 ms |
| Average decision median | 0.3464 ms |
| Average decision P95 | 0.5050 ms |
| Decision events | 2910 |
| Traced commands | 250 |
| Rejected commands | 0 |
| Heap after GC, before | 7,817,672 bytes |
| Heap after GC, after | 8,356,376 bytes |
| Heap delta | +538,704 bytes |

The memory figure covers ten complete traced matches in one process after
explicit garbage collection. It is evidence of bounded behavior in this sample,
not a formal memory-leak proof.

## Browser

The real-browser V2 test now verifies:

- commander and normal units in one batch;
- commander order reaches the browser execution state;
- commander source is `agent`;
- commander moves toward the requested target;
- existing unit, formation, squad, enemy-side, new-battle and fatal-error checks
  remain passing.

## Full regression

Final suite:

- tests: 207
- pass: 207
- fail: 0
- cancelled: 0
- skipped: 0
- todo: 0
- duration: 205,854.1967 ms
- log: `test-artifacts/m8-final-test.log`

The 500-unit performance regression was investigated. Its initial failure came
from making legacy V1 headless commander orders effective through the generic
V1 group resolver, which changed the benchmark battle. The final implementation
stores V2 commander orders in a dedicated headless runtime field, restoring the
baseline V1 behavior and the 30 Hz P95 budget.
