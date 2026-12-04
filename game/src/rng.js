// Seeded RNG + naming/flavor helpers for STARFALL SURVEY.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
export const range = (rng, lo, hi) => lo + rng() * (hi - lo);
export const irange = (rng, lo, hi) => Math.floor(range(rng, lo, hi + 1));

const SYL_A = ['vel', 'ka', 'tor', 'bel', 'na', 'qui', 'dra', 'fen', 'lor', 'mar', 'sen', 'tyr', 'ul', 'vor', 'zeph', 'cor', 'my', 'tha', 'rhi', 'sol'];
const SYL_B = ['aris', 'eth', 'un', 'oa', 'yx', 'eph', 'ion', 'ara', 'us', 'ek', 'or', 'ix', 'ane', 'os', 'ys'];
const SYL_C = ['gate', 'reach', 'hollow', 'spire', 'fall', 'mark', 'ward', 'deep', 'veil', 'rest', 'hold', 'point', 'drift', 'watch'];

export function systemName(rng, i) {
  if (i === 0) return 'Vesper Gate';
  return pick(rng, SYL_A) + pick(rng, SYL_B) + ' ' + pick(rng, SYL_C);
}

// Larger, three-syllable pool for alternate system naming (star-name flavor).
export const STAR_NAME_A = ['Aurel', 'Bren', 'Cass', 'Dorn', 'Elu', 'Fen', 'Gor', 'Hale', 'Ily', 'Jor', 'Keth', 'Luma', 'Mor', 'Nyx', 'Ost', 'Phae', 'Quor', 'Ryn', 'Sel', 'Tav', 'Ulm', 'Vey', 'Wren', 'Xan', 'Yll', 'Zev'];
export const STAR_NAME_B = ['ion', 'ara', 'us', 'eth', 'or', 'ane', 'ek', 'yx', 'os', 'un', 'ix', 'eph'];
export const STAR_NAME_C = ['Reach', 'March', 'Deep', 'Crossing', 'Drift', 'Hollow', 'Hold', 'Veil', 'Watch', 'Rest', 'Point', 'Gate', 'Fell', 'Mere'];

export function systemNameAlt(rng, i) {
  if (i === 0) return 'Vesper Gate';
  return pick(rng, STAR_NAME_A) + pick(rng, STAR_NAME_B) + ' ' + pick(rng, STAR_NAME_C);
}

export function planetName(rng, sysName, idx) {
  const greek = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta'];
  return `${greek[idx % greek.length]} ${sysName.split(' ')[0]}`;
}

export const PLANET_TYPES = {
  terran:  { label: 'Terran',   color: '#6fb7ff', glow: '#3a7bd5', salvage: [4, 9],   data: [3, 7] },
  desert:  { label: 'Desert',   color: '#e8c07a', glow: '#b08030', salvage: [6, 12],  data: [2, 5] },
  ice:     { label: 'Ice',      color: '#a8e6ff', glow: '#5ab8e8', salvage: [3, 7],   data: [4, 8], fuel: 30 },
  volcanic:{ label: 'Volcanic', color: '#ff8a5c', glow: '#d84a20', salvage: [8, 15],  data: [2, 4] },
  crystal: { label: 'Crystal',  color: '#d79bff', glow: '#9a4de0', salvage: [5, 10],  data: [8, 14] },
  gas:     { label: 'Gas Giant',color: '#f0b8d8', glow: '#c06090', salvage: [2, 5],   data: [1, 3] },
  barren:  { label: 'Barren',   color: '#9a8f80', glow: '#6a5f52', salvage: [4, 8],   data: [2, 4] },
};

export const FLAVOR = {
  terran:  ['verdant continents under thin cloud', 'shallow warm seas and sparse archipelagos', 'a single supercontinent ringed by reefs', 'monsoon forests crowding equatorial coasts', 'temperate highlands threaded by slow rivers'],
  desert:  ['endless ergs of rust-red sand', 'dry riverbeds cut through mesas', 'dune seas hiding buried machinery', 'salt flats mirroring a pale sun', 'canyon country stripped to red stone'],
  ice:     ['fractured pack-ice over dark oceans', 'cryovolcanic plumes on the night side', 'ancient glaciers with blue crevasses', 'a frozen methane haze over the poles', 'pressure ridges of blue-white ice'],
  volcanic:['basalt plains under constant eruption', 'obsidian fields venting heat', 'a cracked crust glowing at the poles', 'lava rivers feeding a sulfur sky', 'ash deserts beneath a red twilight'],
  crystal: ['geode caves of resonant lattice', 'shard forests that hum in solar wind', 'a buried lattice of piezoelectric rock', 'violet dunes glittering with microcrystals', 'a cathedral of grown quartz spires'],
  gas:     ['banded storms wider than continents', 'a thin ring of shepherd moons', 'auroras rippling over the poles', 'a roiling Great Red analog churning for centuries', 'metallic hydrogen depths below cloud decks'],
  barren:  ['a cratered regolith of nickel dust', 'ancient impact basins, silent for eons', 'metal-rich scree over a dead core', 'a plain of fused glass from an old bombardment', 'scoured highlands of iron-rich dust'],
};

export const SITE_FLAVOR = [
  'derelict survey probe, still broadcasting',
  'xenocrystal outcrop, rich in piezoelectric lattice',
  'precursor relay mast, partially collapsed',
  'wreck of an old colony hauler',
  'anomalous mass reading beneath the regolith',
  'abandoned mining operation, tools intact',
  'signal echo matching no known catalog',
  'a frozen ark pod drifting off-station',
  'ancient navigation buoy, still cycling power',
  'xenofossil strata exposed by recent erosion',
  'a graveyard of automated drones in neat rows',
  'thermal vent field venting exotic chemistry',
  'a sealed precursor cache, seals intact',
  'melting permafrost revealing buried hull plating',
];

// Descriptors for moon types and unexplained anomalies (data flavor only).
export const MOON_FLAVOR = [
  'an ice moon with geysers on its trailing face',
  'a captured asteroid now in slow orbit',
  'a cratered world of ancient lava plains',
  'a tiny moon ringed by its own dust veil',
  'a tidally locked ball of frost and rock',
];
export const ANOMALY_FLAVOR = [
  'local gravity wells that refuse to resolve',
  'a standing distortion in the background stars',
  'compass readings that spin freely nearby',
  'an empty patch of sky where noise should be',
];

export function logTime(t) {
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
