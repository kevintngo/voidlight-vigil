// Sound effects: ElevenLabs Sound Effects v2 through fal, then trim / slice / layer / normalise into game one-shots.
//
//   node tools/sfx.mjs list                      what would be generated, with the estimated cost
//   node tools/sfx.mjs gen   [--only a,b] [--jobs 4] [--format mp3_44100_192]
//   node tools/sfx.mjs build [--only a,b]        art/sfx-raw/* -> public/assets/sfx/* + manifest.json
//
// `gen` skips every take whose raw file is already in art/sfx-raw/, so the batch can be re-run safely. All paid calls
// go through tools/fal.mjs (spend log + cap). Prompts are plain sound descriptions and nothing else.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO, download, run } from './fal.mjs';

const ENDPOINT = 'fal-ai/elevenlabs/sound-effects/v2';
const USD_PER_SECOND = 0.002; // fal's listed price for this endpoint (2026-11)
const RAW = join(REPO, 'art', 'sfx-raw');

// Every paid generation a final still draws on. `dur` is what is requested (0.5 to 22 s); the finals are trimmed
// shorter. (The takes no final uses were dropped from this list; their files stay in art/sfx-raw.)
// fal's content checker rejects gore wording (a blade into flesh, a corpse), so the hits are described the way foley
// records them: leather, celery, walnut shells.
// inf = prompt_influence (0..1, higher follows the text more literally).
const TAKES = [
  // sword
  { name: 'swing3', dur: 1.2, inf: 0.5, text: 'Big slow two-handed greatsword swing, long heavy whoosh with a deep low body of displaced air, dry close-up foley, no impact' },
  // hits
  { name: 'hit1_b', dur: 1.0, inf: 0.5, text: 'Sword strike impact on a dried-out undead monster, weighty thud, dry crunch of a husk cracking, sharp metallic edge, single hit, close-up game combat sound, no reverb' },
  { name: 'hit3', dur: 1.0, inf: 0.5, text: 'Heavy blade impact, a steel sword striking and cracking dry bones wrapped in leather, low punchy thump with a brittle crunch and a metal edge, single hit, dry' },
  // ember cleave
  { name: 'cleave', dur: 2.0, inf: 0.45, text: 'Explosive fire whoosh, a rolling arc of flame bursting outward, deep low boom that blooms and rolls away, crackling ember tail, cinematic' },
  { name: 'burn', dur: 2.0, inf: 0.5, text: 'A bundle of dry cloth and leather suddenly catching fire, fierce fire crackle and sizzle, burning close-up, no voice, no music' },
  // ember lance
  { name: 'lance', dur: 2.2, inf: 0.45, text: 'Sharp ignition crack, then a roaring supersonic jet engine blowtorch blast of fire that tears away and dies out, powerful, cinematic' },
  // void star
  { name: 'star_throw', dur: 1.0, inf: 0.45, text: 'Fast magical projectile thrown, short whoosh with a singing glassy tone, airy and bright' },
  { name: 'star_burst', dur: 3.0, inf: 0.45, text: 'Deep implosion suck, then a vast soft cosmic explosion, sub bass boom, shimmering glass dust sparkle tail fading out, cinematic magic' },
  // rime sigil
  { name: 'freeze', dur: 1.2, inf: 0.5, text: 'Flash freeze, tight fast ice crackle and a glassy creak as something freezes solid in an instant' },
  { name: 'shatter', dur: 1.5, inf: 0.5, text: 'Large frozen block bursting into ice shards, bright glass and ice shatter, chunks scattering on a stone floor' },
  // --- second pass: retries and layers, after looking at the first batch's envelopes and spectra ---
  // swing1 / swing3 were almost all sub-bass, with little audible air
  { name: 'swing1_b', dur: 1.0, inf: 0.5, text: 'Fast sharp sword swish, thin airy hiss of a steel blade slicing the air at speed, bright and quick, dry, no bass, no rumble, no impact' },
  { name: 'swing3_b', dur: 1.2, inf: 0.5, text: 'Slow heavy whoosh of a huge two-handed sword, broad airy rush of wind with a low whoomp underneath, dry close-up, no impact' },
  // low body for the brighter hits
  { name: 'thud_a', dur: 0.8, inf: 0.5, text: 'Deep dull body blow, heavy fist punching a sandbag, low muffled thud, single hit, dry, no reverb' },
  { name: 'thud_b', dur: 1.0, inf: 0.5, text: 'Huge deep impact, sledgehammer smashing into a heavy sandbag, low sub boom with a dull crunch, single hit, dry' },
  // lance was one flat wall of roar: no crack, no decay
  { name: 'lance_b', dur: 2.2, inf: 0.55, text: 'A sharp loud ignition crack, immediately followed by a roaring blowtorch jet of flame that surges, then tears away and fades to silence, cinematic' },
  // star_burst was only the sub boom: add the suck before it and the dust after it
  { name: 'star_suck', dur: 1.0, inf: 0.5, text: 'Reverse suction implosion, air sucked rapidly inward in a rising whoosh that stops abruptly, deep, magical' },
  { name: 'star_dust', dur: 2.5, inf: 0.5, text: 'Shimmering glass dust, delicate crystalline particles glittering and tinkling softly as they drift and fade away, airy, magical, no melody' },
  // brute_slam was a sub boom with hardly any rock in it
  { name: 'slam_debris', dur: 1.5, inf: 0.5, text: 'Giant fist smashing stone ground, loud crack and crunch of breaking rock, rubble and debris scattering and settling, heavy, close' },
  // ambience was 99 % below 80 Hz: a second loop for the audible detail
  { name: 'ambience_b', dur: 22, inf: 0.5, loop: true, text: 'Night ambience inside a huge abandoned ship hull, soft hollow wind moaning through gaps, occasional distant metal creaks and groans, sparse water drips echoing, quiet and eerie, no music, no voices, no low rumble' },
  // --- third pass ---
  // burn_b was again one whoosh and a faint tail: a crackle bed to sit under its ignition
  { name: 'burn_c', dur: 2.0, inf: 0.5, text: 'Close-up fire crackling fiercely, dry cloth and wood burning with constant sharp crackles, pops, sizzle and hiss, intense, dry, no whoosh, no voice, no music' },
  // lance_b was another flat roar: the crack as its own layer, the decay is shaped in the build
  { name: 'lance_crack', dur: 0.5, inf: 0.5, text: 'Single sharp loud crack of ignition, a gas burner lighting with a hard snap and bang, very short, dry' },
  // --- fourth pass: the town's foes are machines now. Blows land on plate, things come apart, the Aegis is a lattice ---
  { name: 'mech_hit2', dur: 0.8, inf: 0.5, text: 'Heavy blade slamming into a metal machine, dense metallic clank and crunch of bending sheet metal, short, single hit, dry close-up' },
  { name: 'mech_hit_heavy', dur: 1.2, inf: 0.5, text: 'Massive sword blow cleaving through a metal machine, huge metallic crunch, tearing steel and a deep heavy clang, single huge impact, cinematic' },
  { name: 'mech_break2', dur: 1.6, inf: 0.5, text: 'Robot collapsing into pieces, clanking metal limbs and armor plates falling and rattling on stone, a brief dying electric buzz' },
  { name: 'mech_explode', dur: 2.0, inf: 0.5, text: 'Machine exploding, sharp fiery blast with a deep boom, shrapnel and metal debris flying and raining down on stone, cinematic' },
  { name: 'blast', dur: 1.5, inf: 0.5, text: 'Short violent fire explosion burst, hard punchy boom with a crackling flame whoosh, close, cinematic' },
  { name: 'mangle_alert', dur: 1.6, inf: 0.5, text: 'Huge heavy machine powering up, deep hydraulic groan, grinding gears and a low rising turbine whine, menacing, short' },
  { name: 'hex_raise', dur: 2.0, inf: 0.5, text: 'Energy force field barrier switching on, a hard electric snap, then hexagonal panels locking into place with rapid clicks and a steady deep hum, science fiction, clean' },
  { name: 'hex_hit', dur: 1.2, inf: 0.5, text: 'Heavy impact on an energy force field, deep resonant electric thump with a crackling electrical discharge zap, science fiction shield hit, short' },
  { name: 'shock', dur: 0.8, inf: 0.5, text: 'Sharp electric shock, high-voltage arc zap with crackling discharge, short, dry' },
  // --- fifth pass: six new spells, the breaking ground, the creatures of the open country, its night air, the interface ---
  // layers shared by the big impacts: the earlier booms were nearly all under 150 Hz, so the crack and the sub are their own takes
  { name: 'crack_big', dur: 0.6, inf: 0.55, text: 'Single enormous sharp crack, a huge slab of rock splitting like a close rifle shot, instant hard bright transient, very short, dry, no rumble' },
  { name: 'sub_boom', dur: 2.5, inf: 0.5, text: 'Very deep sub bass boom, one huge low-frequency thump like distant heavy artillery felt in the chest, long low decay, no high frequencies' },
  // skybreak
  { name: 'sky_rise', dur: 1.5, inf: 0.5, text: 'Rocket whoosh shooting upward and away, fast airy roar of a jet rising in pitch and fading into the distance, bright, no explosion, no rumble' },
  { name: 'sky_fire_a', dur: 0.8, inf: 0.55, text: 'A searing lance of fire shot like a cannon, a sharp hard crack and a short tearing jet of flame, very short, violent, bright, dry' },
  { name: 'sky_fire_b', dur: 0.8, inf: 0.55, text: 'Instant sharp snap of a fire bolt fired, then a brief ripping blowtorch tear that dies at once, half a second, bright, dry close-up' },
  { name: 'sky_dive', dur: 1.2, inf: 0.5, text: 'Something falling fast like a meteor, a howl of rushing air and roaring flame that grows louder and rises in pitch, then cuts off abruptly, no impact' },
  { name: 'sky_impact_b', dur: 4.0, inf: 0.5, text: 'A huge object slamming into bedrock, a violent bright crack then a gigantic explosion that rolls away, broken stone and rubble falling and scattering for seconds after, cinematic' },
  { name: 'sky_debris', dur: 3.0, inf: 0.5, text: 'Rocks, rubble and gravel raining down and scattering across hard stone ground after a blast, many chunks landing and bouncing, settling dust, no explosion, no rumble, dry' },
  // faultline
  { name: 'fault_rip_a', dur: 2.0, inf: 0.5, text: 'The ground tearing open along a line, a running fracture of splitting stone racing away, continuous cracking and grinding rock with a deep low groan of the earth, cinematic' },
  { name: 'fault_rip_b', dur: 2.0, inf: 0.5, text: 'A fissure opening in an earthquake, stone slabs splitting apart in a fast travelling crack, heavy snapping and grinding rock, low groan underneath, close' },
  { name: 'fault_erupt_a', dur: 1.5, inf: 0.5, text: 'A vent of molten rock bursting up from the ground, a deep thump then a fierce roar of lava and fire jetting upward with heavy wet spatter, short, cinematic' },
  // singularity
  { name: 'sing_cast_b', dur: 1.0, inf: 0.5, text: 'A short warped whoosh that dives in pitch into sub bass with a wet metallic ripple, like space being wrung and thrown, dark, half a second' },
  { name: 'sing_hum_a', dur: 4.0, inf: 0.5, text: 'A black hole, huge slow sub bass throbbing pulse with a thin eerie high whistling tone above it and matter rushing inward in a steady sucking wind, evolving, ominous, no music' },
  { name: 'sing_hum_b', dur: 4.0, inf: 0.5, text: 'Deep slow pulsing gravitational drone, very low bass throb, air and dust drawn inward with a constant hollow rushing sound, a faint high glassy whine, sinister, no melody' },
  { name: 'sing_nova_a', dur: 3.5, inf: 0.5, text: 'A blinding sharp crack followed by a vast airy shock wave expanding outward, a huge open blast of air, then a glassy shimmering crystalline tail fading away, cinematic' },
  { name: 'sing_nova_b', dur: 3.5, inf: 0.5, text: 'Enormous energy release, an instant bright snap, a wide deep whoosh of a shock wave rolling outward, high sparkling glass shimmer ringing out and fading' },
  // tempest
  { name: 'temp_bolt_a', dur: 1.5, inf: 0.55, text: 'Lightning strike hitting the ground a few metres away, an instant violent crack and bang with a short ripping electric tail, extremely close, loud, dry, no rain' },
  { name: 'temp_bolt_c', dur: 1.5, inf: 0.55, text: 'Huge thunderclap directly overhead, a hard splitting crack then a heavy deep boom, short ripping tail, very close, no rain' },
  { name: 'temp_bolt_d', dur: 1.5, inf: 0.55, text: 'Lightning striking a metal pole at close range, a blinding sharp crack, a loud bang and a sizzling electric rip, short, dry, no rain' },
  { name: 'temp_roll_a', dur: 4.5, inf: 0.5, text: 'Thunder rolling away across open country, long deep rumbling that travels into the distance and fades, no rain, no close crack, wide' },
  { name: 'temp_roll_b', dur: 4.5, inf: 0.5, text: 'Distant thunder rumbling and rolling over wide empty plains, slow tumbling peals fading far away, no rain, no wind' },
  // riftblade
  { name: 'rift_slash_a', dur: 0.6, inf: 0.55, text: 'One impossibly fast sword cut, a thin bright whip of steel slicing the air with a faint metallic ring, very short, dry, no impact' },
  { name: 'rift_slash_b', dur: 0.6, inf: 0.55, text: 'Razor-thin katana slash at extreme speed, a sharp high whistle of the blade and a subtle shimmering ring, very short, dry' },
  { name: 'rift_sheathe', dur: 1.0, inf: 0.55, text: 'A sword blade turned and set to rest in its scabbard, a clean metallic click and a soft pure ring that fades, close-up, dry' },
  { name: 'rift_burst', dur: 2.0, inf: 0.5, text: 'Many sword cuts landing at the same instant, a layered crack of several sharp blade slashes together, then a ringing metallic shimmer that fades, cinematic' },
  // maelstrom
  { name: 'mael_roar_a', dur: 6.0, inf: 0.5, text: 'A tornado a few metres away, deep rushing roaring wind, grit and debris rattling and whipping around inside it, steady with swirling movement, powerful, no music' },
  { name: 'mael_roar_b', dur: 6.0, inf: 0.5, text: 'Inside a violent whirlwind, heavy low wind roar swirling around, sand, stones and scraps of metal clattering in the vortex, continuous' },
  { name: 'mael_burst', dur: 2.0, inf: 0.5, text: 'A cyclone bursting apart, a deep whoomp of air exploding outward, grit and gravel thrown wide and pattering down, short' },
  // the ground breaking, and what was thrown coming down
  { name: 'rock_fall_a', dur: 3.0, inf: 0.55, text: 'Rock chunks landing and scattering on hard stone ground, three separate handfuls of stones dropped one after another with pauses between, clattering and bouncing, dry close-up' },
  { name: 'rock_fall_b', dur: 3.0, inf: 0.55, text: 'Heavy rocks and rubble dropping onto a stone floor, three separate short tumbles of chunks clacking and rolling to rest with silence between, dry' },
  // creatures of the open country: machines grown over with shell. Described as insects, crustaceans, leather, servos
  { name: 'skit_clicks', dur: 1.5, inf: 0.55, text: 'Rapid chitinous clicking, hard insect legs and mandibles tapping fast like a crab scuttling on stone, dry close-up' },
  { name: 'card_alert', dur: 2.5, inf: 0.5, text: 'A deep resonant bellow of a huge beast inside a big metal drum, low booming hollow call with hydraulic strain and a groan of heavy machinery, menacing, not human' },
  { name: 'card_death', dur: 3.5, inf: 0.5, text: 'A truck-sized armoured creature going down, long deep falling bellow resonating inside metal, hydraulics failing with a long hiss, heavy collapse and crash of armour plates settling' },
  { name: 'organ_burst_b', dur: 0.8, inf: 0.55, text: 'Wet squelchy pop, an overripe fruit bursting with a splash of pulp and juice, very short, close-up foley' },
  // the open country at night, as separate beds to balance: the first town loops came back as almost pure rumble
  { name: 'fray_chimes', dur: 22, inf: 0.5, loop: true, text: 'Faint glassy chimes far away, sparse delicate crystal tinkling in a light breeze with long pauses, very quiet, distant, no melody, no music, no voices' },
  // --- sixth pass: retries and layers, after looking at the fifth batch ---
  // asking for "very quiet" or "barely audible" got near-silence back (peaks at -34 to -55 dBFS, the wind and the tone
  // nothing but a 22 Hz floor): ask for the sound itself and set its level in the build
  { name: 'fray_tone_b', dur: 22, inf: 0.5, loop: true, text: 'A soft low sustained drone, one smooth deep steady note like a far-off foghorn held without end, calm, warm, no rhythm, no melody, no voices' },
  // end as a rising squeal
  { name: 'stalk_rattle', dur: 2.0, inf: 0.5, text: 'Hollow wooden rattle trill, a dry bamboo tube rattling fast then slowing down, low-pitched and resonant like the throat of a giant insect, close-up, dry' },
  { name: 'card_death_b', dur: 3.5, inf: 0.5, text: 'Very deep long bellow of a huge beast inside a metal tank falling steadily in pitch and fading, low-pitched and resonant, then heavy armour plates crashing down and a long hiss of hydraulics, not human' },
  // the singularity's hum was sub-bass only and its cast had no flick; the tempest's call had the rumble and no wind;
  // the lava hissed without a single pop; the meteor wants more breaking stone on top of its boom
  { name: 'sing_rush', dur: 4.0, inf: 0.5, text: 'Air and dust rushing steadily inward as if sucked down a huge drain, hollow whooshing wind with a thin eerie high whistling tone over it, evolving, no bass, no rumble' },
  { name: 'temp_wind', dur: 2.5, inf: 0.5, text: 'A gust of wind rising quickly from calm to a strong howl, airy rushing gust building, no rain, no thunder, no rumble' },
  { name: 'sky_shatter', dur: 2.0, inf: 0.5, text: 'A huge boulder shattering into pieces, loud bright crack and splintering stone, chunks breaking apart and clattering down, no bass rumble, dry' },
  // --- seventh pass: after the set was listened to (by a model that hears audio; see docs/sound-review.md). The verdict
  // on most of what came before: thin, shrill between 2 and 6 kHz, toy-sized. These ask for the body of the sound first
  // (thud, clunk, growl) and name no squeal, chirp, whistle or shimmer at all; two takes of what sounds most often. ---
  { name: 'swing_n1', dur: 0.8, inf: 0.45, text: 'A huge heavy greatsword swung hard through the air, one deep thick whoosh with a low rush of displaced air and a dark steel hum, powerful, cinematic game sound effect, close' },
  { name: 'swing_n2', dur: 0.8, inf: 0.45, text: 'One fast heavy two-handed sword swing, a deep full-bodied whoosh, low and thick like a baseball bat cutting the air with a faint steel edge, cinematic game sound effect' },
  { name: 'mhit_n2', dur: 0.8, inf: 0.5, text: 'Heavy sledgehammer blow on a thick iron machine casing, a deep punchy clunk with weight and a short dull crunch of bent metal, damped, powerful, cinematic game sound effect' },
  { name: 'mhit_n3', dur: 0.8, inf: 0.5, text: 'A heavy steel blade chopping deep into an iron machine, low dense impact, crunch of metal giving way, short and damped with a hard punchy front, cinematic game sound effect' },
  { name: 'shell_n1', dur: 0.8, inf: 0.5, text: 'A heavy axe chopping into a huge thick crab shell, a deep punchy thud with a hard crunchy crack of shell splitting, weighty, short, close, cinematic game sound effect' },
  { name: 'shell_n2', dur: 0.8, inf: 0.5, text: 'A heavy blade smashing through thick lobster shell and a watermelon, a deep low thump with a dense crunch and a short wet squelch, punchy, close, cinematic game sound effect' },
  { name: 'shell_n3', dur: 1.0, inf: 0.5, text: 'An enormous hammer blow crushing a giant crab shell, a very deep heavy boom-thud with a loud splintering crunch and a wet crack, powerful finishing blow, cinematic game sound effect' },
  { name: 'chitin_n1', dur: 0.8, inf: 0.5, text: 'A thick slab of crab shell armour cracking off and breaking, a deep woody crunch and a heavy snap like a thick branch breaking, low and weighty, close, game sound effect' },
  { name: 'chitin_n2', dur: 0.8, inf: 0.5, text: 'Thick bone and shell plate splitting under a heavy blow, a low dense crack and crunch with a dull thump, weighty, short, close, game sound effect' },
  { name: 'dash_n', dur: 0.8, inf: 0.45, text: 'A short dark teleport, a low whoomp of air rushing into a vacuum with a deep soft thump and a brief dark airy tail, heavy and smooth, cinematic game sound effect' },
  { name: 'armor_n', dur: 0.7, inf: 0.5, text: 'A blunt heavy blow landing on a knight in steel plate armour, a dull low metallic thunk with a deep body thud, short, damped, close, cinematic game sound effect' },
  { name: 'step_n', dur: 5, inf: 0.5, text: 'Heavy leather boots walking slowly on a solid stone floor, five separate footsteps, each a soft dull low thud with a little weight, muffled, warm, close, dry foley' },
  { name: 'shock_n2', dur: 0.7, inf: 0.5, text: 'A big electrical short circuit, one punchy crack with low growling buzz and a deep thud, thick and dark, short, game sound effect' },
  { name: 'mangle_attack_n', dur: 1.4, inf: 0.5, text: 'A giant hydraulic press winding up, deep groaning metal under strain, a low rumbling motor and a heavy pressure release, huge, low-pitched, industrial, game sound effect' },
  { name: 'giant_step_n1', dur: 0.8, inf: 0.5, text: 'One footstep of something enormous on stone ground, a deep heavy low thud with the dull crunch of grit under great weight, like a tree trunk dropped on earth, game sound effect' },
  { name: 'giant_step_n2', dur: 0.8, inf: 0.5, text: 'A single massive heavy stomp on rock, a deep dull boom-thud with a short low rumble and crunching gravel, huge weight, game sound effect' },
  { name: 'stalk_alert_n', dur: 1.5, inf: 0.5, text: 'A large predatory creature growling low, a deep guttural rattling growl with slow hollow throat clicks like a crocodile, menacing, dark, low-pitched, close, creature sound effect' },
  { name: 'stalk_attack_n', dur: 1.0, inf: 0.5, text: 'A large predatory creature striking, a sudden deep snarling bark with a hard heavy jaw snap, guttural and low like a big cat and a crocodile, aggressive, short, creature sound effect' },
  { name: 'stalk_death_n', dur: 1.8, inf: 0.5, text: 'A large creature dying, a deep guttural groan falling and fading into a low rattling breath, then a heavy body thud on the ground, dark, low-pitched, creature sound effect' },
  { name: 'med_death_n', dur: 1.6, inf: 0.5, text: 'An electrical machine dying, a deep buzzing hum that sputters, drops in pitch and cuts out, then a heavy wet rubbery flop on the ground, low-pitched, dark, game sound effect' },
  { name: 'card_attack_n', dur: 2.0, inf: 0.5, text: 'A gigantic armoured beast roaring as it charges, a huge deep guttural bass roar like a bull elephant and a bear together, chest-shaking, heavy and full, monster sound effect' },
  { name: 'ui_close_n', dur: 0.5, inf: 0.5, text: 'A heavy iron latch closing, one dull low metallic clunk with a short deep thud, damped, dark, close, game interface sound' },
  { name: 'ui_swap_n', dur: 0.6, inf: 0.5, text: 'A heavy stone piece dropped into an iron socket and locking, a solid low clunk with a short deep resonant hum, dark, close, game interface sound' },
  { name: 'ui_pick_n', dur: 0.5, inf: 0.5, text: 'A heavy brass switch pressed, one solid low click with a short dull knock, warm, damped, close, game interface sound' },
  { name: 'fray_air_n2', dur: 22, inf: 0.4, loop: true, text: 'A dark eerie atmosphere, a slow deep distant drone like wind singing through huge hollow rock, with faint far away low moans, calm, smooth, ominous, continuous ambience' },
  // each (`_p`, `_q`), the better one kept by ear. ---
  { name: 'dash_p', dur: 0.7, inf: 0.5, text: 'A fast teleport dash, a sharp snap of air sucked away then a punchy rushing whoosh with a short crackle of energy, tight, crisp, cinematic game sound effect' },
  { name: 'hurt_q', dur: 0.8, inf: 0.5, text: 'A heavy wooden club striking a suit of steel plate armour, one loud punchy thud with a thick crunch and rattle of steel plates, single hit, close, cinematic game sound effect' },
  { name: 'mech_attack_p', dur: 0.7, inf: 0.5, text: 'A robot arm striking fast, a sharp metal piston snap with a punchy servo thrust and a quick metallic whip whoosh, aggressive, close, game sound effect' },
  { name: 'mangle_attack_p', dur: 1.4, inf: 0.5, text: 'A huge industrial machine winding up to strike, strained steel groaning, hydraulic pressure building, heavy ratcheting gears climbing in pitch and tension, purely mechanical, cinematic game sound effect' },
  { name: 'collapse_p', dur: 0.8, inf: 0.5, text: 'A powerful implosion, air and debris violently sucked inward in a fast rising rush that snaps shut with a heavy thump, cinematic game sound effect' },
  { name: 'tempest_call_q', dur: 2.0, inf: 0.5, text: 'A thunderstorm gathering fast overhead, rising howling wind and crackling high-voltage electric arcs building quickly to a crescendo, menacing, cinematic game sound effect' },
  { name: 'sky_launch_p', dur: 1.5, inf: 0.5, text: 'A rocket launching straight up off the ground, an explosive ignition kick then a roaring fiery jet rushing upward and away, powerful, cinematic game sound effect' },
  { name: 'sky_fire_p', dur: 0.8, inf: 0.5, text: 'A fireball shot fast, a full-bodied roaring flame whoosh ending in a punchy fiery burst, thick and warm, short, cinematic game sound effect' },
  { name: 'sky_fire_q', dur: 0.8, inf: 0.5, text: 'A fireball shot fast, a full-bodied roaring flame whoosh ending in a punchy fiery burst, thick and warm, short, cinematic game sound effect' },
  { name: 'sky_dive_p', dur: 1.2, inf: 0.5, text: 'A burning meteor plunging toward the ground, loud roaring flame and tearing air rushing downward, getting louder and closer, no impact, cinematic game sound effect' },
  { name: 'sky_dive_q', dur: 1.2, inf: 0.5, text: 'A burning meteor plunging toward the ground, loud roaring flame and tearing air rushing downward, getting louder and closer, no impact, cinematic game sound effect' },
  { name: 'fault_slam_p', dur: 1.0, inf: 0.5, text: 'A giant sword smashed down into bedrock, a brutal heavy impact with a resonant steel clang and loud cracking, splitting stone, punchy, cinematic game sound effect' },
  { name: 'fault_slam_q', dur: 1.0, inf: 0.5, text: 'A giant sword smashed down into bedrock, a brutal heavy impact with a resonant steel clang and loud cracking, splitting stone, punchy, cinematic game sound effect' },
  { name: 'slam_p', dur: 1.2, inf: 0.5, text: 'A giant creature slamming the ground with both fists, a massive earth-shaking impact with a heavy shockwave thump and crushed stone, huge, cinematic game sound effect' },
  { name: 'slam_q', dur: 1.2, inf: 0.5, text: 'A giant creature slamming the ground with both fists, a massive earth-shaking impact with a heavy shockwave thump and crushed stone, huge, cinematic game sound effect' },
  { name: 'star_throw_q', dur: 0.7, inf: 0.5, text: 'An energy orb hurled forward, a punchy thump and a quick whip whoosh with a distorted metallic shimmer flying away, science fiction, cinematic game sound effect' },
  { name: 'sigil_p', dur: 2.5, inf: 0.5, text: 'A greatsword driven hard into stone ground with a heavy metallic slam, then ice racing outward with loud glacial cracking and a roar of freezing wind, cinematic game sound effect' },
  { name: 'sigil_q', dur: 2.5, inf: 0.5, text: 'A greatsword driven hard into stone ground with a heavy metallic slam, then ice racing outward with loud glacial cracking and a roar of freezing wind, cinematic game sound effect' },
  { name: 'shatter_p', dur: 1.3, inf: 0.5, text: 'A huge block of ice exploding apart, a punchy heavy burst with a thick glacial snap, big chunks of ice tumbling and scattering on stone, cinematic game sound effect' },
  { name: 'shatter_q', dur: 1.3, inf: 0.5, text: 'A huge block of ice exploding apart, a punchy heavy burst with a thick glacial snap, big chunks of ice tumbling and scattering on stone, cinematic game sound effect' },
  { name: 'shock_q', dur: 0.6, inf: 0.5, text: 'A high-voltage electric arc striking a metal machine, a tight punchy thunder snap with a short thick electric crackle, full-bodied, cinematic game sound effect' },
  { name: 'mael_spin_q', dur: 1.2, inf: 0.5, text: 'A huge greatsword spun overhead faster and faster, three heavy whooshing blade passes accelerating, each with a sharp metallic slicing edge, cinematic game sound effect' },
  // the beds asked for as 'calm', 'quiet' or 'night' came back as silence over a rumble, so these name only the things
  // that make the sound (water on a dock, a ship's timbers, grass in a breeze) and are turned down in the recipe
  { name: 'hurt2_q', dur: 0.8, inf: 0.5, text: 'A sledgehammer hitting a steel oil drum packed with sand, one loud punchy clang with a heavy thump and a short rattle, single hit, close, cinematic game sound effect' },
  { name: 'stalk_strike_q', dur: 0.8, inf: 0.5, text: 'A giant insect striking with a long sharp leg, a whip-fast whoosh ending in a hard chitin stab and a brief dry hiss, aggressive, close, cinematic game sound effect' },
  { name: 'med_zap_p', dur: 1.0, inf: 0.5, text: 'An electromagnetic coil charging with a throbbing hum for half a second and then discharging in one heavy thunderous electric arc, full-bodied, cinematic game sound effect' },
  { name: 'med_zap_q', dur: 1.0, inf: 0.5, text: 'An electromagnetic coil charging with a throbbing hum for half a second and then discharging in one heavy thunderous electric arc, full-bodied, cinematic game sound effect' },
  { name: 'mech_explode2_p', dur: 2.0, inf: 0.5, text: 'Machine exploding, sharp fiery blast with a deep boom, shrapnel and metal debris flying and raining down on stone, cinematic' },
  // --- the Vigil: lightning that lands like weather, the knight's arrival down a column of light, the Instrument's ice,
  // a body in plate thrown down and getting up, the great fires, and the air on the mountain ---
  { name: 'chain_crack_a', dur: 1.6, inf: 0.5, text: 'A lightning bolt striking a few metres away, an instant violent tearing crack and a huge thunderclap with a deep punch, a short rolling tail, powerful, dry, cinematic game sound effect' },
  { name: 'chain_crack_b', dur: 1.6, inf: 0.5, text: 'Close lightning strike, a hard bright snap of high voltage and an immediate heavy thunder boom that shakes the chest, short rumbling decay, powerful, cinematic' },
  { name: 'chain_charge', dur: 1.0, inf: 0.5, text: 'High voltage electricity gathering, a fast rising buzz and crackle of sparks building in intensity and pitch, tense, no impact, game sound effect' },
  { name: 'chain_sizzle', dur: 1.5, inf: 0.5, text: 'Electric current crawling over metal after a lightning strike, crackling sparks and sizzle dying away, dry, close' },
  { name: 'warp_beam', dur: 4, inf: 0.45, text: 'A column of energy slamming down from the sky, a deep whoomp of displaced air then a sustained bright roaring beam with a steady hum, science fiction teleporter beam, cinematic' },
  { name: 'warp_make', dur: 5, inf: 0.45, text: 'Science fiction teleporter materialising a body from particles of light, shimmering granular sparkle and a smooth tone climbing steadily higher, building to a peak, no music' },
  { name: 'warp_lock', dur: 2, inf: 0.5, text: 'A teleport completing, a bright hard metallic snap with a deep resonant thump and a short clean ringing tail, science fiction, cinematic' },
  { name: 'warp_out', dur: 2.5, inf: 0.5, text: 'An energy beam shutting off, a power-down whoosh drawn upward and thinning away into silence, airy, science fiction' },
  { name: 'ice_swing_a', dur: 1.2, inf: 0.5, text: 'A giant heavy blade swung slowly through cold air, a huge deep whoosh with a glassy icy hiss, no impact, dry' },
  { name: 'ice_hit_a', dur: 1.6, inf: 0.5, text: 'A huge spike of ice driven hard into a stone floor, a heavy crunching impact, ice cracking and stone splitting, shards scattering, deep thud, dry, close' },
  { name: 'ice_hit_b', dur: 1.6, inf: 0.5, text: 'A giant blade of ice smashing down on flagstones, one massive cracking blow, splintering ice and broken stone skittering away, heavy and deep, dry, cinematic game sound effect' },
  { name: 'ice_grow', dur: 2.5, inf: 0.5, text: 'Frost spreading fast across a stone floor, crisp sharp crackling of ice growing and creaking, close, no music' },
  { name: 'ice_break', dur: 2.5, inf: 0.5, text: 'A huge icicle snapping off with a loud crack, then heavy chunks of ice falling and skittering across a stone floor' },
  { name: 'body_hit_a', dur: 0.8, inf: 0.6, text: 'A heavy mace hitting a person hard in the chest through thick padded armour, one deep dull body thump with the air knocked out of them, no metal ring, no clink, dry, close, cinematic game sound effect' },
  { name: 'body_hit_b', dur: 0.8, inf: 0.6, text: 'A baseball bat slamming into a heavy leather punching bag, one deep weighty smack with a low thud, no metal, single hit, dry, close' },
  { name: 'body_hit_c', dur: 0.8, inf: 0.6, text: 'A huge fist punching a side of beef wrapped in thick leather, one fat low meaty thud, very heavy, no metal, single hit, dry, close foley' },
  { name: 'plate_dull', dur: 0.8, inf: 0.6, text: 'A sledgehammer striking a thick iron breastplate strapped over heavy padding, one dull low damped clunk like an anvil wrapped in blankets, no ringing, no high overtone, single hit, dry, close' },
  { name: 'grunt_helm', dur: 0.7, inf: 0.6, text: 'A woman soldier grunting sharply in pain as she is struck, one short breathy grunt, muffled inside a closed steel helmet, close, dry, no words' },
  { name: 'plate_fall', dur: 1.5, inf: 0.5, text: 'A knight in full plate armor thrown down onto a stone floor, a heavy body thud with armor plates crashing and clattering, dry, close foley' },
  { name: 'plate_rise', dur: 1.8, inf: 0.5, text: 'A knight in plate armor getting up off the ground, metal plates shifting, creaking and clinking, a boot scraping on stone, dry foley, no voice' },
  { name: 'fire_flare', dur: 3, inf: 0.5, text: 'A great bonfire flaring up suddenly, a deep whoosh of flame bursting upward and roaring, then settling to crackling, cinematic' },
  { name: 'vigil_wind', dur: 22, inf: 0.5, loop: true, text: 'Cold wind high on a mountain at night, steady soft wind blowing over snow with slow gentle gusts, airy and open, no whistling, no rumble, no music, seamless loop' },
  // the beam came back as a whoomp of air and no beam, the making as hiss with no tone in it, the wind as rumble
  { name: 'warp_hum', dur: 8, inf: 0.5, loop: true, text: 'A steady sustained energy beam, a constant bright electrical hum with a smooth rushing tone over it, unchanging, no pulsing, science fiction, seamless loop' },
  { name: 'warp_riser', dur: 4, inf: 0.5, text: 'A single smooth glassy synthesizer tone rising slowly and steadily in pitch from low to high, clean, science fiction riser, no impact at the end' },
  { name: 'vigil_gusts', dur: 22, inf: 0.5, loop: true, text: 'Soft airy wind blowing fine dry snow across a mountain ridge, gentle whooshing gusts slowly rising and falling, no low rumble, no whistling, no music, seamless loop' },
];

const estOf = (t) => +(t.dur * USD_PER_SECOND).toFixed(4);
const extOf = (format) => (format.startsWith('mp3') ? 'mp3' : format.startsWith('opus') ? 'opus' : 'pcm');
const rawFile = (name) => ['mp3', 'pcm', 'opus', 'wav'].map((e) => join(RAW, `${name}.${e}`)).find(existsSync);

async function genOne(t, format) {
  if (rawFile(t.name)) { console.log(`exists ${t.name} (skipped)`); return 'skipped'; }
  const input = { text: t.text, duration_seconds: t.dur, prompt_influence: t.inf ?? 0.3, output_format: format };
  if (t.loop) input.loop = true;
  const est = estOf(t);
  const { result, request_id, seconds } = await run(ENDPOINT, input, { est, meta: { kind: 'sfx', out: t.name }, pending: join(RAW, `${t.name}.pending.json`), timeoutMin: 10 });
  const url = result?.audio?.url;
  if (!url) throw new Error(`${t.name}: no audio url in ${JSON.stringify(result).slice(0, 300)}`);
  const file = join(RAW, `${t.name}.${extOf(format)}`);
  await download(url, file);
  await writeFile(join(RAW, `${t.name}.json`), JSON.stringify({ endpoint: ENDPOINT, request_id, seconds, est_usd: est, input, audio: result.audio }, null, 2));
  console.log(`saved ${t.name}.${extOf(format)}`);
  return 'made';
}

async function cmdGen({ only, jobs, format }) {
  await mkdir(RAW, { recursive: true });
  const todo = TAKES.filter((t) => !only || only.includes(t.name));
  const unknown = (only || []).filter((n) => !TAKES.some((t) => t.name === n));
  if (unknown.length) throw new Error(`unknown take: ${unknown.join(', ')}`);
  let next = 0, spent = 0;
  const failed = [];
  const worker = async () => {
    for (;;) {
      const t = todo[next++];
      if (!t) return;
      try { if ((await genOne(t, format)) === 'made') spent += estOf(t); } catch (e) { failed.push(t.name); console.error(`FAILED ${t.name}: ${String(e?.message || e).slice(0, 400)}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, worker));
  console.log(`gen done: estimated $${spent.toFixed(4)} this run${failed.length ? `, failed: ${failed.join(', ')}` : ''}`);
  if (failed.length) process.exitCode = 1;
}

function cmdList() {
  let total = 0, have = 0;
  for (const t of TAKES) {
    const done = !!rawFile(t.name);
    total += estOf(t); if (done) have += estOf(t);
    console.log(`${done ? 'x' : ' '} ${t.name.padEnd(14)} ${String(t.dur).padStart(4)} s  $${estOf(t).toFixed(4)}  ${t.text.slice(0, 90)}`);
  }
  console.log(`${TAKES.length} takes, estimated $${total.toFixed(3)} in all, $${have.toFixed(3)} already on disk`);
}

// ---------------------------------------------------------------------------------------------------------------------
// build: raw takes -> finals. Decode with afconvert, edit here in plain JS, encode AAC with afconvert.
//
// A final is a mix of layers. Layer fields:
//   from   raw take            start/end  seconds cut out of the raw            at     where it lands in the final (s)
//   gain   dB; every layer is first normalised to its own peak, so this is its peak level relative to the others
//   fadeIn/fadeOut (s)         env [[t, dB], ...] level curve over the layer    speed  varispeed (0.9 = slower and lower)
//   reverse                    hp / lp  Hz or [Hz, order], order 2 or 4         clip   soft-clip ceiling in dB under the layer peak
//   rms    dBFS; loop layers are levelled by RMS instead of peak                bend   [from, to] varispeed that glides over the
//   pan    -1..1 balance of the layer in a stereo final                                layer (a pitch that rises or falls away)
//   ride   [seconds, ratio] a hand on the fader: the level averaged over that long is pulled toward its mean
//   width  0..1 how much of the layer's stereo difference is kept (several takes came back wider than they are loud)
//   eq     [['pk', Hz, dB, q], ['lo', Hz, dB], ['hi', Hz, dB]] bells and shelves (also a final field, over the whole mix)
// Final fields: ch (1 mono, 2 stereo), peak (dBFS target), len (s, cut after onset trim), fadeIn/fadeOut, hp (as above;
// the raws carry a lot of energy under 30 Hz that only eats headroom), trim: false keeps the mix start as authored
// (otherwise the start is cut to `lead` seconds, default 4 ms, before the first sample over -30 dBFS),
// loop: { xfade } makes a seamless loop (levelled by `rms`, dBFS, instead of a peak), mid (dB under the peak) is how far
// down the loudest 0.4 s of the band from 300 Hz to 5 kHz may stand: the lows are shelved down until it does, impact (s) is copied to the manifest for the sounds whose main hit comes
// after a lead-in, clip soft-clips the whole mix (dB under its peak: density for the biggest blows), fmt: 'wav' writes
// 16-bit WAV instead of AAC, bitrate overrides the AAC bit rate.
//
// The first six passes were edited from envelopes and spectrograms alone. The seventh was listened to (see
// docs/sound-review.md): what it found shrill is cut between 2 and 6 kHz, what it found thin has a thud under it.

const OUT = join(REPO, 'public', 'assets', 'sfx');
const BITRATE = 160000;

/** a blow landing: whatever it is made of, its midrange stands no more than 24 dB under its peak */
const hit = { ch: 1, peak: -1, hp: 30, mid: -24 };
const voice = { ch: 1, peak: -3, hp: 70 };
// a boot on stone: the footfall out of the walking take, with the weight of a man in plate put under it
const step = (t, speed) => ({ ch: 1, peak: -5, hp: 45, mid: -27, len: 0.3, fadeOut: 0.1, eq: [['pk', 1600, 3, 0.8], ['hi', 3500, -3]], layers: [
  { from: 'step_n', start: t - 0.05, end: t + 0.3, speed },
  { from: 'thud_a', start: 0, end: 0.25, speed, lp: 250, at: 0.045, gain: -8 }] });
const PLATE = [['pk', 3300, -8, 0.7], ['hi', 7000, -4]];
const SHELL = [['lo', 220, 5], ['pk', 4200, -7, 0.9], ['hi', 7000, -5]];
const BOLT = [['pk', 4200, -9, 0.6], ['hi', 7500, -5]];
const RIFT = [['lo', 300, 4], ['pk', 5200, -9, 0.9], ['hi', 8000, -6]];
/** what was found shrill: down between 2 and 6 kHz, and a little off the top */
const TAME = [['pk', 3800, -5, 1.1], ['hi', 7500, -3]];
/** the throb of the singularity: a level curve that dips by `d` dB every 0.7 s */
const PULSE = (d) => Array.from({ length: 13 }, (_, i) => [i * 0.35, i % 2 ? 0 : d]);

const FINALS = {
  // burn: burn_b with its ignition whoosh pulled down 9 dB so the fire after it carries, plus the crackle take
  // void step: the whoosh, with dash_b's glassy wash as the tail
  // ember lance: both takes were a flat clipped wall of roar. Crack first, the roar swells in behind it, then the level
  // curve makes it tear away; a low-passed copy of the other take dies last so the top goes before the body.
  lance: { ch: 2, peak: -1, hp: 30, len: 1.85, fadeOut: 0.25, layers: [
    { from: 'lance_crack', start: 0.078, end: 0.21 },
    { from: 'lance', start: 0.05, end: 1.95, at: 0.012, gain: -1, env: [[0, -26], [0.035, -10], [0.075, 0], [0.6, 0], [1.0, -5], [1.35, -16], [1.6, -32], [1.8, -60]] },
    { from: 'lance_b', start: 0.3, end: 2.15, at: 0.012, gain: -5, lp: 500, env: [[0, -26], [0.05, -6], [0.09, 0], [0.8, 0], [1.3, -8], [1.6, -18], [1.85, -40]] }] },
  // void_death: its own body reversed as the suck (0.28 s), the take, a sub whump under it, dust hissing away
  // rime sigil: the slam, then the dense half of sigil_ice straight away (the take left a 0.5 s hole), then the sparse cracks
  // aegis: a barrier of cells powering up; struck, the cells ring and the current cracks across them
  aegis_hit: { ch: 1, peak: -1, hp: 40, len: 0.8, fadeOut: 0.25, layers: [{ from: 'hex_hit', start: 0, end: 0.85 }, { from: 'shock', start: 0, end: 0.5, at: 0.03, gain: -7, fadeOut: 0.1 }] },
  // the held breath at the top: the shimmer swelling, wings of flame opening under it, a little crackle
  // the lance out of the sky: sky_fire_a is a clipped wall with the crack buried in it, so the crack is laid on top;
  // sky_fire_b is all above 1 kHz (285 ms of silence first), so it rides on the low half of the other take
  // the dive: the take was a flat roar, so it is bent upward and swelled; the falling whistle of the other take is
  // played backwards under it so that it climbs. It ends on the cut, where the impact takes over.
  // the meteor. sky_impact_a was a 43 Hz hum and nothing else, so the body is sky_impact_b (with its 22 Hz floor taken
  // out) under a crack, a sub and a fire burst, with breaking stone on top, a roll of thunder for a rumble that is
  // not all sub, and three falls of debris through the tail. The level curve takes the body down after the first
  // third of a second, so the mixer's limiter lets go and the debris is heard.
  skybreak_impact: { ch: 2, peak: -1, hp: 28, clip: -5, len: 3.0, fadeOut: 0.9, layers: [
    { from: 'crack_big', start: 0, end: 0.35, gain: -1 },
    { from: 'lance_crack', start: 0.078, end: 0.21, gain: -8 },
    { from: 'sky_impact_b', start: 0, end: 3.7, hp: [35, 4], env: [[0, 0], [0.35, 0], [0.7, -4], [1.5, -7], [3, -10]] },
    { from: 'sub_boom', start: 0, end: 2.4, gain: -3 },
    { from: 'blast', start: 0.05, end: 1.3, gain: -5 },
    { from: 'sky_shatter', start: 0, end: 1.9, at: 0.03, hp: 250, gain: -2, pan: -0.25 },
    { from: 'slam_debris', start: 0, end: 1.4, at: 0.05, hp: 200, gain: -5, pan: 0.3 },
    { from: 'temp_roll_a', start: 0.3, end: 3.4, at: 0.25, gain: -10, fadeIn: 0.25 },
    { from: 'sky_debris', start: 0.05, end: 3.0, at: 0.55, hp: 180, lp: 4500, gain: -6, fadeIn: 0.04 },
    { from: 'rock_fall_a', start: 0.3, end: 1.6, at: 1.5, lp: 3000, gain: -12, pan: 0.45 },
    { from: 'rock_fall_b', start: 0.3, end: 1.2, at: 2.05, lp: 3000, gain: -13, pan: -0.45 }] },
  // the vents: thump, roar, then wet spatter (mud pops and a burst fruit slowed down)
  // the take is an even hiss (after 0.3 s of rumble) with not one pop in it: the mud take bubbles under it and the
  // fire crackle, slowed, is the popping
  // singularity. The cast: cast_b is the warped whoosh, cast_a a 43 Hz tone under it; the drop in pitch that a small
  // speaker can hear is a wobbling tone bent down two octaves, and the flick is its own take
  // the hole itself. Both hum takes are steady sub-bass (43 and 86 Hz): a level curve makes them throb every 0.7 s,
  // a drone an octave up throbs with them for small speakers, the inward rush is a whoosh played backwards twice (left, then right), and the thin tone
  // is the skybreak shimmer at half speed.
  // sucked to a point: the swell of the take up to where it cuts (0.89 s), the older suck and a sub played backwards
  // under it, and a 6 ms fade so the cut does not click
  // the release. nova_a is a crack, then 0.35 s of nothing, then the airy blast swelling in: the crack stays at 0 and
  // the blast is pulled up under it and taken down after a third of a second (it held its level for a full second,
  // which would sit on the limiter); nova_b is the glass, with the older dust take after it, both held up so the
  // shimmer lasts the length.
  // tempest. The call: the take is rumble under 150 Hz that does not build, so it is swelled, with a gust of wind and
  // the start of a roll of thunder over it
  // the strikes. bolt_a is the whole thing in one take; bolt_b has 130 ms of sizzle before its bang, cut off; the
  // heavy one is the first with the bright crack of bolt_d over it and the boom of bolt_c (which had no crack) and
  // a sub under it.
  // the arc between two bodies: the zap as it came, and a second made of the snap of the older shock take over the
  // buzzing take (which came back 16 dB down)
  // thunder going away: two rolls a quarter second apart, neither with anything above 1.2 kHz
  tempest_roll: { ch: 2, peak: -2, hp: 40, mid: -21, len: 3.0, fadeOut: 1.3, layers: [
    { from: 'temp_roll_a', start: 0.3, end: 3.6, clip: -10 },
    { from: 'temp_roll_b', start: 0.4, end: 3.4, clip: -10, gain: -4, pan: 0.3 }] },
  swing3: { ch: 1, peak: -3, hp: 40, len: 0.7, fadeOut: 0.2, eq: [['hi', 6500, -3]], layers: [
    { from: 'swing3_b', start: 0, end: 0.9 },
    { from: 'swing3', start: 0, end: 0.8, gain: -5 },
    { from: 'swing_n2', start: 0, end: 0.7, clip: -10, gain: -3 }] },
  // blade in shell: what the creatures of the open country sound like struck (they rang like plate before)
  shell_hit1: { ...hit, len: 0.5, fadeOut: 0.18, eq: [['pk', 120, 4, 1], ['pk', 3500, -4, 0.8], ['hi', 7000, -2]], layers: [
    { from: 'shell_n1', start: 0, end: 0.6 },
    { from: 'thud_a', start: 0, end: 0.3, gain: -7 }] },
  shell_hit2: { ...hit, len: 0.5, fadeOut: 0.18, eq: [['pk', 3500, -4, 0.8], ['hi', 7000, -2]], layers: [
    { from: 'shell_n2', start: 0, end: 0.6 },
    { from: 'chitin_n2', start: 0, end: 0.3, gain: -10 }] },
  hit_heavy: { ...hit, mid: -21, len: 0.85, fadeOut: 0.3, eq: [['pk', 3500, -3, 0.8]], layers: [
    { from: 'shell_n3', start: 0, end: 0.95 },
    { from: 'shell_n1', start: 0, end: 0.6, gain: -5 },
    { from: 'chitin_n1', start: 0.05, end: 0.5, gain: -9 }] },
  freeze: { ch: 1, peak: -5, hp: 50, len: 0.8, fadeOut: 0.25, eq: [['pk', 180, 4, 1], ['pk', 6500, -2, 1], ['hi', 5500, -5]], layers: [
    { from: 'freeze', start: 0, end: 0.85, speed: 0.9 },
    { from: 'thud_a', start: 0, end: 0.4, lp: 400, gain: -2 }] },
  blast: { ch: 1, peak: -1, hp: 30, len: 1.2, fadeOut: 0.4, eq: [['hi', 4500, 2.5]], layers: [{ from: 'blast', start: 0.05, end: 1.3, fadeIn: 0.004 }] },
  faultline_erupt1: { ch: 1, peak: -2, hp: 35, len: 1.4, fadeOut: 0.7, layers: [
    { from: 'thud_b', start: 0, end: 0.5, gain: -2 },
    { from: 'fault_erupt_a', start: 0, end: 1.6, lp: 6000, env: [[0, 0], [0.35, 0], [0.8, -8], [1.4, -18]] },
    { from: 'blast', start: 0.05, end: 1.0, at: 0.02, gain: -6 }] },
  faultline_erupt2: { ch: 1, peak: -3.5, hp: 35, len: 1.4, fadeOut: 0.7, eq: [['pk', 4000, -2, 1]], layers: [
    { from: 'thud_b', start: 0, end: 0.5, speed: 0.9, gain: -2 },
    { from: 'fault_erupt_a', start: 0, end: 1.6, speed: 0.86, lp: 6000, env: [[0, 0], [0.4, 0], [0.9, -8], [1.4, -18]] },
    { from: 'blast', start: 0.05, end: 1.0, at: 0.02, gain: -5 }] },
  // singularity: the cast is a weight dropped out of hearing; the hum lasts as long as the hole does
  singularity_cast: { ch: 1, peak: -2, hp: 32, mid: -21, len: 1.0, fadeOut: 0.4, layers: [
    { from: 'sub_boom', start: 0, end: 1.0, bend: [1.8, 0.7], clip: -10, gain: -3 },
    { from: 'sing_cast_b', start: 0, end: 0.95, lp: 3500 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -5 },
    { from: 'star_suck', start: 0.3, end: 0.922, reverse: true, lp: 3000, gain: -8, fadeOut: 0.3 }] },
  maelstrom_roar: { ch: 2, peak: -3, hp: 45, mid: -17, trim: false, len: 4.2, fadeIn: 0.3, fadeOut: 0.8, eq: [['pk', 950, -6, 2.5]], layers: [
    { from: 'mael_roar_a', start: 1.0, end: 5.3 },
    { from: 'mael_roar_b', start: 0.9, end: 5.2, gain: -2 },
    { from: 'temp_roll_a', start: 0.3, end: 4.3, gain: -11, fadeIn: 0.5 },
    { from: 'sky_debris', start: 0.9, end: 2.6, at: 2.5, hp: 400, gain: -13, pan: -0.2 }] },

  // creatures: growls from the chest and dry clicks. A skitterer only clicks as it springs; nothing cries out when struck
  skitter_attack: { ch: 1, peak: -6, hp: 150, len: 0.4, fadeOut: 0.12, eq: [['lo', 300, 3], ['pk', 4000, -5, 1], ['hi', 6000, -6]], layers: [
    { from: 'skit_clicks', start: 0.03, end: 0.5, speed: 0.75 },
    { from: 'chitin_n2', start: 0, end: 0.2, gain: -9 }] },
  stalker_alert: { ...voice, len: 1.35, fadeOut: 0.3, layers: [
    { from: 'stalk_alert_n', start: 0, end: 1.48, clip: -9, fadeIn: 0.02 },
    { from: 'stalk_rattle', start: 0, end: 0.9, speed: 0.6, lp: 3500, at: 0.3, gain: -12 }] },
  stalker_death: { ...voice, len: 1.6, fadeOut: 0.4, layers: [
    { from: 'stalk_death_n', start: 0, end: 1.76, clip: -9 },
    { from: 'stalk_rattle', start: 0, end: 0.75, bend: [0.7, 0.35], lp: 3000, gain: -12 }] },
  carder_alert: { ch: 1, peak: -1, hp: 40, len: 2.0, fadeOut: 0.5, eq: [['lo', 90, 4], ['pk', 700, -4, 1.2], ['hi', 5000, -3]], layers: [
    { from: 'card_alert', start: 0, end: 2.3, speed: 0.92 },
    { from: 'mangle_alert', start: 0, end: 1.5, lp: 2000, at: 0.05, gain: -7 }] },
  // the carder coming on: its bellow, and its feet under it
  carder_attack: { ch: 1, peak: -1, hp: 40, len: 1.7, fadeIn: 0.006, fadeOut: 0.45, trim: false, eq: [['lo', 80, 3]], layers: [
    { from: 'card_attack_n', start: 0.12, end: 2.0 },
    { from: 'mangle_attack_n', start: 0, end: 1.2, at: 0.02, gain: -10 },
    { from: 'giant_step_n2', start: 0, end: 0.6, at: 0.22, gain: -5 },
    { from: 'giant_step_n2', start: 0, end: 0.6, speed: 0.92, at: 0.62, gain: -4 },
    { from: 'giant_step_n2', start: 0, end: 0.6, at: 1.0, gain: -4 }] },
  carder_death: { ch: 1, peak: -1, hp: 35, len: 2.9, fadeOut: 0.8, eq: [['pk', 4500, -6, 1], ['hi', 7000, -4], ['lo', 80, 3]], layers: [
    { from: 'card_death_b', start: 0, end: 2.1, bend: [1.0, 0.72] },
    { from: 'card_death', start: 1.3, end: 3.2, at: 1.15, gain: -5, fadeIn: 0.15 },
    { from: 'thud_b', start: 0, end: 0.6, at: 1.6, gain: -3 },
    { from: 'mech_break2', start: 0, end: 1.3, lp: 3000, at: 1.62, gain: -9 }] },
  // the interface: iron and stone, small and low, well under the world
  // the interface
  ui_hover: { ch: 1, peak: -16, hp: 150, len: 0.05, fadeOut: 0.035, layers: [{ from: 'ui_pick_n', start: 0, end: 0.06, speed: 1.2, lp: 3000 }] },
  ui_close: { ch: 1, peak: -12, hp: 50, len: 0.35, fadeOut: 0.15, layers: [
    { from: 'ui_close_n', start: 0, end: 0.48, clip: -10 },
    { from: 'ui_pick_n', start: 0, end: 0.2, speed: 0.7, lp: 3000, gain: -6 }] },
  // ------------------------------------------------------------------------------------------------------------------
  // After the second listening (docs/sound-review.md). Heard alone, a third of the set was still thin or harsh; heard
  // in the recorded fights, three more things: the blows that land together (finisher, plate, explosion) crushed each
  // other, the cuts and bolts that repeat were the brightest things on the desk, and the hero's own sounds (boots,
  // being struck, the step) were the weakest. The eighth pass of takes is used here.
  // sword: more of the air it moves
  swing1: { ch: 1, peak: -3, hp: 45, len: 0.5, fadeOut: 0.15, eq: [['hi', 6500, -3]], layers: [
    { from: 'swing3_b', start: 0, end: 0.6, bend: [1.12, 1.12] },
    { from: 'swing_n1', start: 0, end: 0.6, speed: 0.92, clip: -8, gain: -3 },
    { from: 'swing1_b', start: 0, end: 0.5, speed: 0.92, lp: 5000, gain: -9 }] },
  swing2: { ch: 1, peak: -3, hp: 45, len: 0.5, fadeOut: 0.14, eq: [['hi', 6500, -3]], layers: [
    { from: 'swing3_b', start: 0, end: 0.65, bend: [1.0, 1.08] },
    { from: 'swing_n1', start: 0, end: 0.6, speed: 0.86, clip: -8, gain: -2 },
    { from: 'swing_n2', start: 0, end: 0.6, clip: -10, gain: -7 }] },
  // blade on plate: the slap near 3 kHz comes out, the weight under 200 Hz goes in
  mech_hit1: { ...hit, len: 0.5, fadeOut: 0.18, eq: PLATE, layers: [
    { from: 'mhit_n3', start: 0, end: 0.6 },
    { from: 'mech_hit2', start: 0, end: 0.5, lp: 4000, gain: -8 },
    { from: 'mhit_n2', start: 0, end: 0.5, clip: -8, gain: -3 }] },
  mech_hit2: { ...hit, len: 0.5, fadeOut: 0.18, eq: PLATE, layers: [
    { from: 'mhit_n3', start: 0, end: 0.55, speed: 1.05 },
    { from: 'mech_hit2', start: 0, end: 0.5, speed: 0.9, lp: 2500, gain: -6 },
    { from: 'mhit_n2', start: 0, end: 0.55, speed: 0.93, clip: -8, gain: -5 }] },
  mech_hit3: { ...hit, len: 0.5, fadeOut: 0.18, eq: PLATE, layers: [
    { from: 'mhit_n3', start: 0, end: 0.5, speed: 0.88 },
    { from: 'hit3', start: 0, end: 0.5, lp: 2500, gain: -5 },
    { from: 'mhit_n2', start: 0, end: 0.6, clip: -8, gain: -5 }] },
  mech_hit_heavy: { ...hit, mid: -21, len: 0.95, fadeOut: 0.4, eq: [['pk', 3800, -9, 0.7], ['hi', 7000, -4]], layers: [
    { from: 'mhit_n3', start: 0, end: 0.8, speed: 0.85 },
    { from: 'hit1_b', start: 0, end: 0.9, speed: 0.8, lp: 2200, gain: -7 },
    { from: 'mech_hit_heavy', start: 0, end: 1.0, lp: 2500, gain: -9 },
    { from: 'thud_b', start: 0, end: 0.6, gain: -3 }] },
  chitin_crack1: { ch: 1, peak: -3, hp: 90, len: 0.35, fadeOut: 0.15, eq: SHELL, layers: [
    { from: 'chitin_n1', start: 0.05, end: 0.6 },
    { from: 'thud_a', start: 0, end: 0.3, at: 0.02, gain: -5 }] },
  chitin_crack2: { ch: 1, peak: -3, hp: 90, len: 0.35, fadeOut: 0.15, eq: SHELL, layers: [
    { from: 'chitin_n2', start: 0, end: 0.6, speed: 0.85 },
    { from: 'thud_a', start: 0, end: 0.3, speed: 0.88, at: 0.02, gain: -5 }] },
  cleave: { ch: 2, peak: -1, hp: 30, mid: -22, len: 1.25, fadeOut: 0.45, eq: [['hi', 3000, 2.5]], layers: [
    { from: 'cleave', start: 0.26, end: 1.93, fadeIn: 0.012 },
    { from: 'burn', start: 0.322, end: 0.5, hp: 35, gain: -1, fadeOut: 0.05 },
    { from: 'burn_c', start: 0.44, end: 1.6, at: 0.34, gain: -10, fadeIn: 0.1, fadeOut: 0.4 }] },
  // the knight: the step through the void is a snap and a rush (it was a boom nobody could hear on a laptop); struck,
  // he sounds like a man in plate, not like one more machine
  dash: { ch: 1, peak: -4, hp: 55, len: 0.6, fadeOut: 0.25, eq: [['lo', 150, 3], ['hi', 5000, -5]], layers: [
    { from: 'dash_p', start: 0, end: 0.58, speed: 0.85 },
    { from: 'dash_n', start: 0, end: 0.8, hp: 70, clip: -10, gain: -5 }] },
  // the knight is struck: weight first (a deep thud, thick plate knocked dully over padding), and what it does to her.
  // (It was an armour clank once, and read as a clink: nothing rings in these.)
  hero_hurt1: { ch: 1, peak: -1.5, hp: 40, mid: -19, len: 0.75, fadeOut: 0.25, eq: [['lo', 120, 3], ['pk', 2800, -3, 0.9], ['hi', 5000, -5]], layers: [
    { from: 'thud_b', start: 0, end: 0.7, gain: -1 },
    { from: 'plate_dull', start: 0, end: 0.7, lp: 3200 },
    { from: 'body_hit_a', start: 0, end: 0.6, gain: -4 },
    { from: 'hurt_q', start: 0, end: 0.6, speed: 0.8, lp: 1800, gain: -6 },
    { from: 'grunt_helm', start: 0, end: 0.6, at: 0.03, lp: 3800, gain: -10 }] },
  hero_hurt2: { ch: 1, peak: -1.5, hp: 40, mid: -19, len: 0.75, fadeOut: 0.25, eq: [['lo', 120, 3], ['pk', 2800, -3, 0.9], ['hi', 5000, -5]], layers: [
    { from: 'thud_b', start: 0, end: 0.7, speed: 0.92, gain: -1 },
    { from: 'plate_dull', start: 0, end: 0.7, speed: 0.93, lp: 3000 },
    { from: 'body_hit_b', start: 0, end: 0.6, lp: 2600, gain: -5 },
    { from: 'hurt_q', start: 0, end: 0.6, speed: 0.8, lp: 1800, gain: -6 },
    { from: 'grunt_helm', start: 0, end: 0.6, at: 0.03, speed: 1.05, lp: 3800, gain: -11 }] },
  step1: step(0.345, 1), step2: step(1.339, 0.92), step3: { ...step(2.345, 1.07), peak: -7, eq: [['pk', 1600, 3, 0.8], ['pk', 3000, -3, 1], ['hi', 3500, -3]] }, step4: step(3.606, 0.88),
  // the four first spells
  star_gather: { ch: 1, peak: -4, hp: 40, mid: -21, trim: false, len: 0.81, fadeIn: 0.03, fadeOut: 0.04, layers: [
    { from: 'star_suck', start: 0.11, end: 0.922, fadeIn: 0.25 },
    { from: 'sub_boom', start: 0, end: 0.81, reverse: true, clip: -12, gain: -6, fadeIn: 0.3, fadeOut: 0.01 },
    { from: 'sing_cast_b', start: 0, end: 0.75, reverse: true, lp: 2500, at: 0.06, gain: -8, fadeIn: 0.3 }] },
  // thrown: the thump of it leaving the hand, the air closing behind it, and the glass note it sings going away
  star_throw: { ch: 1, peak: -4, hp: 50, len: 0.6, fadeOut: 0.2, layers: [
    { from: 'star_throw_q', start: 0, end: 0.68 },
    { from: 'star_suck', start: 0.3, end: 0.7, reverse: true, lp: 4000, gain: -8, fadeOut: 0.15 },
    { from: 'star_throw', start: 0, end: 0.6, hp: 500, lp: 7000, bend: [1.15, 0.8], gain: -5 }] },
  star_burst: { ch: 2, peak: -1, hp: 30, clip: -5, mid: -18, trim: false, impact: 0.385, len: 2.6, fadeOut: 0.6, layers: [
    { from: 'star_suck', start: 0.54, end: 0.925, gain: -6, fadeIn: 0.3, fadeOut: 0.004 },
    { from: 'star_burst', start: 0, end: 2.7, at: 0.385 },
    { from: 'thud_b', start: 0, end: 0.6, at: 0.385, gain: -6 },
    { from: 'blast', start: 0.02, end: 1.2, at: 0.39, gain: -4 },
    { from: 'crack_big', start: 0, end: 0.3, at: 0.385, gain: -5 },
    { from: 'star_suck', start: 0.3, end: 0.925, reverse: true, at: 0.385, gain: -6, env: [[0, 0], [0.08, -3], [0.45, -24]], fadeOut: 0.2 },
    { from: 'star_dust', start: 0, end: 2.3, at: 0.42, gain: -9, fadeIn: 0.05 }] },
  // rime sigil: steel into bedrock first, and only then the frost running out from it
  sigil: { ch: 2, peak: -2, hp: 30, clip: -6, mid: -21, len: 2.3, fadeOut: 0.6, eq: [['pk', 4500, -6, 0.9], ['hi', 7000, -4]], layers: [
    { from: 'sigil_q', start: 0, end: 2.3 },
    { from: 'fault_slam_p', start: 0, end: 0.6, gain: -4 },
    { from: 'crack_big', start: 0, end: 0.3, gain: -7 },
    { from: 'sigil_p', start: 0.9, end: 2.48, at: 0.22, gain: -6, fadeIn: 0.06, fadeOut: 0.5 }] },
  shatter: { ch: 1, peak: -2, hp: 35, len: 1.2, fadeOut: 0.4, eq: [['pk', 4500, -3, 1]], layers: [
    { from: 'shatter_q', start: 0, end: 1.28 },
    { from: 'shatter_p', start: 0, end: 0.9, lp: 400, gain: -3 },
    { from: 'shatter', start: 0, end: 1.3, hp: 1500, eq: [['pk', 4000, -5, 1], ['hi', 7000, -4]], gain: -12 }] },
  // aegis: it had been cut down to a hum under 250 Hz; the cells ringing as they close is the sound
  aegis: { ch: 2, peak: -2, hp: 45, mid: -25, trim: false, len: 1.8, fadeOut: 0.5, layers: [
    { from: 'hex_raise', start: 0, end: 1.9, fadeIn: 0.01, eq: [['pk', 3200, -4, 1.2], ['hi', 7000, -3]] },
    { from: 'hex_hit', start: 0, end: 0.6, speed: 0.8, lp: 2500, gain: -4 },
    { from: 'thud_a', start: 0, end: 0.4, gain: -8 },
    { from: 'sing_hum_b', start: 0.3, end: 1.8, lp: 500, clip: -10, gain: -12, fadeIn: 0.04, env: [[0, 0], [0.4, -3], [1.4, -18]] }] },
  // current through a machine: the thump of the shield take, quicker, with a little crackle on it (the two shock takes
  // were all fizz)
  shock1: { ch: 1, peak: -3, hp: 60, len: 0.45, fadeOut: 0.15, eq: TAME, layers: [
    { from: 'hex_hit', start: 0, end: 0.6, speed: 1.2 },
    { from: 'shock_q', start: 0, end: 0.4, lp: 5500, gain: -9 },
    { from: 'thud_a', start: 0, end: 0.3, gain: -8 }] },
  shock2: { ch: 1, peak: -3, hp: 60, len: 0.55, fadeOut: 0.2, eq: TAME, layers: [
    { from: 'hex_hit', start: 0, end: 0.7, speed: 0.84 },
    { from: 'shock_n2', start: 0, end: 0.5, lp: 4500, clip: -10, gain: -8 }] },

  // skybreak: the leap is a rocket leaving, each bolt has flame behind its crack, the dive roars
  skybreak_launch: { ch: 1, peak: -1.5, hp: 35, clip: -4, len: 1.3, fadeOut: 0.5, layers: [
    { from: 'sky_launch_p', start: 0, end: 1.48 },
    { from: 'crack_big', start: 0, end: 0.25, gain: -8 },
    { from: 'sky_rise', start: 0.04, end: 1.0, bend: [0.75, 1.9], at: 0.08, gain: -5, ride: [0.12, 4], fadeOut: 0.2 }] },
  skybreak_fire1: { ch: 1, peak: -3, hp: 45, len: 0.55, fadeOut: 0.2, eq: [['pk', 4500, -6, 1], ['hi', 8000, -4]], layers: [
    { from: 'sky_fire_p', start: 0, end: 0.7, clip: -9 },
    { from: 'sky_fire_a', start: 0, end: 0.75, at: 0.004, gain: -6, env: [[0, 0], [0.1, 0], [0.3, -7], [0.5, -22]] },
    { from: 'lance_crack', start: 0.078, end: 0.21, gain: -10 }] },
  skybreak_fire2: { ch: 1, peak: -3, hp: 45, len: 0.55, fadeOut: 0.2, eq: [['pk', 4500, -6, 1], ['hi', 8000, -4]], layers: [
    { from: 'sky_fire_q', start: 0, end: 0.75, speed: 0.9, clip: -9 },
    { from: 'sky_fire_b', start: 0.282, end: 0.56, gain: -7 },
    { from: 'thud_a', start: 0, end: 0.4, speed: 0.85, gain: -7 }] },
  // the dive: half a second of everything coming down at once, and a breath of it left over the landing (it had
  // stopped dead on the half second)
  skybreak_dive: { ch: 1, peak: -1.5, hp: 40, clip: -5, trim: false, impact: 0.5, len: 0.6, fadeIn: 0.015, fadeOut: 0.1, layers: [
    { from: 'sky_dive_p', start: 0.1, end: 0.7, clip: -9, env: [[0, -8], [0.25, -3], [0.44, 0]] },
    { from: 'sky_dive_q', start: 0.2, end: 0.8, bend: [0.8, 1.3], clip: -9, gain: -3, env: [[0, -8], [0.44, 0]] },
    { from: 'sub_boom', start: 0, end: 0.5, reverse: true, clip: -12, gain: -4, fadeIn: 0.15, fadeOut: 0.004 },
    { from: 'sky_dive', start: 0.1, end: 0.76, bend: [0.7, 1.5], lp: 5000, gain: -5, env: [[0, -20], [0.3, -7], [0.46, 0]] },
    { from: 'lance', start: 0.3, end: 0.8, hp: 700, gain: -6, env: [[0, -18], [0.3, -6], [0.48, 0]] },
    { from: 'mael_roar_a', start: 1.5, end: 2.1, bend: [0.7, 1.7], gain: -5, env: [[0, -18], [0.3, -6], [0.48, 0]] }] },
  // faultline
  faultline_slam: { ch: 1, peak: -1, hp: 30, clip: -4, len: 0.95, fadeOut: 0.35, eq: [['lo', 120, 4], ['pk', 3200, -6, 0.9]], layers: [
    { from: 'fault_slam_p', start: 0, end: 1.0, speed: 0.85 },
    { from: 'fault_slam_q', start: 0, end: 1.0, speed: 0.78, gain: -4 },
    { from: 'thud_b', start: 0, end: 0.6, gain: -3 },
    { from: 'crack_big', start: 0, end: 0.3, gain: -8 }] },
  faultline_rip: { ch: 1, peak: -1.5, hp: 35, mid: -20, len: 1.4, fadeOut: 0.55, eq: [['pk', 3200, -4, 0.9], ['hi', 4000, -6]], layers: [
    { from: 'fault_rip_a', start: 0, end: 1.7, speed: 0.89 },
    { from: 'fault_rip_b', start: 0.08, end: 1.4, speed: 0.89, at: 0.04, gain: -4 },
    { from: 'slam_q', start: 0, end: 1.2, clip: -12, gain: -7 },
    { from: 'temp_roll_a', start: 0.4, end: 1.8, at: 0.1, gain: -9, fadeIn: 0.25 }] },
  // a giant's fists on the ground (it had been the same stones as the ground breaking)
  brute_slam: { ch: 1, peak: -1, hp: 28, len: 1.1, fadeOut: 0.4, layers: [
    { from: 'slam_p', start: 0, end: 1.2, clip: -12 },
    { from: 'slam_q', start: 0, end: 1.2, gain: -3 },
    { from: 'giant_step_n2', start: 0, end: 0.7, gain: -5 },
    { from: 'fault_slam_q', start: 0, end: 0.6, lp: 3000, at: 0.01, gain: -7 }] },

  // singularity: the collapse is the whole air going in at once
  singularity_hum: { ch: 2, peak: -3, hp: 30, trim: false, len: 4.0, fadeIn: 0.15, fadeOut: 0.7, eq: [['pk', 320, -4, 1], ['hi', 3000, -4]], layers: [
    { from: 'sing_hum_a', start: 0.2, end: 4.0, speed: 0.92, hp: [32, 4], gain: -2, env: PULSE(-8) },
    { from: 'sing_hum_b', start: 0.3, end: 4.0, speed: 0.92, gain: -7, env: PULSE(-8) },
    { from: 'sing_rush', start: 0.15, end: 2.0, reverse: true, gain: -4, pan: -0.45, fadeIn: 0.3 },
    { from: 'sing_rush', start: 0.15, end: 2.0, reverse: true, at: 1.05, gain: -3, pan: 0.45, fadeIn: 0.3 },
    { from: 'sing_rush', start: 0.15, end: 2.0, reverse: true, at: 2.1, gain: -3, pan: -0.3, fadeIn: 0.3 }] },
  // the collapse: everything going in at once, the weight of it first
  singularity_collapse: { ch: 1, peak: -1.5, hp: 30, clip: -5, trim: false, impact: 0.4, len: 0.4, fadeIn: 0.02, fadeOut: 0.006, layers: [
    { from: 'sub_boom', start: 0, end: 0.42, reverse: true, clip: -12, fadeIn: 0.1, fadeOut: 0.004 },
    { from: 'slam_p', start: 0, end: 0.42, reverse: true, clip: -12, gain: -3, fadeIn: 0.12, fadeOut: 0.004 },
    { from: 'collapse_p', start: 0, end: 0.4, reverse: true, gain: -5, fadeIn: 0.12, fadeOut: 0.004 },
    { from: 'star_suck', start: 0.522, end: 0.922, gain: -10, fadeIn: 0.2, fadeOut: 0.004 }] },
  singularity_nova: { ch: 2, peak: -1, hp: 28, clip: -5, len: 2.6, fadeOut: 0.7, eq: [['pk', 4000, -4, 0.9]], layers: [
    { from: 'crack_big', start: 0, end: 0.3, gain: -3 },
    { from: 'sing_nova_a', start: 0, end: 0.24, gain: -5, eq: [['hi', 5000, -4]] },
    { from: 'sub_boom', start: 0, end: 2.2, gain: -1, env: [[0, 0], [0.3, 0], [0.9, -9]] },
    { from: 'thud_b', start: 0, end: 0.6, gain: -2 },
    { from: 'blast', start: 0.05, end: 1.3, gain: -5 },
    { from: 'sing_nova_a', start: 0.6, end: 3.45, gain: -4, fadeIn: 0.03, eq: [['hi', 4500, -5]], env: [[0, 0], [0.35, 0], [0.7, -5], [1.2, -9], [2.0, -10]] },
    { from: 'star_suck', start: 0.3, end: 0.922, reverse: true, at: 0.01, gain: -7, env: [[0, 0], [0.1, -3], [0.5, -22]], fadeOut: 0.2 },
    { from: 'sing_nova_b', start: 0, end: 2.7, at: 0.04, hp: 300, gain: -10, eq: [['hi', 4500, -5]], ride: [0.3, 2.5] },
    { from: 'temp_roll_a', start: 0.3, end: 2.8, at: 0.2, gain: -8, fadeIn: 0.25 }] },
  // tempest: the call crackles as it gathers; the bolts are shorter, darker and each a different size
  // the call: wind and thunder gathering overhead, and only a thread of the crackle (alone it was a weapon charging)
  tempest_call: { ch: 1, peak: -2, hp: 40, trim: false, len: 1.5, fadeIn: 0.05, fadeOut: 0.15, eq: [['lo', 110, 3], ['pk', 700, -3, 0.8], ['hi', 5000, -4]], layers: [
    { from: 'temp_roll_b', start: 0.33, end: 1.9, clip: -9, fadeIn: 0.5, env: [[0, -8], [1.2, 0]] },
    { from: 'temp_roll_a', start: 0.3, end: 1.8, clip: -9, gain: -2, fadeIn: 0.6 },
    { from: 'temp_wind', start: 0.1, end: 1.75, gain: -5, fadeIn: 0.2, env: [[0, -10], [1.2, 0]] },
    { from: 'tempest_call_q', start: 0, end: 1.5, lp: 3500, gain: -15, env: [[0, -14], [1.1, 0]] }] },
  tempest_bolt1: { ch: 1, peak: -1, hp: 65, clip: -5, len: 0.75, fadeOut: 0.38, eq: [['pk', 110, 3, 1], ['hi', 4000, -5], ...BOLT], layers: [
    { from: 'temp_bolt_a', start: 0, end: 1.3, env: [[0, 0], [0.2, 0], [0.4, -6], [0.75, -16]] },
    { from: 'crack_big', start: 0, end: 0.25, gain: -6 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -2 }] },
  tempest_bolt2: { ch: 1, peak: -1, hp: 65, clip: -5, len: 0.75, fadeOut: 0.36, eq: [['hi', 5000, -4], ...BOLT], layers: [
    { from: 'temp_bolt_c', start: 0, end: 1.4, speed: 0.92, hp: 40 },
    { from: 'temp_bolt_d', start: 0, end: 1.2, speed: 0.85, lp: 4000, gain: -7, env: [[0, 0], [0.25, 0], [0.5, -6], [0.8, -16]] },
    { from: 'thud_b', start: 0, end: 0.5, gain: -3 }] },
  tempest_bolt3: { ch: 1, peak: -1, hp: 65, clip: -5, len: 0.75, fadeOut: 0.35, eq: [['hi', 5000, -4], ...BOLT], layers: [
    { from: 'temp_bolt_c', start: 0, end: 1.4, speed: 0.8, hp: 40 },
    { from: 'temp_bolt_a', start: 0, end: 1.3, speed: 0.8, gain: -6, env: [[0, 0], [0.25, 0], [0.5, -6], [0.8, -16]] },
    { from: 'sub_boom', start: 0, end: 1.0, clip: -10, gain: -6, env: [[0, 0], [0.3, 0], [0.7, -12]] }] },

  // riftblade: a greatsword, not a katana: every cut slowed, the top taken off it, the weight under it brought up
  riftblade_slash1: { ch: 1, peak: -4, hp: 90, len: 0.34, fadeOut: 0.12, eq: RIFT, layers: [
    { from: 'rift_slash_a', start: 0, end: 0.36, speed: 0.9 },
    { from: 'swing_n1', start: 0, end: 0.35, clip: -8, gain: -2 }] },
  riftblade_slash2: { ch: 1, peak: -4, hp: 90, len: 0.34, fadeOut: 0.12, eq: [['pk', 280, 2.5, 1], ['pk', 4500, -4, 0.8], ...RIFT], layers: [
    { from: 'rift_slash_b', start: 0, end: 0.36, speed: 0.86 },
    { from: 'swing1_b', start: 0, end: 0.3, lp: 5000, gain: -6 },
    { from: 'swing_n1', start: 0.05, end: 0.4, clip: -8, gain: -2 }] },
  riftblade_slash3: { ch: 1, peak: -4, hp: 90, len: 0.36, fadeOut: 0.14, eq: [['pk', 280, 2.5, 1], ['pk', 4500, -4, 0.8], ...RIFT], layers: [
    { from: 'rift_slash_a', start: 0, end: 0.36, speed: 0.78 },
    { from: 'swing_n1', start: 0, end: 0.35, speed: 0.9, clip: -8, gain: -2 }] },
  riftblade_sheathe: { ch: 1, peak: -5, hp: 70, len: 0.6, fadeOut: 0.25, eq: [['lo', 250, 6], ['pk', 4500, -7, 0.9], ['hi', 4000, -7]], layers: [
    { from: 'rift_sheathe', start: 0, end: 0.6, speed: 0.64 },
    { from: 'ui_close_n', start: 0, end: 0.4, clip: -10, gain: -3 },
    { from: 'thud_a', start: 0, end: 0.3, gain: -7 }] },
  riftblade_burst: { ch: 2, peak: -1.5, hp: 60, len: 1.5, fadeOut: 0.75, eq: [['lo', 110, 3], ['pk', 3800, -8, 0.7], ['hi', 6500, -6]], layers: [
    { from: 'rift_burst', start: 0, end: 1.5, speed: 0.92 },
    { from: 'rift_slash_a', start: 0, end: 0.3, speed: 0.85, gain: -10, pan: -0.6 },
    { from: 'rift_slash_a', start: 0, end: 0.35, speed: 0.75, at: 0.015, gain: -10, pan: 0.6 },
    { from: 'crack_big', start: 0, end: 0.2, hp: 150, gain: -4 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -2 },
    { from: 'sub_boom', start: 0, end: 1.2, clip: -10, gain: -5, env: [[0, 0], [0.3, 0], [0.9, -12]] }] },

  // maelstrom: the blade's edge is in the wind-up now, and the burst is the loudest thing in the spell
  maelstrom_spin: { ch: 1, peak: -3, hp: 50, len: 0.85, fadeOut: 0.08, layers: [
    { from: 'swing3_b', start: 0, end: 0.5, speed: 0.8, gain: -4 },
    { from: 'swing3_b', start: 0, end: 0.45, speed: 0.9, at: 0.24, gain: -3 },
    { from: 'swing3_b', start: 0, end: 0.4, at: 0.43, gain: -2 },
    { from: 'swing3_b', start: 0, end: 0.35, bend: [1.15, 1.15], at: 0.57, gain: -1 },
    { from: 'swing3_b', start: 0, end: 0.3, bend: [1.3, 1.3], at: 0.67 },
    { from: 'swing_n1', start: 0, end: 0.6, at: 0.1, clip: -8, gain: -4 },
    { from: 'mael_spin_q', start: 0, end: 0.55, lp: 7000, at: 0.3, gain: -7, eq: [['hi', 5000, -4]] },
    { from: 'mael_roar_a', start: 1.5, end: 2.4, gain: -1, env: [[0, -24], [0.3, -14], [0.6, -5], [0.8, 0]] }] },
  maelstrom_burst: { ch: 1, peak: -1, hp: 30, clip: -4, mid: -17.5, len: 1.5, fadeOut: 0.65, eq: [['pk', 4000, -4, 1]], layers: [
    { from: 'mael_burst', start: 0, end: 1.6 },
    { from: 'mech_explode2_p', start: 0, end: 1.6, gain: -4 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -5 },
    { from: 'sub_boom', start: 0, end: 1.4, clip: -10, gain: -7, env: [[0, 0], [0.3, 0], [0.9, -10]] },
    { from: 'slam_debris', start: 0, end: 1.0, at: 0.02, hp: 200, gain: -6 },
    { from: 'crack_big', start: 0, end: 0.3, gain: -3 }] },
  // a small machine striking: a ram going out, iron on iron
  // a small machine striking: the ram going out, and iron on iron
  mech_attack: { ...voice, hp: 60, mid: -22, len: 0.45, fadeOut: 0.18, eq: PLATE, layers: [
    { from: 'mhit_n2', start: 0, end: 0.5, speed: 1.15, at: 0.06, clip: -8 },
    { from: 'mech_hit2', start: 0, end: 0.4, speed: 0.85, lp: 2500, at: 0.06, gain: -6 },
    { from: 'swing_n1', start: 0, end: 0.3, clip: -8, gain: -7 }] },
  // the mangle winding up: gears and pressure climbing (it had been something roaring)
  mangle_attack: { ...voice, hp: 50, trim: false, len: 1.25, fadeIn: 0.02, fadeOut: 0.2, layers: [
    { from: 'mangle_attack_p', start: 0, end: 1.3, lp: 6000, gain: -6, eq: [['hi', 5000, -5]], env: [[0, -9], [1.0, 0]] },
    { from: 'mangle_attack_n', start: 0, end: 1.36, bend: [0.85, 1.25], lp: 600, clip: -10, env: [[0, -8], [1.0, 0]] },
    { from: 'mech_attack_p', start: 0, end: 0.5, speed: 0.7, gain: -8 }] },
  mangle_alert: { ...voice, len: 1.5, fadeOut: 0.4, eq: [['lo', 85, 3], ['pk', 3200, -6, 0.9]], layers: [{ from: 'mangle_alert', start: 0, end: 1.6, fadeIn: 0.01 }] },
  mech_break1: { ch: 1, peak: -1, hp: 40, len: 1.2, fadeOut: 0.35, eq: [['lo', 180, 3], ['pk', 4200, -4, 1], ['hi', 6000, -4]], layers: [
    { from: 'mech_break2', start: 0, end: 1.3, speed: 0.82 },
    { from: 'thud_a', start: 0, end: 0.4, gain: -3 },
    { from: 'mhit_n3', start: 0, end: 0.5, gain: -6 }] },
  mech_break2: { ch: 1, peak: -1, hp: 40, len: 1.2, fadeOut: 0.35, eq: [['lo', 200, 4], ['pk', 4200, -6, 0.9], ['hi', 6000, -4]], layers: [
    { from: 'mech_break2', start: 0, end: 1.3, speed: 0.92 },
    { from: 'mhit_n2', start: 0, end: 0.5, clip: -8, gain: -4 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -4 }] },
  // two machines never blow up alike
  mech_explode1: { ch: 1, peak: -1, hp: 28, clip: -4, mid: -20, len: 1.9, fadeOut: 0.5, layers: [{ from: 'mech_explode', start: 0, end: 1.95 }] },
  // a second, that is not the first again: another blast altogether, the casing going first and its works after
  mech_explode2: { ch: 1, peak: -3, hp: 30, len: 1.8, fadeOut: 0.6, layers: [
    { from: 'mhit_n3', start: 0, end: 0.5, gain: -3 },
    { from: 'mael_burst', start: 0, end: 1.6, speed: 0.9, at: 0.05 },
    { from: 'blast', start: 0.05, end: 1.2, at: 0.05, gain: -5 },
    { from: 'mech_break2', start: 0, end: 1.3, speed: 0.8, lp: 4000, at: 0.3, gain: -7 }] },
  giant_step1: { ch: 1, peak: -3, hp: 35, mid: -24, len: 0.6, fadeOut: 0.25, eq: [['pk', 250, -3, 1], ['pk', 2000, 2, 1]], layers: [
    { from: 'giant_step_n1', start: 0, end: 0.7 },
    { from: 'giant_step_n2', start: 0, end: 0.6, clip: -10, gain: -5 }] },
  giant_step2: { ch: 1, peak: -3, hp: 35, mid: -24, len: 0.65, fadeOut: 0.28, eq: [['pk', 250, -3, 1], ['pk', 2000, 2, 1]], layers: [
    { from: 'giant_step_n1', start: 0, end: 0.7, speed: 0.9 },
    { from: 'giant_step_n2', start: 0, end: 0.6, speed: 1.08, clip: -10, gain: -5 }] },
  // creatures
  // the stalker lunging: the growl out of its chest first, the strike under it
  stalker_attack: { ...voice, mid: -19, len: 0.65, fadeOut: 0.2, eq: [['pk', 3200, -4, 0.9], ['hi', 6500, -3]], layers: [
    { from: 'stalk_strike_q', start: 0, end: 0.7 },
    { from: 'stalk_attack_n', start: 0, end: 0.7, lp: 3500, gain: -3 },
    { from: 'chitin_n1', start: 0.05, end: 0.4, at: 0.04, gain: -10 }] },
  // the medusa charges and lets go: the charge is kept low, the arc has a thump under it
  // the medusa charges and lets go: the charge is a low tone climbing (it had been a whine), the arc lands with a thump
  // (the arc and its thump each ring out on their own: cut together at the end of the file they stopped dead)
  medusa_attack: { ch: 1, peak: -3, hp: 60, mid: -21, trim: false, impact: 0.6, len: 1.5, fadeIn: 0.01, fadeOut: 0.3, eq: [['pk', 3500, -5, 0.9], ['hi', 6000, -5]], layers: [
    { from: 'sing_hum_b', start: 0.3, end: 1.0, bend: [1.2, 2.2], lp: 700, gain: -5, env: [[0, -18], [0.4, -6], [0.6, 0]], fadeOut: 0.02 },
    { from: 'hex_hit', start: 0, end: 0.85, at: 0.6, fadeOut: 0.4 },
    { from: 'med_zap_q', start: 0, end: 0.9, lp: 5000, at: 0.6, gain: -4, fadeOut: 0.45 },
    { from: 'thud_b', start: 0, end: 0.5, at: 0.6, gain: -5 }] },
  // the medusa dying: its charge let go into nothing, the bladder bursting, a groan sinking away under them
  medusa_death: { ...voice, mid: -20, len: 1.15, fadeOut: 0.3, eq: [['pk', 150, 2, 1], ['pk', 2800, -3, 1], ['hi', 6000, -4]], layers: [
    { from: 'hex_hit', start: 0, end: 0.7, speed: 0.75 },
    { from: 'organ_burst_b', start: 0, end: 0.45, speed: 0.6, at: 0.02, gain: -5 },
    { from: 'med_zap_p', start: 0, end: 0.8, lp: 4000, at: 0.05, gain: -9, env: [[0, 0], [0.2, -4], [0.7, -20]] },
    { from: 'med_death_n', start: 0, end: 1.2, bend: [1.0, 0.6], lp: 600, clip: -8, gain: -8 }] },

  // the interface
  ui_pick: { ch: 1, peak: -12, hp: 90, len: 0.16, fadeOut: 0.08, eq: [['lo', 120, 2], ['pk', 420, -3, 1], ['pk', 3500, 3, 1]], layers: [{ from: 'ui_pick_n', start: 0, end: 0.2, lp: 7000 }] },
  ui_open: { ch: 1, peak: -12, hp: 60, len: 0.3, fadeOut: 0.14, layers: [
    { from: 'ui_pick_n', start: 0, end: 0.2, speed: 0.8, lp: 4000 },
    { from: 'ui_close_n', start: 0, end: 0.4, speed: 0.9, clip: -10, at: 0.04, gain: -5 }] },
  ui_swap: { ch: 1, peak: -11, hp: 50, len: 0.45, fadeOut: 0.22, layers: [
    { from: 'ui_swap_n', start: 0, end: 0.6, clip: -10 },
    { from: 'ui_close_n', start: 0, end: 0.4, clip: -10, gain: -4 },
    { from: 'sing_hum_b', start: 0.5, end: 0.95, lp: 450, clip: -10, gain: -7, fadeIn: 0.02, env: [[0, 0], [0.12, -2], [0.45, -20]] }] },
  // refused: the latch tried twice and not going
  ui_deny: { ch: 1, peak: -13, hp: 60, len: 0.36, fadeOut: 0.12, layers: [
    { from: 'ui_close_n', start: 0, end: 0.3, lp: 2500, clip: -10, fadeIn: 0.004 },
    { from: 'ui_close_n', start: 0, end: 0.3, speed: 0.78, lp: 2000, clip: -10, at: 0.13, gain: -2, fadeIn: 0.004 }] },
  // the beds. Every loop the generator made for 'night' or 'quiet' was a rumble under 80 Hz, which is either nothing (a
  // laptop) or a boom (anything else). The town is what is left of the hull's drone above 60 Hz, and the air moving in
  // it. It creaked far too much: the layer of timbers working is gone, and the take's own groans (all of them between
  // 250 Hz and 2 kHz) are their own layer, held flat by a quick hand on the fader so that none stands out of the air.
  ambience: { ch: 2, rms: -28, bitrate: 320000, loop: { xfade: 1.0 }, eq: [['lo', 110, -3], ['pk', 200, -3, 1]], layers: [
    { from: 'ambience_b', hp: [60, 4], lp: 260, ride: [3, 3], rms: -29 },
    { from: 'ambience_b', hp: [300, 4], lp: 1600, ride: [0.25, 8], width: 0.8, rms: -45 }] },
  // the open country: its far drone, and glass chiming a long way off now and then. (Every wind the generator made
  // for it was either rumble or hiss, and hiss for minutes on end is what tires the ear.)
  fray_ambience: { ch: 2, rms: -30, bitrate: 320000, loop: { xfade: 1.0 }, eq: [['pk', 220, -3, 1]], layers: [
    { from: 'fray_air_n2', hp: [70, 4], lp: 1500, ride: [3, 3], width: 0.6, rms: -28 },
    { from: 'fray_tone_b', lp: 300, width: 0.3, rms: -38 },
    { from: 'fray_chimes', lp: 5000, width: 0.9, rms: -52 }] },

  // --- the Vigil ---
  // chain lightning. It had borrowed the tempest's bolt at one and a half times its speed: a snap. Now it is thunder at
  // arm's length. The two new takes are the clap (nearly all of it under 400 Hz); the crack over them is the tempest's
  // bright take and the big crack, a roll of thunder goes away under it, and `mid` holds the lows back until the crack
  // is what is heard.
  chain_bolt1: { ch: 1, peak: -1, hp: 40, clip: -5, mid: -18, len: 1.4, fadeOut: 0.6, eq: BOLT, layers: [
    { from: 'chain_crack_a', start: 0, end: 1.5 },
    { from: 'temp_bolt_d', start: 0, end: 0.6, gain: -3 },
    { from: 'crack_big', start: 0, end: 0.25, gain: -3 },
    { from: 'temp_roll_a', start: 0.3, end: 1.6, at: 0.1, gain: -9, fadeIn: 0.1 }] },
  chain_bolt2: { ch: 1, peak: -1, hp: 40, clip: -5, mid: -18, len: 1.4, fadeOut: 0.6, eq: BOLT, layers: [
    { from: 'chain_crack_b', start: 0, end: 1.5 },
    { from: 'temp_bolt_a', start: 0, end: 1.3, hp: 250, gain: -3, env: [[0, 0], [0.3, 0], [0.7, -8], [1.2, -20]] },
    { from: 'shock_q', start: 0, end: 0.4, lp: 6000, gain: -6 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -4 },
    { from: 'temp_roll_a', start: 0.8, end: 2.1, at: 0.1, gain: -9, fadeIn: 0.1 }] },
  // the leaps from body to body after it: the arc, with a thump in it
  chain_arc1: { ch: 1, peak: -2, hp: 60, len: 0.5, fadeOut: 0.22, eq: TAME, layers: [
    { from: 'temp_chain_a', start: 0, end: 0.4 },
    { from: 'shock_n2', start: 0, end: 0.4, gain: -3 },
    { from: 'chain_sizzle', start: 0.3, end: 0.9, at: 0.05, gain: -12 }] },
  chain_arc2: { ch: 1, peak: -2, hp: 60, len: 0.5, fadeOut: 0.22, eq: TAME, layers: [
    { from: 'shock_q', start: 0, end: 0.45 },
    { from: 'thud_a', start: 0, end: 0.3, gain: -4 },
    { from: 'crack_big', start: 0, end: 0.2, hp: 200, gain: -8 }] },
  // the tell: current gathering in the hand. (The take is nearly all above 5 kHz: the top is taken off it and a low buzz
  // put under.)
  chain_call: { ch: 1, peak: -5, hp: 80, trim: false, len: 0.34, fadeIn: 0.02, fadeOut: 0.05, eq: TAME, layers: [
    { from: 'chain_charge', start: 0.42, end: 0.8, lp: 7000, env: [[0, -10], [0.3, 0]] },
    { from: 'shock_n2', start: 0.02, end: 0.25, speed: 0.6, lp: 900, gain: -8, fadeIn: 0.08 }] },
  // and what it leaves on the struck: the current dying on the metal
  chain_after: { ch: 1, peak: -8, hp: 200, len: 1.1, fadeOut: 0.5, eq: TAME, layers: [{ from: 'chain_sizzle', start: 0, end: 1.4 }] },

  // the knight's arrival. The column standing down: the whoomp of the air is the take's, and the beam (which it had
  // none of) is the hum, coming up as the making goes on
  warp_beam: { ch: 2, peak: -4, hp: 35, mid: -19, trim: false, len: 7.0, fadeOut: 0.8, layers: [
    { from: 'warp_beam', start: 0, end: 3.2 },
    { from: 'sky_rise', start: 0.05, end: 1.2, gain: -7 },
    { from: 'warp_hum', start: 0, end: 7.0, lp: 5000, at: 0.15, gain: -4, fadeIn: 0.5, env: [[0, -4], [2.1, -4], [5.9, 0], [6.3, -6]] }] },
  // the making: the shimmer (all of it above 5 kHz, so its top is shelved) with a tone climbing under it (the riser's
  // swell, slowed until it lasts the making and ends at its top)
  warp_make: { ch: 2, peak: -6, hp: 150, trim: false, len: 3.95, fadeIn: 0.3, fadeOut: 0.12, eq: [['hi', 6000, -6], ['pk', 9000, -4, 1]], layers: [
    { from: 'warp_make', start: 0.6, end: 4.4, env: [[0, -8], [3.2, 0]] },
    { from: 'warp_riser', start: 0.5, end: 2.1, speed: 0.45, at: 0.35, gain: -3 },
    { from: 'star_dust', start: 0.2, end: 2.4, at: 1.5, gain: -12 }] },
  // done: the helm closing is a snap with a thump under it, a little dust of glass after, and the column letting go
  warp_lock: { ch: 2, peak: -2, hp: 35, mid: -20, len: 2.6, fadeOut: 0.9, layers: [
    { from: 'warp_lock', start: 0, end: 1.2 },
    { from: 'hex_hit', start: 0, end: 0.8, gain: -4 },
    { from: 'crack_big', start: 0, end: 0.2, hp: 400, gain: -7 },
    { from: 'star_dust', start: 0.4, end: 2.2, at: 0.05, gain: -14 },
    { from: 'warp_out', start: 0, end: 2.3, at: 0.25, gain: -8, fadeIn: 0.1 }] },

  // the Instrument's ice. The arm through the air: the take slowed to the size of the thing, the greatsword's rush under it
  ice_swing1: { ch: 1, peak: -3, hp: 40, len: 0.85, fadeOut: 0.25, eq: [['hi', 6500, -3]], layers: [
    { from: 'ice_swing_a', start: 0, end: 0.8, speed: 0.72 },
    { from: 'swing3_b', start: 0, end: 0.9, speed: 0.8, gain: -3 }] },
  ice_swing2: { ch: 1, peak: -3, hp: 40, len: 0.95, fadeOut: 0.3, eq: [['hi', 6500, -3]], layers: [
    { from: 'ice_swing_a', start: 0, end: 0.8, speed: 0.62 },
    { from: 'swing3_b', start: 0, end: 0.9, speed: 0.7, gain: -3 }] },
  // its point into the floor
  ice_hit1: { ...hit, len: 1.2, fadeOut: 0.5, eq: [['pk', 4500, -3, 1]], layers: [
    { from: 'ice_hit_b', start: 0, end: 1.1 },
    { from: 'ice_hit_a', start: 0, end: 1.2, gain: -3 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -4 },
    { from: 'shatter_p', start: 0, end: 0.9, hp: 500, at: 0.03, gain: -8 }] },
  ice_hit2: { ...hit, len: 1.2, fadeOut: 0.5, eq: [['pk', 4500, -3, 1]], layers: [
    { from: 'ice_hit_a', start: 0, end: 1.2, speed: 0.85 },
    { from: 'ice_hit_b', start: 0, end: 1.1, speed: 0.9, lp: 500, gain: -2 },
    { from: 'ice_break', start: 0, end: 1.0, at: 0.02, gain: -6 }] },
  // frost going out over the stone
  ice_grow: { ch: 1, peak: -6, hp: 200, trim: false, len: 2.0, fadeIn: 0.05, fadeOut: 0.6, layers: [
    { from: 'ice_grow', start: 0.3, end: 2.4 },
    { from: 'sigil_ice', start: 0.9, end: 2.0, gain: -6, fadeIn: 0.2 }] },
  // the arm breaking off
  ice_break: { ch: 1, peak: -2, hp: 40, len: 2.2, fadeOut: 0.8, layers: [
    { from: 'ice_break', start: 0, end: 2.4 },
    { from: 'crack_big', start: 0, end: 0.3, gain: -5 },
    { from: 'shatter_p', start: 0, end: 1.2, at: 0.08, gain: -7 },
    { from: 'thud_b', start: 0, end: 0.5, gain: -6 }] },

  // a body in plate thrown down: the clatter is the take's, the weight under it the sandbag's
  plate_fall: { ...hit, len: 0.9, fadeOut: 0.35, eq: [['lo', 120, 3], ['pk', 3000, -4, 0.8], ['hi', 4500, -6]], layers: [
    { from: 'thud_b', start: 0, end: 0.7, at: 0.02 },
    { from: 'body_hit_a', start: 0, end: 0.6, at: 0.02, gain: -3 },
    { from: 'plate_dull', start: 0, end: 0.7, at: 0.03, speed: 0.9, lp: 2600, gain: -2 },
    { from: 'plate_fall', start: 0.08, end: 1.0, lp: 1900, gain: -6 }] },
  // and getting up: the weight of the plate shifting, dull and low (the take is one clank, said twice with its top off)
  plate_rise: { ch: 1, peak: -13, hp: 90, trim: false, len: 0.95, fadeOut: 0.2, eq: [['hi', 3000, -8]], layers: [
    { from: 'plate_rise', start: 0.55, end: 0.95, at: 0.05, speed: 0.85, lp: 1700 },
    { from: 'plate_rise', start: 0.55, end: 0.95, speed: 0.7, at: 0.45, lp: 1500, gain: -4 }] },

  // a great fire answering: the rush of it going up, the crackle over it
  fire_flare: { ch: 1, peak: -3, hp: 40, mid: -21, len: 2.4, fadeOut: 1.0, layers: [
    { from: 'fire_flare', start: 0, end: 2.6 },
    { from: 'cleave', start: 0, end: 1.6, hp: 300, gain: -8 },
    { from: 'burn_c', start: 0.2, end: 1.9, at: 0.15, gain: -9 }] },

  // the mountain: wind over snow. (Both winds asked for came back as rumble under 100 Hz, as every wind has. What is
  // kept of the first is its body between 150 and 900 Hz, held level; of the second its gusts, left to come and go;
  // and the air over them is the old breeze with its hiss taken off.)
  vigil_ambience: { ch: 2, rms: -30, bitrate: 320000, loop: { xfade: 1.0 }, layers: [
    { from: 'vigil_wind', hp: [150, 4], lp: 900, ride: [3, 3], width: 0.7, rms: -28 },
    { from: 'vigil_gusts', hp: [90, 4], lp: 500, width: 0.8, rms: -33 },
    { from: 'fray_breeze_p', hp: [500, 4], lp: 2800, ride: [2, 2], width: 0.9, rms: -40 }] },
};

const dB = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const lin = (d) => 10 ** (d / 20);

function readWav(file) {
  const b = readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') throw new Error(`not a WAV: ${file}`);
  let p = 12, fmt = null, data = null;
  while (p + 8 <= b.length) {
    const id = b.toString('latin1', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(p + 8), ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    else if (id === 'data') { data = b.subarray(p + 8, Math.min(b.length, p + 8 + size)); break; }
    p += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error(`no fmt/data chunk: ${file}`);
  const bytes = fmt.bits / 8, n = Math.floor(data.length / (bytes * fmt.ch));
  const ch = Array.from({ length: fmt.ch }, () => new Float64Array(n));
  for (let i = 0, o = 0; i < n; i++) for (let c = 0; c < fmt.ch; c++, o += bytes) ch[c][i] = fmt.bits === 32 ? data.readFloatLE(o) : data.readInt16LE(o) / 32768;
  return { sr: fmt.sr, ch };
}

function writeWav(file, sr, ch) {
  const n = ch[0].length, b = Buffer.alloc(44 + n * ch.length * 2);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + n * ch.length * 2, 4); b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch.length, 22); b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * ch.length * 2, 28); b.writeUInt16LE(ch.length * 2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1'); b.writeUInt32LE(n * ch.length * 2, 40);
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch.length; c++, o += 2) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(ch[c][i] * 32767))), o);
  writeFileSync(file, b);
}

let TMP = null;
const decodeCache = new Map();
/** Any audio file -> { sr, ch: [Float64Array...] } through afconvert (float, so nothing clips on the way in). */
function decode(file, cache = true) {
  if (cache && decodeCache.has(file)) return decodeCache.get(file);
  const wav = join(TMP, `d${decodeCache.size}-${Math.random().toString(36).slice(2, 8)}.wav`);
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEF32', file, wav]);
  const a = readWav(wav);
  rmSync(wav);
  if (cache) decodeCache.set(file, a);
  return a;
}

function biquad(x, type, f, sr, q) {
  const w = 2 * Math.PI * f / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
  const b1 = type === 'hp' ? -(1 + cs) : 1 - cs, b0 = Math.abs(b1) / 2, a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
/** Butterworth high/low-pass. spec = Hz or [Hz, order] with order 2 or 4. circular = the signal is a loop. */
function filter(x, type, spec, sr, circular = false) {
  const [f, order] = Array.isArray(spec) ? spec : [spec, 2];
  let y = x;
  if (circular) { y = new Float64Array(x.length * 2); y.set(x); y.set(x, x.length); }
  for (const q of order === 4 ? [0.5412, 1.3066] : [Math.SQRT1_2]) y = biquad(y, type, f, sr, q);
  return circular ? y.slice(x.length) : y;
}

/** One band of an equaliser (RBJ): ['pk', Hz, dB, q] a bell, ['lo', Hz, dB] a low shelf, ['hi', Hz, dB] a high shelf. */
function band(x, [type, f, gain, q = 1], sr) {
  const A = 10 ** (gain / 40), w = 2 * Math.PI * f / sr, cs = Math.cos(w), sn = Math.sin(w);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'pk') { const al = sn / (2 * q); b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  else {
    const k = 2 * Math.sqrt(A) * sn / 2 * Math.SQRT2, d = type === 'lo' ? 1 : -1;
    b0 = A * ((A + 1) - d * (A - 1) * cs + k); b1 = d * 2 * A * ((A - 1) - d * (A + 1) * cs); b2 = A * ((A + 1) - d * (A - 1) * cs - k);
    a0 = (A + 1) + d * (A - 1) * cs + k; a1 = -d * 2 * ((A - 1) + d * (A + 1) * cs); a2 = (A + 1) + d * (A - 1) * cs - k;
  }
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const equalise = (ch, eq, sr) => ch.map((c) => eq.reduce((x, b) => band(x, b, sr), c));

/** Tape-style speed change by windowed-sinc interpolation; only meant for speed <= 1 (no anti-alias filter). */
function varispeed(x, speed) {
  const n = Math.floor(x.length / speed), y = new Float64Array(n), H = 16;
  for (let i = 0; i < n; i++) {
    const t = i * speed, k = Math.floor(t), f = t - k;
    let s = 0;
    for (let j = -H + 1; j <= H; j++) {
      const idx = k + j;
      if (idx < 0 || idx >= x.length) continue;
      const d = j - f;
      s += x[idx] * (Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos(Math.PI * d / H));
    }
    y[i] = s;
  }
  return y;
}

/** Tape speed gliding from s0 to s1 over the length of the source, so pitch and pace move together. Above speed 1 the
 *  kernel is widened by the speed, which filters out what would otherwise fold back over the top. */
function bend(x, s0, s1) {
  const n = x.length, out = [], H = 16;
  for (let p = 0; p < n - 1;) {
    const s = s0 * (s1 / s0) ** (p / n), w = Math.max(1, s), k = Math.floor(p), R = Math.ceil(H * w);
    let acc = 0;
    for (let j = -R + 1; j <= R; j++) {
      const idx = k + j;
      if (idx < 0 || idx >= n) continue;
      const d = (idx - p) / w;
      acc += x[idx] * (Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos(Math.PI * d / H)) / w;
    }
    out.push(acc); p += s;
  }
  return Float64Array.from(out);
}

/** A hand on the fader: the layer's level, averaged over `win` seconds, is pulled toward its mean by `ratio`
 *  (never more than 18 dB up, so that silence stays silence). */
function ride(ch, sr, win, ratio, loop) {
  const n = ch[0].length, w = Math.max(1, Math.round(win * sr)), h = w >> 1, p = new Float64Array(n);
  for (const c of ch) for (let i = 0; i < n; i++) p[i] += c[i] * c[i] / ch.length;
  const smooth = (x) => {
    const src = loop ? Float64Array.from({ length: 3 * n }, (_, i) => x[i % n]) : x, m = src.length, o = loop ? n : 0;
    const cs = new Float64Array(m + 1), y = new Float64Array(n);
    for (let i = 0; i < m; i++) cs[i + 1] = cs[i] + src[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, o + i - h), b = Math.min(m, o + i + h + 1); y[i] = (cs[b] - cs[a]) / (b - a); }
    return y;
  };
  const e = smooth(smooth(p));
  let mean = 0;
  for (let i = 0; i < n; i++) mean += p[i] / n;
  for (let i = 0; i < n; i++) { const g = Math.min(8, (Math.max(e[i], 1e-12) / (mean || 1)) ** (-(1 - 1 / ratio) / 2)); for (const c of ch) c[i] *= g; }
}

const peakOf = (ch) => { let p = 0; for (const c of ch) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > p) p = v; } return p; };
const rmsOf = (ch) => { let s = 0, n = 0; for (const c of ch) { for (let i = 0; i < c.length; i++) s += c[i] * c[i]; n += c.length; } return Math.sqrt(s / Math.max(1, n)); };
const scale = (ch, g) => { for (const c of ch) for (let i = 0; i < c.length; i++) c[i] *= g; };
function fade(ch, sr, tIn, tOut) {
  const n = ch[0].length, a = Math.min(n, Math.round((tIn || 0) * sr)), b = Math.min(n, Math.round((tOut || 0) * sr));
  for (const c of ch) {
    for (let i = 0; i < a; i++) c[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / a);
    for (let i = 0; i < b; i++) c[n - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / b);
  }
}
function envelope(ch, sr, pts) {
  for (const c of ch) for (let i = 0, k = 0; i < c.length; i++) {
    const t = i / sr;
    while (k < pts.length - 2 && t >= pts[k + 1][0]) k++;
    const [t0, d0] = pts[k], [t1, d1] = pts[Math.min(k + 1, pts.length - 1)];
    const u = t1 > t0 ? Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : 1;
    c[i] *= lin(d0 + (d1 - d0) * u);
  }
}

function renderLayer(L, sr, outCh, loop) {
  const file = rawFile(L.from);
  if (!file) throw new Error(`raw take missing: ${L.from} (run gen first)`);
  const src = decode(file);
  if (src.sr !== sr) throw new Error(`${L.from}: ${src.sr} Hz, expected ${sr}`);
  const i0 = Math.round((L.start ?? 0) * sr), i1 = Math.min(src.ch[0].length, L.end != null ? Math.round(L.end * sr) : Infinity);
  let ch = src.ch.map((c) => c.slice(i0, i1));
  if (outCh === 1) { const m = new Float64Array(ch[0].length); for (const c of ch) for (let i = 0; i < m.length; i++) m[i] += c[i] / ch.length; ch = [m]; }
  else if (ch.length === 1) ch = [ch[0], ch[0].slice()];
  if (L.speed) ch = ch.map((c) => varispeed(c, L.speed));
  if (L.bend) ch = ch.map((c) => bend(c, L.bend[0], L.bend[1]));
  if (L.reverse) ch.forEach((c) => c.reverse());
  if (L.hp) ch = ch.map((c) => filter(c, 'hp', L.hp, sr, loop));
  if (L.lp) ch = ch.map((c) => filter(c, 'lp', L.lp, sr, loop));
  if (L.eq) ch = equalise(ch, L.eq, sr);
  if (L.ride) ride(ch, sr, L.ride[0], L.ride[1], loop);
  if (L.rms != null) scale(ch, lin(L.rms) / rmsOf(ch)); // loops: level by RMS
  else scale(ch, 1 / (peakOf(ch) || 1));
  if (L.clip != null) { const T = lin(L.clip); for (const c of ch) for (let i = 0; i < c.length; i++) c[i] = T * Math.tanh(c[i] / T); scale(ch, 1 / (peakOf(ch) || 1)); }
  if (L.env) envelope(ch, sr, L.env);
  fade(ch, sr, L.fadeIn ?? (loop ? 0 : 0.001), L.fadeOut ?? (loop ? 0 : 0.01));
  if (L.width != null && ch.length === 2) for (let i = 0; i < ch[0].length; i++) { const m = (ch[0][i] + ch[1][i]) / 2, d = (ch[0][i] - ch[1][i]) / 2 * L.width; ch[0][i] = m + d; ch[1][i] = m - d; }
  if (L.pan && ch.length === 2) { const a = (L.pan + 1) * Math.PI / 4; scale([ch[0]], Math.SQRT2 * Math.cos(a)); scale([ch[1]], Math.SQRT2 * Math.sin(a)); }
  scale(ch, lin(L.gain ?? 0));
  return ch;
}

/** How far under its peak a sound's loudest 0.4 s stands between 300 Hz and 5 kHz, in dB. This is what "weak" turned
 *  out to mean in a fight: a blast that is all under 300 Hz peaks as high as any other and is hardly heard. */
function midOf(mix, sr) {
  const b = mix.map((c) => filter(filter(c, 'hp', [300, 4], sr), 'lp', [5000, 4], sr));
  const n = b[0].length, w = Math.min(n, Math.round(0.4 * sr)), p = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { let v = 0; for (const c of b) v += c[i] * c[i]; p[i + 1] = p[i] + v / b.length; }
  let top = 0;
  for (let i = w; i <= n; i++) top = Math.max(top, p[i] - p[i - w]);
  return dB(Math.sqrt(top / Math.max(1, w)) / (peakOf(mix) || 1));
}

function renderFinal(F, sr) {
  const layers = F.layers.map((L) => ({ ch: renderLayer(L, sr, F.ch, !!F.loop), off: Math.round((L.at ?? 0) * sr) }));
  const n = Math.max(...layers.map((l) => l.off + l.ch[0].length));
  let mix = Array.from({ length: F.ch }, () => new Float64Array(n));
  for (const l of layers) for (let c = 0; c < F.ch; c++) for (let i = 0; i < l.ch[c].length; i++) mix[c][l.off + i] += l.ch[c][i];
  if (F.hp) mix = mix.map((c) => filter(c, 'hp', F.hp, sr, !!F.loop));
  if (F.eq) mix = equalise(mix, F.eq, sr);
  if (F.loop) { // crossfade the tail into the head: the result ends exactly where it begins
    const x = Math.round(F.loop.xfade * sr), m = n - x;
    mix = mix.map((c) => { const y = c.slice(0, m); for (let i = 0; i < x; i++) { const u = i / x; y[i] = c[i] * Math.sin(u * Math.PI / 2) + c[m + i] * Math.cos(u * Math.PI / 2); } return y; });
    // a bed is levelled by how loud it is over its length: two beds with the same peak can be 10 dB apart
    scale(mix, F.rms != null ? Math.min(lin(F.rms) / (rmsOf(mix) || 1), lin(-1) / (peakOf(mix) || 1)) : lin(F.peak) / (peakOf(mix) || 1));
    return mix;
  }
  const finish = (src) => {
    let out = src.map((c) => c.slice());
    if (F.clip != null) { const T = lin(F.clip); scale(out, 1 / (peakOf(out) || 1)); for (const c of out) for (let i = 0; i < c.length; i++) c[i] = T * Math.tanh(c[i] / T); }
    scale(out, 1 / (peakOf(out) || 1));
    let s = 0;
    if (F.trim !== false) {
      const thr = lin(-30);
      let on = 0;
      for (; on < n; on++) if (out.some((c) => Math.abs(c[on]) > thr)) break;
      s = Math.max(0, on - Math.round((F.lead ?? 0.004) * sr));
    }
    out = out.map((c) => c.slice(s, Math.min(n, s + Math.round((F.len ?? 1e9) * sr))));
    fade(out, sr, F.fadeIn ?? 0.002, F.fadeOut ?? 0.05);
    scale(out, lin(F.peak) / (peakOf(out) || 1));
    return out;
  };
  let out = finish(mix);
  // `mid`: the lows come down, a step at a time, until the midrange stands that far under the peak
  if (F.mid != null) for (let cut = -1.5; cut >= -15 && midOf(out, sr) < F.mid - 0.4; cut -= 1.5) out = finish(equalise(mix, [['lo', 280, cut]], sr));
  return out;
}

function measure(file) {
  const { sr, ch } = decode(file, false);
  const thr = lin(-30), n = ch[0].length;
  let on = 0;
  for (; on < n; on++) if (ch.some((c) => Math.abs(c[on]) > thr)) break;
  return { sr, ch: ch.length, dur: n / sr, peak: dB(peakOf(ch)), rms: dB(rmsOf(ch)), onset: on < n ? on / sr : null };
}

function cmdBuild({ only }) {
  const names = Object.keys(FINALS).filter((n) => !only || only.includes(n));
  const unknown = (only || []).filter((n) => !FINALS[n]);
  if (unknown.length) throw new Error(`unknown final: ${unknown.join(', ')}`);
  mkdirSync(OUT, { recursive: true });
  TMP = mkdtempSync(join(tmpdir(), 'sfx-build-'));
  const manifestFile = join(OUT, 'manifest.json');
  const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
  try {
    for (const name of names) {
      const F = FINALS[name], sr = 44100;
      const mix = renderFinal(F, sr);
      const ext = F.fmt ?? 'm4a', wav = join(TMP, `${name}.wav`), out = join(OUT, `${name}.${ext}`);
      for (const other of ['m4a', 'wav']) if (other !== ext) rmSync(join(OUT, `${name}.${other}`), { force: true });
      let m = null;
      const want = F.loop && F.rms != null ? dB(peakOf(mix)) : F.peak; // a bed has no set peak: the encoder is held to the one it was rendered with
      if (ext === 'wav') { writeWav(out, sr, mix); m = measure(out); }
      // AAC moves the sample peak a little: encode, measure the decoded peak, correct the gain, encode again
      else for (let pass = 0, g = 1; pass < 4; pass++) {
        const ch = mix.map((c) => c.map((v) => v * g));
        const ceil = lin(-0.1) / peakOf(ch);
        if (ceil < 1) scale(ch, ceil);
        writeWav(wav, sr, ch);
        execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', String(F.bitrate ?? BITRATE), wav, out]);
        m = measure(out);
        if (Math.abs(m.peak - want) <= 0.1 || ceil < 1) break;
        g *= lin(want - m.peak);
      }
      execFileSync('afinfo', [out]); // throws if the file does not open
      manifest[name] = { file: `${name}.${ext}`, dur: +m.dur.toFixed(3), peak: +m.peak.toFixed(1), rms: +m.rms.toFixed(1), onset: m.onset == null ? null : +m.onset.toFixed(3), ch: m.ch, ...(F.impact != null ? { impact: F.impact } : {}) };
      const e = manifest[name], mid = F.loop ? null : midOf(mix, sr) + F.peak;
      console.log(`${name.padEnd(21)} ${e.dur.toFixed(3).padStart(7)} s  peak ${e.peak.toFixed(1).padStart(5)}  rms ${e.rms.toFixed(1).padStart(5)}  onset ${e.onset == null ? '  -  ' : (e.onset * 1000).toFixed(0).padStart(4) + ' ms'}  ${e.ch} ch${mid == null ? '' : `  mid ${mid.toFixed(1).padStart(5)}${F.mid != null && mid - F.peak < F.mid - 1 ? `  (wanted ${F.mid + F.peak})` : ''}`}`);
    }
  } finally { rmSync(TMP, { recursive: true, force: true }); }
  // (the spoken lines are packed by tools/voice.mjs and live in the same manifest: they are kept, after the effects)
  const ordered = Object.fromEntries([...Object.keys(FINALS).filter((n) => manifest[n]), ...Object.keys(manifest).filter((n) => n.startsWith('vo_') && !FINALS[n])].map((n) => [n, manifest[n]]));
  writeFileSync(manifestFile, JSON.stringify(ordered, null, 2) + '\n');
  console.log(`build done: ${names.length} built, ${Object.keys(ordered).length} in manifest.json`);
}

const { positionals, values: a } = parseArgs({
  allowPositionals: true,
  options: { only: { type: 'string' }, jobs: { type: 'string', default: '4' }, format: { type: 'string', default: 'mp3_44100_192' } },
});
const only = a.only ? a.only.split(',').map((s) => s.trim()).filter(Boolean) : null;
try {
  if (positionals[0] === 'gen') await cmdGen({ only, jobs: +a.jobs, format: a.format });
  else if (positionals[0] === 'list') cmdList();
  else if (positionals[0] === 'build') cmdBuild({ only });
  else { console.log('commands: list, gen, build'); process.exit(1); }
} catch (e) { console.error(String(e?.message || e)); process.exit(1); }
