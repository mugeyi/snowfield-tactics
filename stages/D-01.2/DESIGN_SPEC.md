# D-01.2 推荐设计规范（仅纸面）

## 1. 目标、非目标与身份

**目标：** 在保留全图指挥权、完整视野、即时主帅移动和全部自主战斗反应的前提下，让普通部队接受外部命令/阵型改变的理论生效时刻取决于发令瞬间主帅与该实际收件人的距离。候选仅T1；T2/T3不在默认范围。D-01.1已经把T1描述为低于一个1.2秒决策周期的静态候选；其证据不能证明真实协同、胜负、玩家感知或机制必要性。本规范不把候选变成正式规则。

**非目标：** 不改攻击/格挡/冲锋数值、兵种、移动、自动索敌与自主技能、地形/碰撞、士气/光环/资源、视野/指挥半径、胜负裁决、决策周期、Agent协议、顶层priority排序、输入设备能力或快捷战术效果。不增加取消/重发特权、加速/减速队列特权或付费操作。

**规则身份：** 现行正式身份仍D2.2 `d2.2-m02`/engine `d2.2`/评测器v1.2.0；当前浏览器规则身份见`docs/assets/review-rules-compat.js:12-14,33-44`，旧战录只按精确规则匹配重演。T1若未来获准进入D-01.3，必须是**新规则**（新rules/engine/evaluator版本与相应结果/战录schema），不得伪装成D2.2，新结果不得混入D2.1/D2.2榜。具体名称由实现审批分配；旧D2.2记录保留原字节、原结果，因身份不同不可确定性重演（只读展示仍可用），不能静默重新标记。

## 2. 指令、领域与字段归属

这里的**指令/Instruction**是验证后被接纳、将作为一个发行版本处理的一组外部命令或一次人工快捷意图；不是源码中已有对象的名字。一个Agent group `order`是一条指令，一个有40条accepted command的V2批次是40条按原priority稳定排序后的指令；一条`unit_order`对多个recipient仍是同一版本的多条**投递腿**；一次快捷六意图是一条组合指令（含多个收件人补丁），不再让内部多次`issueOrder`各自偷跑。

### 2.1 即时域（发令边界可立即写，绝不改普通单位战斗执行状态）

- 主帅自身移动/命令：`commander_order`/`order(group=commander)`的`move/hold/follow/regroup`，`commander.home/commanderOrders/orders.commander`、`commander.aiTarget`；键鼠对主帅的即时移动。见`game.js:2891-2910,3697-3765,3701-3765`（推荐路径仍在现行；本设计不改主帅数值）。
- 输入/权威：`control[side]`、`agentKey`、`playerIntervention`、**重定义为纯权限/输入归属的`manualControl`**、选择集、待提交目标光标`pendingCommand`、UI临时编队。**权限变化可即时，但不能顺带删除订单、回滚有效状态或清战斗计时。** `manualControl`不再参与旧`orderFor`优先或压制quick/朝向/选靶；它只决定谁可向该单位发后续新令。人工令/快捷附带的订单/quick/归属更新仍按各包到期（见§2.2）。
- 展示/元数据：快捷按钮动画、toast/日志/确认/目标标记、`guardPulseT`的反馈重置（其读取在`game.js:4776`仅作视觉脉冲；写入点2065/3945/4121是视觉重置/自然推进，不是格挡成功率输入）、小队`runtime.squads`创建/改名/重命名成员/删除及`createdAt/updatedAt`、`agentRuntime.memory`。`squad_create/update/delete`不造成普通单位状态改变；`cleanupRuntimeSquads`的死亡成员移除仍属元数据。
- 纯读取/无战斗写的函数：`planCpuTactics`的计算、`controllerDescriptor`、`buildAgentSnapshot`、`orderFor`读取。读取不是写权限。
- “即时”不等于可跳过验证/许可：观察模式未接管不能下达人工战斗令的现有限制保留；暂停时`handleCommand`拒绝（`game.js:2110-2123`）保留为输入可用性，不改变已有队列的到期tick。

### 2.2 延迟域（普通单位外部指令的完整状态包）

发令时只读并冻结为各收件人的不可变投递腿；**不得提前写**下列字段的拟议值：

| 域 | 现行写入与位置 | T1推荐 |
|---|---|---|
| 有效行动槽 | `unitOrders[side]`Map/旧group槽，`executeUnitCommandFor`、`issueOrder`、`orderFor/resolveUnitOrder`（`game.js:621-626,1703-1707,1736-1756,3464-3528`；web `1459-1466,4071-4075,4104-4122,6011-6076`） | 到期覆盖该收件人的有效行动；当前`currentOrder`只读有效。旧global/individual/manual三个候选规则不再作为延迟域独立裁判，见§3。 |
| `home`、`formationTarget`、`formationOffset` | `reanchorUnitsAt`3437-3445（web5984-5992），`reanchorGroupAt`1714-1725（web4082-4093），`executeUnitCommandFor`3437-3528；`setFormation/executeUnitFormation`1758-1773/3446-3460（web4126-4141/5993-6007） | `formationCommand`/formation调整及需要重锚的动作在发令时算好各人拟写值，到期写。`holdPosition/stopPursuit`例外：到期用当时身位。 |
| `formation` | `setFormation`/`executeUnitFormation`/group `move/regroup`重锚 | 与布局一起在到期写；阵型名、home、target、offset是同一单位原子补丁。 |
| `direction`、`formation`名、`unitIds`、normalized target/order fields | `executeUnitCommandFor`3505-3528计算快照；`issueOrder`normalize | 快照属于投递payload；发给同命令所有腿共享只读逻辑版本，但每腿可有不同due/布局坐标。 |
| `quick`角色及其坐标 | `qSetRole`1797-1802直接删manual/order、写role；`qBrace/qAdvance/qVolley/qFlank/qGuard/qRegroup`1902-2107（web4270-4476） | 六意图编译为按单位冻结的quick补丁；到期与同意图普通行动/阵位同版本原子写。旧guard角色清除亦须按被清单位投递，不能即时。 |
| `attackTimer`、`targetTimer` | `qVolley`1983-1986直接改；普通攻击每tick减`attackTimer`/重置`targetTimer`见4066-4110、4132-4138 | 自主计时仍每tick即时演化；快捷的计时**补丁**到达时才写：`attackTimer←min(到期时当前值, 发令时算出的stagger上限)`，`targetTimer←0`重新选择；不得把发令时旧绝对值写回造成倒拨。 |
| `screenUntil`及其他绝对到期字段 | `qRegroup`2089-2093写`game.elapsed+screenSecs`；`unit.quick.issuedAt`在1797-1801写 | 只冻结剩余时长/几何字段；到达时设`到达elapsed+剩余时长`，`issuedAt←到达elapsed`；屏幕/角色持续到何时不因发送慢而自动缩短。 |
| 有效行动版本、`currentOrder.version/orderVersion` | `nextOrderVersion`在每次apply时递增；`unitOrders`版本即effective | 发令编排时给新指令分发行序号；到期生效才把该版写入有效状态。`orderVersion`显示**有效**版，不显示pending版；另行内部`lastEffectiveInstructionVersion`含阵型/quick。 |
| `manualControl`、`unitOrders`清理副作用 | `executeUnitCommandFor`3538-3570人工包装即时add/clearquick；`setIntervention`3560-3570删订单；`setController`2284-2321/4700附近清；replay3865-3881也做；`behaviorFor`3778/4159/applyQuickFacing2233还按它压制quick | **重定义为纯权限/输入归属锁**：显式接管/人工接受新令可即时加锁、解除/切控可即时解锁，只影响未来可向谁发新令；不再让旧manual在`orderFor`优先、不再压制已有效quick/朝向/选靶，这些耦合守卫移出战斗判定。人工军令/quick补丁对`unitOrders/unit.quick`等的战斗写仍到期；quick的旧guard/事件清理及归属解锁属于到期包。**不因人工接令/解除/切控立即写/清有效或待达行动状态**。 |
| `selectionFormation` | `executeUnitFormation`3505设当前选择阵型 | 纯UI偏好可即时或仅记录；不得把它当已生效unit.formation；未来人工令用它计算发令时payload，须在记录时点固定。 |
| `attackTimer`自然递减、`pendingAttack`、`target`、`chargePhase/chargeCooldown/passThroughT/staggerT/knockback/facing`等 | `updateUnits/updateUnitCombat/advanceChargeState/applyQuickFacing`426-582,4066-4266；web1264-1421,6670-6870 | 自主战斗/移动每tick继续，不因有pending冻结；`quick`落地后可立即影响后续朝向/行为，但不回滚此前反应。 |

详细逐命令路径/行号见[COMMAND_PATH_MATRIX.md](COMMAND_PATH_MATRIX.md)；时限与失效见[GROUP_SEMANTICS.md](GROUP_SEMANTICS.md)。

## 3. 推荐的规范化规则（默认路径）

以下编号是设计规则，不是已存在API。

1. **验证不变。** V1仍逐条校验、逐条可accepted；V2仍按原始提交顺序校验、维护临时`workingSquads`、任一非法整批拒绝，而后全批合法时按顶层`command.priority`稳定升序；现有排序见`game.js:2596,2887`，web`5004,5295`。送达系统在验证后只接收accepted顺序，不再按ETA、距离、来源或新队列重排priority，不修改任何策略协议字段；`target.priority`是选靶不是调度priority。接受仍不改战斗状态。
2. **统一发令版本。** 在一次同步接受边界内，对将产生普通单位状态变化的accepted指令（含`order/unit_order/squad_order/formation/unit_formation`和一次人工快捷组合）按既有处理顺序分配单调`issueVersion/发行序号`；同指令的所有recipient legs共享版本。只读元数据/主帅即时令保留现顺序/版本语义但不与普通单位域混算围栏。**阵型、quick补丁、行动共用这个版本**，否则不共享版本的两条流会在到达时交错，无法判“迟到旧令”。这是新增规则语义，D2.2当前formation并没有version。
3. **收件人/冻结。** 在发令边界按**当时**状态解析普通单位收件人及每个动作要写的状态；不得等到到达时按存活者重算阵位。非人工来源的群令/阵型收件人排除发令时已被`manualControl`归属锁定的单位（对应现行V1全局槽被manual忽略、V2验证拒绝locked的实际效果；新域manual不再自动压制，故须在名单排除而非到apply才忽略）；人工选兵/人工快捷可按其原许可触及并附带到期的归属解锁补丁。发令失败的验证/资格检查不消耗版本、不产生腿；已接受后的死亡/失效只影响其腿。
4. **每腿到期。** 收件人u的`d_i=hypot(commander.x-u.x, commander.z-u.z)`发令瞬间，`T_i=min(1.05,max(0,d_i-15)*0.015)`，`delayTicks_i=Math.round(T_i*30)`，`dueTick_i=issuedTick+delayTicks_i`。只和主帅与普通单位有关，与目标位置、敌军或订单兵种无关。`dueTick>当前tick`为在途；`delayTicks=0`到期本tick，立即在发令/接受序列中按序处理，不推迟1tick。不得按每条命令一组使用平均/最大距离。
5. **到达先验资格，再验版本，再逐人原子写。** 收件人死亡/不再属原side→expired。动作特例见[GROUP_SEMANTICS.md](GROUP_SEMANTICS.md)：对象型动态目标已死不转火、直接丢腿；区域点/自主战斗/跟随不因原目标死而取消。若该单位已生效过**更大issueVersion**（含formation/quick写），整条腿`stale`丢弃。否则按冻结payload写该单位这份状态包；写后更新内部`lastEffectiveInstructionVersion=version`与事件记录。失败的较新腿不提升围栏；它不能压制一条仍有效的较旧投递。
6. **在途与已生效分开。** 发令/接受不能即时取消在途旧令。旧令若先到且当时尚无更新有效版，允许生效并持续，直到较新令到达；较新令一旦生效，后续较旧的腿只可stale-drop，不得覆盖新状态。两个都未到的新旧指令仅按各自ETA先到者先生效；若较旧先到不是错误。纯FIFO会令晚到旧令覆盖新效，拒绝；发令即取代全部旧pending会令“新令还在途”时旧令过早消失，也拒绝，见[ARBITRATION_AND_TIMING.md](ARBITRATION_AND_TIMING.md)。
7. **删除/回滚不是免费操作。** 当前没有独立的已接受取消命令。Esc仅在人工目标选择尚未提交时撤销草稿（web `cancelTargetCommand`约6183-6187）不产生命令记录；提交后的取消/回滚须用一条普通新指令按同T1到期，或未来经负责人批准另设规则。切控/解除接管不能即时删除。高频命令不提升优先、不能提前已接受ETA；后发更近的指令可更早到并使较旧在途最终stale-drop，这是规则一致结果，不是隐藏加速。
8. **自主执行不冻结。** 已生效旧令在等待新令期间继续；没有新令到达时，旧令持续有效。每tick `updateUnits`的索敌、移动、攻击、蓄力、冲锋、朝向、碰撞仍按原D2.2即时反应。延迟只决定“这份外部指令成为有效状态包”的tick，不改其后的战术算法。定格群体布局也不定格单位每tick移动路径。
9. **边界/终局不变。** `elapsed+=dt; tick++`仍固定1/30，决策timer、CPU2.2s、Agent1.2s、初始tick1触发、伤害/命中/终局检测和D2.2同时覆没裁决均不改。暂停/倍速不改变到期tick；终局时未到腿全部`terminal_discarded`，不延迟终局、不在result后执行。
10. **规则身份和可观察性。** 仅有效状态进入旧`currentOrder`/orderVersion/旧快照字段。pending为独立内部记录，不做旧Agent协议字段；不改v1/v2验证和策略。新T1结果/记录必须新身份，旧记录不可重演见[PROTOCOL_AND_REPLAY.md](PROTOCOL_AND_REPLAY.md)。

## 4. 推荐方案相对首版策划的明确调整

首版方向合理但不完整，以下不是拒绝T1而是补全实现语义：

| 首版文字 | 审查结论/建议 |
|---|---|
| 逐单位T1、固定预计到达tick | **保留。** 用`issuedTick+round(T*30)`；0不是“至少1tick”；边界15m/85m和半tick取整见COMMAND_SEMANTICS。 |
| 新令传递期间旧令继续；新令发出不能取消在途旧；新效不能被迟到旧覆盖 | **保留并规范化。** 推荐不是纯FIFO，也不是C；须有统一发令版本围栏和合法性先验。旧先到合法可临时生效，不能误以为所有旧pending即时废止。 |
| 群体倾向发令时冻结、逐单位生效 | **推荐A并写明例外。** “倾向”须变明确条件：收件人/布局/字段冻结；死亡、目标对象、弹药、原地停止、follow动态分别处理，不能一律回退旧令或一律保留。 |
| Agent/CPU/人工一致，不留旁路 | **保留，补关键旁路。** 仅把`executeUnitCommandFor`延迟不够；`issueOrder/setFormation/executeUnitFormation`、六快捷直接`quick/home/offset/attackTimer/screenUntil`、人工包装即时manual/清quick、切控/解除删订单、CPU即时`setFormation/issueOrder`与重演直接写，都须改由同一编译器/调度域处理。 |
| T1候选、T2/T3暂缓、即时对照 | **保留。** T1最大延迟32tick<Agent周期36tick的常见路径使首轮不必暴露pending；但控制切换可残留旧控制器在途，不宣称所有时刻绝无pending。 |
| “目标死亡或失效等例外” | **细化为动作表，不统一回退。** focus/pursue/protect对象无效丢该腿；区域/自主动作按快照继续；弹药校验只对V2发令时确实筛过弹药的远程指令；停止类在到期锚当前身位。 |
| 未提阵型/快捷版本、计时倒拨、权限取消、跨实现身份 | **必须补。** 见本表以下风险/决定。

## 5. 主要技术风险（设计闸门）

1. **旁路广且写点耦合。** `executeUnitCommandFor`先写home/target/offset再写order；`issueOrder/setFormation`直接改，每tick`orderFor`把global/individual/manual三源合成，`updateUnits`直接读`unit.quick`,`formationTarget`, timers。任何漏改路径都成免费即时控制或半延迟状态。未来实现须先建完整写点清单/封装，不能只改`applyAgentCommand`。
2. **统一版本替代旧仲裁是高影响变更。** D2.2的`resolveUnitOrder`对manualControl有例外优先（621-626）；延迟域必须让归属锁只影响权限，不让旧manual个体令压过更新组令；并把formation/quick纳入epoch。否则零延迟退化可能仍有旧manual差异，需D-01.3证明零延迟等价且明确哪些额外账本字段不算行为差异。
3. **冻结的战术代价。** 阵位发令后延迟到达可能已过时；死亡留下空位、原地停止向后跑若冻结错误、follow/protect若错冻结会失战术效果。所有计时、目标失效、死亡分配都须确定性测试；不能用重算阵位“看起来更智能”掩盖多并发到达不一致。
4. **人工界面异步。** 点击发生在固定步之间，`game.tick`仍是上一个完成tick；T0若“立即”而T>0到未来，反馈/重演/wall暂停必须严格tick驱动，不能用`elapsed+`或`setTimeout`。快捷计时相对到达避免倒拨是必要防错。
5. **高输入/资源。** T1自然把活跃队列限制在32tick窗口，不是零成本；人工高频、切换前残留、多批队列可能变大。实现需紧凑共享payload、确定性上限/失败显式，不得因数组溢出错乱或厚此薄彼。
6. **协议/身份/重演。** 旧Agent若读`orders`或`currentOrder`会误把pending/effective混淆；我们保持旧字段含义不变。重演旧代码直接调用apply函数并重算quick intent，新增延迟后若继续这样会双跳/漏编译器；必须版本门禁和新录制/重放入口，且网页/无头共用语义测试向量。
7. **证据边界。** D-01.1只静态投影三策略即时轨迹；不是新机制实测。T1仍对Apex绝对等待大，批内并不同步，可能改变策略强弱/时间终局。D-01.2不授权D-01.3，不声称收益或平衡可接受。

## 6. 阅读路径

规范入口本文件；所有行号是`25e0b25`静态阅读。实现前应先由负责人处理[DECISIONS_REQUIRED.md](DECISIONS_REQUIRED.md)，独立评审设计，再由新授权启动D-01.3；在此之前保持纸面。
