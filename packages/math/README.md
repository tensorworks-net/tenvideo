# @tensorworks-net/tenvideo-math

Mathematics for [Tenvideo](https://www.npmjs.com/package/tenvideo) videos: formulas typeset from TeX and drawn as vectors, written on and turned into one another, and coordinate planes with graphs, areas, vectors and fields that a matrix or a function can bend.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-math
```

There is no LaTeX to install: [MathJax](https://www.mathjax.org) typesets the TeX inside the render, and the glyphs are drawn from their outlines, so a formula is sharp at any size.

```ts
import { composition, layer, solid, tween } from '@tensorworks-net/tenvideo';
import { derive, plane, tex } from '@tensorworks-net/tenvideo-math';

const p = plane({ size: [1400, 700], x: [-7, 7], y: [-2, 2] });
const steps = derive([String.raw`(a + b)^2`, String.raw`(a + b)(a + b)`, String.raw`a^2 + 2ab + b^2`], { size: 90, write: 1 });

export default composition({
  size: [1920, 1080],
  duration: 8,
  layers: [
    solid('#0b1020'),
    layer(tex(String.raw`e^{i\pi} + 1 = 0`, { size: 120, colors: { '\\pi': '#38bdf8' }, write: tween(0, 1, { duration: 2 }) }), { position: [960, 130] }),
    layer(p.figure([
      p.grid({ stroke: 'rgba(56, 189, 248, 0.2)' }),
      p.axes(),
      p.plot(Math.sin, { draw: tween(0, 1, { start: 1, duration: 2 }) }),
      p.point(time => [time - 4, Math.sin(time - 4)], { fill: '#f472b6' })
    ]), { position: [960, 560] }),
    layer(steps, { position: [960, 990] })
  ]
});
```

`String.raw` saves doubling every backslash. [`examples/math.ts`](../../examples/math.ts) is a film of six scenes made with this package.

## Formulas

`tex(source, options)` is a source, the size of the formula, placed like any other.

| Option | |
|---|---|
| `size` | the height of an em, in units. Default 72 |
| `fill` | Default white |
| `display` | TeX's display style (large operators, limits above and below). Default true; `false` for a formula in a line |
| `colors` | colors for parts of it, by key: `{ x: '#38bdf8', '\\frac{1}{2}': '#facc15', lhs: '#f472b6' }` |
| `write` | how far it is written on, 0 to 1: each glyph's outline is drawn and then filled, one after another (`lag` says how far into one the next begins) |
| `each` | every glyph its own way: `(glyph, time, count) => ({ opacity, offset, scale, rotation, fill, written })` |
| `macros` | TeX macros of your own: `{ R: '\\mathbb{R}', norm: ['\\lVert #1 \\rVert', 1] }` |

A **key** names part of a formula, here and everywhere else in the package. It is, in this order: the name of a `\part{name}{…}` in the TeX; the TeX of something in the formula, as it was written (`x^2`, `\frac{1}{2}`, `=`); or a character. `\part` is for when the same TeX appears twice and one of them is meant: `\part{first}{x} + x`.

`formula.box(key)` is where a part is in the source's box, and `formula.anchorOf(key)` is that as a layer's anchor: `layer(formula, { position: [960, 540], anchor: formula.anchorOf('=') })` puts its = there. `\color{red}{…}` in the TeX works too. The TeX that is understood is MathJax's: the base, AMS, `mathtools`, `cancel`, `braket`, `boldsymbol`, `color` and `\text` with its macros. A character the math font has no outline for (CJK in `\text{}`) is drawn as text in a serif font.

`counter(value, { decimals, prefix, suffix, widest })` is a number that changes, typeset the same way and standing on one baseline whatever its digits; `widest` is the widest value it will show, for its box.

## Turning one formula into another

```ts
transformTex('a^2 + b^2 = c^2', String.raw`c = \sqrt{a^2 + b^2}`, { start: 1, duration: 1.2 })
transformTex(from, to, { progress: tween(0, 1), align: '=', arc: 60, match: { 'x \\cdot x': 'x^2' } })
```

What the two formulas share moves to its new place (and size, and color); what only the first has fades away; what only the second has fades in. "Shares" is worked out from the formulas: parts with the same `\part` name, then glyphs with the same outline, first the ones in the same order and then any that are left. `match` says what turns into what where that is not what is meant, a key of the first formula to a key of the second; the two are moved and reshaped into each other. `align` is a key that stays where it is (the middles of the formulas do, otherwise), and `transform.anchor` is that point as a layer's anchor. `arc` sends what moves round an arc instead of straight across. Formulas may be strings (made with the `size`, `fill`, `colors` and `macros` given) or `tex()` sources with looks of their own.

`derive([...], options)` is a chain of them in one source: a derivation.

```ts
const steps = derive([
  'x^2 + 6x + 5 = 0',
  'x^2 + 6x = -5',
  { tex: '(x + 3)^2 = 4', match: { 'x^2 + 6x': '(x + 3)^2' } },       // match: from the line before
  String.raw`x = -3 \pm 2`
], { size: 110, align: '=', write: 1, hold: 1.5, duration: 1 });
layer(steps, { position: [960, 540], anchor: steps.anchor })
```

The first line is written on over `write` seconds (0: it is there), each line stays `hold` seconds and each change takes `duration`; or `at` gives the time each change begins. `steps.times` is when each line is reached, and they are the source's markers (`step1`, `step2`…) for timing other layers by.

## Planes

`plane({ size, x, y })` is a coordinate system in a box: `x` and `y` are the numbers at its edges (leave `y` out and a unit is as tall as it is wide). What it makes are sources the size of the plane, so they stack; `p.figure([...])` is a group of that size to put them in.

| | |
|---|---|
| `p.grid({ step, minor, stroke })` | grid lines |
| `p.axes({ ticks, labels, names, arrows })` | the axes, with ticks and numbers; `labels` may be a function giving the TeX for each (`inPi` writes multiples of π) |
| `p.plot(fn, { domain, stroke, width })` | the graph of a function of x (and of time); it breaks where the function has no value or jumps |
| `p.parametric(fn, { t })` | a curve from a function of t |
| `p.area(fn, { from, to, base })` | the area between a graph and a height, or another graph |
| `p.riemann(fn, { from, to, count, sample })` | rectangles under a graph |
| `p.tangent(fn, x, { length })` | the tangent to a graph at x |
| `p.point(at)`, `p.segment(from, to)`, `p.vector(to, { from })`, `p.polygon(points)` | points, lines, arrows and shapes at the plane's coordinates |
| `p.field(fn, { step, colors })` | a vector field: an arrow at each grid point, colored by strength |
| `p.label(tex, at, { offset })`, `p.place(layer, at)` | a formula, or any layer, at a point of the plane (inside its figure) |
| `p.toUnits(point)`, `p.fromUnits(units)` | between the plane's numbers and units in its box |

Every number may be a function of time: a point's place, the ends of an area, the count of rectangles, the plane's own ranges (a zoom), and the functions being graphed, which are given the time as a second argument. Nothing has to be told to redraw. Lines take `draw`, 0 to 1, to be drawn on.

A plane may have a **map**, a function every point goes through before it is drawn:

```ts
const still = plane({ size: [1920, 1080], x: [-8, 8] });
const bent = still.with({ map: matrixMap([[1, 1], [0, 1]], tween(0, 1, { start: 1, duration: 2 })) });
// layers: still.grid({ stroke: faint }), bent.grid(), bent.vector([1, 0]), bent.vector([0, 1])
```

`matrixMap(matrix, amount)` is a linear transformation, `amount` of the way there; `warp(fn, amount)` is any function of a point (`([x, y]) => [x * x - y * y, 2 * x * y]` is z² on the complex plane); `chainMaps` puts one after another. Grid lines, graphs and shapes bend with the map; arrows stay straight between their mapped ends.

## Coming from Manim

| Manim | Here |
|---|---|
| `MathTex`, `Tex` | `tex()`; no LaTeX installation |
| `Write` | `tex(…, { write })` |
| `set_color_by_tex`, `tex_to_color_map` | `colors`, by key |
| `TransformMatchingTex`, `TransformMatchingShapes` | `transformTex()`, and `derive()` for a chain |
| `Axes`, `NumberPlane`, `plot`, `get_area`, `get_riemann_rectangles` | `plane()` and its `axes`, `grid`, `plot`, `area`, `riemann` |
| `ValueTracker`, `always_redraw`, updaters | not needed: any value is a function of time |
| `ApplyMatrix`, `apply_complex_function` | a plane's `map`: `matrixMap`, `warp` |
| `DecimalNumber` | `counter()` |
| `Create`, `FadeIn`, `Transform` between shapes | the core's `trim`, motions and `tweenPath` |

What is not here: 3D axes and surfaces (the 3D module draws scenes, but has no plotting), graphs of nodes and edges, tables, and a moving camera other than a plane's own ranges.
