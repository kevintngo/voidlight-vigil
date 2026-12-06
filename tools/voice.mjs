// The spoken lines: ElevenLabs v4 through fal, checked by ear we do not have, and packed beside the sound effects.
//
//   node tools/voice.mjs [--takes 2] [--only vo_wake,vo_broken] [--pick vo_wake=2]
//
// For each line in LINES it records the takes that are not on disk yet (art/voice-raw/<line>_t<k>.mp3), sends every
// new take back through speech-to-text and compares what was heard with the words (art/voice-raw/check.json: nobody
// here can listen, so a take that says a word twice or drops one is caught that way), chooses the first take that
// was heard right (or the one named with --pick), and packs it: trimmed, played slow as a tape is (lower and larger,
// as the speaker is), levelled, and written to public/assets/sfx/<line>.m4a with its entry in manifest.json.
// The hall's answer is not baked in: the game's own desk sends the voice to its hall (src/audio/sound.ts, `say`).
// All paid calls go through tools/fal.mjs (spend log + cap). What is sent is the line and its direction, nothing else.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO, download, run } from './fal.mjs';

const TTS = 'elevenlabs/tts/eleven-v4', STT = 'fal-ai/elevenlabs/speech-to-text/scribe-v2';
const RAW = join(REPO, 'art', 'voice-raw'), OUT = join(REPO, 'public', 'assets', 'sfx');
// (estimates for the ledger: fal lists the speech model by the thousand characters and the transcription by the minute)
const USD_PER_KCHAR = 0.1, USD_PER_HEARING = 0.01;

// Who speaks. Ondine, the hall's keeper, is Evensong's Cantor remade for this place, and has her voice: a low, dark,
// unhurried woman's (the one Evensong cast after measuring three), held steady, said a little slow and played a
// little slow, as a tape is: lower and larger, as she is.
const SPEAKERS = {
  ondine: { voice: 'Lily', settings: { stability: 0.7, similarity_boost: 0.75, style: 0.05, speed: 0.86 }, semis: -1.2 },
};
// The words, and the direction the model performs and does not read. One line to a scene, each as short as it can be
// said (after Evensong's: an order and a reason; what follows from it). She had a third as she died, the letting go,
// "The watch is yours.": Kevin, 2026-12-06, "let's not have the line". She dies without a word.
const LINES = {
  vo_wake: { who: 'ondine', text: 'Turn back, knight. The watch is mine.', direction: '[low, calm, unhurried, quiet authority]' },
  vo_broken: { who: 'ondine', text: 'Then you will keep it with me.', direction: '[low, calm, cold, measured]' },
};
/** The level speech is packed at (dB, the mean of what is voiced), and the most any sample may stand at. */
const SPEECH_RMS = -20, CEIL = -1;

const { values: A } = parseArgs({ options: { takes: { type: 'string', default: '2' }, only: { type: 'string' }, pick: { type: 'string', multiple: true } } });
const only = A.only ? A.only.split(',') : null, takes = Number(A.takes);
const picked = Object.fromEntries((A.pick ?? []).map((p) => { const [n, k] = p.split('='); return [n, Number(k)]; }));
mkdirSync(RAW, { recursive: true });
const checkFile = join(RAW, 'check.json'), check = existsSync(checkFile) ? JSON.parse(readFileSync(checkFile, 'utf8')) : {};
const words = (s) => s.toLowerCase().replace(/\[[^\]]*\]/g, ' ').replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(Boolean);
/** How much of `want` was heard, in order (1: every word, and no more than them). */
function match(want, heard) {
  const a = words(want), b = words(heard), L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) L[i][j] = a[i - 1] === b[j - 1] ? L[i - 1][j - 1] + 1 : Math.max(L[i - 1][j], L[i][j - 1]);
  return L[a.length][b.length] / Math.max(a.length, b.length, 1);
}

function readWav(file) {
  const b = readFileSync(file);
  let o = 12, fmt = null, data = null;
  while (o + 8 <= b.length) { const id = b.toString('ascii', o, o + 4), n = b.readUInt32LE(o + 4); if (id === 'fmt ') fmt = o + 8; if (id === 'data') { data = [o + 8, Math.min(n, b.length - o - 8)]; break; } o += 8 + n + (n & 1); }
  const ch = b.readUInt16LE(fmt + 2), sr = b.readUInt32LE(fmt + 4), n = Math.floor(data[1] / 4 / ch), x = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < ch; c++) s += b.readFloatLE(data[0] + (i * ch + c) * 4); x[i] = s / ch; }
  return { sr, x };
}
function writeWav(file, sr, x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  writeFileSync(file, b);
}
const dB = (v) => 20 * Math.log10(Math.max(v, 1e-9)), lin = (d) => 10 ** (d / 20);
/** The mean level of what is voiced: frames of 30 ms that stand within 30 dB of the loudest. */
function voiced(x, sr) {
  const n = Math.floor(sr * 0.03), fr = [];
  for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let k = 0; k < n; k++) s += x[i + k] * x[i + k]; fr.push(s / n); }
  const top = Math.max(...fr), keep = fr.filter((f) => f > top * 1e-3);
  return Math.sqrt(keep.reduce((s, f) => s + f, 0) / Math.max(keep.length, 1));
}
/** The median pitch of what is voiced (Hz), by autocorrelation: a number for a voice nobody here can hear. */
function pitch(x, sr) {
  const n = Math.floor(sr * 0.05), lo = Math.floor(sr / 300), hi = Math.floor(sr / 45), f0 = [];
  let top = 0; for (const v of x) top = Math.max(top, Math.abs(v));
  for (let i = 0; i + n + hi < x.length; i += n) {
    let e = 0; for (let k = 0; k < n; k++) e += x[i + k] * x[i + k];
    if (Math.sqrt(e / n) < top * 0.08) continue;
    let best = 0, lag = 0;
    for (let L = lo; L <= hi; L++) { let s = 0, d = 0; for (let k = 0; k < n; k++) { s += x[i + k] * x[i + k + L]; d += x[i + k + L] * x[i + k + L]; } const r = s / Math.sqrt(e * d + 1e-12); if (r > best) { best = r; lag = L; } }
    if (best > 0.5) f0.push(sr / lag);
  }
  f0.sort((a, b) => a - b);
  return f0.length ? f0[f0.length >> 1] : 0;
}
/** Played slow, as a tape: every sample read at `speed` of the rate it was written at (Catmull-Rom between samples). */
function tape(x, speed) {
  const n = Math.floor((x.length - 3) / speed), y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = 1 + i * speed, k = Math.floor(t), f = t - k, a = x[k - 1], b = x[k], c = x[k + 1], d = x[k + 2];
    y[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
  return y;
}

const TMP = mkdtempSync(join(tmpdir(), 'voice-'));
try {
  const manifestFile = join(OUT, 'manifest.json'), manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  for (const [name, L] of Object.entries(LINES)) {
    if (only && !only.includes(name)) continue;
    const S = SPEAKERS[L.who], said = `${L.direction} ${L.text}`;
    // ---- say
    for (let k = 1; k <= takes; k++) {
      const mp3 = join(RAW, `${name}_t${k}.mp3`);
      if (existsSync(mp3)) continue;
      const { result } = await run(TTS, { text: said, voice: S.voice, output_format: 'mp3_44100_128', ...S.settings, seed: 100 * k + name.length }, { est: Math.max(0.01, (said.length / 1000) * USD_PER_KCHAR), meta: { kind: 'voice', out: `${name}_t${k}` } });
      const url = result?.audio?.url;
      if (!url) throw new Error('no audio in response: ' + JSON.stringify(result).slice(0, 300));
      await download(url, mp3);
      writeFileSync(join(RAW, `${name}_t${k}.json`), JSON.stringify({ endpoint: TTS, voice: S.voice, settings: S.settings, said, url }, null, 2));
    }
    // ---- check
    for (let k = 1; k <= takes; k++) {
      const key = `${name}_t${k}`;
      if (check[key]?.said === said) continue;
      const src = JSON.parse(readFileSync(join(RAW, `${key}.json`), 'utf8'));
      const { result } = await run(STT, { audio_url: src.url, diarize: false, tag_audio_events: false, language_code: 'eng' }, { est: USD_PER_HEARING, meta: { kind: 'hearing', out: key } });
      const wav = join(TMP, `${key}.wav`); execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEF32', join(RAW, `${key}.mp3`), wav]);
      const { sr, x } = readWav(wav);
      check[key] = { said, heard: result?.text ?? '', match: +match(L.text, result?.text ?? '').toFixed(2), seconds: +(x.length / sr).toFixed(2), pitch_hz: +pitch(x, sr).toFixed(0) };
      writeFileSync(checkFile, JSON.stringify(check, null, 2) + '\n');
    }
    for (let k = 1; k <= takes; k++) { const c = check[`${name}_t${k}`]; console.log(`${c.match >= 0.99 ? 'ok ' : 'BAD'} ${name}_t${k}  match ${c.match.toFixed(2)}  ${c.seconds.toFixed(2)} s  ${c.pitch_hz} Hz  "${c.heard}"`); }
    // ---- pack
    let k = picked[name] ?? 0;
    if (!k) for (let i = 1; i <= takes && !k; i++) if (check[`${name}_t${i}`].match >= 0.99) k = i;
    if (!k) { console.log(`${name}: no take was heard right; not packed`); continue; }
    const wav = join(TMP, `${name}.wav`); execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEF32', join(RAW, `${name}_t${k}.mp3`), wav]);
    let { sr, x } = readWav(wav);
    // trimmed to the speech (a breath of room before it, the tail of the last word after it)
    let top = 0; for (const v of x) top = Math.max(top, Math.abs(v));
    let i0 = 0, i1 = x.length - 1; while (i0 < x.length && Math.abs(x[i0]) < top * 0.02) i0++; while (i1 > i0 && Math.abs(x[i1]) < top * 0.012) i1--;
    x = x.slice(Math.max(0, i0 - Math.floor(sr * 0.05)), Math.min(x.length, i1 + Math.floor(sr * 0.3)));
    x = tape(x, 2 ** (S.semis / 12));
    const g = lin(SPEECH_RMS) / voiced(x, sr);
    for (let i = 0; i < x.length; i++) x[i] *= g;
    // (what stands over the ceiling is rounded off, not cut)
    const c = lin(CEIL); for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > c * 0.7) x[i] = Math.sign(x[i]) * (c * 0.7 + c * 0.3 * Math.tanh((a - c * 0.7) / (c * 0.3))); }
    const fi = Math.floor(sr * 0.02), fo = Math.floor(sr * 0.12);
    for (let i = 0; i < fi; i++) x[i] *= i / fi; for (let i = 0; i < fo; i++) x[x.length - 1 - i] *= i / fo;
    writeWav(wav, sr, x);
    const out = join(OUT, `${name}.m4a`);
    execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '112000', wav, out]); execFileSync('afinfo', [out]);
    let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
    manifest[name] = { file: `${name}.m4a`, dur: +(x.length / sr).toFixed(3), peak: +dB(pk).toFixed(1), rms: +dB(voiced(x, sr)).toFixed(1), onset: null, ch: 1, voice: { take: k, text: L.text, pitch_hz: +(check[`${name}_t${k}`].pitch_hz * 2 ** (S.semis / 12)).toFixed(0) } };
    console.log(`packed ${name}: take ${k}, ${manifest[name].dur.toFixed(2)} s, about ${manifest[name].voice.pitch_hz} Hz as played`);
  }
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
} finally { rmSync(TMP, { recursive: true, force: true }); }
