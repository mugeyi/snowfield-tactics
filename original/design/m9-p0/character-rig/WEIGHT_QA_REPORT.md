# Snowfield M9-P0.2 Weight QA

Date: 2026-12-10  
Result: **pass**

## Weighting method

`Body_Mesh` contains 32 disconnected geometric islands. Every island was
identified from its world-space bounds and assigned explicitly; automatic
bone-heat weighting was not used.

The body uses three controlled strategies:

- Rigid skinning for the head, hands, upper/lower limb tubes, feet, shoulder
  caps and mechanical joint components.
- A short height blend through the central torso from `Pelvis` to `Spine` to
  `Chest`.
- A short ankle-cuff blend from `LowerLeg` to `Foot`.

Elbow and knee joint spheres and armor are rigidly controlled by the distal
forearm or lower-leg bone. Because these parts are centered at their joint
pivots and the limbs are separate closed shells, this preserves the mechanical
joint volume without adding corrective geometry.

## Island assignment

Indices below refer to the original `Body_Mesh` vertex order.

| Vertices | Mesh island | Weight control |
| ---: | --- | --- |
| 224–337 | Head | `Head` |
| 338–357 | Neck | `Neck` |
| 56–111 | Main torso | Height blend, `Pelvis`/`Spine`/`Chest` |
| 112–167 | Chest plate | `Chest` |
| 168–223 | Waist band | `Spine` |
| 0–55 | Pelvis shell | `Pelvis` |
| 358–443 | Right shoulder cap | `Shoulder.R` |
| 444–463 | Right upper arm | `UpperArm.R` |
| 464–525 | Right elbow sphere | `LowerArm.R` |
| 526–545 | Right forearm | `LowerArm.R` |
| 546–601 | Right elbow guard | `LowerArm.R` |
| 602–663 | Right hand | `Hand.R` |
| 664–749 | Left shoulder cap | `Shoulder.L` |
| 750–769 | Left upper arm | `UpperArm.L` |
| 770–831 | Left elbow sphere | `LowerArm.L` |
| 832–851 | Left forearm | `LowerArm.L` |
| 852–907 | Left elbow guard | `LowerArm.L` |
| 908–969 | Left hand | `Hand.L` |
| 970–989 | Right thigh | `UpperLeg.R` |
| 990–1051 | Right knee sphere | `LowerLeg.R` |
| 1052–1107 | Right knee guard | `LowerLeg.R` |
| 1108–1127 | Right lower leg | `LowerLeg.R` |
| 1128–1183 | Right foot | `Foot.R` |
| 1184–1203 | Left thigh | `UpperLeg.L` |
| 1204–1265 | Left knee sphere | `LowerLeg.L` |
| 1266–1321 | Left knee guard | `LowerLeg.L` |
| 1322–1341 | Left lower leg | `LowerLeg.L` |
| 1342–1397 | Left foot | `Foot.L` |
| 1398–1421 | Right knee band | `LowerLeg.R` |
| 1422–1445 | Left knee band | `LowerLeg.L` |
| 1446–1469 | Right ankle cuff | Z blend, `LowerLeg.R`/`Foot.R` |
| 1470–1493 | Left ankle cuff | Z blend, `LowerLeg.L`/`Foot.L` |

## Vertex Groups

There are 19 deform groups with these effective vertex counts:

| Group | Vertices | Group | Vertices |
| --- | ---: | --- | ---: |
| `Pelvis` | 84 | `Spine` | 68 |
| `Chest` | 84 | `Neck` | 20 |
| `Head` | 114 | `Shoulder.L` | 86 |
| `UpperArm.L` | 20 | `LowerArm.L` | 138 |
| `Hand.L` | 62 | `Shoulder.R` | 86 |
| `UpperArm.R` | 20 | `LowerArm.R` | 138 |
| `Hand.R` | 62 | `UpperLeg.L` | 20 |
| `LowerLeg.L` | 174 | `Foot.L` | 68 |
| `UpperLeg.R` | 20 | `LowerLeg.R` | 174 |
| `Foot.R` | 68 |  |  |

Joint overlap means group vertex counts are not mutually exclusive and do not
sum to the mesh vertex count.

## Automated results

- Body vertices: **1,494**
- Valid weighted vertices: **1,494**
- Unweighted vertices: **0**
- Weight sum minimum: **0.99999997**
- Weight sum maximum: **1.00000003**
- Maximum influences per vertex: **2**
- Vertices over four influences: **0**
- Vertices with wrong-side limb influence: **0**
- Body vertices weighted to non-deform `Root`: **0**
- Deform bones without a vertex group: **0**
- Vertex groups without a bone: **0**
- Rest-pose position deviation: **1.26 × 10⁻⁷ m**

`rig_check.py` and the game-profile asset QA both returned 0 errors and
0 warnings.

## Pose deformation results

All tested poses were applied through the actual pose bones, measured on the
evaluated deformed mesh, and then cleared back to Rest Pose. No test created an
Action.

| Test | Finite vertices | Degenerate faces | Max edge ratio | P95 edge ratio |
| --- | --- | ---: | ---: | ---: |
| Both arms raise 90° | yes | 0 | 1.000006 | 1.000001 |
| Both elbows bend 90° | yes | 0 | 1.000008 | 1.000002 |
| Both arms forward 90° | yes | 0 | 1.000007 | 1.000001 |
| Both arms outward 90° | yes | 0 | 1.000006 | 1.000001 |
| Chest twist left 20° | yes | 0 | 1.072595 | 1.000000 |
| Chest twist right 20° | yes | 0 | 1.019981 | 1.000000 |
| Head turn 35° | yes | 0 | 1.000003 | 1.000000 |
| Shield arm raise | yes | 0 | 1.000014 | 1.000001 |
| Sword swing | yes | 0 | 1.000011 | 1.000001 |
| Left leg forward + knee bend | yes | 0 | 1.000007 | 1.000000 |
| Right leg forward + knee bend | yes | 0 | 1.000007 | 1.000001 |
| Both knees 45° | yes | 0 | 1.000004 | 1.000000 |
| Both legs back 35° | yes | 0 | 1.000003 | 1.000001 |
| Feet rotate | yes | 0 | 1.171092 | 1.000000 |
| Pelvis twist 20° | yes | 0 | 1.000004 | 1.000001 |
| Root translate + yaw 25° | yes | 0 | 1.000005 | 1.000001 |
| Torso lean forward | yes | 0 | 1.103754 | 1.000002 |
| Torso lean back | yes | 0 | 1.103754 | 1.000002 |

The small non-1.0 maxima are confined to the intentionally smooth torso or
ankle cuffs. Limb tubes and joint shells remain rigid. Visual inspection found
no obvious tearing, large gaps or detached equipment.

## Equipment QA

In the source file and after clean GLB re-import:

- Shield parent: `Armature / Hand.R`
- Sword parent: `Armature / Hand.L`
- Full arm-chain test motion: shield `0.499358 m`, sword `0.543207 m`
- Isolated wrist test motion: shield `0.039373 m`, sword `0.003449 m`
- Equipment dimensions and authored grip transforms remain unchanged.

## Known limitations

- Rigid armor shells may overlap slightly at very aggressive joint angles; no
  skin tearing was observed in the specified tests.
- There are no corrective shape keys. This is acceptable for the present
  game-ready simple skeleton and segmented mechanical design.
- The shield is attached through its authored handle location above the palm,
  as represented by the validated static model.
