// Captions as a layer: captions(data, style) is a source that shows the right page of words at each moment, the
// size of whatever it is placed in (put it over the whole frame, or in a group of its own). Times in the data are
// the source's own, so a captions layer starts when the speech it captions does.
//
//   layer(captions(lines))                                             subtitles at the bottom, on a dark box
//   layer(captions(words, { look: 'karaoke' }))                        a few words at a time, the spoken one in colour
//   layer(captions(words, { look: 'karaoke', highlight: { box: '#7c3aed' } }))    …on a box that moves word to word
//   layer(captions(words, { look: 'pop' }))                            each word pops in as it is said
//   layer(captions(words, { look: 'word' }))                           one word at a time, big, in the middle
//   layer(captions(transcription('talk.wav'), { look: 'karaoke' }))   transcribed while the render prepares
//
// `each` animates words your own way: it is told a word's place and timing and returns how to show it.
//   captions(words, { look: 'pop', each: word => ({ rotation: word.state === 'active' ? -4 : 0 }) })
import {
  clamp, createCanvas, easeOutBack, easeOutCubic, fillStyle, TenvideoError, lerp, resolve,
  type Animatable, type Context2D, type DrawContext, type Fill, type PrepareContext, type Size, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import type { Caption, Word } from './caption.ts';
import { readCaptions } from './files.ts';
import { pageIndexAt, paginate, type Page, type PageOptions } from './pages.ts';

export type CaptionLook = 'subtitles' | 'karaoke' | 'pop' | 'word';

// Where captions come from: a list, a subtitle or transcript file, or something that makes them while the render
// prepares (transcription() is one). A function is given the render's prepare context, for its cache folder.
export type CaptionsInput =
  | readonly Caption[]
  | string
  | Promise<readonly Caption[]>
  | ((context: PrepareContext) => readonly Caption[] | Promise<readonly Caption[]>);

export interface BoxStyle {
  color: string;
  padding?: number | Vec2;   // units around the text, across and up and down. Default [0.3, 0.1] of the font size
  radius?: number;           // units. Default 0.15 of the font size
}

export interface ShadowStyle {
  color?: string;            // Default 'rgba(0, 0, 0, 0.6)'
  blur?: number;             // units. Default 0.12 of the font size
  offset?: Vec2;             // units. Default [0, 0.04 of the font size]
}

export interface HighlightStyle {
  color?: Fill;              // the spoken word's colour
  stroke?: string;           // …and outline
  box?: string;              // a box behind the spoken word
  padding?: number | Vec2;   // around the word, units. Default [0.18, 0.06] of the font size
  radius?: number;           // units. Default 0.18 of the font size
  scale?: number;            // the spoken word, larger. Default 1
  move?: number;             // seconds the box takes to slide over from the word before. Default 0.1 (0: it jumps)
}

// What `each` is told about a word, at a time
export interface CaptionWord {
  readonly text: string;     // as drawn (uppercased, if the captions are)
  readonly start: number;
  readonly end: number;
  readonly index: number;    // on its page
  readonly count: number;    // words on the page
  readonly line: number;     // line on the page
  readonly page: number;     // which page, from 0
  readonly state: 'upcoming' | 'active' | 'spoken';
  readonly progress: number; // through the word: 0 until it starts, 1 once it has ended
  readonly since: number;    // seconds since it started (negative before)
  readonly confidence?: number;
}

// How to show a word: anything left out is as the look has it
export interface CaptionWordState {
  opacity?: number;          // multiplies the page's
  offset?: Vec2;             // units
  scale?: number;            // about the word's middle
  rotation?: number;         // degrees, about the word's middle
  color?: Fill;
  stroke?: string;
  box?: string | false;      // a box behind this word (the highlight's padding and radius)
}

export interface CaptionsOptions {
  name?: string;
  look?: CaptionLook;        // Default 'subtitles'
  pages?: PageOptions;       // how words are put on pages; each look has its own defaults (see LOOKS)

  font?: string;             // family, as CSS names it. Default 'sans-serif'
  size?: Animatable<number>; // units. Default: by the look, from the frame's shorter side (5% of it for subtitles)
  weight?: number | string;  // Default: by the look (600 for subtitles, 800 otherwise)
  italic?: boolean;
  lineHeight?: number;       // as a multiple of the size. Default 1.2
  uppercase?: boolean;       // Default false
  color?: Animatable<Fill>;  // Default white
  spoken?: Fill;             // words already said. Default: `color`
  upcoming?: Fill;           // words not yet said. Default: `color`
  stroke?: string | false;   // an outline round each letter. Default: black for karaoke, pop and word
  strokeWidth?: number;      // units, outside the letters. Default 0.08 of the size
  shadow?: ShadowStyle | false;              // Default: a soft one for karaoke, pop and word
  box?: BoxStyle | string | false;           // behind each line. Default: a dark box for subtitles
  highlight?: HighlightStyle | false;        // the word being said. Default: yellow for karaoke

  maxWidth?: number;         // units a line may take before the page is scaled down to fit. Default 88% of the frame
  align?: 'left' | 'center' | 'right';       // of a page's lines to one another. Default 'center'
  place?: 'bottom' | 'middle' | 'top';       // Default: bottom for subtitles, lower third for karaoke and pop, middle for word
  margin?: number;           // units from the edge it is placed at. Default: by the look
  position?: Animatable<Vec2>;               // the middle of the text, in units, instead of `place`

  fade?: number;             // seconds a page fades in and out (not between pages that touch). Default 0.12, 0 for pop and word
  pop?: number;              // seconds a word takes to pop in, for pop and word. Default 0.18
  each?: (word: CaptionWord, time: number, look: CaptionWordState) => CaptionWordState | undefined;
}

export interface CaptionsSource extends Source {
  readonly pages: readonly Page[];          // once prepared (at once, for a list)
  readonly captions: readonly Caption[];
}

interface Look {
  size: number; weight: number; stroke: boolean; shadow: boolean; box: boolean; highlight: HighlightStyle | false;
  place: 'bottom' | 'middle' | 'top'; margin: number; fade: number; pages: PageOptions; reveal: boolean;
}

// What each look starts from. Sizes and margins are fractions of the frame's shorter and own side.
export const LOOKS: Record<CaptionLook, Look> = {
  subtitles: { size: 0.05, weight: 600, stroke: false, shadow: false, box: true, highlight: false, place: 'bottom', margin: 0.07, fade: 0.12, reveal: false,
    pages: { maxCharacters: 42, maxLines: 2, maxDuration: 6, pause: 1.2, hold: 0.8 } },
  karaoke: { size: 0.075, weight: 800, stroke: true, shadow: true, box: false, highlight: { color: '#fde047' }, place: 'bottom', margin: 0.2, fade: 0.12, reveal: false,
    pages: { maxCharacters: 22, maxLines: 2, maxDuration: 3, pause: 0.5, hold: 0.4 } },
  pop: { size: 0.075, weight: 800, stroke: true, shadow: true, box: false, highlight: false, place: 'bottom', margin: 0.2, fade: 0, reveal: true,
    pages: { maxCharacters: 18, maxLines: 2, maxDuration: 2.5, pause: 0.5, hold: 0.4 } },
  word: { size: 0.13, weight: 900, stroke: true, shadow: true, box: false, highlight: false, place: 'middle', margin: 0, fade: 0, reveal: true,
    pages: { maxWords: 1, hold: 0.25 } }
};

interface PlacedWord { word: Word; text: string; x: number; width: number; line: number }
interface Layout {
  key: string;
  font: string; size: number; ascent: number; descent: number; lineHeight: number;
  words: PlacedWord[];
  lines: { x: number; width: number; baseline: number }[];
  width: number; height: number;   // the block, before it is scaled to fit
  fit: number;                     // the scale that makes it fit maxWidth
}

let scratch: Context2D | undefined;
const measurer = () => (scratch ??= createCanvas(1, 1).getContext('2d'));
const pair = (value: number | Vec2): Vec2 => (typeof value === 'number' ? [value, value] : value);

export function captions(input: CaptionsInput, options: CaptionsOptions = {}): CaptionsSource {
  const lookName = options.look ?? 'subtitles';
  const look = LOOKS[lookName];
  if (!look) throw new TenvideoError(`captions: there is no look "${lookName}". Choose one of ${Object.keys(LOOKS).join(', ')}.`);
  const {
    name, font = 'sans-serif', weight = look.weight, italic = false, lineHeight = 1.2, uppercase = false,
    color = '#fff', spoken, upcoming, strokeWidth, align = 'center', place = look.place, fade = look.fade, pop = 0.18, each
  } = options;
  const pageOptions: PageOptions = { ...look.pages, ...options.pages };
  const stroke = options.stroke === undefined ? (look.stroke ? '#000' : undefined) : options.stroke || undefined;
  const shadow: ShadowStyle | undefined = options.shadow === undefined ? (look.shadow ? {} : undefined) : options.shadow || undefined;
  const box: BoxStyle | undefined = options.box === undefined ? (look.box ? { color: 'rgba(0, 0, 0, 0.65)' } : undefined)
    : typeof options.box === 'string' ? { color: options.box } : options.box || undefined;
  const highlight: HighlightStyle | undefined = options.highlight === undefined ? look.highlight || undefined : options.highlight || undefined;

  let list: readonly Caption[] = [];
  let pages: Page[] = [];
  const layouts = new Map<number, Layout>();
  const take = (value: readonly Caption[]) => {
    list = value;
    pages = paginate(value, pageOptions);
    layouts.clear();
    self.duration = pages.length ? pages[pages.length - 1].end : 0;
  };

  // Lays a page out: its words measured, its lines placed one under another about (0, 0), the block's middle.
  const layoutOf = (index: number, size: number, frame: Size): Layout => {
    const key = `${size}|${frame.width}|${frame.height}`;
    const known = layouts.get(index);
    if (known?.key === key) return known;
    const page = pages[index];
    const fontString = `${italic ? 'italic ' : ''}${weight} ${size}px ${font}`;
    const ctx = measurer();
    ctx.save();
    ctx.font = fontString;
    const space = ctx.measureText(' ').width;
    const metrics = ctx.measureText('Hg');
    const ascent = metrics.fontBoundingBoxAscent || size * 0.8, descent = metrics.fontBoundingBoxDescent || size * 0.2;
    const step = size * lineHeight;
    const placed: PlacedWord[] = [];
    const rows = page.lines.map((line, lineIndex) => {
      let x = 0;
      line.forEach((word, i) => {
        const text = uppercase ? word.text.toLocaleUpperCase() : word.text;
        if (i > 0 && !word.joined) x += space;
        const width = ctx.measureText(text).width;
        placed.push({ word, text, x, width, line: lineIndex });
        x += width;
      });
      return x;
    });
    ctx.restore();
    const maxWidth = options.maxWidth ?? frame.width * 0.88;
    const widest = Math.max(1, ...rows);
    const height = rows.length * step;
    // (lines aligned within the widest of them; the block centred on 0, 0)
    const lines = rows.map((width, i) => ({
      x: (align === 'left' ? 0 : align === 'right' ? widest - width : (widest - width) / 2) - widest / 2,
      width,
      baseline: -height / 2 + i * step + (step - ascent - descent) / 2 + ascent
    }));
    for (const word of placed) word.x += lines[word.line].x;
    const layout: Layout = { key, font: fontString, size, ascent, descent, lineHeight: step, words: placed, lines, width: widest, height, fit: Math.min(1, maxWidth / widest) };
    layouts.set(index, layout);
    return layout;
  };

  const self: CaptionsSource = {
    kind: 'captions', name,
    get pages() { return pages; },
    get captions() { return list; },

    async prepare(context: PrepareContext) {
      if (Array.isArray(input)) return;
      const value = typeof input === 'string' ? readCaptions(input)
        : typeof input === 'function' ? await input(context)
        : await (input as Promise<readonly Caption[]>);
      take(value);
    },
    describe: () => `${lookName}, ${pages.length} page${pages.length === 1 ? '' : 's'}`,

    draw(ctx: Context2D, frame: DrawContext) {
      const time = frame.time;
      const index = pageIndexAt(pages, time);
      if (index < 0) return;
      const page = pages[index];
      const shorter = Math.min(frame.size.width, frame.size.height);
      const size = resolve(options.size ?? Math.round(shorter * look.size), time, frame);
      const layout = layoutOf(index, size, frame.size);

      // where the block's middle goes
      const margin = options.margin ?? frame.size.height * look.margin;
      const shown = layout.height * layout.fit;
      const [cx, cy] = options.position !== undefined ? resolve(options.position, time, frame)
        : [frame.size.width / 2, place === 'top' ? margin + shown / 2 : place === 'middle' ? frame.size.height / 2 : frame.size.height - margin - shown / 2];

      // the page fades in and out, unless it touches the page before or after
      let opacity = 1;
      if (fade > 0) {
        const before = pages[index - 1], after = pages[index + 1];
        if (!before || page.start - before.end > 1e-3) opacity = Math.min(opacity, clamp((time - page.start) / fade));
        if (!after || after.start - page.end > 1e-3) opacity = Math.min(opacity, clamp((page.end - time) / fade));
      }
      if (opacity <= 0) return;

      ctx.save();
      ctx.globalAlpha *= opacity;
      ctx.translate(cx, cy);
      if (layout.fit !== 1) ctx.scale(layout.fit, layout.fit);
      ctx.font = layout.font;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      const top = (line: number) => layout.lines[line].baseline - layout.ascent;
      const tall = layout.ascent + layout.descent;

      // behind each line, a box (all in one fill, so that where two lines' boxes meet a translucent colour is not
      // laid on twice)
      if (box) {
        const [px, py] = pair(box.padding ?? [size * 0.3, size * 0.1]);
        ctx.fillStyle = box.color;
        ctx.beginPath();
        for (const [i, line] of layout.lines.entries()) {
          if (line.width) ctx.roundRect(line.x - px, top(i) - py, line.width + px * 2, tall + py * 2, box.radius ?? size * 0.15);
        }
        ctx.fill();
      }

      // each word's state: what the look says, then what `each` says
      const activeIndex = layout.words.findIndex((placed, i) => {
        const next = layout.words[i + 1];
        return placed.word.start <= time && time < (next ? next.word.start : page.end);
      });
      const states = layout.words.map((placed, i): { info: CaptionWord; state: CaptionWordState } => {
        const { word } = placed;
        const status = i === activeIndex ? 'active' : time < word.start ? 'upcoming' : i < activeIndex || time >= word.end ? 'spoken' : 'upcoming';
        const info: CaptionWord = {
          text: placed.text, start: word.start, end: word.end, index: i, count: layout.words.length, line: placed.line, page: index,
          state: status, progress: word.end > word.start ? clamp((time - word.start) / (word.end - word.start)) : time >= word.start ? 1 : 0,
          since: time - word.start, ...(word.confidence !== undefined ? { confidence: word.confidence } : {})
        };
        const state: CaptionWordState = {};
        if (status === 'spoken' && spoken !== undefined) state.color = spoken;
        if (status === 'upcoming' && upcoming !== undefined) state.color = upcoming;
        if (status === 'active' && highlight) {
          if (highlight.color !== undefined) state.color = highlight.color;
          if (highlight.stroke !== undefined) state.stroke = highlight.stroke;
          if (highlight.scale !== undefined) state.scale = highlight.scale;
        }
        if (look.reveal) {
          // (not there until said, then popping up from a little smaller, overshooting a touch)
          if (time < word.start) state.opacity = 0;
          else if (pop > 0 && info.since < pop) {
            const t = info.since / pop;
            state.opacity = easeOutCubic(clamp(t / 0.4));
            state.scale = (state.scale ?? 1) * lerp(0.55, 1, easeOutBack(t));
          }
        }
        return { info, state: each ? { ...state, ...each(info, time, state) } : state };
      });

      // behind the spoken word, a box: sliding over from the word before when that was on the same line
      const [hx, hy] = pair(highlight?.padding ?? [size * 0.18, size * 0.06]);
      const radius = highlight?.radius ?? size * 0.18;
      const rect = (i: number) => {
        const placed = layout.words[i], scale = states[i].state.scale ?? 1, [ox, oy] = states[i].state.offset ?? [0, 0];
        const w = (placed.width + hx * 2) * scale, h = (tall + hy * 2) * scale;
        return [placed.x + placed.width / 2 + ox - w / 2, top(placed.line) + tall / 2 + oy - h / 2, w, h];
      };
      if (highlight?.box && activeIndex >= 0 && states[activeIndex].state.box !== false) {
        let [x, y, w, h] = rect(activeIndex);
        const move = highlight.move ?? 0.1, previous = activeIndex - 1;
        const since = time - layout.words[activeIndex].word.start;
        if (move > 0 && previous >= 0 && since < move && layout.words[previous].line === layout.words[activeIndex].line) {
          const t = easeOutCubic(since / move), [px, py, pw, ph] = rect(previous);
          [x, y, w, h] = [lerp(px, x, t), lerp(py, y, t), lerp(pw, w, t), lerp(ph, h, t)];
        }
        ctx.fillStyle = highlight.box;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, radius);
        ctx.fill();
      }
      // boxes `each` asked for
      for (const [i, { state }] of states.entries()) {
        if (!state.box || (i === activeIndex && highlight?.box)) continue;
        const [x, y, w, h] = rect(i);
        ctx.fillStyle = state.box;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, radius);
        ctx.fill();
      }

      // the words
      const outline = (strokeWidth ?? size * 0.08) * 2;     // (drawn under the fill, so half of it shows)
      const baseColor = resolve(color, time, frame);
      const density = frame.density * layout.fit;
      for (const [i, placed] of layout.words.entries()) {
        const { state } = states[i];
        const alpha = clamp(state.opacity ?? 1);
        if (alpha <= 0) continue;
        const scale = state.scale ?? 1, [ox, oy] = state.offset ?? [0, 0];
        const lineStroke = state.stroke ?? stroke;
        ctx.save();
        ctx.globalAlpha *= alpha;
        // (moved, scaled and turned about the word's middle; drawn from its top left, so a gradient fills the word)
        ctx.translate(placed.x + placed.width / 2 + ox, top(placed.line) + tall / 2 + oy);
        if (state.rotation) ctx.rotate((state.rotation * Math.PI) / 180);
        if (scale !== 1) ctx.scale(scale, scale);
        ctx.translate(-placed.width / 2, -tall / 2);
        const fill = fillStyle(ctx, state.color ?? baseColor, { width: placed.width, height: tall });
        if (shadow) {
          // (shadows are measured in device pixels, whatever the transform)
          const [sx, sy] = shadow.offset ?? [0, size * 0.04];
          ctx.shadowColor = shadow.color ?? 'rgba(0, 0, 0, 0.6)';
          ctx.shadowBlur = (shadow.blur ?? size * 0.12) * density * scale;
          ctx.shadowOffsetX = sx * density * scale;
          ctx.shadowOffsetY = sy * density * scale;
        }
        if (lineStroke) {
          ctx.strokeStyle = lineStroke;
          ctx.lineWidth = outline;
          ctx.lineJoin = 'round';
          ctx.strokeText(placed.text, 0, layout.ascent);
          ctx.shadowColor = 'transparent';
        }
        ctx.fillStyle = fill;
        ctx.fillText(placed.text, 0, layout.ascent);
        ctx.restore();
      }
      ctx.restore();
    }
  };
  if (Array.isArray(input)) take(input as readonly Caption[]);
  return self;
}
