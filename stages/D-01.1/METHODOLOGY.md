# D-01.1 方法、观测定义与复现

**性质：** 仅现状诊断与离线静态投影。正式 D2.2 引擎、evaluator、loader、网页、协议、策略、测试/fixture、原身份与历史归档均未改。所有实际模拟仍即时执行每条命令；没有施加延迟、取消、重试、重排或修改 RNG/可见信息。

## 1. 冻结基线、分支与身份

- 研究分支：`research/d01-commander-diagnostics`，从 `main@8d404b942477f92b743a185b03ffa3c9c7413387` 创建。
- 正式战斗发布：`stable-2026-12-15-d2.2` → `586348ff5d105048881c709946f7a8c392dfdcb7`。
- Rules `snowfield-tactics-headless` / `d2.2-m02`；Engine `d2.2`；Evaluator `snowfield-tick-exact` v1.2.0；schema `snowfield-eval-result/1`。
- `rules.baselineTag` 保持 `stable-2026-12-15-d2.1`，`baselineCommit` 保持 `372464d44d79b10063b34bed84492c021f0d6bf1`。
- 正式引擎原始字节 SHA-256 `f1386e2c824ff64a856ad317983826b3125bd737f619b51942b42b08643901eb`（磁盘 CRLF）；evaluator 的 canonical-LF 摘要为 `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e`。
- evaluator canonical-LF `22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd`；loader canonical-LF `f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112`。完整原始/canonical 对照在 `analysis/behavior-parity.json` 与 `raw/experiment-config.json`。

实际策略身份（文件名、bytes、raw SHA-256、canonical-LF SHA-256）：

| key | 仓库实际文件 | bytes | raw SHA-256 | canonical-LF SHA-256 |
|---|---|---:|---|---|
| apex | `agent-kit/strategies/chatgpt-apex-4.0.0.mjs` | 5,546 | `11dc9ea2bd1a23a50f2e28696c0176ea6954ee719af72c62cf1c4fcd42d86f36` | `5799171eee633bc480d694a853c7d78f70e1ecd8343f1d343a8e56020525331f` |
| minimax | `agent-kit/strategies/minimax-v2-agent-2.0.0.mjs` | 23,356 | `c9dbfa384ad5d3de75ccf768b0ef615a84bcdd3321e987ae5bba6f391966b6b2` | `7ae71887c98e30b3c34271b774ef17b46b7a7c0ee0aad052753827f3e9405c5f` |
| muse | `agent-kit/strategies/muse-v2-agent-0.7.1.mjs` | 30,407 | `d500d993de2085470519b70b4fbcdc5e917f0fc4eb188eb1200b0b7b092d1e20` | `dae511c854715ece8cec781c02ef6971db74b0b3f9284b84964a5effa759eaab` |

三者均 V2，实际 identity id 分别为 `chatgpt-apex-agent-v40`、`minimax-v2-agent`、`muse-v2-agent`。没有替换版本。`inspectStrategy` 的 canonical hash 与上表一致。

## 2. 实验矩阵（预先冻结）

- 3 组：Apex vs MiniMax、Apex vs Muse、MiniMax vs Muse。
- 3 种子：`993100`、`993101`、`993102`。每组每种子双 orientation：pair 左方为 player、pair 右方为 player，共 `3×3×2=18` 个 matchId。
- 每个 matchId 的命名：`<pair>__<seed>__player-<actualPlayerKey>`，如 `apex-vs-minimax__993100__player-apex`。
- 双方固定阵容：`{spear:15,sword:10,archer:12,lancer:8,horsearcher:5}`；阵型：`{spear:"line",sword:"line",archer:"line",lancer:"wedge",horsearcher:"loose"}`。
- `mode:"native"`、30 Hz、`safetyTicks:9000`。不设 cutoff、不使用60秒独立比赛、不改 `elapsed>240` 的原生停止判断。实际18场都 `termination.source=engine`，无 `safety_limit`、无 `engine_error`、无 `unsupported_async`。
- **A 窗口：** 每场 tick1–1800（60秒）的行为观测，提前终局则截至终局。它只是同一个原生对局的子窗口，不是另一场60秒 cutoff 对局，也不定义新的正式胜负。
- **B：** 完整原生对局；全部结论以完整对局为主，A 只用于分阶段，不作独立成绩。

完整配置、匹配清单、原始策略哈希：`raw/experiment-config.json`。18场结果与 `run-results.json` 的 one-to-one 检查见 `BEHAVIOR_PARITY.md`。

## 3. 两套执行与隔离观测

**正式对照：** 逐场调用仓库原 `agent-kit/sim/evaluator.mjs` 与原 `loader.mjs`/`game.js`，无任何观测代码，保存完整结果到 `raw/control/<matchId>.json`。

**诊断执行：** `scripts/build_instrumentation.mjs` 在操作系统临时目录创建只属于本进程的观测 runtime：`evaluator.mjs` 与 `loader.mjs` 是正式文件的逐字节副本；`game.js` 是正式源码的隔离诊断副本，仅插入 `instrumentation/d01-hooks.js`。三个策略复制入该 runtime 以维持 evaluator 的相对路径身份；策略字节不变。运行结束临时目录删除，正式文件从未写入。

**观测点与变化：**

| 位置（正式源码行） | 诊断副本新增 | 只读性 |
|---|---|---|
| `finishAgentDecision`（2955–2995） | 验证后、apply 前记录 decision 汇总（及 accepted 命令对应的原始命令副本）；对每个 accepted command 调用 `__d01ApplyObserved` 包裹**既有** `applyAgentCommand`，apply 前后对涉及单位做纯 JSON 快照 | 不改 validation accepted/rejected、顺序、runtime 计数、返回值 |
| `applyAgentCommand`（2890）及 `issueOrder`/`setFormation`/`executeUnitCommandFor`/`executeUnitFormation` | 不直接改这些函数；由上述包裹在调用前后读取实际写入的 `unitOrders`/global slot/formation 状态与 orderFor 解析 | 无额外 apply；不改 order/version；记录实际 recipient、orderVersion、上一/新有效命令、home/formationTarget/formationOffset |
| `updateUnits` 开头（4113–4114） | `__d01ObserveEffectivePhase`：该 tick 的 update 阶段开始读取每个存活普通单位的 `orderFor`；`__d01MovementStart` 存主帅 tick 起点 | 只在有 accepted command 的 dirty tick 全扫 effective；Movement 每 tick 读坐标 |
| `updateUnits` 尾部（4265） | `__d01MovementEnd` 用每 tick 尾坐标累计主帅位移 | 读坐标，不写单位 |
| `resolveAttack`（3909） | 正式函数体重命名为 `__d01ResolveAttackCore`；诊断副本中以同名 wrapper 在调用前后读 defender/guard HP 与 dead，再原样返回 core 结果 | 无 RNG 调用；无 damage/heal/guard 写；仅当 attacker 或 defender 是 commander 时做快照 |
| `killUnit`（4038–4039） | existing dead flag 置 true 后记录 `unitDeaths`（含 commander subset） | 无状态写，只追加事件 |

诊断 engine 的 canonical-LF SHA-256 为 `4101fee06e486411cb9bd5a4fe82ecddf505c07f61c94fc612c40f8bb356cc88`，与正式 `2e9d39df…` **自然不同**；evaluator、loader 摘要仍与正式一致。诊断结果绝不冒充正式 D2.2 结果身份，也不用于正式成绩。诊断源码由 `build_instrumentation.mjs` 在运行时临时生成；`instrumentation/d01-hooks.js`、`instrumentation/instrumentation-info.json` 与 `instrumentation/d01-instrumentation.patch` 保留观测代码、真实摘要及审阅用差异；完整信息也在 `raw/experiment-config.json`。补丁由 canonical-LF 正式源码与最终隔离副本比较生成，正式磁盘原文不改。

## 4. 行为等价性口径

1. 每场先比原 `resultDigest.value`。诊断与正式必因 `rules.engineSha256` 不同而不同（本数据18/18），不是行为差异。
2. 保留两套真实结果。按负责人指定逐字段比较 `config`、`protocol`、`termination`、`engineResult`、`evaluatorResult`、`outcome`、`finalState`、`combatStats`、`runtime`；并递归检查除 `meta`（wall timing/pid 等）、`resultDigest`（派生值）、`rules.engineSha256` 外无任何 deterministic 差异。
3. 归一口径：复制诊断结果，**只**把 `rules.engineSha256` 换成正式 canonical hash，删除派生 `resultDigest` 和运行 `meta`，用 official `canonicalJson` 重新哈希。若等于正式 control 的 resultDigest，则证明差异只来自那个声明的 identity digest。本数据18/18相等。
4. Apex-vs-MiniMax seed993100 的**完整换边对局**（两个 orientation）另做轨迹比较：同一次执行内，固定 tick 列表 `[1,36,72,180,360,600,900,1200,1500,1800,2400,3000,3600,4200,4800,5400,6000,6600,7200,7800,8400,9000]` 遇到即取，并一定加实际 terminal tick；用 existing `agent-kit/test/helpers.mjs` 的 `captureState` 逐字段比。另在每次有效 order version 变化后的 tick 捕获不含 unit 列表的 compact `orders/unitOrders/commanderOrders/runtime/nextOrderVersion` 轨迹，比较整条军令状态轨迹。两份轨迹存放 `raw/trajectory/<matchId>/{control,diag}.json.gz`。这不是额外新的样本；是上述已运行对局的更细观测。
5. 详细数字与证据：`BEHAVIOR_PARITY.md`、`analysis/behavior-parity.json`。

## 5. 采样、位置和行为定义

**采样：** evaluator `onTick` 在每个完整 tick 结束后取得 game；`tick==1`、`tick%15==0`（每0.5秒）或该 tick 为原生 terminal 时保存。共3,667个对局采样（两侧计7,334 side-samples；由于一次主帅死亡 terminal 总有一个 dead side sample，位置有效 living samples 为7,333）。每 sample 含原始世界坐标 `x,z`；`raw/diagnostic/*.samples.jsonl.gz` 是原始全位置，`analysis/position-samples.csv.gz` 是带派生指标的易用表。

- `nearestOwn`：到最近存活己方普通单位欧氏距离；无则 null。
- `ownCentroid`：到己方全体存活普通单位几何均值(x,z)距离；无则 null。
- `centroid_<type>`：到该兵种存活普通单位几何中心；该兵种全灭/无有效样本为 **null**，不填0。各类型 n 见 `position-summary.json`。
- `nearestEnemy`：到最近存活敌方单位（含活着的敌方主帅）；无则 null。
- `nearestEngaged`：到最近处于活跃战斗状态的己方普通单位：有存活 target 且 `pendingAttack || attackTimer>0 || chargePhase∈{accelerating,charging,impact}`。这是引擎状态的“活跃交战”代理，含远程攻击节奏，不是伤害事件证明；若没有则 null。
- `guardCount` 和各兵种数量：同生主帅距离 `<=14.0` 的存活己方普通单位，沿用引擎 `COMMANDER_GUARD.radius=14` 的闭区间；类型计数来自 sample 坐标，容差 `1e-6`。
- `noGuard`：存活主帅 sample 的 guardCount==0 比例；无亲卫时间比例分母仅 live-commander samples（7,333）。原始输出独立报告 dead terminal sample。
- **边缘主定义（几何先验固定）：** 名义坐标边界±90m的向外15m：`|x|>=75 || |z|>=75`。敏感性预列外10m/20m（阈值80/70）。
- **角落主定义：** 同时 `|x|>=60 && |z|>=60`，即名义角点的30m×30m角区。敏感性预列20/25/35m（阈值70/65/55）。
- 比例均为 living-commander samples 的样本占比。没有在查看结果后调整主阈值。
- `movement`：`updateUnits` 的每 tick 起止主帅位移和，包含正常移动、击退、碰撞修正；`averageSpeed=累计路径/存活tick/30`。命中/停止仍是实际位移。不是仅命令速度。
- commander incoming/outgoing damage：`resolveAttack` wrapper 捕捉的实测 HP 减少（已经过格挡/护甲/侧背/亲卫分摊），不是根据伤害数值公式估算；overkill 不计为有效HP损失。分享/受击/死亡都保留 tick/time；`commanderDeaths` 来自既有 `killUnit`。详见 `position-summary.json` 的 `commanderCombat`，其 HP 身份校验与 combatStats guard 计数校验。

完整位置字段、null 计数、均值/中位数/P10/P25/P75/P90/P95/min/max、按 Agent/对手/orientation/阶段/时间的切片在 `analysis/position-summary.json` 与 `position-*.csv`。

**阶段固定窗：** P1 0–15s、P2 15–30s、P3 30–60s、P4 60–120s、P5 >120s；time为 game.elapsed，30Hz整数 tick。A窗口 = P1–P3（tick1–1800，早终则截断）。分阶段时间序列 `position-time-bins-5s.csv` 与每样本CSV保留；阶段不是事后按胜负划分。

**己方视角可视化：** 仅在作图/读图时使用：player `(ownX,ownZ)=(x,z)`；enemy `(ownX,ownZ)=(-x,-z)`（绕原点旋转180°）；图面把 +ownZ 放底部，因此双方本阵都在下方，坐标轴 `[−90,90]`。原始 CSV/JSON/sample保留未旋转世界坐标；变换定义在此固定。

## 6. 军令事件口径

每个**经过校验且被接受**的 command 记一条 `commands` 事件（最终18场 7,728条）。所有实际都 `applied` 且有 recipients；0拒绝批、0被拒命令、0runtime error。事件原始 wrapper 有 matchId/seed/context，逐事件完整字段见 `raw/diagnostic/*.telemetry.json.gz` 的 `commands`。为方便分析额外产生 `analysis/command-events.csv.gz`（每条接受军令×每一实际普通接令单位一行=51,611行；主帅自身单列1,357条不并入单位接令事件）和 `analysis/commands.csv.gz`（每条接受 command 一行7,728，含1357 commander self）。原始计数字段：

- `tick,time`（对应要求 `issueTick,issueTime`），`side,agentId,decisionNumber,clientOrderId`；
- rawCommand（decide 返回副本；仅补了 evaluator 生成的 side/clientOrderId 缺失字段）、validatorUnitIds（V2验证后）、requestedUnitIds；
- `commandType,action,formation,group,target,orderVersion,actualRecipientIds,recipientPositions,recipientTypes`；
- `commanderPosition`、按 recipient 的 `commanderToRecipientDistance`、`previousEffectiveOrder`, `newEffectiveOrder`、`recipientStateChangeFlags`；
- `writtenScope`（unit-order-map / group-slot / formation-state / commander-order / squad-management）、`applied`、`latencyEligible`。

**raw / accepted / written / effective 区分：**

1. raw Agent command：strategy `decide` 的原始命令；拒绝的原始命令仅统计决策摘要，未保存全文；所有 accepted 的 rawCommand 保留。
2. accepted：V1/V2 validator 接受并规整的 command。
3. written：`applyAgentCommand` 实际写入状态：普通 unit_order 写入每个实际 recipient 的 `unitOrders[side].get(id)`；V1 group order 写 `game.orders[side][group]` 单槽（非每单位 map）；formation 直接改单位状态，不增 `nextOrderVersion`；主帅命令写 `commanderOrders` 和 `orders[side].commander`；squad_create/update/delete只改runtime squad元数据，计管理指令，不属于战斗传令距离，不产生受延迟影响的单位。
4. effective at update：`updateUnits` 开始 `orderFor(unit)` 解析的最高 version。诊断记录 `effective` 变更轨迹（18场合计52,355条变化，含首帧基线与普通单位的订单变化）；`becameEffectiveAtUpdate` 按该 tick final version==command.orderVersion。实际为51,611/51,611（100%）单位接令事件在首个 update 阶段成为有效命令。
5. same-tick overwrite：immediate newEffective 是本命令、但该 tick effective-phase final version 更高，或是其他命令覆盖。实际0条单位事件、0条命令（每个单位同一 tick最多1条命令）；不能把此零结果解读为引擎不会允许覆盖。
6. duplicate maintaining same intent：见§7。
7. actual intent change：`initial_order`之外 action/target 等变化，见§7。

**1条军令 vs N次接令：** 6,371条 latency-eligible unit_order有51,611 actual unit recipient-events，平均8.100926 recipients/command。1,357条 commander_order（actions仅move）单独计数，不作为距离延迟的 recipient。7,728 = 6,371 + 1,357。全部 accepted 都没有 formation / unit_formation / squad_create/update/delete / general V1 `order` 命令；这些路径存在于代码、研究插桩支持记录但本18场未出现，不能声称已测其行为频率。

**实际 recipients：** unit_order/squad_order取 `executeUnitCommandFor` 实际写入的 unitOrders 的新version单位（校验后仍过滤侧别、存活、非commander、弓兵弹药等）；本数据无执行期过滤掉者。formation取被 `setFormation/executeUnitFormation` 修改的存活普通单位；commander own取主帅自身但标 `latencyEligible:false`；squad mgmt无普通 recipients。`requestedUnitIds` 是 raw显式 unitIds（squad_order则解析后成员），V1/group无显式ID为空数组并有 group；`actualRecipientIds` 是引擎实际写入集合。

**actual change/duplicate 公开分类规则（逐 recipient-event 比较 apply 前后 `orderFor`）：** 决策摘要只写“有非空commands、进入validation”的2,955次；evaluator runtime总决策数为3,050，其余95次空返回在源码早返回，不计入命令但仍计入每决策分母。

- `initial_order`：该单位此前无有效命令（本数据首帧已有hold/默认等，实际上首事件也非null，因此该类0）。
- `action_changed`：action 不同。
- `target_unit_changed`：target.unitId不同。
- `tracking_same_unit_moved`：target.unitId相同且非空，x/z改变（同一单位目标跟踪）。
- `target_selector_changed`：x/z相同，priority/type/radius等非坐标字段改变。
- `target_point_changed`：同一action的目标点x/z改变（包含移动区域/阵位调整；仅凭观测不能区分微小重定位与有意新目标）。
- `formation_context_changed`：action/target相同但 order.formation context改变。
- `direction_context_changed`：action/target/formation相同但由位置派生的 order.direction改变。
- `repeat_same_intent`：以上所有行为字段都相同（除version/issuedAt/source/agentId/unitIds等bookkeeping）。
- 汇总“publicIntentRepeat” = **action及target完整payload相同**，不论derived direction/archive formation context；包含严格同payload和仅方向/formation context改变。

**重复不是行为中性：** 每个accepted unit order都会 `nextOrderVersion++`、写新版本并触发可能的即时状态改写；不能把相同action/target判为“没作用”。本报告只用“semantically same at issue”描述，不断言无行为后果。命令级重复/改变：若一个多单位command的recipients跨多类，标 `mixed`（19条），不强行归为单一类；unit-event级和command级表都输出。

**状态即时改写：** 对每个 actual recipient，apply前后快照 `formation, home, formationTarget, formationOffset`（均2D）；`recipientStateChangeFlags`记录是否改变。`executeUnitCommandFor` 对带有限x/z的 `move/advance/attackMove/retreat/regroup/defendArea` 立即 `reanchorUnitsAt`；`holdPosition/stopPursuit`将 home/formationTarget设到当前位置、offset=(0,0)；formation整组立即重算；主帅hold立即设home；manual/quick还会写 quick/selection等非Agent快照。详见 `COMMAND_PATH_AUDIT.md`。

**时间间隔：** 按 `(matchId,side,unitId)` 对实际 accepted unit recipient-events 按 `(tick,commandSeq)` 排序；`updateIntervalSec=(next.tick-tick)/30`。从成为有效到下一次effective-order变更（诊断 only changes）同值；最早事件前无前项，终局仍在效的最后1800条为右删失，不入分位数。所有完成间隔 min=1.2s，无 same-tick两次普通命令。

**指标及权重：**

- 军令等权：每个accepted command/ recipient row等权（分布/覆盖）；速率与每决策采用match级率的加权平均，权重为该match accepted命令数（commander self命令用其自身数）；报告另给pooled（总计数/总时间）。
- 实际单位接令事件等权：每Unit recipient-event等权；速率/每决策按match的收件人数加权；覆盖率为size-biased（随机抽一个接令事件所见该cmd覆盖人数）。
- 每场等权：先各场算指标，再对18场算术平均；对分布均值/中位数/P90等先算每场值再平均。JSON中给 `weighting` 及pooled供对照。
- 这些权重是敏感性视图，不用于隐藏差异；`command-summary.json` 同时保留原始总计数。

## 7. 距离与延迟公式、端点

- `d` = 发令瞬间主帅 `(x,z)` 到**实际接令单位** `(x,z)` 的二维欧氏距离；主帅自身命令排除；不给一个general group指派一个中心距离（alternative统一中心只作敏感性分析§8）。
- 三套公式逐字：`T1(d)=min(1.05,max(0,d−15)×0.015)`；`T2(d)=min(2.10,max(0,d−15)×0.030)`；`T3(d)=min(3.15,max(0,d−15)×0.045)` 秒。
- 连续保留 `arrivalTime=issueTime+T(d)`；tick投影固定 `Math.round(T(d)×30)`，`arrivalTick=issueTick+round(...)`。32/63/95为各模型最大舍入tick。**Math.round仅本轮诊断投影，不是正式引擎规则或承诺。**
- 距离区间端点：`0–15m = [0,15]`（15.0含在内，且T=0）；以后每档 `(前界,后界]`，即15–25为 `(15,25]`，依次；`85m以上 = d>85`。用于命令距离分布和军令比例。第9章权重表另拆分。
- 生存/到达比较使用原始 immediate run：`death.time < issueTime+T` 为到达前死亡，`death.tick < arrivalTick`为tick版；`arrivalTime > terminal.elapsedSeconds`为晚于终局（tick analog同理）。target仅当接受target带 `unitId`（43条unit_target commands，243 recipient-events；本资料unit-target仅focus）判“目标死亡”；区域目标不适用，不以0或100%填充。recipient死亡检查所有51,611单位事件。
- “上一命令仍在外”=`prev.issueTime+T_prev > cur.issueTime`；`pendingDepth`=在cur发令时尚未到达的更早命令数。overtake=`cur.arrivalTime < prev.arrivalTime`；tick analog用tick投影。相邻是同单位 successful accepted unit recipient序列（不按action过滤）。
- within-command spread=`max_i T_i − min_i T_i`（同发令时刻）；tick spread analog。
- group-center alternative：每个实际command的recipient位置几何均值 `center`；`d_center=distance(commander,center)`，延时 `T(d_center)`给全组统一。配对差=`centerT − mean_i T(d_i)`；同列表保留逐recipient `|centerT−T_i|`。这是敏感性反事实，不是报告主口径。
- **所有延迟结果只是静态离线投影。** 原模拟没有延迟/取消/重排任何命令，所以不得解释为实际胜负、实际失效率、真实伤亡或强度变化。`raw/control` 与 `raw/diagnostic` 是原始即时轨迹。

## 8. A窗口、原生终局与缺失

- 1800 tick窗口只在分析位置时序/分阶段时截取，不生成第二条 evaluator结果、不把其当独立对局、不重新定胜负。完整评估/结果判定用原始终止。18场最短 tick2067 >1800，因此所有对局A窗口都恰好1800 tick（末样本1800），没有早终截断；A依然不是独立60秒比赛。
- `null`：某类型全灭的 centroid=n，及确实无 corresponding 对象时保持null输出到JSON；CSV为空白（非0）。位置metrics n可能小于7333（无普通单位/无活跃交战），`position-summary.json`逐项显示n。
- 0.5s采样可能错过两次采样之间位置/目标的瞬时变化；位置均值等依sample权重呈现。累计移动使用每tick仪表补偿。guard/engagement是采样时点，不声称事件级。
- 全军只有一次主帅死亡（Muse 作为 player 的 `apex-vs-muse__993102__player-muse`），one terminal dead sample排除于存活时间比例；其它队伍主帅均存活终局。
- 没有把safety limit当正常结束；无拒批/异常/冲突，数值/输入自原始结果。

## 9. 复现

要求环境：已验证 Node v26.14.0、Windows x64；没有新增第三方库。Chrome未用于本轮离线模拟。

从仓库根执行（普通 PowerShell 中分步）：

```powershell
cd agent-kit; npm test; cd ..
# 可选：正式测试只读验证研究未改规则；本轮未重跑旧80场等
node stages/D-01.1/scripts/run_experiments.mjs --out stages/D-01.1/raw
node stages/D-01.1/scripts/analyze_parity.mjs
node stages/D-01.1/scripts/analyze_commands.mjs
node stages/D-01.1/scripts/analyze_positions.mjs
node stages/D-01.1/scripts/analyze_latency.mjs
node stages/D-01.1/scripts/build_charts.mjs
node stages/D-01.1/scripts/make_manifest.mjs
```

`run_experiments.mjs` 默认创建 OS临时 runtime并删除，可 `--out` 改目的；一次性重跑全矩阵会覆盖同路径raw证据（含wall metadata），因此复核请先复制或另给 `--out`。完整最终数据已归档，本MANIFEST固定当前字节。压缩文件均可 `gzip`/`node:zlib.gunzipSync` 无损还原；`analysis/*.csv.gz` 是派生表，`raw/*.json.gz`是原始。正式 evaluator/loader/source在脚本全程只读。

**观测局限：** 单次诊断运行对执行路径增加读取、复制与数组写入，可能影响wall时间/GC/内存，未用于性能结论；不改变RNG、顺序、数值、输入快照、决策频率或状态写。行为等价性由逐场结果与固定tick/命令状态轨迹验证（见 BEHAVIOR_PARITY）。Event raw记录的是accepted apply阶段，不是“未接受前校验器内部所有尝试”的完整trace；被拒命令仅最终计数/决策摘要。插桩不用于手动/CPU/quick动作的正式采集；这些路径只在源码审阅，不声称有运行样本。所有策略均为V2，因此不能用本数据比较V1实测行为；V1保留源码审阅结论。主帅造成伤害的“实际”依赖wrapper标定的HP差和死亡事件，只2次命中事件，统计功效很低。
