You are extending a finished make.fun game entry in THIS directory (git repo, pushed to GitHub). Game: STARFALL SURVEY — vanilla JS ES modules + canvas, fully offline, no dependencies.

Files you OWN (only edit these): game/src/world.js, game/src/rng.js, game/src/audio.js. DO NOT edit main.js, index.html, style.css, or add files — another agent owns those. Keep every existing export signature stable (main.js imports genGalaxy, genSystem, GALAXY_W, GALAXY_H, N_SYSTEMS from world.js; mulberry32, pick, range, irange, systemName, planetName, PLANET_TYPES, FLAVOR, SITE_FLAVOR, logTime from rng.js; sfx, setMuted from audio.js).

Extend the world with real content (this is a space exploration game; an AI judge reads a text outline of the source, so clear names and structure matter):

1. rng.js — add: a larger name pool variant (e.g. STAR_NAME_A/B/C arrays or a second generator), 2-3 new PLANET_TYPES entries is NOT possible (main.js renders by type) — instead enrich FLAVOR and SITE_FLAVOR with ~8 more entries each, and add a MOON_FLAVOR / ANOMALY_FLAVOR list export if useful. Keep it tasteful.

2. world.js — real generation upgrades:
   - Give each galaxy system a `type` field ('rich', 'hazard', 'quiet', 'resource') influencing planet count/site count slightly (keep totalSites computation consistent: sites must remain >=1 per non-home system and <= planet count).
   - Add per-system `description` flavor line generated from its star class + type.
   - Enrich genSystem: some planets get `moons` count 0-3 (just data for now), some asteroid belts get a second outer ring, and ~15% of systems get a 'storm' flag (data only).
   - Ensure determinism is preserved (same seed -> same system) and DO NOT break the invariant verified earlier: for seeds 1..300 every non-home system places exactly sys.sites site-planets.

3. audio.js — add ~6 new sfx entries (e.g. sfx.uiOpen, sfx.scanTick, sfx.achievement, sfx.lowFuel, sfx.jumpArriveAlt, sfx.click2) using the same tone() helper, plus a tiny ambient engine hum function startAmbient()/stopAmbient() if cheap (a looping low osc with LFO gain — keep it subtle, default OFF via setMuted-compatible flag; do not auto-start).

VERIFY:
- /home/pupet/.local/node22/bin/node --check on each file.
- Run the determinism check: node -e "import('./world.js')..." style script verifying sites==sys.sites for seeds 1..300 (same check as before).
- `MAKEFUN_OUTPUT_DIR=/tmp/sf-outB /home/pupet/.local/node22/bin/node main.ts` still exits 0 (main.ts copies whole game/ dir — your files just need to not break imports; you can also quickly node --check main.js isn't yours — skip it, but DO import-test world.js/rng.js/audio.js in node to catch syntax errors).
- git add -A && git commit -m "feat: richer worldgen, system types, more sfx" && git push.

Work autonomously, verify each step, report changes at the end.
