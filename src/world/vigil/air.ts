// What moves in the air of the place besides the snow coming down: all of it thin sheets.
//
// Spindrift: off every crest that stands into the wind, and off the temple's roof edges, the wind takes the loose
// snow and carries it out in a streamer that lifts, thins and falls. It comes in gusts, each crest in its own time.
// A streamer is one sheet lying along the wind, turned about the wind's line to face the eye.
//
// Ice mist: over the glacier's tongue and the snow beside it the cold lies at ankle height, in rags, creeping
// downhill. Each rag is a low sheet standing on the ground, turned to face the eye; what is drawn on them is fixed to
// the ground and not to the sheets, so it is one mist and not so many cards.
import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import { softBlend } from '../../engine/materials';
import { GLSL_NOISE_TEX, STORM, uNoise, uTime } from '../../engine/uniforms';
import { vnoise } from '../../core/math';
import { B } from '../builder';
import { FACE, FLOOR, NAVE, groundY, iced, padDist } from './plan';

/** Where the top of a colossus's head is from its foot, the western one's (the eastern is its mirror): x, y, z in metres. */
const COLOSSUS_HEAD = [0, 18.8, 0.8] as const;
/** The way the wind goes (x, z): what the snow's ripples lie square to. */
export const WIND = [0.82, 0.57] as const;

const VS = /* glsl */ `attribute vec4 aAt, aAx, aK; varying vec2 vUv; varying vec4 vK; varying float vA; varying vec3 vW;
void main(){
  vec3 a = aAt.xyz, ax = aAx.xyz; float len = length(ax), u = position.x + .5, v = position.y;
  vec3 mid = a + ax*.5, toEye = cameraPosition - mid; float dist = length(toEye);
  vec3 side = normalize(cross(ax, toEye));
  // (a streamer is narrow where it leaves the crest, and lifts off it before it falls)
  float wide = aAx.w*(aK.x < .5 ? .28 + .72*u : 1.);
  vec3 wp = a + ax*u + side*(v*wide) + vec3(0., aK.x < .5 ? (u*(1. - u)*1.2 - u*u*.55)*len*.15 : 0., 0.);
  vUv = vec2(u, v + .5); vK = vec4(aK.x, aAt.w, aK.y, len/max(aAx.w, .01)); vW = wp;
  // nothing of it against the lens, and nothing far off
  vA = smoothstep(.7, 3.2, dist)*smoothstep(aK.z, aK.z*.6, dist);
  gl_Position = projectionMatrix*viewMatrix*vec4(wp, 1.);
}`;
const FS = /* glsl */ `uniform float uTime; uniform vec3 uKeyDir, uCol; varying vec2 vUv; varying vec4 vK; varying float vA; varying vec3 vW;
${GLSL_NOISE_TEX}
void main(){
  float sd = vK.y, a;
  if (vK.x < .5){
    // it comes in gusts, and is torn along the wind into threads
    float gust = smoothstep(.4, .72, fn(vec2(uTime*.1 + sd*13., sd*7.)))*(.55 + .45*fn(vec2(uTime*.6 + sd*3., sd*3.)));
    float u = vUv.x, v = vUv.y - .5;
    float n = fn(vec2(u*vK.w*.45 - uTime*1.5, v*3. + sd*9.))*.6 + fn(vec2(u*vK.w*1.2 - uTime*2.7, v*7. + sd*4.))*.4;
    a = smoothstep(.3, .78, n + .22*(1. - abs(v)*2.))*smoothstep(0., .1, u)*pow(1. - u, 1.25)*(1. - smoothstep(.18, .5, abs(v)))*gust;
  } else {
    vec2 q = vW.xz*.15 + vec2(uTime*.021, -uTime*.012);
    float n = fn(q + sd*.3)*.58 + fn(q*2.7 - vec2(uTime*.03, 0.))*.42, h = vUv.x;
    a = smoothstep(.36, .8, n)*smoothstep(0., .24, h)*smoothstep(1., .3, h)*(1. - smoothstep(.24, .5, abs(vUv.y - .5)));
  }
  a *= vA*vK.z; if (a < .004) discard;
  // what the world overhead lights through it shows brighter than what it lights from this side
  gl_FragColor = vec4(uCol*(.5 + 1.7*pow(max(dot(normalize(vW - cameraPosition), uKeyDir), 0.), 3.)), a);
}`;

export const Air = {
  mesh: null as Mesh | null,
  init(): void {
    const at: number[] = [], ax: number[] = [], kk: number[] = [];
    let n = 0;
    const rnd = (k: number): number => vnoise(n * 3.71 + k * 9.3, k * 1.7 + n * 0.57, 91);
    /** a streamer off (x, y, z): how long, how wide, how thick */
    const drift = (x: number, y: number, z: number, len: number, wide: number, gain: number): void => {
      at.push(x, y, z, rnd(1)); ax.push(WIND[0] * len, 0, WIND[1] * len, wide); kk.push(0, gain, 170, 0); n++;
    };
    // ---- the mountain's crests: wherever the ground stands above the line through what is upwind and downwind of it, and falls away in the lee
    const cand: Array<[number, number, number, number]> = [];
    for (let z = -112; z <= 92; z += 2.5) for (let x = -56; x <= 60; x += 2.5) {
      const d = padDist(x, z); if (d < 2.5 || d > 48) continue;
      const h = groundY(x, z), up = groundY(x - WIND[0] * 3, z - WIND[1] * 3), dn = groundY(x + WIND[0] * 3, z + WIND[1] * 3);
      if (2 * h - up - dn > 0.55 && dn < h - 0.35) cand.push([2 * h - up - dn, x, h, z]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    const took: Array<[number, number]> = [];
    for (const c of cand) {
      if (took.length >= 44) break;
      if (took.some((t) => Math.hypot(t[0] - c[1], t[1] - c[3]) < 6.5)) continue;
      took.push([c[1], c[3]]); drift(c[1], c[2] + 0.12, c[3], 5 + 4 * rnd(2), 1.3 + 1.2 * rnd(3), 0.5 + 0.25 * rnd(4));
    }
    // ---- the temple. The wind comes over it from the north-west, so what it takes it takes off the edges in the lee:
    // the eastern rake of the gable, the roof's ridge behind it, the two colossi's heads. Each starts on the stone it
    // comes off (one hung in the air beside a roof is a rag on a string), and against the sky each is broad and thin,
    // a plume: a narrow one up there is a bright line and nothing like snow.
    for (const x of [3.4, 8, 12.4]) drift(x, FLOOR + 35.3 - 0.87 * x, FACE.z1 - 0.3, 6 + 2 * rnd(2), 4.4, 0.34);
    for (let z = FACE.z0 - 13; z > NAVE.z0 + 2; z -= 10) drift(0.3, FLOOR + NAVE.top + 0.1, z, 7 + 2 * rnd(2), 5, 0.3);
    for (const s of [-1, 1]) drift(s * 16.5 + COLOSSUS_HEAD[0] * s, FLOOR + COLOSSUS_HEAD[1], -94 + COLOSSUS_HEAD[2], 4.5, 2.8, 0.32);
    // ---- the glacier's cold: rags of it standing on the ice and on the snow to either side
    for (let z = -64; z <= -26; z += 2.3) for (let x = -44; x <= 46; x += 2.3) {
      const jx = x + (vnoise(x * 1.31, z * 0.77, 92) - 0.5) * 2.2, jz = z + (vnoise(x * 0.57, z * 1.91, 93) - 0.5) * 2.2;
      const ic = Math.max(iced(jx, jz), 0.7 * iced(jx + 3, jz + 2), 0.7 * iced(jx - 3, jz - 2));
      if (ic < 0.3 || vnoise(x * 0.43 + 5, z * 0.43, 94) > 0.4 + 0.5 * ic) continue;
      at.push(jx, groundY(jx, jz) + 0.02, jz, rnd(1)); ax.push(0, 0.5 + 0.4 * rnd(2), 0, 5.5 + 4 * rnd(3)); kk.push(1, 0.3 + 0.2 * rnd(4), 85, 0); n++;
    }
    this.mesh?.removeFromParent();
    const quad = new PlaneGeometry(1, 1), g = new InstancedBufferGeometry();
    g.setAttribute('position', quad.attributes.position); g.setIndex(quad.index);
    g.setAttribute('aAt', new InstancedBufferAttribute(new Float32Array(at), 4)); g.setAttribute('aAx', new InstancedBufferAttribute(new Float32Array(ax), 4)); g.setAttribute('aK', new InstancedBufferAttribute(new Float32Array(kk), 4));
    g.instanceCount = n;
    const m = softBlend(new ShaderMaterial({ uniforms: { uTime, tNoise: uNoise, uKeyDir: STORM.uKeyDir, uCol: { value: new Vector3(0.105, 0.13, 0.175) } }, vertexShader: VS, fragmentShader: FS }));
    m.side = 2;
    this.mesh = new Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 11;
    B.group.add(this.mesh);
    console.info(`[vigil] air: ${took.length} crests, ${n} sheets`);
  },
};
