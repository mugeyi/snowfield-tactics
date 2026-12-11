# Snowfield Agent 协议 V2（精确规格）

本文件按当前网页版游戏代码（`sim/game.js` 中 `buildAgentSnapshot` /
`validateAgentBatchV2` / `finishAgentDecision`）逐项核对编写。
与旧工程文档冲突时以本文件为准。

## 策略文件契约

- 单文件 ES Module，**零 import**（网页版上传加载器与本包 harness 都拒绝 import）。
- 导出 `meta` 对象与 `decide(snapshot, context)` 函数：

```js
export const meta = {
  id: "my-agent",          // 唯一标识
  name: "My Agent",        // 显示名
  version: "0.1.0",
  protocolVersion: 2,      // 2 = 本协议；1 = 旧群体军令协议（见文末）
  description: "可选说明",
};
export function decide(snapshot, context) {
  return { commands: [ /* 见下 */ ], memory: context.memory };
}
```

- `decide` 每 **1.2 秒**被调用一次（开战后第一个决策在约 1.2 秒时；
  本包 harness 与网页版一致）。应同步快速返回（目标 p95 < 50ms）。
  返回 Promise 也被接受（异步完成时按决策时刻的快照校验），但不推荐。
- 返回值契约：引擎只取 `decision.commands`（数组）与可选的
  `decision.memory`（若提供，替换 `context.memory`）。
  批次信封（protocolVersion/battleId/batchId）由引擎自动补齐，
  你返回的同名字段被忽略。`commands: []` = 本次不下令，合法无操作。
- `context = { memory, side, decisionNumber }`。`memory` 跨决策保留
  （同一局、同一统御分配内）；换局/换统御者时重置。自己用
  `snapshot.battleId` 检测新局并清理状态。
- `decide` 抛错或返回非法结构：本次无命令，记一次 error，不崩溃对局。
  但被拒批次/错误会计入统计，强 Agent 应为零。

## 快照 snapshot 字段

```js
{
  protocol: { name: "snowfield-agent", version: 2 },
  battleId: string,              // 本局唯一 id
  simulationTime: number,        // 已进行秒数
  simulationTick: number,        // 模拟 tick（30/秒）
  battlePhase: "battle",
  battlefieldSize: { width: 180, depth: 180 },
  controlledSide: "player" | "enemy",   // 你指挥的一方（蓝/红）
  observation: { mode: "full-battlefield", fogOfWar: false },
  agent: { id, name, version, strategy, status, bound },
  control: { player: "manual"|"cpu"|"external", enemy: ... },
  sides: {
    player: SideSummary, enemy: SideSummary
  },
  units: [ Unit, ... ],          // 双方全部非主帅单位（含已阵亡，dead:true）
  commanders: { player: Commander, enemy: Commander },
  statistics: { charge: null, volley: null, collision: null,
                formationQuality: { player, enemy },
                aiAssessment: null, aiAssessments: null },
  // 以下仅 V2：
  agentSquads: { [squadId]: { squadId, name, unitIds, createdAt, updatedAt } },
  manualControl: [unitId, ...],  // 被手动玩家锁定的己方单位（不可指挥）
  capabilities: {
    commanderOrders: true, unitOrders: true, unitFormations: true,
    commanderGuard: { radius: 14, damageShare: 0.5 },
    persistentSquads: true, maxUnitsPerCommand: 500,
    maxSquads: 16, atomicBatches: true
  }
}
```

`SideSummary = { alive, casualties, countByType, lostByType,
currentFormations, orders, formationQuality, position: {x, z} }`
（position 为存活单位质心；orders 为当前群体军令表。）

`Unit`（V2 完整字段）：

```js
{
  id: number,                    // 全局唯一整数 id
  side: "player" | "enemy",
  type: "spear"|"sword"|"archer"|"lancer"|"horsearcher",
  group: "infantry"|"archer"|"cavalry",
  x, z: number,                  // 位置（米），x/z ∈ [-90, 90]
  hp, maxHp: number,
  state: "active"|"engaged"|"charge:accelerating"|"charge:charging"|
         "charge:impact"|"charge:recovering"|"dead",
  speed: number,                 // 当前速度 m/s（判断弓箭命中/拒马很有用）
  formation: "line"|"wedge"|"square"|"loose",
  formationQuality: number,      // 0~1，该单位阵型完整度
  dead: boolean,
  ammo, maxAmmo: number|null,    // 远程单位箭数，其余 null
  chargePhase: string|null, chargeCooldown: number,
  formationTarget: { x, z },     // 阵型锚点
  facing: { x, z },              // 单位朝向向量（格挡/侧背判定依据）
  currentOrder: Order|null,      // 当前生效命令（见下）
  orderVersion, orderSource,
  manualControlLocked: boolean,
  squadIds: [squadId, ...]       // 仅己方单位有值，敌方恒为 []
}
```

`Commander = { id, side, type: "commander", x, z, hp, maxHp, dead,
state, guardCount, guardRadius: 14, guardDamageShare: 0.5,
currentOrder, orderVersion, orderSource }`
注意：**主帅不在 `units` 数组里**，只在 `commanders` 里。

`currentOrder = { action, target, targetUnitId, version, source,
agentId, issuedAt, formation, direction, unitIds }`。

## 命令类型（V2）

每条命令必须有 `clientOrderId`（字符串，批次内唯一）。
可选 `priority`（-100~100，执行顺序）。**禁止带 `version` 字段**
（`CLIENT_ORDER_VERSION_FORBIDDEN`）。`side` 若带必须等于己方。

### unit_order —— 对一组己方单位下令

```js
{ clientOrderId, type: "unit_order", unitIds: [id, ...], action, target? }
```

- `unitIds`：非空、≤500、无重复、全部为己方存活单位、未被手动锁定。
  含死者/敌方/主帅 id → 整批被拒。**主帅 id 不许放进 unitIds。**
- `action` 与 target 要求（target 形态错 = 整批被拒）：

| action | target | 含义 |
|---|---|---|
| `move` | position `{x,z}` | 移动到位置（不主动接战） |
| `advance` | position | 持续前进 |
| `attackMove` | position | 攻击前进（沿途接战） |
| `retreat` | position | 撤退到位置 |
| `holdPosition` | **无** | 原地坚守（拒马靠它；注意不是 `hold`） |
| `follow` | **无** | 跟随主帅 |
| `regroup` | position | 到位置重新集结 |
| `charge` | **无** | 冲锋（骑兵攒动量；步兵为冲锋接战） |
| `flank` | position | 向目标点侧翼包抄 |
| `focus` | enemy `{unitId}` | 集中攻击某敌方单位（**不能是敌主帅**） |
| `prioritize` | `{priority: type}` 或 position+priority | 优先攻击某兵种 |
| `protect` | ally `{unitId}` | 保护友军单位 |
| `pursue` | enemy `{unitId}` | 追击某敌方单位 |
| `stopPursuit` | **无** | 停止追击 |
| `defendArea` | position | 防守区域（可带 radius） |
| `volley` | position | 齐射目标区域 |
| `fireAtWill` | **无** | 连续自由射击 |
| `ceasefire` | **无** | 停止射击 |

- position target：`{x, z}` 有限数且 |x|,|z| ≤ 90；可带
  `priority`（nearest/infantry/cavalry/archer/spear/sword/lancer/horsearcher）
  与 `radius`（0~90）。
- `volley`/`fireAtWill`/`ceasefire` 额外要求：选中单位中至少一名
  **有箭**的 archer/horsearcher，否则 `NO_RANGED_UNITS` 整批被拒。
  这是最常见的陷阱：弓兵死光/箭射完后还发 ceasefire = 整批陪葬。
- 无 target 的 action 若带了 target（哪怕 `{}`）→ `UNEXPECTED_TARGET` 被拒。

### unit_formation —— 设阵型

```js
{ clientOrderId, type: "unit_formation", unitIds, formation }
```
formation ∈ `line`（横列）/ `wedge`（楔形）/ `square`（方阵）/ `loose`（散阵）。

### squad_create / squad_update / squad_delete / squad_order —— 持久编队

```js
{ clientOrderId, type: "squad_create", squadId, name?, unitIds }
{ clientOrderId, type: "squad_update", squadId, name?, unitIds? }
{ clientOrderId, type: "squad_delete", squadId }
{ clientOrderId, type: "squad_order", squadId, action, target? }
```

- `squadId`：1–64 字符 `[A-Za-z0-9_.-]`；最多 16 个编队；
  一个单位同时只能属于一个编队（`UNIT_ALREADY_IN_SQUAD`）。
- `snapshot.agentSquads` 是权威状态：每决策先读它再决定创建/更新/下令，
  不要假设自己 memory 里的编队还活着（成员阵亡会被自动清理，
  空编队被删除）。
- 同一批次内可以先 `squad_create` 再对它 `squad_order`
  （校验器用工作副本顺序处理）；但跨批次引用不存在的 squadId 会被拒。
- `squad_order` 的 action/target 规则与 unit_order 相同，
  作用于编队存活成员；编队无存活成员 → `EMPTY_SQUAD` 被拒。

### commander_order —— 主帅命令

```js
{ clientOrderId, type: "commander_order", action: "move", target: { x, z } }
{ clientOrderId, type: "commander_order", action: "hold" }    // 无 target
{ clientOrderId, type: "commander_order", action: "follow" }  // 无 target
{ clientOrderId, type: "commander_order", action: "regroup" } // 无 target
```

- 每批**至多一条** commander_order（第二条起整批被拒）。
- `move` 的 target 只允许 `{x, z}` 两个键（多带键被拒），|x|,|z| ≤ 90。
- `hold`/`follow`/`regroup` 带任何 target 都被拒。
- 可选 `commanderId`：若带必须是己方主帅 id；指挥敌主帅被拒。
- 主帅阵亡后下 commander_order 被拒（`COMMANDER_DEAD`）。
- 仅当 `snapshot.capabilities.commanderOrders === true` 时使用
  （当前版本恒为 true，防御性写法仍建议检查）。

## 批次校验（原子性）

- `commands` 非空时 1–40 条；**任意一条非法，整批全部不执行**
  （`INVALID_COMMAND_BATCH`），并记一次 rejectedBatch。
- 常见被拒原因速查：`DUPLICATE_ORDER_ID`、`UNIT_DEAD`、
  `UNIT_SIDE_MISMATCH`、`INVALID_UNIT_ID`（含主帅 id）、
  `NO_RANGED_UNITS`、`UNEXPECTED_TARGET`、`TARGET_OUT_OF_BOUNDS`、
  `CONFLICTING_COMMANDER_ORDERS`、`CLIENT_ORDER_VERSION_FORBIDDEN`、
  `SQUAD_NOT_FOUND`、`UNIT_ALREADY_IN_SQUAD`。
- 防御写法：下令前用快照过滤（存活、己方、类型、弹药），
  坐标钳制 ±88，命令签名去重避免无意义重发。

## 已知陷阱清单（都真实踩过）

1. 坚守动作名是 `holdPosition`，不是 `hold`（`hold` 只在
   commander_order 与 V1 里合法）。用错 = 整批被拒。
2. `focus`/`pursue` 不能打敌主帅：主帅不在 units 里，
   `target.unitId` 指向主帅 id → `INVALID_TARGET_UNIT` 整批被拒。
   猎杀主帅用 attackMove 到主帅坐标 + prioritize。
3. 弓兵无箭/死光后发 volley/fireAtWill/ceasefire → `NO_RANGED_UNITS`。
4. 无 target 的 action 带 target、move 类 action 不带 target，都被拒。
5. 命令带 `version` 字段被拒；坐标越界（>90）被拒。
6. 主帅 id 混进 unitIds 被拒；每批两条 commander_order 被拒。
7. 编队成员重复入队、引用已删编队被拒；以快照 agentSquads 为准。
8. `statistics.charge/volley` 等字段恒为 null，不要依赖。

## V1 协议（旧，仅供读懂示例）

`meta.protocolVersion: 1` 时走群体军令：命令
`{type:"order", group, action, target?}` 与
`{type:"formation", group, formation}`，group ∈
all/infantry/cavalry/spear/sword/archer/lancer/horsearcher/commander，
action ∈ charge/line/hold/skirmish/flank/focus/follow/regroup/volley/
ceasefire/move。V1 非原子（合法命令执行、非法单条拒绝）。
新策略请写 V2：小队/单位级控制精度远高于 V1。

## 确定性与种子

模拟用种子 RNG（mulberry32），同种子 + 同策略 = 完全复现。
评估时用镜像双边消除部署偏差；调参与汇报用不同种子段，
不要针对固定种子写脚本——换种子即失效，且不符合本游戏的测试目的。
