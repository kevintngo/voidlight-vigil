// What the panels that open over the game (the loadout, the pause menu) share: the dimmed layer they sit on, and
// what they may ask of the HUD that owns them.
import type { Hero } from '../hero/hero';
import { SLOT_KEYS } from '../hero/loadout';
import type { Level } from '../world/level';
import { el } from './dom';
import type { SlotEl } from './slot';

export type Mode = 'play' | 'loadout' | 'pause';

export interface PanelHost {
  hero: Hero; level: Level;
  /** soulslike play: there are no spells to choose among */
  souls?: boolean;
  /** the bar's six spell slots: the loadout panel treats them as sockets too */
  barSlots: SlotEl[];
  open(mode: Mode): void;
  /** Leave: to begin again from the foot of the mountain, or for the title screen. */
  go(where: 'again' | 'title'): void;
}

export interface Panel {
  show(on: boolean): void;
  /** A key pressed while the panel is open; true if the panel took it. */
  key(e: KeyboardEvent): boolean;
}

/** The layer a panel sits on. A press on the layer itself, outside the panel, closes it. */
export function makeVeil(host: PanelHost, cls: string, panel: HTMLElement): HTMLElement {
  const veil = el('div', 'ui veil ' + cls, panel);
  veil.addEventListener('pointerdown', (e) => { if (e.target === veil) host.open('play'); });
  veil.addEventListener('contextmenu', (e) => e.preventDefault());
  document.body.append(veil);
  return veil;
}

/** The slot a key casts (its letter, or its number), or -1. */
export function slotOfKey(code: string): number {
  const i = SLOT_KEYS.findIndex((k) => k.code === code);
  if (i >= 0) return i;
  const d = /^Digit([1-9])$/.exec(code);
  return d && +d[1] <= SLOT_KEYS.length ? +d[1] - 1 : -1;
}

/** A cooldown as the interface writes it. */
export const seconds = (s: number): string => (Number.isInteger(s) ? String(s) : s.toFixed(1)) + ' s';
