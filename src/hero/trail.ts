// What a great blade leaves in the air as it is swung: a ribbon laid along the edge's own path, from where the blade
// actually was each frame, not from where a drawing says a swing should be. The samples are few (a swing lasts eight
// frames), so the ribbon is drawn through them as a curve; it is brightest at the tip and where it is newest, and it is
// the colour of wet steel under a storm, not of the blade's own fire. It is drawn with the rain, after the lens has put
// the far ground out of focus (a thin bright line laid over a blurred sky would be blurred away with it), so it tests
// itself against the scene's depth.
import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial, type Vector3 } from 'three';
import { additive } from '../engine/materials';
import { rainScene } from '../engine/post/pipeline';
import { CAMU } from '../engine/post/shaders';
import { uRes } from '../engine/uniforms';

/** samples kept, curve steps between two of them, seconds a stretch of ribbon lasts */
const KEEP = 18, SUB = 4, LIFE = 0.2;
const COLS = (KEEP - 1) * SUB + 1;

export class Trail {
  private s = new Float32Array(KEEP * 7);
  private n = 0;
  private pos = new Float32Array(COLS * 2 * 3);
  private uv = new Float32Array(COLS * 2 * 2);
  private geo = new BufferGeometry();
  private u = { uCol: { value: new Color(0.62, 0.76, 1) }, uGain: { value: 1 }, tDepth: CAMU.tDepth, uNear: CAMU.uNear, uFar: CAMU.uFar, uRes };
  readonly mesh: Mesh;

  constructor() {
    const idx: number[] = [];
    for (let i = 0; i < COLS - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const p = new BufferAttribute(this.pos, 3), u = new BufferAttribute(this.uv, 2);
    p.setUsage(DynamicDrawUsage); u.setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', p); this.geo.setAttribute('uv', u); this.geo.setIndex(idx); this.geo.setDrawRange(0, 0);
    this.mesh = new Mesh(this.geo, additive(new ShaderMaterial({
      uniforms: this.u, side: DoubleSide,
      vertexShader: 'varying vec2 vU; varying float vW; void main(){ vU = uv; gl_Position = projectionMatrix*viewMatrix*vec4(position, 1.); vW = gl_Position.w; }',
      // x: how old this stretch is (0 new .. 1 gone). y: across the blade (0 near the guard, 1 the tip)
      fragmentShader: `uniform vec3 uCol; uniform float uGain, uNear, uFar; uniform vec2 uRes; uniform highp sampler2D tDepth; varying vec2 vU; varying float vW;
        void main(){ float a = 1. - vU.x; if (a <= 0.) discard; float v = vU.y;
          float d = texture2D(tDepth, gl_FragCoord.xy/uRes).x; if (vW > uNear*uFar/(uFar - d*(uFar - uNear)) + .04) discard;
          float body = smoothstep(.25, 1., v); body *= body*a*a;
          float edge = smoothstep(.86, .98, v)*smoothstep(1., .98, v)*a*a;
          float lead = smoothstep(.1, 0., vU.x)*v*v;
          gl_FragColor = vec4(uCol*uGain*(body*.11 + edge*.7 + lead*.14), 1.); }`,
    })));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 14; this.mesh.visible = false;
    rainScene.add(this.mesh);
  }
  /** Nothing of the last swing is carried into the next. */
  clear(): void { this.n = 0; }
  /** Where the blade is now: near its guard, and at its tip. */
  push(base: Vector3, tip: Vector3, now: number): void {
    const s = this.s;
    if (this.n === KEEP) { s.copyWithin(0, 7); this.n--; }
    s.set([base.x, base.y, base.z, tip.x, tip.y, tip.z, now], this.n++ * 7);
  }
  /** Lay the ribbon through what is left of the samples. */
  update(now: number, gain = 1): void {
    const s = this.s;
    let first = 0;
    while (first < this.n && now - s[first * 7 + 6] > LIFE) first++;
    if (first > 1) { s.copyWithin(0, (first - 1) * 7, this.n * 7); this.n -= first - 1; }
    const n = this.n;
    if (n < 2 || now - s[(n - 1) * 7 + 6] > LIFE) { this.mesh.visible = false; if (n && now - s[(n - 1) * 7 + 6] > LIFE) this.n = 0; return; }
    const P = this.pos, U = this.uv;
    let c = 0;
    for (let i = 0; i < n - 1; i++) {
      const i0 = Math.max(0, i - 1) * 7, i1 = i * 7, i2 = (i + 1) * 7, i3 = Math.min(n - 1, i + 2) * 7, last = i === n - 2;
      for (let k = 0; k < (last ? SUB + 1 : SUB); k++) {
        const t = k / SUB, t2 = t * t, t3 = t2 * t;
        // a curve through the samples themselves (Catmull-Rom)
        const w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1, w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
        const o = c * 6;
        for (let j = 0; j < 6; j++) P[o + j] = s[i0 + j] * w0 + s[i1 + j] * w1 + s[i2 + j] * w2 + s[i3 + j] * w3;
        const age = (now - (s[i1 + 6] + (s[i2 + 6] - s[i1 + 6]) * t)) / LIFE;
        U[c * 4] = age; U[c * 4 + 1] = 0; U[c * 4 + 2] = age; U[c * 4 + 3] = 1;
        c++;
      }
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.uv.needsUpdate = true;
    this.geo.setDrawRange(0, (c - 1) * 6);
    this.u.uGain.value = gain; this.mesh.visible = true;
  }
}
