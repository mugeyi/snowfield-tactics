# D-01.1 主帅使用现状与军令距离诊断报告（评审修订版）

**状态：首次独立评审部分通过、修订完成，等待第二次独立评审。** 修订在 `research/d01-commander-diagnostics` 新提交；不重新运行实验、不启动 D-01.2/D-01.3、不修改正式规则或实现、不合并 main、不建标签。

修订依据和逐项变化见 [REVIEW_REVISION.md](REVIEW_REVISION.md)。原始证据基线仍是 `46d06f886f5e16d002234274332a2b5a6a65903d`：`raw/`、`instrumentation/`、原实验/插桩脚本、原行为等价性数据与正式测试日志均保持原字节。可改的只有离线分析、派生统计/图表、文档和清单。

## 1. 保留的基础与新增验证

- 18场诊断、18场原版无插桩对照、9组换边、36份原结果摘要、18组行为等价性、换边完整对局轨迹，全部保留。所有原始结果仍是**即时规则**轨迹，未施加任何延迟。
- 最终18场 `termination.source=engine`；0拒批、0拒令、0运行错误、0冲突、0 safety_limit。终止tick2067–7201（68.9–240.03s）；**2场** hp-threshold（均为tick7201）、1场主帅阵亡、15场普通军覆没。原报告的“3场hp-threshold”是笔误，已核对原始结果改正；本轮指令中的“排除3场长局”因而只能按实际存在的2场执行，见§5。
- 决策总3050次、非空批次2955；accepted命令7,728 = 普通单位6,371 + 主帅自身1,357。普通接令事件51,611；单位事件首update生效51,611/51,611，同单位同tick覆盖0。
- 报告和脚本不再把默认hold→首条外部命令称为“改令”。`command-events.csv.gz`现只含51,611条普通单位接令；1,357条主帅自身行单独在`commander-order-events.csv.gz`。

## 2. 双观察窗口（修订核心）

**A：整数tick `1 ≤ tick ≤ min(1800,terminalTick)`；B：`1 ≤ tick ≤ terminalTick`。** 18场终局都晚于1800，因此A恰截至tick1800。A和B是同一18场的两个观察窗，不是额外36场或新的60秒正式成绩。A内相邻对必须前后两令都在窗口内。

| 指标 | A窗口 | B窗口 |
|---|---:|---:|
| 存活主帅位置样本 | 4,356 | 7,333 |
| 普通单位军令 / 主帅自身军令 | 4,740 / 658 | 6,371 / 1,357 |
| 普通单位实际接令事件 | 40,219 | 51,611 |
| 完成相邻接令对 | 38,419 | 49,811 |
| 平均发令距离 | 43.6273m | 48.0297m |
| T1/T2/T3连续平均延迟 | 0.4394 / 0.8788 / 1.3182s | 0.5045 / 1.0091 / 1.5136s |
| T2前令未达（连续） | 12,577（32.74%） | 21,186（42.53%） |
| T3前令未达（连续） | 15,510（40.37%） | 24,275（48.73%） |
| T3发令时≥2条旧令未达 | 9,527 | 17,587 |
| 无14m亲卫存活样本 | 2,051/4,356 = 47.08% | 3,964/7,333 = 54.06% |

A右删失的1,800条尾记录是：934条单位在窗内死亡且无后续、282条存活至窗尾且无后续、584条下一条外部命令在tick1800之后（窗口截止，**不是**比赛终局）。B的1,800条是1,306条终局前死亡、15条终局tick死亡、479条存活至终局。不得把无后续误写成命令一直有效至死亡/终局。完整A/B位置、亲卫、伤害、军令、延迟、批次和各策略分层在 [window-summary.json](analysis/window-summary.json)、[window-core-summary.csv](analysis/window-core-summary.csv)、`analysis/window-latency-summary.csv`。

**长局权重：** tick>3600（>120s）有5,252次普通接令，全部来自Apex且全部是同动作目标点变化（retreat4,848、defendArea404）。去掉>120s段会使总体均值等下降；必须保留完整B原值并与A/每场等权/排除长局敏感性并列，不让长Apex尾部自动主导全部结论。

## 3. R1：前令/后令方向、间隔、重复

同一单位相邻两条A→B：第一套**按前令A动作**问“A发后在其到达前又有B的比例”；第二套**按后令B动作**问“发B时上一条A仍未到的比例”。两套各有49,811对，不能混称。连续判据 `A.arrivalTime>B.issueTime`，tick判据 `A.arrivalTick>B.issueTick`；两者并存。

**前令A分组（连续；tick全表见 JSON/CSV）**

| 前令动作 | 有后令的A | T2前令未达 | T3前令未达 | A→B间隔中位/P90 |
|---|---:|---:|---:|---:|
| retreat | 19,520 | 17,281 = 88.53% | 17,771 = 91.04% | 1.2 / 1.2s |
| flank | 900 | 302 = 33.56% | 404 = 44.89% | 1.2 / 4.8s |
| charge | 1,132 | 36 = 3.18% | 149 = 13.16% | 3.6 / 20.4s |
| defendArea | 17,560 | 2,925 = 16.66% | 4,231 = 24.09% | 1.2 / 2.4s |
| volley | 7,701 | 492 = 6.39% | 1,238 = 16.08% | 1.2 / 3.6s |
| move | 776 | 66 = 8.51% | 145 = 18.69% | 3.6 / 8.4s |
| holdPosition | 493 | 14 = 2.84% | 69 = 14.00% | 2.4 / 8.4s |
| attackMove | 1,526 | 60 = 3.93% | 257 = 16.84% | 2.4 / 8.4s |
| focus | 203 | 10 = 4.93% | 11 = 5.42% | 1.2 / 2.4s |

**后令B分组**的例子：`charge`有1,391条后令，325条（23.36%）发charge时前令未到，其中300条前令是Apex的retreat；但按前令retreat分组只算retreat；按前令charge分组，charge在其到达前被重发的比例只有3.18%。三种问题（当前命令本身的T≥1.2s、按前令、按后令）不能互代。完整后令表与tick值见 [LATENCY_PROJECTION.md](LATENCY_PROJECTION.md)、`analysis/latency-impact-by-preceding-action.csv`、`...-following-action.csv`、`latency-summary.json.actionImpact`。

**间隔与删失：** 直接从每对A,B的tick差构造，A存`intervalToNextSec`、B存`intervalFromPreviousSec`；不再用hasNext行读“与上一令的间隔”。完成49,811对，全部≥1.2s：min1.2、P50 1.2、mean1.967156、P95 4.8、max49.2s。9动作、5兵种的时长表已完整重写（非循环覆盖）。空值不参与统计、不转0；首条没有前interval，最后一条没有后interval。A窗内完成38,419对，尾1,800条原因见§2。

**改令/重复（B窗相邻外部命令）：**

| 类别 | 事件数 | 占49,811 |
|---|---:|---:|
| 动作改变（相邻外部A→B；不含首令） | 4,364 | 8.761% |
| 动作同、目标点改变 | 43,033 | 86.393% |
| 动作同、目标单位改变 | 56 | 0.112% |
| 同一目标单位持续跟踪、坐标改变 | 4 | 0.008% |
| 选择器/半径等非坐标字段改变 | 875 | 1.757% |
| 公开动作+目标完全重复（含仅派生方向context变） | 1,479 | 2.969% |
| 其中严格行为字段也全同 | 635 | 1.275% |

首条外部命令（默认hold→external）1,800条单列；原action_changed6,164=1,800首令+4,364真正相邻外部改动作，不能再混用。公开重复1,479中312条仍改变home；严格重复635中58条仍改变home（均动作名可能holdPosition等），证明“参数相同≠无状态后果”。`direction_context_changed`844包含在公开重复内；旧`first_external_order`被错误混入action。A窗对应动作改3,696、目标点32,978、公开重复1,058、严格重复262等见window-summary。

## 4. R2：决策批次同步性（同令L1与同批L2/L3分开）

分组键`matchId+side+decisionNumber`，保留普通单位actual recipients，主帅自身命令排除。L1=单条军令至少2 recipients；L2=同决策至少2条普通单位军令；L3=同决策至少2种普通兵种。三层不是同一单位，L2/L3有交叉不能相加。逐层`spread=max(T_i)−min(T_i)`、tick analog；主帅命令不参与。

**B窗T1连续时间差**（完整T1/T2/T3、tick、零/≥0.3/≥0.6/≥1.2及按Agent在 [batch-synchronization.json](analysis/batch-synchronization.json)、[batch-synchronization.csv](analysis/batch-synchronization.csv)）：

| 层级 | 组数 | 平均 | P50 | P90 | P95 | 最大 | 0差 | ≥0.3s | ≥0.6s | ≥1.2s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| L1 单条多单位军令 | 6,055 | 0.067838s | 0.070572 | 0.131607 | 0.139457 | 0.444337 | 15.640% | 0.165% | 0% | 0% |
| L2 同决策多单位军令 | 1,930 | 0.306515s | 0.261473 | 0.560801 | 0.740601 | 1.050s | 1.865% | 29.171% | 8.238% | 0% |
| L3 同决策跨兵种 | 1,901 | 0.309994s | 0.265720 | 0.566317 | 0.740993 | 1.050s | 1.526% | 29.616% | 8.364% | 0% |

L3 tick极差P95 22、max32。T2/T3连续spread最大L1为0.889/1.333s、L2/L3为2.10/3.15s，tick最大L1 27/40、L2/L3 63/95；完整见JSON。

**B窗L3按策略 T1：** Apex868批 mean0.236526s/P950.298759s/≥0.6s 0；MiniMax537批 mean0.354465s/P950.713004s/≥0.6s62(11.5456%)；Muse496批 mean0.390415s/P951.050s/≥0.6s97(19.5565%)。所以最大**绝对等待**是Apex，最大**批内跨兵种时差**是Muse/MiniMax；两种风险不同，不能再说延迟主要影响Apex而涵盖全部同步性。

**A窗：** L1 4,576、L2 1,444、L3 1,418；T1 L3 mean0.339283s/P950.861291s/max1.05s；L3 byAgent Apex521 mean0.242416/P950.298764，MiniMax468 mean0.37134/P950.730916，Muse429 mean0.421951/P951.05。每窗T2/T3完整。

**重点样本已独立复算：** `apex-vs-muse__993100__player-apex`，side enemy（Muse），tick361，decisionNumber11，普通命令seq80–84（84flank、83/82spear defendArea、81horsearcher volley、80archer volley），覆盖archer,horsearcher,spear,lancer4种、38 recipient events。T1理论时差1.05s、T2 2.10s、T3 3.15s、tick差32。seq85是commander_order move，已排除。批次键每个仅一个tick（无multitick组）。同一批不必然被作者要求同时执行；分布只量化理论时差，不能声称协同已受损。**原D2.2即时规则未施加延迟；“即时基线已存在距离传令不同步”的说法撤回。**这些只是如果按候选公式的静态投影。

## 5. 策略混杂、长局与Apex横移专项

**B窗相邻对**（门控均事件等权；原始总体保留）：

| 策略 | 相邻对 | T2前令未达 | 占全部T2重叠 | T3前令未达 | 占全部T3重叠 |
|---|---:|---:|---:|---:|---:|
| Apex | 23,412 | 19,609（83.756%） | 92.556% | 20,407（87.165%） | 84.066% |
| MiniMax | 14,590 | 1,169（8.012%） | 5.518% | 2,817（19.308%） | 11.604% |
| Muse | 11,809 | 408（3.455%） | 1.926% | 1,051（8.900%） | 4.330% |
| 合计 | 49,811 | 21,186（42.533%） | 100% | 24,275（48.734%） | 100% |

**敏感性（描述性、不替代总体B）：**

- 每场先算再18场等权：T2 34.6768%、T3 41.6057%；事件等权B为42.5328%/48.7342%。长Apex场在事件权重下更重。A窗事件权重T2/T3 32.7364%/40.3706%。
- 排除Apex接令事件：相邻对26,399，T2 1,577=5.9737%、T3 3,868=14.6521%。Apex移除后T3重叠仍主要来自MiniMax（2,817；占其自身19.31%）；不是“全部延迟问题只属于Apex”，但Apex贡献T2的92.56%、T3的84.07%。
- 仅MiniMax–Muse直接交手6场：相邻对12,462，T2 1,250=10.0305%、T3 2,292=18.3919%，仍存在同单位重发追尾。
- **长局：** 归档原始结果可识别为原生时间裁决的只有 **2场** hp-threshold、均tick7201：`apex-vs-minimax__993100__player-minimax`、`apex-vs-minimax__993102__player-minimax`。本轮指令参考说“排除3场”，但实际数据只有2场符合；不虚构第三场。排除这2场后相邻对36,775，T2 11,271=30.6485%，T3 13,975=38.0014%，原始总体不变。此差异列入REVIEW_REVISION与一致性检查。
- >120s（tick>3600）普通接令5,252次全部来自Apex且全部`target_point_changed`：retreat4,848、defendArea404。总体均值/动作尾部受Apex长局策略影响，不能把retreat一词直接读成紧急撤退。

**Apex横移：** B中retreat接令19,791次，19,613来自Apex；T2的21,186重叠中19,609来自Apex；其中16,574（78.231%）为Apex长枪兵/刀盾兵连续两次`retreat`：目标x变化恰20m、z不变（T3该模式17,030次）。Apex源码`wave=memory.turn%2?1:-1`、`retreat post(6,wave*10)`等解释为周期性横移战术。它是真实的输入目标变化，不是无变化重复；也不是传统紧急撤退，不能据此说该动作类别天然对延迟敏感。

**解释更新：** 最大绝对等待仍为Apex（T1/T2/T3均值0.835/1.670/2.505s；单位事件）；最大批内跨兵种时差为Muse/MiniMax；最大理论重叠率/数量为Apex（其83.8%/87.2%，贡献92.6%/84.1%）。早期“距离延迟主要影响Apex”须限定为**绝对等待/重叠**，不能外推到同步性。所有结论受三策略具体写法混杂；不能从本样本证明真实协同/胜负/站位适应。设计建议见§8。

## 6. 保留的主帅行为与风险发现

- **位置/亲卫（B窗7,333；A窗4,356）：** Apex无14m亲卫95.69%（2,399/2,507；原文档一处96.69%是笔误已改正），MiniMax36.26%，Muse27.55%，全体54.06%。Apex源主动驻边角（x≈+70,z≈±80）；MiniMax/Muse贴身。A窗无亲卫47.08%，按Agent Apex92.56%、MiniMax32.02%、Muse16.67%。Apex每tick累计84.36m/平均0.999m/s；MiniMax468.79m/3.854；Muse348.34m/3.861（B原telem exact）。A窗精确分窗位移不可从原始全场累计还原，仅给0.5s采样折线估计（mean Apex78.65、MiniMax185.23、Muse167.79m；低估曲线，不冒充逐tick）。完整距离分位/按Agent/对手/phase在原position-summary与window-summary。
- **伤害：** B 68 incoming、16 match-side wounded、12 shared、30 directs guard redirects、direct HP loss681.58、guard actual182.76、1 death；A 24 incoming、8 wounded、3 shared、9 redirects、direct254.71、guard56.21、outgoing0。全部36/36 HP/guard cross-check保持。主帅输出仅MiniMax2次=40.05HP、1kill，样本量小。
- **活跃交战代理局限：** `attackTimer`含随机初值。tick1的1,800普通单位中1,660被原`nearestEngaged`代理标活跃，其中1,564仅因“有目标且timer>0”而误判，不能据此判断真实接战开始。保留指标必须标为弱代理；本轮不从它解释“实际交战单位”或伤害。未新增实验。
- **拆单边界：** 保持发令时刻/位置时，按各recipient算延迟数学上分包不改变d/T；但全拆成单人会新增45,240条且2955非空决策有109个超V2每批40条上限，分组变化也影响centroid/阵位计算。因此不能说“只增加校验调度成本”，实际协议不可直接展开；且无距离套利不意味着实际可行。
- **15m：** 连续公式T(15)=0，15之前恒0、之后斜率连续增加（从0起）**没有跳变**；只有`Math.round(T×30)`离散投影在阈值（如0.5tick处）有台阶。15m免延迟与14m亲卫语义不同，不应因接近当作保护科学等价；可产生集中贴圈风险，未证实。

## 7. 交付与复现

主入口 [README.md](README.md)、[METHODOLOGY.md](METHODOLOGY.md)、[COMMAND_PATH_AUDIT.md](COMMAND_PATH_AUDIT.md)、[BEHAVIOR_PARITY.md](BEHAVIOR_PARITY.md)、[LATENCY_PROJECTION.md](LATENCY_PROJECTION.md)、[DESIGN_RECOMMENDATIONS.md](DESIGN_RECOMMENDATIONS.md)、[REVIEW_REVISION.md](REVIEW_REVISION.md)。修订后的源数据未动：`raw/**`、`instrumentation/**`原有字节。新增派生物：`analysis/window-summary.json`、`batch-synchronization.json`、`confounding-sensitivity.json`、`revision-consistency-checks.json`及对应CSV。`scripts/analyze_revision.mjs`/`verify_revision.mjs`仅离线读原始归档。

复现（仅离线，不会重跑比赛/测试，不写raw）：

```powershell
node stages/D-01.1/scripts/analyze_commands.mjs
node stages/D-01.1/scripts/analyze_latency.mjs
node stages/D-01.1/scripts/analyze_positions.mjs
node stages/D-01.1/scripts/analyze_revision.mjs
node stages/D-01.1/scripts/build_charts.mjs
node stages/D-01.1/scripts/verify_revision.mjs
node stages/D-01.1/scripts/make_manifest.mjs
node stages/D-01.1/scripts/make_manifest.mjs --verify
```

**停止：修订完成、等待第二次独立评审。未重新运行18/36场、未运行正式测试、未启动后续。**
