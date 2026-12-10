// The three ways to use a shader, each in the place Tenvideo already has for such a thing:
//
//   shader(code)             a source: the shader draws the picture. On a layer it is placed, timed, masked, blended
//                            and filtered like any other; as a matte it is a mask.
//   shaderEffect(code)       an effect: the shader changes a layer's picture. In a layer's `effects`, in
//                            adjustment([…]) for everything beneath, in masked([…], mask) for part of a layer.
//   shaderTransition(code)   a transition: the shader makes one clip into the next, in a sequence.
import {
  defineTransition, drawLayer, TenvideoError, ImageData, linear, param, toSize,
  type Animatable, type Effect, type PrepareContext, type SizeLike, type Source, type Surface, type SurfacePool, type Transition, type TransitionOptions
} from '@tensorworks-net/tenvideo';
import type { IsfHeader } from './glsl.ts';
import { ShaderProgram, type Pixels, type ShaderCode } from './program.ts';
import { closeShaders, keeper } from './runner.ts';

// a picture from the engine, on a surface of its own
function toSurface(pool: SurfacePool, { data, width, height }: Pixels): Surface {
  const surface = pool.acquire(width, height);
  surface.ctx.putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height), 0, 0);
  return surface;
}
const opaque = (data: Uint8Array | Uint8ClampedArray) => { for (let i = 3; i < data.length; i += 4) data[i] = 255; };

// ---- a source ----
export interface ShaderOptions extends ShaderCode {
  size?: SizeLike;           // Default: the size of what it is placed in
  duration?: number;         // Default: as long as its layer
  // Pixels drawn for each pixel shown. 0.5 draws a quarter of them and is scaled up: soft pictures (gradients,
  // glows) lose nothing by it and render several times faster. Default 1
  resolution?: number;
  // keep the alpha the shader writes. Default false: the picture is opaque, as on Shadertoy
  alpha?: boolean;
}
export interface ShaderSource extends Source {
  readonly program: ShaderProgram;
  // an ISF shader's own description of itself: its inputs, with their ranges and defaults
  readonly isf: IsfHeader | undefined;
}

export function shader(code: string, { size, duration, resolution = 1, alpha = false, ...options }: ShaderOptions = {}): ShaderSource {
  const program = new ShaderProgram(code, options, 'source');
  const keep = keeper();
  if (!(resolution > 0)) throw new TenvideoError('shader: `resolution` must be greater than 0');
  return {
    kind: 'shader', name: options.name, flat: true, duration, program, isf: program.isf,
    size: size ? toSize(size) : undefined,
    sources: () => program.sources(),
    async prepare(context: PrepareContext) {
      await keep.prepare!(context);
      await program.prepare(context);
    },
    async draw(ctx, frame) {
      const { width, height } = frame.size;
      const limit = 8192, wanted = frame.density * resolution * (frame.preview ? 0.5 : 1);
      const density = Math.min(wanted, limit / Math.max(width, height));
      const picture = await program.render({
        time: frame.time, frame: frame.frame, fps: frame.fps, duration: frame.duration, size: frame.size, density,
        width: Math.max(1, Math.round(width * density)), height: Math.max(1, Math.round(height * density)), pool: frame.pool, preview: frame.preview
      });
      if (!alpha) opaque(picture.data);
      const surface = toSurface(frame.pool, picture);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(surface.canvas, 0, 0, width, height);
      ctx.restore();
      frame.pool.release(surface);
    },
    describe: () => `${program.dialect}${program.stateful ? ', frames in order' : ''}`,
    async dispose() {
      await program.dispose();
      await keep.dispose!();
    }
  };
}

// ---- an effect ----
export interface ShaderEffectOptions extends ShaderCode {
  // The sampler the layer's picture goes in. Default: iChannel0 for Shadertoy code, inputImage for ISF; for a
  // plain shader the usual names (image, tex, u_texture…), then its first sampler
  input?: string;
  // how far the shader draws beyond the layer's edges, in units (a shader that moves pixels outwards). Default 0
  padding?: Animatable<number>;
  // Whose alpha the result has: the shader's own ('shader'), the layer's as it was ('input': for shaders that
  // only change colours and write 1), or none ('opaque'). Default 'shader'
  alpha?: 'shader' | 'input' | 'opaque';
}

export function shaderEffect(code: string, { input, padding = 0, alpha = 'shader', ...options }: ShaderEffectOptions = {}): Effect {
  const program = new ShaderProgram(code, options, 'effect', { input });
  const keep = hold(program);
  return {
    kind: 'shader',
    padding: frame => Math.max(0, param(padding, frame)),
    sources: () => [keep, ...program.sources()],
    async apply(surface, frame) {
      const before = surface.ctx.getImageData(0, 0, surface.width, surface.height);
      const picture = await program.render({
        time: frame.time, frame: frame.frame, fps: frame.fps, duration: frame.duration, size: frame.size, density: frame.density,
        width: surface.width, height: surface.height, inset: frame.inset, pool: frame.pool, preview: frame.preview,
        given: { input: { data: before.data, width: surface.width, height: surface.height } }
      });
      const data = picture.data;
      if (alpha === 'opaque') opaque(data);
      else if (alpha === 'input') for (let i = 3; i < data.length; i += 4) data[i] = before.data[i];
      surface.ctx.putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), surface.width, surface.height), 0, 0);
      return surface;
    }
  };
}

// ---- a transition ----
export interface ShaderTransitionOptions extends ShaderCode, TransitionOptions {
  // The samplers the two clips go in. Default: getFromColor() and getToColor() for gl-transitions code, iChannel0
  // and iChannel1 for Shadertoy code, startImage and endImage for ISF; for a plain shader the usual names
  // (from and to…), then its first two samplers
  from?: string;
  to?: string;
}

// The shader is given `progress` (iProgress in Shadertoy code), 0 to 1. Default: half a second, at an even pace.
export function shaderTransition(code: string, { from, to, duration, ease, ...options }: ShaderTransitionOptions = {}): Transition {
  const program = new ShaderProgram(code, options, 'transition', { from, to });
  const keep = hold(program);
  const transition = defineTransition('shader', { duration, ease }, linear, async (ctx, frame) => {
    const { size, density, pool } = frame;
    const width = Math.max(1, Math.round(size.width * density)), height = Math.max(1, Math.round(size.height * density));
    const side = async (which: typeof frame.from, at?: number): Promise<Pixels> => {
      const surface = pool.acquire(width, height);
      surface.ctx.setTransform(width / size.width, 0, 0, height / size.height, 0, 0);
      if (at === undefined) which.draw(surface.ctx);
      else {
        // the clip as it was \`at\` seconds into the transition: for a shader with buffers that remember, replaying
        // the frames before one drawn out of order
        const start = which.layer.timing?.start ?? 0;
        await drawLayer(surface.ctx, which.layer, { time: start + which.time + (at - frame.time), size, duration: Infinity, frame: frame.frame, fps: frame.fps, pool, preview: frame.preview });
      }
      const data = surface.ctx.getImageData(0, 0, width, height).data;
      pool.release(surface);
      return { data, width, height };
    };
    const picture = await program.render({
      time: frame.time, frame: frame.frame, fps: frame.fps, duration: frame.duration, size, density, width, height, pool, preview: frame.preview,
      given: { from: await side(frame.from), to: await side(frame.to) }, progress: frame.progress,
      redraw: async at => ({ from: await side(frame.from, at), to: await side(frame.to, at) }),
      progressAt: at => transition.ease(Math.min(1, Math.max(0, at / frame.duration)))
    });
    const surface = toSurface(pool, picture);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(surface.canvas, 0, 0, size.width, size.height);
    pool.release(surface);
  });
  return Object.assign(transition, { sources: () => [keep, ...program.sources()] });
}

// What an effect or a transition hands the core in place of a prepare and a dispose of its own: a source that
// draws nothing, and gets the shader ready (and the engine running) before the first frame
function hold(program: ShaderProgram): Source {
  const keep = keeper();
  return {
    kind: 'shader-program',
    async prepare(context: PrepareContext) {
      await keep.prepare!(context);
      await program.prepare(context);
    },
    draw() {},
    async dispose() {
      await program.dispose();
      await keep.dispose!();
    }
  };
}

export { closeShaders };
