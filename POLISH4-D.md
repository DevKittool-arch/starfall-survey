You are doing a VISUAL EXCELLENCE pass on a finished make.fun game entry in THIS directory (git repo, pushed to GitHub). Game: STARFALL SURVEY — vanilla JS ES modules + canvas, fully offline, no dependencies, no build step. A blind AI judge will score this entry mostly from its SCREENSHOTS and the rendered dossier — visual impact is the primary scoring surface.

Current state: complete playable game (galaxy map, jumps, dock/scan planets, survey beam, fuel/salvage/data/hull resources, ship log, ESC star map, mission tracker, orbit dots, scan pulse, minimap, procedural audio). Mechanics are DONE — do not redesign gameplay. Your job: make it LOOK significantly more impressive and polished, and reshoot the screenshots to be the best possible judged artifact.

OWNED FILES: everything under game/ (index.html, style.css, src/*.js) and screenshots/*.jpg. You may rewrite any of them. Keep the window.__sf debug hook working ({G, ship, cam, enterSystem, startJump, toGalaxy, surveyPlanet, planetPos, curLayout, genSystem, step(dt), render(), keys}) and keep main.ts untouched.

Visual upgrade targets (implement as many as you can well):
- Richer deep-space palette: layered nebula gradients, colored starfields with varied star sizes/twinkle, subtle vignette.
- Planets with real presence: radial gradients, limb darkening, atmospheric rim glow, banding for gas giants, rings for some, cratered/moon look for rocky ones.
- Ship: subtle engine glow/trail when thrusting, banking on turns.
- Glow/bloom feel via shadowBlur or additive 'lighter' composite for beams, jumps, pickups — tasteful, not muddy.
- Jump sequence: star-stretch warp effect.
- UI: cleaner HUD panels (translucent dark, thin accent borders, better typography via canvas or styled DOM), animated title screen with slow camera drift over the galaxy and a glowing logo treatment.
- Survey beam: volumetric look — core + glow cone + particles rising from the impact point.
- Scan pulse ring on system arrival (already exists — make it prettier).
- Minimap: rounded panel, nicer colors.

Screenshots (CRITICAL — these are what the judge sees):
- Serve game/ (python3 -m http.server 47781) and use CDP http://127.0.0.1:9223 with ~/binance-ops/cdp.py. Emulation.setDeviceMetricsOverride 1280x720 AFTER navigation. Drive window.__sf.step(0.016)+render() manually for deterministic frames (RAF is frozen headless).
- Reshoot ALL of screenshots/01-system.jpg, 02-survey.jpg, 03-galaxy.jpg, 04-log.jpg as 1280x720 JPEG <=256KiB, each composing the most impressive possible frame (nice planet close-up for survey, wide galaxy vista, HUD+action for system, log panel open for 04). Add a 5th screenshot only if it clearly helps (max 4-5, spec allows 3-4 — keep 4).
- ALSO write screenshots/title.jpg if you make the title screen beautiful — check kit spec first: the kit wants 3-4 real screenshots; 4 is fine, don't exceed.

VERIFY before finishing:
- /home/pupet/.local/node22/bin/node --check on every .js you touched.
- CDP playtest: title -> start -> jump -> system -> survey -> ESC -> galaxy; confirm window.__sf hooks all still work, no console errors, minimap draws.
- MAKEFUN_OUTPUT_DIR=/tmp/sf-outD2 /home/pupet/.local/node22/bin/node main.ts exits 0.
- Confirm each screenshot is valid JPEG 1280x720 <=256KiB (identify/file + ls -la).
- git add -A && git commit -m "visual pass: art direction, glow, planets, reshot screenshots" && git push.

Work autonomously; verify each step; report what changed at the end.
