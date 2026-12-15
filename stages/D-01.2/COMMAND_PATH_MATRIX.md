# R1：完整军令路径与状态写入矩阵

## 0. 读法、版本与证据范围

本文件审阅`25e0b25`（D2.2正式版）的**现行事实**，不表示T1实现已经存在。无头唯一主文件`agent-kit/sim/game.js`；网页`docs/index.html`内联同源副本行号另列。行号是静态文本位置，评审应可用同提交摘录复核。协议字段语义读取`agent-kit/PROTOCOL.md:86-114,120-149`；决策周期与V2批量上限见`game.js:2251,2540,2845`及web同源区。

**现有事实纲要：** 两实现都是所有合法来源最终调用即时mutator：主师`applyAgentCommand→commanderOrders`；V1/V2普通令→`issueOrder`/`executeUnitCommandFor`/`setFormation`/`executeUnitFormation`；CPU `updateAI`直接调用后四者；手动`issueSelectedUnitCommand/applySelectedFormation`直接调用；六快捷直接写字段再调`issueOrder/executeUnitCommandFor`；重演按记录直接调用同一批mutator。V1/V2都保留顶层`command.priority`升序稳定排序（`game.js:2596,2887`；web`5004,5295`）；`target.priority`是选靶。T1必须在其后设发行版本，不能重排校验接受顺序。

## 1. 源位置与双实现对照

|职责|无头`agent-kit/sim/game.js`|网页`docs/index.html`|
|---|---|---|
|有效版本/手动优先仲裁|`resolveUnitOrder`621–626；`orderFor`1703–1707|1459–1466；4071–4075|
|动作重锚/全局令|`reanchorGroupAt`1714–1725；`issueOrder`1736–1756；`setFormation`1758–1773|4082–4093；4104–4122；4126–4141|
|单位命令与阵型|`reanchorUnitsAt`3437–3445；`executeUnitFormation`3446–3460；`executeUnitCommandFor`3464–3528|5984–5992；5993–6007；6011–6076|
|CPU|`planCpuTactics`584起；`updateAI`3657–3688|1422起；6226起|
|六意图|`qSetRole`1797–1802；`qAssignLine`1811–1830；`qBrace/qAdvance/qVolley/qFlank/qGuard/qRegroup`1902/1943/1970/1999/2034/2072|`qSetRole`4165起；`qBrace/qAdvance/qVolley/qFlank/qGuard/qRegroup`4270/4311/4338/4367/4402/4440；分发4477–4479|
|人工回写/权限|`executeUnitCommand`3461–3463；`issueSelectedUnitCommand`3538–3559；`setIntervention`3560–3570；`setController`2284–2321|`executeUnitCommand`6008–6010；`issueSelectedUnitCommand`6091–6119；`setIntervention`6121–6134；`setController`4682–4729；目标草稿6165–6215|
|Agent入口|`applyAgentCommand`2890–2946；`finishAgentDecision`2955–2996；`runAgentDecision`2997–3035；`updateAgents`3037–3047；`buildAgentSnapshot`2345–2479|5298–5354；5363–5434；5435–5485；5487–5497；4753–4890附近|
|自主执行|`behaviorFor`3766–3876；`updateUnitCombat`4066–4111；`updateUnits`4113–4265；`applyQuickFacing`2230–2245|6360–6468；6670–6715；6717–6869；4606–4621|
|浏览器记录/重演|无头无DOM战录|`recordReplayEvent`2877–2885；`applyReplayEvent`3839–3882；`startReplay`3953–3976；`applyReplayInTickEvents`3905–3922；`updateBattle`6931–6951|

## 2. 按命令族的完整矩阵

记号：**读冻**=发令时只读并冻结；**即写**=允许发令边界立即写但不改普通单位执行状态；**迟写**=必须作为到期补丁写；**再验**=到达时明确重新判断，其他一律仅检查收件人存活/原有接受资格（动作表见§4）。“现有”列是D2.2立即实现，“T1”列是推荐，不能把两列混为事实。

### 2.1 协议/验证接受的命令类型

|来源与类型 | 现有发令边界（读/写） | T1发令时读冻 | 允许即写 | 必须迟写（逐收件人独立due） | 到达再验/失效 |
|---|---|---|---|---|---|
|**V1 `order(group≠commander)`**，`game.js:2596,2943-2945,1736-1756` |验证逐条接受并sort；`issueOrder`版本++，写group槽；`move`/`regroup`即时重锚目标组（`reanchorGroupAt`），其余不重锚 |组名、该组**当时**存活普通单位名单（非人工来源排除当时`manualControl`锁定的单位）；normalized target；每人的home/target/offset,direction等由发令时布局算 |无单位状态；日志/UI可确认 |对名单每人投递同issueVersion动作腿；行动槽及该动作会改的home/target/offset/direction等按冻结写；各人因d不同due不同，**整组不原子到达** |存活；动作对象失效/弹药特例；较新有效版本→stale；非对象动作不因原目标死自动取消 |
|**V1 `formation`**，`2596,2912-2914,1758-1773` |sort后直接`setFormation`：即时改全组formation/home/target/offset，无版本 |组活成员名单（非人工来源排除发令时`manualControl`已锁定者；人工快捷另有到期解锁补丁）；现位置、side朝向、formation枚举；逐人拟写formation/home/target/offset |无单位写；确认 |按人写阵型四元组，共享发令版本；新version围栏；不让无版本的旧实现直写 |死亡仅删该腿，其他幸存者仍用发令时槽位（留空不重排）；旧于已生效版→stale |
|**V1 `order(group=commander)` / V2 `commander_order`**，`2596,2891-2910,2943-2945`，V2验证/限一条在2835–2888 | commander_order走`commanderOrders`直写；`order commander`走`issueOrder`；均版本++；hold把commander.home设当前 |不纳入普通延迟；保持现行verify/排序/apply |主帅行动槽、commanderOrders/orders.commander；hold锚主帅当前位置；反馈日志 |无（本阶段） |非普通单位收件人；无T1再验；主帅死亡/切控现行清理，不作为绕过普通令通道 |
|**V2 `unit_order`**，`2890-2918→3464-3528` |验证检查unitIds非空≤500且己方活未manual；apply即时筛普通/存活/远程弹药，再版本++、重锚home/target/offset（部分动作）、写每单位同一order、人工清quick另算 |规范化target；当时有效普通单位名单（保留现有筛选顺序/错误码不接受非法）；动作、source/agentId、orderFormation、direction、布局、目标id及快照坐标；统一版本 |无unitOrders/home/target/offset/quick/manual变化；UI确认 |每人一套action payload；按动作可能含home/formationTarget/formationOffset/formation/direction/order。人工来源的manualControl归属与quick清除拆出另表 |每人活且仍属原side；V2当时被`volley/fireAtWill/ceasefire`筛过弹药者到达时ammo>0；对象目标动作目标仍合法；其余按动作表；stale |
|**V2 `squad_order`**，V2验证将现存squad成员解析`unitIds`后按`unit_order`路径 |验证时读runtime squad快照解析unitIds，apply即时同unit_order |**验证产生/接受命令中的unitIds名单**为冻结名单；不因之后squad_update/delete改变；其余同unit_order |无普通单位状态；squads元数据不变 |对冻结每人发同版unit_order腿，即使已移出squad/已删squad仍收（若活着且未stale） |同unit_order；不按到期时squad成员重算 |
|**V2 `unit_formation`**，`2920-2922→3446-3460`；web5993-6007 |验证unitIds合法；apply即时`executeUnitFormation`：按当时该组位置质心/side朝向算槽，写每unit formation/home/target/offset；玩家成功还写selectionFormation |unitIds/formation/当时布局质心及方向；逐人四元组 |UI选择偏好`selectionFormation`可即记（非战斗）；接受确认 |按人阵型四元组，人各due；同一issueVersion统一围栏 |只对活着收件人写；死亡留槽；不按到期存活者重算；stale |
|**V2 `squad_create/update/delete`**，`2924-2942` |apply即只改`runtime.squads`/name/unitIds/createdAt/updatedAt；不改unitOrders/formation/nextOrderVersion |可在accepted顺序中读当时runtime.squads；**不是战斗令** |元数据完整即时 |无普通单位战斗投递；不消耗/不改变普通单位围栏版本（可保留审计流水号） |无。死亡清理`cleanupRuntimeSquads`只清成员=same metadata；不能影响已接受squad_order冻结名单 |

**V1/V2校验事实不可混：** V1逐条，rejected可非空但accepted可非空；V2整批校验无副作用（workingSquads副本）任一非法整批拒，全合法后sort。两者priority排序发生在apply前；T1只能在现有accepted顺序之后分配版本/编译，不可为ETA提前重排。V1无schema `unitIds`上限与V2≤500不同；不要套用V2错误码到V1。

### 2.2 CPU、人工、人工六快捷、权限与重演（不得只做协议路径）

|路径 | 现有直接读写（证据） | T1推荐归类 |
|---|---|---|
|**CPU `updateAI`** |每2.2s `planCpuTactics`纯读；对plan.commands：formation若全组已同阵型跳过，否则`setFormation`；group action读`game.orders[side][group]`同action/target跳过，否则`issueOrder`。另`commander.aiTarget=nearest center`即时（`game.js:3657-3688`；web6226起） |CPU普通formation/order完全同V1延迟域；读/改队形结果应读最终有效目标或自己的最后已接受待达计划，不能以旧group槽骗过dedupe而重复发；立即的只有`commander.aiTarget`和规划。不能保留现行即时`setFormation/issueOrder`捷径。 |
|**人工选兵细操** |web `issueSelectedUnitCommand`6091-6119先`executeUnitCommand`直接执行；成功`playerIntervention=true`、marker/toast；`executeUnitCommandFor`6069-6074又立即`unitOrders.set`、对source非agent/quick `manualControl.add(unit.id)`、`unit.quick=null`。头less仅核心3461起同写；采集记录web6113等 |发令边界只算/验冻结payload、权限许可、确认界面。人工军令的战斗状态全迟写；`manualControl`归属可即时但**不得**即时清quick或删已有orders；旧quick清与人工行动同版本，在到达原子写。目标选择`pendingCommand`及Esc取消草稿无战斗写。 |
|**人工阵型按钮** |web `applySelectedFormation`6078-6089调用`executeUnitFormation`即时写unit formation/home/target/offset与`selectionFormation`，然后记录/toast；headless核心同 |阵型四元组按发令时的选中单位质心/方向冻结，逐人到期写；界面可即时确认选中，不得即时改unit.formation等。 |
|**1 `qBrace` 枪阵拒马** |`qBrace`1902-1941：`qAssignLine`对spears立即写home/formationTarget/formationOffset/formation；`qSetRole`即删manual/oldorder、写spear/sword/archer quick（含fx/rx/back/lateral/anchorType/mode）；对三类spear/sword/archer `issueOrder hold`即改全局槽；feedback即写视觉/日志 |一组合快捷指令：受影响每单位一个冻结patch（quick+若有权重则四元组+hold action；不变的单位不收）。同发令版；逐人按d到期写。`qSetRole`的旧order/manual删除、旧角色清除不得即时。威胁轴、阵线、角色坐标发令时冻结；静止后的`applyQuickFacing`朝向是自主反应，按到时激活后的quick继续动态追威胁。 |
|**2 `qAdvance` 刀盾压上** |qAdvance1943-1968：`qSetRole`写front advanceFront+charge、spears trailSpear+hold、archers behindArcher+volley及坐标/pattern；`issueOrder`分别charge/hold/volley即时 |每人/每类效果编为以该intent版本冻结的quick/行动补丁；全体受影响者各自到期。无法保留即时`issueOrder`；frontType/axes/enemy坐标是发令时快照。到期后自主目标模式/追击用当时实际敌人。 |
|**3 `qVolley` 弓兵齐射** |qVolley1970-1997：筛当前弹药>0 archers/horse；按发令时中心评分选focus enemy，写shooters quick volley/focusId；**直接**`attackTimer=min(现有,0.25+(slot%8)*.11)`、`targetTimer=0`；两次`issueOrder volley`（archer,horse）即时；目标坐标radius16冻结；feedback即时 |受影响各人：冻结quick、focusId及发令坐标、行动volley；另外stagger上限由发令时当前attackTimer/slot算出，到期`attackTimer=min(到期当前值,stagger上限)`、`targetTimer=0`。不能立即改timer，也不得到期重设发令时绝对值延寿/回拨。两次group issue若发令时实际收件人集合不同各自成腿共享同一intent版本；若同人重叠只到一个版本原子包。到时刻若V2式筛过弹药则再验>0；V1/quick本身当时筛shooters ammo，故到期0则失效该人quick/timer/令都不写。focusId死亡不转火其它箭手，quick targetMode按其规则重选或原目标失效；见§4。 |
|**4 `qFlank` 骑兵包抄** |qFlank1999-2032：计算axes、鼠标侧/弱翼、wp1/wp2、qSetRole lancers flankLancer phase0等/ horsearcher flankHorse；两次issueOrder（lancer flank到wp2、horse volley到wp2h radius24）即时 |同上组合冻结wp/side/phase/targetMode等。phase等由自主冲锋/quickBehavior后续推进，不能把全程运动冻结；仅初始角色包到期。 |
|**5 `qGuard` 亲卫集结** |qGuard2034-2070：算chosen≤10优先sword/spear，不足6补其它；对旧quick role guard且不在chosen者**直接置null**；chosen直接写formationOffset/quick guard；`executeUnitCommandFor(chosen,protect,commanderId,quick)`即时写；`commander.guardPulseT=0`视觉 |所有被此意图**触及**的单位各有补丁：旧guard不在chosen→到期清quick(其due按该被清单位与主帅距离)；chosen→到期同版本原子写protect行动+offset+quick。不是只调度protect，否则旧guard即时消失是旁路。`guardPulseT`视觉可即回0不算战斗状态。到期protect若commander死→终局先清理；ally死按对象失效。chooser名单冻结，不按到时附近活人重选。 |
|**6 `qRegroup` 后撤重整** |qRegroup2072-2108：qAssignLine spear/archer立即home/target/offset/formation；wing swords/lancers/horse直接写home/target/offset及quick role retreat（px/pz/screen坐标/screenUntil=elapsed+secs/fx/fz）；spear/archer quick写fx/fz+px/pz；最后`issueOrder all regroup center`即时 |以intent版对每个被触及单位冻结quick(几何/phase/targetMode) + home/target/offset/formation等补丁 + regroup行动。`screenUntil`改存**剩余秒数**，到达时`elapsedArrival+remaining`；`issuedAt`到达elapsed。后续quickBehavior/朝向仍即时自主。未影响单位不收。到时刻若某单位已有更新有效版则该旧补丁整个stale。 |
|**权限/控制切换 `setController`, `setIntervention`, `replaySetController`** |`setController`2284-2321/web4682-4729改control/agentKey，离开agent清runtime/commanderOrders/orders.commander；玩家changed删manual所有unitOrders并clear。setIntervention3560-3570/6121-6134解除时删unitOrders+clear。replay3812-3838复现同样删除。 |control/playerIntervention/manualControl授权即时；**不**因切控清普通有效或在途、不因解除接管删unitOrders、不回滚有效令。清commandOrders（主帅即时域）可保留现行仅影响主帅，不挪作普通延迟绕过。`agentRuntime`初始化/重置与决策timer沿用现行；新接管者未来发令按统一版本。旧手动有效令在解除后仍持续至新有效令到达；不自动revert global旧版。 |
|**重演 web `applyReplayEvent`等** |startReplay仅同rulesIdentity；`restartReplaySimulation`重建后按record原tick调用：agentCommands逐条`applyAgentCommand`、cpuCommands直接`setFormation/issueOrder`并写`commander.aiTarget`、quickIntent重跑`QUICK_INTENTS[key]`并设pointerGround、manualUnitCommand直接`executeUnitCommandFor`、manualFormation直接、intervention删orders、controllerChange走replaySetController。`updateBattle` web replay在tick开始`applyReplayInTickEvents`，between事件由animate前/seek调用。 |新规则不可用这些旧直接写函数作为战斗入口；重演须在同一tick/stage向新编译器提交**当时记录的接受输入/冻结编译包**，由同一tick顺序驱动到期。旧D2.2记录身份不匹配直接禁止新重放；不重标。新记录字段/模式见PROTOCOL_AND_REPLAY。 |
|**无头自动入口** |无头`updateBattle`4325-4337顺序updateAI→updateAgents→updateUnits→updateProjectiles→checkBattleEnd；无浏览器记录/replay；CPU/Agent核心同源；手动仅web |同一规范内核必须两实现同语义；不得网页延迟而headless另一套。无头没有人工/重演DOM入口不能误称已覆盖；未来D01.3需另做一致性向量/结果校验。 |

## 3. 状态字段逐项清单（含隐含副作用）

|字段/账本 | 现行直接写点举例 | 类别/推荐时间 |
|---|---|---|
|`unitOrders[side]`单个Map条目、行动`order`对象`version/issuedAt/source/agentId/formation/direction/unitIds/locked/targetUnitId` |`executeUnitCommandFor`3464-3528；web6011-6076 |普通外部命令的有效槽/payload全延迟；手动归属/清quick不混在对象写入内即时。 |
|`game.orders[side][group]`及version |`issueOrder`1736；web4104；`setVersionedOrder` |D2.2全局即时。T1建议不作为权威有效槽（否则同龄group会即时影响其他成员）。可保留为只读/派生最新有效摘要或旧兼容显示；不得让旧lazy resolve覆盖逐per-unit到期。 |
|`commanderOrders/orders.commander/commander.home/aiTarget` |`applyAgentCommand`2897-2908；`updateCommander`3701-3743；updateAI3685 |主帅自身即时，不属T1普通军令队列。 |
|`formation/home/formationTarget/formationOffset/direction` |reanchorGroup1714；issueOrder4110/4115；setFormation1758；executeUnitCommandFor3500区域/3446；q helpers1824-1827,2060,2086-2088 |formation/重锚移动/defendArea/move/advance/attackMove/retreat/regroup/quick布局都延迟。不能只延`order.action`而先改这些锚点。 |
|`quick`整个对象（role,issuedAt,坐标、targetMode,focusId,fx/fz/rx/rz,phase,screen,screenUntil,px/pz等） |qSetRole1797-1802；qVolley1982-86；qGuard2053-61；qRegroup2086-2102；manual clear `unit.quick=null`3538-3570；复用见behavior3778-80,4159-63,update4253 |初始设置/旧角色清除/人工清除全延迟。每tick读取与phase/朝向推进是自主反应，不纳入“写命令”的延迟。 |
|`attackTimer`,`targetTimer`,`pendingAttack`,`chargePhase`等 |qVolley1983-86直接写；updateCombat4068-4109、charge426-582、updateUnits4132-38等自然推进 |仅快捷外部补丁延迟(relative)；自然攻击/充能/受击/目标计时保持即时；`targetTimer`重选是自主。 |
|`manualControl[side]`、`playerIntervention`、`control/agentKey` |executeUnitCommandFor3571-74；setIntervention；setController；replay；behavior3778/4159/applyQuickFacing2233 |**重定义为纯授权/输入归属**：显式接管/人工接受令可即时标记，解除/切控即时解除，不删/清unitOrders或quick；旧`orderFor`manual优先及behavior/quick/PickTarget/Facing按manualControl压制的耦合必须移出战斗判定。人工令对unitOrders/quick.clear的写、quick补丁附带的manualControl.delete/旧role清均按各自到期包（不是授权按钮顺带即时写）。非人工群令名单排除锁定的单位。 |
|`selection`、`selectionFormation`、`tempFormations`、`pendingCommand`、目标marker |resolveTargetCommand；applySelectedFormation；save/recall；killUnit selection移除 |纯选择/草稿/偏好即时，无战斗数值效果；`selectionFormation`仅未来payload输入。 |
|`runtime.squads`成员/name/timestamps、`runtime.memory`、agent timers/decision counters |applyAgentCommand2924-2942；`cleanupRuntimeSquads`2337-2343；updateAgents3037 |元数据即时；死亡清理可即时删成员但不改已冻结订单。 |
|`nextOrderVersion`/order.version/orderSource/manual仲裁 |applyAgentCommand, issueOrder, executeUnitCommandFor etc；resolveUnitOrder621 |发行时新序号，生效时写版本；`currentOrder.version`保持有效而已。新内部epoch记所有状态域，不只行动槽。 |
|伤害、死亡`dead/hp/...`、移动位置、facing/velocity/knockback/stagger/block/ammo/projectiles/RNG |updateUnits/Combat/Projectiles；killUnit4038 |自主即时且不改公式。指令到期写状态不直接扣血/射箭/瞬移；下一update按新计划自主执行。 |
|`game.elapsed/tick/speed/paused/simulationAccumulator` |animate7905-7928；updateBattle4325/web6931 |引擎时钟统一固定1/30；T1到期是tick，不读wall时间作延迟。 |

## 4. 18个普通单位动作的资格、冻结与再验

`d`只与发令时主帅/收件人位置有关；下表“存活”为到达时普通单位收件人仍同一side且未死；弹药条件只适用于当年接令经V2/quick筛选的远程指令，不擅自加给V1 group `order`（其现validator/issueOrder并不按ammo筛）。所有通过者还受`version > lastEffectiveInstructionVersion`围栏。

|动作（`game.js:58-63`）|发令时读/冻结|到达时再验及失效结果|
|---|---|---|
|`move`, `advance`, `attackMove`, `retreat`|目标有限x/z、orderFormation、逐人布局home/target/offset、direction（attackMove仍动态索敌）|仅存活。目标点/区域始终有效；无敌人不取消attackMove；旧有效令在途继续。|
|`holdPosition`, `stopPursuit`|只冻结动作/来源/formation等不可变元数据；**不冻结到达前旧home**|存活；到期以该unit当前`pos`锚`home=formationTarget=pos,offset=0`（与现行mutator同义，但时间移到到期）。多次stop旧先到/新后到分别锚各自到期时位置；stale旧不能重新锚。|
|`follow`|动作/版本；无目标点；不冻结未来主帅位置|存活；剩余执行按当时有效`orderFor`和主师.pos（若死由终局结束）动态计算，不把发令时主帅坐标当固定点；offset按当时unit当前值；无对象死亡回退问题。|
|`regroup`|若target位置存在冻结该点、布局、direction；V1 group无target时发令读当时主帅pos冻结为rally；不跟之后主帅走|存活。显式/冻结rally有效即写；若发令时target无效按现规则不走布局/行为fallback；不回退到最新主帅位置。对象不是必须活着的目标单位。|
|`charge`|动作/版本/当时formation/direction等；无固定目标|存活；到达后自主索敌/charge状态机现规则，不因无目标/敌死取消；冲锋伤害仍即时自主。|
|`flank`|冻结目标点x/z、当时center算direction、布局|存活；目标点是区域几何，不要求某单位活；有活target按规则侧移，无target沿用现有行为，不另回退最近敌。|
|`focus`,`pursue`|冻结目标enemy `unitId`（及协议target快照坐标，只用于版本/记录，行为主要id）；方向/布局按动作原规则（这些不重锚）|存活recipient+目标**仍存在、同敌侧、未死**。目标死/失效→该腿`expired_target`，不转火、不改旧有效令。不是等目标复活。|
|`prioritize`|冻结priority字符串（有限枚举）及可选位置x/z/radius；不冻结最终选择哪个敌|存活；目标选择每tick按现有`selectPriorityTarget`动态；无符合目标时保持原行为，不取消整条优先令、不下载具/改数值。`nearest`原本被V2拒仍拒。|
|`protect`|冻结ally `unitId`；普通protect不改home/offset；quick qGuard另冻结其offset/quick同版|存活+被保护友军仍同侧活。对象死/失效→该腿expired，不换人、不回退到跟随主帅；普通protect的follow点继续按被保护者动态pos+单位当时offset。|
|`defendArea`|冻结区域x/z/radius；布局home/target/offset/formation|存活；区域几何不因任何敌死失效；内部选敌自主动态。area缺失/非法入参按原验证拒绝，不到达才猜默认半径。|
|`volley`|冻结区域x/z/radius/priority；direction、layout；quick版本如有|存活；若发令经V2单位筛选或quick远程筛选，要求到期仍为archer/horsearcher且ammo>0，否则该腿expired不写quick/timer/order；不因某敌id死取消（区域仍可射）。若发令时已无弹药按现行拒绝；V1 group旧规则不额外筛ammo仍全组区域令但只有有弹者能自主射。|
|`fireAtWill`,`ceasefire`|动作/版本，无目标；不冻结个敌|存活；对经V2/quick当时筛过弹药者，到期仍要求远程兵且ammo>0，否则丢腿。`ceasefire`在ammo0时也同样丢，不改变现有“先筛远程弹药”接受规则；不额外扩大射程/免费重选。自动开火/停火行为按有效后当前规则。|

**总则：** 收件人死亡→立即/到期仅该腿失效，其他同发令者仍独立；对象目标死亡不统一回退到旧令之外的东西（旧有效令自然保持）；区域几何不会因目标死亡失效；自主目标选择/移动、动态follow/protect不冻结。无依据的“目标没了自动最近”“受伤就全组取消”“全组同到”都不属于推荐默认。
