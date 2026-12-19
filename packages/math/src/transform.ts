// One formula turning into another. What the two have in common moves to its new place; what only the first has
// fades away, and what only the second has fades in. "In common" is worked out from the formulas themselves: parts
// with the same \part name, then glyphs with the same outline, in order. `match` says so where that is not what
// is meant ("this x² becomes that 2x").
//
// derive() is a chain of them: a derivation, a line at a time, in one source.
import {
  clamp, mixColor, resolve, TenvideoError, tween, type Animatable, type Context2D, type DrawContext, type Rect, type Source, type TweenOptions, type Vec2
} from '@tensorworks-net/tenvideo';
import { mapBox, multiply, outlineOf, select, unite, type Formula, type Glyph, type Macros, type Matrix } from './engine.ts';
import { drawGlyph, staggered, tex, type TexSource } from './tex.ts';

export type TexLike = string | TexSource;

// what formulas given as plain TeX are made with
export interface TexLook {
  size?: number;
  fill?: string;
  display?: boolean;
  colors?: Record<string, string>;      // (keys a formula does not have are passed over: the same colors serve every step)
  macros?: Macros;
}

export interface TransformOptions extends TweenOptions, TexLook {
  name?: string;
  progress?: Animatable<number>;        // 0 to 1, instead of start, duration and ease
  // What turns into what, where the formulas' own likeness is not what is meant: a key of the first formula to a
  // key of the second (\part names, TeX, characters). The two are moved and reshaped into each other.
  match?: Record<string, string>;
  // What stays where it is: a key both formulas have ('='), or one for each. Default: the formulas' middles
  align?: string | readonly [string, string];
  arc?: number;                         // degrees: what moves goes round an arc of this angle, not straight. Default 0
}

export interface TexTransform extends Source {
  readonly kind: 'tex';
  // the point that stays put (the middle of what the formulas are aligned on), as a layer's anchor
  readonly anchor: Vec2;
}

// A glyph where a formula has been put: in units, in the box the formulas share
interface Placed { glyph: Glyph; matrix: Matrix; box: Rect; clip?: Rect; color?: string }
interface Step { source: TexSource; placed: Placed[]; fill: Animatable<string> }
interface Plan {
  pairs: [Placed, Placed][];            // the same outline, moving
  groups: [Placed[], Placed[]][];       // different outlines, one set reshaped into the other
  gone: Placed[];
  came: Placed[];
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixRect = (a: Rect, b: Rect, t: number): Rect => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), width: mix(a.width, b.width, t), height: mix(a.height, b.height, t) });

function toSource(formula: TexLike, look: TexLook): TexSource {
  if (typeof formula !== 'string') return formula;
  const made = tex(formula, { size: look.size, display: look.display, macros: look.macros, fill: look.fill });
  const colors = Object.fromEntries(Object.entries(look.colors ?? {}).filter(([key]) => select(made.formula, key).length));
  return Object.keys(colors).length ? tex(formula, { size: look.size, display: look.display, macros: look.macros, fill: look.fill, colors }) : made;
}

// Puts formulas in one box, so that what they are aligned on is at the same point in all of them
function arrange(sources: readonly TexSource[], keys: readonly (string | undefined)[]): { steps: Step[]; size: { width: number; height: number }; anchor: Vec2 } {
  const pins = sources.map((source, i): Vec2 => {
    const key = keys[i], box = key ? source.box(key) : undefined;
    if (key && !box && sources.length === 2) throw new TenvideoError(`tex: nothing in ${JSON.stringify(source.formula.source)} answers to ${JSON.stringify(key)}, which it was to be aligned on`);
    return box ? [box.x + box.width / 2, box.y + box.height / 2] : [source.size!.width / 2, source.size!.height / 2];
  });
  const left = Math.max(...pins.map(pin => pin[0])), top = Math.max(...pins.map(pin => pin[1]));
  const right = Math.max(...sources.map((source, i) => source.size!.width - pins[i][0]));
  const bottom = Math.max(...sources.map((source, i) => source.size!.height - pins[i][1]));
  const steps = sources.map((source, i): Step => {
    const scale = source.em / 1000, place: Matrix = [scale, 0, 0, scale, left - pins[i][0], top - pins[i][1]];
    return {
      source, fill: source.fill,
      placed: source.formula.glyphs.map(glyph => ({
        glyph, matrix: multiply(place, glyph.matrix), box: mapBox(place, glyph.box), clip: glyph.clip && mapBox(place, glyph.clip), color: source.colors.get(glyph) ?? glyph.color
      }))
    };
  });
  return { steps, size: { width: left + right, height: top + bottom }, anchor: [left / (left + right || 1), top / (top + bottom || 1)] };
}

// the longest run of glyphs the two lists share, in order: pairs of indices
function common(a: readonly Placed[], b: readonly Placed[]): [number, number][] {
  const n = a.length, m = b.length, table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    table[i][j] = a[i].glyph.key === b[j].glyph.key ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i].glyph.key === b[j].glyph.key) out.push([i++, j++]);
    else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  return out;
}

function plan(from: Step, to: Step, match: Record<string, string> = {}): Plan {
  const out: Plan = { pairs: [], groups: [], gone: [], came: [] };
  const usedA = new Set<Placed>(), usedB = new Set<Placed>();
  const pick = (step: Step, formula: Formula, key: string, used: Set<Placed>) => select(formula, key).map(glyph => step.placed[glyph.index]).filter(placed => !used.has(placed));
  const join = (as: Placed[], bs: Placed[]) => {
    if (!as.length || !bs.length) return;
    as.forEach(placed => usedA.add(placed));
    bs.forEach(placed => usedB.add(placed));
    if (as.length === bs.length && as.every((placed, i) => placed.glyph.key === bs[i].glyph.key)) as.forEach((placed, i) => out.pairs.push([placed, bs[i]]));
    else out.groups.push([as, bs]);
  };
  const a = from.source.formula, b = to.source.formula;
  for (const [keyA, keyB] of Object.entries(match)) {
    const as = pick(from, a, keyA, usedA), bs = pick(to, b, keyB, usedB);
    if (!as.length) throw new TenvideoError(`tex: nothing in ${JSON.stringify(a.source)} answers to ${JSON.stringify(keyA)} (match)`);
    if (!bs.length) throw new TenvideoError(`tex: nothing in ${JSON.stringify(b.source)} answers to ${JSON.stringify(keyB)} (match)`);
    join(as, bs);
  }
  // parts with the same name in both
  const names = new Set(a.glyphs.flatMap(glyph => glyph.parts));
  for (const name of names) if (b.glyphs.some(glyph => glyph.parts.includes(name))) join(pick(from, a, name, usedA), pick(to, b, name, usedB));
  // what is left: first what the two have in the same order, then anything alike
  const restA = from.placed.filter(placed => !usedA.has(placed)), restB = to.placed.filter(placed => !usedB.has(placed));
  for (const [i, j] of common(restA, restB)) { out.pairs.push([restA[i], restB[j]]); usedA.add(restA[i]); usedB.add(restB[j]); }
  for (const placed of restA) {
    if (usedA.has(placed)) continue;
    const other = restB.find(candidate => !usedB.has(candidate) && candidate.glyph.key === placed.glyph.key);
    if (other) { out.pairs.push([placed, other]); usedA.add(placed); usedB.add(other); }
  }
  out.gone = from.placed.filter(placed => !usedA.has(placed));
  out.came = to.placed.filter(placed => !usedB.has(placed));
  return out;
}

// One outline (or rule, or piece of text) under a matrix in units
function drawShape(ctx: Context2D, glyph: Glyph, matrix: Matrix, fill: string, opacity: number, clip?: Rect): void {
  if (opacity <= 0) return;
  ctx.save();
  if (clip) { ctx.beginPath(); ctx.rect(clip.x, clip.y, clip.width, clip.height); ctx.clip(); }
  ctx.transform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]);
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = fill;
  if (glyph.kind === 'rule') ctx.fillRect(0, 0, 1, 1);
  else if (glyph.kind === 'text') {
    const [, font, text] = glyph.key.match(/^text:(.*?):([\s\S]*)$/) ?? [];
    ctx.font = font;
    ctx.fillText(text, 0, 0);
  } else ctx.fill(outlineOf(glyph.key).path);
  ctx.restore();
}

// the matrix that takes one box onto another
const boxToBox = (from: Rect, to: Rect): Matrix => {
  const sx = from.width > 0 ? to.width / from.width : 1, sy = from.height > 0 ? to.height / from.height : 1;
  return [sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy];
};
const about = (box: Rect, scale: number): Matrix => {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  return [scale, 0, 0, scale, cx - cx * scale, cy - cy * scale];
};

function drawPlan(ctx: Context2D, steps: Plan, t: number, fillA: string, fillB: string, arc: number): void {
  const out = clamp(t * 2), into = clamp(t * 2 - 1);
  for (const placed of steps.gone) drawShape(ctx, placed.glyph, multiply(about(placed.box, 1 - 0.2 * smooth(out)), placed.matrix), placed.color ?? fillA, 1 - smooth(out), placed.clip);
  for (const [as, bs] of steps.groups) {
    const boxA = unite(as.map(placed => placed.box)), boxB = unite(bs.map(placed => placed.box)), now = mixRect(boxA, boxB, t);
    const fromA = boxToBox(boxA, now), fromB = boxToBox(boxB, now);
    for (const placed of as) drawShape(ctx, placed.glyph, multiply(fromA, placed.matrix), placed.color ?? fillA, 1 - smooth(t));
    for (const placed of bs) drawShape(ctx, placed.glyph, multiply(fromB, placed.matrix), placed.color ?? fillB, smooth(t));
  }
  const bend = arc ? Math.tan((arc * Math.PI) / 720) / 2 : 0;
  for (const [a, b] of steps.pairs) {
    const matrix = a.matrix.map((value, i) => mix(value, b.matrix[i], t)) as unknown as Matrix;
    let moved = matrix;
    if (bend) {
      // (round an arc: pushed sideways from the straight line by the arc's height, most in the middle)
      const dx = b.box.x + b.box.width / 2 - a.box.x - a.box.width / 2, dy = b.box.y + b.box.height / 2 - a.box.y - a.box.height / 2, lift = Math.sin(Math.PI * t) * bend;
      moved = [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] + dy * lift, matrix[5] - dx * lift];
    }
    const clip = a.clip || b.clip ? mixRect(a.clip ?? a.box, b.clip ?? b.box, t) : undefined;
    drawShape(ctx, a.glyph, moved, mixColor(a.color ?? fillA, b.color ?? fillB, t), 1, clip);
  }
  for (const placed of steps.came) drawShape(ctx, placed.glyph, multiply(about(placed.box, 0.8 + 0.2 * smooth(into)), placed.matrix), placed.color ?? fillB, smooth(into), placed.clip);
}

function drawStep(ctx: Context2D, step: Step, fill: string): void {
  for (const placed of step.placed) drawShape(ctx, placed.glyph, placed.matrix, placed.color ?? fill, 1, placed.clip);
}

const alignKeys = (align: TransformOptions['align'], count: number): (string | undefined)[] =>
  Array.from({ length: count }, (_, i) => (typeof align === 'string' ? align : align?.[Math.min(i, align.length - 1)]));

// One formula turning into another: `transformTex('a^2 + b^2', 'c^2', { start: 1, duration: 1.2 })`
export function transformTex(from: TexLike, to: TexLike, options: TransformOptions = {}): TexTransform {
  const { progress, match, align, arc = 0, name, start, duration, ease, ...look } = options;
  const sources = [toSource(from, look), toSource(to, look)];
  const { steps, size, anchor } = arrange(sources, alignKeys(align, 2));
  const moves = plan(steps[0], steps[1], match), amount = progress ?? tween(0, 1, { start, duration, ease });
  return {
    kind: 'tex', name: name ?? `${sources[0].formula.source} → ${sources[1].formula.source}`, size, anchor,
    bleed: () => Math.max(sources[0].em, sources[1].em) * 0.05,
    draw(ctx, frame) {
      const t = clamp(resolve(amount, frame.time, frame));
      const fillA = resolve(steps[0].fill, frame.time, frame), fillB = resolve(steps[1].fill, frame.time, frame);
      if (t <= 0) drawStep(ctx, steps[0], fillA);
      else if (t >= 1) drawStep(ctx, steps[1], fillB);
      else drawPlan(ctx, moves, t, fillA, fillB, arc);
    },
    describe: () => `${moves.pairs.length} glyphs move, ${moves.groups.length} parts reshaped, ${moves.gone.length} go, ${moves.came.length} come`
  };
}

export interface DeriveStep { tex: TexLike; match?: Record<string, string>; hold?: number }   // (match: from the step before to this one)

export interface DeriveOptions extends TexLook {
  name?: string;
  write?: number;                       // seconds the first line takes to be written on. Default 0: it is there
  hold?: number;                        // seconds each line stays before it changes. Default 1.5
  duration?: number;                    // seconds each change takes. Default 1
  ease?: TweenOptions['ease'];
  at?: readonly number[];               // when each change begins, in seconds, instead of `hold`: one for every step but the first
  align?: string;                       // what stays where it is from line to line ('='), in the lines that have it
  arc?: number;
}

export interface Derivation extends TexTransform {
  readonly times: readonly number[];    // when each step is reached (the first: when it is fully written)
}

// A derivation: each formula turns into the next. `derive(['(a+b)^2', '(a+b)(a+b)', 'a^2 + 2ab + b^2'], { hold: 2 })`
export function derive(lines: readonly (TexLike | DeriveStep)[], options: DeriveOptions = {}): Derivation {
  const { name, write = 0, hold = 1.5, duration = 1, ease, at, align, arc = 0, ...look } = options;
  if (!lines.length) throw new TenvideoError('derive: give at least one formula');
  const list = lines.map((line): DeriveStep => (typeof line === 'string' || 'kind' in line ? { tex: line } : line));
  if (at && at.length !== list.length - 1) throw new TenvideoError(`derive: \`at\` has ${at.length} times for ${list.length - 1} changes`);
  const sources = list.map(line => toSource(line.tex, look));
  const { steps, size, anchor } = arrange(sources, alignKeys(align, sources.length));
  const moves = steps.slice(1).map((step, i) => plan(steps[i], step, list[i + 1].match));
  const begins: number[] = [];
  for (let i = 0, time = write; i < moves.length; i++) {
    begins.push(at ? at[i] : time + (list[i].hold ?? hold));
    time = begins[i] + duration;
  }
  const times = [write, ...begins.map(time => time + duration)];
  const curve = tween(0, 1, { duration: 1, ease });
  return {
    kind: 'tex', name: name ?? `derivation (${steps.length} steps)`, size, anchor, times,
    markers: Object.fromEntries(times.map((time, i) => [`step${i + 1}`, time])),
    bleed: () => Math.max(...sources.map(source => source.em)) * 0.05,
    draw(ctx, frame) {
      const time = frame.time;
      let i = begins.length - 1;
      while (i >= 0 && time < begins[i]) i--;
      const fill = (step: Step) => resolve(step.fill, time, frame);
      if (i < 0) {
        const first = steps[0];
        if (write > 0 && time < write) {
          const scale = first.source.em / 1000, count = first.placed.length, origin = first.placed[0];
          ctx.save();
          // (the glyphs' own places are the formula's: moved to where this step sits in the shared box)
          if (origin) ctx.translate(origin.matrix[4] - origin.glyph.matrix[4] * scale, origin.matrix[5] - origin.glyph.matrix[5] * scale);
          for (const placed of first.placed) drawGlyph(ctx, placed.glyph, scale, placed.color ?? fill(first), { written: staggered(time / write, placed.glyph.index, count, 0.25) });
          ctx.restore();
        } else drawStep(ctx, first, fill(first));
        return;
      }
      const t = duration > 0 ? clamp((time - begins[i]) / duration) : 1;
      if (t >= 1) drawStep(ctx, steps[i + 1], fill(steps[i + 1]));
      else drawPlan(ctx, moves[i], curve(t, frame), fill(steps[i]), fill(steps[i + 1]), arc);
    },
    describe: () => `${steps.length} steps over ${times[times.length - 1].toFixed(2)}s`
  };
}
