// TeX to outlines. MathJax typesets a formula in this process (no LaTeX, no browser) and gives a tree of glyph
// outlines, rules and the transforms that place them. That tree is flattened here into a list of glyphs, each with
// its outline, where it sits and what it belongs to: the list everything else in this module draws from.
//
// A formula's own units are thousandths of an em, y down, from the top left corner of its box.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createCanvas, measurePath, Path2D, TenvideoError, type Rect } from '@tensorworks-net/tenvideo';
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import '@mathjax/src/js/input/tex/base/BaseConfiguration.js';
import '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import '@mathjax/src/js/input/tex/braket/BraketConfiguration.js';
import '@mathjax/src/js/input/tex/cancel/CancelConfiguration.js';
import '@mathjax/src/js/input/tex/color/ColorConfiguration.js';
import '@mathjax/src/js/input/tex/configmacros/ConfigMacrosConfiguration.js';
import '@mathjax/src/js/input/tex/html/HtmlConfiguration.js';
import '@mathjax/src/js/input/tex/mathtools/MathtoolsConfiguration.js';
import '@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js';
import '@mathjax/src/js/input/tex/textmacros/TextMacrosConfiguration.js';
import { mathjax } from '@mathjax/src/js/mathjax.js';
import { SVG } from '@mathjax/src/js/output/svg.js';

export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export interface Glyph {
  readonly index: number;                  // its place in the formula, in the order TeX set it
  readonly kind: 'path' | 'rule' | 'text';
  readonly char?: string;                  // the character, for an outline or a piece of text
  // What shape it is: two glyphs with the same key are the same outline (the same character in the same style),
  // whatever their size and place.
  readonly key: string;
  readonly matrix: Matrix;                 // from the shape's own space to the formula's
  readonly box: Rect;                      // where it is in the formula
  readonly clip?: Rect;                    // the part of the formula it shows in, when it is cut off (a stretched brace)
  readonly parts: readonly string[];       // the \part{name}{…}s it is inside, outermost first
  readonly latex: readonly string[];       // the TeX of everything it is inside, innermost first
  readonly color?: string;                 // from \color in the TeX
  readonly length: number;                 // how long its outline is, in the formula's units
}

export interface Formula {
  readonly source: string;
  readonly display: boolean;
  readonly glyphs: readonly Glyph[];
  readonly width: number;
  readonly height: number;
  readonly baseline: number;               // how far down the box the baseline is
}

export type Macros = Record<string, string | readonly [definition: string, parameters: number]>;

const PACKAGES = ['base', 'ams', 'newcommand', 'color', 'html', 'boldsymbol', 'configmacros', 'textmacros', 'cancel', 'braket', 'mathtools'];

// MathJax loads the rarer ranges of its font when they are first needed, which it can only do at once (a formula
// is typeset in one go, wherever it is asked for) when its loader is synchronous: so the files are required, as
// the ES modules they are, which Node allows.
const require = createRequire(import.meta.url);
const root = new URL('.', import.meta.resolve('@mathjax/src/js/mathjax.js'));

interface Engine { convert(source: string, display: boolean): unknown; adaptor: ReturnType<typeof liteAdaptor> }
const engines = new Map<string, Engine>();
let registered = false;

function engine(macros: Macros | undefined): Engine {
  const key = macros ? JSON.stringify(macros) : '';
  let made = engines.get(key);
  if (made) return made;
  const adaptor = liteAdaptor();
  if (!registered) {
    const loader = mathjax as unknown as { asyncLoad?: (name: string) => unknown; asyncIsSynchronous?: boolean };
    loader.asyncLoad = name => require(fileURLToPath(name.charAt(0) === '.' ? new URL(name, root) : import.meta.resolve(name)));
    loader.asyncIsSynchronous = true;
    RegisterHTMLHandler(adaptor);
    registered = true;
  }
  const input = new TeX({ packages: PACKAGES, macros: { part: ['\\class{tv-part-#1}{#2}', 2], ...macros } });
  // (inline formulas are not to be broken into lines: each is one picture)
  const output = new SVG({ fontCache: 'none', linebreaks: { inline: false } });
  const document = mathjax.document('', { InputJax: input, OutputJax: output });
  // (The font's rarer ranges are loaded once, by the first engine there is. The files then count as loaded, so an
  // engine made later, for other macros, is only told what they hold.)
  interface Range { setup(font: unknown): void }
  const font = (output as unknown as { font: { loadDynamicFilesSync(): void; constructor: { dynamicFiles: Record<string, Range>; dynamicExtensions: Map<string, { files: Record<string, Range> }> } } }).font;
  if (!engines.size) font.loadDynamicFilesSync();
  else {
    for (const range of Object.values(font.constructor.dynamicFiles)) range.setup(font);
    for (const extension of font.constructor.dynamicExtensions.values()) for (const range of Object.values(extension.files)) range.setup(font);
  }
  made = { adaptor, convert: (source, display) => document.convert(source, { display }) };
  engines.set(key, made);
  return made;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
// `inner` applied first, then `outer`
export const multiply = (outer: Matrix, inner: Matrix): Matrix => [
  outer[0] * inner[0] + outer[2] * inner[1], outer[1] * inner[0] + outer[3] * inner[1],
  outer[0] * inner[2] + outer[2] * inner[3], outer[1] * inner[2] + outer[3] * inner[3],
  outer[0] * inner[4] + outer[2] * inner[5] + outer[4], outer[1] * inner[4] + outer[3] * inner[5] + outer[5]
];
export const apply = (matrix: Matrix, x: number, y: number): [number, number] => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];

// the box round a box once a matrix has moved it
export function mapBox(matrix: Matrix, box: Rect): Rect {
  const corners = [apply(matrix, box.x, box.y), apply(matrix, box.x + box.width, box.y), apply(matrix, box.x, box.y + box.height), apply(matrix, box.x + box.width, box.y + box.height)];
  const xs = corners.map(corner => corner[0]), ys = corners.map(corner => corner[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function unite(boxes: readonly Rect[]): Rect {
  if (!boxes.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x, height: Math.max(...boxes.map(box => box.y + box.height)) - y };
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

// an SVG transform attribute as a matrix
function parseTransform(text: string | null): Matrix {
  let matrix = IDENTITY;
  for (const [, name, list] of (text ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = list.split(/[\s,]+/).filter(Boolean).map(Number);
    let step: Matrix = IDENTITY;
    if (name === 'translate') step = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
    else if (name === 'scale') step = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
    else if (name === 'matrix' && n.length === 6) step = n as unknown as Matrix;
    else if (name === 'rotate') {
      const angle = ((n[0] ?? 0) * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle), [cx = 0, cy = 0] = n.slice(1);
      step = multiply([1, 0, 0, 1, cx, cy], multiply([cos, sin, -sin, cos, 0, 0], [1, 0, 0, 1, -cx, -cy]));
    }
    matrix = multiply(matrix, step);
  }
  return matrix;
}

// An outline, measured once however often it is used
export interface Outline { readonly path: InstanceType<typeof Path2D>; readonly box: Rect; readonly length: number }
const outlines = new Map<string, Outline>();
export function outlineOf(data: string): Outline {
  let made = outlines.get(data);
  if (!made) {
    const measure = measurePath(data);
    made = { path: new Path2D(data), box: measure.bounds, length: measure.length };
    outlines.set(data, made);
  }
  return made;
}

// (for the width of a character the font has no outline for, which is drawn as text)
let ruler: ReturnType<ReturnType<typeof createCanvas>['getContext']> | undefined;
function textWidth(text: string, font: string): number {
  ruler ??= createCanvas(4, 4).getContext('2d');
  ruler.font = font;
  return ruler.measureText(text).width;
}

const formulas = new Map<string, Formula>();

// Typesets a formula. The same formula is only typeset once.
export function typeset(source: string, { display = true, macros }: { display?: boolean; macros?: Macros } = {}): Formula {
  const cacheKey = `${display ? 'D' : 'T'}${macros ? JSON.stringify(macros) : ''}\u0000${source}`;
  const cached = formulas.get(cacheKey);
  if (cached) return cached;
  const { adaptor, convert } = engine(macros);
  type Node = Parameters<typeof adaptor.getAttribute>[0];
  let container: Node;
  try { container = convert(source, display) as Node; } catch (error) {
    throw new TenvideoError(`tex: ${(error as Error).message} in ${JSON.stringify(source)}`);
  }
  const svg = adaptor.childNodes(container).find(node => adaptor.kind(node) === 'svg') as Node | undefined;
  if (!svg) throw new TenvideoError(`tex: nothing came of ${JSON.stringify(source)}`);
  const [minX, minY, width, height] = (adaptor.getAttribute(svg, 'viewBox') ?? '0 0 0 0').split(/\s+/).map(Number);
  const glyphs: Glyph[] = [];
  const attribute = (node: Node, name: string) => adaptor.getAttribute(node, name) as string | null;
  const number = (node: Node, name: string) => Number(attribute(node, name) ?? 0);

  interface Scope { matrix: Matrix; parts: readonly string[]; latex: readonly string[]; color?: string; clip?: Rect }
  const add = (scope: Scope, glyph: Pick<Glyph, 'kind' | 'char' | 'key' | 'matrix' | 'box' | 'length'>) => {
    const box = scope.clip ? intersect(glyph.box, scope.clip) : glyph.box;
    glyphs.push({ ...glyph, box, index: glyphs.length, clip: scope.clip, parts: scope.parts, latex: scope.latex, color: scope.color });
  };
  const visit = (node: Node, scope: Scope) => {
    const kind = adaptor.kind(node);
    if (kind === '#text' || kind === '#comment') return;
    const failed = attribute(node, 'data-mjx-error');
    if (failed) throw new TenvideoError(`tex: ${failed} in ${JSON.stringify(source)}`);
    if (kind === 'path') {
      const data = attribute(node, 'd');
      if (!data) return;
      const outline = outlineOf(data), matrix = multiply(scope.matrix, parseTransform(attribute(node, 'transform')));
      const code = attribute(node, 'data-c');
      add(scope, {
        kind: 'path', key: data, matrix, box: mapBox(matrix, outline.box), length: outline.length * Math.hypot(matrix[0], matrix[1]),
        char: code ? String.fromCodePoint(parseInt(code, 16)) : undefined
      });
      return;
    }
    if (kind === 'rect') {
      if (attribute(node, 'data-background')) return;
      const box = { x: number(node, 'x'), y: number(node, 'y'), width: number(node, 'width'), height: number(node, 'height') };
      const matrix = multiply(scope.matrix, parseTransform(attribute(node, 'transform')));
      const placed = multiply(matrix, [box.width, 0, 0, box.height, box.x, box.y]);      // (from the unit square)
      add(scope, { kind: 'rule', key: 'rule', matrix: placed, box: mapBox(matrix, box), length: 2 * (box.width + box.height) * Math.hypot(matrix[0], matrix[1]) });
      return;
    }
    if (kind === 'text') {
      const text = adaptor.textContent(node), size = parseFloat(attribute(node, 'font-size') ?? '1000');
      const family = attribute(node, 'font-family') ?? 'serif', font = `${size}px ${family}`;
      const matrix = multiply(scope.matrix, parseTransform(attribute(node, 'transform')));
      const box = { x: 0, y: -0.8 * size, width: textWidth(text, font), height: size };
      add(scope, { kind: 'text', key: `text:${font}:${text}`, char: text, matrix, box: mapBox(matrix, box), length: 0 });
      return;
    }
    let next = scope;
    if (kind === 'svg' && node !== svg) {
      // a piece cut out of something larger (the middle of a stretched brace): placed, scaled, and cut off at its edges
      const x = number(node, 'x'), y = number(node, 'y'), w = number(node, 'width'), h = number(node, 'height');
      const [vx = 0, vy = 0, vw = w, vh = h] = (attribute(node, 'viewBox') ?? '').split(/\s+/).filter(Boolean).map(Number);
      const inner: Matrix = [vw ? w / vw : 1, 0, 0, vh ? h / vh : 1, x - vx * (vw ? w / vw : 1), y - vy * (vh ? h / vh : 1)];
      const clip = mapBox(scope.matrix, { x, y, width: w, height: h });
      next = { ...scope, matrix: multiply(scope.matrix, inner), clip: scope.clip ? intersect(scope.clip, clip) : clip };
    } else {
      const transform = attribute(node, 'transform');
      if (transform) next = { ...next, matrix: multiply(scope.matrix, parseTransform(transform)) };
    }
    const fill = attribute(node, 'fill');
    if (fill && fill !== 'currentColor' && fill !== 'none') next = { ...next, color: fill };
    const part = (attribute(node, 'class') ?? '').split(/\s+/).find(name => name.startsWith('tv-part-'));
    if (part) next = { ...next, parts: [...next.parts, part.slice('tv-part-'.length)] };
    const latex = attribute(node, 'data-latex');
    if (latex && adaptor.kind(node) === 'g') next = { ...next, latex: [latex.trim(), ...next.latex] };
    for (const child of adaptor.childNodes(node)) visit(child as Node, next);
  };
  visit(svg, { matrix: [1, 0, 0, 1, -minX, -minY], parts: [], latex: [] });
  const formula: Formula = { source, display, glyphs, width, height, baseline: -minY };
  formulas.set(cacheKey, formula);
  return formula;
}

// The glyphs of a formula that a key names: a \part{name}{…}, or the TeX of something in it ('x^2', '\frac{1}{2}',
// '='), or a character. The first of those that finds anything.
export function select(formula: Formula, key: string): Glyph[] {
  const wanted = key.trim();
  const named = formula.glyphs.filter(glyph => glyph.parts.includes(wanted));
  if (named.length) return named;
  const written = formula.glyphs.filter(glyph => glyph.latex.includes(wanted));
  if (written.length) return written;
  return formula.glyphs.filter(glyph => glyph.char === wanted);
}
