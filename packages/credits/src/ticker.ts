// The ticker: credits in one line, moving from right to left along the frame's edge, as television runs them
// under the next programme.
//
//   layer(ticker(credits, { size: [1920, 64], background: '#000' }), { position: [0, 1016], anchor: [0, 0] })
import { TenvideoError, toSize, type PrepareContext, type SizeLike, type Source } from '@tensorworks-net/tenvideo';
import type { Block } from './blocks.ts';
import { stepped } from './crawl.ts';
import { begin, drawPicture, drawRun, widthOf, type Picture, type Run } from './layout.ts';
import { creditsStyle, face, type Look, type StyleLike } from './style.ts';

export interface TickerOptions {
  size?: SizeLike;             // the strip it runs in. Default [1920, three times the style's size]
  style?: StyleLike;           // Default 'cinema'
  speed?: number;              // units a second. Default: a word crosses the strip in about nine seconds
  whole?: boolean;             // move whole pixels every frame (see crawl). Default true
  gap?: number;                // between one credit and the next, as a multiple of the style's size. Default 2.4
  background?: string;
}

export interface TickerSource extends Source {
  readonly kind: 'credits-ticker';
  readonly length: number;     // once prepared: how long the line is, units
}

export function ticker(credits: readonly Block[], options: TickerOptions = {}): TickerSource {
  const style = creditsStyle(options.style), size = toSize(options.size ?? [1920, style.size * 3]), gap = (options.gap ?? 2.4) * style.size;
  if (!credits.some(stepped)) throw new TenvideoError('ticker(): there are no credits to show');
  if (options.speed !== undefined && !(options.speed > 0)) throw new TenvideoError(`ticker(): speed is in units a second, greater than 0 (it was ${options.speed})`);
  let runs: Run[] = [], pictures: Picture[] = [], speed = 0, quantum = 0, ready = false;

  const self: TickerSource & { length: number } = {
    kind: 'credits-ticker', size, duration: undefined, length: 0,
    async prepare(context: PrepareContext) {
      for (const block of credits) if (block.type === 'logos') for (const item of block.items) await context.prepare(item);
      runs = []; pictures = [];
      const y = size.height / 2 + style.size * 0.35;
      let x = 0, row = 0;
      // everything is one line tall: a look larger than the style's own size is set at that size
      const say = (text: string, look: Look, after: number) => {
        if (!text) return;
        const f = face(style, { ...look, scale: Math.min(1, look.scale ?? 1) }), value = f.caps ? text.toLocaleUpperCase() : text, width = widthOf(value, f.font, f.spacing);
        runs.push({ text: value, font: f.font, size: f.size, spacing: f.spacing, color: f.color, x, y, anchor: 'left', width, stretch: 1, row: row++ });
        x += width + after;
      };
      const near = style.size * 0.6;
      for (const block of credits) {
        switch (block.type) {
          case 'title': say(block.text.replace(/\s+/g, ' '), style.lead, block.sub ? near : gap); if (block.sub) say(block.sub, style.sub, gap); break;
          case 'heading': x += gap * 0.6; say(block.text, style.heading, gap); break;
          case 'credit': say(block.role, style.role, near); say(block.names.join(', '), style.name, gap); break;
          case 'roles': for (const [role, people] of block.rows) { say(role, style.role, near); say(people.join(', '), style.name, gap); } break;
          case 'names': for (const name of block.names) say(name, style.name, gap * 0.6); x += gap * 0.4; break;
          case 'song': say(`“${block.title}”`, style.song, near); say(block.lines.join(', '), style.note, gap); break;
          case 'text': say(block.text.replace(/\s+/g, ' '), style[block.look], gap); break;
          case 'billing': for (const entry of block.entries) { if (typeof entry === 'string') say(entry, style.name, gap); else { say(entry[0], style.role, near); say(entry[1], style.name, gap); } } break;
          case 'logos': {
            const height = Math.min(size.height * 0.7, style.size * 1.6);
            for (const source of block.items) {
              if (!source.size) throw new TenvideoError(`logos(): a logo needs a size of its own (a ${source.kind} takes the size of what it is in: give it one)`);
              const width = (height * source.size.width) / source.size.height;
              pictures.push({ source, x, y: (size.height - height) / 2, width, height, row: row++ });
              x += width + gap;
            }
            break;
          }
          default: x += gap;
        }
      }
      self.length = x;
      speed = options.speed ?? size.width / 9;
      if (options.whole ?? true) {
        quantum = 1 / context.scale;
        speed = (Math.max(1, Math.round((speed * context.scale) / context.fps)) * context.fps) / context.scale;
      }
      self.duration = (x + size.width) / speed;
      ready = true;
    },
    sources: () => credits.flatMap(block => (block.type === 'logos' ? block.items : [])),
    async draw(ctx, frame) {
      if (!ready) throw new TenvideoError('ticker(): drawn before it was prepared');
      let offset = speed * frame.time;
      if (quantum) offset = Math.round(offset / quantum) * quantum;
      const x = size.width - offset;
      ctx.save();
      try {
        ctx.beginPath();
        ctx.rect(0, 0, size.width, size.height);
        ctx.clip();
        if (options.background) { ctx.fillStyle = options.background; ctx.fillRect(0, 0, size.width, size.height); }
        begin(ctx);
        for (const run of runs) if (x + run.x < size.width && x + run.x + run.width > 0) drawRun(ctx, run, { x, exact: !quantum });
        for (const picture of pictures) if (x + picture.x < size.width && x + picture.x + picture.width > 0) await drawPicture(ctx, frame, picture, { x });
      } finally { ctx.restore(); }
    }
  };
  return self;
}
