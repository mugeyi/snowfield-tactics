# Snowfield M9-P0.4 Standard Infantry Game Integration

Date: 2026-12-10  
Result: **validated for the implemented functional scope**  
Block status: **asset retained, not connected to gameplay**

## Baseline

- Branch: `feature/m8-v2-commander-control`
- HEAD: `67b61545c18bbedbf8fd5ae6360bddf21af40153`
- Pre-change tests: **207/207 passed**
- Post-change tests: **209/209 passed** in 254,988 ms
- Build: the project has no build step. Browser modules, `node --check`, server startup
  and the real Edge/Chrome page are the build/runtime validation.
- Existing untracked Agent strategies, evaluation data and `.agents/` were left in
  place. No commit, tag, reset, clean or push was performed.

M9-P0.0 fixed-seed artifacts did not exist. The five-seed baseline and post-change
comparison were created under this directory before and after the renderer changes.

## Architecture audit

| Item | Finding |
| --- | --- |
| Renderer | Native Three.js r180 `WebGLRenderer`; no React or external game engine |
| Battle entry | `src/main.js`, `battleLayer` under the `world` group |
| Entity/visual binding | Each simulation unit owns `unit.visual`; there was no separate render entity registry |
| Previous soldier visual | Procedural stick/skeleton-like groups built by `createStickVisual` |
| Matching troop | `sword` (“刀盾兵”) is the only unit whose shield/sword match |
| Position/facing | `unit.pos`, `unit.facing`; forward is model `+Z` after Blender's `-Y` to glTF axis conversion |
| Movement | `unit.speedCurrent`; sword base speed is `3.0` game units/s |
| Attack | `pendingAttack` starts at `game.elapsed`; sword preparation is `0.11 s`; interval is `0.72 s` |
| Block | No sustained gameplay block state. `rollCombatDamage` performs only a per-hit random block check |
| Death | `killUnit` sets `unit.dead` and records a death event with `game.elapsed` |
| Pause/speed/replay | Fixed 30 Hz battle simulation, render loop via `requestAnimationFrame`, checkpoint replay driven by replay time |
| Resource handling | Battle visuals were traversed and disposed on reset; there was no GLB cache or skinned-instance lifecycle |
| Tests | Node test runner plus real Chrome/Edge DevTools browser tests |

Answers to the required audit questions:

1. Models were previously generated procedurally; no GLB loader existed.
2. No glTF/GLB loader or animation controller existed in the game page.
3. Independent poses are now provided by one `SkeletonUtils.clone` and one
   `AnimationMixer` per standard infantry instance.
4. All instances share one parsed GLB, prototype geometries, source clips and
   faction material variants.
5. Simulation position comes from `unit.pos`; the render root copies it every
   simulated visual update.
6. There is no persistent real block state.
7. Attack animation starts when the real prepared attack is scheduled. Its
   recorded `hitAt` comes from the real pending-attack remaining time.
8. Death has a reliable `game.elapsed` timestamp at the real `killUnit`
   transition.

## Implemented changes

Changed files:

- `src/main.js`: renderer integration, visual event timestamps, replay state,
  camera/replay presentation handling and test-only QA hooks.
- `src/infantry-renderer.js`: GLB cache, faction materials, skeleton cloning,
  animation controller, resource release and diagnostics.
- `vendor/addons/loaders/GLTFLoader.js`
- `vendor/addons/utils/BufferGeometryUtils.js`
- `vendor/addons/utils/SkeletonUtils.js`
- `package.json`: adds the two M9-P0.4 test files to the full suite and a
  `test:infantry` entry.
- `test/infantry-render.test.js`: real-browser rendering/state/replay QA.
- `test/infantry-performance.test.js`: 1/10/30/50 soldier performance and
  release checks.
- `test/agent-management-browser.test.js`: waits for a completed page reload
  before reading the new execution context; no product behavior was relaxed.

### GLB loading and skeleton instances

- Added `src/infantry-renderer.js`.
- Added the official Three.js r180 `GLTFLoader`, `SkeletonUtils` and
  `BufferGeometryUtils` under `vendor/addons/`.
- `InfantryModelSystem.load()` is invoked once and memoized.
- `SkeletonUtils.clone` creates separate bone hierarchies for every `sword`
  soldier.
- Every clone has its own six actions and mixer. No mutable pose is shared.
- Prototype geometry and source animation clips are shared.
- Models are released with their mixer, skinned-mesh skeleton textures and
  model root. The parsed GLB remains cached for the page lifetime and is disposed
  on `beforeunload`.

### Transform and scale

- Blender front `-Y` becomes glTF/Three.js front `+Z`.
- The existing yaw (`atan2(facing.x, facing.z)`) therefore aligns the imported
  model with combat facing without a second rotation correction.
- Model scale is `0.72`, giving a visually practical tactical size at the
  existing 1.75-unit formation spacing.
- Root motion is not used. The model stays at local `(0, 0, 0)` under the
  simulation-owned visual root.

### Faction materials

- `BlueTeam_Armor` and `BlueTeam_Body` receive separate cached blue and red
  variants.
- Blue armor is `#6189aa`; red armor is `#8f352c`.
- `Infantry_Metal`, `Infantry_Shield_Face`, `Infantry_Joint_Dark` and
  `Infantry_Sword_Grip` remain shared and unchanged.
- Browser QA confirmed distinct material UUIDs and colors for the two factions.

### Real state mapping

- `Idle`, `Walk`, `Run`, `Attack` and `Death` are connected.
- `Block` is not connected because the game has no ongoing block state.
- Attack animations are initiated once when `pendingAttack` is created.
- Death is initiated once by `killUnit`; the visual remains in the battle layer
  until the existing battle-reset lifecycle removes it.
- Rendering reads state only. It does not change HP, damage, movement, collision,
  targeting, attack timing, death timing, RNG, Agent protocol or commander rules.

## Final validation

| Requirement | Result |
| --- | --- |
| GLB loaded in the game | pass; one network load |
| Blue/red distinction | pass |
| Independent skeleton and animation | pass |
| Six clips present | pass |
| Five applicable gameplay mappings | pass |
| Block mapping | not applicable; no real state, not faked |
| Walk/Run rate follows real speed | pass with documented playback clamp |
| No root motion | pass |
| Attack/death use real events | pass |
| Pause/replay/seek/backward/repeat | pass |
| Real browser rendering | pass; seven screenshots |
| Fixed-seed behavior | exact hash match |
| Resource release | pass; zero active controllers after reset |

## Known limitations

- The tactical game speed is much higher than the accepted clip's measured
  treadmill speed. The implementation bounds playback at `2.4x` for Walk and
  `2.7x` for Run to avoid chaotic step frequency, so foot sliding remains
  visible at full tactical movement speed.
- The standard infantry model uses three skinned meshes and several materials,
  producing multiple draw calls per soldier. This stage records the baseline but
  does not add LOD, GPU skinning batching or instancing.
- No GPU-backed performance run was available. Browser measurements use Edge
  SwiftShader and are not representative of player hardware.

## Source assets

The accepted source files were not modified. SHA-256 values still match the
accepted reports:

- Static `.blend`: `2207C4B67830627BFC016EFF1AF689513BEC8098B1B650B797BBFF523117D7EF`
- Rigged `.blend`: `17816B5A2E1962D30A58E00CF9DB23789C11E0B55164E4B665D26B7F025E8900`
- Animated `.blend`: `C31468063B5849F062A9299391C265F367A828F794275960BC35B1BDFDEE7DD2`
- Animated `.glb`: `6957237A0132D1E2CC07B42B4B328419DD8289F52957063BCD8D431D2D7F3949`

