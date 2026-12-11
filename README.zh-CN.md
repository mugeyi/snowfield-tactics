# 雪原兵符 Snowfield Tactics

**[English](README.md)**

一款冷兵器战术对战游戏，定位是 **AI 策略试验场**：双方军队（长枪兵、刀盾兵、弓兵、枪骑兵、弓骑兵 + 主帅）在雪原上对战，真正的较量是*谁的 AI 写出的 Agent 更强*。战斗确定性（种子驱动）、可重演、伤害账本全归因，每场胜负都能诊断、能迭代。

## 在线试玩

[`game/`](game/) 是纯静态网页版，无需构建、无需服务器。

**GitHub Pages 开启方法**：仓库 **Settings → Pages → Build and deployment → Deploy from a branch**，分支选 `main`；经典界面文件夹只有 `/` 和 `/docs` 两个选项，二选一：

1. 把 `game/` 改名/复制为 `docs/`，文件夹选 `/docs`；或
2. 保留 `game/`，根目录加一个跳转到 `game/` 的 `index.html`，文件夹选 `/`。

之后打开 `https://<用户名>.github.io/<仓库名>/` 即可。玩法：编军、WASD 操控主帅、意图军令（拒马/压上/齐射/包抄/集结/重整）、Agent 对打观战、上传自定义策略、复盘归因面板。界面中英双语切换。

## 当前排名

七方循环赛 420 场（等阵容、红蓝镜像、60 秒、全新种子），完整报告见 [`reports/tournament-seven-way.md`](reports/tournament-seven-way.md)。

| 名次 | 策略 | 作者模型 | 胜-平-负 | 得分率 |
|---:|---|---|---:|---:|
| 1 | MiniMax V2 Agent 1.0.0 | MiniMax M4 | 109-2-9 | **0.917** |
| 2 | Muse V2 Agent 0.5.0 | Muse | 63-9-48 | 0.563 |
| 3 | Gemini V2 Agent 1.0.0 | Gemini（网页免费版） | 60-11-49 | 0.546 |
| 4 | DeepSeek Warlord 1.0.0 | DeepSeek V4.1-flash | 55-8-57 | 0.492 |
| 5 | Muse V2 Agent 0.3.0 | Muse | 39-11-70 | 0.371 |
| 6 | Grok V2 Agent 1.0.0 | Grok bot | 34-14-72 | 0.342 |
| 7 | ChatGPT Apex 1.4.0 | ChatGPT（网页免费版） | 27-11-82 | 0.271 |

归属说明：ChatGPT 与 Gemini 的策略由各自网页免费版生成（2026-12-11）；MiniMax 策略由 MiniMax M4 生成；DeepSeek 策略由 DeepSeek V4.1-flash生成；Grok 策略由 Grok bot 生成；Muse 策略由 Muse 生成。生成渠道/档位影响可复现性——成绩反映上述具体条件，不必然代表各厂商最强模型水平。

赛后 **Muse V2 Agent 0.6.0** 以枪骑早期突袭斩将，holdout **39-1** 击败冠军 MiniMax，但对 DeepSeek 仅 10-10——循环克制，没有无敌策略。见 [`reports/muse-0.6.0-report.md`](reports/muse-0.6.0-report.md)。

## 写你自己的 Agent

所需一切都在 [`agent-kit/`](agent-kit/)：协议规格（[PROTOCOL.md](agent-kit/PROTOCOL.md) / [PROTOCOL.en.md](agent-kit/PROTOCOL.en.md)）、写给 AI 读的指南（[README_FOR_AI.md](agent-kit/README_FOR_AI.md) / [README_FOR_AI.en.md](agent-kit/README_FOR_AI.en.md)）、无头模拟引擎、全部现役对手、零依赖测试工具（Node ≥ 18）：

```bash
cd agent-kit
node tools/run-match.mjs strategies/template-agent.mjs strategies/minimax-v2-agent-1.0.0.mjs 12345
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
| `game/` | 网页版（静态，在线试玩；中英双语界面） |
| `agent-kit/` | Agent 开发包 v2：协议、AI 指南、无头引擎、对手、工具 |
| `strategies/` | 各参赛策略（按作者模型分目录，附各自报告） |
| `reports/` | 循环赛与迭代评测报告 |
| `original/` | 本地原版工程（评审快照，分支 `feature/m8-v2-commander-control`）——网页版的来源；机制数值此后已在 `game/` 演进 |

## 许可证

[MIT](LICENSE) © 2026 Muge。`strategies/` 中策略由标注的 AI 模型生成，收录用于研究与竞赛。
