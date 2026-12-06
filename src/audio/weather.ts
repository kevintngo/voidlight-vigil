// The storm, heard. None of it is recorded: rain is noise of the right shapes laid over one another, and a storm is
// mostly rain.
//   the sheet    the fall itself, everywhere at once: a wide hiss with no drops in it
//   the patter   drops landing near: thousands of small bright ticks, each its own pitch, each somewhere left or right
//   the drum     drops on the knight's own plate and hood: fewer, nearer, lower
//   the body     what a great weight of falling water does to the air: a low roar that swells and sinks
//   the wind     a band of noise whose pitch and strength follow the gusts
//   thunder      a crack (if it was near) and the long roll after it, made once in a few kinds and played by how far
//                off the stroke was: far thunder has no crack, and no top
// The loops are made once, when sound first starts, and their strengths are set every frame from the weather.
import { clamp } from '../core/math';
import { Sound } from './sound';

type Fill = (L: Float32Array, R: Float32Array, sr: number, rnd: () => number) => void;

function rng(seed: number): () => number { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/** A stereo loop `sec` long that meets itself: its tail is laid back over its head. */
function loop(ctx: BaseAudioContext, sec: number, seed: number, fill: Fill): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.floor(sr * sec), lap = Math.floor(sr * 0.6), L = new Float32Array(n + lap), R = new Float32Array(n + lap);
  fill(L, R, sr, rng(seed));
  const buf = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const s = c ? R : L, d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = s[i];
    for (let i = 0; i < lap; i++) { const u = i / lap; d[i] = s[i] * Math.sqrt(u) + s[n + i] * Math.sqrt(1 - u); }
  }
  return buf;
}

/** Noise through a band: above `lo`, below `hi` (one pole each way, twice over). */
function band(lo: number, hi: number, gain: number): Fill {
  return (L, R, sr, rnd) => {
    const a = 1 - Math.exp(-6.283 * hi / sr), b = 1 - Math.exp(-6.283 * lo / sr);
    for (const d of [L, R]) {
      let l1 = 0, l2 = 0, h1 = 0, h2 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = rnd() * 2 - 1;
        l1 += (w - l1) * a; l2 += (l1 - l2) * a; h1 += (l2 - h1) * b; h2 += (h1 - h2) * b;
        d[i] = (l2 - h2) * gain;
      }
    }
  };
}

/** Drops: `rate` of them a second, each a ring at its own pitch between `f0` and `f1` that dies in `ms`, somewhere across the width. */
function drops(rate: number, f0: number, f1: number, ms: number, gain: number): Fill {
  return (L, R, sr, rnd) => {
    const n = L.length, count = Math.floor((n / sr) * rate);
    for (let k = 0; k < count; k++) {
      const at = Math.floor(rnd() * (n - 1)), f = f0 * Math.pow(f1 / f0, rnd()), len = Math.floor(sr * ms * 0.001 * (0.5 + rnd() * 1.4)), pan = rnd(), amp = gain * Math.pow(rnd(), 2.4), w = 6.283 * f / sr, ph = rnd() * 6.283;
      const gl = Math.cos(pan * 1.5708), gr = Math.sin(pan * 1.5708);
      for (let i = 0; i < len && at + i < n; i++) {
        // a ring with a breath of noise on its front: water is not a bell
        const e = Math.exp(-i / (len * 0.22)), v = (Math.sin(ph + w * i) * 0.7 + (rnd() * 2 - 1) * 0.6 * Math.exp(-i / (len * 0.06))) * e * amp;
        L[at + i] += v * gl; R[at + i] += v * gr;
      }
    }
  };
}

/** One kind of thunder, `sec` long: `crack` (0..1) is how much of the tearing start it has. */
function thunder(ctx: BaseAudioContext, sec: number, seed: number, crack: number): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.floor(sr * sec), buf = ctx.createBuffer(2, n, sr), rnd = rng(seed);
  // where the roll swells: a few humps, later ones lower
  const humps = Array.from({ length: 5 + Math.floor(rnd() * 4) }, (_, i) => ({ t: i === 0 ? 0.05 : rnd() * rnd() * sec * 0.75 + 0.1, w: 0.18 + rnd() * 0.7, a: i === 0 ? 1 : 0.35 + rnd() * 0.6 }));
  const snaps = Array.from({ length: 2 + Math.floor(rnd() * 4) }, (_, i) => ({ t: i === 0 ? 0 : rnd() * 0.45, a: i === 0 ? 1 : 0.3 + rnd() * 0.6, tau: 0.012 + rnd() * 0.04 }));
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lo = 0, lo2 = 0, sub = 0, hp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, w = rnd() * 2 - 1;
      // the roll: noise kept under a couple of hundred cycles, lower as it dies away
      const k = 1 - Math.exp(-6.283 * (70 + 190 * Math.exp(-t * 0.9)) / sr);
      lo += (w - lo) * k; lo2 += (lo - lo2) * k; sub += (w - sub) * (1 - Math.exp(-6.283 * 38 / sr));
      let env = 0;
      for (const h of humps) { const u = (t - h.t) / h.w; env += h.a * Math.exp(-u * u) * (t > h.t ? 1 : 0.6); }
      env = Math.min(1.6, env) * Math.exp(-t / (sec * 0.34)) + 0.25 * Math.exp(-t / (sec * 0.5));
      let v = (lo2 * 9 + sub * 5) * env;
      // the crack: the air torn, a few times over in the first half second
      if (crack > 0) { hp += (w - hp) * 0.35; let s = 0; for (const q of snaps) if (t >= q.t) s += q.a * Math.exp(-(t - q.t) / q.tau); v += (w - hp * 0.6) * s * crack * 0.9; }
      d[i] = v * Math.min(1, i / (sr * 0.004)) * Math.min(1, (n - i) / (sr * 0.5));
    }
  }
  // (each kind is as loud as the next at its loudest: how loud a stroke is heard is for whoever plays it to say)
  let peak = 1e-6;
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i])); }
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) d[i] *= 0.9 / peak; }
  return buf;
}

interface Layer { amp: GainNode }

export const Weather = {
  on: false,
  sheet: null as Layer | null, patter: null as Layer | null, drum: null as Layer | null, body: null as Layer | null,
  wind: null as { amp: GainNode; f: BiquadFilterNode } | null,
  claps: [] as AudioBuffer[], bus: null as GainNode | null,
  /** how loud the whole storm is (the options may turn it down) */
  level: 1,

  /** Make the loops and start them, silent. Sound must be up. */
  start(): void {
    const ctx = Sound.ctx;
    if (this.on || !ctx || !Sound.out || !Sound.dry) return;
    this.on = true;
    const bus = this.bus = ctx.createGain(); bus.gain.value = 0; bus.connect(Sound.out);
    const lay = (buf: AudioBuffer, rate = 1): Layer => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.playbackRate.value = rate;
      const amp = ctx.createGain(); amp.gain.value = 0; src.connect(amp).connect(bus); src.start(0, Math.random() * buf.duration);
      return { amp };
    };
    this.sheet = lay(loop(ctx, 5.3, 11, band(1400, 7800, 1.1)));
    this.patter = lay(loop(ctx, 6.1, 23, drops(1700, 1500, 6200, 9, 0.5)));
    this.drum = lay(loop(ctx, 4.7, 37, drops(60, 380, 1500, 26, 0.9)));
    this.body = lay(loop(ctx, 7.3, 51, band(40, 260, 5)));
    // the wind is made as it blows: one band of noise, moved about
    const wsrc = ctx.createBufferSource(); wsrc.buffer = loop(ctx, 6.7, 67, band(60, 2400, 2.2)); wsrc.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 1.1;
    const amp = ctx.createGain(); amp.gain.value = 0; wsrc.connect(f).connect(amp).connect(bus); wsrc.start();
    this.wind = { amp, f };
    this.claps = [thunder(ctx, 5.5, 101, 1), thunder(ctx, 6.5, 202, 0.7), thunder(ctx, 7.5, 303, 0)];
    bus.gain.setTargetAtTime(this.level, ctx.currentTime, 1.2);
  },

  /** Every frame: how hard it rains (0..1.4), how hard it blows (about 0.7..1.8). */
  update(rain: number, gust: number): void {
    const ctx = Sound.ctx;
    if (!this.on || !ctx) return;
    // (a thin rain is still heard: its sound does not fall away as fast as its drops do)
    const t = ctx.currentTime, r = Math.sqrt(clamp(rain, 0, 1.4)), set = (g: AudioParam, v: number): void => { g.setTargetAtTime(v, t, 0.25); };
    set(this.bus!.gain, Sound.mute ? 0 : this.level);
    set(this.sheet!.amp.gain, 0.2 * Math.pow(r, 2.2));
    set(this.patter!.amp.gain, 0.15 * r);
    set(this.drum!.amp.gain, 0.085 * r);
    set(this.body!.amp.gain, 0.11 * r * r * r + 0.03 * gust);
    set(this.wind!.amp.gain, 0.05 + 0.1 * Math.max(0, gust - 0.7));
    set(this.wind!.f.frequency, 280 + 330 * gust);
  },

  /** A stroke's thunder arrives: how near it was (0..1), and where (-1 left .. 1 right). */
  thunder(near: number, pan: number): void {
    const ctx = Sound.ctx;
    if (!this.on || !ctx || Sound.mute || ctx.state !== 'running' || !Sound.dry || !Sound.wet) return;
    const kind = near > 0.7 ? 0 : near > 0.4 ? 1 : 2, src = ctx.createBufferSource(); src.buffer = this.claps[kind]; src.playbackRate.value = 0.85 + Math.random() * 0.3;
    // far thunder has lost its top on the way
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220 + 6500 * near * near; lp.Q.value = 0.3;
    const amp = ctx.createGain(); amp.gain.value = (0.25 + 0.7 * near) * this.level;
    const p = ctx.createStereoPanner(); p.pan.value = clamp(pan * 0.6, -0.7, 0.7);
    src.connect(lp).connect(amp).connect(p); p.connect(Sound.dry);
    const send = ctx.createGain(); send.gain.value = 0.3; p.connect(send).connect(Sound.wet);
    src.start();
  },
};
