// The one command that rebuilds the music.
//
//   node tools/music/build.mjs                 every piece: desk, level, lay out, encode, measure, music.json
//   node tools/music/build.mjs vigil open      only these
//   node tools/music/build.mjs --json          only rewrite music.json from what is already built
//   node tools/music/build.mjs vigil --wav     also keep each layer as a WAV in art/music/<piece>/ (for looking at)
//
// A piece is a score in tools/music/scores/<piece>.txt and a line of the plan below. It is one of two things:
//
//   a set    a loop in layers. The score is sounded twice through and the second time is kept (the ring of the last
//            bars is already in its first), with the first thirty milliseconds faded across from what came after the
//            end, so that the end runs into the beginning exactly. Each layer becomes one file laid out as
//                 the last LEAD seconds of the loop | the loop | its first LEAD seconds again
//            and the game loops from LEAD to LEAD + period: whatever a decoder adds or drops at the start of a file, a
//            window one period long of something that repeats is seamless. Every layer of a set is cut at the same
//            samples, so they stay together for as long as they play.
//   a cue    played once, against a scene. One file, cut where its ring has died; `end` is where its last bar line
//            falls, which is where whatever follows it begins.
//
// Levels: one gain for all the layers of a piece, chosen so that the layers named in `ref`, played together, are as
// loud as `lufs` says (ITU-R BS.1770, the renderer's own meter). The balance between layers is the score's business.
// A cue that runs into a set takes that set's gain instead (`follow`), and its `lufs` is only what it is hoped to come
// out at: build the set first (building everything does).
// Peaks: every layer of a piece together stays under CEILING; if it would not, the piece is turned down and says so.
//
// The instruments are CC0 samples (VSCO 2 CE and VCSL, Versilian Studios) played by the serenade renderer, which is
// outside this repository: see desk.mjs. There is no ffmpeg here: AAC is encoded by macOS's afconvert.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SR, db, lin, loudness, sound } from './desk.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.resolve(HERE, '..', '..');
const SCORES = path.join(HERE, 'scores'), OUT = path.join(REPO, 'public', 'assets', 'music'), KEEP = path.join(REPO, 'art', 'music');
const LEAD = 0.25, SEAM = 0.03, CEILING = -1.5, BITRATE = 160000;

/**
 * The plan. `ref`: the layers that are heard together most of the time; `lufs`: how loud those are to be.
 * A cue says what it runs into (`then`) and how it ends there (`tail`): 'cut' when its last bars are the set's own last
 * bars (the set's first bar already rings with them, so the cue is let go on the bar line), 'ring' when it rings out
 * over the set's entry. A cue with `follow` takes that set's gain instead of a loudness of its own: the tracks they
 * share sit at the same seats in both scores, so one runs into the other without a step in level.
 */
export const PLAN = {
  // the Vigil: one loop of sixteen bars heard five ways
  vigil: { kind: 'set', ref: ['air', 'tune'], lufs: -25 },
  // the Instrument: two loops (before it is broken open, and after), each a ground and what rides on it
  boss1: { kind: 'set', ref: ['low', 'top'], lufs: -18.5 },
  boss2: { kind: 'set', ref: ['low', 'top'], lufs: -17.5 },
  // scenes
  open: { kind: 'cue', follow: 'vigil', lufs: -22, then: 'vigil', tail: 'ring' },
  wake: { kind: 'cue', follow: 'boss1', lufs: -19, then: 'boss1', tail: 'cut' },
  broken: { kind: 'cue', follow: 'boss2', lufs: -18, then: 'boss2', tail: 'ring' },
  unmade: { kind: 'cue', follow: 'vigil', lufs: -20, then: 'vigil', tail: 'ring' },
};

function writeWav(file, L, R) {
  const n = L.length, buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  let seed = 12345;
  const dither = () => { seed = (seed * 1664525 + 1013904223) >>> 0; const a = seed / 4294967296; seed = (seed * 1664525 + 1013904223) >>> 0; return a + seed / 4294967296 - 1; };
  for (let i = 0, o = 44; i < n; i++, o += 4) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767 + dither()))), o);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767 + dither()))), o + 2);
  }
  fs.writeFileSync(file, buf);
}
const peakOf = (L, R) => { let p = 0; for (let i = 0; i < L.length; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > p) p = a; if (b > p) p = b; } return p; };
const sumOf = (parts, n) => { const L = new Float32Array(n), R = new Float32Array(n); for (const p of parts) for (let i = 0; i < n; i++) { L[i] += p.L[i]; R[i] += p.R[i]; } return { L, R }; };
const rmsOf = (L, R, a, b) => { let s = 0; for (let i = a; i < b; i++) s += L[i] * L[i] + R[i] * R[i]; return Math.sqrt(s / (2 * Math.max(1, b - a))); };

function encode(name, L, R, tmp) {
  const wav = path.join(tmp, name + '.wav'), out = path.join(OUT, name + '.m4a');
  writeWav(wav, L, R);
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', String(BITRATE), '-q', '127', wav, out]);
  execFileSync('afinfo', [out]);                    // throws if the file does not open
  return { file: name + '.m4a', bytes: fs.statSync(out).size };
}

function build(name, o, made) {
  const P = PLAN[name], file = path.join(SCORES, name + '.txt');
  if (!P) throw new Error(`no such piece in the plan: ${name}`);
  const t0 = Date.now(), r = sound(fs.readFileSync(file, 'utf8'), { round: P.kind === 'set' });
  for (const p of r.problems || []) console.log(`  ${p.isFatal ? 'FATAL' : 'note'} ${name}.txt:${p.line}: ${p.text}`);
  if (!r.ok) throw new Error(`${name}: the score cannot be played`);
  const names = Object.keys(r.layers), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'music-'));
  const entry = { kind: P.kind, bpm: r.tempo, files: {} };
  try {
    let parts;                                      // layer -> { L, R } as it will be encoded
    if (P.kind === 'set') {
      const a = Math.round(r.round.t0 * SR), b = Math.round(r.round.t1 * SR), period = b - a, lead = Math.round(LEAD * SR), seam = Math.round(SEAM * SR);
      if (b + seam > r.n) throw new Error(`${name}: nothing was sounded after the loop's end to fold over its start`);
      parts = {};
      for (const k of names) {
        const src = r.layers[k], body = { L: src.L.slice(a, b), R: src.R.slice(a, b) };
        // the join: what came after the end fades across into the beginning
        for (let i = 0; i < seam; i++) { const u = i / seam; body.L[i] = body.L[i] * u + src.L[b + i] * (1 - u); body.R[i] = body.R[i] * u + src.R[b + i] * (1 - u); }
        const L = new Float32Array(period + 2 * lead), R = new Float32Array(period + 2 * lead);
        L.set(body.L.subarray(period - lead), 0); L.set(body.L, lead); L.set(body.L.subarray(0, lead), lead + period);
        R.set(body.R.subarray(period - lead), 0); R.set(body.R, lead); R.set(body.R.subarray(0, lead), lead + period);
        parts[k] = { L, R };
      }
      entry.bars = r.round.bars; entry.period = period / SR; entry.lead = LEAD; entry.bar = period / SR / r.round.bars;
    } else {
      // a cue: until its ring is fifty decibels under its loudest half second, and never less than its last bar line
      const all = sumOf(names.map((k) => r.layers[k]), r.n), win = Math.round(0.5 * SR);
      let top = 0;
      for (let i = 0; i + win <= r.n; i += win) top = Math.max(top, rmsOf(all.L, all.R, i, i + win));
      let end = r.n;
      while (end - win > r.musicEnd * SR && rmsOf(all.L, all.R, end - win, end) < top * lin(-50)) end -= Math.round(0.1 * SR);
      const fade = Math.round(0.4 * SR);
      parts = {};
      for (const k of names) {
        const L = r.layers[k].L.slice(0, end), R = r.layers[k].R.slice(0, end);
        for (let i = 0; i < fade; i++) { const u = i / fade; L[end - 1 - i] *= u; R[end - 1 - i] *= u; }
        parts[k] = { L, R };
      }
      entry.dur = +(end / SR).toFixed(3); entry.end = +r.musicEnd.toFixed(4); entry.marks = Object.fromEntries(r.sections.map((s) => [s.name, +s.t0.toFixed(3)]));
      if (P.then) entry.then = P.then;
      if (P.tail) entry.tail = P.tail;
    }
    const len = parts[names[0]].L.length;
    // the level: one gain for the piece
    const ref = sumOf((P.ref || names).map((k) => { if (!parts[k]) throw new Error(`${name}: the plan's ref names a layer the score has not got: ${k}`); return parts[k]; }), len);
    let gain = P.lufs - loudness(ref.L, ref.R);
    if (P.follow) { if (!made[P.follow]) throw new Error(`${name} follows ${P.follow}, which has not been built`); gain = made[P.follow].gain; }
    const all = sumOf(names.map((k) => parts[k]), len), over = db(peakOf(all.L, all.R)) + gain - CEILING;
    if (over > 0) { console.log(`  ${name}: all its layers together would peak ${over.toFixed(1)} dB over the ceiling: turned down by that${P.follow ? ` (so it no longer sits level with ${P.follow}: seat it lower in its score)` : ''}`); gain -= over; }
    const g = lin(gain);
    fs.mkdirSync(OUT, { recursive: true });
    const rows = [];
    for (const k of names) {
      const { L, R } = parts[k];
      for (let i = 0; i < len; i++) { L[i] *= g; R[i] *= g; }
      const id = P.kind === 'set' ? `${name}_${k}` : name + (names.length > 1 ? `_${k}` : '');
      const e = encode(id, L, R, tmp);
      entry.files[k] = e.file;
      if (o.wav) { fs.mkdirSync(path.join(KEEP, name), { recursive: true }); writeWav(path.join(KEEP, name, k + '.wav'), L, R); }
      rows.push(`${k} ${loudness(L, R).toFixed(1)} LUFS, peak ${db(peakOf(L, R)).toFixed(1)}, ${(e.bytes / 1024).toFixed(0)} kB`);
    }
    if (P.kind === 'set') {
      // the join, measured: the step across it against the steps on either side of it
      const lead = Math.round(LEAD * SR), period = len - 2 * lead;
      let worst = 0;
      for (const k of names) { const L = parts[k].L; let near = 0; for (let i = -64; i < 64; i++) near = Math.max(near, Math.abs(L[lead + period + i] - L[lead + period + i - 1])); worst = Math.max(worst, Math.abs(L[lead] - L[lead + period - 1]) / Math.max(1e-6, near)); }
      entry.join = +worst.toFixed(2);
    }
    const sumAll = sumOf(names.map((k) => parts[k]), len);
    entry.gain = +gain.toFixed(3); entry.lufs = +loudness(sumAll.L, sumAll.R).toFixed(1); entry.peak = +db(peakOf(sumAll.L, sumAll.R)).toFixed(1);
    console.log(`${name.padEnd(8)} ${P.kind} ${r.tempo} bpm ${P.kind === 'set' ? `${entry.bars} bars, ${entry.period.toFixed(3)} s round, join ${entry.join}` : `${entry.dur.toFixed(2)} s, ends ${entry.end.toFixed(3)}`}, gain ${gain.toFixed(1)} dB, all together ${entry.lufs} LUFS peak ${entry.peak}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    for (const row of rows) console.log('    ' + row);
    for (const t of r.tracks) console.log(`      ${t.layer.padEnd(6)} ${t.name.padEnd(6)} ${String(t.instrument).padEnd(13)} ${t.role.padEnd(6)} seat ${String(t.seat).padStart(6)} send ${t.send}  ${String(t.notes).padStart(4)} notes  rms ${(t.rms + gain).toFixed(1)}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return entry;
}

const args = process.argv.slice(2), flags = new Set(args.filter((a) => a.startsWith('--'))), wanted = args.filter((a) => !a.startsWith('--'));
const manifestFile = path.join(OUT, 'music.json');
const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
if (!flags.has('--json')) for (const name of wanted.length ? wanted : Object.keys(PLAN)) {
  if (!fs.existsSync(path.join(SCORES, name + '.txt'))) { console.log(`${name}: no score yet (tools/music/scores/${name}.txt)`); continue; }
  manifest[name] = build(name, { wav: flags.has('--wav') }, manifest);
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(manifestFile, JSON.stringify(Object.fromEntries(Object.keys(PLAN).filter((k) => manifest[k]).map((k) => [k, manifest[k]])), null, 2) + '\n');
