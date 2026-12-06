// The spells carried: which spell each slot holds. The place names them (Level.spells), and they are not changed.
import { ABILITIES, ALL } from './abilities';

export const SLOTS = ALL.length;
/** What each slot is cast with, for the HUD: the key's label and its KeyboardEvent.code, and the key beside it that does the same. */
export const SOUL_KEYS: ReadonlyArray<{ label: string; code: string; also: string; alsoCode: string }> = [
  { label: '1', code: 'Digit1', also: 'R', alsoCode: 'KeyR' }, { label: '2', code: 'Digit2', also: 'V', alsoCode: 'KeyV' }, { label: '3', code: 'Digit3', also: 'X', alsoCode: 'KeyX' },
];
export const SLOT_KEYS: ReadonlyArray<{ label: string; code: string }> = SOUL_KEYS;
const listeners: Array<() => void> = [];

export const Loadout = {
  slots: ALL.map((a) => a.id),
  fixed: true,
  /** Carry a place's own spells for as long as it is played. */
  use(list: readonly string[] | null): void {
    this.slots = (list ?? ALL.map((a) => a.id)).filter((id) => !!ABILITIES[id]);
    for (const fn of listeners) fn();
  },
  /** The slot a spell is carried in, or -1. */
  slotOf(id: string): number { return this.slots.indexOf(id); },
  onChange(fn: () => void): void { listeners.push(fn); },
};
