# Voidlight: The Vigil

A third-person action game that plays in the browser: a snow road up a mountain under a full moon, a great sword, three
spells, and what keeps the temple at the end of it.

## Run it yourself

```bash
npm install
npm run dev
```

Then open http://127.0.0.1:5210. The title screen has one way in; `?go` in the address goes straight in, and `?cine=0`
leaves out the opening and the boss's scenes.

| | Keyboard and mouse | Touch |
| --- | --- | --- |
| Move | W A S D | Stick under the left thumb |
| Camera | Mouse | Drag on the open screen |
| Light blow | Left mouse button | Hold the large button |
| Heavy blow | E, or Shift with the left mouse button | Button |
| Roll (hold to sprint) | Space | Button |
| Jump | F | Jump button |
| Guard | C | Button |
| Lock on | Q | Button |
| Spells | 1 2 3 (or R V X) | Tap a spell |
| Menu | Esc | Button in the top corner |
| Zoom | Mouse wheel | Pinch |

**The place.** The Vigil: a paved road up a snow mountain under a full moon, across two terraces and under a gate arch,
up a great stair to a temple; through its nave and a round gate, a domed hall sized for something very large. Snow falls
and blows off the ridges, fires burn in iron bowls, a glacier comes down across the upper terrace; across the valley
stands a far range, and things hang in the sky and drift. It is built in `src/world/vigil/` from Tripo H3.5 models.

**What keeps it.** The Wardens, five kinds of machine that stood in the snow (`src/foes/wardens.ts`), and in the hall at
the end of the road Ondine, Keeper of the Vigil (`src/boss/`): Evensong's Cantor remade for this place with Tripo
H3.5, in blued plate and brass under a white mask, with a greatsword of ice and wings of ice blades that open when she
is broken to half. Her fight is Evensong's, move for move.

**Falling.** The knight cannot lose. As in Evensong, the place goes dark, a stage lamp clunks on over her, a voice
nobody sees says one of two things, and a carton of fries comes down the beam: she gets up where she fell, whole, and
the fight goes on where it was (`src/cine/rescue.ts`).

**The knight.** Mira. She was modelled with Tripo H3.5 from four drawn views; her gauntlets were made on their own and
fitted to her wrists, so her fingers are jointed (`src/hero/hands.ts`), and the strips of her tabard that hang free are
swung as cloth (`src/hero/cloth.ts`).

**Spells.** Pyre Cleave, Chain Lightning and Aegis.

**The score.** Written as text scores (`tools/music/scores/`) and sounded on CC0 orchestral samples (VSCO 2 CE and
VCSL, Versilian Studios) by `node tools/music/build.mjs`, which needs the serenade renderer beside this folder (see
`tools/music/desk.mjs`). The mountain's sixteen bars are cut into layers that the game fades as the knight goes: an air
and a tune on the road, low strings under the roof, a pulse when a Warden has seen her, drums when it is on her. The
keeper has two loops of her own and a cue for each of her scenes (`src/audio/music.ts`). The effects and her three
spoken lines were made with ElevenLabs (`tools/sfx.mjs`, `tools/voice.mjs`); the rescue's lamp, its voice and its heal
are Evensong's own recordings.

## Build and host

```bash
npm run build
```

The game is a static site in `dist/`, and every address in it is relative, so it can be served from any folder.

**GitHub Pages.** `.github/workflows/pages.yml` builds each push to `main` and hands the result to Pages (Settings, Pages, Source: GitHub Actions). There is no branch for the built site.

**Vercel.** The Vite preset needs no settings (build command `npm run build`, output `dist`).

A link to the game unfolds into a card (`public/og.jpg`), and a card's picture has to be given as a full address. The Pages workflow and Vercel both tell the build the address by themselves. Anywhere else, or to use a custom domain, set `SITE_URL` for the build:

```bash
SITE_URL=https://example.com npm run build
```

## Layout

- `src/` the game. `src/world/vigil/` is the place; `src/foes/` the Wardens; `src/boss/` Ondine and her scenes; `src/cine/` the scene player and the rescue; `src/spells/` and `src/vfx/` the effects; `src/audio/` sound and music; `src/ui/touch.ts` the phone controls.
- `public/assets/` what the game loads: models, textures, sounds, music, icons.
- `tools/` the scripts that made those assets (`tools/assets.mjs` and `tools/fal.mjs`: concept image to 3D model; `tools/wardens.mjs` and `tools/blender/`: bodies, rigs and motion capture; `tools/sfx.mjs` and `tools/voice.mjs`: sound effects and spoken lines; `tools/music/`: the score, written as text and played on CC0 instrument samples).
- `src/dev/` development only: `?view=id,id` stands chosen models on a bare deck.
- `art/` the raw sources (concept art, unprocessed models, raw sound takes) and the log of what generating them cost. Too large for the repository, so it is not in it; the asset scripts make it as they run.

This game began as a level of Voidlight: The Fray, and was split off into a project of its own.
