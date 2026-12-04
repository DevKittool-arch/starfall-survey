You are extending a finished make.fun game entry in THIS directory (git repo, pushed to GitHub). Game: STARFALL SURVEY — vanilla JS ES modules + canvas, fully offline, no dependencies.

Files you OWN (only edit these): game/index.html, game/style.css, game/src/main.js, and a NEW file game/src/minimap.js. DO NOT edit world.js, rng.js, audio.js — another agent owns those.

Current state: galaxy star map -> jump between 12 systems -> orbital flight, hold E near a planet to survey, salvage/data/hull/fuel HUD, ship log (L), ESC returns to star map, win when all marked sites cataloged, lose at hull 0. window.__sf exposes {G, ship, cam, enterSystem, startJump, toGalaxy, surveyPlanet, planetPos, curLayout, genSystem, step(dt), render(), keys} for testing (RAF may be frozen headless — drive time with sf.step(0.016), paint with sf.render()).

ADD these real features (keep code clean, commented where needed):

1. game/src/minimap.js — a new module exporting drawMinimap(ctx, G, layout, planetPos, zoomFn) that renders a small radar-style minimap in the bottom-left of the system view: star at center, planet dots (site planets as diamonds, surveyed as green ticks), ship as a triangle, asteroid belt ring, ~110x110px with a translucent panel. Import it in main.js and call it inside drawSystem (before ctx.restore() is fine, or after — your choice, keep it inside the shaken transform OFF: draw it after restore so it doesn't shake).

2. In main.js — wire the minimap, plus:
   - An "achievement" toast: when a system is cataloged, briefly show a center-screen banner "SYSTEM CATALOGUED — <name>" for ~2.5s (reuse #prompt or a new div; keep it cheap).
   - First-entry controls hint: on the first system entry of a run show "WASD thrust · hold E near a planet to survey · ESC for star map" fading after 6s.
   - A subtle engine glow under the ship when thrusting (you may add particles — main.js already has a particles array).
   - Fix nothing that works; do not break existing behavior. Keep window.__sf working (add minimap draw into render path).

3. index.html/style.css — add the elements your features need (banner div, hint div) with styling consistent with the existing dark-glass HUD.

VERIFY before finishing:
- `node --check` every JS file you touched (use /home/pupet/.local/node22/bin/node).
- Serve game/ (python3 -m http.server 47779) and playtest via CDP at http://127.0.0.1:9223 using ~/binance-ops/cdp.py — drive with window.__sf.step/render; confirm minimap draws (sample pixels in its corner region), banner shows on catalog, no console errors.
- Re-shoot the 4 screenshots into screenshots/ ONLY IF the visuals meaningfully changed (same filenames 01-system.jpg 02-survey.jpg 03-galaxy.jpg 04-log.jpg, JPEG <=256KiB, 1280x720 via Emulation.setDeviceMetricsOverride applied after navigation).
- `MAKEFUN_OUTPUT_DIR=/tmp/sf-outA /home/pupet/.local/node22/bin/node main.ts` exits 0.
- git add -A && git commit -m "feat: minimap + catalog banner + first-entry hints" && git push.

Work autonomously, verify each step, report changes at the end.
