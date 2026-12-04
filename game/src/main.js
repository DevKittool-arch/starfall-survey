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
const ship = { x: 0, y: -520, vx: 0, vy: 0, angle: -Math.PI / 2, bank: 0, prevAngle: -Math.PI / 2 };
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
let zoomBias = 1;            // debug/screenshot hook: multiplies system-view zoom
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

  // banking: the hull leans into turns so velocity reads as motion
  if (enginesOn) {
    let da = ship.angle - ship.prevAngle;
    if (da > Math.PI) da -= Math.PI * 2;
    if (da < -Math.PI) da += Math.PI * 2;
    ship.bank += (Math.max(-0.55, Math.min(0.55, da * 6)) - ship.bank) * Math.min(1, dt * 6);
  } else {
    ship.bank *= Math.exp(-2.5 * dt);
  }
  ship.prevAngle = ship.angle;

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
  // survey motes stream off the planet's limb at the beam impact point
  if (Math.random() < 0.6) {
    const dx = ship.x - dock.pp.x, dy = ship.y - dock.pp.y;
    const d = Math.hypot(dx, dy) || 1;
    const ix = dock.pp.x + (dx / d) * p.radius;
    const iy = dock.pp.y + (dy / d) * p.radius;
    spawnMote(
      ix + (Math.random() - 0.5) * 10, iy + (Math.random() - 0.5) * 10,
      (dx / d) * (30 + Math.random() * 40) + (Math.random() - 0.5) * 15,
      (dy / d) * (30 + Math.random() * 40) + (Math.random() - 0.5) * 15 - 20,
      0.45 + Math.random() * 0.3, 1.5 + Math.random() * 2, '#9fdcff'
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
const STAR_TINTS = ['#dfeaff', '#ffffff', '#ffe9c4', '#ffc4d8', '#b8ffe0', '#c9b8ff'];
const starLayers = (() => {
  const rng = mulberry32(12345);
  const mk = (n, rMin, rMax, aMin, aMax) => Array.from({ length: n }, () => ({
    x: range(rng, -2600, 2600),
    y: range(rng, -2600, 2600),
    r: range(rng, rMin, rMax),
    a: range(rng, aMin, aMax),
    ph: range(rng, 0, Math.PI * 2),
    sp: range(rng, 0.5, 2.2),
    c: Math.floor(range(rng, 0, STAR_TINTS.length)),
  }));
  return [mk(240, 0.4, 1.3, 0.15, 0.5), mk(130, 0.7, 1.9, 0.3, 0.7), mk(46, 1.5, 2.8, 0.45, 0.95)];
})();

function paintStars(px, py, t = 0) {
  ctx.fillStyle = '#04060d';
  ctx.fillRect(0, 0, viewW, viewH);
  for (let l = 0; l < starLayers.length; l++) {
    const layer = starLayers[l];
    const par = 0.1 + l * 0.24;
    const ox = px * par, oy = py * par;
    for (const st of layer) {
      let sx = (st.x - ox) % (viewW + 260);
      let sy = (st.y - oy) % (viewH + 260);
      if (sx < -130) sx += viewW + 260;
      if (sy < -130) sy += viewH + 260;
      // gentle twinkle, faster on the nearest layer
      const tw = 0.7 + 0.3 * Math.sin(t * st.sp + st.ph);
      ctx.globalAlpha = st.a * (1 - l * 0.16) * tw;
      ctx.fillStyle = STAR_TINTS[st.c];
      // the brightest stars get a tiny diffraction cross
      if (l === 2 && st.r > 2) {
        ctx.fillRect(sx - st.r * 2.4, sy - 0.4, st.r * 4.8, 0.8);
        ctx.fillRect(sx - 0.4, sy - st.r * 2.4, 0.8, st.r * 4.8);
      }
      ctx.fillRect(sx, sy, st.r, st.r);
    }
  }
  ctx.globalAlpha = 1;
}

// Faint colored nebula veils drifting slowly behind everything.
// (px, py) is the parallax offset in px; scale multiplies veil radius.
const NEBULA_BLOBS = [
  { fx: 0.16, fy: 0.22, r: 0.62, c: [74, 52, 168], a: 0.11 },
  { fx: 0.78, fy: 0.68, r: 0.66, c: [28, 92, 168], a: 0.10 },
  { fx: 0.52, fy: 0.08, r: 0.48, c: [156, 52, 116], a: 0.07 },
  { fx: 0.88, fy: 0.18, r: 0.42, c: [36, 148, 132], a: 0.05 },
  { fx: 0.30, fy: 0.88, r: 0.52, c: [96, 62, 178], a: 0.08 },
  { fx: 0.62, fy: 0.45, r: 0.5, c: [40, 80, 190], a: 0.06 },
];
function paintNebulae(px, py, t, scale = 1) {
  const R = Math.max(viewW, viewH);
  for (const b of NEBULA_BLOBS) {
    const x = b.fx * viewW - px * 0.35 + Math.sin(t * 0.05 + b.fx * 12) * 26;
    const y = b.fy * viewH - py * 0.35 + Math.cos(t * 0.043 + b.fy * 9) * 26;
    const rad = b.r * R * scale;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const [cr, cg, cb] = b.c;
    g.addColorStop(0, `rgba(${cr},${cg},${cb},${b.a})`);
    g.addColorStop(0.55, `rgba(${cr},${cg},${cb},${b.a * 0.38})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}

// ---------- galaxy painting ----------
const SYS_HUES = ['#7fd4ff', '#ff9ecb', '#ffd479', '#9dffb0', '#c9a2ff', '#ffb38a', '#8afff0', '#f0f27f'];

function paintGalaxy() {
  ctx.fillStyle = '#04060d';
  ctx.fillRect(0, 0, viewW, viewH);
  // parallax starfield keyed to the ship's galaxy position
  paintStars((G.shipGalaxy.x || 0) * 0.1, (G.shipGalaxy.y || 0) * 0.1, G.t);
  paintNebulae((G.shipGalaxy.x || 0) * 0.1, (G.shipGalaxy.y || 0) * 0.1, G.t, 1.1);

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

  // warp streaks radiating from the ship while a jump burns
  if (G.jump) {
    const k = Math.min(1, G.jump.t);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    const [wx, wy] = galToScreen(G.shipGalaxy.x, G.shipGalaxy.y);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const N = 44;
    const boost = Math.min(viewW, viewH) / 720;
    const fade = Math.sin(Math.PI * Math.min(1, e * 1.12));
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + Math.sin(i * 7.31) * 0.25;
      const len = (50 + (i % 6) * 42) * (0.35 + e * 1.9) * boost;
      const al = (0.10 + 0.4 * ((i * 37) % 10) / 10) * fade;
      ctx.strokeStyle = `rgba(165,218,255,${al})`;
      ctx.lineWidth = 0.8 + (i % 3) * 0.6;
      ctx.beginPath();
      ctx.moveTo(wx + Math.cos(a) * 10, wy + Math.sin(a) * 10);
      ctx.lineTo(wx + Math.cos(a) * (10 + len), wy + Math.sin(a) * (10 + len));
      ctx.stroke();
    }
    // hot core flash at the bow of the warp
    const cg = ctx.createRadialGradient(wx, wy, 0, wx, wy, 60 * boost);
    cg.addColorStop(0, `rgba(200,235,255,${0.5 * fade})`);
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    ctx.fillRect(wx - 60 * boost, wy - 60 * boost, 120 * boost, 120 * boost);
    ctx.restore();
  }

  // warp motes (additive)
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of motes) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill();
  }
  ctx.restore();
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
  const zoom = Math.min(viewW / 1650, viewH / 1000) * zoomBias;
  const sx = wx => (wx - cam.x) * zoom + viewW / 2;
  const sy = wy => (wy - cam.y) * zoom + viewH / 2;

  paintStars(cam.x * 0.06, cam.y * 0.06, G.t);
  paintNebulae(cam.x * 0.06, cam.y * 0.06, G.t, 0.9);
  ctx.save();
  if (shakeAmt > 0) {
    ctx.translate((Math.random() - 0.5) * shakeAmt * 14, (Math.random() - 0.5) * shakeAmt * 14);
  }

  const starX = sx(0), starY = sy(0);
  const shipX = sx(ship.x), shipY = sy(ship.y);

  // star: layered corona + flickering core + flare cross, tinted by class
  const flick = 1 + Math.sin(G.t * 2.3) * 0.03 + Math.sin(G.t * 7.7) * 0.015;
  const glowR = 175 * zoom * flick;
  const sg = ctx.createRadialGradient(starX, starY, 0, starX, starY, glowR);
  sg.addColorStop(0, layout.starCore);
  sg.addColorStop(0.22, layout.starCore + 'cc');
  sg.addColorStop(0.45, layout.starEdge + '50');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg;
  ctx.beginPath(); ctx.arc(starX, starY, glowR, 0, 7); ctx.fill();
  const ig = ctx.createRadialGradient(starX, starY, 0, starX, starY, 64 * zoom);
  ig.addColorStop(0, 'rgba(255,255,255,0.9)');
  ig.addColorStop(0.35, layout.starCore + '77');
  ig.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = ig;
  ctx.beginPath(); ctx.arc(starX, starY, 64 * zoom, 0, 7); ctx.fill();
  ctx.strokeStyle = layout.starCore + '44';
  ctx.lineWidth = 1;
  const fl = 95 * zoom * flick;
  ctx.beginPath();
  ctx.moveTo(starX - fl, starY); ctx.lineTo(starX + fl, starY);
  ctx.moveTo(starX, starY - fl); ctx.lineTo(starX, starY + fl);
  ctx.stroke();
  ctx.fillStyle = '#fff7ea';
  ctx.beginPath(); ctx.arc(starX, starY, 25 * zoom, 0, 7); ctx.fill();

  // orbit paths, prediction dots, planets
  for (const p of layout.planets) {
    ctx.strokeStyle = 'rgba(110,160,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(starX, starY, p.orbit * zoom, 0, 7); ctx.stroke();
    drawOrbitDots(starX, starY, p, zoom);
    const pp = planetPos(p);
    paintPlanet(sx(pp.x), sy(pp.y), p, zoom, starX, starY);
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

  // particles (additive so exhaust/beam motes read as light)
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of motes) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    if (p.size > 2) { ctx.shadowColor = p.color; ctx.shadowBlur = 4; }
    ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), p.size * zoom, 0, 7); ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;

  // arrival scan pulse: staggered glowing rings + soft flash from the ship
  if (scanT >= 0 && scanT < 2.4) {
    const k = scanT / 2.4;
    const reach = Math.min(viewW, viewH) * 0.6;
    if (k < 0.22) {
      const fg = ctx.createRadialGradient(shipX, shipY, 0, shipX, shipY, reach * 0.45);
      fg.addColorStop(0, `rgba(150,220,255,${0.20 * (1 - k / 0.22)})`);
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(shipX - reach, shipY - reach, reach * 2, reach * 2);
    }
    for (const [lag, alpha, w] of [[0, 0.55, 2.5], [0.14, 0.3, 1.6], [0.3, 0.14, 1]]) {
      const kk = Math.min(1, Math.max(0, (k - lag) / (1 - lag)));
      if (kk <= 0) continue;
      const ease = 1 - Math.pow(1 - kk, 3);
      const rr = 30 + ease * reach;
      ctx.strokeStyle = `rgba(155,222,255,${(1 - kk) * alpha})`;
      ctx.lineWidth = w * (1 - kk * 0.4);
      ctx.shadowColor = '#8fd0ff';
      ctx.shadowBlur = 10 * (1 - kk);
      ctx.beginPath();
      ctx.arc(shipX, shipY, rr, 0, 7);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1;
  }

  // engine plume: soft glow + flickering flame cone while thrusting
  if (enginesOn) {
    const bx = shipX - Math.cos(ship.angle) * 13 * zoom;
    const by = shipY - Math.sin(ship.angle) * 13 * zoom;
    const eg = ctx.createRadialGradient(bx, by, 0, bx, by, 26 * zoom);
    eg.addColorStop(0, 'rgba(255,195,105,0.55)');
    eg.addColorStop(0.45, 'rgba(120,190,255,0.20)');
    eg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = eg;
    ctx.beginPath(); ctx.arc(bx, by, 26 * zoom, 0, 7); ctx.fill();
    const fl = (9 + Math.random() * 9) * zoom;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(ship.angle);
    const fg = ctx.createLinearGradient(0, 0, -fl * 2.2, 0);
    fg.addColorStop(0, 'rgba(190,230,255,0.95)');
    fg.addColorStop(0.35, 'rgba(255,175,85,0.8)');
    fg.addColorStop(1, 'rgba(255,70,30,0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(0, -3.2 * zoom);
    ctx.lineTo(-fl * 2.2, 0);
    ctx.lineTo(0, 3.2 * zoom);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ship hull (blinks while invulnerable, banks into turns)
  if (invulnT <= 0 || Math.floor(G.t * 12) % 2 === 0) {
    ctx.save();
    ctx.translate(shipX, shipY);
    ctx.rotate(ship.angle + ship.bank * 0.22);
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
    // dark canopy stripe for readability
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(20,50,90,0.85)';
    ctx.beginPath();
    ctx.moveTo(6 * zoom, 0);
    ctx.lineTo(-2 * zoom, 3.4 * zoom);
    ctx.lineTo(-2 * zoom, -3.4 * zoom);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // volumetric survey beam: glow cone + bright core + impact flare
  if (dock && eHeld) {
    const pp = dock.pp;
    const px = sx(pp.x), py = sy(pp.y);
    const pr = dock.p.radius * zoom;
    const bdx = px - shipX, bdy = py - shipY;
    const blen = Math.hypot(bdx, bdy) || 1;
    const bnx = bdx / blen, bny = bdy / blen;
    const bpx = -bny, bpy = bnx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // wide soft cone
    for (const [w0, w1, a] of [[5, pr * 0.9, 0.08], [2.5, pr * 0.45, 0.16]]) {
      const g = ctx.createLinearGradient(shipX, shipY, px, py);
      g.addColorStop(0, `rgba(150,225,255,${a * 2.4})`);
      g.addColorStop(1, `rgba(150,225,255,${a})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(shipX + bpx * w0, shipY + bpy * w0);
      ctx.lineTo(px + bpx * w1, py + bpy * w1);
      ctx.lineTo(px - bpx * w1, py - bpy * w1);
      ctx.lineTo(shipX - bpx * w0, shipY - bpy * w0);
      ctx.closePath();
      ctx.fill();
    }
    // bright core
    ctx.strokeStyle = 'rgba(215,245,255,0.95)';
    ctx.lineWidth = 2.6;
    ctx.shadowColor = '#8fd0ff';
    ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.moveTo(shipX, shipY); ctx.lineTo(px, py); ctx.stroke();
    ctx.shadowBlur = 0;
    // impact flare on the planet's limb nearest the ship
    const ix = px - bnx * pr * 0.92, iy = py - bny * pr * 0.92;
    const ig = ctx.createRadialGradient(ix, iy, 0, ix, iy, 24);
    ig.addColorStop(0, 'rgba(200,245,255,0.95)');
    ig.addColorStop(0.35, 'rgba(130,210,255,0.4)');
    ig.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ig;
    ctx.beginPath(); ctx.arc(ix, iy, 24, 0, 7); ctx.fill();
    ctx.restore();
    // progress ring around the planet
    ctx.strokeStyle = '#8fd0ff';
    ctx.lineWidth = 4;
    ctx.shadowColor = '#8fd0ff';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(px, py, (dock.p.radius + 14) * zoom, -Math.PI / 2, -Math.PI / 2 + dockCharge * Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1;
    // tick ring showing the envelope
    ctx.strokeStyle = 'rgba(140,220,255,0.18)';
    ctx.setLineDash([3, 7]);
    ctx.beginPath(); ctx.arc(px, py, (dock.p.radius + 14) * zoom, 0, 7); ctx.stroke();
    ctx.setLineDash([]);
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

function paintPlanet(px, py, p, zoom, starX, starY) {
  const r = p.radius * zoom;
  const base = p.def.color;
  // light direction: from the star toward this planet (screen space)
  const ldx = starX - px, ldy = starY - py;
  const ll = Math.hypot(ldx, ldy) || 1;
  const ux = ldx / ll, uy = ldy / ll;

  // unsurveyed site: pulsing gold halo + slowly rotating tick ring
  if (p.site && !p.surveyed) {
    const pulse = 0.55 + Math.sin(G.t * 4) * 0.3;
    ctx.strokeStyle = `rgba(255,212,121,${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 6]);
    ctx.lineDashOffset = -G.t * 18;
    ctx.beginPath(); ctx.arc(px, py, r + 8, 0, 7); ctx.stroke();
    ctx.setLineDash([]);
  }

  // ---- ring system: back half behind the disc, front half over it ----
  const hasRing = p.type === 'gas' && p.idx % 2 === 0;
  const rx = r * 1.8, ry = r * 0.52, rot = -0.42;
  // front arc = ellipse angles whose screen-y offset is positive (~0.96 .. PI+0.96)
  if (hasRing) {
    ctx.strokeStyle = 'rgba(228,208,188,0.32)';
    ctx.lineWidth = Math.max(1.5, r * 0.15);
    ctx.beginPath(); ctx.ellipse(px, py, rx, ry, rot, Math.PI + 0.96, Math.PI * 2 + 0.96); ctx.stroke();
  }

  // atmosphere halo
  const halo = ctx.createRadialGradient(px, py, r * 0.8, px, py, r * 1.5);
  halo.addColorStop(0, p.def.glow + '4d');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(px, py, r * 1.5, 0, 7); ctx.fill();

  // body: lit limb toward the star, dark limb opposite (limb darkening)
  const gx = px + ux * r * 0.4, gy = py + uy * r * 0.4;
  const g = ctx.createRadialGradient(gx, gy, r * 0.08, px, py, r * 1.08);
  g.addColorStop(0, shadeHex(base, 0.42, true));
  g.addColorStop(0.55, base);
  g.addColorStop(1, shadeHex(base, 0.62, false));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill();

  // ---- per-type surface detail, clipped to the disc ----
  const seed = p.idx * 53 + 7;
  ctx.save();
  ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.clip();
  if (p.type === 'gas') {
    // banded storm decks with a slow warp + a great storm spot
    const bands = 6;
    for (let i = 0; i < bands; i++) {
      const y0 = py - r + (i / bands) * 2 * r;
      const h = (2 * r) / bands;
      const wob = Math.sin(G.t * 0.6 + i * 1.7 + p.idx * 2.1) * r * 0.07;
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.16)' : 'rgba(48,26,58,0.20)';
      ctx.fillRect(px - r, y0 + wob, r * 2, h);
      ctx.fillStyle = 'rgba(255,255,255,0.09)';
      ctx.fillRect(px - r, y0 + wob + h * 0.72, r * 2, h * 0.16);
    }
    const sx2 = px + Math.cos(G.t * 0.2 + p.idx * 2.4) * r * 0.4;
    const sy2 = py + Math.sin(G.t * 0.16 + p.idx) * r * 0.32;
    ctx.fillStyle = 'rgba(255,214,196,0.26)';
    ctx.beginPath(); ctx.ellipse(sx2, sy2, r * 0.3, r * 0.15, 0.4, 0, 7); ctx.fill();
  } else if (p.type === 'volcanic') {
    // glowing fissures
    ctx.strokeStyle = 'rgba(255,150,70,0.55)';
    ctx.lineWidth = Math.max(1, r * 0.06);
    ctx.shadowColor = '#ff7a30';
    ctx.shadowBlur = 6;
    for (let i = 0; i < 4; i++) {
      const a0 = seed * 0.11 + i * 1.9;
      const cx = px + Math.cos(a0) * r * 0.42, cy = py + Math.sin(a0) * r * 0.42;
      ctx.beginPath(); ctx.arc(cx, cy, r * (0.18 + (i % 3) * 0.13), a0, a0 + 2.1); ctx.stroke();
    }
    ctx.shadowBlur = 0;
  } else if (p.type === 'crystal') {
    // faceted glints scattered over dark crystal
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let i = 0; i < 8; i++) {
      const a = i * 2.399 + seed * 0.03;
      const d = r * (0.2 + (i % 5) * 0.17);
      ctx.beginPath(); ctx.arc(px + Math.cos(a) * d, py + Math.sin(a) * d, r * 0.09, 0, 7); ctx.fill();
    }
    const twk = 0.5 + Math.sin(G.t * 3 + p.idx) * 0.3;
    ctx.fillStyle = `rgba(255,255,255,${0.3 * twk})`;
    for (let i = 0; i < 10; i++) {
      const a = i * 2.399 + seed * 0.017;
      const d = r * (0.15 + ((i * 7 + seed) % 70) / 100);
      ctx.fillRect(px + Math.cos(a) * d - 0.8, py + Math.sin(a) * d - 0.8, 1.6, 1.6);
    }
  } else if (p.type === 'ice') {
    // fracture lines + polar caps
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = Math.max(0.8, r * 0.04);
    for (let i = 0; i < 5; i++) {
      const a0 = seed * 0.07 + i * 1.26;
      const cx = px + Math.cos(a0) * r * 0.3, cy = py + Math.sin(a0) * r * 0.3;
      ctx.beginPath(); ctx.arc(cx, cy, r * (0.3 + (i % 3) * 0.16), a0, a0 + 1.8); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.20)';
    ctx.beginPath(); ctx.ellipse(px, py - r * 0.72, r * 0.55, r * 0.2, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(px, py + r * 0.72, r * 0.55, r * 0.2, 0, 0, 7); ctx.fill();
  } else if (p.type === 'terran') {
    // continents hinted by darker patches + cloud arcs
    ctx.fillStyle = 'rgba(20,60,120,0.20)';
    for (let i = 0; i < 5; i++) {
      const a = i * 2.399 + seed * 0.05;
      const d = r * (0.2 + ((i * 11 + seed) % 60) / 100);
      ctx.beginPath(); ctx.ellipse(px + Math.cos(a) * d, py + Math.sin(a) * d, r * 0.22, r * 0.13, a, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = Math.max(0.8, r * 0.07);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(px + Math.sin(seed + i) * r * 0.35, py + Math.cos(seed + i * 2) * r * 0.35, r * (0.3 + i * 0.2), seed + i, seed + i + 2.3);
      ctx.stroke();
    }
  } else {
    // barren / desert: cratered regolith
    for (let i = 0; i < 7; i++) {
      const a = i * 2.399 + seed * 0.013;
      const d = r * (0.25 + ((i * 37 + seed) % 60) / 100);
      const cx = px + Math.cos(a) * d * 0.85, cy = py + Math.sin(a) * d * 0.85;
      const cr = r * (0.07 + ((i * 13 + seed) % 40) / 420);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath(); ctx.arc(cx, cy, cr, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath(); ctx.arc(cx - cr * 0.25, cy - cr * 0.25, cr * 0.5, 0, 7); ctx.fill();
    }
    if (p.type === 'desert') {
      ctx.strokeStyle = 'rgba(120,70,30,0.25)';
      ctx.lineWidth = Math.max(0.8, r * 0.05);
      for (let i = 0; i < 4; i++) {
        const a = seed * 0.09 + i * 1.7;
        ctx.beginPath();
        ctx.arc(px + Math.cos(a) * r * 0.3, py + Math.sin(a) * r * 0.3, r * (0.25 + i * 0.1), a, a + 2.4);
        ctx.stroke();
      }
    }
  }
  ctx.restore();

  // rim light on the star-lit limb + faint full atmosphere edge
  const la = Math.atan2(uy, ux);
  ctx.strokeStyle = p.def.glow + 'aa';
  ctx.lineWidth = Math.max(1, r * 0.13);
  ctx.globalAlpha = 0.5;
  ctx.beginPath(); ctx.arc(px, py, r + ctx.lineWidth * 0.4, 0, 7); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = `rgba(255,255,255,0.35)`;
  ctx.lineWidth = Math.max(0.8, r * 0.07);
  ctx.beginPath(); ctx.arc(px, py, r + ctx.lineWidth * 0.4, la - 1.85, la + 1.85); ctx.stroke();
  ctx.lineWidth = 1;

  // ring front arc over the disc
  if (hasRing) {
    ctx.strokeStyle = 'rgba(242,226,206,0.6)';
    ctx.lineWidth = Math.max(1.5, r * 0.15);
    ctx.beginPath(); ctx.ellipse(px, py, rx, ry, rot, 0.96, Math.PI + 0.96); ctx.stroke();
    ctx.lineWidth = 1;
  }

  // moons (data-only field): tiny orbiters on faint paths
  for (let i = 0; i < (p.moons || 0); i++) {
    const ma = G.t * (0.45 + i * 0.27) + p.idx * 2.1 + i * 2.4;
    const mr = r + 9 + i * 5;
    ctx.strokeStyle = 'rgba(140,180,255,0.10)';
    ctx.beginPath(); ctx.ellipse(px, py, mr, mr * 0.92, 0, 0, 7); ctx.stroke();
    ctx.fillStyle = 'rgba(205,224,255,0.8)';
    ctx.beginPath();
    ctx.arc(px + Math.cos(ma) * mr, py + Math.sin(ma) * mr * 0.92, 1.8, 0, 7);
    ctx.fill();
  }

  // site diamond marker
  if (p.site && !p.surveyed) {
    ctx.fillStyle = '#ffd479';
    ctx.shadowColor = '#ffd479';
    ctx.shadowBlur = 8;
    ctx.save();
    ctx.translate(px, py - r - 16);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-4, -4, 8, 8);
    ctx.restore();
    ctx.shadowBlur = 0;
  }
  if (p.surveyed) {
    ctx.fillStyle = 'rgba(140,220,160,0.9)';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✓', px + r * 0.7, py - r * 0.7);
  }
}

// ---------- title backdrop: slow drift over a seeded galaxy vista ----------
let titleGal = null;
let titleT = 0;
function paintTitle() {
  if (!titleGal) titleGal = genGalaxy(20261204);
  const gal = titleGal;
  paintStars(titleT * 5, titleT * 2.5, titleT);
  paintNebulae(titleT * 4, titleT * 2, titleT, 1.25);
  // drifting camera: eases around the map center with a slow breathing zoom
  const cx = GALAXY_W / 2 + Math.sin(titleT * 0.06) * 300 + Math.sin(titleT * 0.021) * 160;
  const cy = GALAXY_H / 2 + Math.cos(titleT * 0.045) * 190;
  const zoom = Math.min(viewW / 880, viewH / 600) * (1 + Math.sin(titleT * 0.1) * 0.05);
  const tx = wx => viewW / 2 + (wx - cx) * zoom;
  const ty = wy => viewH / 2 + (wy - cy) * zoom;
  // faint lanes
  ctx.strokeStyle = 'rgba(96,142,220,0.10)';
  ctx.setLineDash([4, 9]);
  ctx.lineWidth = 1;
  for (const s of gal.systems) {
    for (const j of s.lane) {
      if (j <= s.id) continue;
      const t = gal.systems[j];
      ctx.beginPath(); ctx.moveTo(tx(s.x), ty(s.y)); ctx.lineTo(tx(t.x), ty(t.y)); ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  // systems as colored beacons with soft halos
  for (const s of gal.systems) {
    const x = tx(s.x), y = ty(s.y);
    const hue = s.id === 0 ? '#ffd479' : SYS_HUES[s.id % SYS_HUES.length];
    const gr = 26 * zoom * 0.7 + 14;
    const g = ctx.createRadialGradient(x, y, 0, x, y, gr);
    g.addColorStop(0, hue + '99');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - gr, y - gr, gr * 2, gr * 2);
    const tw = 0.75 + 0.25 * Math.sin(titleT * 1.4 + s.id * 2.2);
    ctx.globalAlpha = tw;
    ctx.fillStyle = hue;
    ctx.beginPath(); ctx.arc(x, y, (s.id === 0 ? 6.5 : 4.5), 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(220,235,255,0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.arc(x, y, (s.id === 0 ? 9 : 7), 0, 7); ctx.stroke();
    ctx.fillStyle = 'rgba(170,205,255,0.55)';
    ctx.font = '10px "Segoe UI",sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(s.name, x, y - 14);
  }
}

// ---------- frame loop ----------
let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (G.state !== 'title' && G.state !== 'end') G.t += dt;
  titleT += dt;
  if (G.state === 'galaxy') { tickGalaxy(dt); paintGalaxy(); }
  else if (G.state === 'system') { tickSystem(dt); paintSystem(); }
  else if (G.state === 'title') { paintTitle(); }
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
  setZoom(z) { zoomBias = z; },
};

const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
