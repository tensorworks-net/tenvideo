# @tensorworks-net/tenvideo-shader

GLSL shaders in [Tenvideo](https://www.npmjs.com/package/tenvideo): as layers, as effects, behind masks and as transitions.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-shader playwright
npx playwright install chromium
```

```ts
import { adjustment, clipEllipse, composition, layer, masked, clipRect, matte, sequence, text } from '@tensorworks-net/tenvideo';
import { flowGradient, glitch, halftone, displace, noiseDissolve, shader, shaderEffect, shaderTransition } from '@tensorworks-net/tenvideo-shader';

export default composition({
  size: [1920, 1080],
  duration: 6,
  layers: [
    flowGradient({ colors: ['#0b1020', '#27408b', '#8cb0ff'] }),                      // a shader is a layer
    layer(text('Hello', { size: 200, weight: 800 }), { effects: [glitch()] }),        // a shader changes a layer
    adjustment([displace()], { mask: clipEllipse({ radius: 300 }) })                  // …or everything beneath, inside a mask
  ]
});
```

Code written for **Shadertoy**, **gl-transitions** and **ISF** runs as it is, and so does a plain fragment shader with its own `main()`. Which one it is is told from the code.

## Three ways to use a shader

| | | |
|---|---|---|
| `shader(code, options)` | a **source** | The shader draws the picture. On a layer it is placed, sized, timed, masked, blended and filtered like any other source; inside `matte()` it is a mask. |
| `shaderEffect(code, options)` | an **effect** | The shader is given a layer's picture and changes it. It goes wherever an effect goes: a layer's `effects`, `adjustment([…])`, `masked([…], mask)`. |
| `shaderTransition(code, options)` | a **transition** | The shader is given two clips and a `progress` from 0 to 1. It goes between clips in a `sequence`. |

### With masks

Nothing about masks is special to shaders. These are the four combinations:

```ts
// 1. the layer's own mask cuts the shader's picture to a shape
layer(shader(code, { size: [600, 400] }), { mask: clipRect({ radius: 32 }) })

// 2. an adjustment layer applies a shader to everything beneath it, inside its mask
adjustment([shaderEffect(code)], { mask: clipEllipse({ center: [0.3, 0.5], radius: 200 }) })

// 3. masked() applies effects to part of one layer; the mask is a shape or any layer
layer(photo, { effects: [masked(halftone(), clipRect({ inset: [0, 400, 0, 0] }))] })
layer(photo, { effects: [masked([shaderEffect(code)], matte(gradient, { mode: 'luma' }))] })

// 4. a shader is the mask: white lets the layer through, black hides it
layer(title, { mask: matte(shader(noiseCode), { mode: 'luma' }) })
```

`masked()` is part of the core and works with every effect.

## Options

All three take these:

| Option | |
|---|---|
| `uniforms` | values for the shader's uniforms, by name: a number, a boolean, a list of numbers, a CSS colour (for a `vec3` or `vec4`), or a function of time `(time, info) => value`. A layer, a source or `{ source, filter, wrap }` fills a sampler. A name the shader does not have is an error. |
| `channels` | Shadertoy's `iChannel0` to `iChannel3`: a picture, the name of a buffer (`'A'`), or what the shader is applied to (`'input'` in an effect; `'from'` and `'to'` in a transition) |
| `buffers` | more passes, drawn before the picture, each into a buffer that keeps its contents from one frame to the next (Shadertoy's Buffer A to D): `{ A: code }` or `{ A: { code, channels, uniforms, float, filter, wrap, scale } }` |
| `common` | code put before every pass (Shadertoy's Common tab) |
| `mouse` | Shadertoy's `iMouse`, as a point in units from the top left. It animates. |
| `premultiplied` | pictures are given with colour multiplied by alpha, and the result is taken the same way. Set it for a shader that moves or blurs a picture with transparent parts, or its edges darken. Shadertoy and gl-transitions code only. Default `false` |
| `dialect` | `'shadertoy'`, `'transition'`, `'isf'` or `'plain'`, if the guess from the code is wrong |
| `name` | for logs and error messages |

`shader()` also takes `size`, `duration`, `resolution` (pixels drawn for each pixel shown; `0.5` renders a soft picture several times faster) and `alpha` (keep the alpha the shader writes; by default the picture is opaque, as on Shadertoy).

`shaderEffect()` also takes `input` (the sampler the layer goes in), `padding` (units of room around the layer for a shader that draws outside it) and `alpha` (`'shader'`, `'input'` to keep the layer's own, or `'opaque'`).

`shaderTransition()` also takes `duration`, `ease` (default: an even pace) and `from` and `to` (the samplers the clips go in).

A uniform's default can be written beside it, as gl-transitions does, and is used when `uniforms` does not give one:

```glsl
uniform float strength; // = 0.25
uniform vec3 edge;      // = vec3(1.0, 0.8, 0.2)
```

### What each kind of code is given

| | Told by | Given |
|---|---|---|
| Shadertoy | `void mainImage(out vec4, in vec2)` | `iResolution`, `iTime`, `iTimeDelta`, `iFrameRate`, `iFrame`, `iMouse`, `iDate`, `iChannel0…3`, `iChannelResolution`, `iChannelTime`, `iSampleRate`; and from Tenvideo `iProgress` (a transition's progress, or how far through its layer) and `iDensity` (pixels per unit). GLSL ES 3.00. |
| gl-transitions | `vec4 transition(vec2 uv)` | `progress`, `ratio`, `getFromColor(uv)`, `getToColor(uv)` |
| ISF | a JSON comment at the top | its `INPUTS` as uniforms with their defaults, `RENDERSIZE`, `TIME`, `TIMEDELTA`, `FRAMEINDEX`, `PASSINDEX`, `DATE`, `isf_FragNormCoord`, the `IMG_*` functions, `PASSES` with persistent and float buffers. As an effect the layer is `inputImage`; as a transition the clips are `startImage` and `endImage` and the progress is `progress`. |
| plain | its own `void main()` | whichever of the usual names it declares: `resolution` / `u_resolution` / `iResolution`, `time` / `u_time` / `iTime`, `progress`, `mouse`, and samplers named `image`, `tex`, `u_texture`, `from`, `to` and the like. GLSL ES 1.00, or 3.00 with `#version 300 es`. |

In every case uv (0, 0) is the bottom left, as in WebGL, and pictures are the right way up.

In a function for a uniform, `info.density` turns a length in units into the shader's pixels, and `info.pixels` is the picture's size in pixels:

```ts
shaderEffect(code, { uniforms: { radius: (time, info) => 40 * info.density } })
```

## Shaders from Shadertoy

Paste the code of a single-tab shader into `shader()`. For one with buffers, a Common tab or channel settings, give `shadertoy()` the JSON that Shadertoy's API or an export tool gives (the object, its text, or a file's path):

```ts
import { shadertoy } from '@tensorworks-net/tenvideo-shader';

const clouds = shadertoy('clouds.json', { resolution: 0.5 });
clouds.notes;    // what could not be brought over as it is, if anything
clouds.credit;   // the shader's name and author
```

Tabs become buffers, channels are wired as on the site, and each channel keeps its filter and wrap settings. Shadertoy's own texture files are not included: a texture channel gets noise (`noiseTexture()`), or what you give in `media: { 'Image.0': image('wood.jpg') }`. Keyboard, webcam, microphone and sound channels read black; cubemap and volume channels are not supported, and nor are Sound tabs.

**Mind the licence.** Shaders on Shadertoy are CC BY-NC-SA 3.0 unless their author says otherwise: not for commercial work, and with credit. Collections of transitions and ISF files carry their own licences. Read each shader's before using it in a film.

## Shaders that come with it

Each is a function with options, written for this module (MIT). Lengths are in units and points are fractions of the layer's box, as everywhere in Tenvideo.

| Pictures | |
|---|---|
| `flowGradient({ colors, speed, zoom, warp, grain, seed })` | colours rolling slowly through each other |
| `silk({ color, background, lines, width, sway, speed })` | thin lines flowing like threads in a current |
| `lightRays({ origin, color, strength, count, reach, speed })` | shafts of light from a point; transparent elsewhere |
| `starfield({ color, density, twinkle, drift, speed })` | points of light at three depths; transparent between |
| `lightLeak({ hue, spread, progress, intensity, scale, speed, seed })` | warm light washing in from an edge and out again; lay it over footage with `blend: 'screen'` |
| `fractalNoise({ type, scale, octaves, roughness, contrast, brightness, speed, evolution, offset, angle, colors, seed })` | After Effects' Fractal Noise: `'basic'`, `'turbulent'` or `'ridged'`, changing shape in place |
| `lightning({ from, to, color, core, width, glow, jag, branches, rate, flicker, reach, seed })` | a forked bolt between two points, striking again and again |
| `rain({ density, slant, speed, length, width, color, opacity, seed })` | streaks at three depths; transparent between |
| `snow({ density, flake, speed, wind, sway, blur, color, seed })` | flakes at four depths, the nearest out of focus |
| `filmBurn({ progress, reach, origin, charring, speed, seed })` | film burning through from an edge, white hot to red, with a charred rim |
| `tvStatic({ grain, rate, colored, contrast, roll, lines, pitch, seed })` | a television tuned to nothing |
| `checkerboard`, `stripes`, `dotGrid`, `gridlines`, `rings`, `zigzag` `({ color, background, cell, angle, offset, center, … })` | patterns; `background: 'transparent'` for the pattern alone |
| `starburst({ rays, color, background, center, angle, speed, share, softness, twist, vignette })` | rays of two colours meeting at a point, turning |
| `paper({ color, grain, fibers, mottle, scale, seed })`, `burlap({ color, thread, gap, roughness, seed })` | textures, to lay over a scene with `blend: 'multiply'` |

`progress`, where a picture has it, runs from 0 to 1 over its course; by default it is how far through its layer the picture is, so a layer of two seconds is a light leak (or a burn) of two seconds.

| Effects | |
|---|---|
| `chromaticAberration({ amount, radial, center })` | red and blue pulled apart |
| `crt({ curve, scanlines, pitch, vignette, aberration, flicker })` | an old tube television |
| `glitch({ amount, rate, split, seed })` | rows slipping, colours parting, blocks flashing |
| `ripple({ center, amplitude, wavelength, speed, decay })` | rings spreading from a point |
| `halftone({ size, angle, ink })` | the picture as a grid of dots |
| `kaleidoscope({ sides, angle, center })` | mirrors set in a ring |
| `bulge({ center, radius, strength })` | a lens; a negative strength pinches |
| `displace({ amount, scale, speed })` | heat haze, water, old glass |
| `lensBlur({ radius, blades, rotation, highlights, threshold, quality })` | out of focus through a lens: bright points open into discs, or the aperture's polygon |
| `tiltShift({ shape, center, angle, focus, falloff, radius, saturation })` | sharp in a band or a circle, blurred away from it: a scene looks like a model |
| `progressiveBlur({ from, to, radius })` | a blur growing from nothing at one point to full at another |
| `waveWarp({ amplitude, wavelength, angle, speed, shape })` | waves running through the picture: sine, triangle, square, sawtooth |
| `fisheye({ amount, center, fill })` | barrel distortion; a negative amount is pincushion |
| `sphere({ center, radius, spin, tilt, light, lightAngle })` | the layer wrapped round a ball: a map becomes a globe |
| `cylinder({ center, radius, spin, light, back, perspective })` | the layer wrapped round an upright cylinder, as a label on a can |
| `magnify({ center, radius, zoom, border, color, shadow })` | a magnifying glass |
| `emboss({ angle, depth, strength, color })` | pressed into metal or paper |
| `edgeDetect({ color, background, keep, width, threshold, softness })` | the edges as lines, in one colour or the picture's own |
| `contourLines({ levels, width, color, background, keep, smoothing })` | lines of equal brightness, as on a map of hills |
| `thermal({ colors, contrast, softness, grain, seed })` | a heat camera's false colour |
| `nightVision({ tint, gain, grain, vignette, lines, seed })` | night vision goggles |
| `shine({ progress, duration, every, delay, angle, width, color, intensity })` | a band of light sweeping across a layer's shape |
| `roughenEdges({ amount, scale, bite, speed, seed })` | edges eaten away: torn paper, a rough stamp |
| `tvSwitchOff({ progress, duration, at, background, glow })` | an old television switched off: to a line, to a point, gone. By itself it happens over the last `duration` seconds of its layer |

| Transitions | |
|---|---|
| `noiseDissolve({ scale, softness, edge, glow })` | eaten away in patches, with a lit rim |
| `liquid({ strength, scale })` | one clip runs like wet paint into the next |
| `glitchCut({ strength })` | a cut through a burst of interference |
| `mosaic({ blocks })` | into larger and larger squares, and out again |
| `pageCurl({ angle, radius, shadow, backside, paper })` | turned over like a page, its back showing |
| `pixelDissolve({ blocks, softness })` | square by square, in no order |
| `crossZoom({ strength, center })` | a rush into the first clip that blurs into the second |
| `dreamyZoom({ rotation, zoom, blur })` | in towards the middle, turning and softening, and out as the second |
| `rippleWipe({ center, amplitude, waves, softness })` | a ripple spreading like a drop in water, the second clip inside it |
| `filmBurnCut({ origin, charring, seed })` | the film burns through to white, which clears to the second clip |
| `swirl({ strength, radius })` | twisted down like water down a drain |
| `doorway({ depth, back })` | the first clip opens like a pair of doors; the second comes through |

Every option that is a number, colour or point animates, except a transition's. Angles are degrees clockwise. `glsl` has the code of each, to read or start your own from; `glsl.noise` is the hash, value-noise and fbm functions they share, ready to pass as `common`, and `glsl.gradientNoise` is three-dimensional gradient noise with integer hashes (`gnoise`, `fbm3`, `rand`), for Shadertoy code.

The blurs (`lensBlur`, `tiltShift`, `progressiveBlur`) take up to 400 samples a pixel, which a GPU does without noticing. In software they cost more, by the square of the radius: lower `quality` for a faster, grainier blur. Past a radius of 3 pixels they gather from a half-size copy of the layer, a quarter of the work with nothing to see for it. On SwiftShader with two cores a 1080p frame takes about 0.1 to 2 seconds for most of the new pictures and effects; `lightning` (about 5 s) and `lensBlur` at a 20-pixel radius (about 14 s) are the slow ones, so render those where there is a GPU or lower their `resolution` and `quality`.

`paper` and `burlap` are drawn once for each size and kept, unless one of their options is animated. `kept(source, options)` does the same for any shader picture that does not change over time: give it the options, and it keeps the picture only when none of them is a function.

## How it runs, and how fast

Tenvideo composites on the CPU, in Node. Shaders are compiled and run by **headless Chromium's WebGL 2**, started through Playwright the first time a render needs one and closed when the render ends. That is the compiler Shadertoy, gl-transitions and ISF's web player are all written against, so their code needs no translation. With a GPU Chromium can use, shaders run on it; without one (a server, a container) they run on SwiftShader, Chromium's software renderer: the same shaders, more slowly. (Different GPUs round differently, so a render is only repeatable to the last bit on the same renderer; the shaders that come with the module avoid the functions that differ most.)

Pictures travel between Node and the page through a file both have open, which costs about a millisecond a frame. Where that file cannot be found, they go over a local WebSocket instead, which is several times slower; `shaderInfo()` says which is in use, and what is drawing.

Measured on 12 cores with no GPU, a frame of 1920×1080:

| | |
|---|---|
| a trivial shader as a layer | 26 ms |
| `flowGradient()` at its default `resolution: 0.5` | 51 ms |
| `flowGradient({ resolution: 1 })` | 183 ms |
| `chromaticAberration()` on a full-frame layer | 73 ms |
| a trivial shader at 3840×2160 | 110 ms |

A heavy Shadertoy raymarcher on SwiftShader can take seconds a frame at full size: give it `resolution: 0.5` or less, or a machine with a GPU. `--preview` renders halve a shader source's resolution by themselves.

```ts
import { closeShaders, configureShaders, shaderInfo } from '@tensorworks-net/tenvideo-shader';

configureShaders({ args: ['--use-angle=gl'] });   // switches for Chromium, to choose how it reaches the GPU
configureShaders({ keep: true });                 // keep Chromium for the next render; then call closeShaders() yourself
await shaderInfo();                               // { renderer, browser, maxTexture, floats, link }
```

## Things to know

- **Buffers that remember.** Tenvideo draws any frame from its time alone, and most shaders do too. A shader with a pass that reads its own buffer does not: frame 100 depends on frames 0 to 99. Such a shader is drawn in order, and asking for a frame out of order (a still, `--from`, a worker of a parallel render starting mid-film) replays it from the start of its layer. That replay costs a frame's work for every frame skipped. What it gives:
  - a **source**, and a **transition**, replay each earlier frame with its own pictures (a transition redraws both clips at each of those moments), so the frame is the one a full render gives;
  - an **effect** cannot redraw the layer it is on at an earlier time, so its replayed frames are each given the layer's picture as it is *now*. Where the layer does not change, that is exact; where it moves, the frame is close to a full render's but not the same. Render such a film whole, from its start, for the exact picture.
  - The same shader used in several places (one effect on two layers) keeps a memory for each use.
- **Frame rate.** A feedback shader that fades by a fixed part each frame looks different at 30 and 60 frames a second, as it would on Shadertoy on screens of different rates. Use `iTimeDelta` in the shader to make it independent.
- **Threads.** Each thread that renders (a worker of a parallel render) starts its own Chromium and compiles its own shaders. `configureShaders()` sets up the thread it is called in.
- **Size.** A picture is at most 8192 pixels on its longer side (Chromium's limit); a shader source larger than that is drawn at that size and scaled up.
- **Colour.** Shaders work on 8-bit sRGB values as they are, like the rest of Tenvideo. Buffers hold 32-bit floats.
- **Mistakes in a shader** are reported with the line of *your* code they are on, and say which tab or pass.
- **Not supported:** cubemaps, 3D textures, Shadertoy's Sound tabs and audio inputs, vertex shaders of your own (the shader is always drawn on one rectangle), ISF's `audio` and `audioFFT` inputs.

## License

MIT
