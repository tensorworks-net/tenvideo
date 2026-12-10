# Architecture

This is how Tenvideo is put together and why. It is for people changing the core or writing modules.

## The model

```
Source          what is drawn: a text, an image, a recording, a group of layers
  └ Layer       where, when and how it is shown: position, timing, opacity, mask, effects
      └ Group / Composition / Sequence     layers arranged in space and time (and sources themselves)
          └ render()                       prepare → draw each frame → encode → verify
```

There are four small contracts, and everything else is an implementation of one of them:

| Contract | What it is | Defined in |
|---|---|---|
| `Source` | something that can draw itself at a time | `source.ts` |
| `Effect` | something done to a layer's picture | `effects/effect.ts` |
| `Transition` | a way to draw two clips part way from one to the other | `transitions/transition.ts` |
| `OutputFormat` | somewhere frames go | `output.ts` |

The core's own text, shapes, video, blur and crossfade are written against these contracts with no private access. A module has exactly what the core has.

One optional extension to `Source` is experimental: `morphable`, by which a source says what it is made of as outlines (plain data: corners, a fill, a stroke; `outline.ts`). Shapes, groups and `parted` pictures have it, a sequence passes it on to its transitions as each side's `parts`, and `morph` is the transition that uses it. The outlines are computed, not drawn and read back, so a morph is as exact as any other frame: a function of time.

## One rule: a frame is a function of time

Frame *n* shows the composition at *n / fps* seconds, and drawing it depends on nothing but the composition and *n*. No source keeps state from the frame before; no animation accumulates.

This is what makes renders repeatable, lets any frame be drawn alone (`tenvideo still`), lets a stretch be rendered without what precedes it (`--from`), and lets frames be drawn on several threads at once, in any order (`parallel.ts`).

Sources that cannot honour it directly are the interesting case. A web page cannot be asked for its state at 3.2 seconds; it has to be driven there. Such sources **bake**: during `prepare`, before the first frame, they play through once and keep their frames in the cache folder. From then on they are footage and random access is trivial. `FrameStoreWriter` and `frames()` are the shared machinery for this; `@tensorworks-net/tenvideo-browser` is its main user.

A shader with a buffer that reads itself is the other case: its frame 100 is built on frames 0 to 99. `@tensorworks-net/tenvideo-shader` draws such a shader in order and, when asked for a frame out of order, replays it from the start of its layer without reading the pictures back. A full render pays nothing for this; a still late in a long layer pays for every frame before it. A source or a transition replays each frame with its own input (a transition redraws its clips at those moments); an effect cannot redraw the layer it is on, so its replay is given the layer's present picture, which is exact only where the layer is still.

## How a frame is drawn

The backend is the Canvas 2D API, implemented by Skia through `@napi-rs/canvas`. A frame is one canvas of `width × scale` by `height × scale` pixels; the compositor sets a transform so that everything above it works in units.

For each layer that is on at the frame's time, the compositor (`compositor.ts`) resolves its animated properties and takes one of two paths.

**Direct.** The layer's transform, clip and opacity are set on the frame's own context and the source draws straight into the frame. Vectors stay vectors: text scaled 4× is drawn at 4×, not enlarged. This is the path for a layer with no effects, no matte and no blend mode, which is most layers.

**Flattened.** The layer is drawn alone onto a surface from the pool, at the pixel density it will be shown at, then masked, run through its effects, and drawn into the frame with its opacity and blend mode. This is needed whenever the layer has to exist as a single picture first: for effects, for mattes, and for opacity or a blend mode on something made of several drawing operations (a group at half opacity must fade as one picture, not as overlapping translucent parts).

Groups follow the same rule one level up. A group with nothing applied is pass-through: its layers composite against whatever is beneath the group. Apply an opacity, blend, mask or effect to it and it is flattened. This is the behaviour of a "pass through" group in an image editor, and it means grouping layers for convenience never changes the picture.

Effects run on the flattened surface in the layer's own space, before the layer's transform, so a blur's radius does not change when the layer is scaled or turned. An effect that draws outside the layer (a shadow) declares its `padding` and gets a larger surface. Runs of effects that are CSS filters are merged into one Skia filter pass.

Backdrop sources (adjustment layers, frosted glass) are given a snapshot of the frame so far. Their masks are applied after their effects, since their picture is what lies beneath and their shape is the mask.

## Time

A layer maps its group's time to its source's time: `sourceTime = trim + (time − start) × speed`, wrapped if it loops. Groups nest, so each level applies its own mapping and a source only ever sees its own clock.

Durations are resolved once, at `prepare`, bottom up: a source learns its length (a video probes its file, a recording records), a layer derives its span, a group ends when its last layer does. Timing props may be thunks, read at that moment, which is how a layer can start at another source's marker before that source has been recorded.

## Sound

Sound is not rendered frame by frame. A source reports `AudioClip`s (a file, a place in time, a trim, a speed, a volume, fades); layers and groups map those through their timing on the way up, the same way they map pictures; a sequence adds the crossfades. At the root there is a flat list of clips in output time, which becomes one FFmpeg filter graph, mixed while the video is encoded. Nothing is decoded in Node.

A source that makes sound rather than reading it does so the way a baked picture source does: `@tensorworks-net/tenvideo-synth` renders its score to a WAV in the cache during `prepare` and reports that file as its clip.

A picture of sound does need the samples. `@tensorworks-net/tenvideo-visualizer` has FFmpeg decode them to floats, once, into the cache (a source's clips are mixed with the same filter graph the render will use), and works out each frame's spectrum or level from the frame's time alone.

## Encoding

Frames are piped as raw RGBA to one FFmpeg process per output format, all fed from the same pass. Colour is tagged BT.709, limited range. Formats that keep transparency are given straight alpha; the rest are given the frame over black (FFmpeg is told the fourth byte is padding, so no encoder can read it as alpha). A sound file is an FFmpeg process of its own that only mixes. Each file is written under a temporary name and renamed when FFmpeg has finished it, so a failed render never replaces a good file. When the encoders finish, each file is probed and compared with what was asked for.

## Packages

```
packages/core       tenvideo            the compositor, the built-in sources/effects/transitions, render(), the CLI
packages/3d         @tensorworks-net/tenvideo-3d        3D scenes drawn by three.js in headless Chromium (dependency: three; peer dependencies: tenvideo, playwright)
packages/browser    @tensorworks-net/tenvideo-browser   browser recordings (peer dependencies: tenvideo, playwright)
packages/lottie     @tensorworks-net/tenvideo-lottie    Lottie animations (peer dependency: tenvideo)
packages/map        @tensorworks-net/tenvideo-map       maps, their cameras and what is drawn on them (peer dependency: tenvideo; includes the world's data)
packages/shader     @tensorworks-net/tenvideo-shader    GLSL shaders as sources, effects and transitions (peer dependencies: tenvideo, playwright)
packages/synth      @tensorworks-net/tenvideo-synth     synthesized music and sound effects (peer dependency: tenvideo)
packages/midi       @tensorworks-net/tenvideo-midi      MIDI music played from a SoundFont (peer dependencies: tenvideo, @tensorworks-net/tenvideo-synth; includes a soundfont)
packages/captions   @tensorworks-net/tenvideo-captions  captions as data and as a layer, and transcription with whisper.cpp (peer dependency: tenvideo)
packages/visualizer @tensorworks-net/tenvideo-visualizer  spectrums, waveforms, meters; levels, onsets and beats for driving other things (peer dependency: tenvideo)
examples/                                 compositions that use them
```

Modules depend on the core as a **peer**, so an application has one copy of it. Even so, nothing in the core uses `instanceof` across the boundary: layers and transitions are recognised by `Symbol.for` brands and sources by shape, so two copies of the core in one process still understand each other's objects.

The packages are TypeScript, run from source during development (Node strips the types; `--conditions=source` points each package's export at `src/`) and compiled to `dist/` for publishing. The source uses only erasable syntax so both work.

## Decisions, and what they cost

**Canvas 2D on Skia, not an FFmpeg filter graph.** A filter graph composes video streams well and nothing else: no text layout to speak of, no vector shapes, no per-layer code. Canvas is an API people already know, and Skia gives text, paths, filters, blend modes and Lottie in one prebuilt dependency. The cost is that compositing is on the CPU.

**Not a browser.** Rendering every frame in headless Chromium would give CSS and the whole web platform for layout, at the price of a 300 MB runtime, a slow screenshot per frame and a second process to keep in step. Here the browser is one source among others, used when a web page is the subject.

**Shaders run in Chromium's WebGL, not in a GL of Node's own.** The compositor is on the CPU, so a shader needs a GL context from somewhere. A native binding would keep everything in one process, but the one there is offers WebGL 1 only, has no prebuilt binary for current Node, and needs a display server on Linux. Chromium's WebGL 2 is the compiler that Shadertoy, gl-transitions and ISF code is written against, has a software renderer for machines with no GPU, and is a dependency `@tensorworks-net/tenvideo-browser` already has. The cost is a second process and moving pixels to it and back: through a file both sides have open that is about a millisecond a frame, and a 1080p frame costs 25 ms or so in all before the shader's own work. Only layers that use a shader pay it.

**8-bit sRGB, composited as encoded.** Blending is done on gamma-encoded values, as in CSS and most image editors by default. Linear-light compositing and HDR are not there.

**Frames on threads, from the module.** Frames are independent, so a render can draw them on several threads. A composition is an object full of functions and cannot be sent to a thread, so each worker thread loads it again from its module (with the same export and options) and prepares it; the main thread has prepared it once first, so what is slow to make is in the cache and the workers take it with `reuse`. Workers draw runs of up to a second, handed out in order and only while they are near the frame the encoders want next, so frames waiting their turn stay within about a gigabyte; each frame is moved to the main thread (its `ArrayBuffer` transferred, not copied) and fed to the same sinks as before. Threads rather than processes: transfer is free between threads, and the threads share one Node. The cost is that every module is instantiated once per thread: a module's side effects run on each, and sources that start a process of their own (a Chromium for shaders and 3D, a decoder for each video) start one per thread. Encoding stays on the main thread's FFmpeg processes, so a render whose encoder is the slow part gains less.

**The preview is a server and a child process.** `tenvideo preview` serves a plain page and JPEG frames from Node's own `http`, and draws them in a child process that is replaced whenever the module or a file it imports changes. ES modules cannot be unloaded or imported afresh, and a new process is the one way to be sure no old code is left; it costs a second or so of loading and preparing on each change.

**Recordings are PNG frames on disk.** Lossless and simple to read at random, but large: a minute of 4K is several gigabytes of cache. A lossless intermediate video would be smaller and slower to seek.
