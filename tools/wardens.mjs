// The Wardens, the Vigil's machines: each a body sculpted by Tripo on limbs made in Blender.
//
//   node tools/wardens.mjs [kind ...] [--pack] [--fast]
//
// For each kind (all five, if none is named): Blender cuts its finished body (art/foes/warden_<kind>.glb, from
// `node tools/assets.mjs finish warden_<kind>`) into pieces, builds its moving parts and bakes their iron and brass
// (tools/blender/wardens.py, into art/foes/build/); then the body's own pictures are put back on its pieces, the
// parts' pictures on the parts, its eye is lit, and the whole is packed into public/assets/foes/<kind>.glb.
// --pack: Blender has already run; only pack. --fast: bake roughly (a draft).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { REPO } from './fal.mjs';

await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const BLENDER = process.env.BLENDER || '/Applications/Blender.app/Contents/MacOS/Blender';
const SRC = join(REPO, 'art', 'foes'), BUILD = join(SRC, 'build'), OUT = join(REPO, 'public', 'assets', 'foes');
const KINDS = ['lancer', 'hound', 'bulwark', 'arbalest', 'skitter'];
const args = process.argv.slice(2), flags = new Set(args.filter((a) => a.startsWith('--'))), kinds = args.filter((a) => !a.startsWith('--'));

const webp = async (file, size, quality) => new Uint8Array(await sharp(file).resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ quality, effort: 5 }).toBuffer());

async function pack(kind) {
  const doc = await io.read(join(BUILD, `${kind}.glb`)), info = JSON.parse(await readFile(join(BUILD, `${kind}.json`), 'utf8'));
  const tex = (name, bytes, mime = 'image/webp') => doc.createTexture(name).setImage(bytes).setMimeType(mime);
  for (const mat of doc.getRoot().listMaterials()) {
    const name = mat.getName();
    mat.setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(1).setRoughnessFactor(1);
    if (name === 'limb') {
      // what Blender made: its own baked pictures
      const orm = tex(`${kind}_limb_orm`, await webp(join(BUILD, `${kind}_orm.png`), 1024, 90));
      mat.setBaseColorTexture(tex(`${kind}_limb`, await webp(join(BUILD, `${kind}_col.png`), 1024, 90))).setNormalTexture(tex(`${kind}_limb_nrm`, await webp(join(BUILD, `${kind}_nrm.png`), 1024, 92)))
        .setMetallicRoughnessTexture(orm).setOcclusionTexture(orm);
      // (and, where some part of it is lit from within, which part)
      if (info.lit) mat.setEmissiveTexture(tex(`${kind}_limb_glo`, await webp(join(BUILD, `${kind}_glo.png`), 1024, 90))).setEmissiveFactor([1, 1, 1]);
    } else if (name.startsWith('src_')) {
      // what Tripo made: the pictures it came with, untouched (they are not squeezed a second time)
      const from = name.slice(4), src = await io.read(join(SRC, `warden_${from}.glb`)), sm = src.getRoot().listMaterials()[0];
      const copy = (t, n) => (t ? tex(`${from}_${n}`, t.getImage(), t.getMimeType()) : null);
      const orm = copy(sm.getMetallicRoughnessTexture(), 'orm');
      mat.setBaseColorTexture(copy(sm.getBaseColorTexture(), 'col')).setNormalTexture(copy(sm.getNormalTexture(), 'nrm')).setMetallicRoughnessTexture(orm).setOcclusionTexture(sm.getOcclusionTexture() ? orm : null);
      const eye = join(BUILD, `${kind}_eye_${from}.png`);
      if (existsSync(eye)) mat.setEmissiveTexture(tex(`${from}_eye`, await webp(eye, 1024, 90))).setEmissiveFactor([1, 1, 1]);
    }
  }
  // (the places its limbs hang are told in numbers: the empty nodes that marked them are not needed)
  for (const node of doc.getRoot().listNodes()) if (!node.getMesh()) node.dispose();
  doc.getRoot().listScenes()[0].setExtras(info);
  await doc.transform(prune(), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await mkdir(OUT, { recursive: true });
  await io.write(join(OUT, `${kind}.glb`), doc);
  const tris = doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
  console.log(`packed ${kind}: ${doc.getRoot().listMeshes().length} pieces, ${Math.round(tris)} tris, ${Math.round((await readFile(join(OUT, `${kind}.glb`))).length / 1024)} KB`);
}

for (const kind of kinds.length ? kinds : KINDS) {
  if (!flags.has('--pack')) {
    const out = execFileSync(BLENDER, ['-b', '--factory-startup', '--python', join(REPO, 'tools', 'blender', 'wardens.py'), '--', kind, ...(flags.has('--fast') ? ['--fast'] : [])], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
    const said = out.split('\n').filter((l) => /^(EYE|SOCKET|PIECE|PART|BAKED|DONE)|Traceback|Error/.test(l));
    console.log(said.map((l) => '  ' + l).join('\n'));
    if (!said.some((l) => l.startsWith('DONE'))) { console.log(out.split('\n').slice(-30).join('\n')); throw new Error(`Blender did not finish ${kind}`); }
  }
  await pack(kind);
}
