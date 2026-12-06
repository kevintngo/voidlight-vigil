// What rubble is made of: a handful of shard shapes cut in code, and the one material they all wear. The stone is
// painted in the shard's own space, so it turns with the shard; each instance says which ground it came from, how hot
// it is and how light or dark a piece it is.
import { BufferAttribute, BufferGeometry, MeshStandardMaterial, Vector3 } from 'three';
import { RNG, TAU } from '../core/math';
import { patch, type Patch } from '../engine/materials';
import { LAND_BB } from '../world/land-patch';

/** A shard: its mesh, half its size along each of its own axes, and whether it is a plate (which only lies flat). */
export interface RockShape { geom: BufferGeometry; hx: number; hy: number; hz: number; flat: boolean }

/** One flat face of a solid; `crust` marks what was the surface of the ground before it broke. */
interface Face { p: Vector3[]; crust: number }

function box(hx: number, hy: number, hz: number): Face[] {
  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x * hx, y * hy, z * hz);
  return [
    { p: [v(-1, 1, -1), v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1)], crust: 1 },
    { p: [v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)], crust: 0 },
    { p: [v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)], crust: 0 },
    { p: [v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1)], crust: 0 },
    { p: [v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)], crust: 0 },
    { p: [v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1), v(1, -1, -1)], crust: 0 },
  ];
}

/** Slice a convex solid with a plane, keeping the side the normal points away from: a new flat fracture face. */
function cut(faces: Face[], n: Vector3, d: number): Face[] {
  const out: Face[] = [], rim: Vector3[] = [];
  for (const f of faces) {
    const q: Vector3[] = [];
    for (let i = 0; i < f.p.length; i++) {
      const a = f.p[i], b = f.p[(i + 1) % f.p.length], da = a.dot(n) - d, db = b.dot(n) - d;
      if (da <= 0) q.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const c = a.clone().lerp(b, da / (da - db)); q.push(c); rim.push(c); }
    }
    if (q.length >= 3) out.push({ p: q, crust: f.crust });
  }
  if (rim.length < 3) return out;
  const c = rim.reduce((s, v) => s.add(v), new Vector3()).multiplyScalar(1 / rim.length);
  const u = rim[0].clone().sub(c).normalize(), w = new Vector3().crossVectors(n, u), t = new Vector3();
  const ang = (v: Vector3): number => { t.subVectors(v, c); return Math.atan2(t.dot(w), t.dot(u)); };
  rim.sort((a, b) => ang(a) - ang(b));
  const ring = rim.filter((v, i) => v.distanceTo(rim[(i + rim.length - 1) % rim.length]) > 1e-4);
  if (ring.length >= 3) out.push({ p: ring, crust: 0 });
  return out;
}

/** Faces to a mesh with hard edges. `fit` centres the solid and scales its longest half-axis to one. */
function solid(faces: Face[], fit: boolean, flat: boolean): RockShape {
  const lo = new Vector3(Infinity, Infinity, Infinity), hi = new Vector3(-Infinity, -Infinity, -Infinity), mid = new Vector3();
  let count = 0;
  for (const f of faces) for (const p of f.p) { lo.min(p); hi.max(p); mid.add(p); count++; }
  mid.multiplyScalar(1 / count);
  const c = fit ? lo.clone().add(hi).multiplyScalar(0.5) : new Vector3(), half = hi.clone().sub(lo).multiplyScalar(0.5);
  const k = fit ? 1 / Math.max(half.x, half.y, half.z) : 1;
  const pos: number[] = [], nor: number[] = [], crust: number[] = [];
  const n = new Vector3(), e1 = new Vector3(), e2 = new Vector3(), fc = new Vector3();
  for (const f of faces) {
    const pts = f.p.slice();
    fc.set(0, 0, 0); for (const p of pts) fc.add(p); fc.multiplyScalar(1 / pts.length);
    // the face's normal, however many corners it has; turned to face out of the solid
    n.set(0, 0, 0);
    for (let i = 0; i < pts.length; i++) { e1.subVectors(pts[i], fc); e2.subVectors(pts[(i + 1) % pts.length], fc); n.add(e1.cross(e2)); }
    n.normalize();
    if (n.dot(e1.subVectors(fc, mid)) < 0) { pts.reverse(); n.negate(); }
    for (let i = 1; i + 1 < pts.length; i++) for (const p of [pts[0], pts[i], pts[i + 1]]) {
      pos.push((p.x - c.x) * k, (p.y - c.y) * k, (p.z - c.z) * k); nor.push(n.x, n.y, n.z); crust.push(f.crust);
    }
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geom.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  geom.setAttribute('aCrust', new BufferAttribute(new Float32Array(crust), 1));
  return { geom, hx: half.x * k, hy: half.y * k, hz: half.z * k, flat };
}

const unit = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z).normalize();

/** A lump: a block split by a few great breaks, then with some of its corners struck off. */
function lump(seed: number): RockShape {
  const rng = new RNG(seed);
  let f = box(1, 0.72, 0.86);
  for (let i = 0; i < 7; i++) {
    const y = rng.range(-1, 0.55), a = rng.range(0, TAU), r = Math.sqrt(1 - y * y);
    f = cut(f, new Vector3(Math.cos(a) * r, y, Math.sin(a) * r), i < 3 ? rng.range(0.3, 0.55) : rng.range(0.62, 0.9));
  }
  return solid(f, true, false);
}
/** A flake of the surface: thin, its outline broken all round, its underside split off at a slant. */
function flake(seed: number): RockShape {
  const rng = new RNG(seed);
  let f = box(1, 0.2, 0.82);
  for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU + rng.range(-0.3, 0.3); f = cut(f, unit(Math.cos(a), rng.range(-0.3, 0.3), Math.sin(a)), rng.range(0.58, 0.86)); }
  f = cut(f, unit(rng.range(-0.3, 0.3), -1, rng.range(-0.3, 0.3)), rng.range(0.07, 0.13));
  f = cut(f, unit(rng.range(-0.5, 0.5), -1, rng.range(-0.5, 0.5)), rng.range(0.1, 0.16));
  return solid(f, true, true);
}
/** A splinter: long, tapering to a point at one end and a wedge at the other. */
function splinter(seed: number): RockShape {
  const rng = new RNG(seed);
  let f = box(1.3, 0.42, 0.5);
  for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + rng.range(-0.4, 0.4); f = cut(f, unit(rng.range(-0.25, 0.25), Math.cos(a), Math.sin(a)), rng.range(0.24, 0.38)); }
  for (const s of [-1, 1]) for (let i = 0; i < 2; i++) f = cut(f, unit(s, rng.range(-0.8, 0.8), rng.range(-0.8, 0.8)), rng.range(0.45, 0.8));
  return solid(f, true, false);
}
/**
 * A slab of crust, one unit along its hinge (x), one back from it (z), one thick (down from y = 0). Its top is the
 * ground's old surface; its sides and underside are where it tore loose, and are ragged.
 */
function slab(seed: number): RockShape {
  const rng = new RNG(seed), j = (a: number): number => rng.range(-a, a);
  const rim: Array<[number, number]> = [[-0.5 + j(0.04), j(0.03)], [-0.05 + j(0.15), -0.03 + j(0.04)], [0.5 + j(0.04), j(0.03)], [0.52 + j(0.07), 0.36 + j(0.1)], [0.36 + j(0.1), 0.8 + j(0.09)], [0.04 + j(0.16), 1 + j(0.08)], [-0.32 + j(0.1), 0.86 + j(0.1)], [-0.52 + j(0.07), 0.5 + j(0.12)]];
  const top = rim.map(([x, z]) => new Vector3(x, 0, z));
  // a lip of the old surface a little way down the sides, then the break running in under it
  const lip = top.map((p) => new Vector3(p.x * 1.02, -rng.range(0.1, 0.22), 0.5 + (p.z - 0.5) * 1.03));
  const bot = top.map((p) => new Vector3(p.x * rng.range(0.74, 0.9), -rng.range(0.7, 1.05), 0.5 + (p.z - 0.5) * rng.range(0.7, 0.88)));
  const under = new Vector3(j(0.12), -1.18, 0.5 + j(0.12));
  const faces: Face[] = [{ p: top, crust: 1 }];
  for (let i = 0; i < top.length; i++) {
    const k = (i + 1) % top.length;
    faces.push({ p: [top[i], top[k], lip[k]], crust: 1 }, { p: [top[i], lip[k], lip[i]], crust: 1 });
    faces.push({ p: [lip[i], lip[k], bot[k]], crust: 0 }, { p: [lip[i], bot[k], bot[i]], crust: 0 });
    faces.push({ p: [bot[i], bot[k], under], crust: 0 });
  }
  return solid(faces, false, true);
}

/**
 * A fang of crust: laid out as a slab is (its hinge along x, one unit back from it, its top the ground's old surface),
 * but it narrows from the hinge to a point set off to one side, its edges are broken in steps, and it thins toward the
 * point. Stood on its hinge it is a spike with a wide foot.
 */
function fang(seed: number): RockShape {
  const rng = new RNG(seed), j = (a: number): number => rng.range(-a, a), tip = j(0.22);
  const rim: Array<[number, number]> = [[-0.5 + j(0.04), j(0.03)], [j(0.12), -0.03 + j(0.03)], [0.5 + j(0.04), j(0.03)], [0.4 + j(0.05), 0.26 + j(0.06)], [0.3 + tip * 0.4 + j(0.05), 0.5 + j(0.06)],
    [0.13 + tip * 0.8 + j(0.03), 0.8 + j(0.05)], [tip, 1 + j(0.04)], [-0.11 + tip * 0.8 + j(0.03), 0.74 + j(0.06)], [-0.29 + tip * 0.4 + j(0.05), 0.44 + j(0.07)], [-0.43 + j(0.05), 0.2 + j(0.06)]];
  const top = rim.map(([x, z]) => new Vector3(x, 0, z)), thin = (z: number): number => 1 - 0.72 * Math.min(1, Math.max(0, z));
  const lip = top.map((p) => new Vector3(p.x * 1.02, -rng.range(0.08, 0.18) * thin(p.z), p.z * 1.02));
  const bot = top.map((p) => new Vector3(p.x * rng.range(0.7, 0.88), -rng.range(0.75, 1.05) * thin(p.z), p.z * rng.range(0.82, 0.94)));
  const under = new Vector3(j(0.1), -1.12, 0.26 + j(0.08));
  const faces: Face[] = [{ p: top, crust: 1 }];
  for (let i = 0; i < top.length; i++) {
    const k = (i + 1) % top.length;
    faces.push({ p: [top[i], top[k], lip[k]], crust: 1 }, { p: [top[i], lip[k], lip[i]], crust: 1 });
    faces.push({ p: [lip[i], lip[k], bot[k]], crust: 0 }, { p: [lip[i], bot[k], bot[i]], crust: 0 });
    faces.push({ p: [bot[i], bot[k], under], crust: 0 });
  }
  return solid(faces, false, true);
}

/** The shards rubble is made of. Of the slabs, the first two are plates and the rest are fangs (see SlabOpts.spike in rubble.ts). */
export function rockShapes(): { chunks: RockShape[]; slabs: RockShape[] } {
  return { chunks: [lump(4107), lump(977), flake(6151), splinter(2243)], slabs: [slab(31), slab(5881), fang(733), fang(9091)] };
}

// aRk: which ground (0 stone, 1 meadow, 2 cinder, 3 crystal, 4 bone), a seed, heat, lightness.
const ROCK: Patch = {
  key: 'rubble',
  vsPars: 'attribute vec4 aRk; attribute float aCrust; varying vec4 vRk; varying vec3 vRp; varying float vRc;',
  vsMove: /* glsl */ `vRk = aRk; vRc = aCrust; vRp = position;
#ifdef USE_INSTANCING
  vRp *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
#endif`,
  fsPars: LAND_BB + /* glsl */ `
varying vec4 vRk; varying vec3 vRp; varying float vRc;
float rkRough, rkMetal, rkH; vec3 rkEmit;
float rkHash(vec3 p){ p = fract(p*.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y)*p.z); }
float rkN(vec3 x){
  vec3 i = floor(x), f = x - i; f = f*f*(3. - 2.*f);
  return mix(mix(mix(rkHash(i), rkHash(i + vec3(1., 0., 0.)), f.x), mix(rkHash(i + vec3(0., 1., 0.)), rkHash(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(rkHash(i + vec3(0., 0., 1.)), rkHash(i + vec3(1., 0., 1.)), f.x), mix(rkHash(i + vec3(0., 1., 1.)), rkHash(i + vec3(1.)), f.x), f.y), f.z);
}`,
  fsAlbedo: /* glsl */ `{
    float kind = vRk.x, heat = vRk.z, cr = vRc;
    vec3 p = vRp + vRk.y*37.;
    /* grain too fine for the view to hold still is left out */
    float foot = length(fwidth(vRp));
    float n1 = rkN(p*3.3), n2 = mix(.5, rkN(p*10.3 + 4.), 1. - smoothstep(.03, .08, foot)), n3 = mix(.5, rkN(p*33. + 9.), 1. - smoothstep(.009, .024, foot));
    float grain = n1*.45 + n2*.33 + n3*.22;
    /* veins: thin sheets through the rock */
    float vline = 1. - abs(rkN(p*2.6 + 17.)*2. - 1.) + (n2 - .5)*.12, vein = smoothstep(.86, .97, vline), seam = smoothstep(.94, .99, vline)*(1. - .85*cr);
    vec3 col; rkRough = .9; rkMetal = 0.; rkEmit = vec3(0.);
    if (kind < .5){
      /* slate and old concrete: grey, a pale aggregate showing in the break, the old surface dark and worn */
      col = mix(vec3(.12, .125, .14), vec3(.22, .218, .215), n1)*(.5 + .8*grain);
      col = mix(col, vec3(.36, .35, .33), step(.78, n3)*.4*(1. - cr));
      col = mix(col, vec3(.15, .158, .19)*(.6 + .5*n1 + .3*n2)*(1. - .25*vein), cr);
      rkRough = mix(.94, .8, cr);
    } else if (kind < 1.5){
      /* basalt, with lichen on what was the top */
      col = vec3(.075, .08, .092)*(.45 + 1.1*grain);
      col = mix(col, mix(vec3(.045, .085, .06), vec3(.1, .33, .29), smoothstep(.35, .7, n2)), cr*(.3 + .7*smoothstep(.38, .6, n1*.6 + n3*.4)));
      rkRough = .88;
    } else if (kind < 2.5){
      /* scoria: black, full of holes, its seams still alight */
      float pits = smoothstep(.6, .74, n3*.55 + n2*.45);
      col = vec3(.042, .035, .033)*(.45 + 1.2*grain)*(1. - .7*pits);
      rkEmit = landBB(.4 + .2*n1)*seam*1.2;
      rkRough = .96;
    } else if (kind < 3.5){
      /* crystal: glassy violet, lit faintly from inside */
      col = mix(vec3(.05, .02, .12), vec3(.2, .1, .4), n1*n1)*(.5 + .8*n2);
      rkRough = .12 + .2*n3; rkMetal = .3;
      rkEmit = vec3(.32, .13, .8)*(.03 + .7*seam + .12*n1*n1*n1);
    } else {
      /* bone: ivory, the break showing its pores */
      col = mix(vec3(.58, .53, .42), vec3(.74, .7, .6), n1)*(.7 + .4*grain);
      col = mix(col, vec3(.3, .24, .18), smoothstep(.55, .78, n3*.6 + n2*.4)*(1. - cr)*.65);
      rkRough = .62;
    }
    col *= vRk.w;
    if (heat > .01){
      /* hot from below: the break glows, its veins longest; the old surface stays a dark skin over it */
      float wide = smoothstep(.62, .93, vline), patchy = smoothstep(.42, .72, n1*.7 + n2*.3);
      float T = heat*1.05 - .52 + .5*wide + .34*patchy*heat + .12*(n3 - .5);
      rkEmit += landBB(T)*(1. - cr)*(.25 + .75*max(wide, patchy));
      col *= 1. - .8*smoothstep(.1, .6, heat)*(1. - .7*cr);
    }
    rkH = n2*.6 + n3*.4 - vein*.5;
    diffuseColor.rgb = col;
  }`,
  fsSurface: 'roughnessFactor = rkRough; metalnessFactor = rkMetal;',
  fsNormal: /* glsl */ `{
    vec3 rkPx = dFdx(-vViewPosition), rkPy = dFdy(-vViewPosition), rkA = cross(rkPy, normal), rkB = cross(normal, rkPx);
    float rkDet = dot(rkPx, rkA);
    normal = normalize(abs(rkDet)*normal - sign(rkDet)*(dFdx(rkH)*rkA + dFdy(rkH)*rkB)*.014);
  }`,
  fsEmissive: 'totalEmissiveRadiance += rkEmit;',
};

let rock: MeshStandardMaterial | null = null;
/** The one material all rubble wears. */
export function rockMaterial(): MeshStandardMaterial {
  rock ??= patch(new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, envMapIntensity: 0.5 }), ROCK);
  return rock;
}
