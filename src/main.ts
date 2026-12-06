// Voidlight: The Vigil. Boot (assets, the title screen), the frame loop, and the camera that stands behind the knight's
// shoulder and goes where the player turns it.
import { Vector3 } from 'three';
import { initMaterials, loadSurfaces } from './content/surfaces';
import { Sound } from './audio/sound';
import { Music } from './audio/music';
import { Weather } from './audio/weather';
import { Cine, type View } from './cine/cine';
import { Clock } from './core/clock';
import { LITE } from './core/device';
import { Input } from './core/input';
import { clamp, damp, lerp } from './core/math';
import { loadAssets, strays, updateLods } from './engine/assets';
import { Contact } from './engine/contact';
import { makeEnvironment } from './engine/environment';
import { initGeoms } from './engine/geometry';
import { Lights } from './engine/lights';
import { uSpark } from './engine/materials';
import { FX } from './engine/particles';
import { Post, Q, renderer, scene } from './engine/post/pipeline';
import { AOU, FXU, GRADEU, OUTU, RESU, SSRU, VOLU } from './engine/post/shaders';
import { LENS, STORM, uHero, uTime, uViewH } from './engine/uniforms';
import { CAM, PUNCH, SHAKE, VIEW, applyCamera, camera, worldToScreen } from './engine/view';
import { Foes, loadWardens } from './foes/foes';
import { Loadout } from './hero/loadout';
import { ABILITIES } from './hero/abilities';
import { HEROES, Hero, loadHero } from './hero/hero';
import { Hud } from './ui/hud';
import { Title } from './ui/title';
import { Rubble } from './vfx/rubble';
import { VFX } from './vfx/stage';
import { B } from './world/builder';
import { Land } from './world/land';
import { LEVELS, type Level } from './world/level';
import { Rain } from './world/rain';
import { Storm } from './world/storm';
import type { NavField } from './world/nav';
import { buildViewer } from './dev/viewer';

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const bootEl = document.getElementById('boot')!, barEl = document.getElementById('bar')!;
const progress = (p: number): void => { barEl.style.width = Math.round(p * 100) + '%'; };

let hero: Hero | null = null;
let nav: NavField | null = null;
let level: Level | null = null;
/** What the page was asked for (?cine=0: no opening or scenes; ?go: straight in, past the title screen). */
const ASK = new URLSearchParams(location.search);
/** The place, and who goes into it: there is one of each. */
const PLACE = 'vigil', WHO = 'mira';
let ready = false;
const errors = new Set<string>();
const _v = new Vector3();

/** Yields true while it is only waiting (for downloads), so the frame can stop stepping it. */
function* bootSeq(): Generator<boolean> {
  if (!Post.init(canvas)) throw new Error('WebGL2 required');
  // a browser keeps sound shut until the page has been touched (the title screen's first click does it). A finger only
  // counts as it lifts, and a phone shuts the sound again whenever the page is put away: so every lift asks again.
  const wake = (): void => { void Sound.init().then(() => Music.init()); const c = Sound.ctx; if (c && c.state !== 'running') void c.resume(); };
  for (const k of ['pointerdown', 'pointerup', 'touchend', 'keydown']) window.addEventListener(k, wake, true);
  // (a phone lets a model's pictures go once the card has them (assets.ts): should the card lose them, the page starts over)
  if (LITE) canvas.addEventListener('webglcontextrestored', () => location.reload());
  const aniso = Math.min(LITE ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  Post.resize();
  let models = 0, surfaces = 0, heroDone = false, wardsDone = false, failed: unknown = null;
  const fail = (e: unknown): void => { failed = e; };
  // everything the place is built from is fetched while the title screen is up
  const view = import.meta.env.DEV ? ASK.get('view') : null;
  const needs = [...LEVELS[PLACE].models, HEROES[WHO].blade];
  loadAssets(aniso, (p) => { models = p; }, view ? undefined : needs).catch(fail);
  loadSurfaces(aniso, (p) => { surfaces = p; }).catch(fail);
  loadWardens(aniso).then(() => { wardsDone = true; }, fail);
  initGeoms(); FX.init(); Lights.init(scene); VFX.init(); Land.init(); Rubble.init(); makeEnvironment(renderer, scene); yield false;
  // the title screen: one press, which is also what lets the page make a sound (a link with ?go, or a level asked for
  // by name as the old links did, goes straight in)
  let go = !!view || ASK.has('go') || ASK.has('level');
  if (!go) { bootEl.classList.add('wait'); Title.show(LEVELS[PLACE]).then(() => { go = true; bootEl.classList.remove('wait'); }, fail); }
  while (!go) { if (failed) throw failed; progress((models * 0.75 + surfaces * 0.25) * 0.6); yield true; }
  while (models < 1 || surfaces < 1 || !wardsDone) { if (failed) throw failed; progress((models * 0.75 + surfaces * 0.25) * 0.6); yield true; }
  loadHero(aniso, WHO).then(() => { heroDone = true; }, fail);
  while (!heroDone) { if (failed) throw failed; yield true; }
  initMaterials(); yield false;
  level = LEVELS[PLACE];
  Sound.setBed(level.bed ?? 'ambience'); Sound.room = level.room ?? 1;
  document.title = 'Voidlight: ' + level.name;
  const built = view ? buildViewer(view) : level.build();
  let step = built.next();
  while (!step.done) { progress(0.6 + 0.38 * step.value.p); yield false; step = built.next(); }
  nav = step.value.nav;
  const field = nav;
  Rubble.ground((x, z) => field.height(x, z));
  hero = new Hero();
  hero.souls = Input.souls = !!level.souls;
  Loadout.use(level.spells ?? null);
  const s = step.value.start;
  hero.place(s.x, s.z, s.yaw, nav.height(s.x, s.z));
  Input.yaw = CAM.yaw = s.yaw; Input.pitch = CAM.pitch = 0.16; CAM.x = hero.x; CAM.y = hero.y + EYE; CAM.z = hero.z; CAM.arm = Input.dist;
  Cine.init(); Cine.playView = playView; Cine.onEnd = handBack;
  Input.init(canvas); Input.marks = Foes.list;
  if (!view) { Foes.populate(nav, level.spawns); Hud.init(hero, level); }
  Rain.init(); Storm.init(); Storm.onThunder = (near, pan) => Weather.thunder(near, pan);
  VFX.warm();
  if (import.meta.env.DEV && !view) { const off = strays(needs); if (off) console.warn(`${level.id}: its list of models (world/level.ts) is off. ${off}`); }
  progress(1);
  yield false;
  ready = true;
  // a place may open with a piece of its own (?cine=0 goes straight in)
  if (level.intro && !view && ASK.get('cine') !== '0') { Cine.play(level.intro(hero)); updateCamera(0); }
  bootEl.classList.add('done');
}

// The camera stands a few paces behind the knight, over the right shoulder, and looks the way the player has turned it.
// What it is held on rides a critically damped spring after the knight, so its speed never changes in a step however
// sharply they turn or stop; the ground, and a blow, may move it, but never the player's hand off where it points.
const follow = { vx: 0, vy: 0, vz: 0 };
/** How high on the knight the camera is held (m), and how far off to the side it stands. */
const EYE = 1.52, SHOULDER = 0.66;
/** development: where the camera is held relative to the knight (a staged shot frames more than him) */
const bias = { x: 0, y: 0, z: 0 };
function spring(axis: 'x' | 'y' | 'z', vel: 'vx' | 'vy' | 'vz', target: number, w: number, dt: number): void {
  const f = 1 + 2 * dt * w, hww = dt * w * w, det = 1 / (f + dt * hww);
  const p = (f * CAM[axis] + dt * follow[vel] + dt * hww * target) * det;
  follow[vel] = (follow[vel] + hww * (target - CAM[axis])) * det; CAM[axis] = p;
}
/** development: a shot the camera is held to instead of the knight: where it stands, the way it looks, its lens */
let pin: { x: number; y: number; z: number; yaw: number; pitch: number; fov: number; focus: number } | null = null;
/** development: the frame loop stops stepping the world (a script steps it instead) */
let held = false;
/** development: a spell to cast at the next step, aimed (dx, dz) from the hero */
let script: { spell: string; dx: number; dz: number } | null = null;
/** What the camera may not sink into at a spot: the land's own height there (far below, where there is none). */
const floorAt = (x: number, z: number): number => level?.floor?.(x, z) ?? (nav!.isGround(x, z) ? nav!.height(x, z) : -1e3);
/** The place's own largest blur, kept while a cutscene's portrait shot has put its own in its stead (-1: none has); and how far behind the focus such a shot leaves sharp (m). */
let placeBlur = -1;
const KEEP = 1;
function plainLens(): void { LENS.uMaxR.value = placeBlur; LENS.uBand.value = 0; LENS.uFore.value = 1; placeBlur = -1; }
function updateCamera(raw: number): void {
  const h = hero!;
  SHAKE.update(raw); PUNCH.update(raw); GRADEU.uHurt.value = damp(GRADEU.uHurt.value, 0, 7, raw);
  // (a cutscene holds the camera the same way a development shot does)
  const hold = pin ?? Cine.lens;
  if (hold) {
    CAM.yaw = hold.yaw; CAM.pitch = hold.pitch; CAM.fov = hold.fov; CAM.pos.set(hold.x, hold.y, hold.z); CAM.arm = hold.focus; applyCamera();
    CAM.x = hold.x + CAM.fwd.x * hold.focus; CAM.y = hold.y + CAM.fwd.y * hold.focus; CAM.z = hold.z + CAM.fwd.z * hold.focus;
    if (!pin) LENS.uApert.value = Cine.lens!.apert * LENS.gain;
    // (a portrait shot may draw more blur than the place lets the game's own camera draw: its measure is put back after)
    const wide = pin ? 0 : Cine.lens!.blur;
    if (wide > 0) {
      if (placeBlur < 0) placeBlur = LENS.uMaxR.value;
      // (what stands within KEEP of the focus stays sharp, and what is nearer than that is only softened)
      LENS.uMaxR.value = wide; LENS.uBand.value = 1 / hold.focus - 1 / (hold.focus + KEEP); LENS.uFore.value = 0.25;
    } else if (placeBlur >= 0) plainLens();
    Post.focusZ = hold.focus; uHero.value.set(-1, -1, 0, 0); uViewH.value = CAM.h; FXU.uKnight.value.set(h.x, h.y + h.lift, h.z, 0); return;
  }
  if (placeBlur >= 0) plainLens();
  // a leap takes the camera up after the hero, and back from the ground a spell is about to break
  const at = h.camAt ?? h;
  spring('x', 'vx', at.x + bias.x, 15, raw); spring('z', 'vz', at.z + bias.z, 15, raw); spring('y', 'vy', h.y + h.lift * 0.7 + EYE + bias.y, 10, raw);
  CAM.yaw = Input.yaw; CAM.pitch = Input.pitch;
  const cp = Math.cos(CAM.pitch), fx = Math.sin(CAM.yaw) * cp, fy = -Math.sin(CAM.pitch), fz = Math.cos(CAM.yaw) * cp, rx = -Math.cos(CAM.yaw), rz = Math.sin(CAM.yaw);
  // as far back as was asked (a spell may ask for more), or as far as the ground lets it stand
  const want = Input.dist * VIEW.fit * h.zoom;
  // (nor may it stand inside a rock or a trunk, or behind one: what the knight cannot walk through, as high as it is
  // likely to stand, is as far as the eye goes back; a thing thinner than two steps of the arm is looked past)
  let room = want, inside = 0;
  for (let i = 1; i <= 20; i++) {
    const t = (want * i) / 20, k = Math.min(1, t / 3.2), x = CAM.x + rx * SHOULDER * k - fx * t, y = CAM.y + 0.18 * k - fy * t, z = CAM.z + rz * SHOULDER * k - fz * t;
    if (y < floorAt(x, z) + 0.38) { room = Math.max(0.7, (want * (i - 1)) / 20); break; }
    inside = y < h.y + 4.5 && nav!.solid(x, z) ? inside + 1 : 0;
    if (inside >= 2) { room = Math.max(0.7, (want * (i - 2)) / 20 - 0.15); break; }
  }
  // it comes in at once (nothing may stand between the eye and the knight) and goes back out at its leisure
  CAM.arm = room < CAM.arm ? damp(CAM.arm, room, 30, raw) : damp(CAM.arm, room, 3.2, raw);
  const k = Math.min(1, CAM.arm / 3.2);
  CAM.pos.set(CAM.x + rx * SHOULDER * k - fx * CAM.arm, CAM.y + 0.18 * k - fy * CAM.arm, CAM.z + rz * SHOULDER * k - fz * CAM.arm);
  // (and never under the ground it stands over, whatever the arm says)
  CAM.pos.y = Math.max(CAM.pos.y, floorAt(CAM.pos.x, CAM.pos.z) + 0.3);
  // a blow moves the picture, not the spring that follows the knight; running, the lens opens a little
  CAM.pos.x += PUNCH.x + CAM.right.x * SHAKE.ox; CAM.pos.y += SHAKE.oy; CAM.pos.z += PUNCH.z + CAM.right.z * SHAKE.ox;
  CAM.fov = damp(CAM.fov, VIEW.fov + clamp((h.speedNow - 5) * 1.1, 0, 9) + (h.zoom - 1) * 9, 5, raw);
  applyCamera();
  worldToScreen(h.x, h.y + h.lift + 1, h.z, _v);
  // the lens is focused on the knight, and stands wider open the nearer it is brought to them
  Post.focusZ = damp(Post.focusZ, Math.max(1, _v.z), 12, raw);
  LENS.uApert.value = damp(LENS.uApert.value, lerp(0.034, 0.02, clamp((CAM.arm - 2) / 4, 0, 1)) * LENS.gain, 4, raw);
  uHero.value.set(_v.x, _v.y, _v.z, 0.13); uViewH.value = CAM.h;
  FXU.uKnight.value.set(h.x, h.y + h.lift, h.z, 0);
}

/** Where the play camera would stand this moment, and what it would look at: a cutscene's last move is onto this. */
function playView(): View {
  const h = hero!, cp = Math.cos(Input.pitch), fx = Math.sin(Input.yaw) * cp, fy = -Math.sin(Input.pitch), fz = Math.cos(Input.yaw) * cp, rx = -Math.cos(Input.yaw), rz = Math.sin(Input.yaw);
  const arm = Input.dist * VIEW.fit, k = Math.min(1, arm / 3.2);
  const x = h.x + rx * SHOULDER * k - fx * arm, y = h.y + EYE + 0.18 * k - fy * arm, z = h.z + rz * SHOULDER * k - fz * arm;
  return [x, y, z, x + fx * arm, y + fy * arm, z + fz * arm, VIEW.fov];
}
/** A cutscene is over: the camera is the knight's again, from where the piece left it (which is where it would be anyway). */
function handBack(): void {
  const h = hero!;
  CAM.x = h.x; CAM.y = h.y + EYE; CAM.z = h.z; CAM.arm = Input.dist * VIEW.fit; CAM.fov = VIEW.fov; follow.vx = follow.vy = follow.vz = 0;
}

function tick(raw: number): void {
  const dt = Clock.step(Math.min(1 / 30, raw));
  uTime.value += dt;
  const I = Input.poll(dt, hero!, nav!);
  if (script) { I.spell = script.spell; I.aim = Math.atan2(script.dx, script.dz); I.tx = hero!.x + script.dx; I.tz = hero!.z + script.dz; script = null; } else I.spell = null;
  hero!.update(dt, I, nav!);
  Contact.begin(); hero!.shade();
  Foes.update(dt, Cine.on ? Cine.stand : hero!, nav!);
  Contact.end();
  level?.update?.(dt, hero!);
  B.update(dt, uTime.value);
  VFX.update(dt);
  Rubble.update(dt); Land.update(dt);
  updateCamera(raw);
  Storm.update(dt); Rain.update(dt, hero!.y);
  if (Sound.ready && !Weather.on) Weather.start();
  Weather.update(STORM.uRain.value, Storm.gust);
  updateLods(CAM.pos.x, CAM.pos.y, CAM.pos.z, [0.6, 0.72, 0.85, 1, 1][Math.min(Q.level, 4)]);
  Lights.update(dt, CAM.x, CAM.y, CAM.z);
  FX.update(dt, CAM.x, CAM.y - EYE, CAM.z);
}

const boot = bootSeq();
let needResize = false;
window.addEventListener('resize', () => { needResize = true; });
// (a phone turned over, or its address bar sliding away, does not always say so with a resize)
window.addEventListener('orientationchange', () => { needResize = true; });
window.visualViewport?.addEventListener('resize', () => { needResize = true; });

// Frame pacing. A display refreshes on a fixed beat; finish some frames inside one beat and others in two, and the
// picture advances unevenly: the whole view seems to shake as it scrolls. So the game measures the beat, gives every
// frame the same whole number of beats (one at 60 Hz, two at 120 Hz), and steps the world by exactly that much.
const RATES = [240, 165, 144, 120, 100, 90, 75, 60, 50, 30];
const pace = { beat: 1 / 60, hz: 60, every: 1, extra: 0, gaps: new Float32Array(48), n: 0, lastRaf: 0, last: 0 };
function measureBeat(gap: number): void {
  if (gap < 0.003 || gap > 0.05) return;
  pace.gaps[pace.n++ % 48] = gap;
  if (pace.n < 24 || pace.n % 12) return;
  // the beat is the shortest gap the browser keeps giving, when that is one of the rates displays run at
  const s = Array.from(pace.gaps.subarray(0, Math.min(pace.n, 48))).sort((a, b) => a - b), low = s[s.length >> 2];
  for (const hz of RATES) if (Math.abs(low * hz - 1) < 0.05) { pace.beat = 1 / hz; pace.hz = hz; break; }
  pace.every = Math.max(1, Math.floor(pace.hz / 60 + 0.25)) + pace.extra;
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  step(now);
}
function step(now: number): void {
  measureBeat((now - pace.lastRaf) / 1000); pace.lastRaf = now;
  try {
    if (!ready) { const t0 = performance.now(); while (!ready && performance.now() - t0 < 12) { const st = boot.next(); if (st.done || st.value) break; } if (!ready) return; }
    const target = pace.every * pace.beat, el = (now - pace.last) / 1000;
    if (el < target - pace.beat * 0.5) return;          // not this frame's beat yet
    pace.last = now;
    if (needResize) { needResize = false; Post.resize(); }
    Post.tickQuality(el, target, pace.beat);
    // the smallest picture still cannot keep the beat: give each frame one beat more (but never fewer than 30 a second)
    if (Q.slower) { Q.slower = false; if (target + pace.beat < 1 / 29) pace.extra++; }
    const beats = Math.round(el / pace.beat);
    Input.locked = Hud.modal || Cine.on;
    if (!held && !Hud.modal) Cine.update(Math.min(el, 0.1));
    if (!held && !Hud.modal) tick(clamp(Math.abs(el - beats * pace.beat) < pace.beat * 0.25 ? beats * pace.beat : el, 0, 0.1));
    Hud.update(el);
    Post.render();
  } catch (e) {
    const k = String((e as Error)?.stack || e);
    if (!errors.has(k)) { errors.add(k); console.error(e); barEl.style.background = '#a02018'; }
  }
}
requestAnimationFrame(frame);

// inspection hooks for development (teleport, fast-forward, frame stats)
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__sv = {
    get hero() { return hero; }, get nav() { return nav; }, get level() { return level; }, Land, Rubble, Hud, CAM, PUNCH, SHAKE, VIEW, LENS, STORM, Storm, Rain, Weather, uSpark, camera, get renderer() { return renderer; }, Input, Foes, Sound, Clock, bias, Post, Q, Lights, FX, VFX, B, GRADEU, SSRU, AOU, OUTU, RESU, VOLU, scene, uTime, pace,
    get held() { return held; }, set held(v: boolean) { held = v; }, Cine, Loadout, Music,
    get ready() { return ready; }, get errors() { return [...errors]; },
    /** put the knight at (x, z) facing `yaw`, the camera behind them (or looking `look`, `dist` metres back) */
    tp(x: number, z: number, yaw = 0, look = yaw, dist?: number, pitch?: number) { hero!.place(x, z, yaw, nav!.height(x, z)); CAM.x = x + bias.x; CAM.z = z + bias.z; CAM.y = hero!.y + EYE; follow.vx = follow.vy = follow.vz = 0; Input.yaw = look; if (dist) Input.dist = CAM.arm = dist; if (pitch !== undefined) Input.pitch = pitch; },
    fast(n: number, dt = 1 / 60) { for (let i = 0; i < n; i++) tick(dt); },
    /** run the frame loop by hand for `ms` (a page that is not on screen is given no frames of its own): boots, steps and draws */
    async pump(ms = 1000) { const t0 = performance.now(); let t = Math.max(t0, pace.last + 17); while (performance.now() - t0 < ms) { step(t); t += 17; if (!ready) await new Promise((r) => setTimeout(r, 4)); else if ((t | 0) % 8 === 0) await new Promise((r) => setTimeout(r, 0)); } return ready; },
    /** cast a spell by id at the next step, aimed (dx, dz) metres from the hero; its cooldown is waived */
    cast(id: string, dx = 0, dz = -6) { hero!.cd[id] = 0; if (hero!.state !== 'free') { hero!.state = 'free'; hero!.st = 0; } script = { spell: id, dx, dz }; },
    /** play one capture of the hero's moves file through a cast, as it was recorded (to judge it) */
    cap(move: string, dur = 3, rootXZ = 0) { ABILITIES._cap = { id: '_cap', name: '', blurb: '', hue: '', mocap: { move, rootXZ }, dur, cd: 0, cancel: dur, turn: 0, beats: [] }; hero!.cd._cap = 0; if (hero!.state !== 'free') { hero!.state = 'free'; hero!.st = 0; } script = { spell: '_cap', dx: Math.sin(hero!.yaw) * 6, dz: Math.cos(hero!.yaw) * 6 }; },
    /** put a foe (dx, dz) metres from the hero; it stands still unless `awake` */
    spawn(kind: string, dx = 0, dz = -5, awake = false) { const f = Foes.spawn(kind as never, hero!.x + dx, hero!.z + dz, Math.atan2(-dx, -dz), nav!); if (f && !awake) f.hold = true; return !!f; },
    /** hold the camera at a spot, looking a given way (no arguments: give it back to the knight) */
    look(x?: number, y = 2, z = 0, yaw = 0, pitch = 0.1, fov = VIEW.fov, focus = 8) { pin = x === undefined ? null : { x, y, z, yaw, pitch, fov, focus }; },
    stats() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, iw: VIEW.iw, ih: VIEW.ih, q: Q.level, late: Q.late, hz: pace.hz, every: pace.every, geoms: renderer.info.memory.geometries, tex: renderer.info.memory.textures, programs: renderer.info.programs?.length }; },
  };
}
