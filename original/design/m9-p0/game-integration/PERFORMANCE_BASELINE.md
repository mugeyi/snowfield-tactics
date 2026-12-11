# M9-P0.4 Basic Performance Baseline

## Environment

- Edge `158.0.4370.61`, headless
- SwiftShader software rendering (`--use-angle=swiftshader`)
- viewport `1440 x 900`
- simulation paused so the samples isolate skeletal/render work
- 3-second requestAnimationFrame sample after warm-up

These FPS values are a regression baseline only. The environment has no hardware
GPU and is not representative of normal player performance.

| Infantry | Scene units | FPS | Frame P50/P95 ms | Render P50/P95 ms | Draw calls | Triangles | CPU sample | JS heap MB | Textures |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 | 7.05 | 133.4/278.7 | 0.7/438.4 | 32 | 3,801 | 20.85% | 9.95 | 3 |
| 10 | 12 | 7.40 | 121.2/151.6 | 1.1/438.4 | 118 | 35,759 | 4.88% | 11.77 | 30 |
| 30 | 32 | 6.75 | 145.4/169.7 | 1.4/438.4 | 323 | 106,999 | 5.51% | 18.20 | 90 |
| 50 | 52 | 5.87 | 163.6/169.7 | 2.1/316.6 | 523 | 178,159 | 3.09% | 24.61 | 150 |

The renderer's median work remains low while startup shader compilation and
software rasterization dominate the tail and RAF cadence. The single-unit CPU
sample includes first-scene compilation and is not comparable with later warmed
scenes.

## Resource behavior

For every scenario:

- GLB load count: `1`
- active animation controllers: exactly the requested standard-infantry count
- after returning to deployment:
  - active controllers `0`
  - ready units `0`
  - skeleton textures `0`
  - cached GLB load count remains `1`
- no replay restart or battle reset increases the GLB load count

Raw evidence: `performance-browser.json`.

## Current cost boundary

- Each standard infantry instance uses three skinned meshes and multiple draw
  calls.
- Draw calls scale roughly linearly and reach `523` at 50 soldiers.
- Geometry/source clips/materials are shared, but the current stage does not use
  LOD, GPU skinning batching, instancing of skinned meshes or per-faction atlas
  merging.
- M9-P0.5 should validate on hardware GPU before deciding whether this draw-call
  profile needs optimization.

## Screenshots

- Near: `renders/blue-red-idle.png`
- Movement: `renders/walk.png`, `renders/run.png`
- Combat: `renders/attack.png`, `renders/death.png`
- Normal/far multi-unit view: `renders/multi-unit-combat.png`
- Replay: `renders/replay-jump-attack.png`

