// The title screen: the place, and the one way into it. It is up while the game downloads behind it, so it is made of
// nothing but DOM and a picture of its own; and its one press is what lets the page make a sound.
import './ui.css';
import { Sound } from '../audio/sound';
import { SOUL_KEYS } from '../hero/loadout';
import type { Level } from '../world/level';
import { levelArt } from './art';
import { el, key } from './dom';
import './touch';

/** The two lights the place's card is painted in where its picture is missing, and the thread along its foot. */
const HUES: [string, string] = ['#c8752c', '#4b5d85'];

function picture(cls: string, src: string): HTMLElement {
  const img = new Image();
  img.alt = ''; img.decoding = 'async'; img.draggable = false;
  img.onerror = () => img.remove();
  img.src = src;
  return el('i', cls, img);
}

export const Title = {
  /** Show the screen over the page; resolves when the player goes in. */
  show(level: Level): Promise<void> {
    return new Promise((done) => {
      const card = el('button', 'place only', picture('pic', levelArt(level.id)), el('i', 'shade'), el('span', 'idx cap', 'The place'),
        el('span', 'txt', el('b', '', level.name), el('em', '', level.blurb)), el('i', 'thread'));
      card.style.setProperty('--a', HUES[0]); card.style.setProperty('--b', HUES[1]);
      card.tabIndex = -1;
      const enter = el('button', 'enter plate focus', el('b', '', 'Enter'), el('small', '', level.name), key('↵'));
      const legend = (label: string, ...keys: string[]): HTMLElement => el('span', 'cap', ...keys.map(key), el('b', '', label));
      const root = el('div', 'ui title', el('i', 'weave'), el('div', 'col',
        el('header', 'head',
          el('h1', '', 'Void', el('b', '', 'light')), el('span', 'sandbox cap', level.name),
          el('p', 'note', 'You are Mira, a knight of the watch, at the foot of the mountain. A sword, a roll, a guard, and three spells.')),
        el('section', 'pick levels', el('div', 'cards', card)),
        el('footer', 'foot', el('div', 'stitch'),
          el('div', 'legend',
            legend('Move', 'W', 'A', 'S', 'D'), legend('Camera', 'Mouse'), legend('Roll', 'Space'), legend('Jump', 'F'), legend('Light', 'LMB'),
            legend('Heavy', 'E'), legend('Guard', 'C'), legend('Lock on', 'Q'), legend('Spells', ...SOUL_KEYS.slice(0, level.spells?.length ?? 0).map((k) => k.label)), legend('Menu', 'Esc')),
          enter)));

      let gone = false;
      const go = (): void => {
        if (gone) return;
        gone = true;
        window.removeEventListener('keydown', onKey, true);
        Sound.play('ui_open', 1);
        root.classList.add('out');
        setTimeout(() => root.remove(), 450);
        done();
      };
      const onKey = (e: KeyboardEvent): void => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.code !== 'Enter' && e.code !== 'NumpadEnter' && e.code !== 'Space') return;
        if (!e.repeat) go();
        e.preventDefault();
      };
      card.addEventListener('dblclick', go);
      enter.tabIndex = -1;
      enter.addEventListener('click', go);
      enter.addEventListener('pointerenter', () => Sound.play('ui_hover', 0.6));
      root.addEventListener('contextmenu', (e) => e.preventDefault());
      window.addEventListener('keydown', onKey, true);
      document.body.append(root);
    });
  },
};
