# Snowfield M9-P0.4 Review Package

Generated: 2026-12-10 20:48:03 +08:00
Source: current working tree of <project-root>
Proposed branch/HEAD context: feature/m8-v2-commander-control / 67b61545c18bbedbf8fd5ae6360bddf21af40153
Git status at packaging time includes the M9-P0.4 implementation as uncommitted changes.

## Included

- Application server, HTML, CSS and current JavaScript source.
- Current Agent protocol, runtime, strategies and non-archive examples.
- Current tests and fixtures.
- Vendored Three.js r180 runtime plus GLTFLoader/SkeletonUtils.
- Selected current architecture/protocol/replay documentation.
- M9-P0.0-P0.4 reports and evidence.
- Runtime GLB: design/m9-p0/character-animation/standard_infantry_animated.glb.
- M9 browser QA screenshots and current behavior/performance JSON.

## Excluded

- .git history
- node_modules and build products
- test-artifacts generated experiments and screenshots
- saved replays and agent-data runtime state
- .agents
- old changelog/versioned historical reports not required to review the current engine
- Blender .blend/.blend1 source files and intermediate renders
- logs, caches, temporary files
- .env and secret/key/token files

No dependency installation is required for the static runtime because Three.js is vendored.
Start with: node server.mjs
Open: http://127.0.0.1:4173