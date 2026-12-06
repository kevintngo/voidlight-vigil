// The storm overhead, and what it does to everything under it. One place decides the weather each frame (which way the
// wind blows and how hard, how heavily it is raining, where the clouds have got to, whether the sky has just broken)
// and writes it where every shader that answers the weather reads it (engine/uniforms.ts: STORM). The light is the
// storm's too: a cold key through a break in the cloud, low and ahead, so that rain stands between it and the eye;
// almost nothing from the rest of the sky; and for a tenth of a second at a time, lightning, which outshines both and
// throws every shadow a new way.
import { Color, Vector3 } from 'three';
import { R, RS, TAU, clamp, damp, vnoise } from '../core/math';
import { Lights } from '../engine/lights';
import { Q, scene } from '../engine/post/pipeline';
import { GRADEU } from '../engine/post/shaders';
import { SQUALL, STORM } from '../engine/uniforms';
import { CAM, SHAKE } from '../engine/view';
import { Rain } from './rain';

interface Pulse { t: number; a: number; tau: number }
const FLASH_COL = new Color(0.72, 0.82, 1);
const _d = new Vector3();

export const Storm = {
  t: 0,
  /** the way to the break in the cloud, and the light that comes through it: on surfaces, and as the air and the rain see it */
  key: new Vector3(-0.42, 0.5, -0.76).normalize(),
  keyCol: new Color(0.6, 0.7, 0.92), keyI: 2.1,
  airKey: new Color(0.03, 0.04, 0.064),
  fog: new Color(0.0105, 0.0145, 0.023),
  glow: new Color(0.3, 0.38, 0.6),
  /** what the rest of the sky gives: the hemisphere's strength, and how much of itself the sky lends to what mirrors it */
  hemiI: 0.42, env: 0.5,
  hemiSky: new Color(0.3, 0.36, 0.5), hemiGround: new Color(0.09, 0.085, 0.09),
  /** how wet everything is, 0..1 (a place under snow is dry: 0) */
  wet: 1,
  /** what falls is snow: it comes down slowly and the wind has its way with it, and no rain comes with a squall */
  snow: false,
  /** the wind's bearing (rad) and how hard it blows now */
  bearing: 0.96, gust: 1,
  /** how hard it rains with no squall on it, 0..1: barely. The ground is wet through and the air is clear; a few
   *  drops come down through it, and more only when a gust or a spell brings them */
  base: 0.08,
  // ---- lightning
  /** when the sky next breaks (s), the strokes of the break that is on, how much light they give now */
  next: 7, pulses: [] as Pulse[], flash: 0,
  dir: new Vector3(0, 0.5, -1).normalize(), power: 1, seed: 1, fork: 1,
  thunderAt: -1, near: 0,
  /** told when the thunder of a stroke arrives: how near it was (0..1) and where (-1 left .. 1 right) */
  onThunder: null as ((near: number, pan: number) => void) | null,
  /** development: no lightning of its own */
  calm: false,

  init(): void {
    this.t = 0; this.next = R(5, 9); this.pulses.length = 0; this.flash = 0;
    STORM.uKeyDir.value.copy(this.key); STORM.uKeyCol.value.copy(this.airKey); STORM.uFogCol.value.copy(this.fog); STORM.uSkyGlow.value.copy(this.glow);
    // (the rain is as it will be from the first frame: it does not open on a downpour and thin out)
    STORM.uWet.value = this.wet; STORM.uRain.value = this.base;
    Lights.hemi.color.copy(this.hemiSky); Lights.hemi.groundColor.copy(this.hemiGround);
    this.update(0);
  },

  /** The sky breaks: toward `az` at `el` above the level (both rad), or somewhere of its own choosing, mostly where the eye is turned. */
  strike(az?: number, el?: number, near = R()): void {
    const a = az ?? (R() < 0.7 ? CAM.yaw + RS(1.05) : R(TAU)), e = el ?? R(0.2, 0.5);
    this.dir.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    this.near = near; this.power = 0.45 + 0.95 * near; this.fork = R() < 0.75 ? 1 : 0; this.seed = 1 + Math.floor(R(57));
    // a stroke is several, a few hundredths of a second apart; the last one lingers
    const n = 2 + Math.floor(R(3.99));
    let tt = this.t;
    this.pulses.length = 0;
    for (let i = 0; i < n; i++) { this.pulses.push({ t: tt, a: i === 0 ? 1 : R(0.35, 0.95), tau: i === n - 1 ? R(0.13, 0.26) : R(0.03, 0.07) }); tt += R(0.05, 0.16); }
    // sound comes after light, by how far off it was
    this.thunderAt = this.t + 0.22 + (1 - near) * 2.8;
  },

  update(dt: number): void {
    const t = (this.t += dt);
    // ---- wind: it backs and veers a little, and comes in gusts
    const ang = this.bearing + 0.3 * Math.sin(t * 0.043) + 0.16 * Math.sin(t * 0.117 + 1.7);
    const g = 0.72 + 1.05 * Math.pow(vnoise(t * 0.21, 3.7), 1.6);
    this.gust = damp(this.gust, g, 1.4, dt);
    const wx = Math.sin(ang), wz = Math.cos(ang), w = this.gust;
    STORM.uWind.value.set(wx, 0, wz, w);
    STORM.uDrift.value.x += wx * w * 3.3 * dt; STORM.uDrift.value.y += wz * w * 3.3 * dt;
    STORM.uCloud.value.x += wx * w * 0.017 * dt; STORM.uCloud.value.y += wz * w * 0.017 * dt;
    // ---- rain: squalls walk through, a gust drives it harder, and a storm the knight has called thickens it
    SQUALL.rain = Math.max(0, SQUALL.rain - dt * 0.7);
    const want = this.snow ? 0 : clamp(this.base * (1 + 0.5 * (vnoise(t * 0.06, 9.3) - 0.5) * 2 + 0.35 * (w - 1)) + 0.4 * SQUALL.rain, 0, 1.4);
    STORM.uRain.value = damp(STORM.uRain.value, want, 1.2, dt);
    const f = STORM.uFall.value;
    // (a thin rain is small drops, and small drops fall slowly)
    const heavy = clamp(STORM.uRain.value * 1.4, 0, 1);
    if (this.snow) f.set(damp(f.x, wx * w * 0.85, 1.2, dt), -1.25, damp(f.z, wz * w * 0.85, 1.2, dt));
    else f.set(damp(f.x, wx * w * (1.6 + 1.1 * heavy), 2.5, dt), -(6.6 + 2.8 * heavy), damp(f.z, wz * w * (1.6 + 1.1 * heavy), 2.5, dt));

    // ---- lightning
    if (!this.calm && t > this.next && dt > 0) { this.strike(); this.next = t + R(9, 22) * (1.25 - 0.4 * clamp(STORM.uRain.value, 0, 1)); }
    let F = 0, live = false;
    for (const p of this.pulses) { const u = t - p.t; if (u < 0) { live = true; continue; } const v = p.a * (u < 0.012 ? u / 0.012 : Math.exp(-(u - 0.012) / p.tau)); if (v > 0.003) live = true; F += v; }
    if (!live) this.pulses.length = 0;
    F *= this.power;
    // a bolt the knight threw lights the place as the sky's own does, from where it fell
    SQUALL.flash *= Math.exp(-dt * 9);
    if (SQUALL.flash > 0.02 && SQUALL.flash * 0.7 > F) {
      F = SQUALL.flash * 0.7; this.fork = 0;
      _d.set(SQUALL.fx - CAM.pos.x, 9, SQUALL.fz - CAM.pos.z).normalize(); this.dir.copy(_d);
    }
    this.flash = F;
    STORM.uFlashDir.value.copy(this.dir);
    STORM.uFlash.value.set(FLASH_COL.r * F, FLASH_COL.g * F, FLASH_COL.b * F, this.fork && F > 0.004 ? this.seed + Math.min(0.99, F) : 0);
    if (this.thunderAt > 0 && t >= this.thunderAt) {
      this.thunderAt = -1;
      this.onThunder?.(this.near, clamp(this.dir.x * CAM.right.x + this.dir.z * CAM.right.z, -1, 1));
      SHAKE.add(0.04 + 0.26 * this.near * this.near);
    }

    // ---- the light on things. A stroke brighter than the key takes the key's place for as long as it lasts.
    const moon = Lights.moon, fI = F * 6.5;
    if (fI > this.keyI) {
      _d.copy(this.dir); _d.y = Math.max(_d.y, 0.36); Lights.keyDir.copy(_d.normalize());
      moon.color.copy(FLASH_COL); moon.intensity = fI;
    } else { Lights.keyDir.copy(this.key); moon.color.copy(this.keyCol); moon.intensity = this.keyI; }
    Lights.hemi.intensity = this.hemiI + F * 1.5;
    scene.environmentIntensity = this.env * (1 + 3.2 * F);

    // ---- water on the lens: more of it with the face turned up into the rain, and in a gust
    GRADEU.uLens.value = damp(GRADEU.uLens.value, clamp(0.2 + 0.5 * clamp(-CAM.pitch * 1.6, 0, 1) + 0.12 * (w - 1), 0.08, 0.8) * clamp(STORM.uRain.value, 0, 1), 1.5, dt);

    Rain.setAmount(QUALITY[Math.min(Q.level, QUALITY.length - 1)]);
  },
};
/** How much of the rain each level of picture quality draws. */
const QUALITY = [0.3, 0.55, 0.8, 1, 1];
