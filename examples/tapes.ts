// Blank tapes: six sleeves for video cassettes that never existed, in the manner of the 1980s, each brought to life
// on the beat of a score the synthesizer plays. Nothing here is a file: the pictures are drawn with the Canvas API
// (lib/sleeves.ts), the music is `song`.
//
// There are no cuts. Across every bar line where one sleeve gives way to the next, something of the first turns
// into something of the second (the core's `morph`): the label on the cassette pulls out into the stripes, the stripes
// bend round into the bands of a sun, the sun folds up into a wire shape and its reflection becomes the floor
// beneath it, the shape opens into blocks, the blocks unroll into rings, the rings break into a field of dots,
// and the field steps back onto a shelf beside the others.
//
//   npx tenvideo render examples/tapes.ts
//   npx tenvideo render examples/tapes.ts --set bpm=112 --set title="HOME TAPING"
//
// 854×480 at 30 frames a second, H.264 and AAC in an MP4: plays anywhere.
//
// Every part is exported, with its values as options, to use in another script (remix.ts does):
//
//   import { blankTapes, reel, shelf, tapeScore } from './tapes.ts';
//   import { spektra, vektor } from './lib/sleeves.ts';
//   blankTapes({ sleeves: [options => spektra({ ...options, brand: 'AURORA' }), vektor] })
//
// The sleeves can be any of them in any order: what turns into what is worked out from what each is made of.
import { composition, easeInOutCubic, fade, layer, morph, paint, pop, sequence, settledBy, solid, tween, type Composition, type Layer, type MorphPair, type SequenceItem, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import { arpeggio, bass, chords, chorus, delay, drums, join, melody, repeat, rest, reverb, sfx, song, stack, type SynthSource } from '@tensorworks-net/tenvideo-synth';
import { cassette } from './lib/cassette.ts';
import { print, progress } from './lib/draw.ts';
import { halcyon, kubik, orbital, SLEEVE, sleevePairs, sonar, spektra, vektor, type Sleeve, type SleeveMaker } from './lib/sleeves.ts';

// ---- the music: seventeen bars --------------------------------------------------------------------------------------
export interface TapeScoreOptions {
  bpm?: number;            // Default 100
  name?: string;
  fadeOut?: number;        // seconds. Default 1.2
}
// Two bars alone, twelve with the band (a new sleeve every two), two to close, and a last chord
export function tapeScore({ bpm = 100, name = 'blank tapes', fadeOut = 1.2 }: TapeScoreOptions = {}): SynthSource {
  const round = 'Fmaj7 Em7 Dm7 G7 Cmaj7 Am7 Dm7 G7';              // eight bars, played twice
  const fromBar2 = `Dm7 G7 Cmaj7 Am7 Dm7 G7 ${round}`;            // what the band plays: bars 2 to 15
  const fromBar4 = `Cmaj7 Am7 Dm7 G7 ${round}`;
  const tune = `
    A5:1 C6:1 E6:1.5 D6 | B5:1 G5:1 E5:2    | F5:1 A5:1 C6:1.5 B5 | B5:1.5 A5 G5:2 |
    E5:1 G5:1 B5:1.5 C6 | A5:1 E5:1 C5:2    | D5:1 F5:1 A5:1 C6:1 | B5:1.5 D6 G6:2 | E6:4`;
  const beat = { kick: 'x.......x.x.....', hat: 'x.o.x.o.x.o.x.o.' };
  const light = drums(beat);
  const full = drums({ ...beat, snare: '....x.......x...', openHat: '..............x.', shaker: '..x...x...x...x.' });
  const fill = drums({ kick: 'x.......x.......', hat: 'x.o.x.o.........', snare: '....x.........xx', tomHigh: '........xx......', tomMid: '..........xx....', tomLow: '............xx..' });
  const crash = drums({ crash: 'x...............' });
  const ending = drums({ crash: 'x...............', kick: 'x...............' });
  return song({
    bpm,
    bars: 17,
    tracks: [
      { name: 'pad', instrument: 'pad', play: chords(`${round} ${round} Cmaj9`, { voicing: 'smooth' }), volume: 0.45, loop: false },
      { name: 'bells', instrument: 'bell', play: melody('A5 C6 E6:3 | G5 B5 D6:3', { step: 0.5, velocity: 0.6 }), volume: 0.5, loop: false,
        effects: [delay({ beats: 0.75, feedback: 0.4, mix: 0.35, pingPong: true })] },
      { name: 'keys', instrument: 'electricPiano', play: join(rest(8), chords(fromBar2, { octave: 4, voicing: 'smooth', rhythm: 'x__x__x_' }), chords('Cmaj9', { octave: 4 })), volume: 0.7, loop: false,
        effects: [chorus()] },
      { name: 'bass', instrument: 'bass', play: join(rest(8), bass(fromBar2, { rhythm: 'x__x_o5_' }), bass('C')), volume: 0.8, loop: false },
      { name: 'arpeggio', instrument: 'pluck', play: join(rest(16), arpeggio(fromBar4, { step: 0.25, octaves: 2, pattern: 'updown' })), volume: 0.4, pan: 0.35, loop: false,
        effects: [delay({ beats: 0.75, feedback: 0.3, mix: 0.25, pingPong: true })] },
      { name: 'answers', instrument: 'vibraphone', play: join(rest(16), melody('~:2 G5 E5 C6:1 | ~:2 E5 C5 A5:1 | ~:2 F5 D5 A5:1 | ~:2 D5 B4 G5:1', { step: 0.5 })), volume: 0.6, pan: -0.3, loop: false },
      { name: 'lead', instrument: 'lead', play: join(rest(32), melody(tune, { step: 0.5 })), volume: 0.55, loop: false,
        effects: [delay({ beats: 0.5, feedback: 0.25, mix: 0.2 })] },
      // the drums come in with the first sleeve, fill into the second half and into the end
      { name: 'drums', play: join(rest(8), stack(light, crash), light, stack(full, crash), full, full, fill, stack(full, crash), repeat(full, 6), fill, ending), volume: 0.75, loop: false }
    ],
    effects: [reverb({ size: 0.45, mix: 0.14 })]
  }, { name, fadeOut });
}

// ---- the reel: one picture turning into the next -------------------------------------------------------------------
export interface ReelOptions {
  bpm?: number;            // Default 100
  firstBeats?: number;     // how long the opening has to itself. Default 8
  beatsEach?: number;      // …and each sleeve, from one bar line to the next. Default 8
  morphBeats?: number;     // how long one takes to turn into the next, half of it either side of the bar line. Default 2
  // which parts of one turn into which of the next. Default: lib/sleeves.ts's `pairings`, or by their heroes
  pairsFor?: (from: Sleeve, to: Sleeve) => MorphPair[];
}
// A sequence: the opening, then each sleeve, with a morph across every join. The joins fall on bar lines when the
// sequence starts on one. Also returned: how far into itself the last sleeve is when the sequence ends, for
// whatever carries on from it.
export function reel(opening: Sleeve, makers: SleeveMaker[], { bpm = 100, firstBeats = 8, beatsEach = 8, morphBeats = 2, pairsFor = sleevePairs }: ReelOptions = {}): { clips: Source; lastElapsed: number } {
  const beat = 60 / bpm, lead = morphBeats / 2, items: SequenceItem[] = [layer(opening, { duration: (firstBeats + lead) * beat })];
  let before = opening, lastElapsed = 0;
  makers.forEach((make, n) => {
    // (one is made only to ask what it is made of; then the real one, with what is morphed into already in place)
    const pairs = pairsFor(before, make()), made = make({ bpm, settled: settledBy(pairs) });
    lastElapsed = (beatsEach + (n === makers.length - 1 ? lead : morphBeats)) * beat;
    items.push(morph({ pairs, duration: morphBeats * beat }), layer(made, { duration: lastElapsed }));
    before = made;
  });
  return { clips: sequence(items, { size: SLEEVE }), lastElapsed };
}

// ---- the end: sleeves on a shelf, still moving ---------------------------------------------------------------------
export interface ShelfOptions {
  bpm?: number;            // the tempo they move to, and arrive at: one on every beat. Default 100
  columns?: number;        // Default 3
  scale?: number;          // Default 0.29
  top?: number;            // the first row's middle. Default 98
  start?: number;          // when the first arrives. Default 0
  // One of them does not pop in but steps back from filling the frame to its place: the one at this index, which
  // is `elapsed` seconds into itself as it begins to (the reel's last sleeve, carrying on)
  landing?: { index: number; elapsed: number; beats?: number };
}
// Layers: each sleeve small, whole and in step with the music
export function shelf(makers: SleeveMaker[], { bpm = 100, columns = 3, scale = 0.29, top = 98, start = 0, landing }: ShelfOptions = {}): Layer[] {
  const beat = 60 / bpm, across = SLEEVE.width * scale + 22, down = SLEEVE.height * scale + 21, left = SLEEVE.width / 2 - ((columns - 1) * across) / 2;
  const place = (n: number): Vec2 => [left + (n % columns) * across, top + Math.floor(n / columns) * down];
  const others = makers.map((_, n) => n).filter(n => n !== landing?.index), wait = landing ? (landing.beats ?? 2) : 0;
  const layers = others.map((n, turn) =>
    // (sixteen beats ahead, so each is fully drawn and still on the beat)
    layer(makers[n]({ bpm, ahead: 16 * beat, edge: true, settled: true }), { position: place(n), scale, start: start + (wait + turn) * beat, enter: pop({ duration: 0.4 }) }));
  if (landing) {
    const move = { duration: wait * beat, ease: easeInOutCubic };
    layers.push(layer(makers[landing.index]({ bpm, ahead: landing.elapsed, edge: true, settled: true }), {
      start, position: tween<Vec2>([SLEEVE.width / 2, SLEEVE.height / 2], place(landing.index), move), scale: tween(1, scale, move)
    }));
  }
  return layers;
}

export interface ClosingOptions {
  title?: string;
  caption?: string;
  credit?: string;
  at?: number;             // when the words come in, in seconds. Default 0
  background?: string;
}
// The words under the shelf
export function closingCard({ title = 'BLANK TAPES', caption = 'every picture is drawn and every note is synthesized, in code', credit = 'MADE WITH TENVIDEO', at = 0, background = '#0b0b0f' }: ClosingOptions = {}): Source {
  return paint((ctx, frame) => {
    const t = frame.time, middle = SLEEVE.width / 2;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, SLEEVE.width, SLEEVE.height);
    print(ctx, title, middle + 5, 392, { size: 32, spacing: 10, align: 'center', alpha: progress(t, at, 0.6) });
    print(ctx, caption, middle, 424, { size: 14, weight: 500, color: '#a1a1aa', align: 'center', alpha: progress(t, at + 0.4, 0.6) });
    print(ctx, credit, middle + 2, 454, { size: 11, weight: 700, spacing: 4, color: '#71717a', align: 'center', alpha: progress(t, at + 0.8, 0.6) });
  }, { name: 'closing', size: SLEEVE });
}

// ---- the film ------------------------------------------------------------------------------------------------------
export interface BlankTapesOptions {
  title?: string;                  // on the cassette at the start and under the shelf at the end
  caption?: string;                // under the cassette
  closing?: string;                // under the title at the end
  credit?: string;
  bpm?: number;                    // the music's tempo, and so the film's length: every cut is on a bar. Default 100
  sleeves?: SleeveMaker[];         // up to six, in order. Default: all six from lib/sleeves.ts
  fps?: number;                    // Default 30
  music?: SynthSource;             // another seventeen bars to cut to, instead of tapeScore({ bpm })
}

export function blankTapes({
  title = 'BLANK TAPES', caption = 'six sleeves for tapes that never existed', closing, credit, bpm = 100,
  sleeves = [spektra, halcyon, vektor, kubik, orbital, sonar], fps = 30, music = tapeScore({ bpm })
}: BlankTapesOptions = {}): Composition {
  const tempo = music.score.bpm ?? bpm, beat = 60 / tempo, length = music.atBar(17) + 1.4;
  // (two bars of cassette, two bars a sleeve; each morph is a beat either side of its bar line)
  const { clips, lastElapsed } = reel(cassette({ label: title, caption }), sleeves, { bpm: tempo });
  return composition({
    name: 'blank-tapes',
    size: SLEEVE,
    fps,
    duration: length,
    layers: [
      solid('#08080a'),
      clips,
      // (the last chord lands two bars into the end, and the words with it)
      layer(closingCard({ title, caption: closing, credit, at: music.atBar(2) }), { start: music.atBar(2 + 2 * sleeves.length) }),
      // the last sleeve steps back to its place, and the others join it
      ...shelf(sleeves, { bpm: tempo, start: music.atBar(2 + 2 * sleeves.length), landing: { index: sleeves.length - 1, elapsed: lastElapsed } }),
      layer(solid('#000'), { start: length - 1, enter: fade({ duration: 1 }) }),

      layer(music),
      layer(sfx.riser({ duration: 2.2, volume: 0.3 }), { start: music.atBar(2) - 2.2 }),
      ...[4, 6, 8, 10, 12, 14].map(bar => layer(sfx.whoosh({ duration: 0.5, volume: 0.25 }), { start: music.atBar(bar) - 0.32 })),
      layer(sfx.sparkle({ volume: 0.35 }), { start: music.atBar(16) })
    ]
  });
}

export default blankTapes;
