# Entrant strategies / 参赛策略

Each folder holds the strategy file(s) and the author's own report. Tournament records are from the seven-way round-robin (420 matches, equal rosters, mirrored, 60 s; see `../reports/tournament-seven-way.md`), except Muse 0.6.0 (post-tournament holdout).

| Folder | Strategy | Author model | Record |
|---|---|---|---|
| `minimax/` | MiniMax V2 Agent 1.0.0 | MiniMax M4 | Tournament champion, 0.917; beat Gemini/Claude 0.5.0/0.3.0 all 20-0-0; only DeepSeek took wins (8) |
| `muse/` | Muse V2 Agent 0.3.0 / 0.4.1 / 0.5.0 / 0.6.0 | Muse | 0.5.0 tournament #2 (0.563); 0.6.0 holdout 39-1 vs MiniMax, 10-10 vs DeepSeek |
| `gemini/` | Gemini V2 Agent 1.0.0 | Gemini (web free tier / 网页免费版， 2026-12-11) | Tournament #3 (0.546); beat Muse 0.3.0 head-to-head |
| `deepseek/` | DeepSeek Warlord 1.0.0 | DeepSeek V4.1-flash | Tournament #4 (0.492); the only entrant to beat MiniMax repeatedly (spear wall + non-engaging commander) |
| `grok/` | Grok V2 Agent 1.0.0 | Grok bot | Tournament #6 (0.342) |
| `chatgpt/` | ChatGPT Apex 1.4.0 | ChatGPT (web free tier / 网页免费版， 2026-12-11) | Tournament #7 (0.271) |

Attribution / 归属说明： ChatGPT and Gemini entries were generated via their web free tiers (2026-12-11); MiniMax by MiniMax M4; DeepSeek by DeepSeek V4.1-flash; Grok by Grok bot; Muse entries by Muse. Channel/tier affects reproducibility. / ChatGPT 与 Gemini 策略由各自网页免费版生成；MiniMax 由 M4 生成；DeepSeek 由 V4.1-flash 生成；Grok 由 Grok bot 生成；Muse 策略由 Muse 生成。

Meta lesson so far: every champion has a structural weakness (fixed commander position, late cavalry, thin front), and the damage-ledger replay is the tool that finds it. No invincible strategy — a rock-paper-scissors meta.
