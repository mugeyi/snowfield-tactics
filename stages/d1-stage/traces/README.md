# D1 原始轨迹（GitHub 归档）

本目录在原审阅工作区中有 12 个较大的 JSONL：4 场的
`*.snapshots.jsonl`、`*.damage-events.jsonl`、`*.command-history.jsonl`。
在 GitHub 归档中它们被打包为上层 `d1-stage/d1-traces-raw.zip`，以控制仓库体积；
本目录保留 4 个小型 `*.summary.json` 和本说明。

ZIP: `d1-traces-raw.zip`（1,233,489 字节），SHA-256
`b720f6c75b40eefebc036b37ce1d215c9b2034e544d64f68f89b3ba8c14220ae`。
恢复（在 `stages/` 目录执行）：

```bash
unzip d1-stage/d1-traces-raw.zip -d d1-stage
```

这会把 zip 内的 `traces/*.jsonl` 放回本目录，不覆盖本 README 或 summary。
压缩前后内容未改；原始逐文件 SHA-256 见 `d1-stage/MANIFEST.sha256`。
当前 GitHub 归档的权威文件哈希见 `stages/MANIFEST.sha256`。
