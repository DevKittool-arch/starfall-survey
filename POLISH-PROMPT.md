You are polishing a finished make.fun game entry in THIS directory (a git repo, already pushed to GitHub).

Game: STARFALL SURVEY — a complete space exploration game (vanilla JS ES modules + canvas, no dependencies, fully offline). Files: game/index.html, game/style.css, game/src/{main.js,world.js,rng.js,audio.js}, screenshots/, main.ts (submission program), vendor/makefun-game.ts, LICENSE (MIT).

An AI judge will rank entries by SCREENSHOTS + a text outline of the source (never plays the game). The #1 criterion: screenshots must show a COMPLETE space exploration game — a ship on a map of space or surface, planets/sites worth reaching, a resource figure, and a log of what was found.

Your job — make real improvements, then commit:

1. PLAYTEST for bugs. Serve game/ locally (python3 -m http.server on a free high port like 47778, or `node serve.ts --port N`), open in the CDP browser at http://127.0.0.1:9223 via ~/binance-ops/cdp.py if useful. The game exposes window.__sf = {G, ship, cam, enterSystem, startJump, toGalaxy, surveyPlanet, planetPos, curLayout, genSystem, step(dt), render(), keys} — NOTE: requestAnimationFrame is frozen in the automated browser, so drive time with sf.step(0.016) and paint with sf.render(). Verify: galaxy jump works, system entry works, thrust/docking/survey works, ESC returns to galaxy, win/lose paths reachable, no console errors.

2. IMPROVE judge-visible quality (keep it dependency-free vanilla JS):
   - Galaxy map: make it feel richer — slightly larger systems, better lane highlight for reachable jumps, subtle hover cursor feedback is optional.
   - System view: improve readability — ensure planet labels don't overlap the ship, add a soft scanline/vignette if cheap, make the survey progress ring clearly visible, ensure the resource HUD never overlaps important action.
   - Add a small "controls hint" fade-in on first system entry.
   - Fix anything broken or ugly you find. Do NOT add external assets, network calls, or dependencies.

3. RESHOOT screenshots into screenshots/ (4 images, JPEG/PNG, long side <=1280px, short side >=480px, each <=256KiB, real renders of the game):
   - 01-system.jpg: ship near a planet in a system view (HUD + labels visible)
   - 02-survey.jpg: mid-survey with beam/progress ring visible
   - 03-galaxy.jpg: galaxy star map with lanes and systems
   - 04-log.jpg: ship log panel open with survey entries
   Capture via CDP Page.captureScreenshot with Emulation.setDeviceMetricsOverride width=1280 height=720 deviceScaleFactor=1 (apply AFTER any navigation). Compose shots using window.__sf (position ship near planets, set sf.cam for good framing, call sf.step/render).

4. Run `MAKEFUN_OUTPUT_DIR=/tmp/sf-out2 /home/pupet/.local/node22/bin/node main.ts` and confirm it exits 0 (dossier builds = gate checks pass).

5. git add -A && git commit -m "polish: playtest fixes + reshot screenshots" && git push.

Work autonomously; verify each change; do not ask questions. Report what you changed at the end.
