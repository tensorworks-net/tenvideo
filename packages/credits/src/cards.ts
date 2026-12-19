// Pages: credits a frameful at a time, each page arriving, staying to be read and leaving.
//
//   cards(credits)                                                     // faded in and out
//   cards(credits, { transition: 'rise', stagger: 0.08 })              // each line rising in after the one above
//   cards(credits, { drift: 0.04, spread: 0.05, hold: 3 })             // growing slowly, its letters drifting apart
//   cards(credits, { transition: 'pop', stagger: 0.1, bob: 4 })        // each line popping in, then bobbing
//
// A title and a credit by itself (credit()) have a page each; the rest fill pages in order. A heading stays with
// what it heads, a list of roles or names too long for a page goes on to the next, and pageBreak() begins a new one.
import { clamp, easeInOutSine, easeOutBack, easeOutCubic, TenvideoError, toSize, type PrepareContext, type SizeLike, type Source } from '@tensorworks-net/tenvideo';
import type { Block } from './blocks.ts';
import { begin, between, drawPicture, drawRun, layoutBlock, split, splittable, type Laid, type Placed } from './layout.ts';
import { creditsStyle, type CreditsStyle, type StyleLike } from './style.ts';

export interface PageInfo { readonly index: number; readonly blocks: readonly Block[]; readonly lines: number }

export interface CardsOptions {
  size?: SizeLike;             // Default [1920, 1080]
  style?: StyleLike;           // Default 'cinema'
  hold?: number | ((page: PageInfo) => number);   // seconds a page stays, once it is all there. Default: by how many lines it has
  transition?: 'fade' | 'cut' | 'rise' | 'pop';   // Default 'fade'. 'rise': lines come up into place; 'pop': they spring out to their size
  in?: number;                 // seconds a page takes to arrive. Default 0.7 (0 for 'cut')
  out?: number;                // …and to leave. Default 0.6 (0 for 'cut')
  gap?: number;                // seconds of nothing between pages. Default 0.3
  stagger?: number;            // seconds between one line's arrival and the next's. Default 0
  drift?: number;              // how much a page grows while it is shown: 0.04 is four percent. Default 0
  spread?: number;             // ems added between its letters by the time it leaves. Default 0
  bob?: number;                // units its lines bob up and down by while it is shown, one after another. Default 0
  fill?: number;               // how much of the frame's height a page may take. Default 0.72
  apart?: boolean;             // a title and a credit by itself have a page each. Default true
  place?: number;              // where down the frame a page's middle is: 0.5 is the middle
  background?: string;
}

export interface CardsSource extends Source {
  readonly kind: 'credits-cards';
  // once prepared: when each page begins to arrive and has gone, in seconds
  readonly pages: readonly { readonly start: number; readonly end: number; readonly blocks: readonly Block[] }[];
}

interface Page { items: Placed[]; height: number; lines: number; start: number; hold: number; end: number }

// Blocks gathered into pages no taller than `limit`
export function paginate(credits: readonly Block[], style: CreditsStyle, width: number, limit: number, apart = true): Placed[][] {
  const pages: Placed[][] = [];
  let page: Laid[] = [], used = 0;
  const close = () => {
    while (page.length && page.at(-1)!.block.type === 'space') page.pop();
    if (page.length) {
      let y = 0;
      pages.push(page.map((laid, i) => { if (i > 0) y += between(page[i - 1].block, laid.block, style); const placed = { ...laid, top: y }; y += laid.height; return placed; }));
    }
    page = []; used = 0;
  };
  const room = (block: Block) => (page.length ? between(page.at(-1)!.block, block, style) : 0);
  const add = (laid: Laid) => { used += room(laid.block) + laid.height; page.push(laid); };
  const queue = [...credits];
  while (queue.length) {
    const block = queue.shift()!;
    if (block.type === 'break') { close(); continue; }
    if (block.type === 'space') { if (page.length) add(layoutBlock(block, style, width)); continue; }
    if (apart && (block.type === 'title' || block.type === 'credit')) { close(); add(layoutBlock(block, style, width)); close(); continue; }
    const laid = layoutBlock(block, style, width);
    if (used + room(block) + laid.height <= limit) { add(laid); continue; }
    // It does not fit. As many of its lines as do stay on this page (not fewer than two, unless the page is empty)
    // and the rest go on; a heading left at the foot of the page goes over with it.
    let count = 0;
    for (let n = splittable(block) - 1; n >= 1 && !count; n--) if (used + room(block) + layoutBlock(split(block, n)[0], style, width).height <= limit) count = n;
    if (count >= 2 || (count === 1 && !page.length)) {
      const [first, rest] = split(block, count);
      add(layoutBlock(first, style, width)); close();
      queue.unshift(rest);
      continue;
    }
    if (page.every(item => item.block.type === 'heading')) { add(laid); close(); continue; }   // (taller than a page, and not to be cut)
    const carried = page.at(-1)!.block.type === 'heading' ? page.pop()!.block : undefined;
    close();
    queue.unshift(...(carried ? [carried, block] : [block]));
  }
  close();
  return pages;
}

export function cards(credits: readonly Block[], options: CardsOptions = {}): CardsSource {
  const size = toSize(options.size ?? [1920, 1080]), style = creditsStyle(options.style);
  const { transition = 'fade', gap = 0.3, stagger = 0, drift = 0, spread = 0, bob = 0, fill = 0.72, place = 0.5, apart = true } = options;
  const arrive = options.in ?? (transition === 'cut' ? 0 : 0.7), leave = options.out ?? (transition === 'cut' ? 0 : 0.6);
  if (!(fill > 0 && fill <= 1)) throw new TenvideoError(`cards(): fill is a part of the frame's height, from 0 to 1 (it was ${fill})`);
  // (a page that moves has its letters placed to the part of a pixel, so that it moves evenly)
  const exact = drift !== 0 || spread !== 0 || bob !== 0 || transition === 'rise' || transition === 'pop';
  let pages: Page[] = [];

  const self: CardsSource & { pages: CardsSource['pages'] } = {
    kind: 'credits-cards', size, duration: undefined, pages: [],
    async prepare(context: PrepareContext) {
      for (const block of credits) if (block.type === 'logos') for (const item of block.items) await context.prepare(item);
      let time = 0;
      pages = paginate(credits, style, size.width, size.height * fill, apart).map((items, index) => {
        const lines = items.reduce((sum, item) => sum + item.rows, 0), last = items.at(-1)!;
        const stay = typeof options.hold === 'function' ? options.hold({ index, blocks: items.map(item => item.block), lines }) : options.hold ?? clamp(1.3 + 0.3 * lines, 1.8, 7);
        // (with a stagger the last line arrives that much later, and the page stays from then)
        const page = { items, height: last.top + last.height, lines, start: time, hold: stay, end: time + arrive + stagger * Math.max(0, lines - 1) + stay + leave };
        time = page.end + gap;
        return page;
      });
      if (!pages.length) throw new TenvideoError('cards(): there are no credits to show');
      self.duration = pages.at(-1)!.end;
      self.pages = pages.map(page => ({ start: page.start, end: page.end, blocks: page.items.map(item => item.block) }));
    },
    sources: () => credits.flatMap(block => (block.type === 'logos' ? block.items : [])),
    describe: () => `${pages.length || '?'} pages`,
    async draw(ctx, frame) {
      if (!pages.length) throw new TenvideoError('cards(): drawn before it was prepared');
      const { width, height } = size;
      ctx.save();
      try {
        if (options.background) { ctx.fillStyle = options.background; ctx.fillRect(0, 0, width, height); }
        const page = pages.find(candidate => frame.time >= candidate.start && frame.time < candidate.end);
        if (!page) return;
        const since = frame.time - page.start, length = page.end - page.start, through = since / length;
        begin(ctx);
        if (drift) {
          const grown = 1 + drift * easeInOutSine(through);
          ctx.translate(width / 2, height * place);
          ctx.scale(grown, grown);
          ctx.translate(-width / 2, -height * place);
        }
        const going = leave > 0 ? clamp((length - since) / leave) : 1, top = height * place - page.height / 2;
        let line = 0;
        for (const item of page.items) {
          const state = (row: number) => {
            const arrived = arrive > 0 ? clamp((since - (line + row) * stagger) / arrive) : since >= (line + row) * stagger ? 1 : 0, here = easeOutCubic(arrived);
            const y = top + item.top + (transition === 'rise' ? (1 - here) * style.size * 1.1 - (1 - easeOutCubic(going)) * style.size * 0.7 : 0) + (bob ? Math.sin(since * 5.6 - (line + row) * 0.9) * bob * here : 0);
            if (transition === 'pop') return { y, opacity: clamp(arrived * 4) * clamp(going * 2), spread: spread * through, scale: (arrived > 0 ? 0.3 + 0.7 * easeOutBack(arrived) : 0) * (0.6 + 0.4 * easeOutCubic(going)), exact };
            return { y, opacity: here * going, spread: spread * through, exact };
          };
          for (const run of item.runs) drawRun(ctx, run, state(run.row));
          for (const picture of item.pictures) await drawPicture(ctx, frame, picture, state(picture.row));
          line += item.rows;
        }
      } finally { ctx.restore(); }
    }
  };
  return self;
}
