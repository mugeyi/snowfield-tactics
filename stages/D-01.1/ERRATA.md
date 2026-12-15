# D-01.1 结项前资料勘误记录

**状态：三项非阻塞资料勘误已修，提交原研究分支等待独立复核；未启动 D-01.2，未正式归档。** D-01.1研究已通过第二次独立评审并由负责人批准结项；本记录只记资料勘误，不自行宣布复核通过。修订唯一基点：`b99996ba38a77da45553b012c17aa75af6fd3e9e`；新提交/父提交/远程回执见交付消息。正式main仍`8d404942…`，D2.2仍`586348ff…`，均未改。

## E1 窗口延迟CSV的completedPairs

**原因：** `analyze_revision.mjs`把`completedPairs`写在每个模型分支`p.pairs`，而`pendingSummary`的`pairs`是窗口×策略范围对象自己的字段（不在T1/T2/T3模型对象里），导致24行全空。

**修正：** `pendingScope = scope==='all' ? w.pending : w.byAgent[scope].pending; completedPairs=pendingScope.pairs;`；模型对象只提供该模型pending等字段。同一窗口/策略模型的T1/T2/T3共享分母。修改[analyze_revision.mjs](scripts/analyze_revision.mjs)并新增只读已有`window-summary.json`的离线[reexport_revision_csvs.mjs](scripts/reexport_revision_csvs.mjs)重新导出CSV；没有重跑或重写`window-summary.json`。CSV由脚本生成，非手改。

| 实际修正结果 | all | Apex | MiniMax | Muse |
|---|---:|---:|---:|---:|
| A窗 completedPairs（T1/T2/T3各3行同值） |38,419|14,637|13,389|10,393|
| B窗 completedPairs（T1/T2/T3各3行同值） |49,811|23,412|14,590|11,809|

修后[window-latency-summary.csv](analysis/window-latency-summary.csv)：24数据行、24唯一`window|agent|model`键、空completedPairs=0；每个适用字段逐行与`window-summary.json`一致。SHA-256 `ddff29d8e9b7f028fdc4aab4988c698ce0f35959a8ac95efb39fdc6b634bc7bd`。

## E2 批内时差CSV的tick专用字段

**原因：** `writeCsv(..., Object.keys(batchCsv[0]),...)`只从第一行（连续秒行）取表头；连续行没有`ge9ticksShare/ge18ticksShare/ge36ticksShare`，故72行tickSpread对应字段没有导出。

**修正：** 表头取全144行字段并集：`[...,zeroShare,ge0_3sShare,ge0_6sShare,ge1_2sShare,ge9ticksShare,ge18ticksShare,ge36ticksShare]`。连续行保留秒阈值字段，三个tick专用字段留空；tick行保留tick专用字段，连续阈值字段留空；两种口径不混算/不互代。修后[batch-synchronization.csv](analysis/batch-synchronization.csv)144数据行（连续72、tick72）、144唯一`window|layer|agent|model|spreadKind`键；72行tick专用字段全非空，全部适用字段逐行与JSON一致。

**验收样例：**B窗、全体策略、L3、T1：n=1901；连续≥0.6s为 `round(0.08364×1901)=159` 批；整数时差≥18tick为 `round(0.092057×1901)=175` 批。tick的0.092057与连续0.08364是独立口径，未拿连续比例替代tick。CSV SHA-256 `411a653c88da932ffc6400cc3f4112cc39ef5aada486f2f93b5e776604a2819f`。

## E3 设计建议统计表述

只修[DESIGN_RECOMMENDATIONS.md](DESIGN_RECOMMENDATIONS.md)中第10行及三处相关重复（开头综合条、Q7、Q9/Q10），**结论/建议不变**，仍标明静态投影，非实际失败/协同受损：

- **B窗全体策略L3 T1连续批内时差：P95=0.740993s，最大值=1.050000s。** Muse单独统计的L3 T1 P95=1.050000s；Apex单独P95=0.298759s、MiniMax单独0.713004s。旧句把“P951.05s”写得来源含混，未区分全体与Muse单独。
- **B窗T3连续口径：发令时≥2条旧令尚未到达17,587次。** 分母一为**49,811个有前令事件的相邻对**：35.31%；分母二为**51,611次全部普通单位接令事件**：34.08%。旧句只写“35.3%”未说明分母；现每个重复处均写明两分母。两者与T2/T3的42.53%/48.73% pending比例是不同指标，不能混用。

行文数值由JSON算得：17,587取自`B.pending.T3.atLeastTwoEarlier`；17,587/49,811=35.3075%→35.31%；17,587/51,611=34.0761%→34.08%；P95/max从`windows.B.batch.layers.L3.metrics.T1.continuousSeconds`，Muse P95从`.byAgent.muse`读取。

## 验证与范围

- [verify_revision.mjs](scripts/verify_revision.mjs)保留原21项检查，新增`E0`、`E1`、`E2`、`E3`，共 **25/25通过，0失败**；记录在[revision-consistency-checks.json](analysis/revision-consistency-checks.json)（schema `d011-revision-consistency/2-errata`）。
- **E0**：除本轮允许更新的`revision-consistency-checks.json`外，6个既有研究统计JSON与原基点`b99996b`逐字节相同（含`window-summary.json` SHA-256 `95c781c97dc87d9f17732e8428e9aa38efaef470c6d89a57ef8370c2f5e2bbea`）。
- **E1**：24/24行逐字段与JSON比对（不只是字符串存在）；分母/唯一键/全模型一致；参考表吻合。
- **E2**：144/144行逐字段数值比对；连续72/tick72；tick专用3字段72行完整；不适用列确实空；B/L3/all/T1计数159/175吻合；未借用连续比例。
- **E3**：从JSON动态计算期望并在文中验证P95/max、Muse单独P95=1.050000s及17,587的两个分母；3处含17,587的段落均同时含两分母，3处Muse P95相关句明确1.050000s。
- 原85项保护文件仍与原基点逐字节一致；`raw/**`、`instrumentation/**`、原实验/插桩脚本、`behavior-parity.json`、原正式测试日志、全部既有研究统计JSON（除验证记录）未改。`git diff b99996b`只包含本勘误必要文件；未生成无关图/数据，未运行游戏、模拟、实验、联赛或正式测试。
- 重新生成[MANIFEST.sha256](MANIFEST.sha256)并全量校验；条目数/SHA-256/0 mismatch见交付回执。原清单及父提交保留，未移动tag/main。

**结论不变：** 主要绝对等待在Apex、批内跨兵种理论时差以Muse/MiniMax更大、理论重叠受Apex横移高度影响；不建议直接采用T2/T3/正式线性距离延迟，T1仅保留后续隔离候选；固定1.2s不能单独回答位置价值；D-01.2/D-01.3未启动。本勘误只修CSV导出、行文与验证，不改研究结论。**等待独立复核，随后停止。**
