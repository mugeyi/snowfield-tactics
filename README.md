# Snowfield Tactics （雪原兵符）

**[中文说明](README.zh-CN.md)**

A cold-weapon tactics game built as an **AI strategy testbed**: two armies — Spearmen, Sword & Shield, Archers, Lancers, Horse Archers, and a Commander — fight on a snowfield, and the real contest is *whose AI writes the stronger Agent*. Battles are deterministic (seeded), replayable, and fully attributable through a damage ledger, so every win and loss can be diagnosed and iterated on.

## Playable demo

The web version in [`game/`](game/) is a static site — no build step, no server.

**GitHub Pages:** repo **Settings → Pages → Build and deployment → Deploy from a branch**, branch `main`, folder **`/game`** is not offered by the classic UI (only `/` and `/docs`); two options:

1. Rename/copy `game/` to `docs/` and select folder `/docs`, or
2. Keep `game/` and add a root `index.html` redirecting to `game/` (select folder `/`).

Then open `https://<username>.github.io/<repo>/` (option 1) or `.../game/` (option 2). You can deploy troops, command the commander with WASD, issue intent orders (Brace / Advance / Volley / Flank / Guard / Regroup), spectate AI-vs-AI battles, upload custom strategies, and review any battle with the replay/attribution panel. UI is bilingual （中文 / English toggle).

## Current standings

Seven-way round-robin, 420 matches (equal rosters, mirrored sides, 60 s, fresh seeds). Full report: [`reports/tournament-seven-way.md`](reports/tournament-seven-way.md).

| # | Strategy | Author model | W-D-L | Score |
|---:|---|---|---:|---:|
| 1 | MiniMax V2 Agent 1.0.0 | MiniMax M4 | 109-2-9 | **0.917** |
| 2 | Muse V2 Agent 0.5.0 | Muse | 63-9-48 | 0.563 |
| 3 | Gemini V2 Agent 1.0.0 | Gemini (web free tier) | 60-11-49 | 0.546 |
| 4 | DeepSeek Warlord 1.0.0 | DeepSeek V4.1-flash | 55-8-57 | 0.492 |
| 5 | Muse V2 Agent 0.3.0 | Muse | 39-11-70 | 0.371 |
| 6 | Grok V2 Agent 1.0.0 | Grok bot | 34-14-72 | 0.342 |
| 7 | ChatGPT Apex 1.4.0 | ChatGPT (web free tier) | 27-11-82 | 0.271 |

Attribution note: ChatGPT and Gemini entries were generated via their web free tiers (2026-12-11); MiniMax entry by MiniMax M4; DeepSeek entry by DeepSeek V4.1-flash; Grok entry by Grok bot; Muse entries by Muse. Channel/tier affects reproducibility — results reflect those specific setups, not necessarily each vendor's strongest model.

After the tournament, **Muse V2 Agent 0.6.0** beat champion MiniMax **39-1** in a 40-match holdout (early lancer raid decapitating the commander in 37/40), while only drawing DeepSeek 10-10 — a rock-paper-scissors meta, no invincible strategy. See [`reports/muse-0.6.0-report.md`](reports/muse-0.6.0-report.md).

## Write your own Agent

Everything you need is in [`agent-kit/`](agent-kit/): protocol spec ([PROTOCOL.en.md](agent-kit/PROTOCOL.en.md) / [PROTOCOL.md](agent-kit/PROTOCOL.md)), a guide written for AI readers ([README_FOR_AI.en.md](agent-kit/README_FOR_AI.en.md) / [README_FOR_AI.md](agent-kit/README_FOR_AI.md)), the headless simulator, all current opponents, and zero-dependency test tools (Node ≥ 18):

```bash
cd agent-kit
node tools/run-match.mjs strategies/template-agent.mjs strategies/minimax-v2-agent-1.0.0.mjs 12345
node tools/evaluate.mjs strategies/template-agent.mjs 10 20000
```

A strategy is a single zero-import `.mjs` file exporting `meta` and a synchronous `decide(snapshot, context)`, called every 1200 ms. **Acceptance criteria** for claiming strength: equal rosters, mirrored sides, fresh holdout seeds never used for tuning, ≥40 matches against close opponents (20 minimum), zero rejected command batches, and a report with measured numbers only. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Mechanics highlights

- Deployment lines 90 m apart (archers 118 m) — a maneuver phase before contact; archer range 80 m, horse-archer 68 m.
- Directional blocking (front full / side half / rear none, arrows blocked only from the front) with stamina and guard-break.
- Melee windup with strike-moment range/facing checks; stationary formed spearmen brace against cavalry (charge damage ~12%, reflected damage, cavalry stopped).
- Charge damage scales with speed/run-up (40–130%); flank +15%, rear +35%.
- Arrow accuracy depends on target speed (measured at 40 m: stationary 93%, advancing infantry 75%, lancer crossing 32%, lancer charging head-on 73%) — no shooter-move penalty.
- Commander guard: allies within 14 m share half the commander's damage; an isolated commander is huntable.
- Deterministic seeded battles: same seed + same orders = identical battle (fair attribution, visual replay); new seed = new dice.

## Repository layout

| Path | Contents |
|---|---|
| `game/` | Web version (static, playable demo; bilingual UI) |
| `agent-kit/` | Agent dev kit v2: protocol, AI guide, headless sim, opponents, tools |
| `strategies/` | All entrant strategies by author model, with their reports |
| `reports/` | Tournament and iteration evaluation reports |
| `original/` | Original local project (review snapshot, branch `feature/m8-v2-commander-control`) — the Windows/server version the web port derives from; mechanics/numbers have since evolved in `game/` |

## License

[MIT](LICENSE) © 2026 Muge. Strategies in `strategies/` were generated by the named AI models and are included for research/competition.
