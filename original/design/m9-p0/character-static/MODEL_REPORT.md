# M9-P0.1 Standard Infantry Static Model

Date: 2026-12-10

## Status

**validated** (2026-12-10). All required static-model deliverables, QA records,
GLB re-import evidence, and screenshots are present and internally consistent.

Static-model visual acceptance asset. No armature, skin weights, animation, or
Snowfield game integration are included in this stage.

## Recovery validation

The final assets were checked in place after the interrupted run. No model
geometry was rebuilt, no screenshot set was regenerated, and the GLB was not
re-exported.

- The current `.blend` SHA-256 matches the hash recorded during production.
- The current GLB SHA-256 matches the hash recorded during production.
- GLB mtime is `2026-12-10 13:18:06`; its successful clean re-import report is
  from `2026-12-10 13:19:16`.
- The current `.blend` was saved at `2026-12-10 13:18:51`, and the passing QA
  report was generated from that file at `2026-12-10 13:20:11`.
- A final read-only Blender 5.3 audit found exactly three objects in the
  `StandardInfantry_Static` collection.
- All 25 production/model-review PNGs and all 11 original preview PNGs decode
  successfully.

## Reference audit

- Source scene: `../character-preview/m9_p0_character_visual_preview.blend`
- Original scene SHA-256 before work:
  `2500E99CE8B505CE541D1A7E7E431C491DD836E2AB31EF57F59A51539180FC17`
- Original scene SHA-256 after work: unchanged.
- The task text referenced
  `../character-preview/m9_p0_character_visual_preview.glb`, but that file does
  not exist in the project. No `.glb` or `.gltf` file exists elsewhere in the
  repository. The production model was therefore derived from the verified B
  geometry in the preview `.blend`.

## Deliverables

- `standard_infantry_static.blend`
- `standard_infantry_static.glb`
- `renders/`
- `qa_game_report.json`
- `qa_game_report.log`
- `scene_audit.json`
- `scene_audit.log`
- `glb_import_report.json`
- `verify_glb_import.py`

SHA-256:

- `.blend`: `2207C4B67830627BFC016EFF1AF689513BEC8098B1B650B797BBFF523117D7EF`
- `.glb`: `AB70A09F340328BB16C0D9217FFE2733338D541BE0311E0B57F394530AC1069E`

## Scene and axes

- Scene: `M9P0_StandardInfantry_Static`
- Unit system: Metric
- Unit scale: 1.0
- Character forward: `-Y`
- Character up: `+Z`
- `Body_Mesh` origin: `(0, 0, 0)`, between the feet at ground level.
- Formal model collection: `StandardInfantry_Static`, with exactly 3 mesh
  objects.
- The scene also retains a non-deliverable `Preview_Ground` display helper in
  the `PreviewStage` collection. It is excluded from all formal-model and GLB
  counts.
- Lowest point: `Z = 0`.
- Overall dimensions: `1.210 × 0.444 × 1.718 m`.
- Body-only dimensions: `0.970 × 0.369 × 1.718 m`.
- Head height: `0.356 m`.
- Head-to-body ratio: `4.826`.

## Mesh structure

| Object | Vertices | Edges | Polygons / triangles | Islands | Material slots |
| --- | ---: | ---: | ---: | ---: | ---: |
| `Body_Mesh` | 1,494 | 4,290 | 2,860 | 32 | 3 |
| `Shield_Mesh` | 218 | 630 | 420 | 4 | 4 |
| `Sword_Mesh` | 141 | 393 | 262 | 5 | 2 |

Total exported geometry: **3 meshes, 3,542 triangles, 6 materials**.

The body contains separate closed geometry islands for the head, torso, pelvis,
limb segments, joint shells, guards, hands, and feet. This keeps the object
count low while preserving clean regions for later vertex groups. Shield and
sword remain independent objects for binding to hand bones.

## Design decisions

- Retained B's 4.826-head silhouette.
- Reduced the shoulder, elbow, and knee shell protrusion.
- Replaced exposed spherical knees with dark joint bands plus compact guards.
- Added dark ankle cuffs to connect the lower legs to the feet and remove gaps.
- Reduced the shield from the preview's approximate `0.50 × 0.64 m` to
  `0.46 × 0.574 m`.
- Moved the sword grip through the right hand volume. The palm wraps the grip,
  with a visible pommel/upper grip, guard, blade, transition block, and tip.
- Added an unobtrusive chest plate, waist band, shoulder caps, elbow guards,
  and knee guards without adding texture or high-frequency armor detail.

## Materials

Blue-team assignment:

- `BlueTeam_Body`
- `BlueTeam_Armor`
- `Infantry_Joint_Dark`
- `Infantry_Shield_Face`
- `Infantry_Metal`
- `Infantry_Sword_Grip`

The formal model uses 6 unique materials and the GLB exports those same 6
materials. The `.blend` contains 9 material datablocks in total: the 6 formal
materials, unused `RedTeam_Body` and `RedTeam_Armor` alternates with fake users,
and the `Preview_Ground` helper material.

## QA

`blender-asset-qa/scripts/qa_check.py --profile game` result:

- `pass`: true
- Errors: 0
- Warnings: 0
- Non-manifold edges: 0
- Boundary edges: 0
- Degenerate faces: 0
- Zero-length edges: 0
- Inconsistent-normal edges: 0
- Duplicate vertices: 0
- Loose vertices: 0
- Inside-out islands: 0
- Z-fighting pairs: 0
- Floating parts: 0
- N-gons: 0
- Zero-area UV faces: 0
- UV overlap: 0%
- Ground penetration: none
- Object scale: `1, 1, 1`

`blender-scene-setup/scripts/scene_audit.py` result:

- Units: Metric, scale 1.0, meters
- Issues: none
- Missing images: none
- Absolute image paths: none
- Orphans: 0
- Linked libraries: none

## GLB export and re-import

Export preset: `blender-export-pipelines` `gltf` preset, no animation.

The existing re-import result was retained because the GLB has not changed since
that check. A final container audit confirmed a valid glTF 2.0 header and a
declared binary length equal to the on-disk length. No additional GLB export or
re-import was performed during recovery.

GLB structure:

- Nodes: 3
- Meshes: 3
- Materials: 6
- Images: 0
- Skins: 0
- Animations: 0
- Triangles: 3,542
- Extensions: none

Re-import into an empty Blender scene succeeded:

- Objects: `Body_Mesh`, `Shield_Mesh`, `Sword_Mesh`
- Armatures: 0
- Actions: 0
- Bounds: `1.210 × 0.444 × 1.718 m`
- Ground minimum: `Z = 0`
- Material assignments retained.
- Front and three-quarter re-import renders were inspected.
- GLB size: `284,772` bytes.
- Re-import vertex counts increase from normal/material seam splitting
  (`Body_Mesh` 6,344; `Shield_Mesh` 1,004; `Sword_Mesh` 616), while polygon and
  triangle counts remain unchanged.

## Visual evidence

All listed files exist under `renders/` and decode successfully.

Required orthographic and three-quarter views:

- `renders/front.png`
- `renders/back.png`
- `renders/left.png`
- `renders/right.png`
- `renders/three_quarter_front.png`
- `renders/three_quarter_back.png`
- `renders/equipment_grip_closeup.png`
- `renders/joints_head_shoulders_elbows_knees.png`

Distance checks:

- `renders/distance_near.png`
- `renders/distance_normal.png`
- `renders/distance_far.png`

Skill-generated QA sheets:

- `renders/review_material_sheet.png`
- `renders/review_wire_sheet.png`

GLB re-import checks:

- `renders/glb_reimport_front.png`
- `renders/glb_reimport_three_quarter.png`

Per-view QA material sheets:

- `renders/review_material_sheet_front.png`
- `renders/review_material_sheet_back.png`
- `renders/review_material_sheet_left.png`
- `renders/review_material_sheet_right.png`
- `renders/review_material_sheet_three_quarter.png`

Per-view QA wireframe sheets:

- `renders/review_wire_sheet_front.png`
- `renders/review_wire_sheet_back.png`
- `renders/review_wire_sheet_left.png`
- `renders/review_wire_sheet_right.png`
- `renders/review_wire_sheet_three_quarter.png`

## Future rigging notes

- Do not rebuild the model before rigging; use the existing `Body_Mesh` islands
  for vertex groups.
- Expected groups include Head, Chest, Spine, Pelvis, shoulder/arm/hand chains,
  and upper/lower leg/foot chains.
- `Shield_Mesh` origin is at its handle (`-0.41, -0.135, 0.94`).
- `Sword_Mesh` origin is at its grip (`0.41, -0.085, 0.83`).
- Keep the shield and sword as separate objects and parent/bind them to the
  corresponding hand bones.

## Not yet completed

- No armature, bone hierarchy, skin weights, or deformation test exists.
- No animation or animation actions exist.
- No Snowfield combat-system integration exists.
- No runtime/game-engine performance validation was performed.
- Final visual approval remains outstanding.
- No required M9-P0.1 static-model asset or review screenshot is missing.

## Scope boundary

No armature, weights, animation, gameplay integration, or runtime performance
testing was performed. Development stops here pending visual approval.
