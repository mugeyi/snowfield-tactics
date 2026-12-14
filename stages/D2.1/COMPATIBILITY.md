# D2.1 战录规则身份兼容性保护（简要说明）

状态：D2.1 验收提交 `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba` 已通过独立评审。
本文说明随正式发布追加的最小兼容性保护；**没有修改 M-01 规则实现、评测器裁决、Agent
协议或规则身份值**。

## 问题与边界

网页战录通过种子与已录制的军令在当前战斗引擎中重演。D2.1 修改了枪骑冷却机制，旧战录若直接
按当前引擎重演，既可能与原场不符，也可能让用户误以为旧结果属于 `d2.1-m01`。本次只保护
规则的**可重演身份**，不加载历史引擎、不重建整个战录系统。

## 最小改动

- 新战录在 `beginReviewRecord` 顶层写入 `rulesIdentity`：
  `{id:"snowfield-tactics-headless", version:"d2.1-m01", engineVersion:"d2.1",
  baselineTag:"stable-2026-12-15-b-c-d1"}`。四个值来自共享纯模块
  [`docs/assets/review-rules-compat.js`](../../docs/assets/review-rules-compat.js)，并有
  单测对照 evaluator 的 `RULES_VERSION`/`ENGINE_VERSION`/`RULES_BASELINE_TAG`。
  `baselineTag` 表示 D2.1 从旧稳定基线派生；新正式标签 `stable-2026-12-15-d2.1` 包含相同规则，
  不回写/改名该字段。
- `reviewExportData` 在导出 JSON 顶层写 `rulesIdentity`（旧记录显式为 `null`），
  原样保留 `battle`；新记录在 `battle.rulesIdentity` 也有同一对象。`fieldNotes.rulesIdentity`
  与 `fieldNotes.replay` 说明它的含义及重演条件。导出入口只做这一层显式说明，不改账本数据。
- `loadReviewHistory` 仍按原来的 `schemaVersion` 加载；**不要求** `rulesIdentity`、不补字段、
  不重写记录。旧 localStorage 记录、生命曲线、伤害账本、最终状态与其他统计保持原字节/原值。
  新记录追加到历史列表时，旧记录也按原对象保留。
- `reviewRulesCompatibility(record)` 给出三种状态：
  - `current`：四个身份字段与当前页面完全一致；
  - `unknown`：没有 `rulesIdentity`（旧战录）或字段不完整；
  - `incompatible`：存在 id/version 但规则不同/身份字段不匹配。

## 重演限制与界面提示

- `renderReview` 对 `unknown`/`incompatible` 明确显示警告，说明账本仍可查看/导出、但已限制
  确定性重演，避免静默当成新规则；主「进入视觉重演」按钮置灰；标题、历史列表显示规则标记。
- 事件时间线与转折点的跳转按钮对这两类战录禁用。
- 绕过 DOM 直接调用 `startReplay(record, ...)`（或时间线入口）时，同一入口守卫会在任何
  模拟状态改变前返回 `false` 并显示提示；`game.replayActive` 保持 `false`。
- 对 `current` 的新规则战录，按钮与原有重演路径不变；支持原有重演并校验终局统计。
- 未建设多版本引擎加载器；没有修改 `agent-kit/sim/game.js`、`agent-kit/sim/evaluator.mjs`、
  规则数值、评测器停止/裁决或策略协议。

## 执行的兼容性测试

1. **Node 单测：** [`agent-kit/test/review-rules-compat.test.mjs`](../../agent-kit/test/review-rules-compat.test.mjs)
   3 项，覆盖身份与 evaluator 一致性、未知/不兼容分类、缺失字段不当作当前、旧记录不被修改、
   页面写入新记录/导出/守卫接线。
2. **完整回归：** `cd agent-kit && npm test` 最终 **29/29 通过**；其中 D2.1 原 26 项（含 6 项
   M-01 与 2 项网页/无头一致性）全部保持通过。日志
   [`test-output/full-npm-test.log`](test-output/full-npm-test.log)。
3. **真实 Chrome 冒烟：** Chrome 159 headless via CDP，新临时浏览器 profile、本地静态 HTTP；
   26/26 检查通过，覆盖正常加载、DOM 加减编军（最终 8 枪骑、敌方 CPU）、开始战斗、军令按钮
   `4 骑兵包抄`、玩家枪骑实际进入 `accelerating` 并命中、暂停（0.6s 内 tick/elapsed 不变）、
   4× 倍速、正常 end→result、生成新战录并写入 localStorage、新战录规则身份/导出、通过界面
   进入重演并到达 `replayEnded` 且 `verifyReplay(record)===true`、页面刷新后记录仍在，
   且刷新后再次通过界面重演成功、`verifyReplay(record)===true`。
   同一 harness 还注入**仅测试用**的控制组（由新战录克隆删除身份 → `unknown`；改 version/
   engine → `incompatible`）验证按钮禁用、时间线禁用、`startReplay` 返回 false、toast 与
   警告文案、导出保留原身份/旧账本原值、localStorage 未被重写。浏览器事件捕获：
   `exceptions=[]`、`consoleErrors=[]`、`logErrors=[]`、`networkFailures=[]`。
   原始结果：[`browser-smoke/browser-smoke-results.json`](browser-smoke/browser-smoke-results.json)，
   复现脚本：[`scripts/browser_smoke.mjs`](scripts/browser_smoke.mjs)，截图见
   [`browser-smoke/`](browser-smoke)（含旧战录警告、新战录重演等）。

## 文件

- 新增：[`docs/assets/review-rules-compat.js`](../../docs/assets/review-rules-compat.js)
- 修改：[`docs/index.html`](../../docs/index.html)、[`agent-kit/package.json`](../../agent-kit/package.json)、
  [`agent-kit/EVALUATORS.md`](../../agent-kit/EVALUATORS.md)
- 新增测试：[`agent-kit/test/review-rules-compat.test.mjs`](../../agent-kit/test/review-rules-compat.test.mjs)
- 新增证据：[`scripts/browser_smoke.mjs`](scripts/browser_smoke.mjs)、[`browser-smoke/`](browser-smoke)、
  [`test-output/review-rules-compat-tests.log`](test-output/review-rules-compat-tests.log)、
  [`test-output/full-npm-test.log`](test-output/full-npm-test.log)

本保护已在正式稳定基线中；旧 `stable-2026-12-15-b-c-d1` 标签与其归档 manifest 不变。
