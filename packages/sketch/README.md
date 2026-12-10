# @tensorworks-net/tenvideo-sketch

Hand-drawn shapes and annotations for [Tenvideo](https://www.npmjs.com/package/tenvideo) videos, drawn on as if by a pen.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-sketch
```

```ts
import { composition, layer, solid, text } from '@tensorworks-net/tenvideo';
import { annotate, roughArrow, roughRect, sketch } from '@tensorworks-net/tenvideo-sketch';

const title = layer(text('Ship on Friday', { size: 120, fill: '#111' }), { position: [960, 300] });

export default composition({
  size: [1920, 1080],
  duration: 6,
  layers: [
    solid('#f8f5ee'),
    annotate(title, { type: 'highlight', start: 0.5 }),
    title,
    annotate(title, { type: 'underline', color: '#dc2626', start: 1.5 }),
    layer(sketch([
      roughRect({ x: 400, y: 600, width: 360, height: 200, stroke: '#111', fill: '#fbbf24' }),
      roughArrow([780, 700], [1140, 700], { stroke: '#111', bend: 0.2 }),
      roughRect({ x: 1160, y: 600, width: 360, height: 200, stroke: '#111', fill: '#38bdf8', fillStyle: 'cross-hatch' })
    ], { size: [1920, 1080], start: 2.5, duration: 3 }))
  ]
});
```

## Shapes

Each shape is a source. Coordinates are units in the source's box, from its top left; the box reaches from (0, 0) to a little past the shape (strokes wander past their lines), so give `size: [1920, 1080]` and leave the layer where it is to draw in the frame's own coordinates.

| | |
|---|---|
| `roughLine(from, to, style)` | a straight line |
| `roughRect({ x, y, width, height, ...style })` | a rectangle, drawn an edge at a time, clockwise from the top left, so its corners cross |
| `roughEllipse({ x, y, width, height, ...style })` | an ellipse touching the edges of its box, drawn round in one movement that goes on past its start |
| `roughCircle({ center, radius, ...style })` | a circle |
| `roughPolygon({ points, closed, ...style })` | straight edges through points; `closed: false` for a line with corners, drawn in one movement |
| `roughArc({ center, radius, from, to, ...style })` | part of a circle or (with two radii) an ellipse; angles in degrees clockwise from twelve o'clock |
| `roughPath(data, style)` | SVG path data. Each run between sharp corners is one movement of the pen |
| `roughArrow(from, to, { bend, head, heads, headLength, headAngle, ...style })` | an arrow, straight or bent (`bend` is how far its middle bows out to the left, as a fraction of its length); heads `'open'` (a V), `'triangle'` (filled) or `'none'`, at the `'end'`, `'start'` or `'both'` |

Every shape takes these, and the numbers marked animatable can be functions of time:

| Option | |
|---|---|
| `stroke` | the outline's colour, or `false` for none. Default white. Animatable |
| `strokeWidth` | units. Default 4. Animatable |
| `fill` | the fill's colour. Default: no fill. Animatable |
| `fillStyle` | `'hachure'` (strokes at an angle), `'cross-hatch'`, `'zigzag'`, `'dots'` or `'solid'`. Default `'hachure'` |
| `fillWeight` | the width of each hatching stroke, or radius of each dot. Default half of `strokeWidth`. Animatable |
| `hachureAngle` | of the hatching, degrees clockwise from pointing right. Default -41 (rising to the right) |
| `hachureGap` | between hatching strokes or dots, units. Default 4 × `strokeWidth` |
| `roughness` | 0 is a ruler, 1 a steady hand, 2 and more a hurried one. Default 1. Animatable |
| `bowing` | how much long lines bend. Default 1. Animatable |
| `passes` | times the pen goes over the outline. Default 2 |
| `seed` | another number gives other strokes for the same shape. Default 1 |
| `size` | the source's box. Default: the shape's extent and a margin |
| `progress` | 0 to 1: how much is drawn. Animatable |
| `duration`, `start`, `ease`, `fillSpeed` | drawn on over `duration` seconds from `start` (seconds into the source), eased (default `'easeInOutSine'`); the pen goes over a fill `fillSpeed` times faster than over an outline (default 2.5) |

Leave out `progress` and `duration` and the shape is drawn whole. Drawn on, it is drawn as a person would draw it: the pen moves along each stroke in turn, the outline first (every pass of it), then the fill, hatched back and forth. A solid fill is swept in across the shape. Each stroke takes time by its length, and the pen takes a moment to travel to the next one.

`sketch(shapes, options)` makes several shapes one drawing, drawn on in the order given, with one `progress` or `duration` for all of them (the shapes' own timing is not used):

```ts
layer(sketch([roughCircle({ center: [300, 300], radius: 120 }), roughArrow([420, 300], [800, 300])], { size: [1920, 1080], duration: 3 }))
```

## Annotations

`annotate(target, options)` gives a layer that marks a target:

| `type` | |
|---|---|
| `'underline'` | under it, two passes |
| `'box'` | round it |
| `'circle'` | an oval round it (`fit: 'around'`, passing outside its corners) or touching its edges (`fit: 'inside'`) |
| `'highlight'` | a broad marker over it, multiplied over what is beneath by default, so it can lie over its target or beneath it |
| `'strike-through'` | through its middle |
| `'crossed-off'` | an X from corner to corner |
| `'bracket'` | on the `sides` asked for (`['right']` by default; any of `'left'`, `'right'`, `'top'`, `'bottom'`) |

The target is a box in units (`{ x, y, width, height }`), a layer, or a source (placed as `layer()` would place it, or at the `position` and `anchor` given). An annotation of a layer follows its position, anchor, scale and rotation, animated or not; it does not follow the layer's enter and exit motions, and a layer sized with `fit` cannot be annotated (annotate a box instead).

| Option | |
|---|---|
| `color` | Default red (`'#ef4444'`); a highlight's, yellow (`'#fde047'`). Animatable |
| `strokeWidth` | units. Default 5. A highlight is as tall as the line it covers. Animatable |
| `padding` | room between the target and the mark: a number or `[top, right, bottom, left]`. Default 8 for box and circle, 10 for bracket, `[0, 6, 0, 6]` for highlight, 0 for the rest |
| `iterations` | times the pen goes over it. Default 2 |
| `rtl` | drawn right to left |
| `lines` | the target's lines: how many (the box is divided into equal rows), or each line's box in the target's units. Default: a text source's own lines (see below); one line for anything else |
| `start` | when the pen starts, in the time of the group the annotation is in. Default 0. May be a function, such as `timeOf(…)` |
| `duration`, `ease`, `progress` | Default 0.8 s, `'easeInOutSine'`; or `progress` (0 to 1) instead |
| `blend` | Default `'multiply'` for a highlight |
| `roughness`, `bowing`, `seed`, `arm` (a bracket's ends), `name` | |

`annotateInTurn(items, { start, gap })` gives the layers of several annotations, each starting `gap` seconds (default 0.2) after the one before it is drawn:

```ts
...annotateInTurn([
  { target: heading, type: 'underline' },
  { target: price, type: 'circle' },
  { target: oldPrice, type: 'crossed-off', start: 0.5 }       // an item's own start is a pause before it
], { start: 1 })
```

`annotation({ size, type, ... })` is the same mark as a source, for a box of `size`; its `inset` is the room round the box in it.

### Text of several lines

The core's `text()` source says where its lines are (`lines()`: each line's box after wrapping and alignment), and an annotation of it uses them: underlines, strike-throughs and highlights are drawn line by line, each as long as its own line, and boxes, circles, crosses and brackets go round all the lines together. Any other source with a `lines(time)` method that gives boxes in its units is treated the same way. Give `lines` to override them: a number for that many equal rows of the box, or the box of each line.

## At any scale

Everything is in units: stroke widths, how far the hand wanders, the hatching's gap. The randomness is seeded from each shape's own numbers and its `seed`, never from pixels or the clock, so a drawing has the same strokes at `--scale 2` as at 1, and a still is exactly that frame of a render.

## The parts

The pieces are exported for drawings of your own: `roughen(points, options, random)` (a line as a hand draws it), `roughOval(center, radii, options, random)`, `hatchSpans` and `fillMarks` (fills), `lineMark`, `dotMark`, `areaMark`, `pace` and `drawMarks(ctx, marks, progress)` (marks and drawing part of them), `random` and `hashSeed`, and `sketchShape(kind, geometry, bounds, style, build)` for a shape of your own that works with `sketch()`.

## License

MIT
