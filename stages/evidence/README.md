# 审阅证据包（2026-12-14）

本目录保存针对 `mugeyi/snowfield-tactics`（`main@bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8`）的审阅证据、重跑脚本和原始输出。所有内容在正式仓库**之外**；未修改仓库、未创建提交/标签/PR、未推送。

包完整性清单：`MANIFEST.sha256`（列出本目录全部文件和审阅根目录主要文档的 SHA-256；采用目录内文件哈希的方式，不包含该清单自身）。

## 1. 运行编号与“原始/重跑”边界

| 编号 | 内容 | 证据等级 | 原始文件是否保留 |
|---|---|---|---|
| `HIST-01-apex60-summary` | 上轮 Apex 4.0.0 60 场复测 | 会话终端摘要 | **否**；仅有观察摘要 |
| `HIST-02-prior-diagnostics` | 上轮时序诊断与精确 tick 初测 | 旧脚本 + 会话摘要 | **否**；脚本在，逐次 stdout 未落盘 |
| `HIST-03-apex32-report-case` | 作者报告中的 Apex 3.2.0 baseline `+81/+59`（seed 357108） | 报告级历史证据 | **否**；仓库无逐场数据 |
| `RERUN-01-apex60` | Apex 4.0.0 60 场复测 | 本轮新运行，官方 legacy harness | **是**（逐场 JSONL） |
| `RERUN-02-timing` | 同种子重复运行 8 次 | 本轮新运行，官方 legacy harness | **是**（逐次 JSONL） |
| `RERUN-03-exact-tick` | 60/120/240 s 精确 tick 对照 | 本轮新运行，实验用精确 tick runner | **是**（逐组合 JSONL） |

为什么有重跑：上一轮关键运行的 stdout 只在会话中显示，没有落盘为原始数据。本轮需要提供逐场/逐次的 tick 与生命结果，因此对同一配置做了**新编号**的重跑。重跑输出不冒充上轮的原始输出；上轮摘要另见 HIST 目录。

## 2. 环境

本轮新运行环境（元数据逐项记录在各 run 的 `metadata.json`）：

- 日期：2026-12-14（UTC 14:38–14:44；北京时间 22:38–22:44）
- OS：Windows 11 Home China，10.0.26300，x64
- Node：v26.14.0
- CPU：12th Gen Intel(R) Core(TM) i9-12900H
- Git：git 2.56.1.windows.2；仓库 HEAD `bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8`
- 项目基线工作树：`D:\workspace\_snowfield_review_20261214\repo`（`main...origin/main`，干净）

上轮原始运行的环境没有单独记录到文件；上轮会话使用的也是同一台 Windows 环境与 Node v26.14.0，但没有可引用的环境元数据文件。

## 3. 文件身份与哈希约定

这个项目的文本文件在 Windows 克隆中带有 CRLF（`core.autocrlf=true`），而历史报告采用 LF 内容的 SHA-256。为避免歧义，本证据包同时记录：

- `sha256_canonical_lf`：UTF-8 文本把 CRLF 归一化为 LF 后的 SHA-256；**后续基线使用的“内容身份”采用这一列**。
- `sha256_worktree_bytes`：当前 Windows 工作树原始字节的 SHA-256。

当前 Apex 4.0.0 两个副本（`agent-kit/strategies/` 与 `strategies/chatgpt/`）**LF 身份一致**：

- `sha256_canonical_lf` = `5799171eee633bc480d694a853c7d78f70e1ecd8343f1d343a8e56020525331f`
- `sha256_worktree_bytes` = `11dc9ea2bd1a23a50f2e28696c0176ea6954ee719af72c62cf1c4fcd42d86f36`

作者报告 [REPORT-4.0.0.md](https://github.com/mugeyi/snowfield-tactics/blob/bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8/strategies/chatgpt/REPORT-4.0.0.md) 记录的是
`d06d0711e04660516a95bcfe47511987ac68574b8d0936d3bdbfe27f6b46e27a`。
本轮对仓库与现有审阅资料（含本证据包）的 333 个普通文件（工作树原始字节及 LF 归一化）和所有可达 Git blob（231 个）做了 SHA-256 检索，未找到该哈希；也没有找到可解释该差异的本地副本。检索脚本与结果见 `scripts/search_apex_report_hash.mjs`、`apex-identity-search.json`。详见主补充报告。

本轮实际被评测器读取的策略文件：

- 候选：`repo/agent-kit/strategies/chatgpt-apex-4.0.0.mjs`（用户给出的当前文件身份）。
- 对手：`minimax-v2-agent-2.0.0.mjs`、`muse-v2-agent-0.7.1.mjs`、`deepseek-warlord-1.1.0.mjs`、`gemini-v2-agent-2.7.0.mjs`、`muse-v2-agent-0.7.0.mjs`、`adaptive-v2.mjs`（均在 `repo/agent-kit/strategies/`）。
- 路径、canonical LF SHA、worktree SHA 均写入 `RERUN-01-apex60/metadata.json` 的 `strategy_identity`。

## 4. RERUN-01-apex60

### 目的与来源

补齐上轮 Apex 4.0.0 60 场复测的逐场证据。上轮命令是官方 CLI：

```text
cd D:\workspace\_snowfield_review_20261214\repo\agent-kit
node tools/evaluate.mjs strategies/chatgpt-apex-4.0.0.mjs 5 991230 60
```

本轮用包装脚本 `scripts/run_apex60_raw.mjs`，调用同一个官方 `harness.mjs` 和同一匹配顺序，不修改 harness、loader、引擎或策略；仅额外读取 `game.tick`/`game.elapsed` 等状态并落盘。因此仍是 **legacy frame-harness** 结果，且是重新运行。与官方 CLI 的一个顺序差异：包装脚本在首场前一次性加载候选与六个对手的全部策略模块，而官方 `evaluate.mjs` 在每个对手区块前才加载该对手；匹配顺序、控制器绑定与每场运行配置相同，当前策略均为纯定义模块。

新运行命令：

```text
cd D:\workspace\_snowfield_review_20261214\evidence
node scripts/run_apex60_raw.mjs
```

### 结果

- 60 场：59 胜 1 平 0 负，得分率 0.9917；0 被拒批次，0 运行错误。
- 全部 60 场结束原因都是 `time-cap-hp-judged`；Apex 30 场执player、30 场执enemy。
- 实际 tick 分布：1807（36 场）/ 1808（24 场）；没有一场正好停在 1800。
- 逐对手：

| 对手 | 胜-平-负 | 得分率 | 场均 HP 差（Apex−对手） | tick 取值 |
|---|---:|---:|---:|---|
| MiniMax 2.0.0 | 10-0-0 | 1.000 | +1385.6 | 1807/1808 |
| Muse 0.7.1 | 10-0-0 | 1.000 | +1436.3 | 1807/1808 |
| DeepSeek Warlord 1.1.0 | 9-1-0 | 0.950 | +1152.9 | 1808 |
| Gemini 2.7.0 | 10-0-0 | 1.000 | +1284.6 | 1807/1808 |
| Muse 0.7.0 | 10-0-0 | 1.000 | +1436.3 | 1807 |
| Adaptive | 10-0-0 | 1.000 | +1146.2 | 1807 |

- 唯一平局：match_seq 26，DeepSeek（player）对 Apex（enemy），seed 991232，tick 1808，蓝 783 / 红 856，HP 差 73 < 80。
- 文件：
  - `runs/RERUN-01-apex60/matches.jsonl`：逐场原始记录（含 runtime、combatStats、双方 HP、双方 commander、tick、elapsed、accumulator、结束原因）。
  - `runs/RERUN-01-apex60/matches.csv` / `.md`：由同一 JSONL 抽取的易读字段，不是新运行。
  - `runs/RERUN-01-apex60/summary.json`：按对手汇总。
  - `runs/RERUN-01-apex60/metadata.json`：环境、命令、文件身份、种子、阵容、输出结构。
  - `runs/RERUN-01-apex60/stdout.txt`：本轮标准输出。

`matches.jsonl` 主要字段：`match_seq`、`opponent_key`、`seed`、`candidate_side`（Apex 所在边）、
`player_key`/`enemy_key`、`winner_abs`（player/enemy/draw）、`candidate_result`（win/draw/loss）、
`end_reason`、`harness_duration_rounded_s`、`actual_tick`、`actual_elapsed_s`、
`simulation_accumulator_after_match`、`phase_after_loop`、`result_shown_after_loop`、
`roster`、`formations`、`survivors`、`non_commander_hp`（非主帅 HP 和，不含主帅）、
`candidate_hp`/`opponent_hp`/`candidate_hp_diff`、`commander`、`combat_stats`、
`runtime_by_side`、`candidate_runtime`、`opponent_runtime`。
其中 `actual_tick` 与 `actual_elapsed_s` 是每场 `runMatch` 返回后读取的全局状态；
它们就是该场实际停止时的 tick 数，不是由 `duration` 字段推导。

### 与上轮摘要的关系

上轮终端摘要同样为 59-1-0、六对手 10-0-0 / 10-0-0 / 9-1-0 / 10-0-0 / 10-0-0 / 10-0-0。逐场原始数据上轮没有保存，不能逐场核对；本轮新数据不能证明上轮每一场的 tick/生命。

## 5. RERUN-02-timing

### 目的与来源

上轮时序诊断的 JSONL/stdout 没有落盘；本轮用新的 `scripts/timing_diagnostic.mjs` 重跑相同配置，并保存 tick、elapsed、双方生命、生命差、accumulator 与 runtime。使用**未修改的官方 harness**：

- 同一 Node 进程内连续 8 次 `runMatch`。
- 配置：player=Muse 0.7.0（`muse070`），enemy=Apex 4.0.0（`apex`），seed 357108，60 s cap。
- 注入顺序：先 `apex` 后 `muse070`；每次 `runMatch` 重新设置种子、控制器和 startBattle，但没有重新载入 game sandbox 或策略模块。
- 这是 **legacy frame-harness**，不是修复后的评测器。

命令：

```text
cd D:\workspace\_snowfield_review_20261214\evidence
node scripts/timing_diagnostic.mjs
```

### 逐次结果

| 迭代 | tick | elapsed (s) | 蓝（Muse）HP | 红（Apex）HP | 红−蓝 HP | 结束原因 |
|---:|---:|---:|---:|---:|---:|---|
| 0 | 1807 | 60.233333 | 2358 | 3008 | 650 | time-cap-hp-judged |
| 1 | 1808 | 60.266667 | 2351 | 3008 | 657 | time-cap-hp-judged |
| 2 | 1807 | 60.233333 | 2358 | 3008 | 650 | time-cap-hp-judged |
| 3 | 1807 | 60.233333 | 2358 | 3008 | 650 | time-cap-hp-judged |
| 4 | 1808 | 60.266667 | 2351 | 3008 | 657 | time-cap-hp-judged |
| 5 | 1808 | 60.266667 | 2351 | 3008 | 657 | time-cap-hp-judged |
| 6 | 1808 | 60.266667 | 2351 | 3008 | 657 | time-cap-hp-judged |
| 7 | 1808 | 60.266667 | 2351 | 3008 | 657 | time-cap-hp-judged |

8 次: tick 1807 ×3 / 1808 ×5；HP 差 650 ×3 / 657 ×5。所有 8 次 Apex 胜，0 被拒、0 错误；双方决定数均为 51（这是 1807/1808 tick 越界的表现，不是 60.0 s 精确决策次数）。

文件：`iterations.jsonl`（逐次原始字段）、`iterations.csv`、`metadata.json`、`stdout.txt`。

**历史案例是另一个文件身份**：报告中的 +81/+59 属于 Apex 3.2.0 基线、seed 357108 对 Muse 0.7.0 的 candidate-enemy 边；见 `HIST-03`。当前两个 Apex 4.0.0 副本的 LF 身份都是 `5799171e…`。不能把两者混写成同一份 Apex 4.0.0 结果。

## 6. RERUN-03-exact-tick

### 目的与来源

上轮精确 tick 初测（`analysis/fixed/exact-test.mjs`）只在会话中打印了结果。本轮以同样的方法重跑并落盘，脚本为 `scripts/exact-tick/run_exact_sweep.mjs`，加载本地干净的引擎副本：

- `scripts/exact-tick/loader.mjs`：与 `repo/agent-kit/sim/loader.mjs` **字节一致**。
- `scripts/exact-tick/game.js`：从 `repo/agent-kit/sim/game.js` 复制，仅增加了一个公开引用
  `updateBattle:updateBattle`（见 `scripts/exact-tick/game.patch.txt`）；没有改动战斗规则、RNG、AI 调度、命令执行或结束检查函数。
- `scripts/exact-tick/run_exact_sweep.mjs`：在 startBattle 后以固定步长直接调用
  `api.updateBattle(1/30)`，每提交一个 tick 调用一次；达到 `round(seconds*30)` 或
  `game.phase !== "battle"` 停止。
- 这不是原 `harness.runMatch`：它不调用 `stepFrame`/requestAnimationFrame，不设置 8× 加速，
  不使用 `simulationAccumulator`。

命令：

```text
cd D:\workspace\_snowfield_review_20261214\evidence
node scripts/exact-tick/run_exact_sweep.mjs
```

### 它对原 harness/loader 的改动与影响

| 项目 | 改动/结论 |
|---|---|
| 引擎副本 | 仅新增一个 `window.__snowfield` 输出属性；所有游戏函数代码不变 |
| loader | 字节一致；未改 DOM/THREE 桩 |
| 首个 Agent 决策时刻 | **不变**：仍由原 `freshAgentRuntime` 的 `timer=1.2` 和 `updateAgents` 先加 `dt` 再比较决定，首 tick 触发；没有修改更新顺序或 timer 逻辑 |
| Agent 调度顺序 | **不变**：`updateBattle` 内部 `updateAI → updateAgents → updateUnits → updateProjectiles → checkBattleEnd` 保持原样；player 在 enemy 之前遍历 |
| RNG 调用 | 战斗路径不变；绕过 `animate` 的演示/渲染调用，后者不调用 mulberry32 战斗 RNG；同一 tick 序列下 `rng()` 调用序列不变 |
| 命令执行 | 不变；仍经同一 `finishAgentDecision`/`applyAgentCommand` 路径。注意本 runner 的 while 循环不让出事件循环；返回 Promise 的非常规策略在两版官方无头 harness 中都无法在其决策期间完成（本轮六名参赛策略均为同步），这与浏览器不同 |
| 结束检查 | 每 tick 仍由原 `checkBattleEnd` 执行；区别只在 runner 在满 tick 边界停止并在边界外做裁决。原引擎在 elapsed > 240 s 才触发 240 s 规则；精确 7200 tick 的 240 s 行是 runner 自己裁决，不是引擎 `checkBattleEnd` 已触发 |
| 战斗结果字段 | 只差停止边界带来的前缀长度；无额外战斗规则 |
| 60 s tick 数与决策数 | 正好 1800 tick，双方各 50 次决策；legacy harness 因 1807/1808 tick 得到 51 次 |

除上表外，没有修改任何战斗函数或常量；`engine` 副本与仓库源文件的差异可由 `game.patch.txt` 逐行核对。

因此，这个试验器修复的是**停止边界**，不是完整的新评测器：它仍然共享一个 game sandbox、不隔离策略状态，不能视为最终修复方案。

### 逐组合结果

所有组合：seed 991200；Apex 4.0.0 为 candidate；每项 `cutoff_seconds` 是独立的从 tick 0 开始的模拟，不是同一运行“暂停后续跑”。但对同一 `(opponent, candidate_side)`，60/120/240 行是同一确定性轨迹的不同前缀/截止视图，**不是独立样本**。

| 对手 | 轨迹 ID | 截止 s | tick 数 | 结束 tick/用时 | 蓝 HP | 红 HP | 蓝−红 | Apex 结果 |
|---|---|---:|---:|---|---:|---:|---:|---|
| MiniMax 2.0.0 | seed991200-minimax-player | 60 | 1800 | 1800 / 60.0 s | 3332 | 1245 | 2087 | win |
| MiniMax 2.0.0 | seed991200-minimax-player | 120 | 2316 | 提前 2316 / 77.2 s | 3147 | 0 | 3147 | win |
| MiniMax 2.0.0 | seed991200-minimax-player | 240 | 2316 | 提前 2316 / 77.2 s | 3147 | 0 | 3147 | win |
| MiniMax 2.0.0 | seed991200-minimax-enemy | 60 | 1800 | 1800 / 60.0 s | 1775 | 2983 | −1208 | win |
| MiniMax 2.0.0 | seed991200-minimax-enemy | 120 | 3600 | 3600 / 120.0 s | 231 | 2713 | −2482 | win |
| MiniMax 2.0.0 | seed991200-minimax-enemy | 240 | 7200 | 7200 / 240.0 s | 231 | 2713 | −2482 | win |
| Muse 0.7.1 | seed991200-muse071-player | 60 | 1800 | 1800 / 60.0 s | 3369 | 1651 | 1717 | win |
| Muse 0.7.1 | seed991200-muse071-player | 120 | 2426 | 提前 2426 / 80.866667 s | 2311 | 0 | 2311 | win |
| Muse 0.7.1 | seed991200-muse071-player | 240 | 2426 | 提前 2426 / 80.866667 s | 2311 | 0 | 2311 | win |
| Muse 0.7.1 | seed991200-muse071-enemy | 60 | 1800 | 1800 / 60.0 s | 1648 | 3167 | −1519 | win |
| Muse 0.7.1 | seed991200-muse071-enemy | 120 | 2396 | 提前 2396 / 79.866667 s | 0 | 2268 | −2268 | win |
| Muse 0.7.1 | seed991200-muse071-enemy | 240 | 2396 | 提前 2396 / 79.866667 s | 0 | 2268 | −2268 | win |

注：HP 差来自未取整的 `hpSum` 后取整；与“分别取整的蓝/红生命相减”可能相差 1（例如 3369−1651=1718，而未取整差取整为 1717）。

- 12 个组合 Apex 全胜；6/8 个延长到 120/240 s 的组合在 60 s 后才提前结束（提前结束为全军覆没/一方 0 人；未观察到主帅阵亡）。
- 重复控制（seed 357108，Muse 0.7.1 player，Apex enemy，60 s 精确 tick）：两次均为 1800 tick、蓝 2410 / 红 3029，完全一致。它与同种子 legacy harness 的 1807/1808 tick 结果（650/657 差异所在）是不同评测器版本，不可混算。
- 0 被拒批次，0 运行错误。
- 文件：`combinations.jsonl`、`combinations.csv`、`combinations.md`、`repeat-control.jsonl`、`metadata.json`、`stdout.txt`。

## 7. 证据使用规则

1. `HIST-*` 只作为历史摘要/报告证据；不把它们当作已有原始逐场输出。
2. `RERUN-*` 是本轮新测量，不等同于上轮原始输出。任何比较必须带运行编号和评测器类型。
3. RERUN-01/02 来自 legacy frame-harness；RERUN-03 来自精确 tick 原型，二者不是同一评测器。
4. 同一轨迹的 60/120/240 行不得作为独立样本计算置信区间；如要做配对时长比较，应按同一 seed+side 配对后再分析。
5. 后续“可信基线”将使用新的评测器版本号，不混用本文件的 legacy 结果。
