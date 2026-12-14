# D2.1 开发报告：稳定基线归档与 M-01 枪骑兵冲锋冷却修复

日期：2026-12-15（Asia/Shanghai）

**状态（2026-12-15 发布更新）：** D2.1 已通过独立评审，验收提交为
`a9685d6c73dd6004e1e0d70b2791c428e1fb1fba`；随后仅追加网页战录规则身份兼容性保护，并合并
`main`、发布稳定标签 **`stable-2026-12-15-d2.1`**。旧的
`stable-2026-12-15-b-c-d1` 标签、旧 C/D1 成绩与原始归档保持保留。本报告 §0–§7 保留验收时的
M-01 实现、证据与四场定向对照（当时完整测试为 26/26）；发布追加内容、兼容性测试与最终
29/29 见 [`RELEASE_NOTES.md`](RELEASE_NOTES.md)、[`COMPATIBILITY.md`](COMPATIBILITY.md) 与 §8。
未进入 D2.2。

D2.1 实现提交（代码、测试、身份与 fixture）：`69ea68ee6e0d4ee43f5395b6d50b9ba16aaebb20`。

## 0. 核心结论

1. **稳定基线已归档：** B 分支 `feature/b-trusted-evaluator` 已推送（`a85c1d48…`），并快进合并到
   `main`。main 经归档提交到 `fa586d34b81b5ec260431e214c0e939afab5a257`，已有注释标签
   `stable-2026-12-15-b-c-d1`。A/B/C/D1 必要成果、manifest、脚本、测试输出和证据在 `stages/`
   中；不会重复上传的完整工程 ZIP 见 §1.3。
2. **M-01 根因：** 每个存活 lancer 的 tick 在 `advanceChargeState` 和 `updateUnitCombat`
   各递减一次 `chargeCooldown`。冲击 tick 设置 5.5s 后又被 `updateUnitCombat` 立即减了一次；
   实测旧稳定引擎在该 tick 结束为 **5.466666667s**，并在冲击后第 **83** 个 tick 归零，而不是 5.5s。
3. **最小修复：** `updateUnitCombat` 中通用的重复递减已删除；`advanceChargeState` 保留
   每个 lancer tick 一次递减，并加入 1e-9 的浮点残差归零，确保 30Hz 下第 **165** 个后续 tick
   精确到 0。冲击 tick 以 5.5s 结束，下一 tick 才首次递减。`chargePhaseTime`、恢复时长、
   2.2s 拒马恢复、中断 0.7s 恢复、加速/冲锋条件和所有其他计时器均未改。
4. **验证：** 修复后 `npm test` **26/26 通过**（包括新增 6 个 M-01 测试和 2 个网页/无头规则一致性测试）。
   同一组 M-01 测试在旧稳定标签引擎上 **4 失败、2 通过**（通过的是初始 0 与中断恢复不变量）。
5. **小规模战术影响：** 按 C2 原始 `braces` 预先选出的 4 个高冲锋样本重跑；修复前摘要全部等于
   C2 原摘要，修复后结果摘要按预期属于新规则。4 场胜者和结束类型不变，战斗变长 57–190 tick，
   胜者 raw HP 差扩大；冲锋尝试/有效冲击方向和数量不一致，拒马 5/4/5/2 次降为 1/0/0/0 次，
   枪骑存活有的变差（2→0）有的变好（2→7）。**这不是胜率或平衡结论**，只证明规则修复生效且行为
   变化是可观察的。详见 §5。

## 1. 第一部分：稳定基线归档

### 1.1 推送前核对与合并

- 推送前 `git ls-remote origin` 只有 `main@bd1f259…`，没有远端标签或 B 分支；本地 B 分支与
  `a85c1d48…` 一致，工作区干净。仓库为公开仓库（GitHub API `private=false`），默认 main。
- `feature/b-trusted-evaluator` 的提交为 `c6f0a69`、`a85c1d4`；main 从 `bd1f259…` 正常
  **fast-forward** 到 `a85c1d48…`，没有冲突、没有强制覆盖。
- 之后在 main 建立归档提交：
  - `c320e93` Archive accepted A/B/C/D1 deliverables for stable baseline
  - `e0d93bf` Pin LF line endings for archived evidence hashes
  - `fa586d34b81b5ec260431e214c0e939afab5a257` Preserve archived evidence bytes and include stage logs
- 注释标签 **`stable-2026-12-15-b-c-d1`** 指向 main `fa586d34…`。标签对象为
  `29436bcf6d54c97c1ea7aaf8304cc75e52ff2d5e`；命名和版本含义见仓库根
  [`STABLE_BASELINES.md`](../../STABLE_BASELINES.md)。它是阶段维护基线标签，不是 semver 包发布。
- 推送命令为普通 `git push origin feature/b-trusted-evaluator main refs/tags/stable-2026-12-15-b-c-d1`；
  没有 force。推送后远端确认：
  - `refs/heads/main` = `fa586d34b81b5ec260431e214c0e939afab5a257`
  - `refs/heads/feature/b-trusted-evaluator` = `a85c1d48f3379adf743638c7644902ec936369b3`
  - `refs/tags/stable-2026-12-15-b-c-d1` = 上述注释标签，解引用为 `fa586d34…`

### 1.2 归档内容

完整地图在 [`stages/README.md`](../README.md)：

- **A 阶段：** 接手审阅、审阅补充、问题登记、最小评测修复方案、定向验证计划；以及
  `stages/evidence/` 的 RERUN-01/02/03、历史摘要和精确 tick 证据。
- **B 阶段：** B 交付报告、`stages/b-stage/` 补丁、baseline/fixture、raw 日志、targeted verification
  和历史 manifest；`scratch` 不复刻。
- **C 阶段：** C 报告、`stages/c-stage/` 的冻结 80-case manifest、脚本、C1/C2/C3 完整 evaluator JSONL、
  派生表、C2 时间线/最终兵种只读诊断、日志。
- **D1：** D1 报告、`stages/d1-stage/` 的只读诊断 manifest/结果、D1 发现、反事实临时副本/结果和脚本。
- 根 `README.md` / `README.zh-CN.md` 增加归档入口；根 `STABLE_BASELINES.md` 定义标签。
- **没有重跑 C/D1 比赛**；只是复制和哈希已有原始文件。C 原始 manifest、结果内容未改。

### 1.3 排除项、链接规范化与完整性

- **不上传重复完整工程备份：** 排除了
  `c-stage/packaging/B阶段完整交付材料_20261214.zip`（4,336,522 字节，
  SHA-256 `43880c92e1c6fb27bf85147d781535530f25382b7dc3af07d7ca3ed6021412fc`）。
  它包含整份 repo 快照，与本仓库和 `stages/b-stage` 重复。原 ZIP 仍在审阅工作区未动；
  归档中 C 报告的三处 ZIP 链接改指
  [`stages/c-stage/packaging/B_STAGE_PACKAGE_EXCLUDED.md`](../c-stage/packaging/B_STAGE_PACKAGE_EXCLUDED.md)。
- **D1 大型原始轨迹：** 12 个 JSONL（快照/伤害事件/命令历史）压成一个
  [`stages/d1-stage/d1-traces-raw.zip`](../d1-stage/d1-traces-raw.zip)，1,233,489 字节，
  SHA-256 `b720f6c75b40eefebc036b37ce1d215c9b2034e544d64f68f89b3ba8c14220ae`；
  恢复命令和逐文件原哈希保留在归档 README 和 D1 manifest。zip 不替代原 manifest，只改变交付包装。
- **原报告正文不改：** 仅将指向本地审阅工作区 `repo/...` 的超链接目标改为冻结提交的 GitHub
  blob URL（A 文档用 `bd1f259…`，B/D1 用 `a85c1d4…`），`evidence/README.md` 同步一处；
  原报告与归档副本 SHA-256 差异记在 `stages/provenance.json`。原始文件仍在审阅工作区。
- **归档完整性：** `stages/MANIFEST.sha256` 对 194 个归档文件（含 A/B/C/D1 报告与证据，不含自身）
  给出 SHA-256；`node stages/verify_manifest.mjs` 在本地和全新 clone 均返回
  `mismatches:0`。归档使用 `.gitattributes` 的 `-text` 保留原字节（包括 CRLF/mixed），避免
  跨平台 checkout 改变哈希。该检查只涉及归档，不改规则。
- **敏感信息检查：** 对 `stages/` 文本/代码/日志进行 token、私钥、password/secret/api-key 模式扫描，
  未发现命中；没有上传凭证、临时文件、缓存或本地环境配置。历史日志保留了审阅工作区的
  文件名/路径（无凭证）；不做静默改写以保持证据字节。

### 1.4 GitHub Pages

推送 main 后 GitHub Actions `pages build and deployment`（run `49341572570`）针对
`fa586d34…` 完成，结论 `success`；`https://mugeyi.github.io/snowfield-tactics/` 返回 HTTP 200，
页面包含 Snowfield 内容。网页版规则在 D2.1 分支同步修复，未合并到 main，因此该 Pages 仍是稳定
基线的网页版（旧冷却规则）；D2.1 网页只存在于开发分支，不是已发布版本。

## 2. M-01：源码事实与修复

### 2.1 修复前的实际行为

旧规则下 lancer 存活 tick 的路径（`agent-kit/sim/game.js`，网页内联相同）：

1. `updateUnits` 调 `advanceChargeState`，首行 `Math.max(0, chargeCooldown - dt)` 减一次；
2. 进入 `impact` 后 `processChargeImpact` → `completeChargeImpact` 设 `chargeCooldown=5.5`；
3. 同一 tick 末尾的 `updateUnitCombat` 又执行 `Math.max(0, (chargeCooldown||0)-dt)`。

因此旧引擎在冲击 tick 结束时已经是 **5.466666667s**；之后每存活 tick 两次递减，旧稳定引擎的
真实单枪骑轨迹在冲击后 **83 tick** 就归零（约 2.77s），而恢复相位需到冲击后 41 tick 才结束。
这使“冷却归零”比 5.5s 早了约 82 tick，而重冲锋还受恢复/军令/目标/距离约束。

### 2.2 最小改动

在 [`agent-kit/sim/game.js`](../../agent-kit/sim/game.js) 与
[`docs/index.html`](../../docs/index.html) 同步执行完全相同的最小变更：

1. **删除** `updateUnitCombat` 中通用的 `unit.chargeCooldown=Math.max(0,(unit.chargeCooldown||0)-dt);`
   一行（无其他调用方/读取方受影响；非枪骑单位原本只会被该行减 0）。
2. `advanceChargeState` 仍是唯一计时点，保留原有 `Math.max(0, unit.chargeCooldown-dt)`；
   紧随其后加 `if(unit.chargeCooldown<1e-9)unit.chargeCooldown=0;`，消除 165 个 `1/30`
   浮点残差导致的额外一 tick 延迟。
3. `completeChargeImpact` 的 5.5 赋值增加边界注释：它发生在当前 tick 的 advance 之后，故冲击
   tick 以 5.5 结束，第一次递减在下一 tick。

**没有改变**：`chargePhaseTime` 初始 1.35s、正常恢复、拒马 2.2s、中断/脱靶 0.7s、加速阈值、
冲锋触发距离、`chargeImpacts`/`chargeAttempts` 语义、其他单位、其他冷却或计时器、兵种数值、
Agent 策略和残局规则。`original/` 未修改。页面对应三个函数的完整函数体与无头版逐字一致
（仅做换行规范化），由 `web-engine-rules-parity.test.mjs` 断言。

### 2.3 修复后语义（锁定）

- 新生成 lancer：`chargeCooldown=0`、`chargePhase='ready'`，无开局等待。
- 冲击 tick **T** 结束：`chargeCooldown=5.5`、`chargePhase='recovering'`、`chargePhaseTime=1.35`
  （拒马 2.2）；该 tick 不再递减。
- T+1、T+2、…：每存活 tick 恰好一次减 `1/30`；T+40 仍 recovering，T+41 ready；
  T+164 仍大于0，**T+165 精确为 0**，可在同 tick 的 `advanceChargeState` 内、若军令为
  charge/flank、目标存活且距离 >7m，则进入 accelerating。冷却 >0 时即使其他条件具备也不可。
- 中断冲锋（从加速/冲锋中改令）：进入 recovering 0.7s，**不设** 5.5 冷却；死亡后
  `advanceChargeState` 不再运行，计时器冻结、不再发起冲锋。
- 拒马/受阻仍经过 `completeChargeImpact`，同样设一次 5.5s，并由后续逻辑覆盖恢复时长为 2.2s。

### 2.4 真实单 lancer 前后轨迹

独立的最小确定性场景（1 lancer vs 1 静止持守 sword，seed 12345，测试用手动控制；先发 charge，
首次 impact 后发合法 move 拉远并观察计时；冷却归零且距离>7 后再次合法 charge）：

[`raw/single-lancer-trajectory-before.json`](raw/single-lancer-trajectory-before.json)
与 [`raw/single-lancer-trajectory-after.json`](raw/single-lancer-trajectory-after.json)
保存逐 tick 的相位、冷却、恢复计时、尝试/冲击次数、HP、位置、速度、目标距离。摘要：

| 量 | 修复前稳定引擎 | D2.1 修复后 |
|---|---:|---:|
| 首次 impact tick | 395 | 395 |
| impact tick 结束时 cooldown | **5.466666667** | **5.5** |
| cooldown 首次归零（相对 impact） | **+83 tick**（tick 478） | **+165 tick**（tick 560） |
| recovering→ready（相对 impact） | +41 tick（tick 436） | +41 tick（tick 436） |
| 再次合法 charge 发令 | tick 688（其他条件主导） | tick 688（其他条件主导） |
| 下一次 accelerating | tick 689 | tick 689 |
| 原始引擎 game.js 规范 LF hash | `774d85d4…` | `17aeaa8f…` |

该轨迹中实际再次加速的 tick 相同，因为最小场景的距离>7 条件到 tick 688 才满足；修复前的计时器
早在 478 已经归零。实际对局的较短兵种间隔见 §5（修复前有三个案例在冲击后 83 tick 再次尝试）。
**冷却归零的 83→165 tick 差异是本次规则语义变化的直接轨迹证据；不能把“实际再加速 tick 相同”
误读为修复无效。**

## 3. 规则身份与版本区分

身份定义见 [`agent-kit/RULES_IDENTITY.md`](../../agent-kit/RULES_IDENTITY.md)，
编排后的结果字段由 evaluator 的 `rules` 对象报告：

| 轴 | 稳定基线（tag `stable-2026-12-15-b-c-d1`） | D2.1 branch `feature/d2.1-lancer-cooldown` |
|---|---|---|
| 引擎实现 | game.js canonical hash `774d85d48c28da6d3db02a4ed593c800bc38f1409761b38af760205ed00daae4` | 同名头文件；M-01 变更后 hash **`17aeaa8fd07f6c720c8f3ad532428c0fba555198f1f69e8257aab873177cbb73`**；`engineVersion: d2.1` |
| 规则身份 | `snowfield-tactics-headless`，baselineCommit `bd1f259…`，无 rulesVersion | `id: snowfield-tactics-headless`, `version: d2.1-m01`, `engineVersion: d2.1`, `baselineTag: stable-2026-12-15-b-c-d1`, `baselineCommit: fa586d34…` |
| 评测器 | `snowfield-tick-exact` **v1.0.0** | `snowfield-tick-exact` **v1.1.0**（追加身份字段；裁决/停止/隔离逻辑不变；canonical hash `ff5f3301f095cebbea206cfe8ea63ddbf481b0070ec71505e264997026118863`） |
| Agent 协议 | `snowfield-agent` v1/v2 | **不变**：`snowfield-agent` v1/v2；`protocolVersion` 数值、策略文件均未改 |
| 结果 schema | `snowfield-eval-result/1` | `snowfield-eval-result/1`，仅追加上述 identity 字段 |

**不同规则关系：** 旧 tag 保留旧规则/旧结果；D2.1 的结果不能并入旧 C/D1 成绩，也不能用
resultDigest 直接跨版本比较。D2.1 中 `resultDigest` 变化同时来自 M-01（实际模拟变化）和
evaluator v1.1 的元数据/哈希变化；判断规则变化本身要看重跑的轨迹与 `rules.version`，而不是
只看 digest 是否不同。本文 §5 修复前摘要等于旧 C2 digest、修复后为新的 identity，正是预期行为。

## 4. 测试与既有 fixture

### 4.1 命令与结果

```bash
cd agent-kit
npm test
```

- **修复后完整套件：26/26 pass，0 fail**；日志
  [`test-output/full-npm-test.log`](test-output/full-npm-test.log)。包含原有 evaluator contract/
  isolation/parity、6 个新 M-01 定向测试、2 个 web/headless parity 测试。
- **改动前稳定分支基线：18/18 pass**（旧规则/旧 fixture），日志
  [`test-output/stable-baseline-tests.log`](test-output/stable-baseline-tests.log)。
- **新 M-01 测试在旧稳定引擎上：4 fail、2 pass**，日志
  [`test-output/cooldown-tests-on-stable-tag.log`](test-output/cooldown-tests-on-stable-tag.log)。
  失败的正是：impact 结束值/单次递减/165 tick/重冲锋、冷却门控、拒马路径、死亡冻结；
  通过的是初始 0 和中断恢复不变量（旧代码在这两点原本就正确）。因此测试确实指向本修复，
  不是只在新代码上碰巧通过。
- **网页/无头一致性：** [`test-output/web-engine-parity.log`](test-output/web-engine-parity.log)
  2/2 pass；提取 `advanceChargeState`/`completeChargeImpact`/`updateUnitCombat` 三个完整函数，
  对 `docs/index.html` 与 `agent-kit/sim/game.js` 做换行规范化后逐字相等；两边都恰有一个
  cooldown 递减、一个浮点归零点、一个 5.5 赋值，且重复行数为 0。
- 新测试文件：
  [`agent-kit/test/lancer-charge-cooldown.test.mjs`](../../agent-kit/test/lancer-charge-cooldown.test.mjs)
  与 [`web-engine-rules-parity.test.mjs`](../../agent-kit/test/web-engine-rules-parity.test.mjs)。

### 4.2 覆盖矩阵

| 验收点 | M-01 测试 |
|---|---|
| 初始冷却为0、可立即加速 | `initial charge cooldown is zero...` |
| 冲击后设 5.5（含冲击 tick 不减） | `impact sets 5.5s...`；braced 测试 |
| 单 tick 递减量 | 同测试逐 tick 断言 5.5−k/30 |
| 冷却归零时间 | T+164 >0，T+165 ===0 |
| 冷却期间不能重新发动 | 独立 state-gate 测试：冷却>0 的 29 tick 中始终 ready/attempts0 |
| 冷却结束且其他条件满足后可再加速 | 轨迹测试在距离>7 且归零后发 charge，下一 tick attempts2/ accelerating |
| 恢复相位 | T+40 recovering，T+41 ready；cooldown 继续正常下降 |
| 拒马/受阻 | braced impact 仍 braces=1、5.5、2.2s 恢复；递减仍每 tick 一次 |
| 中断冲锋 | charging 中断→0.7s recovering、不设冷却；恢复 ready 后 cooldown仍0 |
| 死亡边界 | 死亡后 cooldown 冻结、attempts 不再增长 |
| 网页/无头一致性 | 三个函数逐字一致 + 两处源码单递减不变量 |

### 4.3 旧 fixture 保留与有意差异

测试 fixture 变化是**有意且已声明**的，没有静默覆盖：

- 旧 `baseline-traces.json` 重命名为
  [`baseline-traces.pre-d2.1.json`](../../agent-kit/test/fixtures/baseline-traces.pre-d2.1.json)
  （canonical-LF hash `520d825a…`）；旧 `prototype-reference.json` 重命名为
  [`prototype-reference.pre-d2.1.json`](../../agent-kit/test/fixtures/prototype-reference.pre-d2.1.json)
  （`372789b6…`）。两者内容保持旧规则。
- 新 [`baseline-traces.json`](../../agent-kit/test/fixtures/baseline-traces.json) 与
  [`d2.1-rule-reference.json`](../../agent-kit/test/fixtures/d2.1-rule-reference.json)
  由 [`generate-d2.1-fixtures.mjs`](../../agent-kit/test/fixtures/generate-d2.1-fixtures.mjs)
  从修复后的 tick-exact evaluator 生成。fixture README 列明原/新值。
- 典型有意差异：seed 991200 Apex vs MiniMax 旧规则 60s HP 显示 3332/1245、存活40/16；
  旧 120s 在 tick2316 以全灭结束、hp3147/0、存活39/0。新规则 60s 为 4055/2169、43/20；
  120s 的该场不再提前结束，到 3600 cutoff 为 3481/517、37/6，胜者仍 player。
  seed357108 Muse0.7.0 vs Apex 60s 的胜者/四舍五入 HP/存活不变，但中间状态从 tick600 起不同。
- `evaluator-contract.test.mjs` 两个测试的输入同步换为 D2.1 下仍成立的确定性场景（template
  自对弈 seed121 到 cutoff1800；seed124 在 tick1766 以 army wipe 提前结束），避免把旧规则
  下“seed991200 会在2316早停”的过期期望掩盖。原始意图（cutoff 精确边界、早停不补齐）
  保留不变。

## 5. 小规模战术影响评估

### 5.1 选择与可复核性

预先从 C2 中选 4 个高枪骑行为案例，按原 `combatStats.braces`：992101-player（5）、
992104-player（4）、992104-enemy（5）、992100-player（2）；覆盖 Apex 蓝/红、不同种子和结果
形态。保持相同策略文件、阵容、种子、阵营与 `native` (safetyTicks=9000) 模式，只重跑这 4 场：

- 修复前 `D2.1-before-*` 的 `resultDigest` 全部等于原 C2 摘要（4/4）。
- 修复后 `D2.1-after-*` 使用新规则/新 identity，摘要不同是预期；4 场均正常 `source=engine`，
  conflict=false、errors=0、rejected=0。
- 未重跑全部80场，未开始新联赛。修复前轨迹是补跑以取得旧规则下 C2 原始结果没有的枪骑事件；
  另有旧稳定 tag 可复现原结果。

### 5.2 主要指标（修复前 → 修复后）

| 案例 | tick | 胜者/结束 | player−enemy raw HP | 存活枪骑 P/E | 尝试 | 冲击 | 拒马 | 未拒马冲击 | 枪骑损失HP P/E |
|---|---|---:|---|---:|---:|---:|---:|---:|---|
| C2-minimax-2.0.0-992101-player | 2309→2366 | player / enemy-army-wiped（不变） | 2468.09→2497.59 | 0/0→0/0 | 24→24 | 17→12 | 5→1 | 12→11 | 1056/1056→1056/1056 |
| C2-minimax-2.0.0-992104-player | 2256→2446 | player / enemy-army-wiped（不变） | 2453.78→2638.01 | 2/0→0/0 | 28→29 | 20→23 | 4→0 | 16→23 | 919.55/1056→1056/1056 |
| C2-minimax-2.0.0-992104-enemy | 2350→2471 | enemy / player-army-wiped（不变） | −3063.43→−3173.97 | 0/4→0/6 | 30→36 | 24→18 | 5→0 | 19→18 | 1056/687.48→1056/437.31 |
| C2-minimax-2.0.0-992100-player | 2363→2516 | player / enemy-army-wiped（不变） | 2585.93→2943.19 | 2/0→7/0 | 31→30 | 22→19 | 2→0 | 20→19 | 923.69/1056→526.50/1056 |

**观察：** 在这4个预设样本中，胜者与结束类型均保持不变；修复后比赛变长（+57/+190/+121/+153 tick），
胜者的 raw HP 优势均扩大。尝试次数变化 0/+1/+6/−1；总冲击 17→12、20→23、24→18、22→19
方向不一致。拒马显著减少（2–5→0–1）。枪骑损失有的变差（992104-player 的 Apex 2→0 存活）、
有的变好（992104-enemy 对手存活4→6；992100-player 对手存活2→7），因此不能笼统说修复“削弱
枪骑”或“加强某策略”。这些是具体对局的机制后果，样本是按高拒马选的，不是随机样本，
**不能用来宣称胜率、平衡或显著性**。

### 5.3 冲锋间隔证据

从逐 tick 的真实事件计算（1 tick=1/30s；完整统计见
[`analysis/lancer-charge-comparison.md`](analysis/lancer-charge-comparison.md)）：

| 案例 | 修复前 冲击→下一尝试 最小/中位 (n) | 修复后 冲击→下一尝试 最小/中位 (n) | 修复前 冲击→冲击 最小/中位 (n) | 修复后 冲击→冲击 最小/中位 (n) |
|---|---|---|---|---|
| 992101-player | 492 / 497 (4) | 265 / 472 (5) | 583 / 600 (4) | 541 / 600 (2) |
| 992104-player | **83** / 346.5 (8) | **165** / 425 (9) | 111 / 413 (6) | 186 / 517.5 (8) |
| 992104-enemy | **83** / 336 (9) | **165** / 461 (7) | 147 / 365 (9) | 562 / 573 (3) |
| 992100-player | **83** / 235 (10) | **165** / 500 (11) | 177 / 380.5 (8) | 590 / 600 (5) |

修复前三个案例实际观察到冲击后 **83 tick（2.77s）** 就有下一次加速尝试；修复后最小为
**165 tick（5.5s）**，或在目标/军令条件更晚时更久（992101-player 的265）。这证明修复影响
真实对局的再冲锋节奏，不只是最小单测。注意：尝试→尝试间隔也被失败/中断尝试影响，因此报告
没有把它当作冷却下界；不同规则下轨迹本身改变，单个样本的间隔中位数不是因果估计。

### 5.4 异常

4 个修复后结果全部为正常 `engine` 终止、`conflict=false`，两个 Agent 的 `errors` 与
`rejectedCommands` 均为 0；没有 NaN、未结束、异常长度或新报错。C 原数据未改。未发现需要
扩大修复范围的新缺陷。

## 6. 已知问题/未处理事项与待决策

- **仅修 M-01。** 未动：同时全灭的裁决不一致（M-02）、V2 `prioritize` 坐标丢弃、
  主帅机制、首决策时刻、其他冷却、兵种价格/HP/伤害/速度、正式 Agent 策略、残局规则。
- **未验证范围：** 只重跑 4 场定向案例，不是80场全量重赛；没有正式胜率/平衡结论或置信区间。
  未做大范围浏览器人工试玩；网页规则一致性是源码函数级恒等 + 无头引擎测试 + 先前的静态
  Pages 可达性，不是视觉/人工试玩验收。
- **需要负责人决定：**
  1. 独立评审是否接受 D2.1 为新的官方机制基线；若接受，再决定是否/何时把该开发分支合并
     main、建立新的稳定标签（本轮未合并、未建 D2.1 标签）。
  2. 是否需要用新规则重新评估现役 Agent 的排名/复核旧成绩；旧记录仍属旧规则，不能混排。
  3. 是否进一步追查历史 M-02、prioritize 等已登记问题（不在本轮）。
- 反事实 D1 临时策略不是参赛策略；本轮没有改动或复用为正式策略。

## 7. 交付位置与复现（验收时）

- 仓库：<https://github.com/mugeyi/snowfield-tactics>
- 开发分支：`feature/d2.1-lancer-cooldown`（本轮独立评审用；尚未建正式 tag）
- 稳定基线：`stable-2026-12-15-b-c-d1` → main `fa586d34…`（详见根 `STABLE_BASELINES.md`）
- D2.1 报告：本文件 `stages/D2.1/REPORT.md`；证据索引：[`stages/D2.1/README.md`](README.md)
- D2.1 证据哈希清单：[`stages/D2.1/MANIFEST.sha256`](MANIFEST.sha256)（覆盖本目录所有证据文件）；
  16 个被改动源码/测试/fixture/文档的 canonical-LF 哈希在
  [`stages/D2.1/analysis/source-identities.json`](analysis/source-identities.json)。
- 受改动源码/测试/文档：
  `agent-kit/sim/game.js`、`docs/index.html`、`agent-kit/sim/evaluator.mjs`、
  `agent-kit/EVALUATORS.md`、`agent-kit/RULES_IDENTITY.md`、`agent-kit/package.json`、
  `agent-kit/test/evaluator-contract.test.mjs`、`agent-kit/test/evaluator-parity.test.mjs`、
  `agent-kit/test/lancer-charge-cooldown.test.mjs`、`agent-kit/test/web-engine-rules-parity.test.mjs`、
  `agent-kit/test/fixtures/*`（含 `.pre-d2.1.json` 与生成器）。

复现实验（从稳定的 D2.1 分支工作树）：

```bash
# 旧规则：检出 stable-2026-12-15-b-c-d1，复制新的 M-01 测试到 agent-kit/test 后运行
node --test test/lancer-charge-cooldown.test.mjs     # 4 fail / 2 pass
# 新规则（当前 D2.1 分支）
cd agent-kit && npm test                            # 验收时 26/26 pass
node ../stages/D2.1/scripts/analyze_lancer_compare.mjs
```

## 8. 验收后追加与正式发布

- 独立评审接受 M-01 修复，验收提交 `a9685d6c73dd6004e1e0d70b2791c428e1fb1fba` 保持不变，不调整
  冷却计时、数值、规则身份或评测器裁决。未重跑 80 场或历史联赛。
- 唯一追加行为是**网页战录规则身份兼容性保护**：新战录及导出 JSON 明确记录 `d2.1-m01` 规则
  身份；旧/未知/不兼容战录仍可查看与导出，但确定性重演被明确提示并限制；不改写或删除旧记录。
  说明与实现链接见 [`COMPATIBILITY.md`](COMPATIBILITY.md)。
- 最终自动测试 **29/29 通过**（原 26 项全部保持通过 + 3 项兼容性单测）；真实 Chrome 159
  headless smoke **26/26** 通过，逐项覆盖页面加载、编军、开战、军令、枪骑实际冲锋、暂停、4×
  倍速、正常结束并生成战录、新规则战录重演校验、旧/不兼容身份提示及 0 浏览器错误。证据见
  [`browser-smoke/browser-smoke-results.json`](browser-smoke/browser-smoke-results.json) 和
  [`test-output/full-npm-test.log`](test-output/full-npm-test.log)。
- 正式发布：D2.1 合并 `main`；保留旧标签和旧规则成绩，新标签
  `stable-2026-12-15-d2.1` 指向最终发布提交；更新 `STABLE_BASELINES.md`、活动问题登记
  `ISSUES.md`（关闭 M-01）及发布说明。**停止在已发布 D2.1，不进入 D2.2。**
