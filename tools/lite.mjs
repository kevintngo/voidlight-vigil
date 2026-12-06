// The lighter set of assets a phone is given (src/core/device.ts says who gets it): every model, the heroes and every
// tiling texture again, with their pictures at half the size each way (a quarter of the memory) and the models with
// about half their triangles. The game's own files are the source, so this runs after tools/assets.mjs and
// tools/tiles.mjs whenever those have made something new.
//
//   node tools/lite.mjs            everything that is missing or older than its source
//   node tools/lite.mjs --force    everything again
//   node tools/lite.mjs gate skiff only these models
//
// public/assets/models  -> public/assets/models-lite   (same names; index.json is not copied: the facts in it hold)
// public/assets/hero    -> public/assets/hero-lite     (the .glb only: pictures halved, every triangle kept)
// public/assets/tex     -> public/assets/tex-lite
import { existsSync } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public', 'assets');
const args = process.argv.slice(2), force = args.includes('--force'), only = args.filter((a) => !a.startsWith('--'));
await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

/** Half the size each way, but never under `floor` pixels (nor over what it was). */
const half = (n, floor) => Math.min(n, Math.max(floor, Math.round(n / 2)));
const stale = async (src, out) => force || !existsSync(out) || (await stat(out)).mtimeMs < (await stat(src)).mtimeMs;
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

/** A model's pictures at half size. What carries colour is seen most and keeps the most; the rest only shades. */
async function shrink(doc) {
  const colour = new Set();
  for (const m of doc.getRoot().listMaterials()) { const t = m.getBaseColorTexture(); if (t) colour.add(t); }
  for (const tex of doc.getRoot().listTextures()) {
    const img = tex.getImage(); if (!img) continue;
    const meta = await sharp(img).metadata(), isColour = colour.has(tex), floor = isColour ? 512 : 256;
    const w = half(meta.width, floor), h = half(meta.height, floor);
    tex.setImage(new Uint8Array(await sharp(img).resize(w, h, { fit: 'fill' }).webp({ quality: isColour ? 80 : 84, effort: 5 }).toBuffer())).setMimeType('image/webp');
  }
}
const trisOf = (doc) => { let n = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; return Math.round(n); };

async function models() {
  const src = join(ROOT, 'models'), out = join(ROOT, 'models-lite');
  await mkdir(out, { recursive: true });
  let a = 0, b = 0, ta = 0, tb = 0, n = 0;
  for (const f of (await readdir(src)).filter((f) => f.endsWith('.glb')).sort()) {
    const id = f.slice(0, -4), from = join(src, f), to = join(out, f);
    if (only.length && !only.includes(id)) continue;
    if (await stale(from, to)) {
      const doc = await io.read(from), before = trisOf(doc);
      await shrink(doc);
      // (small things are left whole: there is little to take, and what they lose shows)
      if (before > 1500) await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.5, error: 0.015 }));
      await doc.transform(prune(), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
      await writeFile(to, await io.writeBinary(doc));
      const after = trisOf(await io.read(to));
      ta += before; tb += after;
      console.log(`  ${id.padEnd(22)} ${String(Math.round((await stat(from)).size / 1024)).padStart(5)} -> ${String(Math.round((await stat(to)).size / 1024)).padStart(4)} KB   ${String(before).padStart(6)} -> ${String(after).padStart(6)} tris`);
      n++;
    }
    a += (await stat(from)).size; b += (await stat(to)).size;
  }
  console.log(`models: ${n} made; ${mb(a)} -> ${mb(b)}${ta ? `, ${ta} -> ${tb} triangles` : ''}`);
}

async function heroes() {
  const src = join(ROOT, 'hero'), out = join(ROOT, 'hero-lite');
  await mkdir(out, { recursive: true });
  let a = 0, b = 0;
  for (const f of (await readdir(src)).filter((f) => f.endsWith('.glb')).sort()) {
    const from = join(src, f), to = join(out, f);
    if (only.length) continue;
    if (await stale(from, to)) { const doc = await io.read(from); await shrink(doc); await writeFile(to, await io.writeBinary(doc)); console.log('  hero', f); }
    a += (await stat(from)).size; b += (await stat(to)).size;
  }
  if (a) console.log(`heroes: ${mb(a)} -> ${mb(b)}`);
}

async function tiles() {
  const src = join(ROOT, 'tex'), out = join(ROOT, 'tex-lite');
  await mkdir(out, { recursive: true });
  let a = 0, b = 0;
  for (const f of (await readdir(src)).filter((f) => f.endsWith('.webp')).sort()) {
    const from = join(src, f), to = join(out, f);
    if (only.length) continue;
    if (await stale(from, to)) { const m = await sharp(from).metadata(); await sharp(from).resize(half(m.width, 256), half(m.height, 256), { fit: 'fill' }).webp({ quality: f.endsWith('_c.webp') ? 80 : 84, effort: 5 }).toFile(to); }
    a += (await stat(from)).size; b += (await stat(to)).size;
  }
  if (a) console.log(`tiling textures: ${mb(a)} -> ${mb(b)}`);
}

await models(); await heroes(); await tiles();
