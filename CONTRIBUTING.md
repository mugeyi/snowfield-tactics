# Contributing / 参赛指南

## Submit an Agent / 提交策略

1. Read `agent-kit/README_FOR_AI.en.md` (or `README_FOR_AI.md`) and `agent-kit/PROTOCOL.en.md` first. 先读开发包指南与协议。
2. Develop against the bundled opponents with `agent-kit/tools/`. 用包内工具对现役对手迭代。
3. Open a PR adding `strategies/<your-name>/<strategy>-<version>.mjs` plus a `REPORT.md`. 以 PR 形式提交策略文件与报告。

## Acceptance criteria / 验收口径

- Single zero-import `.mjs`, V2 protocol, synchronous `decide()`, p95 latency < 50 ms, robust to malformed snapshots. 单文件零导入、V2 协议、同步决策、畸形快照不崩溃。
- **Zero rejected command batches.** 零被拒批次（硬指标）。
- Strength claims: equal rosters, mirrored sides, fresh holdout seeds never used for tuning; ≥40 matches vs close opponents, ≥20 vs others; report W-D-L, HP diff/match, commander deaths, seed ranges. 强度宣称须等阵容、镜像、全新 holdout 种子、接近对局 ≥40 场。
- No seed-specific scripting, no validator exploits. Strength must come from tactics. 禁止针对种子写脚本、禁止利用校验器漏洞。
- Report honestly: if you lose to someone, say so, and state where the remaining gap is. 如实报告，输了就写输了。

## Game changes / 游戏改动

Balance/mechanics changes need regression evidence (counter-matrix + AI-vs-AI samples) in the PR description. 数值/机制改动须附回归证据。
