# 《雪原兵符》Snowfield Tactics｜项目交接与长期管理

**2026 年 12 月 15 日（北京时间）｜D-01.1 主帅指挥价值诊断结项，三项勘误独立复核通过**

负责人已批准 D-01.1 研究结项，并明确 **D-01.2 暂不启动**。本轮只办理管理文档归档。正式游戏沿用 [D2.2][tag] 的即时传令规则。研究成果保留在[勘误提交][final]，没有合入正式分支，没有改变规则、评测器或协议。D-01 整体仍开放。

| 接手时先看 | 结论 |
|---|---|
| 正式版本 | D2.2，规则 `d2.2-m02`，评测器 `snowfield-tick-exact` v1.2.0，Agent V1/V2。M-01、M-02 已关闭 |
| 归档前 [main][beforearchive] | `8d404b942477f92b743a185b03ffa3c9c7413387`，仅比 D2.2 发布多一次管理归档 |
| 研究分支 | `research/d01-commander-diagnostics`，复核时为 `8149b4be148e67e8c4272bf4b7435cdcded4338d` |
| 独立意见 | 保留即时规则。T1 仅作候选，暂缓 T2/T3。静态投影无法确定胜率、实际协同损失或引入机制的必要性 |
| 停止位置 | 本稿记载归档前的事实。归档后核验远端管理提交并停止。没有合并研究分支、打标、发布、实施原型或继续研究的授权 |

本稿由独立评审 AI 编写，可单独用于接手。第 1 至 6 节保留现行管理约定、正式规则和历史证据。第 7 至 9 节记录本次研究、复核及负责人决定。后续以实际 GitHub 提交、标签、证据和负责人最新决定为准。

## 1. 接手方式与职责

1. 先核对[仓库][repo]的最新 `main`、[稳定基线索引][stable]和[活动问题登记][issues]。如 `main` 超前于发布标签，查看中间差异。仅更新 `management/` 的提交不会改变战斗规则。接手时简述当前版本、停止位置和待决定事项，等负责人指定下一任务。
2. 项目负责人决定产品方向、研究范围、规则和正式发布。负责人在两个对话间转交开发指令、开发回执和完整交接稿。只收到开发报告时，通常按独立评审处理。
3. 独立评审 AI 负责设计、路线、项目管理、独立复核和起草开发指令。默认只读，可查看相关提交、源码、日志、数据、公开静态文件和部署记录，并做离线统计、哈希复算或静态分析。未经明确授权，不改项目文件、分支或 PR，不运行游戏、测试、实验或联赛，不启动开发任务，不联系开发 AI，不后台监控。本项目与《将弈》独立，代码、方案、编号和结论分开管理。
4. 开发 AI 负责编码、运行和测试、证据归档、提交及推送。开发完成可推独立分支供审阅。独立评审通过且负责人批准后，才可合并 `main`、创建正式附注标签并发布。禁止强推、覆盖或移动历史标签。发布后由独立评审核实远程状态。
5. 每次指令列明目标、完整基点、范围、保护项、验证、证据及停止位置。优先做能回答问题的最小对照，具体实现交给开发方。评审从完整 SHA 和相关证据入手，分别说明独立核实、既有运行记录、推断和未验证范围，给出通过、部分通过、需补充验证或暂不通过的结论。只有关键证据在仓库中确实缺失时才索取最小补充材料，大型附件可汇总成一个 ZIP。
6. 控制对话长度。优先提供结论、证据链接和待决策项。独立评审或归档核验完成后，按上下文余量主动提供精简的换窗说明。

## 2. 发布记录与身份

[在线游戏][play]由 GitHub Pages 提供，源目录为 `main` 的 `docs/`。下表记录 D2.2 发布复核时点，便于以后区分正式版本与管理归档。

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

[发布源码摘要][hashes]按 LF 统一换行后计算 SHA-256。D2.2 发布复核已独立复算下列五项，均相符。

| 文件 | SHA-256 |
|---|---|
| `agent-kit/sim/game.js` | `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e` |
| `agent-kit/sim/evaluator.mjs` | `22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd` |
| `agent-kit/sim/loader.mjs` | `f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112` |
| `docs/index.html` | `581c258418e05be0389df51725bf8da3ef3f8cc83e2ec153a690ded25eb8dd54` |
| `docs/assets/review-rules-compat.js` | `9bb3474c18c8d5c580d96f6509f41eb7d5d571b0c34a49a44c20d075e1f52522` |

## 3. D2.2 的裁决与证据

本节沿用 D2.2 发布复核的记录。D-01.1 期间没有重新运行这些测试，也没有重新核验线上部署。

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

[ISSUES.md][issues] 记录正式发布时的状态。D-01 的研究进度以后续负责人决定和本稿第 7 至 9 节为准。请区分已经关闭、历史更正、部分缓解与尚待产品决策的事项。

| 编号 | 交接状态与后续判断 |
|---|---|
| M-01、M-02 | 正式关闭，后续规则变更保留对应回归保护 |
| M-03 | 文档问题开放。首次决策实际在 tick 1，后续约每 1.2 秒。若批准修文档，保留调度实现并讲清网页与可信评测的异步差别 |
| M-04 | V2 `prioritize` 的坐标和半径被丢弃。需决定收窄文档语义还是新增行为，不能借文档清理改变协议 |
| M-05 | 非长枪目标的 `formationQuality` 参与冲锋伤害，前次审阅认知已更正，无待修缺陷 |
| E-01、E-02、E-03 | 旧正式评测入口已替换。当前有 44 项本地测试记录，仍缺完整测试 CI。Pages 构建成功不等于 CI 跑过全套测试。归档和标签已补强，历史缺口照实保留 |
| E-04、E-05、E-06 | 双引擎仍需同步。策略执行限可信代码，异步和隔离能力有限。内置策略、默认对手与指南有版本漂移风险 |
| E-07、E-08、E-09 | 两套时间口径待产品决策。网页本地战录仅留 6 场，历史原始数据有缺口。Apex 3.2.0 / 4.0.0 报告身份已澄清，继续分开引用 |
| D-01 | 正式规则下主帅位置与指挥权没有绑定。D-01.1 诊断已结项，D-01 整体仍开放，D-01.2 暂不启动 |
| D-02、D-03 | AI 自选建军、人类六种意图军令与 Agent 能力差异，均待研究 |
| D-04、D-05 | 低交战平局和赛制区分、难度梯度、目标型单人玩法、观赛体验，均待决策 |

## 7. D-01.1 诊断研究与第二次独立评审

### 7.1 研究问题与证据链

主帅定位为统帅兼武将。研究关注前移能否换取响应优势、留后能否依靠预判保持指挥效率，以及分兵时有多少同步代价。应保留不同站位的可行性，不能根据某个策略的强弱倒推规则。

| 节点 | 固定提交 | 结论 |
|---|---|---|
| [初次研究][initial] | `46d06f886f5e16d002234274332a2b5a6a65903d` | 首评部分通过，负责人批准离线修订 |
| [修订研究][second] | `b99996ba38a77da45553b012c17aa75af6fd3e9e` | R1 至 R4 均通过。第二次独立评审建议结项，提出三处非阻塞勘误 |
| [结项勘误][final] | `8149b4be148e67e8c4272bf4b7435cdcded4338d` | 负责人已批准结项。E1 至 E3 独立复核通过，进入管理归档 |

[研究证据目录][study]中的阶段说明、首次修订记录和勘误记录分别反映开发方交付时点。文中的“等待复核”已由后续独立评审更新。正式分支的 D2.2 问题登记早于本次研究。双方均不得将这些时间差理解为额外授权。

三套策略为 Apex 4.0.0、MiniMax 2.0.0、Muse 0.7.1。标准阵容、种子 993100 至 993102、两两换边，共 9 组、18 场原生对局，另有同配置 18 场未插桩对照。对照不增加独立样本量。九类结果字段逐场一致。首次评审已核验 36 份结果摘要、18 组引擎哈希归一后的摘要及一组完整换边的固定轨迹。本次核对其对应原始文件未变，沿用该结论。

T1 的理论传令时间为 `min(1.05, max(0, d − 15) × 0.015)` 秒。d 是发令时主帅到实际接令单位的平面距离，单位为米。T2、T3 分别乘二和乘三。逐单位先计算时间，再按 `Math.round(T × 30)` 换算成 tick。连续时间与取整后的传令时差分别统计。所有结果均由原有即时轨迹静态投影得到。

### 7.2 已通过的四项复核

以下数值及原始证据复算沿用第二次独立评审。其时已逐项复算 160 份清单文件，原清单 SHA-256 为 `d8e0d673254c8053a0ca3c4115e0260e9e69b00c7e29c59038b409d88ed6e3ba`。

**R1　通过。** 对每场、每侧、每个普通单位重建外部命令序列。依据发令坐标核对二维距离，按实际接令者比对 51,611 行距离、动作、目标、状态变化和间隔。1,800 条首令独立，4,364 次相邻动作变化。91 条无新单位目标的 volley 已与旧目标分开。公开口径重复 1,479 次，其中 312 次改写 home。严格重复 635 次，其中 58 次改写 home。重复不能直接视作可删除的冗余。

按前令和按后令各覆盖 49,811 对，连续与取整后未达计数分动作核对一致。以 charge 为前令，T2 到下一令发出时仍未达的有 36/1,132，即 3.18%。以 charge 为后令，发出时前令仍未达的有 325/1,391，即 23.36%。这两个比例回答不同的问题。间隔最小 1.2 秒、均值 1.967156 秒、P95 为 4.8 秒。全局尾记录中 1,306 个单位终局前死亡，15 个在终局 tick 死亡，479 个存活至终局。动作表 9 行、兵种表 5 行均已恢复。

**R2　通过。** L1 表示同条命令涉及至少两名普通单位，L2 表示同侧同决策至少两条普通单位命令，L3 表示同侧同决策覆盖至少两个普通兵种。主帅自身命令排除。层级有交叉。用两窗、三层、全体及三个策略、三个模型、连续和 tick 两种口径独立重算 144 组分布，均与 [窗口 JSON](https://github.com/mugeyi/snowfield-tactics/blob/b99996ba38a77da45553b012c17aa75af6fd3e9e/stages/D-01.1/analysis/window-summary.json) 一致。

| 全局 T1 | 批数 | 平均时差 | P95 | 最大 |
|---|---:|---:|---:|---:|
| L1 | 6,055 | 0.067838 秒 | 0.139457 秒 | 0.444337 秒 |
| L2 | 1,930 | 0.306515 秒 | 0.740601 秒 | 1.050000 秒 |
| L3 | 1,901 | 0.309994 秒 | 0.740993 秒 | 1.050000 秒 |

**R3　通过。** A 窗按整数 tick 1 至 1,800 统计，含第 1,800 tick 的 36 个样本。B 窗到各自原生终局。A 是同一场对局的行为窗口。A 的位移仅可用采样折线近似，B 有逐 tick 累计值。下表未达比例以各窗内完成的相邻对为分母，采用连续时间。

| 项目 | A 前 1,800 tick | B 原生全局 |
|---|---:|---:|
| 活主帅位置样本 | 4,356 | 7,333 |
| 14 米内无亲卫的样本占比 | 47.08% | 54.06% |
| 普通军令 / 主帅自身命令 | 4,740 / 658 | 6,371 / 1,357 |
| 普通单位接令 / 完成相邻对 | 40,219 / 38,419 | 51,611 / 49,811 |
| 主帅受伤 / 发生分担的对局侧数 | 8 / 3 | 16 / 12 |
| T1 平均绝对等待 | 0.439401 秒 | 0.504546 秒 |
| T2 前令未达 | 12,577，32.74% | 21,186，42.53% |
| T3 前令未达 | 15,510，40.37% | 24,275，48.73% |

此前指令误写为 3 场时间裁决。D-01.1 原始结果只有 2 场时间裁决，均为 MiniMax 在 player 侧对 Apex，种子 993100、993102，tick 7201。其余 15 场普通部队覆没、1 场主帅阵亡。开发方按实排除 2 场正确。剩余 16 场、36,775 对的 T2/T3 比例为 30.65% / 38.00%。超过 120 秒的 5,252 次接令全部来自 Apex。

**R4　通过。** [命令路径审阅](https://github.com/mugeyi/snowfield-tactics/blob/b99996ba38a77da45553b012c17aa75af6fd3e9e/stages/D-01.1/COMMAND_PATH_AUDIT.md) 已区分 V2 原序校验、临时小队状态、非法整批拒绝、通过后按顶层 priority 稳定升序应用、版本递增及单位更新时的有效命令解析。顶层优先级与目标选择优先级分开。本批 7,728 条命令均未显式设置顶层 priority。排序更正不影响这组数据，也无法用它验证混合优先级的实际表现。

### 7.3 设计判断及解释边界

| 策略 | T1 每次接令平均等待 | L3 各单位时差均值 | L3 时差至少 0.6 秒 | 补充复算中各兵种均值相差至少 0.6 秒 |
|---|---:|---:|---:|---:|
| Apex | 0.835 秒 | 0.237 秒 | 0 / 868 | 0 / 868 |
| MiniMax | 0.266 秒 | 0.354 秒 | 62 / 537 | 51 / 537 |
| Muse | 0.158 秒 | 0.390 秒 | 97 / 496 | 88 / 496 |

L3 取批内最快与最慢单位之差，两个极值可能来自同一兵种。第二次独立评审补算了同一批内各兵种平均等待值，再取最大与最小兵种均值之差。仍有 139 批达到 0.6 秒，全部来自 MiniMax 和 Muse。这个阈值仅用于描述。批次是否需要协同、是否实际失步，无法从时差单独判定。

Apex 在 L3 内的平均距离极差仅 17.70 米，MiniMax 为 26.42 米，Muse 为 32.24 米。Apex 全部 24,012 次接令中只有 1,208 次触及上限。直接检查同批距离分布，比把 Apex 的时差较小全部归因于延迟封顶更稳妥。

T2 未达总数中，16,574/21,186 来自 Apex 长枪与刀盾以 retreat 周期横移 20 米。剔除 Apex 一侧事件，T2/T3 为 5.97% / 14.65%。只看 MiniMax 与 Muse 直接交手，为 10.03% / 18.39%。按 18 场等权，整体为 34.68% / 41.61%。不能把单位事件当成独立比赛，也不能把每次 retreat 都理解为紧急撤退。

**建议继续保留即时规则为基线，T1 仅保留为候选，暂缓 T2/T3。** T1 上限折算 32 tick，低于本组 Agent 的 36 tick 决策间隔。无跨周期积压是此处参数与决策节奏的结果，人工连续输入另需讨论。主帅靠近某个战区能否换来有价值的响应优势，以及分兵时是否付出过高的同步代价，应分开判断。静态数据无法回答胜率变化或证明必须修改规则。

## 8. 结项勘误独立复核

**结论为通过。** GitHub [勘误差异][delta]显示研究分支在第二次评审后仅增加一个提交，修改 8 项、新增 2 项。[相对正式分支的全部研究差异][researchdiff]为 3 次提交、163 个新增路径，均在 `stages/D-01.1/` 内。正式分支仍停在 D2.2 管理归档。三个既有稳定标签的目标与第 2 节一致。

### 8.1 两张导出表及摘要

独立评审从固定提交读取原始文件，自行解析 CSV 与 [窗口统计 JSON][window]。检查组合键的全集、唯一性、适用值和应留空的字段，并与勘误前两张表逐项比较。未执行开发方脚本。

- **E1 通过。** [窗口延迟表][latcsv] 24 行、26 列全部符合。改动仅填入原来缺失的 24 个 `completedPairs`。取窗口及策略层的 `pending.pairs`，同组 T1、T2、T3 共用一个分母。
- **E2 通过。** [批内时差表][batchcsv] 144 行、23 列全部符合。原列值未变。连续秒和整数 tick 各 72 行，取各行字段并集作为表头。72 行 tick 的 `ge9ticksShare`、`ge18ticksShare`、`ge36ticksShare` 共 216 个值完整。两类专用字段没有互填。B 窗全体 L3 T1 的 1,901 批中，按两种占比各自还原，连续时差至少 0.6 秒有 159 批，取整时差至少 18 tick 有 175 批。
- **E3 通过。** [设计建议][design]已区分 B 窗全体 L3 T1 连续时差 P95（0.740993 秒）、最大值（1.050000 秒）和 Muse 单独 P95（1.050000 秒）。B 窗 T3 下至少两条旧令未达的 17,587 次，占 49,811 个有前令事件的 35.31%，占 51,611 次普通单位接令的 34.08%。三处提及这一计数的段落均已注明两个分母。

| 完成相邻对 | 全体 | Apex | MiniMax | Muse |
|---|---:|---:|---:|---:|
| A 窗 | 38,419 | 14,637 | 13,389 | 10,393 |
| B 窗 | 49,811 | 23,412 | 14,590 | 11,809 |

### 8.2 清单、保护项与验证限度

| 文件 | 独立复算的 SHA-256 |
|---|---|
| [MANIFEST.sha256][newmanifest] | `1e8c88ab1d3eb491f28d7052ea7aced08c8f64d360060db8235f9e196a30ec6f` |
| [window-summary.json][window] | `95c781c97dc87d9f17732e8428e9aa38efaef470c6d89a57ef8370c2f5e2bbea` |
| [window-latency-summary.csv][latcsv] | `ddff29d8e9b7f028fdc4aab4988c698ce0f35959a8ac95efb39fdc6b634bc7bd` |
| [batch-synchronization.csv][batchcsv] | `411a653c88da932ffc6400cc3f4112cc39ef5aada486f2f93b5e776604a2819f` |

- 清单 Git blob 为 `d73fd66c043955a068901ede47d6e80a05bbc4f6`。162 条路径与研究分支新增文件扣除清单自身完全一致，无重复、漏项或额外路径。7 项修改、2 项新增均按 GitHub 原始字节独立复算，与新清单相符。其余 153 项逐路径核对 Git 差异和前后两版清单，沿用此前全量复算结果。其中窗口统计 JSON 另行复算。开发方回执报告本次全量 162 项通过。
- 85 个保护文件在初次研究、修订、勘误三份清单中的摘要相同。本轮 Git 差异不涉及保护项和 6 份研究统计 JSON。保护范围含 78 份原始文件、3 份插桩资料、原运行和构建脚本、行为等价证据及原测试日志。
- [开发方验证记录][checks]为 25/25。独立对照确认原 21 项记录内容保留，新增 E0 至 E3。文档检查仍包含文本匹配，因此另行审读相关段落。本轮未运行仓库脚本、测试、游戏、模拟或联赛。开发方本地工作区状态和运行过程以回执为依据。
- **引用更正。** [勘误记录第 3 行][typo]将归档前的 `main` 误写为 `8d404942…`。正确短 SHA 为 `8d404b94`，完整值见本稿首表及[实际提交][beforearchive]。此处笔误不影响数据、判定或提交关系。保留已评审研究提交原样，后续以本稿更正及完整 SHA 为准。

## 9. 后续决策与归档边界

### 9.1 未启动的候选阶段

负责人已明确暂停后续阶段。以下内容仅供未来单独决策。

| 阶段 | 如另获批准，可回答的问题 |
|---|---|
| D-01.2 | 候选机制与传令语义设计。厘清群体阵位计算和写入时点、同 tick 顺序、在途新旧令、目标失效、人工与 CPU 路径、协议和重演兼容性 |
| D-01.3 | 隔离原型。将同一策略的不同主帅站位与即时、T1 交叉对照，分别考察响应收益及分兵同步代价 |
| D-01.4 | 综合评审。结合实际玩法、反制、可读性、公平、确定性及兼容成本，决定是否引入正式规则 |

设计倾向是保留全图指挥与视野、主帅自身即时移动、已生效军令持续和自主战斗即时反应。士气、光环、资源、兵种数值和胜负规则不在本次研究范围。D-01.1 结项不关闭 D-01，也不启动 D2.3。

### 9.2 管理归档与接续

依据[长期管理规范][management]，由负责人转交本稿，开发 AI 负责敏感信息检查、原样归档、单独提交及推送。独立评审方收到回执后核验 GitHub 远端。

1. 核验 D2.1、D2.2 历史快照，完整保留两份历史文件。归档前 D2.2 的 CURRENT 与历史副本同为 25,117 字节，SHA-256 为 `7facec784f78571f162785c28bae2f8dfb2a9637a111747f8e5d72177b8895b7`。
2. 用本稿原始字节更新 `management/CURRENT_HANDOVER.md`，新增 `management/history/2026-12-15-D-01.1.md`，在 `management/README.md` 更新当前节点和历史索引。发现敏感信息或版本疑问应报告负责人，不自行改写正文。
3. 此次归档只包括上述三份管理文件。研究证据通过固定提交引用，保留研究分支。不得合并研究分支、改动研究证据、更新阶段清单、改变正式规则、打标或发布。
4. 接手时核对实际远端，区分归档前基点与归档后提交。若三份管理文件已归档并通过核验，直接等待负责人下一项决定。不得重复归档或自动开展后续阶段。

**停止位置　D-01.1 已结项，三处勘误复核通过。正式游戏仍为 D2.2。D-01.2 暂不启动。**

## 10. 快速查阅

- [项目仓库][repo] · [在线游戏][play] · [稳定基线][stable] · [问题登记][issues] · [管理规范][management] · [D2.2 历史交接稿][oldhandover]
- [D2.2 发布说明][notes] · [证据目录][index] · [可信评测器][ev] · [规则身份][identity] · [Agent 协议][protocol]
- [D-01.1 研究目录][study] · [诊断报告][diagreport] · [修订记录][revisions] · [勘误记录][errata] · [最终清单][newmanifest] · [设计建议][design]

[repo]: https://github.com/mugeyi/snowfield-tactics
[play]: https://mugeyi.github.io/snowfield-tactics/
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
[management]: https://github.com/mugeyi/snowfield-tactics/blob/main/management/README.md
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
[beforearchive]: https://github.com/mugeyi/snowfield-tactics/commit/8d404b942477f92b743a185b03ffa3c9c7413387
[initial]: https://github.com/mugeyi/snowfield-tactics/commit/46d06f886f5e16d002234274332a2b5a6a65903d
[second]: https://github.com/mugeyi/snowfield-tactics/commit/b99996ba38a77da45553b012c17aa75af6fd3e9e
[final]: https://github.com/mugeyi/snowfield-tactics/commit/8149b4be148e67e8c4272bf4b7435cdcded4338d
[delta]: https://github.com/mugeyi/snowfield-tactics/compare/b99996ba38a77da45553b012c17aa75af6fd3e9e...8149b4be148e67e8c4272bf4b7435cdcded4338d
[researchdiff]: https://github.com/mugeyi/snowfield-tactics/compare/8d404b942477f92b743a185b03ffa3c9c7413387...8149b4be148e67e8c4272bf4b7435cdcded4338d
[study]: https://github.com/mugeyi/snowfield-tactics/tree/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1
[oldhandover]: https://github.com/mugeyi/snowfield-tactics/blob/8d404b942477f92b743a185b03ffa3c9c7413387/management/history/2026-12-15-D2.2.md
[window]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/analysis/window-summary.json
[latcsv]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/analysis/window-latency-summary.csv
[batchcsv]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/analysis/batch-synchronization.csv
[design]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/DESIGN_RECOMMENDATIONS.md
[newmanifest]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/MANIFEST.sha256
[checks]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/analysis/revision-consistency-checks.json
[typo]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/ERRATA.md#L3
[errata]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/ERRATA.md
[diagreport]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/REPORT.md
[revisions]: https://github.com/mugeyi/snowfield-tactics/blob/8149b4be148e67e8c4272bf4b7435cdcded4338d/stages/D-01.1/REVIEW_REVISION.md
