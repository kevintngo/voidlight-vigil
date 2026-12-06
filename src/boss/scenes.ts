// Ondine's three scenes. All three are played where the hall has its middle, before the stone knight: she waits there
// on her feet, facing the door, and that is where she is broken open and where she is unmade. In each she says one
// short thing (tools/voice.mjs records them), and the hall answers what happens in it (world/vigil/show.ts): its fires
// gutter and stand, the moon in its air comes up, what hangs in it starts, and grit comes down out of the dome.
//   she wakes    twenty-four seconds: what waits in the hall, what she says, her wings opened, her sword of ice
//                brought up, and one sweep of that across the floor
//   broken open  at half of what she can take: she is brought to a knee, drives the sword into the floor, and frost
//                goes out from it over the whole of the hall's floor; she stands again with her wings wide, for good
//   unmade       the sword falls from her hands and stands in the floor, a light goes up out of the hall the way the
//                knight came down into the Vigil, and she is taken apart from the crown down; what she leaves is the sword
// (Each writes what it leaves changed in `end`, so a scene held through and a scene skipped leave the same fight.)
import { Vector3 } from 'three';
import { Music } from '../audio/music';
import { Sound } from '../audio/sound';
import type { Piece, Shot, View } from '../cine/cine';
import { Input } from '../core/input';
import { R, RS, TAU, clamp, lerp, sat } from '../core/math';
import { FX } from '../engine/particles';
import { SHAKE } from '../engine/view';
import { Foes } from '../foes/foes';
import type { Hero } from '../hero/hero';
import { FoeBar } from '../ui/foe';
import { rime } from '../vfx/clash';
import { VFX, type Fx } from '../vfx/stage';
import type { NavField } from '../world/nav';
import { Show } from '../world/vigil/show';
import type { Keeper } from './boss';
import { uBoss } from './rig';

/** Where it is played: the hall's middle (the place gives it), and how far before it the knight is stood (m). */
export interface Stage { x: number; z: number }
const _v = new Vector3(), _w = new Vector3();
const smooth = (x: number): number => { const u = sat(x); return u * u * (3 - 2 * u); };
/** The knight is stood before it, looking at it, and the play camera with him (on his feet, whatever he was doing). */
function stand(h: Hero, nav: NavField, x: number, z: number): void {
  if (h.laid) h.revive(x, z, Math.PI);
  h.place(x, z, Math.PI, nav.height(x, z)); h.absent = false; h.lock = null;
  Input.yaw = Math.PI; Input.pitch = 0.1;
}
const hold = (on: boolean): void => { for (const f of Foes.list) f.hold = on; };
/** What comes down out of the dome when the hall is shaken: grit, catching the moon as it falls to the floor. */
function grit(X: number, Z: number, y0: number, n: number): void {
  for (let i = FX.n(n); i > 0; i--) { const a = R(TAU), r = R(3, 24); FX.add.spawn(X + Math.sin(a) * r, y0 + R(9, 22), Z + Math.cos(a) * r, RS(0.3), -R(1, 4), RS(0.3), R(1.8, 3.2), R(0.02, 0.045), 0.55, 0.66, 0.85, 7, 0.25, y0); }
}
/** The hall for as long as the Keeper is broken open: colder (its fires at half, more of the moon in its air). */
export function chill(): void { Show.set('fire', 0.55, 1); Show.set('moon', 1.3, 1); }
/** Chips of ice thrown up out of a spot (they fall to the floor at `g`). */
function shards(x: number, y: number, z: number, n: number, v = 1, g = y): void {
  for (let i = FX.n(n); i > 0; i--) { const a = R(TAU), s = R(1.5, 7) * v; FX.add.spawn(x + Math.cos(a) * 0.5, y + 0.1, z + Math.sin(a) * 0.5, Math.cos(a) * s, R(3, 11) * v, Math.sin(a) * s, R(0.5, 1.2), R(0.03, 0.07), 2.2, 4.4, 6.4, 15, 0.3, g, 0); }
}
/** Frost and chips of ice struck off her breast: what holds her together is giving. */
function spit(b: Keeper, n: number): void {
  const p = b.rig.at('torso', _v, 0, 0.2, 0.25);
  FX.sparks(p.x, p.y, p.z, RS(0.4), 0.6, 0.5, n, 9, 0.9, b.y, 1, [1.4, 2, 2.6]);
  shards(p.x, p.y, p.z, Math.round(n * 0.6), 0.45, b.y);
}

// ---------------------------------------------------------------------------------------------------------- it wakes
// Short: twenty-four seconds, the eight bars of the music written for it (tools/music/scores/wake.txt), with a cut on
// the bar lines the music marks. The lens is never down on the floor: it is at the height of what it looks at, or
// above it. And she stands as one who keeps a watch stands, upright and facing the door, her sword's point lowered,
// from the first picture to the last.
//   the hall, from above and behind the knight as they come to a stop: what waits in the middle of it
//   her face, level with it: her head comes up, and she says what she has to say
//   the knight's helm, hearing the end of that, and standing as they stood (their blade came up here once, in one
//   snap: Kevin, 2026-12-06, "looks awkward and too snappy. maybe not have that")
//   her wings open, and everything in the hall answers
//   her sword of ice comes up, and is drawn back
//   from above: one sweep of it sends frost away over the floor to the walls and lays the fires over
//   over the knight's shoulder: she comes on, and is named
/** When each shot begins (seconds). */
export const WAKES = { hall: 0, helm: 3, hears: 6.9, opens: 9, arm: 12, drawn: 13.4, sweep: 15, named: 18, end: 24 };
/** When it speaks, and when its name is put up (and for how long). */
const SAID = 3.6, NAMED = 18.5, NAME_FOR = 4.4;
/** How far before the hall's middle the knight stops, and how far short of that the first picture finds them; how far it comes to meet them (m). */
const HALT = 24.6, WALK_IN = 3.2, MEET = 4.5;
/** How fast the knight walks, as a share of their run (a man's own walk, 1.5 m a second). */
const PACE = 0.32;
/** The hall's two great fires, from its middle (x either side, z). */
const BOWL = [12.6, -15.5] as const;
/** How far its head is bowed as it waits (rad). */
const BOWED = 0.34;
const view = (...n: number[]): View => n as unknown as View;
export function keeperWakes(b: Keeper, h: Hero, nav: NavField, S: Stage): Piece {
  const X = S.x, Z = S.z, y0 = nav.height(X, Z), kz = Z + HALT, kx0 = clamp(h.x, X - 1.6, X + 1.6), C = WAKES;
  // (it is stood as it waits, so that the lens can be put on its helm)
  b.stage(); b.star = b.starTo = 0; b.still(); b.wings.snap(0); b.rig.update(0); b.put(X, Z, 0);
  const hd = b.rig.at('head', new Vector3(), 0, 0.1, 0);
  const still = (v: View): { from: View; to: View } => ({ from: v, to: v });
  const cuts = [C.hall, C.helm, C.hears, C.opens, C.arm, C.drawn, C.sweep, C.named, C.end];
  const D = (i: number): number => cuts[i + 1] - cuts[i];
  const shots: Shot[] = [
    // 0  hall: from above and behind the knight, coming down toward their shoulder: what waits, tall and still
    { dur: D(0), from: view(kx0 + 2.6, y0 + 6.4, kz + 12.4, X, y0 + 2.6, Z, 42), to: view(kx0 + 1.6, y0 + 3.4, kz + 8.5, X, y0 + 2.4, Z, 42), ease: 'out' },
    // 1  helm: level with it, on a long lens; the fires gutter, its head comes up, it speaks
    { dur: D(1), from: view(X - 2.7, hd.y + 0.5, Z + 5.8, X + 0.1, hd.y - 0.2, Z, 21), to: view(X - 2.1, hd.y + 0.4, Z + 5, X + 0.1, hd.y - 0.2, Z, 21), apert: 0.85, blur: 0.024 },
    // 2  hears: the knight's helm, at its own height
    { dur: D(2), from: view(kx0 - 0.95, y0 + 1.78, kz - 2.8, kx0 + 0.04, y0 + 1.66, kz, 20), to: view(kx0 - 0.8, y0 + 1.78, kz - 2.6, kx0 + 0.04, y0 + 1.66, kz, 20), apert: 0.07 },
    // 3  opens: all of her, from before her and to one side (the sword stands up before her face: from square on it
    //    would hide it), at the height of her breast: her wings open, and everything in the hall answers
    { dur: D(3), from: view(X - 8.2, y0 + 4.6, Z + 13.4, X + 0.4, y0 + 4.5, Z, 46), to: view(X - 7.2, y0 + 5, Z + 12, X + 0.4, y0 + 4.8, Z, 46), ease: 'out' },
    // 4  sword: the ice, from beside it and a little above (tick keeps the lens on it, wherever her arms take it)
    { dur: D(4), ...still(view(X - 6, y0 + 3.6, Z + 6, X - 2, y0 + 2.6, Z + 0.6, 36)), ease: 'even' },
    // 5  drawn: the ice drawn back, all of it in the picture
    { dur: D(5), from: view(X + 4.4, y0 + 4.1, Z + 10.6, X - 0.5, y0 + 4, Z, 40), to: view(X + 4, y0 + 4.2, Z + 9.8, X - 0.5, y0 + 4.2, Z, 40), ease: 'even' },
    // 6  sweep: from above: one sweep, and frost runs out over the floor from it to the walls; the fires are laid over
    { dur: D(6), from: view(X + 4.6, y0 + 8.1, Z + 15.5, X, y0 + 2.6, Z + 1.5, 44), to: view(X + 3.2, y0 + 11, Z + 13, X, y0 + 2.2, Z + 1.5, 44), ease: 'out' },
    // 7  named: both of them in the picture, over the knight's shoulder: it comes on, and is named
    { dur: D(7), from: view(kx0 - 1.15, y0 + 2.05, kz + 3.6, X + 0.6, y0 + 3.2, Z + 2, 36), to: view(kx0 - 1, y0 + 2.1, kz + 3.2, X + 0.7, y0 + 3.4, Z + MEET, 34) },
  ];
  const HEAD = C.helm + 0.3, FLARE = C.opens + 0.45, LOOSE = C.sweep + 0.2, WAVE = C.sweep + 0.72, COME = C.named + 1.2, CAME = C.named + 3.4;
  let wave = 0, shed = 0, came = false, armed = false;
  const arm = new Vector3();
  const bowl = (flare: boolean): void => {
    for (const sg of [-1, 1]) {
      const x = X + sg * BOWL[0], z = Z + BOWL[1];
      FX.sparks(x, y0 + 5.2, z, flare ? 0 : -0.2, 1, flare ? 0 : 0.9, flare ? 46 : 26, flare ? 7 : 9, flare ? 0.5 : 0.9, y0, 1, [3.2, 1.4, 0.35]);
    }
  };
  return {
    shots, land: C.end - (C.named + 1.9),
    title: { from: NAMED, to: NAMED + NAME_FOR, head: 'Ondine', sub: 'Keeper of the Vigil' },
    lines: [[SAID, SAID + SAY.wake[0], SAY.wake[1]], [SAID + SAY.wake[2], SAID + SAY.wake[3], SAY.wake[4]]],
    begin() {
      const z = kz + WALK_IN;
      h.place(kx0, z, Math.PI, nav.height(kx0, z)); h.absent = false; h.lock = null; Input.yaw = Math.PI; Input.pitch = 0.1; Input.wield = false;
      Input.lead = { x: kx0, z: kz, pace: PACE };
      hold(true); Show.set('moon', 1.4, 1.5); Show.set('fire', 1.1, 1.5); Sound.at('aegis', X, Z, 0.25, 0.4);
      Music.cue('wake', { low: 1 });
    },
    cues: [
      [C.helm + 0.2, () => { b.starTo = 0.7; Show.set('fire', 0.3, 2.2); Sound.at('star_gather', X, Z, 0.5, 0.5); }],
      [SAID, () => { Sound.say('vo_wake'); }],
      // (her sword comes up before her as her wings open, and no more than that: she does not posture)
      [C.opens + 0.1, () => { b.rig.play('powerup', { at: 0.4, fade: 0.6, speed: 0.6, travel: 0, rise: 0 }); b.wings.open = 0.35; }],
      [FLARE, () => {
        b.starTo = 2.4; b.wings.open = 1; b.wings.beat(1); Sound.at('ice_swing', X, Z, 1, 0.52); Show.set('fire', 1.8, 7); Show.set('open', 0.4, 9); Show.set('stir', 1, 6); Show.set('moon', 1.7, 4);
        Sound.at('skybreak_launch', X, Z, 0.8, 0.5); Sound.at('fire_flare', X, Z, 1, 0.9, 0.1); SHAKE.add(0.35); bowl(true); grit(X, Z, y0, 90); FX.dustRing(X, y0, Z, 2.2, 16, 1.6);
      }],
      [FLARE + 0.5, () => { Show.set('open', 0, 1.4); }],
      [FLARE + 1.3, () => { b.starTo = 1.4; Show.set('fire', 1, 1.5); Show.set('stir', 0.25, 1); }],
      [C.arm, () => { b.wings.open = 0.5; b.rig.play('slash_low', { fade: 0.9, speed: 0.26, travel: 0 }); const p = b.tip(_v); Sound.at('freeze', p.x, p.z, 0.6, 0.6); Sound.at('ice_grow', p.x, p.z, 0.9, 0.9, 0.2); }],
      [C.drawn + 0.5, () => { b.rig.speed = 0.04; }],
      [LOOSE, () => { b.rig.speed = 0.85; b.wings.open = 0.85; b.wings.beat(0.8); Sound.at('ice_swing', X, Z, 1, 0.85); Sound.at('faultline_rip', X, Z, 0.7, 0.6, 0.25); }],
      [WAVE, () => {
        Show.set('fire', 0.1, 14); Show.set('stir', 0.8, 5); SHAKE.add(0.55); bowl(false); grit(X, Z, y0, 50);
        for (let i = 0; i < 9; i++) { const a = (i / 8 - 0.5) * 2.4; FX.dust(X + Math.sin(a) * 3.4, y0, Z + 1 + Math.cos(a) * 3.4, 1.9, Math.sin(a), Math.cos(a)); }
        shards(X, y0, Z + 3.5, 40);
        Sound.at('faultline_slam', X, Z, 0.8, 0.8); Sound.at('ice_hit', X, Z + 3, 1, 0.85); Sound.at('ice_grow', X, Z + 5, 1, 1.1, 0.1);
      }],
      [WAVE + 1.25, () => { b.wings.open = 0.3; Show.set('fire', 1.35, 3); Show.set('stir', 0, 1); Sound.at('fire_flare', X, Z, 0.8, 0.8); }],
      [COME, () => { b.wings.open = 0.1; b.rig.play('walk_f', { fade: 0.5, speed: 0.6 }); Show.set('fire', 1, 1); Show.set('moon', 1, 0.8); b.starTo = 1; }],
    ],
    tick(t, dt) {
      // her head comes up to them; with her wings open she looks down at them, where they are
      if (t < C.opens) b.rig.nod = lerp(BOWED, 0.08, smooth((t - HEAD) / 1.8));
      else if (t < C.named) b.rig.nod = damp0(b.rig.nod, 0.26, dt);
      // the sword: the lens beside it and a little above, looking at the middle of its length as it comes up
      if (t >= C.arm && t < C.drawn) {
        const p = b.tip(_v), q = b.base(_w), mx = lerp(q.x, p.x, 0.3), my = lerp(q.y, p.y, 0.3), mz = lerp(q.z, p.z, 0.3), k = armed ? 1 - Math.exp(-5 * dt) : 1;
        arm.set(lerp(arm.x, mx, k), lerp(arm.y, my, k), lerp(arm.z, mz, k)); armed = true;
        shots[4].from = shots[4].to = view(arm.x - 5.2, arm.y + 1.3, arm.z + 9.4, arm.x + 0.2, arm.y, arm.z, 38);
      }
      // the ice comes up: frost falls from it
      if (t > C.arm && t < LOOSE) {
        shed += dt * 46;
        for (let n = Math.floor(shed); n > 0; n--) { const p = b.tip(_v), q = b.base(_w), k = R(); FX.add.spawn(lerp(q.x, p.x, k) + RS(0.25), lerp(q.y, p.y, k), lerp(q.z, p.z, k) + RS(0.25), RS(0.3), -R(0.3, 1.6), RS(0.3), R(0.8, 1.5), R(0.018, 0.036), 1.6, 2.6, 3.6, 5, 0.6, y0); }
        shed -= Math.floor(shed);
      }
      // the sweep: frost and dust go away from it over the floor, a front of them, out to the walls on the knight's side
      const u = (t - WAVE) / 1.5;
      if (u > 0 && u < 1) {
        wave += dt * 64;
        for (let n = Math.floor(wave); n > 0; n--) {
          const a = RS(1.5), r = 3 + 30 * u + RS(1.2), x = X + Math.sin(a) * r, z = Z + 2 + Math.cos(a) * r;
          if (!nav.isGround(x, z)) continue;
          rime(x, y0 + 0.02, z, R(2.6, 4), R(9, 15), 0.95);
          if (R() < 0.3) FX.dust(x, y0, z, 1.1 * (1.2 - u), Math.sin(a), Math.cos(a));
          FX.add.spawn(x, y0 + 0.1, z, Math.sin(a) * R(2, 6), R(1, 3.5), Math.cos(a) * R(2, 6), R(0.5, 1), R(0.02, 0.045), 1.4, 2.2, 3, 9, 0.4, y0);
        }
        wave -= Math.floor(wave);
      }
      // it comes on: two steps, and stands
      if (t > COME && !came) {
        const z = Math.min(Z + MEET, b.z + 0.99 * b.rig.K * 0.6 * dt * sat((t - COME) / 0.4));
        b.put(X, z, 0);
        if (z >= Z + MEET - 0.02 || t >= CAME) { came = true; b.rig.play('idle', { fade: 0.7 }); }
      }
    },
    end(skipped) {
      if (skipped) { Sound.hush('vo_wake'); Music.skip(); }
      Input.lead = null; Input.wield = false; Show.rest();
      b.rig.turn = b.rig.nod = 0; b.wings.open = 0.1; b.put(X, Z + MEET, 0); b.star = b.starTo = 1; b.fight(1.4);
      stand(h, nav, X, kz); hold(false); FoeBar.foe = b;
    },
  };
}
const damp0 = (v: number, to: number, dt: number): number => v + (to - v) * (1 - Math.exp(-5 * dt));
/**
 * What it says, as it is written under the picture: each line's words in one or two parts, with the seconds (from the
 * line's start) at which each part is put up and taken down. (tools/voice.mjs has the same words; the seconds are
 * measured off the takes it chose.)
 */
const SAY = {
  wake: [1.6, 'Turn back, knight.', 1.8, 3.5, 'The watch is mine.'] as const,
  broken: [2.3, 'Then you will keep it with me.'] as const,
  unmade: [2.35, 'The watch is yours.'] as const,
};

// ---------------------------------------------------------------------------------------------------------- broken open
/** Seconds into the third shot at which the sword goes into the floor; how long the frost takes to cross the hall; how far it gets (m). */
const DRIVE = 1.75, FROST = 2.2, REACH = 26;
/** How far off the floor she comes when her wings are wide open (m): a little, standing in the air as she stood on the floor. */
const FLOAT = 1.25;
export function keeperBroken(b: Keeper, h: Hero, nav: NavField, S: Stage): Piece {
  const X = S.x, Z = S.z, y0 = nav.height(X, Z), kx = X, kz = Z + 12;
  b.stage(); b.rig.play('kneel_down', { at: 2.77, fade: 0 }); b.rig.update(0); b.put(X, Z, 0);
  const c = b.rig.at('head', new Vector3(), 0, 0, 0);      // (her face, as she kneels)
  b.rig.play('kneel_down', { fade: 0, travel: 0 }); b.rig.update(0); b.put(X, Z, 0);
  const shots: Shot[] = [
    // she goes down on a knee: frost is struck off her, and her light gutters
    { dur: 3, from: [X + 5, y0 + 1.7, Z + 9.6, X, y0 + 3.6, Z, 38], to: [X + 4.2, y0 + 1.2, Z + 8.4, X, y0 + 2.5, Z, 38], ease: 'out' },
    // her face, level with it: she is not done. Her head comes up
    { dur: 3.4, from: [c.x - 3.4, c.y + 0.5, c.z + 5.6, c.x, c.y - 0.1, c.z + 0.3, 24], to: [c.x - 2.6, c.y + 0.4, c.z + 4.6, c.x, c.y - 0.1, c.z + 0.3, 24], apert: 0.85, blur: 0.024 },
    // from over the knight's shoulder and above: the sword goes up, and down into the floor, and the floor of the
    // whole hall goes white outward from it, and ice stands up out of it
    { dur: 5, from: [X + 9.5, y0 + 4.6, Z + 15, X, y0 + 2.2, Z + 2, 46], to: [X + 12, y0 + 6.5, Z + 19, X, y0 + 1.6, Z + 2, 50], ease: 'out' },
    // and she comes a little way up off the floor with her wings wide open, and is let down again
    // (from one side: the sword stands up before her face)
    { dur: 4.6, from: [kx + 6.6, y0 + 2.1, kz - 1.6, X, y0 + 4.3, Z, 44], to: [kx + 6, y0 + 2.3, kz - 0.6, X, y0 + 5, Z, 44] },
    { dur: 2.4, from: [kx + 1.4, y0 + 2.4, kz + 4.4, X, y0 + 4, Z, 46], to: [kx + 1.2, y0 + 2.3, kz + 4, X, y0 + 4, Z, 46] },
  ];
  const T = [0]; for (const s of shots) T.push(T[T.length - 1] + s.dur);
  const HIT = T[2] + DRIVE, UP = T[3] + 0.2, DROP = T[3] + 3.3, at = { x: X, z: Z + 4.6 };
  let front = 0, mote = 0, down = false;
  return {
    shots, land: 2.2,
    lines: [[T[1] + 0.9, T[1] + 0.9 + SAY.broken[0], SAY.broken[1]]],
    begin() { Music.cue('broken', { low: 1, top: 1 }); stand(h, nav, kx, kz); hold(true); b.star = b.starTo = 0.5; b.wings.open = 0.1; b.wings.beat(1); spit(b, 40); Sound.at('mech_break', X, Z, 1, 0.6); SHAKE.add(0.3); Show.set('fire', 0.55, 3); },
    cues: [
      [T[0] + 1.3, () => spit(b, 16)],
      [T[1] + 0.9, () => { Sound.say('vo_broken'); }],
      [T[0] + 2.1, () => { FX.dustRing(X, y0, Z + 1.5, 1.1, 10, 1.3); Sound.at('giant_step', X, Z, 0.9, 0.7); }],
      [T[1] + 0.8, () => { b.starTo = 3; b.wings.open = 0.4; Sound.at('star_gather', X, Z, 0.8, 0.45); Show.set('moon', 1.5, 1); }],
      [T[2], () => { b.bite = 0.8; b.rig.play('cast', { at: 1.2, fade: 0.45, speed: 0.72, travel: 0 }); Sound.at('mangle_alert', X, Z, 0.8, 0.45); }],
      [HIT, () => {
        // the sword is in the floor (where its point actually is)
        const p = b.tip(_v), px = at.x = nav.isGround(p.x, p.z) ? p.x : X, pz = at.z = nav.isGround(p.x, p.z) ? p.z : Z + 4.6;
        FX.dustRing(px, y0, pz, 1.4, 22, 2.1); FX.dustRing(px, y0, pz, 3.2, 16, 1.4); shards(px, y0, pz, 70);
        FX.sparks(px, y0 + 0.2, pz, 0, 1, 0, 50, 13, 1, y0, 1.1, [1.5, 2.1, 2.7]);
        rime(px, y0 + 0.02, pz, 7, 16, 1);
        Sound.at('faultline_slam', px, pz, 1, 0.7); Sound.at('ice_hit', px, pz, 1, 0.8); Sound.at('ice_grow', px, pz, 1, 0.85, 0.12);
        SHAKE.add(0.9); b.rig.speed = 0.5;
        // the hall answers: what hangs in it starts, grit comes down, and the fires are laid low as the frost reaches them
        Show.set('stir', 1, 8); Show.set('open', 0.3, 10); grit(X, Z, y0, 110);
        // and stands up out of it in two rounds, well clear of where the knight is
        for (let i = 0; i < 5; i++) { const a = 0.9 + (i / 5) * TAU; b.frost.erupt(px + Math.sin(a) * 6.2, pz + Math.cos(a) * 6.2 - 2, 0.2 + i * 0.07, R(0.8, 1)); }
        for (let i = 0; i < 7; i++) { const a = 0.45 + (i / 7) * TAU, x = X + Math.sin(a) * 13, z = Z + Math.cos(a) * 13; if (Math.hypot(x - kx, z - kz) > 5) b.frost.erupt(x, z, 0.75 + i * 0.06, R(0.95, 1.25)); }
      }],
      [HIT + 0.35, () => { Show.set('open', 0, 1.6); }],
      [HIT + 0.8, () => { Show.set('fire', 0.05, 6); Show.set('stir', 0.3, 1.2); }],
      [UP, () => { b.bite = 0; b.wings.open = 1; b.wings.beat(1); b.rig.play('powerup', { at: 0.5, fade: 1.1, speed: 0.55, travel: 0, rise: 0 }); Sound.at('skybreak_launch', X, Z, 0.8, 0.45); Show.set('moon', 2, 1.2); Show.set('stir', 0.7, 2); }],
      [DROP, () => { b.wings.beat(0.7); Sound.at('skybreak_dive', X, Z, 0.8, 0.7); }],
    ],
    tick(t, dt) {
      // her light: guttering, then more than it was
      if (t < T[1] + 0.8) b.star = b.starTo = 0.3 + 0.35 * Math.abs(Math.sin(t * 23) * Math.sin(t * 7.1));
      // the frost: a front going out over the floor from where the sword went in
      const u = (t - HIT) / FROST;
      if (u > 0 && u < 1) {
        front += dt * 34;
        for (let n = Math.floor(front); n > 0; n--) { const a = R(TAU), r = 4 + REACH * (1 - (1 - u) * (1 - u)) + RS(1.6), x = at.x + Math.sin(a) * r, z = at.z + Math.cos(a) * r; if (nav.isGround(x, z)) { rime(x, y0 + 0.02, z, R(2.4, 3.8), R(12, 20), 0.85); if (R() < 0.5) FX.add.spawn(x, y0 + 0.1, z, RS(0.6), R(0.6, 2.2), RS(0.6), R(0.8, 1.6), R(0.02, 0.04), 1.2, 1.9, 2.6, -0.3, 0.6, -1e3); } }
        front -= Math.floor(front);
      }
      // off the floor, and down
      if (t >= UP && t < DROP) {
        b.lift = FLOAT * smooth((t - UP) / 1.7) + 0.09 * Math.sin((t - UP) * 2.4) * sat((t - UP) / 1.2);
        mote += dt * 46;
        for (let n = Math.floor(mote); n > 0; n--) { const a = R(TAU), r = R(1, 6.5); FX.add.spawn(X + Math.sin(a) * r, y0 + R(0, 0.4), Z + Math.cos(a) * r, 0, R(1.2, 4.5), 0, R(0.9, 1.9), R(0.025, 0.05), 1.6, 2.6, 3.6, -0.5, 0.2, -1e3); }
        mote -= Math.floor(mote);
      } else if (t >= DROP && !down) {
        b.lift = Math.max(0, b.lift - dt * FLOAT / 0.16);
        if (b.lift <= 0) {
          down = true; b.rig.play('idle', { fade: 0.5 });
          FX.dustRing(X, y0, Z, 1.6, 22, 2); FX.dustRing(X, y0, Z, 3.4, 14, 1.3); shards(X, y0, Z, 30, 0.8);
          rime(X, y0 + 0.02, Z, 5, 14, 1); Sound.at('brute_slam', X, Z, 1, 0.7); SHAKE.add(0.7);
          Show.set('stir', 1, 9); Show.set('fire', 0.5, 1.2); Show.set('moon', 1.3, 1); grit(X, Z, y0, 70);
        }
      }
    },
    end(skipped) {
      if (skipped) { Sound.hush('vo_broken'); Music.skip(); }
      b.lift = 0; b.bite = 0; b.wings.open = 1; b.put(X, Z, 0); b.phase = 2; b.star = b.starTo = 1.7; b.fight(1.2);
      stand(h, nav, kx, kz); hold(false); FoeBar.foe = b;
      // (for as long as she is broken open the hall is colder: its fires burn at half, and there is more of the moon in it)
      Show.rest(); chill();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------- unmade
/** Seconds into the third shot: the light stands up, the taking apart starts and how long it takes; the light goes. And half its width and height (m). */
const LIGHT = 0.5, APART = 1.2, TAKES = 4.3, LEFT = 6.4, WIDE = 1.5, HIGH = 24;
/** How fast the capture of her fall is played, and when in the scene her knees meet the floor (s). */
const SLOW = 0.9, KNEES = 2.9;
export function keeperUnmade(b: Keeper, h: Hero, nav: NavField, S: Stage): Piece {
  const X = S.x, Z = S.z, y0 = nav.height(X, Z), kx = X, kz = Z + 12;
  b.stage(); b.rig.play('death_knees2', { fade: 0, speed: SLOW, travel: 0 }); b.rig.update(0); b.put(X, Z, 0);
  // (the last shot is of what she leaves: where that is, is not known until it is left)
  const last: number[][] = [[X - 1, y0 + 0.7, Z + 7, X - 2, y0 + 2.3, Z + 2, 30], [X - 1.6, y0 + 0.8, Z + 7.4, X - 2, y0 + 2.3, Z + 2, 30]];
  const aim = (): void => {
    const sx = b.stood.x, sz = b.stood.z;
    last[0] = [sx + 6.4, y0 + 1.3, sz + 12, sx - 0.4, y0 + 3.1, sz - 1, 38]; last[1] = [sx + 5.2, y0 + 1.5, sz + 13, sx - 0.4, y0 + 3.3, sz - 1, 38];
    shots[3].from = last[0] as unknown as View; shots[3].to = last[1] as unknown as View;
  };
  const shots: Shot[] = [
    // she has been given more than she can take: the blow takes the sword out of her hand, and it comes down point
    // first and stands in the floor beside her; reeling, her knees give; her light will not stay lit
    { dur: 3.6, from: [X + 5.6, y0 + 2.2, Z + 9.6, X, y0 + 3.8, Z + 0.5, 40], to: [X + 4.6, y0 + 1.3, Z + 8.6, X, y0 + 2.5, Z + 1, 40], ease: 'out' },
    // near, at the height of her mask, from before her right hand: on her knees beside the sword that stands in the
    // floor, she says what she has to, and her head goes down (a portrait: the hall behind the two of them is soft)
    { dur: 3.4, from: [X - 4.6, y0 + 4.5, Z + 7.8, X - 1.15, y0 + 3.85, Z + 0.2, 34], to: [X - 3.9, y0 + 4.3, Z + 8.1, X - 1.15, y0 + 3.7, Z + 0.2, 34], apert: 1.2, blur: 0.024 },
    // from beside the knight: a line of light stands up out of her into the dark over the hall, and she is taken apart
    // under it; the lens goes up the line with what is taken
    { dur: 7, from: [X + 3.4, y0 + 0.95, Z + 8.6, X, y0 + 3.1, Z, 42], to: [X + 2.6, y0 + 0.7, Z + 13, X, y0 + 6.2, Z, 50] },
    // what she leaves: the sword stood in the floor, before the stone knight and his
    { dur: 5.6, from: last[0] as unknown as View, to: last[1] as unknown as View, apert: 0.07, enter: aim },
    { dur: 2.6, from: [kx + 1.4, y0 + 2.4, kz + 4.4, X, y0 + 3, Z, 46], to: [kx + 1.2, y0 + 2.3, kz + 4, X, y0 + 3, Z, 46] },
  ];
  const T = [0]; for (const s of shots) T.push(T[T.length - 1] + s.dur);
  const T2 = T[2];
  let beam: Fx | null = null, shed = 0, knelt = false;
  /** how much of it has been taken apart, `t` seconds in (knelt, it only comes two thirds of the way up its own height) */
  const gone = (t: number): number => { const u = sat((t - T2 - APART) / TAKES); return u <= 0 ? 0 : lerp(0.24, 1, u); };
  return {
    shots, land: 2.4,
    title: { from: T[3] + 1.1, to: T[3] + 5.2, head: 'Vigil Ended', sub: '' },
    lines: [[T[1] + 0.9, T[1] + 0.9 + SAY.unmade[0], SAY.unmade[1]]],
    begin() { b.carry(); Music.cue('unmade', { air: 1, tune: 1, nave: 0.5 }); stand(h, nav, kx, kz); hold(true); FoeBar.foe = null; b.star = b.starTo = 0.6; b.wings.open = 0.3; b.wings.beat(1); spit(b, 50); Sound.at('mech_break', X, Z, 1, 0.5); SHAKE.add(0.35); Show.set('fire', 0.4, 2); Show.set('moon', 1.2, 1); },
    cues: [
      [1.1, () => spit(b, 18)],
      [2.29 / SLOW, () => { knelt = true; b.wings.open = 0; b.rig.play('kneel_idle2', { fade: 0.7 }); }],
      [KNEES, () => { FX.dustRing(X, y0, Z + 1.5, 1.2, 12, 1.5); Sound.at('giant_step', X, Z, 1, 0.6); SHAKE.add(0.3); spit(b, 14); }],
      [T[1] + 0.9, () => { Sound.say('vo_unmade'); }],
      [T2 + LIGHT, () => {
        const p = b.rig.at('torso', _v, 0, 0.2, 0);
        beam = VFX.spawn('arrive', p.x, y0 + HIGH, p.z, 0, WIDE, HIGH, WIDE, LEFT - LIGHT + 0.8);
        b.starTo = 3.2; Sound.at('star_gather', X, Z, 0.8, 0.6);
        // the hall lets go with it: the moon comes up in its air, its fires stand, and what hangs in it starts
        Show.set('moon', 2.1, 1.1); Show.set('fire', 1.7, 2.5); Show.set('stir', 0.8, 2); Show.set('open', 0.25, 1.5);
      }],
      [T2 + APART + TAKES, () => { Sound.at('aegis', X, Z, 0.5, 0.6); grit(X, Z, y0, 90); Show.set('open', 0, 1); Show.set('stir', 0, 0.8); Show.set('fire', 1, 0.8); }],
      [T2 + LEFT, () => { Show.set('moon', 1.3, 0.6); }],
    ],
    tick(t, dt) {
      b.ending(t);
      const q = t - T2, k = gone(t);
      if (t < T2 + LIGHT) b.star = b.starTo = 0.25 + 0.5 * Math.abs(Math.sin(t * 19) * Math.sin(t * 6.3)) * sat(1 - t / (T2 + LIGHT) * 0.5);
      uBoss.value.x = k;
      if (beam && beam.live) {
        const on = sat((q - LIGHT) / 0.4) * sat((LEFT + 0.7 - q) / 0.7), p = b.rig.at('torso', _v, 0, 0.2, 0);
        // (where it is being taken apart: the line is brightest there)
        const work = uBoss.value.z * (1.04 - k * 1.46);
        beam.u.uK.value.set(on * (0.8 + 0.2 * Math.sin(q * 29)), clamp(work, 0, 9), 0, 0);
        // what goes up the line, and what comes off the edge of what is left
        shed += dt * 110 * on;
        for (let n = Math.floor(shed); n > 0; n--) {
          const a = R(TAU), r = R(0.1, 1.1);
          FX.add.spawn(p.x + Math.cos(a) * r, y0 + R(0.5, 7), p.z + Math.sin(a) * r, 0, R(8, 16), 0, R(0.4, 0.8), R(0.025, 0.05), 2.2, 4.6, 8, 0, 0, -1e3);
        }
        shed -= Math.floor(shed);
        if (k > 0.24 && k < 1 && work > 0.2) for (let n = FX.n(4); n > 0; n--) {
          const a = R(TAU), c = Math.cos(a), s = Math.sin(a), r = R(0.4, 1.6);
          FX.add.spawn(p.x + c * r, y0 + work + RS(0.15), p.z + s * r, c * R(0.5, 2.4), R(0.5, 3), s * R(0.5, 2.4), R(0.4, 0.9), R(0.03, 0.05), 2.4, 5, 8.5, -1, 1.2, -1e3);
        }
      }
      void knelt;
    },
    end(skipped) {
      if (skipped) { Sound.hush('vo_unmade'); Music.skip(); }
      if (beam && beam.live) VFX.kill(beam);
      uBoss.value.x = 1; b.plant(); b.finish();
      stand(h, nav, kx, kz); hold(false); FoeBar.foe = null; Show.rest();
    },
  };
}
