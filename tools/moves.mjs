// Carry every captured clip in art/mocap onto a hero: node tools/moves.mjs <hero id> [more ids]
// Each clip is art/mocap/<name>/<name>.fbx (a Mixamo export, no skin, 30 fps); the result is public/assets/hero/<id>-moves.json.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

const BLENDER = process.env.BLENDER || '/Applications/Blender.app/Contents/MacOS/Blender';
/** the clips that are cycles: the gait (forward, backward and to either side), the guard held, and the two held in the air */
const LOOPS = new Set(['idle', 'walk', 'run', 'sprint', 'walkb', 'walkl', 'walkr', 'runb', 'runl', 'runr', 'guard', 'fall', 'fly']);
const FIRST = ['idle', 'walk', 'run'];
const names = readdirSync('art/mocap').filter((n) => existsSync(`art/mocap/${n}/${n}.fbx`)).sort((a, b) => (FIRST.indexOf(a) + 99) % 99 - (FIRST.indexOf(b) + 99) % 99 || a.localeCompare(b));
const ids = process.argv.slice(2);
if (!ids.length) { console.error('usage: node tools/moves.mjs <hero id> ...'); process.exit(1); }
for (const id of ids) {
  const out = execFileSync(BLENDER, ['-b', '--factory-startup', '--python', 'tools/blender/knight-moves.py', '--', `public/assets/hero/${id}.json`, `public/assets/hero/${id}-moves.json`,
    ...names.map((n) => `${n}=art/mocap/${n}/${n}.fbx${LOOPS.has(n) ? ':loop' : ''}`)], { encoding: 'utf8', maxBuffer: 1 << 26 });
  console.log(out.split('\n').filter((l) => l.startsWith('[moves]')).join('\n'));
}
