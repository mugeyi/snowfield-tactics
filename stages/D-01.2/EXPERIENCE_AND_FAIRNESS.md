# R5/R7：人工、CPU、Agent公平性与最小传令反馈

> 全部是**设计建议**；没有写界面或做实验。现行写点行号见[COMMAND_PATH_MATRIX.md](COMMAND_PATH_MATRIX.md)；R1已逐项审计，不在本文重复全表。

## 1. 公平性的同一把尺

T1只统一**普通单位外部指令的生效时间**：同一发令边界、同一实际收件人、主帅与收件人的发令时平面距离给同一T1和同一到期规则；不按来源(Agent/CPU/人工)、命令类型、priority、杀伤预期或新近程度加减延迟。priority只按现有V1/V2语义排接受/发令顺序，不能减ETA或使pending即时。校验/错误/动作目标/弹药资格按各自原有路径保持，不借机改兵种/自动战斗/快捷战术能力。

“一致”不是“来源一样快”：Agent最多每36tick一批且每批≤40条；CPU每66tick规划；人工可按帧点按（但只在manual或临时接管允许时）。这些是**现有输入权限/节奏差异**。T1可能把人工高频/CPU刷新放大或改变，需要D-01.3量测；本设计不偷偷为人加速、不给CPU优先、不全面限手速。

## 2. 人工路径逐项审计（R5）

### 2.1 人工细操与阵型

- **现行旁路事实：** `issueSelectedUnitCommand`web6091-6119→`executeUnitCommand`6008→`executeUnitCommandFor`6011-6076即时版本++、重锚、`unitOrders.set`、对source非agent/quick再`manualControl.add`并`unit.quick=null`；`applySelectedFormation`6078-6089即时`executeUnitFormation`5993-6007写formation/home/target/offset及`selectionFormation`。选中/移动目标草稿只改变选择/光标状态；击杀移出选择纯UI。
- **推荐：** 人工选兵行动与阵型在发令边界只验合法、冻结payload/每单位due；所有普通单位字段延迟，source=`player/manual`仅进日志与来源显示。`selectionFormation`可即时作为下次阵型偏好；不得因此立即写任何unit.formation。**把`manualControl`重定义成纯权限/输入归属锁**即时只影响“谁可发新令/输入许可”：旧`orderFor`无条件manual优先、`behaviorFor`/quick targeting/`applyQuickFacing`按manualControl压制quick的耦合都要移出战斗判定；否则即使延迟清quick，一加锁也会即时改变旧quick行为。人工令带来的unitOrders/quick清在到期写；快捷qSetRole带来的旧order/manual解锁、quick设置也整包到期。解除/切控不删订单/不回滚quick。
- **反馈区分：** “选中正常/已提交人工军令/预计何时到”即时；实际home/quick/formation到期才变，禁止界面或选择环先当作已生效。阵型预览可用半透明/虚线设计但不写状态。

### 2.2 手动接管/解除/控制切换

- 现行`setIntervention(false)`删所有manual unitOrders并clear；`setController`切换清manual订单，离开agent清commanderOrders/runtime；replay同样（web3812-3838,6121-6134,4682-4729）。其中commander即时域清理可照现行；普通单位订单删除**是即时取消战斗令旁路**，T1必须删除该副作用。
- **推荐规则：** `manualControl`（重定义为纯权限锁）集合/`playerIntervention`/control/agentKey可即变；接管只阻止未来Agent给锁定单位发新命令（旧V2验证/manualControlLocked快照仍如此，但不再作为旧manual仲裁/quick压制开关），不取消该单位此前accepted agent腿或有效旧令。它们仍按ETA可到达、可有效直到你更新的manual令生效（版本高→覆盖）。解除接管/切Agent：不删有效/不删pending、不回滚旧global；Agent下一快照见当前effective（可能仍是你的manual令），需其自己新令覆盖；它看不到仍在外旧人工pending（§PROTOCOL局限）。切换CPU同理，只新owner此后发令。非人工来源的群令在发令时名单排除当时锁定者以保留权限保护。
- 旧CPU commander.aiTarget/commanderOrders清场不影响普通单位；不要趁切控清普通order来获得0延迟。
- **产品代价：** 玩家点“接管”不可能立即叫停旧行动，想停/稳定位置需发新命令再等T1；解除后旧手动令仍让部队继续执行直到Agent/CPU新令到达，可能感到“控制已释放但兵不听话”。这是首版原则3的直接后果，需负责人确认；若提供“立即停火/召回”必须作为新规则同延迟/独立审批，不能暗门。

### 2.3 CPU在途去重、重规划与高频刷新

- 现行`updateAI`每2.2s，读plan，formation若全组已同formation跳过，group action若现有`game.orders[group]`同action/target跳过；否则direct写。CPU commander aiTarget即时（3657-3688）。
- **推荐：** CPU普通formation/order经同T1编译器/版本/延迟，不能direct。Dedupe基于CPU自己**已提交的最近意图（effective或pending）**，而非仅有效旧槽；否则原远令未到时会每2.2s重发重复，浪费队列/可能稍后覆盖。CPU记录自己输出不需要读取敌方pending或新协议；人工己方可看自己队列，Agent策略可记memory，来源信息对等。CPU plan纯读可即；aiTarget/主帅移动即时如所有来源。
- **CPU刷新收益边界：** 它每2.2s重规划，T1 cap≈1.07s，所以正常上一批在下一plan前已全部resolved；不会持续有旧CPU pending。若切控残留别控制器在途，CPU必须照同规则允许它们先到/由新版覆盖，不能清。禁止通过“CPU本tick重新issue同组”撤销旧在途，这是即时取消耗延迟。高频刷新的效果若来自更多新命令/更早近距ETA，是规则允许的共同成本，不是给CPU特别快；是否操纵收益需D-01.3观察。

### 2.4 Agent

- `runAgentDecision/finishAgentDecision` snapshot→decide→validate→accepted sort→apply。仅更apply为统一编译器：V1/V2逐条/整批原子/priority不变；Agent不因pending被额外拒绝，除未来资源容量明确准入规则对所有来源一致。
- 首轮协议不变且不暴露pending（§PROTOCOL）；正常周期无自己在途跨到下一快照，但接管后残留不确定性需披露。Agent不会“知道自己刚接受即生效”，只是旧快照/下一快照看到有效；策略内存可用自己的accepted决定，无需修改。任何新协议观察/显式取消是另阶段，不混T1。

## 3. 六种人工快捷意图：直接状态写入与延迟策略

**结论：不能只延迟它们调用的issueOrder/executeUnitCommandFor，因为快捷先即时写了大量quick/阵位/timer；也不能禁用它们或降低其战术能力。推荐把每次快捷当一条组合指令，在发令边界完整“编译为冻结的逐单位补丁+普通行动”，然后与普通令共享T1、版本、到期、资格规则。** 下面是具体直接写入：

|快捷（web/headless）|直接写（现行事实）|T1必须迟到/例外|
|---|---|---|
|1 `qBrace`1902/4270|spears `home/formationTarget/formationOffset/formation` via qAssignLine1811-1830（web4179起）；三类quick role/axes坐标 via qSetRole1797-1802（web4165-）；issueOrder hold三类即时|发令时冻结角色/轴/锚点/每个受影响者hold；到期写quick+行动+布局；后续朝敌/拒马转向自主每tick仍即时。不得即时qSetRole或清order。|
|2 `qAdvance`1943/4311|qSetRole front advanceFront+charge、spears trailSpear+hold、archers behindArcher+volley；issueOrder charge/hold/volley即时|同组合补丁，axes/enemy center/trail/back/pattern冻结；到时自主选敌/追/齐射继续动态。|
|3 `qVolley`1970/4338|quick volley/focusId；**attackTimer/targetTimer直改**；issueOrder archer/horse volley即时；focus坐标radius16|冻结quick/targetMode/焦点/区域；计时不作绝对值冻结：到时`attackTimer=min(到时当前值,发令计算的stagger上限)`，targetTimer=0；到时有弹药再验；不能提前射/补射/倒拨冷却。|
|4 `qFlank`1999/4367|qSetRole绕侧phase0/wp1/wp2/side/fx等；issueOrder lancer flank、horse volley即时|初始wp/side/phase0/targetMode冻结；之后冲锋/绕侧phase推进每tick自主，不延迟后续机动。|
|5 `qGuard`2034/4402|旧guard未被新chosen者`quick=null`；chosen写formationOffset+quick guard；`executeUnitCommandFor(...protect commander...,"quick")`即时写order；source=`quick`因此不走source非agent/quick的add manual/清quick分支（且qSetRole已先删manual）；commander.guardPulseT视觉|新chosen冻结protect/offset/quick及qSetRole附带的归属解锁补丁；**旧guard清除也必须按被清者到期**，否则即时降参数/越权；到时有目标/活人再验。视觉立即可，不写HP/护主公式。|
|6 `qRegroup`2072/4440|helper立即写home/formationTarget/formationOffset/formation；wing/ranged/spears写quick retreat及px/pz/screen坐标/`screenUntil=elapsed+secs`；issueOrder all regroup即时|冻结布局/角色/剩余秒数；到期写quick/布局/行动，`screenUntil=到期elapsed+remaining`，`issuedAt=到期elapsed`；之后自主行为继续。|

**计时相对规则是必要的，不是优化：** 原`attackTimer`每tick自然减，若把发令时绝对值在10tick后重写会倒拨冷却；`screenUntil`绝对elapsed会因晚到而缩短甚至负。建议存`staggerCapAtIssue`/`remainingDuration`，到达时对实时状态应用，保留战术同步/持续时长但无法补回等待期已自然流逝的时间。这构成额外确定性边界，需负责人在DECISIONS确认；不修改快捷战术参数/技能本身。

**快捷组合的原子粒度：** 每个受影响单位收到一个版本化patch，含该intent对其的quick/布局/action/timer变动；同一intent对多人版本相同、各人due不同；不能一部分quick即时、一部分order延迟。旧guard clear是对第三人的patch，不能即时。触发后按钮淡出/toast是输入确认；实际角色/按钮生效状态从队伍显示/有效packs来，不要令UI误报全部已收到。

## 4. 高频输入、取消、刷令与合法收益

- **草稿取消即时无效果：** `startTargetCommand`只放`game.pendingCommand`；Esc`cancelTargetCommand`清草稿，不向队列发任何命令、不占版本；`handleCommand`暂停/非manual拒绝照旧。**已接受没有免费取消**；新命令不即时取消旧，只可在自己effective时用高版本覆盖。
- **连点/重复：** 每一新提交是新版本且付相同ETA；相同内容不会因“重发”变成高priority或更快，旧已生效帧内可继续；新效前旧行动照执行。这样高频可以更早用新意图替换（若新令更近早到），但会有队列/反馈成本，不能免费撤回已经发生的自主伤害/移动。
- **高频是否不公平：** 人受UI/帧率允许可远高于Agent1.2s决策；D2.2已有人类可随时细操、手动六意图保留。T1可能使“后发近距令先到”更常见，尤其玩家主帅在近处时；这是候选机制的距离收益，同时也是人机节奏差被放大风险。**不建议本轮默认加冷却/配额/自动合并**（会改变人工/快捷已有战术能力，且无证据）。可行产品备选若负责人要求：只对输入频率加透明neutral限制或让Agent可选更高频率，须另立规则/实验、不被本设计默认实施。我们只披露风险并要求D-01.3分来源/手速档观察。
- **取消与回滚：** 无单独取消API；用普通新令（holdPosition/stopPursuit等）按T1。`setIntervention(false)`/切控不回滚。重发只让旧pending最终失效若新已effective；未到新不能即时清旧。
- **队列负担：** 高频人工/CPU dedupe失误可迅速堆积32tick窗口，需资源准入/共享payload/明确反馈（§ARBITRATION）；不隐去失败、不淘汰已接受旧腿给新贵让路。

## 5. 最小必要反馈设计（R7）

**原则：** 反馈只描绘已发生事实：`submitted`确认输入，`accepted`确认进入队列（未生效），`effective`才报告接到。UI不得通过即时清除/变色暗示所有单位已经行动；不以动画时长/墙钟估算ETA，用tick倒计时（可换算秒但标“约”/静态公式）。两方同规则；只给己方队列信息，不暴露敌方pending（§PROTOCOL）。

|状态|最小可见|何时出现/消失|避免误解|
|---|---|---|---|
|**接受/命令确认**|目标/快捷按钮即时短确认；日志“已下达给N名，沿T1传令”；保留原焦点marker|点击合法/接受；不代表单位状态已变|颜色先保持旧有效；不把toast“已执行”写成系统事实|
|**传令中**|选中单位/HUD一行“在途: 3人 · 最晚至tick621(约20.7s)”或小型沙漏/进度环；可按分组折叠|有己方pending，每sim tick更新剩余`max(due-tick,0)`；暂停冻结|不为每腿弹窗；不逐帧闪烁；全局不遮挡战场|
|**部分接令**|群令进度“已生效 7/12；在途3；失效1；被新令取代1”（部分分母可显示总数）|该指令部分到期 resolved；用命令/意图id聚合|各兵种不同到达是预期，不冒充错误；同批未到者仍按旧令|
|**全部接令/实际生效**|条目短暂切“已生效 12/12”；单位行动/状态真的变；可选无声完成|所有腿 resolved为effective或终态，至少一条effective；全expired则“无人接令”|若全部stale/expired不显示成功绿色；不要提前清进度说明“完了”|
|**失效**|按原因简短：“接令者阵亡”“目标已阵亡，令未执行”“弹药耗尽”“阵亡/终局清理”；可选一条日志汇总，选中查看逐人原因|Expired(recipient/target/ammo/terminal)|不是玩家输入错误；不回退/不自动朝新目标，不用红色责备语气|
|**过时/被新令取代**|灰色：“已被更新命令取代（v14→v17）”；该旧条目不显示为已完成行动|Stale因已有效新版本；或旧effective被overwrite用历史记录显示|不要叫“取消成功”；旧令在等待期间曾有效的事实可在复盘保留|
|**终局清理**|结果画面可在复盘折叠显示“未送达N，因终局未执行”，不影响结果文案/裁决|checkBattleEnd后剩余pending|结果不等待、不写迟到apply；不弄成超时/暂停原因|
|**暂停/倍速/低帧**|冻结的tick/倒计时提示“暂停中”；倍速用相同tick刻度|simulation tick驱动；wall时间只调播放|不把“实际墙钟1秒”写死ETA；不因低帧把剩余直接跳成0|

**场景落地：**

- **群令/六快捷：** 以一次发令聚合进度。qGuard触发后立即只显示“已受理N”，旧guard仍按旧角色直到到期清；不能即时把旧guard图标去掉。qVolley到时刻才显示齐射角色/弹药计时变化。
- **观战/复盘：** 赛后回放可展开所有来源的已解决delivery ledger、原发令时距/ETA与effective tick、stale/expired；可切换“只显示实际有效状态”作默认，避免观众误以为在途即战力。直播中立观战默认不显示敌方未生效令，防止选手从共享屏获计划优势；若主办方隔离屏/延迟观战另议，不在默认。
- **无障碍/清晰：** 不只是颜色，使用文字/沙漏/数字ticks；提供关闭动画保留HUD摘要；选中单位显示命令来源/时间轴；错误/时过原因可复制用于D01.3记录。
- **不写代码：** 以上仅界面规范草案；最小可先只做HUD当前命令+己方在途计数/取消草稿提示/日志，逐腿进度作为可选项；不要以UI功能混入T1行为判定。

## 6. 风险与负责人确认

需确认：接管即锁但旧在途仍可能到达；解除不回滚；人工高频无新增冷却；快捷计时相对到达、旧guard清除按腿；Agent首轮不看到在途。均已列入[DECISIONS_REQUIRED.md](DECISIONS_REQUIRED.md)。这些取舍影响体验/公平，不可由实现者默默选择。
