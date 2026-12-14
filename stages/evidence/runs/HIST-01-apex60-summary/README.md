# HIST-01 — 上轮 Apex 4.0.0 60 场复测的留存状态

这不是原始逐场文件。上一轮运行发生在 2026-12-14 约 20:16–20:17（+08:00），使用
未修改的官方命令：

```text
working directory: D:\workspace\_snowfield_review_20261214\repo\agent-kit
node tools/evaluate.mjs strategies/chatgpt-apex-4.0.0.mjs 5 991230 60
```

会话中观察到的终端摘要（**原始 stdout 未落盘**）：

- 种子 991230–991234，默认 6 个对手，每个对手 5 种子 × 2 边 = 10 场，共 60 场。
- 对手：MiniMax 2.0.0、Muse 0.7.1、DeepSeek Warlord 1.1.0、Gemini 2.7.0、Muse 0.7.0、Adaptive。
- 逐对手战绩：10-0-0 / 10-0-0 / 9-1-0 / 10-0-0 / 10-0-0 / 10-0-0。
- 合计 **59-1-0，得分率 0.992**，终端显示被拒批次合计 0。
- 该命令的原始逐场 stdout、每条比赛的 tick、双方生命和运行错误没有写入文件。

本轮新增了编号 **RERUN-01-apex60**，用同一个官方 harness、同一种子段、同一对手顺序重跑并保存逐场原始记录。它是新运行，不能冒充上轮原始 stdout。其总数也是 59-1-0。
