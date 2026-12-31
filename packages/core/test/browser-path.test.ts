import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Path2D as Rendered } from '../src/index.ts';

// (a browser's class is built on the global one, for which the renderer's stands in here)
(globalThis as { Path2D?: unknown }).Path2D = Rendered;
const { Path2D } = await import('../src/browser/path.ts');
type Drawn = InstanceType<typeof Path2D>;

const bounds = (path: { computeTightBounds(): readonly number[] }) => [...path.computeTightBounds()];
const near = (a: readonly number[], b: readonly number[], about: string) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 0.6, `${about}: ${a.join(' ')} is not ${b.join(' ')}`));

test('a path in a browser knows what is in it, as the one videos are rendered with does', () => {
  const drawings: Record<string, (path: Drawn) => void> = {
    lines: p => { p.moveTo(10, 10); p.lineTo(60, 20); p.lineTo(30, 80); p.closePath(); },
    curves: p => { p.moveTo(0, 50); p.quadraticCurveTo(50, -50, 100, 50); p.bezierCurveTo(120, 150, 20, 150, 0, 50); },
    ellipse: p => p.ellipse(60, 40, 50, 20, 0.6, 0.3, 4),
    backwards: p => p.arc(50, 50, 40, 0, Math.PI / 2, true),
    corner: p => { p.moveTo(10, 90); p.arcTo(10, 10, 90, 10, 30); p.lineTo(90, 10); },
    rounded: p => p.roundRect(5, 5, 90, 50, [40, 10, 60, 0]),
    placed: p => { const star = new Path2D('M0 0L20 0L20 10Z'); p.addPath(star, { a: 0, b: 2, c: -2, d: 0, e: 50, f: 10 }); }
  };
  for (const [name, draw] of Object.entries(drawings)) {
    const ours = new Path2D(), theirs = new Rendered();
    draw(ours); draw(theirs as unknown as Drawn);
    near(bounds(ours), bounds(theirs), name);
    // (and what it writes is that shape again)
    near(bounds(new Rendered(ours.toSVGString())), bounds(theirs), `${name}, written`);
  }
  for (const data of ['M10 10h30v20H5zm50 50l10 10', 'M10,80 C40,10 65,10 95,80 S150,150 180,80', 'M10 80Q52.5 10 95 80T180 80', 'M10 50A30 20 30 1 0 60 20a10 10 0 0110 10', 'M1.5.5L-3-4e1'])
    near(bounds(new Path2D(data)), bounds(new Rendered(data)), data);
});
