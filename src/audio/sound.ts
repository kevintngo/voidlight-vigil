// Sound. One-shots are decoded once and played through a small mixing desk: a dry bus, a send into a hall built from
// noise (the town is a ship's hull: everything rings a little), and a limiter over the lot. A sound made somewhere in
// the world is placed by where it falls on the screen (left/right) and thinned by how far off it is.
//
// Nothing here knows what a sword is: the game calls play() and at() with the names of files in assets/sfx.
import { CAM } from '../engine/view';
import { clamp } from '../core/math';

const BASE = import.meta.env.BASE_URL + 'assets/sfx/';
// The desk: for each family, how loud it is and how much of it goes to the hall; then (where it matters) the least
// time between two of it, in seconds; how far (dB) it pushes everything else down for a moment as it lands; and how
// far its pitch may wander each time (so a thing heard often is never twice the same).
// The levels were set by ear, twice over (docs/sound-review.md): what sounds many times a minute sits low and is
// rationed; what lands together (finisher, plate, explosion) leaves room for the others; the hero's own sounds are
// never the weakest; and a handful of great blows stand over everything, the rest ducking under them.
const DESK: Record<string, [gain: number, wet: number, gap?: number, duck?: number, vary?: number]> = {
  swing: [0.52, 0.12], mech_hit: [0.55, 0.14, 0.09], mech_hit_heavy: [0.64, 0.2, 0.09, 0, 0.05], shell_hit: [0.52, 0.14, 0.09], hit_heavy: [0.66, 0.2, 0.09, 0, 0.05],
  cleave: [0.6, 0.25, 0, 0, 0.05], step: [0.42, 0.22], hero_hurt: [0.6, 0.15, 0.45, 2],
  lance: [0.72, 0.25], star_gather: [0.7, 0.3], star_throw: [0.7, 0.3], star_burst: [1, 0.35, 0, 5],
  sigil: [0.82, 0.3, 0, 3], freeze: [0.6, 0.25, 0.1], shatter: [0.9, 0.25, 0.1], aegis: [1, 0.35, 0, 2], aegis_hit: [0.7, 0.3, 0.1],
  // machines: what they say while they work sits under blade on plate; none of them cries out when struck
  mech_break: [0.5, 0.22, 0.15, 0, 0.06], mech_explode: [0.74, 0.3, 0.3, 0, 0.06], blast: [0.66, 0.28, 0.1], shock: [0.4, 0.25, 0.14],
  mangle_alert: [0.45, 0.35, 1.2], mech_attack: [0.45, 0.2, 0.25], mangle_attack: [0.5, 0.3], giant_step: [0.3, 0.2, 0.3, 0, 0.08],
  // the six great spells. Three blows stand over everything else: the meteor, the nova and the cyclone bursting.
  // What leads up to them, and what goes on for seconds, is kept under; what repeats (bolts, vents, cuts) is rationed.
  // (The blade going home is no great blow, but the world hushes for it: the held breath before the cut lands.)
  skybreak_launch: [0.8, 0.25], skybreak_fire: [0.4, 0.22, 0.1], skybreak_dive: [1, 0.2], skybreak_impact: [1, 0.3, 0, 7],
  faultline_slam: [0.95, 0.2, 0, 4], faultline_rip: [0.8, 0.25], faultline_erupt: [0.9, 0.25, 0.12],
  singularity_cast: [0.8, 0.3], singularity_hum: [0.5, 0.3], singularity_collapse: [0.8, 0.3], singularity_nova: [0.95, 0.35, 0, 7],
  tempest_call: [0.8, 0.3], tempest_bolt: [0.38, 0.3, 0.2, 0, 0.06], tempest_roll: [1, 0.35],
  // chain lightning is one of the three spells the Vigil's knight has, thrown often: its clap stands up over a fight
  // (the rest bows a little under it) without being one of the great blows; the leaps after it are rationed
  chain_call: [0.5, 0.2], chain_bolt: [0.9, 0.35, 0.2, 3, 0.05], chain_arc: [0.5, 0.3, 0.06, 0, 0.06], chain_after: [0.4, 0.3, 0.2],
  riftblade_slash: [0.45, 0.15, 0.07], riftblade_sheathe: [0.42, 0.25, 0, 10], riftblade_burst: [0.78, 0.3, 0, 4],
  maelstrom_spin: [0.6, 0.2], maelstrom_roar: [0.52, 0.25], maelstrom_burst: [1, 0.3, 0, 7],
  brute_slam: [1, 0.3, 0.15, 3],
  // the creatures of the open country. A creature need not have every cry: the skitterer only clicks as it springs,
  // the medusa drifts up in silence
  skitter_attack: [0.28, 0.2, 0.35, 0, 0.1], stalker_alert: [0.45, 0.25, 1.5], stalker_attack: [0.42, 0.22, 0.3], stalker_death: [0.6, 0.25, 0.4],
  medusa_attack: [0.45, 0.3, 0.3], medusa_death: [0.6, 0.3, 0.4],
  chitin_crack: [0.32, 0.15, 0.5],
  // the interface is in the player's hands, not in the world: dry, and under everything
  ui_hover: [0.15, 0, 0.09, 0, 0.06], ui_pick: [0.3, 0], ui_open: [0.3, 0], ui_close: [0.3, 0], ui_swap: [0.3, 0], ui_deny: [0.22, 0],
  // the Vigil: the knight's arrival, the Instrument's ice, a body in plate going down, the great fires
  warp_beam: [0.8, 0.3], warp_make: [0.6, 0.3], warp_lock: [0.95, 0.35, 0, 3],
  ice_swing: [0.6, 0.15, 0.2, 0, 0.05], ice_hit: [0.85, 0.3, 0.1, 0, 0.05], ice_grow: [0.7, 0.3, 0.3], ice_break: [0.9, 0.3],
  plate_fall: [0.7, 0.18], plate_rise: [0.5, 0.15], fire_flare: [0.7, 0.3, 0.2],
  ambience: [0.38, 0], fray_ambience: [0.38, 0], vigil_ambience: [0.42, 0],
};
const family = (name: string): string => name.replace(/\d+$/, '');

/** One sound as it was asked for: kept so a recording can be mixed again offline, sample for sample. */
export interface SoundEvent { name: string; t: number; gain: number; pan: number; rate: number; wet: number; duck: number }

export const Sound = {
  ctx: null as AudioContext | null,
  buffers: new Map<string, AudioBuffer>(),
  /** every file there is, by family: step -> [step1, step2, ...] */
  sets: new Map<string, string[]>(),
  last: new Map<string, number>(),
  /** the two ways out: `dry` and `wet` (the hall) duck under a great blow; `top` is where the great blow itself goes */
  dry: null as GainNode | null, wet: null as GainNode | null, top: null as GainNode | null, under: null as GainNode | null,
  /** after the limiter: the bed goes straight here, so that no blow makes the night itself breathe */
  out: null as GainNode | null,
  ready: false,
  /** a recording in progress: the clock it runs on, and what has sounded */
  log: null as SoundEvent[] | null, clock: 0,
  /** nothing sounds and nothing is logged (a scene being set up out of sight) */
  mute: false,
  volume: 0.9,
  /** the bed: the loop that lies under everything, by name, and the one that is sounding */
  bed: 'ambience',
  /** how much of the hall the place has: 1 inside the hull, less under an open sky */
  room: 1,
  bedSrc: null as AudioBufferSourceNode | null, bedAmp: null as GainNode | null,
  /** how much of the bed is heard where the player stands: all of it under the sky, less behind walls */
  bedShare: 1,
  /** told when a line is spoken (for how many seconds), and with 0 when one is cut short: the score bows under it */
  onSay: null as ((secs: number) => void) | null,
  /** what is sounding of the things long enough to need cutting short (a scene skipped under them): see hush() */
  long: [] as { fam: string; src: AudioBufferSourceNode; amp: GainNode; end: number }[],

  /** Fetch and decode the set. Called once the player has touched the page (a browser will not start sound before). */
  async init(): Promise<void> {
    if (this.ctx) return;
    const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const lim = limiter(ctx);
    const out = this.out = ctx.createGain(); out.gain.value = this.volume; lim.connect(out).connect(ctx.destination);
    this.top = ctx.createGain(); this.top.connect(lim);
    this.under = ctx.createGain(); this.under.connect(lim);
    this.dry = ctx.createGain(); this.dry.connect(this.under);
    const hall = ctx.createConvolver(); hall.buffer = impulse(ctx, 2.3); this.wet = ctx.createGain(); this.wet.connect(hall).connect(this.under);
    const man = await fetch(BASE + 'manifest.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Record<string, { file: string }>;
    await Promise.all(Object.entries(man).map(async ([name, m]) => {
      try { this.buffers.set(name, await ctx.decodeAudioData(await (await fetch(BASE + m.file)).arrayBuffer())); } catch { /* a missing sound is silence */ }
    }));
    for (const name of this.buffers.keys()) { const f = family(name); if (!this.sets.has(f)) this.sets.set(f, []); this.sets.get(f)!.push(name); }
    this.ready = true;
    this.loop(this.bed);
  },
  /** Choose the bed for the level. Before the desk is up the name is only remembered, and the desk starts with it;
   *  after, the bed that is playing fades out while the new one comes in, over a little more than a second. */
  setBed(name: string): void {
    if (name === this.bed) return;
    this.bed = name;
    if (this.ready) this.loop(name, 1.2);
  },
  /** One of a family's takes, never the same one twice running. */
  pick(fam: string): string | null {
    const set = this.sets.get(fam);
    if (!set) return null;
    if (set.length === 1) return set[0];
    let i = Math.floor(Math.random() * set.length);
    if (set[i] === this.lastPick.get(fam)) i = (i + 1) % set.length;
    this.lastPick.set(fam, set[i]);
    return set[i];
  },
  lastPick: new Map<string, string>(),
  /** Play a sound. `name` is a file or a family; gain and rate scale what the desk gives it; pan is -1..1; `delay`
   *  (seconds) lets it follow the blow that caused it instead of landing on the same instant. */
  play(name: string, gain = 1, rate = 1, pan = 0, delay = 0): void {
    if (this.mute) return;
    const fam = family(name), desk = DESK[fam] ?? [0.6, 0.2], take = this.buffers.has(name) ? name : this.pick(fam);
    if (!take) return;
    // the same thing asked for twice in a few frames (four enemies struck by one blow) is one sound, a little louder
    const now = this.log ? this.clock : this.ctx ? this.ctx.currentTime : 0, was = this.last.get(fam) ?? -9;
    if (now - was < (desk[2] || 0.045)) return;
    this.last.set(fam, now);
    const g = desk[0] * gain, wet = desk[1] * this.room, duck = desk[3] ?? 0;
    if (desk[4]) rate *= 1 + (Math.random() * 2 - 1) * desk[4];
    if (this.log) { this.log.push({ name: take, t: this.clock + delay, gain: g, pan, rate, wet, duck }); return; }
    const ctx = this.ctx, buf = this.buffers.get(take);
    if (!ctx || !buf || ctx.state !== 'running') return;
    const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
    const amp = ctx.createGain(); amp.gain.value = g;
    const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
    src.connect(amp).connect(p); p.connect(duck ? this.top! : this.dry!);
    const send = ctx.createGain(); send.gain.value = wet; p.connect(send).connect(this.wet!);
    const t = ctx.currentTime + delay;
    if (duck) ducking(this.under!.gain, t, duck);
    src.start(t);
    if (buf.duration / rate > 1.5) this.keep(fam, src, amp, t + buf.duration / rate);
  },
  keep(fam: string, src: AudioBufferSourceNode, amp: GainNode, end: number): void {
    const now = this.ctx!.currentTime;
    this.long = this.long.filter((q) => q.end > now);
    this.long.push({ fam, src, amp, end });
  },
  /** Let a long sound (a family of them, or a spoken line by its name) die away now: a scene was cut short under it. */
  hush(fam: string, fade = 0.25): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const q of this.long) if (q.fam === fam && q.end > now) {
      const g = q.amp.gain;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + fade);
      try { q.src.stop(now + fade + 0.02); } catch { /* it had not started yet: nothing to stop */ }
      q.end = now;
    }
    if (fam.startsWith('vo_') && this.under) { const g = this.under.gain; g.cancelScheduledValues(now); g.setTargetAtTime(1, now, 0.2); this.onSay?.(0); }
  },
  /** Say how much of the bed is heard here; it gets there over about `over` seconds. */
  share(k: number, over = 1.5): void {
    if (Math.abs(k - this.bedShare) < 0.01) return;
    this.bedShare = k;
    const ctx = this.ctx;
    if (!ctx || !this.bedAmp) return;
    const desk = DESK[family(this.bed)] ?? [0.3, 0], g = this.bedAmp.gain;
    g.cancelScheduledValues(ctx.currentTime); g.setTargetAtTime(desk[0] * k, ctx.currentTime, over / 3);
  },
  /**
   * A spoken line (tools/voice.mjs packs them beside the effects). It is over everything, it has the hall's answer
   * whatever the place's own share of the hall is, and the rest bows a little under it for as long as it lasts.
   * Returns how long it is (s); 0 if there is no such line.
   */
  say(name: string, gain = 1, wet = 0.5): number {
    const buf = this.buffers.get(name);
    if (!buf || this.mute) return buf ? buf.duration : 0;
    if (this.log) { this.log.push({ name, t: this.clock, gain, pan: 0, rate: 1, wet, duck: 0 }); return buf.duration; }
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return buf.duration;
    const src = ctx.createBufferSource(); src.buffer = buf;
    const amp = ctx.createGain(); amp.gain.value = gain; src.connect(amp).connect(this.top!);
    const send = ctx.createGain(); send.gain.value = wet; amp.connect(send).connect(this.wet!);
    const t = ctx.currentTime, g = this.under!.gain;
    g.cancelScheduledValues(t); g.setTargetAtTime(0.62, t, 0.12); g.setTargetAtTime(1, t + buf.duration, 0.35);
    src.start(t);
    this.keep(name, src, amp, t + buf.duration); this.onSay?.(buf.duration);
    return buf.duration;
  },
  /** Play a sound that happens at a place in the world. */
  at(name: string, x: number, z: number, gain = 1, rate = 1, delay = 0): void {
    const dx = x - CAM.pos.x, dz = z - CAM.pos.z, dl = Math.hypot(dx, dz), sx = (dx * CAM.right.x + dz * CAM.right.z) / Math.max(dl, 1), d = Math.hypot(x - CAM.x, z - CAM.z) / 26;
    if (d > 1.6) return;
    this.play(name, gain * clamp(1.15 - d * 0.6, 0.2, 1), rate, clamp(sx * 0.7, -0.8, 0.8), delay);
  },
  /** Start a bed, taking `fade` seconds to come up, and let whatever bed was playing die away over the same time.
   *  A name with no file leaves silence under the game. */
  loop(name: string, fade = 3): void {
    const ctx = this.ctx;
    if (!ctx || !this.dry) return;
    const now = ctx.currentTime;
    if (this.bedSrc && this.bedAmp) {
      const g = this.bedAmp.gain;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + fade);
      this.bedSrc.stop(now + fade + 0.05);
    }
    this.bedSrc = this.bedAmp = null;
    const buf = this.buffers.get(name), desk = DESK[family(name)] ?? [0.3, 0];
    if (!buf) return;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const amp = ctx.createGain(); amp.gain.setValueAtTime(0, now); amp.gain.linearRampToValueAtTime(desk[0] * this.bedShare, now + fade);
    src.connect(amp).connect(this.out!); src.start();
    this.bedSrc = src; this.bedAmp = amp;
  },
};

/** The last thing on the desk: it holds the sum together without flattening it (a harder one made every pile-up of
 *  blows one grey roar, and pumped the bed under them). */
export function limiter(ctx: BaseAudioContext): DynamicsCompressorNode {
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -13; lim.knee.value = 12; lim.ratio.value = 5; lim.attack.value = 0.004; lim.release.value = 0.2;
  return lim;
}
/** A great blow lands at `t`: everything under it drops `dB` at once, and comes back over half a second. */
export function ducking(g: AudioParam, t: number, dB: number): void {
  g.cancelScheduledValues(t); g.setTargetAtTime(10 ** (-dB / 20), t, 0.012); g.setTargetAtTime(1, t + 0.22, 0.16);
}

/** A hall out of nothing: decaying noise, darker as it dies, a little wider than it is long. */
export function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0, s = 12345 + c * 777;
    for (let i = 0; i < n; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const t = i / n, white = s / 2147483648 - 1, k = 0.5 * Math.exp(-t * 5) + 0.04;
      lp += (white - lp) * k;
      d[i] = lp * Math.exp(-t * 6.2) * (i < 600 ? i / 600 : 1) * 2.2;
    }
  }
  return buf;
}
