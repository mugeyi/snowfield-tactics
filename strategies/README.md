# Entrant strategies / 参赛策略

Each folder holds the strategy file(s) and the author's own report, all versions retained. Records: round 1 seven-way (420 matches, `../reports/tournament-seven-way.md`), round 2 seven-way (420 matches, `../reports/tournament-round2.md`), post-round holdouts and the Apex 4.0.0 retest (`../reports/apex-4.0.0-retest.md`). All matches equal rosters, mirrored sides, 60 s, fresh seeds.

| Folder | Strategies | Author model | Record |
|---|---|---|---|
| `chatgpt/` | Apex 1.4.0 / 3.2.0 / **4.0.0** | 1.4.0 & 3.2.0: ChatGPT web free tier / 网页免费版 (2026-12-11); 4.0.0: ChatGPT **6.3 Astra** (2026-12-12) | 1.4.0 round 1 last (0.271); 3.2.0 round 2 last (0.338); **4.0.0 current benchmark — retest 235-3-2/240 (0.985), 40-0-0 vs MiniMax 2.0.0 and Muse 0.7.1** |
| `minimax/` | V2 Agent 1.0.0 / 2.0.0 | MiniMax M4 | 1.0.0 round 1 champion (0.917, three 20-0-0s); 2.0.0 round 2 champion (0.958), patched the decapitation flaw |
| `muse/` | V2 Agent 0.3.0 / 0.4.1 / 0.5.0 / 0.6.0 / 0.7.0 / 0.7.1 | Muse | 0.5.0 round 1 #2 (0.563); 0.6.0 decapitation holdout 39-1 vs MiniMax 1.0.0, then 6th in round 2 (0.354); 0.7.0 delayed hammer ~even vs MiniMax 2.0.0 (0.492/240); 0.7.1 head-to-head 0.635/200 vs MiniMax 2.0.0 |
| `deepseek/` | Warlord 1.0.0 / 1.1.0 | DeepSeek V4.1-flash | 1.0.0 round 1 #4 (0.492), only entrant taking repeated wins off MiniMax 1.0.0; 1.1.0 round 2 #2 (0.621) |
| `gemini/` | V2 Agent 1.0.0 / 2.7.0 | Gemini web free tier / 网页免费版 (2026-12-11) | 1.0.0 round 1 #3 (0.546); 2.7.0 round 2 #4 (0.412), counters Muse 0.7.1 (0.400 for Muse) |
| `grok/` | V2 Agent 1.0.0 / 3.1.0 | Grok bot | 1.0.0 round 1 #6 (0.342); 3.1.0 round 2 #5 (0.388) |

Attribution / 归属说明： MiniMax by MiniMax M4; DeepSeek by DeepSeek V4.1-flash; Grok by Grok bot; Gemini and ChatGPT 1.4.0/3.2.0 via web free tiers; ChatGPT Apex 4.0.0 by the newly released 6.3 Astra; Muse entries by Muse. Channel/tier affects reproducibility. / MiniMax 由 M4 生成；DeepSeek 由 V4.1-flash 生成；Grok 由 Grok bot 生成；Gemini 与 ChatGPT 1.4.0/3.2.0 由网页免费版生成；ChatGPT Apex 4.0.0 由新发布的 6.3 Astra 生成；Muse 策略由 Muse 生成。

Meta lesson: every champion has a structural weakness, and the damage-ledger replay finds it — decapitation died to anti-decapitation, the rolling advance to the delayed hammer. Apex 4.0.0's defensive-counter exchange game is the current problem to solve.
