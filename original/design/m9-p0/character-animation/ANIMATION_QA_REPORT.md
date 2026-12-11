# Snowfield M9-P0.3 Animation QA

Date: 2026-12-10  
Result: **pass**

## Validation environment

- Blender 5.3.0
- MCP for Blender 2.3, live scene connected
- Safe mode enabled
- Project frame rate: **24 FPS**
- Armature: 20 total bones, 19 deform bones, 1 non-deform `Root`
- Character forward `-Y`, up `+Z`

## Structure checks

- Exactly six Actions exist with exact required names.
- No second armature or duplicated character mesh was created.
- The original 20-bone hierarchy is unchanged.
- `Body_Mesh`: 1,494 vertices, 2,860 triangles, 19 vertex groups.
- `Shield_Mesh`: 218 vertices, 420 triangles, parented to `Hand.R`.
- `Sword_Mesh`: 141 vertices, 262 triangles, parented to `Hand.L`.
- All actions use one object slot for `Armature`.
- All actions have a fake user and a muted `CLIP_*` NLA track.
- No Action has object-level or mesh-level animation channels.
- No action animates bone scale.
- Rest Pose remains unchanged when all Actions are unassigned.

## Root motion

For all six Actions, on every sampled frame:

- Root F-curves: **none**
- Root world-head offset: **0.0 m**
- Armature object location: `(0, 0, 0)`
- Armature object rotation: `(0, 0, 0)`
- Armature object scale: `(1, 1, 1)`

Walk, Run and Death therefore do not move the character through world space.
The only translation channel is on `Pelvis`, where it is used for ground
contact and the vertical component of the fall.

## Loop checks

The project `blender-animation/loop_check.py` result:

| Action | Endpoint pose difference | Pops | Speed hitches |
| --- | ---: | ---: | ---: |
| Idle | 0.0 | 0 | 0 |
| Walk | 0.0 | 0 | 0 |
| Run | 0.0 | 0 | 0 |
| Block | 0.0 | 0 | 0 |

Logs:

- `loop_idle.log` / `loop_idle.json`
- `loop_walk.log` / `loop_walk.json`
- `loop_run.log` / `loop_run.json`
- `loop_block.log` / `loop_block.json`

Attack and Death are intentionally not cyclic. Attack recovers to the same
guard pose used at its start, but `use_cyclic` is false. Death ends in a
grounded pose and has `use_cyclic` false.

## Per-frame deformation checks

All frames of all six clips were evaluated through the Armature modifier.

| Action | Finite deformation | Degenerate faces | Lowest body Z (m) | Highest floor gap (m) |
| --- | --- | ---: | ---: | ---: |
| Idle | yes | 0 | -0.00000043 | 0.00000000 |
| Walk | yes | 0 | 0.00000011 | 0.00000027 |
| Run | yes | 0 | 0.00000010 | 0.06000024 |
| Attack | yes | 0 | -0.00000043 | 0.00000000 |
| Block | yes | 0 | 0.00199999 | 0.00200023 |
| Death | yes | 0 | -0.00000072 | 0.00000000 |

Negative values below one micrometre are numerical precision at the resting
ground surface. No visible penetration or non-finite/degenerate deformation
was found.

## Walk foot phases

| Foot | Support frames | Swing frames | Support-foot Z range |
| --- | --- | --- | ---: |
| Left | 5–16 | 17–25 and 1–4 | ~0.0000001–0.0000002 m |
| Right | 17–25 and 1–4 | 5–16 | ~0.0000001–0.0000003 m |

The support foot remains vertically locked to the ground while moving
backward in in-place space from about `Y=-0.239 m` to `Y=-0.010 m`.

## Run foot phases

| Phase | Frames |
| --- | --- |
| Right stance | 10–13 |
| Left stance | 20–21 and 1–2 |
| Flight 1 | 3–9 |
| Flight 2 | 14–19 |

Left stance maximum ground gap: `0.00573 m`.  
Right stance maximum ground gap: `0.02073 m`.  
Maximum flight clearance: `0.06000 m`.

These short stance windows deliberately distinguish Run from Walk without
introducing a large jump.

## Attack phase QA

- Preparation: frames **1–7**
- Swing: frames **8–15**
- Recovery: frames **16–25**
- Sword driving chain: `Chest`, `Shoulder.L`, `UpperArm.L`, `LowerArm.L`,
  `Hand.L`
- Shield remains in a guarded position throughout.
- The rendered preparation, swing and recovery frames show no obvious blade
  penetration through the torso or shield.
- No gameplay attack event was created.

## Death QA

- Final fall hold: frames **34–37**
- Frames 34 and 37 pose-matrix delta: **0.0**
- Root remains fixed at the origin.
- The final body mesh reaches the ground without sinking.
- Both equipment objects remain attached and visible.
- The clip is non-cyclic.

## Equipment and weights

- Shield parent after all animation samples: `Hand.R`.
- Sword parent after all animation samples: `Hand.L`.
- Maximum shield-to-hand attachment variation: `< 2.2 × 10⁻⁷ m`.
- Maximum sword-to-hand attachment variation: `< 1.1 × 10⁻⁷ m`.
- No equipment object has independent animation keys.
- `rig_check.py --profile game`: **pass**, 0 errors, 0 warnings.
- `qa_check.py --profile game` in Rest Pose: **pass**, 0 errors,
  0 warnings.
- Body weights remain normalized and ≤4 influences per vertex.
- No non-manifold, boundary, degenerate, inverse-normal or duplicate-vertex
  regressions were found.

## Evidence files

- `animation_qa.log` / `animation_qa.json`
- `rig_check.log` / `rig_check_report.json`
- `qa_game_report.log` / `qa_game_report.json`
- `scene_audit.log` / `scene_audit.json`
- `reopen_verify.log`
- `renders/animation_review_sheet.png`

The ten required pose renders and six GLB re-import renders all decode
successfully.
