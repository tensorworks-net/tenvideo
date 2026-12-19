// Mathematics: formulas typeset from TeX and written on, a derivation whose lines turn into one another, a graph
// with a tangent that slides along it, rectangles closing in on an integral, a plane bent by a matrix, and a
// complex function bending a grid.
//
//   npx tenvideo render examples/math.ts
//   npx tenvideo render examples/math.ts --comp derivation
//   npx tenvideo still examples/math.ts --at 14
//
// Each scene is a composition of its own, exported by name:
//
//   import { derivation, shear } from './math.ts';
//   sequence([layer(derivation(), { duration: 9 }), crossfade(), layer(shear(), { duration: 7 })])
import { composition, crossfade, fade, keyframes, layer, linearGradient, rect, resolve, sequence, solid, text, tween, type Composition, type Vec2 } from '@tensorworks-net/tenvideo';
import { counter, derive, inPi, matrixMap, plane, tex, warp } from '@tensorworks-net/tenvideo-math';

const SIZE: Vec2 = [1920, 1080];
const INK = '#e2e8f0', DIM = '#94a3b8', BLUE = '#38bdf8', YELLOW = '#facc15', PINK = '#f472b6', GREEN = '#a3e635', ORANGE = '#fb923c';
const font = 'Inter, sans-serif';
const backdrop = () => solid(linearGradient(['#0b1020', '#111a33'], { angle: 160 }));
const caption = (words: string, start = 0.3) =>
  layer(text(words, { size: 34, font, fill: DIM, background: { fill: 'rgba(11, 16, 32, 0.8)' } }), { position: [960, 1000], start, enter: fade({ duration: 0.6 }) });

// 1. A formula is written on: each glyph's outline is drawn, then filled.
export const identity = (): Composition => composition({
  size: SIZE, duration: 5,
  layers: [
    backdrop(),
    layer(tex(String.raw`e^{i\pi} + 1 = 0`, { size: 230, colors: { e: YELLOW, '\\pi': BLUE, i: PINK }, write: tween(0, 1, { start: 0.3, duration: 2.2, ease: 'linear' }) }), { position: [960, 440] }),
    layer(tex(String.raw`\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi} \qquad \sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}`, {
      size: 64, fill: DIM, write: tween(0, 1, { start: 2.2, duration: 2, ease: 'linear' })
    }), { position: [960, 740] }),
    caption('TeX, typeset in the render: no LaTeX to install, vectors at any size')
  ]
});

// 2. A derivation: what two lines share moves to its new place; the rest fades out and in. The = stays put.
export function derivation(): Composition {
  const steps = derive([
    String.raw`x^2 + 6x + 5 = 0`,
    String.raw`x^2 + 6x = -5`,
    String.raw`x^2 + 6x + 9 = -5 + 9`,
    String.raw`(x + 3)^2 = 4`,
    String.raw`x + 3 = \pm 2`,
    String.raw`x = -3 \pm 2`
  ], { size: 130, align: '=', colors: { x: BLUE, '9': YELLOW }, write: 1.2, hold: 0.7, duration: 0.9, arc: 50 });
  return composition({
    size: SIZE, duration: steps.times[steps.times.length - 1] + 1.4,
    layers: [backdrop(), layer(steps, { position: [960, 500], anchor: steps.anchor }), caption('derive([…]): each line turns into the next')]
  });
}

// 3. A graph is drawn on, and a tangent slides along it with its slope beside it.
export function tangent(): Composition {
  const p = plane({ size: [1500, 760], x: [-7, 7], y: [-1.8, 1.8] });
  const x = keyframes([[2.2, -5.5], [7.5, 5.5]], { ease: 'easeInOutSine' });
  const at = (time: number): Vec2 => [resolve(x, time), Math.sin(resolve(x, time))];
  const shown = { start: 2, enter: fade({ duration: 0.4 }) };
  return composition({
    size: SIZE, duration: 8.5,
    layers: [
      backdrop(),
      layer(p.figure([
        p.grid({ stroke: 'rgba(56, 189, 248, 0.16)', step: [Math.PI / 2, 0.5], draw: tween(0, 1, { duration: 0.8 }) }),
        p.axes({ ticks: [Math.PI / 2, 1], labels: (value, axis) => (axis === 'x' ? inPi(value) : String(value)), names: ['x', 'y'], draw: tween(0, 1, { duration: 1 }) }),
        p.plot(Math.sin, { stroke: YELLOW, draw: tween(0, 1, { start: 0.7, duration: 1.4 }) }),
        layer(p.tangent(Math.sin, time => at(time)[0], { stroke: PINK, length: 3.4 }), shown),
        layer(p.point(at, { fill: PINK }), shown),
        p.label(String.raw`y = \sin x`, [-5.2, 1.45], { fill: YELLOW, size: 52, write: tween(0, 1, { start: 1.2, duration: 1 }) })
      ]), { position: [960, 480] }),
      layer(tex(String.raw`\text{slope} = \cos x =`, { size: 56, fill: INK }), { position: [900, 950], anchor: [1, 0.5], ...shown }),
      layer(counter(time => Math.cos(at(time)[0]), { decimals: 2, size: 56, fill: PINK, widest: -0.88 }), { position: [925, 950], anchor: [0, 0.5], ...shown })
    ]
  });
}

// 4. Rectangles under a curve, more and more of them, and their sum beside the integral it is closing in on.
export function integral(): Composition {
  const f = (x: number) => 0.25 * x * x + 0.4, p = plane({ size: [1100, 760], x: [-0.6, 4.6], y: [-0.5, 5.2] });
  const count = (time: number) => Math.round(2 ** Math.min(7, 2 + Math.max(0, time - 1.5) * 1.1));
  const sum = (time: number) => { const n = count(time), width = 3.5 / n; let total = 0; for (let k = 0; k < n; k++) total += f(0.5 + width * k) * width; return total; };
  return composition({
    size: SIZE, duration: 8.5,
    layers: [
      backdrop(),
      layer(p.figure([
        p.axes({ ticks: 1, names: ['x', 'y'] }),
        layer(p.riemann(f, { from: 0.5, to: 4, count, fill: 'rgba(56, 189, 248, 0.5)' }), { start: 1, enter: fade({ duration: 0.5 }) }),
        layer(p.area(f, { from: 0.5, to: 4, fill: 'rgba(250, 204, 21, 0.4)' }), { start: 6.8, enter: fade({ duration: 0.7 }) }),
        p.plot(f, { stroke: YELLOW, domain: [0, 4.4], draw: tween(0, 1, { start: 0.2, duration: 1 }) })
      ]), { position: [640, 500] }),
      layer(tex(String.raw`\sum_{k=1}^{n} f(x_k)\,\Delta x`, { size: 62, colors: { n: BLUE } }), { position: [1540, 300], start: 1, enter: fade({ duration: 0.5 }) }),
      layer(tex('n =', { size: 62, fill: BLUE }), { position: [1500, 450], anchor: [1, 0.5], start: 1, enter: fade({ duration: 0.5 }) }),
      layer(counter(count, { size: 62, fill: BLUE, widest: 128 }), { position: [1520, 450], anchor: [0, 0.5], start: 1, enter: fade({ duration: 0.5 }) }),
      layer(counter(sum, { decimals: 4, size: 84, fill: INK, widest: 6.5555 }), { position: [1540, 590], start: 1, enter: fade({ duration: 0.5 }) }),
      layer(tex(String.raw`\int_{1/2}^{4} f(x)\,dx = 6.7083\ldots`, { size: 62, fill: YELLOW, write: tween(0, 1, { duration: 1.2, ease: 'linear' }) }), { position: [1540, 760], start: 6.6 }),
      caption('riemann(f, { count }): the count is a function of time')
    ]
  });
}

// 5. A matrix bends the plane: a second, mapped copy of the grid over the first, and the basis vectors with it.
export function shear(): Composition {
  const matrix = [[1, 1.5], [-0.5, 1]] as const, amount = tween(0, 1, { start: 1.6, duration: 2.6, ease: 'easeInOutCubic' });
  const still = plane({ size: SIZE, x: [-8, 8] }), bent = still.with({ map: matrixMap(matrix, amount) });
  return composition({
    size: SIZE, duration: 7,
    layers: [
      backdrop(),
      still.grid({ stroke: 'rgba(148, 163, 184, 0.22)' }),
      bent.grid({ stroke: 'rgba(56, 189, 248, 0.75)', minor: 2, draw: tween(0, 1, { duration: 1.2 }) }),
      bent.vector([1, 0], { stroke: GREEN, draw: tween(0, 1, { start: 0.6, duration: 0.6 }) }),
      bent.vector([0, 1], { stroke: ORANGE, draw: tween(0, 1, { start: 0.8, duration: 0.6 }) }),
      bent.label(String.raw`\hat{\imath}`, [1, 0], { fill: GREEN, size: 60, offset: [34, 44], props: { start: 1, enter: fade({ duration: 0.4 }) } }),
      bent.label(String.raw`\hat{\jmath}`, [0, 1], { fill: ORANGE, size: 60, offset: [-44, -30], props: { start: 1.2, enter: fade({ duration: 0.4 }) } }),
      layer(rect({ size: [470, 250], radius: 24, fill: 'rgba(11, 16, 32, 0.82)' }), { position: [310, 190] }),
      layer(tex(String.raw`\begin{bmatrix} \part{i}{1} & \part{j}{1.5} \\ \part{i}{-0.5} & \part{j}{1} \end{bmatrix}`, {
        size: 78, colors: { i: GREEN, j: ORANGE }, write: tween(0, 1, { start: 0.4, duration: 1.2, ease: 'linear' })
      }), { position: [310, 190] }),
      caption('plane.with({ map: matrixMap(matrix, amount) })')
    ]
  });
}

// 6. A function of a complex number bends the grid: each point slides from z to z².
export function squared(): Composition {
  const amount = keyframes([[1.2, 0], [4.4, 1, 'easeInOutCubic'], [5.6, 1], [7.6, 0, 'easeInOutCubic']]);
  const still = plane({ size: SIZE, x: [-4.2, 4.2] });
  const bent = still.with({ map: warp(([x, y]) => [x * x - y * y, 2 * x * y], amount) });
  return composition({
    size: SIZE, duration: 8.2,
    layers: [
      backdrop(),
      still.axes({ stroke: 'rgba(148, 163, 184, 0.5)', ticks: 1, labels: false, arrows: false }),
      bent.grid({ step: 0.5, extent: 1.6, stroke: 'rgba(56, 189, 248, 0.8)', draw: tween(0, 1, { duration: 1 }) }),
      bent.parametric(t => [1.5 * Math.cos(t), 1.5 * Math.sin(t)], { t: [0, Math.PI], stroke: YELLOW, width: 6 }),
      bent.point([1, 1], { fill: PINK, radius: 12 }),
      layer(rect({ size: [420, 150], radius: 24, fill: 'rgba(11, 16, 32, 0.82)' }), { position: [270, 130] }),
      layer(tex(String.raw`z \mapsto z^2`, { size: 96, colors: { z: BLUE } }), { position: [270, 130] }),
      caption('warp(fn, amount): any function of a point')
    ]
  });
}

export default composition({
  size: SIZE, fps: 60,
  layers: [sequence([
    layer(identity(), { duration: 5 }), crossfade({ duration: 0.5 }),
    layer(derivation()), crossfade({ duration: 0.5 }),
    layer(tangent(), { duration: 8.5 }), crossfade({ duration: 0.5 }),
    layer(integral(), { duration: 8.5 }), crossfade({ duration: 0.5 }),
    layer(shear(), { duration: 7 }), crossfade({ duration: 0.5 }),
    layer(squared(), { duration: 8.2 })
  ])]
});
