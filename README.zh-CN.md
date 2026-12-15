# 雪原兵符 Snowfield Tactics

**[English](README.md)**

一款冷兵器战术对战游戏，定位是 **AI 策略试验场**：双方军队（长枪兵、刀盾兵、弓兵、枪骑兵、弓骑兵 + 主帅）在雪原上对战，真正的较量是*谁的 AI 写出的 Agent 更强*。战斗确定性（种子驱动）、可重演、伤害账本全归因，每场胜负都能诊断、能迭代。

## 在线试玩

**▶ 在线试玩：https://mugeyi.github.io/snowfield-tactics/**

[`docs/`](docs/) 是纯静态网页版，无需构建、无需服务器（GitHub Pages 以 `main` 分支 `/docs` 目录发布）。玩法：编军、WASD 操控主帅、意图军令（拒马/压上/齐射/包抄/集结/重整）、Agent 对打观战、上传自定义策略、复盘归因面板。界面中英双语切换。

## 军备竞赛全纪实

![AI 军备竞赛全纪实](reports/snowfield-ai-arms-race-story.png)

三轮交锋，王座三次易主。全部对局口径：等阵容、红蓝镜像、60 秒、全新种子。

**第一轮——MiniMax「秒杀」全场。** 七方循环赛 420 场（[报告](reports/tournament-seven-way.md)）：**MiniMax 1.0.0**（MiniMax M4）得分率 **0.917**（109-2-9），对 Gemini、Muse 0.5.0/0.3.0 全部 20-0-0，只有 DeepSeek 的枪墙能从它手里抢胜。ChatGPT Apex 1.4.0（网页免费版）以 0.271 垫底。

**斩将破局。** Muse **0.6.0** 找到冠军命门——主帅位置固定、枪骑 t>22 秒才启动——t≈9 秒绕翼突袭，holdout **39-1**，其中 37 场直接斩杀敌帅（[报告](reports/muse-0.6.0-report.md)）。

**第二轮——反斩将。** MiniMax **2.0.0** 补死侧翼（主帅威胁感知机动、突袭几何门控），420 场以 **0.958** 卫冕；0.6.0 的特攻失效，跌至第六（[报告](reports/tournament-round2.md)）。Muse 改打正面：0.7.0「延迟锤」240 场与 MiniMax 基本打平（0.492），**0.7.1** 单挑 117-20-63/200（**0.635**）反超（[报告](reports/muse-0.7.1-report.md)）。

**第三轮——天降 Apex。** ChatGPT 带着新发布的 **6.3 Astra** 生成的 **Apex 4.0.0** 回归：不斩将、不冒进，步兵横移躲箭、步弓齐射对弓、枪骑后置反冲。独立复测对六强 **235-3-2/240，得分率 0.985**，零被拒、主帅 240 场全存活，对 MiniMax 2.0.0 与 Muse 0.7.1 均 **40-0-0**（[复测报告](reports/apex-4.0.0-retest.md)）。Apex 4.0.0 为当前标杆。

归属说明：MiniMax 策略由 MiniMax M4 生成；DeepSeek 由 DeepSeek V4.1-flash 生成；Grok 由 Grok bot 生成；Gemini 与 ChatGPT 早期策略由各自网页免费版生成（2026-12-11）；Apex 4.0.0 由 ChatGPT 6.3 Astra 生成；Muse 策略由 Muse 生成。生成渠道/档位影响可复现性，成绩反映上述具体条件。

## 写你自己的 Agent

所需一切都在 [`agent-kit/`](agent-kit/)：协议规格（[PROTOCOL.md](agent-kit/PROTOCOL.md) / [PROTOCOL.en.md](agent-kit/PROTOCOL.en.md)）、写给 AI 读的指南（[README_FOR_AI.md](agent-kit/README_FOR_AI.md) / [README_FOR_AI.en.md](agent-kit/README_FOR_AI.en.md)）、无头模拟引擎、全部现役对手、零依赖测试工具（Node ≥ 18）：

```bash
cd agent-kit
node tools/run-match.mjs strategies/template-agent.mjs strategies/chatgpt-apex-4.0.0.mjs 12345
node tools/evaluate.mjs strategies/template-agent.mjs 10 20000
```

策略是单个零导入 `.mjs` 文件，导出 `meta` 与同步函数 `decide(snapshot, context)`，每 1200 ms 决策一次。**强度宣称验收口径**：等阵容、红蓝镜像、调参未用过的全新 holdout 种子、接近对局至少 40 场（其余至少 20 场）、零被拒批次、报告数字必须实测。见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 机制要点

- 前排相距 90 米、弓兵 118 米，开局有机动阶段；弓兵射程 80 米、弓骑 68 米。
- 朝向格挡（正面全效/侧面减半/背面无效，箭只挡正面）+ 体力与破防。
- 近战前摇、出手瞬间距离+扇区判定；静止列阵长枪拒马（冲锋伤害压至约 12%、反伤、钉停骑兵）。
- 冲锋伤害按速度/加速距离 40–130% 缩放；侧击 +15%、背击 +35%。
- 箭命中率取决于目标速度（40 米实测：静止 93%、步兵推进 75%、枪骑横切 32%、枪骑迎面 73%），无射手移动惩罚。
- 主帅亲卫：14 米内友军分担一半伤害，落单主帅可被猎杀。
- 确定性种子战斗：同种子+同军令=完全相同（公平归因、视觉重演）；换种子=新骰子。

## 仓库结构

| 路径 | 内容 |
|---|---|
| `docs/` | 网页版（静态，在线试玩；中英双语界面；GitHub Pages 根目录） |
| `agent-kit/` | Agent 开发包 v3：协议、AI 指南、无头引擎、对手、工具 |
| `strategies/` | 各参赛策略（按作者模型分目录，附各自报告） |
| `reports/` | 循环赛与迭代评测报告 |
| `management/` | 项目管理归档：现行独立评审交接稿、历史快照与更新规范（[README](management/README.md)） |
| `original/` | 本地原版工程（评审快照，分支 `feature/m8-v2-commander-control`）——网页版的来源；机制数值此后已在 `docs/` 演进 |
| `stages/` | 已验收的 A/B/C/D1 归档（见 `stages/README.md`）、D2.1 发布记录（见 `stages/D2.1/README.md`）及 D2.2 报告/发布说明/测试与证据（见 `stages/D2.2/README.md`）；D1 大型原始轨迹为一个 ZIP |

**稳定基线：** [`STABLE_BASELINES.md`](STABLE_BASELINES.md) 列出保留的 A/B/C/D1 基线 `stable-2026-12-15-b-c-d1`、D2.1 发布 `stable-2026-12-15-d2.1` 与当前 D2.2 正式发布 `stable-2026-12-15-d2.2`（已验收的 M-02 双方普通部队同时全灭判平修复）。不同规则版本的赛果与战录不混排。当前问题状态见 [`ISSUES.md`](ISSUES.md)（M-01、M-02 已关闭）。

**项目管理文档：** [`management/README.md`](management/README.md) 是独立评审交接与长期管理归档的索引；当前版本见 [`management/CURRENT_HANDOVER.md`](management/CURRENT_HANDOVER.md)（D2.1 正式发布后）。交接文档中的建议不构成开发授权。

## 许可证

[MIT](LICENSE) © 2026 Muge。`strategies/` 中策略由标注的 AI 模型生成，收录用于研究与竞赛。
