# Muse V2 Agent 0.3.0 — evaluation report

## Protocol

- Real engine: `runBattle` from the full project's `src/headless-sim.js`
  (same snapshot construction and `validateAgentV2Batch` validation as the
  server path), decision interval 1200 ms.
- Roster (both sides): spear 15, sword 10, archer 12, lancer 8,
  horsearcher 5 (same as the previous `eval/run-eval.mjs`).
- Mirrored sides (each seed played as player and as enemy), 60 s matches.
- **Tuning seeds:** 9300–9309 (iterated here). **Holdout seeds:**
  9400–9409, disjoint from tuning and from previously used blocks
  (9100–9109, 9200–9204). Final claims below are holdout only.
- Opponents: V1 defensive/aggressive/evasive/apex, V2 adaptive/advanced,
  deepseek/gemini/my-v2, and the old muse-v2-agent 0.2.0.
- Rejections attributed by side; "rej ours" counts only our batches.

## Holdout results (seeds 9400–9409, 20 matches per opponent, 60 s)

| Opponent | New 0.3.0 | Score | Old 0.2.0 | Score | Cmdr deaths (new, us–them) | Rej ours |
|---|---|---|---|---|---|---|
| defensive | 18W 0D 2L | 0.90 | 3W 0D 17L | 0.15 | 0–0 | 0 |
| aggressive | 5W 0D 15L | 0.25 | 5W 0D 15L | 0.25 | 0–2 | 0 |
| evasive | 15W 0D 5L | 0.75 | 12W 0D 8L | 0.60 | 4–13 | 0 |
| apex | 20W 0D 0L | 1.00 | 9W 0D 11L | 0.45 | 0–9 | 0 |
| adaptive | 20W 0D 0L | 1.00 | 1W 0D 19L | 0.05 | 0–0 | 0 |
| advanced | 20W 0D 0L | 1.00 | 0W 0D 20L | 0.00 | 0–10 | 0 |
| deepseek | 20W 0D 0L | 1.00 | 0W 0D 20L | 0.00 | 0–2 | 0 |
| gemini | 20W 0D 0L | 1.00 | 0W 0D 20L | 0.00 | 0–0 | 0 |
| my-v2 | 20W 0D 0L | 1.00 | 0W 0D 20L | 0.00 | 0–0 | 0 |
| old-muse (0.2.0) | 20W 0D 0L | 1.00 | — | — | 0–4 | 0 |
| **Total** | **178W 0D 22L** | **0.890** (n=200) | **30W 0D 150L** | **0.167** (n=180) | | **0** |

Average survivors / remaining HP (new): e.g. vs adaptive 43.5–15.6,
3627–1502; vs my-v2 36.5–23.4, 3588–2352; vs aggressive 9.3–17.6,
837–1574 (the one losing matchup). Full per-match rows in `results.json`.

90 s spot check (seeds 9400–9404, 10/opponent): aggressive 0.40,
evasive 0.70, adaptive 1.00, deepseek 1.00, my-v2 0.90 — total 0.80
(n=50). Longer matches help the aggressive/evasive opponents grind our
army down and raise our commander deaths (5/10 vs aggressive).

## Iteration log (tuning seeds 9300–9309)

1. Baseline old agent, seeds 9300–9304: score 0.156 (14W/76L, n=90).
2. First rewrite (cohesive line, volley priority, lancer flank, conditional
   commander): immediately 10–0 vs defensive/apex/adaptive-class
   opponents, but commander died 10/10 vs aggressive and 3 batches were
   rejected (`focus` on enemy commander is invalid — commanders are not
   in `snapshot.units`); fixed to position orders, rejections → 0.
3. Diagnosis of aggressive losses: spear advanced alone and was
   annihilated, lancers charged through the center, commander staged too
   far back wasting ~51 DPS. Fixed support-capped spear advance, earlier
   sword charge, lancer staging, commander joins melee at gap < 27,
   anti-dive focus on the enemy commander. Tuning rose to ≈0.91 overall.
4. Rejected variants (measured, not kept): delaying lancer charges +
   cohesive sword attackMove (deepseek/my-v2 collapsed 1.00 → 0.10);
   spear melee-charge (evasive 0.90 → 0.70); lancer wide-waypoint staging
   (no gain). Kept: stricter commander danger threshold (evasive tuning
   15/20 → 17/20).

## Remaining weaknesses (honest)

- **Aggressive (V1) is a losing matchup: 0.25 holdout.** Its wedge
  infantry charge plus commander dive wins the melee exchange; our losses
  are mostly time-limit HP races with both commanders alive. Several
  counter-variants were tried; none beat 0.40 on tuning without hurting
  other matchups. This is the clear next target.
- **Evasive 0.75**, with our commander dying 4/20 — the mobile opponent
  still occasionally isolates him.
- Defensive dropped 2 holdout matches (0.90) despite 10/10 on the first
  tuning block; not invulnerable to a held spear line.
- Evidence scope: one roster, 60 s (90 s spot-checked), 10 holdout seeds
  per opponent. No claim is made for other rosters, budgets, or durations,
  and "strongest" means strongest among the agents measured here under
  this protocol — aggressive still beats it.
- Decision latency p95 ≈ 0.09 ms on a synthetic full snapshot; in-battle
  latency was not separately instrumented.
