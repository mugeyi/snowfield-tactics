# D2.1 正式发布说明

**发布日期：** 2026-12-15（Asia/Shanghai）  
**稳定标签：** `stable-2026-12-15-d2.1`（新 annotated tag）  
**上一稳定标签（保留）：** `stable-2026-12-15-b-c-d1` → `fa586d34b81b5ec260431e214c0e939afab5a257`  
**验收提交：** `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba`  
**发布提交 / main HEAD：** 本说明所在提交（标签指向同一提交；最终完整 SHA 见发布回执，可用
`git rev-parse stable-2026-12-15-d2.1^{}` 复核）。

## 本版内容

1. **M-01 枪骑冲锋冷却修复（已独立验收，不再调整）。**
   - `advanceChargeState` 是唯一递减点；删除 `updateUnitCombat` 的重复递减。
   - 冲击 tick 结束为 5.5s；此后每存活 tick 一次递减；第 165 个后续 tick 精确归零。
   - 规则身份：`snowfield-tactics-headless` / `d2.1-m01` / engineVersion `d2.1`；评测器
     `snowfield-tick-exact` v1.1.0。引擎 canonical SHA-256
     `17aeaa8fd07f6c720c8f3ad532428c0fba555198f1f69e8257aab873177cbb73`。
   - 网页内联引擎与无头同段逻辑同步；`agent-kit/sim/evaluator.mjs` 的身份字段保持一致。
   - **没有**改变恢复时长、拒马/中断路径、伤害/价格/速度、评测器裁决、Agent V1/V2 协议、
     `original/`、残局规则或正式策略；未重跑 80 场或历史联赛。

2. **网页战录规则身份最小兼容性保护（验收后追加，不改变规则）。**
   - 新战录及导出 JSON 在顶层保存 `rulesIdentity`（同时在 `battle.rulesIdentity`）：
     `id=snowfield-tactics-headless`, `version=d2.1-m01`, `engineVersion=d2.1`,
     `baselineTag=stable-2026-12-15-b-c-d1`。这是 D2.1 修复的身份，值未因正式发布改名。
   - 旧战录没有身份字段：仍可查看、导出，**不补写、不删改**；导出顶层为 `rulesIdentity:null`，
     原结果、生命曲线、伤害账本与统计原样保留。
   - 身份未知或与当前规则不兼容的战录：详情页显示明确说明，主重演按钮与时间线跳转禁用；
     直接调用 `startReplay` 也会返回失败并显示提示。不会按当前规则重放，也不会静默标成新规则。
   - 当前规则的新战录正常进入原有重演并完成终局校验。
   - 这是战录兼容性保护，不建设历史多版本引擎加载系统，不重构完整战录模块。
   - 细节：[COMPATIBILITY.md](COMPATIBILITY.md)。

3. **发布文档与证据。** D2.1 报告、原始/派生证据、身份哈希、最终测试输出、Chrome 冒烟结果与
   截图均在 [`stages/D2.1/`](README.md)。稳定标签索引更新于
   [`STABLE_BASELINES.md`](../../STABLE_BASELINES.md)，活动问题登记更新于
   [`ISSUES.md`](../../ISSUES.md)：**M-01 已关闭**，其他未解决问题没有被本次发布静默关闭。

## 验证摘要

| 检查 | 结果 | 证据 |
|---|---|---|
| 最终 `cd agent-kit && npm test` | **29/29 通过**（原 26 项保持通过 + 3 项兼容性单测） | [test-output/full-npm-test.log](test-output/full-npm-test.log) |
| 旧稳定引擎运行新 M-01 测试 | 4 失败/2 通过（证明测试指向旧缺陷） | [test-output/cooldown-tests-on-stable-tag.log](test-output/cooldown-tests-on-stable-tag.log) |
| Chrome 159 headless 冒烟（CDP，临时 profile） | **26/26 检查通过**；0 uncaught exceptions / 0 console error / 0 error log / 0 network failure | [browser-smoke/browser-smoke-results.json](browser-smoke/browser-smoke-results.json) |
| 浏览器流程 | 加载 → DOM 加减编军（8 枪骑/敌方 CPU）→ 开战 → 军令「4 骑兵包抄」→ 玩家枪骑实际进入加速并命中 → 暂停时 tick 不变 → 4× 倍速 → 正常结束（phase=`result`）→ 生成战录并落盘 → 重演结束 `verifyReplay=true` → 刷新后记录仍在，再次进入重演并校验通过 | 同上；具体 tick 与 outcome 以结果 JSON 的 `battleEnd` 为准；7 张截图见 [browser-smoke/](browser-smoke) |
| 旧/未知/不兼容战录兼容性 | 身份未知旧记录：详情警告 + 重演/时间线禁用 + `startReplay=false`；不兼容记录：同样阻断并显示差异；操作与刷新不改写 localStorage；导出保留旧身份/账本 | 结果 JSON 的 `legacyRecordUi`、`legacyRecordExport`、`incompatibleRecordUi`、`checks`；截图 `06`/`07` |
| 归档完整性 | 旧 `stages/MANIFEST.sha256` 仍应 0 mismatch；D2.1 证据清单更新至本发布内容 | `node stages/verify_manifest.mjs`、`node stages/D2.1/scripts/verify_manifest.mjs` |

浏览器冒烟由仓库内 [`scripts/browser_smoke.mjs`](scripts/browser_smoke.mjs) 执行：本地静态 HTTP
服务 + 临时 Chrome profile，不接触用户浏览器资料。旧/不兼容两份记录是**冒烟脚本在隔离
profile 中由新记录克隆的控制组**（仅用于测试，不进入任何比赛或仓库历史成绩）；测试后
localStorage 的原字节保持不变。浏览器检查覆盖新战录规则身份/导出、经历刷新加载后的当前
可重演性。

## 规则边界与历史数据

- 旧 C/D1 成绩继续属于旧规则，不修改、不重算、不混排。D2.1 规则的新结果只能与同规则身份
  结果比较；`rules.baselineTag` 指向修复基点旧标签是身份语义，不表示新标签不存在。
- 稳定标签 `stable-2026-12-15-b-c-d1` 保留原提交和归档 manifest；新标签只追加 D2.1 的
  验收修复、兼容保护及发布证据。没有强制推送、移动或删除旧标签。
- 无新增工程 ZIP；Git 提交与带哈希的 stage evidence 是交付物。

## 尚未解决 / 停止位置

- 未关闭事项见 [`ISSUES.md`](../../ISSUES.md)：M-02 同灭裁决、M-03 首次决策文档、M-04
  `prioritize` 丢弃坐标等机制/文档问题未动；工程/设计候选未进入本轮。
- 未做 D2.1 规则的新 80 场重赛、历史联赛重跑、总体胜率/平衡结论或浏览器人工试玩；本次
  浏览器冒烟覆盖发布前必须路径，未做视觉像素级回归。
- **停止在 D2.1 正式发布；未启动 D2.2。**
