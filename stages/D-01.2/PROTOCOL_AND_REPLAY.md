# R6：协议、观察、规则身份、战录与确定性重演

> 本节为**设计**，不修改任何协议/身份/记录格式。现行事实来自`agent-kit/PROTOCOL.md:96-114,120-149`、`game.js:2345-2479,2596,2887`、`docs/index.html:2588-2630,2810-2885,3812-4030,7905-7928`、`docs/assets/review-rules-compat.js:12-14,33-44`。

## 1. `currentOrder`保持什么准确含义

**推荐：** 旧`currentOrder`/`orderVersion/orderSource`在V1/V2中继续只表示**当前有效、单位正在执行的行动**，等于旧`orderFor`读取到的有效槽；不是“最后接受”、不是“最早到期”、不是“最新发行”。

- Accepted但未到→旧`currentOrder`仍原有效旧令；T0有效写后该tick随后构建的对方快照可见新有效令；自己此次快照不回头重建。
- 只有有效行动更新时`currentOrder.version`才随之变；较新的阵型/quick-only包成功可更新内部epoch但不改action槽，因此不能把`currentOrder.version`当全局最新版本；内部`lastEffectiveInstructionVersion`不加入旧协议字段（除非新版协议另审）。
- `manualControlLocked`仍表示**纯权限锁**（可即时变），不表示新人工令已生效，也不得再作为旧`orderFor`优先或压制有效`quick`/朝向/选靶的开关；期间旧有效令/旧accepted腿/旧quick可能仍继续，UI/说明必须避免把它解释为立即执行。v1/v2协议字段名/Boolean含义（是否手动锁定）保持可读，但引擎内部仲裁改成统一epoch后的行为是新规则的一部分。
- 不存在的字段不冒充：不把`currentOrder`改成pending对象；不改V1/V2 schema、不收`version`输入、不改priority/type/unitIds/target验证。旧`compactAgentOrder`白名单字段照旧。

## 2. 状态观察与公平公开范围

|对象|己方Agent V1/V2旧快照|敌方Agent/对方客户端|人类己方界面|观战/复盘|
|---|---|---|---|---|
|有效行动/formation等|现有`currentOrder/orderVersion/orderSource/manualControlLocked`等继续，已生效变化在下一快照出现|仍可看对手公开的战场/当前有效状态（全图无fog is existing full-battlefield）|原HUD有效状态+|同色状态可读|
|Accepted/InTransit/ETA/payload|**T1首轮默认不公开，快照schema不变。**|不公开；尤其不把pending塞进`game.orders`/`sides.orders`/快照|仅己方显示最小确认/在途反馈（EXPERIENCE）|**赛后**可公开双方；live中立观战若存在，默认不向可被选手看到界面暴露敌方pending，避免计划泄露|
|失效/过时原因|默认不新增Agent通知；己方人类反馈/日志|不公开|己方反馈；公开死讯/可见结果|赛后复盘可显示|

**为什么T1首轮不向Agent公开：** 现行每个Agent timer初始1.2并在到点同步决策，正常周期36ticks；T1最大`delayTicks=32`。所以一次正常自主批的最晚到期不超过`issue+32 < issue+36`下一决策，下一buildSnapshot时已全部到期(resolved)；无pending可读，策略也无需改代码。若公开pending必须改Agent协议/快照/可观察时间，是另一个机制变量，会改变策略信息与行为，D-01.1零改兼容不成立。CPU可内部读自己最后已接受意图做dedupe，不等于读取对手秘密；人工己方看自己队列是操作反馈。

**必须公开的例外局限：** (a) 玩家临时接管/切回Agent后，runtime timer可重置，下一Agent快照可能距接管不足32ticks，上一位控制者已接受的pending仍可能在外；新Agent看不到它们，只看到期间旧有效状态，等它们到期或自己的新令覆盖。这是跨控制者不确定，需负责人在产品上接受或更晚协议公开。(b) T2/T3最大>36tick会有自己在途跨决策；不能沿用“零改不公开”，必须新协议版本或延后调研。(c) 人工任意tick下单可以与Agent决策错开，但该批不是Agent自己发；新Agent仍只对当前有效发令。(d) 全图位置/有效行动既已公开，不新增敌方pending/ETA窥视；不能把完整视野误解为可看未来计划。

**若未来负责人要Agent可见pending：** 新`snowfield-agent`版本（建议v3或新capability；不在本设计定稿），只给己方字段如`ownPendingDeliveries[{deliveryId,source,version,issuedTick,dueTick,action,targetSnapshot,recipientIds,status}]`，绝不默认给敌方；旧V1/V2策略不接受新字段/不读，新策略可选用。需另外证明可见性不造成先手/机器速度差、快照体积、状态哈希、协议测试、性能；本阶段不实现。

## 3. 规则/引擎/评测器/网页身份

|轴|D2.2现行|T1原型必须|
|---|---|---|
|rules identity|`review-rules-compat.js:11-16`：id=`snowfield-tactics-headless`,version=`d2.2-m02`,engineVersion=`d2.2`,baselineTag=`stable-2026-12-15-d2.1`|**新version/engineVersion及新deliveryPolicy标识**；不能修改现有文件冒充，新规则独立提交/审批/身份名。结果记录明确`rulesIdentity`四字段完整。|
|engine source|`agent-kit/sim/game.js`与web inline同步D2.2，正式稳定tag冻结|未来D-01.3隔离原型分支/目录/规则；不得在D2.2运行时静默替换，不能覆盖stable tag或旧证据。|
|Agent protocol|`snowfield-agent` v1/v2 unchanged|首轮T1保持v1/v2 wire/schema/validator/accepted sort；zero策略修改。若公开pending另开新协议版本，不混本原型。|
|evaluator|`snowfield-tick-exact` v1.2.0/result schema `snowfield-eval-result/1`|行为/结果变，必须新evaluator版本及规则校验；若结果增加delivery字段则schema新版/兼容可选。现有评测停止/胜负逻辑不改。|
|web review|`snowfield-review/1.0`；`rulesIdentity`精确四字段分类`compatible/incompatible/unknown`|新T1战录用新review/replay schema与identity。旧D2.2/旧D2.1/new baseline各自只匹配自身；不跨规则重演。|

**不是“改个常数”**：源码两副本、evaluator规则校验、报告/结果digest、回放门禁、稳定标签全部要新版本；本阶段均未改不申请发布。

## 4. 旧战录与新战录

### 4.1 旧记录

- D2.2记录（`rulesIdentity version d2.2-m02`）与更早incompatible/unknown记录继续保留原文件、原结果、HP曲线、伤害账本、统计与导出；去重/删记录流程不改。
- 当前T1页面身份不同→旧D2.2记录`incompatible`不可确定性重演；不得重写身份/结果/时间线以“兼容”，不建自动多引擎加载以绕过。需要回放D2.2时用D2.2稳定标签/对应页面历史版本，这是另一个明确环境，不在本阶段实现。

### 4.2 新记录建议字段（名字可另定，语义必须）

现有记录`record.replay {version:1,seed,budget,rosters,formations,initialControllers,durationTicks,events,manualInputEvents}`及顶层规则身份、controllerChanges等见web2810-2838；旧事件`agentCommands/cpuCommands/quickIntent/manualUnitCommand/manualFormation/intervention/controllerChange`的`seq,tick,t,stage`见3839-3882,2877-2885。T1新schema建议：

- `rulesIdentity`新四字段 + `deliveryPolicy:{id:"T1", radius:15,slopePerSec:0.015,capSec:1.05,tickHz:30,rounding:"Math.round",issuedAtDistance:"issue-time commander-recipient xz"}`或等价不可变参数hash；不能只存名字让未来参数变动重演不确定。
- `replay.version`新版（例如2，具体工程决定），`engineDigest/rulesDigest`或稳定实现摘要；`tickRate:30`、seed/roster/formations/initialControllers保持。旧records.version1不在新版重演。
- `events`保留原输入顺序、`tick/stage/between|inTick`；每个accepted普通指令记录：来源controller/agentId/decisionNumber/clientOrderId或manual intentId；验证后accepted顺序的`issueVersion`；实际recipient ids；`dueTick`映射/可重算的`issuedTick`、冻结payload或其规范hash。至少要有足够重建payload的完整输入（target、单位快照布局、quick intent编译结果），不能只存key让重演再次调用会读取当时DOM/选择/随机状态的UI函数。人工quick现在record只key/pointerGround，未来不够确定。
- `deliveryLedger`可选（大记录可只存hash/汇总）：`deliveryId,issueVersion,unitId,dueTick,status effective|expired_target|expired_ammo|recipient_dead|stale|terminal,effectiveTick,expiredReason,overwrittenBy`。若存必须由同引擎确定性重算与验证一致，不替代重放输入。
- 主帅移动输入仍`manualInputEvents`原样；CPU的`commanderAiTarget`/人类权限事件保留，但CPU/Agent/人工普通命令全部走新编译器，不因记录kind自设豁免。保存压缩/裁剪要保留重演必需字段/identity；若超现有REVIEW_MAX_STORAGE_CHARS可清空旧eplay并标stripped，不能静默截断。

## 5. 确定性重演推荐流程

1. 重演入口只接受新identity精确匹配（必要参数/hash也匹配）的T1记录；D2.2/unknown明确阻止并提示原记录只读可见。不调用策略（现行注释2588-2589原则保持）。
2. seed/roster/formations/controllers重建初始局；恢复新规则调度器空队列/单位epoch=初值（与初局规范一致）。initialControllers重建走新域，不调用旧replaySetController删单。
3. 每个固定tick按[COMMAND_SEMANTICS](COMMAND_SEMANTICS.md)§4.2：先drain既有due→AI→Agents（重演不重跑decide，按原tick输入注入校验后的accepted/编译结果）→units→projectiles→checkBattleEnd。between人工输入在其原阶段/tick注入编译器，inTick事件在相同边界，不因wall/rAF不同乱序。
4. 输入经同一编译器生成/核对issueVersion、recipient腿、dueTick与冻结payload；记录内若存due/payload必须逐字段/hash交叉验证，不能信任旧缓存跳过再验。新验证结果是effective/stale/expired与结束状态需与原场所有已记账本/战报一致；若不一致明确报告不覆盖原记录。
5. 重演只读/确定性：不写原战录、不随机新ID；使用记录seed RNG、原tick事件。`Math.round`/浮点数学与平台一致（JS同引擎）；跨语言若未来评测重用需共享向量后再声称。
6. `verifyReplay`现只比较 casualty、若干combatStats、HP±1.5（web4000-4012）是旧宽松终局校验；新T1应有更强验证：每tick digest/队列有效状态/命令版本/到期事件/最终统计（至少新增delivery ledger hash、orders digest）以发现半延迟。精确阈值另设计，不可只靠HP容差。

## 6. 网页与无头一致性

- 两实现仍是同一规则的两个副本：所有T1调度、版本、冻结payload、到期失效、quick相对timer、权限/回合顺序必须逐项同义；不能只网页做D01.2原型而无头仍旧。
- 未来D-01.3可在独立原型复用代码或保持双副本，但必须有相同输入/结果向量、每tick digest、命令事件/到期事件的headless↔web一致性证据；浏览器wall/rAF与headless驱动不要求同一墙钟，只要求同tick状态。
- 浏览器内存/帧预算：pending队列共享payload、每frame可多sim steps，绝不能让渲染frame驱动的setTimeout提前写；队列记录不计入数值RNG，不改变D2.2随机序列（在零延迟退化下应与原即时逐tick一致；正常T1因行为改变RNG消费可不同，可接受）。
- 当前无头是规则权威但网页内联同源；不能“只设计网页UI”或“只改headless evaluator”中的任一。

## 7. 试验记录/隐私/发布边界

新规则结果与评测输出没有批准前不得写入正式排行榜/发布/稳定tag；不向Agent/敌方泄漏pending；战录只本地/受控评审，按原隐私规范。D-01.2仅设计，不创建新协议版本/评测器/记录schema代码；以上是新规则设计字段要求。
