# Guide

This is a tour of the core. Each section is short; the types in your editor have the rest (every option is documented where it is declared).

- [Compositions](#compositions)
- [Layers](#layers)
- [Time](#time)
- [Animation](#animation)
- [Sources](#sources)
- [Effects](#effects)
- [Masks](#masks)
- [Adjustment layers and backdrops](#adjustment-layers-and-backdrops)
- [Motions](#motions)
- [Groups](#groups)
- [Sequences and transitions](#sequences-and-transitions)
- [Sketches and annotations](#sketches-and-annotations)
- [Mathematics](#mathematics)
- [Cut-out animation](#cut-out-animation)
- [Tracking](#tracking)
- [End credits](#end-credits)
- [Audio](#audio)
- [Captions](#captions)
- [Rendering](#rendering)

## Compositions

A composition is the canvas: a size, a frame rate and a stack of layers, bottom first.

```ts
import { composition, solid, text } from '@tensorworks-net/tenvideo';

export default composition({
  size: [1920, 1080],
  fps: 60,
  duration: 5,
  layers: [solid('#0f172a'), text('Hello')]
});
```

Three conventions hold everywhere:

- **Units, not pixels.** Sizes and positions are in the composition's units. A render picks how many pixels a unit is: `--scale 2` turns a 1920×1080 composition into 3840×2160 with nothing else changed, and vectors, text and browser recordings are drawn at the larger size, not stretched.
- **Seconds.** Every time and duration is in seconds. The frame rate belongs to the render: the same composition renders at 30 or 60 fps.
- **Degrees, clockwise.** As in an image editor.

`duration` may be left out: a composition then lasts until its last layer ends.

## Layers

`layer(source, props)` places a source. Anything that takes layers also takes bare sources, which get the defaults: the source's own size, centered, for its whole length.

```ts
layer(image('logo.png'), {
  position: [1700, 120],     // where its anchor sits. Default: the middle of the composition
  anchor: [1, 0],            // which point of the layer that is, as fractions of its box. Default [0.5, 0.5]
  scale: 0.5,
  rotation: -4,
  opacity: 0.9,
  blend: 'screen'
})
```

Given a layer instead of a source, `layer` returns it again with the new values over the ones it had: `layer(card, { duration: 5, effects: [sepia()] })`. That is how to use a layer another module made, a little differently.

`fit: 'contain' | 'cover' | 'fill'` scales a layer to its composition instead. Blend modes are the usual ones (`multiply`, `screen`, `overlay`, `soft-light`, `difference`, `color`, `add` and the rest) and the Porter–Duff operators (`source-in`, `destination-out`…).

## Time

```ts
layer(video('take.mp4'), {
  start: 2,          // appears two seconds in
  duration: 3,       // stays for three
  trim: 10,          // beginning ten seconds into the file
  speed: 0.5         // at half speed
})
```

Use `end` instead of `duration` to say when it goes. `loop: true` starts the source over for as long as the layer lasts. A layer with no length of its own (a solid, a text) stays until its group ends.

`start`, `duration` and `end` can also be functions, read when the render begins. That is how one layer is timed by another whose length is not known until then, such as a browser recording:

```ts
const screen = layer(recording, { start: 1 });
layer(text('Saved'), { start: timeOf(screen, recording.marker('saved')) })
```

A group's layers that have no length of their own (a background, a title) last as long as the group is shown. A group is as long as its last timed layer unless given a `duration`, but if its own layer shows it for longer (`layer(lockup, { duration: 5 })`), its untimed layers stay for all of it.

### Freezing, reversing and remapping time

```ts
layer(video('take.mp4'), { freeze: 2.5 })                     // a freeze frame: the take at 2.5 s, held
layer(video('take.mp4'), { trim: 4, duration: 2, reverse: true })   // seconds 4 to 6 of it, backwards
layer(video('take.mp4'), {                                    // forwards, hold, rewind
  timeRemap: keyframes([[0, 0], [1, 1], [2, 1], [3, 0]]),
  duration: 3
})
layer(video('take.mp4'), {                                    // into slow motion and out again
  timeRemap: speedRamp(keyframes([[0, 1], [1, 0.25], [2.5, 0.25], [3, 1]])),
  duration: 4
})
```

`timeRemap` is After Effects' time remapping: the moment of the source to show, in seconds, as a function of the layer's time. It replaces `trim`, `speed` and `reverse` (they cannot be given with it); with `loop` its value wraps round the source's length. A frozen or remapped layer has no length of its own, like a still: give it a `duration`. `reverse` plays the layer as it would play forwards (with its `trim`, `speed` and `loop`) from its last frame to its first. `timeOf` finds moments in all of these: the first time a remap reaches a marker, the time a reversed layer does.

Sound follows: a reversed layer's sound plays backwards, and a remap that is a steady speed (forwards or backwards) is heard at that speed. A frozen layer, and a remap that holds or ramps, is silent.

### Motion blur and trails

```ts
motionBlur(scene)                                   // everything that moves in it
motionBlur(intro, { samples: 16, shutter: 360 })    // a composition: still renderable, blurred as a whole
layer(card, { position: flyIn, motionBlur: true })  // only the layer's own movement: cheap
trail(ball, { copies: 5, lag: 0.04 })               // fading copies of it, lagging behind
```

`motionBlur(source)` draws its source at `samples` moments (default 8) across the shutter and averages them: real motion blur of anything that moves, since a frame is a function of time. The shutter is an angle of a frame: 180° (the default) is open for half of it, 360° for all of it; `phase` says when it opens (by default the moments are centered on the frame). It costs `samples` times the drawing, plus about 25 ms a sample at 1080p for reading and averaging the pictures (eight samples: a fifth of a second a frame); fast movement needs more samples to look smooth rather than stepped. The layer prop `motionBlur` is the cheap kind: the layer is drawn once and that picture placed where the layer is at each moment, so a layer flying in, spinning or growing is blurred, but not what moves inside it.

To blur a whole film without changing it, ask the render: `tenvideo render film.ts --motion-blur` (see [Rendering](#motion-blur-supersampling-and-linear-light)).

## Animation

Any property marked `Animatable` takes a value or a function of time, in seconds since the layer began:

```ts
layer(logo, { rotation: time => time * 90 })
```

The helpers build such functions:

```ts
import { keyframes, tween, wiggle, delay, spring } from '@tensorworks-net/tenvideo';

position: keyframes([[0, [200, 540]], [1.2, [960, 540], 'easeOutCubic'], [3, [960, 300]]])
opacity:  tween(0, 1, { start: 0.5, duration: 0.8 })
rotation: wiggle(2, 3)                                  // twice a second, up to three degrees
scale:    tween(0.8, 1, { duration: 1, ease: spring({ bounce: 0.3 }) })
```

Numbers, tuples of numbers and colors all interpolate. In `keyframes` an easing belongs to the move that *arrives* at its keyframe. Easings are named (`'easeInOutCubic'`, `'easeOutBack'`…) or functions (`cubicBezier(0.2, 0, 0, 1)`, `steps(8)`, `spring()`).

Plain keyframes change speed at once at each keyframe, and an eased move stops at one. `smooth` carries the speed through instead:

```ts
position: keyframes([[0, [200, 800]], [1.2, [960, 300]], [3, [1700, 800]]], { smooth: true })
scale:    keyframes([[0, 1], [1, 1.4], [2, 1.4], [3, 1]], { smooth: 'monotone' })
position: axes(tween(200, 1700, { duration: 3, ease: 'linear' }), springTween(900, 540))
```

With `smooth: true` the value follows a curve through the keyframes: each move takes up the speed and direction of the one before, and a point's path bends through its keyframes, since each of its axes follows a curve of its own. It leaves the first keyframe and reaches the last at rest (or, looping from a value back to the same value, carries on through the join). A natural curve may swing a little past a keyframe where it turns round; `'monotone'` never goes beyond the values either side, so a value held over two keyframes stays put between them. Smooth keyframes are for numbers and lists of numbers, and their eases have no part in it.

`axes(x, y)` makes a point from an animation for each axis, so one can ease while the other springs, or each can have keyframes at times of its own. For a position on a curve whose speed is set separately, see [`motionPath`](#moving-along-a-path).

There is no hidden state: the function is called with the time and returns the value, so frames can be rendered in any order.

### Easing curves

The named curves come in in, out and in-out forms. `easeOut`, `easeInOut` and `easeOutIn` make the same forms from any curve that starts slowly, and `power`, `back` and `elastic` are curves with a setting:

```ts
ease: easeOut(power(2.5))                  // between quad and cubic
ease: easeInOut(back(3))                   // pulls back further than easeInOutBack
ease: easeOut(elastic({ period: 0.4 }))    // springs past and settles, with fewer swings
```

### Springs

`spring({ bounce })` is an easing that settles at the end of whatever duration it is given. A spring can also be described by its physics, as in motion design tools: `stiffness`, `damping`, `mass` and a starting `velocity`. Such a spring has a speed of its own, and `springDuration` says how long it takes to settle (to within a thousandth of the distance, or `threshold`):

```ts
const soft = { stiffness: 120, damping: 11 };
scale: springTween(0.6, 1, { start: 0.2, ...soft })                     // at the spring's own speed, exactly 1 once settled
scale: tween(0.6, 1, { duration: springDuration(soft), ease: spring(soft) })   // the same thing
layer(card, { duration: springDuration(soft) + 0.5 })                   // a layer timed by its spring
scale: springTween(0.6, 1, { duration: 0.4, ...soft })                  // squeezed into 0.4 s
```

`springAt(physics, seconds)` is where the spring is at a moment: 0 at the start, 1 at rest, past 1 while it overshoots.

### Remapping

`remap(value, input, output, options)` carries a value from one range to another through matching points, eased within each segment if asked. Outside the input range it is held (`'clamp'`, the default), carried on (`'extend'`), passed through (`'identity'`) or repeated (`'wrap'`), and each side can differ:

```ts
opacity:  t => remap(t, [0, 0.4, 2.6, 3], [0, 1, 1, 0])                      // in, hold, out
position: t => remap(t, [0, 2], [[0, 540], [1920, 540]], { ease: 'easeInOutSine' })
x:        t => remap(t, [0, 1], [0, 100], { left: 'clamp', right: 'extend' })  // keeps going after a second
```

(`interpolate(a, b, t)` is the plain two-value mix that keyframes use.)

### Noise and drift

`noise2D(seed, x, y)`, `noise3D` and `noise4D` are simplex noise: smooth values from about -1 to 1 that change gradually from place to place, the same for the same seed (a number or a string). For textures, fields and organic motion in `paint` code.

`drift` and `driftPoint` move a property by noise over time. `wiggle` eases between random values at a steady beat; drift never settles into a rhythm, and `octaves` adds finer tremors on top of the slow wander:

```ts
rotation: drift(0.5, 4)                                                 // within ±4°, about half a change a second
position: driftPoint(0.3, [24, 12], { around: [960, 540], octaves: 3 })  // a hand-held float
```

### Moving along a path

`alongPath(path, options)` gives a layer's `position`, and a `rotation` that turns with the path, to spread into its props. The path is SVG path data in the units of the layer's group, and the layer's anchor follows it:

```ts
layer(plane, { ...alongPath('M100 900 C 600 100, 1300 1000, 1800 300', { duration: 4, angle: 90 }) })
```

It takes `start`, `duration` and `ease` like `tween` (or `progress`, 0 to 1, instead), `rotate: false` for position only, `angle` to add to the turn (for a picture that faces up rather than right), and `loop`. `measurePath(path)` measures a path once for questions of your own: `length`, `bounds`, `pointAt(distance)`, `tangentAt`, `angleAt`, `at(fraction)` and `points(count)`; `pathLength` and `pathBounds` are the short forms.

`motionPath(keyframes, options)` is for a position keyframed the way an animation program does it: where it goes and how fast are separate. The keyframes are times and points; the path is a curve through the points, and the speed along it comes from the times:

```ts
layer(ball, { ...motionPath([[0, [200, 800]], [1, [900, 300]], [2.4, [1700, 700]]]) })
layer(car, { ...motionPath([
  { at: 0, point: [200, 800], out: [300, 0] },                   // handles, as a pen tool's, from the point
  { at: 2, point: [1000, 400], corner: true },                   // a sharp turn here
  { at: 3, point: [1700, 400], ease: 'easeOutCubic' }            // the pace of the move that arrives
], { rotate: true }) })
```

What is animated is the distance along the curve, so the speed is what the timing says however the curve bends: a position keyframed as plain numbers slows down wherever its curve is tight and its points close together. With no eases the layer passes through each keyframe without stopping, its speed changing smoothly from one move's to the next's, and it sets off and arrives at rest. With an `ease` (in the options for every move, or on a keyframe for the move that arrives there) each move is eased along its own stretch of the curve. The same point twice is a wait. `tension` says how round the worked-out curve is (1 by default, 0 for straight lines), `rotate` turns the layer to face the way it is going, and `loop` starts over. `motionPathData(keyframes)` is the curve itself as path data, to draw with `path()`.

`tweenPath(from, to, options)` turns one path into another over time, as path data for `path()` or `clipPath()`; `mixPaths(a, b, t)` is one moment of it. Both are resampled evenly along their length and matched up from the top, clockwise, so any two closed shapes turn into each other without crossing over.

## Sources

| | |
|---|---|
| `solid(fill)` | a color or a gradient, filling its box |
| `rect`, `ellipse`, `polygon`, `line`, `path` | shapes with fill and stroke; `trim` draws a stroke on |
| `star`, `regularPolygon`, `triangle`, `pie`, `arc`, `heart`, `arrow`, `callout`, `rays` | [more shapes](#more-shapes), the same way |
| `cursor(options)` | a [mouse pointer](#cursor) moving and clicking, for laying over screen recordings |
| `parted({ parts })` | a picture made of named parts, for [morphing](#morphing) |
| `text(content, style)` | text with wrapping, alignment, letter spacing, per-character or per-word animation |
| `image(file)` | PNG, JPEG, WebP, AVIF, GIF, SVG |
| `video(file)` | anything FFmpeg decodes, with its sound: transparency kept (VP8/VP9 WebM with alpha, ProRes 4444, PNG and QuickTime Animation, GIF, APNG); GIFs and variable frame rates at their own timing; what was filmed in HDR (HLG, PQ) in the colors of an ordinary screen; `loop: true` to go round |
| `frames(folder)` | an image sequence |
| `audio(file)` | sound, with nothing to see |
| `paint(draw)` | your own Canvas 2D drawing code, per frame |
| `group`, `composition`, `sequence` | arrangements of other layers, which are sources too |

Fills are CSS colors or gradients: `linearGradient(['#f00', '#00f'], { angle: 90 })`, `radialGradient`, `conicGradient`. Gradients span the box of whatever they fill.

Text can be revealed and animated piece by piece:

```ts
text('Type it out', { size: 80, reveal: tween(0, 1, { duration: 1.2, ease: 'linear' }) })

text('one word at a time', {
  split: 'word',
  each: (unit, time) => ({ opacity: Math.min(1, Math.max(0, (time - unit.index * 0.15) / 0.3)) })
})
```

Fonts installed on the machine are found by name. `registerFont('fonts/Inter.ttf')` adds one from a file.

Text is placed to the part of a pixel, so a layer of it can move or grow as slowly as you like and do so evenly (a canvas left to itself keeps text on whole pixels, and a slow zoom would go a pixel at a time).

### More shapes

Each fills its box (`size`), takes the same fill, stroke and `trim` as `rect`, animates every number, and can be [morphed](#morphing):

```ts
star({ size: [200, 200], points: 5, inner: 0.45, cornerRadius: 8, fill: '#facc15' })
regularPolygon({ size: [200, 200], sides: 6, cornerRadius: 16, rotation: 30, fill: '#22c55e' })
triangle({ size: [200, 160], direction: 'up', cornerRadius: 12, fill: '#3b82f6' })
pie({ size: [200, 200], from: 0, to: tween(0, 270), fill: '#a855f7' })        // degrees clockwise from twelve o'clock
pie({ size: [200, 200], inner: 0.7, to: 120, fill: '#ec4899' })               // a ring segment (to: 360 for a ring)
arc({ size: [200, 200], to: tween(0, 360), strokeWidth: 12, stroke: '#14b8a6' })   // an open, stroked arc: a progress ring
heart({ size: [200, 180], fill: '#ef4444' })
arrow({ size: [300, 120], direction: 'right', shaftWidth: 40, cornerRadius: 6, fill: '#fff' })
callout({ size: [400, 220], radius: 20, tail: 'bottom', tailAt: 0.3, fill: '#fff' })    // a speech bubble
rays({ size: [1920, 1080], count: 16, rotation: t => t * 10, fill: '#fde04780' })     // a starburst, cut to its box
```

`roundedPolygon(points, radius)` is the rounding they use, for shapes of your own: a `Path2D` with exact arcs, and the same outline as points.

### Text that fits

`fit` sizes text to a space instead of `size`: the largest size at which it fits a `width` on one line, or wrapped onto at most `lines` lines, or wrapped within `width` and `height`. `max` caps it (give the size you designed for, and it only ever shrinks), `min` floors it. Text whose content changes is fitted afresh for each value.

```ts
text(title, { weight: 800, fit: { width: 1600 } })
text(quote, { fit: { width: 1200, lines: 3, max: 90 } })
text(body, { fit: { width: 800, height: 400 } })
```

`fitText(content, { width, … })` returns the size without making a source, and `measureText(content, style)` the width, height and lines a text would have.

Wrapping (`maxWidth`) breaks between words, breaks a word too long for a line between its characters, and breaks Chinese and Japanese between words without needing spaces (keeping closing punctuation off the start of a line).

### Boxes behind text

`background` puts a box behind each line, joined into one outline with rounded corners, inward where a narrower line meets a wider one (as captions on short videos are drawn). Its `padding` (one number, or [across, down]) and `radius` default to fractions of the font size; the padding is part of the source's box.

```ts
text('Captions that hug\neach line', { size: 56, weight: 700, align: 'center', fill: '#111', background: { fill: '#fff' } })
```

`roundedLineBoxes(rows, radius)` builds that outline from boxes of your own.

### Where the lines are

A text source's `lines(time?)` gives each line as it is drawn, after wrapping, fitting, alignment and padding, in the source's units: `{ text, x, y, width, height, baseline }` (`y` is the top of the line's row, `height` the line height). For underlining, boxing or annotating lines from code.

### Fonts from Google Fonts and URLs

```ts
const inter = await googleFont('Inter', { weights: [400, 700], italic: true });
const brand = await loadFont('https://example.com/Brand.otf');     // named as the file names itself
text('Hello', { font: inter, weight: 700 })
```

`googleFont` downloads a family from Google Fonts once and keeps it in the cache folder (`$TENVIDEO_CACHE`, else `.tenvideo`, under `fonts/`); after that it needs no network. `loadFont` takes a file path or an http, https or file URL (downloaded once, likewise), and a family name if you want another than the file's. Both register each file with its weight and style, so `weight: 700` finds the bold, and return the family name to use.

### Linked assets

Use `fetchAsset()` when a font, model or other file lives outside your package. It returns a local path. For a file on GitHub, use a raw URL with the full commit ID or the download URL of a release asset. This example loads the [Fox model](../examples/assets/CREDITS.md) from Tenvideo's v0.1.1 commit.

```ts
import { fetchAsset } from '@tensorworks-net/tenvideo';
import { model } from '@tensorworks-net/tenvideo-3d';

const fox = await fetchAsset(
  'https://raw.githubusercontent.com/tensorworks-net/tenvideo/80cc7318e6b9ad051082d99ee11bc05a2ebcf241/examples/assets/Fox.glb',
  { sha256: 'd97044e701822bac5a62696459b27d7b375aada5de8574ed4362edbba94771f7' }
);
const runner = model(fox, { fit: 3, animation: 'Run' });
```

For a pinned font, use `await loadFont(await fetchAsset(url, { sha256 }))`. The optional `sha256` is the 64-digit hex digest of the original file. With it, Tenvideo checks downloads and cached files and fetches a fresh copy if the cached file is damaged. Without it, Tenvideo reuses the file by URL, so change the URL when the file changes.

Files live under `assets/` in `$TENVIDEO_CACHE` or `.tenvideo`. You can also pass `{ cacheDir }` to the helper. Run the same calls once online to prepare an offline render. `assetPath(url, options)` gives the destination without accessing the network or disk. For a [model with several files](../packages/track#linking-an-exported-model), `fetchAssets(baseURL, checksums)` keeps them together and returns the folder.

### Cursor

`cursor()` draws a mouse pointer, to lay over a screen recording made elsewhere. It fills the box it is placed in (or `size`), and `position` is where its hot spot is in that box, so a cursor layer placed like the recording takes the recording's own coordinates. `style` is `'arrow'`, `'hand'`, `'text'`, `'grab'`, `'grabbing'`, `'crosshair'` or `'wait'` (a spinner), and may change through keyframes. Each click presses the pointer and spreads a ring from where it landed; a click with `hold` keeps the button down for a drag (a `'grab'` shows `'grabbing'` meanwhile).

```ts
layer(cursor({
  position: keyframes([[0, [300, 700]], [1.2, [960, 540], 'reach'], [2.4, [1400, 380], 'reach']]),
  style: keyframes([[0, 'arrow'], [1.2, 'hand']]),
  clicks: [1.3, { at: 2.5, hold: 0.6 }],
  scale: 1.5
}))
```

`ink`, `paper` and `shadow` set its colors; `press` and `ring` (or `false`) its click. The drawings are the ones `@tensorworks-net/tenvideo-browser` draws into its recordings (`cursorShapes`, `cursorSvg`, `drawCursor`).

`paint` is the escape hatch: the context is the standard Canvas 2D API.

```ts
paint((ctx, frame) => {
  ctx.fillStyle = '#fff';
  ctx.fillRect(frame.time * 100, 0, 20, frame.size.height);
}, { size: [400, 100] })
```

## Effects

Effects are a list on the layer, applied in order to its picture before it is placed:

```ts
layer(photo, { effects: [saturate(1.3), blur(tween(20, 0, { duration: 1 })), dropShadow({ y: 20, blur: 40 })] })
```

Built in: `blur`, `brightness`, `contrast`, `saturate`, `grayscale`, `sepia`, `invert`, `hueRotate`, `dropShadow`, `glow`, `tint`, `vignette`, `pixelate`, `grain`, `levels`, `colorMatrix`, `chromaKey`. Their parameters animate. Lengths are in units, so an effect looks the same at any render scale.

More come with the core, none of them needing a browser:

- Color: `exposure` (stops), `vibrance`, `whiteBalance({ temperature, tint })`, `curves({ master, red, green, blue })` (points through a smooth curve that never overshoots), `gradientMap(colors)` and `duotone(dark, light)` (brightness mapped through colors), `lut(file)` (a 1D or 3D `.cube` LUT, with `amount`), `posterize`, `threshold`, `shadowsHighlights`.
- Space: `cornerPin({ topLeft, topRight, bottomRight, bottomLeft })` (the layer's corners moved to four points, in true perspective), `tilt({ rotateX, rotateY, distance })` (the layer turned in space, as CSS's rotateX and rotateY), `mirror({ keep })`, `reflection()` (a floor reflection that fades), `tile({ columns, rows, mirror })`.
- Blurs: `directionalBlur({ angle, length })`, `zoomBlur({ amount, center })`, `sharpen` (an unsharp mask).
- Shape: `stroke({ width, color, position })` (an even line round the layer's alpha: outside, inside or centered), `longShadow({ angle, length })`, `scanlines`.

```ts
layer(screenshot, { effects: [cornerPin({ topLeft: [210, 90], topRight: [1650, 60], bottomRight: [1700, 990], bottomLeft: [180, 1010] })] })
layer(footage, { effects: [lut('grades/film.cube', { amount: 0.7 }), grain({ amount: 0.05 })] })
layer(title, { effects: [stroke({ width: 6, color: '#000' }), longShadow({ length: 300, color: 'rgba(0, 0, 0, 0.25)' })] })
```

`drawQuad(ctx, picture, corners)` is the perspective drawing under `cornerPin`, `tilt`, `flip` and `cube`, for sources and effects of your own: it cuts the picture into triangles fine enough to stay within half a pixel of the exact projective map (text stays readable), with no seams. `turnCorners(size, { rotateY, … })` gives the corners of a box turned in space.

The effects that visit every pixel in JavaScript cost time in proportion to the layer's area. Measured at 1920×1080 on a shared two-core machine (a frame's own cost added on top; expect less on a free machine): about 20–40 ms for `exposure`, `curves`, `posterize`, `threshold`, `duotone`, `levels` and `cornerPin`; 40–60 ms for `vibrance`, `whiteBalance`, `gradientMap`, `grain`, `glow`, `reflection` and `tile`; about 70 ms for `sharpen` and `colorMatrix`; 80–100 ms for `directionalBlur` (60 units) and `tilt`; 100–130 ms for `shadowsHighlights`; 150–180 ms for `chromaKey`, a 33-point `lut` and a 200-unit `longShadow`; about 270 ms for `stroke` round a shape filling the frame (it only works round what the shape covers, so a line of text costs far less); and 300–400 ms for `zoomBlur`. `mirror`, `vignette`, `pixelate`, `scanlines` and the CSS filters are a few milliseconds.

`masked(effects, mask)` is an effect that applies others to part of the layer and leaves the rest as it was. The mask is a clip shape or any layer (its alpha, or `matte(layer, { mode: 'luma' })` for its brightness), in the layer's own box; `amount` fades the whole change in and out:

```ts
layer(photo, { effects: [masked(blur(24), clipRect({ inset: [0, 0, 0, 960] }))] })                    // the right half blurred
layer(photo, { effects: [masked([grayscale(), contrast(1.3)], matte(gradient, { mode: 'luma' }))] })  // color draining away across it
```

## Masks

A mask is the layer's shape.

```ts
layer(photo, { mask: clipRect({ radius: 40 }) })                        // rounded corners
layer(photo, { mask: clipEllipse() })                                   // an ellipse filling its box
layer(photo, { mask: clipRect({ inset: time => [0, Math.max(0, 800 - time * 800), 0, 0] }) })   // uncovered from the left
layer(gradient, { mask: matte(text('BIG', { size: 300, weight: 900 })) })           // shown only where the text is
```

`clipPath` takes SVG path data or a function that builds a path. `matte` takes any layer and uses its alpha, or its brightness with `{ mode: 'luma' }`; `invert: true` flips either kind.

## Adjustment layers and backdrops

`adjustment(effects)` applies effects to everything beneath it, for as long as it lasts and within its mask:

```ts
layers: [
  footage, titles,
  adjustment([contrast(1.1), grain({ amount: 0.05 }), vignette()])
]
```

`backdrop({ size })` is the same idea with a box: a layer whose picture is whatever lies beneath it. Blurred and clipped, it is frosted glass:

```ts
layer(backdrop({ size: [600, 300] }), { mask: clipRect({ radius: 32 }), effects: [blur(24)] })
```

## Motions

`enter` and `exit` say how a layer arrives and leaves, without keyframes:

```ts
layer(title, { enter: slide({ from: 'bottom', distance: 60 }), exit: fade({ duration: 0.3 }) })
```

`fade`, `slide`, `grow`, `pop`, `reveal`, `iris`, `focus`, and `combine(...)` to use several at once. Each takes a `duration` and an `ease`.

## Groups

`group({ layers })` makes several layers one. A group with nothing applied to it is transparent to compositing: its layers blend with what is beneath the group, as in an image editor. Give the group's layer an opacity, a blend mode, a mask or an effect and the group is flattened first, then treated as one picture (so a half-transparent group fades as a whole, with no layer showing through another).

A `composition` used as a layer is a group with its own size that clips to its box: a nested composition.

`linear: true` on a group or a composition blends its layers in linear light: see [Rendering](#motion-blur-supersampling-and-linear-light).

## Sequences and transitions

`sequence([...])` plays clips one after another. A transition between two clips overlaps them by its duration.

```ts
sequence([
  intro,
  crossfade({ duration: 0.6 }),
  demo,
  wipe({ from: 'left', feather: 120 }),
  outro
])
```

`crossfade`, `dip`, `wipe`, `push`, `cover`, `uncover`, `whip`, `irisWipe`, `clockWipe`, `blinds`, `split`, `zoom`, `flip`, `cube`, `morph`. Clips need a length: a recording or video has one, and anything else gets it from `layer(source, { duration })`. A clip's `start` is a pause before it. Sound crosses over with the picture. A transition longer than what the clip before has left (a short clip between two transitions) is shortened to fit, so a clip is never in two transitions at once.

`overlay(item, { duration, offset })` goes between two clips like a transition, and is drawn over the cut without making the clips overlap: a flash, a light leak, a whoosh. It is centered on the cut (on the middle of the transition, if there is one there too); `offset` moves it later or earlier. It is a layer like any other, with its blend mode, opacity and sound:

```ts
sequence([intro, overlay(layer(video('leak.mp4'), { blend: 'screen' })), demo, crossfade(), overlay(flash, { duration: 0.3 }), outro])
```

```ts
wipe({ angle: 120, feather: 80 })              // an edge at any angle; or from: 'top-left' (a corner), 'left' (a side)
clockWipe({ start: 0, clockwise: true })       // a hand sweeping round from 12 o'clock
blinds({ slats: 10, from: 'left', stagger: 0.4 })
split({ axis: 'vertical', doors: true })      // barn doors; from: 'edges' closes in instead
cover({ from: 'right', shift: 0.3, dim: 0.4 }) // the new clip slides over while the old drifts back and darkens; uncover is the reverse
whip({ from: 'right' })                        // a fast push, streaked along the way it moves
flip({ from: 'right' })                        // a card turning over: the first clip on its front, the second on its back
cube({ from: 'bottom' })                       // the two clips as faces of a turning cube
```

`flip` and `cube` are drawn in true perspective with the faces shaded as they turn (`distance` is the camera's distance, `depth` how far back they move mid-turn, `shade` how dark a face gets edge on). They cost about 60–100 ms a frame more than a crossfade at 1920×1080, and `whip` about 140 ms; the wipes are canvas clipping and cost next to nothing.

### Morphing

`morph()` is a transition in which parts of the first clip turn into parts of the second, instead of one picture giving way to the other. It is experimental: the names here may still change.

```ts
const dots = group({ size: [1280, 720], background: '#0f172a', layers: [
  layer(ellipse({ size: [120, 120], fill: '#fb7185' }), { name: 'one', position: [400, 330] }),
  layer(ellipse({ size: [120, 120], fill: '#2dd4bf' }), { name: 'two', position: [880, 330] }),
  layer(text('TWO DOTS'), { position: [640, 620] })
] });
const bars = group({ size: [1280, 720], background: '#1e1b4b', layers: [
  layer(rect({ size: [120, 200], radius: 18, fill: '#38bdf8' }), { name: 'one', position: [540, 400] }),
  layer(rect({ size: [120, 360], radius: 18, fill: '#e879f9' }), { name: 'two', position: [740, 320] }),
  layer(text('TWO BARS'), { position: [640, 620] })
] });

sequence([layer(dots, { duration: 3 }), morph({ duration: 1.2 }), layer(bars, { duration: 3 })])
```

Each dot travels to a bar's place, changing shape and color on the way; the background goes from one color to the other; the words fade across. Both clips keep moving while it happens, so a shape lands exactly where the second clip has it.

What can be taken apart like this:

| Clip | Its parts |
|---|---|
| a shape (`rect`, `ellipse`, `polygon`, `line`, `path`) | itself, under its name |
| a `group` or `composition` | its layers, by name, where the layer's source is a shape, a group or a parted picture. The group's `background` is mixed when it is a plain color |
| `parted({ parts })` | the parts that give `outlines`. Parts that `draw` with the canvas fade across |

Between clips that cannot be taken apart (a video, a recording, text), `morph()` is a crossfade.

**Which part becomes which.** Without `pairs`, the parts are paired in order: first with first, second with second, and when the first clip has more, the rest go to the second's last. To choose, name them: `morph({ pairs: [['one', 'two'], [['two', 'three'], 'one']] })`. Either side of a pair can be several parts. When the numbers of shapes differ, lines are cut into lengths and closed shapes are doubled up, so a ring can break into twelve dots.

**Options.** `duration` (1.2 s), `ease` (how the shapes travel), `stagger` (how far the last shape sets off behind the first: 0 for all at once), `leave` and `arrive` (when the first clip's other parts are gone and the second's begin to show), and `align` (turn closed shapes to match each other before mixing them: for shapes that were not drawn to match, such as two SVG paths, and that hold still).

**A picture made of parts.** `parted()` is for pictures drawn in code. A part is a name and either `outlines` (data, made with `outline.box`, `outline.circle`, `outline.line`, `outline.arc`…) or `draw` (anything the canvas can do):

```ts
const moon = parted({ size: [854, 480], background: '#eee', settled: ['moon'], parts: [
  { name: 'moon', outlines: ({ time }) => [outline.circle(600, 200 + 10 * Math.sin(time), 90, { fill: '#1d4ed8' })] },
  { name: 'words', draw: (ctx, { enter }) => { ctx.globalAlpha *= enter(0.2, 0.5); ctx.fillText('moon', 40, 440); } }
] });
```

`enter(start, length)` is how far along an entrance is, 0 to 1. A part that something morphs into should not also be making an entrance: list it in `settled` and its `enter()` is 1 from the start. `heroes` says which parts are worth turning into something, most important first, for when no `pairs` are given.

**Limits.** Outlines have straight edges (curves become many short ones), one color for a fill and one for a stroke (a gradient gives the average of its colors, so it changes at the join), and no dashes. Masks and effects on the clips' own layers shape what fades across, but not the shapes that are morphing: put those on the sequence's layer. A part morphs as it is at each instant, so a layer still making its `enter` motion will be morphed into mid-entrance. For shapes to match up without twisting, draw closed ones from the top, clockwise (the built-in shapes and `outline.*` do), or use `align`.

[`examples/morph.ts`](../examples/morph.ts) does this with ordinary shapes, and [`examples/tapes.ts`](../examples/tapes.ts) with parted pictures.

## Shaders

`@tensorworks-net/tenvideo-shader` runs GLSL fragment shaders, in the three places a film already has for such a thing:

```ts
import { flowGradient, glitch, noiseDissolve, shader, shaderEffect, shaderTransition } from '@tensorworks-net/tenvideo-shader';

layer(shader(code), { mask: clipRect({ radius: 32 }) })       // a source: the shader draws the picture
layer(title, { effects: [shaderEffect(code)] })               // an effect: the shader changes a layer's picture
sequence([intro, shaderTransition(code), demo])               // a transition: the shader makes one clip into the next
```

Code written for Shadertoy (`mainImage`), gl-transitions (`transition(uv)`) and ISF runs unchanged, as does a plain fragment shader; which it is is told from the code. Uniforms are set by name and animate like any other property:

```ts
shader(code, { uniforms: { tint: '#8cb0ff', strength: tween(0, 1, { duration: 2 }), photo: image('photo.jpg') } })
```

Shaders meet masks the way everything else does:

```ts
adjustment([shaderEffect(code)], { mask: clipEllipse({ radius: 200 }) })      // everything beneath, inside a shape
layer(photo, { effects: [masked(shaderEffect(code), clipRect({ … }))] })      // part of one layer
layer(title, { mask: matte(shader(noise), { mode: 'luma' }) })                // the shader is the mask
```

Ready-made ones come with the module: `flowGradient`, `silk`, `lightRays`, `starfield` (pictures); `chromaticAberration`, `crt`, `glitch`, `ripple`, `halftone`, `kaleidoscope`, `bulge`, `displace` (effects); `noiseDissolve`, `liquid`, `glitchCut`, `mosaic` (transitions).

More are there for what wants a GPU or is naturally a shader. Light and weather, transparent where there is none, to lay over footage: `lightLeak` (with `blend: 'screen'`), `filmBurn`, `lightning`, `rain`, `snow`. Pictures: `fractalNoise` (After Effects' Fractal Noise), `tvStatic`, `starburst`, the patterns `checkerboard`, `stripes`, `dotGrid`, `gridlines`, `rings`, `zigzag`, and the textures `paper` and `burlap`. Effects: `lensBlur`, `tiltShift`, `progressiveBlur`, `waveWarp`, `fisheye`, `sphere`, `cylinder`, `magnify`, `emboss`, `edgeDetect`, `contourLines`, `thermal`, `nightVision`, `shine`, `roughenEdges`, `tvSwitchOff`. Transitions: `pageCurl`, `pixelDissolve`, `crossZoom`, `dreamyZoom`, `rippleWipe`, `filmBurnCut`, `swirl`, `doorway`. [`examples/shaders2.ts`](../examples/shaders2.ts) shows them.

```ts
layer(footage, { effects: [lensBlur({ radius: 8, blades: 6 })] })
layer(lightLeak({ hue: 25, seed: 2 }), { blend: 'screen', start: 3, duration: 2 })   // comes and goes over its 2 seconds
sequence([intro, pageCurl(), demo, filmBurnCut(), outro])
```

Shaders are run by headless Chromium (`npx playwright install chromium`), on the GPU where it can reach one and in software otherwise. The [module's README](../packages/shader/README.md) has every option, Shadertoy buffers and imports, and what it costs; [`examples/shaders.ts`](../examples/shaders.ts) shows each use.

## Maps

`@tensorworks-net/tenvideo-map` draws the world, or any part of it, as a source:

```ts
import { flight, highlight, map, marker, route } from '@tensorworks-net/tenvideo-map';

map({ fit: 'Japan', style: 'dark', labels: true })                           // a country, in a style
map({ projection: 'globe', style: 'satellite', center: t => [t * 12, 20] })  // the photographed Earth, turning
map({
  style: 'atlas',
  camera: flight([{ at: 0, fit: 'world' }, { at: 3, fit: ['Egypt', 'Kenya'] }]),          // a camera that flies
  show: [
    highlight('Kenya'),
    route(['Cairo', 'Nairobi'], { draw: { start: 3, duration: 2 }, head: 'plane' }),      // a line that draws itself
    marker('Nairobi', { label: 'Nairobi', appear: 5 })
  ]
})
```

The world's countries, cities and a satellite photograph come with it; `streets: true` adds OpenStreetMap's detail when the camera comes close. `pitch` leans the camera back for flyovers (`map({ center: 'Zurich', zoom: 8, pitch: 60, bearing: t => t * 6 })`), over photographed land, any drawn style with `relief: true`, or streets. There are 24 projections and 16 styles, countries colored by numbers, and `mapPath('Italy', { size })`, which gives a country's outline to the core's shapes, masks and morphs. A map layer takes masks, effects and blend modes like any other, and `aMap.project(place, time)` says where a place is, for putting other layers on it. [The module's README](../packages/map) has all of it, and [`examples/maps.ts`](../examples/maps.ts) and [`examples/flyover.ts`](../examples/flyover.ts) are films of it.

## 3D

`@tensorworks-net/tenvideo-3d` draws a 3D scene as a source, with three.js:

```ts
import { box, floor, gold, model, orbit, plane, scene, sun, text3d } from '@tensorworks-net/tenvideo-3d';

const room = scene({
  objects: [
    text3d('HELLO', { size: 1.2, valign: 'bottom', material: gold() }),                       // words with depth
    model('fox.glb', { fit: 3, ground: true, position: [4, 0, 0], animation: 'Run' }),        // a model, its animation at the film's time
    plane({ size: [3.2, 2], position: [-4, 1.2, 0], material: { kind: 'unlit', map: recording } }),   // any source as a texture
    box({ size: 0.8, material: { color: '#e11d48' }, position: [0, 2.4, 0], rotation: t => [0, t * 40, 0] }),
    floor({ shadow: true })                                                                   // only the shadows that fall on it
  ],
  lights: [sun({ direction: [3, 6, 4] })],
  camera: orbit({ target: [0, 1, 0], distance: 11, azimuth: t => -20 + t * 8 })               // a camera that goes round
});
layer(text('Fox'), { position: t => room.project([4, 2.2, 0], t, [1920, 1080]) ?? [-999, -999] })     // a 2D layer pinned to a 3D place
```

Every value can be a function of time. The picture is clear where nothing is drawn, so a scene lies over the layers beneath it, and with `floor({ shadow: true })` its shadows fall on them. Shapes (`box`, `sphere`, `cylinder`, `cone`, `torus`, `plane`, `extrude` for SVG paths), materials (`matte`, `plastic`, `metal`, `chrome`, `gold`, `glass`, or three.js's own numbers), lights (`sun`, `point`, `spot`, `ambient`, `hemisphere`, `threePoint`) and `custom()` for three.js code of your own are in the [module's README](../packages/3d/README.md); [`examples/3d.ts`](../examples/3d.ts) uses all of them. Scenes are drawn by headless Chromium (`npx playwright install chromium`), like shaders.

## Lottie and Rive

[`@tensorworks-net/tenvideo-lottie`](../packages/lottie) plays Lottie animations, and [`@tensorworks-net/tenvideo-rive`](../packages/rive) plays Rive files, each from its vectors at the size it is shown:

```ts
import { animatedEmoji, lottie } from '@tensorworks-net/tenvideo-lottie';
import { rive } from '@tensorworks-net/tenvideo-rive';

layer(lottie('intro.json', { segment: 'logo', speed: 1.5, text: { Title: 'Hello' } }))
layer(animatedEmoji('🎉', { size: 200 }), { start: 2 })                       // Google's animated emoji (CC BY 4.0: credit them)
layer(rive('switch.riv', {
  stateMachine: 'Main',
  inputs: { isOn: t => t > 1.5, level: t => t * 10, bump: [2, 3.5] },   // inputs over time; a trigger fires at each time
  text: { label: 'Ready' }
}))
```

A Lottie animation can play a marker's stretch, backwards, faster or slower, and a set number of times, with its text layers and images replaced. A Rive file plays its animations or a state machine, whose inputs change at the times given; every frame is worked out from the layer's start, so a still or a frame drawn out of order is the same as in a render. Rive is drawn by its own runtime in headless Chromium (`npx playwright install chromium`). The modules' READMEs have every option.

## Sketches and annotations

`@tensorworks-net/tenvideo-sketch` draws shapes as a person would with a pen, and draws them on:

```ts
import { annotate, annotateInTurn, roughArrow, roughCircle, roughRect, sketch } from '@tensorworks-net/tenvideo-sketch';

layer(roughCircle({ center: [120, 120], radius: 100, stroke: '#111', fill: '#f43f5e', duration: 1.5 }))   // drawn on in 1.5 s
layer(sketch([                                                                                           // shapes drawn in turn
  roughRect({ x: 200, y: 400, width: 360, height: 200, stroke: '#111', fill: '#fde68a' }),
  roughArrow([560, 500], [900, 500], { stroke: '#111', bend: 0.2 }),
  roughRect({ x: 900, y: 400, width: 360, height: 200, stroke: '#111', fill: '#bae6fd', fillStyle: 'cross-hatch' })
], { size: [1920, 1080], duration: 4 }))

annotate(title, { type: 'underline', color: '#dc2626', start: 1 })        // a mark on a layer, following it
annotate({ x: 200, y: 700, width: 300, height: 80 }, { type: 'circle' })  // or on any box
...annotateInTurn([{ target: a, type: 'box' }, { target: b, type: 'highlight' }], { start: 2 })   // one after another
```

Shapes are lines, rectangles, ellipses, circles, polygons, arcs, SVG paths and arrows, with doubled, wandering outlines and fills of hatching, cross-hatching, zigzags, dots or a swept color; `roughness`, `bowing`, `strokeWidth` and the colors can be animated. Drawn on (by `duration` or an animated `progress` from 0 to 1), the pen goes along each stroke in turn, the outline before the fill. Annotations are `underline`, `box`, `circle`, `highlight` (multiplied, so it can lie over its target), `strike-through`, `crossed-off` and `bracket`. On a text layer, underlines, strike-throughs and highlights follow each line of the text, as long as that line (from the text source's `lines()`); `lines` overrides that, or marks line by line anything else of several lines. The strokes are seeded from each shape's own numbers, so they are the same at any render scale and in a still as in a render. The [module's README](../packages/sketch/README.md) has every option, and [`examples/sketch.ts`](../examples/sketch.ts) is a page of notes marked up in turn and a diagram drawing itself.

## Mathematics

`@tensorworks-net/tenvideo-math` typesets TeX and draws coordinate planes:

```ts
import { counter, derive, matrixMap, plane, tex, transformTex } from '@tensorworks-net/tenvideo-math';

layer(tex(String.raw`e^{i\pi} + 1 = 0`, { size: 160, colors: { '\\pi': '#38bdf8' }, write: tween(0, 1, { duration: 2 }) }))   // written on
layer(transformTex('a^2 + b^2 = c^2', String.raw`c = \sqrt{a^2 + b^2}`, { start: 1, duration: 1.2 }))                       // one into another
layer(derive(['x^2 + 6x + 5 = 0', 'x^2 + 6x = -5', '(x + 3)^2 = 4'], { align: '=', hold: 1.5 }))                              // a derivation

const p = plane({ size: [1400, 800], x: [-7, 7], y: [-2, 2] });
layer(p.figure([
  p.grid(), p.axes(),
  p.plot(Math.sin, { draw: tween(0, 1, { duration: 2 }) }),
  p.tangent(Math.sin, time => time - 4),
  p.riemann(Math.sin, { from: 0, to: Math.PI, count: time => 4 + time * 8 })
]))
```

Formulas need no LaTeX on the machine: MathJax typesets them in the render, and they are drawn from the glyphs' outlines, so they are vectors at any size. A formula's parts are named by key (a `\part{name}{…}` in the TeX, the TeX of a part, or a character) to color them, anchor a layer on them, and say what turns into what. When one formula turns into another, what the two share moves across and the rest fades out and in.

A plane's sources stack in `p.figure([...])`. Everything in one may be a function of time, the function being graphed included, so there is nothing to keep up to date: move a number and what depends on it follows. A plane with a `map` is bent by it: `still.with({ map: matrixMap([[1, 1], [0, 1]], amount) })` shears the grid and everything drawn in it, and `warp(fn, amount)` does the same with any function of a point. The package's [README](../packages/math/README.md) has every option and a table for those who know Manim; [`examples/math.ts`](../examples/math.ts) is a film of six scenes.

## Cut-out animation

`@tensorworks-net/tenvideo-cutout` makes puppets of paper pieces and moves them the way cut-out films are made: a pose at a time.

```ts
import { blink, character, cut, held, hill, lipsync, puppet, walk } from '@tensorworks-net/tenvideo-cutout';

const ada = character({ hair: 'bun', glasses: true, top: '#facc15' }, {                    // a person, made to order
  style: 'paper',                                                                          // or 'sticker', 'collage', 'felt', 'storybook', 'silhouette', 'flat'
  pose: [walk({ amount: time => (time < 4 ? 1 : 0) }), blink(), lipsync(words, { offset: 4 })]
});
layer(ada, { position: held(time => [200 + 160 * Math.min(4, time), 900]), anchor: ada.ground })   // stood by her feet, moved on twos
layer(cut(hill(1600, 300), { fill: '#74b783' }), { position: [960, 820], anchor: [0.5, 1] })       // scenery from the same paper
```

A puppet is parts pinned to parts. Each has a shape (SVG path data; there are helpers for the usual ones), a pin, a pivot, and perhaps several looks, of which one shows: mouth shapes, an open and a shut eye. A pose names the parts that are not at rest and says what each is doing (`{ armR: { rotate: -120 }, mouth: { look: 'open' } }`), and a puppet's `pose` is any number of functions of time giving poses, added together: a walk, blinking, speech, and whatever the scene needs on top. `puppet(parts, options)` takes parts of your own; `character(look)` builds a person whose parts have the names the motions expect.

The paper is a style: how the edge is cut (snipped in facets, torn, drawn freehand), the sheet's texture, the shadow each piece casts on the one under it, a rim, a line, and how the puppet is animated: the rate its poses are held at, and how far a piece slips when it is moved. The named styles are starting points; a style is an object, and every part of it can be changed. Everything is cut from a seed, so a render is the same every time and on every thread.

`lipsync(words)` takes a transcript's word times (the captions module's) and shapes the mouth from each word's spelling; `talk(level)` opens it with a voice's loudness instead. The package's [README](../packages/cutout/README.md) has every option; [`examples/cutout.ts`](../examples/cutout.ts) is a film of four scenes.

## Tracking

`@tensorworks-net/tenvideo-track` follows something through a clip and gives you its outline in every frame. You point the target out once, with a box round it in one frame.

```ts
import { aura, ink, outline, silhouette, spotlight, track } from '@tensorworks-net/tenvideo-track';

const skater = await track('rink.webm', { box: [467, 123, 617, 490] });             // left, top, right, bottom, in the first frame

layers: [video('rink.webm'), spotlight(skater), aura(skater), ink(skater)]          // everything else dimmed, flames, a brushed line round him
layer(video('rink.webm'), { mask: skater.clip() })                                  // the skater cut out of his clip (with { matte: true }: mask: matte(silhouette(skater)), soft-edged)
layer(group({ layers: [title] }), { mask: matte(silhouette(skater, { invert: true })) })   // a title that goes behind him
layer(label, { position: skater.point('top', { smooth: 0.2, offset: [0, -34] }) })  // a label pinned to him
```

The tracker is SAM 2.1 (Meta's Segment Anything model for video) run from TypeScript by ONNX Runtime, on the GPU where there is one. Nothing at render time uses Python; the model's files are converted from Meta's checkpoint once, by a script in the package. Tracking takes minutes, so it happens once per clip and target and is cached; `keep: 'skater.track'` puts the result in a file that can be committed, and a machine with that file renders without the model.

`track(file, { box, matte: true })` adds the target's alpha matte, made by MatAnyone from the tracker's mask: `silhouette()` then has the target's own soft edge (hair, a blurred arm), and outlines are drawn from the matte, which is finer than the tracker's mask. It needs a second converted model, and MatAnyone's license allows non-commercial use only.

`tracked.shape(time)` is the target at a moment (`outlines`, `bounds`, `center`, `area`, and `present`, which is false while it is out of the picture), `tracked.path(time, { grow })` the same as a path, and `tracked.point()` a place on it as an animation. The sources that draw with it (`silhouette`, `outline`, `ink`, `aura`, `trail`, `spotlight`, `focusLines`) are the clip's size and length, so they line up laid over the clip's own layer. The package's [README](../packages/track/README.md) has every option, how to get the model, how fast it runs and what it cannot do; [`examples/track.ts`](../examples/track.ts) is a film of three scenes.

## End credits

`@tensorworks-net/tenvideo-credits` shows one list of credits as a crawl, as pages, as a ticker or as a poster's billing block.

```ts
import { cards, crawl, credit, parseCredits, title } from '@tensorworks-net/tenvideo-credits';

const principals = [credit('Directed by', 'Mara Ellison'), title('The Quiet Meridian')];
const everyone = parseCredits(`
  # Cast
  Ines Calder :: Odile Marchetti
  Captain Jonah Roe :: Tobias Arkwright
`);

sequence([cards(principals, { drift: 0.035, spread: 0.05 }), crawl(everyone, { style: 'cinema', end: 'hold' })])
```

The list is made of blocks (`title`, `credit`, `heading`, `roles`, `names`, `song`, `note`, `legal`, `logos`, `billing`), written in code or as plain text for `parseCredits()`. A style (`'cinema'`, `'classic'`, `'modern'`, `'minimal'`, `'playful'`, `'typewriter'`, or your own) decides the faces, sizes and how a role sits with its names.

A crawl moves a whole number of pixels every frame, which keeps moving text from shimmering; its speed is rounded to fit and its length follows, so let a sequence or group take the length from it. `end: 'hold'` stops the last block in the middle of the frame. The package's [README](../packages/credits/README.md) has every option; [`examples/credits.ts`](../examples/credits.ts) is a feature film's ending.

## Audio

Sound comes from `audio(file)` layers and from videos. Layer timing applies to it as it does to pictures: `start`, `trim`, `duration`, `speed`, and `volume`.

```ts
layers: [
  film,
  layer(audio('music.mp3', { loop: true, fadeIn: 0.5, fadeOut: 2 }), { volume: 0.6 }),
  layer(audio('click.wav'), { start: 3.2 })
]
```

A looping track with no duration lasts as long as its composition and fades out at the end of it. A layer that loops (`loop: true` on the layer, or `video(file, { loop: true })`) repeats its sound with its picture.

### Levels that change, and pitch

`volume`, on a layer and on `audio()` and `video()`, can be a function of time for fades of any shape and for ducking music under a voice:

```ts
layer(audio('music.mp3'), { volume: keyframes([[0, 1], [4, 1], [4.3, 0.25], [9, 0.25], [9.5, 1]]) })
audio('voice.wav', { pitch: -3 })                         // three semitones lower, at the same speed
layer(audio('voice.wav'), { speed: 1.5, keepPitch: false })   // faster and higher, as a tape played fast
```

A level is in the time of whatever it is on (the layer's, or the sound's own) and follows the layer through `start`, `trim`, `speed`, reversal and nested groups. It becomes an FFmpeg `volume` expression: straight lines between samples taken every 10 ms, the points a straight line can stand in for left out. A plain number makes the same mix as before.

`pitch` is in semitones. A change of speed keeps the pitch unless `keepPitch: false`. Pitch is shifted with FFmpeg's `rubberband` filter where it has one, and otherwise by resampling and `atempo`.

No audio files to hand? [`@tensorworks-net/tenvideo-synth`](../packages/synth) synthesizes music and sound effects from code: `song(generate({ style: 'lofi' }))`, `sfx.whoosh()`.

For recorded instruments, [`@tensorworks-net/tenvideo-midi`](../packages/midi) plays a score from a SoundFont in the same notation. It downloads [MuseScore General](../packages/midi#the-soundfont) (40 MB) the first time you render audio. You can prefetch it with `await ensureSoundfont()` or supply your own local file.

```ts
import { chords, melody, midiSong, roll } from '@tensorworks-net/tenvideo-midi';

const music = midiSong({
  bpm: 100,
  tracks: [
    { instrument: 'french horn', play: melody('D4 A4:2 G4:0.5 F4:0.5 | G4:1.5 F4:0.5 D4:2'), expression: [[0, 0.6], [8, 1]] },
    { instrument: 'slow violins', play: chords('Dm Bb', { octave: 4 }) },
    { instrument: 'timpani', play: roll('D2', { beats: 8, end: true }), loop: false }
  ]
});
layers: [film, music, layer(title, { start: music.atBar(1) })]
```

`midiFile('theme.mid')` plays an existing MIDI file, `music.save('theme.mid')` writes a score as one, and `pianoRoll(music)` draws the notes as they sound. [`examples/epic.ts`](../examples/epic.ts) is a whole piece.

### Pictures from sound

[`@tensorworks-net/tenvideo-visualizer`](../packages/visualizer) draws sound and lets it move things. The sound is a file, or any source with sound: a synth song, a MIDI piece, a composition.

```ts
import { beats, level, spectrum, waveform } from '@tensorworks-net/tenvideo-visualizer';

layers: [
  layer(music),
  layer(spectrum(music, { size: [1600, 320], bars: 64 }), { position: [960, 760] }),          // or style: 'line', 'area', 'radial'; mirror: true
  layer(waveform(music, { mode: 'overview', size: [1600, 80] }), { position: [960, 980] }),    // or mode: 'scroll', 'scope'
  layer(logo, { scale: map(level(music, { band: 'kick' }), v => 1 + 0.2 * v) })               // any property, by loudness or a band
]
const { times } = await beats(music);                                                         // and onsets(), for cutting to the music
```

`level` is an animation like any other, so its time is its layer's: when the logo's layer starts later than the music's, give `offset` (how far into the sound the logo's layer starts) or `syncOffset(musicLayer, logoLayer)`. `meter` and `pulse` are a level meter and a circle that swells. Sound is decoded once by FFmpeg into the cache folder, and every frame is worked out from the time alone, smoothing included. [`examples/visualizer.ts`](../examples/visualizer.ts) is an audiogram.

## Captions

[`@tensorworks-net/tenvideo-captions`](../packages/captions) shows what is said as it is said. Captions are data (text, a start and an end in seconds, and the times of the words), read from SRT and WebVTT files or from transcripts, or transcribed from the sound itself by whisper.cpp on your own machine:

```ts
import { captions, readCaptions, transcription } from '@tensorworks-net/tenvideo-captions';

layers: [
  film,
  layer(audio('talk.wav')),
  layer(captions(transcription('talk.wav', { model: 'base.en' }), { look: 'karaoke', highlight: { box: '#7c3aed' } }))
]
```

The looks are `subtitles` (the default: two lines at the bottom, on a box), `karaoke` (a few words at a time, the spoken one colored or on a box that slides from word to word), `pop` (words pop in as they are said) and `word` (one word at a time, big). Words are put on pages by length, pauses and sentences (`paginate`), and `each` animates them your own way from their timing. The first transcription builds whisper.cpp (git, CMake and a C++ compiler are needed) and downloads the model; transcripts are kept in the cache folder, so a render never transcribes the same sound twice. `writeCaptionFiles(video, lines)` writes `.srt` and `.vtt` files beside a render, and `embedCaptions` adds them to it as a track players can turn on. [`examples/captions.ts`](../examples/captions.ts) is a short clip with a voice.

## Rendering

From the command line:

```sh
tenvideo render film.ts                           # out/film.mp4
tenvideo render film.ts -f mp4,gif,webm -o out    # several formats from one pass
tenvideo render film.ts --scale 2                 # twice the pixels
tenvideo render film.ts --width 1280              # …or a width (or height): the other side follows, made even
tenvideo render film.ts --from 3 --to 5 --preview # a quick look at a stretch
tenvideo render film.ts --frames 90-119           # frames 90 to 119, both included
tenvideo render film.ts -o out/film.mp4 -f mp4,wav  # the video, and its sound beside it as out/film.wav
tenvideo render film.ts -f mp4 --chroma 4:4:4     # full color resolution: colored text in screen recordings stays sharp
tenvideo render film.ts -j 1                      # draw on one thread
tenvideo still film.ts --at 2.5 -o frame.jpg      # .png, .jpg or .webp; --at end is the last frame
tenvideo preview film.ts                          # a live preview in the browser
tenvideo list film.ts                             # its compositions, with their size and length
tenvideo info film.ts                             # the layer tree, with times
```

A file's default export is rendered; `--comp name` picks another export. An export may be a function (async if it likes) that returns the composition; `--set name=value` gives it values, and `--props file.json` gives many at once, with `--set` laid over them (see below).

### Render profiles

Choose a profile based on the destination. Both profiles preserve the composition’s frame rate and output dimensions.

| Option | Output | Supersampling | Use case |
| --- | --- | --- | --- |
| Default | H.264 MP4, 8-bit 4:2:0 | 1× | Broad playback support |
| `--profile production` | HEVC Main10 MP4, 10-bit 4:2:0 | 2× | Delivery to players that support HEVC |
| `--profile master` | ProRes 4444 MOV, 10-bit 4:4:4 encoder input | 4× | Editing, compositing, and detailed graphics |

```sh
tenvideo render film.ts --profile production -o out/delivery.mp4
tenvideo render film.ts --profile master -o out/master.mov
tenvideo render film.ts --profile master --supersample 2 -f prores-alpha -o out/overlay.mov
```

```ts
await render(film, { profile: 'production', out: 'out/delivery.mp4' });
await render(film, { profile: 'master', supersample: 2, formats: [prores({ alpha: true })] });
```

Explicit `--format` and `--supersample` options override profile defaults independently. In TypeScript, use `formats` and `supersample`. The encoder speed option `--preset` is independent of the render profile. Choose either a profile or `--preview`. Motion blur and linear-light blending remain optional.

At 4× the renderer draws 16 times as many pixels per frame. Reduce supersampling or use `-j 1` if memory is limited. ProRes 4444 preserves full color resolution. To retain transparency, select `-f prores-alpha`.

### Motion blur, supersampling and linear light

By default a frame is one picture, drawn once at the frame's size. A render can make each frame of several:

```sh
tenvideo render film.ts --motion-blur                          # everything that moves, blurred as a camera would
tenvideo render film.ts --motion-blur --samples 16 --shutter 270
tenvideo render film.ts --supersample 2                        # drawn twice as large each way, averaged down
tenvideo render film.ts --motion-blur --supersample 2 -f prores   # a master
tenvideo render film.ts --linear                               # layers blended in linear light
```

```ts
await render(film, { motionBlur: true, supersample: 2, formats: [prores()] });
await render(film, { motionBlur: { samples: 16, shutter: 270 } });
```

**Motion blur** (`--motion-blur`, `motionBlur`) draws each frame at several moments while a shutter is open and averages them: 8 moments across half the frame's time by default (`--samples`, 2 to 256; `--shutter` in degrees of a frame, 180 for half, 360 for all of it). Everything that moves is blurred by exactly as much as it moves, whatever makes it move: a layer's position, a shader, a 3D camera, a map. The shutter opens at the frame's own time, so a cut is clean and a layer that starts on a frame is whole in its first frame (`phase` in code moves it). The renderer evaluates all `samples` in time order, including brief changes between matching samples. Fast movement needs more samples to look smooth rather than stepped: a layer that crosses 200 pixels in a frame shows 8 moments as 8 steps 12 pixels apart. What is baked at the frame rate (a browser recording, a video file) has nothing between its frames and comes out as it is. To blur one layer or one scene instead of the whole film, use `motionBlur()` in the composition ([above](#motion-blur-and-trails)).

**Supersampling** (`--supersample 2`, up to 4) draws each frame that many times larger each way and averages the pixels down. Thin lines, small type, map detail and shader edges come out cleaner than antialiasing alone makes them, and gradients smoother. Everything is drawn at the larger size, including what is baked: a browser recording is recorded that much larger (and recorded again if the cache has it at the frame's own size). It costs the square of the factor in drawing and memory: `--supersample 2` on a 4K frame draws 8K pictures of 133 MB each.

Both are averaged **as light**. The numbers in a picture are sRGB, which is not a count of light: its middle gray, 128, is about a fifth of white's. Averaging the numbers makes every mixed pixel too dark, which shows as dark fringes on moving and antialiased edges; Tenvideo converts to linear light, averages there in 32-bit floats, and converts back.

**Color precision.** Supersampling, motion blur, and linear blending enable floating-point processing. Tenvideo passes 16-bit samples to supported encoders and dithers when converting to 8-bit output. Use `-f png16` for 16-bit PNG frames.

For smooth backgrounds, set an opaque linear, radial, or conic gradient as the composition’s `background` or its first unmodified, unsized `solid()` layer. The renderer evaluates the gradient at pixel centers before quantization. With standard blending, this path requires flat foreground layers without backdrops or custom blend modes. Linear blending supports more complex foreground layers. Transparent stops, animated fills, and canvas effects such as shadows still use 8-bit drawing surfaces.

**Linear light for the layers** is a separate choice, because it changes how a film looks. Skia blends layers on the sRGB numbers, as CSS and most image editors do. With `linear: true` on a composition (or `--linear`, for every composition that does not say itself), each layer is drawn alone and laid over the ones beneath in linear light, in floats:

```ts
composition({ size: [1920, 1080], linear: true, layers: [...] })
```

A layer at half opacity then lets half the light through; a crossfade or a fade to black passes evenly through the middle instead of dipping dark; light text on a dark ground is a little heavier and dark on light a little finer, because their antialiased edges mix as light; `add` adds light, so glows and light leaks bloom instead of clipping to flat color; and a fade keeps every tone, where 8 bits leave a layer at a tenth of its opacity 26. Groups and compositions inside take it from the one they are in unless they say `linear: false`. Every blend mode is worked out in floats (the same formulas, on linear numbers, so `multiply`, `screen`, `overlay` and the rest come out differently than in sRGB, as in After Effects with a linearized working space). Effects still work on a layer's own 8-bit picture, and that shows in one place: the faint outer edge of a blur or a glow over a dark ground. The smallest step of an 8-bit alpha is a small step in sRGB numbers but a large one in light near black, so such an edge can show faint rings in linear light that it does not show otherwise. It is slower: each layer costs a pass over the frame in JavaScript, some 40 ms a layer at 4K, and a group that is not the composition being rendered goes back to 8 bits when it is done.

### Measure rendering quality

From the repository root, run `npm run --silent benchmark:quality > quality.json`. Use FFmpeg with libx264, libx265, and prores_ks. The suite renders synthetic fixtures in a temporary directory and deletes the media after measurement.

- **Precision** checks a dark 16-bit ramp and a flash visible for half the exposure.
- **Sampling** compares moving one-pixel stripes with their analytic pixel coverage at 1×, 2×, and 4×.
- **Encoding** compares decoded colored text with the uncompressed frames at each sampling level. The H.264 pair isolates chroma subsampling. The HEVC and ProRes tests use the production and master sampling levels.

Higher RGB PSNR and luma SSIM indicate closer matches. Lower RGB RMSE and temporal RMSE indicate smaller pixel and frame-to-frame errors. SSIM uses non-overlapping 8 × 8 luma windows. The benchmark also records elapsed seconds and encoded bytes. Compare runs with the same fonts, FFmpeg version, and hardware.


### Threads

Frames are drawn on several threads at once: by default one per core but one (the main thread feeds the encoders), as many as the memory leaves room for, and none for a render of under 30 frames a thread. `-j 4` (`--concurrency`) asks for a number; `-j 1` draws on the main thread only. Each thread loads the module itself, calls its export with the same options and prepares the composition, then draws runs of frames, which come back to the main thread in order. The pictures are the same, byte for byte, as from one thread.

How much faster depends on what is slow. Drawing a busy 1080p composition (two dozen shapes with blurs and shadows, text with a glow, a moving gradient) on a 12-core machine that was not idle went from 5.6 frames a second to 10.0 on 2 threads, 16.3 on 4 and 22.3 on 8. Encoded as an MP4 at x264's `slow` preset, the same film went 1.5× faster on 2 threads and 2× on 8: from there on x264, which shares the cores, is what the render waits for (`preset: 'fast'`, or a GPU encoder, moves that limit).

From code, a composition object cannot be handed to another thread, so `render` is given where it comes from instead:

```ts
await render({ module: import.meta.url, export: 'film', options: { title: 'Launch day' } }, { concurrency: 'auto' });
```

`render(film, …)` with a composition object draws on one thread, as before. What it costs to use threads:

- **The module is loaded once per thread**, so anything it does when it is imported happens on every thread, and a function export must make the same composition every time it is called (a composition that comes out differently on a thread is an error). Randomness comes from `seeded()`, never `Math.random()`.
- **What is slow to make is made once.** The render prepares the composition on the main thread first, so browser recordings, synthesized music and the like are in the cache before the threads start; the threads prepare with `reuse` and take them from there.
- **Shaders and 3D scenes start a Chromium on each thread** (some 100 to 300 MB and a second or two each), and a video layer has a decoder on each thread. The default number of threads allows for the memory a Chromium or the decoder of a large video takes; for a composition that is mostly one shader, fewer threads may do as well.
- **A shader with a buffer that reads itself** replays from the start of its layer whenever a thread starts a run in the middle; threads draw runs of up to a second, so such a shader pays that replay once per run.

### Several machines

A frame depends only on the composition and its number, so a video can be drawn and encoded in parts on as many machines as there are, and put together without encoding anything again:

```sh
tenvideo render film.ts --part 1/3 -o part-1.mp4       # one machine each, in any order
tenvideo render film.ts --part 2/3 -o part-2.mp4
tenvideo render film.ts --part 3/3 -o part-3.mp4
tenvideo render film.ts --part sound -o sound.m4a      # the whole sound, once
tenvideo join part-1.mp4 part-2.mp4 part-3.mp4 --sound sound.m4a -o film.mp4
```

From code these are `planParts()`, `renderPart()`, `renderSound()` and `joinParts()`. `planParts()` is also in `@tensorworks-net/tenvideo/project`, for a server or browser that hands out the work and draws nothing.

- Parts begin where a key frame would have been anyway, every two seconds, so the video seeks as evenly as one made in one go. A short video comes to fewer parts than were asked for.
- MP4, HEVC, AV1 and ProRes can be made in parts. The sound of a ProRes video is a `.wav`.
- Every machine needs the same Tenvideo, composition, options, media and fonts. Parts are encoded in software unless you say otherwise, since two graphics cards do not encode alike.
- `joinParts()` refuses parts whose streams differ, and checks that every frame is there at its own time.

### The live preview

`tenvideo preview film.ts` serves a page at `http://127.0.0.1:3000/` (`--port`, `--host` to change it) with the frame at the playhead, a timeline to scrub, play and pause, the layer tree, the module's compositions to switch between and, for a function export, a field for each of its options. Playing, it shows the frame the clock has reached, so a composition that draws slower than its frame rate plays at its own speed with frames left out; the rate it really reaches is shown beside it. Sound is not played. Space plays and pauses, the arrow keys step a frame (a second with shift).

When the file, or any file of yours it imports, is saved, the preview loads it again. It does that in a new process each time: an ES module cannot be unloaded, or imported afresh in the process that imported it, so the composition is drawn by a child process that is replaced on every change. A change that breaks the module is shown on the page, and the next change that mends it is picked up.

## Scripts you can reuse

A script is a module, so anything it exports can be imported by another. Write every part as a function that takes its values as options, export it, and make the film one too:

```ts
// card.ts
export interface CardOptions { title?: string; colors?: string[]; seconds?: number }

export function card({ title = 'Hello', colors = ['#0f172a', '#312e81'], seconds = 3 }: CardOptions = {}) {
  return composition({
    size: [1920, 1080],
    duration: seconds,
    layers: [solid(linearGradient(colors)), text(title, { size: 150 })]
  });
}

export default card;      // `tenvideo render card.ts` calls it
```

Now the same film can be made with other values, from three places:

```ts
import { card } from './card.ts';

sequence([layer(card({ title: 'Part one' })), crossfade(), layer(card({ title: 'Part two', colors: ['#022c22', '#065f46'] }))])
```

```sh
tenvideo render card.ts --set title="Launch day" --set seconds=5 --set 'colors=["#7c2d12","#431407"]'
```

```ts
layer(someLayerAnotherModuleMade, { duration: 5, effects: [sepia()] })     // a finished layer, with values changed
```

`--set` reads a value as JSON where it is JSON (a number, `true`, a list) and as text otherwise; `--set music.style=house` sets a value inside an object. The same goes for your own effects, transitions and sources: `export const warm = (amount = 1): Effect => …` and it is one import away in every other script. [`examples/remix.ts`](../examples/remix.ts) is a film made entirely of parts imported from the other examples.

From code:

```ts
import { render, renderStill, mp4, prores, gif, webm, pngSequence } from '@tensorworks-net/tenvideo';

const result = await render(film, { out: 'out', formats: [mp4({ codec: 'hevc' }), prores({ alpha: true })] });
if (result.problems.length) console.warn(result.problems);

await renderStill(film, 2.5, { out: 'frame.png', scale: 2 });
await renderStill(film, 'end', { out: 'poster.jpg', quality: 90 });     // JPEG or WebP by the extension
```

| Format | |
|---|---|
| `mp4()` | H.264, or HEVC with `codec: 'hevc'`. Encoded on a GPU when one works (NVENC; Quick Sync and VAAPI on Linux; VideoToolbox on a Mac), otherwise by x264/x265 |
| `av1()` | AV1 in an MP4, by SVT-AV1 or libaom: about a third smaller than H.264, slow to encode |
| `prores()` | ProRes 4444, with `alpha: true` to keep transparency; for editing |
| `webm()` | VP9, with `alpha: true` to keep transparency; for the web |
| `gif()` | with its own palette; `fps` and `width` keep it small; `loop: false` plays once, `loop: 3` three times |
| `pngSequence()` | a folder of lossless frames, with transparency (`{ depth: 16 }`: 16 bits a channel, from a render with motion blur, supersampling or linear light) |
| `jpegSequence()`, `webpSequence()` | folders of smaller frames (`quality`); WebP keeps transparency |
| `wav()`, `mp3()`, `aac()`, `flac()` | the sound alone, mixed; no frames are drawn when these are all that is asked for |

`mp4()` aims at a visually lossless master by default (`quality: 'high'`). Flat graphics and screen recordings stay small at it; pictures full of moving noise, such as film grain over the whole frame, become very large. Pass `crf` (x264's scale: 14 is the default, 20 is a good delivery file, 23 is FFmpeg's own default) or `quality: 'draft'` for smaller files, or `bitrate: '8M'` for a file of a known size. `preset` is x264's speed (`slow` by default). `chroma: '4:4:4'` keeps every pixel's color, which thin colored lines and text in screen recordings need; browsers play it, some hardware players do not. `encoder` picks where it is encoded: `'auto'` tries each hardware encoder the machine may have by encoding a few frames with it once, and uses x264 when none works or the frame is under 256 px a side (some hardware refuses small frames); `'gpu'` insists on one; `'nvenc'`, `'qsv'`, `'vaapi'` or `'videotoolbox'` names it (`TENVIDEO_VAAPI_DEVICE` names the VAAPI device, `/dev/dri/renderD128` by default).

Several formats and a file name put each beside it under its own extension: `out: 'out/film.mp4'` with `[mp4(), wav()]` writes `out/film.mp4` and `out/film.wav`, the video with its sound and the sound alone. `muted: true` leaves the sound out. Formats without transparency are given the frame over black, a GIF included.

A file is written under another name and renamed when it is finished, so a render that fails or is stopped leaves the file from before as it was; a folder of frames is replaced whole, without frames left over from a longer render.

After encoding, each file is read back and checked against what was asked for (size, frame rate, frame count, sound, transparency; the number of frames in a folder; the length of a sound file). What does not match is in `result.problems` and printed by the CLI.

`createRenderer(source, options)` gives the frames themselves, for anything else: `renderer.frame(n)` returns the surface for frame *n*.
