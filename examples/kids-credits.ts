// The end credits of a children's programme that does not exist, "Pim & Pomelo's Paper Parade": a paper hillside,
// a band of children and animals marching in to the tune, the show's logo letter by letter, the credits on a sign
// let down on ropes (a page at a time, then rolling), a wave goodbye and an iris out to the studio's mark.
//
// Three modules meet here: the paper and its puppets are the cut-out module's, the tune is written for the
// synthesizer (and everything on the hill moves to its beat), and the credits module sets the names.
//
//   tenvideo render examples/kids-credits.ts -o kids-credits.mp4
//
// The fonts come from Google Fonts the first time (and from the cache after); offline, the system's are used.
import {
  clamp, composition, dropShadow, easeInCubic, easeInOutCubic, easeOutBack, easeOutCubic, fade, googleFont, layer, linearGradient, paint, pop, rays, solid, stroke, text,
  type LayerLike, type Vec2
} from '@tensorworks-net/tenvideo';
import { cards, crawl, credit, heading, names, note, roles, song } from '@tensorworks-net/tenvideo-credits';
import {
  blink, blob, box, character, characterParts, cloud, crescent, cut, held, hill, limb, moods, move, oval, polygon, puppet, spikes, star, styles, swing, waddle,
  type CharacterLook, type PartSpec, type Pose
} from '@tensorworks-net/tenvideo-cutout';
import { arpeggio, chords, compressor, drums, join, melody, rest, reverb, sfx, song as score, transpose } from '@tensorworks-net/tenvideo-synth';

const W = 1920, H = 1080, FPS = 24, PAPER = 'paper' as const;
const PARTY = ['#e5484d', '#f08c00', '#2f9e44', '#1c7ed6', '#9c36b5', '#e64980'];
const round = await googleFont('Fredoka', { weights: [500, 600, 700] }).catch(() => 'sans-serif');
const chunky = await googleFont('Lilita One').catch(() => round);

// ---- the tune, and the clock everything keeps ----

const BEAT = 60 / 126, BAR = BEAT * 4;
const bar = (number: number) => (number - 1) * BAR;          // when a bar begins: the first at 0
const beats = (time: number) => time / BEAT;
// what happens at which bar of the tune below
const T = { tune: bar(3), sign: bar(5) - 0.95, pages: bar(5), roll: bar(16), bye: bar(23), iris: bar(28), mark: bar(28) + BEAT * 3, end: bar(29) + 2.2 };

// A shuffle in C for a small band: two bars of introduction, the tune (A, bars 3 to 10), a middle part for the
// whistle over a harp (B, 11 to 18), the tune's second half again (19 to 22), a last time through a tone higher, in
// D, with everyone (23 to 26), and a two-bar ending (27, 28).
const eighths = { step: 0.5 };
const INTRO = 'G5 A5 C6:1 A5 G5 E5:1 | D5 F5 A5 B5 D6:1 ~:1';
const A1 = 'E5:1 G5 E5 C5:1 E5:1 | C5:1 E5 C5 A4:1 C5:1 | D5:1 F5 D5 A5:1.5 G5 | F5:1 D5 B4 D5:2';
const A2 = 'E5:1 G5 E5 C5:1 E5:1 | C#5:1 E5 C#5 A4:1 G5:1 | F5:1 A5 F5 D5:1 B4:1';
const B = 'A5:2 F5:1 A5:1 | C6:2 A5:1 F#5:1 | G5:1 E5 G5 C6:2 | E6:1 C#6 A5 G5:2 | F5:1 A5:1 D6:1.5 C6 | B5:1 D6 B5 G5:1 F5:1 | E5 G5 C6:1 A5 C6 E6:1 | D6 C6 A5 F#5 G5:1 B5:1';
const LAST = 'F#5:1 A5 F#5 D5:1 F#5:1 | D#5:1 F#5 D#5 B4:1 A5:1 | G5:1 B5 G5 E5:1 C#5:1 | D5:1 F#5 A5 D6:2';
const UNDER = 'D5:1 F#5 D5 A4:1 D5:1 | B4:1 D#5 B4 F#4:1 F#5:1 | E5:1 G5 E5 C#5:1 A4:1 | A4:1 D5 F#5 A5:2 | G5 B5 G#5 B5 F#5 A5 C#6 A5';
const RUN = 'B5 D6 B5 D6 A5 D6 E6 C#6';
// the last bar: a chord, a breath, two short ones and the last
const button = (low: string, high: string, top = low) => melody(`[${low}]:1 ~:1 [${high}] [${high}] [${top}]:1`, { ...eighths, velocity: 0.95 });

const HARMONY = {
  intro: 'C6 G7',
  a: 'C Am7 Dm7 G7 C A7 Dm7:2 G7:2 C:2 C7:2',
  b: 'F F#dim7 C/G A7 Dm7 G7 C:2 Am7:2 D7:2 G7:2',
  again: 'C A7 Dm7:2 G7:2 C:2 A7:2',
  last: 'D B7 Em7:2 A7:2 D:2 D7:2',
  ending: 'G:1 G#dim7:1 D/A:1 A7:1'
};
const strum = (progression: string, rhythm: string, velocity = 0.6) => chords(progression, { octave: 4, voicing: 'smooth', rhythm, strum: 0.02, velocity });
const offbeats = (progression: string, velocity = 0.6) => chords(progression, { octave: 3, voicing: 'smooth', rhythm: '..x.', velocity, legato: 0.6 });
const sustained = (progression: string, octave = 4) => chords(progression, { octave, voicing: 'smooth', velocity: 0.6 });

// the bass: two in a bar under the tune, walking under the middle and the last time through
const LOW = [
  'C2:1 ~:1 G2:1 ~:1 | G2:1 ~:1 A2:1 B2:1',
  'C2:1 ~:1 G2:1 B2:1 | A2:1 ~:1 E2:1 Eb2:1 | D2:1 ~:1 A2:1 Ab2:1 | G2:1 ~:1 D2:1 B1:1 | C2:1 ~:1 G2:1 Bb2:1 | A2:1 ~:1 E2:1 C#2:1 | D2:1 A2:1 G2:1 B1:1 | C2:1 G2:1 C2:1 E2:1',
  'F2 A2 C3 A2 | F#2 A2 C3 A2 | G2 C3 G2 Bb2 | A2 C#3 E3 Eb3 | D3 C3 A2 Ab2 | G2 B2 D3 B2 | C3 G2 A2 E2 | D2 F#2 G2 B1',
  'C2:1 ~:1 G2:1 Bb2:1 | A2:1 ~:1 E2:1 C#2:1 | D2:1 A2:1 G2:1 B1:1 | C2:1 G2:1 A2:1 C#2:1',
  'D2 F#2 A2 C3 | B2 D#3 F#3 F3 | E3 B2 A2 C#3 | D3 C3 B2 A2 | G2 G#2 A2 A2',
  'D2:1 ~:1 A2:.5 A2:.5 D2:1'
].join(' | ');

const hits = (parts: Parameters<typeof drums>[0]) => drums(parts, { step: 0.5 });
const SWING = 'x.xox.xo';
const kit = {
  count: hits({ kick: 'x...x...', hat: SWING }),
  pickup: hits({ kick: 'x...x...', hat: 'x.xo....', snare: '..o.xxXX' }),
  tune: hits({ kick: 'x...x...', snare: '..x...x.', hat: SWING }),
  top: hits({ kick: 'x...x...', snare: '..x...x.', hat: SWING, crash: 'x.......' }),
  turn: hits({ kick: 'x...x...', snare: '..x...xx', hat: SWING }),
  fill: hits({ kick: 'x...x...', snare: '..x.xx..', hat: 'x.xo....', tomHigh: '......x.', tomLow: '.......x' }),
  middle: hits({ kick: 'x...x...', rim: '..x...x.', ride: SWING }),
  middleTurn: hits({ kick: 'x...x...', rim: '..x...xx', ride: SWING }),
  last: hits({ kick: 'x...x..o', snare: '..X...X.', clap: '..x...x.', hat: SWING, shaker: 'oxoxoxox' }),
  lastTop: hits({ kick: 'x...x..o', snare: '..X...X.', clap: '..x...x.', hat: SWING, shaker: 'oxoxoxox', crash: 'x.......' }),
  lastTurn: hits({ kick: 'x...x...', snare: '..X...XX', clap: '..x...x.', hat: SWING, shaker: 'oxoxoxox' }),
  roll: hits({ kick: 'x.x.x.x.', snare: 'oxoxxxXX', tomLow: '......xx' }),
  button: hits({ kick: 'x...xxx.', snare: '....xxX.', crash: 'x.....x.' })
};
const groove = join(
  kit.count, kit.pickup,
  kit.top, kit.tune, kit.tune, kit.turn, kit.tune, kit.tune, kit.tune, kit.fill,
  kit.middle, kit.middle, kit.middle, kit.middleTurn, kit.middle, kit.middle, kit.middle, kit.fill,
  kit.top, kit.tune, kit.tune, kit.fill,
  kit.lastTop, kit.last, kit.last, kit.lastTurn,
  kit.roll, kit.button, rest(4)
);

const tuneA = melody(`${A1} | ${A2} | C5:1.5 ~:1 E5 G5 Bb5`, eighths);
const tuneAgain = melody(`${A2} | C5:1.5 ~:.5 A4 C#5 E5 G5`, eighths);
const tuneLast = join(melody(`${LAST} | ${RUN}`, eighths), button('D5 F#5 A5 D6', 'C#5 E5 G5 A5'));
const ALL = `${HARMONY.intro} ${HARMONY.a} ${HARMONY.b} ${HARMONY.again} ${HARMONY.last}`;

const tune = score({
  bpm: 126, swing: 0.6, humanize: 0.15, bars: 29,
  effects: [reverb({ size: 0.4, mix: 0.13 }), compressor({ threshold: -14, ratio: 2.5, makeup: 2 })],
  tracks: [
    { name: 'marimba', instrument: 'marimba', volume: 1, play: join(melody(INTRO, eighths), tuneA, rest(32), tuneAgain, tuneLast, rest(4)) },
    { name: 'bells', instrument: 'musicBox', volume: 0.31, pan: 0.25, play: transpose(join(melody(INTRO, eighths), rest(16), melody(`${A2} | C5:1.5 ~:2.5`, eighths), rest(32), tuneAgain, tuneLast, rest(4)), 12) },
    { name: 'whistle', instrument: 'whistle', volume: 0.6, pan: -0.15, effects: [reverb({ size: 0.5, mix: 0.18 })], play: join(rest(8), rest(12), melody('~:2 B5 D6 F6 D6', eighths), rest(16), melody(B, eighths), rest(16), tuneLast, rest(4)) },
    { name: 'flute', instrument: 'flute', volume: 0.39, pan: 0.2, play: join(rest(40), melody('A4:4 A4:4 G4:4 G4:4 F4:4 F4:4 E4:4 F#4:2 F4:2'), rest(16), melody(UNDER, eighths), button('A4 D5 F#5', 'G4 A4 C#5', 'A4 D5 F#5'), rest(4)) },
    { name: 'ukulele', instrument: 'guitar', volume: 0.6, pan: -0.4, play: join(strum(HARMONY.intro, 'x.xox.xo'), strum(HARMONY.a, 'x.Xox.Xo'), strum(HARMONY.b, 'x.x.x.x.', 0.5), strum(HARMONY.again, 'x.Xox.Xo'), strum(HARMONY.last, 'x.Xox.Xo', 0.7), strum(HARMONY.ending, 'xx', 0.7), button('D4 F#4 A4 D5', 'E4 G4 A4 C#5'), rest(4)) },
    { name: 'piano', instrument: 'piano', volume: 0.38, pan: 0.4, play: join(offbeats(ALL), chords(HARMONY.ending, { octave: 3, voicing: 'smooth', rhythm: 'x.', velocity: 0.7 }), button('D3 A3 D4 F#4', 'A2 G3 C#4 E4', 'D3 A3 D4 F#4'), rest(4)) },
    { name: 'harp', instrument: 'harp', volume: 0.93, pan: 0.3, play: join(rest(40), arpeggio(HARMONY.b, { octave: 4, pattern: 'updown', step: 0.5, velocity: 0.6 }), rest(44)) },
    { name: 'strings', instrument: 'strings', volume: 0.3, play: join(rest(40), sustained(HARMONY.b, 3), rest(16), sustained(HARMONY.last), sustained(HARMONY.ending), button('D4 F#4 A4', 'C#4 E4 G4', 'D4 F#4 A4 D5'), rest(4)) },
    { name: 'brass', instrument: 'brass', volume: 0.32, pan: -0.2, play: join(rest(86), melody('A3 C#4 E4 G4', eighths), chords(HARMONY.last, { octave: 3, voicing: 'smooth', rhythm: 'x...', velocity: 0.75, legato: 0.8 }), chords(HARMONY.ending, { octave: 3, voicing: 'smooth', rhythm: 'x.', velocity: 0.8 }), button('D3 A3 D4 F#4', 'A3 C#4 E4 G4', 'D3 A3 D4 F#4 A4'), rest(4)) },
    { name: 'bass', instrument: 'bassGuitar', volume: 1.2, play: join(melody(LOW, { step: 1, velocity: 0.9 }), rest(4)) },
    { name: 'drums', volume: 0.45, kit: { hat: { level: 0.55 }, ride: { level: 0.5 }, shaker: { level: 0.5 }, snare: { level: 0.8 } }, play: groove }
  ]
});

// ---- the cast ----

const find = (parts: Record<string, PartSpec>, name: string): PartSpec | undefined => {
  for (const [key, part] of Object.entries(parts)) {
    if (key === name) return part;
    const inside = part.parts && find(part.parts, name);
    if (inside) return inside;
  }
  return undefined;
};
// A child of the band: a character with something in its hands, and perhaps something worn on its front
function player(name: string, look: CharacterLook, held: { handR?: PartSpec; handL?: PartSpec; front?: PartSpec }, play: (time: number) => Pose, phase = 0.25) {
  const parts = characterParts(look);
  for (const hand of ['handL', 'handR'] as const) if (held[hand]) { const part = find(parts, hand)!; part.parts = { ...part.parts, [`${hand} thing`]: held[hand]! }; }
  if (held.front) { const { legL, legR, ...rest } = parts.body.parts!; parts.body.parts = { legL, legR, front: held.front, ...rest }; }
  return puppet(parts, {
    style: PAPER, name,
    pose: [
      waddle({ pace: 1 / BEAT, tilt: 4, hop: 14, phase }), blink({ seed: name }), swing('head', { rotate: 4, period: BEAT * 2 }), () => moods.happy,
      // they sing along while the tune plays, and wave when it is time to go
      time => ({ mouth: { look: time > T.tune && time < T.iris && beats(time) % 1 < 0.5 ? 'open' : 'smile' } }),
      time => (time > T.bye ? { armR: { rotate: -140 + 20 * Math.sin(time * 9) }, armL: { rotate: 140 + 20 * Math.sin(time * 9) }, all: { move: [0, -20 * Math.abs(Math.sin(Math.PI * beats(time)))] } } : play(time))
    ]
  });
}
const wood = '#b9814f', cream = '#fff8e7';
const mallet: PartSpec = { cuts: [{ shape: move(box(9, 56, 4), 0, 26), fill: wood }, { shape: move(oval(26), 0, 58), fill: cream }] };
const maraca = (color: string): PartSpec => ({ cuts: [{ shape: move(box(9, 40, 4), 0, 18), fill: wood }, { shape: move(oval(42, 54), 0, 58), fill: color }, { shape: move(box(40, 8), 0, 58), fill: cream }] });
const pennant = (color: string): PartSpec => ({ cuts: [{ shape: move(box(8, 150, 4), 0, 60), fill: wood }, { shape: polygon([[4, 80], [90, 106], [4, 132]]), fill: color }] });
const drum: PartSpec = { at: [0, -118], cuts: [{ shape: oval(150), fill: '#e5484d' }, { shape: oval(116), fill: cream }, { shape: star(5, 34), fill: '#ffd43b' }] };

const pim = player('pim', { height: 250, head: 'wide', hair: 'curly', hairColor: '#7c2d12', top: '#f08c00', body: 'shirt', eyes: 'dots', nose: 'dot', legs: '#1c7ed6' }, { handL: mallet, handR: mallet, front: drum },
  time => { const s = Math.sin(Math.PI * beats(time)); return { armR: { rotate: 26 + 30 * Math.max(0, s) }, armL: { rotate: -26 - 30 * Math.max(0, -s) } }; });
const dot = player('dot', { height: 195, head: 'wide', hair: 'curly', hairColor: '#f59e0b', hat: 'party', hatColor: '#1c7ed6', top: '#9c36b5', body: 'shirt', eyes: 'dots', nose: 'dot', legs: '#e5484d', skin: '#f3d2b3' }, { handR: pennant('#2f9e44') },
  time => ({ armR: { rotate: -150 + 18 * Math.sin(Math.PI * beats(time)) }, armL: { rotate: 16 + 10 * Math.sin(Math.PI * beats(time)) } }), 0.75);
const pomelo = player('pomelo', { height: 235, hair: 'bun', hairColor: '#2b2350', top: '#e64980', eyes: 'dots', nose: 'dot', legs: '#2f9e44', skin: '#c68a5e' }, { handL: maraca('#ffd43b'), handR: maraca('#1c7ed6') },
  time => ({ armR: { rotate: -116 + 17 * Math.sin(Math.PI * 4 * beats(time)) }, armL: { rotate: 116 + 17 * Math.sin(Math.PI * 4 * beats(time) + 1.6) } }));
const grandpa = player('grandpa glue', { height: 310, head: 'oval', hair: 'short', hairColor: '#e9ecef', hat: 'top', hatColor: '#2b2350', hatBand: '#e5484d', beard: true, glasses: true, body: 'coat', top: '#1c7ed6', trim: '#ffd43b', legs: '#4a3f7a', skin: '#e9b995' },
  { handR: { shape: move(box(7, 96, 3), 0, 44), fill: cream } },
  time => ({ armR: { rotate: -92 - 44 * Math.abs(Math.sin(Math.PI * beats(time))) }, armL: { rotate: 22 } }), 0.75);

const fur = '#c98a4b', dark = '#3b2a20';
const dog = puppet({
  body: {
    shape: move(oval(150, 150), 0, -75), fill: fur,
    parts: {
      tail: { behind: true, at: [58, -44], rotate: -125, shape: limb(88, 26, 12), fill: '#a86f38' },
      belly: { shape: move(oval(84, 98), 0, -60), fill: '#f1d3a8' },
      pawL: { shape: move(oval(48, 30), -40, -12), fill: '#a86f38' }, pawR: { shape: move(oval(48, 30), 40, -12), fill: '#a86f38' },
      head: {
        at: [0, -152],
        cuts: [{ shape: oval(150, 128), fill: fur }, { shape: move(oval(86, 62), 0, 26), fill: '#f1d3a8' }, { shape: move(oval(34, 24), 0, 8), fill: dark }, { shape: move(oval(15), -32, -18), fill: dark }, { shape: move(oval(15), 32, -18), fill: dark }],
        parts: {
          tongue: { at: [0, 38], shape: move(box(24, 34, 11), 0, 12), fill: '#f06595' },
          earL: { at: [-60, -40], rotate: 16, shape: limb(86, 44, 34), fill: '#8a5a2b' }, earR: { at: [60, -40], rotate: -16, shape: limb(86, 44, 34), fill: '#8a5a2b' }
        }
      }
    }
  }
}, {
  style: PAPER, name: 'dog',
  pose: [waddle({ pace: 1 / BEAT, tilt: 5, hop: 20, phase: 0.25 }), time => { const up = Math.abs(Math.cos(Math.PI * beats(time))); return { tail: { rotate: Math.sin(time * 17) * 24 }, earL: { rotate: 14 * up }, earR: { rotate: -14 * up }, head: { rotate: 6 * Math.sin(Math.PI * beats(time)) } }; }]
});
const down = '#fffdf5', bill = '#f08c00';
const duck = puppet({
  body: {
    shape: move(oval(128, 112), 0, -70), fill: down,
    parts: {
      footL: { behind: true, shape: move(oval(46, 20), -26, -6), fill: bill }, footR: { behind: true, shape: move(oval(46, 20), 26, -6), fill: bill },
      wingL: { at: [-54, -88], rotate: 14, shape: limb(66, 40, 22), fill: '#ece5d3' }, wingR: { at: [54, -88], rotate: -14, shape: limb(66, 40, 22), fill: '#ece5d3' },
      head: {
        at: [0, -146],
        cuts: [{ shape: oval(98), fill: down }, { shape: move(oval(13), -22, -10), fill: dark }, { shape: move(oval(13), 22, -10), fill: dark }],
        parts: {
          hat: { at: [0, -40], cuts: [{ shape: polygon([[-30, 0], [30, 0], [0, -72]]), fill: '#9c36b5' }, { shape: move(box(60, 10, 4), 0, -3), fill: '#ffd43b' }, { shape: move(oval(18), 0, -74), fill: '#ffd43b' }] },
          beak: { at: [0, 16], looks: { shut: [{ shape: oval(58, 24), fill: bill }], open: [{ shape: oval(60, 40), fill: bill }, { shape: oval(38, 18), fill: '#a61e4d' }] } }
        }
      }
    }
  }
}, {
  style: PAPER, name: 'duck',
  pose: [waddle({ pace: 1 / BEAT, tilt: 7, hop: 24 }), time => { const up = Math.abs(Math.sin(Math.PI * beats(time))); return { beak: { look: time > T.tune && beats(time) % 1 < 0.4 ? 'open' : 'shut' }, wingL: { rotate: 34 * up }, wingR: { rotate: -34 * up } }; }]
});

// ---- the hillside ----

const sun = puppet({
  spikes: { shape: star(16, 172, 126), fill: '#ffd43b' },
  face: { cuts: [
    { shape: oval(214), fill: '#fcc419' }, { shape: move(oval(36, 24), -62, 28), fill: '#ff922b' }, { shape: move(oval(36, 24), 62, 28), fill: '#ff922b' },
    { shape: move(oval(18, 26), -34, -16), fill: '#7c4a03' }, { shape: move(oval(18, 26), 34, -16), fill: '#7c4a03' }, { shape: move(crescent(74, 24, 9), 0, 22), fill: '#7c4a03' }
  ] }
}, { style: PAPER, name: 'sun', pose: time => ({ spikes: { rotate: time * 10 }, face: { rotate: Math.sin(time * 1.3) * 5 } }) });

const drifting = (seed: number, x: number, y: number, width: number, speed: number) =>
  layer(cut(cloud(width, width * 0.36, { seed }), { fill: '#ffffff', style: PAPER, name: `cloud ${seed}` }), { position: held(time => [((x + time * speed + 400) % (W + 800)) - 400, y] as Vec2), anchor: [0.5, 1] });
const balloon = (index: number, x: number, color: string, delay: number) => layer(
  puppet({
    string: { shape: 'M-2 0C-14 40 12 80 -2 130L2 130C16 80 -10 40 2 0Z', fill: '#8a5a2b' },
    skin: { cuts: [{ shape: move(oval(84, 104), 0, -56), fill: color }, { shape: polygon([[-9, 4], [9, 4], [0, -10]]), fill: color }, { shape: move(oval(14, 26), -18, -74), fill: 'rgba(255, 255, 255, 0.55)' }] }
  }, { style: PAPER, name: `balloon ${index}`, pose: time => ({ all: { rotate: Math.sin(time * 1.1 + index) * 5 } }) }),
  { position: held(time => [x + Math.sin(time * 0.9 + index) * 26, 1250 - ((time + delay) % 16) * 100] as Vec2) }
);
const bird = (name: string, color: string, y: number, lead: number) => layer(puppet({
  body: { shape: oval(54, 30), fill: color, parts: {
    wingL: { at: [-6, -4], shape: polygon([[0, 0], [-60, -26], [-22, 10]]), fill: color }, wingR: { at: [6, -4], shape: polygon([[0, 0], [60, -26], [22, 10]]), fill: color },
    beak: { shape: polygon([[22, -5], [44, 1], [22, 7]]), fill: bill }
  } }
}, { style: PAPER, name, pose: time => ({ wingL: { rotate: Math.sin(time * 14) * 32 }, wingR: { rotate: -Math.sin(time * 14) * 32 } }) }),
{ position: held(time => [((time * 150 + lead) % 2400) - 240, y + Math.sin(time * 2 + lead) * 26] as Vec2) });
const house = (name: string, wall: string, roof: string) => puppet({
  wall: { shape: move(box(280, 210), 0, -105), fill: wall, parts: {
    roof: { shape: polygon([[-175, -200], [0, -330], [175, -200]]), fill: roof },
    door: { shape: move(box(64, 120, 6), -60, -60), fill: '#7a4a2b' },
    window: { cuts: [{ shape: move(box(76, 76), 62, -120), fill: '#dbeafe' }, { shape: move(box(76, 7), 62, -120), fill: roof }, { shape: move(box(7, 76), 62, -120), fill: roof }] }
  } }
}, { style: PAPER, name });
const tree = (name: string, seed: number, leaves: string) => puppet({
  trunk: { shape: move(box(38, 190, 8), 0, -95), fill: '#7c4a21', parts: { crown: { at: [0, -180], shape: move(blob(108, { seed, lumps: 8, rough: 0.16 }), 0, -70), fill: leaves } } }
}, { style: PAPER, name, pose: swing('crown', { rotate: 3, period: 4, phase: seed / 7 }) });
const flower = (index: number, x: number, y: number, tall: number) => {
  const made = puppet({
    stem: { shape: move(box(8, tall, 3), 0, -tall / 2), fill: '#2f7d3f', parts: {
      leaf: { at: [0, -tall * 0.4], rotate: -50, shape: limb(30, 16, 4), fill: '#3f9a50' },
      bloom: { at: [0, -tall], cuts: [{ shape: star(7, 30, 17), fill: PARTY[index % PARTY.length] }, { shape: oval(20), fill: '#ffd43b' }] }
    } }
  }, { style: PAPER, name: `flower ${index}`, pose: [swing('stem', { rotate: 6, period: BEAT * 4, phase: index * 0.17 }), time => ({ bloom: { rotate: time * 20 + index * 40 } })] });
  return layer(made, { position: [x, y], anchor: made.ground });
};
// flags on a string, hung from corner to corner
const FLAGS = 15, sag = (x: number) => 78 * (1 - (x / 930) ** 2);
const bunting = puppet({
  string: { shape: `M-930 0${Array.from({ length: 31 }, (_, i) => { const x = -930 + i * 62; return `L${x} ${sag(x).toFixed(1)}`; }).join('')}${Array.from({ length: 31 }, (_, i) => { const x = 930 - i * 62; return `L${x} ${(sag(x) + 6).toFixed(1)}`; }).join('')}Z`, fill: '#8a5a2b' },
  ...Object.fromEntries(Array.from({ length: FLAGS }, (_, i) => { const x = -868 + i * 124; return [`flag ${i}`, { at: [x, sag(x) + 3] as Vec2, shape: polygon([[-34, 0], [34, 0], [0, 72]]), fill: PARTY[i % PARTY.length] }]; }))
}, { style: PAPER, name: 'bunting', pose: time => Object.fromEntries(Array.from({ length: FLAGS }, (_, i) => [`flag ${i}`, { rotate: Math.sin(time * 2.4 + i * 0.9) * 8 }])) });

// Confetti: paper squares tumbling down, moved on twos like everything else. `share` is how much of it there is
const confetti = (share: (time: number) => number) => paint((ctx, frame) => {
  const time = Math.floor(frame.time * 12) / 12, amount = share(time);
  for (let i = 0; i < 70; i++) {
    if ((i * 0.618034) % 1 >= amount) continue;
    const speed = 90 + ((i * 53) % 90), x = ((i * 0.381966) % 1) * W + Math.sin(time * 1.3 + i) * 46, y = ((time * speed + i * 157) % (H + 140)) - 70, size = 13 + (i % 4) * 4;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(time * (1.5 + (i % 3)) + i);
    ctx.scale(1, Math.cos(time * 3.1 + i * 1.7));
    ctx.fillStyle = PARTY[i % PARTY.length];
    ctx.fillRect(-size / 2, -size / 2, size, i % 2 ? size : size * 0.6);
    ctx.restore();
  }
}, { size: [W, H] });

// ---- the credits, on a sign ----

const SIGN: Vec2 = [1040, 530];
const playful = { preset: 'playful' as const, font: round, role: { color: '#ffffff', plate: PARTY, scale: 0.5, tracking: 0.16 } };
const IN = 0.4, OUT = 0.25, GAP = 0.15, STAGGER = 0.08;
// a page for every two bars of the tune (three for the voices), so each arrives on a downbeat
const popping = (bars: number) => ({
  size: SIGN, transition: 'pop' as const, stagger: STAGGER, in: IN, out: OUT, gap: GAP, bob: 4, fill: 0.94,
  hold: (page: { lines: number }) => bars * BAR - IN - OUT - GAP - STAGGER * (page.lines - 1)
});
const makers = cards([
  credit('Created by', 'Juniper Okonjo'),
  credit('Directed by', 'Bastian Lindqvist'),
  credit('Written by', 'Marigold Tanaka', 'Felix Abara'),
  credit('Songs by', 'The Jellybean Jug Band')
], { ...popping(2), style: { ...playful, size: 70 } });
const voices = cards([
  heading('With the voices of'),
  roles({ Pim: 'Wren Halloway', Pomelo: 'Tavi Castellanos', Dot: 'Posy Achebe', 'Grandpa Glue': 'Barnaby Marwick', 'The Narrator': 'Huxley Pembroke' }, { layout: 'split' })
], { ...popping(3), style: { ...playful, size: 50 } });
const rolling = crawl([
  heading('Paper Cutting'),
  names(['Ottilie Fenwick', 'Rafferty Oduya', 'Linnea Sato', 'Caspian Mbeki'], { columns: 2 }),
  heading('Puppeteers'),
  names(['Tallulah Greer', 'Ignatius Park', 'Mabel Okoro', 'Dashiell Yoon', 'Fenella Cruz', 'Sunny Abiodun'], { columns: 2 }),
  heading('Making Things Run'),
  roles({ Producer: 'Clementine Osei', Editor: 'Jonty Varga', Sound: 'Winifred Lau', 'Glue Sticks': 'Bertie Adeyemi', Snacks: 'Nell Kowalski' }, { layout: 'split' }),
  song('The Paper Parade Song', 'Words and music by The Jellybean Jug Band'),
  note('Thank you to every grown-up who reads the credits out loud.', { width: 0.8 })
], { size: SIGN, style: { ...playful, size: 42 }, duration: T.bye - T.roll, fade: 70 });

// The sign: a board on two ropes, stitched round its edge, with the credits on its paper. It is a picture of its
// own, so that it comes down, swings and goes up again in one piece.
const stitched = { ...styles.paper, line: { width: 4, color: cream, dash: [16, 12], inset: 15 } };
const sign = composition({
  size: [1260, 860], fps: FPS,
  layers: [
    layer(cut(box(12, 190, 5), { fill: '#8a5a2b', style: PAPER, name: 'rope' }), { position: [230, 95] }),
    layer(cut(box(12, 190, 5), { fill: '#8a5a2b', style: PAPER, name: 'rope 2' }), { position: [1030, 95] }),
    layer(cut(box(1200, 664, 64), { fill: '#f76707', style: stitched, name: 'board' }), { position: [630, 502] }),
    layer(cut(box(1104, 568, 40), { fill: cream, style: PAPER, name: 'paper' }), { position: [630, 502] }),
    ...[[84, 222], [1176, 222], [84, 782], [1176, 782]].map(([x, y], i) => layer(cut(star(5, 40), { fill: '#ffd43b', style: PAPER, name: `star ${i}` }), { position: [x, y] as Vec2, rotation: held(time => Math.sin(time * 3 + i * 1.6) * 14) })),
    layer(makers, { position: [630, 502], start: T.pages }), layer(voices, { position: [630, 502], start: T.pages + 8 * BAR }), layer(rolling, { position: [630, 502], start: T.roll })
  ]
});
const signAt = (time: number) => -158 - 1000 * (1 - easeOutBack(clamp((time - T.sign) / 0.95))) - 1000 * easeInCubic(clamp((time - T.bye + 0.15) / 0.6));

// ---- the logo, and the goodbye ----

// Words in the show's lettering: fat letters, each its own color, cut out with a white edge; they spring up one
// after another and go on bobbing in time
const lettering = (words: string, size: number, y: number, first: number, start: number, length: number): LayerLike => layer(
  text(words, {
    font: chunky, size, fill: '#ffffff', letterSpacing: size * 0.03,
    each: (unit, time) => {
      const n = unit.index + first, p = clamp((time - n * 0.05) / 0.4);
      return { scale: p > 0 ? 0.2 + 0.8 * easeOutBack(p) : 0, opacity: clamp(p * 4), rotation: (n % 2 ? 4 : -4) + Math.sin(time * 5 + n) * 2.5, offset: [0, Math.sin(Math.PI * beats(time) + n * 0.7) * 7], fill: PARTY[n % PARTY.length] };
    }
  }),
  { position: [W / 2, y], start, duration: length, exit: pop({ duration: 0.25 }), effects: [stroke({ width: 13, color: '#ffffff' }), dropShadow({ x: 0, y: 12, blur: 0, color: 'rgba(43, 35, 80, 0.3)' })] }
);
const burst = (start: number, length: number, y: number): LayerLike =>
  layer(rays({ size: [1700, 1700], count: 16, width: 0.5, length: 0.62, rotation: time => time * 14, fill: 'rgba(255, 255, 255, 0.34)' }), { position: [W / 2, y], start, duration: length, enter: fade({ duration: 0.4 }), exit: fade({ duration: 0.3 }) });

// the studio's mark: a paper boat
const boat = paint(ctx => {
  ctx.fillStyle = '#1c7ed6';
  ctx.beginPath(); ctx.moveTo(20, 96); ctx.lineTo(240, 96); ctx.lineTo(196, 142); ctx.lineTo(64, 142); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e5484d';
  ctx.beginPath(); ctx.moveTo(126, 8); ctx.lineTo(126, 86); ctx.lineTo(56, 86); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(138, 30); ctx.lineTo(196, 86); ctx.lineTo(138, 86); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2b2350';
  ctx.textAlign = 'center';
  ctx.font = `700 40px ${round}`; ctx.fillText('paperboat', 130, 190);
  ctx.font = `600 20px ${round}`; ctx.letterSpacing = '6px'; ctx.fillText('STUDIOS', 133, 220);
}, { size: [260, 230] });
// the picture closes to a dot on the duck, as cartoons end
const iris = paint((ctx, frame) => {
  const radius = 1500 * (1 - easeInOutCubic(clamp(frame.time / 0.75)));
  ctx.fillStyle = '#ffd43b';
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  if (radius > 1) ctx.arc(1000, 905, radius, 0, Math.PI * 2, true);
  ctx.fill('evenodd');
}, { size: [W, H] });

// ---- all of it ----

// each of the band comes in from its side of the hill, a little after the one before
const marching = (home: Vec2, from: number, delay: number) => held(time => [home[0] + (from - home[0]) * (1 - easeOutCubic(clamp((time - delay) / 1.5))), home[1]] as Vec2);
const far = [house('cottage', '#ffe8cc', '#e5484d'), house('house', '#d0ebff', '#4a3f7a'), tree('oak', 3, '#3f8f54'), tree('elm', 5, '#57a862'), tree('ash', 8, '#4c9a5d')];

export default composition({
  size: [W, H], fps: FPS, duration: T.end,
  layers: [
    solid(linearGradient(['#7cc7f2', '#c9ecf7', '#e3f6e9'])),
    layer(rays({ size: [2600, 2600], count: 14, width: 0.42, rotation: time => time * 3, fill: 'rgba(255, 255, 255, 0.2)' }), { position: [1720, 150] }),
    layer(sun, { position: [1720, 150] }),
    burst(0.3, T.sign - 0.5, 330), burst(T.bye + 0.45, T.iris - T.bye, 330),
    drifting(3, 180, 250, 330, 14), drifting(5, 1320, 150, 250, 9), drifting(8, 760, 470, 290, 19), drifting(11, 1700, 420, 210, 12),
    bird('bluebird', '#1c7ed6', 250, 0), bird('robin', '#e5484d', 360, 1300),
    balloon(1, 140, '#e5484d', 3), balloon(2, 1790, '#1c7ed6', 9), balloon(3, 300, '#f08c00', 11), balloon(4, 1650, '#9c36b5', 0), balloon(5, 60, '#2f9e44', 7),
    layer(bunting, { position: [W / 2, -4], anchor: [0.5, 0] }),
    layer(cut(hill(1800, 330, -0.3), { fill: '#a5d8a2', style: PAPER, name: 'far hill' }), { position: [330, 960], anchor: [0.5, 1] }),
    layer(cut(hill(2100, 300, 0.4), { fill: '#93cf96', style: PAPER, name: 'far hill 2' }), { position: [1560, 980], anchor: [0.5, 1] }),
    layer(far[0], { position: [150, 742], anchor: far[0].ground, scale: 0.42 }), layer(far[2], { position: [46, 770], anchor: far[2].ground, scale: 0.5 }), layer(far[3], { position: [300, 752], anchor: far[3].ground, scale: 0.4 }),
    layer(far[1], { position: [1790, 770], anchor: far[1].ground, scale: 0.42 }), layer(far[4], { position: [1890, 800], anchor: far[4].ground, scale: 0.5 }),
    layer(cut(hill(1900, 190, 0.2), { fill: '#7fc288', style: PAPER, name: 'near hill' }), { position: [900, 1000], anchor: [0.5, 1] }),
    layer(cut(box(2000, 250), { fill: '#63ad6c', style: PAPER, name: 'ground' }), { position: [W / 2, 1075] }),
    layer(cut('M700 1090C800 1010 1010 1000 990 950C975 915 1080 880 1110 858L1150 858C1140 890 1060 920 1090 960C1140 1020 1130 1040 1230 1090Z', { fill: '#f3e2b3', style: PAPER, name: 'path' }), { position: [965, 974] }),
    ...[[90, 968], [330, 1002], [596, 960], [850, 990], [1150, 972], [1420, 1004], [1560, 962], [1838, 990]].map(([x, y], i) => flower(i, x, y, 58 + (i % 3) * 14)),
    ...[[220, 962], [470, 952], [1010, 944], [1290, 958], [1700, 950]].map(([x, y], i) => layer(cut(spikes(66, 34, 5), { fill: '#4f9a5a', style: PAPER, name: `grass ${i}` }), { position: [x, y] as Vec2, anchor: [0.5, 1] })),
    layer(confetti(time => (time < T.sign ? 1 : time > T.bye ? 1 : 0.35)), { opacity: 0.95 }),
    layer(sign, { position: held(time => [W / 2, signAt(time)] as Vec2), anchor: [0.5, 0], rotation: held(time => Math.sin(time * 1.5) * 1.1 + 5 * Math.sin(time * 9) * (1 - clamp((time - T.sign - 0.6) / 1.2))) }),
    layer(grandpa, { position: marching([1700, 1020], W + 300, 0.2), anchor: grandpa.ground }),
    layer(pim, { position: marching([215, 1022], -300, 0.2), anchor: pim.ground }),
    layer(pomelo, { position: marching([1380, 1034], W + 300, 0.7), anchor: pomelo.ground }),
    layer(dog, { position: marching([520, 1040], -300, 0.7), anchor: dog.ground }),
    layer(dot, { position: marching([780, 1052], -300, 1.2), anchor: dot.ground }),
    layer(duck, { position: marching([1080, 1056], W + 300, 1.2), anchor: duck.ground }),
    ...[[30, 1096], [1900, 1100], [1240, 1104], [640, 1100]].map(([x, y], i) => flower(i + 3, x, y, 120)),
    lettering('Pim & Pomelo’s', 122, 232, 0, 0.5, T.sign - 0.75),
    lettering('PAPER PARADE', 196, 404, 5, 0.85, T.sign - 1.1),
    lettering('See you next time!', 150, 330, 2, T.bye + 0.6, T.iris - T.bye - 0.2),
    layer(confetti(time => (time < T.sign - 0.4 ? 0.5 : time > T.bye ? 0.6 : 0)), {}),
    layer(iris, { start: T.iris }),
    layer(rays({ size: [2400, 2400], count: 18, width: 0.5, rotation: time => time * 8, fill: 'rgba(255, 255, 255, 0.4)' }), { position: [W / 2, 500], start: T.mark, enter: fade({ duration: 0.3 }) }),
    layer(boat, { position: [W / 2, 500], scale: 2.3, start: T.mark, enter: pop({ duration: 0.45, ease: easeOutBack }) }),
    layer(text('© 2026 Paperboat Studios', { font: round, weight: 500, size: 26, fill: '#4a3f7a' }), { position: [W / 2, 1010], start: T.mark + 0.3, enter: fade({ duration: 0.4 }) }),
    layer(tune, { volume: 0.62 }),
    layer(sfx.whoosh({ duration: 0.7 }), { start: T.sign, volume: 0.35 }), layer(sfx.whoosh({ duration: 0.5 }), { start: T.bye - 0.1, volume: 0.3 }),
    ...[0, 2, 4, 6, 8].map(bars => layer(sfx.pop(), { start: T.pages + bars * BAR + 0.05, volume: 0.5 })),
    layer(sfx.chime(), { start: T.mark, volume: 0.45 })
  ]
});
