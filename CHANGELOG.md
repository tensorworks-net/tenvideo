# Changelog

Notable changes to the Tenvideo packages. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Until 1.0, minor versions may change the API.

## Unreleased

### @tensorworks-net/tenvideo

- A video can be [rendered in parts on several machines](docs/guide.md#several-machines) and joined without encoding again: `planParts()`, `renderPart()`, `renderSound()` and `joinParts()`, or `--part` and `tenvideo join`.
- [Editable projects](docs/projects.md) store tracks, script instances and parameter automation as JSON. `compileProject()` builds a composition using host-provided scripts and assets.
- A composition and a project can say how large they are rendered (`scale`). A render's own size or scale still comes first.
- A project's segments can have a `name`, as its tracks can.
- A video or a sound can be [a value of another segment](docs/projects.md#videos-that-are-values-of-others): a parameter of the type `video` or `audio` takes one, or a list of them, at any depth. The built-in `group`, `mix`, `grain`, `mask` and `film` are scripts of that kind.
- Projects can carry the TypeScript of their own segments in `scripts`. `compileProject()` runs them only through `loadScript`, and `scriptLoader()` imports them in Node, without a sandbox. The built-in segments are scripts of the same form.
- `src/browser` builds the engine for a worker, so an editor's preview can run the same scripts.
- Parameters can depend on others (`when`), and an `asset` can be empty (`default: null`). `parseDefinition()`, `fitValues()` and `isShown()` serve editors.
- `objectDefinition` describes a video with an outline, spotlight or cut-out on one thing in it. What was pointed out is a parameter of the new type `target`.
- Text in editable projects has a `font`, `weight` and `italic`. `compileProject()` takes `resolveFont` for hosts that draw with font files of their own, and scripts can declare `font` parameters.
- A script can bring [an input for a value of it](docs/projects.md#inputs-of-a-script) with `defineInput()`: any control, run in a sandboxed iframe, which the other scripts of the project can use by name.
- The browser entry points `/project` and `/editor` expose the project model, validation and a sandboxed iframe connection for application-provided parameter editors.

### @tensorworks-net/tenvideo-desktop

- `desktop()` records scripted Linux app interactions on a private Xvfb display and saves the frames, input events and markers for playback.
- `windowChrome()` puts macOS, Windows, GNOME or custom title bars around a sized source. The T3 Code example uses it with a terminal and diff walkthrough.

### @tensorworks-net/tenvideo-track

New package: follow a moving target through a clip, and draw with its outline.

- On the processor the tracking model takes 1.8 GB of memory, not 4.4.
- `objectScript` renders editable projects' videos with an effect on one thing in them.
- `subjectScript()` adds a tracking segment to editable projects. Its `subjectDefinition` is available separately from `/project` for browsers.
- `track()`: the target is pointed out in one frame (`box`, `points`, `not`, `at`; or several frames with `prompts`) and followed through the clip, forward and backward, by SAM 2.1 run with ONNX Runtime from TypeScript: on the GPU through ONNX Runtime's WebGPU backend, on the processor otherwise (`device`). `from` and `to` track part of a clip. No Python at render time; `scripts/export-sam2-onnx.py` converts one of Meta's checkpoints to the four ONNX files once
- Tracks are cached per clip, target and model; `keep` puts one in a file to commit with a project, read without the model; `loadTrack()`, `saveTrack()`
- `Tracked`: `shape()` (outlines, bounds, center, area, `present`), `path()` with `grow`, `point()` (a place on the target as an animation, optionally smoothed), `clip()` (its shape as a layer's mask), `present()`, `range`. Outlines are found between the mask's samples and can be drawn finer or smoother (`smooth`, `detail`, `specks`, `holes`, `steady`)
- Sources: `silhouette()` (a matte, or a flat cut-out), `outline()`, `ink()` (a brushed line redrawn on twos), `aura()`, `trail()`, `spotlight()`, `focusLines()`
- `contours()`, `tidy()`, `resample()`, `smooth()`, `normals()`, `trace()` for drawing your own
- `track(file, { matte })`: the target's alpha matte in every frame as well, made by MatAnyone (2, or the first) from the tracker's mask and run the same way (`scripts/export-matanyone-onnx.py` converts a checkpoint to one ONNX file; `TENVIDEO_MATTE_MODEL`). `silhouette()` then has the target's own soft edge, outlines are drawn from the matte (`source: 'mask'` for the tracker's), and `Tracked.alpha()` gives a frame's matte. It is kept in the track's file. MatAnyone's license (S-Lab 1.0) allows non-commercial use only

### @tensorworks-net/tenvideo-credits

New package: end credits.

- One list of credits, made of blocks (`title`, `credit`, `heading`, `roles`, `names`, `song`, `note`, `legal`, `logos`, `billing`, `space`, `pageBreak`) or read from plain text by `parseCredits()`
- `crawl()`: the list moving up the frame, by whole pixels a frame so text does not shimmer (`speed`), or in a set time (`duration`); `end: 'hold'` stops the last block mid-frame; `fade` softens the edges; only what is in the frame is drawn
- `cards()`: the list as pages, filled in order (headings kept with what they head, long lists carried over), with `fade`, `cut`, `rise` and `pop` transitions, `stagger`, `drift`, `spread` and `bob`; a page that moves has its letters placed to the part of a pixel, so it grows evenly
- `ticker()`: the list in one line from right to left
- `billing()`: a poster's billing block, in narrow capitals with the small words beside the names, lines set to one width
- Styles: `cinema`, `classic`, `modern`, `minimal`, `playful`, `typewriter`, each changeable look by look (a look may have several `colors`, taken a line or a letter at a time, and a rounded `plate` behind its line); four ways of setting a role with its names (`split`, `stacked`, `leaders`, `left`)

### @tensorworks-net/tenvideo-cutout

New package: cut-out animation.

- `puppet()`: parts pinned to parts, each with its pieces, pin, pivot and looks; poses by part name (`rotate`, `move`, `scale`, `look`, `hide`, `flip`, and `all` for the whole puppet), any number of them added together; `ground`, `anchorOf()` and `partAt()` for placing it and things by it
- Paper as a style: `paper`, `flat`, `sticker`, `silhouette`, `collage`, `felt`, `storybook`, or your own. A style is how the edge is cut (`facet`, `wobble`, `tear`), the sheet's `texture` (paper, felt, newsprint, watercolor, cardboard, canvas, or a function), a `shadow`, a `rim`, a `line` (ink, or stitches with `inset`), one `ink` for everything, `boil`, and the animation's own habits: `fps` (poses held: on twos) and `slip` (a piece moved by hand lands a little off)
- Motions: `walk()`, `waddle()`, `swing()`, `poses()` (pose to pose), `blink()`, `gaze()`, `talk()` (a mouth opened by a level), `lipsync()` (mouth shapes from a transcript's word times), `together()`, and `held()` for anything else that should move on twos
- `character()`: a person made to order (head, hair, hat, eyes, nose, beard, glasses, body, colors, height), with the part names the motions use and a mouth with the shapes speech needs; `moods`; `characterParts()` to change one before it is made
- `cut()`: one piece on its own, for scenery and props; pieces can be cut from photographs (`picture`)
- Shapes as path data: `oval`, `box`, `polygon`, `trapezoid`, `dome`, `limb`, `star`, `ring`, `crescent`, `spikes`, `blob`, `cloud`, `hill`, and `move`, `turn`, `grow`, `flip`, `rounded`, `union`, `without`, `within`

### @tensorworks-net/tenvideo-math

New package: mathematics.

- `tex()`: a formula from TeX, typeset by MathJax inside the render (no LaTeX to install) and drawn from its glyphs' outlines; colored by its parts (`colors`), written on a glyph at a time (`write`), or every glyph its own way (`each`); `box()` and `anchorOf()` for placing by a part; `\part{name}{…}` to name one
- `transformTex()`: one formula turning into another, what they share moving to its new place; `match`, `align`, `arc`
- `derive()`: a derivation, each line turning into the next, with its steps as markers
- `counter()`: a changing number, typeset like a formula
- `plane()`: a coordinate plane and what is drawn in one: `grid`, `axes` (ticks, numbers, names; `inPi` for multiples of π), `plot`, `parametric`, `area`, `riemann`, `tangent`, `point`, `segment`, `vector`, `polygon`, `field`, `label`, `place`. Every number, and every function graphed, may change with time
- A plane's `map` bends it and everything in it: `matrixMap()` for a linear transformation, `warp()` for any function of a point, `chainMaps()`
- `typeset()`, `select()` and `drawGlyph()` for sources of your own

## 0.1.2 — 2026-12-22

### @tensorworks-net/tenvideo-midi

- The first audio render downloads MuseScore General (40 MB) from GitHub and verifies its SHA-256. The npm package keeps the instrument list and license. MIDI export and preset lookup still work offline. Use `await ensureSoundfont()` to prepare for offline playback or before calling `loadSoundfont()` directly. `bundledSoundfont` now points into the cache.

### @tensorworks-net/tenvideo

#### Added

- `fetchAsset()` caches a linked file, such as a font or 3D model. `fetchAssets()` caches related files in one directory for loaders such as ONNX Runtime. `assetPath()` gives a file's destination without downloading it.
- Motion blur of the whole frame, from the render: `tenvideo render --motion-blur` (`--samples`, `--shutter`), `render(film, { motionBlur })`. Each frame is drawn at several moments across a shutter and averaged, so everything that moves is blurred, whatever moves it. The shutter opens at the frame's own time, which keeps cuts clean; a frame in which nothing moves costs two draws
- Supersampling: `--supersample 2` (to 4), `render(film, { supersample })`. Each frame is drawn that many times larger each way and averaged down. Sources that bake pictures bake them at the larger size
- Both are averaged in linear light, as 32-bit floats (`FrameSum`), and such frames go to the encoders as 16 bits a channel: ProRes, HEVC and AV1 files then hold real 10-bit pictures; H.264 and WebM get them dithered to 8. `pngSequence({ depth: 16 })` (`-f png16`) writes 16-bit PNGs. `OutputFormat.depth` and `OutputContext.depth` let a format of your own take 16-bit frames; `Renderer.pixels()` gives a frame's pixels in any layout, and `Renderer.deep` says whether there is more than 8 bits to be had
- Linear-light compositing: `composition({ linear: true })` and `group({ linear: true })` blend their layers as floats of linear light, with every blend mode, opacity applied in floats, and `crossfade` and `dip` mixing the same way inside them. `--linear` (`render(film, { linear: true })`) turns it on for compositions that do not say. Off by default: it changes how a film looks
- `keyframes(…, { smooth: true })`: a curve through the keyframes that carries speed and direction from each move into the next (`'monotone'` never overshoots); `splineThrough()` is the curve itself
- `axes(x, y)`: a point from an animation for each axis
- `fillTextExact(ctx, text, x, y)` and `strokeTextExact(ctx, text, x, y)`: as `ctx.fillText` and `ctx.strokeText`, with every letter exactly where it is asked to be (see Fixed, below). They fill the font's outlines, with their edges made what the canvas makes of a letter's, so the text looks the same; a gradient is told its colors (`tone`). Text drawn again just as it was is not filled again. For sources that draw text of their own
- `motionPath(keyframes)`: a position through keyframed points on a Bézier curve (handles worked out, or given), paced by distance along the curve: smoothly through every keyframe, or eased move by move. `motionPathData()` gives the curve
- `DrawContext.linear` and `DrawContext.floats` (`FloatTarget`), for sources that blend or hand over pictures as floats; `toFloats`, `fromFloats`, `blendFloats`, `mixBytes`, `toLinear`, `fromLinear`

#### Changed

- The threads of a parallel render are told a frame's layouts (`WorkerSetup.layouts`) instead of `opaque` and `straight`; a `ParallelFrame` may also carry `opaque16` and `straight16`

#### Fixed

- `text()` on a layer that moved or grew slowly wobbled: a canvas keeps a line of text on whole pixels and its letters on quarters of one, so the line went a pixel at a time and its letters shuffled. Its letters are now placed exactly (filled, stroked, with a gradient, whole or a piece at a time), and move evenly however slowly. Text that stands still looks as it did, to within a part of a pixel of where it was; text that changes every frame costs more to draw (about a tenth of a millisecond a letter). Scripts that join their letters (Arabic, Devanagari) and emoji are drawn by the canvas as before
- `video()` showed the frame before the one asked for when a decode began at certain frames of a 30 or 24 fps clip (at 30 fps, every third): a still at such a moment, or the first frames of a parallel render's share, came out one frame early. Frames are now skipped by count, not by a time written in decimals

## 0.1.1 — 2026-12-10

Every package moves to 0.1.1. Apart from the map package (below), nothing in the code changed: the packages now link
to their source and issue tracker on npm, and are published from CI with provenance.

### @tensorworks-net/tenvideo-map

#### Fixed

- Street tiles shook by a pixel or two while the camera panned, zoomed or leaned. Tiles were placed by a canvas
  transform that moved millions of units at street zooms, which a canvas keeps in single precision. Each tile's offset
  from the view's middle is now worked out in double precision, so the canvas only ever sees small numbers.
- Street detail no longer pops in at whole zoom levels: the next level's tiles fade in over the last third of a level
  before they take over.
- A leaning camera no longer jumps when its pitch changes. The bands a leaning view is drawn in now meet at fixed
  magnifications, so each keeps its zoom. Before, the number of bands followed the pitch, and when it changed every
  band's zoom (and so its road widths and tile level) jumped.
- Relief under streets is no longer placed twice (it was drawn inside the streets' own transform).

## 0.1.0 — 2026-12-10

First version. Published under the `@tensorworks-net` scope on npm: the core is `@tensorworks-net/tenvideo` and each module is `@tensorworks-net/tenvideo-<name>`. The command is still `tenvideo`.

### @tensorworks-net/tenvideo

- Compositions, groups and layers with position, anchor, scale, rotation, opacity, fit and blend modes
- Layer timing in seconds: start, duration, end, trim, speed, loop; timing by another source's markers
- Animation: any property as a function of time; `keyframes`, `tween`, `wiggle`, `delay`, `map`; named easings, cubic béziers, steps, springs
- Sources: `solid`, `rect`, `ellipse`, `polygon`, `line`, `path`, `text`, `image`, `video`, `frames`, `audio`, `paint`
- Effects: `blur`, `brightness`, `contrast`, `saturate`, `grayscale`, `sepia`, `invert`, `hueRotate`, `dropShadow`, `glow`, `tint`, `vignette`, `pixelate`, `grain`, `levels`, `colorMatrix`, `chromaKey`
- Masks: `clipRect`, `clipEllipse`, `clipPath`, `matte` (alpha or luma)
- `adjustment` layers and `backdrop` sources
- Motions: `fade`, `slide`, `grow`, `pop`, `reveal`, `iris`, `focus`, `combine`
- `sequence` with transitions: `crossfade`, `dip`, `wipe`, `push`, `cover`, `irisWipe`, `zoom`
- More effects, all on the CPU: color (`exposure`, `vibrance`, `whiteBalance`, `curves`, `gradientMap`, `duotone`, `lut` for 1D and 3D `.cube` files, `posterize`, `threshold`, `shadowsHighlights`); perspective and layout (`cornerPin`, `tilt`, `mirror`, `reflection`, `tile`); blurs (`directionalBlur`, `zoomBlur`, `sharpen`); shape (`stroke`, `longShadow`, `scanlines`)
- More transitions: `flip` and `cube` in perspective, `clockWipe`, `blinds`, `split` (barn doors), `uncover`, `whip`; `wipe` takes an `angle` or a corner; `cover` takes `shift` and `dim`
- `drawQuad()`: a picture drawn into any four-cornered shape in true perspective, seamless; `turnCorners()`, `rotatePoint()`, `projectPoint()`, `squareToQuad()`, `quadToQuad()`, `mapPoint()` for the geometry
- Fixed: `grain` is sized in units and follows the layer's time (it looked finer and weaker at higher render scales, and changed with the frame rate; new `size` and `rate` options); `glow` blurs once however strong it is; `vignette` stays within the layer's box when an earlier effect drew round it; `pixelate`'s blocks line up with the layer's corner and are exactly the size asked for; a soft `wipe` no longer stretches the second clip by a fraction of a pixel when the frame's size in pixels is not whole
- Morphing (experimental): `morph`, a transition in which parts of one clip turn into parts of the next, between shapes, groups of shapes and `parted` pictures; outlines as data (`outline.*`, `mixOutline`, `mixOutlines`, `drawOutline`, `flattenPath`); `Source.morphable` and a transition side's `parts` for modules
- Audio from audio and video files, mixed by FFmpeg, crossfaded through transitions
- Output: MP4 (H.264, HEVC; NVENC when available), ProRes, WebM, GIF, PNG sequence; several formats from one pass; verification of each file
- `tenvideo` command: `render`, `still`, `info`, `formats`, `doctor`
- Noise: `noise2D`, `noise3D`, `noise4D` (seeded simplex noise); `drift` and `driftPoint` move a property by it, with octaves
- Physical springs: `spring({ stiffness, damping, mass, velocity })` as an easing, `springTween` at the spring's own speed, `springDuration` (how long it takes to settle), `springAt`
- `remap(value, input, output)`: through several points, eased per segment, clamped, extended, passed through or wrapped on each side
- Easing builders: `easeIn`, `easeOut`, `easeInOut`, `easeOutIn` from any curve; `power(n)`, `back(overshoot)`, `elastic({ period, amplitude })`
- Shapes: `star`, `regularPolygon`, `triangle`, `pie` (wedges, rings, ring segments), `arc`, `heart`, `arrow`, `callout`, `rays`, all morphable and drawable on with `trim`; `roundedPolygon`; `path()` takes animated path data
- Paths: `measurePath` (length, bounds, point, tangent and angle at a length or fraction), `pathLength`, `pathBounds`, `alongPath` (a layer's position and rotation along a path), `tweenPath`, `mixPaths`, `resamplePath`
- Text: `fit` (the largest size for a width, a number of lines or a box), `fitText`, `measureText`; `background` boxes that hug each line with rounded joins, `roundedLineBoxes`; `lines(time)` on a text source; long words and Chinese and Japanese wrap
- Fonts: `googleFont` (downloaded once into the cache, then offline) and `loadFont` from paths and URLs, each face registered with its weight and style; `fontInfo`
- `cursor()`: a vector mouse pointer (arrow, hand, I-beam, grab, grabbing, crosshair, spinner) moving through keyframes, pressing and ringing at clicks; `cursorShapes`, `cursorSvg`, `drawCursor`
- `image()` and `loadImage()` take SVG given as text
- Frames drawn on several threads: `render({ module, export, options }, { concurrency })` and `tenvideo render -j <n>` (by default one thread per core but one, as memory allows); byte-for-byte the frames of one thread; the composition is prepared once on the main thread, so what bakes into the cache is made once; `loadComposition`, `CompositionRef`, `parallelFrames`, `defaultConcurrency`
- `tenvideo preview <file>`: a live preview in the browser, served by Node's `http`, with a timeline, play and pause at the real frame rate, the layer tree, the module's compositions and fields for a function export's options; reloaded in a new process when the module or a file it imports changes; `startPreview()`
- Output: `av1()` (SVT-AV1 or libaom); sound files `wav()`, `mp3()`, `aac()`, `flac()`; `jpegSequence()`, `webpSequence()`; stills as JPEG and WebP by extension, and at `'end'`; mp4 `chroma: '4:4:4'`, `bitrate`, `preset`, `audioBitrate`; `gif({ loop })`; `muted`; several formats beside one file name (`-o film.mp4 -f mp4,wav`); hardware encoding by Quick Sync and VAAPI on Linux and VideoToolbox on a Mac as well as NVENC, each tried once before it is used
- `tenvideo list <file>`; `--props file.json` under `--set`; `--frames a-b` (`frameRange`); `--width`/`--height` make the other side even for 4:2:0 formats (`width`, `height` renderer options); `formats` says which this machine cannot write; `doctor` covers every encoder
- Time: `freeze` (a freeze frame), `reverse`, and `timeRemap` (the source's time as a function of the layer's, as in After Effects) on layers; `speedRamp` for remaps from a changing speed; `timeOf` finds moments in looping, reversed and remapped layers; `tenvideo info` shows how each layer plays its source
- Motion blur: `motionBlur(source)` draws what is inside at several moments across a shutter and averages them (around a layer's source or a whole composition); the layer prop `motionBlur` blurs a layer's own movement from one picture; `trail(source)` draws fading copies lagging behind
- Audio: `volume` as a function of time on layers, `audio()` and `video()` (an FFmpeg expression of straight lines between samples); `pitch` in semitones and `keepPitch: false` for a tape's change of speed (Rubber Band where FFmpeg has it); a reversed layer's sound plays backwards; a looping layer's sound loops
- `overlay()` in a sequence: something drawn over a cut (a flash, a light leak, a whoosh) without the clips overlapping
- Video: VP8/VP9 WebM with alpha keeps its transparency (decoded by libvpx); GIF and APNG with their own frame timing and transparency; frames of variable-rate files at their own times; `video(file, { loop: true })`; animated WebP where FFmpeg decodes it (asked of FFmpeg, not read from its version; 6.1 and 8.0.1 do not), and a clear error where it does not
- `Source.bleed`: how far a source draws outside its box, so a flattened layer (faded, filtered) does not cut a shape's or a text's stroke
- Fixed: a group's untimed layers vanished when the group's layer showed it longer than its last timed layer
- Fixed: a looping layer's sound played once; sound that started late after a change of speed or a trim started at 0 (adelay moved only the timestamps)
- Fixed: a video seeked past the end of its picture (sound longer than picture) showed nothing; frames after a seek could be one off; the frame showing at a seek in a variable-rate file was lost
- Fixed: in a sequence, a clip shorter than the transitions on both sides let the clip after it pop in at full opacity
- Fixed: a file is written under a temporary name and renamed when finished, so a failed or stopped render no longer replaces the previous file with half of one; a folder of frames no longer keeps frames of a longer earlier render; a GIF is the picture over black instead of a palette with holes where the frame was see-through; the progress line no longer prints a new line every frame while encoders report; FFmpeg stopping mid-render reports FFmpeg's own error instead of EPIPE; verification counts a folder's frames, checks transparency and a sound file's length; frame stores are written beside the old one and renamed into place, with `meta.json` replaced atomically, and a failed frame write is an error instead of a crash; a still past the end is an error instead of the last frame

### @tensorworks-net/tenvideo-browser

- `browser()`: recordings of web pages on a virtual clock, with a drawn pointer, typed input, drags, scrolling, a camera that zooms at full resolution, phone mode, markers, caching and checks
- `recording.moments`: when each click and keystroke happened, for sound effects
- The drawn pointer's shapes come from the core's `cursorShapes`, so a recording's pointer and a `cursor()` layer look the same

- Transitions are told each clip's `layer` and `time`, so one can draw its own in-between instead of mixing two pictures
- `layer(existingLayer, props)`: a layer another module made, again, with values changed
- `tenvideo render file.ts --set name=value`: values for a script whose export is a function with options
- `tenvideo render --crf <n>`: the encoder's quality number for mp4, hevc and webm (lower is better and bigger)

- `masked(effects, mask)`: effects applied to part of a layer, through a clip shape or another layer's alpha or brightness
- Effects, transitions and sources can name sources of their own (`sources()`), which are prepared and disposed of with the rest; transitions are told the frame number, the frame rate and whether the render is a preview

### @tensorworks-net/tenvideo-captions

- Captions as data (`Caption`, `Word`): `parseSrt`, `parseVtt`, `parseSubtitles`, `toSrt`, `toVtt` (with word times as VTT karaoke timestamps), forgiving of byte-order marks, CRLF, missing hours, cue settings and markup; `shiftCaptions`, `scaleCaptions`, `mergeCaptions`, `wordsOf`, `sentences`
- Transcripts read with their word times: `fromWhisperCpp`, `fromOpenAI`, `fromElevenLabs`, `fromAlignment` (ElevenLabs text to speech), `fromTranscript`, `readCaptions`
- `paginate()`: words put on pages and lines by length, duration, pauses, sentences and word count, with balanced lines
- `captions()`: captions as a layer, in four looks (`subtitles`, `karaoke`, `pop`, `word`), with fonts, colors, outlines, shadows, line boxes, a highlight that slides from word to word, and `each` for animating words your own way
- `transcribe()` and `transcription()`: speech to captions with whisper.cpp, which `installWhisper()` builds from a pinned release and `whisperModel()` downloads models for; transcripts cached by the file's content. `engine: 'openai'` uses OpenAI's API instead
- `writeCaptions`, `writeCaptionFiles` (SRT and VTT beside a render) and `embedCaptions` (a subtitle track in the video)

### @tensorworks-net/tenvideo-lottie

- `lottie()`: Lottie animations played by Skottie
- Options `speed`, `reverse`, `loop` (round and round, or a number of times), `segment` (a marker's name or seconds), `text` (text layers by name), `images` (image assets by id or file name, embedded), `fit`; `size` takes a number for a square
- `info.markers` and `source.markers` (in the time the layer plays them); `lottieMarkers()`
- `animatedEmoji()`: Google's Noto animated emoji (CC BY 4.0) by character or name, downloaded once into the cache; `emojiNames`, `emojiCodepoints()`
- Changed: an animation in a box of another shape keeps its own shape (`fit: 'contain'`) where it was stretched; `fit: 'fill'` stretches it

### @tensorworks-net/tenvideo-rive

- `rive()`: Rive files as sources, drawn by Rive's own runtime (`@rive-app/canvas-advanced`) in headless Chromium: an artboard's timeline animations (mixed, sped up, reversed, offset) or a state machine with number, boolean and trigger inputs that change over time; text runs filled in; `fit` and `align` as Rive has them; embedded and given font and image assets
- A frame is worked out from the layer's start, so stills and frames drawn out of order are the same as in a render
- `riveInfo()` (artboards, animations, state machines and their inputs, assets), `riveFit()`, `configureRive()`, `closeRive()`, `riveRunnerInfo()`

### @tensorworks-net/tenvideo-shader

- `shader()`, `shaderEffect()`, `shaderTransition()`: GLSL fragment shaders as sources, effects and transitions, run by headless Chromium's WebGL 2 (a GPU where there is one, software otherwise)
- Shadertoy, gl-transitions, ISF and plain fragment shaders, told apart from the code; uniforms by name, animated; textures from any source or layer; buffers that keep their contents between frames; compile errors with the line of your own code
- `shadertoy()`: a shader exported from Shadertoy, with its tabs, buffers and channel settings
- Ready-made: `flowGradient`, `silk`, `lightRays`, `starfield`; `chromaticAberration`, `crt`, `glitch`, `ripple`, `halftone`, `kaleidoscope`, `bulge`, `displace`; `noiseDissolve`, `liquid`, `glitchCut`, `mosaic`
- More ready-made pictures: `lightLeak`, `filmBurn`, `lightning`, `rain`, `snow`, `fractalNoise`, `tvStatic`, `starburst`, `checkerboard`, `stripes`, `dotGrid`, `gridlines`, `rings`, `zigzag`, `paper`, `burlap`
- More ready-made effects: `lensBlur`, `tiltShift`, `progressiveBlur`, `waveWarp`, `fisheye`, `sphere`, `cylinder`, `magnify`, `emboss`, `edgeDetect`, `contourLines`, `thermal`, `nightVision`, `shine`, `roughenEdges`, `tvSwitchOff`
- More ready-made transitions: `pageCurl`, `pixelDissolve`, `crossZoom`, `dreamyZoom`, `rippleWipe`, `filmBurnCut`, `swirl`, `doorway`
- `glsl.gradientNoise`: three-dimensional gradient noise and integer hashes for Shadertoy code

### @tensorworks-net/tenvideo-map

- `map()`: the world as a source, in 24 projections and 16 styles (`light`, `dark`, `political`, `atlas`, `blueprint`, `neon`, `ink`, `natural`, `midnight`, `pastel`, `wire`, `dots`, `papercut`, `documentary`, `terrain`, `satellite`), every part of a style changeable
- Natural Earth's countries, lakes, rivers and cities and NASA's Blue Marble are included; places are found by name
- The camera: `fit` (countries, continents, boxes, GeoJSON), `center`, `zoom`, `bearing` and `scale`, all animatable; `flight()` between views with smooth zooming and panning; `project()` for putting other layers on a map
- Items: `highlight()`, `choropleth()`, `marker()`, `route()`, `bubbles()`, `geo()`, `night()`, `timed()`, and a `MapItem` contract for writing others
- Names of countries and cities, chosen by importance and zoom
- `streets()`: OpenStreetMap vector tiles drawn in the map's own style; `rasterTiles()` and `blueMarbleTiles()` for imagery; tiles are fetched as needed and cached
- `mapPath()`: countries as SVG paths, for the core's shapes, masks and morphs
- `pitch`: a camera that leans back, for flyovers; every style, flat projection, tile set and item leans with it, and flights carry it from stop to stop. `haze` fades the far ground
- `landsatTiles()` and `reliefTiles()` (NASA): photographs of the land and shaded relief at 30 meters; `relief: true` on any style; several sets of imagery one over another
- `caption()`: words lying on the map; `highlight({ trace })`: a border that draws itself; styles `documentary` and `terrain`

### @tensorworks-net/tenvideo-3d

- `scene()`: a 3D scene as a source, drawn by three.js in headless Chromium's WebGL 2; clear where nothing is drawn, so it composites like any layer
- Objects: `box`, `sphere`, `cylinder`, `cone`, `torus`, `plane`, `floor`, `extrude()` (SVG paths and shapes given depth), `text3d()` (words in any font, from the font's own outlines), `group3d()`
- `model()`: glTF/GLB with bones and animations, OBJ, STL, PLY, FBX; fitted and stood on the ground; clips chosen, timed and mixed by the film's time; materials replaced by name; `modelInfo()`
- Materials: three.js's standard and physical materials with every value animatable; `matte`, `plastic`, `rubber`, `metal`, `chrome`, `gold`, `glass`, `glowing`; textures from files or from any Tenvideo source, drawn every frame
- Lights: `sun`, `point`, `spot`, `ambient`, `hemisphere`, `threePoint()`; soft or hard shadows; `floor({ shadow })` for shadows alone; a studio environment, or an `.hdr`/`.exr` panorama
- Cameras: perspective and orthographic, `orbit()`, tone mapping, exposure, fog; `project()` for pinning 2D layers to 3D places
- `custom()`: three.js code of your own, from a module that runs in the engine's page

### @tensorworks-net/tenvideo-midi

- `midiSong()`: scores in the synth's notation played by a SoundFont's recorded instruments, with tempo changes, expression and other controller curves, pitch bend, the sustain pedal, percussion kits and any number of tracks
- An orchestral General MIDI soundfont is included (MuseScore General, MIT); any `.sf2`, `.sf3` or `.dls` can be used instead
- `midiFile()`: standard MIDI files as layers; `save()` and `midi()` write a score as one
- `percussionHits()` and `roll()` patterns; names for the General MIDI instruments, percussion sounds and drum kits
- `pianoRoll()`: the music drawn as it plays; `notes()` for timing anything else to it
- `trackLevels()`: how loud each track of a score is on its own, for balancing by numbers

### @tensorworks-net/tenvideo-synth

- `song()`: scores played by a polyphonic synthesizer (oscillators, FM, plucked strings, filters, envelopes), with 29 instruments, a 14-piece drum kit and nine effects
- Notations for melodies, chord progressions, arpeggios, bass lines and drum patterns
- `generate()`: music written from a seed in eight styles
- `sfx`: fourteen sound effects; `sound()` for one-off notes and chords; `cues()` for many sounds at given moments
- `atBar()` and `atBeat()` for timing layers to music
- `applyEffect`, `effectTail`, `limit` and `wavSeconds` are exported, for modules that make sound of their own
- `sfx`: eleven more: `whip`, `pageTurn`, `toggle` (on or off), `shutter` (digital or film), `recordScratch`, `typewriter`, `carriageReturn`, `glitch` (seeded), `heartbeat`, `drumRoll`, `sweep` (up or down)
- A cue takes `duration`; `scoreKey()`, `parseKey()` and `patchOf()` are exported
- Fixed: a loop whose tail (reverb, delay, long release) is longer than one time round is folded back all the way, without a seam; pentatonic, blues and whole-tone keys in `generate()` no longer lose notes; WAV files written by several threads at once no longer collide; a score's `volume` above 1 is louder instead of clipped (it is applied before the limiter); `cues()` plays each sound with its own `loop`, `fadeIn` and `fadeOut`; a changed instrument is synthesized again instead of reusing the cached sound of the old one; a one-off `sound()`'s `velocity` changes how loud it is

### @tensorworks-net/tenvideo-visualizer

- `spectrum()`: bars, mirrored bars, a smooth line or area, or bars round a circle; bar count, frequency range on a log, mel or linear scale, dB range, tilt, gradients, gaps, rounded ends, falling peak markers; every number animatable
- `waveform()`: a strip that scrolls past now, the whole sound filling in as it plays, or an oscilloscope; bars, lines or filled shapes
- `meter()` (a level meter in segments, per channel, with a peak hold) and `pulse()` (a circle that swells with the sound or a band of it)
- `level()`: loudness, or one band's energy, as an animation from 0 to 1 for any property, with attack and release; `offset` and `syncOffset()` for layers that start later than the sound
- `onsets()` (spectral flux, placed on the attack) and `beats()` (a tempo and a grid; read from the score for synth songs and MIDI pieces); `findOnsets`, `findBeats`, `onsetStrength` on loaded sound
- Sound from any file FFmpeg reads or any source with sound (synth, MIDI, a composition's mix), decoded once into the cache folder: `loadAudio()`, `audioSamples()`
- The parts: `realFft`, `complexFft`, `windowFunction`, `bandLevels`, `bandEdges`, `waveformAt`, `traceSmooth`, `smoothPath`; smoothing worked out from the time alone, so any frame stands alone

### @tensorworks-net/tenvideo-sketch

- Hand-drawn shapes as sources: `roughLine`, `roughRect`, `roughEllipse`, `roughCircle`, `roughPolygon`, `roughArc`, `roughPath`, `roughArrow` (straight or bent, open or filled heads at either end); `sketch()` for several as one drawing
- Doubled, wandering outlines with `roughness`, `bowing`, `strokeWidth` and `seed`; fills of hachure, cross-hatch, zigzag, dots or solid color, with angle, gap and weight
- Drawn on by `duration` or an animated `progress`: the pen along each stroke in turn, outline before fill, hatching back and forth, a solid fill swept in
- `annotate()`: underline, box, circle, highlight (multiplied), strike-through, crossed-off and bracket, on a box, a layer (following its position, anchor, scale and rotation) or a source; line by line on text, each mark as long as its line (from `text()`'s `lines()`, or a `lines` option); `annotateInTurn()` for one after another; `annotation()` as a source
- Strokes seeded from the shapes' own numbers: the same at any render scale, and a still the same as that frame of a render
- The parts are exported: `roughen`, `roughOval`, `hatchSpans`, `fillMarks`, marks and `drawMarks`, `sketchShape` for shapes of your own
