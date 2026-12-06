// Touch: the game under two thumbs. The left thumb gets a stick that comes up wherever it lands; the right gets the
// bar's own slots, lifted out of their row and set in two arcs round the strike button, within a thumb's reach of the
// corner. A tap on a spell casts it at the nearest enemy (or the way the hero faces); a drag out of a spell aims it,
// with a mark on the ground where it will go, and dragging back on to the slot calls it off. Two fingers on the world
// pinch the zoom. Mouse, keys and pad are untouched: a page follows whichever hand was used last (body.touch).
import { DIST_MAX, DIST_MIN, Input } from '../core/input';
import { clamp, lerp, sat } from '../core/math';
import { GRADEU } from '../engine/post/shaders';
import { CAM, VIEW, worldToScreen } from '../engine/view';
import { Vector3 } from 'three';
import { Foes } from '../foes/foes';
import type { Hero } from '../hero/hero';
import { el } from './dom';

/** What the HUD hands over: its slots, and what it knows about them. */
export interface TouchHost {
  hero: Hero; root: HTMLElement; attack: HTMLElement; jump: HTMLElement; slots: HTMLElement[];
  /** soulslike play: the buttons that stand where the spells would (held: roll, heavy, guard; tapped: lock) */
  acts?: Array<{ el: HTMLElement; act: string }>;
  /** the game is being played (no panel is open) */
  playing(): boolean;
  /** the spell a slot holds, and its hue */
  spell(i: number): { id: string; hue: string };
  /** asked for while it cools: the slot says no */
  deny(i: number): void;
}

/** A phone's first view: nearer than a desk's (the knight is a centimetre tall otherwise). Pinching changes it. */
const PHONE_DIST = 4.4;
/** How far the eye turns for a pixel of thumb. */
const LOOK = 0.0052;
/** The stick: how far the thumb may lean (px at scale 1), the lean that counts as none, and the part of the screen it may come up in. */
const LEAN = 50, DEAD = 0.16, ZONE = 0.5;
/**
 * Where each control sits, in px at scale 1 from the middle of the strike button (x leftward, y upward), and how wide
 * it is: the strike, the jump beside it, then the six spells: two on the near arc, four on the far one.
 */
const NEAR = 96, FAR = 162;
const arc = (r: number, deg: number): [number, number] => [-r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
const SPOTS: Array<[number, number, number]> = [
  [0, 0, 80], [NEAR, 0, 60],
  [...arc(NEAR, 133), 54], [...arc(NEAR, 90), 54], [...arc(FAR, 180), 54], [...arc(FAR, 150), 54], [...arc(FAR, 120), 54], [...arc(FAR, 90), 54],
];
/** The strike button's middle, from the corner. */
const AX = 58, AY = 64;
/**
 * How far each spell can be set down (m), for the mark a drag draws: [near, far] for the ones that are placed, one
 * length for the ones that only take a direction, nothing for the ones that happen where the hero stands. (The spells
 * keep their own limits; these only have to agree with them well enough to draw.)
 */
const RANGE: Record<string, [number, number] | number | undefined> = {
  skybreak: [3, 11], faultline: 9, singularity: [3.2, 12], riftblade: [2.6, 8.5], maelstrom: [3, 9.5], lance: 7, star: [2.6, 9.5],
};
/** A blow or a tapped spell looks this far for someone to be meant for (m). */
const STRIKE_REACH = 4.4, CAST_REACH = 12;

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const _v = new Vector3();
const watchers: Array<(on: boolean) => void> = [];

let host: TouchHost | null = null;
let canvas: HTMLElement | null = null;
let k = 1, restX = 92, restD = 115;
let stickEl!: HTMLElement, knobEl!: HTMLElement, aimEl!: SVGSVGElement, aimLine!: SVGLineElement, aimRing!: SVGEllipseElement, aimHead!: SVGPathElement;

/** The left thumb on the stick: where its base stands and where the thumb is. */
let stick: { id: number; bx: number; by: number; x: number; y: number; t0: number; moved: boolean } | null = null;
/** Fingers on the world that steer nothing: two of them pinch. */
const loose = new Map<number, { x: number; y: number }>();
let pinch: { d0: number; z0: number } | null = null;
/** A spell held under the right thumb: the slot, its middle, and the aim dragged out of it (a way over the ground, and how far). */
let aim: { id: number; slot: number; cx: number; cy: number; r: number; out: boolean; wasOut: boolean; ux: number; uz: number; far: number } | null = null;
let strikeId = -1, lastHurt = 0;

function setMode(on: boolean): void {
  if (on === Touch.on) return;
  Touch.on = on;
  document.body.classList.toggle('touch', on);
  if (!on) letGo();
  layout();
  for (const fn of watchers) fn(on);
}

/** Size and place the controls for the window as it is. */
function layout(): void {
  const w = window.innerWidth, h = window.innerHeight;
  k = clamp(Math.min(w, h) / 390, 0.92, 1.3);
  // the hero stands a little above the middle on glass: the thumbs own the foot of the screen (more of it upright)
  VIEW.rise = Touch.on ? (h > w ? 0.085 : 0.03) : 0;
  if (!host) return;
  const s = host.root.style;
  // what the foot of the cluster leaves of the width is the stick's to rest in (on a narrow phone held upright, not much)
  const free = w - (AX + FAR + 27) * k - 8;
  restD = Math.min(LEAN * 2.3 * k, free - 18); restX = Math.min(30 + 62 * k, free / 2);
  s.setProperty('--ax', (AX * k).toFixed(1) + 'px'); s.setProperty('--ay', (AY * k).toFixed(1) + 'px'); s.setProperty('--sd', restD.toFixed(1) + 'px');
  // (soulslike play: the roll is the button beside the strike, and the jump goes up on the arc with the rest)
  const A = host.acts ?? [], order = A.length ? [host.attack, A[0].el, A[1].el, A[2].el, host.jump, ...A.slice(3).map((a) => a.el)] : [host.attack, host.jump, ...host.slots];
  order.forEach((e, i) => {
    const [x, y, d] = SPOTS[i];
    e.style.setProperty('--x', (-x * k).toFixed(1) + 'px'); e.style.setProperty('--y', (-y * k).toFixed(1) + 'px'); e.style.setProperty('--d', Math.round(d * k) + 'px');
  });
  if (!stick) restStick();
}

/** The stick with no thumb on it: at rest in its corner, faint, so the hand knows where to go. */
function restStick(): void {
  stickEl.style.transform = `translate(${restX.toFixed(1)}px, ${(window.innerHeight - 40 - 70 * k).toFixed(1)}px)`; knobEl.style.transform = '';
  stickEl.classList.remove('on');
}
function drawStick(): void {
  const s = stick!;
  stickEl.style.transform = `translate(${s.bx.toFixed(1)}px, ${s.by.toFixed(1)}px)`;
  knobEl.style.transform = `translate(${(s.x - s.bx).toFixed(1)}px, ${(s.y - s.by).toFixed(1)}px)`;
}
function leanStick(x: number, y: number): void {
  const s = stick!, max = LEAN * k;
  s.x = x; s.y = y;
  let dx = x - s.bx, dy = y - s.by; const d = Math.hypot(dx, dy);
  // a thumb that runs past the rim takes the base with it, so that coming back is never a long way
  if (d > max) { s.bx += (dx / d) * (d - max); s.by += (dy / d) * (d - max); dx = x - s.bx; dy = y - s.by; }
  const m = Math.min(1, Math.hypot(dx, dy) / max);
  if (m > DEAD) {
    s.moved = true;
    // the lean is a way in the eye's own frame: up the glass is away from the camera
    const gx = dx, gy = -dy, gl = Math.hypot(gx, gy), run = (m - DEAD) / (1 - DEAD);
    Input.stickX = (gx / gl) * run; Input.stickY = (gy / gl) * run;
  } else Input.stickX = Input.stickY = 0;
  drawStick();
}
function dropStick(): void { stick = null; Input.stickX = Input.stickY = 0; restStick(); }

/** Everything in hand is let go (a panel opened, or the mouse took over). */
function letGo(): void {
  if (stick) dropStick();
  loose.clear(); pinch = null;
  if (aim) { host?.slots[aim.slot].classList.remove('hot'); aim = null; }
  aimEl?.classList.remove('on');
  if (strikeId >= 0) host?.attack.classList.remove('hot');
  strikeId = -1; Input.strike = false; Input.strikeAim = null; Input.stickX = Input.stickY = 0;
  for (const a of host?.acts ?? []) { Input.held[a.act] = false; a.el.classList.remove('hot'); }
}

/** A way over the ground from a drag on the screen (dx rightward, dy upward, px): the unit vector, world x and z. */
function groundWay(dx: number, dy: number): [number, number] {
  const l = Math.hypot(dx, dy) || 1, nx = dx / l, ny = dy / l;
  return [CAM.rx * nx + CAM.fx * ny, CAM.rz * nx + CAM.fz * ny];
}

/** How far along the ground way (ux, uz) from the hero the glass still shows, in metres. */
function sight(h: Hero, ux: number, uz: number): number {
  worldToScreen(h.x, h.y, h.z, _v); const u0 = _v.x, v0 = _v.y;
  worldToScreen(h.x + ux, h.y, h.z + uz, _v); const du = _v.x - u0, dv = _v.y - v0, m = 0.07;
  const tu = du > 1e-5 ? (1 - m - u0) / du : du < -1e-5 ? (m - u0) / du : Infinity, tv = dv > 1e-5 ? (1 - m - v0) / dv : dv < -1e-5 ? (m - v0) / dv : Infinity;
  return Math.max(0, Math.min(tu, tv));
}

/** The enemy a blow or a cast is most likely meant for: the nearest within `reach`, or the nearest to the way (wx, wz) if one is given. */
function mark(h: Hero, reach: number, wx = 0, wz = 0): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null, score = Infinity;
  const way = Math.hypot(wx, wz) > 0.01;
  for (const f of Foes.list) {
    if (!f.alive || !f.awake || Math.abs(f.y - h.y) > 2.5) continue;
    const dx = f.x - h.x, dz = f.z - h.z, d = Math.hypot(dx, dz);
    if (d > reach + f.r) continue;
    // off the way the thumb is leaning counts as farther off
    const s = way && d > 0.01 ? d * (2 - (dx * wx + dz * wz) / d) : d;
    if (s < score) { score = s; best = f; }
  }
  return best;
}

function onCanvasDown(e: PointerEvent): void {
  if (e.pointerType !== 'touch' || !host?.playing()) return;
  e.preventDefault();
  canvas!.setPointerCapture(e.pointerId);
  const x = e.clientX, y = e.clientY, now = performance.now();
  if (!stick && !loose.size && x < window.innerWidth * ZONE) {
    stick = { id: e.pointerId, bx: x, by: y, x, y, t0: now, moved: false };
    stickEl.classList.add('on');
    // (the base keeps clear of the edge, so the whole ring is on the glass)
    const m = LEAN * k + 6; stick.bx = clamp(x, m, window.innerWidth - m); stick.by = clamp(y, m, window.innerHeight - m);
    leanStick(x, y);
    return;
  }
  // a second finger straight after the first, which has not yet leaned on the stick: the two are a pinch
  if (stick && !stick.moved && now - stick.t0 < 300 && !loose.size) { loose.set(stick.id, { x: stick.x, y: stick.y }); dropStick(); }
  loose.set(e.pointerId, { x, y });
  if (loose.size === 2) { const [a, b] = [...loose.values()]; pinch = { d0: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)), z0: Input.dist }; }
}
function onCanvasMove(e: PointerEvent): void {
  if (e.pointerType !== 'touch') return;
  if (stick && e.pointerId === stick.id) { leanStick(e.clientX, e.clientY); return; }
  const p = loose.get(e.pointerId);
  if (!p) return;
  // one finger on the open picture turns the eye; two pinch the camera nearer or farther
  if (!pinch && loose.size === 1) Input.turn((e.clientX - p.x) * LOOK, (e.clientY - p.y) * LOOK * 0.8);
  p.x = e.clientX; p.y = e.clientY;
  if (pinch && loose.size === 2) { const [a, b] = [...loose.values()]; Input.dist = clamp((pinch.z0 * pinch.d0) / Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)), DIST_MIN, DIST_MAX); }
}
function onCanvasUp(e: PointerEvent): void {
  if (stick && e.pointerId === stick.id) dropStick();
  if (loose.delete(e.pointerId)) pinch = null;
}

/** The right thumb comes down on a spell. */
function onSpellDown(e: PointerEvent, i: number): void {
  if (e.pointerType !== 'touch' || !host?.playing()) return;
  e.preventDefault();
  if (aim) return;
  const root = host.slots[i];
  if (host.hero.cdOf(host.spell(i).id) > 0.05) { host.deny(i); return; }
  const r = root.getBoundingClientRect();
  aim = { id: e.pointerId, slot: i, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.width / 2, out: false, wasOut: false, ux: 0, uz: 0, far: 0 };
  root.setPointerCapture(e.pointerId); root.classList.add('hot');
  aimEl.style.setProperty('--hue', host.spell(i).hue);
}
function onSpellMove(e: PointerEvent): void {
  const a = aim;
  if (!a || e.pointerId !== a.id) return;
  const dx = e.clientX - a.cx, dy = a.cy - e.clientY, len = Math.hypot(dx, dy), edge = a.r + 10 * k;
  a.out = len > edge;
  if (!a.out) return;
  a.wasOut = true;
  [a.ux, a.uz] = groundWay(dx, dy);
  const range = RANGE[host!.spell(a.slot).id];
  // the farther the thumb is drawn, the farther off it is set down
  // (and never set down past the edge of the glass, where it could not be seen to land: upright, that is nearer than its reach)
  a.far = Array.isArray(range) ? Math.min(lerp(range[0], range[1], sat((len - edge) / (110 * k))), Math.max(range[0], sight(host!.hero, a.ux, a.uz))) : range ?? 0;
}
function onSpellUp(e: PointerEvent, cancelled: boolean): void {
  const a = aim;
  if (!a || e.pointerId !== a.id) return;
  aim = null;
  const h = host!, hero = h.hero;
  h.slots[a.slot].classList.remove('hot'); aimEl.classList.remove('on');
  if (cancelled || !h.playing() || (a.wasOut && !a.out)) return;          // drawn back on to the slot: called off
  if (hero.cdOf(h.spell(a.slot).id) > 0.05) { h.deny(a.slot); return; }
  if (a.out) {
    const far = a.far || 6;
    Input.castAim = { yaw: Math.atan2(a.ux, a.uz), x: hero.x + a.ux * far, z: hero.z + a.uz * far };
  } else {
    // a tap: at whoever is nearest, else the way the hero faces (or is going)
    const f = mark(hero, CAST_REACH);
    Input.castAim = f ? { yaw: Math.atan2(f.x - hero.x, f.z - hero.z), x: f.x, z: f.z } : null;
  }
  Input.castSlot = a.slot + 1;
}

/** The mark on the ground while a spell is being aimed: a line from the hero, and where it is placed, a ring there. */
function drawAim(h: Hero): void {
  const a = aim;
  if (!a || !a.out) { aimEl.classList.remove('on'); return; }
  const w = window.innerWidth, hh = window.innerHeight, placed = Array.isArray(RANGE[host!.spell(a.slot).id]), far = placed ? a.far : Math.min(a.far || 2.2, sight(h, a.ux, a.uz));
  worldToScreen(h.x, h.y + 0.05, h.z, _v);
  const x0 = _v.x * w, y0 = (1 - _v.y) * hh, tx = h.x + a.ux * far, tz = h.z + a.uz * far;
  worldToScreen(tx, a.far ? h.groundAt(tx, tz) + 0.05 : h.y + 0.05, tz, _v);
  // (a ring on the ground, as far off as it is: smaller with distance, and flatter the lower the eye stands over it)
  const x1 = _v.x * w, y1 = (1 - _v.y) * hh, px = w / (2 * Math.max(_v.z, 0.5) * CAM.tx), rx = (placed ? 1.15 : 0) * px, l = Math.hypot(x1 - x0, y1 - y0) || 1, ex = (x1 - x0) / l, ey = (y1 - y0) / l;
  const flat = clamp((CAM.pos.y - h.y) / Math.max(_v.z, 0.5), 0.1, 1);
  // the line stops at the ring; where there is no ring it ends in a head
  const cut = placed ? Math.min(l, rx * 0.85) : 0;
  aimLine.setAttribute('x1', x0.toFixed(1)); aimLine.setAttribute('y1', y0.toFixed(1)); aimLine.setAttribute('x2', (x1 - ex * cut).toFixed(1)); aimLine.setAttribute('y2', (y1 - ey * cut).toFixed(1));
  aimRing.setAttribute('cx', x1.toFixed(1)); aimRing.setAttribute('cy', y1.toFixed(1)); aimRing.setAttribute('rx', rx.toFixed(1)); aimRing.setAttribute('ry', (rx * flat).toFixed(1));
  aimRing.style.display = placed ? '' : 'none';
  const s = 9 * k;
  aimHead.setAttribute('d', placed ? '' : `M${(x1 - ex * s - ey * s * 0.7).toFixed(1)} ${(y1 - ey * s + ex * s * 0.7).toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}L${(x1 - ex * s + ey * s * 0.7).toFixed(1)} ${(y1 - ey * s - ex * s * 0.7).toFixed(1)}`);
  aimEl.classList.add('on');
}

export const Touch = {
  /** the hands are on glass: the bar gives way to the thumb controls */
  on: false,
  /** Told whenever the hands change between glass and desk. */
  onMode(fn: (on: boolean) => void): void { watchers.push(fn); },

  /** Once, when the HUD is built: the stick, the mark, and the thumbs' hold on the HUD's own slots. */
  init(h: TouchHost): void {
    host = h;
    canvas = document.getElementById('gl');
    knobEl = el('b'); stickEl = el('div', 'stick', knobEl);
    const NS = 'http://www.w3.org/2000/svg', make = <K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] => document.createElementNS(NS, tag);
    aimEl = make('svg'); aimEl.setAttribute('class', 'aim');
    aimLine = make('line'); aimRing = make('ellipse'); aimHead = make('path');
    aimEl.append(aimLine, aimRing, aimHead);
    h.root.append(stickEl, aimEl);

    if (canvas) {
      canvas.addEventListener('pointerdown', onCanvasDown);
      canvas.addEventListener('pointermove', onCanvasMove);
      canvas.addEventListener('pointerup', onCanvasUp);
      canvas.addEventListener('pointercancel', onCanvasUp);
    }
    h.slots.forEach((s, i) => {
      s.addEventListener('pointerdown', (e) => onSpellDown(e, i));
      s.addEventListener('pointermove', onSpellMove);
      s.addEventListener('pointerup', (e) => onSpellUp(e, false));
      s.addEventListener('pointercancel', (e) => onSpellUp(e, true));
    });
    for (const a of h.acts ?? []) {
      a.el.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch' || !h.playing()) return;
        e.preventDefault();
        if (a.act === 'lock') { Input.tap.lock = true; return; }
        Input.held[a.act] = true; a.el.setPointerCapture(e.pointerId); a.el.classList.add('hot');
      });
      const up = (): void => { Input.held[a.act] = false; a.el.classList.remove('hot'); };
      a.el.addEventListener('pointerup', up); a.el.addEventListener('pointercancel', up);
    }
    // the strike is held: blows follow one another for as long as the thumb is down
    h.attack.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || !h.playing()) return;
      e.preventDefault();
      strikeId = e.pointerId; Input.strike = true; h.attack.setPointerCapture(e.pointerId); h.attack.classList.add('hot');
    });
    const strikeUp = (e: PointerEvent): void => { if (e.pointerId === strikeId) { strikeId = -1; Input.strike = false; Input.strikeAim = null; h.attack.classList.remove('hot'); } };
    h.attack.addEventListener('pointerup', strikeUp); h.attack.addEventListener('pointercancel', strikeUp);
    h.jump.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && h.playing()) { e.preventDefault(); Input.tap.jump = true; } });

    window.addEventListener('resize', layout);
    window.visualViewport?.addEventListener('resize', layout);
    layout();
  },

  /** Every frame, with real seconds. */
  update(): void {
    const h = host;
    if (!h || !Touch.on) return;
    const hero = h.hero;
    if (!h.playing()) { if (stick || aim || loose.size || Input.strike) letGo(); return; }
    // blows held down turn to whoever is nearest (the one the stick leans toward, of several); with no one in reach
    // they go the way the stick leans
    if (Input.strike) {
      const l = Math.hypot(Input.stickX, Input.stickY), wx = l > 0.1 ? CAM.rx * Input.stickX + CAM.fx * Input.stickY : 0, wz = l > 0.1 ? CAM.rz * Input.stickX + CAM.fz * Input.stickY : 0;
      const f = mark(hero, STRIKE_REACH, wx, wz);
      Input.strikeAim = f ? Math.atan2(f.x - hero.x, f.z - hero.z) : l > 0.1 ? Math.atan2(wx, wz) : null;
    }
    drawAim(hero);
    // struck: the glass says so to the hand
    const hurt = GRADEU.uHurt.value;
    if (hurt > lastHurt + 0.2 && navigator.vibrate) navigator.vibrate(22);
    lastHurt = hurt;
  },
};

// The hands declare themselves: a finger on the glass, or a mouse button or a key. (Set before anything is drawn, so
// the title screen is already laid out for whichever it is.)
if (COARSE) { Touch.on = true; document.body.classList.add('touch'); Input.dist = PHONE_DIST; VIEW.rise = window.innerHeight > window.innerWidth ? 0.085 : 0.03; }
window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') setMode(true); else if (e.pointerType === 'mouse') setMode(false); }, true);
window.addEventListener('keydown', (e) => { if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) setMode(false); }, true);
// the page itself never scrolls, zooms or offers to copy anything
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => { if (Touch.on) e.preventDefault(); });
// (but a panel too tall for a small phone may be drawn up and down under the finger)
document.addEventListener('touchmove', (e) => { if (e.cancelable && !(e.target as Element | null)?.closest?.('.veil, .title')) e.preventDefault(); }, { passive: false });
