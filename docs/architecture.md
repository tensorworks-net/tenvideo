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

Sources that cannot honor it directly are the interesting case. A web page cannot be asked for its state at 3.2 seconds; it has to be driven there. Such sources **bake**: during `prepare`, before the first frame, they play through once and keep their frames in the cache folder. From then on they are footage and random access is trivial. `FrameStoreWriter` and `frames()` are the shared machinery for this; `@tensorworks-net/tenvideo-browser` is its main user.

A shader with a buffer that reads itself is the other case: its frame 100 is built on frames 0 to 99. `@tensorworks-net/tenvideo-shader` draws such a shader in order and, when asked for a frame out of order, replays it from the start of its layer without reading the pictures back. A full render pays nothing for this; a still late in a long layer pays for every frame before it. A source or a transition replays each frame with its own input (a transition redraws its clips at those moments); an effect cannot redraw the layer it is on, so its replay is given the layer's present picture, which is exact only where the layer is still.

## How a frame is drawn

The backend is the Canvas 2D API, implemented by Skia through `@napi-rs/canvas`. A frame is one canvas of `width × scale` by `height × scale` pixels; the compositor sets a transform so that everything above it works in units.

For each layer that is on at the frame's time, the compositor (`compositor.ts`) resolves its animated properties and takes one of two paths.

**Direct.** The layer's transform, clip and opacity are set on the frame's own context and the source draws straight into the frame. Vectors stay vectors: text scaled 4× is drawn at 4×, not enlarged. This is the path for a layer with no effects, no matte and no blend mode, which is most layers.

**Flattened.** The layer is drawn alone onto a surface from the pool, at the pixel density it will be shown at, then masked, run through its effects, and drawn into the frame with its opacity and blend mode. This is needed whenever the layer has to exist as a single picture first: for effects, for mattes, and for opacity or a blend mode on something made of several drawing operations (a group at half opacity must fade as one picture, not as overlapping translucent parts).

Groups follow the same rule one level up. A group with nothing applied is pass-through: its layers composite against whatever is beneath the group. Apply an opacity, blend, mask or effect to it and it is flattened. This is the behavior of a "pass through" group in an image editor, and it means grouping layers for convenience never changes the picture.

Effects run on the flattened surface in the layer's own space, before the layer's transform, so a blur's radius does not change when the layer is scaled or turned. An effect that draws outside the layer (a shadow) declares its `padding` and gets a larger surface. Runs of effects that are CSS filters are merged into one Skia filter pass.

Backdrop sources (adjustment layers, frosted glass) are given a snapshot of the frame so far. Their masks are applied after their effects, since their picture is what lies beneath and their shape is the mask.

## A frame made of several pictures

Because a frame is a function of time, it can be asked for at any time, not only at *n / fps*. A render with motion blur draws each frame at several moments while a shutter is open; one with supersampling draws it larger than the frame; and `FrameSum` (`deep.ts`) adds the pictures up and averages them. This is the one place where Tenvideo, not Skia, combines pixels for the whole frame, and it does so in linear light, in 32-bit floats, premultiplied. An average of eight 8-bit pictures has eleven bits in it, so such a frame is kept as floats until it is handed to the encoders, as 16-bit numbers for those that hold more than 8 bits and dithered to 8 for the rest. `Renderer.pixels()` gives a frame in whichever of those layouts the formats want; `Renderer.frame()` still gives a canvas, dithered.

The shutter opens at the frame timestamp by default. Each exposure evaluates all samples in chronological order so streaming decoders can read forward. Matching endpoints can enclose a flash or movement that returns to its starting position.

For opaque gradient backgrounds, `gradient.ts` evaluates the stop positions in sRGB and converts the result to linear light using a 16-bit lookup table. The standard path combines premultiplied foreground pixels with the gradient before conversion. The linear compositor initializes its float buffer directly from the gradient. Both paths pass the buffer to `FrameSum`. Partial-alpha source colors use a lookup indexed by alpha and premultiplied channel value to avoid rounding during unpremultiplication.

A source sees none of this: it is asked to draw at a time, as ever. The one thing a source can do about it is optional. The frame's `DrawContext` carries a `FloatTarget`, and a source that already has its whole picture as floats may hand them over instead of rounding them to bytes for the canvas. A group that composites in linear light does.

**Linear light for layers.** Skia blends on sRGB numbers, 8 bits a channel, and cannot be asked to do otherwise through the Canvas API. A group with `linear: true` therefore does not let it: `drawLayersLinear` (`compositor.ts`) draws each layer alone on a transparent surface, by the same direct or flattened path as before but without its opacity and blend mode, and lays it over what is beneath with `blendFloats`, which has every blend mode as arithmetic on linear floats. The setting travels down through `DrawContext.linear`, so nested groups and the built-in dissolves follow it. When the group is the render's own composition the floats go straight to the frame's sum; anywhere else they are rounded back to bytes on the group's canvas, which keeps the blending right and loses the extra bits. The cost is a pass over the picture in JavaScript for every layer, and that is the honest limit of a CPU compositor: what a float GPU compositor would do in a millisecond takes tens here.

## Time

A layer maps its group's time to its source's time: `sourceTime = trim + (time − start) × speed`, wrapped if it loops. Groups nest, so each level applies its own mapping and a source only ever sees its own clock.

Durations are resolved once, at `prepare`, bottom up: a source learns its length (a video probes its file, a recording records), a layer derives its span, a group ends when its last layer does. Timing props may be thunks, read at that moment, which is how a layer can start at another source's marker before that source has been recorded.

## Sound

Sound is not rendered frame by frame. A source reports `AudioClip`s (a file, a place in time, a trim, a speed, a volume, fades); layers and groups map those through their timing on the way up, the same way they map pictures; a sequence adds the crossfades. At the root there is a flat list of clips in output time, which becomes one FFmpeg filter graph, mixed while the video is encoded. Nothing is decoded in Node.

A source that makes sound rather than reading it does so the way a baked picture source does: `@tensorworks-net/tenvideo-synth` renders its score to a WAV in the cache during `prepare` and reports that file as its clip.

A picture of sound does need the samples. `@tensorworks-net/tenvideo-visualizer` has FFmpeg decode them to floats, once, into the cache (a source's clips are mixed with the same filter graph the render will use), and works out each frame's spectrum or level from the frame's time alone.

## Encoding

Frames are piped as raw RGBA to one FFmpeg process per output format, all fed from the same pass: 8 bits a channel, or 16 from a render whose frames have more in them, to a format that says it can take them (`OutputFormat.depth`). From 16-bit input FFmpeg makes true 10-bit YUV for ProRes, HEVC and AV1, and dithers down to 8 for H.264 and VP9. Color is tagged BT.709, limited range. Formats that keep transparency are given straight alpha; the rest are given the frame over black (FFmpeg is told the fourth byte is padding, so no encoder can read it as alpha). A sound file is an FFmpeg process of its own that only mixes. Each file is written under a temporary name and renamed when FFmpeg has finished it, so a failed render never replaces a good file. When the encoders finish, each file is probed and compared with what was asked for.

## Packages

```
packages/core       tenvideo            the compositor, the built-in sources/effects/transitions, render(), the CLI
packages/3d         @tensorworks-net/tenvideo-3d        3D scenes drawn by three.js in headless Chromium (dependency: three; peer dependencies: tenvideo, playwright)
packages/browser    @tensorworks-net/tenvideo-browser   browser recordings (peer dependencies: tenvideo, playwright)
packages/desktop    @tensorworks-net/tenvideo-desktop   Linux app recordings and window chrome (peer dependency: tenvideo)
packages/lottie     @tensorworks-net/tenvideo-lottie    Lottie animations (peer dependency: tenvideo)
packages/map        @tensorworks-net/tenvideo-map       maps, their cameras and what is drawn on them (peer dependency: tenvideo; includes the world's data)
packages/shader     @tensorworks-net/tenvideo-shader    GLSL shaders as sources, effects and transitions (peer dependencies: tenvideo, playwright)
packages/synth      @tensorworks-net/tenvideo-synth     synthesized music and sound effects (peer dependency: tenvideo)
packages/midi       @tensorworks-net/tenvideo-midi      MIDI music played from a SoundFont (peers tenvideo and @tensorworks-net/tenvideo-synth, default samples fetched on first playback)
packages/captions   @tensorworks-net/tenvideo-captions  captions as data and as a layer, and transcription with whisper.cpp (peer dependency: tenvideo)
packages/visualizer @tensorworks-net/tenvideo-visualizer  spectrums, waveforms, meters; levels, onsets and beats for driving other things (peer dependency: tenvideo)
examples/                                 compositions that use them
```

Modules depend on the core as a **peer**, so an application has one copy of it. Even so, nothing in the core uses `instanceof` across the boundary: layers and transitions are recognized by `Symbol.for` brands and sources by shape, so two copies of the core in one process still understand each other's objects.

The packages are TypeScript, run from source during development (Node strips the types; `--conditions=source` points each package's export at `src/`) and compiled to `dist/` for publishing. The source uses only erasable syntax so both work.

### Large assets

For a new font or model, put the files on a versioned release or use a stable upstream download. Keep the URL, SHA-256 and credits with the module. Use [`fetchAsset()` or `fetchAssets()`](guide.md#linked-assets) when the source first needs the files. A cache hit for a finished render can skip the download entirely. Check the published file list with `npm pack --dry-run -w packages/midi` or the corresponding workspace.

The MIDI module links to [MuseScore General in the assets-v1 release](https://github.com/tensorworks-net/tenvideo/releases/tag/assets-v1). Keep the release available for existing clients. To run a source checkout from before 0.1.2, download that file into `packages/midi/soundfonts/`. The preset list lets synchronous score operations run before the samples are available. When changing the default, update the URL, checksum and credits together. Regenerate `packages/midi/soundfonts/MuseScore_General.json` from `loadSoundfont(path).presets` with the new local file. The MIDI tests compare that list to the downloaded bank.

## Decisions, and what they cost

**Canvas 2D on Skia, not an FFmpeg filter graph.** A filter graph composes video streams well and nothing else: no text layout to speak of, no vector shapes, no per-layer code. Canvas is an API people already know, and Skia gives text, paths, filters, blend modes and Lottie in one prebuilt dependency. The cost is that compositing is on the CPU.

**Not a browser.** Rendering every frame in headless Chromium would give CSS and the whole web platform for layout, at the price of a 300 MB runtime, a slow screenshot per frame and a second process to keep in step. Here the browser is one source among others, used when a web page is the subject.

**Shaders run in Chromium's WebGL, not in a GL of Node's own.** The compositor is on the CPU, so a shader needs a GL context from somewhere. A native binding would keep everything in one process, but the one there is offers WebGL 1 only, has no prebuilt binary for current Node, and needs a display server on Linux. Chromium's WebGL 2 is the compiler that Shadertoy, gl-transitions and ISF code is written against, has a software renderer for machines with no GPU, and is a dependency `@tensorworks-net/tenvideo-browser` already has. The cost is a second process and moving pixels to it and back: through a file both sides have open that is about a millisecond a frame, and a 1080p frame costs 25 ms or so in all before the shader's own work. Only layers that use a shader pay it.

**Skia's canvas is 8-bit sRGB, and stays the place where things are drawn.** Skia has float surfaces, but the Canvas API that `@napi-rs/canvas` gives does not reach them, and replacing the backend would give up text, paths, filters and Lottie in one prebuilt dependency. So the precision is added around it: what the renderer averages (the moments of a shutter, the pixels of a supersampled frame) and what a linear group blends is done in 32-bit floats of linear light, and encoders get 16 bits. What a single Skia call makes is still 8 bits: a blur, a shadow, or a gradient outside the floating-point path. By default layers are blended by Skia on the sRGB numbers, as in CSS and most image editors; linear light is a choice per composition because it changes how a film looks. There is no HDR: values above white are clipped on the way out, and files are tagged BT.709.

**No GPU compositor.** A compositor on WebGPU or a native GPU API, with float render targets, would make linear-light blending, blurs and supersampling far cheaper than they are here. It would also be a second renderer to keep in step with Skia's text and paths, need a GPU (or a software one) on every machine and CI runner that renders, and make "the same bytes on any machine" hard to keep. Nothing about picture quality needs it, since slow frames are still right frames; it is a question of speed, left open.

**Frames on threads, from the module.** Frames are independent, so a render can draw them on several threads. A composition is an object full of functions and cannot be sent to a thread, so each worker thread loads it again from its module (with the same export and options) and prepares it; the main thread has prepared it once first, so what is slow to make is in the cache and the workers take it with `reuse`. Workers draw runs of up to a second, handed out in order and only while they are near the frame the encoders want next, so frames waiting their turn stay within about a gigabyte; each frame is moved to the main thread (its `ArrayBuffer` transferred, not copied) and fed to the same sinks as before. Threads rather than processes: transfer is free between threads, and the threads share one Node. The cost is that every module is instantiated once per thread: a module's side effects run on each, and sources that start a process of their own (a Chromium for shaders and 3D, a decoder for each video) start one per thread. Encoding stays on the main thread's FFmpeg processes, so a render whose encoder is the slow part gains less.

**The preview is a server and a child process.** `tenvideo preview` serves a plain page and JPEG frames from Node's own `http`, and draws them in a child process that is replaced whenever the module or a file it imports changes. ES modules cannot be unloaded or imported afresh, and a new process is the one way to be sure no old code is left; it costs a second or so of loading and preparing on each change.

**Recordings are PNG frames on disk.** Lossless and simple to read at random, but large: a minute of 4K is several gigabytes of cache. A lossless intermediate video would be smaller and slower to seek.
