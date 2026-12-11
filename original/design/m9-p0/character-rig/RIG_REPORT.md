# Snowfield M9-P0.2 Standard Infantry Rig

Date: 2026-12-10  
Status: **implementation and validation complete; awaiting user acceptance**

## Scope and protection

This stage adds the game armature, body skin weights, equipment binding, pose
validation, GLB round-trip validation, screenshots and reports. It does not add
the six production animations or integrate the character into the Snowfield
combat system.

Repository state before work:

- Branch: `feature/m8-v2-commander-control`
- HEAD: `67b61545c18bbedbf8fd5ae6360bddf21af40153`
- The worktree already contained unrelated untracked files. They were not
  modified.

The validated static files were opened read-only as the sole modeling source.
The static hashes still match `MODEL_REPORT.md` after rig development:

- `standard_infantry_static.blend`:
  `2207C4B67830627BFC016EFF1AF689513BEC8098B1B650B797BBFF523117D7EF`
- `standard_infantry_static.glb`:
  `AB70A09F340328BB16C0D9217FFE2733338D541BE0311E0B57F394530AC1069E`

No static asset, combat simulation file, Agent protocol file or skill was
overwritten. No Git commit was created.

## Deliverables

- `standard_infantry_rigged.blend`
  - SHA-256:
    `13D7C4A6E71FF3387FD60D4B2E1E538411208E635CEC67B4F0BB2E5BC433B36B`
- `standard_infantry_rigged.glb`
  - SHA-256:
    `8F1546BCEC03E7D608ADE9C8273CA01AE3ACCF45BCF6A13A691A9D58641EFC75`
- `RIG_REPORT.md`
- `WEIGHT_QA_REPORT.md`
- `EXPORT_REPORT.md`
- `renders/`
- Supporting logs/JSON: `rig_check.*`, `qa_game_report.*`,
  `scene_audit.log`, `export.*`, `glb_import_verify.*`,
  `glb_import_report.json`, `reopen_verify.log`
- Re-import verifier: `verify_rigged_glb.py`

## Environment and coordinate convention

- Blender: 5.3.0
- MCP for Blender: 2.3
- `BLENDER_MCP_SAFE_MODE=1`
- Metric scene, unit scale 1.0, dimensions in metres
- Character forward: `-Y`
- Character up: `+Z`
- Character anatomical left: `+X`
- Character anatomical right: `-X`
- Ground contact: `Z = 0`
- Armature and all mesh objects have location `(0, 0, 0)`, rotation 0 and
  scale 1, except that equipment is intentionally attached at its authored
  grip transform.

The left/right convention was checked against the rendered character as well
as the coordinates. The shield occupies `X < 0` and is held by the character's
right hand. The sword occupies `X > 0` and is held by the character's left
hand.

## Skeleton

The final hierarchy is:

```text
Root
└── Pelvis
    ├── Spine
    │   └── Chest
    │       ├── Neck
    │       │   └── Head
    │       ├── Shoulder.L
    │       │   └── UpperArm.L
    │       │       └── LowerArm.L
    │       │           └── Hand.L
    │       └── Shoulder.R
    │           └── UpperArm.R
    │               └── LowerArm.R
    │                   └── Hand.R
    ├── UpperLeg.L
    │   └── LowerLeg.L
    │       └── Foot.L
    └── UpperLeg.R
        └── LowerLeg.R
            └── Foot.R
```

Bone counts:

- Total bones: **20**
- Deform bones: **19**
- Non-deform control bones: **1** (`Root`)
- Max bone influences per body vertex: **2**
- Constraints: **0**
- Actions: **0**

`Root` is at the world origin and is retained in the exported GLB. There are
no IK, control-rig or correction bones in this phase.

## Joint placement

Joint pivots were read from the existing joint spheres and limb tube extents:

| Chain | Principal joints |
| --- | --- |
| Spine | Pelvis `(0,0,0.79)` → Spine `(0,0,0.96)` → Chest `(0,0,1.12)` → Neck `(0,0,1.32)` → Head `(0,0,1.40)` |
| L arm | Shoulder `(0.11,0,1.30)` → UpperArm `(0.29,0,1.30)` → elbow `(0.345,-0.005,1.09)` → wrist `(0.41,-0.085,0.84)` |
| R arm | Shoulder `(-0.11,0,1.30)` → UpperArm `(-0.29,0,1.30)` → elbow `(-0.345,-0.005,1.09)` → wrist `(-0.41,-0.085,0.84)` |
| L leg | Hip `(0.14,0,0.78)` → knee `(0.14,-0.005,0.43)` → ankle `(0.14,0.02,0.12)` → toe |
| R leg | Hip `(-0.14,0,0.78)` → knee `(-0.14,-0.005,0.43)` → ankle `(-0.14,0.02,0.12)` → toe |

The Armature object has identity transforms. The original pose is retained as
the bind pose; no geometry, scale or silhouette was rebuilt.

## Equipment binding

- `Shield_Mesh` → `Armature / Hand.R`
- `Sword_Mesh` → `Armature / Hand.L`

Both meshes remain independent objects. They use rigid bone parenting, which
preserves their authored grip transforms and avoids deforming the equipment.
The source and imported GLB both preserve these bone-parent relationships.

## Validation summary

- `blender-character-rigging/rig_check.py`: **pass**, 0 errors, 0 warnings.
- `blender-asset-qa/qa_check.py --profile game`: **pass**, 0 errors,
  0 warnings.
- `blender-scene-setup/scene_audit.py`: metric units and images pass; it only
  reports the intentional object name `Armature` and the nonzero local rotation
  of the bone-parented shield. Both are expected for this binding and are not
  topology/unit failures.
- Ungrounded vertices: **0**
- Vertices over four influences: **0**
- Non-normalized body vertices: **0**
- Vertex-group/bone mismatches: **0**
- Sampled left/right weight asymmetries: **0**
- Rest-pose vertex deviation from the undeformed body: **< 0.000001 m**
- Body dimensions: `0.970 × 0.369 × 1.718 m`
- Overall asset dimensions: `1.210 × 0.444 × 1.718 m`
- Ground minimum: `Z = 0`
- The saved `.blend` was reopened headlessly with 20 bones, 19 deform bones,
  zero actions and an identity Rest Pose.

## Visual evidence

Required screenshots are under `renders/`:

- `skeleton_front.png`
- `skeleton_side.png`
- `skeleton_three_quarter.png`
- `arms_bend_test.png`
- `legs_bend_test.png`
- `torso_head_test.png`
- `shield_binding_test.png`
- `sword_binding_test.png`
- `full_body_combo_test.png`
- `final_rest_front.png`
- `final_rest_three_quarter.png`
- `glb_reimport_rest.png`
- `glb_reimport_pose.png`
- Contact sheets: `pose_review_sheet.png`

The material renders and the armature x-ray viewport captures were inspected.
No obvious skin tearing, detached equipment or unintended body-part motion was
observed.

## Known limitations

- The source model is intentionally a low-poly, mechanically segmented
  character. Rigid joint armor is allowed to nest slightly into adjacent
  shells at extreme angles.
- No corrective shape keys or secondary controls were added. They are not
  required for this stage, but very aggressive future animation may need them.
- No formal animation Actions exist, as required by the phase boundary.
- Blender's glTF importer generates a temporary bone-display `Icosphere`
  helper when opening this rig. It is not present in the GLB container (the
  GLB declares exactly three meshes) and is removed by the clean-room verifier
  before bounds and object-count checks.

The stage is paused here for user acceptance before M9-P0.3 animation work.
