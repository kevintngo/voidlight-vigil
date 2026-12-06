// How the Vigil opens: with the knight's arrival and nothing else. The foot of the mountain, seen from uphill looking
// back down the road; a column of light stands down out of the dark overhead and the knight is made in it, a block at
// a time from the feet up. Then the lens comes round behind them and is theirs.
// (It was longer once, with the road and the temple shown first. Two things it is still careful never to show: the dome
// behind the temple's front, and the snow on the trees from close by.)
import { Music } from '../../audio/music';
import { Sound } from '../../audio/sound';
import type { Piece, Shot } from '../../cine/cine';
import { R, RS, TAU, clamp } from '../../core/math';
import { FX } from '../../engine/particles';
import { Foes } from '../../foes/foes';
import { uForm } from '../../hero/form';
import type { Hero } from '../../hero/hero';
import { VFX, type Flash, type Fx } from '../../vfx/stage';
import { Show } from './show';

/** The column: half its width and half its height (m). */
const WIDE = 0.95, TALL = 24;
// Light standing down out of the sky. It is thin (a line of white with a pale sleeve round it), what comes down it
// comes down fast, and it is brightest at the height where the making is being done.
//   uK: brightness, how far up the knight is made (m above the ground)
const COLUMN = /* glsl */ `
void medium(vec3 p, out vec3 em, out vec3 sc, out vec3 ex){
  em = vec3(0.); sc = vec3(0.); ex = vec3(0.);
  float r2 = dot(p.xz, p.xz);
  if (r2 > 1.) return;
  float y = (p.y + 1.)*${TALL.toFixed(1)};
  float fall = .5 + .5*grain(vec3(p.x*5., y*.8 + uAge*17., p.z*5. + uSeed));
  float work = exp(-abs(y - uK.y)*2.4), up = 1. - smoothstep(${(TALL * 1.2).toFixed(1)}, ${(TALL * 2).toFixed(1)}, y);
  em = (vec3(.8, .94, 1.)*exp(-r2*80.)*(1.6 + 3.*work) + vec3(.22, .56, 1.)*exp(-r2*7.)*(1. - r2)*fall*(.3 + .9*work))*uK.x*smoothstep(0., .2, y)*up;
}`;
VFX.volume('arrive', COLUMN, { steps: 24, pool: 1, order: 12 });

/** Seconds: the column stands down; the making starts and how long it takes; the column goes. */
const BEAM = 1, MAKE = 3.1, MAKING = 3.8, GONE = 7.5;
const lit = (): void => {};

export function vigilOpening(h: Hero): Piece {
  const x = h.x, y = h.y, z = h.z, tall = 1.95;
  const shots: Shot[] = [
    // the foot of the mountain out of the dark: the column comes down
    { dur: 3, from: [3.2, 7.1, 19.2, x, y + 2.6, z, 40], to: [2.6, 7, 20, x, y + 2, z, 40], up: 1, ease: 'out' },
    // close, as the knight is made from the feet up: the lens rises with the making and comes round to their back
    { dur: 7.4, from: [x - 2.3, y + 0.7, z - 3, x, y + 0.85, z, 38], to: [x - 3.4, y + 1.5, z + 1.2, x, y + 1.35, z, 44], apert: 0.04 },
  ];
  let beam: Fx | null = null, lamp: Flash | null = null, shed = 0;
  const cast = (on: boolean): void => h.root.traverse((o) => { if ((o as { isMesh?: boolean }).isMesh) o.castShadow = on; });
  /** how much of the knight is there, `t` seconds in */
  const made = (t: number): number => clamp((t - MAKE) / MAKING, 0, 1);

  return {
    shots, land: 2.5,
    begin() {
      Music.cue('open', { air: 1, tune: 1 });
      h.absent = true; uForm.value.set(0, y, tall, 0); cast(false);
      for (const f of Foes.list) f.hold = true;
    },
    cues: [
      [BEAM, () => {
        // where the column comes down the air is pushed out along the ground: the snow goes with it, and the eye stops down for the light
        Show.set('gust', 1, 4); Show.set('open', -0.22, 5); FX.dustRing(x, y, z, 1.1, 16, 1.7);
        beam = VFX.spawn('arrive', x, y + TALL, z, 0, WIDE, TALL, WIDE, GONE - BEAM + 0.7);
        lamp = VFX.flash(x, y + 1.3, z, 0.55, 0.8, 1, 9, 9, GONE - BEAM + 0.7, { rise: 0.35, pow: 0.5, glow: 1.6 });
        lamp.tick = lit;
        Sound.play('warp_beam');
        FX.dust(x, y, z, 1.3, 1, 0); FX.dust(x, y, z, 1.3, -0.5, 0.87); FX.dust(x, y, z, 1.3, -0.5, -0.87);
      }],
      [MAKE, () => { h.absent = false; Show.set('gust', 0.45, 1); Sound.play('warp_make'); }],
      [MAKE + MAKING * 0.72, () => cast(true)],
      [MAKE + MAKING, () => {
        // done: one hard point of light where the helm closed, and the column lets go
        VFX.flare(x, y + tall * 0.92, z, 1.7, 0.6, 0.86, 1, 0.16, 1, 0, 0.9);
        Sound.hush('warp_make', 0.08); Sound.play('warp_lock');
        Show.set('open', 0.3, 14); Show.set('gust', 0, 0.7); FX.dustRing(x, y, z, 0.8, 12, 1.3);
      }],
      [MAKE + MAKING + 0.3, () => Show.set('open', 0, 1.6)],
    ],
    tick(t, dt) {
      const k = made(t), q = t;
      uForm.value.x = k;
      if (beam && beam.live) {
        const on = clamp((q - BEAM) / 0.3, 0, 1) * clamp((GONE + 0.6 - q) / 0.6, 0, 1);
        beam.u.uK.value.set(on * (0.85 + 0.15 * Math.sin(q * 31)), k * tall, 0, 0);
        // what comes down the column, and what is thrown off where the making is
        shed += dt * 90 * on;
        for (let n = Math.floor(shed); n > 0; n--) {
          const a = R(TAU), r = R(0.08, 0.7);
          FX.add.spawn(x + Math.cos(a) * r, y + R(2.5, 9), z + Math.sin(a) * r, 0, -R(9, 15), 0, R(0.3, 0.55), R(0.02, 0.04), 2.2, 4.6, 8, 0, 0, y + k * tall);
        }
        shed -= Math.floor(shed);
        if (k > 0 && k < 1) for (let n = FX.n(2); n > 0; n--) {
          const a = R(TAU), c = Math.cos(a), s = Math.sin(a);
          FX.add.spawn(x + c * 0.32, y + k * tall + RS(0.06), z + s * 0.32, c * R(0.5, 2.2), R(-0.2, 0.9), s * R(0.5, 2.2), R(0.25, 0.6), R(0.02, 0.035), 2.4, 5, 8.5, 3, 1.5, y);
        }
      }
    },
    end(skipped) {
      if (skipped) { Sound.hush('warp_beam'); Sound.hush('warp_make'); Music.skip(); }
      h.absent = false; uForm.value.x = 1; cast(true);
      for (const f of Foes.list) f.hold = false;
      if (beam && beam.live) VFX.kill(beam);
      if (lamp && lamp.tick === lit) lamp.age = lamp.life;
      Show.rest();
    },
  };
}
