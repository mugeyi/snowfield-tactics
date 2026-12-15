# R4：群体阵型、目标位置与失效语义

> 推荐**方案A：发令时冻结实际收件人、阵型布局、目标阵位和payload；每人按自己的T1到达逐单位原子生效**。到达时只做明确资格再验（死亡/对象目标/弹药）与版本陈旧判定；不重新算阵位、不把整组强制同tick。以下为未来规则，不是现有实现。18动作资格表在[COMMAND_PATH_MATRIX.md](COMMAND_PATH_MATRIX.md)§4，此处解释取舍。

## 1. 三方案比较

|准则|A 发令时冻结阵位（**推荐**）|B 到达时按实际存活重算|C 群体统一到达/按小队同步|
|---|---|---|---|
|阵型完整性|各活收件人拿发令时同一布局的各自槽；死亡留物理空位/洞，但坐标一致可预测，活者不互相踩到重算重叠|不同due的先后收件人分别以各自到时存活集合重新算，可能一个按3人阵、另一个按4人阵，同一原阵型出现重叠/错位；必须额外协调才完整|整组同tick到，最易保持初始布局；但速度=谁等谁?|
|战术价值|保留“我当时计划的阵线/侧翼/后撤点”；晚到可能过时，尤其大军移动后；但这是通信延迟本意，不能偷用未来信息|可补死人空隙、适应新center；但用到达时位置/存活会产生发令者未预见的新占位，动态中心可能把晚到者拉回旧区或追移动群；甚至“死得越多槽位越变”，可被利用|群体保持同步，但违反“逐单位距离影响收到时间”：同一队近的等远的到最大ETA，抹平远处差异/延长近者；混合组更不公平。|
|确定性/可测试|最高：发令状态→不可变payload；到达只资格/版本，同输入同结果。可逐腿手算/重演|高但依赖到期时刻存活/位置快照/遍历顺序；每批需重算历史质心，解释复杂，bug面大|高，但需定义同步窗口/锚centroid/部分死亡取消整组等，边界多。|
|操作体验/可读性|能告诉玩家“这份令已经发出、针对当时这些人和位置”；个人部分到达可解释，失效只影响该人|玩家看到无指令、阵型忽然按剩下的人“智能重排”，不知道自己哪里会去；旧令迟到后变化不可预期|“全组一起到”直观；但等待长、部分人没到不能行动，地图上长时间接受/生效混杂。|
|实现复杂度|中：需要在发令时快照每单位payload/个人坐标，替换即时mutator并阻止提前写；但路径明确|高：需保存历史布局、在每tick按存活集合重建并重锚其他未到/已到单位；多人部分到达还会触碰已生效者，风险大|很高：新增squad事务/同步组/取消整组/成员变化/混合command多组，破坏per-recipient公式，可能需新协议。|
|与首版候选/证据|最一致；“倾向发令时确定”落地为规范|可在未来另案研究，其行为是新政策不是本T1默认|适合未来独立“group messaging”机制，不作为T1默认。|

**拒绝B理由：** 它把延迟从信息/指挥问题变成按未来伤亡重排的新战术，且对同批不同due不保持一张阵图；需要大量未授权的新规则。**拒绝C理由：** 它改变ETAs（全组取最大/固定窗口）且不完全按逐单位d，增加同步事务而D-01.1已经显示批内时差/部分到达需先验证，不宜混入首版。A的明显代价（留空/旧位置）必须如实披露，不保证比B“更聪明”，只是确定且忠于发令意图。

## 2. 发令时冻结什么（按来源）

|字段/组|V1 group `order` / `formation`|V2 `unit_order`/`squad_order`/`unit_formation`|人工细操/阵型|六快捷组合|
|---|---|---|---|---|
|收件人|当时liveUnits且type非commander、groupContains的成员名单；`formation`同|`unit_order`经验证/实际筛选名单；squad_order验证时已resolve的unitIds；unit_formation原unitIds有效名单|当前选择中当时合法普通单位（包括现筛选）|每个被触及单位；qGuard旧guard被清者也收clear；不是所有side全员|
|布局几何|`formationHomesAtCenter(targets,center=target或当时center, formation, sideDir)`的结果；`regroup`目标/当时主帅pos、`move`重錨line；direction=target−当时center归一|`executeUnitCommandFor`发令时center、orderFormation、direction；`unit_formation`当时质心与side朝向、指定formation|同executeUnitCommandFor，发令时selectionFormation/unit.formation选择|每个q helper的axes.own/enemy/f/r，qAssignLine/qLaterals返回的坐标、offset、fx/fz/rx/rz、anchorType、wp1/wp2、screen点、px/pz等冻结；只冻结初始包，不冻结之后每tick由quickBehavior产生的中间航点/phase推进|
|每单位state|formation/home/formationTarget/formationOffset；group move/regroup重锚；order direction|按动作：home/target/offset（重锚动作）、formation等；order fields/target snapshot/formation/direction/locked/source/agentId|同V2|quick对象初始字段；若布局helper写则四元组；action/hold/protect/charge/volley等；timer仅参考上限/相对补丁|
|时变目标|`follow`/`protect`等非区域靶不冻结几何；`attackMove/defendArea/volley/prioritize`冻结区域坐标/半径/优先级，不冻结之后选中的具体敌target|同左；focus/pursue/protect冻结unitId+发令坐标快照供审计，行为以id和到时资格；charge/flank区域按动作|同V2|quick的targetMode/focusId初始冻结；之后`qPickTarget`每tick动态重新选；focusId用于初始/评分，不是把“之后每发箭的target”冻结。|
|source/identity|source/agentId、version、issuedTick、payload hash|同左，另clientOrderId/batchId/decisionNumber审计|source=player/manual、输入时intent key/pointer坐标/selectionFormation快照|intentId、key、side、版本、逐人腿；复演用编译payload或等价确定性输入，不只key。|

**预算顺序：** 先冻结当时名单/坐标，再纯计算payload，不写任何live state；最后统一分配版本/投腿。若过程中验证失败按原规则拒绝全部/该条，不留下半写。

## 3. 到期动作矩阵（按问题类别归纳；逐动作用词以§4表为准）

### 3.1 死亡、对象、区域、动态跟随

- **普通单位收件人死亡：** 该腿到期前即可标Expired，不写其formation/quick/任何字段；同令其他仍活者各自到达，不整组取消、不补位。所有类型一致；死亡是engine自主即时的，和传令无关。
- **`focus`/`pursue`的指定敌死/失效；`protect`的指定友军死/失效：** 只该腿Expired(target)，不转火/转保护另一个、不回退成旧令的新目标。旧有效命令本来就可继续，不要额外把它重开。死后不能复活；终局先清理。`volley/fireAtWill/ceasefire`等的区域/远程状态不因“初始选的focus”死而失效；shooters按自己的有效quick targetMode/priority规则动态选目标，可能选空/无目标就按现行行为停，不凭空免费追新对象。
- **区域/方向命令：** `move/advance/attackMove/retreat/regroup/defendArea/flank/prioritize/charge/volley/holdPosition/stopPursuit/fireAtWill/ceasefire`目标不是“必须活的对象”，不因某个敌兵/原选集目标死亡失效；冻结点/半径/方向或动态自主目标规则继续。`prioritize`的priority字符串冻结，候选由每tick现有`selectPriorityTarget`（`game.js:4151-4158`）动态求，不重新解释priority字面。
- **`follow`/`protect`动态跟随：** 到期只激活动作与资格；行为每tick读被跟/被保护者当前pos（`behaviorFor:3782-3789,3818-3826`），加单位当时formationOffset，不把发令时锚点冻结为静止点。`protect`本身不改offset；人工qGuard则另有同版offset补丁冻结。被保护者/主帅若在途期间移动，到时跟随其新位置是预期；被保护者已死则protect Expired，不自动跟主帅。普通`follow`不要求主师坐标冻结；主帅死亡终局。
- **`holdPosition`/`stopPursuit`原地停止：** 与多数布局相反，**到达时**读该unit当时`pos`，写`home=formationTarget=pos, offset={0,0}`；不把发令时的pos冻结回去（否则已前行者会回头，违背“收到停止时停在哪里”）。该语义参照现mutator347?具体行 web6047-6052, headless3540附近，只把执行时点从发令移到到期。`stopPursuit`之后行为仍读formationTarget；同样锚当前。若同一unit多个stop按版本/到期，后到新版本再以那时pos锚；旧到达已被新epoch→stale不重新锚。
- **`regroup`：** 有合法目标点就冻结点，不是“之后永远跟主帅”。V1 group `issueOrder regroup`无target时按现规则当时主帅pos生成center；冻结该点、布局offset；不因主帅之后移动漂移。V2 unit_order regroup合法位置也冻结。`follow`才是持续随主帅/对象动态。

### 3.2 弹药耗尽、目标计时、目标失效的特判

- V2`unit_order/squad_order`应用路径的`executeUnitCommandFor`在**接受发令时**对`volley/fireAtWill/ceasefire`筛`(archer|horsearcher)&&ammo>0`，无→`NO_RANGED_UNITS`（`game.js:3470-3473`；web6017-6020附近同段）。该筛选结果入腿；到达时仍要远程兵且`ammo>0`（从最后箭矢扣箭到0可发生）。不再满足→Expired(ammo)，不得把volley/quick volley/timer patch写入一个无弹者；旧有效命令保持/其自主普通近战按旧规则。
- `fireAtWill`/`ceasefire`同样应在到期再验ammo，因为原接受筛选如此。但V1 group `order`不经该ammo filter（issueOrder仅验组/动作名，`game.js:1736-1743`；web4104-4106）；`charge/focus`等近战不因ammo=0失效；弓兵ammo=0自主近战仍照旧。不要统一所有远程兵种动作都取消。
- `quick qVolley`发令先筛shooters ammo>0；到期同样再验，失败丢该人的quick/timer/action整补丁。`qBrace/qAdvance/qFlank/qRegroup`可能给弓兵volley或缺弹者角色：只有原选择已过其规则者；不到达额外扩大筛选，具体按现quick条件保持。
- 箭矢已在飞/`pendingAttack`/`attackTimer/targetTimer`自由推进不因pending新令停止；到期只写新的有效quick/timer patch。若旧timer自然到0可能已射一箭（当前有效旧令允许）；这就是实际延迟的一部分，不可回滚/补射。

### 3.3 阵型/成员变化/多次调整/部分重叠

- `squad_update`把U移出squad、`squad_delete`删squad、新增W：已接受squad_order的腿仍是发令时名单{U,V}，仍给U,V；W永远不收。成员元数据即时，若U已被人工切控/接管，旧accepted腿仍按“不即时取消旧在途”继续（若未stale）；manual锁只阻挡之后新Agent发令不是取消已accepted。
- `formation`连续发：v1 A先发远due，v2 B后发近due→B先有效，v1到期epoch大→stale A永不写。v1近先到→A写、v2后到→B覆盖。两次分别按各自名单/布局/版本，不拿B的阵型重算A。
- 多个命令部分重叠：旧G1={U,V}晚due，新G2={V,W}早due。G2先到：V,W有效epochv2。G1到：U尚无大版→U按G1有效；V已有v2>v1→V整腿stale；W不在G1不收。各人独立，无“同组一起取消”。相反G1先到U,Veffectivev1，G2后到V,W：V被v2覆盖、W新v1? G2版本v2；W只收G2、U仍G1。未覆盖字段保留各自。
- 新move到得早，旧formation到得晚：共享epoch使旧formation整包stale，即使movepayload未写formation（不回滚/不补旧）；若先formation有效，move后到仅写行动/重锚字段，已生效formation等按现行未覆盖保持。需未来零延迟/矩阵验证。
- 主师移动到新位置：已接受布局/目标点不重算（A）；后续**新发令**的d和layout用新主师位置/当时单位。跟随/保护是动态对象例外；防御区域/集结rally不因主师移动而变。
- 多次快捷调整：新q包版本更高，替换quick整对象中其写入字段与行动；qGuard新chosen清除旧guard角色作为补丁在到期时作用于“当时旧guard且不在新chosen”名单；名单发令时冻结，期间新成为guard的其它指令若版本更晚/更早按围栏决定，不能即时清。

## 4. 推荐的最小可实施规范清单

1. 群组每条收件人独立due、独立资格、独立原子payload；没有组级锁/等待，也不整组回滚；部分有效是正常状态，反馈须展示。
2. 发令时一次算完/冻结，不读到达时的新centroid、新人选、存活数量再分槽。只允许下文明确例外：`holdPosition/stopPursuit`当前pos锚定；`follow/protect`/已生效quickBehavior/自主索敌动态；对象目标/弹药资格无效即只删该腿。
3. 无“目标死了统一回退到最近/旧global槽”的隐含行为；旧有效状态自然保留不是回退。若产品要自动回退/转火，是新规则，另审。
4. 全部payload字段确定、可序列化、可按version原子apply；不存DOM、闭包、随机数或实时elapsed绝对值（持续时长用剩余）。自主更新/战斗公式继续原有唯一实现。
5. 与[ARBITRATION_AND_TIMING.md](ARBITRATION_AND_TIMING.md)的共享epoch、B’仲裁、T0/同tick规则配套，不能分开只实现一部分。

**风险不隐瞒：** A冻结阵位在延迟超过1.2s(T2/T3)、长距离约1.05s内单位已大幅位移或死亡时可能明显过时；这是T1真实要验证的战术效果之一，不是设计bug可以靠重算悄悄抹去。首轮不引入B/C的“智能补位/同步强化”以免改变研究变量。
