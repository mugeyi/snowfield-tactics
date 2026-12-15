# D2.2 证据索引 — M-02 双方普通部队同时全灭

状态：**已通过独立评审并正式发布为 `stable-2026-12-15-d2.2`**。验收提交
`c17615edab959a2d4ecf9d16ba1b46b1bfe301e0`，独立评审结论“通过（Accepted for release）”、
阻塞问题0；项目负责人明确批准发布。唯一非阻塞英文翻译遗漏已在发布收尾补齐（见
[RELEASE_NOTES.md](RELEASE_NOTES.md)）。开发分支 `feature/d2.2-mutual-elimination`，
基于 `main@bc8c967c808a59f0b454db5e31ad2763cadf66d0`；战斗行为对照/来源基线是 D2.1
稳定标签 `stable-2026-12-15-d2.1`（`372464d44d79b10063b34bed84492c021f0d6bf1`），
**不改写为 D2.2 发布标签**。

## 文档

| 文件 | 内容 |
|---|---|
| [REPORT.md](REPORT.md) | D2.2 开发报告：根因、修复、测试、前后对照、身份、浏览器验证、限制 |
| [M02_RULE_CHANGE.md](M02_RULE_CHANGE.md) | M-02 规则定义、完整 tick 语义、终局优先级和最小代码变更 |
| [RELEASE_NOTES.md](RELEASE_NOTES.md) | D2.2 正式发布说明：验收入口、负责人批准、版本冻结、翻译补齐、发布检查与证据 |
| [MANIFEST.sha256](MANIFEST.sha256) | `stages/D2.2/` 证据文件的 SHA-256 清单（自身除外） |

## 原始与派生证据

| 路径 | 内容 |
|---|---|
| [`raw/before/m02-d2.1.json`](raw/before/m02-d2.1.json) | **D2.1 旧规则完整 evaluator JSON**（由改动前实际代码运行）：引擎 `victory/player`，evaluator `draw/hp-threshold`，`outcome.conflict:true`，`primarySource:"evaluator"`。 |
| [`raw/before/m02-d2.1-observations.json`](raw/before/m02-d2.1-observations.json) | 同场景逐 tick 观察：tick25 两军各1存活；tick26 双方真实箭矢各命中1次后同时为0、引擎结果 `victory`。 |
| [`raw/before/m02-d2.1-mirrored.json`](raw/before/m02-d2.1-mirrored.json) | D2.1 的镜像策略组（candidateSide player/enemy）：两场 `engineResult.winner` 都是 `player`，均 conflict。 |
| [`raw/after/m02-d2.2.json`](raw/after/m02-d2.2.json) | **D2.2 修复后完整 evaluator JSON**：`engineResult draw`，`evaluatorResult draw/both-armies-wiped`，`outcome winner draw, endReason both-armies-wiped, primarySource engine, conflict false`，`hpDecision.usedByEvaluator false`。 |
| [`raw/after/m02-d2.2-observations.json`](raw/after/m02-d2.2-observations.json) | 修复后同场景观察：tick25 各1存活；tick26 双方真实箭矢命中后同灭并立即正常结束。 |
| [`raw/after/m02-d2.2-mirrored.json`](raw/after/m02-d2.2-mirrored.json) | D2.2 镜像两场均引擎 draw、evaluator `both-armies-wiped`、conflict false；summary w0/d2/l0。 |
| [`raw/before/non-m02-d2.1.json`](raw/before/non-m02-d2.1.json)、[`raw/after/non-m02-d2.2.json`](raw/after/non-m02-d2.2.json) | 3 个已有确定性非 M-02 场景各重复2次的前后完整结果；行为摘要相同、重复摘要相同、版本化 resultDigest 不同。 |
| [`analysis/evidence-summary.json`](analysis/evidence-summary.json) | 上述对照的紧凑机器可读摘要（M-02 字段前后对照、镜像摘要、非 M-02 行为摘要/resultDigest 对比）。 |
| [`analysis/source-identities.json`](analysis/source-identities.json) | D2.2 变更源码/测试/fixture/当前文档与保留历史文件的 canonical-LF SHA-256。 |
| [`test-output/full-npm-test.log`](test-output/full-npm-test.log) | D2.2 验收时完整 `npm test`：**43 tests, 43 pass, 0 fail**。 |
| [`release-evidence/full-npm-test.log`](release-evidence/full-npm-test.log) | 发布收尾（补齐英文翻译并添加1项翻译覆盖测试后）完整 `npm test`：**44/44**。 |
| [`release-evidence/translation-check-results.json`](release-evidence/translation-check-results.json) | 发布收尾的真实 Chrome 中英文切换检查：6/6，通过结果页与 review 的英文同灭原因显示，并验证切回中文；3张截图、0浏览器错误。 |
| [`release-evidence/`](release-evidence) | 发布检查日志：翻译检查原始 JSON、中/英文结果截图、全量测试日志、Chrome stderr。 |
| [`test-output/new-m02-tests.log`](test-output/new-m02-tests.log) | 新增 M-02、历史证据保护、D2.2 版本身份与网页/无头 parity 的定向测试输出。 |
| [`test-output/cli-smoke.log`](test-output/cli-smoke.log) | `tools/run-match.mjs` 实际输出显示 `snowfield-tick-exact v1.2.0`。 |
| [`browser-smoke/browser-smoke-results.json`](browser-smoke/browser-smoke-results.json) | Chrome 159 headless (CDP、临时 profile) 真实浏览器结果：**32/32 checks**，四类捕获错误数组均为空；步骤明细与截图索引。 |
| [`browser-smoke/`](browser-smoke) | 9 张 PNG 截图、结果 JSON、运行输出与 Chrome stderr（含 `08-m02-draw-result.png`、`09-m02-draw-review.png`）。 |
| [`scripts/browser_smoke.mjs`](scripts/browser_smoke.mjs) | 可复现浏览器冒烟，含受控 M-02 浏览器场景与正常 D2.2 战录重演（重跑请传独立输出目录，避免覆盖验收证据）。 |
| [`scripts/release_translation_check.mjs`](scripts/release_translation_check.mjs) | 发布收尾的中英文切换/同灭原因显示检查，仅写入 `release-evidence/`。 |
| [`scripts/repro_m02.mjs`](scripts/repro_m02.mjs)、[`scripts/non_m02_regression.mjs`](scripts/non_m02_regression.mjs)、[`scripts/summarize_evidence.mjs`](scripts/summarize_evidence.mjs)、[`scripts/hash_sources.mjs`](scripts/hash_sources.mjs) | 生成原始证据、前后回归摘要和哈希的脚本。改动前 raw 文件在修改代码前生成，之后未重写。 |
| [`scripts/verify_manifest.mjs`](scripts/verify_manifest.mjs) | `node stages/D2.2/scripts/verify_manifest.mjs` 校验本目录 manifest。 |

## 当前身份与关键保护

- Rules: `snowfield-tactics-headless` / `d2.2-m02`；engineVersion `d2.2`；baselineTag
  `stable-2026-12-15-d2.1`；baselineCommit `372464d44d79b10063b34bed84492c021f0d6bf1`；
  evaluator `snowfield-tick-exact` v1.2.0；result schema 与 Agent V1/V2 不变。
- 无头引擎 canonical-LF SHA-256 `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e`；
  evaluator `22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd`；
  loader 未变 `f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112`。
- 新 D2.2 浏览器战录及导出带新四字段规则身份；D2.1 战录（`d2.1-m01`）是 `incompatible`，
  无身份旧战录是 `unknown`，都保留战果/账本/生命曲线/导出但限制确定性重演。旧记录不被升级、
  改写或删除；没有历史多版本引擎加载器。
- `agent-kit/test/fixtures/baseline-traces.pre-d2.2.json`、`d2.1-rule-reference.json`、
  `d2.1-m02-conflict.json` 以及更早的 `.pre-d2.1.json` 保留；`d2.1-m02-conflict.json` 是 D2.1
  旧冲突的冻结历史证据，不能被当作 D2.2 当前预期。D2.2 新 golden 为 `baseline-traces.json` 与
  `d2.2-rule-reference.json`。
- 旧稳定标签、旧阶段 manifest、C/D1 结果、D2.1 报告/原始结果、管理归档原文均未修改。

## 复现入口

```bash
# 定向与完整自动测试
cd agent-kit && npm test

# 修复后 M-02 完整 evaluator JSON（请给临时输出路径，避免覆盖已归档 raw）
node stages/D2.2/scripts/repro_m02.mjs <result.json> <observations.json> [mirrored.json]

# 发布收尾翻译检查（只写 release-evidence，不改验收冒烟证据）
node stages/D2.2/scripts/release_translation_check.mjs
# 重新运行验收冒烟时请另给输出目录，避免覆盖已验收 browser-smoke
node stages/D2.2/scripts/browser_smoke.mjs <另一个输出目录>
node stages/D2.2/scripts/verify_manifest.mjs
```

**停止位置：D2.2 已正式发布；M-01、M-02 关闭；未启动 D2.3。**
