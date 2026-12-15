# D2.2 正式发布说明

**发布日期：** 2026-12-15（Asia/Shanghai）  
**稳定标签：** `stable-2026-12-15-d2.2`（新 annotated tag）  
**验收提交：** `c17615edab959a2d4ecf9d16ba1b46b1bfe301e0`  
**开发起点 / 上一 formal main：** `bc8c967c808a59f0b454db5e31ad2763cadf66d0`  
**上一稳定标签（保留）：** `stable-2026-12-15-d2.1` → `372464d44d79b10063b34bed84492c021f0d6bf1`  
**更早稳定标签（保留）：** `stable-2026-12-15-b-c-d1` → `fa586d34b81b5ec260431e214c0e939afab5a257`

最终发布提交 / `main` HEAD 为标签解引用后的提交（完整 SHA 见发布回执）。
标签创建于最终发布归档提交；本轮未移动/覆盖任何旧标签。

## 1. 验收依据与发布授权

- 独立评审结论：**通过（Accepted for release）**；阻塞问题 **0**；非阻塞问题 **1**：
  双方普通部队同时全灭终局原因的英文翻译遗漏。
- 项目负责人已明确批准 D2.2 正式发布，并授权按指令完成英文翻译、文档状态收口、
  manifest 更新、验收分支收尾合并、新稳定标签及远程/Pages 核验。
- 验收提交 `c17615e…` 的实现内容不改：M-01 枪骑冷却、M-02 同灭终局、评测器裁决、
  规则/评测器身份值与 Agent 协议保持验收时版本。
- 唯一代码/用户界面改动是 `docs/index.html` 的英文翻译字典增加一条；没有额外战斗行为。

## 2. M-02 正式关闭

M-02 的规则/裁决结论不变：一个完整模拟 tick 结束，双方普通部队均为 0、双方主帅均存活时，
引擎立即判 `draw`；evaluator 返回 `draw` / `both-armies-wiped`，`outcome` 一致，
`conflict=false`、`primarySource=engine`、`finalState.hpDecision.usedByEvaluator=false`。
主帅阵亡优先级、单方全灭、HP 阈值、cutoff/native 时间规则均保持。

独立评审通过并由负责人批准后，`ISSUES.md` 中 M-02 正式从“开发完成、待独立评审”改为
**已关闭**，记录验收提交、负责人批准、规则变化、兼容边界与验证结果；M-01 保持关闭。
其他未关闭事项（M-03、M-04、M-05 的审阅更正、E/D 系列）保持原状态。
[M02_RULE_CHANGE.md](M02_RULE_CHANGE.md) 和 [`REPORT.md`](REPORT.md) 保留验收报告事实，
仅更新现时状态与发布指向。**未启动 D2.3，未实施 M-03/M-04/D-01，未调整平衡、协议或策略。**

## 3. 规则与身份冻结

| 身份项 | D2.2 正式发布值（与验收提交一致） |
|---|---|
| Rules ID | `snowfield-tactics-headless` |
| Rules Version | `d2.2-m02` |
| Engine Version | `d2.2` |
| Evaluator ID / Version | `snowfield-tick-exact` / `1.2.0` |
| Result Schema | `snowfield-eval-result/1` |
| Agent Protocol | V1 / V2，未变 |
| Baseline Tag | `stable-2026-12-15-d2.1`（规则来源基线，**不是** D2.2 发布标签） |
| Baseline Commit | `372464d44d79b10063b34bed84492c021f0d6bf1` |

**`baselineTag` 继续为 `stable-2026-12-15-d2.1`，没有改成 `stable-2026-12-15-d2.2`。**

源码 canonical-LF SHA-256（发布收尾后）：

- `agent-kit/sim/game.js`：`2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e`
- `agent-kit/sim/evaluator.mjs`：`22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd`
- `agent-kit/sim/loader.mjs`：`f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112`（未变）
- `docs/assets/review-rules-compat.js`：`9bb3474c18c8d5c580d96f6509f41eb7d5d571b0c34a49a44c20d075e1f52522`（未变）

`docs/index.html` 只增加一条英文翻译，因此它的全文件 hash 在发布收尾中改变；
这属于显示层文案，不是规则源码，`rules.engineSha256` 仍是上述 `game.js` canonical hash。

## 4. 英文翻译补齐与检查

`docs/index.html` 的 `DICT` 新增：

```json
"两军士卒尽没，双方主帅各自收兵，此战不分胜负。": "Both armies are wiped out. Both Commanders withdraw, and the battle ends in a draw."
```

原有中文终局原因、`endBattle` 的 outcome、引擎/evaluator 裁决、规则身份均未改。
发布收尾真实 Chrome 159 headless（本地静态服务、临时 profile、CDP）检查：
**6/6 通过**，0 uncaught exception / 0 console error / 0 error log / 0 network failure。

- 中文结果页：标题“和”，副标题原文 `两军士卒尽没，双方主帅各自收兵，此战不分胜负。`，
  归属“平局”。
- 点击 English：`document.documentElement.lang=en`，结果标题 `Draw`，副标题精确为
  `Both armies are wiped out. Both Commanders withdraw, and the battle ends in a draw.`，
  归属 `Blue Manual · Red Manual · Draw`。
- English 下打开复盘：`review-subtitle` 包含该完整英文句子，不再包含旧中文终局句。
- 切回中文：标题“和”，结果与复盘都恢复原中文终局句。
- 证据：`release-evidence/translation-check-results.json`、
  `release-evidence/zh-m02-draw-result.png`、`release-evidence/en-m02-draw-result.png`、
  `release-evidence/en-m02-draw-review.png`；脚本 `scripts/release_translation_check.mjs`。
  检查只写 `release-evidence/`，不覆盖已验收的 `browser-smoke/` 证据。

边界说明：该补齐目标是负责人指定的“双方普通部队同时全灭”终局原因句；既有动态拼接的
复盘副标题中仍有其他中英混排（例如部分通用标签），不属于本条指定翻译遗漏，未扩展修改范围。

## 5. 验证、差异与证据完整性

- **自动测试：** 发布收尾后 `cd agent-kit && npm test` 为 **44/44 通过，0 失败**。
  验收时43项加1项英文翻译字典/终局原因一致性测试；D2.1 的6项枪骑冷却测试、M-02 真实箭矢
  集成/边界/镜像/历史保护/战录兼容测试继续全部通过。
  日志：`release-evidence/full-npm-test.log`；验收时日志保留在 `test-output/full-npm-test.log`（43/43）。
- **验收浏览器证据：** 原 `browser-smoke/browser-smoke-results.json` **32/32** 保持不变，
  未重跑大规模功能审计；发布只做指定英文翻译的定向真实浏览器检查6/6。
- **相对验收提交 `c17615e…` 的差异：** 预期/实际只包括
  `docs/index.html` 的一条英文翻译；`agent-kit/test/web-engine-rules-parity.test.mjs` 的对应测试；
  `ISSUES.md`、`STABLE_BASELINES.md`、`README.md`、`README.zh-CN.md`、
  `agent-kit/EVALUATORS.md`、`agent-kit/RULES_IDENTITY.md`、D2.2 的 README/REPORT/
  M02_RULE_CHANGE/新增 RELEASE_NOTES 的状态与发布记录；更新 `analysis/source-identities.json`；
  新增翻译检查脚本与 `release-evidence/`；更新 `stages/D2.2/MANIFEST.sha256`。
  **不修改** `agent-kit/sim/game.js`、`evaluator.mjs`、`loader.mjs`、`docs/assets/review-rules-compat.js`、
  正式策略、`original/`、旧阶段原始数据/证据/manifest、管理交接原文、`management/` 目录、
  或任何历史稳定标签；相对验收提交没有额外战斗行为变化。
- **历史 manifest：** 原有 `stages/MANIFEST.sha256`（194项）及其归档保持不变；D2.1 manifest
  保持不变；D2.2 manifest 更新覆盖本次新增的发布说明/翻译证据，并在最终提交状态校验0 mismatch。
- **Git 保护：** 旧标签 `stable-2026-12-15-b-c-d1`、`stable-2026-12-15-d2.1` 解引用目标保持
  `fa586d34…`、`372464d…`；无 force push、无旧标签移动/删除。验收证据文件未被发布收尾覆盖。

## 6. 遗留事项与停止位置

- **M-01、M-02 已关闭。** M-03（首次决策文档）、M-04（V2 `prioritize` 坐标/半径）等仍未关闭，
  状态见 [`ISSUES.md`](../../ISSUES.md)。E-01..E-09、D-01..D-05 等保持原登记状态；
  M-05 仍是审阅更正、不是缺陷修复。
- 未重跑历史80场基线、历史联赛或新平衡实验；本轮仅发布收尾，不产生新的总体强度/平衡结论。
- 受控 M-02 浏览器记录来自测试专用初始状态注入，不宣称订单级重放；正常玩法 D2.2 战录在
  验收浏览器冒烟中重演校验通过。详细验收范围与限制沿用 [`REPORT.md`](REPORT.md)。
- **正式发布结论：D2.2 已完成独立验收与负责人批准的正式发布收尾。停止在 D2.2；未启动 D2.3。**
