// A transition in which parts of the first clip turn into parts of the second, instead of one picture giving way
// to another.
//
//   sequence([layer(one, { duration: 3 }), morph({ pairs: [['door', 'moon']] }), layer(two, { duration: 3 })])
//
// It works between clips whose sources can say what they are made of (Source.morphable): a shape (rect, ellipse,
// polygon, line, path), a group or composition of layers (its parts are its layers, by name), or a parted()
// picture. The parts named on the left of each pair become the parts named on the right, outline to outline; the
// background goes from one colour to the other; everything else fades across. Both clips keep moving while it
// happens, so a shape lands exactly where the second clip has it.
//
// Between clips that cannot be taken apart it is a crossfade. Experimental: it may still change.
import { clamp } from '../types.ts';
import { mixColor, parseColor, type Rgba } from '../color.ts';
import { easeInOutCubic, linear, toEase, type EaseLike } from '../ease.ts';
import { drawOutlines, mixOutlines } from '../outline.ts';
import type { Source } from '../source.ts';
import { defineTransition, type Transition } from './transition.ts';

export type MorphPair = readonly [from: string | readonly string[], to: string | readonly string[]];
type Heroes = readonly (readonly string[])[];

const heroesOf = (of: Source | Heroes): Heroes => {
  if (Array.isArray(of)) return of;
  const able = (of as Source).morphable;
  return able ? able.heroes ?? able.names.map(name => [name]) : [];
};

// Which parts of one clip become which of the next, going by their heroes: first into first, second into second,
// and whatever the first has left over into the last of them. (Heroes the second has left over are in no pair:
// they make their own entrance.) Give two sources, or two lists of heroes.
export function pairsBetween(a: Source | Heroes, b: Source | Heroes): MorphPair[] {
  const from = heroesOf(a), to = heroesOf(b), count = Math.min(from.length, to.length);
  return Array.from({ length: count }, (_, i): MorphPair => [i === count - 1 ? from.slice(i).flat() : from[i], to[i]]);
}
// …and so the parts of the second clip that should be `settled` in it: the ones something turns into
export const settledBy = (pairs: readonly MorphPair[]): string[] => pairs.flatMap(([, to]) => to);

export interface MorphOptions {
  pairs?: readonly MorphPair[];   // which parts become which. Default: by the two clips' heroes (pairsBetween)
  duration?: number;       // seconds. Default 1.2
  ease?: EaseLike;         // how the shapes travel. Default easeInOutCubic
  stagger?: number;        // how far the last shape sets off behind the first, as a part of the whole. Default 0.35
  leave?: number;          // the part of the transition over which the first clip's other parts fade away. Default 0.45
  arrive?: number;         // …and after which the second clip's begin to show. Default 0.2
  // Turn closed outlines to match each other before mixing them (see mixOutline). For shapes that were not drawn
  // to match and hold still. Default false
  align?: boolean;
}

const clear = (color: string): Rgba => { const [r, g, b] = parseColor(color); return [r, g, b, 0]; };

// (It draws the clips' parts itself. Masks and effects on the clips' own layers still shape what fades across,
// but not the outlines that are morphing: put those on the sequence.)
export function morph({ pairs, duration = 1.2, ease, stagger = 0.35, leave = 0.45, arrive = 0.2, align = false }: MorphOptions = {}): Transition {
  const travel = toEase(ease, easeInOutCubic), list = (names: string | readonly string[]) => (typeof names === 'string' ? [names] : names);
  const transition = defineTransition('morph', { duration }, linear, async (ctx, { from, to, progress, size }) => {
    const a = from.parts, b = to.parts;
    if (!a || !b) {
      from.draw(ctx, 1 - progress);
      ctx.globalCompositeOperation = 'lighter';
      to.draw(ctx, progress);
      return;
    }
    const chosen = pairs ?? pairsBetween(a.heroes, b.heroes), leaving = chosen.flatMap(([left]) => list(left)), arriving = chosen.flatMap(([, right]) => list(right));
    const t = travel(progress);
    if (a.background || b.background) {
      ctx.fillStyle = mixColor(a.background ?? clear(b.background!), b.background ?? clear(a.background!), t);
      ctx.fillRect(0, 0, size.width, size.height);
    }
    await a.drawWithout(ctx, leaving, 1 - easeInOutCubic(clamp(progress / leave)));
    await b.drawWithout(ctx, arriving, easeInOutCubic(clamp((progress - arrive) / (1 - arrive))));
    // (several shapes set off one after another, and all have landed by the end)
    const own = (index: number, count: number) => (count > 1 ? travel(clamp(progress * (1 + stagger) - (stagger * index) / (count - 1))) : t);
    for (const [left, right] of chosen) drawOutlines(ctx, mixOutlines(a.outlines(list(left)), b.outlines(list(right)), t, own, { align }));
  });
  return Object.assign(transition, { apart: true });
}
