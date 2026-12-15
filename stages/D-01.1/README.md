# D-01.1 主帅使用现状与军令距离诊断｜交付索引

**状态：已完成，等待独立评审；停止在 D-01.1。** 仅现状诊断和静态离线投影；未实施正式/实验性延迟或任何战斗行为改动，不启动 D-01.2/D-01.3，不合并 main。研究分支 `research/d01-commander-diagnostics`，基线 `main@8d404b942477f92b743a185b03ffa3c9c7413387`，正式规则 `stable-2026-12-15-d2.2`（`586348ff5d105048881c709946f7a8c392dfdcb7`，D2.2 Identity不变）。

先读 [REPORT.md](REPORT.md)。全部结论、限制与后续最小建议；DESIGN_RECOMMENDATIONS 对14问题逐条回答。

## 文档

| 文件 | 内容 |
|---|---|
| [REPORT.md](REPORT.md) | 有效场次、关键结果、设计摘要、交付地图、停止位置 |
| [METHODOLOGY.md](METHODOLOGY.md) | 预注册配置、隔离观测方案、字段/阈值/权重/端点/null、行为等价口径、复现 |
| [COMMAND_PATH_AUDIT.md](COMMAND_PATH_AUDIT.md) | V1/V2→校验→apply→orderFor→behavior；CPU/手动/六种快捷/战录重演审阅 |
| [BEHAVIOR_PARITY.md](BEHAVIOR_PARITY.md) | 两身份hash、18配对逐字段相等、归一digest、完整换边轨迹 |
| [LATENCY_PROJECTION.md](LATENCY_PROJECTION.md) | T1/T2/T3连续/ticks指标、权重/兵种/Agent/特殊静态反事实 |
| [DESIGN_RECOMMENDATIONS.md](DESIGN_RECOMMENDATIONS.md) | 14问题回答、反对/推荐理由、后续最小隔离实验建议 |
| [MANIFEST.sha256](MANIFEST.sha256) | 本目录除自身外的逐文件 SHA-256（生成于最终文档完成后） |

## 实验矩阵与身份

- `3 pairs × 3 seeds {993100,993101,993102} × 2 orientations = 18` 诊断 + 对应 **18原版无插桩 control**。全部 native/30Hz/`safetyTicks9000`、标准阵容15/10/12/8/5、阵型line/line/line/wedge/loose。
- 正式策略按原文件：`chatgpt-apex-4.0.0.mjs`、`minimax-v2-agent-2.0.0.mjs`、`muse-v2-agent-0.7.1.mjs`；三者V2。文件raw/canonical SHA256在`raw/experiment-config.json`与[METHODOLOGY.md](METHODOLOGY.md)。
- 18场诊断全部engine终局，0 safety_limit、0 engine_error、0 rejected/error/conflict。无下阶段的样本扩张或历史联赛重跑。
- A窗口=tick1–1800仅行为观察（全部到1800）；B=完整native；不将A伪称60秒独立正式比赛。

## 直接读数

- **Apex vs其余不是同一种主帅用法：** Apex 4.0.0的`escapePoint`主动把主帅驻到边角；无亲卫时间95.69%、边缘带91.38%、角落89.95%，主帅无伤/无输出却在本组12/12胜。MiniMax/Muse无亲卫36.26%/27.55%，边角主阈值0%；最近友军中位10.77/6.18m（Apex67.32m）。不能以全体均值声称强策略普遍远置。
- **请求距离延迟的主要代价几乎落在Apex：** 51,611次实际单位接令（6,371条unit_order；另有1,357条commander自身命令排除延迟）。按单位事件T1/T2/T3平均延迟：Apex .835/1.670/2.505s；MiniMax .266/.531/.797s；Muse .158/.315/.473s。全体均值.505/1.009/1.514s是事件等权；权重敏感性在latency-summary。
- **T1无跨决策重叠；T2/T3经常追尾：** 决策周期1.2s，T1 cap1.05s → pending0。T2相邻重发中上一令尚未理论到达42.53%（21,186/49,811），T3 48.73%（24,275）；T3还有17,587事件（35.3%）发令时已有≥2条旧令pending。overtake三模型均0。全为静态投影，不是实际失败/胜负。
- **即时状态并不只在order对象里：** 实测retreat/defendArea/attackMove/move/hold等大量立即重写home/formationTarget/formationOffset；另有formation、quick、attackTimer、manual锁、commander orders路径。详情与源码行见COMMAND_PATH_AUDIT。
- **最重延迟不建议直接用：** T2/T3静态负担高且主要作用在Apex；建议不直接采用线性距离延迟，保留T1为后续最小、可回退隔离试验候选，并与更简单的固定一周期等替代比较。未授权不启动。

## 证据目录

### `raw/`

- `experiment-config.json`：冻结配置、18 matchId、策略raw/canonical哈希、instrumentation真实hash。
- `control/<matchId>.json`：18正式原版结果（official `rules.engineSha256=2e9d…`）。
- `diagnostic/<matchId>.result.json`：18隔离诊断完整结果（真实instrumented engine hash `4101…`）。
- `diagnostic/<matchId>.telemetry.json.gz`：每场decision摘要（非空commands共2,955条）、7,728 accepted commands、52,355 effective变化、主帅/全unit死亡和伤害事件、每tick主帅位移累计。原始events包装含matchId/seed，逐event字段与派生CSV见METHODOLOGY。
- `diagnostic/<matchId>.samples.jsonl.gz`：每0.5s（+首tick1、精确终局）原始世界坐标/HP/目标/attack cadence/charge状态等。全3,667对局采样侧行7,334，其中7,333活主帅。
- `trajectory/<pair-seed993100>/<diag|control>.json.gz`：完整换边对局固定tick `captureState` 与orderStateTrajectory。
- `run-results.json`：36个最终执行回执（18 diag+18 control）；`analysis/behavior-parity.json`：逐场等价性。

### `analysis/`

- `behavior-parity.json`：18/18九字段、归一digest、确定差异0、两场轨迹hash。
- `formal-npm-test.log`：研究分支上运行原正式 `agent-kit` 测试套件：44/44 pass、0 fail；证明本轮未破坏既有formal测试。
- `command-summary.json`：计数、公开分类规则、重复、覆盖、状态改写、间隔/时长、按动作/兵种/Agent/阶段的军令与距离、三种权重。
- `latency-summary.json`：每模型连续/tick全分位数、阈值/零/max、按兵种/Agent、权重、全部静态特殊分析。
- `position-summary.json`：存活主帅的距离指标（均值/median/P10/25/75/90/95/min/max）、按Agent/对手/orientation/phase、guard/边角、每tick位移、实伤/击杀/cross-check。
- 派生CSV：`command-events.csv.gz`（51,611 recipient rows）、`commands.csv.gz`（7,728 accepted commands）、`latency-by-recipient.csv.gz`（T1/T2/T3、arrival、待命、死亡/终局比对、pendingDepth）、`latency-by-command.csv.gz`（center及spread）；`position-samples.csv.gz`（每live sample派生距离）；`commander-combat.csv`、`commander-movement.csv`、`latency-by-type/agent.csv`、`latency-impact-by-action.csv`、`commands-by-action/type/agent/phase.csv`、`position-by-agent*.csv/phase.csv`、`position-time-bins-5s.csv`、`match-command-summary.csv`、`duration-by-*.csv`。
- CSV缺失值空白（null），不是0；对象/数组列在CSV里为JSON字符串。`.gz`无损。

### `figures/`

- `heatmap-commander-by-agent.svg`：按Agent的Apex边角 vs 贴身主帅位置热图（己方视角；世界原始坐标仍保留在raw/CSV）。
- `trajectories/<matchId>.svg`：18场每场双方主帅轨迹（player原始；enemy绕原点180°转己方视角，定义见METHODOLOGY）。
- `command-distance-distribution.svg`、`commands-by-action.svg`、`latency-model-curves.svg`、`latency-model-metrics.svg`：军令距离直方图/兵种远距、动作分布、三模型曲线及分位柱图。图形为确定性SVG，数据来自上面JSON/raw，未使用外部图表库。

### `instrumentation/` 与 `scripts/`

- `instrumentation/d01-hooks.js`：隔离副本的只读/被动遥测钩子（最终hooks SHA-256 `ac0cece8…`）。
- `instrumentation/d01-instrumentation.patch`、`instrumentation-info.json`：相对正式源码的审阅diff及真实hash；formal game.js未改。
- `scripts/build_instrumentation.mjs`：读取正式sim，建临时runtime（evaluator/loader同字节、game.js patch、三策略复制）。
- `scripts/run_experiments.mjs`：36正式运行、0.5s采样、diag telemetry、固定轨迹；临时runtime默认删除。
- `scripts/analyze_parity.mjs`、`analyze_commands.mjs`、`analyze_positions.mjs`、`analyze_latency.mjs`、`build_charts.mjs`、`d01_data.mjs`、`make_manifest.mjs`：离线分析/图表/manifest。详细复现命令见METHODOLOGY §9。

## 停止与保护

**停止：D-01.1研究完成，等独立评审。** 未合并main、无稳定标签、无正式/实验性规则实施、未改正式策略/协议/网页/测试/fixtures/旧records或身份、未改ISSUES/STABLE_BASELINES/management/original/历史阶段manifest。正式验收入口/证据保持D2.2字节不变。工作区在提交推送后应干净；最终提交/远程回执见交付消息。任何后续工作必须先获得独立评审与负责人明确授权。
