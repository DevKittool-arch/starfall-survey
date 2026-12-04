// STARFALL SURVEY — rewritten core. Vanilla JS ES modules + canvas, fully offline.
// Flow: title -> galaxy star map (jump lanes) -> system orbital flight (surveys) -> end.
// window.__sf exposes a debug handle so automated playtests can drive time via step(dt)
// without relying on requestAnimationFrame (frozen in headless browsers).
import { genGalaxy, genSystem, GALAXY_W, GALAXY_H, N_SYSTEMS } from './world.js';
import { mulberry32, range, logTime } from './rng.js';
import { sfx } from './audio.js';
import { drawMinimap } from './minimap.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = id => document.getElementById(id);

// ---------- viewport ----------
let viewW = 0, viewH = 0, dpr = 1;
function fitCanvas() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

// ---------- run state (public via window.__sf.G) ----------
const G = {
  state: 'title',            // title | galaxy | system | end
  galaxy: null,              // genGalaxy() result
  sysCache: new Map(),       // sysId -> genSystem() layout
  curSys: 0,
  shipGalaxy: { x: 0, y: 0 },
  jump: null,                // {from,to,t,dur,cost}
  fuel: 100, salvage: 0, data: 0, hull: 100,
  sitesDone: 0, surveys: 0, jumps: 0, t: 0,
  log: [],
};

// ship lives in system space; cam is the follow camera; both are debug-visible.
const ship = { x: 0, y: -520, vx: 0, vy: 0, angle: -Math.PI / 2 };
G.ship = ship; // drawMinimap reads G.ship
const cam = { x: 0, y: 0 };

// ---------- per-frame transient state ----------
let motes = [];              // particle pool (engine exhaust, warp streaks, scan motes)
let shakeAmt = 0;
let dock = null;             // {planet, pos} while inside docking envelope
let dockCharge = 0;          // 0..1 survey progress while E held
let eHeld = false;
let invulnT = 0;
let thrustSfxT = 0;
let enginesOn = false;       // true while player input drives the engines (render hint)
let fuelAlerted = false;     // one-shot low-fuel warning latch (re-arms above 25)
let scanT = -1;              // seconds since system arrival; -1 = pulse finished/idle
let firstEntry = true;       // controls the one-time WASD/E tutorial hint
let hoverTarget = -1;        // galaxy system id under the cursor (paint sets, click reads)

const keys = {};

// ---------- DOM helpers ----------
function addLog(html) {
  G.log.push({ t: logTime(G.t), html });
  if (G.log.length > 60) G.log.shift();
  const el = $('log');
  el.innerHTML = G.log.slice(-40).map(e => `<div><span class="t">${e.t}</span>${e.html}</div>`).join('');
  const panel = el.parentElement;
  panel.scrollTop = panel.scrollHeight;
}

function flashBanner(msg) {
  const b = $('banner');
  b.textContent = msg;
  b.classList.remove('hidden', 'show');
  void b.offsetWidth; // restart the CSS fade
  b.classList.add('show');
  clearTimeout(flashBanner._a);
  clearTimeout(flashBanner._b);
  flashBanner._a = setTimeout(() => b.classList.remove('show'), 2300);
  flashBanner._b = setTimeout(() => b.classList.add('hidden'), 2750);
}

function spawnMote(x, y, vx, vy, life, size, color) {
  motes.push({ x, y, vx, vy, life, max: life, size, color });
}

// ---------- input ----------
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'KeyL') $('logpanel').classList.toggle('hidden');
  if (e.code === 'Escape' && G.state === 'system') toGalaxy();
  if (e.code === 'KeyE') eHeld = true;
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'KeyE') { eHeld = false; dockCharge = 0; }
});

const mouse = { x: 0, y: 0 };
window.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });

// ---------- galaxy math ----------
function galaxyFit() {
  const s = Math.min(viewW / (GALAXY_W + 80), viewH / (GALAXY_H + 80));
  return { s, ox: (viewW - GALAXY_W * s) / 2, oy: (viewH - GALAXY_H * s) / 2 };
}
const galToScreen = (x, y) => {
  const m = galaxyFit();
  return [m.ox + x * m.s, m.oy + y * m.s];
};
const screenToGal = (x, y) => {
  const m = galaxyFit();
  return [(x - m.ox) / m.s, (y - m.oy) / m.s];
};
const sysDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const jumpCost = (fromId, toId) => {
  const a = G.galaxy.systems[fromId], b = G.galaxy.systems[toId];
  return Math.round(4 + sysDist(a, b) / 140);
};

// ---------- galaxy flow ----------
function toGalaxy() {
  G.state = 'galaxy';
  dock = null;
  dockCharge = 0;
  $('prompt').classList.add('hidden');
  sfx.click();
}

function enterSystem(id) {
  G.curSys = id;
  G.state = 'system';
  const sys = G.galaxy.systems[id];
  sys.visited = true;
  if (!G.sysCache.has(id)) G.sysCache.set(id, genSystem(sys, G.galaxy.seed));
  const layout = G.sysCache.get(id);
  ship.x = 0; ship.y = -520;
  ship.vx = 0; ship.vy = 0; ship.angle = -Math.PI / 2;
  cam.x = 0; cam.y = 0;
  dock = null; dockCharge = 0; invulnT = 1.5;
  motes = [];
  scanT = 0;
  addLog(`<b>${sys.name}</b> — ${layout.planets.length} bodies, ${sys.star}-type primary`);
  if (firstEntry) {
    firstEntry = false;
    const hint = $('syshint');
    hint.classList.remove('hidden');
    hint.classList.add('show');
    clearTimeout(hint._a); clearTimeout(hint._b);
    hint._a = setTimeout(() => hint.classList.remove('show'), 6000);
    hint._b = setTimeout(() => hint.classList.add('hidden'), 7400);
  }
  sfx.arrive();
}

function startJump(target) {
  const sys = G.galaxy.systems[G.curSys];
  const dest = G.galaxy.systems[target];
  const d = sysDist(sys, dest);
  const cost = jumpCost(G.curSys, target);
  if (G.fuel < cost) {
    sfx.error();
    addLog(`Insufficient fuel for jump to ${dest.name} (needs ${cost}).`);
    return;
  }
  G.fuel -= cost;
  G.jumps++;
  G.jump = { from: G.curSys, to: target, t: 0, dur: 2.0 + d / 1400, cost };
  sfx.jump();
  addLog(`Jump plotted: ${sys.name} → ${dest.name} (${cost} fuel)`);
}

// Systems that still hold uncatalogued sites, best first for the current position.
function pendingSystems() {
  return G.galaxy.systems
    .filter(s => (s.sites || 0) - (s.sitesDone || 0) > 0)
    .sort((a, b) => {
      const la = G.galaxy.systems[G.curSys].lane.includes(a.id) ? 0 : 1;
      const lb = G.galaxy.systems[G.curSys].lane.includes(b.id) ? 0 : 1;
      return la - lb || sysDist(G.galaxy.systems[G.curSys], a) - sysDist(G.galaxy.systems[G.curSys], b);
    });
}

// The system the mission tracker points at; used for the galaxy-map marker too.
function suggestedSystem() {
  const list = pendingSystems();
  return list.length ? list[0] : null;
}

// ---------- system-space helpers ----------
function curLayout() { return G.sysCache.get(G.curSys); }
function planetPos(p) {
  return { x: Math.cos(p.angle) * p.orbit, y: Math.sin(p.angle) * p.orbit, a: p.angle };
}

// ---------- system simulation ----------
function tickSystem(dt) {
  const layout = curLayout();
  if (!layout) return;

  // orbital motion
  for (const p of layout.planets) p.angle += p.speed * dt;
  for (const a of layout.asteroids) {
    a.x += a.vx * dt; a.y += a.vy * dt; a.rot += a.vr * dt;
    const r = Math.hypot(a.x, a.y);
    if (r > layout.belt.outer + 60 || r < layout.belt.inner - 60) { a.vx *= -1; a.vy *= -1; }
  }

  tickShip(dt, layout);
  tickDocking(dt, layout);
  tickCamera(dt);

  if (scanT >= 0) scanT += dt;
  updateMotes(dt);
  updateHUD();
}

function tickShip(dt, layout) {
  // thrust input (WASD + arrows)
  let ix = 0, iy = 0;
  if (keys.KeyW || keys.ArrowUp) iy -= 1;
  if (keys.KeyS || keys.ArrowDown) iy += 1;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1;
  if (keys.KeyD || keys.ArrowRight) ix += 1;
  const il = Math.hypot(ix, iy);
  enginesOn = il > 0 && G.fuel > 0.5;

  if (enginesOn) {
    ix /= il; iy /= il;
    ship.vx += ix * 150 * dt;
    ship.vy += iy * 150 * dt;
    G.fuel = Math.max(0, G.fuel - 2.6 * dt);
    ship.angle = Math.atan2(iy, ix);
    thrustSfxT -= dt;
    if (thrustSfxT <= 0) { sfx.thrust(); thrustSfxT = 0.14; }
    // exhaust motes
    for (let i = 0; i < 2; i++) {
      const ba = ship.angle + Math.PI + (Math.random() - 0.5) * 0.5;
      spawnMote(
        ship.x + Math.cos(ba) * 10, ship.y + Math.sin(ba) * 10,
        Math.cos(ba) * 90 + ship.vx * 0.3, Math.sin(ba) * 90 + ship.vy * 0.3,
        0.4 + Math.random() * 0.3, 1.5 + Math.random() * 2,
        Math.random() < 0.5 ? '#7fd4ff' : '#ffb35c'
      );
    }
  }

  // low-fuel warning: one audible + logged alert, re-arms only after a real refill
  if (!fuelAlerted && G.fuel < 15) {
    fuelAlerted = true;
    sfx.lowFuel();
    addLog('<b style="color:#ff8d7d">LOW FUEL</b> — find an ice world or depot before the tanks run dry');
    flashBanner('LOW FUEL');
  } else if (fuelAlerted && G.fuel > 25) {
    fuelAlerted = false;
  }

  // drag + velocity cap + integrate
  const drag = Math.exp(-1.6 * dt);
  ship.vx *= drag; ship.vy *= drag;
  const spd = Math.hypot(ship.vx, ship.vy);
  if (spd > 300) { ship.vx *= 300 / spd; ship.vy *= 300 / spd; }
  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;

  // soft stellar repulsion inside 140 units
  const rs = Math.hypot(ship.x, ship.y);
  if (rs < 140 && rs > 1) {
    const push = (140 - rs) * 60 * dt / rs;
    ship.vx += ship.x * push * 0.02;
    ship.vy += ship.y * push * 0.02;
  }

  // hazards
  if (rs < 62 && invulnT <= 0) damageShip(18, 'the star');
  if (invulnT <= 0) {
    for (const a of layout.asteroids) {
      const dx = ship.x - a.x, dy = ship.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d < a.r + 8) {
        damageShip(6 + Math.random() * 8, 'an asteroid');
        const nx = dx / (d || 1), ny = dy / (d || 1);
        ship.vx += nx * 160;
        ship.vy += ny * 160;
        break;
      }
    }
  }
  invulnT = Math.max(0, invulnT - dt);
}

function tickDocking(dt, layout) {
  // nearest planet inside the docking envelope, only while nearly stationary
  dock = null;
  let bestD = Infinity;
  for (const p of layout.planets) {
    const pp = planetPos(p);
    const d = Math.hypot(ship.x - pp.x, ship.y - pp.y);
    if (d < p.radius + 40 && d < bestD && Math.hypot(ship.vx, ship.vy) < 60) {
      bestD = d;
      dock = { p, pp };
    }
  }

  const promptEl = $('prompt');
  if (!dock) {
    if (!isJumping()) {
      promptEl.classList.add('hidden');
      dockCharge = 0;
    }
    return;
  }

  const p = dock.p;
  if (p.surveyed) {
    promptEl.textContent = `${p.name} — surveyed`;
    promptEl.classList.remove('hidden');
    return;
  }
  promptEl.textContent = eHeld
    ? `SURVEYING ${p.name.toUpperCase()}… ${Math.round(dockCharge * 100)}%`
    : `HOLD E — SURVEY ${p.name.toUpperCase()}`;
  promptEl.classList.remove('hidden');

  if (!eHeld) { dockCharge = 0; return; }
  dockCharge += dt / 1.5;
  // survey beam motes stream up from the hull toward the planet
  if (Math.random() < 0.5) {
    spawnMote(
      ship.x + (Math.random() - 0.5) * 8, ship.y - 8,
      (Math.random() - 0.5) * 20, -60 - Math.random() * 40,
      0.5, 1.5, '#8fd0ff'
    );
  }
  if (dockCharge >= 1) {
    dockCharge = 0;
    eHeld = false;
    surveyPlanet(p);
  }
}

function tickCamera(dt) {
  cam.x += (ship.x - cam.x) * Math.min(1, dt * 4);
  cam.y += (ship.y - cam.y) * Math.min(1, dt * 4);
  shakeAmt = Math.max(0, shakeAmt - dt * 2.2);
}

function isJumping() { return G.state === 'galaxy' && !!G.jump; }

function damageShip(n, what) {
  G.hull = Math.max(0, G.hull - n);
  shakeAmt = Math.min(1, shakeAmt + 0.5);
  sfx.hit();
  addLog(`<b style="color:#ff8d7d">HULL −${Math.round(n)}</b> — struck ${what}`);
  if (G.hull <= 0) endGame(false);
}

function surveyPlanet(p) {
  const sys = G.galaxy.systems[G.curSys];
  p.surveyed = true;
  sys.surveyedIdx.add(p.idx);
  G.surveys++;
  const d = p.def;
  const salv = p.site ? ri(Math.max(2, d.salvage[0] * 2), d.salvage[1] * 2) : ri(d.salvage[0], d.salvage[1]);
  const dat = p.site ? ri(d.data[0] * 2, d.data[1] * 2) : ri(d.data[0], d.data[1]);
  G.salvage += salv;
  G.data += dat;
  let extra = '';
  if (d.fuel || p.depot) {
    const fu = (d.fuel || 0) + (p.depot ? 25 : 0);
    G.fuel = Math.min(100, G.fuel + fu);
    extra = `, +${fu} fuel`;
  }
  sfx.survey();
  if (p.site) {
    G.sitesDone++;
    sys.sitesDone = (sys.sitesDone || 0) + 1;
    addLog(`<b>SITE CATALOGED</b> — ${p.name}: ${p.siteDesc}. +${salv} salvage, +${dat} data${extra}`);
  } else {
    addLog(`<b>${p.name}</b> surveyed — ${p.type}: ${p.flavor}. +${salv} salvage, +${dat} data${extra}`);
  }
  // full-system catalog bonus
  const layout = curLayout();
  if (!sys.cataloged && layout.planets.every(q => q.surveyed)) {
    sys.cataloged = true;
    G.data += 30;
    addLog(`<b style="color:#8fd0ff">SYSTEM CATALOGUED</b> — ${sys.name} fully surveyed, +30 data`);
    flashBanner(`SYSTEM CATALOGUED — ${sys.name}`);
  }
  if (G.sitesDone >= G.galaxy.totalSites) endGame(true);
}

// ---------- galaxy simulation ----------
function tickGalaxy(dt) {
  if (G.jump) {
    const j = G.jump;
    j.t += dt / j.dur;
    const k = Math.min(1, j.t);
    const a = G.galaxy.systems[j.from];
    const b = G.galaxy.systems[j.to];
    // smoothstep warp
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    G.shipGalaxy.x = a.x + (b.x - a.x) * e;
    G.shipGalaxy.y = a.y + (b.y - a.y) * e;
    if (Math.random() < 0.7) {
      const [sx, sy] = galToScreen(G.shipGalaxy.x, G.shipGalaxy.y);
      spawnMote(
        sx + (Math.random() - 0.5) * 30, sy + (Math.random() - 0.5) * 30,
        (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60,
        0.3, 1 + Math.random() * 2, '#9fd8ff'
      );
    }
    if (k >= 1) {
      G.jump = null;
      enterSystem(j.to);
    }
  } else {
    const s = G.galaxy.systems[G.curSys];
    G.shipGalaxy.x = s.x;
    G.shipGalaxy.y = s.y;
  }
  updateMotes(dt);
  updateHUD();
}

function updateMotes(dt) {
  for (let i = motes.length - 1; i >= 0; i--) {
    const p = motes[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) motes.splice(i, 1);
  }
}

// ---------- HUD ----------
let hudSig = '';
let missionCache = { at: -1, html: '' };

function missionLine() {
  const at = G.t;
  if (at - missionCache.at < 0.3) return missionCache.html;
  missionCache.at = at;
  missionCache.html = computeMission();
  return missionCache.html;
}

function computeMission() {
  if (!G.galaxy) return '';
  const sys = G.galaxy.systems[G.curSys];
  const sitesLeft = (s) => (s.sites || 0) - (s.sitesDone || 0);

  if (G.state === 'galaxy') {
    const target = suggestedSystem();
    if (!target) return 'All marked sites cataloged — the survey is complete';
    return `NEXT OBJECTIVE — jump to <b>${target.name}</b> (${sitesLeft(target)} site${sitesLeft(target) > 1 ? 's' : ''} left)`;
  }
  if (G.state !== 'system') return '';

  const layout = curLayout();
  if (!layout) return '';
  const open = layout.planets.filter(p => !p.surveyed);
  if (open.length) {
    const byDist = (a, b) => {
      const pa = planetPos(a), pb = planetPos(b);
      return Math.hypot(ship.x - pa.x, ship.y - pa.y) - Math.hypot(ship.x - pb.x, ship.y - pb.y);
    };
    const site = open.filter(p => p.site).sort(byDist)[0];
    const pick = site || open.sort(byDist)[0];
    const pp = planetPos(pick);
    const d = Math.round(Math.hypot(ship.x - pp.x, ship.y - pp.y));
    return site
      ? `NEXT — catalog site at <b>${site.name}</b> (${d}u away)`
      : `NEXT — survey <b>${pick.name}</b> (${d}u away)`;
  }
  if (!sys.cataloged) {
    return `SYSTEM FULLY SURVEYED — press <b>ESC</b> for the star map`;
  }
  const target = suggestedSystem();
  if (!target) return 'Survey complete — every marked site is cataloged';
  return `NEXT OBJECTIVE — jump to <b>${target.name}</b> (${sitesLeft(target)} site${sitesLeft(target) > 1 ? 's' : ''} left)`;
}

function updateHUD() {
  const fuel = Math.round(G.fuel);
  const sig = `${G.state}|${fuel}|${G.salvage}|${G.data}|${Math.round(G.hull)}|${missionLine()}`;
  if (sig === hudSig) return;
  hudSig = sig;
  $('r-fuel').textContent = fuel;
  $('r-fuel').classList.toggle('low', fuel < 20);
  $('r-salvage').textContent = G.salvage;
  $('r-data').textContent = G.data;
  $('r-hull').textContent = Math.round(G.hull);
  $('r-hull').classList.toggle('low', G.hull < 30);

  const mission = missionLine();
  $('objective').innerHTML = G.galaxy
    ? (G.state === 'system'
        ? `Survey sites cataloged: <b style="color:#ffd479">${G.sitesDone} / ${G.galaxy.totalSites}</b><br>` +
          `System: <b>${G.galaxy.systems[G.curSys].name}</b><br>` +
          `Visits: ${G.jumps} &middot; Surveys: ${G.surveys} &middot; T+${logTime(G.t)}` +
          (mission ? `<br><span style="color:#9fd8ff">${mission}</span>` : '')
        : mission ? `<span style="color:#9fd8ff">${mission}</span>` : '')
    : '';
  $('help').textContent = G.state === 'galaxy'
    ? 'CLICK A LINKED SYSTEM TO PLOT A JUMP · L SHIP LOG'
    : 'WASD THRUST · HOLD E TO SURVEY · L SHIP LOG · ESC STAR MAP';
}

// ---------- end / reset ----------
function endGame(win) {
  G.state = 'end';
  $('end').classList.remove('hidden');
  const et = $('endtitle');
  et.textContent = win ? 'SURVEY COMPLETE' : 'HULL BREACH — SIGNAL LOST';
  et.classList.toggle('fail', !win);
  $('endstats').innerHTML =
    `Sites cataloged: <b>${G.sitesDone} / ${G.galaxy.totalSites}</b><br>` +
    `Systems visited: <b>${G.galaxy.systems.filter(s => s.visited).length} / ${N_SYSTEMS}</b><br>` +
    `Jumps: <b>${G.jumps}</b> &middot; Surveys: <b>${G.surveys}</b><br>` +
    `Salvage recovered: <b>${G.salvage}</b> &middot; Xenodata: <b>${G.data}</b><br>` +
    `Hull remaining: <b>${Math.round(G.hull)}%</b> &middot; Flight time: <b>${logTime(G.t)}</b>`;
  win ? sfx.win() : sfx.lose();
}

function resetRun() {
  G.galaxy = genGalaxy();
  G.sysCache.clear();
  G.curSys = 0;
  G.jump = null;
  G.fuel = 100; G.salvage = 0; G.data = 0; G.hull = 100;
  G.sitesDone = 0; G.surveys = 0; G.jumps = 0; G.t = 0;
  G.log = [];
  G.state = 'galaxy';
  G.shipGalaxy.x = G.galaxy.systems[0].x;
  G.shipGalaxy.y = G.galaxy.systems[0].y;
  motes = [];
  fuelAlerted = false;
  hudSig = '';
  missionCache = { at: -1, html: '' };
  $('log').innerHTML = '';
  $('end').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('title').classList.add('hidden');
  addLog(`<b>Vesper Gate</b> — survey initiative authorized. ${G.galaxy.totalSites} marked sites across ${N_SYSTEMS - 1} systems.`);
}

// ---------- galaxy clicks ----------
canvas.addEventListener('click', e => {
  if (G.state !== 'galaxy' || G.jump) return;
  const [gx, gy] = screenToGal(e.clientX, e.clientY);
  const cur = G.galaxy.systems[G.curSys];
  const laneIds = new Set(cur.lane);
  // generous hit test: exact first, then nearest lane system within 90 galaxy units
  let hit = null;
  for (const s of G.galaxy.systems) {
    if (!laneIds.has(s.id)) continue;
    if (Math.hypot(gx - s.x, gy - s.y) < 46) { hit = s; break; }
  }
  if (!hit) {
    let nd = 1e9;
    for (const s of G.galaxy.systems) {
      if (!laneIds.has(s.id)) continue;
      const d = Math.hypot(gx - s.x, gy - s.y);
      if (d < nd) { nd = d; hit = s; }
    }
    if (nd >= 90) hit = null;
  }
  if (hit) { sfx.click(); startJump(hit.id); }
});
$('start').addEventListener('click', () => { sfx.click(); resetRun(); });
$('again').addEventListener('click', () => { sfx.click(); resetRun(); });

// ---------- background starfield ----------
const starLayers = (() => {
  const rng = mulberry32(12345);
  const mk = n => Array.from({ length: n }, () => ({
    x: range(rng, -2000, 2000),
    y: range(rng, -2000, 2000),
    r: range(rng, 0.4, 1.6),
    a: range(rng, 0.2, 0.9),
  }));
  return [mk(220), mk(120)];
})();

function paintStars(px, py) {
  ctx.fillStyle = '#04060d';
  ctx.fillRect(0, 0, viewW, viewH);
  for (let l = 0; l < 2; l++) {
    const layer = starLayers[l];
    const par = 0.15 + l * 0.25;
    const ox = px * par, oy = py * par;
    for (const st of layer) {
      let sx = (st.x - ox) % (viewW + 200);
      let sy = (st.y - oy) % (viewH + 200);
      if (sx < -100) sx += viewW + 200;
      if (sy < -100) sy += viewH + 200;
      ctx.globalAlpha = st.a * (l ? 0.8 : 0.5);
      ctx.fillStyle = l ? '#9db8dd' : '#5d7597';
      ctx.fillRect(sx, sy, st.r, st.r);
    }
  }
  ctx.globalAlpha = 1;
}

// ---------- galaxy painting ----------
const SYS_HUES = ['#7fd4ff', '#ff9ecb', '#ffd479', '#9dffb0', '#c9a2ff', '#ffb38a', '#8afff0', '#f0f27f'];

function paintGalaxy() {
  ctx.fillStyle = '#04060d';
  ctx.fillRect(0, 0, viewW, viewH);
  // parallax starfield keyed to the ship's galaxy position
  paintStars((G.shipGalaxy.x || 0) * 0.1, (G.shipGalaxy.y || 0) * 0.1);

  // nebula washes
  const nebulas = [
    [0.2, 0.3, 500, 'rgba(60,40,140,0.10)'],
    [0.8, 0.7, 620, 'rgba(20,80,140,0.10)'],
    [0.55, 0.15, 420, 'rgba(140,40,90,0.07)'],
  ];
  for (const [nx, ny, nr, col] of nebulas) {
    const [x, y] = galToScreen(nx * GALAXY_W, ny * GALAXY_H);
    const g = ctx.createRadialGradient(x, y, 0, x, y, nr);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - nr, y - nr, nr * 2, nr * 2);
  }

  const sys = G.galaxy.systems;
  const cur = sys[G.curSys];
  const laneSet = new Set(cur.lane);

  // jump lanes: lanes touching the current system flow; the rest stay faint
  for (const s of sys) {
    for (const j of s.lane) {
      if (j <= s.id) continue;
      const t = sys[j];
      const [x1, y1] = galToScreen(s.x, s.y);
      const [x2, y2] = galToScreen(t.x, t.y);
      const reachable = s.id === G.curSys || t.id === G.curSys;
      if (reachable) {
        ctx.strokeStyle = 'rgba(140,200,255,0.10)';
        ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.strokeStyle = 'rgba(150,215,255,0.6)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([9, 13]);
        ctx.lineDashOffset = -(G.t * 36 % 22);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(90,130,200,0.14)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 7]);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
    }
  }
  ctx.setLineDash([]);
  ctx.lineWidth = 1;

  // suggested target gets a pulsing guide ring (mission tracker on the map)
  const sugg = G.jump ? null : suggestedSystem();
  const suggId = sugg && laneSet.has(sugg.id) ? sugg.id : -1;

  // hover detection (drives cursor + jump preview)
  hoverTarget = -1;
  if (!G.jump) {
    const [gx, gy] = screenToGal(mouse.x, mouse.y);
    for (const s of sys) {
      if (laneSet.has(s.id) && Math.hypot(gx - s.x, gy - s.y) < 46) { hoverTarget = s.id; break; }
    }
  }

  // systems
  for (const s of sys) {
    const [x, y] = galToScreen(s.x, s.y);
    const isCur = s.id === G.curSys;
    const hue = s.id === 0 ? '#ffd479' : SYS_HUES[s.id % SYS_HUES.length];
    const glowR = isCur ? 40 : 32;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, glowR);
    glow.addColorStop(0, hue + (isCur ? 'ee' : 'bb'));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - glowR, y - glowR, glowR * 2, glowR * 2);

    if (s.id === suggId) {
      const pr = 16 + Math.sin(G.t * 3.4) * 3;
      ctx.strokeStyle = 'rgba(159,216,255,0.55)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.arc(x, y, pr, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = isCur ? '#ffffff' : hue;
    ctx.beginPath(); ctx.arc(x, y, isCur ? 8 : 6, 0, 7); ctx.fill();
    ctx.strokeStyle = isCur ? 'rgba(255,255,255,0.8)' : 'rgba(200,225,255,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, isCur ? 8 : 6, 0, 7); ctx.stroke();
    if (isCur) {
      const pr = 13 + Math.sin(G.t * 3.2) * 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath(); ctx.arc(x, y, pr, 0, 7); ctx.stroke();
    }

    ctx.fillStyle = 'rgba(160,200,255,0.85)';
    ctx.font = '11px "Segoe UI",sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(s.name, x, y - 16);
    const sitesLeft = (s.sites || 0) - (s.sitesDone || 0);
    ctx.font = '9px "Segoe UI",sans-serif';
    ctx.fillStyle = 'rgba(140,170,220,0.6)';
    ctx.fillText(`${s.star}-type${sitesLeft > 0 ? '  ◈' + sitesLeft : ''}`, x, y + 20);
    if (s.visited && !isCur) {
      ctx.fillStyle = 'rgba(140,220,160,0.8)';
      ctx.fillText('✓', x + 11, y + 4);
    }
    // hover preview: jump cost under the system name
    if (s.id === hoverTarget) {
      ctx.font = '10px "Segoe UI",sans-serif';
      ctx.fillStyle = 'rgba(159,216,255,0.95)';
      ctx.fillText(`JUMP · ${jumpCost(G.curSys, s.id)} FUEL`, x, y + 33);
    }
  }

  // route preview line: current system -> hovered target
  if (hoverTarget >= 0) {
    const t = sys[hoverTarget];
    const [x1, y1] = galToScreen(cur.x, cur.y);
    const [x2, y2] = galToScreen(t.x, t.y);
    ctx.strokeStyle = 'rgba(159,216,255,0.4)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 7]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  }

  // ship marker
  if (G.shipGalaxy.x != null) {
    const [x, y] = galToScreen(G.shipGalaxy.x, G.shipGalaxy.y);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#8fd0ff';
    ctx.shadowColor = '#8fd0ff';
    ctx.shadowBlur = 12;
    ctx.fillRect(-5, -5, 10, 10);
    ctx.restore();
    if (G.jump) {
      const t = sys[G.jump.to];
      const [tx, ty] = galToScreen(t.x, t.y);
      ctx.strokeStyle = 'rgba(140,220,255,0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(tx, ty, 14 + Math.sin(G.t * 6) * 4, 0, 7); ctx.stroke();
    }
  }

  // warp motes
  for (const p of motes) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // footer hint
  ctx.fillStyle = 'rgba(120,150,200,0.75)';
  ctx.font = '13px "Segoe UI",sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    G.jump ? 'JUMP IN PROGRESS…' : 'CLICK A LINKED SYSTEM TO PLOT A JUMP · ESC IN A SYSTEM RETURNS HERE',
    viewW / 2, viewH - 16
  );
  canvas.style.cursor = hoverTarget >= 0 ? 'pointer' : 'default';
}

// ---------- system painting ----------
function hex2rgb(h) {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}
function shadeHex(hex, k, towardWhite) {
  const [r, g, b] = hex2rgb(hex);
  const f = v => towardWhite
    ? Math.min(255, Math.round(v + (255 - v) * k))
    : Math.max(0, Math.round(v * (1 - k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

function paintSystem() {
  const layout = curLayout();
  const zoom = Math.min(viewW / 1650, viewH / 1000);
  const sx = wx => (wx - cam.x) * zoom + viewW / 2;
  const sy = wy => (wy - cam.y) * zoom + viewH / 2;

  paintStars(cam.x * 0.06, cam.y * 0.06);
  ctx.save();
  if (shakeAmt > 0) {
    ctx.translate((Math.random() - 0.5) * shakeAmt * 14, (Math.random() - 0.5) * shakeAmt * 14);
  }

  const starX = sx(0), starY = sy(0);
  const shipX = sx(ship.x), shipY = sy(ship.y);

  // star: layered glow + core
  const glowR = 130 * zoom;
  const sg = ctx.createRadialGradient(starX, starY, 0, starX, starY, glowR);
  sg.addColorStop(0, layout.starCore);
  sg.addColorStop(0.35, layout.starEdge + '88');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg;
  ctx.beginPath(); ctx.arc(starX, starY, glowR, 0, 7); ctx.fill();
  ctx.fillStyle = layout.starCore;
  ctx.beginPath(); ctx.arc(starX, starY, 34 * zoom, 0, 7); ctx.fill();

  // orbit paths, prediction dots, planets
  for (const p of layout.planets) {
    ctx.strokeStyle = 'rgba(110,160,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(starX, starY, p.orbit * zoom, 0, 7); ctx.stroke();
    drawOrbitDots(starX, starY, p, zoom);
    const pp = planetPos(p);
    paintPlanet(sx(pp.x), sy(pp.y), p, zoom);
  }

  // asteroid belt annulus + rocks
  ctx.fillStyle = 'rgba(140,120,100,0.05)';
  ctx.beginPath();
  ctx.arc(starX, starY, layout.belt.inner * zoom, 0, 7);
  ctx.arc(starX, starY, layout.belt.outer * zoom, 0, 7, true);
  ctx.fill('evenodd');
  for (const a of layout.asteroids) {
    const ax = sx(a.x), ay = sy(a.y);
    if (ax < -20 || ax > viewW + 20 || ay < -20 || ay > viewH + 20) continue;
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(a.rot);
    ctx.fillStyle = ['#8a7f70', '#6f6659', '#9a8d7a'][a.shade];
    ctx.beginPath();
    ctx.moveTo(-a.r * zoom, -a.r * 0.6 * zoom);
    ctx.lineTo(a.r * 0.8 * zoom, -a.r * 0.3 * zoom);
    ctx.lineTo(a.r * zoom, a.r * 0.5 * zoom);
    ctx.lineTo(-a.r * 0.6 * zoom, a.r * 0.8 * zoom);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // particles
  for (const p of motes) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), p.size * zoom, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // arrival scan pulse: two expanding rings from the ship
  if (scanT >= 0 && scanT < 2.4) {
    const k = scanT / 2.4;
    const reach = Math.min(viewW, viewH) * 0.55;
    for (const [lag, alpha] of [[0, 0.5], [0.16, 0.28]]) {
      const kk = Math.min(1, Math.max(0, (k - lag) / (1 - lag)));
      if (kk <= 0) continue;
      const ease = 1 - Math.pow(1 - kk, 3);
      ctx.strokeStyle = `rgba(140,210,255,${(1 - k) * alpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(shipX, shipY, 30 + ease * reach, 0, 7);
      ctx.stroke();
    }
    ctx.lineWidth = 1;
  }

  // engine glow behind the hull while thrusting
  if (enginesOn) {
    const ex = shipX - Math.cos(ship.angle) * 15 * zoom;
    const ey = shipY - Math.sin(ship.angle) * 15 * zoom;
    const eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, 24 * zoom);
    eg.addColorStop(0, 'rgba(255,190,100,0.5)');
    eg.addColorStop(0.5, 'rgba(120,190,255,0.18)');
    eg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = eg;
    ctx.beginPath(); ctx.arc(ex, ey, 24 * zoom, 0, 7); ctx.fill();
  }

  // ship hull (blinks while invulnerable)
  if (invulnT <= 0 || Math.floor(G.t * 12) % 2 === 0) {
    ctx.save();
    ctx.translate(shipX, shipY);
    ctx.rotate(ship.angle);
    ctx.fillStyle = '#dff0ff';
    ctx.shadowColor = '#8fd0ff';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(14 * zoom, 0);
    ctx.lineTo(-10 * zoom, 8 * zoom);
    ctx.lineTo(-6 * zoom, 0);
    ctx.lineTo(-10 * zoom, -8 * zoom);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // survey beam + progress ring
  if (dock && eHeld) {
    const pp = dock.pp;
    const px = sx(pp.x), py = sy(pp.y);
    ctx.strokeStyle = 'rgba(140,220,255,0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -G.t * 40;
    ctx.beginPath(); ctx.moveTo(shipX, shipY); ctx.lineTo(px, py); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#8fd0ff';
    ctx.lineWidth = 5;
    ctx.shadowColor = '#8fd0ff';
    ctx.shadowBlur = 10;
    const ringR = (dock.p.radius + 18) * zoom;
    ctx.beginPath();
    ctx.arc(px, py, ringR, -Math.PI / 2, -Math.PI / 2 + dockCharge * Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1;
  }

  // planet labels
  ctx.textAlign = 'center';
  for (const p of layout.planets) {
    const pp = planetPos(p);
    const px = sx(pp.x), py = sy(pp.y);
    const dShip = Math.hypot(ship.x - pp.x, ship.y - pp.y);
    if (dShip < 320 || p.site || p.surveyed) {
      const ly = py - p.radius * zoom - 10;
      if (Math.hypot(px - shipX, ly - shipY) < 52) continue;
      if (px < -60 || px > viewW + 60 || ly < -20 || ly > viewH + 20) continue;
      ctx.font = '11px "Segoe UI",sans-serif';
      ctx.fillStyle = p.surveyed ? 'rgba(140,220,160,0.75)' : 'rgba(200,225,255,0.85)';
      ctx.fillText(p.name + (p.site && !p.surveyed ? ' ◈' : p.surveyed ? ' ✓' : ''), px, ly);
    }
  }
  ctx.restore();

  // radar (screen space, immune to camera shake)
  drawMinimap(ctx, G, layout, planetPos, null);

  // header strip
  const sys = G.galaxy.systems[G.curSys];
  const sitesLeft = layout.planets.filter(p => p.site && !p.surveyed).length;
  ctx.fillStyle = 'rgba(160,200,255,0.8)';
  ctx.font = '13px "Segoe UI",sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    `${sys.name} — ${sys.star}-type star${sitesLeft ? ` · ${sitesLeft} site${sitesLeft > 1 ? 's' : ''} left` : ' · all sites cataloged'}`,
    16, viewH - 34
  );
  ctx.textAlign = 'right';
  ctx.fillText('ESC — STAR MAP', viewW - 16, viewH - 34);
}

// Faint dots ahead of a planet along its orbit — a cheap trajectory hint.
function drawOrbitDots(starX, starY, p, zoom) {
  const HORIZON = 9;   // seconds of orbital lead
  const STEPS = 7;
  const rr = p.orbit * zoom;
  for (let i = 1; i <= STEPS; i++) {
    const k = i / STEPS;
    const ahead = p.angle + p.speed * HORIZON * k;
    ctx.fillStyle = `rgba(127,184,255,${0.04 + 0.15 * (1 - k)})`;
    ctx.beginPath();
    ctx.arc(starX + Math.cos(ahead) * rr, starY + Math.sin(ahead) * rr, 1.6 * (1 - k * 0.5) + 0.6, 0, 7);
    ctx.fill();
  }
}

function paintPlanet(px, py, p, zoom) {
  const r = p.radius * zoom;
  // unsurveyed site: pulsing gold halo
  if (p.site && !p.surveyed) {
    const pulse = 0.5 + Math.sin(G.t * 4) * 0.3;
    ctx.strokeStyle = `rgba(255,212,121,${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(px, py, r + 7, 0, 7); ctx.stroke();
  }
  const g = ctx.createRadialGradient(px - r * 0.4, py - r * 0.4, r * 0.1, px, py, r);
  const base = p.def.color;
  g.addColorStop(0, shadeHex(base, 0.35, true));
  g.addColorStop(0.6, base);
  g.addColorStop(1, shadeHex(base, 0.55, false));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill();
  // gas giant bands
  if (p.type === 'gas') {
    ctx.save();
    ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.clip();
    ctx.globalAlpha = 0.25;
    for (let i = -2; i <= 2; i++) {
      ctx.fillStyle = i % 2 ? '#ffffff' : p.def.glow;
      ctx.fillRect(px - r, py + i * r * 0.32 - r * 0.08, r * 2, r * 0.14);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  // ring on alternate gas giants
  if (p.type === 'gas' && p.idx % 2 === 0) {
    ctx.strokeStyle = 'rgba(240,220,200,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(px, py, r * 1.7, r * 0.5, -0.4, 0, 7); ctx.stroke();
  }
  // site diamond marker
  if (p.site && !p.surveyed) {
    ctx.fillStyle = '#ffd479';
    ctx.save();
    ctx.translate(px, py - r - 16);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-4, -4, 8, 8);
    ctx.restore();
  }
  if (p.surveyed) {
    ctx.fillStyle = 'rgba(140,220,160,0.9)';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✓', px + r * 0.7, py - r * 0.7);
  }
}

// ---------- frame loop ----------
let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (G.state !== 'title' && G.state !== 'end') G.t += dt;
  if (G.state === 'galaxy') { tickGalaxy(dt); paintGalaxy(); }
  else if (G.state === 'system') { tickSystem(dt); paintSystem(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Debug/test hook: read handles + manual stepping for headless playtests.
window.__sf = {
  G, ship, cam,
  enterSystem, startJump, toGalaxy, surveyPlanet,
  planetPos, curLayout, genSystem,
  step(dt) {
    if (G.state === 'system') tickSystem(dt);
    else if (G.state === 'galaxy') tickGalaxy(dt);
    G.t += dt;
  },
  render() {
    if (G.state === 'galaxy') paintGalaxy();
    else if (G.state === 'system') paintSystem();
  },
  keys,
};

const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
