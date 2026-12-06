// The score, played. tools/music writes it (text scores, sounded on CC0 orchestral samples) as two kinds of piece:
//   a set   sixteen bars that go round, cut into LAYERS of exactly one length: the same bars as a cold air, with a tune
//           over it, with a pulse under it, with drums. All of a set's layers are started on the same sample and go
//           round together for as long as the set is played; what is heard of each is a fader, and the game moves the
//           faders (the road, the nave, something awake, a fight; the keeper's two halves).
//   a cue   one piece written to a scene's own seconds, which says which set comes after it and when: that set's first
//           bar is started on the cue's clock, to the sample, so the scene's last chord is the fight's first downbeat.
// It goes out after the limiter, as the wind does (a blow does not make the music breathe), and bows under a spoken
// line. Nothing is decoded until it is wanted: the mountain's set at the start, the keeper's as the knight goes in.
import { Sound } from './sound';

const BASE = import.meta.env.BASE_URL + 'assets/music/';
/** A set that takes over from a cue is eased in over this long: begun at full, part-way through a ring, it clicks. */
const EASE = 0.008;
/** How much of each layer is heard (0..1); a layer not named is silent. */
export type Mix = Record<string, number>;
interface SetDef { kind: 'set'; files: Record<string, string>; period: number; lead: number }
interface CueDef { kind: 'cue'; files: { main: string }; dur: number; end: number; then?: string; tail?: 'ring' | 'cut' }
type Def = SetDef | CueDef;
interface Layer { src: AudioBufferSourceNode; amp: GainNode; to: number }
/** A set that is sounding (or is to, from `t0` on the desk's clock). */
interface Playing { name: string; t0: number; all: GainNode; layers: Map<string, Layer> }
interface Cue { name: string; def: CueDef; src: AudioBufferSourceNode; amp: GainNode; t0: number; thenAt: number; mix: Mix }
/** The last thing asked for, kept so that it can be done once its files are in. */
interface Ask { kind: 'set' | 'cue'; name: string; mix: Mix; fade: number; at: number }

export const Music = {
  /** how loud the whole score is beside everything else */
  level: 0.8,
  man: null as Record<string, Def> | null,
  bufs: new Map<string, AudioBuffer>(),
  jobs: new Map<string, Promise<boolean>>(),
  bus: null as GainNode | null, bow: null as GainNode | null,
  cur: null as Playing | null, next: null as Playing | null, cueOn: null as Cue | null,
  ask: null as Ask | null,

  /** Once the desk is up (the player has touched the page): the list of what there is, and the mountain's own set. */
  async init(): Promise<void> {
    const ctx = Sound.ctx;
    if (!ctx || !Sound.out || this.bus) return;
    this.bow = ctx.createGain(); this.bus = ctx.createGain(); this.bus.gain.value = this.level;
    this.bow.connect(this.bus).connect(Sound.out);
    Sound.onSay = (secs) => this.under(secs);
    this.man = await fetch(BASE + 'music.json').then((r) => (r.ok ? r.json() : null)).catch(() => null) as Record<string, Def> | null;
    if (!this.man) return;
    // (nothing asked for yet: the title is up, and the mountain's air and its tune are what is under it)
    if (!this.ask) this.set('vigil', { air: 1, tune: 1 }, 4);
    else this.again();
  },
  /** Fetch and decode pieces before they are wanted. */
  need(...names: string[]): void { for (const n of names) void this.load(n); },
  has(name: string): boolean {
    const d = this.man?.[name];
    return !!d && Object.values(d.files).every((f) => this.bufs.has(f));
  },
  load(name: string): Promise<boolean> {
    const had = this.jobs.get(name);
    if (had) return had;
    const d = this.man?.[name], ctx = Sound.ctx;
    if (!d || !ctx) return Promise.resolve(false);
    const job = Promise.all(Object.values(d.files).map(async (f) => {
      if (!this.bufs.has(f)) this.bufs.set(f, await ctx.decodeAudioData(await (await fetch(BASE + f)).arrayBuffer()));
    })).then(() => true, () => false);
    this.jobs.set(name, job);
    return job;
  },
  /** What was asked for while its files were on their way is done now (a cue from as far in as the scene has got). */
  again(): void {
    const a = this.ask;
    if (!a) return;
    if (a.kind === 'set') this.set(a.name, a.mix, a.fade);
    else this.cue(a.name, a.mix, a.at);
  },

  /** Every frame: what was scheduled and has begun is what is playing. */
  tick(): void {
    const ctx = Sound.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    if (this.next && now >= this.next.t0) { this.cur = this.next; this.next = null; }
    if (this.cueOn && now > this.cueOn.t0 + this.cueOn.def.dur) this.cueOn = null;
  },
  /** A cue is being played, and what follows it has not begun. */
  get held(): boolean { const ctx = Sound.ctx; return !!ctx && !!this.cueOn && ctx.currentTime < this.cueOn.thenAt + 0.05; },

  /**
   * Play a set with its layers at `mix`. The set that is playing has its faders moved (over about `fade` seconds);
   * another is brought in under the one that is playing as that one goes out.
   */
  set(name: string, mix: Mix, fade = 2): void {
    this.ask = { kind: 'set', name, mix, fade, at: performance.now() };
    const ctx = Sound.ctx;
    if (!ctx || !this.bow || !this.man) return;
    if (!this.has(name)) { void this.load(name).then((ok) => { if (ok && this.ask?.kind === 'set' && this.ask.name === name) this.again(); }); return; }
    if (this.cur?.name === name && !this.next && !this.held) { this.fade(this.cur, mix, fade); return; }
    this.drop(fade);
    this.cur = this.start(name, mix, ctx.currentTime + 0.04, Math.min(fade, 2.5));
  },
  /**
   * What the place asks for, frame after frame: as `set`, but a scene's cue is not interrupted (what follows the cue
   * has its faders set, if it is the same set).
   */
  follow(name: string, mix: Mix, fade = 2): void {
    if (this.held) { if (this.next?.name === name) this.fade(this.next, mix, fade); return; }
    const a = this.ask;
    if (a && a.kind === 'set' && a.name === name && same(a.mix, mix)) return;
    this.set(name, mix, fade);
  },
  /**
   * Play a cue from its start (a scene begins), and after it the set it names, with its layers at `mix`. `asked` is
   * when the scene began (performance.now()) if that was a while ago: the cue is taken up that far in.
   */
  cue(name: string, mix: Mix, asked = performance.now()): void {
    this.ask = { kind: 'cue', name, mix, fade: 0, at: asked };
    const ctx = Sound.ctx, def = this.man?.[name];
    if (!ctx || !this.bow || !def || def.kind !== 'cue') return;
    const then = def.then ?? 'vigil';
    if (!this.has(name) || !this.has(then)) {
      void Promise.all([this.load(name), this.load(then)]).then(([a, b]) => { if (a && b && this.ask?.kind === 'cue' && this.ask.name === name) this.again(); });
      return;
    }
    const late = Math.max(0, (performance.now() - asked) / 1000), now = ctx.currentTime + 0.03;
    this.drop(0.5);
    // (the scene is all but over: what follows it is simply brought in)
    if (late > def.end - 0.6) { this.ask = { kind: 'set', name: then, mix, fade: 1.5, at: asked }; this.cur = this.start(then, mix, now, 1.5); return; }
    const src = ctx.createBufferSource(); src.buffer = this.bufs.get(def.files.main)!;
    const amp = ctx.createGain(); src.connect(amp).connect(this.bow);
    const t0 = now - late, thenAt = t0 + def.end;
    if (late > 0.05) { amp.gain.setValueAtTime(0, now); amp.gain.linearRampToValueAtTime(1, now + 0.4); }
    // (a cue that ends on the loop's own last bars is cut where the loop takes over: the loop's first bar has their ring in it)
    src.start(now, late);
    if (def.tail === 'cut') { amp.gain.setValueAtTime(1, thenAt - 0.01); amp.gain.linearRampToValueAtTime(0, thenAt + 0.05); src.stop(thenAt + 0.1); }
    this.cueOn = { name, def, src, amp, t0, thenAt, mix };
    this.next = this.start(then, mix, thenAt, EASE);
  },
  /** The scene was cut short: its cue goes out, and what was to follow it comes in now. */
  skip(): void {
    const ctx = Sound.ctx, c = this.cueOn;
    // (its files had not come yet: there is nothing to cut, and nothing of it is wanted any more)
    if (!c && this.ask?.kind === 'cue') this.ask = null;
    if (!ctx || !c || ctx.currentTime >= c.thenAt) return;
    const then = c.def.then ?? 'vigil', mix = c.mix;
    this.drop(0.35);
    this.ask = { kind: 'set', name: then, mix, fade: 1, at: performance.now() };
    this.cur = this.start(then, mix, ctx.currentTime + 0.04, 1);
  },
  /** A line is spoken for `secs`: the score bows under it. */
  under(secs: number): void {
    const ctx = Sound.ctx;
    if (!ctx || !this.bow) return;
    const g = this.bow.gain, t = ctx.currentTime;
    g.cancelScheduledValues(t); g.setTargetAtTime(secs > 0 ? 0.6 : 1, t, 0.12); if (secs > 0) g.setTargetAtTime(1, t + secs, 0.4);
  },

  /** Start every layer of a set on the same sample at `at`, going round from then on. */
  start(name: string, mix: Mix, at: number, fadeIn: number): Playing {
    const ctx = Sound.ctx!, d = this.man![name] as SetDef;
    const all = ctx.createGain(); all.connect(this.bow!);
    if (fadeIn > 0) { all.gain.setValueAtTime(0, at); all.gain.linearRampToValueAtTime(1, at + fadeIn); }
    const layers = new Map<string, Layer>();
    for (const [k, f] of Object.entries(d.files)) {
      const src = ctx.createBufferSource(); src.buffer = this.bufs.get(f)!; src.loop = true; src.loopStart = d.lead; src.loopEnd = d.lead + d.period;
      const amp = ctx.createGain(), to = mix[k] ?? 0; amp.gain.value = to;
      src.connect(amp).connect(all); src.start(at, d.lead);
      layers.set(k, { src, amp, to });
    }
    return { name, t0: at, all, layers };
  },
  /** Move a set's faders. */
  fade(p: Playing, mix: Mix, over: number): void {
    const t = Math.max(Sound.ctx!.currentTime, p.t0);
    for (const [k, l] of p.layers) {
      const to = mix[k] ?? 0;
      if (Math.abs(to - l.to) < 0.005) continue;
      // (a layer comes in quicker than it goes out: what leaves, leaves on its own ring)
      l.to = to; l.amp.gain.cancelScheduledValues(t); l.amp.gain.setTargetAtTime(to, t, (to > l.amp.gain.value ? over : over * 1.6) / 3);
    }
  },
  /** Everything that sounds goes out over `fade` seconds; what was only scheduled is not played. */
  drop(fade: number): void {
    const ctx = Sound.ctx!, now = ctx.currentTime;
    const out = (g: GainNode, srcs: AudioBufferSourceNode[], f: number): void => {
      g.gain.cancelScheduledValues(now); g.gain.setValueAtTime(g.gain.value, now); g.gain.linearRampToValueAtTime(0, now + f);
      for (const s of srcs) try { s.stop(now + f + 0.05); } catch { /* it never started */ }
    };
    for (const p of [this.cur, this.next]) if (p) out(p.all, [...p.layers.values()].map((l) => l.src), p.t0 > now ? 0 : fade);
    if (this.cueOn) out(this.cueOn.amp, [this.cueOn.src], Math.min(fade, 0.5));
    this.cur = this.next = null; this.cueOn = null;
  },
};
function same(a: Mix, b: Mix): boolean {
  for (const k in a) if (Math.abs(a[k] - (b[k] ?? 0)) > 0.005) return false;
  for (const k in b) if (!(k in a) && b[k] > 0.005) return false;
  return true;
}
