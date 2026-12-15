# D-01.1 军令路径与主帅机制源码审阅

审阅对象：正式 `main@8d404b94…` 中的 `agent-kit/sim/game.js`（D2.2 发布源码）、`agent-kit/sim/evaluator.mjs`、`docs/index.html` 内联同源实现及策略文件。以下行号指 `agent-kit/sim/game.js`，除截图专用说明另指 `docs/index.html`。本轮未修改这些文件；诊断观测的插入/替换只有 `instrumentation/d01-hooks.js` 与 `instrumentation/d01-instrumentation.patch`。

## 1. 一条命令的时标与流程

```text
每 tick（evaluator 调 api.stepSimulationTick(dt)）
  1. updateBattle(dt) [4325]
       game.elapsed += dt; game.tick++
       updateAI(dt)          # 仅 CPU 方；约每2.2s，planCpuTactics→formation/issueOrder；设置 commander.aiTarget
       updateAgents(dt)      # 仅 agent 方；timer≥1.2s→runAgentDecision
         buildAgentSnapshot(side) → strategy.decide(snapshot,{memory,...})
         finishAgentDecision → V1/V2 校验 accepted/rejected
         accepted.forEach → applyAgentCommand
       updateUnits(dt)       # active 列表 + 空间 hash；每个单位 orderFor 得有效命令 → behaviorFor/updateCommander → movement → collision
       updateProjectiles(dt) # 在途箭矢伤害
       checkBattleEnd()      # 检查主帅/普通军全灭，更新 HP裁决/终局
  2. evaluator 的 onTick 在此之后才调用；游戏状态已经移动/结算/可能终局
```

因此 `onTick` 的 `(x,z)` 是完整 tick 后的位置，不是发令瞬间；同一 tick 若多条 accepted 命令覆盖同单位，`onTick` 只见最终状态。本轮精确观测因此在 `applyAgentCommand` 调用前后取快照，并在 `updateUnits` 开始而不是 `onTick` 计算最终有效命令。

## 2. Agent 触发、V1/V2 校验与接受

- `AGENT_DECISION_INTERVAL=1.2`，`freshAgentRuntime` 的 timer 初值1.2（2251–2282）。`updateAgents` [3037] 每 tick `timer+=dt`；`timer<1.2` 返回；达到则 timer=0，调用 `runAgentDecision`。初值使首个决策在 tick1；之后间隔36 tick（1.2s）。agent可见 snapshot 在本次 decide 开头构建；决策同步完成，不写回 snapshots/visible info。异步 Promise 在 evaluator 中有独立 `unsupported_async` 终止处理（本轮三策略均同步V2，无此情况）。
- `runAgentDecision` [2997] 调 `strategy.decide(snapshot,{...})`，V2 正常进入 `finishAgentDecision` [2955]。其中先给每条命令补 `side` 和缺失的 `clientOrderId`；空commands直接return。`protocolVersion` 来自 strategy meta；全部三份正式策略为V2。
- **V1** `validateAgentBatchV1` [2531]：检查batchId/battleId/1–40条上限/clientOrderId唯一/side/action/group/target字段。逐条接受或拒绝，`validation.rejected` 可非空而 `accepted` 仍非空；`accepted.sort(priority)` 升序（2596）。`finishAgentDecision` 对接受的命令全部apply，priority在排序后可能使同组后写者覆盖先写者。V1只接受 `formation` 与 group `order`；`group=commander`允许move/hold/follow/regroup，move需有限x/z。
- **V2**（无头[2835–2888]，网页内联为同源两处约[5004]/[5295]）：**①按原始提交顺序校验**；②用临时`workingSquads`副本处理squad_create/update/delete的批内链式关系；③任一非法命令→整批`{ok:false,accepted:[]}`原子拒绝；④全批合法后执行 **`accepted.sort(function(a,b){return a.priority-b.priority;});`**，即按**顶层`command.priority`**升序，JS稳定排序保证同priority保持原提交顺序（归一化base给未提供者priority=0）；⑤`finishAgentDecision`按排序后的accepted依次调用`applyAgentCommand`；⑥每次实际apply才产生`nextOrderVersion++`/orderVersion并执行即时home/formation/quick等状态变化；⑦`updateUnits`入口的`orderFor`按已有global/individual版本及manualControl规则解析最终有效命令；⑧未来若实施理论延迟，其到达顺序是另一定义的调度序，不能与上述任何顺序混同。
  V2验证范围仍包括1–40条、battleId/batchId/clientOrderId/type/action/group/unitIds/squad成员与目标、最多一条`commander_order`等。命令类型包括`order`、`formation`、`unit_order`、`unit_formation`、`squad_order`、`squad_create/update/delete`（以及`commander_order`）。`target.priority`仅是选靶字段，不是会改变此排序的`command.priority`。本轮18场7,728 raw全部没有显式设置顶层`priority`，因此全部归0、稳定排序为原提交序，apply顺序/orderVersion/所有观测结果不变；旧稿“V2不排序”是源码审阅错误，已改正。实际18诊断accepted为unit_order6,371+commander_order1,357，无formation/squad；0 rejected batch/command/error。
  因此必须始终区分：原始提交顺序、校验顺序、**实际应用顺序**、orderVersion产生顺序、未来理论到达顺序。前四者在本轮因全priority=0且无同单位同tick多令而相同；理论到达顺序尚未实现，一般不等同。
- **接受与 apply**：`finishAgentDecision` 对 `validation.accepted`（V1/V2都已按各自规则完成priority排序）逐条调用`applyAgentCommand`[2990–2993]；accepted是验证规整后的命令。`validation.rejected`不apply，只更新runtime拒绝计数/日志。`applyAgentCommand`[2890]不自行仲裁priority，顺序由validation输出决定。V1 priority升序、V2也priority升序且稳定；原始提交序仅在校验和同priority tie-break保留。实际apply顺序产生版本号，`orderVersion`由`nextOrderVersion++`的apply顺序决定，不等同校验顺序或未来到达顺序。

## 3. applyAgentCommand：不同命令写入什么

| 类型 | 调用与实际写状态 | version / 即时效果 | 本轮18场是否出现 |
|---|---|---|---:|
| `commander_order` 或 `order(group=commander)`（[2891]） | 若主帅已死不执行；`hold`先把`commander.home`设为当前pos；写`game.commanderOrders[side]={action,target,version,issuedAt,source:"agent",agentId}`并镜像`game.orders[side].commander` | `nextOrderVersion++`；`runtime.commanderOrders++`；不写`unitOrders`；不产生普通收件事件 | 1,357（全部move） |
| `formation`（[2912]） | `setFormation(side,group,formation,true)` | 立即改每个匹配存活普通单位的 formation/home/formationTarget/formationOffset；不增`nextOrderVersion`，无每单位orderVersion | 0 |
| `unit_order` / `squad_order`（[2916]） | `executeUnitCommandFor(side,unitIds,action,target,"agent",runtime.agentId)`；返回result被apply丢弃 | 新`nextOrderVersion`；写每个实际recipient在`unitOrders[side]`的Map条目；部分动作立即改home/target/offset；不改manualControl/quick | 6,371 |
| `unit_formation`（[2920]） | `executeUnitFormation(unitIds,formation)` | 立即改formation/home/target/offset，玩家单位还会设selectionFormation；无版本递增 | 0 |
| `squad_create/update/delete`（[2924]–[2942]） | 只改`runtime.squads`元数据/名字/成员/createdAt/updatedAt | 不改任何unitOrders/formation/nextOrderVersion；不算战斗传令 | 0 |
| `order`（非commander，[2943]） | `issueOrder(side,group,action,target,true)` | 只写`game.orders[side][group]`一个槽和`nextOrderVersion++`；若move且target有x，`reanchorGroupAt`重算同group存活普通单位home/target/offset；若regroup且target可有限坐标则重锚组；commander中心仅作 regroup fallback | 0 |

`tick/time` 取 `game.elapsed`（在该 tick 的 updateBattle 开始已+dt），commanderPosition 是apply前后相同、单位尚未本tick移动的位置。`orderVersion`仅对真正写入 version的顺序/单位/主帅命令记录；formation/unit_formation无orderVersion（保留null，不伪造）。实测 `applied=true` 6,371/6,371 unit orders、所有accepted无零收件；实际 recipients 全在首个`updateUnits`开始成为有效。

## 4. issueOrder / setFormation / executeUnit* 的细节

**`issueOrder(side,group,action,target,silent)` [1736]：** 验证group/action名；normalize target只留x,z,priority,type,radius,unitId。`version=++nextOrderVersion`；`setVersionedOrder`写 `game.orders[side][group]`（允许 `infantry,cavalry,spear,sword,archer,lancer,horsearcher,all`）。`action==="move"`且有有限target.x → `reanchorGroupAt(...,"line")`（当场重写组内每个存活普通单位 formation="line"、home、formationTarget、formationOffset）。`action==="regroup"` → target为有效有限坐标则用target；否则主帅中心，然后同样reanchor `"line"`。不写`unitOrders`，不检查或过滤出零单位是否actual。`reanchorGroupAt` [1714–1725]；`setFormation` [1758–1773]用 `assignFormationHomes` 的当前质心和side朝向，当场重写整组同formation/home/formationTarget/offset；无version。

**`executeUnitCommandFor(side,unitIds,action,target,source,agentId)` [3464]：**

1. 校验action/unitIds；按game.units查找并滤 `side=side && !dead && type!=="commander"`。初始无效/空返回`{ok:false,code:"INVALID"}`。
2. `volley/fireAtWill/ceasefire`再滤 `(archer|horsearcher)&&ammo>0`，无→`NO_RANGED_UNITS`。`protect`要求同侧存活 ally.unitId；`focus/pursue`要求敌方存活 unitId；`prioritize`拒绝nearest/无priority。这些都是实际收件人可能小于command.unitIds的路径；本轮accept全部通过并全员在apply时写入，不能据此说协议永远不会筛掉。
3. `version=++nextOrderVersion`；计算实际收件单位当前质心center、shallow clone target；
   - `orderFormation = source==="agent" ? (units[0].formation||"line") : (game.selectionFormation||units[0].formation||"line")`。
   - 若target有有限x/z且action∈{move,advance,attackMove,retreat,regroup,defendArea} → `reanchorUnitsAt(units,target,orderFormation)`。`reanchorUnitsAt` [3437–3445]立即写每个unit的home/formationTarget，并重算formationOffset基于新target(当前formation/朝向)。这是通知/延迟设计最容易被忽略的即时状态改写之一。
   - 若 `holdPosition` 或 `stopPursuit`：每个unit `home←pos`, `formationTarget←pos`, `formationOffset={0,0}`，全组立即锚在当前各自身位。
   - 有target.x则计算direction=(target-center)/len；生成order含unitIds,action,target,targetUnitId,version,issuedAt,formation,direction,source,agentId,locked=(source非agent/quick)；写入每个单位`unitOrders[side].set(unit.id,order)`。`agent`源不加入manualControl、不清quick；返回order/unitIds。

`behaviorFor` 后续用order.action/target/direction/formation等解释；`regroup/follow`以order.target或在无target时commander.pos为anchor，再加unit.formationOffset得到rally点。`defendArea/protect/focus/pursue/prioritize`各有独立target/area规则。`executeUnitFormation` [3446–3460]不接受source，直接按实际unitIds的当前质心与units[0].side方向重写formation/home/target/offset，若player设`selectionFormation`；无新order version。`setFormation`与`executeUnitFormation`在本次观测18场未从Agent路径出现，但源码路径必须留给后续延迟设计。

## 5. 有效命令的最终解析：global/individual 与手动优先

- 全局：`game.orders[side]` 按group槽存 `{action,target,version,issuedAt}`，包括 all/兵种群/infantry/cavalry；`issueOrder`每写新slot=++nextOrderVersion。`resolveEffectiveOrder(orders,unit)` [152–167]：依次取 `all, unit.group, unit.type` 的候选，只接受有action且version有限，取**最大version**，返回克隆并加`key,version`。所以不是按group优先级固定，而是每个unit从三个可能槽挑最新版本；高版本individual也可能胜过它。
- 个体：`game.unitOrders[side]` 是Map，`executeUnitCommandFor`每个实际recipient一个条目；所有recipient同版本order对象。`orderFor(unit)` [1703–1707]：`resolveUnitOrder(globalOrder,individualOrder,game.manualControl[side].has(unit.id))`。
- `resolveUnitOrder` [621–626]：manualControl且individual→individual（**无论global version是否更新**）；无individual→global；无global→individual；二者都有且非manual→`individual.version>global.version ? individual : global`。相等时取global。没有版本的可视为无candidate。
- 因而“有效命令”不是“最后一条被接受的命令”：要按单位身份、global槽版本、unitOrder版本和manualControl一起解析。V1多组写版本会相互覆盖候选；V2 unit orders逐单位写入，同一tick同一单位多条取最后最高version。**本轮事件**最终全部51,611单位接令事件在该tick变为有效（未发现同tick覆盖/误收）；这是V2策略实际模式，不是一般保证。
- **V1/V2都**在accepted后按顶层`command.priority`升序排序；V2整批合法后的`accepted.sort`[2887]为稳定排序，同priority保持原提交顺序。`target.priority`是选靶字段，两者不同。V2 atomic仅是对校验/临时squad状态而言，不表示后续依次apply的formation/home变更原子/可回滚。

## 6. 主帅移动、跟随、重整与亲卫

- `updateCommander(unit,dt)` [3701–3764]在主循环[4183]被调用。**玩家manual**：读取键盘W/A/S/D/箭头方向、Shift*1.45冲刺，`moveUnitByDirection`更新速度/位置/朝向（乘单位的speed）；没有自动跟随军令。**agent**：`var order=game.commanderOrders[side]`；无order动作默认`"follow"`；move取order.target；follow/regroup取存活普通单位质心 + `(player?+8:-8)`（本阵后方8m）作destination；hold使用`commander.home`。距目标>1.2时用速度系数 move=1、hold=.55、follow/regroup=.65；否则速度乘.9减速。`commanderOrders.action`是主帅的实际移动命令，**与普通单位orderFor是两套**（尽管apply会把commander槽镜像到global）。主帅仍参与`updateUnitCombat`近身迎敌，所以“移动命令”不等于不会攻击。
- **CPU/其他** `updateAI` [3657–3688]约每2.2s调 `planCpuTactics` [584–620]产生 group formation/order计划；若同formation或同existing action+targetJSON则跳过，否则`setFormation`/`issueOrder(...,true)`。CPU主帅把 `commander.aiTarget` 设为最近敌方兵种中心；`updateCommander`末尾对非agent且非manual路径按目标/potentialTarget追击/回home等（3744–3763）。诊断18场全部agent，无CPU执行样本。
- **亲卫**：`COMMANDER_GUARD={radius:14,share:0.5}` [46]；`commanderGuards` [47–53]返回同侧、非commander、存活、二维距离≤14的友军。伤害在`resolveAttack`内先经格挡/护甲/侧背，`result.damage`确定后，若defender是主帅且伤害>0且guards存在：`redirected=appliedDamage*0.5`，每个guard平均扣 `perGuard=redirected/guards.length`，hp<=0则`killUnit(guard,attacker)`；主帅只承受余下50%。没有减命中/护甲/击退；圈内只看距离与alive，不看formation/类型/命令。`guardRedirects`/`guardDamage`统计按发生次数与redirected原额累计。无guard时全额。主帅的guard圈随其实际位置每tick判定，不是布阵固定属性；因此主帅远置会使保护归零。
- **跟随/重整单位行为**：`behaviorFor` [3766+]对order.action:
   `regroup|follow`: anchor=order.target有限x?target: (commander.alive?commander.pos:unit.home)，rally=anchor+unit.formationOffset；`follow`离rally>3或`regroup`>2.4时朝rally移动。`move|retreat|holdPosition|stopPursuit`:若未特殊拒马且离formationTarget>1.2就朝formationTarget；`advance`先到formationTarget>1.5后按order.direction前进；`attackMove`近34m追target，否则到formationTarget；`defendArea`在area半径内且敌近<30追、否则到formationTarget；`protect`跟随target.unitId加formationOffset，target近敌时迎击；`focus/pursue`朝target。`order.formation`和`formationOffset`影响所有锚位结果，所以延迟执行不能只缓存action/target字符串而重算当前阵位。

## 7. 网页手动军令与六种快捷意图（同源内联，源码审阅）

网页 `docs/index.html` 包含与无头一致的`orderFor/issueOrder/setFormation/executeUnitCommandFor/...`（约4071起）和手动入口：

- **选中部队细操**：网页`issueSelectedUnitCommand(action,target)`（docs/index.html [6091]）要求manual或`playerIntervention`；`executeUnitCommand(game.selection,action,target)`→`executeUnitCommandFor("player",...,"player",null)`即source不是agent/quick→写`unitOrders`、加入`manualControl[player]`、`unit.quick=null`；因此手动锁定单位按`resolveUnitOrder`的manual分支优先于更新的global order。`applySelectedFormation`（[6078]）→`executeUnitFormation`立即重算整组；`startTargetCommand/resolveTargetCommand`通过raycast把屏幕点变地面target并调用同一入口。
- **六种快捷意图 `QUICK_INTENTS` [2109] / `handleCommand` [2110]：** 只能在manual且非paused使用；按键1–6调用`qBrace/qAdvance/qVolley/qFlank/qGuard/qRegroup`。它们不是单一order：每个函数先用`qSetRole`写单位`unit.quick`角色/额外参数（例如qGuard直接写`unit.formationOffset`并qSetRole多个单位、qRegroup逐单位写home/formationTarget/formationOffset和quick、qVolley直接改`attackTimer/targetTimer`、qBrace立即重排并issueOrder hold…），再调用`issueOrder`和/或`executeUnitCommandFor`和/或直接改阵位。
   1. **qBrace**枪阵拒马：重排矛/刀/弓阵位、写quick role、issueOrder spear/sword/archer hold；2. **qAdvance**刀盾压上：重排并写推进/跟进role、group/unit命令；3. **qVolley**弓兵齐射：选focus、写quick volley、重置attackTimer/targetTimer、issueOrder archer/horsearcher volley；4. **qFlank**骑兵包抄：按翼写quick角色/路径/命令；5. **qGuard**亲卫集结：选最近6+/最多10步兵，立即写formationOffset/quick protect并`executeUnitCommandFor(...,"protect",{commanderId},"quick")`；6. **qRegroup**后撤重整：立即写多个单位home/formationTarget/offset与quick retreat/screen计时，再`issueOrder(player,"all","regroup",center)`。
   这些quick状态/位置写发生在issueOrder之前，不都进入`game.orders`；任何延迟层若只延迟`order`对象，会留下已立即执行的quick/home/attackTimer副作用，产生“行动已变但计时还在路上”的分裂。`game.quickIntent`只作UI状态；`quickBehaviorFor`按`unit.quick`执行。
- 记录：网页`recordReplayEvent` [2877–2884]在`game.tick/elapsed`记录；`agentCommands`在`finishAgentDecision`验证后、apply前写（~5425），在重演中`applyReplayEvent`直接`applyAgentCommand`每个recorded command；`quickIntent`只记录key与pointerGround重跑`intent()`；`manualUnitCommand`记录selectionFormation,unitIds,action,target然后`executeUnitCommandFor(...,"player")`；`manualFormation`记录unitIds,formation→executeUnitFormation；`cpuCommands`记录applied commands；另有intervention/controllerChange事件。`startReplay` [3953]只允许identity完全匹配、未stripped记录；本质是按seed与已接受/手动事件列表在对应tick重演，不记录延迟队列。

## 8. 观测接口评估与落点

- 原`runMatch({onTick})`仅每tick完成后回调（evaluator loop `onTick({tick,game,api})`在`stepSimulationTick`之后）。它能采样位置/终局与官方`captureState`，也可从result.runtime得最终计数，但**不能**看到apply前瞬间主帅坐标/previousEffectiveOrder，也会丢同tick中间命令。故仅用onTick无法完成本轮“每条accepted命令”的精确定义。
- 非侵入性首选：官方onTick用于全部对照及diag的0.5s位置采样；不改变正式函数。精确定向不是通过post-hoc修改结果或伪造坐标，而是隔离副本的同位钩子：在accepted apply调用前后读取内存状态（pre-command commander/recipient位置、orderVersion、unitOrder写入、orderFor结果、formationStates），在updateUnits开始读final effective，并在`resolveAttack/killUnit`记录伤害/死亡。钩子只读；没有新增RNG调用或状态赋值（除自己的`game.__d01` telemetry对象和事件数组），所有实际apply/伤害/仿真仍由原函数完成。`resolveAttack`重命名+wrapper保留了原函数体原样调用；执行结果等价性由18场逐字段结果、one complete mirrored pair fixed states/orderState trajectory与18/18 normalized digest核实。
- **局限：** onTick精确到整tick后；position metrics0.5s采样不含采样间瞬时事件；伤害wrapper只记录`resolveAttack` path的commander attacks（不包含miss/whiff无HP变化），其他damage路径如charge伤害不适用于commander的攻击类型，未观察到主帅被charge；只记录实际HP下降，不估计未命中意图；event hooks覆盖agent accepted路径，不记录手动、CPU、快捷的完整运行样本（仅源码审阅）。如需研究这些，未来必须在独立隔离环境另行instrument，不能把本轮51,611单位事件外推为人类/CPU行为。

## 9. 对延迟实现的结构性风险（源码事实汇总）

1. `unitOrders` Map/global `orders` 是两层、按version动态解析，且手动individual无条件优先；延迟不能仅延迟apply中的`set`或只延迟`issueOrder`。同tick多条version、CLI priority sorting、group slot覆盖需要保留自己的queued sequence与取消语义。
2. 多个命令在accept时立即改home/formationTarget/formationOffset/formation/quick/attackTimer/targetTimer/selectionFormation/commander.home；只缓存`order`对象或只延迟version写会部分生效。源码证据/本轮命中计数在`command-summary.json.stateEffectsByAction`。
3. `order.direction`与`formation`是在发令时由当前centroid/units[0]派生并存入order；延迟执行时不能重新用到达时位置推导相同direction/anchor，需要决策是否快照/冻结（会进一步影响阵型、charge/advance轨迹）。`validate`的target.unitId可能之后死亡/移动，unit选择可能此时已死/弹药耗尽/被手动锁定；需定义过期命令重验/丢弃/取消。
4. 指挥官自身走`commanderOrders` + `updateCommander`，不受`unitOrders`路径；延迟若只做普通单位会让主公即时而士兵迟滞，反之亦然。主帅hold立即改home。
5. 所有现役三策略都是V2；它们在决定时读`currentOrder`与当前位置，若server端pending不可见，会反复重发（本数据重复率Muse较高、command每decision≈2.1）；若可见新增pending状态=改变Agent可见信息/协议，必须明确独立版本。
