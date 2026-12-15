# R2：传令生命周期、到期与每tick处理

> 以下除标“现行事实”者外均为**推荐规则**，没有执行实现或模拟。示例tick为纸面推演；全部用固定30Hz。

## 1. 时间与术语的唯一口径

- `issuedTick`：命令/快捷意图**被接受并登记**时的`game.tick`。Agent/CPU同步发生在`updateBattle`内`tick++`后，故是本tick；网页人工DOM事件可在两个固定步之间，读到的还是上一个已完成tick，建议记为那个`game.tick`。`issuedTime=game.elapsed=tick/30`（以该时点实际值的等价值，不在延迟计算中读墙钟）。
- `d`：该受访普通单位在发令瞬间的`(x,z)`与同侧主帅`(x,z)`欧氏距离；主帅被击退/移动只取发令时；不取预计到达时位置。
- T1：`T=min(1.05,max(0,d-15)*0.015)`秒；`delayTicks=Math.round(T*30)`。JS `Math.round`对非负取最近整数、恰`.5`向上；为了确定性与公式一致，未来实现必须固定这一取整函数，不用银行家舍入或截断。
- `dueTick=issuedTick+delayTicks`。`T=0`或正数被舍入为0都发本tick；**没有统一额外`+1`**。`dueTick=issuedTick`的腿在发令/接受序列中即时处理，但仍在整个验证/排序之后。0tick并不等于跳过validation或立即写源状态。
- “有效”=该腿已到期、通过再验、版本不旧，并被原子写入单位作为可执行状态。“已接受”只表示通过了协议/输入验证并登记；不代表已写战斗状态。“在途”=`accepted && !resolved && dueTick>currentTick`。“到期”是一个候选处理时点，不保证有效（可能expired/stale）。

### 1.1 取整算例（公式静态计算，非实测）

|d米|连续T秒|`T×30`|delayTicks|说明|
|---:|---:|---:|---:|---|
|10|0|0|0|15m内完全免延迟|
|15|0|0|0|闭区间下连续边界；不是14m护主阈值|
|15.01|0.00015|0.0045|0|正连续但舍入0|
|16.1|0.0165|0.495|0|小于半tick|
|16.2|0.018|0.54|1|首次约在16.11m后得到1tick|
|25|0.15|4.5|5|正半tick向上|
|35|0.3|9|9|整数|
|45|0.45|13.5|14|半tick向上|
|55|0.6|18|18|整数|
|65|0.75|22.5|23|半tick向上|
|75|0.9|27|27|整数|
|85|1.05|31.5|32|连续T恰好cap；取整向上|
|90或更远|1.05|31.5|32|封顶，不再增长|

连续T在15m左右连续无跳变；离散tick使约16.1m和85m处出现台阶是已知成本。D-01.1已报告B窗实际接令事件由逐单位T投影的均值/分位，不能把上表纸面例子说成实际对局观测。T1最大32ticks≈1.0667s；因为取整，最大实际tick延迟略大于连续cap1.05s，报告两者须分列。

## 2. 完整状态机

|状态|进入条件/触发|本状态可改变什么|退出/后继|
|---|---|---|---|
|**Draft（仅人工/界面）**|打开目标选择、鼠标marker、Esc草稿|无战斗状态；`pendingCommand`是UI，不是已接受队列|提交→Validation；取消→Draft discarded无记录、无版本|
|**Submitted**|策略/CPU/人工将一个候选指令送入统一入口|尚不能写unit字段；可写审计提交|验证/权限/格式处理|
|**Rejected**|V1某条非法或V2整批非法（原验证语义不变）；队列资源保护失败也须明确错误，不得半接受|不消耗发行版本、不产生可执行腿、不更改旧有效/在途|立即终态记录；V1其他accepted照旧，V2整批无|
|**Accepted/Enrolled**|验证通过、在接受的accepted顺序位置；编译成功并登记冻结payload/版本/每腿due|只写内部投递记录、确认UI/审计；无普通单位战斗状态写|若`delayTicks=0`且是当前发令边界→同tickArrival候选；否则InTransit|
|**InTransit**|`dueTick>currentTick`|旧有效状态继续；自主战斗每tick继续；人工/Agent可能看见己方提示（非旧协议）|每tick时钟到due→Arrival候选；收件人死亡→Expired(recipient_dead)；终局→TerminalDiscard。新令发行**不**使它取消|
|**ArrivalCandidate**|到期本tick处理（早于控制器或T0发令内即时）|先只读检查资格，后读当前`lastEffectiveInstructionVersion`；可记录失效/stale|失效→Expired；版本较旧→Stale；通过→Apply atomic|
|**Effective(Applied)**|通过并原子写payload、epoch=version、生效事件|下一`updateUnits`按最终有效order/quick/formation/autonomous状态执行，每tick继续|被更晚到且版本更大的有效腿Overwrite/supersede；终局仅冻结不再更新（有效状态可保留为结果状态）|
|**Expired**|到期前/时收件人死亡、对象目标已死、V2当时已筛的弹药归零等动作特例|不写**该腿**payload、不提升epoch；原有效状态保持；其他腿独立|终态记录`expiredReason`；不得迟到复活|
|**Stale**|处理时该unit已有更大`lastEffectiveInstructionVersion`（含formation/quick更新后的内部epoch）|整腿丢弃；不能写入任何延迟包字段（含旧quick清除、旧timer补丁）|终态；UI“已被更新指令取代”，不是失败/撤销新令|
|**Overwritten/SupersededEffective**|较旧*已生效*记录后来被更大版本有效指令替换|旧效果不再作为当前状态；只写新payload字段，不自动恢复旧状态/旧quick；`home`等未被新动作写的字段保持当时值，这与现有“不是全量快照”一致|记录保留审计；直到下一次有效或终局|
|**TerminalDiscarded**|终局`checkBattleEnd`确认后所有仍未到期/尚未处理腿|不再执行、不提升epoch、不影响终局与结束锁存；释放活跃队列|终态，不跨重演返回/下局残留|

关键不变量：`Accepted`从不能直接写普通单位state；`Expired/Stale`也绝不写（包括仅清quick）；`Effective`才写；`accepted`不是`effective`；同一腿最多写一次（去重幂等，重复提交同delivery id不重复apply）；同版本不是“新”。`lastEffectiveInstructionVersion`是每个普通单位的内部分区，包含formation/quick/action所有会改状态的成功包；`currentOrder.version`仍只是当前行动槽版本，不拿来单独比新旧。

## 3. 寄存器/存储建议（行为语义，不是实现代码）

- 引擎内部维护按`dueTick`分桶的待办腿；每条含`deliveryId, matchId, side, recipientUnitId, issueVersion, issuedTick, dueTick, source, commandKind, payloadRef`。同一指令多recipient共享不可变payload模板，各腿保存个人化冻结坐标/字段；**不要存函数闭包、DOM引用或可变对象引用**。
- 每普通单位：现有有效`unitOrders/quick/formation/home/...`仍是被行为读取的唯一物料；另存`lastAppliedVersion`（推荐名`lastEffectiveInstructionVersion`，概念不是已存在字段）。`currentOrder`由有效行动槽产生；若最新有效包只改formation/quick，行动槽可能仍旧版，故必须另有epoch。
- 审计：接受/到期/有效/过期/stale/overwritten/terminal各事件记确定性序号、原tick、版本、腿id、原因；只用于日志/证明/UI。可重演时派生事件重算，不必全存以省空间。
- 每侧活跃队列按tick有序。指令模板用不可变字节/规范JSON哈希标识来源；不能因引用同一对象后续改动而改变已接受payload。

## 4. 固定步顺序与同tick规则

### 4.1 无头现行顺序（事实）

`agent-kit/sim/game.js:4325-4337`：`elapsed+=dt; tick++; updateAI(dt); updateAgents(dt); updateUnits(dt); updateProjectiles(dt); orderFlash timer; checkBattleEnd();`。`updateAgents`3037-3047按`["player","enemy"]`；`updateAI`3657-3688在agents之前。`updateUnits`在最后统一读有效状态移动/攻击，所以即使同tick先后写，自主效果只在该次updateUnits可观察。

网页`docs/index.html:6931-6951`还包`inSimulationTick`、sample manual input、replay事件注入、HP采样；正常战斗核心同顺序（sample input在AI前只记录主帅移动输入，不是普通军令）。浏览器`animate`7905-7928以固定dt1/30 accumulator，可一frame处理多个sim tick。

### 4.2 T1推荐每tick流程（规范化）

1. 固定时钟`elapsed+=dt; tick++`；不改dt、Agent timer、CPU timer。
2. **先处理既有到期：** 对`dueTick<=tick`且在此前已登记的腿，按`(dueTick, issueVersion, deliveryOrdinal)`稳定顺序逐个执行Arrival。正常不跳过tick故`<=`等价当前；若重演seek/补算不能改变顺序。此时用tick开始时的存活/目标/弹药/epoch状态；有效包在`updateAI/updateAgents`快照前已写入。
3. `updateAI(dt)`：CPU到点者纯读规划，普通 formation/order经T1编译器进队列；其中`delayTicks=0`的腿在**本步发送顺序内即时Arrival**，正延迟留待未来。主帅`aiTarget`仍即时。
4. `updateAgents(dt)`：保持player后enemy（no换序）。每侧到点buildSnapshot→strategy.decide→validate→按原accepted顺序dispatch。该侧快照在它自己提交之前构建，**不会看到自己本步刚接受/刚T0到达的令**；但可能看到此前本步已到达的到期令及先处理player的T0有效状态，如现行。每条命令delay0在其发送位置立即Arrival；delay>0只InTransit。
5. `updateUnits(dt)`：只读此刻最终有效状态；所有本tick早到/T0有效已落定，自主反应继续。
6. `updateProjectiles(dt)`。
7. 生效HP/战录采样（网页现行顺序）与原`checkBattleEnd()`；若终局，立即把所有仍未处理腿标TerminalDiscarded并冻结，不再执行。
8. 本tick结束；下tick重复。浏览器渲染插值只读表现时间，不得把pending视觉做成已生效或调sim tick。

实现必须在**网页inTick/无头**同一固定步调用相同“drain due→…→dispatch”的纯规则阶段。不能依赖`setTimeout`/`requestAnimationFrame`次数/Tween回调写入。

### 4.3 同tick边界的六个判定

1. **0tick能否发令当tick生效？** 能。验证并接受、完成发令时冻结后，在该指令的处理位置立即Arrival；若`issuedTick=当前`，有效写仍早于本tick`updateUnits`。若在Agent快照时发令，自己的快照是之前构建所以不会看到自己刚写；敌方若稍后建快照可能看到有效变化，与D2.2立即d≤15相同。人工事件在两tick之间T0即时写（不增tick）；下个updateUnits见；T>0到未来对应due。不得把T0排到下tick。
2. **既有旧到达与新令发出同tick？** 步骤2旧到期先于步骤4新令接受：旧腿如当时无更新有效版可生效；新令之后只Accepted/InTransit，不能抹掉旧已生效或已接受旧在途。若新令T0立即生效，它可在同tick覆盖旧行动（版本更大）；`updateUnits`只看到最终新状态。步骤2到期的旧腿若已见前tick更大版→当时直接stale。
3. **新令已经生效，随后同tick/以后又有较旧到期？** 同tick到期按版本升序：较新版本会排在较旧后，故较旧最多先短暂写、在`updateUnits`前被大版覆盖；最终大版。前tick已生效大版时，本tick较旧Arrival一开始即stale、不写。任何旧腿都不能成为本tick最终有效来覆盖已生效大版。
4. **Agent快照能否看到本tick已到达？** 能见步骤2在快照前完成的到期有效字段（双方）；也能见先处理者同tickT0已生效（D2.2已有顺序效应）；看不见尚未到期的pending（首轮不暴露）或自己本次刚提交的命令。不会因“有pending”改变旧`currentOrder`；快照中始终是有效状态。
5. **双方决策顺序否产生额外信息/行动优势？** 保留现行`player`先`enemy`，所以player T0/CPU先改有效状态可能进enemy快照，而player自己的快照未含enemy同tickT0；这是D2.2已有的非对称，不为T1新造。T1正延迟玩家令在enemy snapshot时尚未生效，不被直接读取；enemy同tickT0也比player晚，所以没有新增“看到对方未来计划”的通道。若以后改成双方同时快照会破坏零延迟对照，须另立设计/证据，不在本阶段偷偷修。
6. **同tick同单位多令：** V1/V2先按原validation accepted/priority序(delay无关)排；每令按各自recipient的d得due。同due的若干腿按issueVersion升序执行，高版最后；不同due则允许较旧先到合法生效、较新后来覆盖；较新先到则较旧到日stale。相同priority不改变原文顺序；`target.priority`不进入排序。同一批同单位两次写的最终结果取该tick有效序列的最大版本成功包；若其失败，只保留此前有效包。完整比较见ARBITRATION。

## 5. 暂停、倍速、渲染帧率、重演时间

- **暂停：** `setPaused`只改`game.paused`/overlay；animate在paused清accumulator不调用`updateBattle`，所以`game.tick`不增，due倒计时以tick停在原地；wall经过多久不改变ETA。暂停时人工快捷`handleCommand`仍拒绝（现行）；已接受队列不丢，复播从下一tick继续。不能以`performance.now`超时触发到达。
- **倍速：** animate同时增加`simulationAccumulator += dt*game.speed`，每步仍调用`updateBattle(1/30)`，每frame最多14步且超限清accum积压（web7910-7923）。所以倍速只使每墙钟秒更多固定步；到期、AI周期与projectile仍按相同tick序列。速度上限/丢accum是表现调度，不改变某场按tick的规则结果，但会改变每墙钟时间进度，不是网络延迟。
- **渲染帧率/插值：** `updateVisuals`接收表现dt；不写规则队列/有效槽。60/120Hz render可以0或多个sim steps；同一指令在tickT accepted，在tickT+due到期是固定，不按render frame。低FPS可一帧多sim steps，顺序仍逐tick；不得一帧一次性把多tickdue乱序。
- **重演：** 建议新记录按原tick+stage顺序调用同一编译器；seek/重跑必须复现相同固定步和tick-before-controller drain。不得按wall时间跳队列；旧记录不兼容规则不得重演。新记录测试需包含暂停/倍速仅改播放推进速率、不改tick轨迹的元测试（计划见VALIDATION_PLAN）。
- **终局：** 原`checkBattleEnd`（`game.js:4307`/web6913）与D2.2裁决保持，`checkBattleEnd`后才清队。已经到期的有效令同tick可正常影响移动/弹道/结果；尚未到期不等待、不施加。结果锁存后无迟到事件修改伤亡/HP/digest。终局清理不影响本场结果但须日志/重演一致。

## 6. 生命周期与观察关系小结

`Submitted → Accepted/Enqueued → InTransit → ArrivalCandidate → Effective → Overwritten` 是成功路；任一Arrival资格失败→Expired，版本落后→Stale，验证失败→Rejected，终局未处理→TerminalDiscarded。验证/casing/版本见[ARBITRATION_AND_TIMING.md](ARBITRATION_AND_TIMING.md)；字段payload与对象例外见[GROUP_SEMANTICS.md](GROUP_SEMANTICS.md)；观察/重演见[PROTOCOL_AND_REPLAY.md](PROTOCOL_AND_REPLAY.md)。**这些是未来设计与手工判定义务，不可声称已跑过真实引擎。**
