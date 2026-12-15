# D-01.1 主帅使用现状与军令距离诊断报告

**研究状态：已完成，等待独立评审。** 本轮仅 D-01.1 现状诊断/离线参数分析；不实施正式或实验性战斗规则修改，不启动 D-01.2/D-01.3，不合并 main，不创建稳定标签，不更新既有阶段 manifest。

- 研究分支：`research/d01-commander-diagnostics`（从`main@8d404b942477f92b743a185b03ffa3c9c7413387`创建）。
- 正式基线：`stable-2026-12-15-d2.2` → `586348ff5d105048881c709946f7a8c392dfdcb7`；Rules `d2.2-m02` / Engine `d2.2` / Evaluator `snowfield-tick-exact` 1.2.0保持。
- 观测只存在OS临时隔离副本；正式引擎/evaluator/loader/网页/策略/测试/golden/历史均未修改。分支提交/工作区回执见交付消息与最终提交。

## 1. 数据有效性、配置和结果范围

- **18场正式诊断 +18场原版无插桩对照 =36个最终基础执行。** 3对局组合×3种子×2换边，全部原生 native 30Hz safetyTicks9000。全部18场 `termination.source=engine`、完整原生终局；0 safety_limit、0 engine_error、0 unsupported_async。无拒批/被拒命令/runtime error/conflict（全部结果均有独立原始JSON）。
- 所有三份正式策略的实际路径、SHA-256与V2协议以 `raw/experiment-config.json` 冻结；未换版本。standard roster/formation、seeds、18 matchId与orientation完整保留。
- 对照/诊断行为等价 **18/18**：九字段全部逐场相等；原始digest不同仅因真实instrumented `engineSha256`（18/18 normalized digest相同）；完整换边 pair `apex-vs-minimax seed993100` 的固定tick状态11/20个、军令状态轨迹60/201条全同。详见 [BEHAVIOR_PARITY.md](BEHAVIOR_PARITY.md)。
- A窗口=每场tick1–1800，全部18场实际长于1800；A仅是原生对局的早段行为观察，不是独立cutoff比赛/新成绩。B=完整原生对局；终止tick范围2067–7201（68.9–240.03s）。3场hp-threshold为tick7201、1场主帅阵亡、其余普通军全灭。
- 本组固定种子描述性结果为 Apex 6胜MiniMax、6胜Muse；Muse 4胜、2负vs MiniMax。小样本固定对照仅用于诊断，不作总体强度/平衡结论。Apex全部12场用“远置角点”打法；这本身是最重要的行为发现之一。

## 2. 最重要发现

### 2.1 “主帅远离”由一个策略主导

7,333个存活主帅0.5s样本（36场侧，含双方）：

| 行为 | Apex | MiniMax | Muse | 全体 |
|---|---:|---:|---:|---:|
| 无亲卫（14m内0普通友军）时间 | **95.69%** | 36.26% | 27.55% | 54.06% |
| 边缘15m带时间 | **91.38%** | 0% | 0% | 31.24% |
| 角落30m×30m区时间 | **89.95%** | 0% | 0% | 30.75% |
| 最近普通友军距离中位m | 67.32 | 10.77 | 6.18 | 18.36 |
| 到己方普通部队几何中心中位m | 75.66 | 25.28 | 18.38 | 30.91 |

Apex 4.0.0源码本身有 `escapePoint`，目标home `{x:71,z:±80}`；它在现规则下主动驻留边角且12/12赢本组，主帅没有受伤/造成伤害。MiniMax/Muse把主帅保持在阵内/阵后：无亲卫时间分别36.26%/27.55%，亲卫平均4.99/11.63人；Apex平均0.84人。因此不能用全体均值推出“强策略普遍远离”。位置自然分层是两种策略簇（远置安全挂件 vs 贴身主帅），不是单一连续倾向。

### 2.2 延迟静态代价高度集中于Apex

6,371条unit_order、51,611次实际单位接令；另有主帅自身1,357条命令不参与延迟。按实际单位事件等权的连续延迟：

| 模型 | 全体均值s | 中位s | P90 | P95 | ≥1.2s | T1/T2/T3各Agent均值s（Apex / MiniMax / Muse） |
|---|---:|---:|---:|---:|---:|---|
| T1轻度 | 0.504546 | 0.487386 | 0.972267 | 1.017470 | 0% | 0.835 / 0.266 / 0.158 |
| T2中度 | 1.009092 | 0.974771 | 1.944534 | 2.034939 | 45.990% | 1.670 / 0.531 / 0.315 |
| T3重度 | 1.513638 | 1.462157 | 2.916800 | 3.052409 | 53.586% | 2.505 / 0.797 / 0.473 |

全体均值为事件等权；军令等权/每场等权敏感性见 [LATENCY_PROJECTION.md](LATENCY_PROJECTION.md)：均值随权重变化但排序/模式不变，且每场等权会降低Apex长尾影响。Apex占全部事件24,012/51,611=46.5%，却因边角远置承受最高延迟；MiniMax/Muse均值均低于一个决策周期甚至T3下Muse也仅0.47s。任何总体“战术收益”必须先分层至Agent。

### 2.3 T1不与下一决策重叠，T2/T3形成普遍追尾

- T1 cap1.05s<决策周期1.2s；全程同单位相邻命令最小1.2s，所以静态前令pending=0，overtakes=0。T1仍有0.50s均值/15.8%零延迟及1.05cap；均值不等于无影响，不能说它无效。
- T2相邻reissue时上一令仍未到达 **21,186/49,811=42.53%**；T3 **24,275/49,811=48.73%**，且17,587个事件（35.3%）发令时已有≥2条旧令在外（max depth2）。三模型新令早于旧令到达均0。静态上T2/T3不是“少量边缘”，而是常态双重/三层重叠。相关数据不证明真实失效/胜负变化。
- 52,355条effective变化中全部51,611单位recipient-event都在首update生效；同tick同单位重复命令=0、同tick覆盖=0（每单位同tick最多1条）。这与上述“跨决策pending”不同：当前即时引擎没有实际队列，pending是我们对原始即时轨迹的理论投影。

### 2.4 哪些命令在跑、什么时候可能被拖慢

- 7,728 accepted命令行中：unit_order 6,371（all在首update有效）；commander_order 1,357（全部move）；formation/unit_formation/squad_management/V1 group order指令0。每command平均8.100926 recipients（command equal）；按recipient-event size-biased平均10.4607。每场combat orders3.50/s pooled；all accepted4.25/s pooled；约每决策2.534条all（pooled，decisions3,050）或2.178条/match equal。每秒、每决策和覆盖率三权重完整表在[command-summary.json](analysis/command-summary.json)。
- 相邻同单位实际改令间隔（=下一次effective变更；已完成49,811事件）：中位1.2s、P95 4.8s、均值1.967s。右删失1,800条（终局仍在效）另计。中位即一个决策周期，说明当前状态更新本来就是高频、重复的；加T2/T3后多数重发在后令未达前发生。
- 单位事件按公开规则分类：action_changed6,164(11.94%)；target_point_changed43,033(83.38%)；target_selector_changed875(1.70%)；direction_context_changed844；repeat_same_intent635(1.23%)；tracking_same_unit_moved4(0.008%)；target_unit_changed56(0.11%)。公开意图重复（action+完整target相同，包含仅direction变化）1,479=2.87%。**命令等权**重复4.11%，strict1.63%；19条mixed-recipient-class。Muse public重复11.44%远高Apex0.075%/MiniMax0.276%。不能将所有同action当重复；目标点数值改变83%应被记为重新定位，不能当无变化。
- 距离（收件事件等权）：mean48.03m, median47.49, P90 79.82, P95 82.83；按军令均值的equal均值48.40/中位46.66/P9082.76；每场均值的均值44.21。全部9档分布、Agent/兵种/阶段/动作切片见`command-summary.json`、`commands-by-*.csv`与图。
- 最远静态暴露：horsearcher T3均值1.771s、lancer1.661、spear1.683、sword1.690；archer0.559s、零延迟43.66%。T2/T3事件中≥1.2s占比最高retreat89.2%/91.7%、flank54.3%/72.1%、charge35.8%/61.1%；这些命令若引入T2/T3首先需要真实因果模拟，不能凭静态数值定失败。

### 2.5 主帅保护与战斗参与是真实发生、但依赖策略

- **亲卫：** 全体45.94%存活主帅时间至少1名14m内亲卫；均值5.49、中位0、P90 18。Apex4.31%、MiniMax63.74%、Muse72.44%时间有亲卫。圈内平均spear1.82、sword1.55、archer1.94、lancer0.03、horse0.14人。
- **实伤：** 36个match-side中16个主帅至少受一次直接伤（共68个攻击事件，全部非blocked），直接HP减少681.58；30个事件有亲卫分担，redirected raw183.53、亲卫实际HP减少182.76；12个side有共享、1个side主帅死亡（Muse作为player在apex-vs-muse seed993102 tick2622被敌方弓兵击杀）。36/36的HP差恒等式与combatStats guard计数/数额校验通过——观测可靠，不是用0.5s差分猜测。
- **主帅攻击：** 主帅只记录到2次造成伤害的攻击（MiniMax），直接40.05HP、1击杀；Apex0、Muse0。此数极少，只说明本组行为（Apex刻意避战，不影响其胜果）；不能推广主帅产能/平衡。
- **位置：** nearestOwn均值29.78、中位18.36、P90 68.98、P95 69.36；ownCentroid均值40.40、中位30.91、P95 78.72；nearestEnemy均值62.79、中位68.46；nearestEngaged n=5,444 mean36.22/median27.35，无活跃交战时为null。按兵种几何中心中位：spear40.93、sword43.10、archer28.60、lancer77.27、horse43.95。各兵种n/null详见position-summary。完整P10/25/75等及均值/median已输出。
- **移动：** 每tick累计路径均值Apex84.36m/平均速度0.999m/s，MiniMax468.79m/3.854，Muse348.34m/3.861。Apex主要是到位后驻角，MiniMax/Muse高频随阵机动。数值来自updateUnits起止每tick位移（含击退/碰撞），不是0.5s采样折线长度。

### 2.6 同步、组中心与独立传令

- 6,055条multi-recipient命令（另316单人）全单一兵种；mixed-type同令0，不能估同令跨兵种差异。同令arrival spread：T1均值0.068s/P950.139/max0.444；T2 .136/.279/.889；T3 .204/.418/1.333。tick spread P95为4/8/13ticks、max13/27/40（T1/T2/T3）。即独立计时下，同队后到者可晚一个决策周期量级。
- 组中心统一：平均相对个体均值仅约−0.0006/−0.0013/−0.0019s（中心略快），但逐recipient |中心−个体|均值0.020/0.041/0.061s，max0.268/0.536/0.804；部分命令可差−0.215~+0.116s，round后−7~+3ticks。40.31%的recipient其中心统一延迟大于自己的个体延迟。它消除spread但产生组内交叉补贴/拆并套利；不建议正式用中心统一代替实际单位公式。
- 按题目实际单位公式，拆单对同一recipient的d/T完全不变（差0）；拆所有多单位命令为单人需要多45,240条（当前6,371→51,611，约8.1倍）命令，只是额外校验调度。**没有距离延迟套利；合并/拆单只在组中心替代或固定组延迟时才有利可图。**

### 2.7 最容易踩坑的即时状态写

- `executeUnitCommandFor`的 `move/advance/attackMove/retreat/regroup/defendArea` target有限x/z时立即 `reanchorUnitsAt` 重写recipients的home/formationTarget/offset；`holdPosition/stopPursuit`把home/target锁到当时pos。本轮实测 home+formationTarget跳变：defendArea17,712/17,936 recipient-events、retreat19,585/19,791、attackMove1,652/1,677、move793/820、hold647/647；formationOffset分别1,619/589/222/170/580。volley/flank/charge/focus这些字段0。
- `formation/setFormation/executeUnitFormation`立即改formation/home/target/offset；`issueOrder move/regroup`立即reanchor group；`commander hold`设home；手动细操立即写manualControl/clear quick；六种快捷立即写quick/home/formationOffset，qVolley还写attackTimer/targetTimer。只缓存order对象不能保持发令时语义。完整流程/源码行见[COMMAND_PATH_AUDIT.md](COMMAND_PATH_AUDIT.md)。

## 3. 建议摘要

**不建议直接采用线性距离延迟（尤其T2/T3）作为下一步正式方向。** 它目前几乎只有一个明确受影响对象：Apex的极远角点保帅策略。静态上T2/T3已经产生大量双重/三层潜在积压，且实现必须重新定义即时状态写、pending可见性、同tick次序、死亡/过期、V1/V2原子性、CPU/手动/quick/战录/重演。T1（cap≈一个决策周期、每recipient）可作为最小、可回退的后续隔离实验候选，但其收益/集中风险尚未因果验证；固定一周期的更简单替代也应比较。完整14问题回答、反对理由、后续最小隔离实验建议见 [DESIGN_RECOMMENDATIONS.md](DESIGN_RECOMMENDATIONS.md)。

## 4. 交付地图

| 文件 | 内容 |
|---|---|
| [METHODOLOGY.md](METHODOLOGY.md) | 预注册配置、两种执行、观测点/差异/只读性、字段定义、权重/端点/缺失、复现 |
| [COMMAND_PATH_AUDIT.md](COMMAND_PATH_AUDIT.md) | V1/V2→校验→apply→有效命令全链及CPU/手动/quick/记录审阅 |
| [BEHAVIOR_PARITY.md](BEHAVIOR_PARITY.md) | 两身份、36执行、digest归一与换边轨迹对照 |
| [LATENCY_PROJECTION.md](LATENCY_PROJECTION.md) | 三模型完整指标、bin/兵种/Agent/权重、特殊静态反事实 |
| [DESIGN_RECOMMENDATIONS.md](DESIGN_RECOMMENDATIONS.md) | 14问题、推荐/反对理由、后续最小实验 |
| `raw/experiment-config.json` | 配置、18 matchId、策略身份、采样/插桩真实摘要 |
| `raw/control/*.json` | 18场正式无插桩完整 evaluator 结果（原身份） |
| `raw/diagnostic/<id>.result.json` | 18场隔离诊断完整结果（真实instrumented engine hash） |
| `raw/diagnostic/<id>.telemetry.json.gz` | 每场decisions/commands/effective/damage/incoming/deaths/movement原始事件 |
| `raw/diagnostic/<id>.samples.jsonl.gz` | 每0.5s及终局全部存活单位原始世界坐标、状态；`position-samples.csv.gz`派生指标 |
| `raw/trajectory/<id>/{diag,control}.json.gz` | 一组完整换边对局的fixed captureState与order状态轨迹 |
| `analysis/*.json`、`analysis/*.csv[.gz]` | 全量机器可读summary、逐event/命令/采样/分位数/权重/切片 |
| `figures/*.svg`、`figures/trajectories/*.svg` | 主帅热力图、18场轨迹、距离/军令分布、三模型曲线/指标图 |
| `figures/heatmap-commander-by-agent.svg` | Apex边角/飞地 vs MiniMax/Muse贴身热图（己方视角，raw世界坐标仍保留） |

**有效场次：** 诊断18/18、control18/18、配对18/18、换边配对完整9对（每对两个orientation）。**拒批/异常/冲突/安全上限：** 0/0/0/0；native engine终局18/18。**观测缺口：** 位置0.5s采样（终局另加）、伤害只限指挥官参与resolveAttack、事件只在Agent accepted路径；详情见METHODOLOGY/COMMAND_PATH_AUDIT。**研究停止位置：等独立评审；不合并main、不建稳定标签、不实施延迟、不启动后续阶段。**
