// The crawl: credits moving up the frame from below, as at the end of a film.
//
//   crawl(credits)                                            // off the top, at a speed that reads comfortably
//   crawl(credits, { end: 'hold', hold: 5 })                  // the last block stops in the middle and stays
//                                                             // (everything after the last pageBreak(), if there is one,
//                                                             // by which time the rest has left the frame)
//   crawl(credits, { duration: 90 })                          // however long the list, it takes a minute and a half
//
// It moves a whole number of the render's pixels every frame unless told otherwise. Text that moves by a part of a
// pixel is drawn a little differently in each frame, and its thin strokes shimmer; moved by whole pixels every
// frame draws it the same. That makes the speed a little different from the one asked for (never by more than half
// a pixel a frame), and the crawl's length is worked out from it. A `duration` is kept exactly instead, at whatever
// speed that takes.
import { clamp, TenvideoError, toSize, type PrepareContext, type SizeLike, type Source } from '@tensorworks-net/tenvideo';
import type { Block } from './blocks.ts';
import { begin, drawPicture, drawRun, stack, type Placed } from './layout.ts';
import { creditsStyle, type StyleLike } from './style.ts';

export interface CrawlOptions {
  size?: SizeLike;             // Default [1920, 1080]
  style?: StyleLike;           // Default 'cinema'
  speed?: number;              // units a second. Default: a line crosses the frame in about eleven seconds
  duration?: number;           // seconds from the first frame to the last, instead of a speed
  whole?: boolean;             // move whole pixels every frame. Default true with a speed, false with a duration
  end?: 'off' | 'hold';        // the last line leaves at the top, or what the list ends with stops mid-frame. Default 'off'
  hold?: number;               // with 'hold', seconds the last block stays. Default 4
  settle?: number;             // with 'hold', seconds it takes to slow to a stop. Default 1.2
  lead?: number;               // how far up the frame the first line already is at the start: 0 below it, 1 at its top. Default 0
  fade?: number;               // lines fade in and out over this many units at the bottom and top edges. Default 0
  background?: string;         // painted behind. Default nothing: whatever is beneath the layer shows
}

export interface CrawlSource extends Source {
  readonly kind: 'credits-crawl';
  // once prepared: how tall the whole list is and how fast it moves, in units and units a second
  readonly height: number;
  readonly speed: number;
}

export const stepped = (block: Block) => block.type !== 'space' && block.type !== 'break';

export function crawl(credits: readonly Block[], options: CrawlOptions = {}): CrawlSource {
  const size = toSize(options.size ?? [1920, 1080]), style = creditsStyle(options.style);
  const { end = 'off', hold = 4, lead = 0, fade = 0 } = options, settle = end === 'hold' ? options.settle ?? 1.2 : 0;
  if (!credits.some(stepped)) throw new TenvideoError('crawl(): there are no credits to show');
  if (options.speed !== undefined && !(options.speed > 0)) throw new TenvideoError(`crawl(): speed is in units a second, greater than 0 (it was ${options.speed})`);
  if (options.speed !== undefined && options.duration !== undefined) throw new TenvideoError('crawl(): give a speed or a duration, not both (each decides the other)');
  let placed: Placed[] = [], distance = 0, speed = 0, quantum = 0;

  const offsetAt = (time: number) => {
    const cruise = (distance - (speed * settle) / 2) / speed, since = time - cruise;
    const moved = since <= 0 || !settle ? speed * time : distance - (speed * settle) / 2 + speed * Math.min(since, settle) - (speed * Math.min(since, settle) ** 2) / (2 * settle);
    return Math.min(distance, moved);
  };

  const self: CrawlSource & { height: number; speed: number } = {
    kind: 'credits-crawl', size, duration: undefined, height: 0, speed: 0,
    async prepare(context: PrepareContext) {
      for (const block of credits) if (block.type === 'logos') for (const item of block.items) await context.prepare(item);
      const laid = stack(credits, style, size.width);
      placed = laid.placed;
      // what stays at the end: the last block, or everything after the last pageBreak()
      const last = placed.findLast(item => stepped(item.block))!, cut = placed.findLastIndex(item => item.block.type === 'break'), start = lead * size.height;
      const first = placed.slice(cut + 1).find(item => stepped(item.block)) ?? last, above = placed.slice(0, Math.max(0, cut)).findLast(item => stepped(item.block));
      // (after a pageBreak() it stays alone: the gap there is at least what it takes for the rest to have left the frame)
      const short = end === 'hold' && above ? size.height / 2 - (last.top + last.height - first.top) / 2 - (first.top - above.top - above.height) : 0;
      if (short > 0) { for (const item of placed.slice(cut + 1)) item.top += short; laid.height += short; }
      const stays = (first.top + last.top + last.height) / 2;
      // how far it moves: until that is in the middle of the frame, or until the last line is off the top
      distance = (end === 'hold' ? size.height / 2 + stays : laid.height + size.height) - start;
      if (!(distance > 0)) throw new TenvideoError('crawl(): with this `lead` the credits are where they end before they have moved');
      if (options.duration !== undefined) {
        const moving = options.duration - (end === 'hold' ? hold + settle / 2 : 0);
        if (!(moving > 0)) throw new TenvideoError(`crawl(): a duration of ${options.duration} s leaves no time to move (the hold and the stop take ${(hold + settle / 2).toFixed(1)} s)`);
        speed = distance / moving;
        quantum = options.whole ? 1 / context.scale : 0;
      } else {
        speed = options.speed ?? size.height / 11;
        if (options.whole ?? true) {
          quantum = 1 / context.scale;
          speed = (Math.max(1, Math.round((speed * context.scale) / context.fps)) * context.fps) / context.scale;
        }
      }
      self.height = laid.height;
      self.speed = speed;
      self.duration = options.duration ?? distance / speed + (end === 'hold' ? settle / 2 + hold : 0);
    },
    sources: () => credits.flatMap(block => (block.type === 'logos' ? block.items : [])),
    describe: () => `${credits.length} blocks`,
    async draw(ctx, frame) {
      if (!placed.length) throw new TenvideoError('crawl(): drawn before it was prepared');
      const { width, height } = size;
      let offset = offsetAt(frame.time);
      if (quantum) offset = Math.min(distance, Math.round(offset / quantum) * quantum);
      const top = height - lead * height - offset;
      ctx.save();
      try {
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        ctx.clip();
        if (options.background) { ctx.fillStyle = options.background; ctx.fillRect(0, 0, width, height); }
        begin(ctx);
        // (a line is as clear as it is far from the edge, by its middle)
        const clear = (y: number) => (fade > 0 ? clamp(Math.min(y, height - y) / fade) : 1);
        for (const item of placed) {
          const y = top + item.top;
          if (y > height || y + item.height < 0) continue;
          for (const run of item.runs) {
            const middle = y + run.y - run.size * 0.35;
            if (middle > -run.size && middle < height + run.size) drawRun(ctx, run, { y, opacity: clear(middle), exact: !quantum });
          }
          for (const picture of item.pictures) await drawPicture(ctx, frame, picture, { y, opacity: clear(y + picture.y + picture.height / 2) });
        }
      } finally { ctx.restore(); }
    }
  };
  return self;
}
