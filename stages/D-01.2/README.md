# D-01.2 主帅距离传令机制设计与技术审查

**状态：仅完成静态设计审查，等待独立设计评审。未实现、未修改正式游戏、未制作原型、未运行游戏/测试/模拟/实验/联赛。**

基点：正式 `main` `25e0b25a20279a7b287fcae00a9522f8c9a56f87`；正式稳定版 `stable-2026-12-15-d2.2` → `586348ff5d105048881c709946f7a8c392dfdcb7`；D-01.1已验收研究提交 `8149b4be148e67e8c4272bf4b7435cdcded4338d`。设计分支 `research/d01-2-command-semantics` 从正式main创建；D-01.1资料只从固定提交阅读，没有合并或修改原研究分支。

## 推荐结论一页

**推荐一套以“发令时冻结、逐单位预计到达、到达时仅作明确资格检查、生效时用发令版本作陈旧围栏”为核心的 T1 规则。** 不是按到达先后执行全部旧令的纯FIFO，也不是发令时立刻消灭所有旧在途命令。

- 继续用首版策划的 T1：`T=min(1.05,max(0,d-15)*0.015)` 秒、`delayTicks=Math.round(T*30)`；`d` 为发令瞬间主帅到该**实际普通单位收件人**的平面距离，预计到期 `dueTick=issuedTick+delayTicks`。立即规则保留为独立对照，T2/T3暂缓。公式是未来候选规则，不是当前D2.2事实。
- **发令不即改战斗状态。** 普通单位的外部行动军令、阵型写、六种快捷意图中的战斗状态写入、人工细操和CPU/Agent普通令，全部在同一发令/到达边界处理。主帅自身运动、选择、待命的目标选择界面、小队元数据等管理动作即时；自主索敌、转向、格挡、冲锋状态机、攻击/弹药等每tick自主反应不被冻结。
- **群体用方案A：发令时冻结收件人、布局、目标点与每单位应写字段，各收件人独立按自己的ETA到达。** 不采用到达时重算阵位或整组统一到达。明确的例外：`holdPosition/stopPursuit`在到达时以该单位**当前身位**锚定；`follow/protect`的动态锚定继续跟随目标；定点/区域命令不因某敌兵死亡失效；`focus/pursue/protect`等强对象引用在到达时对象已死则只失效该腿，不回退/不转火；V2接令时已筛的远程动作在到达时弹药为0则失效；所有死亡收件人该腿失效。
- **仲裁用“有效版本围栏”的B改良**：已生效旧令继续；新令在途不取消旧令；旧令若先到且尚无更新有效令，可以暂时生效；一旦某单位已有一版更新指令生效，之后到达的较旧腿全部判`stale`丢弃。同tick到期按版本升序处理，因此更高的较新版本最后生效；T0命令在发令tick的验证/排序后、`updateUnits`之前即时到达。所有会改普通单位状态的指令共享一个发令序号，包括阵型与组合快捷补丁；不能只靠当前`currentOrder.version`判新，因为阵型/快捷可能更新了单位而没更新行动槽。
- **每tick顺序：** `tick++` → 处理此前已在途且`dueTick<=tick`的到期腿（先于CPU/Agent快照）→ `updateAI` → `updateAgents`（维持现行player先enemy后；每个接受批次/快捷包内按验证后顺序）→ `updateUnits` → `updateProjectiles` → 原`checkBattleEnd`。暂停不增tick，倍速/渲染frame只改变每墙钟秒步数，不改到期序；终局不等在途，全部按终局清理且不改原终局裁决。
- **T1首轮不改Agent协议。** `currentOrder`继续只表示当前有效实施命令；在途存于引擎内部独立队列，不塞入`game.orders`或`orders`快照。T1单次正常Agent命令最晚32tick到达、下一Agent决策在36tick周期之后，故正常自主调度时下一快照无自己在途令。首轮不向Agent/敌方公开pending，无零改策略兼容问题。人工接管/切控后残留的跨控制者在途、未来T2/T3等不能靠此保证；若要Agent可见需新协议版本，另审。网页操作反馈只给己方，复盘可在赛后展示。
- **控制权即时但无战场位移/姿态效果。** 接管/解除/切控只是权限与输入归属；`manualControl`须重定义为纯权限锁，不再让旧manual优先或压制有效quick/朝向/选靶。已接受在途令和已生效令不会因切控被删除，解除接管也不回滚。旧`setIntervention(false)`/`setController`删`unitOrders`、`qSetRole`即删旧角色/清quick等旁路必须在未来实现中拆开；本轮只设计、不改代码。
- **快捷六意图不是旁路。** 把每个快捷意图编译成对当时实际触及单位的冻结补丁+普通军令，同发令版本逐人到达。`quick`角色、阵位、`attackTimer`、`targetTimer`、`screenUntil`等都延迟；`attackTimer`应在到达时取“当前剩余与发令时计算的stagger上限的较小值”，`screenUntil`按发令时剩余时长在到达时重设，避免重设已流逝的绝对计时。界面即时反馈与权限标记保留，但不写这些战斗字段。
- **规则身份必须新。** T1是行为新规则，不能沿用`d2.2-m02`；D-01.3原型须有独立规则/引擎/评测器身份和新的确定性重演记录，旧D2.2战录保留可读但不可按新规则重放。没有修改任何协议或身份。

## R1–R8 对应关系

| 审查 | 主文档 | 内容 |
|---|---|---|
| R1 全命令分类与状态写入 | [COMMAND_PATH_MATRIX.md](COMMAND_PATH_MATRIX.md) | 两引擎行号；V1/V2全部命令类型、CPU/人工/六快捷/切控/重演；逐状态写入归属 |
| R2 生命周期、同tick顺序 | [COMMAND_SEMANTICS.md](COMMAND_SEMANTICS.md)、[ARBITRATION_AND_TIMING.md](ARBITRATION_AND_TIMING.md) | 提交→清理完整状态机、发令/到期/快照/渲染；0tick和同tick碰撞 |
| R3 仲裁与乱序 | [ARBITRATION_AND_TIMING.md](ARBITRATION_AND_TIMING.md) | A/B/C比较、推荐B改良、版本围栏、范围冲突、队列极端输入 |
| R4 群体语义 | [GROUP_SEMANTICS.md](GROUP_SEMANTICS.md) | 三方案比较、冻结字段、例外、18动作逐项失效表 |
| R5/R7 公平、人工、体验 | [EXPERIENCE_AND_FAIRNESS.md](EXPERIENCE_AND_FAIRNESS.md) | CPU/人工/Agent公平、快捷状态写入、接管/取消/高频及最小反馈 |
| R6 协议/观察/重演 | [PROTOCOL_AND_REPLAY.md](PROTOCOL_AND_REPLAY.md) | currentOrder、公开政策、规则身份、新旧战录、重演顺序与哈希 |
| R8 反例与验证 | [EDGE_CASES.md](EDGE_CASES.md)、[VALIDATION_PLAN.md](VALIDATION_PLAN.md) | 32条规则判定案例（含10条精确tick手工推演）与未来D-01.3计划 |
| 需负责人决定 | [DECISIONS_REQUIRED.md](DECISIONS_REQUIRED.md) | 有推荐默认值但须产品确认的取舍 |

## 事实—建议—风险标记

- **现有事实**：带源码路径/函数/行号的陈述，基于`25e0b25`；不表示已实现T1。
- **推荐规则**：标“建议/须”的规范文本，是一套内部一致、未来才可能实现的设计。
- **备选/拒绝**：明确写不采用及理由，不把多个方案混入默认路径。
- **需负责人决定**：产品取舍，见独立清单。默认推荐不等于批准实现或D-01.3。
- 数值示例和tick推演**都是规则纸面推导**，不是实际引擎实验；不得写成D2.2观测或新模拟结果。

## 范围

仅新增`stages/D-01.2/**`设计文档和清单；无源码、无原型、无测试/模拟脚本、无界面代码，未改`management/`、`stages/D-01.1`、正式代码/网页/协议/策略、`ISSUES.md`、`STABLE_BASELINES.md`，未合并main、未打标、未发布、未启动D-01.3。文件哈希见[MANIFEST.sha256](MANIFEST.sha256)（不含清单自身）。
