# D2.2 开发报告：M-02 双方普通部队同时全灭的终局一致性修复

日期：2026-12-15（Asia/Shanghai）

**状态（2026-12-15 正式发布更新）：已通过独立评审（Accepted for release）并由项目负责人批准，
正式发布为 `stable-2026-12-15-d2.2`。** 验收提交
`c17615edab959a2d4ecf9d16ba1b46b1bfe301e0`；开发分支
`feature/d2.2-mutual-elimination` 基于 `main@bc8c967c808a59f0b454db5e31ad2763cadf66d0`
（含管理文档归档），战斗行为来源/对照基线是 D2.1 正式稳定标签
`stable-2026-12-15-d2.1`（`372464d44d79b10063b34bed84492c021f0d6bf1`）。
本文保留 D2.2 验收时的开发报告和证据范围；发布收尾仅补齐一处英文翻译、增加相应检查/文档
与更新 manifest，不改变规则、evaluator裁决、协议或正式策略。见 [RELEASE_NOTES.md](RELEASE_NOTES.md)。
D2.2 实现提交：`e4533722851d267cc443c9b706df9fa5c810a345`；验收提交：
`c17615edab959a2d4ecf9d16ba1b46b1bfe301e0`。

## 0. 结论摘要

1. **根因已定位。** 旧 `checkBattleEnd()` 没有“双方普通部队同时清零”分支，并先检查
   `enemyAlive===0`；所以双方都为 0 时引擎固定判蓝方 `victory`。旧 evaluator 的两个单方全灭
   分支都要求另一方 `>0`，于是同灭落入 HP 差分支：`0−0=0<80` → `draw/hp-threshold`。
   二者 `winner` 不同，D2.1 的 `outcome.conflict` 为 true、主源为 evaluator；引擎原始结果是
   系统性的蓝方胜利。
2. **最小修复已落地。** 引擎在双方主帅存活、双方 `combatants` 均为 0 时于同一个完整 tick 的
   `checkBattleEnd` 立即判 `draw`；evaluator 在同样状态显式返回 `draw/both-armies-wiped`，
   不再落入 HP 阈值。两处网页/无头函数保持逐字一致。主帅阵亡优先级、单方全灭、HP 阈值、
   cutoff/native 时间规则、Agent 协议全部保持。
3. **实测一致。** 受控的双弓兵真实互射场景在同一个 tick 由真实箭矢各命中一次、双方普通部队
   同时归零。D2.1：引擎 `victory/player`、evaluator `draw/hp-threshold`、conflict=true；
   D2.2：引擎 `draw`、evaluator `draw/both-armies-wiped`、conflict=false、primarySource=`engine`、
   `hpDecision.usedByEvaluator=false`、`specialCases` 标记仍保留。
4. **自动与浏览器验证通过。** 完整 `npm test` **43/43**；真实 Chrome 159 headless 冒烟
   **32/32** 检查，0 uncaught exception、0 console error、0 error log、0 network failure。
   6 项 D2.1 枪骑冷却测试继续通过；3 个既有非 M-02 确定性场景前后行为摘要完全一致、各自
   重复运行结果一致（只有版本化身份/resultDigest 改变）。

## 1. 基线与改动范围

- 开发起点：`main=bc8c967c808a59f0b454db5e31ad2763cadf66d0`；工作区开始时干净。
- 远端核对：当时 `main` 与 `origin/main` 同为上述提交；`stable-2026-12-15-d2.1` 解引用到
  `372464d44d79b10063b34bed84492c021f0d6bf1`；`stable-2026-12-15-b-c-d1` 解引用到
  `fa586d34b81b5ec260431e214c0e939afab5a257`。没有非预期远端变化。
- 战斗行为对照基线：D2.1 标签所指提交的代码/输出；本分支只看授权范围内的 M-02 终局差异。
- 未修改：`original/`、`strategies/`、`reports/`、`management/`、`STABLE_BASELINES.md`、
  各历史 `stages/` 报告/manifest/raw，以及历史稳定标签。
- 只修改/新增本轮所需的引擎终局、evaluator、版本身份、网页战录身份与提示、相关测试/fixture、
  当前使用说明、`ISSUES.md` 的 M-02 状态和 `stages/D2.2/` 证据。

### 修改与新增文件

实现与现行说明：

- `agent-kit/sim/game.js`（`checkBattleEnd` 增加平局分支，同步网页）
- `docs/index.html`（同函数与中性终局文案；D2.2 当前规则标签及不再硬编码 D2.1 的提示；
  修掉兼容告警前“规则 规则…”的拼接重复）
- `agent-kit/sim/evaluator.mjs`（D2.2 M-02 裁决、身份 `1.2.0/d2.2/d2.2-m02`）
- `docs/assets/review-rules-compat.js`（当前战录身份切换到 D2.2 四字段）
- `agent-kit/EVALUATORS.md`、`agent-kit/RULES_IDENTITY.md`、`ISSUES.md`
- `agent-kit/package.json`（测试入口纳入新测试）

测试与 fixture：

- 新增 `agent-kit/test/m02-mutual-elimination.test.mjs`（M-02 主测试/矩阵，10 项）
- 新增 `agent-kit/test/d2.1-m02-history.test.mjs`（冻结历史证据保护，2 项）
- 修改 `agent-kit/test/evaluator-contract.test.mjs`、`evaluator-parity.test.mjs`、
  `review-rules-compat.test.mjs`、`web-engine-rules-parity.test.mjs`
- 保留并版本化 fixtures：`baseline-traces.json` → `baseline-traces.pre-d2.2.json`（原字节）；
  新增 D2.2 `baseline-traces.json`、`d2.2-rule-reference.json`、
  `generate-d2.2-fixtures.mjs`、`d2.1-m02-conflict.json`（D2.1 旧冲突的冻结原件）；
  更新 `fixtures/README.md`。D2.1 `d2.1-rule-reference.json`、generator 和更早的
  `*.pre-d2.1.json`、`prototype-reference.pre-d2.1.json` 未改。

证据：`stages/D2.2/`（见 [README.md](README.md) 与 `MANIFEST.sha256`）。

## 2. 根因与最小修复

### 2.1 旧规则的实际路径

- 无头 `checkBattleEnd`（D2.1 源码第 4307–4323 行；网页内联同段）先处理双方主帅，再依次：
  `else if(enemyAlive===0) endBattle("victory", …)`、
  `else if(playerAlive===0) endBattle("defeat", …)`。没有双零分支，因此双零先命中
  `enemyAlive===0` → 蓝方 `victory`。
- `decideEvaluatorOutcome`（D2.1 第 268–297 行）的两个单方全灭分支是
  `enemyAlive===0 && playerAlive>0` 和 `playerAlive===0 && enemyAlive>0`；双零时均不命中，
  继而计算 `diff=hpRaw.player-hpRaw.enemy=0`，经 `Math.abs(diff)<80` 返回 `draw`，原因
  `hp-threshold`。
- 旧 `outcome` 用 evaluator 的 draw 为 winner，因 winner 不同置 `conflict=true`、
  `primarySource="evaluator"`，但 `engineResult.winner="player"` 同时保留。任何以引擎原始结果
  为准的路径（或直接读取 `engineResult` 的调用方）会在同灭时得到蓝方胜，这是机制层的
  系统性偏置；仅把它留作“冲突”不满足规则要求。

### 2.2 引擎修复

`agent-kit/sim/game.js` 与 `docs/index.html` 的 `checkBattleEnd()` 同步加入且只加入：

```js
else if(enemyAlive===0&&playerAlive===0)endBattle("draw","两军士卒尽没，双方主帅各自收兵，此战不分胜负。");
```

它位于三个主帅阵亡分支之后、`enemyAlive===0` 单方胜利分支之前。`updateBattle(dt)` 的
`updateAI → updateAgents → updateUnits → updateProjectiles → checkBattleEnd` 顺序未动；
`checkBattleEnd` 本来就在完整 tick 末尾调用，因此是新状态真实生效点，不需要延迟检查、
改动伤害/死亡顺序或增加批量伤害机制。存活口径仍为原有 `combatants(side).length`，无新 HP
阈值。无头 `endBattle` 仍写 `game.engineResult={outcome,reason,tick,elapsed}`；无头结果仍是
引擎 `outcome/reason` 原值。网页内联原本不设这个 headless/评测专用字段，只把同一
`outcome/reason` 用于结果页显示；本轮没有改这个已有分工。

### 2.3 evaluator 修复

`decideEvaluatorOutcome` 现在按明确顺序：

1. 双方主帅均亡 → `draw / both-commanders-dead`；
2. 仅蓝方主帅亡 → `enemy / player-commander-dead`；
3. 仅红方主帅亡 → `player / enemy-commander-dead`；
4. 双方主帅存活且 `playerAlive===0 && enemyAlive===0` → `draw / both-armies-wiped`；
5. 仅红方普通部队清零 → `player / enemy-army-wiped`；
6. 仅蓝方普通部队清零 → `enemy / player-army-wiped`；
7. 原 HP 差 `<80` 判平/否则较高方胜 → `hp-threshold`。

结果组装逻辑未重写：`engineResult` 与 `evaluatorResult` 仍独立存在；
`outcome.conflict = engineResult.winner !== evaluatorResult.winner` 仍由实际比较产生，
**没有强制写 false**；`outcome.primarySource` 仍按原公式由归一化 winner 与终止来源决定；
`outcome.specialCases` 的 `simultaneous-noncommander-army-wipe` 判定条件没有删除；
`finalState.hpDecision.usedByEvaluator` 仍仅在确实使用 `hp-threshold` 时为 true。
完整规则/优先级说明另见 [M02_RULE_CHANGE.md](M02_RULE_CHANGE.md)。

## 3. 同一终局条件的 D2.1 / D2.2 实测对照

### 3.1 场景与完整 tick 证据

测试 fixture 放在 `stages/D2.2/scripts/repro_m02.mjs`：双方各只有 1 个弓兵和 1 个主帅；
`noop` 测试策略、seed 12345、cutoff maxTicks=100、无其他单位。在第一个模拟 tick 的
`onTick` 观察钩子将两个最后弓兵置于 40m 间距、HP=1、`attackTimer=0`（测试用受控初始状态，
不是终局后修改结果），之后不注入伤害、不修改死亡/阶段。真实引擎在 tick2 让两箭同时发射，
两箭飞行 25 个 tick，在 **tick26** 同时命中彼此；箭矢命中处理、`killUnit`、`checkBattleEnd`
与 evaluator 结果组装全部是真实代码。

`raw/before/m02-d2.1-observations.json` / `raw/after/m02-d2.2-observations.json` 的相邻 tick：

- tick25：phase=battle，双方普通部队各 1，两人 HP=1、dead=false，双方 shots=1、hits=0，
  空中 2 支箭。
- tick26：双方普通部队各 0；两名弓手 dead=true、HP 为负；双方 hits=1、shots=1；箭矢清空；
  phase=`result`；两个主帅均存活。**没有等待额外 tick，也没有终局后篡改状态/结果字段。**

另外 `m02-mutual-elimination.test.mjs` 的直接 `loadGame` 测试在 tick1 前放好同样的初始状态，
得到真实箭矢 tick1 齐射、tick25 同灭、引擎立即 result 等价结论。两者的 1 tick 起点差来自
evaluator `onTick` 在第 1 tick 结束后才注入受控初始状态，不是规则差异。

### 3.2 完整 evaluator JSON 的字段对照

原始完整 JSON：`raw/before/m02-d2.1.json`（D2.1 改动前实际运行）与
`raw/after/m02-d2.2.json`（D2.2 当前运行）。核心结果：

| 字段/观察 | D2.1 旧规则（before） | D2.2 新规则（after） |
|---|---|---|
| `rules.version` / `engineVersion` | `d2.1-m01` / `d2.1` | `d2.2-m02` / `d2.2` |
| `evaluator.version` | `1.1.0` | `1.2.0` |
| `termination.source` / `actualTick` | `engine` / 26 | `engine` / 26 |
| `termination.completed` / `eligibleForStrength` | true / true | true / true |
| `engineResult.outcome` / `winner` | **`victory` / `player`** | **`draw` / `draw`** |
| `engineResult.reason` | “赤烬军阵已空，战场只剩风雪与残旗。” | “两军士卒尽没，双方主帅各自收兵，此战不分胜负。” |
| `evaluatorResult.winner` / `reason` | `draw` / **`hp-threshold`** | `draw` / **`both-armies-wiped`** |
| `outcome.winner` / `endReason` | `draw` / `hp-threshold` | `draw` / `both-armies-wiped` |
| `outcome.primarySource` | **`evaluator`** | **`engine`** |
| `outcome.conflict` | **true** | **false** |
| `outcome.specialCases` | `simultaneous-noncommander-army-wipe` | 同左，保留 |
| `finalState.survivors` | `{player:0, enemy:0}` | `{player:0, enemy:0}` |
| `finalState.commanders.*.dead` | 双方 false | 双方 false |
| `finalState.hpRaw` / `hpDecision.diffRaw` | `{player:0,enemy:0}` / 0 | 同左 |
| `finalState.hpDecision.usedByEvaluator` | **true** | **false** |
| `resultDigest` | `bcc8c2bb…`（完整见 raw） | `57188cfe…`（完整见 raw） |

D2.2 的 `outcome.conflict=false` 不是赋值硬编码：它等于实际比较
`engineResult.winner('draw') === evaluatorResult.winner('draw')`。专项测试还直接断言
`outcome.conflict === (engineResult.winner !== evaluatorResult.winner)`。
这两个 raw 是同一受控场景的“旧规则/新规则”真实执行快照，而非对字段的手工改写。

### 3.3 换边（镜像策略）

用 `runMirrored(candidateFile=noop, opponentFile=module-state-strategy)` 对 seed12345 运行
两个 candidateSide，目标仍是同一实测双弓互射场景：

- D2.1：两场 `engineResult.outcome='victory'`、`engineResult.winner='player'`、conflict=true；
  evaluator 都 `draw/hp-threshold`。虽然旧的 `outcome.winner` 主结论两者都是 draw，但引擎
  原始结果在 **两个 orientation 都偏向 player**；只看聚合 score=0.5 会隐藏这个偏置。
- D2.2：两个 orientation 均 `engineResult.outcome/winner='draw'`、evaluator
  `both-armies-wiped`、outcome draw/both-armies-wiped/primarySource engine/conflict=false；
  summary `n=2, eligible=2, w=0, d=2, l=0, score=0.5`。没有蓝方引擎偏置。

原始：`raw/before/m02-d2.1-mirrored.json`、`raw/after/m02-d2.2-mirrored.json`。

## 4. 边界矩阵和自动测试

### 4.1 全量自动测试

最终命令 `cd agent-kit && npm test`：**43 tests, 43 pass, 0 fail**，日志
[`test-output/full-npm-test.log`](test-output/full-npm-test.log)。原 29 项测试都继续执行并通过
（其中原来断言 D2.1 冲突的合同测试已改为 D2.2 当前行为；D2.1 冲突由新的冻结历史 fixture/测试
保护）；新增/加强 14 项：M-02 专项 10、历史保护 2、D2.2 网页/无头 parity 2。
6 项 M-01 枪骑冷却测试全部继续通过；原裁判/隔离/确定性测试全部通过。

### 4.2 真实箭矢集成与矩阵结果

“真实箭矢”指 `repro_m02` 场景的实际 `fireArrow → updateProjectiles → resolveAttack →
killUnit → checkBattleEnd → evaluator assemble`；控制矩阵用 `onTick` 在 tick1 后设置单位状态，
再让真实 tick2 的 `checkBattleEnd` 与 evaluator 组装运行（明确属于受控状态构造，不是自然随机
战斗；禁止把这两种等同为终局后修改结果）。测试结果：

| 条件 | 引擎结果 / evaluator 结果 | 额外断言 |
|---|---|---|
| 双方普通部队同灭，双方主帅存活 | draw / draw，reason `both-armies-wiped` | 完整字段表见 §3；actualTick=2/26 取决于注入点，无等待 |
| 同灭交换红蓝阵营（镜像） | 两个 candidateSide 均 draw / draw | 引擎 winner 均 draw，conflict=false；见 §3.3 |
| 仅蓝方普通部队全灭 | defeat（红胜）/ `player-army-wiped` | 非 M-02；引擎/evaluator 胜者一致 |
| 仅红方普通部队全灭 | victory / `enemy-army-wiped` | 非 M-02；一致 |
| 双方主帅阵亡（普通部队仍活） | draw / `both-commanders-dead` | 引擎原始文案仍主帅同亡；不误走 both-armies-wiped |
| 仅蓝方主帅阵亡且双方普通部队全灭 | defeat / `player-commander-dead` | 主帅优先覆盖 M-02 |
| 仅红方主帅阵亡且双方普通部队全灭 | victory / `enemy-commander-dead` | 同上 |
| 双方主帅及双方普通部队均阵亡 | draw / `both-commanders-dead` | 不误走 both-armies-wiped |
| 相邻 tick 可能先后全灭 | actualTick=25 立即 defeat | 实测：enemy 弓兵仍存活且仍1支蓝箭在飞（elapsed 0.8<duration 0.8333），下一 tick 不等；不产生 M-02 分支 |
| 同灭发生在 cutoff 截止 tick | mode=cutoff、maxTicks=26；source=engine、actualTick=26、completed=true | 保留引擎正常终局，不被外部 cutoff 覆盖 |
| native 正常触发同灭终局 | mode=native、safetyTicks=50；source=engine、actualTick=26 | 引擎正常结束，非 safety_limit |
| 无全灭正常时间裁决 | cutoff → hp-threshold / 原逻辑 | 普通场景不误触发 both-armies-wiped；既有 native/时间阈值测试继续通过 |
| HP 差严格小于/等于/大于 80（raw） | 79.9→draw；80→player；80.1→player；−79.9→draw；−80→enemy | 全部 hp-threshold、usedByEvaluator=true；未走 M-02 |

配套测试文件是 `agent-kit/test/m02-mutual-elimination.test.mjs`，另含已 `raw` 中完整 evaluator
重复运行的摘要一致性断言。M-02 集成测试从真实 `runMatch` 取得完整 result与 evaluator 结果
组装字段；`onTick` 观察钩子只做预置初始状态和只读观察，不在 `game.phase==='result'` 后修改
任何状态。

### 4.3 必要回归与确定性（少量非 M-02 案例）

脚本 `scripts/non_m02_regression.mjs` 在改动前后运行同样的 3 个既有确定性场景，各重复2次。
`behaviorDigest` 对 deterministic 结果（除 `evaluator`、`rules`、`resultDigest`）做 canonical
SHA-256，用于在身份变化的 D2.1/D2.2 之间比较真实行为：

| 场景 | 前后 termination / outcome / survivors | 行为摘要（前后相同） | 同规则重复2次 |
|---|---|---|---|
| `template-self-121-cutoff1800` | cutoff tick1800 / enemy / hp-threshold / 2 vs 26 | `24b0aa43…b8eb3e` | 两次一致 |
| `template-self-124-cutoff3600` | engine tick1766 / player / enemy-army-wiped / 26 vs 0 | `ec02d91a…269bd4` | 两次一致 |
| `muse070-player-apex-357108-cutoff1800` | cutoff tick1800 / enemy / hp-threshold / 27 vs 36 | `c36a4885…7fec0` | 两次一致 |

三个场景前后 `behaviorDigest` 完全相等；D2.2 的 `resultDigest` 与 D2.1 不同（身份/版本字段变），
各自规则内重复两次的 `resultDigest` 相等。明细见 `analysis/evidence-summary.json`、
`raw/before/non-m02-d2.1.json`、`raw/after/non-m02-d2.2.json`。**没有重跑 C 的80场或历史联赛，
这3个案例不构成总体强度/平衡结论。**

## 5. 版本身份、战录兼容与历史保护

### 5.1 新身份与源码哈希

- Rules ID：`snowfield-tactics-headless`；Rules Version：`d2.2-m02`；Engine Version：`d2.2`；
  Baseline Tag：`stable-2026-12-15-d2.1`；Baseline Commit：
  `372464d44d79b10063b34bed84492c021f0d6bf1`；
  Evaluator：`snowfield-tick-exact` v1.2.0；Result Schema：`snowfield-eval-result/1`；
  Agent Protocol：V1/V2 不变。
- 当前 canonical-LF SHA-256：`agent-kit/sim/game.js` =
  `2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e`；
  `agent-kit/sim/evaluator.mjs` =
  `22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd`；
  `agent-kit/sim/loader.mjs` 未变 =
  `f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112`。
- 网页 `docs/assets/review-rules-compat.js` 的 `CURRENT_IDENTITY` 与 evaluator 四字段一致；
  测试证明当前 D2.1 身份是 historical/incompatible，不会被标成 D2.2；官方 D2.1 标签/旧报告与
  D2.1 raw 都保持原值。

### 5.2 网页战录与提示

- D2.2 新战录顶层及导出 JSON 顶层/`battle` 写入 `rulesIdentity: {id, version:"d2.2-m02",
  engineVersion:"d2.2", baselineTag:"stable-2026-12-15-d2.1"}`；新规则下用现有身份精确匹配规则
  进入同版本确定性重演，当前记录在浏览器 smoke 实测 `replayEnded=true, verifyReplay=true`
  （重载前、重载后各验证）。
- D2.1 战录（四字段旧值）为 `incompatible`；无身份旧战录为 `unknown`。两者显示明确提示，
  主重演/时间线跳转禁用，直接调用 `startReplay` 返回 false 并不改变 `replayActive`；原始
  outcome、生命曲线、伤害账本、统计与导出保留，localStorage 原字节不被加载/浏览/刷新改写。
  测试用 D2.1 记录是 fresh D2.2 记录的受控身份副本（不是伪造历史比赛成绩）；真实旧身份
  判定由四字段严格比较保证。
- 已改掉现行网页中会误导的硬编码：当前规则动态显示 `D2.2 规则 · d2.2-m02`；未知提示不再
  写“当前 D2.1 规则”；`rulesIdentity` 字段说明改为“当前规则”；兼容说明 subtitle 不再出现
  “规则 规则…”拼接。D2.1 历史说明、D2.1 证据文档与其正确引用保留，没有批量替换历史文档。
- 不建设历史多版本重演引擎；旧记录只是查看/导出/兼容性提示保留。

### 5.3 历史保护

- `agent-kit/test/fixtures/baseline-traces.pre-d2.2.json` 原字节=`baseline-traces.json` D2.1
  （canonical SHA-256 `03f2bfad408a2f36b60ea900259a2f3f20b311e239a6859c2e10e0c042908855`）；
  `d2.1-rule-reference.json` canonical `fdea27ea…feba42` 保留；D2.1 generator 不改；
  更早 `.pre-d2.1.json` 等也保留。
- `d2.1-m02-conflict.json`（canonical SHA-256
  `390a5d05e2a9d757c23c153d5a77b632b009e700ace68488cda3a499656d64c1`）是 D2.1 旧冲突的完整
  evaluator 冻结原件（raw/before 对应副本一致）。历史测试显式标注“历史证据，不是 D2.2
  当前行为”；D2.2 测试断言的是当前新规则。旧 fixture 没有被改预期值以让新测试通过。
- 两个旧稳定标签对象与解引用提交未变；旧 `stages/MANIFEST.sha256` 194项仍可校验，旧 C/D1
  原始结果、D2.1 raw、管理交接稿及 management 历史快照未改；没有重写历史结果或把它们重标记
  为 D2.2。

## 6. 真实浏览器冒烟

工具：Chrome `159.0.8154.58` headless、CDP、临时 profile、本地静态HTTP；脚本
[`scripts/browser_smoke.mjs`](scripts/browser_smoke.mjs)，结果与截图
[`browser-smoke/`](browser-smoke)。最终 **32/32 checks**，`browserErrors`：
`exceptions=[]`、`consoleErrors=[]`、`logErrors=[]`、`networkFailures=[]`。

覆盖：

- 正常加载：标题、API、rules 模块 `d2.2-m02/d2.2`、无“当前 D2.1 规则”旧文案。
- 正常编军/开战/军令/倍速/暂停/枪骑冲锋：用 DOM 步进器把蓝方编为8枪骑，开始真实战斗，
  点军令按钮4（骑兵包抄），8名枪骑进入加速并出现真实冲锋命中；暂停600ms tick 不变；4×
  倍速按钮把 speed 设为4；战斗在本次运行 tick948 以正常 `defeat/红方胜` 结束（沿用既有手操
  smoke 场景，不是 M-02；胜负不是本轮结论）。
- 正常 D2.2 战录：生成/持久化、D2.2 identity/导出、通过 review 按钮进入同版重演，到
  `replayEnded` 且 `verifyReplay=true`；整页刷新后记录仍在、按钮可用并再次重演校验通过。
- 兼容性：在临时 profile 注入测试用 `unknown` 副本和 D2.1 `incompatible` 副本（原新记录
  不变）；刷新后完整保留，警告文案同时列旧/新规则，D2.1 版本保持 `d2.1-m01` 不回写；
  `startReplay` 返回 false、重演/时间线禁用，账本/曲线/导出保留，localStorage原字节不变。
- **受控 M-02 浏览器场景**：在本地真实页面用 API 启动双方各1个弓兵、1个主帅，1 HP、相距40m、
  两弓兵 timer 置0；由真实浏览器 animation loop 跑，tick25 双方箭矢命中后正常结束。
  结果页 `#result-title="和"`，`#result-subtitle="两军士卒尽没，双方主帅各自收兵，此战不分胜负。"`，
  `#result-controllers` 显示“平局”，战斗记录 outcome=`draw`、outcomeLabel=`平局`、双方
  commanders alive、survivors 0/0、shots/hits各1、durationTicks=25、rules D2.2；review
  结果显示规则 D2.2 与平局，导出带新身份。截图 `08-m02-draw-result.png`、
  `09-m02-draw-review.png`。

**M-02 浏览器记录的一个测试界限：** 该受控场景的 HP/位置/timer 是测试专用直接初始状态，
不属于战录录制的军令/种子重演输入；因此这条受控记录不在本 smoke 中做终局 `verifyReplay`
（UI 的当前身份重演入口可用是断言项）。正常玩法生成、未注入状态的 D2.2 战录已按上一段
完成重放校验；只有该受控 fixture 不宣称订单级可重放。这是测试注入的限制，不是规则或记录
身份 bug，也不会把该控制样本算作历史成绩。

## 7. 已知限制、未验证与停止边界

- 未搜索大规模随机自然同灭；主复现是受控初始状态后的真实箭矢同 tick 伤害/死亡，足够验证
  规则与 evaluator 完整链路，但不提供自然发生率。矩阵中多数正反例是受控状态构造，已与
  自然/真实箭矢链区分；实际对局中没有把终局后修改状态当验证。
- 未重跑 80 场 C 基线、历史联赛、全量平衡实验或所有旧策略；未发布新的总体胜率/强度结论。
  3个非M-02对照只证明所选样例没有非预期行为变化与同规则可重复。
- 未改 M-03、M-04、主帅指挥/建军/数值/残局强制进攻/赛制统一/协议/安全沙箱/CI/历史多版本
  回放/正式策略；M-02 在独立评审通过、负责人批准后已按 `ISSUES.md` 正式关闭。
- 浏览器是自动化 headless 冒烟，不是人工视觉/兼容全历史战录回归；未支持历史引擎重演是
  有意范围边界。旧 `sim/harness.mjs` frame 评测器按历史保留语义未改，不是当前 M-02 口径。
- 验收时无不通过项，无授权范围外阻塞。所有规则/评估实现变更都包含在验收提交 `c17615e…`；
  验收后仅由负责人授权的发布收尾合并 `main` 并创建正式 D2.2 标签。停止在 D2.2，不启动 D2.3。

## 8. 证据与复现

- 总索引：[stages/D2.2/README.md](README.md)
- 规则变更：[M02_RULE_CHANGE.md](M02_RULE_CHANGE.md)
- 原始 M-02：`raw/before/`、`raw/after/`；紧凑摘要：[analysis/evidence-summary.json](analysis/evidence-summary.json)
- 身份/哈希：[analysis/source-identities.json](analysis/source-identities.json)、[MANIFEST.sha256](MANIFEST.sha256)
- 全量自动测试：[test-output/full-npm-test.log](test-output/full-npm-test.log)；
  新增定向：[test-output/new-m02-tests.log](test-output/new-m02-tests.log)；
  CLI 身份：[test-output/cli-smoke.log](test-output/cli-smoke.log)
- 浏览器：[browser-smoke/browser-smoke-results.json](browser-smoke/browser-smoke-results.json) 及9张截图

复现原始步骤见 `scripts/` 中脚本的头部用法；复核前请用 `scripts/verify_manifest.mjs` 校验
该目录清单，不要覆盖 `raw/before` 的 D2.1 证据。正式基线仍为
`stable-2026-12-15-d2.1` 是 D2.2 的规则来源基线；D2.2 正式发布内容以
`stable-2026-12-15-d2.2` 为准（见 [RELEASE_NOTES.md](RELEASE_NOTES.md)）。
