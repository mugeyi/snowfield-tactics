# D-01.1 观测行为等价性

> **2026-12-15 评审批次2：** 本文件及`analysis/behavior-parity.json`为原研究提交受保护证据，本轮离线修订未改其字节、未重跑对照/轨迹/正式测试。下面结论保持：18/18九字段相同、归一digest相同、两场固定状态/军令轨迹相同。修订只改命令事件的方向统计、双窗口、决策批次分析和文字，见[REVIEW_REVISION.md](REVIEW_REVISION.md)。

**结论：** 最终18场隔离诊断与18场原版无插桩 D2.2 对照全部有效；18/18按指定九字段逐值相同，除去明确声明的 instrumented `rules.engineSha256` 及 wall metadata 后无任何 deterministic 差异。18/18 normalized resultDigest与正式 control 完全一致。一组完整换边对局（两场）的全部固定 tick 状态轨迹及军令状态轨迹也逐字段一致。观测没有造成已检测的行为污染。

证据：`analysis/behavior-parity.json`、`raw/run-results.json`、`raw/control/*.json`、`raw/diagnostic/*.result.json`、`raw/trajectory/*/*.json.gz`。`raw/diagnostic/*.telemetry.json.gz`和samples是本轮只读观测的原始输出。

## 1. 两个真实身份（未伪造、未覆盖）

| 项目 | 正式 control D2.2 | 隔离诊断副本 |
|---|---|---|
| 运行 evaluator 文件 | 原 `agent-kit/sim/evaluator.mjs` | 同字节临时副本；`evaluator.mjs` raw SHA-256 `ebe4f3aff02bf5ed5c3a24cad7e485a28f3ce336ed01925a1c53231d2b81ad65`，canonical `22f1bd3f…` |
| loader | 原 `agent-kit/sim/loader.mjs` | 同字节临时副本；canonical `f0ed73da…` |
| engine 源码 | 原 `agent-kit/sim/game.js`，canonical-LF `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e` | 观测副本，canonical-LF `4101fee06e486411cb9bd5a4fe82ecddf505c07f61c94fc612c40f8bb356cc88`（256,202 B；官方248,488 B，磁盘raw `f1386e2c…`） |
| Rules ID/version/engineVersion | `snowfield-tactics-headless` / `d2.2-m02` / `d2.2` | **同一标识与版本标记**，但 evaluator 自动计算的 `rules.engineSha256` 是实际 instrumented hash，真实保留，未替换成正式hash |
| evaluator version/schema | `snowfield-tick-exact` v1.2.0 / `snowfield-eval-result/1` | 同版本/schema；文件副本未改 |
| Baseline tag/commit | `stable-2026-12-15-d2.1` / `372464d44d79b10063b34bed84492c021f0d6bf1` | 同；不因研究改变 |

只有诊断副本 `game.js` 填入 `instrumentation/d01-hooks.js`。所有 control 是正式 evaluator 的真实输出，所有 diagnostic 结果的 `rules.engineSha256` 是 `4101…`，没有冒充正式结果。正式结果 `raw/control` 或原仓库文件没有被诊断结果覆盖。evaluator 自动把 `engineSha256` 纳入 deterministic payload，所以 raw resultDigest自然变化；这是身份差异，不是行为差异。此诊断副本绝不参与正式榜单/成绩。

## 2. 36个最终执行回执与逐场比较

最终证据数据包含18个 `raw/control/<matchId>.json` 与18个 `raw/diagnostic/<matchId>.result.json`，一一配对、同 matchId/seed/pair/orientation。全部 `termination.mode=native`、`source=engine`、`completed=true`、`eligibleForStrength=true`（这里仅说明原评测器未异常/未safety截断，不用此小样本下结论）。0 `safety_limit`、0 `engine_error`、0 `unsupported_async`。所有18场配对 `termination` 相同，包括actualTick、elapsedSeconds；诊断/控制均未拒批、无runtime错误。

| 指定比较字段 | 相等的配对数 |
|---|---:|
| `config`（含双方实际策略 path/id/name/version/protocol/hash与固定阵容/阵型） | 18 / 18 |
| `protocol` | 18 / 18 |
| `termination` | 18 / 18 |
| `engineResult` | 18 / 18 |
| `evaluatorResult` | 18 / 18 |
| `outcome` | 18 / 18 |
| `finalState` | 18 / 18 |
| `combatStats` | 18 / 18 |
| `runtime` | 18 / 18 |
| 以上九字段外的 deterministic 差异（排除 `meta`/`resultDigest`/`rules.engineSha256`） | **0 条** |

- **原始 `resultDigest`：** 18/18不同；原因由递归 diff 限定为两条路径：`rules.engineSha256` 与派生的 `resultDigest.value`。其余 `meta` 不计入deterministic（startedAt/finishedAt/wallDurationMs/timings/environment/pid）。
- **归一 digest：** 取诊断结果，仅将 `rules.engineSha256` 替换为官方 canonical-LF hash，删除 `resultDigest` 和 `meta`，用official `canonicalJson`+SHA256重算，**18/18等于同场正式 control 的 resultDigest.value**。因此“raw digest不同”完全归因于已披露的插桩engine hash，而非状态、命令、随机或结果。

逐场 digest、field equality、termination 明细见 `analysis/behavior-parity.json.perMatch`；`run-results.json`有36个（18 diag +18 control）最终摘要。

## 3. 一组完整换边对局的固定 tick 关键状态和军令轨迹

选中 `pair=apex-vs-minimax`、`seed=993100` 的**两个 orientation**：

| matchId | 实际 player / enemy | 终点 | 固定 tick `captureState` 样本数 | 军令状态轨迹记录数 | 结果 |
|---|---|---|---:|---:|---|
| `apex-vs-minimax__993100__player-apex` | Apex / MiniMax | tick2146，enemy-army-wiped | 11（…1800,2146） | 60 | 全同 |
| `apex-vs-minimax__993100__player-minimax` | MiniMax / Apex | tick7201，hp-threshold | 20（…7200,7201） | 201 | 全同 |

固定tick列表（遇到才取，终局必加）：`[1,36,72,180,360,600,900,1200,1500,1800,2400,3000,3600,4200,4800,5400,6000,6600,7200,7800,8400,9000]`；早终场只取到其终局，因此两场分别为11和20个真实存在的tick。`captureState`采用已有 `agent-kit/test/helpers.mjs` 实现，逐字段包括：存活units的id/side/type/hp/x/z/facing/speed/ammo/formation/chargePhase/chargeCooldown；commanders hp/pos/dead；runtime decisions/accepted/commanderOrders/rejected/errors/lastDecisionAt；`orders`、`unitOrders`、`commanderOrders`。两 orientation 的 diagnostic/control `fixedStates` canonical JSON哈希分别：

- player-apex：`166d7dd710e822870c8858f8b06527550754e4263ec248ef89bb14e860432173`（diag/control相同）
- player-minimax：`5a06d6e84196b28ff29cf5f92c3a7a169bde4c2076f91e2472ca488e0413b215`（相同）

**军令轨迹：** 在同一次运行中，每个 `game.nextOrderVersion` 发生变化的tick结束后读取 final `orders/unitOrders/commanderOrders/runtime/nextOrderVersion`（不含wall时间/unit快照；上述fixedStates另含完整units）。两orientation分别60和201条记录，canonical JSON的SHA-256分别：

- player-apex：`0dcec1f1da0d89698415fc60521419fbdd933efe63a038f1786ea81dd9f4a418`
- player-minimax：`7aca5cfd6b3143afa3d7c16fea7507aedba93ca9c9037f2c707a61c441a42c91`

全部 `fixedStatesEqual=true`、`orderStateTrajectoryEqual=true`、`mismatchCount=0`。这说明不仅终局结果，而且在完整两场对局的固定采样和每次有效order版本变化后的实际order状态序列与正式引擎完全一致。`analysis/behavior-parity.json.trajectories`有逐项布尔、tick列表、哈希。raw轨迹压缩在 `raw/trajectory/<matchId>/{diag,control}.json.gz`（无损gzip）。

## 4. 插桩差异、边界和未证明事项

- 改动仅是记录代码；对外正式文件零差异。`instrumentation/d01-instrumentation.patch` 可审阅所有插入和 `resolveAttack`→`__d01ResolveAttackCore` 的wrapper结构。diagnostic runtime的copies与正式文件不在repo写回；临时目录运行后删除，所以正式 `agent-kit/test` 不受影响。
- 观测调用只读/克隆并向诊断`game.__d01`数组追加事件；没有在 hook 内调用 `rng()`、`Math.random`、Date影响、`issueOrder`、`applyAgentCommand`额外次、`killUnit`等。`__d01ApplyObserved`确实调用**原`applyAgentCommand`一次**，不复制apply；`resolveAttack`wrapper调用原core一次并原样返回。`__d01MovementStart/End`仅读位置。`updateUnits`额外`orderFor`只读，返回克隆/引用但未改其字段。
- `meta.wallDurationMs/timings`、process id和环境元数据自然变化，明确排除；未用插桩运行做性能比较。`evaluator`实际原版文件与副本byte同；`config`相对路径因隔离根中放同结构`agent-kit/strategies`而保持一致（逐场18/18）。
- **未证明范围：** 未覆盖手动/CPU/quick运行轨迹（本轮正式18场均V2 Agent，源码路径仅审阅）；没有测试异步策略、被拒命令执行、人工干预、战录重演或新规则；没有把受控插桩副本当正式release identity。此等价性只适用于本轮18场固定配置和指定的观测点。
- 开发过程中曾先把诊断副本加入主帅/普通单位死亡时间观测，后对相同18个matchId重跑诊断（control未重跑，官方文件未变）；最终档案只保留第二次（全单位死亡事件版）诊断结果。两次诊断终局/命令一致；最终等价性表对应最终 `instrumentation.instrumentedEngineSha256=4101…` 与同批control。不属于扩大样本或历史联赛重跑。
