// The compositor: draws a list of layers, bottom to top, as they are at one instant.
//
// For each layer that is on screen at that time it works out the layer's properties (animations, the motion it is
// entering or leaving with), sets the transform, and then takes one of two paths:
//
//  - direct: the source draws straight into the frame. Vector sources (text, shapes, Lottie) stay vector at any
//    scale, and nothing is copied. This is possible when nothing has to happen to the layer as a whole.
//  - flattened: the source draws into a surface of its own, at the density it will be shown at; the mask and the
//    effects are applied there, in the layer's own space; and the result is placed in the frame with the layer's
//    opacity and blend mode. Needed for effects, mattes, backdrop sources, and for opacity or a blend mode on a
//    source that paints more than one thing (a group at half opacity must fade as one picture, not layer by
//    layer).
//
// A group therefore behaves like Photoshop's: pass-through while nothing is applied to it, isolated once it has
// opacity, a blend mode, a mask or an effect.
//
// Both paths leave the blending to Skia, which does it on the sRGB numbers, eight bits a channel. A group that asks
// for linear light (`linear: true`) is composited here instead: each layer is drawn alone, either way above, and
// laid over the ones beneath it as floats of linear light (drawLayersLinear, and deep.ts).
import type { GradientRaster } from './gradient.ts';
import { resolve, type AnimationInfo } from './animate.ts';
import { breathe, ImageData, readPixels, type Canvas, type Context2D } from './canvas.ts';
import { acquireFloats, blendFloats, fromFloats, releaseFloats, toFloats } from './deep.ts';
import { applyEffects, type EffectFrame } from './effects/effect.ts';
import { blur } from './effects/index.ts';
import { compositeOperation, fitScale, resolveTiming, sourceSpan, sourceTimeAt, type BlendMode, type Layer } from './layer.ts';
import { clipOutline, lumaToAlpha } from './mask.ts';
import { mergeMotion, type MotionState } from './motion.ts';
import { acquireAccumulator, blurSettings, releaseAccumulator, multiply, shutterTimes, type MotionBlurOptions } from './motionblur.ts';
import { transformOutline, type Matrix, type Outline } from './outline.ts';
import type { DrawContext, FloatTarget } from './source.ts';
import type { Surface, SurfacePool } from './surface.ts';
import { clamp, EPSILON, type Size, type Vec2 } from './types.ts';

// What the compositor has to know about the group whose layers it is drawing. A source's DrawContext is one, so
// a source made of layers passes its own on: `drawLayers(ctx, layers, frame)`.
export interface FrameScope {
  readonly time: number;       // seconds, in the group's time
  readonly size: Size;         // the group's box, in units
  readonly duration: number;   // when the group ends (Infinity if nothing bounds it)
  readonly frame: number;
  readonly fps: number;
  readonly pool: SurfacePool;
  readonly preview: boolean;
  readonly linear?: boolean;   // blend the layers in linear light (and tell the groups among them to do the same)
  readonly floats?: FloatTarget;   // as in DrawContext: where the picture may be left as floats
}

// A flattened layer is never drawn larger than this on a side: beyond it, it is drawn smaller and scaled up
const MAX_RASTER = 8192;

export async function drawLayers(ctx: Context2D, layers: readonly Layer[], scope: FrameScope): Promise<void> {
  if (scope.linear) return drawLayersLinear(ctx, layers, scope);
  for (const item of layers) await drawLayer(ctx, item, scope);
}

// The layers blended in linear light. What is on the canvas already is taken as floats; each layer is drawn alone
// on a surface of its own, as it would have been drawn on the canvas, and laid over the floats with its opacity
// and blend mode (blendFloats); the result goes back to the canvas as bytes, or straight to the render as floats
// when the canvas is the render's own frame. Costs a pass over the picture for every layer, in JavaScript: at 4K
// some 40 ms a layer on top of drawing it.
export async function drawLayersLinear(ctx: Context2D, layers: readonly Layer[], scope: FrameScope, background?: GradientRaster): Promise<void> {
  const shown = layers.filter(item => layerState(item, scope));
  if (!shown.length && !background) return;
  const canvas = ctx.canvas, { width, height } = canvas, { pool } = scope;
  const target = scope.floats?.canvas === canvas ? scope.floats : undefined;
  const within: FrameScope = { ...scope, floats: undefined };
  const floats = acquireFloats(pool, width * height * 4), alone = pool.acquire(width, height);
  let beneath: Surface | undefined, taken = false;
  const put = (surface: Surface) => {
    const image = new ImageData(width, height);
    fromFloats(image.data, floats);
    surface.ctx.putImageData(image, 0, 0);
  };
  try {
    if (background) background(floats);
    else toFloats(floats, readPixels(canvas));
    const m = ctx.getTransform();
    for (const item of shown) {
      alone.ctx.reset();
      alone.ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
      // (a layer that draws from what is beneath it is given that as a picture: the floats so far, as bytes)
      const placed = await placeLayer(alone.ctx, item, within, { below: () => { put(beneath ??= pool.acquire(width, height)); return beneath.canvas; } });
      if (placed) blendFloats(floats, readPixels(alone.canvas), placed.opacity, placed.blend);
      await breathe();
    }
    if (target) { taken = true; target.take(floats); return; }
    // (written over what was there, through whatever clip the canvas has)
    put(alone);
    ctx.save();
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(alone.canvas, 0, 0);
    ctx.restore();
  } finally {
    pool.release(alone);
    pool.release(beneath);
    if (!taken) releaseFloats(pool, floats);
  }
}

// A layer as it is at one instant: when in itself and its source it is, and where, how big, how turned and how
// opaque, with its animations and the motion it is arriving or leaving with worked out. Undefined when it is not
// showing at all.
export interface LayerState {
  readonly time: number;           // seconds since the layer began
  readonly duration: number;       // how long it lasts
  readonly sourceTime: number;     // seconds into its source
  readonly sourceSpan: number;     // how much of its source's time it plays: DrawContext.duration for the source
  readonly size: Size;             // the source's box
  readonly opacity: number;
  readonly position: Vec2;         // where its anchor is, in the group's box
  readonly anchor: Vec2;           // fractions of its own box
  readonly scale: Vec2;
  readonly rotation: number;       // degrees
  readonly motion?: MotionState;
  readonly info: AnimationInfo;
}

export function layerState(item: Layer, scope: Pick<FrameScope, 'time' | 'size' | 'duration' | 'fps'>): LayerState | undefined {
  const { source, props } = item;
  if (props.visible === false) return undefined;
  const timing = item.timing ?? (item.timing = resolveTiming(item));
  const duration = Math.min(timing.duration, scope.duration - timing.start);
  const elapsed = scope.time - timing.start;
  if (elapsed < -EPSILON || elapsed >= duration - EPSILON) return undefined;
  const time = Math.max(0, elapsed);
  const info: AnimationInfo = { duration, fps: scope.fps };
  const size = source.size ?? scope.size;
  if (!(size.width > 0) || !(size.height > 0)) return undefined;

  // ---- the layer's properties at this instant ----
  let opacity = props.opacity === undefined ? 1 : resolve(props.opacity, time, info);
  let [x, y] = props.position === undefined ? [scope.size.width / 2, scope.size.height / 2] : resolve(props.position, time, info);
  const anchor = props.anchor === undefined ? ([0.5, 0.5] as const) : resolve(props.anchor, time, info);
  const scale = props.scale === undefined ? 1 : resolve(props.scale, time, info);
  let [scaleX, scaleY] = typeof scale === 'number' ? [scale, scale] : scale;
  let rotation = props.rotation === undefined ? 0 : resolve(props.rotation, time, info);
  const [fitX, fitY] = fitScale(props.fit, size, scope.size);
  scaleX *= fitX;
  scaleY *= fitY;

  // ---- the motion it is arriving or leaving with ----
  let motion: MotionState | undefined;
  const motionFrame = { size, parent: scope.size };
  if (props.enter && time < props.enter.duration)
    motion = props.enter.at(props.enter.ease(clamp(time / props.enter.duration)), motionFrame);
  if (props.exit && Number.isFinite(duration) && time > duration - props.exit.duration) {
    const leaving = props.exit.at(props.exit.ease(clamp((duration - time) / props.exit.duration)), motionFrame);
    motion = motion ? mergeMotion(motion, leaving) : leaving;
  }
  if (motion) {
    opacity *= motion.opacity ?? 1;
    x += motion.offset?.[0] ?? 0;
    y += motion.offset?.[1] ?? 0;
    const by = motion.scale ?? 1;
    scaleX *= typeof by === 'number' ? by : by[0];
    scaleY *= typeof by === 'number' ? by : by[1];
    rotation += motion.rotation ?? 0;
  }
  opacity = clamp(opacity);
  if (opacity <= 0 || scaleX === 0 || scaleY === 0) return undefined;

  const sourceTime = sourceTimeAt(item, time, info);
  return { time, duration, sourceTime, sourceSpan: sourceSpan(item, duration), size, opacity, position: [x, y], anchor: [anchor[0], anchor[1]], scale: [scaleX, scaleY], rotation, motion, info };
}

// The transform that state puts its source under: from the source's own coordinates to the group's
export function layerMatrix({ position: [x, y], anchor, scale: [scaleX, scaleY], rotation, size }: LayerState): Matrix {
  const turn = (rotation * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const a = cos * scaleX, b = sin * scaleX, c = -sin * scaleY, d = cos * scaleY, ox = -anchor[0] * size.width, oy = -anchor[1] * size.height;
  return [a, b, c, d, x + a * ox + c * oy, y + b * ox + d * oy];
}

// The outlines of a layer whose source has parts (Source.morphable), where the layer puts them: in the group's
// coordinates, with the layer's opacity. `names` picks among the source's parts; without it, all of them. (The
// layer's mask and effects are not part of an outline.)
export function layerOutlines(item: Layer, scope: FrameScope, names?: readonly string[]): Outline[] {
  const parts = item.source.morphable, state = parts && layerState(item, scope);
  if (!parts || !state) return [];
  const matrix = layerMatrix(state);
  const frame: DrawContext = {
    time: state.sourceTime, frame: scope.frame, fps: scope.fps, size: state.size, duration: state.sourceSpan,
    density: Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2])), pool: scope.pool, preview: scope.preview
  };
  return parts.outlines(frame, names).map(shape => transformOutline(shape, matrix, state.opacity));
}

export async function drawLayer(ctx: Context2D, item: Layer, scope: FrameScope): Promise<void> {
  await placeLayer(ctx, item, scope);
}

// What is left to do to a layer drawn alone, for whoever lays it over the rest
interface Placed { opacity: number; blend: BlendMode | undefined }

// Draws a layer. With `alone`, the layer is drawn as it is without its opacity and blend mode, which are returned
// for the caller to apply (it is being drawn on a surface of its own, to be blended in floats); `below` is then
// what lies beneath it, for a source that draws from that.
async function placeLayer(ctx: Context2D, item: Layer, scope: FrameScope, alone?: { below(): Canvas }): Promise<Placed | undefined> {
  const { source, props } = item;
  const state = layerState(item, scope);
  if (!state) return undefined;
  const { time, duration, sourceTime, size, opacity, motion, info, rotation } = state;
  const { width, height } = size, [x, y] = state.position, [anchorX, anchorY] = state.anchor, [scaleX, scaleY] = state.scale;

  const effects = motion?.blur ? [...(props.effects ?? []), blur(motion.blur)] : props.effects ?? [];
  const mask = props.mask;
  const operation = compositeOperation(props.blend);
  // (motion blur of the layer's own movement: its picture is made once and placed at several moments)
  const blurred = props.motionBlur && !source.backdrop ? blurSettings(props.motionBlur === true ? {} : props.motionBlur, time, info) : undefined;
  const direct = !blurred && !effects.length && mask?.kind !== 'matte' && !source.backdrop && (source.flat === true || (opacity >= 1 && operation === 'source-over'));

  ctx.save();
  try {
    const parent = ctx.getTransform();
    ctx.translate(x, y);
    if (rotation) ctx.rotate((rotation * Math.PI) / 180);
    if (scaleX !== 1 || scaleY !== 1) ctx.scale(scaleX, scaleY);
    ctx.translate(-anchorX * width, -anchorY * height);
    const matrix = ctx.getTransform();
    const density = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
    if (!(density > 0)) return undefined;
    const frame = { time: sourceTime, frame: scope.frame, fps: scope.fps, size, duration: state.sourceSpan, pool: scope.pool, preview: scope.preview, linear: scope.linear };
    const placed: Placed | undefined = alone ? { opacity, blend: props.blend } : undefined;

    if (direct) {
      if (mask?.kind === 'clip') { const { path, rule } = clipOutline(mask, size, time, info); ctx.clip(path, rule); }
      if (motion?.clip) ctx.clip(motion.clip);
      if (!alone) {
        ctx.globalAlpha *= opacity;
        ctx.globalCompositeOperation = operation;
      }
      await source.draw(ctx, { ...frame, density });
      return placed;
    }

    // ---- flattened ----
    const effectFrame = (at: number, inset: number): EffectFrame => ({ time, duration, fps: scope.fps, frame: scope.frame, size, density: at, inset, pool: scope.pool, preview: scope.preview });
    // (room for what the source draws outside its box, then for what its effects add around that)
    let padding = Math.max(0, source.bleed?.({ ...frame, density }) ?? 0);
    for (const effect of effects) padding += Math.max(0, effect.padding?.(effectFrame(density, 0)) ?? 0);
    let at = density;
    const longest = Math.max(width + padding * 2, height + padding * 2) * at;
    if (longest > MAX_RASTER) at *= MAX_RASTER / longest;
    // (a blurred layer's picture gets a transparent pixel round it: its placements between pixels then fade at the
    // edge as they should, where an image's own edge would be drawn sharp)
    // (rounded before the ceiling, so floating-point error in a product such as 100 × 1.37 adds no pixel)
    const whole = (value: number) => Math.ceil(value - 1e-6);
    const inset = whole(padding * at) + (blurred ? 1 : 0);
    const surface = scope.pool.acquire(whole(width * at) + inset * 2, whole(height * at) + inset * 2);

    // (what is beneath, for a source that draws from it: copied, since the layer is about to be drawn over it)
    let below: Surface | undefined;
    let drawBackdrop: DrawContext['drawBackdrop'];
    if (source.backdrop) {
      const snapshot = (below = scope.pool.acquire(ctx.canvas.width, ctx.canvas.height));
      snapshot.ctx.drawImage(alone ? alone.below() : ctx.canvas, 0, 0);
      const toUnits = matrix.inverse();
      drawBackdrop = target => {
        const m = target.getTransform().multiply(toUnits);
        target.save();
        target.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
        target.drawImage(snapshot.canvas, 0, 0);
        target.restore();
      };
    }

    // A layer's mask is its shape. For most layers that shape is cut before the effects, so a blur softens the
    // cut edge and a shadow follows it. A backdrop's picture is what lies beneath, and its effects are of that:
    // it is drawn with room to spare, changed, and only then cut to the layer's box and mask (frosted glass has
    // a blurred picture and a crisp edge).
    const late = source.backdrop === true;
    const outline = mask?.kind === 'clip' ? clipOutline(mask, size, time, info) : undefined;
    const cutToMatte = async (target: Surface) => {
      if (mask?.kind !== 'matte') return;
      // (the matte is a layer in this layer's box and time)
      const shape = scope.pool.acquire(target.width, target.height);
      shape.ctx.setTransform(at, 0, 0, at, inset, inset);
      await drawLayer(shape.ctx, mask.layer, { ...scope, time, size, duration });
      shape.ctx.resetTransform();
      if (mask.mode === 'luma') lumaToAlpha(shape);
      target.ctx.save();
      target.ctx.resetTransform();
      target.ctx.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in';
      target.ctx.drawImage(shape.canvas, 0, 0);
      target.ctx.restore();
      scope.pool.release(shape);
    };

    const own = surface.ctx;
    own.save();
    own.setTransform(at, 0, 0, at, inset, inset);
    if (outline && !late) own.clip(outline.path, outline.rule);
    await source.draw(own, { ...frame, density: at, drawBackdrop });
    own.restore();
    if (!late) await cutToMatte(surface);

    const result = await applyEffects(surface, effects, effectFrame(at, inset));
    if (late) await cutToMatte(result);

    if (blurred) {
      // (each moment is placed with the opacity the layer has then, so none is left to apply)
      placeBlurred(ctx, [parent.a, parent.b, parent.c, parent.d, parent.e, parent.f], item, scope, result, at, inset, alone ? 'source-over' : operation, blurred);
      scope.pool.release(result);
      scope.pool.release(below);
      return placed && { ...placed, opacity: 1 };
    }
    if (motion?.clip) ctx.clip(motion.clip);
    if (late) {
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.clip();
      if (outline) ctx.clip(outline.path, outline.rule);
    }
    ctx.scale(1 / at, 1 / at);
    if (!alone) {
      ctx.globalAlpha *= opacity;
      ctx.globalCompositeOperation = operation;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(result.canvas, -inset, -inset);
    scope.pool.release(result);
    scope.pool.release(below);
    return placed;
  } finally {
    ctx.restore();
  }
}

// A layer's finished picture (masked, with its effects) placed at each moment across the shutter, where the layer
// is at that moment, and averaged: motion blur of the layer's own movement, at the cost of a few placements of one
// picture rather than drawing its source again. (The picture is the one at the frame's own time: what moves inside
// the source is not blurred; motionBlur(source) is for that.)
function placeBlurred(ctx: Context2D, parent: Matrix, item: Layer, scope: FrameScope, picture: Surface, at: number, inset: number, operation: GlobalCompositeOperation, options: Required<MotionBlurOptions>): void {
  const moments = shutterTimes(scope.time, scope.fps, options).map(time => layerState(item, { ...scope, time }));
  // each moment's matrix from the picture's pixels to the target's
  const toPixel = (state: LayerState): Matrix => multiply(multiply(parent, layerMatrix(state)), [1 / at, 0, 0, 1 / at, -inset / at, -inset / at]);
  const matrices = moments.map(state => state && toPixel(state));
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const m of matrices) {
    if (!m) continue;
    for (const [u, v] of [[0, 0], [picture.width, 0], [0, picture.height], [picture.width, picture.height]]) {
      const px = m[0] * u + m[2] * v + m[4], py = m[1] * u + m[3] * v + m[5];
      left = Math.min(left, px); right = Math.max(right, px); top = Math.min(top, py); bottom = Math.max(bottom, py);
    }
  }
  left = Math.max(0, Math.floor(left)); top = Math.max(0, Math.floor(top));
  right = Math.min(ctx.canvas.width, Math.ceil(right)); bottom = Math.min(ctx.canvas.height, Math.ceil(bottom));
  if (!(right > left && bottom > top)) return;
  const width = right - left, height = bottom - top;
  const surface = scope.pool.acquire(width, height), sum = acquireAccumulator(scope.pool, width, height, scope.linear);
  moments.forEach((state, i) => {
    const m = matrices[i];
    if (!state || !m) { sum.skip(); return; }
    const own = surface.ctx;
    own.reset();
    if (state.motion?.clip) {
      const layerToPixel = multiply(parent, layerMatrix(state));
      own.setTransform(layerToPixel[0], layerToPixel[1], layerToPixel[2], layerToPixel[3], layerToPixel[4] - left, layerToPixel[5] - top);
      own.clip(state.motion.clip);
    }
    own.setTransform(m[0], m[1], m[2], m[3], m[4] - left, m[5] - top);
    own.globalAlpha = state.opacity;
    // (linear filtering: a picture moved by part of a pixel then covers each pixel by as much as it should, where
    // a cubic filter would ring at its edges)
    own.imageSmoothingEnabled = true;
    own.imageSmoothingQuality = 'medium';
    own.drawImage(picture.canvas, 0, 0);
    sum.add(surface);
  });
  sum.write(surface);
  releaseAccumulator(scope.pool, sum);
  ctx.resetTransform();
  ctx.globalCompositeOperation = operation;
  ctx.drawImage(surface.canvas, left, top);
  scope.pool.release(surface);
}
