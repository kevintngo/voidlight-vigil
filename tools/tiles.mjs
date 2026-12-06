// Tiling surface materials: a colour image and its height map from GPT Image 2.6 Sunburst, turned into seamless
// colour / normal / occlusion-roughness-metal maps.
//
//   node tools/tiles.mjs gen   [name ...]   art/tiles/<name>_0.png and <name>_h_0.png   (paid; skipped when on disk)
//   node tools/tiles.mjs build [name ...]   public/assets/tex/<name>_c.webp, _n.webp, _orm.webp
//   node tools/tiles.mjs sheet              art/sheets/tiles.jpg: every colour map, each shown 2 x 2 to expose seams

import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { REPO, image } from './fal.mjs';

const T = 'Seamless tileable texture, perfectly flat-on top-down orthographic photograph, flat even shadowless lighting, uniform coverage edge to edge, no objects, no perspective, no vignette, no text, no letters, no markings: ';
const H = 'Turn this texture into its height map: a greyscale displacement map with exactly the same layout and the same features in the same places. White is raised, black is recessed: joints, seams, cracks, pits and gaps are dark; raised plates, stones, rivets and ridges are light. No lighting, no shadows, no colour, smooth clean gradients.';

// rough: base roughness and how far brightness swings it; metal: metalness of the clean surface (rust and dirt come out non-metal);
// bump: strength of the normal map
const TILES = {
  deckplate: { rough: [0.5, 0.3], metal: 0.55, bump: 2.2, p: 'old dark steel deck plating: large rectangular plates with welded seams and rows of rivets, a worn anti-slip tread pattern rubbed smooth in places, blooms of rust, black oil stains and trodden-in grime.' },
  hullplate: { rough: [0.48, 0.25], metal: 0.6, bump: 2.4, p: 'the armoured hull of an ancient starship: big dark gunmetal plates with deep panel seams, heat scoring, pitting, long streaks of soot and faint rust.' },
  ceramic: { rough: [0.42, 0.3], metal: 0, bump: 2.6, p: 'a floor of old square bone-white ceramic heat-shield tiles, cracked, chipped and heavily stained with soot and grime, dark gaps between the tiles, a few tiles broken away to show dark metal beneath.' },
  cobble: { rough: [0.72, 0.25], metal: 0, bump: 3.2, p: 'dark worn cobbles made of broken chunks of concrete and slag, packed tight, with wet mud and ash in the joints.' },
  flagstone: { rough: [0.78, 0.2], metal: 0, bump: 2.6, p: 'large irregular ash-grey stone slabs with wide cracked joints filled with dark grit and drifts of fine ash dust.' },
  planks: { rough: [0.7, 0.2], metal: 0, bump: 2.4, p: 'an old boardwalk of dark weathered timber planks running left to right, with nail heads, gaps between boards, stains and splintered edges.' },
  rust: { rough: [0.8, 0.2], metal: 0.2, bump: 2.0, p: 'heavily corroded sheet steel: flaking layered rust in dark brown and dull orange, pitting, blackened patches.' },
  concrete: { rough: [0.82, 0.18], metal: 0, bump: 1.8, p: 'an old poured concrete surface, grimy, with dark water stains, fine cracks, repaired patches and exposed aggregate.' },
  moss: { rough: [0.9, 0.1], metal: 0, bump: 2.4, p: 'ground covered in dark damp moss and black decaying leaf litter, threaded with thin pale fungus filaments.' },
  ash: { rough: [0.95, 0.08], metal: 0, bump: 1.6, p: 'dry grey ash and cinders covering the ground, with small charred fragments and faint footprints worn smooth.' },
  fused: { rough: [0.3, 0.3], metal: 0.3, bump: 2.0, p: 'blackened, glassy, heat-fused metal slag with a web of fine cracks and a faint violet sheen deep in the cracks.' },
  mosaic: { rough: [0.4, 0.3], metal: 0, bump: 1.6, p: 'an ancient worn mosaic floor of small bone-white and dark teal ceramic tesserae laid in interlocking arcs, with thin tarnished brass inlay lines, cracked, dirty, a few tesserae missing.' },
  // the wild ground beyond the town
  basalt: { rough: [0.8, 0.2], metal: 0, bump: 3.0, p: 'bare dark charcoal volcanic basalt bedrock, broken into large irregular polygonal plates by deep narrow cracks, the rock pitted with small gas bubbles and weathered smooth on top, dark grit and fine gravel collected in the cracks.' },
  lavacrust: { rough: [0.6, 0.3], metal: 0, bump: 3.2, p: 'cooled black pahoehoe lava crust: thick ropy folds and wrinkled coils of solidified lava with a dull graphite sheen, a few fine contraction cracks, grey ash dusted in the hollows between the folds.' },
  regolith: { rough: [0.92, 0.1], metal: 0, bump: 2.6, p: 'dark damp charcoal-black soil and coarse black volcanic sand, strewn with small pebbles and angular chips of dark stone of many different sizes, a few thin dead rootlets.' },
  // the Vigil: the mountain's snow and ice, and what the temple is built of
  snow: { rough: [0.86, 0.12], metal: 0, bump: 1.5, p: 'fresh dry mountain snow seen from straight above: a smooth, almost uniform, very pale blue-white surface with a fine sugary crust of tiny ice crystals, lightly pitted, with a few very soft shallow hollows and low rounded swells that run in no particular direction. No ripples, no waves, no parallel lines, no ridges, no footprints, no rocks, no plants.' },
  glacier: { rough: [0.16, 0.3], metal: 0, bump: 1.3, p: 'pale turquoise glacier ice polished by the wind: clear blue-green ice with white fracture planes inside it, long thin cracks packed with frost, cloudy white streaks, and a dusting of blown snow lying in its shallow hollows. Pale and frosted, no dark patches.' },
  starfloor: { rough: [0.2, 0.3], metal: 0.25, bump: 1.1, p: 'a polished temple floor of large square slabs of dark blue-black stone with very thin joints, inlaid with thin lines of tarnished brass that form arcs, circles, small eight-pointed stars and constellation lines crossing from slab to slab like a star-chart; worn, with fine scratches and a little dust.' },
  ashlar: { rough: [0.8, 0.2], metal: 0, bump: 2.4, p: 'a wall of large dressed blocks of dark blue-grey stone laid in regular courses with fine tight joints, the faces tooled and weathered and pitted with age, a little pale dust in the joints.' },
  ribplate: { rough: [0.46, 0.25], metal: 0.6, bump: 2.4, p: 'the inner hull of an ancient starship made into a temple vault: dark gunmetal plates divided by raised riveted ribs that run straight up and down at even spacing, a thin strip of tarnished brass along each rib, fine engraved lines of constellations on the plates between, soot and age.' },
  bluecloth: { rough: [0.94, 0.06], metal: 0, bump: 1.2, p: 'a heavy, worn, dark blue woven wool cloth seen flat and close: a coarse even weave, faint lighter threadbare patches, and a sparse scattering of tiny faded gold eight-pointed stars woven into it.' },
  frostslate: { rough: [0.5, 0.35], metal: 0, bump: 2.6, p: 'dark blue-grey slate bedrock split into thin layers with sharp stepped edges, under a thin crust of white hoarfrost and fine ice crystals that lies thick in the cracks and hollows and leaves the raised stone almost bare.' },
};

const SIZE = 1024, BAND = 72;
const TEX = join(REPO, 'public', 'assets', 'tex');
const names = (list) => (list.length ? list : Object.keys(TILES));

/** Cross-fade a band along two edges onto the opposite ones, so the cropped image wraps without a seam. */
async function wrap(file, channels) {
  const { data, info } = await sharp(file).resize(SIZE + BAND, SIZE + BAND, { fit: 'fill' }).removeAlpha().toColourspace(channels === 1 ? 'b-w' : 'srgb').raw().toBuffer({ resolveWithObject: true });
  const W = info.width, C = info.channels, a = new Float32Array(SIZE * W * C), out = new Float32Array(SIZE * SIZE * C);
  const ss = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < W; x++) for (let c = 0; c < C; c++) {
    const k = y < BAND ? ss(y / BAND) : 1, v = data[(y * W + x) * C + c];
    a[(y * W + x) * C + c] = k < 1 ? v * k + data[((y + SIZE) * W + x) * C + c] * (1 - k) : v;
  }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) for (let c = 0; c < C; c++) {
    const k = x < BAND ? ss(x / BAND) : 1, v = a[(y * W + x) * C + c];
    out[(y * SIZE + x) * C + c] = k < 1 ? v * k + a[(y * W + x + SIZE) * C + c] * (1 - k) : v;
  }
  return { px: out, C };
}

async function build(name) {
  const t = TILES[name], cf = join(REPO, 'art', 'tiles', `${name}_0.png`), hf = join(REPO, 'art', 'tiles', `${name}_h_0.png`);
  if (!existsSync(cf)) { console.log(`skip ${name}: no colour image`); return; }
  const col = await wrap(cf, 3);
  // without a generated height map, brightness stands in for height
  const hgt = existsSync(hf) ? (await wrap(hf, 1)).px : Float32Array.from({ length: SIZE * SIZE }, (_, i) => col.px[i * 3] * 0.3 + col.px[i * 3 + 1] * 0.5 + col.px[i * 3 + 2] * 0.2);
  const N = SIZE, at = (x, y) => hgt[((y + N) % N) * N + ((x + N) % N)] / 255;
  const blur = (src, r) => {
    const tmp = new Float32Array(N * N), dst = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 0; for (let k = -r; k <= r; k++) s += src[y * N + ((x + k + N) % N)]; tmp[y * N + x] = s / (2 * r + 1); }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 0; for (let k = -r; k <= r; k++) s += tmp[((y + k + N) % N) * N + x]; dst[y * N + x] = s / (2 * r + 1); }
    return dst;
  };
  const h01 = Float32Array.from(hgt, (v) => v / 255), wide = blur(h01, 10);
  const c = Buffer.alloc(N * N * 3), n = Buffer.alloc(N * N * 3), orm = Buffer.alloc(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, r = col.px[i * 3] / 255, g = col.px[i * 3 + 1] / 255, b = col.px[i * 3 + 2] / 255, lum = r * 0.3 + g * 0.5 + b * 0.2;
    // occlusion: how far this point sits below its surroundings; a little of it is burnt into the colour as well
    const cav = Math.min(1, Math.max(0, (wide[i] - h01[i]) * 3.2)), ao = 1 - cav * 0.75;
    c[i * 3] = Math.round(col.px[i * 3] * (1 - cav * 0.25)); c[i * 3 + 1] = Math.round(col.px[i * 3 + 1] * (1 - cav * 0.25)); c[i * 3 + 2] = Math.round(col.px[i * 3 + 2] * (1 - cav * 0.25));
    const dx = (at(x + 1, y) - at(x - 1, y)) * t.bump, dy = (at(x, y + 1) - at(x, y - 1)) * t.bump, l = Math.hypot(dx, dy, 1);
    n[i * 3] = Math.round((-dx / l * 0.5 + 0.5) * 255); n[i * 3 + 1] = Math.round((dy / l * 0.5 + 0.5) * 255); n[i * 3 + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
    // rust and dirt (warm, saturated or simply dark) are rough and not metal
    const sat = Math.max(r, g, b) - Math.min(r, g, b), warm = Math.max(0, r - b) * 2.2, dirt = Math.min(1, warm + cav + Math.max(0, 0.22 - lum) * 2);
    const rough = Math.min(1, Math.max(0.06, t.rough[0] + (0.5 - lum) * t.rough[1] + dirt * 0.25 + sat * 0.1));
    orm[i * 3] = Math.round(ao * 255); orm[i * 3 + 1] = Math.round(rough * 255); orm[i * 3 + 2] = Math.round(t.metal * (1 - dirt) * 255);
  }
  await mkdir(TEX, { recursive: true });
  const save = (buf, suffix, q) => sharp(buf, { raw: { width: N, height: N, channels: 3 } }).webp({ quality: q, effort: 5 }).toFile(join(TEX, `${name}_${suffix}.webp`));
  await save(c, 'c', 90); await save(n, 'n', 92); await save(orm, 'orm', 88);
  console.log(`built ${name}${existsSync(hf) ? '' : ' (height from brightness)'}`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'gen') {
  await Promise.all(names(rest).map(async (k) => {
    try {
      const m = await image({ out: `art/tiles/${k}`, prompt: T + TILES[k].p, size: 'square_hd' });
      await image({ out: `art/tiles/${k}_h`, prompt: H, refs: [m.files[0].url], size: 'square_hd' });
    } catch (e) { console.log('FAILED', k, String(e.message).slice(0, 200)); }
  }));
} else if (cmd === 'build') {
  for (const k of names(rest)) await build(k);
} else if (cmd === 'sheet') {
  const list = names(rest).filter((k) => existsSync(join(TEX, `${k}_c.webp`))), cell = 384, cols = 4, parts = [];
  for (const [i, k] of list.entries()) {
    const tile = await sharp(await readFile(join(TEX, `${k}_c.webp`))).resize(cell / 2, cell / 2).toBuffer();
    const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
    for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) parts.push({ input: tile, left: x + ox * cell / 2, top: y + oy * cell / 2 });
    parts.push({ input: Buffer.from(`<svg width="${cell}" height="24"><rect width="${cell}" height="24" fill="#000a"/><text x="6" y="17" font-family="Helvetica" font-size="15" fill="#fff">${k}</text></svg>`), left: x, top: y });
  }
  await mkdir(join(REPO, 'art', 'sheets'), { recursive: true });
  await sharp({ create: { width: cols * cell, height: Math.ceil(list.length / cols) * cell, channels: 3, background: '#222' } }).composite(parts).jpeg({ quality: 86 }).toFile(join(REPO, 'art', 'sheets', 'tiles.jpg'));
  console.log('sheet art/sheets/tiles.jpg');
} else { console.log('commands: gen, build, sheet'); process.exit(1); }
