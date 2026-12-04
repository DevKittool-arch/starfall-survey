// World generation: the Lyra Reach galaxy and per-system orbital layouts.
import { mulberry32, range, irange, pick, systemName, planetName, PLANET_TYPES, SITE_FLAVOR, FLAVOR } from './rng.js';

export const GALAXY_W = 1700;
export const GALAXY_H = 1050;
export const N_SYSTEMS = 12;

// Per-system archetypes: influence planet/site counts and flavor text.
export const SYSTEM_TYPES = {
  rich:      { label: 'Resource-rich', planetsBias: +1, siteChance: 0.55,
               blurb: 'surveyors charted heavy xenocrystal seams and unclaimed salvage here' },
  hazard:    { label: 'Hazard',       planetsBias: 0,  siteChance: 0.45,
               blurb: 'radiation bands and storm cells make docking runs a gamble' },
  quiet:     { label: 'Quiet',        planetsBias: -1, siteChance: 0.35,
               blurb: 'few bodies, little traffic — ideal for quiet listening' },
  resource:  { label: 'Resource',     planetsBias: 0,  siteChance: 0.5,
               blurb: 'asteroid belts and ice depots ring the outer orbits' },
};

const STAR_CLASS = {
  G: 'a yellow G-type primary, steady and sunlike',
  K: 'an orange K-dwarf, dim but long-lived',
  F: 'a pale F-type star, hot and brilliant',
  M: 'a red M-dwarf, faint and storm-prone',
  A: 'a blue-white A-type giant, searing and short-lived',
};

export function genGalaxy(seed = (Math.random() * 1e9) | 0) {
  const rng = mulberry32(seed);
  const systems = [];
  for (let i = 0; i < N_SYSTEMS; i++) {
    const star = pick(rng, ['G', 'K', 'F', 'M', 'A']);
    const type = i === 0 ? 'rich' : pick(rng, ['rich', 'hazard', 'quiet', 'resource']);
    let planets = irange(rng, 1, 3) + SYSTEM_TYPES[type].planetsBias;
    planets = Math.max(1, Math.min(4, planets));
    systems.push({
      id: i,
      name: systemName(rng, i),
      x: range(rng, 120, GALAXY_W - 120),
      y: range(rng, 120, GALAXY_H - 120),
      star,
      type,
      planets,
      sites: 0,
      visited: false,
      cataloged: false,
      surveyedIdx: new Set(),
      lane: [],
      description: `${STAR_CLASS[star]} in a ${SYSTEM_TYPES[type].label.toLowerCase()} system — ${SYSTEM_TYPES[type].blurb}`,
    });
  }
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const s of systems) {
    const near = systems.filter(o => o !== s).sort((a, b) => dist(s, a) - dist(s, b));
    for (const n of near.slice(0, 2)) {
      if (!s.lane.includes(n.id)) s.lane.push(n.id);
      if (!n.lane.includes(s.id)) n.lane.push(s.id);
    }
  }
  const seen = new Set([0]); const q = [0];
  while (q.length) { const c = systems[q.pop()]; for (const j of c.lane) if (!seen.has(j)) { seen.add(j); q.push(j); } }
  for (const s of systems) {
    if (!seen.has(s.id)) {
      const host = systems.find(o => seen.has(o.id));
      s.lane.push(host.id); host.lane.push(s.id); seen.add(s.id);
    }
  }
  let totalSites = 0;
  for (const s of systems) {
    if (s.id === 0) { s.sites = 0; continue; }
    s.sites = Math.min(rng() < SYSTEM_TYPES[s.type].siteChance ? 2 : 1, s.planets);
    totalSites += s.sites;
  }
  return { systems, totalSites, seed };
}

export function genSystem(sys, galaxySeed) {
  const rng = mulberry32(0x9e3779b9 ^ (sys.id * 7919) ^ (galaxySeed & 0xffff));
  const starPalettes = {
    G: ['#ffd9a0', '#ffb35c'], K: ['#ffc890', '#e8a04c'],
    F: ['#fff2c8', '#ffe08a'], M: ['#ff9a7a', '#e06050'], A: ['#cfe0ff', '#8fb0ff'],
  };
  const [starCore, starEdge] = starPalettes[sys.star] || starPalettes.G;
  const planets = [];
  let sitesLeft = sys.sites;
  const n = sys.planets + irange(rng, 0, 1);
  const typeOrder = ['terran', 'ice', 'desert', 'volcanic', 'crystal', 'gas', 'barren'];
  for (let i = typeOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1)); [typeOrder[i], typeOrder[j]] = [typeOrder[j], typeOrder[i]];
  }
  const orbitR = [200, 320, 460, 610, 780];
  for (let i = 0; i < n; i++) {
    const t = typeOrder[i % typeOrder.length];
    const hasSite = sitesLeft > 0 && rng() < 0.8;
    if (hasSite) sitesLeft--;
    planets.push({
      idx: i,
      name: planetName(rng, sys.name, i),
      type: t,
      def: PLANET_TYPES[t],
      orbit: orbitR[Math.min(i, orbitR.length - 1)] + range(rng, -25, 25),
      angle: range(rng, 0, Math.PI * 2),
      speed: range(rng, 0.12, 0.3) * (i % 2 ? 1 : -1) / (1 + i * 0.35),
      radius: irange(rng, 14, 26),
      site: hasSite,
      surveyed: sys.surveyedIdx.has(i),
      depot: t === 'ice' && rng() < 0.5,
      flavor: pick(rng, FLAVOR[t] || FLAVOR.barren),
      siteDesc: hasSite ? pick(rng, SITE_FLAVOR) : null,
      // data-only: moon count; gas giants carry the most, rocky worlds a few
      moons: t === 'gas' ? irange(rng, 0, 3)
           : rng() < 0.35 ? irange(rng, 0, 2)
           : 0,
    });
  }
  // guarantee every marked site is placed (rng()<0.8 can skip otherwise -> unwinnable)
  const want = Math.min(sys.sites, planets.length);
  let placed = planets.filter(p => p.site).length;
  const candidates = planets.filter(p => !p.site);
  while (placed < want && candidates.length) {
    const c = candidates.splice(Math.floor(rng() * candidates.length), 1)[0];
    c.site = true; c.siteDesc = pick(rng, SITE_FLAVOR); placed++;
  }
  const beltInner = planets.length > 2 ? 340 : 250;
  const beltOuter = planets.length > 2 ? 430 : 380;
  // ~1 in 4 systems carries a second, wider debris ring (data only for now)
  const hasRing2 = planets.length > 2 && rng() < 0.3;
  const belt2 = hasRing2
    ? { inner: beltOuter + irange(rng, 60, 90), outer: beltOuter + irange(rng, 140, 190) }
    : null;
  const storm = rng() < 0.15; // data-only flag: charged-particle storm zone
  const asteroids = [];
  const nAst = irange(rng, 34, 52);
  for (let i = 0; i < nAst; i++) {
    const a = range(rng, 0, Math.PI * 2);
    const r = range(rng, beltInner, beltOuter);
    asteroids.push({
      x: Math.cos(a) * r, y: Math.sin(a) * r,
      vx: -Math.sin(a) * range(rng, 8, 22), vy: Math.cos(a) * range(rng, 8, 22),
      r: range(rng, 3, 9), rot: range(rng, 0, 6.28), vr: range(rng, -0.8, 0.8),
      shade: irange(rng, 0, 2),
    });
  }
  return { starCore, starEdge, planets, asteroids, belt: { inner: beltInner, outer: beltOuter }, belt2, storm };
}
