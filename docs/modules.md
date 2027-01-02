# Writing a module

A module adds something to Tenvideo: usually a kind of source, sometimes effects or transitions. There is no plugin registry and nothing to register. A module exports functions that return objects of the right shape, and those objects are used like the built-in ones:

```ts
import { layer } from '@tensorworks-net/tenvideo';
import { particles } from 'tenvideo-particles';

layer(particles({ count: 400 }), { blend: 'screen' })
```

The built-in sources, effects and transitions are written against the same contracts, so the core's source is a library of worked examples. [`examples/custom.ts`](../examples/custom.ts) has a source, two effects and a transition in ninety lines, and is the code quoted below.

- [A source](#a-source)
- [Sources that load something](#sources-that-load-something)
- [Sources that cannot seek: baking](#sources-that-cannot-seek-baking)
- [Sources with sound](#sources-with-sound)
- [An effect](#an-effect)
- [A transition](#a-transition)
- [Packaging](#packaging)
- [Rules](#rules)

## A source

A source draws itself at a time. This one is a ring that fills as its layer's time passes:

```ts
import { defineSource, type Source } from '@tensorworks-net/tenvideo';

export function countdown({ size = 300, color = '#38bdf8', seconds = 3 } = {}): Source {
  return defineSource({
    kind: 'countdown',
    size: { width: size, height: size },
    duration: seconds,
    draw(ctx, frame) {
      const middle = size / 2, radius = size * 0.42, done = Math.min(1, frame.time / seconds);
      ctx.lineWidth = size * 0.06;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(middle, middle, radius, -Math.PI / 2, -Math.PI / 2 + done * Math.PI * 2);
      ctx.stroke();
    }
  });
}
```

What the fields mean:

| | |
|---|---|
| `kind` | a name for logs and `tenvideo info` |
| `size` | its box, in units. Leave it out and the source takes the size of whatever it is placed in (a fill, an overlay) |
| `duration` | its length in seconds. Leave it out for a still: it lasts as long as its layer |
| `draw(ctx, frame)` | draws it as it is at `frame.time`, from (0, 0) to (`size.width`, `size.height`) |

`ctx` is a Canvas 2D context with the layer's transform already applied, so `draw` never thinks about where the layer is, how large, or how many pixels a unit is. `frame` has the rest:

| | |
|---|---|
| `frame.time` | seconds into the source itself. Layer `start`, `trim`, `speed` and `loop` are already accounted for |
| `frame.size` | the box to draw in |
| `frame.duration` | how long the layer showing it lasts |
| `frame.density` | device pixels per unit under the current transform, for choosing how much detail to rasterize |
| `frame.pool` | scratch surfaces: `acquire(width, height)`, use, `release` |
| `frame.fps`, `frame.frame`, `frame.preview` | the render's frame rate, the output frame number, whether this is a quick preview |

Two optional flags tell the compositor how the source paints:

- `flat: true` says `draw` is a single paint operation (one `drawImage`, one `fillRect`). Opacity and blend modes can then be applied as it draws. Leave it off when `draw` paints several overlapping things; the compositor will draw the source to a surface first so that it fades as one picture.
- `backdrop: true` gives `draw` a `frame.drawBackdrop(ctx)` that paints what is already in the frame beneath the layer.

## Sources that load something

`prepare` runs once before the first frame. Load files, measure, and set `size` and `duration` there:

```ts
export function sprite(file: string): Source {
  let sheet: Image | undefined;
  const self: Source = {
    kind: 'sprite',
    async prepare(context) {
      sheet = await loadImage(file);
      self.size = { width: sheet.height, height: sheet.height };      // square frames, side by side
      self.duration = sheet.width / sheet.height / 12;                 // at 12 a second
    },
    draw(ctx, frame) {
      const index = Math.floor(frame.time * 12), side = sheet!.height;
      ctx.drawImage(sheet!, index * side, 0, side, side, 0, 0, side, side);
    },
    dispose() { sheet = undefined; }
  };
  return self;
}
```

`prepare` is given a context:

| | |
|---|---|
| `context.fps`, `context.scale` | the render's frame rate and its pixels per unit |
| `context.cacheDir` | a folder that lasts between renders, for anything slow to make |
| `context.reuse` | the user asked for what is in the cache to be used as it is |
| `context.preview` | trade quality for speed |
| `context.log` | `info`, `warn`, `progress(label, done, total)` |
| `context.signal` | aborted if the render is canceled |
| `context.prepare(other)` | prepares a source this one wraps |

`dispose` runs when the render is over. A source that takes much memory to draw from sets `holds` in `prepare`, roughly how many bytes: the render chooses the number of threads by it.

## Sources that cannot seek: baking

`draw` may be asked for any time, in any order. A source that can only play forwards (a browser, a simulation, a game) records itself during `prepare` and plays the recording back. The core has the two halves of this: `FrameStoreWriter` writes frames into a folder with a `meta.json`, and `frames()` plays such a folder.

```ts
import { frames, FrameStoreWriter, readStore, type FramesSource, type Source } from '@tensorworks-net/tenvideo';
import { join } from 'node:path';

export function simulation(name: string, seconds: number): Source {
  let footage: FramesSource | undefined;
  const self: Source = {
    kind: 'simulation', flat: true,
    size: { width: 800, height: 600 },
    async prepare(context) {
      const dir = join(context.cacheDir, 'simulation', `${name}_${context.fps}fps_${context.scale}x`);
      if (!(context.reuse && readStore(dir))) {
        const writer = new FrameStoreWriter(dir, { fps: context.fps });
        const world = createWorld();
        for (let n = 0; n < seconds * context.fps; n++) {
          world.step(1 / context.fps);
          await writer.write(world.toPng(800 * context.scale, 600 * context.scale));
          context.log.progress(`simulating ${name}`, n + 1, seconds * context.fps);
        }
        await writer.finish({ width: 800 * context.scale, height: 600 * context.scale, size: self.size });
      }
      footage = frames(dir, { size: self.size });
      await context.prepare(footage);
      self.duration = footage.duration;
    },
    draw: (ctx, frame) => footage!.draw(ctx, frame)
  };
  return self;
}
```

Record at `context.fps` and `context.scale`, so that a 4K render gets 4K frames. A store can carry `markers` (named moments, which the source should expose as `source.markers`) and arbitrary `data`. `@tensorworks-net/tenvideo-browser` is built exactly this way.

The writer builds the store in a folder beside `dir` and renames it into place when it is finished, so a store already there stays readable until then; call `writer.abort()` if the recording fails, to take the half-made one away. Honor `context.reuse`: a render on several threads prepares the composition once on the main thread, then once on every worker thread with `reuse: true`, and a source that looks in the cache when asked to is made once, not once per thread. Anything a module starts for itself at the module level (a browser, a server) is started once per thread.

## Sources with sound

A source with sound returns `AudioClip`s from `audio()`, in its own time. It does not decode or mix anything: the clips are mapped through layer timing on the way up and mixed by FFmpeg at the end. A source that generates its sound writes it to a file under `context.cacheDir` during `prepare` and reports that file; `@tensorworks-net/tenvideo-synth` works this way.

```ts
audio: () => [audioClip('narration.wav', { start: 0.5, duration: 12, volume: 0.9 })]
```

## An effect

An effect changes a layer's picture. The short way is a CSS filter string, which Skia applies natively:

```ts
import { defineEffect, param, type Animatable, type Effect } from '@tensorworks-net/tenvideo';

export const warm = (amount: Animatable<number> = 1): Effect => defineEffect({
  kind: 'warm',
  css: frame => { const a = param(amount, frame); return `sepia(${0.35 * a}) saturate(${1 + 0.4 * a})`; }
});
```

`param` reads an animatable parameter for this frame. Lengths inside a filter string are device pixels: multiply units by `frame.density`.

The long way is `apply(surface, frame)`, which can do anything with the surface's canvas. For work on the pixels themselves, `pixelEffect` wraps the read and write:

```ts
import { pixelEffect } from '@tensorworks-net/tenvideo';

export const scanlines = (strength = 0.25) =>
  pixelEffect('scanlines', (data, width, height, frame) => {
    const every = Math.max(2, Math.round(4 * frame.density));
    for (let y = 0; y < height; y++) {
      if (y % every >= every / 2) continue;
      for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
        data[i] *= 1 - strength; data[i + 1] *= 1 - strength; data[i + 2] *= 1 - strength;
      }
    }
  });
```

An effect that draws beyond the layer's edges (a shadow, a glow) declares `padding(frame)` in units, and is given a surface with that much room around the layer (`frame.inset` device pixels of it).

Per-pixel JavaScript is slow at 4K. Prefer a filter, or canvas compositing, where one will do.

An effect that needs something loaded or started before the first frame (a file, a process) hands it over as sources: `sources()` returns them, and the core prepares each before rendering and disposes of it after, with every other source. `@tensorworks-net/tenvideo-shader` starts its GLSL runner and compiles the shader this way. `apply` may be `async`.

```ts
const table = lookupTable('film.cube');   // a Source with prepare() and dispose(); its draw() can do nothing
export const grade = (): Effect => ({ kind: 'grade', sources: () => [table], apply: (surface, frame) => table.applyTo(surface) });
```

An effect that wraps other effects, as `masked()` does, passes their `sources()` and `padding` on.

## A transition

A transition draws a frame part way from one clip to the next. It is given both clips as finished pictures and a progress from 0 to 1, already eased:

```ts
import { defineTransition, easeInOutCubic, type Transition, type TransitionOptions } from '@tensorworks-net/tenvideo';

export const blinds = ({ slats = 12, ...options }: TransitionOptions & { slats?: number } = {}): Transition =>
  defineTransition('blinds', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    from.draw(ctx);
    const slat = size.height / slats;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < slats; i++) ctx.rect(0, i * slat, size.width, slat * progress);
    ctx.clip();
    to.draw(ctx);
    ctx.restore();
  });
```

`from.draw(ctx, opacity)` and `to.draw(ctx, opacity)` paint each side under whatever transform and clip the context has.

(The core has a fuller `blinds`, with slats either way and opening in turn: `blinds({ slats, from, stagger })`. For a transition that needs a side as a picture, to warp or blur it, `sidePicture(side, frame)` draws it to a surface of its own and `drawThrough(ctx, side, frame, paintMask)` draws it through a soft mask.)

A transition's `draw` may be `async`. Each side also has `layer` (the clip) and `time` (seconds into it), and the frame has the transition's own `time` and `duration`, the render's `frame` number and `fps`, and `preview`. Like an effect, a transition can name things to be prepared and disposed of: `Object.assign(defineTransition(…), { sources: () => [loader] })`.

### Taking the clips apart

A transition can draw something of its own between the clips instead of mixing their two pictures: the core's `morph` turns shapes of the first clip into shapes of the second. For that, a side has `parts` when its clip's source can say what it is made of:

```ts
from.parts?.heroes                               // the parts worth turning into something: [['sun'], ['water']]
from.parts?.background                           // the color beneath it, if it has one
from.parts?.outlines(['sun'])                    // those parts as outlines, now, in the sequence's box
await from.parts?.drawWithout(ctx, ['sun'], 0.5) // the clip without them (and without its background), half faded
```

Outlines are data (corners, a fill, a stroke): `mixOutline(a, b, t)` and `mixOutlines(from, to, t)` give one part way to another, and `drawOutlines(ctx, list)` draws them. Set `apart: true` on the transition (`Object.assign(defineTransition(…), { apart: true })`) and, when both clips have parts, the two pictures are not made at all, since nothing would use them; `from.draw` and `to.draw` are then not to be called. When either clip has no parts, the pictures are there as usual, so fall back to them.

A source of your own takes part by having `morphable`:

```ts
morphable: {
  names: ['needle', 'dial'],                               // its parts that have outlines, back to front
  heroes: [['needle']],                                    // optional: the ones worth turning into something
  background: '#111827',                                   // optional: a color it paints beneath everything
  outlines: (frame, names) => [...],                       // the parts named (all, if none are) at frame.time, in its own coordinates
  without: names => sourceThatDrawsTheRest(names)          // the same source without those parts and without the background
}
```

The built-in shapes, `group` and `parted` all do this, and a group gathers its layers' outlines through each layer's position, scale, rotation and opacity (`layerOutlines`). This contract is experimental and may still change.

## Packaging

- List `@tensorworks-net/tenvideo` as a **peer dependency**, not a dependency, so an application has one copy of the core.
- If the module needs the native canvas (its `Path2D`, its Lottie player), take it from the core (`import { native, createCanvas, Path2D } from '@tensorworks-net/tenvideo'`) and do not depend on `@napi-rs/canvas` yourself. Two copies of a native canvas cannot draw each other's objects.
- A source that draws text of its own draws it with `fillTextExact(ctx, text, x, y)` and `strokeTextExact(ctx, text, x, y)` instead of `ctx.fillText` and `ctx.strokeText`, unless it only ever moves it by whole pixels. The canvas keeps text on whole pixels, which makes anything slow (a layer growing, letters drifting apart) wobble; these place every letter exactly, look the same, and cost nothing more for text that does not change. `text()` draws this way.
- Name it `tenvideo-<thing>`, or `@scope/tenvideo-<thing>`, and add the `tenvideo` keyword so it can be found.
- Export a function per source, effect or transition, named for what it makes: `lottie(...)`, `browser(...)`, `shaderEffect(...)`.
- A source that draws from other sources which are not its layers (a texture for a shader, say) prepares them itself and lists them in its own `sources()`, so that they are disposed of.

## Rules

A few things every source must hold to, because the compositor relies on them:

1. **Draw from `frame.time` alone.** No counters, no "previous frame". The same time must give the same picture, in any order. A source that truly depends on earlier frames either bakes (above) or, like a shader with a feedback buffer, replays from its start when asked for a frame out of order, so that the rule still holds from outside.
2. **Leave the context as you found it.** The compositor saves and restores around `draw`, but balance your own `save`/`restore`, and release every surface you acquire from the pool.
3. **Draw inside your box.** What falls outside is not clipped on the direct path, but effects, mattes and transitions size their surfaces from `size`.
4. **Work in units.** Do not multiply by a pixel ratio: the transform has it. Use `frame.density` only to decide how much detail to make.
5. **Be deterministic.** Use `seeded(n)` from the core for randomness, never `Math.random()` or the clock.
6. **Say what went wrong.** Throw a `TenvideoError` with a message someone can act on. The CLI prints those without a stack trace.
