// Concept image -> 3D model -> game-ready GLB, for everything listed in art/manifest.json.
//
//   node tools/assets.mjs concept [id ...]   art/refs/<id>_0.png            (GPT Image 2.6 Sunburst, paid)
//                                            (an asset with "from": <image url or file> is drawn from that picture: an
//                                            edit; "px": 2048 draws it that many pixels square and not 1024, "px": "2048x1152" that wide and that high)
//   node tools/assets.mjs views   [id ...]   art/refs/<id>-back_0.png, -left, -right: the other three sides of an asset that
//                                            has "views" in the manifest, each drawn from its concept image (paid)
//   node tools/assets.mjs model   [id ...]   art/gen/<id>/model.glb         (Tripo H3.5 image-to-3D, paid; from all four sides
//                                            at once where the other three have been drawn. An asset whose manifest entry
//                                            says "tripo": "h3.1" is made with that one instead)
//   node tools/assets.mjs finish  [id ...]   public/assets/models/<id>.glb  (real size, origin on the ground, emissive map,
//                                            WebP textures, triangle budget, Meshopt) and public/assets/models/index.json
//   node tools/assets.mjs hero [id]          public/assets/hero/<id>.glb    (Blender rigs and skins a hero's model:
//                                            tools/blender/rig-knight.py; review renders land in art/review/knight)
//   node tools/assets.mjs sheet <name> [id ...]   art/sheets/<name>.jpg: the concept images side by side, for review
//
// With no ids, every asset in the manifest. A step whose output is already on disk is skipped unless --force is given.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cloneDocument, dedup, flatten, getBounds, meshopt, prune, simplify, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { REPO, image, model3d, upload } from './fal.mjs';

await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const man = JSON.parse(await readFile(join(REPO, 'art', 'manifest.json'), 'utf8'));
const MODELS = join(REPO, 'public', 'assets', 'models');

/** Run `fn` over `items`, `n` at a time. */
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const it = items[i++]; try { await fn(it); } catch (e) { console.log(`FAILED ${it.id}: ${String(e?.message || e).slice(0, 300)}`); } } }));
}

// ---- small matrix helpers (column-major, like glTF) ----
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
const trans = (x, y, z) => { const m = ident(); m[12] = x; m[13] = y; m[14] = z; return m; };
const scale = (s) => { const m = ident(); m[0] = m[5] = m[10] = s; return m; };
const rotX = (deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); const m = ident(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; };
const rotY = (deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); const m = ident(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; };
const triCount = (doc) => doc.getRoot().listMeshes().reduce((t, me) => t + me.listPrimitives().reduce((q, p) => q + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0), 0);

// Which hues of the base colour are lights. [hue from, hue to, min saturation, min value]
// (`ember`: the same fire seen small and deep-set, as in the slit of a visor: taken darker, and however little of it there is)
const GLOW = { amber: [14, 58, 0.5, 0.7], ember: [10, 58, 0.42, 0.45], teal: [128, 205, 0.24, 0.42], cold: [185, 240, 0.3, 0.5], violet: [255, 320, 0.4, 0.45], red: [345, 372, 0.6, 0.55] };
const ss = (lo, hi, x) => { const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

/** Paint an emissive map from the bright, saturated parts of the base colour that have the asset's glow hue. */
async function addEmissive(doc, glow, size, least = 0.0004) {
  const kinds = (glow || '').split('+').filter((k) => GLOW[k]);
  // (`pale`: a white light, a star or a lens, has no hue to be found by: whatever is bright and colder than white is one)
  const pale = (glow || '').split('+').includes('pale');
  if (!kinds.length && !pale) return 0;
  let share = 0;
  for (const mat of doc.getRoot().listMaterials()) {
    const base = mat.getBaseColorTexture(); if (!base?.getImage()) continue;
    const { data, info } = await sharp(base.getImage()).resize(size, size, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const out = Buffer.alloc(info.width * info.height * 3); let lit = 0;
    for (let i = 0; i < data.length; i += 3) {
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255, mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
      let m = pale && b > r + 0.012 ? ss(0.7, 0.86, mx) : 0;
      if (d < 0.08 && m <= 0) continue;
      let h = d <= 0 ? 0 : (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60; if (h < 0) h += 360;
      if (d >= 0.08) for (const k of kinds) { const [h0, h1, s0, v0] = GLOW[k]; const hh = h < h0 - 30 ? h + 360 : h; m = Math.max(m, ss(h0, h0 + 7, hh) * (1 - ss(h1 - 7, h1, hh)) * ss(s0, s0 + 0.2, d / mx) * ss(v0, v0 + 0.22, mx)); }
      if (m <= 0.004) continue;
      const k = (255 * m) / mx; out[i] = Math.min(255, r * k); out[i + 1] = Math.min(255, g * k); out[i + 2] = Math.min(255, b * k); lit++;
    }
    if (lit < info.width * info.height * least) continue;
    const png = await sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).blur(0.7).png().toBuffer();
    mat.setEmissiveTexture(doc.createTexture('emissive').setImage(new Uint8Array(png)).setMimeType('image/png')).setEmissiveFactor([1, 1, 1]);
    share = Math.max(share, lit / (info.width * info.height));
  }
  return share;
}

/**
 * Regrade a model's base colour to its district's finish: the soot lifted, rust taken back toward bare steel, and the
 * canvas dyed in the district's cloth colour. `g`: { lift, derust, cloth: [hue, saturation, value scale] }.
 * Painted lights (the emissive map) are left as they are.
 */
async function grade(doc, g) {
  const band = (h, lo, hi, soft) => ss(lo - soft, lo + soft, h) * (1 - ss(hi - soft, hi + soft, h));
  for (const mat of doc.getRoot().listMaterials()) {
    const base = mat.getBaseColorTexture(); if (!base?.getImage()) continue;
    const { data, info } = await sharp(base.getImage()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const em = mat.getEmissiveTexture()?.getImage();
    const lit = em ? await sharp(em).resize(info.width, info.height, { fit: 'fill' }).greyscale().blur(2).raw().toBuffer() : null;
    for (let i = 0, p = 0; i < data.length; i += 3, p++) {
      const k = lit ? 1 - Math.min(1, lit[p] / 30) : 1; if (k <= 0) continue;
      const r = data[i] / 255, gg = data[i + 1] / 255, b = data[i + 2] / 255, mx = Math.max(r, gg, b), d = mx - Math.min(r, gg, b);
      let h = d < 1e-4 ? 0 : (mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4) * 60; if (h < 0) h += 360;
      let sat = mx > 0 ? d / mx : 0, v = mx;
      const rust = (band(h, 4, 31, 5) + band(h, 352, 364, 5)) * ss(0.3, 0.55, sat) * (g.derust ?? 0) * k;
      // canvas is tan: more colour than bone-white tile, less than brass, and never as bright as either
      const cloth = g.cloth ? band(h, 31, 56, 5) * ss(0.3, 0.42, sat) * (1 - ss(0.58, 0.72, sat)) * ss(0.16, 0.32, v) * (1 - ss(0.66, 0.8, v)) * k : 0;
      sat *= 1 - rust * 0.72; v *= 1 + rust * 0.12;
      if (cloth > 0) { let dh = g.cloth[0] - h; if (dh > 180) dh -= 360; if (dh < -180) dh += 360; h = (h + dh * cloth + 360) % 360; sat += (g.cloth[1] - sat) * cloth; v *= 1 + (g.cloth[2] - 1) * cloth; }
      v = v + (Math.pow(v, 1 - (g.lift ?? 0)) - v) * k;
      const c = v * sat, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c, q = Math.floor(h / 60) % 6;
      const rgb = q === 0 ? [c, x, 0] : q === 1 ? [x, c, 0] : q === 2 ? [0, c, x] : q === 3 ? [0, x, c] : q === 4 ? [x, 0, c] : [c, 0, x];
      data[i] = Math.min(255, (rgb[0] + m) * 255); data[i + 1] = Math.min(255, (rgb[1] + m) * 255); data[i + 2] = Math.min(255, (rgb[2] + m) * 255);
    }
    base.setImage(new Uint8Array(await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png({ compressionLevel: 3 }).toBuffer())).setMimeType('image/png');
  }
}

/** Shrink each texture to what it is used for and store it as WebP. */
async function fitTextures(doc, big) {
  const want = new Map(); const set = (t, s) => { if (t) want.set(t, Math.max(want.get(t) || 0, s)); };
  for (const mat of doc.getRoot().listMaterials()) {
    // seen from a few paces off and not from a rooftop: the relief is kept as sharp as the paint
    set(mat.getBaseColorTexture(), big); set(mat.getNormalTexture(), big);
    const small = Math.max(512, big / 2); set(mat.getMetallicRoughnessTexture(), small); set(mat.getOcclusionTexture(), small); set(mat.getEmissiveTexture(), small);
  }
  for (const [tex, size] of want) {
    const img = tex.getImage(); if (!img) continue;
    tex.setImage(new Uint8Array(await sharp(img).resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88, effort: 5 }).toBuffer())).setMimeType('image/webp');
  }
}

/**
 * Where the model's painted lights are, so the game can hang a real light on each: the emissive surface gathered into
 * at most `max` clusters, as [x, y, z, strength, ...] in model space. Each point stands a little off its surface;
 * strength is the lit area in square metres weighted by how brightly it is painted.
 */
async function lightAnchors(doc, max = 5) {
  const cells = new Map();
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const et = prim.getMaterial()?.getEmissiveTexture(), uv = prim.getAttribute('TEXCOORD_0'); if (!et?.getImage() || !uv) continue;
    const { data, info } = await sharp(et.getImage()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width, Hh = info.height, pos = prim.getAttribute('POSITION'), idx = prim.getIndices(), n = idx ? idx.getCount() : pos.getCount();
    const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], ua = [0, 0], ub = [0, 0], uc = [0, 0];
    for (let i = 0; i < n; i += 3) {
      const ia = idx ? idx.getScalar(i) : i, ib = idx ? idx.getScalar(i + 1) : i + 1, ic = idx ? idx.getScalar(i + 2) : i + 2;
      uv.getElement(ia, ua); uv.getElement(ib, ub); uv.getElement(ic, uc);
      const u = (ua[0] + ub[0] + uc[0]) / 3, v = (ua[1] + ub[1] + uc[1]) / 3;
      const px = Math.min(W - 1, Math.max(0, Math.floor((u - Math.floor(u)) * W))), py = Math.min(Hh - 1, Math.max(0, Math.floor((v - Math.floor(v)) * Hh))), o = (py * W + px) * 3;
      const lum = (data[o] * 0.4 + data[o + 1] * 0.4 + data[o + 2] * 0.2) / 255; if (lum < 0.3) continue;
      pos.getElement(ia, a); pos.getElement(ib, b); pos.getElement(ic, c);
      const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2], fx = c[0] - a[0], fy = c[1] - a[1], fz = c[2] - a[2];
      const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx, l = Math.hypot(nx, ny, nz); if (l < 1e-9) continue;
      const w = (l / 2) * lum, x = (a[0] + b[0] + c[0]) / 3 + (nx / l) * 0.3, y = (a[1] + b[1] + c[1]) / 3 + (ny / l) * 0.3, z = (a[2] + b[2] + c[2]) / 3 + (nz / l) * 0.3;
      const key = `${Math.round(x / 1.4)},${Math.round(y / 1.4)},${Math.round(z / 1.4)}`, q = cells.get(key) || [0, 0, 0, 0];
      q[0] += x * w; q[1] += y * w; q[2] += z * w; q[3] += w; cells.set(key, q);
    }
  }
  let list = [...cells.values()].map((q) => [q[0] / q[3], q[1] / q[3], q[2] / q[3], q[3]]).sort((p, q) => q[3] - p[3]);
  // fold a cluster into a stronger one that sits within two metres of it
  const out = [];
  for (const q of list) {
    const near = out.find((p) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 2);
    if (near) { const t = near[3] + q[3]; for (let k = 0; k < 3; k++) near[k] = (near[k] * near[3] + q[k] * q[3]) / t; near[3] = t; } else out.push(q.slice());
  }
  out.sort((p, q) => q[3] - p[3]);
  const top = out[0]?.[3] || 0;
  return out.filter((q) => q[3] > top * 0.06 && q[3] > 0.004).slice(0, max).flatMap((q) => [+q[0].toFixed(2), +Math.max(0.3, q[1]).toFixed(2), +q[2].toFixed(2), +q[3].toFixed(3)]);
}

/** The outline of where the model meets the ground: convex hull of the vertices in its lowest slice, as [x, z, ...]. */
function footprint(doc, top) {
  const pts = [];
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const pos = p.getAttribute('POSITION'), v = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, v); if (v[1] < top) pts.push([v[0], v[2]]); }
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const p of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  const hull = [...half(pts), ...half([...pts].reverse())];
  // thin it to at most 12 corners: drop the corner whose removal loses the least area until it fits
  while (hull.length > 12) {
    let bi = 0, ba = Infinity;
    for (let i = 0; i < hull.length; i++) { const a = Math.abs(cross(hull[(i + hull.length - 1) % hull.length], hull[i], hull[(i + 1) % hull.length])); if (a < ba) { ba = a; bi = i; } }
    hull.splice(bi, 1);
  }
  return hull.flat().map((x) => +x.toFixed(2));
}

/** Every vertex of the document, as [x, y, z] triples. */
function allVerts(doc) {
  const out = [];
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) { const pos = p.getAttribute('POSITION'); for (let i = 0; i < pos.getCount(); i++) out.push(pos.getElement(i, [0, 0, 0])); }
  return out;
}

/** A hand weapon: laid along +z with the middle of its grip at the origin, so it can be put straight into a hand. */
function layWeapon(doc, a) {
  const all = (m) => { for (const mesh of doc.getRoot().listMeshes()) transformMesh(mesh, m); };
  let b = getBounds(doc.getRoot().listScenes()[0]);
  const ext = [0, 1, 2].map((i) => b.max[i] - b.min[i]), long = ext.indexOf(Math.max(...ext));
  if (long === 0) all(rotY(-90)); else if (long === 1) all(rotX(90));
  all(scale(a.size / ext[long]));
  // the guard is the widest slice; the grip lies between it and the nearer end
  const wide = () => { const v = allVerts(doc), z0 = Math.min(...v.map((q) => q[2])), len = Math.max(...v.map((q) => q[2])) - z0, w = new Array(24).fill(0); for (const q of v) { const k = Math.min(23, Math.floor(((q[2] - z0) / len) * 24)); w[k] = Math.max(w[k], Math.hypot(q[0], q[1])); } return { z0, len, at: z0 + ((w.indexOf(Math.max(...w)) + 0.5) / 24) * len }; };
  let g = wide();
  if (g.at > g.z0 + g.len / 2) { all(rotY(180)); g = wide(); }
  const grip = allVerts(doc).filter((q) => q[2] < g.at - g.len * 0.04), n = grip.length || 1;
  all(trans(-grip.reduce((t, q) => t + q[0], 0) / n, -grip.reduce((t, q) => t + q[1], 0) / n, -(g.z0 + g.at) / 2));
}

/** Raw Tripo mesh -> the game's copy. */
async function finish(a, index) {
  const src = join(REPO, 'art', 'gen', a.id, 'model.glb'), out = join(MODELS, `${a.id}.glb`);
  if (a.kind === 'hero' || a.kind === 'part') return;   // (a hero is rigged, and a part is grafted onto one: see the hero command)
  if (!existsSync(src)) { console.log(`skip ${a.id}: no model yet`); return; }
  const doc = await io.read(src);
  await doc.transform(flatten());
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const q = node.getRotation();
    if (Math.abs(q[0]) < 1e-3 && Math.abs(q[2]) < 1e-3 && Math.abs(q[1]) > 1e-3) node.setRotation([0, 0, 0, 1]);     // Tripo hides a yaw on the node
    transformMesh(mesh, node.getMatrix()); node.setMatrix(ident());
  }
  let b = getBounds(doc.getRoot().listScenes()[0]);
  if (a.kind === 'weapon') layWeapon(doc, a);
  else {
    const ext = [0, 1, 2].map((i) => b.max[i] - b.min[i]);
    const s = a.height ? a.height / ext[1] : a.size / Math.max(...ext);
    // Tripo's front is +X; the game's is +Z. `yaw` in the manifest corrects a model whose three-quarter reference fooled it.
    const m = mul(scale(s), mul(rotY(-90 + (a.yaw || 0)), trans(-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2)));
    for (const mesh of doc.getRoot().listMeshes()) transformMesh(mesh, m);
    // after the turn the box is no longer centred: centre it again
    b = getBounds(doc.getRoot().listScenes()[0]);
    const c = trans(-(b.min[0] + b.max[0]) / 2, -b.min[1] - (a.sink || 0), -(b.min[2] + b.max[2]) / 2);
    for (const mesh of doc.getRoot().listMeshes()) transformMesh(mesh, c);
    // `wide`, `deep`: it must fill a place of that measure (m) whatever proportions it came out with
    if (a.wide || a.deep) {
      const k = [a.wide ? a.wide / (b.max[0] - b.min[0]) : 1, 1, a.deep ? a.deep / (b.max[2] - b.min[2]) : 1], st = ident(); st[0] = k[0]; st[10] = k[2];
      for (const mesh of doc.getRoot().listMeshes()) transformMesh(mesh, st);
      console.log(`  ${a.id}: stretched ${k[0].toFixed(2)} wide, ${k[2].toFixed(2)} deep`);
    }
  }
  const before = triCount(doc), budget = a.tris || (a.kind === 'structure' ? 16000 : 3500);
  // a budget set by hand (the small props scattered by the dozen) may cost more of the shape than the default allows
  if (before > budget * 1.1) await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: budget / before, error: a.tris ? 0.05 : 0.02 }));
  const tex = a.tex || (a.kind === 'structure' ? 2048 : 1024);
  const glow = await addEmissive(doc, a.glow, tex / 2);
  const lights = glow ? await lightAnchors(doc, a.lights ?? 5) : [];
  if (a.grade) await grade(doc, man.grades[a.grade]);
  await fitTextures(doc, tex);
  for (const mat of doc.getRoot().listMaterials()) mat.setName(a.id);
  b = getBounds(doc.getRoot().listScenes()[0]);
  const size = [0, 1, 2].map((i) => +(b.max[i] - b.min[i]).toFixed(2));
  const foot = footprint(doc, Math.min(0.6, size[1] * 0.25));
  // `cut`: everything of it below that height (m) is taken away, where another model stands in its place (a great
  // thing's lowest storey made again on its own, in finer detail). Its size and its foot stay those of the whole.
  if (a.cut) for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION'), idx = prim.getIndices(), src = idx ? idx.getArray() : Uint32Array.from({ length: pos.getCount() }, (_, i) => i), keep = [];
    const v = [0, 0, 0], y = (i) => pos.getElement(i, v)[1];
    for (let i = 0; i < src.length; i += 3) if (Math.max(y(src[i]), y(src[i + 1]), y(src[i + 2])) >= a.cut) keep.push(src[i], src[i + 1], src[i + 2]);
    prim.setIndices((idx ?? doc.createAccessor()).setType('SCALAR').setArray(Uint32Array.from(keep)));
  }
  // `to`: it is a part of something put together elsewhere (an enemy's body, which Blender fits limbs to:
  // tools/blender/wardens.py). It is written there whole and plain, and is no model of the game's own.
  if (a.to) {
    await doc.transform(prune(), dedup());
    await mkdir(dirname(join(REPO, a.to)), { recursive: true });
    await io.write(join(REPO, a.to), doc);
    console.log(`finished ${a.id}: ${size.join(' x ')} m, ${Math.round(triCount(doc))} tris (from ${Math.round(before)}), to ${a.to}`);
    return;
  }
  // A second copy with a fifth of the triangles and no pictures of its own (it wears the first's): what stands far
  // off is drawn from it, and so is everything's shadow and the map of where the rain can fall. (Enough of the shape
  // is kept that its shadow is the model's own, and that the change from one copy to the other does not show.)
  const far = cloneDocument(doc);
  for (const mat of far.getRoot().listMaterials()) for (const set of ['BaseColor', 'Normal', 'MetallicRoughness', 'Occlusion', 'Emissive']) mat[`set${set}Texture`](null);
  const full = triCount(far), keep = Math.max(900, Math.min(full * 0.22, a.farTris ?? 22000));
  if (full > keep * 1.15) await far.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: keep / full, error: 0.06, lockBorder: false }));
  // (it keeps its texture coordinates, though it has no pictures to read with them: the first copy's are read with them)
  await far.transform(prune({ keepAttributes: true }), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await doc.transform(prune(), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await mkdir(MODELS, { recursive: true });
  await io.write(out, doc);
  await io.write(join(MODELS, `${a.id}.far.glb`), far);
  const tris = Math.round(triCount(doc));
  index[a.id] = { size, tris, far: Math.round(triCount(far)), foot, glow: a.glow || '', lights };
  console.log(`finished ${a.id}: ${size.join(' x ')} m, ${tris} tris (from ${Math.round(before)}), ${Math.round((await readFile(out)).length / 1024)} KB${glow ? `, ${(glow * 100).toFixed(1)}% glows, ${lights.length / 4} lights` : ''}`);
}

/** Concept images in a grid, labelled, small enough to look over many at once. */
async function sheet(name, list) {
  const cell = 384, cols = Math.min(6, Math.ceil(Math.sqrt(list.length * 1.5))), rows = Math.ceil(list.length / cols), parts = [];
  for (const [i, a] of list.entries()) {
    const f = join(REPO, 'art', 'refs', `${a.id}_0.png`); if (!existsSync(f)) continue;
    const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
    parts.push({ input: await sharp(f).resize(cell, cell, { fit: 'cover' }).toBuffer(), left: x, top: y });
    parts.push({ input: Buffer.from(`<svg width="${cell}" height="26"><rect width="${cell}" height="26" fill="#000a"/><text x="6" y="18" font-family="Helvetica" font-size="15" fill="#fff">${a.id}</text></svg>`), left: x, top: y });
  }
  await mkdir(join(REPO, 'art', 'sheets'), { recursive: true });
  const out = join(REPO, 'art', 'sheets', `${name}.jpg`);
  await sharp({ create: { width: cols * cell, height: rows * cell, channels: 3, background: '#222' } }).composite(parts).jpeg({ quality: 86 }).toFile(out);
  console.log(`sheet ${out}`);
}

const argv = process.argv.slice(2), force = argv.includes('--force'), [cmd, ...rest] = argv.filter((x) => x !== '--force');
const sheetName = cmd === 'sheet' ? rest.shift() : null;
const ids = new Set(rest), list = man.assets.filter((a) => !ids.size || ids.has(a.id));
for (const id of ids) if (!man.assets.some((a) => a.id === id)) console.log(`unknown asset: ${id}`);

if (cmd === 'concept') {
  // (a picture to draw from may be a file here: it is sent up first, unless what would be drawn from it is already on disk)
  const from = async (a) => (!a.from ? null : /^https?:/.test(a.from) ? [a.from] : !force && existsSync(join(REPO, 'art', 'refs', `${a.id}.json`)) ? ['-'] : [await upload(join(REPO, a.from))]);
  await pool(list, 8, async (a) => image({ out: `art/refs/${a.id}`, prompt: a.raw ? a.prompt : `${man.style} ${man.looks[a.look || 'salvage']} The asset: ${a.prompt}`, size: a.px ? (/x/.test(String(a.px)) ? a.px : `${a.px}x${a.px}`) : a.raw ? 'portrait_4_3' : 'square_hd', quality: 'high', refs: await from(a), force }));
} else if (cmd === 'views') {
  // A figure's other three sides, each drawn from its front view (the concept image), for Tripo to build from all four.
  // `views` in the manifest: { pose, look, back, left, right }, the last three saying what that side shows.
  const SIDE = {
    back: 'back view only', left: 'left side view only', right: 'right side view only',
  };
  const SEEN = {
    back: 'seen from directly behind in a rear orthographic view. Her back is to the camera and nothing of her front shows. What was on her left is still on her left: seen from behind, her left arm is at the left of the picture.',
    left: 'seen from directly to her left in a perfect orthographic profile. She faces the left edge of the picture: her visor and her toes point to the left, and her left arm and left leg are the ones nearest the camera. Her arms are held out to her sides, toward the camera and away from it, so in this profile the near arm hangs down in front of her body and hides the far one.',
    right: 'seen from directly to her right in a perfect orthographic profile. She faces the right edge of the picture: her visor and her toes point to the right, and her right arm and right leg are the ones nearest the camera. Her arms are held out to her sides, toward the camera and away from it, so in this profile the near arm hangs down in front of her body and hides the far one.',
  };
  const jobs = list.filter((a) => a.views).flatMap((a) => Object.keys(SIDE).filter((k) => a.views[k]).map((k) => ({ a, k, id: `${a.id}-${k}` })));
  await pool(jobs, 4, async ({ a, k }) => {
    const front = JSON.parse(await readFile(join(REPO, 'art', 'refs', `${a.id}.json`), 'utf8')).files[0].url;
    const prompt = `Full-body character turnaround reference, ${SIDE[k]}: the character from the reference image, unchanged in every detail of her armour, cloth, colours and proportions, standing in exactly the same pose (${a.views.pose}), ${SEEN[k]} She is drawn at the same size and at the same height in the frame as in the reference. ${a.views[k]} ${a.views.look}. No text, no letters, no numbers, no logos.`;
    await image({ out: `art/refs/${a.id}-${k}`, prompt, size: 'portrait_4_3', quality: 'high', refs: [front], force });
  });
} else if (cmd === 'model') {
  const sides = (a) => { const v = {}; for (const k of ['left', 'back', 'right']) if (a.views && existsSync(join(REPO, 'art', 'refs', `${a.id}-${k}.json`))) v[k] = `art/refs/${a.id}-${k}.json`; return Object.keys(v).length ? v : null; };
  await pool(list, 8, (a) => model3d({ ref: `art/refs/${a.id}.json`, views: sides(a), out: `art/gen/${a.id}`, faceLimit: a.faces || (a.kind === 'structure' ? 45000 : 16000), standard: !!a.std, extreme: !!a.extreme, upscale: !!a.upscale, version: a.tripo, force }));
} else if (cmd === 'finish') {
  // with no ids given, models whose game copy is newer than their source are left alone
  const file = join(MODELS, 'index.json'), read = async () => (existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : {}), mine = {}, had = await read();
  const fresh = async (a) => { const out = join(MODELS, `${a.id}.glb`), src = join(REPO, 'art', 'gen', a.id, 'model.glb'); return existsSync(out) && existsSync(src) && had[a.id] && (await stat(out)).mtimeMs > (await stat(src)).mtimeMs; };
  for (const a of list) { if (!ids.size && !force && await fresh(a)) continue; await finish(a, mine).catch((e) => console.log(`FAILED ${a.id}: ${e.message}`)); }
  await mkdir(MODELS, { recursive: true });
  // several of these may run side by side: merge into whatever the index holds now
  await writeFile(file, JSON.stringify(Object.fromEntries(Object.entries({ ...(await read()), ...mine }).sort()), null, 1));
} else if (cmd === 'hero') {
  const a = man.assets.find((q) => q.kind === 'hero' && (!ids.size || ids.has(q.id))), dir = join(REPO, 'public', 'assets', 'hero'), rigged = join(REPO, 'art', 'gen', a.id, 'rigged.glb');
  await mkdir(dir, { recursive: true });
  const log = execFileSync(process.env.BLENDER || '/Applications/Blender.app/Contents/MacOS/Blender', ['-b', '--factory-startup', '--python', join(REPO, 'tools', 'blender', 'rig-knight.py'), '--',
    join(REPO, 'art', 'gen', a.id, 'model.glb'), rigged, join(dir, `${a.id}.json`), '--review', join(REPO, 'art', 'review', a.id), '--height', String(a.height), '--tris', String(a.tris),
    // `hands`: a part (its id) made on its own and fitted to both wrists, fingers jointed; `cloth`: free-hanging strips get joints to swing by
    ...(a.hands ? ['--hands', join(REPO, 'art', 'gen', a.hands, 'model.glb'), '--hand-tris', String(a.handTris || 4500)] : []), ...(a.cloth ? ['--cloth'] : []), ...(a.plates ? ['--plates'] : [])], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
  console.log(log.split('\n').filter((l) => /^(mesh|hand|cloth|shoulder|skinned|wrote|bone heat|Error|Traceback)/.test(l)).join('\n'));
  const doc = await io.read(rigged);
  const glow = await addEmissive(doc, a.glow, a.tex / 2, 0.00002);
  await fitTextures(doc, a.tex);
  for (const mat of doc.getRoot().listMaterials()) mat.setName(a.id);
  await doc.transform(prune(), dedup());
  await io.write(join(dir, `${a.id}.glb`), doc);
  console.log(`hero ${a.id}: ${Math.round(triCount(doc))} tris, ${Math.round((await readFile(join(dir, `${a.id}.glb`))).length / 1024)} KB, ${(glow * 100).toFixed(3)}% glows`);
} else if (cmd === 'sheet') {
  await sheet(sheetName, list);
} else { console.log('commands: concept, views, model, finish, hero, sheet <name>'); process.exit(1); }
