# D-01.1 主帅使用现状与军令距离诊断｜交付索引（评审批次2）

**状态：首次独立评审“部分通过，修订后复核”；本轮修订已完成，等待第二次独立评审。** 原研究提交`46d06f886f5e16d002234274332a2b5a6a65903d`中的原始证据全部保留；本修订新增独立提交，仅改离线分析、派生表/图、文档、清单。没有重新运行比赛、测试、浏览器或模拟，没有改正式引擎/网页/evaluator/loader/策略/协议/测试/fixture、历史阶段证据、management、ISSUES或稳定标签；未合并main、未建标签、未启动D-01.2/D-01.3。

研究分支`research/d01-commander-diagnostics`，父提交`46d06f886f5e16d002234274332a2b5a6a65903d`。正式main仍`8d404b942477f92b743a185b03ffa3c9c7413387`，D2.2仍`586348ff5d105048881c709946f7a8c392dfdcb7`。最终提交SHA、清单哈希与远程结果见提交回执及[REVIEW_REVISION.md](REVIEW_REVISION.md)。

**先读修订记录 [REVIEW_REVISION.md](REVIEW_REVISION.md)**，再看 [REPORT.md](REPORT.md)、[DESIGN_RECOMMENDATIONS.md](DESIGN_RECOMMENDATIONS.md)。修订前原结论不删除历史，但在当前文档中已更正。

## 文档

| 文件 | 内容 |
|---|---|
| [REVIEW_REVISION.md](REVIEW_REVISION.md) | 首次评审结论、R1–R4问题/原因/修订方式、前后关键数字、保护证据、检查结果、剩余局限 |
| [REPORT.md](REPORT.md) | 修订后综合报告：双窗口、前/后令、重复、批次同步、策略混杂、建议摘要 |
| [METHODOLOGY.md](METHODOLOGY.md) | 预注册/原始证据不变、双窗口整数定义、前后令/间隔、批次层级、插桩、定义、null与局限 |
| [COMMAND_PATH_AUDIT.md](COMMAND_PATH_AUDIT.md) | V1/V2完整路径；**V2也在校验后按顶层priority稳定升序排序**；CPU/手动/快捷/重演 |
| [BEHAVIOR_PARITY.md](BEHAVIOR_PARITY.md) | 原始行为等价性证据，本轮未改、不变；18/18及轨迹一致 |
| [LATENCY_PROJECTION.md](LATENCY_PROJECTION.md) | 修订后延迟投影：A/B、前后令两套动作表、L1/L2/L3、中心/拆单边界 |
| [DESIGN_RECOMMENDATIONS.md](DESIGN_RECOMMENDATIONS.md) | 修订后14问题与设计建议：绝对等待、批内时差、重叠来源分开判断 |
| [MANIFEST.sha256](MANIFEST.sha256) | 本次修订后清单（排除自身）；原147项哈希可从父提交/原提交取得 |

## 必须先知道的三项更正

1. **前令A vs 后令B：**49,811个同单位相邻对，`A.arrivalTime>B.issueTime`。按前令A分组（哪类命令还在途中又被重发）：retreat19,520对，T2未达17,281=88.53%、T3未达17,771=91.04%；flank900对33.56%/44.89%；charge1,132对3.18%/13.16%。按后令B分组（发该动作时上一条未到）：charge1,391条中325=23.35%在T2未达，其中300条前令是Apex retreat。旧表误把B当A，已由`latency-impact-by-preceding-action.csv`、`...following-action.csv`分别替换。
2. **首次外部命令/真正改令：**1,800条是默认→首条外部，单列`first_external_order`；相邻两次外部命令`action_changed`是4,364（不是6,164）。公开完全重复1,479中312条仍改home；严格重复635中58条仍改home。
3. **窗口：**A=整数`1≤tick≤min(1800,terminalTick)`，含tick1800；旧P1–P3右开合计4,320漏了tick1800的36条。正确A活主帅4,356、普通军令4,740、接令40,219、配对38,419；B仍7,333/6,371/51,611/49,811。A/B都只是同18场的窗口，不是额外对局。

**另：** V2在整批原子校验后也`accepted.sort((a,b)=>a.priority-b.priority)`稳定升序；本轮7,728 raw均无顶层priority，排序无操作、统计不受旧文档错误影响。D-01.2是设计/传令语义，D-01.3是隔离原型与实战验证；均未启动。

## 修订后的主要结果

- A/B核心：T1/T2/T3单位事件均值 A=.439401/.878803/1.318204s，B=.504546/1.009092/1.513638s；平均发令距离43.6273/48.0297m。B T2/T3前令未达21,186(42.53%)/24,275(48.73%)，A 12,577(32.74%)/15,510(40.37%)。T3 ≥2旧令B17,587、A9,527。三模型overtakes均0。
- 批次L3 B：Apex868批T1均值.236526/P95.298759、≥0.6s为0批；MiniMax537批.354465/.713004、62批；Muse496批.390415/1.050、97批。最大绝对等待为Apex（T1/T2/T3 .835/1.670/2.505s），最大批内跨兵种时差是Muse/MiniMax，必须分开。A窗L3=1418批，T1 P95为.861291s。样例Muse tick361决定11命令80–84跨4兵种理论时差1.05s已复核。
- 策略混杂：B T2/T3重叠Apex19,609/20,407（贡献92.56%/84.07%），MiniMax1169/2817，Muse408/1051。Apex的retreat19,613/19,791；T2重叠中16,574（78.23%）是Apex长枪/刀盾连续retreat目标x±20m,z不变；源码交替横移。排除Apex后T2/T3 5.97%/14.65%；仅MiniMax–Muse12,462对10.03%/18.39%；每场等权34.68%/41.61%；>120s的5,252接令全Apex且全target_point_changed。
- 原“3场hp-threshold长局”笔误：归档原始结果只有**2场**（均apex-vs-minimax seed993100/993102, player-minimax, tick7201）。排除这2场T2/T3为30.6485%/38.0014%；未虚构第三场。报告不再称“3场”。
- 活跃交战代理：首tick1800名普通单位中1660被原代理标active，其中1564仅因目标在+随机初值attackTimer>0；保留指标但只作弱代理，不能证明实际接战/伤害/协同。15m连续无跳变（到15线性从0起）；只有tick舍入台阶。拆单数学不改T但109/2955非空批超40条上限且阵位变，不能只说调度成本。

## 证据与可复现索引

### 不变原始（父提交哈希受保护）

- `raw/**`：18诊断.result +18 control、18 telemetry+18 samples、4条轨迹、config/run-results。原字节未改。
- `instrumentation/**`：原观测钩子/ patch/hash，未改。
- `scripts/run_experiments.mjs`、`scripts/build_instrumentation.mjs`未改；未运行。
- `analysis/behavior-parity.json`原sha256仍等于父提交；18/18九字段、归一digest、轨迹hash不变；`analysis/formal-npm-test.log`44/44原日志未改、本轮未重跑正式套件。
- 仅派生输出改/新增：`analysis/command-summary.json`、`latency-summary.json`、`position-summary.json`、修改的CSV/gz等；schema版本标`2-revised`。原始数据未重写。

### 修订派生入口

- `analysis/window-summary.json`、`window-core-summary.csv`、`window-latency-summary.csv`：A/B全量位置、亲卫、移动近似、伤害、军令、延迟、pending/overtake、transition、intervals、L1/L2/L3及按Agent。
- `analysis/batch-synchronization.json`/`.csv`：L1/L2/L3×T1/T2/T3×连续/tick×A/B×Agent，0/0.3/0.6/1.2阈值及重点样例。
- `analysis/confounding-sensitivity.json`、`confounding-by-agent.csv`：分策略、每场等权、去Apex、仅MiniMax-Muse、去长局、晚段、Apex横移。
- `analysis/command-summary.json`、`command-events.csv.gz`（仅51,611普通单位事件）、`commander-order-events.csv.gz`（单拆1,357主帅自身行）、`commands.csv.gz`（7,728 accepted）、`match-command-summary.csv`（intervalsCompleted和49,811）、`commands-by-*.csv`、`duration-by-action.csv`9行/`duration-by-type.csv`5行。
- `analysis/latency-summary.json`（schema2-revised；actionImpact前后两套）、`latency-by-recipient.csv.gz`、`latency-by-command.csv.gz`、`latency-impact-by-preceding-action.csv`/`...following...`、`latency-by-type.csv`/`agent.csv`。`targetUnitId`只当前令；旧目标在`previousTargetUnitId`，不再回填volley。
- `analysis/revision-consistency-checks.json`：本轮独立离线一致性检查结果（见REVIEW_REVISION）；`scripts/analyze_revision.mjs`、`scripts/verify_revision.mjs`新增，旧分析脚本/filter责任修正。`scripts/build_charts.mjs`新增`figures/batch-synchronization.svg`，原图按修订数据重绘；18轨迹/热力图原始输入未变。

**停止位置：修订完成，等第二次独立评审。** 未运行新比赛/联赛/模拟、未运行正式测试、未修改正式游戏或延迟实现、未启动后续阶段。
