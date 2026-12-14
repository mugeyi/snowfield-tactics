# HIST-02 — 上轮时序诊断与精确 tick 初测的留存状态

上一轮留下了脚本，但诊断的逐次 stdout 没有保存为证据文件：

## 脚本留存

- `evidence/scripts/historical/repro-order-357108.mjs`
- `evidence/scripts/historical/repro-ticks.mjs`
- `evidence/scripts/historical/repro-order.mjs`
- `evidence/scripts/historical/exact-test.mjs`
- 当时的精确 tick 初测依赖 `analysis/fixed/game.js` 和 `analysis/fixed/loader.mjs` 副本；这些副本已保留在审阅目录，初测正式证据改用本轮重新生成的干净副本（见 RERUN-03）。

## 上轮终端摘要（会话记录，不是原始文件）

- 同一进程重复 Apex 4.0.0（enemy）对 Muse 0.7.0（player）、seed 357108、60 s：
  生命差出现 650 与 657 两种结果，tick 出现 1807 与 1808 两种。
- 同一进程内 Apex 4.0.0 对 Muse 0.7.1、seed 357108：也出现 650/657 及换边后的 1043/1053 波动。
- 精确 tick 初测：60/120/240 s × 两边 × MiniMax 2.0.0 / Muse 0.7.1，seed 991200，Apex 12 组合全胜；重复控制一致。

## 本轮重跑

- **RERUN-02-timing**：保存了 8 次重复的 tick、elapsed、双方生命、生命差、accumulator。
- **RERUN-03-exact-tick**：保存了 12 个组合的逐组合结果、结束 tick、重复控制。

重跑是新的编号运行。它们与上轮摘要的可见模式一致，但不能称为上轮原始数据。
