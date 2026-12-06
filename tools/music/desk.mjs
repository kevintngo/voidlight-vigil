// The mixing desk for the game's music: a text score in, one stereo mix per LAYER out.
//
// The music is written as serenade scores (plain text: tracks, sections, chords, notes; the format is described in the
// renderer's guide/composing.md) and sounded by that renderer's sampler on its CC0 instrument bank (VSCO 2 CE and VCSL,
// Versilian Studios). The renderer lives outside this repository and is used as a library, read-only: its score reader
// and players, its sampler, its room. Say where it is with VF_SCORE_ENGINE if it is not in the usual place.
//
// What this desk adds is layers. A game's music is not one mix: the same sixteen bars are heard as a cold air on the
// road, with a tune over it when nothing is near, with a pulse under it when something wakes and with drums when it
// comes to blows. So every track of a score belongs to a layer, each layer is seated and put in the room by itself, and
// the layers of one score are the same length to the sample: played together they are the whole score, and the game
// brings each up and down as it likes.
//
// Directions to the desk are comment lines in the score (the renderer's reader skips them):
//
//   #mix layer air = vib, hi          the tracks of a layer (a track named in no layer goes to `main`)
//   #mix room space=hall wet=1.0      the room for the whole score; wet scales every send
//   #mix finish air=1.5 mud=-1 airhz=6500
//   #mix track vla,vc gain=-3 send=0.6 lp=5000 hp=120 seat=-6 dry=1 pan=-0.2
//   #mix env vla 1:1=-6 3:1=0         a fader ride for a track (or a,b or *), in dB, at bar:beat points
//
// Nothing here is automatic: no compressor, no limiter, no loudness target. build.mjs levels and encodes afterwards.
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const ENGINE = process.env.VF_SCORE_ENGINE || path.join(os.homedir(), 'Documents/games/nightsky/serenade-bundle/plugin');
const use = (rel) => import(pathToFileURL(path.join(ENGINE, rel)).href);
const { parseScore } = await use('shared/score.js');
const { perform } = await use('shared/perform.js');
const { openBank } = await use('engine/bank.mjs');
const { renderTrack } = await use('engine/render.mjs');
const { SR, SPACES, biquad, filterBoth, reverb, loudness } = await use('engine/fx.mjs');
export { SR, loudness };

const SEAT = { lead: 0, keys: -3.0, bass: -2.5, drums: -1.5, pad: -9.5, colour: -5.0 };  // as the renderer seats them
const CUT = { lead: 90, keys: 45, bass: 32, drums: 30, pad: 110, colour: 150 };          // rumble cleared per role, Hz
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const db = (x) => 20 * Math.log10(Math.max(1e-12, x));
export const lin = (d) => Math.pow(10, d / 20);

function directions(text, say) {
  const d = { room: { space: null, wet: 1 }, finish: { air: 1.5, mud: -1.0, airhz: 6500 }, tracks: {}, envs: [], layers: {} };
  for (const [i, raw] of text.split('\n').entries()) {
    const m = /^\s*#mix\s+(\w+)\s*(.*)$/.exec(raw);
    if (!m) continue;
    const kind = m[1], rest = m[2].trim(), words = rest.split(/\s+/).filter(Boolean);
    const kv = (list) => Object.fromEntries(list.map((w) => { const k = w.indexOf('='); return k < 0 ? [w, true] : [w.slice(0, k), w.slice(k + 1)]; }));
    if (kind === 'layer') {
      const q = /^(\w+)\s*=\s*(.+)$/.exec(rest);
      if (!q) { say(i + 1, '#mix layer should look like: #mix layer name = track, track'); continue; }
      for (const t of q[2].split(/[\s,]+/).filter(Boolean)) d.layers[t] = q[1];
    } else if (kind === 'room') { const o = kv(words); if (o.space) d.room.space = o.space; if (o.wet !== undefined) d.room.wet = Number(o.wet); }
    else if (kind === 'finish') { const o = kv(words); for (const k of ['air', 'mud', 'airhz']) if (o[k] !== undefined) d.finish[k] = Number(o[k]); }
    else if (kind === 'track') {
      const names = words.shift().split(','), o = kv(words);
      for (const k of Object.keys(o)) if (!['gain', 'send', 'lp', 'hp', 'seat', 'dry', 'pan'].includes(k)) say(i + 1, `#mix track: I do not know "${k}"`);
      for (const n of names) d.tracks[n] = { ...(d.tracks[n] || {}), ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)])) };
    } else if (kind === 'env') {
      const names = words.shift().split(','), points = [];
      for (const w of words) {
        const p = /^(\d+):([\d.]+)=([+-]?[\d.]+)$/.exec(w);
        if (!p) { say(i + 1, `#mix env: "${w}" should look like bar:beat=dB`); continue; }
        points.push({ bar: Number(p[1]), beat: Number(p[2]), db: Number(p[3]) });
      }
      for (const n of names) d.envs.push({ target: n, points });
    } else say(i + 1, `#mix: I do not know "${kind}"`);
  }
  return d;
}

/** A score that goes round: every section again after the last, so that the second time through begins with the ring of the first in it. */
function twice(source) {
  const names = [];
  for (const line of source.split('\n')) { const m = /^\[([^\]]+)\]/.exec(line.trim()); if (m) names.push(m[1].trim()); }
  if (new Set(names).size !== names.length) throw new Error('a loop needs every section to have a name of its own');
  return source.replace(/\s*$/, '\n') + names.map((n) => `\n[${n}~] like=${n}\n`).join('');
}

/**
 * Sound a score. `round`: it is a loop, and is played twice through (the second time is the one to keep).
 * Returns { ok, problems, layers: { name: { L, R } }, n, bars: [seconds], musicEnd, round: { t0, t1 } | null, tracks: [...] }.
 */
export function sound(source, { round = false, bankDir = path.join(ENGINE, 'instruments') } = {}) {
  const problems = [], said = new Set();
  const say = (line, text) => { const k = `${line}:${text}`; if (!said.has(k)) { said.add(k); problems.push({ line, text }); } };
  const text = round ? twice(source) : source;
  const song = parseScore(text);
  for (const p of song.problems) problems.push(p);
  if (problems.some((p) => p.isFatal)) return { ok: false, problems };
  const perf = perform(song);
  for (const p of perf.problems) problems.push(p);
  const dir = directions(source, say);
  const playing = perf.tracks.filter((t) => t.instrument && (t.notes.length || t.hits.length));
  if (!playing.length) return { ok: false, problems: [...problems, { line: 0, text: 'nothing in the score plays a note', isFatal: true }] };
  for (const name of [...Object.keys(dir.tracks), ...Object.keys(dir.layers)]) if (!perf.tracks.some((t) => t.name === name)) say(0, `#mix: there is no track called "${name}"`);

  const space = dir.room.space && SPACES[dir.room.space] ? dir.room.space : SPACES[song.space] ? song.space : 'hall';
  const tail = SPACES[space].rt * 1.25 + 1.2;
  const n = Math.ceil((perf.musicEnd + tail) * SR);
  const bank = openBank(bankDir);
  const barBeats = perf.barBeats, B = perf.beats, half = (perf.bars.length - 1) / 2;
  const beatTime = (b) => { const i = Math.floor(b), f = b - i; if (i >= B.length - 1) return B[B.length - 1] + (b - (B.length - 1)) * (B[B.length - 1] - B[B.length - 2]); return B[i] + (B[i + 1] - B[i]) * f; };
  const timeOf = (bar, beat) => beatTime((bar - 1) * barBeats + (beat - 1));
  const HOP = 256;
  const rideOf = (points) => {
    // (a loop's rides are written for one time through, and ride the second as they rode the first)
    const all = round ? [...points, ...points.map((p) => ({ ...p, bar: p.bar + half }))] : points;
    const pts = all.map((p) => ({ t: timeOf(p.bar, p.beat), db: p.db })).sort((a, b) => a.t - b.t);
    const g = new Float32Array(Math.ceil(n / HOP) + 2);
    for (let h = 0; h < g.length; h++) {
      const t = (h * HOP) / SR;
      let v;
      if (!pts.length) v = 0;
      else if (t <= pts[0].t) v = pts[0].db;
      else if (t >= pts[pts.length - 1].t) v = pts[pts.length - 1].db;
      else { let k = 0; while (pts[k + 1].t < t) k++; const a = pts[k], b = pts[k + 1]; v = a.db + ((b.db - a.db) * (t - a.t)) / Math.max(1e-9, b.t - a.t); }
      g[h] = lin(v);
    }
    return g;
  };
  const ride = (L, R, g) => { for (let i = 0; i < L.length; i++) { const h = i / HOP, k = h | 0, f = h - k, v = g[k] + (g[k + 1] - g[k]) * f; L[i] *= v; R[i] *= v; } };

  const bus = {};                                   // layer -> { dL, dR, sL, sR }
  const tL = new Float32Array(n), tR = new Float32Array(n), report = [];
  for (const track of playing) {
    tL.fill(0); tR.fill(0);
    const o = dir.tracks[track.name] || {}, layer = dir.layers[track.name] || 'main';
    const own = renderTrack(track, tL, tR, bank, (t) => say(0, t));
    filterBoth(tL, tR, biquad('highpass', o.hp ?? CUT[track.role] ?? 60, 0.7));
    if (o.lp) filterBoth(tL, tR, biquad('lowpass', o.lp, 0.7));
    const seat = (o.seat ?? SEAT[track.role] ?? -6) + 20 * Math.log10(track.level || 1) + (o.gain ?? 0), g0 = lin(seat);
    const lean = ((clamp(o.pan ?? 0, -1, 1) + 1) * Math.PI) / 4, gl = g0 * Math.cos(lean) * Math.SQRT2, gr = g0 * Math.sin(lean) * Math.SQRT2;
    for (let i = 0; i < n; i++) { tL[i] *= gl; tR[i] *= gr; }
    for (const e of dir.envs) if (e.target === track.name || e.target === '*') ride(tL, tR, rideOf(e.points));
    const send = clamp(o.send ?? own, 0, 1.5) * dir.room.wet, dry = o.dry ?? 1;
    const b = bus[layer] || (bus[layer] = { dL: new Float32Array(n), dR: new Float32Array(n), sL: new Float32Array(n), sR: new Float32Array(n) });
    let peak = 0, sum = 0;
    for (let i = 0; i < n; i++) { const l = tL[i], r = tR[i]; b.dL[i] += l * dry; b.dR[i] += r * dry; b.sL[i] += l * send; b.sR[i] += r * send; const a = Math.max(Math.abs(l), Math.abs(r)); if (a > peak) peak = a; sum += l * l + r * r; }
    report.push({ name: track.name, layer, instrument: track.instrument, role: track.role, seat: +seat.toFixed(1), send: +send.toFixed(2), notes: track.notes.length + track.hits.length, peak: +db(peak).toFixed(1), rms: +db(Math.sqrt(sum / (2 * n))).toFixed(1) });
  }
  // each layer in the room by itself (the room is linear: together they are the score in the room)
  const layers = {};
  for (const [name, b] of Object.entries(bus)) {
    const [wL, wR] = reverb(b.sL, b.sR, space);
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { L[i] = b.dL[i] + wL[i]; R[i] = b.dR[i] + wR[i]; }
    filterBoth(L, R, biquad('highpass', 27, 0.7));
    if (dir.finish.air) filterBoth(L, R, biquad('highshelf', dir.finish.airhz, 0.7, dir.finish.air));
    if (dir.finish.mud) filterBoth(L, R, biquad('peak', 280, 0.9, dir.finish.mud));
    layers[name] = { L, R };
  }
  return {
    ok: true, problems, layers, n, space, bars: perf.bars, beats: perf.beats, musicEnd: perf.musicEnd, tempo: perf.tempo, barBeats,
    sections: perf.sections.map((s) => ({ name: s.name, t0: s.t0, t1: s.t1, bars: s.bars })),
    round: round ? { t0: perf.bars[half], t1: perf.bars[half * 2], bars: half } : null, tracks: report,
  };
}
