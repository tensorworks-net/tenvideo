// The Source contract: the one interface between the core and everything that can appear in a frame. A solid
// colour, a line of text, a video file, a Lottie animation, a recording of a web page and a whole nested
// composition are all sources. The compositor asks a source only two things: how big and how long it is, and to
// draw itself at a time. Everything else (where it sits, when, how it blends, what filters it) belongs to the
// layer that shows it.
//
// Writing a module is writing a source (or an effect, or a transition): see docs/modules.md.
import type { AudioClip } from './audio.ts';
import type { Canvas, Context2D } from './canvas.ts';
import type { Layer } from './layer.ts';
import type { Outline } from './outline.ts';
import type { SurfacePool } from './surface.ts';
import type { Size } from './types.ts';

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  // a status line rewritten in place (frames rendered, frames recorded); `total` when it is known
  progress(label: string, done: number, total?: number): void;
}

// What the core offers a source while it gets ready, once, before the first frame.
export interface PrepareContext {
  readonly fps: number;          // the render's frame rate
  readonly scale: number;        // device pixels per composition unit in this render (2 for 1920×1080 rendered at 4K)
  readonly cacheDir: string;     // a folder that lasts between renders, for what is slow to make (a recording's frames)
  readonly reuse: boolean;       // the user asked for what is already in the cache to be used as it is
  readonly preview: boolean;     // a quick look: trade quality for speed where that is possible
  readonly log: Logger;
  readonly signal: AbortSignal;  // aborted when the render is cancelled
  // prepares another source, once however often it is asked (a group its layers', a wrapper the source inside it)
  prepare(source: Source): Promise<void>;
}

// What a source is told each time it draws.
export interface DrawContext {
  readonly time: number;         // seconds into the source itself: 0 is its first frame
  readonly frame: number;        // the output frame being rendered
  readonly fps: number;
  readonly size: Size;           // the box to draw in, in units: the source's own size, or its parent's if it has none
  readonly duration: number;     // how long the layer showing it lasts, in seconds (Infinity if nothing bounds it)
  readonly density: number;      // device pixels per unit under the context's current transform
  readonly pool: SurfacePool;    // scratch surfaces: acquire, use, release before returning
  readonly preview: boolean;
  // for a source with `backdrop: true`: draws what is already in the frame beneath it, in place
  drawBackdrop?(ctx: Context2D): void;
  // Its layers are to be blended in linear light (deep.ts). A group takes this from the group it is in unless it
  // says otherwise itself; a source that wraps another passes it on with the rest ({ ...frame }).
  readonly linear?: boolean;
  // Somewhere to leave the picture as floats instead of drawing it: see FloatTarget. Only the render's own frame has one.
  readonly floats?: FloatTarget;
}

// A canvas that will be read as floats as soon as the source has drawn on it: the render's frame, when it is being
// added up in more than eight bits. A source that has the whole picture in floats already (a group compositing in
// linear light) hands them over with take() instead of rounding them to bytes for the canvas, and then draws
// nothing. It applies to a draw into that very canvas and no other: check `canvas` against the context's.
export interface FloatTarget {
  readonly canvas: Canvas;
  // the whole picture, premultiplied linear light, canvas.width × canvas.height × 4 numbers. The array becomes the
  // target's own (it gives it back to the pool the frame's scratch surfaces come from)
  take(floats: Float32Array): void;
}

// What a source is made of, for a transition that turns a part of one clip into a part of the next (morph).
// A source with parts gives them as outlines (outline.ts), and can be drawn with some of them taken out, while
// the transition draws those itself on their way to being something else. Experimental: it may still change.
export interface Morphable {
  // its parts that have outlines, back to front. A single shape is one part, under its own name
  readonly names: readonly string[];
  // The parts worth turning into something, most important first; names in a list together count as one. With
  // these, morph() pairs two clips up by itself. Default: every name, each by itself
  readonly heroes?: readonly (readonly string[])[];
  // a colour it paints beneath everything, which a morph takes on its way to the next clip's
  readonly background?: string;
  // the outlines of the parts named (all of them if none are) at frame.time, in the source's own coordinates
  outlines(frame: DrawContext, names?: readonly string[]): Outline[];
  // the same source without the parts named, and without its background
  without(names: readonly string[]): Source;
}

export interface Source {
  // what it is, for logs and `tenvideo info`: 'text', 'video', 'browser'…
  readonly kind: string;
  name?: string;

  // Its own size in units, once prepared. A source without one (a fill, a group, an adjustment) takes the size of
  // whatever it is placed in.
  size?: Size;
  // Its own length in seconds, once prepared. A source without one is a still: it lasts as long as its layer.
  duration?: number;
  // True when draw() is a single paint (one drawImage, one fillRect), so opacity and blend modes can be applied
  // as it draws. Anything that paints several overlapping things leaves this off and is flattened first.
  flat?: boolean;
  // How far it may draw outside its box, in units, at a frame (a stroke's outer half, a miter's point): a layer
  // that has to be flattened (faded, filtered) gets that much room, so nothing of it is cut off. Default 0
  bleed?(frame: DrawContext): number;
  // True when it draws from what is beneath it (adjustment layers, frosted glass): draw() gets drawBackdrop.
  backdrop?: boolean;
  // What it is made of, when it can say: see Morphable.
  morphable?: Morphable;
  // Named moments in its own time, in seconds (a recording's `demo.mark('saved')`), for timing other layers by.
  markers?: Record<string, number>;

  // Loads, measures, records: whatever makes size, duration and draw() ready. Called once per render.
  prepare?(context: PrepareContext): void | Promise<void>;

  // Roughly how many bytes of memory it takes to draw from it, beyond the frame that is drawn: a video's decoder, for one. By this a
  // render works out how many threads there is room for.
  holds?: number;

  // Draws the source as it is at `frame.time`, in its own coordinates: (0, 0) to (size.width, size.height). The
  // context arrives with the layer's transform (and, for a flat source, its opacity and blend mode) already set;
  // leave it as it was found (save/restore around anything changed).
  draw(ctx: Context2D, frame: DrawContext): void | Promise<void>;

  // The sound it brings, in its own time. Through a layer it is told `shown`, how many seconds of its own time the
  // layer plays (one pass, for a loop), which a source made of layers needs for those that last as long as it does.
  audio?(shown?: number): AudioClip[];
  // The layers inside it, for sources that are made of layers.
  children?(): readonly Layer[];
  // Other sources it draws from that are not layers in it (a shader's textures, a sequence's transitions' own).
  // It prepares them itself, with context.prepare; listing them here has them disposed of with it.
  sources?(): readonly Source[];
  // A few words for `tenvideo info` (a file name, a text's first words).
  describe?(): string;
  // Frees what prepare() took (a decoder, a browser, file handles). Called once, after the last frame.
  dispose?(): void | Promise<void>;
}

// A helper for type inference when writing a source as an object literal.
export const defineSource = <T extends Source>(source: T): T => source;

export const isSource = (value: unknown): value is Source =>
  !!value && typeof value === 'object' && typeof (value as Source).kind === 'string' && typeof (value as Source).draw === 'function';
