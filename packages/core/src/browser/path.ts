// A browser's Path2D, which also knows what is in it: Tenvideo measures paths and turns one into another.
import { TenvideoError } from '../types.ts';

type Command = 'M' | 'L' | 'Q' | 'C' | 'Z';
interface Step { command: Command; points: number[] }
interface Transform { a?: number; b?: number; c?: number; d?: number; e?: number; f?: number }
interface Corner { x?: number; y?: number }

const Native = globalThis.Path2D;

// Part of an ellipse as cubic curves, each a quarter turn or less, from where the pen is
function sweep(cx: number, cy: number, rx: number, ry: number, rotation: number, start: number, turn: number): Step[] {
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9)), step = turn / count, k = (4 / 3) * Math.tan(step / 4);
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const at = (x: number, y: number) => [cx + x * rx * cos - y * ry * sin, cy + x * rx * sin + y * ry * cos];
  return Array.from({ length: count }, (_, i) => {
    const a = start + step * i, b = a + step, [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
    return { command: 'C', points: [...at(ca - k * sa, sa + k * ca), ...at(cb + k * sb, sb - k * cb), ...at(cb, sb)] };
  });
}

// SVG's arc: from one point to another on an ellipse of which only the radii are given
function arcBetween(x0: number, y0: number, rx: number, ry: number, degrees: number, large: boolean, clockwise: boolean, x1: number, y1: number): Step[] {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (x0 === x1 && y0 === y1) return [];
  if (!rx || !ry) return [{ command: 'L', points: [x1, y1] }];
  const angle = (degrees * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2, px = cos * dx + sin * dy, py = cos * dy - sin * dx;
  const reach = Math.sqrt((px / rx) ** 2 + (py / ry) ** 2);
  if (reach > 1) { rx *= reach; ry *= reach; }
  const under = (rx * py) ** 2 + (ry * px) ** 2, k = (large === clockwise ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 - under) / under);
  const qx = (k * rx * py) / ry, qy = (-k * ry * px) / rx;
  const start = Math.atan2((py - qy) / ry, (px - qx) / rx), end = Math.atan2((-py - qy) / ry, (-px - qx) / rx);
  let turn = end - start;
  if (clockwise && turn < 0) turn += Math.PI * 2;
  if (!clockwise && turn > 0) turn -= Math.PI * 2;
  return sweep(cos * qx - sin * qy + (x0 + x1) / 2, sin * qx + cos * qy + (y0 + y1) / 2, rx, ry, angle, start, turn);
}

const sizes: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
// SVG path data as absolute M, L, Q, C and Z. It ends at the first thing that is not path data, as a browser's own does.
function parse(data: string): Step[] {
  const steps: Step[] = [], pattern = /([a-z])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/giy;
  let at = 0, letter = '', x = 0, y = 0, sx = 0, sy = 0, control: [string, number, number] | undefined;
  const skip = () => { while (at < data.length && /[\s,]/.test(data[at])) at++; };
  const number = (flag = false): number => {
    skip();
    if (flag) return data[at] === '0' || data[at] === '1' ? Number(data[at++]) : NaN;   // (flags may be written together)
    pattern.lastIndex = at;
    const found = pattern.exec(data);
    if (!found?.[2]) return NaN;
    at = pattern.lastIndex;
    return Number(found[2]);
  };
  for (skip(); at < data.length; skip()) {
    if (/[a-z]/i.test(data[at])) letter = data[at++];
    else if (!letter || /z/i.test(letter)) break;
    const kind = letter.toUpperCase(), relative = letter !== kind, size = sizes[kind];
    if (size === undefined || (!steps.length && kind !== 'M')) break;
    if (kind === 'Z') { steps.push({ command: 'Z', points: [] }); x = sx; y = sy; control = undefined; continue; }
    const n = Array.from({ length: size }, (_, i) => number(kind === 'A' && (i === 3 || i === 4)));
    if (n.some(Number.isNaN)) break;
    if (relative) {
      if (kind === 'H') n[0] += x; else if (kind === 'V') n[0] += y;
      else if (kind === 'A') { n[5] += x; n[6] += y; }
      else for (let i = 0; i < size; i += 2) { n[i] += x; n[i + 1] += y; }
    }
    const mirrored = (of: string): [number, number] => (control?.[0] === of ? [2 * x - control[1], 2 * y - control[2]] : [x, y]);
    let next: typeof control;
    if (kind === 'M') { steps.push({ command: 'M', points: n }); [sx, sy] = n; letter = relative ? 'l' : 'L'; }
    else if (kind === 'L') steps.push({ command: 'L', points: n });
    else if (kind === 'H') steps.push({ command: 'L', points: [n[0], y] });
    else if (kind === 'V') steps.push({ command: 'L', points: [x, n[0]] });
    else if (kind === 'C') { steps.push({ command: 'C', points: n }); next = ['C', n[2], n[3]]; }
    else if (kind === 'S') { steps.push({ command: 'C', points: [...mirrored('C'), ...n] }); next = ['C', n[0], n[1]]; }
    else if (kind === 'Q') { steps.push({ command: 'Q', points: n }); next = ['Q', n[0], n[1]]; }
    else if (kind === 'T') { const [cx, cy] = mirrored('Q'); steps.push({ command: 'Q', points: [cx, cy, ...n] }); next = ['Q', cx, cy]; }
    else steps.push(...arcBetween(x, y, n[0], n[1], n[2], n[3] === 1, n[4] === 1, n[5], n[6]));
    control = next;
    if (kind === 'H') x = n[0]; else if (kind === 'V') y = n[0]; else { x = n[size - 2]; y = n[size - 1]; }
  }
  return steps;
}

const text = (steps: readonly Step[]) => steps.map(({ command, points }) => command + points.map(value => +value.toFixed(6)).join(' ')).join('');
type Bounds = [left: number, top: number, right: number, bottom: number];
const around = (points: readonly number[]): Bounds => {
  if (!points.length) return [0, 0, 0, 0];
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) {
    bounds[0] = Math.min(bounds[0], points[i]); bounds[1] = Math.min(bounds[1], points[i + 1]);
    bounds[2] = Math.max(bounds[2], points[i]); bounds[3] = Math.max(bounds[3], points[i + 1]);
  }
  return bounds;
};

export class Path2D extends Native {
  #steps: Step[];
  #pen: [number, number] = [0, 0];
  #start: [number, number] = [0, 0];

  constructor(from?: Path2D | string) {
    super(from);
    this.#steps = from instanceof Path2D ? from.#steps.map(step => ({ ...step })) : typeof from === 'string' ? parse(from) : [];
    this.#follow(this.#steps);
  }

  #follow(steps: readonly Step[]) {
    for (const { command, points } of steps) {
      if (command === 'Z') { this.#pen = this.#start; continue; }
      this.#pen = [points[points.length - 2], points[points.length - 1]];
      if (command === 'M') this.#start = this.#pen;
    }
  }
  #add(...steps: Step[]) { this.#steps.push(...steps); this.#follow(steps); }
  // (drawing goes on from where the pen is, or begins at the first point if it is nowhere yet)
  #reach(x: number, y: number) { this.#add({ command: this.#steps.length ? 'L' : 'M', points: [x, y] }); }

  override moveTo(x: number, y: number) { super.moveTo(x, y); this.#add({ command: 'M', points: [x, y] }); }
  override lineTo(x: number, y: number) { super.lineTo(x, y); this.#reach(x, y); }
  override quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
    super.quadraticCurveTo(cx, cy, x, y);
    if (!this.#steps.length) this.#reach(cx, cy);
    this.#add({ command: 'Q', points: [cx, cy, x, y] });
  }
  override bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    super.bezierCurveTo(ax, ay, bx, by, x, y);
    if (!this.#steps.length) this.#reach(ax, ay);
    this.#add({ command: 'C', points: [ax, ay, bx, by, x, y] });
  }
  override closePath() { super.closePath(); if (this.#steps.length) this.#add({ command: 'Z', points: [] }); }
  override rect(x: number, y: number, width: number, height: number) {
    super.rect(x, y, width, height);
    this.#add({ command: 'M', points: [x, y] }, { command: 'L', points: [x + width, y] }, { command: 'L', points: [x + width, y + height] }, { command: 'L', points: [x, y + height] }, { command: 'Z', points: [] }, { command: 'M', points: [x, y] });
  }
  override roundRect(x: number, y: number, width: number, height: number, radii: number | Corner | readonly (number | Corner)[] = 0) {
    super.roundRect(x, y, width, height, radii as number);
    const list = (Array.isArray(radii) ? radii : [radii]).map((radius: number | Corner): [number, number] => (typeof radius === 'number' ? [radius, radius] : [radius.x ?? 0, radius.y ?? 0]));
    const [a, b = a, c = a, d = b] = list, corners = [a, b, c, d];
    // (radii that do not fit are all made smaller by as much)
    const fit = Math.min(1, width / (a[0] + b[0]), width / (d[0] + c[0]), height / (a[1] + d[1]), height / (b[1] + c[1])) || 0;
    const [tl, tr, br, bl] = corners.map(([rx, ry]) => [rx * fit, ry * fit]), r = x + width, bottom = y + height, quarter = Math.PI / 2;
    this.#add(
      { command: 'M', points: [x + tl[0], y] }, { command: 'L', points: [r - tr[0], y] }, ...sweep(r - tr[0], y + tr[1], tr[0], tr[1], 0, -quarter, quarter),
      { command: 'L', points: [r, bottom - br[1]] }, ...sweep(r - br[0], bottom - br[1], br[0], br[1], 0, 0, quarter),
      { command: 'L', points: [x + bl[0], bottom] }, ...sweep(x + bl[0], bottom - bl[1], bl[0], bl[1], 0, quarter, quarter),
      { command: 'L', points: [x, y + tl[1]] }, ...sweep(x + tl[0], y + tl[1], tl[0], tl[1], 0, quarter * 2, quarter), { command: 'Z', points: [] }, { command: 'M', points: [x, y] });
  }
  override ellipse(cx: number, cy: number, rx: number, ry: number, rotation: number, start: number, end: number, anticlockwise = false) {
    super.ellipse(cx, cy, rx, ry, rotation, start, end, anticlockwise);
    const full = Math.PI * 2, span = anticlockwise ? start - end : end - start;
    const turn = (span >= full ? full : ((span % full) + full) % full) * (anticlockwise ? -1 : 1);
    const x = Math.cos(start) * rx, y = Math.sin(start) * ry;
    this.#reach(cx + x * Math.cos(rotation) - y * Math.sin(rotation), cy + x * Math.sin(rotation) + y * Math.cos(rotation));
    if (turn) this.#add(...sweep(cx, cy, rx, ry, rotation, start, turn));
  }
  override arc(cx: number, cy: number, radius: number, start: number, end: number, anticlockwise = false) { this.ellipse(cx, cy, radius, radius, 0, start, end, anticlockwise); }
  override arcTo(x1: number, y1: number, x2: number, y2: number, radius: number) {
    if (!this.#steps.length) this.moveTo(x1, y1);
    const [x0, y0] = this.#pen, before = Math.atan2(y0 - y1, x0 - x1), after = Math.atan2(y2 - y1, x2 - x1);
    const half = Math.abs(Math.atan2(Math.sin(after - before), Math.cos(after - before))) / 2;
    if (!radius || (x0 === x1 && y0 === y1) || (x1 === x2 && y1 === y2) || half < 1e-9 || Math.abs(half - Math.PI / 2) < 1e-9) { this.lineTo(x1, y1); return; }
    const along = radius / Math.tan(half), far = radius / Math.sin(half), middle = before + Math.atan2(Math.sin(after - before), Math.cos(after - before)) / 2;
    const cx = x1 + Math.cos(middle) * far, cy = y1 + Math.sin(middle) * far;
    const start = Math.atan2(y1 + Math.sin(before) * along - cy, x1 + Math.cos(before) * along - cx), end = Math.atan2(y1 + Math.sin(after) * along - cy, x1 + Math.cos(after) * along - cx);
    this.arc(cx, cy, radius, start, end, Math.sin(end - start) < 0);
  }
  override addPath(path: globalThis.Path2D, transform: Transform = {}) {
    super.addPath(path, transform);
    if (!(path instanceof Path2D)) return;
    const { a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = transform;
    this.#add(...path.#steps.map(({ command, points }) => ({ command, points: points.map((value, i) => (i % 2 ? b * points[i - 1] + d * value + f : a * value + c * points[i + 1] + e)) })));
  }

  // ---- what the canvas Tenvideo renders with adds ----
  toSVGString(): string {
    // (a pen that was put down and not used leaves nothing)
    return text(this.#steps.filter((step, i) => step.command !== 'M' || (this.#steps[i + 1] && this.#steps[i + 1].command !== 'M')));
  }
  // round its points, those that pull at its curves among them
  getBounds(): Bounds { return around(this.#steps.flatMap(step => step.points)); }
  // round what is drawn
  computeTightBounds(): Bounds {
    const all: number[] = [];
    let pen = [0, 0];
    for (const { command, points } of this.#steps) {
      const p = [...pen, ...points];
      if (command === 'Q') for (let t = 0; t <= 1; t += 1 / 32) all.push(...[0, 1].map(k => (1 - t) ** 2 * p[k] + 2 * (1 - t) * t * p[k + 2] + t * t * p[k + 4]));
      else if (command === 'C') for (let t = 0; t <= 1; t += 1 / 32) all.push(...[0, 1].map(k => (1 - t) ** 3 * p[k] + 3 * (1 - t) ** 2 * t * p[k + 2] + 3 * (1 - t) * t * t * p[k + 4] + t ** 3 * p[k + 6]));
      else if (command === 'L') all.push(...p);
      if (points.length) pen = points.slice(-2);
    }
    return around(all);
  }
  // Two shapes as one. Only a union can be had here, as both of them together
  op(other: Path2D, operation: number): Path2D {
    if (operation !== PathOp.Union) throw new TenvideoError('two shapes cannot be cut out of one another in the preview');
    const both = new Path2D(this);
    both.addPath(other);
    return both;
  }
  // (the outline of a line: its own shape stands for it)
  stroke(_options?: unknown): Path2D { return new Path2D(this); }
}

export const PathOp = { Difference: 0, Intersect: 1, Union: 2, Xor: 3, ReverseDifference: 4 } as const;
export const StrokeCap = { Butt: 0, Round: 1, Square: 2 } as const;
export const StrokeJoin = { Miter: 0, Round: 1, Bevel: 2 } as const;
