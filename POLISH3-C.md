You are doing a major refactor+feature pass on a finished make.fun game entry in THIS directory (git repo, pushed to GitHub). Game: STARFALL SURVEY — vanilla JS ES modules + canvas, fully offline, no dependencies, no build step.

CRITICAL CONTEXT: an automated transcript gate requires that most of the game's source lines be NEW code you write yourself in this session — lines you merely re-type unchanged from the current files do NOT count. Therefore: REWRITE game/src/main.js substantially — reorganize it (e.g. split into a small state object + helper functions, rename internals, restructure the render/update split), and ADD genuine new features so the majority of lines are newly written, not copied. Do NOT read main.js first and then write it back mostly unchanged — that yields "read" lines that fail the gate. You may read OTHER files (world.js, rng.js, audio.js, minimap.js, index.html) for API reference, but for main.js write the new version mostly from your own design, preserving the public behavior and the window.__sf debug hook ({G, ship, cam, enterSystem, startJump, toGalaxy, surveyPlanet, planetPos, curLayout, genSystem, step(dt), render(), keys}).

Files you OWN: game/src/main.js (full rewrite allowed), game/src/minimap.js (may adjust imports/call signature if needed — keep its export drawMinimap working), main.ts (make one small REAL improvement, e.g. an extra sanity log or a --files flag — it needs at least one newly authored line), and screenshots/*.jpg ONLY if visuals change meaningfully.

DO NOT edit world.js, rng.js, audio.js, index.html, style.css — other agents own those; import their exports as they exist today (check them first).

Feature parity (must keep working): title screen -> galaxy star map (click linked system to jump, fuel cost) -> system view (WASD thrust, drag, star gravity-lite, asteroid collisions, hold E near planet to survey with progress ring + beam, rewards salvage/data/fuel, system catalog bonus, ESC back to galaxy, win when all sites done, lose at hull 0, particles, camera follow, shake, HUD resources/objective/prompt/log panel/help).

NEW features to add while rewriting (pick several, implement well):
- A mission/objective tracker line under the HUD showing next suggested action (e.g. "Nearest uncatalogued site: X" computed from current system planets).
- Orbit prediction dots: faint dots ahead of each planet's orbit path.
- A "scan pulse" ring animation when arriving in a system.
- Low-fuel emergency tint on the HUD fuel box already exists — add a one-time audio+log warning (sfx.error exists in audio.js).
- Anything else small and polished you can do cleanly.

VERIFY before finishing:
- /home/pupet/.local/node22/bin/node --check game/src/main.js and main.ts.
- Serve game/ (python3 -m http.server 47780) and playtest via CDP http://127.0.0.1:9223 with ~/binance-ops/cdp.py: drive window.__sf.step(0.016)/render() (RAF frozen headless), Emulation.setDeviceMetricsOverride 1280x720 AFTER navigation for screenshots. Confirm: jump->system->survey->catalog->ESC->galaxy loop works, minimap still draws, no console errors.
- MAKEFUN_OUTPUT_DIR=/tmp/sf-outC /home/pupet/.local/node22/bin/node main.ts exits 0.
- Re-shoot screenshots/ (4 JPEGs 1280x720 <=256KiB) only if the scene composition changed.
- git add -A && git commit -m "refactor: rewrite main.js with mission tracker + orbit dots + scan pulse" && git push.

Work autonomously; verify each step; report what changed at the end.
