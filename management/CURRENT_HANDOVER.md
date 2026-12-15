# 《雪原兵符》Snowfield Tactics｜项目交接与长期管理

**交接节点　2026 年 12 月 15 日（北京时间）｜D2.2 正式发布，独立发布复核通过**

当前可用版本为 [D2.2 稳定标签][tag]，对应 [发布提交][release]。M-01、M-02 均已关闭。**停在 D2.2，未启动 D2.3，也没有授权下一项研究或开发。** 下一项产品决策建议讨论 D-01 主帅的指挥价值。

本稿由独立评审 AI 编写，供新的项目管理与独立评审对话直接接手。正文记载交接时点的事实和决策。未来如有新提交，按实际提交、标签、后续验收和负责人最新决定更新判断。本文不授予仓库写入、运行实验或发布权限。

## 1. 接手方式与职责

1. 先核对[仓库][repo]的最新 `main`、[稳定基线索引][stable]和[活动问题登记][issues]。如 `main` 超前于发布标签，查看中间差异。仅更新 `management/` 的提交不会改变战斗规则。接手时简述当前版本、停止位置和待决定事项，等负责人指定下一任务。
2. 项目负责人决定产品方向、研究范围、规则和正式发布。负责人在两个对话间转交开发指令、开发回执和完整交接稿。只收到开发报告时，通常按独立评审处理。
3. 独立评审 AI 负责设计、路线、项目管理、独立复核和起草开发指令。默认只读，可查看相关提交、源码、日志、数据、公开静态文件和部署记录，并做离线统计、哈希复算或静态分析。未经明确授权，不改项目文件、分支或 PR，不运行游戏、测试、实验或联赛，不启动开发任务，不联系开发 AI，不后台监控。本项目与《将弈》独立，代码、方案、编号和结论分开管理。
4. 开发 AI 负责编码、运行和测试、证据归档、提交及推送。开发完成可推独立分支供审阅。独立评审通过且负责人批准后，才可合并 `main`、创建正式附注标签并发布。禁止强推、覆盖或移动历史标签。发布后由独立评审核实远程状态。
5. 每次指令列明目标、完整基点、范围、保护项、验证、证据及停止位置。优先做能回答问题的最小对照，具体实现交给开发方。评审从完整 SHA 和相关证据入手，分别说明独立核实、既有运行记录、推断和未验证范围，给出通过、部分通过、需补充验证或暂不通过的结论。只有关键证据在仓库中确实缺失时才索取最小补充材料，大型附件可汇总成一个 ZIP。

## 2. 发布记录与身份

[在线游戏][play]由 GitHub Pages 提供，源目录为 `main` 的 `docs/`。下表固定本次复核时点，便于以后区分正式版本与管理归档。

| 节点 | 提交或对象 |
|---|---|
| A/B/C/D1 稳定标签 `stable-2026-12-15-b-c-d1` | `fa586d34b81b5ec260431e214c0e939afab5a257` |
| D2.1 稳定标签 `stable-2026-12-15-d2.1` | `372464d44d79b10063b34bed84492c021f0d6bf1` |
| D2.1 管理归档完成，D2.2 开发起点 | `bc8c967c808a59f0b454db5e31ad2763cadf66d0` |
| D2.2 独立验收提交 | `c17615edab959a2d4ecf9d16ba1b46b1bfe301e0` |
| D2.2 发布提交、复核时的 `main` 和 `feature/d2.2-mutual-elimination` | `586348ff5d105048881c709946f7a8c392dfdcb7` |
| `stable-2026-12-15-d2.2` 附注标签对象 | `5dacc8485f6940c6d36cec1a0a93205124426d61`，解引用至上述发布提交 |
| [Pages 运行 49459478064][pages] | `main`，目标为发布提交，构建、状态报告、部署均成功 |

### 当前规则与评测口径

| 项目 | 冻结值 |
|---|---|
| 规则 ID 与版本 | `snowfield-tactics-headless` / `d2.2-m02` |
| 引擎 | `d2.2` |
| 规则来源 `baselineTag` | `stable-2026-12-15-d2.1` |
| 规则来源 `baselineCommit` | `372464d44d79b10063b34bed84492c021f0d6bf1` |
| 可信评测器 | `snowfield-tick-exact` v1.2.0 |
| 结果格式 | `snowfield-eval-result/1` |
| Agent 协议 | `snowfield-agent` V1 / V2，沿用既有协议 |

D2.2 标签回答“发布了哪个提交”，D2.1 来源标签回答“这次修复基于哪个稳定版本”。管理文档归档不改变这两项。实际规则行为变化要独立更新规则与引擎身份，另行判断是否需要改变评测器版本、协议或结果格式。不同规则的统计分开保存，跨版本的 `resultDigest` 变化也可能来自身份或输入差异。

[发布源码摘要][hashes]按 LF 统一换行后计算 SHA-256。本次独立复算下列五项均相符。

| 文件 | SHA-256 |
|---|---|
| `agent-kit/sim/game.js` | `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e` |
| `agent-kit/sim/evaluator.mjs` | `22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd` |
| `agent-kit/sim/loader.mjs` | `f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112` |
| `docs/index.html` | `581c258418e05be0389df51725bf8da3ef3f8cc83e2ec153a690ded25eb8dd54` |
| `docs/assets/review-rules-compat.js` | `9bb3474c18c8d5c580d96f6509f41eb7d5d571b0c34a49a44c20d075e1f52522` |

## 3. D2.2 的裁决与证据

### M-02 已关闭

旧引擎先检查红方是否全灭。双方普通部队在同一个完整模拟 tick 内同时归零、双方主帅仍活着时，引擎固定判蓝方胜。旧评测器按普通部队 HP 差判平，最终对外结果虽是平局，仍留下引擎偏置与裁决冲突。D2.2 在网页与无头引擎中按同一顺序处理，评测器也返回独立原因。详见[规则说明][m02]及[开发报告][report]。

| 完整 tick 结束后的状态，按从上到下的顺序判断 | 裁决 |
|---|---|
| 双方主帅均阵亡 | 平局，`both-commanders-dead` |
| 仅一方主帅阵亡 | 阵亡方负，优先于普通部队全灭 |
| 双方主帅存活，双方普通部队均为零 | 立即判平，`both-armies-wiped`，不使用 HP 差 |
| 双方主帅存活，仅一方普通部队为零 | 该方负，不等下一 tick 仍在飞行的箭矢 |
| 双方仍有普通部队 | 继续，达到相应时间条件后才做 HP 裁决 |

先完成本 tick 的单位更新和伤害结算，包括在途箭矢，再判断终局。截止 tick 上发生的引擎终局优先。M-02 对应 `winner=draw`、`endReason=both-armies-wiped`、`primarySource=engine`、`conflict=false`、`hpDecision.usedByEvaluator=false`。其他情况仍独立记录引擎结果与评测器结果，保留冲突检测。

### 证据能支持的结论

- [修复前][before]和[修复后][after]均用受控初态，双方最后各有一名 1 HP 弓兵，由引擎结算真实箭矢伤害。无头记录在 tick 25 各存活一人，tick 26 双方各命中一次，普通部队均为零，主帅各 210 HP。旧引擎两个镜像方向均判蓝胜，修复后均为平局。网页受控场景从 tick 0 设置，无头在 tick 1 后注入，结束编号分别为 25、26。
- 单方全灭、主帅优先、相邻 tick、截止 tick、原生终局及 HP 阈值边界均有回归记录。三组非同灭对照为 Template 自对弈 seed 121 与 124，以及 Muse 0.7.0 对 Apex 4.0.0 的 seed 357108。排除版本和运行元数据及结果摘要后，完整行为字段相同，各版本内重复摘要稳定。新旧固定采样轨迹除来源信息外一致。
- 开发验收原有 43 项自动测试。[发布日志][tests]为 44/44，新增 1 项翻译与终局原因一致性断言。原[浏览器冒烟][smoke] 32/32，发布[翻译专项][translation] 6/6，两个 JSON 的异常、控制台错误、错误日志、网络失败数组均空。专项检查确认中文“和”切换至英文 Draw，并可切回中文，结果与复盘中的终局句均正确。英文复盘仍有“平局”“指挥”“规则”等动态标签混排，作为非阻塞展示问题保留。
- 这些证据支持本次裁决修复。没有测定自然对局中同灭的发生率，没有重跑旧 80 场或历史联赛，没有形成 D2.2 强度榜或新平衡结论。

### 独立发布复核

- [验收到发布的差异][diff]只有一个直接后继提交，22 个文件，新增 598 行、删除 101 行。网页运行代码只增加一条英译。其余为测试、检查脚本、文档、证据和清单。引擎、评测器、加载器、兼容模块、正式策略与管理原文无改动。活动问题登记已关闭 M-02，保留 M-01 的关闭记录。
- 已独立核对分支、附注标签对象、旧标签目标和 Pages 运行及任务。直接读取线上首页和[战录兼容脚本][livecompat]，两者均为 HTTP 200，统一 LF 后与上表两份发布文件的 SHA-256 一致。
- 对 [D2.2 清单][manifest]的 50 个文件按 Git 原始字节逐项复算 SHA-256，全部相符。与验收时 41 项相比，37 项原样保留，4 项说明或来源信息更新，新增 9 项。旧清单可从[验收提交][oldmanifest]取得。
- 对 D2.1 的 45 项、早期归档的 194 项及各自清单，逐路径比对发布树与对应稳定标签的 Git blob 身份，全部一致。旧两批 SHA-256 全量通过来自开发方回执，本次没有重新逐项计算旧档的 SHA-256。
- 自动测试与浏览器结果依据开发方归档的运行记录。评审方没有运行游戏、测试、浏览器或联赛，也未修改仓库。开发方本地工作区干净及推送过程来自回执。远程当前指向已独立核实。

## 4. 游戏定位、工程入口与评测约定

目标是可玩的 AI 冷兵器战术竞技场。人类可以指挥军队、与 Agent 对战，也可以观战、复盘和开发新策略。产品价值看军令是否有效、行动是否看得懂、阵型与时机是否影响胜负、强势打法是否存在可发现的反制。模型榜单只描述特定实验。

| 入口 | 用途与边界 |
|---|---|
| `docs/index.html`、`docs/assets/` | 当前中英双语网页。编军、部署、手动指挥、AI 观战、策略加载、战录、伤害账本及复盘 |
| `agent-kit/sim/`、`agent-kit/tools/`、`agent-kit/test/` | 无头模拟、可信评测入口和测试。网页与无头仍有两份实现。规则改动须同步相关函数并验证一致性 |
| `agent-kit/strategies/` | 当前评测策略。复现时记录实际文件、版本和哈希，避免单靠显示名判断 |
| `strategies/`、`reports/`、`original/` | 历史参赛策略、赛报和早期本地工程快照。早期工程测试不代表现行版本 |
| `stages/`、`management/` | 分阶段的实验与发布证据、独立交接原文与历史快照，分别管理 |

- 战场为 180 × 180 米，全视野。双方分别有长枪兵、刀盾兵、弓兵、枪骑兵、弓骑兵和一名可移动主帅。主帅阵亡直接影响终局。主帅位置目前没有绑定指挥权。
- [协议][protocol]支持 V1 群体军令、V2 单位、小队和主帅军令。可信评测采用受信任、同步、单文件零导入的 `.mjs` 策略，导出 `meta` 和 `decide(snapshot, context)`。命令批次原子校验。模拟 30 Hz，首次决策实际在 tick 1，此后每 36 tick 一次，打满 1800 tick 每侧 50 次。网页加载能力与可信评测器的要求须分开描述，上传代码没有安全沙箱保证。
- [可信评测器][ev]为每场建立新 VM 和游戏实例，双方闭包与记忆独立。保留 `engineResult`、`evaluatorResult`、`outcome`、`termination`、原始和展示 HP、战斗统计及策略运行数据。分析前检查有效性、拒批、错误和冲突。Promise 或 thenable、引擎错误和原生安全上限未完赛均不得计入强度统计。
- `cutoff` 默认 60 秒，精确 1800 tick。若最后一 tick 引擎仍未结束，才做外部裁决。`native` 由引擎自行终局，原生时间条件为 `elapsed > 240` 秒，按实测记录结束 tick，不能预设为 7201。原生模式需显式设安全上限，安全上限不用于判胜。时间裁决取非主帅未取整总 HP，差的绝对值严格小于 80 判平，恰好 80 时高者胜。网页复盘的全军 HP 可能含主帅，不能直接代替此值。
- [战录兼容模块][compat]精确匹配 `id`、`version`、`engineVersion`、`baselineTag` 四字段。当前身份允许确定性重演。未知或不兼容的记录仍可查看和导出，保留原始结果、统计、账本和曲线，禁止静默改标或删除。现有重演只对照选定终局指标，不能据此认定逐 tick 全轨迹相同。正常玩法战录有刷新前后重演证据，人工注入的同灭局只验证结算、显示、记录和导出。

以下固定阵容均另加一名主帅，兵种顺序为长枪、刀盾、弓兵、枪骑、弓骑，对应阵型为 `line / line / line / wedge / loose`。

| 阵容 | 数量 | 普通部队人数 | 成本 | 普通部队初始 HP |
|---|---|---:|---:|---:|
| 标准 | 15 / 10 / 12 / 8 / 5 | 50 | 3816 | 5567 |
| 小型 | 8 / 4 / 6 / 2 / 1 | 21 | 1422 | 2230 |

小型阵容的网页预算 2000 与实际花费 1422 分开记录。两种阵容同时改变人数与构成，比较结果不能单独归因于人数。

## 5. 已完成阶段与历史依据

以下历史结果沿用此前独立评审记录。D2.2 未重做这些历史实验。按[早期阶段索引][early]、[D2.1 发布说明][d21]和[D2.2 证据索引][index]追溯原件。

| 阶段 | 已确认的结论与限制 |
|---|---|
| A 接手审阅 | 从 `bd1f25997b9c7ca6f1dd7bf8ba1c74648aa8e4c8` 整理证据。发现冷却重复递减、文档差异、旧评测顺序与截止漂移、旧作者 Apex 哈希来源缺口。身份缺口不能单独证明策略行为不同 |
| B 可信评测器 | `a85c1d48f3379adf743638c7644902ec936369b3` 建立精确 tick 评测。18/18 测试记录。旧 seed 357108 可在 1807 或 1808 tick 截止，新入口固定 1800，重复摘要一致。旧 frame-harness 仅供历史恢复 |
| C 小型可信基线 | [80 场原始数据][cdata]全部有效，原评审重算 80 个摘要及配对数据一致，无拒批、错误或裁决冲突。相同种子存在换边、跨口径配对，不能视为 80 个独立样本 |
| D1 残局诊断 | 四场含控制场的复跑与 C2 摘要一致。三场长尾由合法命令相互制约，可解释为固定防守、避战与追击成本。现有证据不支持认定引擎执行故障 |
| D2.1 冷却修复 | M-01 已关闭。实现 `69ea68ee6e0d4ee43f5395b6d50b9ba16aaebb20`，验收 `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba`。移除重复递减，冲击 tick 结束为 5.5 秒，后续第 165 tick 清零，原来是第 83 tick。恢复阶段仍为 41 tick。规则 `d2.1-m01`，评测器 v1.1.0。发布时建立战录身份保护，自动测试 29/29，浏览器 26/26 |
| D2.2 同灭修复 | M-02 已关闭。完整 tick 后两军普通部队同灭且主帅均存活，双方判平。发布明细见第 2、3 节 |

### 历史竞技与解释边界

- 历史第一轮 420 场等阵容镜像，MiniMax 1.0.0 得分率 0.917。Muse 0.6.0 利用固定主帅位置及迟发防守对其取得 39 胜 1 负。第二轮 420 场，MiniMax 2.0.0 得分率 0.958，对 Muse 0.6.0 全胜。不同策略间的克制关系需要与轮次、对手和规则一起阅读。
- Apex 4.0.0 是旧规则标杆。作者报告 480 场 479 胜 1 平，Muse 独立复测六个对手 240 场 235 胜 3 平 2 负，得分率约 0.985。没有据此确认完整第三轮循环赛或模型通用能力排名。此前登记的仓库 Apex 4.0.0 规范 SHA-256 为 `5799171eee633bc480d694a853c7d78f70e1ecd8343f1d343a8e56020525331f`，不可替代缺失的历史作者身份链。
- C1 标准阵容 60 秒，Apex 对 MiniMax 2 和 Muse 0.7.1 各 20 胜。40 场中对手弓兵共 480 名，仅 4 名存活，Apex 弓兵存活 385 名，箭矢命中总数约为对手的 2.33 倍。这是归因线索，尚不能从终局统计证明单一兵种的因果贡献。
- C2 标准阵容原生模式 20 胜，17 场在 70.90–86.43 秒自然结束，3 场进入时间裁决。与 C1 前五个种子的 20 场配对，标准化生命优势从 +0.2565 扩大至 +0.3964，20/20 扩大。所测条件不支持“Apex 主要靠 60 秒截断获胜”的解释。C3 小型阵容 60 秒为 19 胜 1 平，得分率 0.975，对两位对手的优势变化方向相反。
- D1 三场长尾最后损血 tick 分别为 2791、2776、2727，剩余约 147.0、147.5、149.13 秒。Apex 的固定基点与 19 米局部反击、无弹撤退、MiniMax 残阵待命、Muse 无弹弓骑退至边界都影响收局。临时非参赛推进探针分别在 108.17、103.43、216.10 秒结束，胜者未变，前两场多损失 3、2 名弓骑，第三场长追后靠斩将结束。保留原军令有实际取舍。
- [D2.1 的四场定向对照][charge]刻意选自旧 C2 高拒马案例。Apex 仍四胜，拒马次数 16 → 1，尝试 113 → 119，完成冲击 83 → 72，未被拒马的冲击 67 → 71，平均时间约 77.32 → 81.66 秒。三场能观测到的最短间隔由 83 变为 165 tick。样本选择限制了总体推断。

## 6. 设计决策与开放事项

**已经决定保留的内容。** 保留五兵种、原生 240 秒收局和现有正式策略。D1 未引入强制进攻、残局战旗或安全区收缩。快速评测与原生口径并存，最终竞技赛制未定。规则改动需要独立的玩法理由，不因固定阵容中单一策略领先就直接削弱它。主动认输、独立目标模式、可选观战加速均只是候选。

完整登记以 [ISSUES.md][issues] 为准。请区分已经关闭、历史更正、部分缓解与尚待产品决策的事项。

| 编号 | 交接状态与后续判断 |
|---|---|
| M-01、M-02 | 正式关闭，后续规则变更保留对应回归保护 |
| M-03 | 文档问题开放。首次决策实际在 tick 1，后续约每 1.2 秒。若批准修文档，保留调度实现并讲清网页与可信评测的异步差别 |
| M-04 | V2 `prioritize` 的坐标和半径被丢弃。需决定收窄文档语义还是新增行为，不能借文档清理改变协议 |
| M-05 | 非长枪目标的 `formationQuality` 参与冲锋伤害，前次审阅认知已更正，无待修缺陷 |
| E-01、E-02、E-03 | 旧正式评测入口已替换。当前有 44 项本地测试记录，仍缺完整测试 CI。Pages 构建成功不等于 CI 跑过全套测试。归档和标签已补强，历史缺口照实保留 |
| E-04、E-05、E-06 | 双引擎仍需同步。策略执行限可信代码，异步和隔离能力有限。内置策略、默认对手与指南有版本漂移风险 |
| E-07、E-08、E-09 | 两套时间口径待产品决策。网页本地战录仅留 6 场，历史原始数据有缺口。Apex 3.2.0 / 4.0.0 报告身份已澄清，继续分开引用 |
| D-01 | 主帅位置与指挥权没有绑定，建议优先讨论指挥价值，目前无研究或实施授权 |
| D-02、D-03 | AI 自选建军、人类六种意图军令与 Agent 能力差异，均待研究 |
| D-04、D-05 | 低交战平局和赛制区分、难度梯度、目标型单人玩法、观赛体验，均待决策 |

### 下一项建议，尚待负责人决定

建议先讨论 D-01。核心问题是主帅在何种情况下值得靠近前线，留在后方能保住什么，又会失去什么。先界定希望玩家作出的选择，再决定是否需要新机制。指挥半径、士气、额外增益都没有定案。若获研究授权，应同时考虑现有规则可否形成选择、双方反制与可读性、人工与 Agent 的操作负担、确定性及旧策略兼容成本。研究和实现分别决策。

M-03 可独立安排，M-04 需先明确语义。两项均不构成进入设计讨论的前置条件。不得把这份候选顺序解释为已经启动 D2.3。

## 7. 交接归档与停止位置

按[管理规范][management]，重大节点由独立评审重新提供一份可单独使用的完整交接稿。负责人转交并授权开发 AI 归档，开发方先检查敏感信息和旧快照完整性。如有疑问，暂停归档并报告，不擅自改写结论。

- 发布提交中的 `management/CURRENT_HANDOVER.md` 仍为 D2.1。其内容与 `management/history/2026-12-15-D2.1.md` 的 Git blob 相同，旧稿 SHA-256 为 `60467db608fa242417f8564b9d9ef315baff9bd38b648f1d55aa84c43e3cadc3`。保留原历史文件。
- 本稿归档时，按附件原始字节同时更新 `management/CURRENT_HANDOVER.md` 并新增 `management/history/2026-12-15-D2.2.md`。在 `management/README.md` 追加节点、日期、来源、作者、字节数、SHA-256 及核验结果。正文、标点、链接和换行均保持原样，核对附件与两份副本的字节数和 SHA-256。
- 管理归档单独提交，范围仅上述三份管理文件。若已获推送授权，回报提交和远端结果后停止。不移动发布标签，不刷新阶段清单，不更改规则、评测器或策略，不自动开展下一阶段。

**最终交接状态　D2.2 已发布并通过独立复核。本稿待管理归档，下一阶段待负责人决定。**

## 8. 快速查阅

- [仓库][repo] · [在线游戏][play] · [发布提交][release] · [稳定标签][tag] · [Pages 部署][pages]
- [稳定基线][stable] · [问题登记][issues] · [D2.2 发布说明][notes] · [证据目录][index] · [发布清单][manifest]
- [评测器][ev] · [规则身份][identity] · [Agent 协议][protocol] · [网页兼容模块][compat]
- [A/B/C/D1 归档][early] · [D2.1 发布说明][d21] · [上一版交接原文][previous] · [管理规范][management]

[repo]: https://github.com/mugeyi/snowfield-tactics
[play]: https://mugeyi.github.io/snowfield-tactics/
[release]: https://github.com/mugeyi/snowfield-tactics/commit/586348ff5d105048881c709946f7a8c392dfdcb7
[tag]: https://github.com/mugeyi/snowfield-tactics/tree/stable-2026-12-15-d2.2
[pages]: https://github.com/mugeyi/snowfield-tactics/actions/runs/49459478064
[livecompat]: https://mugeyi.github.io/snowfield-tactics/assets/review-rules-compat.js
[diff]: https://github.com/mugeyi/snowfield-tactics/compare/c17615edab959a2d4ecf9d16ba1b46b1bfe301e0...586348ff5d105048881c709946f7a8c392dfdcb7
[oldmanifest]: https://github.com/mugeyi/snowfield-tactics/blob/c17615edab959a2d4ecf9d16ba1b46b1bfe301e0/stages/D2.2/MANIFEST.sha256
[stable]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/STABLE_BASELINES.md
[issues]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/ISSUES.md
[ev]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/agent-kit/EVALUATORS.md
[identity]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/agent-kit/RULES_IDENTITY.md
[protocol]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/agent-kit/PROTOCOL.md
[compat]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/docs/assets/review-rules-compat.js
[early]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/README.md
[d21]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.1/RELEASE_NOTES.md
[cdata]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/c-stage/results/all-80.jsonl
[charge]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.1/analysis/lancer-charge-comparison.md
[management]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/management/README.md
[previous]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/management/history/2026-12-15-D2.1.md
[hashes]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/release-evidence/source-hashes.log
[m02]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/M02_RULE_CHANGE.md
[report]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/REPORT.md
[before]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/raw/before/m02-d2.1.json
[after]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/raw/after/m02-d2.2.json
[tests]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/release-evidence/full-npm-test.log
[smoke]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/browser-smoke/browser-smoke-results.json
[translation]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/release-evidence/translation-check-results.json
[manifest]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/MANIFEST.sha256
[index]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/README.md
[notes]: https://github.com/mugeyi/snowfield-tactics/blob/586348ff5d105048881c709946f7a8c392dfdcb7/stages/D2.2/RELEASE_NOTES.md
