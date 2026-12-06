// The motes in the temple's air: fine snow that came in by the breach, and the dust of the fall. They sink, slowly, and
// wander as they sink. In the dark they are next to nothing; where the moon's light crosses them they are that light
// made visible, every one a spark. The moon's own shadow says which: a mote behind a hanging stone is dark, and as it
// sinks out from behind the stone it comes on.
// (They were first made to hang still, as the masonry does. Still, they read as a picture that had stopped.)
import { BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial } from 'three';
import { additive } from '../../engine/materials';
import { CAMU, VOLU } from '../../engine/post/shaders';
import { uRes, uTime } from '../../engine/uniforms';
import { B } from '../builder';
import { EYE_Y, FLOOR, HALL, KEY, NAVE } from './plan';
import { BREACH, MOONWIN, RENT, breached, rentAt, vaultY } from './shell';

const VS = /* glsl */ `attribute vec4 aK; uniform float uTime, uShadowOn; uniform vec2 uRes, uTan; uniform highp sampler2DShadow tShadow; uniform mat4 uShadowMat; uniform vec3 uCol, uDim;
varying vec3 vC;
void main(){
  vec3 p = position; float ph = aK.y*6.2832;
  // each sinks through its own few metres and comes round again at the top of them (faint at both ends, so that none is
  // seen to come or go), and none goes under the floor it is over
  float lo = max(p.y - 3., aK.w + .15), span = p.y + 3. - lo, fall = fract(aK.y*5.3 + uTime*(.1 + .22*fract(aK.y*7.31))/span);
  p.y = lo + span*(1. - fall);
  // and wanders as it sinks, as a mote does in the slow air of a room
  p.xz += vec2(sin(uTime*.19 + ph + p.y*.7), cos(uTime*.15 + ph*1.7 + p.y*.55))*.3 + vec2(sin(uTime*.61 + ph*2.3), cos(uTime*.53 + ph*3.1))*.06;
  float ends = smoothstep(0., .12, fall)*smoothstep(1., .88, fall);
  vec4 mv = viewMatrix*vec4(p, 1.); float dist = -mv.z, lit = 1.;
  if (uShadowOn > .5){ vec4 sc = uShadowMat*vec4(p, 1.); vec3 s3 = sc.xyz/sc.w;
    if (s3.x > 0. && s3.x < 1. && s3.y > 0. && s3.y < 1. && s3.z < 1.) lit = texture(tShadow, vec3(s3.xy, s3.z - .0015)); }
  float px = aK.x*uRes.y*.5/(uTan.y*max(dist, .1));
  // (a flake too small to draw is drawn a pixel and a half across, and fainter by as much)
  float fade = min(1., px/1.5); fade *= fade;
  // it turns, and catches the light by turns
  float tw = .5 + .5*sin(uTime*aK.z + ph*3.1);
  vC = mix(uDim, uCol*(.35 + .65*tw*tw), lit)*fade*ends*smoothstep(.5, 1.6, dist)*smoothstep(110., 70., dist);
  gl_PointSize = clamp(px, 1.5, 16.); gl_Position = projectionMatrix*mv;
}`;
const FS = /* glsl */ `varying vec3 vC;
void main(){ float d = length(gl_PointCoord - .5)*2.; gl_FragColor = vec4(vC*smoothstep(1., .2, d), 1.); }`;

export const Still = {
  mesh: null as Points | null,
  init(): void {
    const pos: number[] = [], kk: number[] = [];
    let n = 0;
    const rnd = (k: number): number => { const v = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    /** a mote at (x, y, z), over a floor at `fy` */
    const put = (x: number, y: number, z: number, fy: number): void => { pos.push(x, y, z); kk.push(0.022 + 0.03 * rnd(7) * rnd(8), rnd(9), 0.5 + 1.6 * rnd(10), fy); };
    const kh = Math.hypot(KEY[0], KEY[2]), mx = KEY[0] / kh, mz = KEY[2] / kh;
    // ---- the hall: most of it in the way the moon's light takes from the breach to the floor
    for (let tries = 0, made = 0; tries < 60000 && made < 5600; tries++) {
      n++;
      const h = BREACH.lip + rnd(1) * (EYE_Y - BREACH.lip), u = BREACH.u0 + (rnd(2) - 0.5) * 36;
      const rs = h < HALL.spring ? HALL.r : HALL.r * Math.cos(Math.asin(Math.min(0.999, (h - HALL.spring) / HALL.rise)));
      if (Math.abs(u) > rs - 0.5) continue;
      const v = Math.sqrt(rs * rs - u * u), x = HALL.x + v * mx + u * mz, z = HALL.z + v * mz - u * mx;
      if (!breached(x, z, h)) continue;
      const t = rnd(3) * (h / KEY[1]), px = x - KEY[0] * t, py = h - KEY[1] * t, pz = z - KEY[2] * t;
      if (py < 0.2 || Math.hypot(px - HALL.x, pz - HALL.z) > HALL.r - 1.5) continue;
      put(px, HALL.y + py, pz, HALL.y); made++;
    }
    for (let k = 0; k < 1500; k++) { n++; const a = rnd(1) * 6.2832, r = Math.sqrt(rnd(2)) * (HALL.r - 3); put(HALL.x + Math.sin(a) * r, HALL.y + 0.3 + 26 * rnd(3) * rnd(4), HALL.z + Math.cos(a) * r, HALL.y); }
    // ---- the nave: under the hole in its vault, down the moon's line to the floor; in the lancets' beams; and a little everywhere
    for (let tries = 0, made = 0; tries < 20000 && made < 1100; tries++) {
      n++;
      const x = RENT.x + (rnd(1) - 0.5) * 2 * RENT.rx, z = RENT.z + (rnd(2) - 0.5) * 2 * RENT.rz;
      if (!rentAt(x, z)) continue;
      const y = vaultY(x) + 1.5, t = rnd(3) * ((y - FLOOR) / KEY[1]), px = x - KEY[0] * t, pz = z - KEY[2] * t;
      if (Math.abs(px) > NAVE.x1 - 0.4) continue;
      put(px, y - KEY[1] * t, pz, FLOOR); made++;
    }
    for (const [zc, hw] of MOONWIN.at) for (let k = 0; k < 330; k++) {
      n++;
      const y = FLOOR + MOONWIN.sill + rnd(1) * (MOONWIN.head - MOONWIN.sill), z = zc + (rnd(2) - 0.5) * 2 * hw, t = rnd(3) * ((y - FLOOR) / KEY[1]);
      put(NAVE.x0 - KEY[0] * t, y - KEY[1] * t, z - KEY[2] * t, FLOOR);
    }
    for (let k = 0; k < 700; k++) { n++; put(NAVE.x0 + 1 + rnd(1) * (NAVE.x1 - NAVE.x0 - 2), FLOOR + 0.3 + 15 * rnd(2) * rnd(3), NAVE.z0 + 1 + rnd(4) * (NAVE.z1 - NAVE.z0 - 2), FLOOR); }

    this.mesh?.removeFromParent();
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('aK', new BufferAttribute(new Float32Array(kk), 4));
    const m = additive(new ShaderMaterial({
      uniforms: { uTime, uRes, uTan: CAMU.uTan, tShadow: VOLU.tShadow, uShadowMat: VOLU.uShadowMat, uShadowOn: VOLU.uShadowOn, uCol: { value: new Color(0.42, 0.54, 0.8) }, uDim: { value: new Color(0.008, 0.011, 0.017) } },
      vertexShader: VS, fragmentShader: FS,
    }));
    this.mesh = new Points(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 12;
    B.group.add(this.mesh);
    console.info(`[vigil] motes: ${pos.length / 3}`);
  },
};
