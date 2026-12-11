# Snowfield M9-P0.3 GLB Export and Re-import

Date: 2026-12-10  
Result: **pass**

## Export

- Source:
  `standard_infantry_animated.blend`
- Output:
  `standard_infantry_animated.glb`
- Workflow: `blender-export-pipelines` `gltf` preset
- Format: binary glTF 2.0
- Export mode: `ACTIONS`
- Force sampling: enabled
- Include all bones: enabled through `export_def_bones=false`
- Selected content: `Armature`, `Body_Mesh`, `Shield_Mesh`, `Sword_Mesh`
- Excluded from GLB: preview ground, cameras, lights and QA camera

## GLB container

| Metric | Result |
| --- | ---: |
| Nodes | 24 |
| Meshes | 3 |
| Materials | 6 |
| Images/textures | 0 |
| Skins | 1 |
| Animations | 6 |
| Triangles | 3,542 |
| Extensions | 0 |
| File size | 528,724 bytes (516.3 KiB) |

Animation names, verified directly from the GLB JSON chunk:

1. `Attack`
2. `Block`
3. `Death`
4. `Idle`
5. `Run`
6. `Walk`

SHA-256:

`6957237A0132D1E2CC07B42B4B328419DD8289F52957063BCD8D431D2D7F3949`

## Clean-scene re-import

`verify_animated_glb.py` imports the GLB into a factory scene after removing
all startup objects. It then assigns and evaluates every imported Action over
its complete frame range and renders one representative frame from each clip.

Result: **pass**

| Clip | Imported frames | Duration | Root motion | Loop endpoint delta |
| --- | --- | ---: | ---: | ---: |
| Idle | 1–49 | 2.000 s | 0.0 m | 0.0 |
| Walk | 1–25 | 1.000 s | 0.0 m | 0.0 |
| Run | 1–21 | 0.833 s | 0.0 m | 0.00000018 |
| Attack | 1–25 | 1.000 s | 0.0 m | 0.0 |
| Block | 1–25 | 1.000 s | 0.0 m | 0.00000025 |
| Death | 1–37 | 1.500 s | 0.0 m | final pose retained |

Additional imported checks:

- All six Actions are present with their exact names.
- All six can be assigned to the imported armature and evaluated.
- 20 bones are retained, including `Root`.
- The body uses a valid Skin and finite deformation.
- Material count is 6.
- Imported overall rest bounds: `1.210 × 0.444 × 1.718 m`.
- Ground minimum: `Z = 0`.
- `Shield_Mesh` remains parented to `Hand.R`.
- `Sword_Mesh` remains parented to `Hand.L`.
- Equipment/hand offsets vary by less than `2.2 × 10⁻⁷ m`.
- No animation penetrates the ground beyond numerical tolerance.
- No unexpected preview ground or scene mesh is present.

## Re-import screenshots

- `renders/glb_Idle.png`
- `renders/glb_Walk.png`
- `renders/glb_Run.png`
- `renders/glb_Attack.png`
- `renders/glb_Block.png`
- `renders/glb_Death.png`
- Summary: `renders/glb_animation_roundtrip_sheet.png`

## Source preservation

The rigged source and GLB were not overwritten:

- Rigged `.blend`:
  `17816B5A2E1962D30A58E00CF9DB23789C11E0B55164E4B665D26B7F025E8900`
- Rigged `.glb`:
  `8F1546BCEC03E7D608ADE9C8273CA01AE3ACCF45BCF6A13A691A9D58641EFC75`

The static-stage hashes also remain unchanged:

- Static `.blend`:
  `2207C4B67830627BFC016EFF1AF689513BEC8098B1B650B797BBFF523117D7EF`
- Static `.glb`:
  `AB70A09F340328BB16C0D9217FFE2733338D541BE0311E0B57F394530AC1069E`

## Known limitations

- glTF 2.0 does not store a standard loop flag. The source Actions have
  cyclic metadata; runtime clip looping must be configured in M9-P0.4.
- Blender's glTF importer generates a temporary `Icosphere` bone-display
  helper. It is not a GLB mesh; the GLB declares exactly three meshes. The
  verifier excludes this importer aid from formal object and bounds checks.
- The GLB contains no animation events for Attack, Block or Death. Those
  state/event mappings are intentionally deferred to M9-P0.4.
