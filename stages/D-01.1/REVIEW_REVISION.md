# D-01.1 首次独立评审修订记录

**首次评审结论：部分通过，修订后复核。** 独立评审确认18场诊断、18场无插桩对照、9组换边、36原始摘要、18组行为等价性、固定状态/军令轨迹等价、位置/伤害/亲卫观测、发令瞬间坐标/actual recipients、三套延迟总体投影及原147项manifest有效；问题在分析与文档，无需重跑。项目负责人已批准本轮修订；本文件只记录开发方修订，**不自行宣布独立评审通过或正式结项**。评审附件为`Snowfield_D-01.1_独立评审_46d06f88.md`，本轮仅在桌面参考、未归档、未改写。

**修订基点：** `46d06f886f5e16d002234274332a2b5a6a65903d`（原研究分支 HEAD、原147项manifest最后研究提交）。修订是在同一分支上的新提交；父提交/新提交/远程回执见交付消息。正式main仍`8d404b942477f92b743a185b03ffa3c9c7413387`，D2.2 tag仍`586348ff5d105048881c709946f7a8c392dfdcb7`。

## 1. 范围与原始证据保护

只改`stages/D-01.1/`内离线脚本、派生统计/图、文档、清单。**不运行**原实验runner、插桩builder、行为等价脚本、正式`npm test`或任何比赛/模拟；不修改游戏、网页、evaluator、loader、策略、协议、测试、fixture、历史/管理文件或稳定性标签。

按原manifest识别并逐项SHA-256核对 **85个受保护原始条目**：`raw/`78（18对照、18 diag result、18 telemetry、18 samples、4轨迹、config/run-results=78）、`instrumentation/`3、原`scripts/run_experiments.mjs`/`scripts/build_instrumentation.mjs`、原`analysis/behavior-parity.json`、原`analysis/formal-npm-test.log`。**85/85字节SHA-256与父提交原manifest一致；`git diff 46d06f… --`相应路径为空。** 原147项manifest仍可从父提交读取；原始18+18、9对、轨迹4文件逐项通过下文离线检查。原`BEHAVIOR_PARITY.md`内容结论保留，仅加“本轮未改此证据”的顶部说明。

未修改`management/`、`ISSUES.md`、`STABLE_BASELINES.md`、任何D2.1/D2.2归档或tag；未合并main。

## 2. R1：前令/后令、间隔、重复

**原因：**旧`analyze_latency`按`list[i]`的`previousAction/previousPending`取值，却用**当前event.action**分组；报告把该表标为“按上一条动作”。旧`updateIntervalSec`挂在后令B表示从前令A到B的间隔；`asPredecessor=hasNext`行再读此字段，实际读的是“与前者间隔”，不是“到后令间隔”。`d01_data.summarize`先`map(Number)`，`Number(null)=0`把1800个缺失首间隔变真实0。旧分类以`previousEffectiveOrder`（默认hold）比较首令，将1800首令混入action_changed。旧`targetUnitId`用`next??prev`将旧单位ID回填到91条无新目标的volley；时长CSV在循环逐行写同一文件，覆盖为仅最后一行。

**修订：**

1. `analyze_latency`分别生成`byPrecedingCommandAction`（前令A的到期是否晚于B发出，`A.pendingAtNext`）与`byFollowingCommandAction`（发B时A是否未到，`B.previousPending`）；两套连续/tick分明，A→B间隔用A.intervalToNext、B.intervalFromPrevious。旧`latency-impact-by-action.csv`删除，换成两张新表；schema标`2-revised`。
2. `d01_data.summarize`先删null/undefined/空串再Number；完成间隔直接由每个相邻对tick差一次生成；首条无前interval、末条无后interval；右删失分类独立；`match-command-summary.intervalsCompleted`合计49,811；`duration-by-type.csv`5行、`duration-by-action.csv`9行完整。
3. 分类首条为`first_external_order`，相邻外部才进入action/target分类；目标当前/旧字段拆为`targetUnitId`/`previousTargetUnitId`；重复再统计home改写的312/58。
4. 在`command-events`仅保留51,611普通单位recipient；1,357主帅自身行单拆`commander-order-events.csv.gz`。原合计52,968不消失，只是清晰拆分。

**典型前后对照：**

| 项目 | 旧派生/旧文字 | 修订后实测 |
|---|---:|---:|
| 相邻外部`action_changed` | 6,164（含首条） | **4,364** + 首条外部1,800独立 |
| 按前令A：retreat T2/T3未达 |误用后令B：85.89%/88.50%|**88.53%/91.04%**（17,281/17,771 of19,520）|
| 按前令A：flank T2/T3未达 |误用B：32.76%/45.58%|**33.56%/44.89%**（302/404 of900）|
| 按前令A：charge T2/T3未达 |误用B：23.36%/32.06%|**3.18%/13.16%**（36/149 of1132）|
| 按前令A：defendArea |误用B：19.01%/25.76%|**16.66%/24.09%**（2,925/4,231 of17,560）|
| 按前令A：volley |误用B：6.08%/15.13%|**6.39%/16.08%**（492/1,238 of7,701）|
| 按前令A：move |误用B：11.74%/19.61%|**8.51%/18.69%**（66/145 of776）|
| 按前令A：holdPosition |误用B：4.02%/38.95%|**2.84%/14.00%**（14/69 of493）|
| 按前令A：attackMove |误用B：3.40%/16.06%|**3.93%/16.84%**（60/257 of1,526）|
| 按前令A：focus |误用B：2.89%/3.29%|**4.93%/5.42%**（10/11 of203）|
| charge A→B间隔均值（有后令的A） |旧误读fromPrev：6.553s|**7.407774s**（中位3.6/P9020.4） |
| 首条外部缺前interval |旧变0，n被污染 |1,800条保持空串/null，不入n |
| 全部普通单位事件/主帅事件 |52,968混一张 |51,611普通 +1,357commander分表 |
| 时长CSV |各被循环覆盖成1行 |type5行、action9行，n合计均49,811 |

参考值（按A分组）九动作全部独立复算一致；B窗配对总数49,811，T1未达0，T2=21,186、T3=24,275。右删失B：1,306终局前死亡/15终局tick死亡/479活至终局；A：934窗内死亡无后续/282活到窗口尾无后续/584下条外部命令在窗口后。重复仍改home：公开同action+target1,479中312；严格635中58。T2待达期间变化分类：action changed948、targetpoint20111、public exact repeat102、其他selector/tracking/unit25；T3分别1394/22557/266/58。完整分agent矩阵在`confounding-sensitivity.json.changeCategory.B.pendingByChange`。

## 3. R2：新增决策批次同步性

旧稿只有L1单条命令内多receipt；没有同一次决策多命令/多兵种的L2/L3。旧问答/摘要还有“即时基线已经有距离传令不同步”的措辞，错误把候选公式静态投影当已有观测，本轮删除并更正：原D2.2即时执行，无延迟；只量化候选规则下理论到达差，不能声称协同已受损。

新增`analyze_revision.mjs`及`analysis/batch-synchronization.json/.csv`：按`matchId+side+decisionNumber`分组（排除commander自身），校验组内唯一tick；L1=同command≥2 recipients；L2=同decision≥2普通单位commands；L3=同decision≥2普通兵种。三层×T1/T2/T3×连续/tick×A/B×Agent；指标n/均值/P50/P90/P95/max/0/≥0.3/≥0.6/≥1.2（tick对应9/18/36ticks），0.6描述性非验收线。样例已复算：apex-vs-muse seed993100 player-Apex，side enemy=Muse，tick361 decision11，seq80–84五单位命令/4兵种/38recipients，T1spread1.05s、T2 2.10、T3 3.15、tick32；seq85是commander move排除。旧L1表保持/独立重复验证：B L1 6055 mean .067838 P95.139457 max.444337与参考一致；新L2 1930 mean.306515 P95.740601 max1.05；L3 1901 mean.309994 P95.740993 max1.05。新T1 L3 byAgent与参考相符，A L3 1418/T1 P95.861291相符。图表新增`figures/batch-synchronization.svg`。

## 4. R3：显式双观察窗口

**原因：**旧METHODOLOGY把A说成P1–P3；位置phase按elapsed右开，tick1800 elapsed60落在P4。旧稿没有独立A延迟/重叠/批次，所以“A”统计混用了B。旧`movement`只保存全match per-tick累计，不能精确切A。

**修订：**`analyze_revision.mjs`从原始telemetry/samples/derived position rows用整数tick显式筛选A、B并各自重新构建相邻/批次/前令未达，不相加以外推。`window-summary.json`覆盖：存活主帅样本、全距离指标/亲卫/边角、移动、主师伤害/分担/输出/死亡、普通/主帅命令与recipients、相邻间隔、各类变化/重复、T1/T2/T3连续+tick分布、pending/overtake/depth、批次L1/L2/L3及各策略、逐场。A末=`min(1800,terminalTick)`；B末=`terminalTick`。A相邻对要求两令都在A；A右删失与B终局/死亡原因单列。A位移只给0.5s采样chord近似（明确非逐tick精确）；B仍原instrumentation每tick累计；不重跑。

**A修正对照：**旧P1–P3合并4,320漏tick1800的36条，正确A活主帅 **4,356**；普通军令A4,740（旧无独立A汇总）、主帅658、recipients40,219、配对38,419；B7,333/6,371/1,357/51,611/49,811保持不变。A/B新核心表见REPORT§2。长局：`after120s`归档命中5,252次全部Apex、全部target_point_changed；不是独立比赛/成绩。

**长局指令与原始结果不一致：**指令说“排除3场原生时间裁决长局”，但归档18场原始结果按`outcome.endReason==='hp-threshold'`/tick7201只有 **2场**：`apex-vs-minimax__993100__player-minimax`、`apex-vs-minimax__993102__player-minimax`。另16场分别enemy-army-wiped7、player-army-wiped8、player-commander-dead1；>120s也只有这2场。为不改数据、不虚构第三场，本修订排除这2场并明确披露；排除后36,775对，T2 11,271=30.6485%、T3 13,975=38.0014%。原报告“3场hp-threshold”同时由2场替换，其余分布总和18。如负责人/评审认为有另一场定义不同，请以原始结果指出后再评估。

## 5. R4：V2排序更正

**原因：**旧审阅在读完V2校验循环后提前认定“V2按batch顺序、不排序”，漏看`validateAgentBatchV2` [2887]的`accepted.sort(function(a,b){return a.priority-b.priority;})`；网页内联同源亦有该排序。V1/V2都priority升序，V2是校验全部通过后稳定排序。

已重写COMMAND_PATH_AUDIT§2/§5：原始提交顺序校验→临时squads→全合法→顶层command.priority升序稳定→按序apply→写版本/即时状态→update阶段版本/manualControl解析；区分command.priority、target.priority、原始/校验/应用/版本/未来到达序。全部7,728 raw top-level priority检查为 **0条显式设置**：校验base默认0、稳定排序全0保持提交顺序，所以实际apply序/version/结果/raw观测均不受旧文字错误影响，无需重跑。`target.priority`有1254条（选靶字段，不参与命令排序）。V1/手动/quick/CPU仍仅源码审阅，未执行。

## 6. 其他明细修正

| 评审项目 | 修订结果 |
|---|---|
| `command-events.csv.gz` | 52,968行含1,357主帅行→拆为普通51,611 + 独立`commander-order-events.csv.gz`1,357；`command-summary.counts`明示 |
| `intervalsCompleted` | 原误填普通军令数6,371/场；改为每场实际相邻完成对，18场合计49,811 |
| targetUnitId | 改当前令only；`previousTargetUnitId`单列；volley新目标非空数0，新目标行243、旧目标行203不再混；延迟表原243目标正确保持 |
| duration CSV | 循环覆盖已改一次写整表：action9行、type5行，和JSON交叉核对 |
| 每决策命令 | 全accepted每场等权2.610789、普通单位每场等权2.17871；另有命令/事件权重和pooled在command-summary，未混为一项 |
| Apex无亲卫笔误 | 重算2,399/2,507=**95.69%**，所有当前报告改正；B总体54.06%、A总体47.08% |
| nearestEngaged | 保留但不作实伤/交战结论；披露随机attackTimer初值使tick1 1,660/1,800被代理标active，其中1,564仅timer误判；A/B位置指标含此弱代理局限 |
| 拆单套利 | 保留数学T不变结论，但撤回“只增加调度成本”：全拆45,240 extra行/命令，2955非空批中109个超V2 40条上限；阵位/centroid副作用会变实际行为，数学拆分≠协议可行 |
| 15m阈值 | 更正为连续T在15连续为0、斜率变非跳变；只有tick round离散台阶；14m亲卫与15m免延迟不等价。sensitivity仍保留 |
| 阶段编号 | D-01.2=设计及传令语义；D-01.3=隔离原型与实战验证；均没启动、本轮无授权 |

## 7. 离线检查与清单

新增`scripts/verify_revision.mjs`仅读raw/derived/文档/图表及git父提交，不写raw。它把评审参考值只作为**assertion**，不是分析生成输入；`analyze_revision.mjs`计算自原始telemetry/receipts。初次修复了检查脚本自身假设（target previous count实际203，不强行243；参考仅展示三位小数的数值按舍入比较），这些不是重算结果差异。

评审批次2时`analysis/revision-consistency-checks.json`为**21/21通过，0失败**（结项前资料勘误保留全部21项并新增E0–E3检查，当前为25/25；见[ERRATA.md](ERRATA.md)）。覆盖：①85受保护原文件SHA-256/Git diff一致（原manifest147存在）；②18+18原始JSON原生终局、18telemetry/18samples/4轨迹、9对换边完整；③raw accepted7728=unit6371+commander1357=runtime sum；raw recipients52968=(普通51611+commander1357)；event became effective51611、overwrite0；④前后两套动作分组各49,811、两套interval分母分别配对、9动作参考全部；⑤完整间隔min1.2、mean1.967156/P954.8/max49.2，首条null不转0；⑥模型连续/tick均值一致；⑦A/B边界counts与参考，tick1800有36活样本；⑧L1/L2/L3 counts/mean/P95/max/byAgent及Muse样例全；⑨repeat/pending分类、各策略贡献、每场等权、去Apex/仅MM/去2长局、>120秒全部A；⑩顶层priority=0、targetpriority1254；⑪active proxy1660/1564；⑫文档/JSON/CSV/SVG关键数值一致。逐项detail在JSON。

`make_manifest.mjs`重新生成时排除自身；最终条目数/哈希校验见交付消息（原147项已由git父提交保留，新清单替代工作树但保留差异历史）。清单`--verify`无缺失、无多余、无hash mismatch。**未运行正式npm test、run_experiments或任何浏览器/模拟；原日志保持原字节。**

## 8. 修订后仍存局限

- 原18场固定种子/三套策略描述性，不估计总体强度；Apex4.0.0的远置/横移写法混杂于动作名与均值，不能把全部retreat/批内差当普遍需求；同种子换边/对手共享非独立样本，事件数非独立对局数。
- 原始即时轨迹无法观测真实延迟下的实际伤亡、协同、胜负、策略适应/玩家感知；本轮只静态量化理论时间差和距离。T1/T2/T3不是正式实现。
- 位置0.5s采样错过瞬时；A位移仅采样折线估计；B累计位移原每tick。`nearestEngaged`为弱代理且random timer使早期大量误判，不用它证明接战。主帅输出只有2次，统计功效低；受伤/分担事件精确但小样本。
- 全部Agent为V2，V1/CPU/手动/六快捷/网页重演仅源码；未运行。当前图/表不宣称实现任何延迟/队列/取消。
- **只撤回/限制上述分析与文字，不宣布独立评审通过；等待第二次独立评审。**
