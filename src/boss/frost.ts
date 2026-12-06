// What Ondine sends at the knight that is not her blade. In Evensong these were light and water; here each is a thing
// with weight, made of what the hall is made of:
//   a ring   the snow a blow throws off the floor (the leap), or the wind off her wings driving it (the Gale): a low
//            wall of it going out all round. Roll through it.
//   blades   blades of her wings, broken off and hung in the air round her, and loosed at him one after another (the
//            Volley)
//   a crest  ice that runs out over the floor from her low sweep, the width of the hall (the Rime). Roll through it.
//   spikes   ice that comes up out of the floor where a blow has gone in, stands a while, and breaks
// How fast each goes, how wide it is and what it costs are Evensong's.
import { Group, Mesh, Quaternion, Vector3 } from 'three';
import { Sound } from '../audio/sound';
import { R, RS, TAU, lerp, sat } from '../core/math';
import { ASSETS } from '../engine/assets';
import { FX } from '../engine/particles';
import { scene } from '../engine/post/pipeline';
import type { Hero } from '../hero/hero';
import { rime } from '../vfx/clash';
import type { NavField } from '../world/nav';
import type { Wings } from './wings';

/** What became of something offered to the knight: it met nothing (a roll, a body already down), it was turned (a guard), it told. */
export type Told = 0 | 1 | 2;
export type Land = (h: Hero, dmg: number, dx: number, dz: number, down?: boolean) => Told;

/** A model carried about: its parts as plain meshes under one group (nothing is placed by the world's own lists). */
export function carried(id: string): Group {
  const g = new Group();
  for (const p of ASSETS[id].parts) { const m = new Mesh(p.geo, p.mat); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrix.copy(p.at); g.add(m); }
  return g;
}

/** Snow, as the hall's air shows it (world/vigil/pack.ts); chips of ice, catching the moon. */
const SNOW = [0.2, 0.235, 0.31] as const, CHIP = [2.2, 4.4, 6.4] as const;
const _up = new Vector3(0, 1, 0), _d = new Vector3(), _a = new Vector3(), _b = new Vector3(), _q = new Quaternion();

interface Spike { g: Group; live: boolean; t: number; x: number; z: number; y: number; s: number; yaw: number; hurt: boolean; stay: number; quiet: boolean }
const SPIKE = { n: 22, up: 0.22, stay: 3.4, go: 0.5, tall: 3.6, harm: 18 };
interface Ring { on: boolean; x: number; z: number; y: number; r: number; v: number; max: number; band: number; dmg: number; done: boolean; t: number; quiet: number; acc: number; high: number }
export interface RingOpts { speed: number; max: number; damage: number; r0: number; band: number; quiet?: number; high?: number }
interface Crest { on: boolean; x: number; z: number; y: number; dx: number; dz: number; v: number; half: number; gone: number; max: number; dmg: number; done: boolean; t: number; acc: number; mark: number; spike: number }
export interface CrestOpts { speed: number; width: number; max: number; damage: number }
/** A blade of her wings on its own: 0 not there, 1 leaving the wing for its place in the air, 2 hanging there until its turn, 3 loosed. */
interface Shard { g: Group; state: 0 | 1 | 2 | 3; k: number; t: number; wait: number; left: boolean; spent: boolean; seed: number; pos: Vector3; from: Vector3; to: Vector3; dir: Vector3; dir0: Vector3; hang: Vector3; prev: Vector3; flight: number }
/** How many blades at most; how long one is in the air (m); how long before it goes it turns on him (s); how fast it flies (m/s). */
const SHARDS = 8, LONG = 2.9, TELL = 0.36, FLY = 30;

export class Frost {
  private spikes: Spike[] = []; private rings: Ring[] = []; private crests: Crest[] = []; private shards: Shard[] = [];
  private seq: number[] = []; private dmg = 14; private time = 0; private spared = -9;
  private plume: number;

  constructor(private nav: NavField, private wings: Wings, private land: Land) {
    for (let i = 0; i < SPIKE.n; i++) { const g = carried('ice_spikes'); g.visible = false; scene.add(g); this.spikes.push({ g, live: false, t: 0, x: 0, z: 0, y: 0, s: 1, yaw: 0, hurt: false, stay: SPIKE.stay, quiet: false }); }
    for (let i = 0; i < 4; i++) this.rings.push({ on: false, x: 0, z: 0, y: 0, r: 0, v: 8, max: 20, band: 0.4, dmg: 0, done: false, t: 0, quiet: 0, acc: 0, high: 1 });
    for (let i = 0; i < 2; i++) this.crests.push({ on: false, x: 0, z: 0, y: 0, dx: 0, dz: 1, v: 11, half: 23, gone: 0, max: 40, dmg: 0, done: false, t: 0, acc: 0, mark: 0, spike: 0 });
    this.plume = ASSETS.keeper_plume.info.size[1];
    for (let i = 0; i < SHARDS; i++) {
      const g = carried('keeper_plume'); g.visible = false; scene.add(g);
      this.shards.push({ g, state: 0, k: 0, t: 0, wait: 0, left: false, spent: false, seed: R(TAU), pos: new Vector3(), from: new Vector3(), to: new Vector3(), dir: new Vector3(0, -1, 0), dir0: new Vector3(0, -1, 0), hang: new Vector3(), prev: new Vector3(), flight: 1 });
    }
  }
  dispose(): void { for (const s of this.spikes) scene.remove(s.g); for (const k of this.shards) scene.remove(k.g); }
  /** Her blade has just told on him: what the same blow throws out spares him. */
  spare(): void { this.spared = this.time; }
  /** Nothing of hers is in the air any more (a scene has her; she is staggered), and what stands in the floor breaks. `all`: it is simply gone. */
  clear(all = false): void {
    for (const g of this.rings) g.on = false; for (const w of this.crests) w.on = false;
    for (const k of this.shards) { k.state = 0; k.g.visible = false; }
    if (all) { for (const s of this.spikes) { s.live = false; s.g.visible = false; } this.wings.whole(); }
    // (what stands in the floor gives way now, as it would have in its own time: a scene's lens is not left looking into it)
    else for (const s of this.spikes) if (s.live) { if (s.t < 0) { s.live = false; s.g.visible = false; } else s.stay = Math.min(s.stay, Math.max(0, s.t - SPIKE.up)); }
  }
  /** Blades are still hanging or flying. */
  get busy(): boolean { return this.shards.some((k) => k.state > 0); }

  // ------------------------------------------------------------------ snow driven out in a ring
  ring(x: number, z: number, o: RingOpts): Ring | null {
    const g = this.rings.find((q) => !q.on); if (!g) return null;
    g.on = true; g.x = x; g.z = z; g.y = this.nav.height(x, z); g.r = o.r0; g.v = o.speed; g.max = o.max; g.band = o.band; g.dmg = o.damage; g.quiet = o.quiet ?? 0; g.high = o.high ?? 1;
    g.done = this.time - this.spared < 0.4; g.t = 0; g.acc = 0;
    return g;
  }
  private ringsStep(dt: number, h: Hero): void {
    const S = FX.soft, A = FX.add;
    for (const g of this.rings) {
      if (!g.on) continue;
      g.t += dt; g.r += g.v * dt;
      const fade = sat((g.max - g.r) / (g.max * 0.25));
      // the wall of it: thick low down, thrown up and on the way it is going, and what it leaves hangs behind it
      // (more than half of it is put on the knight's side of the ring, where it has to be read as a wall coming)
      g.acc += dt * (110 + 40 * g.r) * (0.25 + 0.75 * fade) * FX.part;
      const hb = Math.atan2(h.z - g.z, h.x - g.x), arc = Math.min(1.2, 5.5 / Math.max(1, g.r));
      for (let n = Math.floor(g.acc); n > 0; n--) {
        const a = R() < 0.55 ? hb + RS(arc) : R(TAU), c = Math.cos(a), s = Math.sin(a), r = g.r + RS(0.3), x = g.x + c * r, z = g.z + s * r;
        if (!this.nav.isGround(x, z)) continue;
        const k = R(0.8, 1.35) * (0.5 + 0.5 * fade), v = g.v * R(0.45, 0.8);
        S.spawn(x, g.y + R(0.05, 0.35 + 0.9 * g.high), z, c * v, R(0.2, 1.8) * g.high, s * v, R(0.45, 0.85), R(0.5, 0.95), SNOW[0] * k, SNOW[1] * k, SNOW[2] * k, -0.1, 2.4, -1000, R(0.4, 0.65));
        if (R() < 0.3) A.spawn(x, g.y + R(0.05, 0.5), z, c * g.v * R(0.6, 1.1) + RS(1), R(1, 4.5) * g.high, s * g.v * R(0.6, 1.1) + RS(1), R(0.35, 0.8), R(0.02, 0.04), CHIP[0] * 0.7, CHIP[1] * 0.7, CHIP[2] * 0.7, 13, 0.3, g.y, 0);
      }
      g.acc -= Math.floor(g.acc);
      if (!g.done && fade > 0.05 && g.t >= g.quiet && !h.absent && !h.dead && h.y - g.y < 1.1) {
        const dx = h.x - g.x, dz = h.z - g.z, d = Math.hypot(dx, dz) || 1e-3;
        if (Math.abs(d - g.r) < g.band + g.v * dt * 0.5 && this.land(h, g.dmg, dx / d, dz / d)) g.done = true;      // (refused: he is rolling through it; it may still catch him if he comes out of the roll in it)
      }
      if (g.r >= g.max) g.on = false;
    }
  }

  // ------------------------------------------------------------------ ice that runs out over the floor
  /** A crest starts on the line through (x, z) square to (dx, dz) and crosses the hall. */
  crest(x: number, z: number, dx: number, dz: number, o: CrestOpts): void {
    const w = this.crests.find((q) => !q.on); if (!w) return;
    const l = Math.hypot(dx, dz) || 1;
    w.on = true; w.x = x; w.z = z; w.y = this.nav.height(x, z); w.dx = dx / l; w.dz = dz / l; w.v = o.speed; w.half = o.width / 2; w.gone = 0; w.max = o.max; w.dmg = o.damage;
    w.done = this.time - this.spared < 0.4; w.t = 0; w.acc = 0; w.mark = 0; w.spike = 0;
    Sound.at('faultline_rip', x, z, 0.8, R(0.72, 0.8)); Sound.at('ice_grow', x, z, 1, R(1.05, 1.15), 0.05);
  }
  private crestsStep(dt: number, h: Hero): void {
    const S = FX.soft, A = FX.add, nav = this.nav;
    for (const w of this.crests) {
      if (!w.on) continue;
      const step = w.v * dt; w.t += dt; w.x += w.dx * step; w.z += w.dz * step; w.gone += step;
      const fade = sat((w.max - w.gone) / 8) * Math.min(1, w.t / 0.35), px = -w.dz, pz = w.dx;
      // where along its line the knight is: most of what is seen of it is put where it can be read
      const hs = (h.x - w.x) * px + (h.z - w.z) * pz;
      const at = (near: boolean): number => (near ? hs + RS(9) : RS(w.half));
      w.acc += dt * 560 * fade * FX.part;
      for (let n = Math.floor(w.acc); n > 0; n--) {
        const s = at(R() < 0.55), x = w.x + px * s + w.dx * RS(0.3), z = w.z + pz * s + w.dz * RS(0.3);
        if (Math.abs(s) > w.half || !nav.isGround(x, z)) continue;
        if (R() < 0.6) { const k = R(0.85, 1.4); S.spawn(x, w.y + R(0.05, 0.9), z, w.dx * w.v * R(0.4, 0.75), R(0.3, 2), w.dz * w.v * R(0.4, 0.75), R(0.45, 0.9), R(0.45, 0.9), SNOW[0] * k, SNOW[1] * k, SNOW[2] * k, -0.1, 2.4, -1000, R(0.4, 0.65)); }
        else A.spawn(x, w.y + R(0.05, 0.4), z, w.dx * w.v * R(0.5, 1) + RS(1.4), R(2, 7.5), w.dz * w.v * R(0.5, 1) + RS(1.4), R(0.4, 0.9), R(0.025, 0.05), CHIP[0], CHIP[1], CHIP[2], 14, 0.3, w.y, 0);
      }
      w.acc -= Math.floor(w.acc);
      // what it leaves on the stone, and what stands up out of it as it goes by
      if ((w.mark -= dt) <= 0) { w.mark = 0.07; const s = at(R() < 0.5), x = w.x + px * s, z = w.z + pz * s; if (Math.abs(s) < w.half && nav.isGround(x, z)) rime(x, w.y + 0.02, z, R(1.8, 2.8), R(5, 8), 0.8 * fade); }
      if ((w.spike -= dt) <= 0 && fade > 0.3) { w.spike = 0.05; const s = at(R() < 0.7), x = w.x + px * s, z = w.z + pz * s; if (Math.abs(s) < w.half) this.erupt(x, z, 0, R(0.26, 0.42), 0.16, false); }
      if (!w.done && fade > 0.1 && !h.absent && !h.dead && h.y - w.y < 1.1) {
        const rx = h.x - w.x, rz = h.z - w.z, ahead = rx * w.dx + rz * w.dz;
        if (Math.abs(ahead) < 0.5 + step * 0.5 && Math.abs(hs) < w.half && this.land(h, w.dmg, w.dx, w.dz)) w.done = true;
      }
      if (w.gone >= w.max) w.on = false;
    }
  }

  // ------------------------------------------------------------------ blades of her wings
  /**
   * `n` blades break off her wings one after another and hang in a fan above and behind her (she stands at (x, z),
   * facing `yaw`, her feet at `y`): highest over her head, lowest at her sides.
   */
  volley(n: number, dmg: number, x: number, y: number, z: number, yaw: number): void {
    this.dmg = dmg; n = Math.min(SHARDS, n);
    const side = [0, 0], main = Math.floor(this.wings.n / 2);
    for (let i = 0; i < SHARDS; i++) {
      const k = this.shards[i];
      if (i >= n) { k.state = 0; k.g.visible = false; continue; }
      const u = n > 1 ? i / (n - 1) - 0.5 : 0, ang = u * 2.5, rad = 4.6, hgt = 8.6 - Math.abs(u) * 5.2, sx = Math.sin(ang) * rad, back = -1.4 - Math.cos(ang) * 0.8;
      k.hang.set(x + Math.cos(yaw) * sx + Math.sin(yaw) * back, y + hgt, z - Math.sin(yaw) * sx + Math.cos(yaw) * back);
      // (which blade of the wing it is: the long ones, from the side it will hang on)
      const left = u >= 0 ? 1 : 0; k.k = (left ? main : 0) + 1 + 2 * (side[left]++ % 4);
      k.state = 1; k.t = 0; k.wait = 0.1 + i * 0.11; k.left = false; k.spent = false; k.g.visible = false;
    }
    // they are loosed from the outside in, alternating sides: the eye can follow which one is next
    this.seq.length = 0; for (let a = 0, z2 = n - 1; a <= z2; a++, z2--) { this.seq.push(a); if (z2 !== a) this.seq.push(z2); }
  }
  /** The first goes after `first` seconds, the rest `gap` apart. */
  loose(gap: number, first: number): void {
    this.seq.forEach((i, j) => { const k = this.shards[i]; if (k.state === 1 || k.state === 2) { if (!k.left) this.leave(k); k.state = 2; k.wait = first + j * gap; } });
  }
  private leave(k: Shard): void {
    k.left = true; k.t = 0;
    if (this.wings.take(k.k, _a, _b)) { k.from.copy(_b); k.dir0.subVectors(_b, _a).normalize(); } else { k.from.copy(k.hang); k.dir0.set(0, -1, 0); }
    k.pos.copy(k.from); k.dir.copy(k.dir0); k.g.visible = true;
    Sound.at('ice_break', k.from.x, k.from.z, 0.4, R(1.25, 1.5)); this.chips(k.from.x, k.from.y, k.from.z, 10, 0.5, -1e3);
  }
  /** Frost thrown off the floor by a blow at (x, z): pale, low, going out all round (and on the way (ux, uz) the blow was going), soon gone. `power` as for a slam. */
  mist(x: number, y: number, z: number, power: number, ux = 0, uz = 0): void {
    const S = FX.soft;
    for (let i = FX.n(10 + 30 * power); i > 0; i--) {
      const a = R(TAU), v = R(1.5, 4 + 4 * power), k = R(0.8, 1.35);
      S.spawn(x + Math.cos(a) * 0.3, y + R(0.05, 0.45), z + Math.sin(a) * 0.3, Math.cos(a) * v + ux * R(0, 3.5), R(0.2, 1.4 + 1.2 * power), Math.sin(a) * v + uz * R(0, 3.5), R(0.5, 1.15), R(0.5, 0.9) * (0.8 + 0.35 * power), SNOW[0] * k, SNOW[1] * k, SNOW[2] * k, -0.1, 2.6, -1000, R(0.4, 0.65));
    }
  }
  private chips(x: number, y: number, z: number, n: number, v: number, ground: number): void {
    for (let i = FX.n(n); i > 0; i--) FX.add.spawn(x + RS(0.3), y + RS(0.3), z + RS(0.3), RS(4) * v, R(-1, 5) * v, RS(4) * v, R(0.4, 1), R(0.03, 0.06), CHIP[0], CHIP[1], CHIP[2], 13, 0.3, ground, 0);
  }
  private shardsStep(dt: number, h: Hero, ground: number): void {
    for (const k of this.shards) {
      if (k.state === 0) continue;
      k.t += dt;
      const bob = Math.sin(this.time * 1.7 + k.seed) * 0.12;
      if (k.state === 1) {
        // on the wing still; then off it and up to its place, turning point down as it goes
        if (!k.left) { if ((k.wait -= dt) > 0) continue; this.leave(k); }
        const u = sat(k.t / 0.5), e = u * u * (3 - 2 * u);
        k.pos.lerpVectors(k.from, k.hang, e); k.pos.y += bob * e; k.dir.copy(k.dir0).lerp(_d.set(0, -1, 0), e).normalize();
      } else if (k.state === 2) {
        // hanging, waiting its turn; in the last moments it turns on him
        k.wait -= dt;
        const u = sat(k.t / 0.5), e = u * u * (3 - 2 * u);
        k.pos.lerpVectors(k.from, k.hang, e); k.pos.y += bob * e;
        if (k.wait < TELL) k.dir.lerp(_d.set(h.x - k.pos.x, h.y + 0.9 - k.pos.y, h.z - k.pos.z).normalize(), Math.min(1, dt * 14)).normalize();
        else k.dir.lerp(_d.set(0, -1, 0), Math.min(1, dt * 6)).normalize();
        if (k.wait <= 0) {
          // loosed: at where he stands now, not where he will be
          k.state = 3; k.t = 0; k.from.copy(k.pos); k.to.set(h.x, ground + 0.05, h.z);
          k.dir.subVectors(k.to, k.from); k.flight = k.dir.length() / FLY; k.dir.normalize(); k.prev.copy(k.pos);
          Sound.at('ice_swing', k.pos.x, k.pos.z, 0.7, R(1.35, 1.6));
        }
      } else {
        k.prev.copy(k.pos); const u = Math.min(1, k.t / k.flight); k.pos.lerpVectors(k.from, k.to, u);
        if (!k.spent && !h.absent && !h.dead) {
          // the stretch flown this step against a standing man
          const y1 = h.y + h.lift + 1.95, rr = h.r + 0.2;
          for (let j = 0; j <= 4; j++) {
            const w = j / 4, x = lerp(k.prev.x, k.pos.x, w), y = lerp(k.prev.y, k.pos.y, w), z = lerp(k.prev.z, k.pos.z, w);
            if (y > y1 || Math.hypot(x - h.x, z - h.z) > rr) continue;
            const l = Math.hypot(k.dir.x, k.dir.z) || 1;
            // one chance each: a roll through it is a roll through it. Struck, the ones still hanging wait until he has his feet again
            k.spent = true;
            if (this.land(h, this.dmg, k.dir.x / l, k.dir.z / l) === 2) { for (const o of this.shards) if (o.state === 2) o.wait += 0.75; this.shatter(k, x, Math.max(ground, y), z); }
            break;
          }
        }
        if (u >= 1 && k.state === 3) this.shatter(k, k.pos.x, ground, k.pos.z);
      }
      if ((k.state as number) === 0) continue;
      // its point is at k.pos, its root behind it
      const s = LONG / this.plume;
      k.g.position.copy(k.pos).addScaledVector(k.dir, -LONG); k.g.quaternion.copy(_q.setFromUnitVectors(_up, k.dir)); k.g.scale.set(s * 0.9, s, s * 0.9);
    }
  }
  /** A blade has met the floor (or him): it is in pieces. */
  private shatter(k: Shard, x: number, y: number, z: number): void {
    k.state = 0; k.g.visible = false;
    this.chips(x, y + 0.2, z, 26, 1, y);
    FX.dust(x, y, z, 0.7, k.dir.x, k.dir.z); rime(x, y + 0.02, z, 1.3, 6, 0.8);
    Sound.at('shatter', x, z, 0.55, R(1, 1.2)); Sound.at('ice_hit', x, z, 0.5, R(1.1, 1.25));
  }

  // ------------------------------------------------------------------ ice out of the floor
  /** A spike comes up at (x, z) after `wait` seconds, `size` times its model's, and stands `stay` seconds. `harm`: whoever stands where it comes up is thrown off it. */
  erupt(x: number, z: number, wait: number, size: number, stay = SPIKE.stay, harm = true): void {
    if (!this.nav.isGround(x, z) || this.nav.sdf(x, z) < 0.6) return;
    const s = this.spikes.find((q) => !q.live) ?? this.spikes.reduce((a, b) => (a.t > b.t ? a : b));
    s.live = true; s.t = -wait; s.x = x; s.z = z; s.y = this.nav.height(x, z); s.s = size; s.yaw = R(TAU); s.hurt = !harm; s.stay = stay; s.quiet = !harm; s.g.visible = false;
  }
  private spikesStep(dt: number, h: Hero): void {
    for (const s of this.spikes) {
      if (!s.live) continue;
      const was = s.t; s.t += dt;
      if (s.t < 0) continue;
      const end = SPIKE.up + s.stay + SPIKE.go;
      if (was < 0 && !s.quiet) {
        // it breaks the floor
        FX.dustRing(s.x, s.y, s.z, 0.9 * s.s, 9, 1.2); Sound.at('freeze', s.x, s.z, 0.7, R(0.7, 0.85));
        for (let i = FX.n(18); i > 0; i--) { const a = R(TAU), v = R(1.5, 6); FX.add.spawn(s.x + Math.cos(a) * 0.5, s.y + 0.1, s.z + Math.sin(a) * 0.5, Math.cos(a) * v, R(3, 9), Math.sin(a) * v, R(0.5, 1.1), R(0.03, 0.06), CHIP[0], CHIP[1], CHIP[2], 14, 0.3, s.y, 0); }
        rime(s.x, s.y + 0.02, s.z, 2.6 * s.s, 7, 0.9);
      }
      if (s.t >= end) { s.live = false; s.g.visible = false; continue; }
      // up fast (and past, and back); down as it breaks
      const u = sat(s.t / SPIKE.up), out = sat((s.t - SPIKE.up - s.stay) / SPIKE.go), k = (1 - Math.pow(1 - u, 3)) * (1 + 0.12 * Math.sin(u * Math.PI)) * (1 - out * out);
      if (out > 0 && was <= SPIKE.up + s.stay && !s.quiet) {
        for (let i = FX.n(26); i > 0; i--) FX.add.spawn(s.x + RS(1.2 * s.s), s.y + R(0.2, SPIKE.tall * s.s), s.z + RS(1.2 * s.s), RS(3.5), R(-1, 4), RS(3.5), R(0.5, 1.2), R(0.04, 0.08), CHIP[0], CHIP[1], CHIP[2], 13, 0.3, s.y, 0);
        FX.puff(s.x, s.y + 1, s.z, 6, 0.5, 3, 1, 0.9); Sound.at('shatter', s.x, s.z, 0.5, R(1, 1.2));
      }
      s.g.visible = true; s.g.position.set(s.x, s.y - 0.25, s.z); s.g.rotation.y = s.yaw; s.g.scale.set(s.s, Math.max(0.02, k) * s.s, s.s); s.g.updateMatrixWorld(true);
      // whoever stands where it comes up is thrown off it
      if (!s.hurt && u < 1 && !h.absent && Math.hypot(h.x - s.x, h.z - s.z) < 1.5 * s.s + h.r && h.lift < 1) {
        s.hurt = true; const dx = h.x - s.x, dz = h.z - s.z, dl = Math.hypot(dx, dz) || 1;
        this.land(h, SPIKE.harm, dx / dl, dz / dl);
      }
    }
  }

  // ------------------------------------------------------------------ where the blade lies down on the floor
  /** The floor gives what it has along a line (the cleave): from (x0, z0) to (x1, z1). */
  burst(x0: number, z0: number, x1: number, z1: number, power: number, y: number): void {
    const l = Math.hypot(x1 - x0, z1 - z0) || 1, nx = -(z1 - z0) / l, nz = (x1 - x0) / l, n = Math.max(3, Math.round(l / 1.1));
    for (let i = 0; i <= n; i++) {
      const u = i / n, x = lerp(x0, x1, u), z = lerp(z0, z1, u);
      // (thrown out to both sides of the blade)
      FX.dust(x + nx * 0.5, y, z + nz * 0.5, 0.9 * power, nx, nz); FX.dust(x - nx * 0.5, y, z - nz * 0.5, 0.9 * power, -nx, -nz);
      for (let k = FX.n(9 * power); k > 0; k--) { const sd = R() < 0.5 ? 1 : -1; FX.add.spawn(x + RS(0.3), y + 0.1, z + RS(0.3), nx * sd * R(1.5, 7) + RS(1.5), R(3, 11) * power, nz * sd * R(1.5, 7) + RS(1.5), R(0.5, 1.2), R(0.03, 0.065), CHIP[0], CHIP[1], CHIP[2], 15, 0.3, y, 0); }
      if (i % 2 === 0) rime(x, y + 0.02, z, 2.2 * power, 9, 0.9);
    }
  }

  /** Every frame, alive or not (what stands in the floor still breaks when she is gone). `ground`: the floor's height where she is. */
  update(dt: number, h: Hero, ground: number): void {
    this.time += dt;
    this.ringsStep(dt, h); this.crestsStep(dt, h); this.shardsStep(dt, h, ground); this.spikesStep(dt, h);
  }
}
