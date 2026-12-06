// A slot: the cut-cornered frame one spell sits in. The bar has eight of them and the loadout panel six more, all
// built here so that they are the same object to the eye.
import { iconUrl } from './art';
import { el, gemPath, key } from './dom';

export interface SlotEl {
  root: HTMLElement;
  ico: HTMLElement;
  /** seconds left, over the icon */
  num: HTMLElement;
  glint: HTMLElement;
  ring: SVGSVGElement;
  /** Show a spell here: its picture, and its hue as the slot's light. */
  bind(id: string, hue: string): void;
}

const SVG = 'http://www.w3.org/2000/svg';
function outline(cls: string, d: string, unit: boolean): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  s.setAttribute('class', cls); s.setAttribute('viewBox', '0 0 100 100');
  p.setAttribute('d', d);
  if (unit) p.setAttribute('pathLength', '1');
  s.append(p);
  return s;
}

export function makeSlot(keyLabel: string, small = false): SlotEl {
  const root = el('div', small ? 'slot small' : 'slot');
  const ico = el('i', 'ico'), num = el('b', 'num'), band = el('b'), glint = el('i', 'glint', band), ring = outline('ring', gemPath(1), false);
  const k = key(keyLabel); k.classList.add('key');
  // the ward's arc starts at twelve o'clock, so that it drains the way a clock runs
  root.append(el('i', 'bloom'), el('i', 'rim'), ico, el('i', 'glass'), el('i', 'cool', el('b')), glint, ring, outline('ward', gemPath(5, true), true), num, k);
  return {
    root, ico, num, glint: band, ring,
    bind(id, hue) {
      root.style.setProperty('--hue', hue);
      // under the picture, a glow in the spell's hue: what shows if the picture is missing
      ico.style.backgroundImage = `url("${iconUrl(id)}"), radial-gradient(circle at 50% 56%, color-mix(in srgb, ${hue} 50%, #000), #07080c 72%)`;
    },
  };
}

/** The mark of a slot coming ready, or of a spell landing in it: light sweeps across, and a ring in its hue lets go of the frame. */
export function flashSlot(s: SlotEl): void {
  (s.glint.parentElement as HTMLElement).animate([{ opacity: 1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: 460 });
  s.glint.animate([{ transform: 'translateX(-115%)' }, { transform: 'translateX(115%)' }], { duration: 460, easing: 'cubic-bezier(0.3, 0.6, 0.3, 1)' });
  s.ring.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 560, easing: 'cubic-bezier(0.1, 0.7, 0.2, 1)' });
  s.ico.animate([{ filter: 'brightness(2.1) saturate(1.2)' }, { filter: 'brightness(1) saturate(1)' }], { duration: 420, easing: 'ease-out' });
}

/** No: a short shake. */
export function shake(e: HTMLElement): void {
  e.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-0.22em)' }, { transform: 'translateX(0.2em)' }, { transform: 'translateX(-0.12em)' }, { transform: 'translateX(0)' }], { duration: 230, easing: 'ease-out' });
}
