// Puppets: pieces of paper pinned together. A part is pinned to its parent at a point and turns about its own
// pivot; it may have several looks (mouth shapes, an open and a shut eye, a hand that points) of which one shows.
// A pose says where the parts are at a moment: a turn, a slip, a look for each part that is not at rest.
import {
  loadImage, resolve, TenvideoError,
  type Animatable, type AnimationInfo, type Context2D, type DrawContext, type Fill, type Image, type PrepareContext, type Rect, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import { hash, paint, piece, random, reach, toStyle, type PaperStyle, type Piece, type StyleName } from './paper.ts';

// One piece of paper in a part
export interface CutSpec {
  shape: string;                           // SVG path data, in the part's coordinates
  fill?: Fill;                             // Default '#d6d3d1'
  picture?: string | URL | Buffer;         // a photograph to cut the piece from, in place of a color
  at?: Vec2;                               // moved over by this much (shapes are made about the origin)
  rotate?: number;                         // degrees
  style?: Partial<PaperStyle>;             // what is different about this piece's paper
}
export type CutLike = string | CutSpec | readonly (string | CutSpec)[];

export interface PartSpec {
  shape?: string;                          // one piece: the same as cuts: [{ shape, fill, picture }]
  fill?: Fill;
  picture?: string | URL | Buffer;
  cuts?: readonly CutSpec[];               // its pieces, the first at the bottom
  looks?: Record<string, CutLike>;         // pieces of which one set shows at a time, over its own
  look?: string;                           // the one that shows at rest. Default: the first
  at?: Vec2;                               // where its pivot is pinned, in its parent's coordinates. Default [0, 0]
  pivot?: Vec2;                            // the point of it that is pinned, and that it turns about. Default [0, 0]
  rotate?: number;                         // at rest, in degrees clockwise
  scale?: number | Vec2;
  behind?: boolean;                        // under its parent instead of over it
  hide?: boolean;                          // not there until a pose shows it
  parts?: Record<string, PartSpec>;        // what is pinned to it, the first at the bottom
}

export interface PartPose {
  rotate?: number;                         // degrees, added to its rest
  move?: Vec2;                             // units, in its parent's coordinates
  scale?: number | Vec2;                   // times its rest
  look?: string;
  hide?: boolean;
  flip?: boolean;                          // mirrored left to right about its pivot
}
// what each part that is not at rest is doing, by name. `all` is the whole puppet
export type Pose = Record<string, PartPose>;

export interface PuppetOptions {
  name?: string;
  style?: PaperStyle | StyleName;          // Default 'paper'
  pose?: Animatable<Pose> | readonly Animatable<Pose>[];   // several are added together
  fps?: number;                            // poses are held at this rate, whatever the style says. 0: smooth
  scale?: number;                          // the whole puppet this many times its size (its paper keeps its grain)
  detail?: number;                         // the style's lengths times this. Default 1 / scale
  pivot?: Vec2;                            // the point `all` turns about. Default: the middle of its base
  seed?: number | string;                  // another seed is another pair of scissors
}

export interface PuppetSource extends Source {
  readonly parts: readonly string[];       // the names a pose may use
  readonly ground: Vec2;                   // its pivot as a layer's anchor: place it by its feet with { position, anchor: puppet.ground }
  anchorOf(part: string): Vec2;            // a part's pivot at rest, as a layer's anchor
  // where a part's pivot (or another point of it) is at a time, in the puppet's box: for a speech bubble, a prop
  partAt(part: string, time: number, point?: Vec2): Vec2;
  poseAt(time: number): Pose;
}

type Matrix = readonly [number, number, number, number, number, number];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
];
const through = (m: Matrix, [x, y]: Vec2): Vec2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
// pinned at `at`, turned and scaled about `pivot`
function pinned(at: Vec2, degrees: number, [sx, sy]: Vec2, pivot: Vec2): Matrix {
  const angle = (degrees * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const a = cos * sx, b = sin * sx, c = -sin * sy, d = cos * sy;
  return [a, b, c, d, at[0] - a * pivot[0] - c * pivot[1], at[1] - b * pivot[0] - d * pivot[1]];
}
const pair = (value: number | Vec2 | undefined): Vec2 => (value === undefined ? [1, 1] : typeof value === 'number' ? [value, value] : value);

interface Shape { piece: Piece; fill: Fill; matrix: Matrix; style: PaperStyle; picture?: string | URL | Buffer; image?: Image }
interface Node {
  name: string; index: number; at: Vec2; pivot: Vec2; rotate: number; scale: Vec2; hide: boolean;
  cuts: Shape[]; looks: Map<string, Shape[]>; look?: string; behind: Node[]; front: Node[];
}

// Adds poses: turns and moves add up, scales multiply, and the last to name a look (or hide, or flip) has it
export function addPoses(poses: readonly Pose[]): Pose {
  if (poses.length === 1) return poses[0];
  const out: Record<string, PartPose> = {};
  for (const pose of poses) for (const [name, part] of Object.entries(pose)) {
    const have = out[name];
    if (!have) { out[name] = { ...part }; continue; }
    if (part.rotate !== undefined) have.rotate = (have.rotate ?? 0) + part.rotate;
    if (part.move) have.move = [(have.move?.[0] ?? 0) + part.move[0], (have.move?.[1] ?? 0) + part.move[1]];
    if (part.scale !== undefined) { const [a, b] = pair(have.scale), [c, d] = pair(part.scale); have.scale = [a * c, b * d]; }
    if (part.look !== undefined) have.look = part.look;
    if (part.hide !== undefined) have.hide = part.hide;
    if (part.flip !== undefined) have.flip = part.flip;
  }
  return out;
}

const sameVec = (a: Vec2 | number | undefined, b: Vec2 | number | undefined) => { const [p, q] = pair(a), [r, s] = pair(b); return p === r && q === s; };
const samePose = (a: PartPose | undefined, b: PartPose | undefined) =>
  (a?.rotate ?? 0) === (b?.rotate ?? 0) && (a?.move?.[0] ?? 0) === (b?.move?.[0] ?? 0) && (a?.move?.[1] ?? 0) === (b?.move?.[1] ?? 0) &&
  sameVec(a?.scale, b?.scale) && a?.look === b?.look && a?.hide === b?.hide && a?.flip === b?.flip;

export function puppet(parts: Record<string, PartSpec>, options: PuppetOptions = {}): PuppetSource {
  const who = options.name ? `puppet ${JSON.stringify(options.name)}` : 'puppet';
  const style = toStyle(options.style, who), size = options.scale ?? 1, detail = options.detail ?? 1 / size;
  if (!(size > 0)) throw new TenvideoError(`${who}: scale is ${size}; give a number above 0`);
  if (!(detail > 0)) throw new TenvideoError(`${who}: detail is ${detail}; give a number above 0`);
  const fps = options.fps ?? style.fps ?? 0, seed = hash(options.seed ?? options.name ?? 'puppet');
  const poses = options.pose === undefined ? [] : Array.isArray(options.pose) ? (options.pose as readonly Animatable<Pose>[]) : [options.pose as Animatable<Pose>];

  // ---- the parts, as given ----
  const nodes = new Map<string, Node>(), roots: Node[] = [], shapes: Shape[] = [];
  const shapeOf = (spec: string | CutSpec, where: string): Shape => {
    const cut = typeof spec === 'string' ? { shape: spec } : spec;
    if (typeof cut.shape !== 'string') throw new TenvideoError(`${who}: ${where} has a piece without a shape; give SVG path data`);
    const shape: Shape = {
      piece: piece(cut.shape, seed + shapes.length * 131), fill: cut.fill ?? '#d6d3d1', picture: cut.picture,
      matrix: pinned(cut.at ?? [0, 0], cut.rotate ?? 0, [1, 1], [0, 0]), style: cut.style ? { ...style, ...cut.style } : style
    };
    shapes.push(shape);
    return shape;
  };
  const build = (name: string, spec: PartSpec, siblings: Node[]) => {
    if (name === 'all') throw new TenvideoError(`${who}: a part is called "all", which is the name of the whole puppet in a pose; call it something else`);
    if (nodes.has(name)) throw new TenvideoError(`${who}: two parts are called ${JSON.stringify(name)}; a pose moves a part by its name, so each needs its own`);
    const node: Node = {
      name, index: nodes.size, at: spec.at ?? [0, 0], pivot: spec.pivot ?? [0, 0], rotate: spec.rotate ?? 0, scale: pair(spec.scale), hide: spec.hide ?? false,
      cuts: [], looks: new Map(), behind: [], front: []
    };
    nodes.set(name, node);
    siblings.push(node);
    if (spec.shape) node.cuts.push(shapeOf({ shape: spec.shape, fill: spec.fill, picture: spec.picture }, name));
    for (const cut of spec.cuts ?? []) node.cuts.push(shapeOf(cut, name));
    for (const [look, cuts] of Object.entries(spec.looks ?? {})) {
      node.looks.set(look, (Array.isArray(cuts) ? (cuts as readonly (string | CutSpec)[]) : [cuts as string | CutSpec]).map(cut => shapeOf(cut, `${name}'s look ${JSON.stringify(look)}`)));
    }
    node.look = spec.look ?? node.looks.keys().next().value;
    if (node.look !== undefined && !node.looks.has(node.look)) throw new TenvideoError(`${who}: ${name} is to look ${JSON.stringify(node.look)}, but its looks are ${[...node.looks.keys()].join(', ') || 'none'}`);
    for (const [child, childSpec] of Object.entries(spec.parts ?? {})) build(child, childSpec, childSpec.behind ? node.behind : node.front);
  };
  for (const [name, spec] of Object.entries(parts)) build(name, spec, roots);
  if (!nodes.size) throw new TenvideoError(`${who}: no parts`);
  const names = ['all', ...nodes.keys()];
  const nodeOf = (name: string, what: string): Node => {
    const node = nodes.get(name);
    if (!node) throw new TenvideoError(`${who}: ${what} ${JSON.stringify(name)}, but there is no part of that name; its parts are ${names.join(', ')}`);
    return node;
  };

  // ---- where everything is, in a pose ----
  // every part's matrix from its own coordinates to the puppet's (before `all`), and what it shows
  interface Placed { node: Node; matrix: Matrix; cuts: readonly Shape[] }
  const placeAll = (pose: Pose, slips?: Map<Node, [number, number, number]>): Placed[] => {
    const out: Placed[] = [];
    const walk = (node: Node, parent: Matrix) => {
      const p = pose[node.name];
      if (p?.hide ?? node.hide) return;
      const [sx, sy] = pair(p?.scale), slip = slips?.get(node);
      const matrix = times(parent, pinned(
        [node.at[0] + (p?.move?.[0] ?? 0) + (slip?.[0] ?? 0), node.at[1] + (p?.move?.[1] ?? 0) + (slip?.[1] ?? 0)],
        node.rotate + (p?.rotate ?? 0) + (slip?.[2] ?? 0), [node.scale[0] * sx * (p?.flip ? -1 : 1), node.scale[1] * sy], node.pivot
      ));
      for (const child of node.behind) walk(child, matrix);
      const look = p?.look ?? node.look;
      let cuts: readonly Shape[] = node.cuts;
      if (look !== undefined) {
        const shown = node.looks.get(look);
        if (!shown) throw new TenvideoError(`${who}: a pose has ${node.name} look ${JSON.stringify(look)}, but its looks are ${[...node.looks.keys()].join(', ') || 'none'}`);
        cuts = [...node.cuts, ...shown];
      }
      out.push({ node, matrix, cuts });
      for (const child of node.front) walk(child, matrix);
    };
    for (const root of roots) walk(root, [1, 0, 0, 1, 0, 0]);
    return out;
  };

  // ---- its box: everything at rest ----
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { matrix, cuts } of placeAll({})) for (const cut of cuts) {
    const { x, y, width, height } = cut.piece.bounds, m = times(matrix, cut.matrix);
    for (const corner of [[x, y], [x + width, y], [x, y + height], [x + width, y + height]] as Vec2[]) {
      const [px, py] = through(m, corner);
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
  }
  if (!(x1 > x0 && y1 > y0)) throw new TenvideoError(`${who}: nothing of it shows at rest (every part is hidden?), so it has no size`);
  const pivot = options.pivot ?? [(x0 + x1) / 2, y1];
  // (`all` scales about the pivot, so the box does too)
  const box: Rect = { x: pivot[0] + (x0 - pivot[0]) * size, y: pivot[1] + (y0 - pivot[1]) * size, width: (x1 - x0) * size, height: (y1 - y0) * size };
  const far = Math.max(box.width, box.height) * 0.6;
  const whole = (pose: Pose): Matrix => {
    const p = pose.all, [sx, sy] = pair(p?.scale);
    return times([1, 0, 0, 1, -box.x, -box.y], pinned([pivot[0] + (p?.move?.[0] ?? 0), pivot[1] + (p?.move?.[1] ?? 0)], p?.rotate ?? 0, [size * sx * (p?.flip ? -1 : 1), size * sy], pivot));
  };

  // ---- time ----
  const still: AnimationInfo = { duration: Infinity, fps: 60 };
  const held = (time: number) => (fps > 0 ? Math.floor(time * fps + 1e-6) / fps : time);
  const poseAt = (time: number, info: AnimationInfo = still): Pose => {
    const pose = addPoses(poses.map(pose => resolve(pose, time, info)));
    for (const name of Object.keys(pose)) if (name !== 'all') nodeOf(name, 'a pose moves');
    return pose;
  };
  // (a part moved since the last held frame was put down by hand again, a little off)
  const slipsAt = (time: number, pose: Pose, info: AnimationInfo): Map<Node, [number, number, number]> | undefined => {
    const { move = 0, turn = 0 } = style.slip ?? {};
    if (!(fps > 0) || (!move && !turn) || !poses.length) return undefined;
    const step = Math.round(time * fps);
    if (step < 1) return undefined;
    const before = poseAt((step - 1) / fps, info), slips = new Map<Node, [number, number, number]>();
    for (const node of nodes.values()) {
      if (samePose(pose[node.name], before[node.name])) continue;
      const next = random(seed + node.index * 977 + step * 31);
      slips.set(node, [(next() - 0.5) * 2 * move * detail, (next() - 0.5) * 2 * move * detail, (next() - 0.5) * 2 * turn]);
    }
    return slips;
  };

  const drawAll = (ctx: Context2D, frame: DrawContext, density: number) => {
    const time = held(frame.time), pose = poseAt(time, frame), base = whole(pose);
    const variation = style.boil ? Math.floor(frame.time * style.boil + 1e-6) % 3 : 0;
    for (const { matrix, cuts } of placeAll(pose, slipsAt(time, pose, frame))) for (const cut of cuts) {
      const m = times(base, times(matrix, cut.matrix));
      ctx.save();
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      paint(ctx, cut.piece, { fill: cut.fill, style: cut.style, density, detail, variation, picture: cut.image });
      ctx.restore();
    }
  };

  const source: PuppetSource = {
    kind: 'puppet', name: options.name,
    size: { width: box.width, height: box.height },
    parts: names,
    ground: [(pivot[0] - box.x) / box.width, (pivot[1] - box.y) / box.height],
    bleed: () => far + reach(style, detail * size),
    poseAt: time => poseAt(held(time)),
    anchorOf(part) {
      const [x, y] = source.partAt(part, -1);
      return [x / box.width, y / box.height];
    },
    partAt(part, time, point) {
      // (before time 0: at rest)
      const pose = time < 0 ? {} : poseAt(held(time));
      if (part === 'all') return through(whole(pose), point ?? pivot);
      const node = nodeOf(part, 'partAt was asked for'), placed = placeAll(pose).find(entry => entry.node === node);
      if (!placed) throw new TenvideoError(`${who}: ${part} is hidden at ${time}s, so it is nowhere`);
      return through(times(whole(pose), placed.matrix), point ?? node.pivot);
    },
    async prepare(_context: PrepareContext) {
      for (const shape of shapes) if (shape.picture !== undefined && !shape.image) shape.image = await loadImage(shape.picture);
    },
    draw(ctx: Context2D, frame: DrawContext) {
      const density = frame.density * size;
      if (!style.whole || (!style.rim && !style.shadow)) { drawAll(ctx, frame, density); return; }

      // One rim and one shadow round all of it: the puppet is drawn on its own, and that is what is outlined
      const m = ctx.getTransform(), rim = style.rim ? style.rim.width * detail * density : 0;
      const shadow = style.shadow ? { offset: style.shadow.offset ?? [2, 4], blur: style.shadow.blur ?? 5, color: style.shadow.color ?? 'rgba(0, 0, 0, 0.35)' } : undefined;
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const [x, y] of [[-far, -far], [box.width + far, -far], [-far, box.height + far], [box.width + far, box.height + far]]) {
        const px = m.a * x + m.c * y + m.e, py = m.b * x + m.d * y + m.f;
        left = Math.min(left, px); right = Math.max(right, px); top = Math.min(top, py); bottom = Math.max(bottom, py);
      }
      const pad = Math.ceil(rim) + 2;
      left = Math.floor(Math.max(left, 0)) - pad; top = Math.floor(Math.max(top, 0)) - pad;
      right = Math.ceil(Math.min(right, ctx.canvas.width)) + pad; bottom = Math.ceil(Math.min(bottom, ctx.canvas.height)) + pad;
      if (right <= left || bottom <= top) return;
      const width = right - left, height = bottom - top, drawn = frame.pool.acquire(width, height);
      let tinted, grown;
      try {
        drawn.ctx.setTransform(m.a, m.b, m.c, m.d, m.e - left, m.f - top);
        drawAll(drawn.ctx, frame, density);
        if (style.rim) {
          tinted = frame.pool.acquire(width, height);
          tinted.ctx.drawImage(drawn.canvas, 0, 0);
          tinted.ctx.globalCompositeOperation = 'source-in';
          tinted.ctx.fillStyle = style.rim.color ?? '#ffffff';
          tinted.ctx.fillRect(0, 0, width, height);
          // (grown by the rim's width: the shape laid down again all round itself)
          grown = frame.pool.acquire(width, height);
          grown.ctx.drawImage(tinted.canvas, 0, 0);
          for (const r of [rim, rim / 2]) {
            const count = Math.max(12, Math.ceil((2 * Math.PI * r) / 2.5));
            for (let i = 0; i < count; i++) grown.ctx.drawImage(tinted.canvas, Math.cos((i / count) * Math.PI * 2) * r, Math.sin((i / count) * Math.PI * 2) * r);
          }
        }
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (shadow) {
          ctx.shadowColor = shadow.color;
          ctx.shadowBlur = shadow.blur * detail * density;
          ctx.shadowOffsetX = shadow.offset[0] * detail * density;
          ctx.shadowOffsetY = shadow.offset[1] * detail * density;
        }
        ctx.drawImage((grown ?? drawn).canvas, left, top);
        if (grown) {
          ctx.shadowColor = 'transparent';
          ctx.drawImage(drawn.canvas, left, top);
        }
        ctx.restore();
      } finally {
        frame.pool.release(drawn);
        frame.pool.release(tinted);
        frame.pool.release(grown);
      }
    },
    describe: () => `${nodes.size} parts, ${shapes.length} pieces`
  };
  return source;
}

// ---- one piece on its own -----------------------------------------------------------------------------------------

export interface CutOptions {
  name?: string;
  fill?: Fill;
  picture?: string | URL | Buffer;
  style?: PaperStyle | StyleName;
  detail?: number;
  seed?: number | string;
}

// One shape cut from paper, for scenery and props: a hill, a sun, a house. It is the size of the shape, wherever
// about the origin the shape is.
export function cut(shape: string, { name, fill = '#d6d3d1', picture, style: styleLike, detail = 1, seed }: CutOptions = {}): Source {
  const style = toStyle(styleLike, 'cut'), made = piece(shape, hash(seed ?? name ?? shape.length));
  const { x, y, width, height } = made.bounds;
  let image: Image | undefined;
  return {
    kind: 'cut', name,
    size: { width, height },
    bleed: () => reach(style, detail),
    async prepare() { if (picture !== undefined) image ??= await loadImage(picture); },
    draw(ctx: Context2D, frame: DrawContext) {
      ctx.save();
      ctx.translate(-x, -y);
      // (on its own a piece is the whole of itself: its rim and shadow are its own)
      paint(ctx, made, { fill, style: style.whole ? { ...style, whole: false } : style, density: frame.density, detail, picture: image, variation: style.boil ? Math.floor(frame.time * style.boil + 1e-6) % 3 : 0 });
      ctx.restore();
    }
  };
}
