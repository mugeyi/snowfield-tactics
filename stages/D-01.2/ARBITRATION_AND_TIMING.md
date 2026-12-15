# R3：军令仲裁、版本围栏与乱序处理

> 推荐是**B的防迟到旧令改良：按固定ETA到期，以统一发令版本的已生效高水位作陈旧围栏**；并非按ETA把全部命令无差别执行，也不是C发令时取消。以下纸面规则未实现。版本/周期等现有行号见[COMMAND_PATH_MATRIX.md](COMMAND_PATH_MATRIX.md)。

## 1. 三种机制的完整比较

假设同一单位u连续发令：A=旧发v1，发令t1，距离远ETA晚；B=新发v2，发令t2>t1，因距离近ETA早。D2.2即时规则是B先于A的v2覆盖v1。

|机制|规则|此交叉例子|优点|关键缺陷/结论|
|---|---|---|---|---|
|**A 严格按发令顺序排队**|u不执行B直到A先到/先处理，之后B；或把后续全延后到FIFO前驱|A虽晚也不能让B先；B必须排在A后→实际生效时间被旧远令拖晚|保持每单位总序，易讲“先发先至”|**不推荐。**与T1逐单位ETA相反（近的B被迫等远A，距离模型被破坏）；若只是“到达后仍可按FIFO覆盖”，A晚到会覆盖已生效B，违反首版原则3；若靠额外取消/栅栏仍回到C/改造语义。 |
|**B 按预计到达时间执行，过时丢弃**|各腿按due；到期时若已有更新有效则丢旧，否则可生效|B due早先有效v2；A due晚到见epoch v2→stale丢。若A due先于B，A可先有效直到B到；这正是旧令在途不即时取消|响应近者快；新效安全；无排队头阻塞；确定性可实现|单独“按时到就执行”不够：必须明确陈旧判据用统一版本而非到达序、formation/quick也纳入、同tick排序、校验失败不取消。**采用并补全这些为推荐。**|
|**C 新令直接取代未到达旧令**|B接受即删除u所有旧pending，再等B到|B发令t2即取消A在途，即使A本可在B前到也不执行|队列易小、无旧尾|**拒绝为默认。**违反“新令发出不能立即取消在途旧令”，让发令瞬间产生取消战斗状态效果，使远距旧令被未到新令提前撤销；可能被高频重发/改令刷用，且给延迟加入免费undo。若产品明确要取消，应作为独立的新命令按同T1，而不是普通覆盖默认。 |

**推荐默认B’：** 到达序列`(dueTick asc, issueVersion asc, legOrdinal asc)`；对每条腿：

1. 到达资格检查（存活、动作对象/弹药例外）失败→Expired，不写不提升围栏；失败的新腿不能压掉旧合法腿。
2. `version < unit.lastEffectiveInstructionVersion`→Stale，不写任何字段。等于只可能是同一腿重复处理→幂等忽略；实际发行版本单调整体唯一，一版本可给同指令多个recipient，但每个recipient只有一腿同版。
3. 否则Atomic Apply该版本payload（可能只改formation/quick/action的一个包），设epoch=version；若已有较旧effective记录，把它标Overwritten。较新已生效后再到旧→上条Stale。
4. 较早、较小版本先到且尚无更大生效→允许Apply；不因“世界上存在一张更大版本pending票”提前饿死它。下一更大有效包到达时才替换。

此规则同时满足：旧令在途期间继续、发令不即时取消、新效不被迟到旧覆盖、逐单位ETA优先；不是全命令FIFO也不是取消队列。

## 2. 统一版本：为什么阵型/行动/快捷必须同域

D2.2现行：`executeUnitCommandFor`/`issueOrder`分配`order.version=++nextOrderVersion`，但`setFormation/executeUnitFormation`不设unit版本（只直接写formation/home/target/offset）；`quick`/timer直接写也无版本。`orderFor`把global+individual+manual合成，manualControl是无条件优先路径（621–626,1703–1707）。若T1只给行动排队：

- v6较早的formation包到得晚，可覆盖v8新move已生效后的formation/home；或v7的旧quick清除把v8新quick删掉；这是迟到旧指令改新效。
- 若只让formation用另一个计数器，没有跨域“更晚”的定义；无法判定行动晚到相对于阵型谁新。
- 若保持manual无条件优先，玩家旧manual个体令会压过较新的Agent/组行动，破坏按发行时间的规则，也让接管/解除旁路。

**推荐：** 所有会写普通单位状态的accepted指令共享一个发行序号域：`issueVersion`按验证后处理顺序单调递增（同指令多腿共享）。包括行动、V1/V2 formation、快捷组合包及人工细操；主帅即时域和纯squad元数据不参与该单位围栏。每unit记`lastEffectiveInstructionVersion`，只有成功effective包更新；它是内部账本，不自动作为旧协议字段。旧`currentOrder.version/orderVersion`继续表示当前行动槽版本，可能低于epoch（因为较新包只改formation/quick）；因此**用currentOrder.version判旧是不够的**。旧`resolveUnitOrder`的manualControl优先分支在T1域必须废弃：manualControl仅权限/来源标识，不再给旧manual订单优先级。这是明确的高影响语义更改，不能悄悄兼容两种。

**共享版本的取舍：** 一个较新有效move即使不写quick，也会使更早还未到的formation/quick旧包stale（整个旧包丢弃）；它不会自动恢复旧quick或撤销未被新payload覆盖的旧formation字段。这样避免混合“新move+旧阵型”的后到写入。若想保留不同域并存，可用字段级版本，但会产生部分旧包写入、界面/测试复杂；不建议首版。零延迟下全部按原顺序立即处理，最终状态与D2.2预期相同；需D-01.3证明，不能先宣称精确等价。

## 3. 同单位、同tick、混合priority、多写

|情形|推荐判定（纸面）|
|---|---|
|**同单位连续命令**|旧先due且未有大版生效→旧可暂有效；新due后到版本大→覆盖。新先due有效→旧晚到stale。旧已生效后被新覆盖→旧效果只保留未写字段（非事务回滚）。|
|**同tick多条，priority混合**|V1 accepted按2596 sort、V2全合法后2887稳定sort；都是升序priority，高数值排后。T1只在之后分配v递增、到期。不得按距离/ETA重排priority；否则V2“原priority执行语义”被破坏。同priority保持原提交顺序（stable）。|
|**同tick同due多腿**|按issueVersion升序逐个Apply；新版本因排序较后，最后有效；较旧可能瞬时Apply被记录Overwrite，但`updateUnits`只在全部本tick到期处理之后读，不会执行中间状态。若较旧达到时已有前tick大版→直接stale，不写。|
|**组/个体/手动冲突**|没有“集体永远高于个体”或“manual永远赢”的固定优先级。每腿版本=发令时指令的序号；较新发令仅在其ETAs到达并有效时能压旧；已生效的旧在等待时仍运行。同组多recipient独立受各自版本；后来只针对一人的manual命令到达后只更该人epoch，同组其他人仍旧有效。切控不产生取消版本；接管的manual命令才是新版。|
|**阵型vs行动**|共用一个`issueVersion`和`lastEffectiveInstructionVersion`（§2）。同一命令包内既改阵型又写行动原子；跨指令较新有效者整包先行，旧包不补写到已大版单位。保留未覆盖字段，不回滚成快照。|
|**V1逐条拒绝/V2整批拒绝**|失败命令不分配issueVersion、不产生腿、不取消旧pending/effective、不提升epoch。V2任一条非法整批零写；V1 rejected条目跳过、accepted其余照原序发行。|
|**同一批同单位多次写入**|同批各accepted command各有版本（同指令多recipient共享但同unit同command只一腿）。同due按版本升序→最后高版；不同due按到时候选规则。若同一快捷意图内某unit同时被多个子写入，必须在**编译时合并成一个原子单位补丁/一个intent版本**，不允许内部原多次mutator各给版本/逐个即时。|
|**重复军令/幂等**|相同文本新提交仍是新指令、新版本、正常延迟，不因“内容同”豁免（D2.2立即也照写）。完全相同旧腿重复入队不产生重复apply：`deliveryId`唯一，已resolved拒绝重放；重演从原始记录重建只生成一份。若产品想内容去重，是未来优化/独立规则，不在本设计。|
|**T0与正延迟混合**|T0立即在同dispatch位置Apply；正延迟入桶。同批priority2条v2>v1，若v1 T0先Apply、v2 T>0后到，则v1先暂有效；不可因v2已在途丢弃v1。若v2 T0也在本批，v2后立即覆盖。|

## 4. 取消、高频、刷新与队列极端输入

### 4.1 能做的和不能做的

- 草稿取消（未提交目标选择）是UI-only，即时无效果；已接受没有免费取消/撤回。若要停/改令，发较新普通命令付同T1；它到达生效前旧令照常。解除manual/切控不清订单。重复按同一快捷键是多个新组合指令，不绕T1、不提高priority、不取消旧在途。
- 人工可逐帧点按高频：每次合法新命令都会获得更大版本和各自ETA。后发近距离命令可能早到并最终使远旧令stale；后发远令只能排队，旧近令可先执行。这种“用较近命令追改”是规则结果，不是额外特权；但它可能放大本来已有的人机输入频率差，见EXPERIENCE。
- CPU `updateAI`原dedupe看`game.orders[group]`；T1应改成对**自己的最后已接受意图（含pending）**比较，否则队列未到时重复规划同一目标会刷队列。Agent自身没有引擎内dedupe，按策略发送；T1正常周期下它上次批最晚32tick已effective，不会在下一36tick决策仍pending（控制切换残留例外要公开）。CPU只多记自己的已发，不是读取敌方pending。
- 队列满时不默默丢最旧（那是变相C）、不默默丢最新让输入消失、不改priority。推荐：在**发行前**按整条指令/整批需要的腿数做确定性资源预留；超出明确上限则不接受/不入队，给`delivery_capacity`反馈，零部分写入，V2整批原子，V1逐条。已经接受过的不可被后令借容量排挤。容量属运行资源限额，不是新战术priority；具体常量/错误码由工程实现评审确定，见DECISIONS。

### 4.2 队列规模边界

T1提供天然时间窗：任一腿活跃最多32ticks；非负due且每tick固定推进，过期/失效/终局都移出活跃队列。但一个tick合法输入可很大：V2 batch up to40 commands（`game.js:2845`），unitIds≤500标签/capabilities（2476等）且同批可重叠同一单位；40×500=20,000腿/批/侧上界，正常一个36tick周期最多一个Agent批，所以活跃有有限上界，但不是“很小”。CPU通常为有限群组计划；人工按点击次数，六快捷可编译触及多人各一腿；切控残留、历史已accepted人工命令可与后控制者重叠。实现须：

1. 共享每条命令的不可变payload模板，逐腿只存unitId/due/版本/状态/个人补丁；不能每条腿深拷贝完整历史对象。
2. 每侧/全场有可审计的活跃腿容量上限（建议工程初值可按最坏19×500+余量评估，例如65,536/侧；不是本阶段确定的游戏规则）。计数包括在途未resolved；到期成功/过期/stale后释放；终局全释放。
3. 容量不足的入队请求明确拒绝，无部分调度；V2验证仍先按原顺序/原子结果决定accepted集合，容量检查在调度登记，若拒整批须明确报告“验证通过但未登记录”避免混淆；更干净是容量预检与准入作为同一原子边界。不能让V2部分腿进入而其余丢弃破坏原子。D-01.3验证计划要压测，而不在本阶段运行。
4. 禁用无界`setTimeout`/每腿独立定时器或递归回调；用一个按tick分桶/最小堆与稳定tie-break，队列耗尽不得影响tick时钟。
5. 高频人工、重发、循环脚本在资源不足时必须可预测；不因其来源给优先或赠送更早ETA。若产品要限制UI点击速率，是额外交互决定，不在默认T1偷偷实现。

## 5. 陈旧围栏伪码（设计逻辑，不是可执行实现）

```
onArrival(leg, world):
  if terminal or recipient missing/dead/side changed: Expired(recipient)
  if actionNeedsObjectTarget and !validAliveTarget(leg): Expired(target)
  if actionWasAmmoFiltered and ammo(recipient)<=0: Expired(ammo)
  if leg.version < recipient.lastEffectiveInstructionVersion: Stale
  if leg.version == recipient.lastEffectiveInstructionVersion: AlreadyResolved (idempotent)
  applyPayloadAtomically(recipient, leg.payload)
  recipient.lastEffectiveInstructionVersion = leg.version
```

- `actionNeedsObjectTarget`只用于focus/pursue/protect等对象动作，不用于move/region/flank/charge/follow；不要一刀切。
- `actionWasAmmoFiltered`只记录本次接受确实沿经ammo筛选的路径，不把V1 group旧语义改变。
- 若payload由较新action+旧role混合？推荐打包时同一指令原子，旧版本整包被Stale，不允许半写。
- 成功包可只改quick/formation，epoch仍更新；`currentOrder.version`不自动更新成该版本。未来评测器校验时两者均查，不可混。

## 6. 拒绝/风险决定摘录

**采用B’不是宣称B字面“过时丢弃=看时间”。** 判陈旧只根据已生效版本与到达结果，due先后只是处理顺序；较旧先到仍合法（首版原则3）。不采用A、不采用默认C、不采用按priority或人工源特殊优先。需负责人确认“共享版本整包围栏”和“解除接管不回滚”的产品影响，见[DECISIONS_REQUIRED.md](DECISIONS_REQUIRED.md)。未实际测试任何伪码。
