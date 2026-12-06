// The HUD: the spell bar and its cooldowns, the tooltip over it, the key hints, and
// the two panels that open over the game (the loadout, the pause menu). The bar is plain DOM, and a frame costs it
// next to nothing: each slot remembers what it last showed and is written to only when that changes.
import './ui.css';
import { Sound } from '../audio/sound';
import { LITE_ASK } from '../core/device';
import { Input } from '../core/input';
import { ABILITIES } from '../hero/abilities';
import { Vector3 } from 'three';
import { worldToScreen } from '../engine/view';
import type { Hero } from '../hero/hero';
import { Loadout, SLOTS, SLOT_KEYS, SOUL_KEYS } from '../hero/loadout';
import type { Level } from '../world/level';
import { GLYPH } from './art';
import { el, html, key, leaveTo } from './dom';
import { type Mode, type Panel, type PanelHost, seconds, slotOfKey } from './panel';
import { makePauseMenu } from './pause-menu';
import { flashSlot, makeSlot, shake, type SlotEl } from './slot';
import { FIXED } from './spell-notes';
import { Touch } from './touch';
import { FoeBar } from './foe';

/** A slot on the bar, and what it last showed. */
interface BarSlot extends SlotEl {
  id: string;
  /** the cooldown's whole length, seconds */
  total: number;
  /** it shows the seconds left, and marks coming ready */
  timed: boolean;
  cooling: boolean; pressed: boolean; step: number; text: string; tenths: boolean;
}

/** How finely a cooldown's sweep is stepped round the slot: a slot is redrawn only when it moves on a step. */
const SWEEP = 240, WARD = 160;

let hero: Hero | null = null;
let mode: Mode = 'play';
/** soulslike play (Level.souls): no spells on the bar; what the hero has left to take, who the eye is held on, and other keys */
let souls = false;
let life: HTMLElement | null = null, lifeFill: HTMLElement | null = null, lifeLag: HTMLElement | null = null, lockEl: HTMLElement | null = null, grabEl: HTMLElement | null = null;
let lifeShown = -1, lifeLagK = 1, lifeFull = 9, lifeLow = false, lockOn = false, grabOn = false;
/** the picture gone down to black over a fallen knight (0..1) */
let goneEl: HTMLElement | null = null, goneK = 0;
let foeEl: HTMLElement | null = null, foeName: HTMLElement | null = null, foeFill: HTMLElement | null = null, foeLag: HTMLElement | null = null;
let foeOn = false, foeShown = -1, foeLagK = 1;
const _s = new Vector3();
/** What a thumb can do in soulslike play beside strike and jump, and the mark each button carries (a 16-unit line drawing). */
const ACTS: Array<{ act: 'roll' | 'heavy' | 'guard' | 'lock'; hue: string; d: string }> = [
  { act: 'roll', hue: '#bcd9ff', d: 'M3 10.5a5 5 0 1 1 5 3.5M8 14l-2.4-2M8 14l-2 2.4' },
  { act: 'heavy', hue: '#ffb070', d: 'M3 13L11.5 4.5M9.5 3.5h3v3M4.2 9.6l2.2 2.2M2.5 6.5l1.5-1.5M6 3l-1 1.6' },
  { act: 'guard', hue: '#cfe0ff', d: 'M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z' },
  { act: 'lock', hue: '#ffd9a8', d: 'M8 3v2.2M8 10.8V13M3 8h2.2M10.8 8H13M8 6.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8' },
];
let root!: HTMLElement, tip!: HTMLElement, hints!: HTMLElement, taps!: HTMLElement;
const slots: BarSlot[] = [];
let attack!: BarSlot, jump!: BarSlot;
const tools: Partial<Record<Mode, HTMLElement>> = {};
const panels: Partial<Record<Mode, Panel>> = {};
/** seconds the key hints still have to show */
let hintT = 0;
/** the ward: how long it stood when raised, the slot that shows it, and the step of its arc last drawn */
let wardFull = 0, wardSlot: BarSlot | null = null, wardStep = -1;

function barSlot(id: string, keyLabel: string, small: boolean, timed: boolean): BarSlot {
  return { ...makeSlot(keyLabel, small), id, total: 1, timed, cooling: false, pressed: false, step: -1, text: '', tenths: false };
}

/** A cooldown on a slot: the sweep, the seconds, and the flash as it comes ready. */
function sweep(s: BarSlot, left: number): void {
  const on = left > 0.02;
  if (on !== s.cooling) {
    s.cooling = on; s.root.classList.toggle('cooling', on);
    if (!on) { s.step = -1; if (s.text) { s.text = ''; s.num.textContent = ''; } if (s.timed) flashSlot(s); }
  }
  if (!on) return;
  const step = Math.round((1 - left / s.total) * SWEEP);
  if (step !== s.step) { s.step = step; s.root.style.setProperty('--p', (step / SWEEP).toFixed(4)); }
  if (!s.timed) return;
  // whole seconds while there are many, tenths for the last three
  const tenths = left < 3, text = tenths ? left.toFixed(1) : String(Math.ceil(left));
  if (text === s.text) return;
  if (tenths !== s.tenths) { s.tenths = tenths; s.num.classList.toggle('tenths', tenths); }
  s.text = text; s.num.textContent = text;
}
function press(s: BarSlot, on: boolean): void {
  if (on !== s.pressed) { s.pressed = on; s.root.classList.toggle('cast', on); }
}
/** Asked for while it cools. */
function deny(s: BarSlot): void { shake(s.root); Sound.play('ui_deny', 1); }

/** The ward's time left, as an arc round the slot that raised it. */
function ward(h: Hero): void {
  const left = h.aegis;
  if (left > 0) { if (left > wardFull) wardFull = left; } else wardFull = 0;
  const i = left > 0 ? Loadout.slotOf('aegis') : -1, s = i >= 0 ? slots[i] : null;
  if (s !== wardSlot) { wardSlot?.root.classList.remove('warded'); s?.root.classList.add('warded'); wardSlot = s; wardStep = -1; }
  if (!s) return;
  const step = Math.round((left / wardFull) * WARD);
  if (step !== wardStep) { wardStep = step; s.root.style.setProperty('--w', (step / WARD).toFixed(4)); }
}

/** Show in a slot the spell the loadout now keeps there. */
function bind(i: number): void {
  const s = slots[i], ab = ABILITIES[Loadout.slots[i]];
  if (s.id === ab.id) return;
  s.id = ab.id; s.total = ab.cd; s.bind(ab.id, ab.hue);
  // what the slot showed belonged to the spell that has left it; the next frame draws the new one's state, without a flash
  s.cooling = s.pressed = s.tenths = false; s.step = -1; s.text = ''; s.num.textContent = '';
  s.root.classList.remove('cooling', 'cast'); s.num.classList.remove('tenths');
}

interface TipText { name: string; blurb: string; hue: string; cd: number; keys: readonly string[] }
function showTip(over: HTMLElement, t: TipText): void {
  if (Touch.on) return;            // a thumb on a slot is a press, not a question
  tip.style.setProperty('--hue', t.hue);
  tip.replaceChildren(
    el('h4', '', t.name), el('p', '', t.blurb),
    el('div', 'meta cap', ...(t.cd > 0 ? [html(GLYPH.clock), el('b', '', seconds(t.cd))] : []), ...t.keys.map(key)),
  );
  // over the slot, but never off the side of the window
  const r = over.getBoundingClientRect(), half = tip.offsetWidth / 2 + 8;
  tip.style.left = Math.round(Math.max(half, Math.min(window.innerWidth - half, r.left + r.width / 2))) + 'px';
  tip.classList.add('on');
}
function hideTip(): void { tip.classList.remove('on'); }

function showHints(on: boolean, forSeconds = Infinity): void { hintT = on ? forSeconds : 0; hints.classList.toggle('off', !on); taps.classList.toggle('off', !on); }

function setMode(m: Mode): void {
  if (m === mode) return;
  mode = m;
  Hud.modal = m !== 'play';
  Input.locked = Hud.modal; if (Hud.modal) Input.release();
  document.body.classList.toggle('held', Hud.modal); root.classList.toggle('held', Hud.modal);
  for (const k of ['loadout', 'pause'] as const) { panels[k]?.show(m === k); tools[k]?.classList.toggle('on', m === k); }
  hideTip();
  Sound.play(m === 'play' ? 'ui_close' : 'ui_open', 1);
  // nothing pressed while the panel was up is owed to the game
  if (m === 'play') {
    for (const k in Input.tap) Input.tap[k] = false; Input.castSlot = 0; Input.lmb = Input.rmb = false;
    // soulslike play: the mouse is the eye's again (where the press that closed the panel may ask for it)
    if (souls && !Touch.on) Input.grab();
  }
}

function onKey(e: KeyboardEvent): void {
  const h = hero;
  if (!h || e.ctrlKey || e.metaKey || e.altKey) return;
  if (mode === 'play') {
    if (e.code === 'Tab' && souls) e.preventDefault();          // (the lock: core/input.ts)
    else if (e.code === 'Tab') { e.preventDefault(); if (!e.repeat) setMode('loadout'); }
    else if (e.code === 'Escape') { if (!e.repeat) setMode('pause'); }
    else if (e.code === 'KeyH') { if (!e.repeat) showHints(hints.classList.contains('off')); }
    else if (!e.repeat) {
      // a spell asked for while it cools says no (but not the one being cast this moment: that press was the cast)
      const i = souls ? SOUL_KEYS.findIndex((k, n) => n < slots.length && (k.code === e.code || k.alsoCode === e.code)) : slotOfKey(e.code);
      if (i >= 0 && h.cdOf(slots[i].id) > 0.05 && h.ab?.id !== slots[i].id) deny(slots[i]);
    }
    return;
  }
  // a panel is open: the game hears none of this
  e.stopImmediatePropagation();
  if (e.code === 'Tab') { e.preventDefault(); if (!e.repeat && !souls) setMode(mode === 'loadout' ? 'play' : 'loadout'); }
  else if (e.code === 'Escape') { if (!e.repeat) setMode('play'); }
  else if (panels[mode]!.key(e)) e.preventDefault();
}

function build(h: Hero, level: Level): void {
  root = el('div', 'ui'); root.id = 'hud';
  souls = !!level.souls; root.classList.toggle('souls', souls);

  attack = barSlot('attack', 'LMB', true, false); attack.bind('attack', '#cfe0ff');
  jump = barSlot('jump', souls ? 'F' : 'Space', true, false); jump.bind('jump', '#bcd9ff');
  const bar = el('div', 'bar', el('i', 'rail plate', el('b')), attack.root, jump.root, el('i', 'sep'));
  // soulslike play has no spells: under a thumb the bar carries the roll, the heavy blow, the guard and the lock
  // instead (a desk has keys for them, and shows no slots at all)
  const acts = !souls ? [] : ACTS.map((a) => {
    const sl = makeSlot('', true); sl.root.classList.add('act'); sl.root.style.setProperty('--hue', a.hue);
    sl.ico.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='-5 -5 26 26' fill='none' stroke='${a.hue}' stroke-width='1.2' stroke-linecap='round' stroke-linejoin='round'><path d='${a.d}'/></svg>`)}"), radial-gradient(circle at 50% 56%, color-mix(in srgb, ${a.hue} 30%, #000), #07080c 72%)`;
    bar.append(sl.root);
    return { el: sl.root, act: a.act };
  });
  // (soulslike play carries only the place's own spells, if it has any: they are on the numbers)
  const carried = souls ? (level.spells ? Math.min(Loadout.slots.length, SOUL_KEYS.length) : 0) : SLOTS;
  if (souls && carried) bar.append(el('i', 'sep spell'));
  for (let i = 0; i < carried; i++) {
    const keys = souls ? [SOUL_KEYS[i].label, SOUL_KEYS[i].also] : [SLOT_KEYS[i].label, String(i + 1)];
    const s = barSlot('', keys[0], false, true);
    s.root.classList.add('spell');
    slots.push(s); bind(i); bar.append(s.root);
    s.root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || mode !== 'play' || e.pointerType === 'touch') return;      // (a thumb casts as it lifts: touch.ts)
      e.preventDefault();
      if (h.cdOf(s.id) > 0.05) deny(s); else Input.castSlot = i + 1;
    });
    s.root.addEventListener('pointerenter', () => { const ab = ABILITIES[s.id]; showTip(s.root, { name: ab.name, blurb: ab.blurb, hue: ab.hue, cd: ab.cd, keys }); });
    s.root.addEventListener('pointerleave', hideTip);
  }
  attack.root.addEventListener('pointerdown', (e) => { if (e.button === 0 && mode === 'play' && e.pointerType !== 'touch') { e.preventDefault(); Input.tap.atk = true; } });
  jump.root.addEventListener('pointerdown', (e) => { if (e.button === 0 && mode === 'play' && e.pointerType !== 'touch') { e.preventDefault(); Input.tap.jump = true; } });
  attack.root.addEventListener('pointerenter', () => showTip(attack.root, { ...FIXED.attack, hue: '#cfe0ff', cd: 0 }));
  jump.root.addEventListener('pointerenter', () => showTip(jump.root, { ...FIXED.jump, hue: '#bcd9ff', cd: 0 }));
  attack.root.addEventListener('pointerleave', hideTip); jump.root.addEventListener('pointerleave', hideTip);

  const tool = (m: 'loadout' | 'pause', keyLabel: string, name: string, blurb: string): HTMLElement => {
    const b = el('button', 'tool tool-' + m, el('i'), html(GLYPH[m === 'pause' ? 'menu' : 'loadout']), key(keyLabel));
    b.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); setMode(mode === m ? 'play' : m); } });
    b.addEventListener('pointerenter', () => { if (mode === 'play') showTip(b, { name, blurb, hue: 'var(--ember-hi)', cd: 0, keys: [keyLabel] }); });
    b.addEventListener('pointerleave', hideTip);
    tools[m] = b;
    return b;
  };
  if (souls) bar.append(tool('pause', 'Esc', 'Menu', 'Pause. Switch hero or level, or go back to the title.'));
  else bar.append(el('i', 'sep'), tool('loadout', 'Tab', 'Loadout', 'Change which six of the ten spells you carry. The world waits while you choose.'), tool('pause', 'Esc', 'Menu', 'Pause. Switch hero or level, or go back to the title.'));
  bar.addEventListener('contextmenu', (e) => e.preventDefault());

  tip = el('div', 'tip plate');
  const hint = (label: string, ...keys: string[]): HTMLElement => el('span', 'cap', label, ...keys.map(key));
  hints = souls
    ? el('div', 'hints',
      hint('Move', 'W', 'A', 'S', 'D'), hint('Camera', 'Mouse'), hint('Roll', 'Space'), hint('Sprint', 'hold Space'), hint('Jump', 'F'),
      hint('Light', 'LMB'), hint('Heavy', 'Shift+LMB', 'E'), hint('Guard', 'C'), hint('Lock on', 'Q'),
      ...(carried ? [hint('Spells', ...SOUL_KEYS.slice(0, carried).map((k) => k.label))] : []), hint('Menu', 'Esc'), hint('Keys', 'H'))
    : el('div', 'hints',
      hint('Move', 'W', 'A', 'S', 'D'), hint('Jump', 'Space'), hint('Strike', 'LMB'), hint('Camera', 'hold RMB'), hint('Spells', ...SLOT_KEYS.map((k) => k.label)),
      hint('Loadout', 'Tab'), hint('Menu', 'Esc'), hint('Keys', 'H'));
  // the same, said for thumbs
  const say = (what: string, how: string): HTMLElement => el('span', 'cap', el('b', '', what), how);
  taps = souls
    ? el('div', 'hints taps', say('Tap', 'roll'), say('Hold', 'roll: sprint'), say('Hold', 'strike, guard'), say('Pinch', 'zoom'))
    : el('div', 'hints taps', say('Tap', 'a spell: nearest enemy'), say('Drag', 'a spell: aim it'), say('Hold', 'strike'), say('Pinch', 'zoom'));

  root.append(hints, taps, bar, tip);
  if (souls) {
    // what the hero has left to take, top left; the mark on whoever the eye is held on; and, while the pointer is loose, how to take the eye
    lifeFill = el('b'); lifeLag = el('u'); life = el('div', 'vitals', el('i', 'life', lifeLag, lifeFill));
    goneEl = el('i', 'gone');
    lockEl = el('i', 'lockmark'); grabEl = el('div', 'grab cap', 'Click to look around');
    // and whoever keeps the place, when they have stood up: a name, and what they have left
    foeName = el('span', 'cap'); foeFill = el('b'); foeLag = el('u'); foeEl = el('div', 'foe', foeName, el('i', 'life', foeLag, foeFill));
    root.append(goneEl, life, lockEl, grabEl, foeEl);
    Input.onDrop = () => { if (mode === 'play') setMode('pause'); };
  }
  document.body.append(root);
  Touch.init({
    hero: h, root, attack: attack.root, jump: jump.root, slots: slots.map((s) => s.root), acts,
    playing: () => mode === 'play',
    spell: (i) => ({ id: slots[i].id, hue: ABILITIES[slots[i].id].hue }),
    deny: (i) => deny(slots[i]),
  });
  Touch.onMode(hideTip);

  const host: PanelHost = {
    hero: h, level, souls, barSlots: slots,
    open: setMode,
    go(where) {
      leaveTo(where === 'title' ? location.pathname : `?go${LITE_ASK}`);
    },
  };
  panels.pause = makePauseMenu(host);
}

export const Hud = {
  /** a panel is open over the game: the world holds still and takes no input */
  modal: false,
  /** Once, when the level is ready to play. */
  init(h: Hero, level: Level): void {
    if (hero) return;
    hero = h;
    build(h, level);
    Loadout.onChange(() => { for (let i = 0; i < slots.length; i++) bind(i); });
    // ahead of the game's own listener, so that keys pressed in a panel never reach it
    window.addEventListener('keydown', onKey, true);
    showHints(true, souls ? 14 : 9);
  },
  /** The picture down to black under the interface (0: clear, 1: black). A place asks for it when the knight has fallen. */
  dark(k: number): void { k = Math.round(Math.min(1, Math.max(0, k)) * 200) / 200; if (goneEl && k !== goneK) { goneK = k; goneEl.style.opacity = String(k); } },
  /** Every frame, with real seconds. */
  update(dt: number): void {
    const h = hero;
    if (!h) return;
    const casting = h.state === 'cast' && h.ab ? h.ab.id : '';
    for (let i = 0; i < slots.length; i++) { const s = slots[i]; sweep(s, h.cdOf(s.id)); press(s, s.id === casting); }
    press(jump, h.air);
    press(attack, h.state === 'attack');
    ward(h);
    if (souls && life && lifeFill && lifeLag && lockEl && grabEl) {
      // what is left of them: written only when it moves (what a blow took stays up a moment, paler); it dims once it
      // has stood full a while, and shakes when a blow takes some of it
      const k = h.hp / h.hpMax, p = Math.round(k * 400);
      if (p !== lifeShown) { if (p < lifeShown && lifeShown >= 0) shake(life); lifeShown = p; lifeFill.style.transform = `scaleX(${k.toFixed(4)})`; }
      if (lifeLagK > k) { lifeLagK = Math.max(k, lifeLagK - dt * 0.3); lifeLag.style.transform = `scaleX(${lifeLagK.toFixed(4)})`; } else if (lifeLagK < k) { lifeLagK = k; lifeLag.style.transform = `scaleX(${k.toFixed(4)})`; }
      lifeFull = k >= 1 ? lifeFull + dt : 0;
      life.classList.toggle('rest', lifeFull > 2.5);
      const low = k < 0.3;
      if (low !== lifeLow) { lifeLow = low; life.classList.toggle('low', low); }
      // the lock's mark, on the chest of whoever it holds
      const L = mode === 'play' ? h.lock : null;
      if (L) { worldToScreen(L.x, L.y + (L.def?.height ?? 2) * 0.55, L.z, _s); lockEl.style.transform = `translate(${(_s.x * window.innerWidth).toFixed(1)}px, ${((1 - _s.y) * window.innerHeight).toFixed(1)}px)`; }
      const on = !!L && _s.z > 0;
      if (on !== lockOn) { lockOn = on; lockEl.classList.toggle('on', on); }
      const loose = mode === 'play' && !Touch.on && !Input.grabbed && !Input.noGrab;
      if (loose !== grabOn) { grabOn = loose; grabEl.classList.toggle('on', loose); }
    }
    if (foeEl && foeName && foeFill && foeLag) {
      const F = FoeBar.foe, on = !!F && F.hp > 0 && !h.absent;
      if (on !== foeOn) { foeOn = on; foeEl.classList.toggle('on', on); if (on) { foeName.textContent = F!.name; foeLagK = F!.hp / F!.hpMax; foeShown = -1; } }
      if (on) {
        // (what a blow took stays up a moment, paler, before it goes)
        const k = F!.hp / F!.hpMax, p = Math.round(k * 600);
        if (p !== foeShown) { foeShown = p; foeFill.style.transform = `scaleX(${k.toFixed(4)})`; }
        if (foeLagK > k) { foeLagK = Math.max(k, foeLagK - dt * 0.22); foeLag.style.transform = `scaleX(${foeLagK.toFixed(4)})`; } else if (foeLagK < k) { foeLagK = k; foeLag.style.transform = `scaleX(${k.toFixed(4)})`; }
      }
    }
    Touch.update();
    if (hintT > 0 && hintT !== Infinity && mode === 'play' && (hintT -= dt) <= 0) showHints(false);
  },
};
