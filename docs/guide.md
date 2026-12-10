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

`layer(source, props)` places a source. Anything that takes layers also takes bare sources, which get the defaults: the source's own size, centred, for its whole length.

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

`motionBlur(source)` draws its source at `samples` moments (default 8) across the shutter and averages them: real motion blur of anything that moves, since a frame is a function of time. The shutter is an angle of a frame: 180° (the default) is open for half of it, 360° for all of it; `phase` says when it opens (by default the moments are centred on the frame). It costs `samples` times the drawing, plus about 25 ms a sample at 1080p for reading and averaging the pictures (eight samples: a fifth of a second a frame); fast movement needs more samples to look smooth rather than stepped. The layer prop `motionBlur` is the cheap kind: the layer is drawn once and that picture placed where the layer is at each moment, so a layer flying in, spinning or growing is blurred, but not what moves inside it.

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

Numbers, tuples of numbers and colours all interpolate. In `keyframes` an easing belongs to the move that *arrives* at its keyframe. Easings are named (`'easeInOutCubic'`, `'easeOutBack'`…) or functions (`cubicBezier(0.2, 0, 0, 1)`, `steps(8)`, `spring()`).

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

`tweenPath(from, to, options)` turns one path into another over time, as path data for `path()` or `clipPath()`; `mixPaths(a, b, t)` is one moment of it. Both are resampled evenly along their length and matched up from the top, clockwise, so any two closed shapes turn into each other without crossing over.

## Sources

| | |
|---|---|
| `solid(fill)` | a colour or a gradient, filling its box |
| `rect`, `ellipse`, `polygon`, `line`, `path` | shapes with fill and stroke; `trim` draws a stroke on |
| `star`, `regularPolygon`, `triangle`, `pie`, `arc`, `heart`, `arrow`, `callout`, `rays` | [more shapes](#more-shapes), the same way |
| `cursor(options)` | a [mouse pointer](#cursor) moving and clicking, for laying over screen recordings |
| `parted({ parts })` | a picture made of named parts, for [morphing](#morphing) |
| `text(content, style)` | text with wrapping, alignment, letter spacing, per-character or per-word animation |
| `image(file)` | PNG, JPEG, WebP, AVIF, GIF, SVG |
| `video(file)` | anything FFmpeg decodes, with its sound: transparency kept (VP8/VP9 WebM with alpha, ProRes 4444, PNG and QuickTime Animation, GIF, APNG); GIFs and variable frame rates at their own timing; `loop: true` to go round |
| `frames(folder)` | an image sequence |
| `audio(file)` | sound, with nothing to see |
| `paint(draw)` | your own Canvas 2D drawing code, per frame |
| `group`, `composition`, `sequence` | arrangements of other layers, which are sources too |

Fills are CSS colours or gradients: `linearGradient(['#f00', '#00f'], { angle: 90 })`, `radialGradient`, `conicGradient`. Gradients span the box of whatever they fill.

Text can be revealed and animated piece by piece:

```ts
text('Type it out', { size: 80, reveal: tween(0, 1, { duration: 1.2, ease: 'linear' }) })

text('one word at a time', {
  split: 'word',
  each: (unit, time) => ({ opacity: Math.min(1, Math.max(0, (time - unit.index * 0.15) / 0.3)) })
})
```

Fonts installed on the machine are found by name. `registerFont('fonts/Inter.ttf')` adds one from a file.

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

`ink`, `paper` and `shadow` set its colours; `press` and `ring` (or `false`) its click. The drawings are the ones `@tensorworks-net/tenvideo-browser` draws into its recordings (`cursorShapes`, `cursorSvg`, `drawCursor`).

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

- Colour: `exposure` (stops), `vibrance`, `whiteBalance({ temperature, tint })`, `curves({ master, red, green, blue })` (points through a smooth curve that never overshoots), `gradientMap(colours)` and `duotone(dark, light)` (brightness mapped through colours), `lut(file)` (a 1D or 3D `.cube` LUT, with `amount`), `posterize`, `threshold`, `shadowsHighlights`.
- Space: `cornerPin({ topLeft, topRight, bottomRight, bottomLeft })` (the layer's corners moved to four points, in true perspective), `tilt({ rotateX, rotateY, distance })` (the layer turned in space, as CSS's rotateX and rotateY), `mirror({ keep })`, `reflection()` (a floor reflection that fades), `tile({ columns, rows, mirror })`.
- Blurs: `directionalBlur({ angle, length })`, `zoomBlur({ amount, center })`, `sharpen` (an unsharp mask).
- Shape: `stroke({ width, color, position })` (an even line round the layer's alpha: outside, inside or centred), `longShadow({ angle, length })`, `scanlines`.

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
layer(photo, { effects: [masked([grayscale(), contrast(1.3)], matte(gradient, { mode: 'luma' }))] })  // colour draining away across it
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

`overlay(item, { duration, offset })` goes between two clips like a transition, and is drawn over the cut without making the clips overlap: a flash, a light leak, a whoosh. It is centred on the cut (on the middle of the transition, if there is one there too); `offset` moves it later or earlier. It is a layer like any other, with its blend mode, opacity and sound:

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

Each dot travels to a bar's place, changing shape and colour on the way; the background goes from one colour to the other; the words fade across. Both clips keep moving while it happens, so a shape lands exactly where the second clip has it.

What can be taken apart like this:

| Clip | Its parts |
|---|---|
| a shape (`rect`, `ellipse`, `polygon`, `line`, `path`) | itself, under its name |
| a `group` or `composition` | its layers, by name, where the layer's source is a shape, a group or a parted picture. The group's `background` is mixed when it is a plain colour |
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

**Limits.** Outlines have straight edges (curves become many short ones), one colour for a fill and one for a stroke (a gradient gives the average of its colours, so it changes at the join), and no dashes. Masks and effects on the clips' own layers shape what fades across, but not the shapes that are morphing: put those on the sequence's layer. A part morphs as it is at each instant, so a layer still making its `enter` motion will be morphed into mid-entrance. For shapes to match up without twisting, draw closed ones from the top, clockwise (the built-in shapes and `outline.*` do), or use `align`.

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

The world's countries, cities and a satellite photograph come with it; `streets: true` adds OpenStreetMap's detail when the camera comes close. `pitch` leans the camera back for flyovers (`map({ center: 'Zurich', zoom: 8, pitch: 60, bearing: t => t * 6 })`), over photographed land, any drawn style with `relief: true`, or streets. There are 24 projections and 16 styles, countries coloured by numbers, and `mapPath('Italy', { size })`, which gives a country's outline to the core's shapes, masks and morphs. A map layer takes masks, effects and blend modes like any other, and `aMap.project(place, time)` says where a place is, for putting other layers on it. [The module's README](../packages/map) has all of it, and [`examples/maps.ts`](../examples/maps.ts) and [`examples/flyover.ts`](../examples/flyover.ts) are films of it.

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

Shapes are lines, rectangles, ellipses, circles, polygons, arcs, SVG paths and arrows, with doubled, wandering outlines and fills of hatching, cross-hatching, zigzags, dots or a swept colour; `roughness`, `bowing`, `strokeWidth` and the colours can be animated. Drawn on (by `duration` or an animated `progress` from 0 to 1), the pen goes along each stroke in turn, the outline before the fill. Annotations are `underline`, `box`, `circle`, `highlight` (multiplied, so it can lie over its target), `strike-through`, `crossed-off` and `bracket`. On a text layer, underlines, strike-throughs and highlights follow each line of the text, as long as that line (from the text source's `lines()`); `lines` overrides that, or marks line by line anything else of several lines. The strokes are seeded from each shape's own numbers, so they are the same at any render scale and in a still as in a render. The [module's README](../packages/sketch/README.md) has every option, and [`examples/sketch.ts`](../examples/sketch.ts) is a page of notes marked up in turn and a diagram drawing itself.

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

For recorded instruments, [`@tensorworks-net/tenvideo-midi`](../packages/midi) plays a score from a SoundFont, in the same notation. An orchestra's sections, brass, choir and percussion come with it:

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

The looks are `subtitles` (the default: two lines at the bottom, on a box), `karaoke` (a few words at a time, the spoken one coloured or on a box that slides from word to word), `pop` (words pop in as they are said) and `word` (one word at a time, big). Words are put on pages by length, pauses and sentences (`paginate`), and `each` animates them your own way from their timing. The first transcription builds whisper.cpp (git, CMake and a C++ compiler are needed) and downloads the model; transcripts are kept in the cache folder, so a render never transcribes the same sound twice. `writeCaptionFiles(video, lines)` writes `.srt` and `.vtt` files beside a render, and `embedCaptions` adds them to it as a track players can turn on. [`examples/captions.ts`](../examples/captions.ts) is a short clip with a voice.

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
tenvideo render film.ts -f mp4 --chroma 4:4:4     # full colour resolution: coloured text in screen recordings stays sharp
tenvideo render film.ts -j 1                      # draw on one thread
tenvideo still film.ts --at 2.5 -o frame.jpg      # .png, .jpg or .webp; --at end is the last frame
tenvideo preview film.ts                          # a live preview in the browser
tenvideo list film.ts                             # its compositions, with their size and length
tenvideo info film.ts                             # the layer tree, with times
```

A file's default export is rendered; `--comp name` picks another export. An export may be a function (async if it likes) that returns the composition; `--set name=value` gives it values, and `--props file.json` gives many at once, with `--set` laid over them (see below).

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
- **Shaders and 3D scenes start a Chromium on each thread** (some 100 to 300 MB and a second or two each), and a video layer has a decoder on each thread. The default number of threads allows for the memory a Chromium takes; for a composition that is mostly one shader, fewer threads may do as well.
- **A shader with a buffer that reads itself** replays from the start of its layer whenever a thread starts a run in the middle; threads draw runs of up to a second, so such a shader pays that replay once per run.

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
| `pngSequence()` | a folder of lossless frames, with transparency |
| `jpegSequence()`, `webpSequence()` | folders of smaller frames (`quality`); WebP keeps transparency |
| `wav()`, `mp3()`, `aac()`, `flac()` | the sound alone, mixed; no frames are drawn when these are all that is asked for |

`mp4()` aims at a visually lossless master by default (`quality: 'high'`). Flat graphics and screen recordings stay small at it; pictures full of moving noise, such as film grain over the whole frame, become very large. Pass `crf` (x264's scale: 14 is the default, 20 is a good delivery file, 23 is FFmpeg's own default) or `quality: 'draft'` for smaller files, or `bitrate: '8M'` for a file of a known size. `preset` is x264's speed (`slow` by default). `chroma: '4:4:4'` keeps every pixel's colour, which thin coloured lines and text in screen recordings need; browsers play it, some hardware players do not. `encoder` picks where it is encoded: `'auto'` tries each hardware encoder the machine may have by encoding a few frames with it once, and uses x264 when none works or the frame is under 256 px a side (some hardware refuses small frames); `'gpu'` insists on one; `'nvenc'`, `'qsv'`, `'vaapi'` or `'videotoolbox'` names it (`TENVIDEO_VAAPI_DEVICE` names the VAAPI device, `/dev/dri/renderD128` by default).

Several formats and a file name put each beside it under its own extension: `out: 'out/film.mp4'` with `[mp4(), wav()]` writes `out/film.mp4` and `out/film.wav`, the video with its sound and the sound alone. `muted: true` leaves the sound out. Formats without transparency are given the frame over black, a GIF included.

A file is written under another name and renamed when it is finished, so a render that fails or is stopped leaves the file from before as it was; a folder of frames is replaced whole, without frames left over from a longer render.

After encoding, each file is read back and checked against what was asked for (size, frame rate, frame count, sound, transparency; the number of frames in a folder; the length of a sound file). What does not match is in `result.problems` and printed by the CLI.

`createRenderer(source, options)` gives the frames themselves, for anything else: `renderer.frame(n)` returns the surface for frame *n*.
