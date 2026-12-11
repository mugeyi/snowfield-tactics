# Snowfield M9-P0.3 Standard Infantry Animation

Date: 2026-12-10  
Status: **animation and export validation complete; awaiting user acceptance**

## Scope

This stage adds six independent, game-ready animation Actions to the accepted
M9-P0.2 standard-infantry rig:

- `Idle`
- `Walk`
- `Run`
- `Attack`
- `Block`
- `Death`

No mesh, bone hierarchy, vertex group or weight was rebuilt or reassigned. No
gameplay code, Agent protocol, simulation logic or existing skill was modified.
No Git commit was created.

## Repository state

- Branch: `feature/m8-v2-commander-control`
- HEAD: `67b61545c18bbedbf8fd5ae6360bddf21af40153`
- The worktree already contained unrelated untracked files. They were left
  untouched.

The accepted source rig and GLB were opened as inputs:

- `../character-rig/standard_infantry_rigged.blend`
- `../character-rig/standard_infantry_rigged.glb`

Input hashes before animation work:

- Rigged `.blend`:
  `17816B5A2E1962D30A58E00CF9DB23789C11E0B55164E4B665D26B7F025E8900`
- Rigged `.glb`:
  `8F1546BCEC03E7D608ADE9C8273CA01AE3ACCF45BCF6A13A691A9D58641EFC75`

The animation `.blend` was created first by Save As. The accepted rig and all
earlier static assets remain untouched.

## Deliverables

- `standard_infantry_animated.blend`
  - 288,738 bytes
  - SHA-256:
    `C31468063B5849F062A9299391C265F367A828F794275960BC35B1BDFDEE7DD2`
- `standard_infantry_animated.glb`
  - 528,724 bytes (516.3 KiB)
  - SHA-256:
    `6957237A0132D1E2CC07B42B4B328419DD8289F52957063BCD8D431D2D7F3949`
- `ANIMATION_REPORT.md`
- `ANIMATION_QA_REPORT.md`
- `EXPORT_REPORT.md`
- `renders/`
- Local validation tools/logs and JSON evidence listed in
  `ANIMATION_QA_REPORT.md`

## Scene and playback settings

- Blender 5.3.0
- MCP for Blender 2.3 connected on `127.0.0.1:9876`
- Safe mode remained enabled
- Metric scene, unit scale 1.0
- Character forward: `-Y`
- Up: `+Z`
- Root: `(0, 0, 0)`
- The project already used **24 FPS**, so that rate was retained.
- The six Actions use quaternion bone rotation and do not animate bone scale.
- The `.blend` opens in Rest Pose with no active Action; all six clips remain
  stored with fake users and one muted NLA track each.

## Actions

| Action | Frames | Duration at 24 FPS | Play mode | F-curves | Keys | Main motion |
| --- | ---: | ---: | --- | ---: | ---: | --- |
| `Idle` | 1–49 | 2.000 s | loop | 79 | 527 | breathing and subtle guard-weight shift |
| `Walk` | 1–25 | 1.000 s | loop, in-place | 79 | 1,975 | alternating contact and passing phases |
| `Run` | 1–21 | 0.833 s | loop, in-place | 79 | 1,659 | longer stride, body lean and short flight phases |
| `Attack` | 1–25 | 1.000 s | single-use | 79 | 607 | sword preparation, slash and recovery |
| `Block` | 1–25 | 1.000 s | loop | 79 | 455 | sustained front-facing shield guard |
| `Death` | 1–37 | 1.500 s | single-use | 79 | 643 | backward loss of balance and grounded hold |

Every Action contains rotation channels for all 19 deform bones and a location
channel only for `Pelvis`. `Root` has no animation channels. The 79 curves per
Action therefore consist of 76 quaternion curves and 3 Pelvis-location curves.

## Idle

- Key poses are at frames 1, 13, 25, 37 and 49.
- Frames 1 and 49 are pose-identical.
- Chest and Spine provide a restrained breathing cycle.
- Pelvis supplies a small side-to-side weight shift.
- Head remains stable and nearly still.
- Shield remains vertically oriented at the right side of the torso.
- Sword arm remains in a controlled low guard.
- No vertical hop was introduced.

## Walk

Walk is an in-place FK cycle with a 24-frame period. Frame 25 duplicates frame
1 and is intended to be dropped or handled as the loop seam by the future
engine integration.

Actual ground-contact phases measured from the evaluated feet:

| Foot | Support | Swing |
| --- | --- | --- |
| Left | 5–16 | 17–25 and 1–4 |
| Right | 17–25 and 1–4 | 5–16 |

- One foot remains on the floor throughout the cycle.
- Both feet are on the floor during the brief contact transfer near frames
  4–5 and 16–17 through pose interpolation.
- Shield is held forward by an analytic two-bone arm placement so it remains
  between the torso and the walking direction.
- Sword arm has a reduced swing to prevent the blade entering the legs.
- Support-foot vertical height stays within approximately `2.4 × 10⁻⁷ m` of
  the ground.
- In-place support travel is about 0.229 m from front to rear relative to the
  fixed root. This is intentional treadmill motion; matching it to engine
  speed belongs to M9-P0.4.

## Run

Run is an independently authored in-place cycle with a 20-frame period, not a
speed-up of Walk. Frame 21 duplicates frame 1.

| Phase | Frames |
| --- | --- |
| Right-foot stance | 10–13 |
| Left-foot stance | 20–21 and 1–2 |
| Flight 1 | 3–9 |
| Flight 2 | 14–19 |

- Stride and knee lift are larger than Walk.
- Spine/Chest lean forward more strongly.
- Two short airborne phases are present.
- The body is never translated forward through Root.
- Shield target remains close to the torso, while sword-arm swing is larger
  than Walk.
- Maximum body ground clearance in flight is 0.060 m.

## Attack

Attack is a single-use sword animation using the complete left arm chain:
`Chest → Shoulder.L → UpperArm.L → LowerArm.L → Hand.L`.

| Phase | Frames | Description |
| --- | --- | --- |
| Preparation | 1–7 | torso winds left, sword arm moves out and back |
| Swing | 8–15 | torso reverses, shoulder and elbow drive the sword across the front |
| Recovery | 16–25 | arm folds back to the accepted guard pose |

Primary key poses are at 1, 4, 8, 11, 14, 19 and 25. The sword remains
attached to `Hand.L`; the motion is driven by the arm hierarchy rather than by
animating the sword object. No attack event or damage data is created.

## Block

- Brace pose is a one-second looping shield hold.
- The right arm is solved onto a stable forward wrist target, keeping the
  shield centered in front of the chest rather than over the head.
- Spine/Chest lean slightly into the shield.
- Both feet remain grounded.
- Sword stays in a low defensive preparation pose.
- Only a small defensive weight shift occurs; the shield does not bob.

## Death

- The animation occupies frames 1–37 at 24 FPS.
- Pelvis loses height and rotates backward while Spine/Chest and limbs follow.
- Root remains at the origin and is never keyed.
- The evaluated body reaches ground contact throughout the fall after vertical
  correction, without visible sinking.
- Frames 34–37 hold the final grounded pose exactly.
- Shield remains parented to `Hand.R`; sword remains parented to `Hand.L`.

## Equipment

- `Shield_Mesh` → `Armature / Hand.R`
- `Sword_Mesh` → `Armature / Hand.L`
- No equipment object has its own animation Action.
- Bone-attachment distance variation across all six clips is under
  `2.2 × 10⁻⁷ m`.

## Visual review

The six Action samples were played through Blender MCP frame review and the
required renders were inspected:

- `renders/idle_key.png`
- `renders/walk_left_step.png`
- `renders/walk_right_step.png`
- `renders/run_key.png`
- `renders/attack_prep.png`
- `renders/attack_swing.png`
- `renders/attack_recover.png`
- `renders/block_guard.png`
- `renders/death_process.png`
- `renders/death_final.png`
- Summary: `renders/animation_review_sheet.png`

No obvious joint tearing, weapon detachment, shield-to-head penetration or
unintentional root translation was observed.

## Known limitations

- glTF has no standard animation-loop flag. Loop intent is recorded in the
  Blender Actions (`use_cyclic` and metadata) and in this report; the runtime
  clip configuration is deferred to M9-P0.4.
- In-place support-foot travel is deliberately present. Matching it to the
  actual Snowfield movement speed is deferred to M9-P0.4.
- The segmented mechanical joint shells may overlap slightly at extreme
  angles, as documented for the accepted rig.
- A continuous demo video was optional for this stage and was not generated.

Development stops here pending M9-P0.4.
