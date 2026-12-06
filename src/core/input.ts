// Player input, third person. The pointer is free: it points at the ground, a blow goes toward where it points (drawn
// to whoever stands nearest that way) and a spell lands there. The right button is the camera's and nothing else's:
// held, the mouse turns the eye (and the pointer is put away for as long as it is). The keys or a stick walk the knight
// in the eye's own frame: forward is away from the camera. Space jumps. Wheel moves the camera nearer or farther. On
// glass the hands have their own controls (ui/touch.ts): a stick, buttons, an aim dragged out of a spell, and a thumb
// on the open picture to look about; what they ask for is left here for the poll to take.
import { Vector3 } from 'three';
import { CAM, screenRay } from '../engine/view';
import type { Hero, HeroIntent } from '../hero/hero';
import type { NavField } from '../world/nav';
import { angDamp, clamp, damp } from './math';

const KEYMAP: Record<string, string> = {
  KeyW: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r',
  Space: 'jump', KeyJ: 'atk',
  // the six spell slots (loadout.ts names the same keys for the HUD)
  KeyQ: 'c1', Digit1: 'c1', KeyE: 'c2', Digit2: 'c2', KeyR: 'c3', Digit3: 'c3', KeyF: 'c4', Digit4: 'c4', KeyC: 'c5', Digit5: 'c5', KeyV: 'c6', Digit6: 'c6',
};
/**
 * Soulslike play (a place may ask for it: Level.souls), after Evensong's hands. The mouse is the eye's (the pointer is
 * put away at the first click); the left button is a light blow and, with Shift, a heavy one (held, it gathers); the
 * right button is the eye's and nothing else's (it turns it where the pointer cannot be put away, and never guards);
 * the middle one, Q or Tab the lock. Space is the dodge: tapped a roll (with no way pushed, a step back), held a
 * sprint. F jumps. E is the heavy blow too, C the guard (a pad's left shoulder), J a light blow. Where the place has
 * spells of its own (Level.spells) they are on 1, 2 and 3 (and R, V, X), sent the way the eye looks or at whoever the
 * lock is on.
 */
const SOULMAP: Record<string, string> = {
  KeyW: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r',
  Space: 'roll', KeyF: 'jump', KeyJ: 'atk', KeyE: 'heavy', KeyC: 'guard', KeyQ: 'lock', Tab: 'lock', ShiftLeft: 'shift', ShiftRight: 'shift',
  Digit1: 'c1', KeyR: 'c1', Digit2: 'c2', KeyV: 'c2', Digit3: 'c3', KeyX: 'c3',
};
const _p = new Vector3(), _r = new Vector3();
/** How far the eye turns for a pixel of mouse, and how far up and down it may look (rad; down is positive). */
const TURN = 0.0023, PITCH_MIN = -0.62, PITCH_MAX = 1.12;
/** How near and how far the camera may be asked to stand. */
export const DIST_MIN = 2.6, DIST_MAX = 9.5;

/** Someone a blow or a spell might be meant for (the foes hand their list over: input knows no more of them than this). */
export interface Mark { x: number; y: number; z: number; r: number; alive: boolean; awake: boolean }

export const Input = {
  keys: Object.create(null) as Record<string, boolean>,
  tap: Object.create(null) as Record<string, boolean>,
  I: { mx: 0, mz: 0, face: null, jump: false, hold: false, attack: false, aim: null, cast: 0, tx: 0, tz: 0 } as HeroIntent,
  /** nothing is taken from the keys or the pointer while this is set (a menu is open) */
  locked: false,
  /** while it is locked, a scene may walk the knight: to (x, z), at `pace` of a run (0.32 is a man's own walk). Let go of on arrival. */
  lead: null as { x: number; z: number; pace: number } | null,
  /** while it is locked, a scene may have the knight bring their guard up */
  wield: false,
  /** a slot to cast, set from outside the keyboard (a HUD button); taken at the next poll */
  castSlot: 0,
  jumpHeld: false,
  atkHeld: false,
  castHeld: false,
  /** the way the eye looks, as the player has turned it (the camera eases to it) */
  yaw: Math.PI, pitch: 0.2,
  /** how far behind the knight the camera is asked to stand */
  dist: 5.2,
  /** the pointer is put away (the right button is held): the mouse is turning the eye */
  grabbed: false,
  /** mouse buttons, as last heard of */
  lmb: false, rmb: false,
  /** where the pointer is on the picture (0..1, y up) */
  cu: 0.5, cv: 0.42,
  /** the last blow was asked for with the pointer (it goes where that points), not a key or a pad */
  byPointer: false,
  /** who is there to be struck (the foes' own list) */
  marks: [] as readonly Mark[],
  /** whoever the last blow was drawn to: the HUD may want to say so */
  target: null as Mark | null,
  /** touch: the stick's lean in the eye's frame (x right, y forward), length up to 1 */
  stickX: 0, stickY: 0,
  /** touch: the strike button is held (blows follow one another), and the way they are to face (yaw), if any */
  strike: false, strikeAim: null as number | null,
  /** touch: the aim that goes with `castSlot` (the way, and the spot); taken with it at the next poll */
  castAim: null as { yaw: number; x: number; z: number } | null,
  el: null as HTMLElement | null,
  /** soulslike play: the hands are Evensong's (SOULMAP), and there are no spells to cast */
  souls: false,
  /** soulslike: what a thumb or a button on the interface holds down (roll, heavy, guard, jump) */
  held: Object.create(null) as Record<string, boolean>,
  /** soulslike: the left button is down as a heavy blow (Shift was held when it went down); what each button was at the last poll */
  lmbHeavy: false, was: Object.create(null) as Record<string, boolean>,
  /** soulslike: the eye is held on someone (the hero's lock), and the mouse does not turn it */
  fixed: false,
  /** the pointer cannot be put away here (it was asked for and refused): clicks act at once, and a drag turns the eye */
  noGrab: false, everGrabbed: false,
  /** soulslike: told when the pointer comes back by itself (Esc, or the window left) while the game is being played */
  onDrop: null as (() => void) | null,

  init(el: HTMLElement): void {
    this.el = el;
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = (this.souls ? SOULMAP : KEYMAP)[e.code];
      // (a key held down says so again and again: in soulslike play only the first is a press)
      if (k) { this.keys[k] = true; if (!this.souls || !e.repeat) this.tap[k] = true; e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => { const k = (this.souls ? SOULMAP : KEYMAP)[e.code]; if (k) this.keys[k] = false; });
    window.addEventListener('blur', () => { for (const k in this.keys) this.keys[k] = false; this.lmb = this.rmb = false; this.release(); });
    // (a finger is not the pointer: ui/touch.ts has the glass)
    const finger = (e: PointerEvent): boolean => e.pointerType === 'touch';
    const where = (e: PointerEvent): void => { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) { this.cu = clamp((e.clientX - r.left) / r.width, 0, 1); this.cv = clamp(1 - (e.clientY - r.top) / r.height, 0, 1); } };
    el.addEventListener('pointerdown', (e) => {
      if (finger(e) || this.locked) return;
      if (this.souls) {
        // the first click puts the pointer away, and is nothing else
        if (!this.grabbed && !this.noGrab && 'requestPointerLock' in el) { this.grab(); e.preventDefault(); return; }
        if (e.button === 0) { this.lmb = true; this.lmbHeavy = !!this.keys.shift; this.tap[this.lmbHeavy ? 'heavy' : 'atk'] = true; }
        else if (e.button === 2) this.rmb = true;
        else if (e.button === 1) { this.tap.lock = true; e.preventDefault(); }
        if (!this.grabbed) try { el.setPointerCapture(e.pointerId); } catch { /* gone already */ }
        return;
      }
      if (e.button === 2) {
        // the camera's button: the pointer is put away while it is held (where that is not allowed, the drag still turns the eye)
        this.rmb = true; this.grab(); try { el.setPointerCapture(e.pointerId); } catch { /* gone already */ }
      } else if (e.button === 0) { where(e); this.lmb = true; this.tap.atk = true; this.byPointer = true; }
    });
    window.addEventListener('pointerup', (e) => {
      if (finger(e)) return;
      if (this.souls) { if (e.button === 0) this.lmb = this.lmbHeavy = false; else if (e.button === 2) this.rmb = false; return; }
      if (e.button === 0) this.lmb = false; else if (e.button === 2) { this.rmb = false; this.release(); }
    });
    window.addEventListener('pointermove', (e) => {
      if (finger(e)) return;
      if (this.souls) { if ((this.grabbed || ((this.lmb || this.rmb) && this.noGrab)) && !this.locked && !this.fixed) this.turn(e.movementX * TURN, e.movementY * TURN); return; }
      if (this.rmb) { if (!this.locked) this.turn(e.movementX * TURN, e.movementY * TURN); } else if (!this.grabbed) where(e);
    });
    document.addEventListener('pointerlockchange', () => {
      const had = this.grabbed;
      this.grabbed = document.pointerLockElement === el;
      if (this.grabbed) this.everGrabbed = true;
      if (this.souls && had && !this.grabbed) { this.lmb = this.rmb = this.lmbHeavy = false; if (!this.locked) this.onDrop?.(); }
    });
    // (refused before it was ever given: this page may not have it. Refused later: only this once, e.g. too soon after Esc)
    document.addEventListener('pointerlockerror', () => { if (!this.everGrabbed) this.noGrab = true; });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.dist = clamp(this.dist * Math.exp(e.deltaY * 0.0011), DIST_MIN, DIST_MAX); }, { passive: false });
  },
  /** Put the pointer away (it must be asked for from inside a press). */
  grab(): void {
    const el = this.el;
    if (!el || this.grabbed || !el.requestPointerLock) return;
    try { const p = el.requestPointerLock() as unknown as Promise<void> | undefined; p?.catch?.(() => undefined); } catch { /* not allowed here: the drag will do */ }
  },
  /** Give the pointer back. */
  release(): void { if (document.pointerLockElement) document.exitPointerLock(); },
  /** Turn the eye by so much (rad): right, and down. */
  turn(dyaw: number, dpitch: number): void {
    if (this.souls && this.fixed) return;          // (held on someone: the lock has the eye)
    this.yaw -= dyaw; this.pitch = clamp(this.pitch + dpitch, PITCH_MIN, PITCH_MAX);
  },
  /**
   * Where a point of the picture (0..1, y up) meets the ground: the first floor its view ray comes down on, no farther
   * than `far` metres from the knight. Pointing over the edge of the world, or at the sky, it is the spot `far` metres
   * out from them the way the ray goes.
   */
  aimGround(nav: NavField, hero: Hero, far: number, out: Vector3, u?: number, v?: number): Vector3 {
    screenRay(u ?? this.cu, v ?? this.cv, _r);
    const o = CAM.pos, hl = Math.hypot(_r.x, _r.z) || 1e-3, fx = _r.x / hl, fz = _r.z / hl;
    let t = 0.6, hit = false;
    for (let i = 0; i < 110; i++) {
      const x = o.x + _r.x * t, y = o.y + _r.y * t, z = o.z + _r.z * t;
      if (nav.isGround(x, z) && nav.height(x, z) >= y) { hit = true; break; }
      if (t > 8 && (Math.hypot(x - hero.x, z - hero.z) > far + 12 || y < hero.y - 30)) break;
      t += 0.2 + t * 0.03;
    }
    if (hit) {
      // back and forth to the surface
      let lo = Math.max(0, t - 0.25 - t * 0.03), hi = t;
      for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2, x = o.x + _r.x * m, z = o.z + _r.z * m; if (nav.isGround(x, z) && nav.height(x, z) >= o.y + _r.y * m) hi = m; else lo = m; }
      out.set(o.x + _r.x * hi, o.y + _r.y * hi, o.z + _r.z * hi);
    } else {
      // no ground under it: where the ray passes the knight's own level, or far out along it
      const ty = _r.y < -0.02 ? (hero.y - o.y) / _r.y : -1;
      if (ty > 0) out.set(o.x + _r.x * ty, hero.y, o.z + _r.z * ty); else out.set(hero.x + fx * far, hero.y, hero.z + fz * far);
    }
    const dx = out.x - hero.x, dz = out.z - hero.z, d = Math.hypot(dx, dz);
    if (d > far) out.set(hero.x + (dx / d) * far, hero.y, hero.z + (dz / d) * far);
    else if (d < 0.05) out.set(hero.x + Math.sin(hero.yaw), hero.y, hero.z + Math.cos(hero.yaw));
    return out;
  },
  /** Whoever stands nearest the way (wx, wz) from the hero, within `reach` metres and `cone` of it (cosine). */
  mark(hero: Hero, wx: number, wz: number, reach: number, cone: number): Mark | null {
    let best: Mark | null = null, score = Infinity;
    for (const f of this.marks) {
      if (!f.alive || !f.awake) continue;
      const dx = f.x - hero.x, dz = f.z - hero.z, d = Math.hypot(dx, dz), near = Math.max(0.01, d - f.r);
      if (near > reach || Math.abs(f.y - hero.y) > 6) continue;
      const along = d > 0.01 ? (dx * wx + dz * wz) / d : 1;
      // (someone big enough to fill the view is in the way whichever way one looks)
      if (along < cone && d > f.r + 1.2) continue;
      const s = near * (2.2 - along);
      if (s < score) { score = s; best = f; }
    }
    return best;
  },
  /** Soulslike play: what the hands ask for this frame. There is no pointing: the hero's own lock and the stick aim a blow. */
  pollSouls(dt: number, hero: Hero): HeroIntent {
    const K = this.keys, T = this.tap, I = this.I, H = this.held, W = this.was;
    let sx = (K.r || T.r ? 1 : 0) - (K.l || T.l ? 1 : 0) + this.stickX, sy = (K.u || T.u ? 1 : 0) - (K.d || T.d ? 1 : 0) + this.stickY;
    let roll = !!K.roll || !!H.roll, jump = !!K.jump || !!H.jump, guard = !!K.guard || !!H.guard, lock = false;
    let heavy = !!K.heavy || (this.lmb && this.lmbHeavy) || !!H.heavy, atk = !!K.atk || (this.lmb && !this.lmbHeavy);
    const tAtk = !!T.atk, tHeavy = !!T.heavy, tRoll = !!T.roll, tJump = !!T.jump, tLock = !!T.lock;
    let cast = T.c1 ? 1 : T.c2 ? 2 : T.c3 ? 3 : this.castSlot, padCast = 0;
    this.castSlot = 0; this.castAim = null;
    for (const k in T) T[k] = false;
    const L = hero.lock, pads = navigator.getGamepads ? navigator.getGamepads() : null;
    this.fixed = !!L;
    // a pad, as Evensong has it: RB a light blow, RT a heavy one, LB the guard, B the dodge, A the jump, the right stick pressed the lock
    if (pads) for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0, lx = p.axes[2] || 0, ly = p.axes[3] || 0, B = p.buttons;
      if (Math.hypot(ax, ay) > 0.2) { sx += ax; sy -= ay; }
      if (Math.hypot(lx, ly) > 0.14 && !this.locked && !L) this.turn(lx * Math.abs(lx) * 3.4 * dt, ly * Math.abs(ly) * 2.2 * dt);
      if (B[0]?.pressed) jump = true;
      if (B[1]?.pressed) roll = true;
      if (B[5]?.pressed || B[2]?.pressed) atk = true;
      if (B[7]?.pressed || B[3]?.pressed) heavy = true;
      if (B[4]?.pressed || B[6]?.pressed) guard = true;
      if (B[11]?.pressed) lock = true;
      // (the cross: left, up and right are the three spells)
      if (B[14]?.pressed) padCast = 1; else if (B[12]?.pressed) padCast = 2; else if (B[15]?.pressed) padCast = 3;
    }
    if (padCast && !this.castHeld) cast = padCast;
    this.castHeld = padCast > 0;
    const down = (k: string, now: boolean, tap: boolean): boolean => { const hit = (now && !W[k]) || (tap && !now); W[k] = now; return hit; };
    I.attack = down('atk', atk, tAtk) || this.strike; I.heavy = down('heavy', heavy, tHeavy); I.roll = down('roll', roll, tRoll);
    I.jump = down('jump', jump, tJump); I.lock = down('lock', lock, false) || tLock;
    I.rollHeld = roll; I.heavyHeld = heavy; I.guard = guard; I.hold = jump;
    I.face = null; I.aim = null; I.cast = 0;
    if (this.locked) {
      I.mx = I.mz = 0; I.attack = I.heavy = I.roll = I.jump = I.lock = false; I.rollHeld = I.heavyHeld = I.guard = false; I.hold = false; this.lmb = this.rmb = this.lmbHeavy = false;
      const G = this.lead;
      if (G) { const dx = G.x - hero.x, dz = G.z - hero.z, d = Math.hypot(dx, dz); if (d < 0.2) this.lead = null; else { const k = (G.pace * Math.min(1, 0.35 + d / 1.2)) / d; I.mx = dx * k; I.mz = dz * k; } }
      if (this.wield) I.guard = true;
      return I;
    }
    // the eye: held on whoever the lock is on (from behind the hero, a little above), or coming round behind them when
    // the lock was asked for with no one there to hold
    if (L) {
      const dx = L.x - hero.x, dz = L.z - hero.z, d = Math.hypot(dx, dz), top = L.y + (L.aloft ?? 0) + (L.def?.height ?? 2) * 0.6;   // (the eye goes up with one that leaves the floor)
      this.yaw = angDamp(this.yaw, Math.atan2(dx, dz), 3 + Math.min(d, 8) * 0.6, dt);
      this.pitch = damp(this.pitch, clamp(0.3 - d * 0.012 - Math.atan2(top - (hero.y + 1.5), Math.max(d, 2.5)) * 0.55, -0.35, 0.6), 4, dt);
    } else if (hero.behind > 0) { this.yaw = angDamp(this.yaw, hero.yaw, 14, dt); this.pitch = damp(this.pitch, 0.16, 10, dt); }
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx;
    // a spell goes the way the eye looks (the hero sends it at whoever the lock is on, if anyone)
    if (cast) { I.cast = cast; I.aim = this.yaw; I.tx = hero.x + fx * 8; I.tz = hero.z + fz * 8; }
    if (sx !== 0 || sy !== 0) {
      const l = Math.hypot(sx, sy) || 1, nx = sx / Math.max(1, l), ny = sy / Math.max(1, l);
      I.mx = rx * nx + fx * ny; I.mz = rz * nx + fz * ny;
    } else { I.mx = 0; I.mz = 0; }
    return I;
  },
  poll(dt: number, hero: Hero, nav: NavField): HeroIntent {
    if (this.souls) return this.pollSouls(dt, hero);
    const K = this.keys, T = this.tap, I = this.I;
    let sx = (K.r || T.r ? 1 : 0) - (K.l || T.l ? 1 : 0) + this.stickX, sy = (K.u || T.u ? 1 : 0) - (K.d || T.d ? 1 : 0) + this.stickY;
    let jump = !!(K.jump || T.jump), atk = !!(K.atk || T.atk) || this.lmb, pad = false;
    let cast = T.c1 ? 1 : T.c2 ? 2 : T.c3 ? 3 : T.c4 ? 4 : T.c5 ? 5 : T.c6 ? 6 : this.castSlot, padCast = 0;
    const castAim = cast ? this.castAim : null;
    // a press too short for a frame to have seen it held still counts
    const tapAtk = !!T.atk, tapJump = !!T.jump;
    if (K.atk) this.byPointer = false;
    this.castSlot = 0; this.castAim = null;
    for (const k in T) T[k] = false;
    const pads = navigator.getGamepads ? navigator.getGamepads() : null;
    if (pads) for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0, lx = p.axes[2] || 0, ly = p.axes[3] || 0;
      if (Math.hypot(ax, ay) > 0.2) { sx += ax; sy -= ay; }
      if (Math.hypot(lx, ly) > 0.14 && !this.locked) this.turn(lx * Math.abs(lx) * 3.4 * dt, ly * Math.abs(ly) * 2.2 * dt);
      if (p.buttons[0]?.pressed) jump = true;
      if (p.buttons[2]?.pressed || p.buttons[5]?.pressed || p.buttons[7]?.pressed) { atk = true; pad = true; }
      padCast = padCast || (p.buttons[3]?.pressed ? 1 : p.buttons[4]?.pressed ? 2 : p.buttons[6]?.pressed ? 3 : p.buttons[12]?.pressed ? 4 : p.buttons[13]?.pressed ? 5 : p.buttons[14]?.pressed ? 6 : 0);
    }
    if (pad) this.byPointer = false;
    if (padCast && !this.castHeld) cast = padCast;
    this.castHeld = padCast > 0;
    if (this.locked) { I.mx = I.mz = 0; I.face = null; I.aim = null; I.cast = 0; I.jump = I.attack = false; I.hold = false; this.jumpHeld = jump; this.atkHeld = atk; this.lmb = false; return I; }
    I.face = null; I.aim = null; I.cast = cast;
    I.jump = (jump && !this.jumpHeld) || (tapJump && this.jumpHeld && !K.jump); I.hold = jump; this.jumpHeld = jump;
    I.attack = (atk && !this.atkHeld) || tapAtk || this.strike || (this.lmb && hero.state === 'free'); this.atkHeld = atk;
    // the eye's frame on the ground (as the player has turned it: the camera itself may still be easing there)
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx;
    // the hands are on a pad or the keys alone (or the pointer is put away): there is no pointing, and the eye's own line stands in for it
    const point = !pad && !this.grabbed && !this.rmb;
    if (castAim) { I.aim = castAim.yaw; I.tx = castAim.x; I.tz = castAim.z; }
    else if (this.strike && !cast) { if (this.strikeAim !== null) { I.aim = this.strikeAim; I.tx = hero.x + Math.sin(I.aim) * 3; I.tz = hero.z + Math.cos(I.aim) * 3; } }
    else if (cast) {
      // a spell goes where the pointer is on the ground; with someone standing near that spot, at them
      if (point) this.aimGround(nav, hero, 16, _p); else this.aimGround(nav, hero, 16, _p, 0.5, 0.5);
      const dx = _p.x - hero.x, dz = _p.z - hero.z, d = Math.hypot(dx, dz) || 1;
      const m = this.mark(hero, dx / d, dz / d, 18, 0.9);
      if (m && Math.hypot(m.x - _p.x, m.z - _p.z) < 2.5 + m.r) _p.set(m.x, m.y, m.z);
      else if (d < 1.2) _p.set(hero.x + (dx / d) * 1.2, hero.y, hero.z + (dz / d) * 1.2);
      I.aim = Math.atan2(_p.x - hero.x, _p.z - hero.z); I.tx = _p.x; I.tz = _p.z;
    } else if (I.attack) {
      // a blow goes where the pointer is (or, off a key or a pad, the way the knight is being sent, or the eye looks);
      // whoever stands nearest that way draws it
      const ml = Math.hypot(sx, sy);
      let wx = ml > 0.3 ? (rx * sx + fx * sy) / ml : fx, wz = ml > 0.3 ? (rz * sx + fz * sy) / ml : fz, cone = 0.2;
      if (this.byPointer && point) {
        this.aimGround(nav, hero, 30, _p);
        const dx = _p.x - hero.x, dz = _p.z - hero.z, d = Math.hypot(dx, dz);
        if (d > 0.05) { wx = dx / d; wz = dz / d; cone = 0.55; }
      }
      const m = this.mark(hero, wx, wz, 4.8, cone) ?? (!this.byPointer && ml > 0.3 ? this.mark(hero, fx, fz, 4.8, 0.5) : null);
      this.target = m;
      if (m) { I.aim = Math.atan2(m.x - hero.x, m.z - hero.z); I.tx = m.x; I.tz = m.z; }
      else { I.aim = Math.atan2(wx, wz); I.tx = hero.x + wx * 3; I.tz = hero.z + wz * 3; }
    }
    if (sx !== 0 || sy !== 0) {
      const l = Math.hypot(sx, sy) || 1, nx = sx / Math.max(1, l), ny = sy / Math.max(1, l);
      I.mx = rx * nx + fx * ny; I.mz = rz * nx + fz * ny;
    } else { I.mx = 0; I.mz = 0; }
    return I;
  },
};
