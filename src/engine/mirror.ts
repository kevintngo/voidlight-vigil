// A floor that is a mirror: still water a finger deep over stone.
//
// The scene is drawn once more each frame from where the eye would stand if it were under the floor looking up (its
// reflection in the floor's plane), into a picture of its own; the floor's surface then shows that picture where it
// lies, by how glancing the eye's look at it is. Screen-space reflection, which the wet ground out of doors uses, can
// only give back what is already in the picture: a floor at the hero's feet mirrors what is over the top of it (a
// vault, a moon, the heads of columns), and that is the whole of what a mirror floor is for.
//
// What keeps it cheap: the picture is half the size each way, and only the plain copies of the models are drawn in it
// (every placed model has one, a quarter of its triangles, wearing the same textures: assets.ts).
//
// The air is not in that picture (it is laid over the finished scene afterwards: post/shaders.ts). The floor adds it:
// last frame's air, read where the mirrored ray would show on the screen. So a shaft of moonlight lies in the water.
import { HalfFloatType, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Matrix4, PerspectiveCamera, RGBAFormat, Vector2, Vector3, Vector4, WebGLRenderTarget, type Object3D } from 'three';
import type { Patch } from './materials';
import { Post, renderer, scene } from './post/pipeline';
import { CAMU, RESU } from './post/shaders';
import { uRes, uTime } from './uniforms';
import { CAM, SELF_LAYER, SHADOW_LAYER, VIEW, camera } from './view';

/** What the mirror's eye sees: everything but the full copies of the models, and the mirror itself. */
export const MIRROR_LAYER = 5;
const RINGS = 8;

const cam = new PerspectiveCamera();
cam.layers.set(MIRROR_LAYER); cam.matrixAutoUpdate = false; cam.matrixWorldAutoUpdate = false;
const _m = new Matrix4(), _r = new Vector3(), _u = new Vector3(), _f = new Vector3(), _p = new Vector3(), _b = new Vector3(), _res = new Vector2();
const keep = { pos: new Vector3(), right: new Vector3(), up: new Vector3(), fwd: new Vector3() };

export const Mirror = {
  /** the floor's height */
  y: 0,
  /** how many more frames it is wanted for: whoever has a mirror floor in view says so every frame (`ask`) */
  want: 0,
  target: null as WebGLRenderTarget | null,
  /** frames since the scene was last gone through for what the mirror's eye may see */
  stale: 1e9,
  ring: 0, lastX: 1e9, lastZ: 1e9,
  u: {
    tMirror: { value: null as unknown },
    /** the plane's height; whether there is a picture for it (1); how much the still water breathes; how much of the stone under it shows its colour */
    uMirror: { value: new Vector4(0, 0, 0.0035, 0.45) },
    uMirRes: uRes, uMirTan: CAMU.uTan, tMirAir: RESU.tVol,
    /** rings on the water: where (x, z), when it began (uTime), how strong */
    uMirRing: { value: Array.from({ length: RINGS }, () => new Vector4(0, 0, -99, 0)) },
  },
  /** What is under this height is not drawn (the mirror's eye is under the floor, and looks up through it). 0: everything is. */
  uClip: { value: -1e9 },

  /** A mirror floor at height `y` is in view this frame. */
  ask(y: number): void { this.y = y; this.want = 2; },
  /** Something stepped in the water at (x, z): a ring spreads from there. `k`: how hard (1 a footfall). */
  step(x: number, z: number, k = 1): void {
    this.u.uMirRing.value[this.ring = (this.ring + 1) % RINGS].set(x, z, uTime.value, k);
  },
  /** A body wading: a ring every so far along its way. */
  wade(x: number, z: number, k = 1): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) < 0.62) return;
    this.lastX = x; this.lastZ = z; this.step(x, z, k);
  },

  /** Say what the mirror's eye may see: all that the eye or a light sees, but the models' full copies and the mirror floors. */
  tag(root: Object3D = scene): void {
    root.traverse((o) => {
      if (o.userData.hi || o.userData.mirror) return;
      if (o.layers.mask & (1 | (1 << SELF_LAYER) | (1 << SHADOW_LAYER))) o.layers.enable(MIRROR_LAYER);
    });
    this.stale = 0;
  },

  render(): void {
    const U = this.u.uMirror.value;
    if (this.want <= 0) { U.y = 0; return; }
    this.want--;
    const y0 = this.y;
    // (the eye in the water, or under it: nothing to show)
    if (CAM.pos.y - y0 < 0.05) { U.y = 0; return; }
    // if no ray of the view goes down there is no floor in the picture, and the hall need not be drawn twice
    let down = false;
    for (let k = 0; k < 4 && !down; k++) down = CAM.fwd.y + CAM.right.y * (k & 1 ? CAM.tx : -CAM.tx) + CAM.up.y * (k & 2 ? CAM.ty : -CAM.ty) < -1e-3;
    if (!down) return;
    const w = Math.max(64, Math.round(VIEW.iw / 2)), h = Math.max(64, Math.round(VIEW.ih / 2));
    if (!this.target || this.target.width !== w || this.target.height !== h) {
      this.target?.dispose();
      this.target = new WebGLRenderTarget(w, h, {
        type: HalfFloatType, format: RGBAFormat, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true,
        depthBuffer: true, stencilBuffer: false, colorSpace: LinearSRGBColorSpace,
      });
      this.u.tMirror.value = this.target.texture;
    }
    if (++this.stale > 45) this.tag();

    // The eye's reflection in the plane, its right hand turned round so that it is still a right-handed eye (nothing
    // need be drawn inside out): a point of the floor then stands at the same height in both pictures, and at the
    // opposite side.
    keep.pos.copy(CAM.pos); keep.right.copy(CAM.right); keep.up.copy(CAM.up); keep.fwd.copy(CAM.fwd);
    _r.set(-CAM.right.x, CAM.right.y, -CAM.right.z); _u.set(CAM.up.x, -CAM.up.y, CAM.up.z); _f.set(CAM.fwd.x, -CAM.fwd.y, CAM.fwd.z);
    _p.set(CAM.pos.x, 2 * y0 - CAM.pos.y, CAM.pos.z);
    _m.makeBasis(_r, _u, _b.copy(_f).negate()); _m.setPosition(_p);
    cam.matrixWorld.copy(_m); cam.matrix.copy(_m); cam.matrixWorldInverse.copy(_m).invert();
    cam.projectionMatrix.copy(camera.projectionMatrix); cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    cam.near = camera.near; cam.far = camera.far; cam.fov = camera.fov; cam.aspect = camera.aspect;

    // (what is drawn by the eye's own frame, the sky above all, is told where the mirror's eye stands for as long as its picture takes)
    CAM.pos.copy(_p); CAM.right.copy(_r); CAM.up.copy(_u); CAM.fwd.copy(_f);
    _res.copy(uRes.value); uRes.value.set(w, h);
    // (a finger over the floor, not under it: what stands on the floor has an under side lying in it, and the mirror's eye
    // may well be under that)
    this.uClip.value = y0 + 0.04;
    const prev = renderer.getRenderTarget(), sm = renderer.shadowMap, auto = sm.autoUpdate, need = sm.needsUpdate;
    sm.autoUpdate = false; sm.needsUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    sm.autoUpdate = auto; sm.needsUpdate = need;
    this.uClip.value = -1e9;
    uRes.value.copy(_res);
    CAM.pos.copy(keep.pos); CAM.right.copy(keep.right); CAM.up.copy(keep.up); CAM.fwd.copy(keep.fwd);
    U.x = y0; U.y = 1;
  },
};
Post.before.push(() => Mirror.render());

/**
 * Laid on a floor's own material: the floor is still water over stone. The stone shows dark under it straight down;
 * at a glance the water is all mirror. A foot leaves rings. Where the floor lies in the mirror's plane it shows the
 * mirror's picture; a floor at another height (or with no mirror drawn) is left to the reflections found on the screen.
 */
export const mirrorPatch: Patch = {
  key: 'mirror', wet: 0,
  uniforms: Mirror.u,
  fsPars: /* glsl */ `uniform sampler2D tMirror, tMirAir; uniform vec4 uMirror; uniform vec2 uMirRes, uMirTan; uniform vec4 uMirRing[${RINGS}];
float mrOn = 0., mrF = 0.; vec2 mrSlope = vec2(0.);
`,
  fsAlbedo: /* glsl */ `{
    mrOn = uMirror.y*step(abs(vWPos.y - uMirror.x), .06);
    // the water's own breath, too slow and slight to see as waves; and the rings a foot leaves, which go out and die
    vec2 g = vWPos.xz; float t = uTime;
    mrSlope = vec2(sin(g.y*.9 + t*.31) + .6*sin(g.x*1.7 - g.y*.6 + t*.47), sin(g.x*.8 - t*.27) + .6*sin(g.y*1.9 + g.x*.5 + t*.41))*uMirror.z;
    for (int i = 0; i < ${RINGS}; i++){ vec4 r = uMirRing[i]; float age = t - r.z; if (r.w <= 0. || age < 0. || age > 7.) continue;
      vec2 d = g - r.xy; float rr = length(d), w = rr - age*.8;
      float env = exp(-w*w*16.)*exp(-age*.7)*r.w/(1. + rr*.7)*smoothstep(0., .1, rr);
      mrSlope += d/max(rr, 1e-3)*(cos(w*15.)*env*.05); }
    diffuseColor.rgb *= uMirror.w;
  }`,
  fsSurface: 'roughnessFactor = .06; metalnessFactor = 0.;',
  fsNormal: 'normal = normalize((viewMatrix*vec4(normalize(vec3(-mrSlope.x, 1., -mrSlope.y)), 0.)).xyz);',
  fsLight: /* glsl */ `{ float mrNv = saturate(dot(normal, geometryViewDir)); mrF = mix(.1, 1., pow(1. - mrNv, 3.6));
    // (the mirror's own picture is its reflection: none is left to the pass that finds reflections on the screen)
    // (nor are the lamps' own gleams on it wanted at their full: the mirror shows every flame where it is)
    reflectedLight.indirectSpecular *= 0.; reflectedLight.directSpecular *= .14; vdRefl = mrOn > 0. ? 0. : mrF*.98; }`,
  fsEnd: /* glsl */ `{ vec3 mrC = vec3(0.);
    if (mrOn > 0.){
      vec3 mrS = (viewMatrix*vec4(mrSlope.x, 0., mrSlope.y, 0.)).xyz; float mrD = length(vViewPosition);
      vec2 mrUv = gl_FragCoord.xy/uMirRes; mrUv.x = 1. - mrUv.x;
      // a tilted facet sees along a turned ray: further off the true place the further the mirrored thing is, which for a
      // floor is by how glancing the look is
      mrUv += vec2(mrS.x, -mrS.y)*(1.6/(1. + .05*mrD));
      mrC = textureLod(tMirror, clamp(mrUv, .002, .998), .35 + min(length(mrSlope)*30., 2.5)).rgb;
      // the air the mirrored ray goes through: last frame's, read where that ray would show on the screen
      vec3 mrR = normalize(vWPos - cameraPosition); mrR.y = -mrR.y; mrR.xz += mrSlope*-1.2; vec3 mrE = (viewMatrix*vec4(normalize(mrR), 0.)).xyz;
      if (mrE.z < -.02){ vec2 mrA = mrE.xy/(-mrE.z*uMirTan)*.5 + .5; vec4 mrAir = texture2D(tMirAir, clamp(mrA, .012, .988));
        float mrIn = smoothstep(1.35, 1., mrA.y); mrC = mrC*mix(1., mrAir.a, mrIn) + mrAir.rgb*mrIn; } }
    gl_FragColor.rgb = gl_FragColor.rgb*(1. - .92*mrF) + mrC*mrF;
  }`,
};
