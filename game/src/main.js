// STARFALL SURVEY — a complete space exploration game (vanilla JS, canvas, offline).
// States: title -> galaxy (star map + jumps) -> system (orbital flight + surveys) -> end.
import { genGalaxy, genSystem, GALAXY_W, GALAXY_H, N_SYSTEMS } from './world.js';
import { mulberry32, range, logTime } from './rng.js';
const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
import { sfx } from './audio.js';
import { drawMinimap } from './minimap.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = id => document.getElementById(id);

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * DPR; canvas.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize); resize();

// ---------- persistent run state ----------
const G = {
  state: 'title',           // title | galaxy | system | end
  galaxy: null,
  sysCache: new Map(),      // sysId -> generated system
  curSys: 0,
  shipGalaxy: { x: 0, y: 0 }, // interpolated position on galaxy map
  jump: null,               // {from,to,t,dur,cost}
  fuel: 100, salvage: 0, data: 0, hull: 100,
  sitesDone: 0, surveys: 0, jumps: 0, t: 0,
  log: [],
};

const ship = { x: 0, y: -520, vx: 0, vy: 0, angle: -Math.PI / 2 };
G.ship = ship; // exposed for the minimap (drawMinimap reads G.ship)
const cam = { x: 0, y: 0 };
let particles = [];
let shake = 0;
let dockTarget = null, dockProg = 0, dockKeyHeld = false;
let invuln = 0, thrustSfxT = 0, lowFuelWarned = false;
let thrustingNow = false; // true while player input is driving the engines

const keys = {};
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'KeyL') $('logpanel').classList.toggle('hidden');
  if (e.code === 'Escape' && G.state === 'system') toGalaxy();
  if (e.code === 'KeyE') dockKeyHeld = true;
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'KeyE') { dockKeyHeld = false; dockProg = 0; }
});

function addLog(html) {
  G.log.push({ t: logTime(G.t), html });
  if (G.log.length > 60) G.log.shift();
  const el = $('log');
  el.innerHTML = G.log.slice(-40).map(e => `<div><span class="t">${e.t}</span>${e.html}</div>`).join('');
  el.parentElement.scrollTop = el.parentElement.scrollHeight;
}

function showBanner(msg) {
  const b = $('banner');
  b.textContent = msg;
  b.classList.remove('hidden', 'show');
  void b.offsetWidth; // restart the fade transition
  b.classList.add('show');
  clearTimeout(showBanner._h); clearTimeout(showBanner._h2);
  showBanner._h = setTimeout(() => b.classList.remove('show'), 2300);
  showBanner._h2 = setTimeout(() => b.classList.add('hidden'), 2750);
}

function toast(msg) {
  const p = $('prompt');
  p.textContent = msg; p.classList.remove('hidden');
  clearTimeout(toast._h);
  toast._h = setTimeout(() => p.classList.add('hidden'), 2200);
}

// ---------- galaxy ----------
function galaxyScreen() {
  const s = Math.min(W / (GALAXY_W + 80), H / (GALAXY_H + 80));
  return { s, ox: (W - GALAXY_W * s) / 2, oy: (H - GALAXY_H * s) / 2 };
}
const g2s = (x, y) => { const m = galaxyScreen(); return [m.ox + x * m.s, m.oy + y * m.s]; };
const s2g = (x, y) => { const m = galaxyScreen(); return [(x - m.ox) / m.s, (y - m.oy) / m.s]; };

function toGalaxy() {
  G.state = 'galaxy';
  dockTarget = null; dockProg = 0;
  $('prompt').classList.add('hidden');
  sfx.click();
}

let firstSysEntry = true;

function enterSystem(id) {
  G.curSys = id;
  G.state = 'system';
  const sys = G.galaxy.systems[id];
  sys.visited = true;
  if (!G.sysCache.has(id)) G.sysCache.set(id, genSystem(sys, G.galaxy.seed));
  const layout = G.sysCache.get(id);
  ship.x = 0; ship.y = -520; ship.vx = 0; ship.vy = 0; ship.angle = -Math.PI / 2;
  cam.x = 0; cam.y = 0;
  dockTarget = null; dockProg = 0; invuln = 1.5;
  particles = [];
  addLog(`<b>${sys.name}</b> — ${layout.planets.length} bodies, ${sys.star}-type primary`);
  if (firstSysEntry) {
    firstSysEntry = false;
    const hint = $('syshint');
    hint.classList.remove('hidden'); hint.classList.add('show');
    clearTimeout(hint._h); clearTimeout(hint._h2);
    hint._h = setTimeout(() => hint.classList.remove('show'), 6000);
    hint._h2 = setTimeout(() => hint.classList.add('hidden'), 7400);
  }
  sfx.arrive();
}

function startJump(target) {
  const sys = G.galaxy.systems[G.curSys];
  const t = G.galaxy.systems[target];
  const d = Math.hypot(t.x - sys.x, t.y - sys.y);
  const cost = Math.round(4 + d / 140);
  if (G.fuel < cost) { sfx.error(); addLog(`Insufficient fuel for jump to ${t.name} (needs ${cost}).`); return; }
  G.fuel -= cost; G.jumps++;
  G.jump = { from: G.curSys, to: target, t: 0, dur: 2.0 + d / 1400, cost };
  sfx.jump();
  addLog(`Jump plotted: ${sys.name} → ${t.name} (${cost} fuel)`);
}

// ---------- system sim ----------
function curLayout() { return G.sysCache.get(G.curSys); }

function planetPos(p) {
  const a = p.angle;
  return { x: Math.cos(a) * p.orbit, y: Math.sin(a) * p.orbit, a };
}

function updateSystem(dt) {
  const layout = curLayout();
  const time = G.t;

  // planets advance
  for (const p of layout.planets) p.angle += p.speed * dt;

  // asteroids drift slowly
  for (const a of layout.asteroids) {
    a.x += a.vx * dt; a.y += a.vy * dt; a.rot += a.vr * dt;
    const r = Math.hypot(a.x, a.y);
    if (r > layout.belt.outer + 60 || r < layout.belt.inner - 60) { a.vx *= -1; a.vy *= -1; }
  }

  // input thrust
  let ix = 0, iy = 0;
  if (keys.KeyW || keys.ArrowUp) iy -= 1;
  if (keys.KeyS || keys.ArrowDown) iy += 1;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1;
  if (keys.KeyD || keys.ArrowRight) ix += 1;
  const il = Math.hypot(ix, iy);
  thrustingNow = il > 0 && G.fuel > 0.5;
  const thrusting = thrustingNow;
  if (thrusting) {
    ix /= il; iy /= il;
    ship.vx += ix * 150 * dt; ship.vy += iy * 150 * dt;
    G.fuel = Math.max(0, G.fuel - 2.6 * dt);
    ship.angle = Math.atan2(iy, ix);
    thrustSfxT -= dt;
    if (thrustSfxT <= 0) { sfx.thrust(); thrustSfxT = 0.14; }
    // engine particles
    for (let i = 0; i < 2; i++) {
      const ba = ship.angle + Math.PI + (Math.random() - 0.5) * 0.5;
      particles.push({
        x: ship.x + Math.cos(ba) * 10, y: ship.y + Math.sin(ba) * 10,
        vx: Math.cos(ba) * 90 + ship.vx * 0.3, vy: Math.sin(ba) * 90 + ship.vy * 0.3,
        life: 0.4 + Math.random() * 0.3, max: 0.7, size: 1.5 + Math.random() * 2,
        color: Math.random() < 0.5 ? '#7fd4ff' : '#ffb35c',
      });
    }
  }
  if (!lowFuelWarned && G.fuel < 15) { lowFuelWarned = true; addLog('<b style="color:#ff8d7d">LOW FUEL</b> — find an ice world or depot'); }
  if (G.fuel > 20) lowFuelWarned = false;

  // drag + integrate
  const drag = Math.exp(-1.6 * dt);
  ship.vx *= drag; ship.vy *= drag;
  const sp = Math.hypot(ship.vx, ship.vy);
  if (sp > 300) { ship.vx *= 300 / sp; ship.vy *= 300 / sp; }
  ship.x += ship.vx * dt; ship.y += ship.vy * dt;

  // star gravity-lite: soft push away inside 120
  const rs = Math.hypot(ship.x, ship.y);
  if (rs < 140 && rs > 1) {
    const f = (140 - rs) * 60 * dt / rs;
    ship.vx += ship.x * f * 0.02; ship.vy += ship.y * f * 0.02;
  }

  // collisions: star
  if (rs < 62 && invuln <= 0) { damage(18, 'the star'); }
  // collisions: asteroids
  if (invuln <= 0) {
    for (const a of layout.asteroids) {
      const dx = ship.x - a.x, dy = ship.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d < a.r + 8) {
        damage(6 + Math.random() * 8, 'an asteroid');
        const nx = dx / (d || 1), ny = dy / (d || 1);
        ship.vx += nx * 160; ship.vy += ny * 160;
        break;
      }
    }
  }
  invuln = Math.max(0, invuln - dt);

  // docking scan
  dockTarget = null;
  let best = 1e9;
  for (const p of layout.planets) {
    const pp = planetPos(p);
    const d = Math.hypot(ship.x - pp.x, ship.y - pp.y);
    if (d < p.radius + 40 && d < best && Math.hypot(ship.vx, ship.vy) < 60) {
      best = d; dockTarget = { p, pp };
    }
  }
  const promptEl = $('prompt');
  if (dockTarget) {
    const p = dockTarget.p;
    if (p.surveyed) {
      promptEl.textContent = `${p.name} — surveyed`; promptEl.classList.remove('hidden');
    } else {
      promptEl.textContent = dockKeyHeld
        ? `SURVEYING ${p.name.toUpperCase()}… ${Math.round(dockProg * 100)}%`
        : `HOLD E — SURVEY ${p.name.toUpperCase()}`;
      promptEl.classList.remove('hidden');
      if (dockKeyHeld) {
        dockProg += dt / 1.5;
        // survey beam particles
        if (Math.random() < 0.5) particles.push({
          x: ship.x + (Math.random() - 0.5) * 8, y: ship.y - 8,
          vx: (Math.random() - 0.5) * 20, vy: -60 - Math.random() * 40,
          life: 0.5, max: 0.5, size: 1.5, color: '#8fd0ff',
        });
        if (dockProg >= 1) { dockProg = 0; dockKeyHeld = false; surveyPlanet(p); }
      }
    }
  } else if (!jumpingNow()) {
    promptEl.classList.add('hidden');
    dockProg = 0;
  }

  // camera follow
  cam.x += (ship.x - cam.x) * Math.min(1, dt * 4);
  cam.y += (ship.y - cam.y) * Math.min(1, dt * 4);
  shake = Math.max(0, shake - dt * 2.2);

  updateParticles(dt);
  updateHUD();
}

function jumpingNow() { return G.state === 'galaxy' && G.jump; }

function damage(n, what) {
  G.hull = Math.max(0, G.hull - n);
  shake = Math.min(1, shake + 0.5);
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
  G.salvage += salv; G.data += dat;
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
  // system completion
  const layout = curLayout();
  if (!sys.cataloged && layout.planets.every(q => q.surveyed)) {
    sys.cataloged = true;
    G.data += 30;
    addLog(`<b style="color:#8fd0ff">SYSTEM CATALOGUED</b> — ${sys.name} fully surveyed, +30 data`);
    showBanner(`SYSTEM CATALOGUED — ${sys.name}`);
  }
  // win check
  if (G.sitesDone >= G.galaxy.totalSites) endGame(true);
}

// ---------- galaxy update ----------
function updateGalaxy(dt) {
  if (G.jump) {
    const j = G.jump;
    j.t += dt / j.dur;
    const k = Math.min(1, j.t);
    const a = G.galaxy.systems[j.from], b = G.galaxy.systems[j.to];
    // ease with warp stretch
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    G.shipGalaxy.x = a.x + (b.x - a.x) * e;
    G.shipGalaxy.y = a.y + (b.y - a.y) * e;
    if (Math.random() < 0.7) {
      const [sx, sy] = g2s(G.shipGalaxy.x, G.shipGalaxy.y);
      particles.push({
        x: sx + (Math.random() - 0.5) * 30, y: sy + (Math.random() - 0.5) * 30,
        vx: (Math.random() - 0.5) * 60, vy: (Math.random() - 0.5) * 60,
        life: 0.3, max: 0.3, size: 1 + Math.random() * 2, color: '#9fd8ff',
      });
    }
    if (k >= 1) {
      G.jump = null;
      enterSystem(j.to);
    }
  } else {
    const s = G.galaxy.systems[G.curSys];
    G.shipGalaxy.x = s.x; G.shipGalaxy.y = s.y;
  }
  updateParticles(dt);
  updateHUD();
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
}

// ---------- HUD ----------
let lastHUD = '';
function updateHUD() {
  const fuel = Math.round(G.fuel), salv = G.salvage, dat = G.data, hull = Math.round(G.hull);
  const sig = `${G.state}|${fuel}|${salv}|${dat}|${hull}`;
  if (sig === lastHUD) return;
  lastHUD = sig;
  $('r-fuel').textContent = fuel; $('r-fuel').classList.toggle('low', fuel < 20);
  $('r-salvage').textContent = salv;
  $('r-data').textContent = dat;
  $('r-hull').textContent = hull; $('r-hull').classList.toggle('low', hull < 30);
  const done = G.galaxy ? G.sitesDone : 0;
  $('objective').innerHTML = G.state === 'system' && G.galaxy
    ? `Survey sites cataloged: <b style="color:#ffd479">${done} / ${G.galaxy.totalSites}</b><br>` +
      `System: <b>${G.galaxy.systems[G.curSys].name}</b><br>` +
      `Visits: ${G.jumps} &middot; Surveys: ${G.surveys} &middot; T+${logTime(G.t)}`
    : '';
  $('help').textContent = G.state === 'galaxy'
    ? 'CLICK A LINKED SYSTEM TO PLOT A JUMP · L SHIP LOG'
    : 'WASD THRUST · HOLD E TO SURVEY · L SHIP LOG · ESC STAR MAP';
}

// ---------- end ----------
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

function reset() {
  G.galaxy = genGalaxy();
  G.sysCache.clear();
  G.curSys = 0; G.jump = null;
  G.fuel = 100; G.salvage = 0; G.data = 0; G.hull = 100;
  G.sitesDone = 0; G.surveys = 0; G.jumps = 0; G.t = 0;
  G.log = []; G.state = 'galaxy';
  G.shipGalaxy.x = G.galaxy.systems[0].x; G.shipGalaxy.y = G.galaxy.systems[0].y;
  particles = [];
  $('log').innerHTML = '';
  $('end').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('title').classList.add('hidden');
  addLog(`<b>Vesper Gate</b> — survey initiative authorized. ${G.galaxy.totalSites} marked sites across ${N_SYSTEMS - 1} systems.`);
}

// ---------- input ----------
const mouse = { x: 0, y: 0 };
window.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });

canvas.addEventListener('click', e => {
  if (G.state !== 'galaxy' || G.jump) return;
  const [gx, gy] = s2g(e.clientX, e.clientY);
  const cur = G.galaxy.systems[G.curSys];
  let hit = null;
  for (const s of G.galaxy.systems) {
    if (!cur.lane.includes(s.id)) continue;
    if (Math.hypot(gx - s.x, gy - s.y) < 46) { hit = s; break; }
  }
  if (hit) { sfx.click(); startJump(hit.id); }
  else {
    // click anywhere near current system does nothing; clicking a lane midpoint could jump too — keep systems only
    let near = null, nd = 1e9;
    for (const s of G.galaxy.systems) {
      if (!cur.lane.includes(s.id)) continue;
      const d = Math.hypot(gx - s.x, gy - s.y);
      if (d < nd) { nd = d; near = s; }
    }
    if (near && nd < 90) startJump(near.id);
  }
});
$('start').addEventListener('click', () => { sfx.click(); reset(); });
$('again').addEventListener('click', () => { sfx.click(); reset(); });

// ---------- rendering ----------
const starLayers = (() => {
  const rng = mulberry32(12345);
  const mk = n => Array.from({ length: n }, () => ({
    x: Math.random() * 4000 - 2000, y: Math.random() * 4000 - 2000,
    r: range(rng, 0.4, 1.6), a: range(rng, 0.2, 0.9),
  }));
  return [mk(220), mk(120)];
})();

function drawStars(par1, par2) {
  ctx.fillStyle = '#04060d'; ctx.fillRect(0, 0, W, H);
  for (let l = 0; l < 2; l++) {
    const p = l === 0 ? par1 : par2;
    const f = l === 0 ? 0.15 : 0.4;
    for (const s of p) {
      let sx = (s.x - cam.x * f * 0.1) % (W + 200);
      let sy = (s.y - cam.y * f * 0.1) % (H + 200);
      if (sx < -100) sx += W + 200; if (sy < -100) sy += H + 200;
      ctx.globalAlpha = s.a * (l ? 0.8 : 0.5);
      ctx.fillStyle = l ? '#9db8dd' : '#5d7597';
      ctx.fillRect(sx, sy, s.r, s.r);
    }
  }
  ctx.globalAlpha = 1;
}

const SYS_HUES = ['#7fd4ff', '#ff9ecb', '#ffd479', '#9dffb0', '#c9a2ff', '#ffb38a', '#8afff0', '#f0f27f'];

function drawGalaxy() {
  ctx.fillStyle = '#04060d'; ctx.fillRect(0, 0, W, H);
  // background starfield (screen space, subtle parallax on ship)
  for (let l = 0; l < 2; l++) {
    const p = l === 0 ? starLayers[0] : starLayers[1];
    const f = 0.05 + l * 0.08;
    const px = (G.shipGalaxy.x || 0) * f, py = (G.shipGalaxy.y || 0) * f;
    for (const st of p) {
      let sx = (st.x - px) % (W + 100), sy = (st.y - py) % (H + 100);
      if (sx < -50) sx += W + 100; if (sy < -50) sy += H + 100;
      ctx.globalAlpha = st.a * (l ? 0.9 : 0.5);
      ctx.fillStyle = l ? '#9db8dd' : '#5d7597';
      ctx.fillRect(sx, sy, st.r, st.r);
    }
  }
  ctx.globalAlpha = 1;
  // nebula blobs
  const neb = [[0.2, 0.3, 500, 'rgba(60,40,140,0.10)'], [0.8, 0.7, 620, 'rgba(20,80,140,0.10)'], [0.55, 0.15, 420, 'rgba(140,40,90,0.07)']];
  for (const [nx, ny, nr, c] of neb) {
    const [x, y] = g2s(nx * GALAXY_W, ny * GALAXY_H);
    const g = ctx.createRadialGradient(x, y, 0, x, y, nr);
    g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(x - nr, y - nr, nr * 2, nr * 2);
  }
  // lanes — reachable jumps glow and flow, the rest stay faint
  const sys = G.galaxy.systems;
  for (const s of sys) {
    for (const j of s.lane) {
      if (j <= s.id) continue;
      const t = sys[j];
      const [x1, y1] = g2s(s.x, s.y), [x2, y2] = g2s(t.x, t.y);
      const reachable = s.id === G.curSys || t.id === G.curSys;
      if (reachable) {
        ctx.strokeStyle = 'rgba(140,200,255,0.10)'; ctx.lineWidth = 5;
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.strokeStyle = 'rgba(150,215,255,0.6)'; ctx.lineWidth = 1.6;
        ctx.setLineDash([9, 13]); ctx.lineDashOffset = -(G.t * 36 % 22);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(90,130,200,0.14)'; ctx.lineWidth = 1;
        ctx.setLineDash([3, 7]); ctx.lineDashOffset = 0;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
    }
  }
  ctx.setLineDash([]); ctx.lineWidth = 1;
  // systems
  for (const s of sys) {
    const [x, y] = g2s(s.x, s.y);
    const isCur = s.id === G.curSys;
    const hue = s.id === 0 ? '#ffd479' : SYS_HUES[s.id % SYS_HUES.length];
    const glowR = isCur ? 40 : 32;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, glowR);
    glow.addColorStop(0, hue + (isCur ? 'ee' : 'bb')); glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.fillRect(x - glowR, y - glowR, glowR * 2, glowR * 2);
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
    ctx.font = '11px "Segoe UI",sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(s.name, x, y - 16);
    const sitesLeft = s.sites - (s.sitesDone || 0);
    ctx.font = '9px "Segoe UI",sans-serif';
    ctx.fillStyle = 'rgba(140,170,220,0.6)';
    ctx.fillText(`${s.star}-type${sitesLeft > 0 ? '  ◈' + sitesLeft : ''}`, x, y + 20);
    if (s.visited && !isCur) {
      ctx.fillStyle = 'rgba(140,220,160,0.8)';
      ctx.fillText('✓', x + 11, y + 4);
    }
  }
  // ship marker
  if (G.shipGalaxy.x != null) {
    const [x, y] = g2s(G.shipGalaxy.x, G.shipGalaxy.y);
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#8fd0ff';
    ctx.shadowColor = '#8fd0ff'; ctx.shadowBlur = 12;
    ctx.fillRect(-5, -5, 10, 10);
    ctx.restore();
    if (G.jump) {
      const t = G.galaxy.systems[G.jump.to];
      const [tx, ty] = g2s(t.x, t.y);
      ctx.strokeStyle = 'rgba(140,220,255,0.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(tx, ty, 14 + Math.sin(G.t * 6) * 4, 0, 7); ctx.stroke();
    }
  }
  // warp particles (screen space in galaxy view)
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // hint
  ctx.fillStyle = 'rgba(120,150,200,0.75)'; ctx.font = '13px "Segoe UI",sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(G.jump ? 'JUMP IN PROGRESS…' : 'CLICK A LINKED SYSTEM TO PLOT A JUMP · ESC IN A SYSTEM RETURNS HERE', W / 2, H - 16);
  // hover cursor: pointer over a reachable system
  if (!G.jump) {
    const [gx, gy] = s2g(mouse.x, mouse.y);
    const cur = G.galaxy.systems[G.curSys];
    let hover = false;
    for (const s of G.galaxy.systems) {
      if (!cur.lane.includes(s.id)) continue;
      if (Math.hypot(gx - s.x, gy - s.y) < 46) { hover = true; break; }
    }
    canvas.style.cursor = hover ? 'pointer' : 'default';
  } else canvas.style.cursor = 'default';
}

function drawSystem() {
  const layout = curLayout();
  const zoom = Math.min(W / 1650, H / 1000);
  const sx = (wx) => (wx - cam.x) * zoom + W / 2;
  const sy = (wy) => (wy - cam.y) * zoom + H / 2;

  drawStars(starLayers[0], starLayers[1]);
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake * 14, (Math.random() - 0.5) * shake * 14);

  // star
  const starX = sx(0), starY = sy(0);
  const sg = ctx.createRadialGradient(starX, starY, 0, starX, starY, 130 * zoom);
  sg.addColorStop(0, layout.starCore); sg.addColorStop(0.35, layout.starEdge + '88'); sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(starX, starY, 130 * zoom, 0, 7); ctx.fill();
  ctx.fillStyle = layout.starCore;
  ctx.beginPath(); ctx.arc(starX, starY, 34 * zoom, 0, 7); ctx.fill();

  // orbit paths + planets
  for (const p of layout.planets) {
    const pp = planetPos(p);
    ctx.strokeStyle = 'rgba(110,160,255,0.12)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(starX, starY, p.orbit * zoom, 0, 7); ctx.stroke();
    const px = sx(pp.x), py = sy(pp.y);
    drawPlanet(px, py, p, zoom);
  }

  // asteroid belt
  ctx.fillStyle = 'rgba(140,120,100,0.05)';
  ctx.beginPath(); ctx.arc(starX, starY, layout.belt.inner * zoom, 0, 7); ctx.arc(starX, starY, layout.belt.outer * zoom, 0, 7, true); ctx.fill('evenodd');
  for (const a of layout.asteroids) {
    const ax = sx(a.x), ay = sy(a.y);
    if (ax < -20 || ax > W + 20 || ay < -20 || ay > H + 20) continue;
    ctx.save(); ctx.translate(ax, ay); ctx.rotate(a.rot);
    ctx.fillStyle = ['#8a7f70', '#6f6659', '#9a8d7a'][a.shade];
    ctx.beginPath();
    ctx.moveTo(-a.r * zoom, -a.r * 0.6 * zoom);
    ctx.lineTo(a.r * 0.8 * zoom, -a.r * 0.3 * zoom);
    ctx.lineTo(a.r * zoom, a.r * 0.5 * zoom);
    ctx.lineTo(-a.r * 0.6 * zoom, a.r * 0.8 * zoom);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // particles
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), p.size * zoom, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // ship
  const shipX = sx(ship.x), shipY = sy(ship.y);

  // engine glow at the ship's exhaust when thrusting
  if (thrustingNow) {
    const ex = shipX - Math.cos(ship.angle) * 15 * zoom;
    const ey = shipY - Math.sin(ship.angle) * 15 * zoom;
    const eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, 24 * zoom);
    eg.addColorStop(0, 'rgba(255,190,100,0.5)');
    eg.addColorStop(0.5, 'rgba(120,190,255,0.18)');
    eg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = eg;
    ctx.beginPath(); ctx.arc(ex, ey, 24 * zoom, 0, 7); ctx.fill();
  }

  if (invuln <= 0 || Math.floor(G.t * 12) % 2 === 0) {
    ctx.save(); ctx.translate(shipX, shipY); ctx.rotate(ship.angle);
    ctx.fillStyle = '#dff0ff';
    ctx.shadowColor = '#8fd0ff'; ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(14 * zoom, 0); ctx.lineTo(-10 * zoom, 8 * zoom); ctx.lineTo(-6 * zoom, 0); ctx.lineTo(-10 * zoom, -8 * zoom);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // survey beam
  if (dockTarget && dockKeyHeld) {
    const { pp } = dockTarget;
    const px = sx(pp.x), py = sy(pp.y);
    ctx.strokeStyle = 'rgba(140,220,255,0.85)'; ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]); ctx.lineDashOffset = -G.t * 40;
    ctx.beginPath(); ctx.moveTo(shipX, shipY); ctx.lineTo(px, py); ctx.stroke();
    ctx.setLineDash([]);
    // progress ring
    ctx.strokeStyle = '#8fd0ff'; ctx.lineWidth = 5;
    ctx.shadowColor = '#8fd0ff'; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(px, py, (dockTarget.p.radius + 18) * zoom, -Math.PI / 2, -Math.PI / 2 + dockProg * Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // labels
  ctx.textAlign = 'center';
  for (const p of layout.planets) {
    const pp = planetPos(p);
    const px = sx(pp.x), py = sy(pp.y);
    const dShip = Math.hypot(ship.x - pp.x, ship.y - pp.y);
    if (dShip < 320 || p.site || p.surveyed) {
      const ly = py - p.radius * zoom - 10;
      // keep the label clear of the ship's screen position
      if (Math.hypot(px - shipX, ly - shipY) < 52) continue;
      if (px < -60 || px > W + 60 || ly < -20 || ly > H + 20) continue;
      ctx.font = '11px "Segoe UI",sans-serif';
      ctx.fillStyle = p.surveyed ? 'rgba(140,220,160,0.75)' : 'rgba(200,225,255,0.85)';
      ctx.fillText(p.name + (p.site && !p.surveyed ? ' ◈' : p.surveyed ? ' ✓' : ''), px, ly);
    }
  }
  ctx.restore();

  // minimap (screen space — outside the shaken transform)
  drawMinimap(ctx, G, layout, planetPos, null);

  // system header
  const sys = G.galaxy.systems[G.curSys];
  ctx.fillStyle = 'rgba(160,200,255,0.8)'; ctx.font = '13px "Segoe UI",sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(`${sys.name} — ${sys.star}-type star`, 16, H - 34);
  ctx.textAlign = 'right';
  ctx.fillText('ESC — STAR MAP', W - 16, H - 34);
}

function drawPlanet(px, py, p, zoom) {
  const r = p.radius * zoom;
  // orbit line glow for sites
  if (p.site && !p.surveyed) {
    const pulse = 0.5 + Math.sin(G.t * 4) * 0.3;
    ctx.strokeStyle = `rgba(255,212,121,${pulse})`; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(px, py, r + 7, 0, 7); ctx.stroke();
  }
  const g = ctx.createRadialGradient(px - r * 0.4, py - r * 0.4, r * 0.1, px, py, r);
  const base = p.def.color;
  g.addColorStop(0, lighten(base, 0.35));
  g.addColorStop(0.6, base);
  g.addColorStop(1, darken(base, 0.55));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill();
  // bands for gas giant
  if (p.type === 'gas') {
    ctx.save(); ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.clip();
    ctx.globalAlpha = 0.25;
    for (let i = -2; i <= 2; i++) {
      ctx.fillStyle = i % 2 ? '#ffffff' : p.def.glow;
      ctx.fillRect(px - r, py + i * r * 0.32 - r * 0.08, r * 2, r * 0.14);
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }
  // ring for some gas giants
  if (p.type === 'gas' && p.idx % 2 === 0) {
    ctx.strokeStyle = 'rgba(240,220,200,0.5)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(px, py, r * 1.7, r * 0.5, -0.4, 0, 7); ctx.stroke();
  }
  // site diamond
  if (p.site && !p.surveyed) {
    ctx.fillStyle = '#ffd479';
    ctx.save(); ctx.translate(px, py - r - 16); ctx.rotate(Math.PI / 4);
    ctx.fillRect(-4, -4, 8, 8); ctx.restore();
  }
  if (p.surveyed) {
    ctx.fillStyle = 'rgba(140,220,160,0.9)'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('✓', px + r * 0.7, py - r * 0.7);
  }
}

function hex2rgb(h) {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}
function lighten(hex, k) {
  const [r, g, b] = hex2rgb(hex);
  const f = v => Math.min(255, Math.round(v + (255 - v) * k));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
function darken(hex, k) {
  const [r, g, b] = hex2rgb(hex);
  const f = v => Math.max(0, Math.round(v * (1 - k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (G.state !== 'title' && G.state !== 'end') G.t += dt;
  if (G.state === 'galaxy') updateGalaxy(dt);
  else if (G.state === 'system') updateSystem(dt);
  if (G.state === 'galaxy') drawGalaxy();
  else if (G.state === 'system') drawSystem();
  else if (G.state === 'title' || G.state === 'end') { /* DOM screens cover canvas */ }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Debug/test hook (harmless in production: read-only-ish handles for automated playtests).
window.__sf = { G, ship, cam, enterSystem, startJump, toGalaxy, surveyPlanet, planetPos, curLayout, genSystem,
  step: (dt) => { if (G.state === 'system') updateSystem(dt); else if (G.state === 'galaxy') updateGalaxy(dt); G.t += dt; },
  render: () => { if (G.state === 'galaxy') drawGalaxy(); else if (G.state === 'system') drawSystem(); },
  keys };
