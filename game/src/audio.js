// Tiny WebAudio synth for ship SFX. No assets; everything is oscillators.

let ctx = null;
let master = null;
let muted = false;

function ac() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.16;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function setMuted(m) { muted = m; }

function tone(freq, dur, type = 'sine', slide = 0, delay = 0, vol = 1) {
  if (muted) return;
  try {
    const c = ac();
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  } catch { /* audio unavailable */ }
}

export const sfx = {
  click()   { tone(880, 0.06, 'square', -120); },
  jump()    { tone(220, 0.5, 'sawtooth', 660); tone(110, 0.6, 'sine', 330, 0.05); },
  arrive()  { tone(523, 0.12, 'sine'); tone(784, 0.2, 'sine', 0, 0.1); },
  thrust()  { tone(90 + Math.random() * 30, 0.08, 'triangle', -20); },
  dock()    { tone(440, 0.1, 'sine'); tone(660, 0.15, 'sine', 0, 0.08); },
  survey()  { tone(660, 0.3, 'sine', 440); tone(990, 0.4, 'sine', 220, 0.15); },
  hit()     { tone(160, 0.25, 'sawtooth', -90); tone(70, 0.3, 'square', -30, 0.03); },
  error()   { tone(200, 0.15, 'square', -60); },
  win()     { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'sine', 0, i * 0.14)); },
  lose()    { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.4, 'sawtooth', -20, i * 0.16)); },
};
