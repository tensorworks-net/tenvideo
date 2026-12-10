// An intro of the kind tech channels open with: a few seconds of flat shapes in three colours, one turning into
// the next on the beat, landing on a mark and a name. Nothing is a file: the shapes are outlines, the changes are
// `morph`, the music is `song`.
//
//   npx tenvideo render examples/intro.ts
//   npx tenvideo render examples/intro.ts --set title=YOURNAME --set tagline="new video" --set accent=#2563eb
//
// A dot pops in on the first beat, and every two beats what is on screen becomes something else while the ground
// changes colour under it: the dot spreads into five bars, the bars into nine squares, the squares into a dial,
// and the dial folds up into the mark as the music lands. 1920×1080 at 60 frames a second, about eight seconds.
//
// Every part is exported with its values as options:
//
//   import { dial, flow, intro, introScore, meter, monogram } from './intro.ts';
//   intro({ title: 'ACME', scenes: [spark, dial, lockup] })                     fewer scenes, another order
//   intro({ title: 'ACME', mark: () => [outline.circle(0, 0, 110, { fill: '#2563eb' })] })   your own mark
//   layer(meter({ accent: '#111', ink: '#fff' }), { duration: 4 })              one scene, as a layer anywhere
import {
  composition, easeInOutCubic, easeInOutQuart, easeOutBack, easeOutCubic, fade, grain, layer, morph, outline, parted, sequence, transformOutline, vignette,
  type Composition, type EaseLike, type Outline, type Parted, type SequenceItem, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import { arpeggio, bass, chords, chorus, delay, drums, join, melody, rest, reverb, sfx, song, type SynthSource } from '@tensorworks-net/tenvideo-synth';
import { clamp01, print, TAU } from './lib/draw.ts';

export const FRAME = { width: 1920, height: 1080 };
const CX = FRAME.width / 2, CY = FRAME.height / 2;

// ---- the scenes ----------------------------------------------------------------------------------------------------
// What every scene takes. A scene is a parted picture, FRAME in size, that moves to a beat.
export interface SceneOptions {
  accent?: string;         // the one colour. Default a red
  ink?: string;            // the dark. Default near black
  paper?: string;          // the light. Default off-white
  bpm?: number;            // Default 100
  lead?: number;           // seconds before its first beat that it is first seen (while something turns into it). Default 0
  name?: string;
}
// (any source will do, so long as it can be taken apart: a parted picture, a group of shapes)
export type SceneMaker = (options?: SceneOptions) => Source;

const LOOK = { accent: '#e5202e', ink: '#0b0b0c', paper: '#f4f4f2' };
// beats since the scene's first beat (less than none while it is still arriving), and a hit that dies away after each
const beatsAt = (time: number, lead: number, bpm: number) => ((time - lead) * bpm) / 60;
const hit = (beats: number, sharp = 5) => (beats < 0 ? 0 : Math.exp(-sharp * (beats % 1)));

// A dot that pops in on the first beat, with a ring leaving it on every beat. Parts: 'rings', 'dot' (outlines)
export interface SparkOptions extends SceneOptions {
  radius?: number;         // Default 58
  reach?: number;          // how far a ring gets before it is gone. Default 620
}
export function spark({ accent = LOOK.accent, ink = LOOK.ink, paper = LOOK.paper, bpm = 100, lead = 0, radius = 58, reach = 620, name = 'spark' }: SparkOptions = {}): Parted {
  return parted({
    name, size: FRAME, background: ink, heroes: ['dot'],
    parts: [
      { name: 'rings', draw(ctx, { time }) {
        const beats = beatsAt(time, lead, bpm);
        for (let k = Math.max(0, Math.floor(beats) - 1); k <= beats; k++) {
          const age = (beats - k) / 1.5;
          if (age >= 1) continue;
          ctx.strokeStyle = paper;
          ctx.lineWidth = 3;
          ctx.globalAlpha = 0.55 * (1 - age) ** 2;
          ctx.beginPath(); ctx.arc(CX, CY, radius + reach * easeOutCubic(age), 0, TAU); ctx.stroke();
        }
      } },
      { name: 'dot', outlines: ({ time, enter }) =>
        [outline.circle(CX, CY, Math.max(0.01, radius * enter(lead, 0.38, easeOutBack) * (1 + 0.16 * hit(beatsAt(time, lead, bpm)))), { fill: accent }, 48)] }
    ]
  });
}

// Bars like a level meter, bouncing twice a beat, on the accent colour. Parts: 'bars' (outlines)
export interface MeterOptions extends SceneOptions {
  heights?: number[];      // one a bar. Default [200, 360, 520, 360, 200]
  width?: number;          // Default 60
  gap?: number;            // Default 44
}
export function meter({ accent = LOOK.accent, ink = LOOK.ink, paper = LOOK.paper, bpm = 100, lead = 0, heights = [200, 360, 520, 360, 200], width = 60, gap = 44, name = 'meter' }: MeterOptions = {}): Parted {
  const middle = (heights.length - 1) / 2;
  return parted({
    name, size: FRAME, background: accent, heroes: ['bars'],
    parts: [
      { name: 'bars', outlines: ({ time }) => heights.map((tall, i) => {
        const height = tall * (0.7 + 0.3 * hit(beatsAt(time, lead, bpm) * 2 - Math.abs(i - middle) * 0.22, 3.2));
        return outline.roundBox(CX + (i - middle) * (width + gap) - width / 2, CY - height / 2, width, height, width / 2, { fill: i === Math.round(middle) ? paper : ink });
      }) }
    ]
  });
}

// A square of squares that turns as it goes, a ripple crossing it on each beat. Parts: 'squares' (outlines)
export interface GridOptions extends SceneOptions {
  across?: number;         // squares a side. Default 3
  side?: number;           // Default 112
  gap?: number;            // Default 40
  turn?: number;           // degrees it turns through over `beats`. Default 45
  beats?: number;          // Default 2
}
export function grid({ accent = LOOK.accent, ink = LOOK.ink, paper = LOOK.paper, bpm = 100, lead = 0, across = 3, side = 112, gap = 40, turn = 45, beats: over = 2, name = 'grid' }: GridOptions = {}): Parted {
  const middle = (across - 1) / 2;
  return parted({
    name, size: FRAME, background: paper, heroes: ['squares'],
    parts: [
      { name: 'squares', outlines({ time }) {
        const beats = beatsAt(time, lead, bpm), angle = ((turn * Math.PI) / 180) * easeInOutCubic(clamp01(beats / over)), cos = Math.cos(angle), sin = Math.sin(angle);
        return Array.from({ length: across * across }, (_, n): Outline => {
          const column = n % across, row = Math.floor(n / across), size = side * (1 - 0.2 * hit(beats - (column + row) * 0.07));
          const x = (column - middle) * (side + gap), y = (row - middle) * (side + gap);
          // (each square about its own middle, then the whole square of them about the frame's)
          return transformOutline(outline.roundBox(x - size / 2, y - size / 2, size, size, 16, { fill: column === Math.floor(middle) && row === Math.floor(middle) ? accent : ink }), [cos, sin, -sin, cos, CX, CY]);
        });
      } }
    ]
  });
}

// Ticks round a dial, turning, with a hub that beats. Parts: 'ticks' (outlines), 'hub' (outlines)
export interface DialOptions extends SceneOptions {
  ticks?: number;          // Default 12
  radius?: number;         // to the middle of a tick. Default 250
  length?: number;         // of a tick. Default 84
  width?: number;          // Default 18
  spin?: number;           // radians a second. Default 0.9
}
export function dial({ accent = LOOK.accent, ink = LOOK.ink, paper = LOOK.paper, bpm = 100, lead = 0, ticks = 12, radius = 250, length = 84, width = 18, spin = 0.9, name = 'dial' }: DialOptions = {}): Parted {
  return parted({
    name, size: FRAME, background: ink, heroes: [['ticks', 'hub']],
    parts: [
      { name: 'ticks', outlines: ({ time }) => Array.from({ length: ticks }, (_, i) => {
        const angle = -Math.PI / 2 + (i / ticks) * TAU + spin * (time - lead), from = radius - length / 2, to = radius + length / 2 + 40 * hit(beatsAt(time, lead, bpm) - i * 0.03);
        return outline.line([[CX + from * Math.cos(angle), CY + from * Math.sin(angle)], [CX + to * Math.cos(angle), CY + to * Math.sin(angle)]], { stroke: i === 0 ? accent : paper, width, cap: 'round' });
      }) },
      { name: 'hub', outlines: ({ time }) => [outline.circle(CX, CY, 30 * (1 + 0.3 * hit(beatsAt(time, lead, bpm))), { fill: accent }, 32)] }
    ]
  });
}

// The default mark: three bars that read as an F. A mark is outlines about (0, 0), some 220 units tall.
export const monogram = (color = LOOK.accent): Outline[] => [
  outline.roundBox(-91, -110, 54, 220, 12, { fill: color }),
  outline.roundBox(-13, -110, 104, 54, 12, { fill: color }),
  outline.roundBox(-13, -27, 68, 54, 12, { fill: color })
];

// Where it all lands: the mark, the name under it, a line under that. Parts: 'mark' (outlines), 'type'
export interface LockupOptions extends SceneOptions {
  title?: string;
  tagline?: string;
  mark?: (color: string) => Outline[];   // Default: monogram
  at?: Vec2;               // the mark's middle. Default [960, 410]
  scale?: number;          // of the mark. Default 1.5
  font?: string;
}
export function lockup({
  accent = LOOK.accent, ink = LOOK.ink, paper = LOOK.paper, bpm = 100, lead = 0, title = 'TENVIDEO', tagline = 'video from code',
  mark = monogram, at = [CX, 410], scale = 1.5, font = 'Inter, sans-serif', name = 'lockup'
}: LockupOptions = {}): Parted {
  return parted({
    name, size: FRAME, background: ink, heroes: ['mark'],
    parts: [
      { name: 'mark', outlines({ time }) {
        // (it lands a little large and settles, and nods on each beat after)
        const since = time - lead, size = scale * (1 + (since >= 0 ? 0.09 * Math.exp(-7 * since) : 0) + 0.015 * hit(beatsAt(time, lead, bpm)));
        return mark(accent).map(shape => transformOutline(shape, [size, 0, 0, size, at[0], at[1]]));
      } },
      { name: 'type', draw(ctx, { enter }) {
        // (the name closes up as it comes in)
        const named = enter(lead + 0.12, 0.7, easeOutCubic), said = enter(lead + 0.5, 0.6, easeOutCubic), under = at[1] + 110 * scale;
        print(ctx, title, at[0] + (14 + 26 * (1 - named)) / 2, under + 150, { size: 64, weight: 800, color: paper, align: 'center', spacing: 14 + 26 * (1 - named), alpha: named, font });
        print(ctx, tagline.toUpperCase(), at[0] + 4, under + 212 + 10 * (1 - said), { size: 24, weight: 600, color: paper, align: 'center', spacing: 8, alpha: 0.55 * said, font });
      } }
    ]
  });
}

// ---- one scene turning into the next -------------------------------------------------------------------------------
export interface FlowOptions extends SceneOptions {
  beatsEach?: number;      // from one scene's first beat to the next's. Default 2
  turnBeats?: number;      // how long one takes to turn into the next, half of it either side of that beat. Default 0.8
  lastBeats?: number;      // how long the last one holds. Default 4
  tail?: number;           // seconds more, for the music to ring out. Default 1.1
  ease?: EaseLike;         // how the shapes travel. Default easeInOutQuart: slow away, fast across, slow in
  stagger?: number;        // Default 0.3
}
// A sequence of the scenes with a morph across every join, and when (in seconds) the last one lands and it all ends
export function flow(makers: SceneMaker[], { bpm = 100, beatsEach = 2, turnBeats = 0.8, lastBeats = 4, tail = 1.1, ease = easeInOutQuart, stagger = 0.3, ...look }: FlowOptions = {}): { clips: Source; landing: number; seconds: number } {
  const beat = 60 / bpm, lead = (turnBeats / 2) * beat, items: SequenceItem[] = [];
  makers.forEach((make, n) => {
    const first = n === 0, last = n === makers.length - 1;
    if (!first) items.push(morph({ duration: turnBeats * beat, ease, stagger }));
    // (a scene is there from half a turn before its first beat to half a turn after its last)
    items.push(layer(make({ ...look, bpm, lead: first ? 0 : lead }), { duration: (first ? 0 : lead) + (last ? lastBeats * beat + tail : beatsEach * beat + lead) }));
  });
  const landing = (makers.length - 1) * beatsEach * beat;
  return { clips: sequence(items, { size: FRAME }), landing, seconds: landing + lastBeats * beat + tail };
}

// ---- the music -----------------------------------------------------------------------------------------------------
export interface IntroScoreOptions {
  bpm?: number;            // Default 100
  name?: string;
  fadeOut?: number;        // Default 0.9
}
// Three bars and a bar to ring out: two bars climbing, a chord every two beats, then the landing
export function introScore({ bpm = 100, name = 'intro', fadeOut = 0.9 }: IntroScoreOptions = {}): SynthSource {
  const climb = 'Dm7:2 Em7:2 Fmaj7:2 G:2';
  const groove = { kick: 'x..x....x..x....', clap: '....x.......x...', hat: 'x.x.x.x.x.x.x.xo' };
  return song({
    bpm,
    bars: 4,
    tracks: [
      // (pushed: on the beat, then just before the next one)
      { name: 'keys', instrument: 'electricPiano', play: join(chords(climb, { octave: 4, voicing: 'smooth', rhythm: 'x_.x' }), chords('Am9:6', { octave: 4, voicing: 'smooth' })), volume: 0.75, loop: false, effects: [chorus()] },
      { name: 'plucks', instrument: 'pluck', play: join(arpeggio(climb, { step: 0.25, octave: 5, pattern: 'updown', velocity: 0.6 }), melody('[A5 E6]:1 ~ C6 E6 A6:2', { step: 0.5 })), volume: 0.5, pan: 0.25, loop: false,
        effects: [delay({ beats: 0.75, feedback: 0.35, mix: 0.3, pingPong: true })] },
      { name: 'bass', instrument: 'bass', play: join(bass(climb, { rhythm: 'x_.x' }), bass('Am:4', { rhythm: 'x___..x_' })), volume: 0.9, loop: false },
      { name: 'sub', instrument: 'subBass', play: join(rest(8), bass('A:4', { octave: 1, rhythm: 'x_______' })), volume: 0.6, loop: false },
      { name: 'pad', instrument: 'pad', play: join(rest(8), chords('Am9:6', { voicing: 'smooth' })), volume: 0.4, loop: false },
      { name: 'drums', play: join(
        drums(groove),
        drums({ ...groove, clap: '....x.......x..x', snare: '..............xx', openHat: '..........x.....' }),
        drums({ crash: 'x...............', kick: 'x.........x.....', clap: '....x...........', hat: 'x.x.x.x.o.o.....', rim: '..............x.' })
      ), volume: 0.85, loop: false }
    ],
    effects: [reverb({ size: 0.4, mix: 0.12 })]
  }, { name, fadeOut });
}

// ---- the film ------------------------------------------------------------------------------------------------------
export interface IntroOptions extends FlowOptions {
  title?: string;
  tagline?: string;
  mark?: (color: string) => Outline[];
  scenes?: SceneMaker[];   // Default: spark, meter, grid, dial, and the lockup with the title
  music?: SynthSource | false;   // Default: introScore at the same tempo
  shade?: number;          // how dark the corners get, 0 to 1. Default 0.25
  grainy?: number;         // film grain, 0 to 1. It looks good and makes the file many times larger. Default 0
  fps?: number;            // Default 60
}
export function intro({ title = 'TENVIDEO', tagline = 'video from code', mark, scenes, music, shade = 0.25, grainy = 0, fps = 60, ...options }: IntroOptions = {}): Composition {
  const bpm = options.bpm ?? 100, beat = 60 / bpm;
  const makers = scenes ?? [spark, meter, grid, dial, look => lockup({ ...look, title, tagline, mark })];
  const { clips, landing, seconds } = flow(makers, options);
  const score = music === false ? undefined : music ?? introScore({ bpm });
  // every change but the last gets a swish; the last gets a rise into it and a thump
  const changes = makers.slice(1, -1).map((_, n) => (n + 1) * (options.beatsEach ?? 2) * beat);
  return composition({
    name: 'intro', size: FRAME, fps, duration: seconds, background: options.ink ?? LOOK.ink,
    layers: [
      layer(clips, { effects: [...(shade > 0 ? [vignette({ amount: shade, size: 0.6 })] : []), ...(grainy > 0 ? [grain({ amount: grainy })] : [])], exit: fade({ duration: 0.4 }) }),
      ...(score ? [
        layer(score, { duration: seconds, volume: 0.8 }),
        layer(sfx.pop({ volume: 0.35 })),
        ...changes.map(at => layer(sfx.swish({ volume: 0.3 }), { start: Math.max(0, at - 0.14) })),
        layer(sfx.riser({ duration: Math.min(1.3, landing), volume: 0.22 }), { start: Math.max(0, landing - 1.3) }),
        layer(sfx.impact({ volume: 0.4 }), { start: landing }),
        layer(sfx.sparkle({ volume: 0.22 }), { start: landing + 0.05 })
      ] : [])
    ]
  });
}

export default intro;
