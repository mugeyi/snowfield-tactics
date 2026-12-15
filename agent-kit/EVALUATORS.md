# 评测器：tick-exact 与 legacy frame harness

本文件是 `snowfield-tick-exact` 的使用说明。B 阶段只改评测和记录方式，不修改
战斗规则、数值、Agent V1/V2 协议语义或历史成绩；之后的规则修订分别记录。
当前 D2.2 正式发布（M-02，`stable-2026-12-15-d2.2`）的规则和身份见
[`RULES_IDENTITY.md`](RULES_IDENTITY.md)；D2.1 M-01 的报告和证据保留在
`stages/D2.1/`，D2.2 的报告、发布说明和证据在 `stages/D2.2/`。

当前默认 CLI：

- `tools/run-match.mjs`
- `tools/evaluate.mjs`

两者都使用 `sim/evaluator.mjs`，评测器标识为
`snowfield-tick-exact`、D2.2 发布版本 `1.2.0`，结果 schema 为
`snowfield-eval-result/1`。
`sim/harness.mjs` 仍是旧帧驱动评测器（`legacy-frame-harness`），保留在仓库中，
但不再是这两个工具的实现。

当前 D2.2 正式发布的规则身份为 `rules.version: d2.2-m02`、
`rules.engineVersion: d2.2`、`rules.baselineTag: stable-2026-12-15-d2.1`、
`rules.baselineCommit: 372464d44d79b10063b34bed84492c021f0d6bf1`。
D2.2 正式稳定基线是 `stable-2026-12-15-d2.2`；D2.2 的规则来源基线为
`stable-2026-12-15-d2.1`；更早的
`stable-2026-12-15-b-c-d1`（`snowfield-tick-exact` v1.0.0、原 `rules.engineSha256`）
也保留。各身份轴和旧/新规则不可混用的说明见 [`RULES_IDENTITY.md`](RULES_IDENTITY.md)。

## 1. 快速使用

```bash
cd agent-kit

# 单场；默认 cutoff 60 秒 = 精确 1800 tick
node tools/run-match.mjs strategies/template-agent.mjs strategies/minimax-v2-agent-2.0.0.mjs 12345

# 镜像评估；默认 cutoff，60 秒
node tools/evaluate.mjs strategies/template-agent.mjs 10 10000

# 改成精确的 30 秒 cutoff，并保存逐场完整结果
node tools/evaluate.mjs strategies/template-agent.mjs 10 10000 30 --jsonl=out.jsonl

# 原生模式：必须显式给安全上限；--safety-ticks 是 tick，不是秒
node tools/run-match.mjs strategies/template-agent.mjs strategies/minimax-v2-agent-2.0.0.mjs 12345 --mode=native --safety-ticks=30000
node tools/evaluate.mjs strategies/template-agent.mjs 10 10000 --mode=native --safety-ticks=30000
```

参数规则：

- positional `seed` / `seconds` 与旧的单场/评估位置参数兼容；默认 `seconds=60`。
- `--mode=cutoff`（默认）用 positional `seconds` 换算 tick；若提供
  `--safety-ticks` 则报错。
- `--mode=native` 不接受 positional `seconds`，必须用 `--safety-ticks=N`
  指定安全上限。
- `--jsonl=path` 把每场**完整结果**（确定性部分 + `meta`）写成一行 JSON。
- `run-match` 遇到 `safety_limit` / `unsupported_async` / `engine_error` 会打印
  “不计入可信强度统计”并以非零退出码结束。
- `evaluate` 的胜-平-负、得分率、均场数据只统计
  `termination.eligibleForStrength === true` 的场次；有排除场时打印警告并以
  非零退出码结束。`valid/total` 列同时给出有效场数。

`evaluate` 的六个默认对手仍为 MiniMax 2.0.0、Muse 0.7.1、
DeepSeek Warlord 1.1.0、Gemini 2.7.0、Muse 0.7.0、Adaptive；
每种子红蓝互换，即每对手 `种子数 × 2` 场。

## 2. 三种停止语义

| 情形 | 请求 | `termination.source` | 是否计分 |
|---|---|---|---|
| 引擎在截止 tick 前或截止 tick 当 tick 正常结束 | `mode:'cutoff'`, `maxTicks:N` | `engine` | 是 |
| 跑了 N 个 tick，引擎仍未结束 | 同上 | `cutoff` | 是（外部 cutoff 裁决） |
| 原生模式引擎结束 | `mode:'native'`, `safetyTicks:N` | `engine` | 是 |
| 原生跑满安全上限仍未结束 | 同上 | `safety_limit` | 否，`completed:false` |
| 策略 `decide()` 返回 Promise/thenable | 任意 | `unsupported_async` | 否，`completed:false` |
| 引擎在 updateBattle 中抛出异常 | 任意 | `engine_error` | 否，`completed:false` |

固定步长是 30 Hz；每次只调用一次无头引擎的 `stepSimulationTick(1/30)`，
不使用 `stepFrame`、`requestAnimationFrame` 或 `game.speed`。
因此 cutoff 60 秒就是 1800 次更新，60 秒同步策略每侧是 50 次决策
（第 1、37、73…… tick）。该调度与旧引擎相同，B 阶段没有改首次决策时刻。

`mode:'native'` 只由引擎自己的 `checkBattleEnd` 结束。安全上限是保护，
不是预期结束时刻：不要把 240 秒终局的触发 tick 事先硬编码为 7201；
结果里的 `termination.actualTick` 记录实际值。仓库内测试会读取并验证该 tick
在重复运行中稳定；测试使用仅含双方各 1 名长枪兵的最小阵容、无指令时
观察到 7201 tick。

## 3. 结果如何裁决

每场结果同时保存：

- `engineResult`：引擎 `endBattle(outcome, reason)` 的**原始**结果，
  `outcome` 为 `victory`/`defeat`/`draw`，并转换为 `winner` 视角；
  只有引擎结束（`termination.source === 'engine'`）时非 null。
- `evaluatorResult`：D2.2 的裁决优先级（双方主帅阵亡 → 仅蓝方主帅阵亡 →
  仅红方主帅阵亡 → 双方普通部队同灭且双方主帅存活 → 仅单方普通部队全灭 →
  原始 HP 差阈值）。只在正常完成（`engine` 或 `cutoff`）时非 null。
- `outcome.winner` / `outcome.endReason`：主胜负结论。正常场景沿用旧
  evaluator 的裁决，以便历史统计口径连续；`outcome.primarySource` 说明主结论
  实际来自 `engine`、`cutoff` 还是 `evaluator`（特殊冲突时）。
- `outcome.conflict`：引擎原始胜者与 evaluator 裁决胜者是否不同。

**D2.2 M-02：双方普通部队同时全灭、双方主帅都活着**（以一个完整模拟 tick
的更新和伤害结算结束后的存活数为准）时，引擎立即判平，评测器进入明确的
`both-armies-wiped` 分支，不再经过 HP 阈值。正常引擎终局的结果为：

```json
{
  "engineResult": { "outcome": "draw", "winner": "draw", "reason": "<引擎原始中文终局文案>" },
  "evaluatorResult": { "winner": "draw", "reason": "both-armies-wiped" },
  "outcome": {
    "winner": "draw",
    "endReason": "both-armies-wiped",
    "primarySource": "engine",
    "conflict": false,
    "specialCases": ["simultaneous-noncommander-army-wipe"]
  }
}
```

`outcome.conflict` 仍由引擎结果与 evaluator 结果的实际胜者比较得出，没有强制设为
false。`outcome.specialCases` 的 `simultaneous-noncommander-army-wipe` 继续表示该
特殊战场状态，不是异常终止，也不再意味着必然冲突。`engineResult.reason` 保留引擎
真实生成的中文终局文案；评测器的机器原因是 `both-armies-wiped`，此时
`finalState.hpDecision.usedByEvaluator` 为 false。D2.1 的旧冲突结果作为历史证据
原样保存在 `stages/D2.1/` 和 `stages/D2.2/raw/before/`，不代表 D2.2 当前行为。

HP 字段：

- `finalState.hpRaw.{player,enemy}`：非主帅存活单位的原始浮点 HP 和。
- `finalState.hpDisplay`：展示用 `Math.round` 值，**不参与裁决**。
- `finalState.hpDecision`：`playerRaw`、`enemyRaw`、`diffRaw`、阈值 80、
  规则 `abs(playerRaw - enemyRaw) < 80` 和
  `usedByEvaluator`（本次 evaluator 是否走了 HP 分支）。
- 旧阈值规则保持不变：严格小于 80 判平；大于等于 80 的差额分胜负。

## 4. 每场隔离与同步策略约束

每调用一次 `runMatch`：

1. `loadGame()` 新建一个 VM sandbox、DOM/THREE 桩、游戏状态、RNG、
   `SnowfieldStrategies.list` 和 agent runtime；不共享旧 harness 的模块级单例。
2. 为 player 和 enemy **各执行一次**源码工厂，得到两个独立策略模块。
   即使两侧传的是同一文件路径（自对弈），`decide` 的模块级变量也是独立闭包；
   在引擎侧分别注入唯一 key `eval-player` / `eval-enemy`。
3. `startBattle()` 为每侧创建新的 runtime 和 `context.memory`。
4. 每 tick 直接同步推进模拟；策略不得返回 Promise。

引擎侧 `agentId` 会因此为 `eval-player@player` / `eval-enemy@enemy`。
真实策略不应依赖 `agentId`；同样的规则和输入会有相同战斗轨迹，但第三方
脚本若把 `agentId` 当战略输入，需要意识到这一差异。

**异步不支持**：新加载器支持 `export async function decide`（以及同步函数
返回 thenable 的情况）以便识别。wrapper 在 `decide` 返回 thenable 时设置
异步标记、丢弃该 Promise 的 rejection、抛 `UNSUPPORTED_ASYNC_DECISION`；
该场在一 tick 后停止并记 `unsupported_async`。不会 `await` 异步策略，
不会把它的不完整结果计入 `evaluate` 的胜-平-负/得分率。
这是受信任策略的评测器，不是不可信代码的安全沙箱。

`roster`、`enemyRoster`、`formations`、`enemyFormations` 可传入以做非默认
阵容测试。`onTick` 是诊断/测试用的可选回调（测试用它注入故障和拍摄固定 tick
状态）；它不属于正式结果，正式测量不要传递会修改游戏的 `onTick`。

## 5. 确定性摘要与运行元数据

结果顶层（除 `meta` 和 `resultDigest` 外）是确定性内容：
身份、规则/协议身份、输入 config、停止信息、引擎与 evaluator 结果、
最终状态、combatStats、runtime 计数。`resultDigest` 是对这些字段的
canonical JSON 的 SHA-256；实现位于 `sim/evaluator.mjs` 的
`canonicalJson`/`digestOf`。

不进入摘要、单独放在 `meta` 的字段包括：

- `startedAt`、`finishedAt`、`wallDurationMs`；
- `timings.loadGameMs`、`strategyLoadMs`、`battleSetupMs`、`simulationMs`、
  `resultAssemblyMs`；
- `environment.{node,platform,arch,pid}`；
- `run`：调用方传入的 `runMeta`（`evaluate` 写入 `opponentKey`；
  `runMirrored` 写入 `candidateSide`、`batchIndex`）。

所以墙钟、进程号、时间戳、运行顺序/批次位置都不会改变 `resultDigest`。
测试会使用不同 `runMeta` 重复同一场并断言确定性部分和摘要一致。

## 6. 结果 schema（字段速查）

```json
{
  "schemaVersion": "snowfield-eval-result/1",
  "evaluator": {
    "id": "snowfield-tick-exact",
    "version": "1.2.0",
    "source": "agent-kit/sim/evaluator.mjs",
    "sha256": "<evaluator.mjs canonical-LF sha256>"
  },
  "rules": {
    "id": "snowfield-tactics-headless",
    "version": "d2.2-m02",
    "engineVersion": "d2.2",
    "baselineTag": "stable-2026-12-15-d2.1",
    "baselineCommit": "372464d44d79b10063b34bed84492c021f0d6bf1",
    "engineSource": "agent-kit/sim/game.js",
    "engineSha256": "<current headless game.js canonical-LF sha256>",
    "loaderSource": "agent-kit/sim/loader.mjs",
    "loaderSha256": "<loader.mjs canonical-LF sha256>"
  },
  "protocol": {
    "name": "snowfield-agent",
    "engineSupported": [1, 2],
    "player": 2,
    "enemy": 2
  },
  "config": {
    "seed": 12345,
    "mode": "cutoff",
    "cutoffTicks": 1800,
    "safetyTicks": null,
    "roster": { "player": {}, "enemy": {} },
    "formations": { "player": {}, "enemy": {} },
    "strategies": {
      "player": { "path": "...", "sha256": "...", "id": "...", "name": "...", "version": "...", "protocolVersion": 2 },
      "enemy": { "...": "..." }
    }
  },
  "termination": {
    "mode": "cutoff",
    "source": "engine | cutoff | safety_limit | unsupported_async | engine_error",
    "reason": "engine-ended | tick-cutoff | safety-limit | unsupported-async-strategy | engine-exception",
    "actualTick": 1800,
    "elapsedSeconds": 59.999999999999,
    "engineEnded": false,
    "completed": true,
    "eligibleForStrength": true
  },
  "engineResult": null,
  "evaluatorResult": { "winner": "draw", "reason": "hp-threshold" },
  "outcome": {
    "winner": "draw | player | enemy | null",
    "endReason": "hp-threshold | enemy-commander-dead | ... | null",
    "primarySource": "engine | cutoff | evaluator | null",
    "conflict": false,
    "specialCases": []
  },
  "finalState": {
    "phase": "battle | result",
    "survivors": { "player": 50, "enemy": 50 },
    "aliveByType": {
      "player": { "spear": 15, "sword": 10, "archer": 12, "lancer": 8, "horsearcher": 5 },
      "enemy": { "spear": 15, "sword": 10, "archer": 12, "lancer": 8, "horsearcher": 5 }
    },
    "hpRaw": { "player": 5567, "enemy": 5567 },
    "hpDisplay": { "player": 5567, "enemy": 5567 },
    "hpDecision": {
      "playerRaw": 5567, "enemyRaw": 5567, "diffRaw": 0, "threshold": 80,
      "rule": "abs(playerRaw - enemyRaw) < 80", "usedByEvaluator": true
    },
    "commanders": {
      "player": { "dead": false, "hpRaw": 210, "hpDisplay": 210 },
      "enemy": { "dead": false, "hpRaw": 210, "hpDisplay": 210 }
    }
  },
  "combatStats": { "player": {}, "enemy": {} },
  "runtime": {
    "player": { "decisions": 50, "acceptedCommands": 0, "commanderOrders": 0,
                "rejectedBatches": 0, "rejectedCommands": 0, "errors": 0, "lastError": null },
    "enemy": { "...": "..." }
  },
  "resultDigest": { "algorithm": "sha256", "value": "<canonical deterministic payload hash>" },
  "meta": {
    "startedAt": "...", "finishedAt": "...", "wallDurationMs": 0,
    "timings": {}, "environment": {}, "run": {}
  }
}
```

`termination` 还可能在异常场景带 `asyncSides` 或 `error`。
`engineResult` 含 `outcome`、`winner`、原始 `reason` 文案、`tick` 和
`elapsedSeconds`。`evaluatorResult` 的 `reason` 可能为
`player-commander-dead`、`enemy-commander-dead`、`both-commanders-dead`、
`enemy-army-wiped`、`player-army-wiped`、`hp-threshold`。

## 7. JavaScript API

```js
import {
  runMatch, runMirrored, summarizeMirrored, secondsToTicks,
  inspectStrategy, EVALUATOR_ID, EVALUATOR_VERSION,
} from './sim/evaluator.mjs';
```

- `runMatch(options)`：一场。`playerFile`、`enemyFile` 必填；
  `mode: 'cutoff'` 要 `maxTicks`，`mode: 'native'` 要 `safetyTicks`；
  其余为 `seed`、`roster`、`enemyRoster`、`formations`、`enemyFormations`、
  `runMeta`、测试/诊断用 `onTick`。选项校验失败会抛错，不产生结果。
- `runMirrored({candidateFile, opponentFile, seeds, ...matchOptions})`：
  对每个种子先 candidate 蓝、再 candidate 红，每场独立 `runMatch`。
  返回 `{entries, summary}`；entry 里带 `candidateSide`、`seed`、`result`。
- `summarizeMirrored(entries)`：同样返回 `summary` 字段；只对
  `eligibleForStrength` 的场计分，并给 `excludedBy` 分类计数。
- `inspectStrategy(file)`：独立加载一份元数据用于 CLI 标注，不用于比赛。
- `secondsToTicks(seconds)`：CLI 的秒→整数 tick 换算。
- `LEGACY_FRAME_EVALUATOR`：旧评测器身份常量（见下）。

自动化测试：`agent-kit/package.json` 提供脚本；Node ≥18，零依赖：

```bash
cd agent-kit
npm test
# 等价于
node --test --test-concurrency=1 test/evaluator-contract.test.mjs test/evaluator-isolation.test.mjs test/evaluator-parity.test.mjs test/lancer-charge-cooldown.test.mjs test/web-engine-rules-parity.test.mjs test/review-rules-compat.test.mjs test/m02-mutual-elimination.test.mjs test/d2.1-m02-history.test.mjs
```

测试覆盖：精确 cutoff tick/决策数、提前结束、native 与安全上限、异步不支持、
结果 schema/摘要/元数据分离、原始 HP 判平、双全灭冲突保留、模块与
context.memory 隔离、跨局/顺序/批次位置一致性、与旧原型结果及固定 tick
过程状态 fixture 的逐项对比。fixture 来源见 `test/fixtures/README.md`。

## 8. 旧评测器身份与恢复（不推送、不合并、不打标签）

旧评测器是 **`legacy-frame-harness`**，其身份固定在接手基线 commit：

```text
baseline commit: bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8
agent-kit/sim/harness.mjs  sha256 (baseline, canonical LF) = 8ac2d95f94c5e67daba68364cee79a49c7f80cc5070e80525c4468115874ec09
agent-kit/sim/loader.mjs   sha256 (baseline, canonical LF) = f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112
agent-kit/sim/game.js      sha256 (baseline, canonical LF) = 1becccfe2128bd43ced6a2a4301fdc59a2c9abe479e527c4017b264f26ab5f46
```

当前工作树中 `harness.mjs`、`loader.mjs` 未改；`game.js` 只加了无头评测 hook
（`stepSimulationTick` 导出、`game.engineResult` 记录，无规则改动），所以其
当前哈希与上表不同。旧身份以 **baseline commit + 上表哈希** 为准，而不是用
当前 headless `game.js` 的哈希反推。新结果中已包含当前规则文件哈希，二者
不要混用。

恢复旧评测器（只读检视/复现旧结果时使用；不要改 main，不要推远端）：

```bash
# 在审阅目录的 repo 上操作；worktree 路径按实际环境调整
git -C ../repo worktree add ../snowfield-legacy-bd1f259 bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8
cd ../snowfield-legacy-bd1f259/agent-kit

# 这个 commit 的 tools 仍导入 sim/harness.mjs；参数和旧用法一致
node tools/run-match.mjs strategies/template-agent.mjs strategies/minimax-v2-agent-2.0.0.mjs 12345
node tools/evaluate.mjs strategies/template-agent.mjs 10 10000
```

也可以直接用 `git show bd1f259:agent-kit/sim/harness.mjs` 等读取旧文件，或
从该 commit 的归档/worktree 重建旧包。`LEGACY_FRAME_EVALUATOR.files` 常量
列出了上表文件哈希。旧评测器的模块级单例、`stepFrame` 帧时间累加和
`elapsed < maxTime` 整帧越界问题原样保留；它们正是历史结果波动的原因。
不要用旧 harness 的数字覆盖新 evaluator 的逐场 `engineResult`/`resultDigest`。

历史报告、策略文件、`evidence/` 原始记录均未改写。

## 9. B 阶段当时没有修复、后续状态

- 枪骑 `chargeCooldown` 在同一 tick 的双重递减：已由 D2.1（M-01，`d2.1-m01`）修复并正式发布；
- 双方非主帅部队同时全灭时，引擎与旧 evaluator 胜者判定不一致：已由 D2.2（M-02，`d2.2-m02`）
  修复并正式发布；见本文 §3 与 `stages/D2.2/`；
- V2 `prioritize` 静默丢弃 `x`/`z`/`radius` 等字段；
- 首次 Agent 决策时刻（仍为 tick 1，之后每 36 tick）；
- 其他规则/数值/阵容成本/平衡，以及全历史联赛重跑（属于 C 或以后）。

B 阶段当时没有改这些规则，评测器只是把引擎原始结果与 evaluator 裁决分别留下来，让独立评审
能看见问题。之后只有经独立验收的 D2.1/D2.2 授权修改对应规则；未列明关闭的事项仍未关闭。

## 10. 已知限制

- 只支持同步 `decide()` 的受信任策略；异步/Promise 只检测并排除，不运行。
- 不提供不可信代码的安全沙箱；策略模块和评测器在同一个 Node 进程中运行。
- cutoff 的 `maxTicks` 是硬停边界，不是“60 秒后继续等引擎”；早于或等于
  边界的引擎结束会保留为 `engine` 终止。
- `native` 必须由调用方给安全上限；没有隐式无限运行。
- 新评测器一次只测一场；没有大规模联赛调度器/分布式运行器。
- `onTick` 是诊断入口，可能改变状态（测试用）；正式测量不要传入会改写
  `game` 的回调。
- `meta` 里的耗时随机器/负载变化，不能作为物理时间或性能基准。
