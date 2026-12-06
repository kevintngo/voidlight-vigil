// Current jumping a gap: off the Aegis into what struck it, between the joints of a machine it is running through.
// The camera does not converge, so an arc is drawn where it is seen: both ends are carried to the picture, and a few
// strands are strung between them, each a line pushed about by noise that is thrown again thirty times a second.
import { R, RS } from '../core/math';
import { FX } from '../engine/particles';
import { FX_PARS } from './shared-glsl';
import { VFX } from './stage';

//   uCa, uCb: its ends, in the world.  uK: brightness, width (m), seed
const ARC = /* glsl */ `${FX_PARS}
float ah(float n){ return fract(sin(n*127.1)*43758.5453); }
float wob(float x, float s){ float i = floor(x), f = fract(x); f = f*f*(3. - 2.*f); return mix(ah(i + s), ah(i + 1. + s), f)*2. - 1.; }
void main(){
  vec2 uv = gl_FragCoord.xy/uRes; vec2 s, a, b; if (!segPlane(uCa, uCb, uv, s, a, b)) discard;
  float len = max(length(b - a), 1e-3); vec2 dir = (b - a)/len;
  float t = dot(s - a, dir)/len, d = dot(s - a, vec2(-dir.y, dir.x));
  if (t < -.04 || t > 1.04 || abs(d) > .7) discard;
  float tc = clamp(t, 0., 1.), za = dot(uCa - uCamPos, uCamFwd), zb = dot(uCb - uCamPos, uCamFwd);
  if (viewZ(uv) < mix(za, zb, tc) - .35) discard;
  float tick = floor(uAge*30.) + uK.z, env = sin(3.14159*tc), reach = min(len, 2.2), L = 0., core = 0.;
  for (int i = 0; i < 3; i++){
    float fi = float(i), sd = tick*7.31 + fi*31.7, x = tc*len;
    float off = (wob(x*2.1 + sd, sd)*.24 + wob(x*6.3 + sd*1.7, sd + 5.)*.1 + wob(x*17. + sd, sd + 9.)*.04)*env*(1. + fi*.7)*reach*.55;
    float dd = abs(d - off), w = uK.y*(i == 0 ? 1. : .55), k = i == 0 ? 1. : .4;
    core += exp(-dd*dd/(w*w))*k; L += w/(dd + w)*k;
  }
  float ends = smoothstep(-.04, .0, t)*(1. - smoothstep(1., 1.04, t)), fade = 1. - smoothstep(.55, 1., uAge/uLife);
  vec3 c = (vec3(.2, .62, 1.)*L*.5*(1. - smoothstep(.2, .7, abs(d))) + vec3(.85, .97, 1.)*core*3.)*uK.x*ends*fade*(.7 + .3*ah(tick));
  if (c.r + c.g + c.b < .003) discard;
  gl_FragColor = vec4(c, 1.);
}`;
VFX.make('arc', ARC, 12, 13);

/** An arc from a to b for `life` seconds; `k` is how fierce. */
export function arcBolt(ax: number, ay: number, az: number, bx: number, by: number, bz: number, life: number, k: number): void {
  const f = VFX.spawn('arc', (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, 0, Math.abs(bx - ax) / 2 + 0.9, Math.abs(by - ay) / 2 + 0.9, Math.abs(bz - az) / 2 + 0.9, life);
  f.u.uCa.value.set(ax, ay, az); f.u.uCb.value.set(bx, by, bz); f.u.uK.value.set(k * 1.6, 0.022 + 0.014 * k, R(100), 0);
  // where it lands: a hard point of light and what it burns off, not a disc
  VFX.flare(bx, by, bz, 0.8 + 0.5 * k, 0.35, 0.7, 1, 0.09, bx - ax, bz - az, 0.7);
  for (let i = 0; i < 5; i++) FX.add.spawn(bx, by, bz, RS(3), R(0.5, 4), RS(3), R(0.15, 0.4), R(0.02, 0.04), 3, 6, 10, 14, 0);
}
