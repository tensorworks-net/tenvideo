// Laying credits out: each block becomes runs of text (and pictures) placed in a column of the frame, measured from
// the block's own top. A crawl stacks the blocks into one long strip; pages gather as many as fit a frame.
import { createCanvas, fillTextExact, TenvideoError, type Context2D, type DrawContext, type Source } from '@tensorworks-net/tenvideo';
import type { Block } from './blocks.ts';
import { face, type CreditsStyle, type Face, type Look } from './style.ts';

export interface Run {
  text: string;
  font: string; size: number; spacing: number; color: string;
  colors?: readonly string[];              // a color for each letter in turn, instead
  plate?: string;                          // a rounded plate behind it
  x: number;                               // where its anchor is, across the frame
  y: number;                               // its baseline, down from the block's top
  anchor: 'left' | 'center' | 'right';
  width: number;                           // as drawn
  stretch: number;                         // letters set narrower (or wider) than the face draws them
  row: number;                             // which line of the block it is on
}
export interface Picture { source: Source; x: number; y: number; width: number; height: number; row: number }
export interface Laid { block: Block; height: number; runs: Run[]; pictures: Picture[]; rows: number }

let scratch: Context2D | undefined;
const widths = new Map<string, number>();
// a text's width in a face: its letters' own, and the spacing between them (not after the last)
export function widthOf(text: string, font: string, spacing = 0): number {
  if (!text) return 0;
  const key = `${font}\u0000${text}`;
  let natural = widths.get(key);
  if (natural === undefined) {
    const ctx = (scratch ??= createCanvas(1, 1).getContext('2d'));
    ctx.font = font;
    ctx.letterSpacing = '0px';
    natural = ctx.measureText(text).width;
    if (widths.size > 20000) widths.clear();
    widths.set(key, natural);
  }
  return natural + spacing * ([...text].length - 1);
}
// how tall the face's capitals are
function capsOf(font: string, size: number): number {
  const ctx = (scratch ??= createCanvas(1, 1).getContext('2d'));
  ctx.font = font;
  const height = ctx.measureText('H').actualBoundingBoxAscent;
  return height > 0 ? height : size * 0.72;
}

const shown = (text: string, f: Face) => (f.caps ? text.toLocaleUpperCase() : text);
// a face for the text, made smaller if at its own size the text is wider than `limit`
function fitted(style: CreditsStyle, look: Look, text: string, limit: number, scale = 1): Face {
  const f = face(style, look, scale), width = widthOf(shown(text, f), f.font, f.spacing);
  return width > limit && limit > 0 ? face(style, look, (scale * limit) / width) : f;
}
// where a line's baseline is, for a line that begins at `top`: its capitals sit in the middle of the line
const baseline = (top: number, line: number, size: number) => top + line / 2 + size * 0.35;

function wrap(text: string, f: Face, limit: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && widthOf(shown(longer, f), f.font, f.spacing) > limit) { lines.push(line); line = word; } else line = longer;
    }
    lines.push(line);
  }
  return lines;
}

export function layoutBlock(block: Block, style: CreditsStyle, frameWidth: number): Laid {
  const column = frameWidth * style.width, middle = frameWidth * style.axis, left = middle - column / 2, right = middle + column / 2;
  const fromLeft = style.layout === 'left', anchor = fromLeft ? 'left' as const : 'center' as const, at = fromLeft ? left : middle;
  const runs: Run[] = [], pictures: Picture[] = [];
  let y = 0, row = 0, before = -1;
  // of several colors a line takes one by what it says (so it keeps it wherever it is shown), but never the line before's
  const pick = (text: string, colors: readonly string[]) => {
    let index = [...text].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, 7) % colors.length;
    if (index === before && colors.length > 1) index = (index + 1) % colors.length;
    return colors[(before = index)];
  };
  const put = (text: string, f: Face, x: number, top: number, line: number, side: Run['anchor'] = anchor, stretch = 1, lift = 0): Run => {
    const value = shown(text, f), made: Run = { text: value, font: f.font, size: f.size, spacing: f.spacing, color: f.colors && !f.letters ? pick(value, f.colors) : f.color, colors: f.letters ? f.colors : undefined, plate: typeof f.plate === 'string' ? f.plate : f.plate ? pick(`${value} `, f.plate) : undefined, x, y: baseline(top, line, f.size) - lift, anchor: side, width: widthOf(value, f.font, f.spacing) * stretch, stretch, row };
    runs.push(made);
    return made;
  };
  // a line of its own, in the block's alignment
  const line = (text: string, look: Look, { scale = 1, leading = style.lineHeight, limit = column } = {}) => {
    const f = fitted(style, look, text, limit, scale), height = f.size * leading;
    put(text, f, at, y, height);
    y += height; row++;
  };

  switch (block.type) {
    case 'title':
      for (const text of block.text.split('\n')) line(text, style.title, { leading: 1.2 });
      if (block.sub) { y += style.size * 0.5; line(block.sub, style.sub); }
      break;
    case 'heading':
      line(block.text, style.heading);
      break;
    case 'credit':
      line(block.role, style.role);
      y += style.size * 0.2;
      for (const name of block.names) line(name, style.lead, { leading: 1.3 });
      break;
    case 'song':
      line(`“${block.title}”`, style.song);
      for (const text of block.lines) line(text, style.note, { leading: style.lineHeight * 0.92 });
      break;
    case 'text': {
      const f = face(style, style[block.look]), limit = column * (block.width ?? (block.look === 'legal' ? 0.86 : 0.74)), height = f.size * style.lineHeight * 0.95;
      const centered = (block.align ?? anchor) === 'center', x = centered ? middle : fromLeft ? left : middle - limit / 2;
      for (const text of wrap(block.text, f, limit)) { put(text, f, x, y, height, centered ? 'center' : 'left'); y += height; row++; }
      break;
    }
    case 'roles': {
      const layout = block.layout ?? style.layout, gutter = style.gutter * style.size;
      block.rows.forEach(([role, people], index) => {
        const list = people.length ? people : [''];
        if (layout === 'split' || layout === 'leaders') {
          const limit = layout === 'split' ? (column - gutter) / 2 : column * 0.47;
          list.forEach((name, i) => {
            const f = fitted(style, style.name, name, limit), height = f.size * style.lineHeight;
            const who = put(name, f, layout === 'split' ? middle + gutter / 2 : right, y, height, layout === 'split' ? 'left' : 'right');
            if (i === 0) {
              const what = put(role, fitted(style, style.role, role, limit), layout === 'split' ? middle - gutter / 2 : left, y, height, layout === 'split' ? 'right' : 'left');
              what.y = who.y;                          // a role and its name stand on one line, whatever their sizes
              if (layout === 'leaders') {
                const dots = face(style, { ...style.role, italic: false, tracking: 0 }), unit = widthOf('. ', dots.font), room = column - what.width - who.width - style.size * 1.2;
                const count = Math.floor(room / unit);
                if (count >= 3) { const leader = put('. '.repeat(count).trimEnd(), dots, right - who.width - style.size * 0.6, y, height, 'right'); leader.y = who.y; }
              }
            }
            y += height; row++;
          });
        } else {
          line(role, style.role);
          for (const name of list) line(name, style.name);
          if (index < block.rows.length - 1) y += style.size * style.lineHeight * 0.55;
        }
      });
      break;
    }
    case 'names': {
      const f = face(style, style.name), widest = Math.max(0, ...block.names.map(name => widthOf(shown(name, f), f.font, f.spacing))), room = style.size * 1.5;
      let columns = block.columns ?? (block.names.length <= 4 ? 1 : block.names.length <= 14 ? 2 : 3);
      if (!block.columns) while (columns > 1 && widest + room > column / columns) columns--;
      if (!(columns >= 1) || !Number.isInteger(columns)) throw new TenvideoError(`names(): columns is a whole number, 1 or more (it was ${block.columns})`);
      const cell = column / columns, height = f.size * style.lineHeight;
      for (let first = 0; first < block.names.length; first += columns) {
        const these = block.names.slice(first, first + columns), shift = fromLeft ? 0 : ((columns - these.length) * cell) / 2;
        these.forEach((name, i) => put(name, fitted(style, style.name, name, cell - room / 2), left + shift + cell * (fromLeft ? i : i + 0.5), y, height));
        y += height; row++;
      }
      break;
    }
    case 'logos': {
      let height = (block.height ?? 3) * style.size, gap = (block.gap ?? 2) * style.size;
      const wide = (tall: number) => block.items.map(item => {
        if (!item.size) throw new TenvideoError(`logos(): a logo needs a size of its own (a ${item.kind} takes the size of what it is in: give it one)`);
        return (tall * item.size.width) / item.size.height;
      });
      const total = (list: number[]) => list.reduce((sum, w) => sum + w, 0) + gap * (list.length - 1);
      if (total(wide(height)) > column) { const less = column / total(wide(height)); height *= less; gap *= less; }
      const each = wide(height);
      let x = fromLeft ? left : middle - total(each) / 2;
      block.items.forEach((source, i) => { pictures.push({ source, x, y, width: each[i], height, row }); x += each[i] + gap; });
      y += height; row++;
      break;
    }
    case 'billing': {
      const o = block.options, size = style.size * (o.scale ?? 1.7), small = size * (o.label ?? 0.42), narrow = o.condense ?? 0.62, limit = column * (o.width ?? 1);
      if (!(narrow > 0)) throw new TenvideoError(`billing(): condense is greater than 0 (it was ${o.condense})`);
      const make = (px: number): Face => ({ font: `${o.weight ?? style.weight} ${px}px ${o.font ?? style.font}`, size: px, spacing: px * 0.03, color: o.color ?? style.color, caps: true });
      const big = make(size), little = make(small), word = widthOf(' ', big.font) * narrow * 1.7 + big.spacing, lift = (capsOf(big.font, size) - capsOf(little.font, small)) / 2;
      // each entry is kept whole: its small words, then its name
      const entries = block.entries.map(entry => {
        const [label, name] = typeof entry === 'string' ? ['', entry] : entry;
        const parts = [...(label ? [{ text: label, f: little }] : []), { text: name, f: big }].map(part => ({ ...part, width: widthOf(shown(part.text, part.f), part.f.font, part.f.spacing) * narrow }));
        const between = label ? word * 0.45 : 0, width = parts.reduce((sum, part) => sum + part.width, 0) + between;
        return { parts, between, width, squeeze: Math.min(1, limit / width) };
      });
      const lines: (typeof entries)[] = [];
      let current: typeof entries = [], used = 0;
      for (const entry of entries) {
        const width = entry.width * entry.squeeze;
        if (current.length && used + word + width > limit) { lines.push(current); current = []; used = 0; }
        used += (current.length ? word : 0) + width;
        current.push(entry);
      }
      if (current.length) lines.push(current);
      const height = size * 1.24;
      lines.forEach((entriesOf, index) => {
        const natural = entriesOf.reduce((sum, entry) => sum + entry.width * entry.squeeze, 0) + word * (entriesOf.length - 1);
        // a line is set to the block's full width by widening its letters and spaces alike, unless that would take
        // too much (the last line is left as it is)
        const wider = (o.justify ?? true) && index < lines.length - 1 && limit / natural <= 1.3 ? limit / natural : 1;
        const start = fromLeft ? left : middle - (natural * wider) / 2;
        let x = 0;
        for (const entry of entriesOf) {
          entry.parts.forEach((part, i) => {
            const small = part.f === little;
            put(part.text, part.f, start + x * wider, y, height, 'left', narrow * entry.squeeze * wider, small ? lift - (big.size - little.size) * 0.35 : 0);
            x += part.width * entry.squeeze + (i === 0 && entry.parts.length > 1 ? entry.between * entry.squeeze : 0);
          });
          x += word;
        }
        y += height; row++;
      });
      break;
    }
    case 'space':
      y += block.lines * style.size * style.lineHeight;
      break;
    case 'break':
      break;
  }
  return { block, height: y, runs, pictures, rows: row };
}

// The space between one block and the next, in units: a heading stands off from what came before and close to
// what it heads; a title and a credit by itself have room round them.
export function between(before: Block, after: Block, style: CreditsStyle): number {
  const gap = style.gap * style.size, loose = (block: Block) => block.type === 'title' || block.type === 'billing';
  if (before.type === 'space' || after.type === 'space') return 0;
  if (before.type === 'break' || after.type === 'break') return gap * 1.5;
  if (loose(before) || loose(after)) return gap * 2.6;
  if (before.type === 'heading') return gap * 0.5;
  if (after.type === 'heading') return gap * 2.1;
  if (before.type === 'credit' || after.type === 'credit') return gap * 1.5;
  return gap;
}

// Blocks one under another: each with where its top is
export interface Placed extends Laid { top: number }
export function stack(blocks: readonly Block[], style: CreditsStyle, frameWidth: number): { placed: Placed[]; height: number } {
  const placed: Placed[] = [];
  let y = 0;
  blocks.forEach((block, index) => {
    if (index > 0) y += between(blocks[index - 1], block, style);
    const laid = layoutBlock(block, style, frameWidth);
    placed.push({ ...laid, top: y });
    y += laid.height;
  });
  return { placed, height: y };
}

// A block cut in two after so many of its lines, where it can be: a list of roles or of names
export function splittable(block: Block): number {
  return block.type === 'roles' ? block.rows.length : block.type === 'names' ? block.names.length : 0;
}
export function split(block: Block, count: number): [Block, Block] {
  if (block.type === 'roles') return [{ ...block, rows: block.rows.slice(0, count) }, { ...block, rows: block.rows.slice(count) }];
  if (block.type === 'names') return [{ ...block, names: block.names.slice(0, count) }, { ...block, names: block.names.slice(count) }];
  throw new TenvideoError(`credits: a ${block.type} is not cut in two`);
}

// ---- drawing ----

// spread: ems added between letters; scale: about the run's middle.
// exact: every letter is put where it is asked to be, to the part of a pixel. The canvas keeps a line of text on
// whole pixels otherwise, which is sharper for a line that is still or moves by whole pixels, and makes one that
// moves slowly (a page growing, its letters drifting apart) wobble: see fillTextExact()
export interface Shift { x?: number; y?: number; opacity?: number; spread?: number; scale?: number; exact?: boolean }

export function drawRun(ctx: Context2D, run: Run, { x = 0, y = 0, opacity = 1, spread = 0, scale = 1, exact = false }: Shift = {}): void {
  if (opacity <= 0 || !run.text || scale <= 0) return;
  const write = (text: string, at: number) => (exact ? fillTextExact(ctx, text, at, 0) : ctx.fillText(text, at, 0));
  const letters = [...run.text], added = spread * run.size, width = run.width + added * (letters.length - 1) * run.stretch;
  const from = run.x + x - (run.anchor === 'center' ? width / 2 : run.anchor === 'right' ? width : 0);
  ctx.save();
  ctx.globalAlpha *= Math.min(1, opacity);
  ctx.font = run.font;
  ctx.fillStyle = run.color;
  ctx.translate(from, run.y + y);
  if (scale !== 1) { ctx.translate(width / 2, -run.size * 0.35); ctx.scale(scale, scale); ctx.translate(-width / 2, run.size * 0.35); }
  if (run.stretch !== 1) ctx.scale(run.stretch, 1);
  if (run.plate) {
    // (round the capitals' middle, with room at the ends for its round corners)
    const tall = run.size * 1.75, wide = width / run.stretch + run.size * 1.5;
    ctx.fillStyle = run.plate;
    ctx.beginPath();
    ctx.roundRect(-run.size * 0.75, -run.size * 0.35 - tall / 2, wide, tall, tall / 2);
    ctx.fill();
    ctx.fillStyle = run.color;
  }
  if (run.colors) {
    // letter by letter, each where it would have been in the whole word
    ctx.letterSpacing = '0px';
    let said = '', count = 0;
    letters.forEach((letter, i) => {
      if (letter.trim()) {
        ctx.fillStyle = run.colors![count++ % run.colors!.length];
        write(letter, widthOf(said + letter, run.font) - widthOf(letter, run.font) + (run.spacing + added) * i);
      }
      said += letter;
    });
  } else {
    ctx.letterSpacing = `${run.spacing + added}px`;
    write(run.text, 0);
  }
  ctx.restore();
}

export async function drawPicture(ctx: Context2D, frame: DrawContext, picture: Picture, { x = 0, y = 0, opacity = 1 }: Shift = {}): Promise<void> {
  if (opacity <= 0) return;
  const size = picture.source.size!, across = picture.width / size.width, down = picture.height / size.height;
  ctx.save();
  ctx.translate(picture.x + x, picture.y + y);
  ctx.scale(across, down);
  ctx.globalAlpha *= Math.min(1, opacity);
  try {
    await picture.source.draw(ctx, { ...frame, size, duration: Infinity, density: frame.density * Math.max(across, down), floats: undefined });
  } finally { ctx.restore(); }
}

// what every way of showing credits does before it draws text
export function begin(ctx: Context2D): void {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
}
