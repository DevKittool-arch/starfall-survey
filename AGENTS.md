# STARFALL SURVEY entry workspace (make.fun best-space-exploration-game-20261204-1200)

- Deliverable: original browser game in game/ (static ES modules, zero network requests), screenshots/ (4 real renders <=256KiB, long side <=1280px, short side >=480px), main.ts at root (Node 22, writes dossier.json via vendor/makefun-game.ts).
- Serve game/ with `python3 -m http.server <port>` from game/ or `node serve.ts`; window.__sf exposes {G, ship, cam, step(dt), render(), keys, ...} for automated playtests (RAF may be frozen in headless browsers — drive time with sf.step(0.016)).
- Verify: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts` must exit 0.
- Anchor: makefun init beacon in .makefun/freshness.json (drand quicknet).
- Game design: galaxy star map -> jump between 12 systems -> orbital flight, dock (hold E) to survey planets/sites, recover salvage + xenodata, catalog all marked sites to win. Lose on hull 0.
