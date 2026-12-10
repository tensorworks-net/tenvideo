// Hand-drawn: a page of notes marked up with a pen, one mark after another, then a diagram that draws itself
// box by box, arrow by arrow, with every kind of fill.
//
//   npx tenvideo render examples/sketch.ts
//   npx tenvideo still examples/sketch.ts --at 5.5
//   npx tenvideo render examples/sketch.ts --set ink="#1e3a8a" --set paper="#fffdf5"
//
// Each scene is a function with its values as options:
//
//   import { diagram, notes } from './sketch.ts';
//   layer(notes({ title: 'Launch plan', items: ['Brief', 'Draft', 'Review', 'Ship'] }), { duration: 6 })
//   layer(diagram({ steps: ['Ask', 'Build', 'Show'] }), { duration: 7 })
import { composition, crossfade, fade, layer, sequence, solid, text, type Composition, type Layer, type Vec2 } from '@tensorworks-net/tenvideo';
import {
  annotate, annotateInTurn, roughArrow, roughCircle, roughEllipse, roughLine, roughPath, roughRect,
  type AnnotateItem, type AnnotationType, type FillStyle, type Sketch
} from '@tensorworks-net/tenvideo-sketch';

export const FRAME = { width: 1920, height: 1080 };

export interface Look {
  paper?: string;      // the background
  ink?: string;        // text and outlines
  pen?: string;        // the annotations' red
  marker?: string;     // the highlighter
  font?: string;
}
const LOOK: Required<Look> = { paper: '#f8f5ee', ink: '#1f2937', pen: '#dc2626', marker: '#fde047', font: 'Inter, sans-serif' };

export interface NotesOptions extends Look {
  title?: string;
  items?: string[];
  // the mark made on each item, in order (the title is underlined first, and the list bracketed last)
  marks?: AnnotationType[];
  note?: string;            // written beside the bracket
  start?: number;           // when the first mark starts. Default 0.8
  seconds?: number;         // Default 11
}

// A title and a list, marked up one mark at a time: underlined, boxed, circled, highlighted, struck through,
// crossed off and bracketed
export function notes({
  title = 'This week', items = ['Plan the launch', 'Write the two-line pitch', 'Record the demo', 'Fix the old login bug', 'Order more coffee'],
  marks = ['box', 'highlight', 'circle', 'strike-through', 'crossed-off'], note = 'by Friday!', start = 0.8, seconds = 11, ...look
}: NotesOptions = {}): Composition {
  const { paper, ink, pen, marker, font } = { ...LOOK, ...look };
  const heading = layer(text(title, { size: 110, weight: 800, fill: ink, font, letterSpacing: -2 }), { name: 'title', anchor: [0, 0], position: [220, 120] });
  const rows = items.map((item, i) => layer(text(item, { size: 64, weight: 500, fill: ink, font }), { name: item, anchor: [0, 0], position: [260, 330 + i * 120] }));
  const lastRow = 330 + (items.length - 1) * 120 + 78;
  const turn: AnnotateItem[] = [
    { target: heading, type: 'underline', color: pen, strokeWidth: 7 },
    ...rows.map((row, i): AnnotateItem => {
      const type = marks[i % marks.length];
      return { target: row, type, color: type === 'highlight' ? marker : pen, strokeWidth: type === 'strike-through' || type === 'crossed-off' ? 6 : 5, seed: i + 1 };
    }),
    { target: { x: 240, y: 320, width: 900, height: lastRow - 320 }, type: 'bracket', color: pen, sides: ['right'], padding: [6, 40, 6, 0], strokeWidth: 6 }
  ];
  const drawn = annotateInTurn(turn, { start, gap: 0.25 });
  const end = start + turn.length * 1.05;
  // highlights go beneath the words; the other marks over them
  const aside = layer(text(note, { size: 58, weight: 700, italic: true, fill: pen, font }), { name: 'note', anchor: [0, 0.5], position: [1220, (320 + lastRow) / 2], start: end, enter: fade({ duration: 0.3 }), rotation: -6 });
  const under = drawn.filter((_, i) => turn[i].type === 'highlight'), over = drawn.filter((_, i) => turn[i].type !== 'highlight');
  return composition({
    size: [FRAME.width, FRAME.height],
    duration: seconds,
    layers: [
      solid(paper),
      ...under,
      layer(heading, { enter: fade({ duration: 0.4 }) }),
      ...rows.map((row, i) => layer(row, { start: 0.1 + i * 0.08, enter: fade({ duration: 0.4 }) })),
      ...over,
      aside,
      annotate(aside, { type: 'underline', color: pen, strokeWidth: 5, start: end + 0.3, duration: 0.5, iterations: 1 })
    ]
  });
}

export interface DiagramOptions extends Look {
  steps?: string[];         // a box for each, left to right
  fills?: FillStyle[];      // each box's fill, in turn
  colors?: string[];        // each box's fill colour, in turn
  title?: string;           // in an oval, top left
  caption?: string;
  start?: number;           // when the pen starts. Default 0.4
  pace?: number;            // seconds for each box, its label and its arrow. Default 1.4
  seconds?: number;         // Default 10
}

// A box with a label in it: the box drawn on, then the words faded in once it is done
export function labelledBox({ x, y, width, height, label, start, duration, fill, fillStyle, ink, paper, font, seed }: {
  x: number; y: number; width: number; height: number; label: string; start: number; duration: number; fill: string; fillStyle: FillStyle; ink: string; paper: string; font: string; seed?: number
}): Layer[] {
  return [
    layer(roughRect({ x, y, width, height, stroke: ink, strokeWidth: 4, fill, fillStyle, fillWeight: 3, hachureGap: 14, duration, size: [FRAME.width, FRAME.height], seed }), { start }),
    // (outlined in the paper's colour, so the words stand clear of the hatching)
    layer(text(label, { size: 46, weight: 700, fill: ink, font, stroke: paper, strokeWidth: 10 }), { position: [x + width / 2, y + height / 2], start: start + duration * 0.85, enter: fade({ duration: 0.35 }) })
  ];
}

// A hand-drawn flow chart: boxes in a row joined by arrows, a loop back, a cloud of a note, and a caption
export function diagram({
  steps = ['Idea', 'Script', 'Film', 'Share'], fills = ['hachure', 'cross-hatch', 'zigzag', 'dots', 'solid'], colors = ['#fbbf24', '#38bdf8', '#f472b6', '#34d399', '#a78bfa'],
  title = 'How a film gets made', caption = 'drawn by a pen, not a ruler', start = 0.4, pace = 1.4, seconds = 10, ...look
}: DiagramOptions = {}): Composition {
  const { paper, ink, pen, font } = { ...LOOK, ...look };
  const width = 300, height = 190, top = 330, gapX = (FRAME.width - 240 - steps.length * width) / Math.max(1, steps.length - 1);
  const xOf = (i: number) => 120 + i * (width + gapX);
  const full = { size: [FRAME.width, FRAME.height] as Vec2, stroke: ink, strokeWidth: 4 };
  const layers: Layer[] = [layer(solid(paper))];
  steps.forEach((step, i) => {
    const at = start + i * pace;
    layers.push(...labelledBox({ x: xOf(i), y: top, width, height, label: step, start: at, duration: pace * 0.6, fill: colors[i % colors.length], fillStyle: fills[i % fills.length], ink, paper, font, seed: i + 1 }));
    if (i < steps.length - 1) {
      const from: Vec2 = [xOf(i) + width + 18, top + height / 2], to: Vec2 = [xOf(i + 1) - 18, top + height / 2];
      layers.push(layer(roughArrow(from, to, { ...full, bend: i % 2 ? -0.18 : 0.18, duration: pace * 0.35, seed: i + 7 }), { start: at + pace * 0.62 }));
    }
  });
  const done = start + steps.length * pace;
  // a loop from the last box back to the first, under the row
  const last = xOf(steps.length - 1) + width / 2, first = xOf(0) + width / 2;
  layers.push(layer(roughArrow([last, top + height + 24], [first, top + height + 24], { ...full, bend: 0.22, head: 'triangle', duration: 1.1 }), { start: done }));
  layers.push(layer(text('again', { size: 44, weight: 600, italic: true, fill: ink, font }), { position: [(first + last) / 2, top + height + 215], start: done + 0.8, enter: fade({ duration: 0.4 }) }));
  // a sun in the corner, a circle hatched in, and a wavy line under the caption
  const corner: Sketch = roughCircle({ center: [1720, 150], radius: 70, ...full, fill: '#fb923c', fillStyle: 'solid', duration: 0.9 });
  layers.push(layer(corner, { start: done + 0.4 }));
  layers.push(...Array.from({ length: 8 }, (_, k) => {
    const a = (k / 8) * Math.PI * 2, from: Vec2 = [1720 + Math.cos(a) * 92, 150 + Math.sin(a) * 92], to: Vec2 = [1720 + Math.cos(a) * 122, 150 + Math.sin(a) * 122];
    return layer(roughLine(from, to, { ...full, strokeWidth: 4, duration: 0.12, seed: k }), { start: done + 1.3 + k * 0.08 });
  }));
  layers.push(layer(roughEllipse({ x: 110, y: 70, width: 560, height: 170, ...full, stroke: pen, fill: '#f87171', fillStyle: 'dots', hachureGap: 16, fillWeight: 2.5, duration: 1.2 }), { start: done + 0.2 }));
  layers.push(layer(text(title, { size: 40, weight: 700, fill: ink, font, stroke: paper, strokeWidth: 8 }), { position: [390, 155], start: done + 1.2, enter: fade({ duration: 0.3 }) }));
  layers.push(layer(text(caption, { size: 52, weight: 500, fill: ink, font }), { position: [960, 930], start: done + 1.6, enter: fade({ duration: 0.4 }) }));
  layers.push(layer(roughPath('M 700 985 C 780 960, 840 1010, 920 985 S 1060 960, 1140 985 S 1220 1000, 1250 978', { ...full, stroke: pen, duration: 0.8 }), { start: done + 2 }));
  return composition({ size: [FRAME.width, FRAME.height], duration: seconds, layers });
}

export interface SketchFilmOptions extends Look {
  notes?: NotesOptions;
  diagram?: DiagramOptions;
}

export function sketchFilm({ notes: first = {}, diagram: second = {}, ...look }: SketchFilmOptions = {}): Composition {
  const page = notes({ ...look, ...first }), chart = diagram({ ...look, ...second });
  return composition({
    size: [FRAME.width, FRAME.height],
    fps: 30,
    layers: [sequence([layer(page), crossfade({ duration: 0.6 }), layer(chart)])]
  });
}

export default sketchFilm;
