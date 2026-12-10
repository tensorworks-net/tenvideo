// A picture made of named parts: a background colour and a list of parts, back to front. A part either gives
// its outlines at a time (those can morph into another picture's) or draws itself with the canvas (those
// cross-fade).
//
//   import { layer, morph, outline, parted, sequence } from '@tensorworks-net/tenvideo';
//
//   const one = parted({ size: [854, 480], background: '#111', parts: [
//     { name: 'door', outlines: () => [outline.box(100, 100, 200, 300, { fill: '#e11d48' })] }
//   ] });
//   const two = parted({ size: [854, 480], background: '#eee', settled: ['moon'], parts: [
//     { name: 'moon', outlines: ({ time }) => [outline.circle(600, 200 + 10 * Math.sin(time), 90, { fill: '#1d4ed8' })] },
//     { name: 'words', draw: (ctx, { enter }) => { ctx.globalAlpha *= enter(0.2, 0.5); ctx.fillText('moon', 40, 440); } }
//   ] });
//   sequence([layer(one, { duration: 3 }), morph({ pairs: [['door', 'moon']] }), layer(two, { duration: 3 })])
//
// A part that something morphs into should be `settled` in its own picture: there from the start, without the
// entrance it would otherwise make. Experimental: it may still change.
import type { Context2D } from '../canvas.ts';
import { easeOutCubic, type Ease } from '../ease.ts';
import { drawOutlines, type Outline } from '../outline.ts';
import type { Morphable, Source } from '../source.ts';
import { clamp, toSize, type Size, type SizeLike } from '../types.ts';

export interface PartFrame {
  readonly time: number;         // seconds into the picture
  readonly size: Size;           // the picture's box
  readonly settled: boolean;     // true when this part is to be there from the start, with no entrance
  // How far along an entrance is that begins at `start` and takes `length` seconds: 0 to 1, and 1 at once when settled
  enter(start: number, length: number, ease?: Ease): number;
}
export interface Part {
  name: string;
  outlines?: (frame: PartFrame) => Outline[];              // what it is made of now: this is what can morph
  draw?: (ctx: Context2D, frame: PartFrame) => void;       // …or anything the canvas can draw: this cross-fades
}
export interface PartedOptions {
  size: SizeLike;
  background?: string;           // a colour. Default: none
  parts: readonly Part[];        // back to front
  settled?: boolean | readonly string[];   // the parts (or all of them) that skip their entrance. Default none
  // The parts worth turning into something, most important first; names in a list together count as one. With
  // these, morph() pairs two pictures up by itself: first with first, second with second, the rest with the last.
  // Default: every part that has outlines, each by itself
  heroes?: readonly (string | readonly string[])[];
  duration?: number;             // default: as long as its layer
  name?: string;
}
export interface Parted extends Source {
  readonly kind: 'parted';
  readonly size: Size;
  readonly morphable: Morphable;
  readonly parts: readonly Part[];
}

export function parted({ size, background, parts, settled = false, heroes, duration, name }: PartedOptions): Parted {
  const box = toSize(size), isSettled = (part: string) => settled === true || (Array.isArray(settled) && settled.includes(part));
  const frameFor = (part: Part, time: number): PartFrame => {
    const done = isSettled(part.name);
    return { time, size: box, settled: done, enter: (start, length, ease = easeOutCubic) => (done ? 1 : ease(clamp((time - start) / length))) };
  };
  // (cut off at its edges: a picture with a background is a picture of its box)
  const draw = (ctx: Context2D, time: number, omit: readonly string[], ground: string | undefined) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, box.width, box.height);
    ctx.clip();
    if (ground) { ctx.fillStyle = ground; ctx.fillRect(0, 0, box.width, box.height); }
    for (const part of parts) {
      if (omit.includes(part.name)) continue;
      const frame = frameFor(part, time);
      if (part.outlines) drawOutlines(ctx, part.outlines(frame));
      if (part.draw) { ctx.save(); part.draw(ctx, frame); ctx.restore(); }
    }
    ctx.restore();
  };
  const self: Parted = {
    kind: 'parted', name, size: box, duration, parts,
    draw: (ctx, frame) => draw(ctx, frame.time, [], background),
    morphable: {
      names: parts.filter(part => part.outlines).map(part => part.name),
      heroes: heroes?.map(group => (typeof group === 'string' ? [group] : group)),
      background,
      // (in the order the parts are in, whatever order they are named in)
      outlines: (frame, names) => parts.filter(part => !names || names.includes(part.name)).flatMap(part => part.outlines?.(frameFor(part, frame.time)) ?? []),
      without: names => ({ kind: 'parted', name, size: box, duration, draw: (ctx, frame) => draw(ctx, frame.time, names, undefined) })
    },
    describe: () => `${parts.length} part${parts.length === 1 ? '' : 's'}`
  };
  return self;
}
