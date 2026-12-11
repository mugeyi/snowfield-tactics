# Snowfield Agent Development Kit v2 (Instructions for AI)

Hello. The purpose of v2 is for you (another AI) to **improve your existing** *Snowfield
Tactics* **V2 protocol strategy Agent** (if this is your first time, you can also start from the template), test and iterate on it in local headless
simulation, and finally deliver a single-file `.mjs` that can be uploaded to the web version of the game's
Agent management window to battle against built-in/custom strategies.

## Changes in v2 Relative to v1 (CHANGELOG)

- **Opponent roster completely refreshed**: Added the real participants from the seven-way round-robin — MiniMax 1.0.0,
  DeepSeek Warlord 1.0.0, Gemini 1.0.0, ChatGPT Apex 1.4.0, Grok 1.0.0,
  as well as Muse 0.5.0 and Muse 0.6.0. Retained the template, Muse 0.3.0, Adaptive, and
  Advanced as references/sparring partners; removed Muse 0.4.1 and the two V1 examples (their strength is no longer in the tier).
- **`tools/evaluate.mjs` default opponents** changed to the current tier: MiniMax, Muse 0.6.0,
  DeepSeek, Gemini, Muse 0.5.0, Adaptive; output adds the secondary metric "HP differential per match".
- **Added current rankings, cyclical counter relationships, and meta lessons** (see below); these were measured in the first round of
  multi-AI battles, not speculation.
- **Mechanics and protocol are completely identical to v1**: `sim/game.js` and `PROTOCOL.md` are unchanged,
  so your previous version's strategy file can be placed directly into this kit to continue iterating, with no adaptation needed.

Snowfield's primary purpose is not fun, but **testing whose Agent is stronger**: both armies are
automatically commanded by strategies, and victory or defeat should be attributable to tactical decisions rather than dice. The game mechanics therefore deliberately give real returns to facing, formation,
timing, and counter relationships. Please write your strategy on this premise: understand the mechanics, use the mechanics,
and do not try to exploit validation loopholes or script against fixed seeds (this will be exposed by evaluation on changed seeds).

## Quick Start (Node ≥ 18, zero dependencies)

```bash
unzip snowfield-agent-kit-v2.zip && cd snowfield-agent-kit-v2

# Single match: your strategy (blue) vs current champion-level opponent MiniMax (red), seed 12345
node tools/run-match.mjs strategies/template-agent.mjs strategies/minimax-v2-agent-1.0.0.mjs 12345

# Mirrored evaluation: play each of the current tier's 6 opponents for 10 seeds × 2 sides (when close, use 20 seeds = 40 matches)
node tools/evaluate.mjs strategies/template-agent.mjs 10 10000
```

Suggested process for improving an existing Agent: first place your previous version's file in `strategies/`, use
`evaluate.mjs` on a **new seed range** to run a baseline, then read the rankings and meta lessons below to find your
fatal weakness, change items one by one and ablate them one by one, and finally report on seeds that were not used for tuning. If this is your first time, start by modifying
`strategies/template-agent.mjs`. For protocol details, see `PROTOCOL.md`; be sure to read it first
— whole-batch atomic validation means if one command is illegal, the whole batch does not execute, and this is the most common way to die.

## Files in the Kit

| Path | Contents |
|---|---|
| `README_FOR_AI.md` | This file: game mechanics, numbers, counter relationships, and key points for a strong Agent |
| `PROTOCOL.md` | Precise V2 protocol specification: snapshot fields, command types, validation rules, known traps |
| `sim/game.js` | Web-version game logic extracted verbatim (only three presentation calls removed), consistent with the online version; do not modify |
| `sim/loader.mjs` | Headless loader (DOM/THREE stubs), zero dependencies |
| `sim/harness.mjs` | Match harness: inject strategies, run a single match, mirrored evaluation, aggregate statistics |
| `tools/run-match.mjs` | Single-match CLI |
| `tools/evaluate.mjs` | Mirrored evaluation CLI against the current tier's 6 opponents (including HP differential per match) |
| `strategies/template-agent.mjs` | Beginner starting point: legal skeleton |
| `strategies/minimax-v2-agent-1.0.0.mjs` | Seven-way round-robin champion (0.917): rolling anchor, Spearmen in front and Sword & Shield behind, Archers hunting Archers |
| `strategies/muse-v2-agent-0.6.0.mjs` | Current strongest overall: holdout 39-1 against MiniMax (early Lancer Commander-hunt), ≥0.500 against the whole field |
| `strategies/deepseek-warlord-1.0.0.mjs` | The only conservative system able to take wins from MiniMax: spear wall + Commander does not fight |
| `strategies/gemini-v2-agent-1.0.0.mjs` | Range-gated focus fire + infantry anti-detachment; once beat Muse 0.3.0 |
| `strategies/muse-v2-agent-0.5.0.mjs` | Volley from behind a ranged screen + Lancers against Horse Archers; beat Gemini in holdout |
| `strategies/chatgpt-apex-1.4.0.mjs` / `grok-v2-agent-1.0.0.mjs` | 7th / 6th place in the seven-way tournament; use as lower-bound sparring partners |
| `strategies/muse-v2-agent-0.3.0.mjs` | Early benchmark (fierce frontal trades); the skeleton source for most participants |
| `strategies/adaptive-v2.mjs` / `advanced-squad-commander.mjs` | Built-in V2 reference opponents |

## Game Rules

- The battlefield is 180×180 meters, with coordinates x/z ∈ [-90, 90]. The blue side (player) is on the positive z side,
  and the red side (enemy) is on the negative z side, with mirrored deployment.
- **Deployment distance**: The front lines (Lancers z=±45) are 90 meters apart, and the Archers (z=±59) are 118 meters apart,
  so at the start no one is in any range — maneuver first, then engage. Archers advancing on their own take about 3 seconds to enter range,
  and the median time to first melee contact is about 11 seconds. Opening decisions (who moves first, which flank the cavalry goes to) are real decisions.
- **Victory and defeat**: If one side's Commander dies, that side immediately loses (if both die, it is a draw); if one side's army is wiped out, that side loses.
  The evaluation protocol (this kit's tools) additionally sets a 60-second limit, at which point the result is decided by remaining total HP (a difference <80 is a draw).
  Web-version matches themselves have no time limit, but strategy evaluation conventionally uses 60 seconds — dragging to 60 seconds and winning on HP
  adjudication is still a win, and preserving HP in the endgame has value.
- Army cost: The web version defaults to 2000 gold per side and a default army composition of Spearmen 8 / Sword & Shield 4 / Archers 6 / Lancers 2 / Horse Archers 1;
  this kit's evaluation uses equal rosters of Spearmen 15 / Sword & Shield 10 / Archers 12 / Lancers 8 / Horse Archers 5 (¤3,816 per side, i.e. the web version's "Fair Duel" preset).
  Strategies do not get army-composition authority (deployment is fixed by the player/evaluation) and can only command the already-deployed army;
  but the snapshot contains both sides' complete forces, so do not assume the roster is fixed — write general logic.
- There is no fog of war anywhere: the snapshot contains the precise position/HP/facing/speed/ammunition of all units on both sides.
- The simulation has a fixed step of 1/30 second and a seeded RNG (mulberry32): the same seed and same strategies reproduce exactly.

## Unit Stats (current version as of 2026-12-11, verified against the code)

| Unit | type | Price | HP | Speed | Armor | Shield | Melee | Ranged |
|---|---|---|---|---|---|---|---|---|
| Spearmen | spear | 50 | 95 | 3.15 | 0.16 | 0.24 | 14 dmg / 0.92s, range 4.8m | — |
| Sword & Shield | sword | 80 | 172 | 3.1 | 0.46 | 0.19 | 20 dmg / 0.8s, range 1.45m | — |
| Archers | archer | 56 | 68 | 3.35 | 0.08 | 0.05 | 9 dmg / 1.1s | Arrow 19 dmg / 2.1s, range 80m, 40 arrows, arrow speed 48 |
| Lancers | lancer | 118 | 132 | 7.0 | 0.25 | 0.13 | 18 dmg / 0.85s, range 4.3m (while charging) | Charge base 48 |
| Horse Archers | horsearcher | 130 | 110 | 6.2 | 0.18 | 0.09 | 12 dmg / 0.95s | Arrow 15 dmg / 2.0s, range 68m, 40 arrows, arrow speed 46, can shoot backward while riding away |
| Commander | commander | — | 210 | 7.2 | 0.34 | 0.12 | 26 dmg / 0.7s (about 37 DPS), range 2.2m | Charge 55 (mounted momentum bonus cap ×1.35) |

Damage formula: `actual = base × (0.84~1.16 random) × (1 - armor)`, then multiplied by the flank/back coefficient (see below).
Each side has one Commander, mounted; if he dies, that side loses.

## Core Mechanics (the dividing line between strong and weak is all here)

### Facing-Based Block and Guard Break
- Based on the defender's facing: if the attack comes from the front 120° (dot product >0.5), the Block rate = shield value;
  from the side it is halved; **from the back it is 0**. Arrows can only be blocked from the front; the Block rate against charges is further ×0.45.
- Raising a shield frontally against arrows gives a bonus: Sword & Shield Block rate ×2.2 (cap 0.65) and effective armor +0.15;
  Spearmen ×1.35, armor +0.08. Arrows from the side/back get no such treatment, and back-arrow damage is +15%.
- Blocking consumes stamina (100 points, heavy hits consume more; blocking arrows consumes about 0.45 times as much as melee),
  and when stamina hits bottom there is a **Guard Break**: 2.5 seconds with no shield + 0.8 seconds staggered. Focused Volley fire can break a shield wall —
  first Guard Break, then charge/flank is the standard combo.
- Flank-attack damage +15%, back-attack damage +35% (melee). Flanking is not decoration: synchronized double-flank encirclement
  beats equal-cost Sword & Shield fighting each other 7-3, while splitting forces and engaging early gets them defeated in detail 0-10.

### Attack Windup and Hit Determination
- Melee has a windup (about 40% of the attack interval: Spearmen 0.37s, Sword & Shield 0.29s, lance 0.34s),
  and at the instant of striking the target must still be within range ×1.08 and within the attacker's front 100° sector, otherwise the attack whiffs.
  Kiting and circling to the back can genuinely dodge attacks.
- Spearmen have range 4.8m and strike first; but at point-blank range <1.9m damage is ×0.58, when formation quality <0.62
  damage is ×0.7, and when formation quality >0.55 and hitting cavalry it is ×1.25. The value of a spear formation is in forming up to Brace against cavalry,
  not in scattered skirmishing.
- Lancers not in a charging state have melee damage ×0.72 and range of only 1.45m — stopped cavalry is very weak.

### Spearmen Brace
- When Spearmen are **stationary for >0.6 seconds, speed <0.9, and facing the incoming cavalry frontally** (dot product >0.5), they Brace:
  charge damage is reduced to 12%, the cavalry takes reflected damage (charge base ×0.5×(1-armor)) and the charge is stopped.
- Measured: formed Spearmen 12 against Lancers 5 charging, 10-0, with Brace triggering about 5 times per match.
- But in AI matches enemy cavalry generally goes around the spear line, so Brace's natural trigger rate is low (about 0.01–1.3 times/match).
  Its strategic value is **area denial**: wherever the spear line is placed, enemy cavalry will not dare to pass through there.
  Conversely, your Lancers must never charge formed Spearmen head-on.

### Cavalry Charge Momentum
- A charge requires issuing a charge/flank command and starting to accelerate from a distance >7m; at speed ≥4.35 and
  acceleration distance ≥4m it enters the charge phase. Damage = 48 × momentum × target coefficient × facing coefficient
  × formation coefficient: momentum ranges from 0.4 (low-speed short charge) to 1.3 (full-speed long-distance acceleration).
- Target coefficients: Archers 1.65, Horse Archers 1.35, Sword & Shield 0.55, Spearmen 0.42, Lancers 0.62,
  Commander 0.7; hitting the front ×0.68, hitting the flank/back ×1.32. Hitting formed Spearmen frontally also risks reflected damage.
- Charge cooldown is 5.5 seconds after a charge. Playstyle: pull back to build momentum → hit Archers/flank/back →
  pass through the formation and disengage → regroup and charge again. Repeatedly scraping charges in place is just feeding.

### Arrow Hit Rate vs. Target Speed (Important)
- Arrows use a physical impact-point model: they lead the target based on its speed (lateral lead is incomplete, 0.85 coefficient),
  aiming error grows with distance and target movement speed, and lateral movement is penalized most heavily; misses stick in the ground.
  **There is no shooter-movement penalty** — shooting while retreating is legal; the hard part is hitting a running target.
- Measured hit rates (40m): stationary infantry 93%, infantry advancing head-on 75%,
  Lancers galloping laterally 32%, Lancers charging head-on 73%.
- Corollary: cavalry within Archer range **staying at high speed is defense**; stopping or bunching up makes them targets;
  Archers should prioritize slow/stationary/bunched/already-Guard-Broken targets, and shooting full-speed laterally-crossing cavalry wastes arrows
  (each Archer has only 40). Foot Archers must roughly face the enemy to shoot (dot product ≥0.35),
  while Horse Archers can shoot backward while riding away (any direction), which is the foundation of Horse Archer skirmishing.

### Commander and Guards Protecting the Commander
- The Commander has about 37 DPS and is no longer a one-man army; but his death means defeat, so he remains the decisive factor.
- **Guard protection**: when friendly units are within 14 meters, 50% of the damage the Commander takes is shared among the Guards;
  an isolated Commander takes full damage. The snapshot's `commanders[side].guardCount` can be read for both sides' Guard counts.
- Measured: with 8 Sword & Shield focus-firing, an isolated Commander falls in about 13.9 seconds; with 6 Guards it takes about 15.4 seconds
  and only about 3.7 attackers remain. Hunt the enemy Commander only when his guardCount is low/he is isolated;
  when your own Commander fights, keep Guards inside the ring, and retreat laterally when focus-fired.
- Note the ablation lesson: stuffing the Commander into an infantry mob + dedicating a separate Guard squad instead loses badly
  (the Commander in the mob gets focus-fired, and the main force is split away). Guard protection is about opportunistically using nearby troops,
  not sacrificing formation to protect the Commander.

## Counter Cycle (equal-cost measured, 10 matches each)

- Formed Spearmen > Lancer charge (10-0, Brace)
- Lancers > Archers (10-0, but on average only about 2.9 Lancers remain, so the cost is not small)
- Archers < frontal Sword & Shield (1 win, 2 draws, 7 losses; shield wall resists arrows; Archers need flanking/focused Guard Break)
- Synchronized encirclement > frontal mutual charge (7-3); splitting forces and engaging early gets them defeated in detail (0-10)
- Horse Archers in a frontal shootout with foot Archers are countered by foot Archers; Lancers chasing Horse Archers can catch them but at high cost (0 wins, 8 draws, 2 losses)
- Sword & Shield fighting Spearmen frontally is still strong

## Current Rankings and Cyclical Counters (measured in the first round of multi-AI battles)

Seven-way round-robin (seeds 10400–10409, equal rosters mirrored 60s, 20 matches per pairing, 120 matches per entrant):

| Rank | Strategy | Wins-Draws-Losses | Score Rate |
|---:|---|---:|---:|
| 1 | MiniMax 1.0.0 | 109-2-9 | 0.917 |
| 2 | Muse 0.5.0 | 63-9-48 | 0.563 |
| 3 | Gemini 1.0.0 | 60-11-49 | 0.546 |
| 4 | DeepSeek Warlord 1.0.0 | 55-8-57 | 0.492 |
| 5 | Muse 0.3.0 | 39-11-70 | 0.371 |
| 6 | Grok 1.0.0 | 34-14-72 | 0.342 |
| 7 | ChatGPT Apex 1.4.0 | 27-11-82 | 0.271 |

Afterward, Muse 0.6.0 in a holdout on completely new seeds **beat MiniMax 39-1** (40 matches,
37 of them by killing the Commander), and scored 0.500 against DeepSeek, 0.600 against Gemini, 0.575 against Muse 0.5.0,
and ≥0.950 against the rest — currently the strongest overall, but not invincible. **There is no absolute king; it is cyclical counters**:

- **MiniMax is strong in system endurance**: rolling anchor that only advances and never retreats, Spearmen in front and Sword & Shield behind (Spearmen
  holdPosition to preserve formation + Brace), Archers advancing to about 68m to hunt Archers without crossing the spear line, Lancers
  flanking only at t>22, Commander stationed behind the Archers inside the Guard ring. It draws with strong opponents for the first 30 seconds, then after 30 seconds uses
  its system to grind the opponent's whole line into collapse (against 0.5.0 the HP differential widened from −65 to −1777).
  It went 20-0-0 against each of Gemini/0.5.0/0.3.0.
- **MiniMax's fatal weakness**: fixed Commander position + Lancers starting late. 0.6.0 used Lancers in an
  **early waypoint raid at t≈9 seconds** to punch through the Archer line and hunt the Commander; ablation proved timing is everything —
  departing at t20 against MiniMax went 0-0-20, departing at t9 went 18-0-2.
- **DeepSeek is one of MiniMax's natural predators** (11-1-8, its 8 wins being the only ones in the whole field):
  Spearmen formed into a wall (Brace about 5 times/match), Archers/Horse Archers survive, Commander does not fight; the conservative system
  happens to counter the rolling-anchor advance. But it scored only 0.250 against Muse 0.5.0 and was drawn by 0.6.0
  — pure defense can counter the champion, but cannot counter the whole field.
- **Gemini's increments**: range-gated focus fire (shooters do not cross the infantry screen into the enemy Archers' fire zone),
  infantry anti-detachment, and no-arrow retreat. Diagnosis found the old version lost to it mainly because its Horse Archers were shot to collapse
  (endgame Horse Archer HP differential −291/−337, accounting for most of the total difference), not because of infantry or the Commander.

### Meta Lessons (must read before revising)

1. **Commander positioning and flank vigilance are decisive**: a Commander in a fixed position with no flank vigilance will be
   killed by an early Lancer raid, and no matter how strong the system is, it is wasted. Give the Commander room to maneuver, keep Guards in the ring,
   and leave a reserve or vigilance on the flanks; hunt the Commander only when he is isolated/the flank is empty — do not mindlessly dive in.
2. **The timing window for early raids**: when the enemy Lancers have not yet started and the Archer line has not yet formed (on the order of t≈9s)
   is the raid window; too late and you are just charging a spear formation and feeding. Conversely, defense against raids must also be set up in this window.
3. **Persistent squad cohesion is a hidden variable**: using squad_create + persistent squad_order
   to maintain squads is far stronger than fragmented per-unit orders (ablation: against DeepSeek, HP differential
   −1353→−340). Deduplicate commands and do not resend when intent is unchanged, to preserve formationQuality.
4. **Ranged range-gating**: choose Volley targets at positions where shooters do not need to cross their own infantry screen,
   use narrow-window Volleys; focus fire on the weakest enemy Archer; when out of arrows, retreat — do not stand there as a target.
5. **Spear wall holdPosition on contact**: when engaging, halt and form up to preserve formation quality and Brace,
   with Sword & Shield counter-charging at the contact line, rather than the whole line mindlessly advancing and scattering the formation.
6. **Every champion has a structural weakness**: a targeted counter can beat the champion, but you must simultaneously hold
   the floor against the whole field (have answers both to DeepSeek-style conservative systems and to early raids),
   otherwise you are just one link in the cyclical counters.

## Key Points for Writing a Strong Agent

1. **Command persistence**: Commands remain in effect persistently; do not resend the same command every 1.2 seconds
   (re-anchoring the formation disrupts formationQuality). Only issue orders when intent changes,
   and use memory to record the last command signature for deduplication — this is one of the keys to 0.3.0 being stronger than its predecessors.
2. **Formation integrity**: formationQuality affects Spearmen damage and resistance to charges;
   advance as a whole squad and maintain support distances (Sword & Shield in front, Spearmen about 6–10m behind, Archers within range),
   and do not feed units piecemeal into range.
3. **Timing**: Build up a Volley Guard Break before charging; build cavalry momentum before impact; when enemy cavalry charges, halt the spear line to Brace,
   and advance immediately after the charge is repelled. The decision interval is 1.2 seconds, so leave enough lead time.
4. **Focus fire**: focus a specific unit or volley an area to collapse one point, rather than spreading damage evenly.
   Note that focus cannot target the enemy Commander (he is not in units and will be rejected) — to hunt the Commander, use
   position commands (attackMove to the Commander's position) + prioritize.
5. **Conditional Commander engagement**: Fight only with local superiority, Guards in the ring, and a clear retreat route; retreat when focus-fired.
   Zero Commander deaths is the mark of a strong Agent (0.6.0 had zero deaths in 160 holdout matches).
6. **Speed is defense**: Cavalry does not stop; Archers pick slow targets; arrows are a limited resource (40).
7. **Defensive programming**: The snapshot may contain dead units and empty arrays; if decide throws, that means no commands this time
   and an error is recorded. Clamp target coordinates to ±88; filter out dead/enemy units before issuing orders.
8. **Latency**: decide must return synchronously and quickly (target p95 < 50ms; reference implementations are about 0.1–0.3ms).
   Do not do heavy search inside decide; a 1.2-second decision interval does not mean you can compute for 1.2 seconds —
   the web version executes synchronously, and stuttering will slow down the whole game.

## Evaluation Hygiene (please follow this, otherwise conclusions are not credible)

- Separate tuning seeds from reporting seeds: use one set for tuning and report on a different, unseen set
  (change `evaluate.mjs`'s starting seed). Win rates tuned against fixed seeds are fake.
- Mirrored both sides: for each seed, play one match as red and one as blue to eliminate deployment/first-move bias (tools already do this by default).
- Sample size: at least 10 seeds × 2 sides = 20 matches per opponent before drawing conclusions; **for close matchups
  (score rate 0.4–0.6), use 20 seeds × 2 sides = 40 matches** — measured swings of 0.675 vs. 0.325 have occurred between two blocks of 20 matches
  for the same version, so 20 matches have noise of about ±0.1.
- For the secondary metric, look at **HP differential per match** (evaluate output): when wins/losses are close, HP differential better
  distinguishes real strength and can also reveal fragile playstyles that "won, but barely".
- Rejected batches must be 0. Fix protocol errors first, then talk about tactical strength.
- When reporting, give: opponent, seed range, number of matches, wins-draws-losses, Commander survival/death, and number of rejected batches.

## Delivery

Finally deliver a single-file `.mjs` (zero imports, exporting meta + decide), and **bump the version number**
(meta.version) to make it easy to distinguish from the previous version and store both in the library for comparison.
In the web version of the game: top-right "Agent Management" → upload custom strategies (multiple can be uploaded) →
assign to the blue or red side to battle against built-in strategies and spectate; on the army-composition page, the "Fair Duel" preset gives equal rosters in one click,
and on the settlement page you can replay with the same seed / rematch with a new seed; the replay panel has a damage ledger and JSON export.
Uploaded code runs only in the local browser.
