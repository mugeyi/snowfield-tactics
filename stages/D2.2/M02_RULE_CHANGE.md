# D2.2 M-02 规则变更说明：双方普通部队同时全灭

状态：D2.2 已通过独立评审（Accepted for release），经项目负责人批准正式发布为
`stable-2026-12-15-d2.2`；验收提交 `c17615edab959a2d4ecf9d16ba1b46b1bfe301e0`。
规则/身份内容与验收时一致，发布收尾只补英文翻译和发布记录。

## 1. 规则定义

以**完整模拟 tick** 的 `updateBattle` 执行完战斗更新与伤害结算之后的状态为准。若同时满足：

- 蓝方非主帅存活单位数量为零；
- 红方非主帅存活单位数量为零；
- 双方主帅均存活；

则立即判平。这里的“同时”是同一个完整 tick 结束时的状态，不要求两边的死亡事件在内部伤害处理
中有完全相同的时序。不新增等待/宽限 tick，不改变伤害处理、单位更新、死亡处理顺序，也不改变
30Hz 或 Agent 决策周期。

存活单位沿用引擎现有的 `combatants(side).length === 0` 定义（存活、属于该阵营、不是主帅），
不另设 HP 阈值。

## 2. 终局优先级（从高到低）

| 顺序 | 状态 | 引擎 `outcome` | evaluator `winner` / `reason` |
|---|---|---|---|
| 1 | 双方主帅均阵亡 | `draw` | `draw` / `both-commanders-dead` |
| 2 | 仅蓝方主帅阵亡 | `defeat`（红方胜） | `enemy` / `player-commander-dead` |
| 3 | 仅红方主帅阵亡 | `victory`（蓝方胜） | `player` / `enemy-commander-dead` |
| 4 | 双方主帅存活，双方普通部队均为零 | **`draw`** | **`draw` / `both-armies-wiped`** |
| 5 | 仅红方普通部队全灭 | `victory`（蓝方胜） | `player` / `enemy-army-wiped` |
| 6 | 仅蓝方普通部队全灭 | `defeat`（红方胜） | `enemy` / `player-army-wiped` |
| 7 | 无上述终局，且达到原时间裁决条件 | 原逻辑 | `hp-threshold`（原逻辑） |

第 4 项仅新增此一个分支。主帅阵亡（含与普通部队清零同一 tick）始终优先，不被第 4 项覆盖。
单方普通部队全灭的胜负、严格的 `< 80` HP 差判平/`>= 80` 分胜负、原生 `elapsed > 240`、cutoff
精确 tick 与 native 安全上限均保持。

## 3. 引擎改动

`agent-kit/sim/game.js` 与 `docs/index.html` 的 `checkBattleEnd()` 同步在两个主帅阵亡分支之后、
单方普通部队全灭分支之前加入（两处函数体逐字一致）：

```js
else if(enemyAlive===0&&playerAlive===0)endBattle("draw","两军士卒尽没，双方主帅各自收兵，此战不分胜负。");
```

`updateBattle(dt)` 的既有顺序是 `updateAI → updateAgents → updateUnits → updateProjectiles →
（既有表现计时）→ checkBattleEnd`。`checkBattleEnd` 已是每个完整 tick 末尾唯一调用终局的地方，
因此新分支读取的正是全部单位更新、冲锋/近战与箭矢伤害结束后的状态，无需移动检查位置或重构循环。
无头引擎的 `endBattle` 仍然一次性写入 `game.engineResult = {outcome, reason, tick, elapsed}`；
`game.engineResult` 仍是引擎原始结果（含中文 `reason`）。网页内联的 `endBattle` 原本不维护
这个 headless/评测专用字段，只把同一个 `outcome/reason` 用于结果页显示；本轮没有改这个已有分工。

## 4. 评测器改动

`agent-kit/sim/evaluator.mjs` 的 `decideEvaluatorOutcome` 把优先级写成显式顺序，并增加：

```js
if (enemyAlive === 0 && playerAlive === 0) {
  return { winner: 'draw', reason: 'both-armies-wiped' };
}
```

该分支位于三个主帅阵亡判断之后、`enemyAlive===0 && playerAlive>0` 与
`playerAlive===0 && enemyAlive>0` 之前。其后原 HP 差结算不变。

结果组装保持双记录：`engineResult` 来自引擎原始终局；`evaluatorResult` 来自独立裁决。
`outcome.conflict` 仍为 `engineResult.winner !== evaluatorResult.winner` 的实际比较，没有写死。
`outcome.specialCases` 的 `simultaneous-noncommander-army-wipe` 判定条件不变，仍可作为特殊
战场状态标记，只是不再必然伴随冲突。`outcome.primarySource` 按原公式变为 `engine`。
`finalState.hpDecision.usedByEvaluator` 仍由 `reason==='hp-threshold'` 推导，因此本分支为 false。

## 5. 版本身份

| 项 | D2.1 稳定基线 | D2.2 开发分支 |
|---|---|---|
| Rules ID | `snowfield-tactics-headless` | `snowfield-tactics-headless` |
| Rules Version | `d2.1-m01` | **`d2.2-m02`** |
| Engine Version | `d2.1` | **`d2.2`** |
| Baseline Tag | `stable-2026-12-15-b-c-d1` | **`stable-2026-12-15-d2.1`** |
| Baseline Commit | `fa586d34…` | **`372464d44d79b10063b34bed84492c021f0d6bf1`** |
| Evaluator | v1.1.0 | **v1.2.0** |
| Result Schema | `snowfield-eval-result/1` | 不变 |
| Agent Protocol | v1 / v2 | 不变 |

当前源码 canonical-LF SHA-256：`agent-kit/sim/game.js` =
`2e9d39dfbe93defa19c680b74c5e08cd97c2980a9d258d844d6296e97954167e`；
`agent-kit/sim/evaluator.mjs` =
`22f1bd3fdfaa5a0bab516d205bde233efc17e79ed79bcf562fead0bc2ceab3fd`；
`agent-kit/sim/loader.mjs` 不变 =
`f0ed73da715c58cd111a89d14691594b8870ecf03afbd06bf76bab9de519e112`。

完整 raw 对照见 `raw/before/m02-d2.1.json` 与 `raw/after/m02-d2.2.json`，数值摘要见
[`analysis/evidence-summary.json`](analysis/evidence-summary.json)。
