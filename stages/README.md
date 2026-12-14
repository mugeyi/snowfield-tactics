# A / B / C / D1 已验收阶段归档（稳定基线）

本目录随稳定基线标签 **`stable-2026-12-15-b-c-d1`** 一并归档。标签命名及各类
版本轴的含义见仓库根目录 [`STABLE_BASELINES.md`](../STABLE_BASELINES.md)。
该标签指向包含本文件、归档、B 阶段评测器代码与 `STABLE_BASELINES.md` 的 main
提交；它是仓库维护基线标签，不是 semver 包发布，也不是 D2.1 的发布标签。

## 1. 内容地图

| 路径 | 内容 |
|---|---|
| [`evidence/`](evidence/README.md) | A 阶段审阅补齐的原始证据：RERUN-01/02/03、历史摘要说明、精确 tick 原型补丁与脚本（原样保留） |
| `雪原兵符_接手审阅与长期路线图.md`、`审阅补充_20261214.md`、`问题登记与合并清单_20261214.md`、`最小评测器修复方案_20261214.md`、`定向验证与小型基线计划_20261214.md` | A 阶段的审阅、问题登记和 B 阶段前置计划文档 |
| [`B阶段_可信评测器交付报告_20261214.md`](B阶段_可信评测器交付报告_20261214.md) | B 阶段交付报告：tick-exact、隔离、回归测试与使用文档 |
| [`b-stage/`](b-stage/) | B 阶段补丁、baseline/fixture、raw 基线、targeted verification、工具脚本与历史 MANIFEST（`scratch` 不入库） |
| [`C阶段_小型可信基线实验报告_20261214.md`](C阶段_小型可信基线实验报告_20261214.md) | C 阶段报告：C1/C2/C3 80 场结果、配对分析和残局长尾发现 |
| [`c-stage/`](c-stage/) | C 阶段冻结 manifest、运行/分析脚本、80 场完整 evaluator JSONL、派生表、时间线诊断和日志 |
| [`D1_残局机制诊断与设计决策_20261215.md`](D1_残局机制诊断与设计决策_20261215.md) | D1 报告：残局因果链、源码行号、对照、临时反事实和三个待决策设计候选 |
| [`d1-stage/`](d1-stage/) | D1 诊断 manifest、结果、脚本、摘要/日志、反事实副本与结果；大体积原始轨迹见下 |
| [`d1-stage/d1-traces-raw.zip`](d1-stage/d1-traces-raw.zip) | D1 原始快照/事件/命令轨迹的单个 ZIP（12 个 JSONL；1,233,489 字节，SHA-256 `b720f6c75b40eefebc036b37ce1d215c9b2034e544d64f68f89b3ba8c14220ae`）；摘要与索引不压缩 |
| `provenance.json` | 原报告/归档副本身份、链接规范化记录、拷贝树与排除项 |
| `MANIFEST.sha256` | **本 GitHub 归档的权威哈希清单**（相对仓库根目录，194 个文件；不含本清单自身） |
| `verify_manifest.mjs` | 在仓库根目录运行 `node stages/verify_manifest.mjs` 即可核对本清单 |

### D1 原始轨迹恢复

大体积的 12 个 `d1-stage/traces/*.jsonl` 统一放在 `d1-stage/d1-traces-raw.zip`
（zip 内路径为 `traces/...`）。需要逐文件核验原始 D1 manifest 时，在本目录执行
`Expand-Archive d1-stage/d1-traces-raw.zip -DestinationPath d1-stage`（或
`unzip d1-stage/d1-traces-raw.zip -d d1-stage`）即可恢复原路径；恢复后的逐文件
SHA-256 见 `d1-stage/MANIFEST.sha256`。压缩没有改变 zip 内文件内容。

## 2. 归档规范化与排除项（重要）

1. **原报告逐字保留正文，仅重定位超链接目标**：A/B/D1 报告及 `evidence/README.md` 中指向本地审阅工作区
   `repo/...` 的相对链接，改为指向冻结提交的 GitHub blob URL（A 文档用 `bd1f259…`，
   B/D1 用 `a85c1d4…`）；C 报告中三处指向 B 全量 ZIP 的链接改为指向
   [`c-stage/packaging/B_STAGE_PACKAGE_EXCLUDED.md`](c-stage/packaging/B_STAGE_PACKAGE_EXCLUDED.md)。
   其余正文、表格、数字未改。原文件 SHA-256 与归档副本 SHA-256 的差异记录在
   [`provenance.json`](provenance.json)；原始文件仍在审阅工作区，未被覆盖。
2. **不上传 B 阶段全量 ZIP**：`c-stage/packaging/B阶段完整交付材料_20261214.zip`
   （4,336,522 字节，SHA-256 `43880c92e1c6fb27bf85147d781535530f25382b7dc3af07d7ca3ed6021412fc`）
   是完整工程快照+证据的重复打包，GitHub 归档**刻意排除**。B 的代码、补丁、fixture、
   raw 与证据都分别在仓库和 `stages/`，说明见上面的 substitution note。
3. **排除临时文件**：`b-stage/scratch/**` 不归档；它们没有被 B 阶段交付 manifest 收录，
   也不是验收证据。
4. **历史 manifest**：各 `*/MANIFEST.sha256`（以及 `*.prearchive.sha256` 副本）是各阶段
   在其原始审阅工作区时点的历史记录；其中会引用原报告字节哈希（链接重定位后变化）
   或已排除的 ZIP/压缩后的轨迹。**请以本目录 `MANIFEST.sha256` 核对当前归档文件**；
   恢复 D1 ZIP 后，再按 `d1-stage/MANIFEST.sha256` 核对原始 D1 证据内容。
5. **不把反事实副本当参赛策略**：`d1-stage/counterfactual/apex-4.0.0-d1-mindry-push.mjs`
   的 meta 已明确标注 “NOT a contender / TEMPORARY D1 counterfactual only”，只用于
   证明主动推进可以结束残局，不进入任何正式成绩或排位。
6. 归档没有重跑 C/D1 比赛，也没有修改 A/B/C/D1 的原始实验数据。B 阶段代码由
   `feature/b-trusted-evaluator` 快进合并到 main；没有覆盖任何历史文件。

## 3. 归档读取与校验

```bash
# from repository root (Node >= 18)
node stages/verify_manifest.mjs
# optional: recover the large D1 raw traces
unzip stages/d1-stage/d1-traces-raw.zip -d stages/d1-stage
```

稳定基线的规则身份为 `snowfield-tactics-headless`，引擎 `agent-kit/sim/game.js`
SHA-256 `774d85d48c28da6d3db02a4ed593c800bc38f1409761b38af760205ed00daae4`；
评测器 `snowfield-tick-exact` v1.0.0。D1 之后的设计决定、三个待负责人决定候选及
“不修改残局规则/不修改历史策略”的结论均保留在 D1 报告中；D1 的设计候选尚未实现。
