// Cutscenes. The manner is Evensong's: a piece is a run of shots, each a move of the lens from one view to another;
// things happen at their own times whatever shot is up; the picture is barred top and bottom while it runs; and it is
// skipped by holding a key, never by a tap (a tap is too easily an accident, and a piece is seen once). Whatever a piece
// leaves changed in the world it writes in one place, `end`, which runs at its natural end and at a skip alike, so the
// game that follows is the same game either way. The last of a piece brings the lens onto the play camera: there is no
// cut back to play.
import { clamp, lerp } from '../core/math';

/** Where the lens stands, what it looks at, and its field of view (degrees). */
export type View = readonly [x: number, y: number, z: number, tx: number, ty: number, tz: number, fov: number];
/** The lens as the camera takes it (main.ts): the way it looks is a yaw about the world's up and a pitch below the level. */
export interface Lens { x: number; y: number; z: number; yaw: number; pitch: number; fov: number; focus: number; apert: number; blur: number }

export interface Shot {
  /** seconds it runs; the lens at its start and at its end */
  dur: number; from: View; to: View;
  /** how the lens gets from one to the other: eased at both ends (if left out), into its end only, out of its start only, or at an even rate */
  ease?: 'both' | 'out' | 'in' | 'even';
  /** how wide the lens stands open (0.02 if left out: a close shot wants more, and what is behind it goes soft) */
  apert?: number;
  /**
   * A portrait: the largest blur this shot may draw, as a share of the picture's height (left out: the place's own,
   * which is small where the place is all fine grain). With the lens stood well open, what is far behind a face goes
   * to soft discs of light.
   */
  blur?: number;
  /** seconds the picture takes to come up from black as the shot begins, and to go down to black as it ends (left out: a cut) */
  up?: number; down?: number;
  enter?(): void;
}
export interface Piece {
  shots: Shot[];
  /** what happens when, in seconds from the start */
  cues?: ReadonlyArray<readonly [number, () => void]>;
  /** every frame, `t` seconds in */
  tick?(t: number, dt: number): void;
  /** the seconds at its end over which the lens comes onto the play camera and the bars open */
  land: number;
  /** words put up over it for a while */
  title?: { from: number; to: number; head: string; sub: string };
  /** what is said in it, written under the picture while it is said: from and to (seconds), and the words */
  lines?: ReadonlyArray<readonly [from: number, to: number, text: string]>;
  begin?(): void;
  /** everything it leaves changed, written once: at its natural end and at a skip alike */
  end(skipped: boolean): void;
}

/** Seconds a key is held to skip; seconds the picture takes to go out when it is, and to come up again on the game. */
const SKIP = 0.7, OUT = 0.22, UP = 0.45;
const KEYS = ['Space', 'Enter', 'Escape'];
const smoother = (x: number): number => x * x * x * (x * (x * 6 - 15) + 10);
const EASE = { both: smoother, out: (x: number): number => 1 - (1 - x) * (1 - x) * (1 - x), in: (x: number): number => x * x * x, even: (x: number): number => x };

let piece: Piece | null = null, t = 0, total = 0, cue = 0, at = -1, hold = 0, quit = -1, rise = 0, seen = 0, finger = false;
const held = new Set<string>(), v = [0, 0, 0, 0, 0, 0, 50];
let root: HTMLElement | null = null, black!: HTMLElement, card!: HTMLElement, head!: HTMLElement, sub!: HTMLElement, said!: HTMLElement, skip!: HTMLElement, ring!: SVGCircleElement;
let saying = '';
const lens: Lens = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 50, focus: 8, apert: 0.02, blur: 0 };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, into: HTMLElement, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; into.appendChild(e); return e;
}
function pad(): boolean {
  const pads = navigator.getGamepads ? navigator.getGamepads() : null;
  if (pads) for (const p of pads) if (p && p.connected && (p.buttons[0]?.pressed || p.buttons[1]?.pressed || p.buttons[9]?.pressed)) return true;
  return false;
}
function finish(skipped: boolean): void {
  const P = piece!;
  piece = null; Cine.on = false; Cine.lens = null;
  P.end(skipped); Cine.onEnd?.();
  document.body.classList.remove('cine');
  held.clear(); finger = false; hold = 0; quit = -1; seen = 0;
  root!.style.setProperty('--bar', '0'); card.style.opacity = '0'; skip.style.opacity = '0'; said.style.opacity = '0'; saying = '';
  if (skipped) { rise = UP; black.style.opacity = '1'; } else { black.style.opacity = '0'; root!.classList.remove('on'); }
}

export const Cine = {
  /** a piece is up: the world goes on, but the knight is not the player's, and the game's own interface is put away */
  on: false,
  /** where the camera is held while one is */
  lens: null as Lens | null,
  /** who the Wardens take for near while one is up: whatever the lens is looking at (so they are there to be looked at, wherever the knight is) */
  stand: { x: 0, y: 0, z: 0, r: 0.4, hurt: (): boolean => false },
  /** given by the game: the view the play camera would have this moment, and what to do when the lens is handed back */
  playView: null as (() => View) | null,
  onEnd: null as (() => void) | null,

  /** Called before anything else listens for keys: while a piece is up, the keys are its own. */
  init(): void {
    if (root) return;
    root = el('div', 'ui', document.body); root.id = 'cine';
    el('i', 'bar top', root); el('i', 'bar bot', root);
    black = el('div', 'black', root);
    card = el('div', 'words', root); head = el('h1', '', card); sub = el('p', 'cap', card);
    said = el('p', 'said', root);
    skip = el('div', 'skip', root);
    skip.innerHTML = '<svg viewBox="0 0 36 36"><circle class="rim" cx="18" cy="18" r="15"/><circle class="arc" cx="18" cy="18" r="15" pathLength="1"/></svg><span class="cap kb">Hold <kbd>Space</kbd> to skip</span><span class="cap th">Hold to skip</span>';
    ring = skip.querySelector('.arc') as SVGCircleElement;
    window.addEventListener('keydown', (e) => {
      if (!piece) return;
      if (KEYS.includes(e.code)) { held.add(e.code); e.preventDefault(); }
      seen = 2.5; e.stopImmediatePropagation();
    }, true);
    window.addEventListener('keyup', (e) => { held.delete(e.code); if (piece) e.stopImmediatePropagation(); }, true);
    window.addEventListener('blur', () => { held.clear(); finger = false; });
    skip.addEventListener('pointerdown', (e) => { if (piece) { finger = true; e.preventDefault(); } });
    for (const k of ['pointerup', 'pointercancel', 'pointerleave']) skip.addEventListener(k, () => { finger = false; });
    window.addEventListener('pointerdown', () => { if (piece) seen = 2.5; }, true);
  },

  play(p: Piece): void {
    this.init();
    piece = p; t = 0; cue = 0; at = -1; hold = 0; quit = -1; rise = 0; seen = 0;
    total = p.shots.reduce((s, q) => s + q.dur, 0);
    this.on = true; this.lens = lens;
    document.body.classList.add('cine'); root!.classList.add('on'); root!.style.setProperty('--bar', '1');
    black.style.opacity = p.shots[0].up ? '1' : '0';
    if (p.title) { head.textContent = p.title.head; sub.textContent = p.title.sub; }
    p.begin?.();
    this.update(0);
  },

  /** `raw`: the frame's own seconds (a piece keeps time by the clock on the wall, whatever the world's clock is doing). */
  update(raw: number): void {
    if (!piece) {
      // after a skip: the picture comes up from black on the game
      if (rise > 0) { rise = Math.max(0, rise - raw); black.style.opacity = String(rise / UP); if (rise === 0) root!.classList.remove('on'); }
      return;
    }
    const P = piece, down = held.size > 0 || finger || pad();
    if (quit < 0) {
      hold = down ? hold + raw : Math.max(0, hold - raw * 3);
      seen = down ? 2.5 : Math.max(0, seen - raw);
      if (hold >= SKIP) quit = 0;
    } else { quit += raw; if (quit >= OUT) { finish(true); return; } }
    t += raw;
    const cues = P.cues ?? [];
    while (cue < cues.length && cues[cue][0] <= t) cues[cue++][1]();
    P.tick?.(t, raw);
    let s0 = 0, i = 0;
    while (i < P.shots.length - 1 && t >= s0 + P.shots[i].dur) s0 += P.shots[i++].dur;
    const S = P.shots[i], e = EASE[S.ease ?? 'both'](clamp((t - s0) / S.dur, 0, 1));
    if (i !== at) { at = i; S.enter?.(); }
    for (let k = 0; k < 7; k++) v[k] = lerp(S.from[k], S.to[k], e);
    // the last of it: onto the play camera, the bars opening as it comes
    const landing = P.land > 0 ? smoother(clamp(1 - (total - t) / P.land, 0, 1)) : 0;
    if (landing > 0 && this.playView) { const pv = this.playView(); for (let k = 0; k < 7; k++) v[k] = lerp(v[k], pv[k], landing); }
    // (a lens on a head is never quite still)
    const dx = v[3] - v[0], dy = v[4] - v[1], dz = v[5] - v[2], flat = Math.hypot(dx, dz), still = 1 - landing;
    lens.x = v[0]; lens.y = v[1]; lens.z = v[2]; lens.fov = v[6]; lens.focus = Math.hypot(flat, dy); lens.apert = lerp(S.apert ?? 0.02, 0.02, landing); lens.blur = landing > 0 ? 0 : S.blur ?? 0;
    lens.yaw = Math.atan2(dx, dz) + (0.0022 * Math.sin(t * 0.71) + 0.0013 * Math.sin(t * 1.37 + 1)) * still;
    lens.pitch = Math.atan2(-dy, flat) + 0.0018 * Math.sin(t * 0.93 + 2) * still;
    this.stand.x = v[3]; this.stand.y = v[4]; this.stand.z = v[5];
    let dark = 0;
    if (S.up) dark = Math.max(dark, 1 - (t - s0) / S.up);
    if (S.down) dark = Math.max(dark, 1 - (s0 + S.dur - t) / S.down);
    if (quit >= 0) dark = Math.max(dark, quit / OUT);
    black.style.opacity = String(clamp(dark, 0, 1));
    root!.style.setProperty('--bar', String(1 - landing));
    const T = P.title;
    card.style.opacity = T ? String(clamp(Math.min((t - T.from) / 1.6, (T.to - t) / 1.4), 0, 1)) : '0';
    let word = 0;
    for (const L of P.lines ?? []) if (t >= L[0] && t < L[1]) { if (saying !== L[2]) said.textContent = saying = L[2]; word = clamp(Math.min((t - L[0]) / 0.25, (L[1] - t) / 0.4), 0, 1); }
    said.style.opacity = String(word * (1 - landing));
    skip.style.opacity = String(clamp(Math.max(seen > 0 ? 1 : 0, t < 3.2 ? 0.55 : 0, hold > 0 ? 1 : 0) * Math.min(1, t / 0.8) * (1 - landing), 0, 1));
    ring.style.strokeDashoffset = String(1 - clamp(hold / SKIP, 0, 1));
    if (t >= total) finish(false);
  },
};
