// Text placed exactly: fillTextExact() and strokeTextExact() against the canvas's own, and text() on a layer that grows
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, createCanvas, createRenderer, fillTextExact, layer, linearGradient, silentLogger, strokeTextExact, text, tween, type Context2D, type TextStyle } from '../src/index.ts';

const W = 520, H = 120;
type Draw = (ctx: Context2D) => void;
function picture(draw: Draw, ground = '#000'): Uint8ClampedArray {
  const ctx = createCanvas(W, H).getContext('2d');
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, W, H);
  ctx.font = '500 40px sans-serif';
  ctx.fillStyle = ground === '#000' ? '#fff' : '#000';
  draw(ctx);
  return ctx.getImageData(0, 0, W, H).data;
}
// How much there is of the text and where its middle is, by light (the canvas shapes the edges of text for the
// way pixels are mixed, so a count of pixel values would move about as the edges cross pixels)
function inkOf(data: Uint8ClampedArray, ground = '#000') {
  const base = ground === '#000' ? 0 : 1;
  let sum = 0, sx = 0, sy = 0, x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < data.length; i += 4) {
    const light = Math.abs((data[i + 1] / 255) ** 2.2 - base), x = (i / 4) % W;
    if (light < 0.01) continue;
    sum += light; sx += light * x; sy += light * Math.floor(i / 4 / W);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
  }
  return { sum, x: sx / sum, y: sy / sum, x0, x1 };
}

test('fillTextExact puts text where it is asked to be, to the part of a pixel', () => {
  const steps = Array.from({ length: 11 }, (_, i) => i / 10);
  // (across and down apart: how much of a letter's level edges there is changes a very little as it moves down,
  // which moves the middle of a whole line across by more than the line itself is ever out of place)
  const strayOf = (write: (ctx: Context2D, x: number, y: number) => void) => {
    const across = steps.map(step => inkOf(picture(ctx => write(ctx, 20 + step, 70))).x), down = steps.map(step => inkOf(picture(ctx => write(ctx, 20, 70 + step))).y);
    return Math.max(...steps.flatMap((step, i) => [Math.abs(across[i] - across[0] - step), Math.abs(down[i] - down[0] - step)]));
  };
  const exact = strayOf((ctx, x, y) => fillTextExact(ctx, 'Hold the line', x, y));
  assert.ok(exact < 0.15, `moved by tenths of a pixel, it is never far from where it should be (${exact.toFixed(3)})`);
  // (the reason for it: the canvas keeps a baseline on whole pixels. Should this fail, the canvas has learned to
  // place text exactly, and fillTextExact is no longer needed)
  const canvas = strayOf((ctx, x, y) => ctx.fillText('Hold the line', x, y));
  assert.ok(canvas > 0.3, `the canvas's own text is as much as half a pixel off (${canvas.toFixed(3)})`);
});

test('fillTextExact looks as the canvas\'s text does, with its spacing, alignment, transform and opacity', () => {
  for (const ground of ['#000', '#fff']) {
    const canvas = inkOf(picture(ctx => ctx.fillText('Sphinx of black quartz', 20, 70), ground), ground);
    const exact = inkOf(picture(ctx => fillTextExact(ctx, 'Sphinx of black quartz', 20, 70), ground), ground);
    assert.ok(Math.abs(exact.sum / canvas.sum - 1) < 0.06, `as heavy, on ${ground} (${(exact.sum / canvas.sum).toFixed(3)})`);
    assert.ok(Math.abs(exact.x - canvas.x) < 0.5 && Math.abs(exact.y - canvas.y) < 0.6, 'and in the same place');
  }
  const set: Draw = ctx => { ctx.letterSpacing = '6px'; ctx.textAlign = 'center'; ctx.scale(1.5, 1.5); ctx.globalAlpha = 0.5; };
  const canvas = inkOf(picture(ctx => { set(ctx); ctx.fillText('KERN To AV', 170, 50); }));
  const exact = inkOf(picture(ctx => { set(ctx); fillTextExact(ctx, 'KERN To AV', 170, 50); }));
  assert.ok(Math.abs(exact.x0 - canvas.x0) <= 1 && Math.abs(exact.x1 - canvas.x1) <= 1, `its letters begin and end where the canvas's do (${exact.x0}–${exact.x1}, ${canvas.x0}–${canvas.x1})`);
  assert.ok(Math.abs(exact.sum / canvas.sum - 1) < 0.06, `and are as faint (${(exact.sum / canvas.sum).toFixed(3)})`);
});

test('strokes and gradients are drawn exactly too, as heavy as the canvas draws them', () => {
  const stroked: Draw = ctx => { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; };
  const canvas = inkOf(picture(ctx => { stroked(ctx); ctx.strokeText('Outlined', 20, 70); }));
  const exact = inkOf(picture(ctx => { stroked(ctx); strokeTextExact(ctx, 'Outlined', 20, 70); }));
  assert.ok(Math.abs(exact.sum / canvas.sum - 1) < 0.06, `a stroke (${(exact.sum / canvas.sum).toFixed(3)})`);
  const at = [0, 0.3, 0.6].map(step => inkOf(picture(ctx => { stroked(ctx); strokeTextExact(ctx, 'Outlined', 20, 70 + step); })).y);
  assert.ok(Math.abs(at[1] - at[0] - 0.3) < 0.1 && Math.abs(at[2] - at[0] - 0.6) < 0.1, `and it moves by parts of a pixel (${at.map(y => y.toFixed(2)).join(', ')})`);

  const sweep = (ctx: Context2D) => { const made = ctx.createLinearGradient(0, 0, W, 0); made.addColorStop(0, '#ffd27a'); made.addColorStop(1, '#3a2a90'); ctx.fillStyle = made; };
  const light = (data: Uint8ClampedArray) => { let sum = 0; for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2]; return sum; };
  const drawn = picture(ctx => { sweep(ctx); ctx.fillText('A gradient across', 20, 70); }), filled = picture(ctx => { sweep(ctx); fillTextExact(ctx, 'A gradient across', 20, 70, ['#ffd27a', '#3a2a90']); });
  assert.ok(Math.abs(light(filled) / light(drawn) - 1) < 0.05, `a gradient, told its colors (${(light(filled) / light(drawn)).toFixed(3)})`);
  const red = (data: Uint8ClampedArray, x0: number, x1: number) => { let r = 0, b = 0; for (let i = 0; i < data.length; i += 4) { const x = (i / 4) % W; if (x >= x0 && x < x1) { r += data[i]; b += data[i + 2]; } } return r / (r + b); };
  assert.ok(Math.abs(red(filled, 20, 120) - red(drawn, 20, 120)) < 0.02 && Math.abs(red(filled, 250, 350) - red(drawn, 250, 350)) < 0.02, 'in the same colors from end to end');
});

test('text drawn again where it was is the same picture, and elsewhere is not', () => {
  const at = (x: number, opacity = 1) => picture(ctx => { ctx.globalAlpha = opacity; fillTextExact(ctx, 'Kept words', x, 70.25); });
  const first = at(20.5);
  assert.deepEqual(at(20.5), first, 'a second time');
  assert.deepEqual(at(20.5), first, 'and a third, from the picture kept of it');
  const faint = at(20.5, 0.5), moved = at(31.5), other = at(20.75);
  assert.ok(inkOf(faint).sum < inkOf(first).sum * 0.5, 'fainter when the context is');
  assert.ok(Math.abs(inkOf(moved).x - inkOf(first).x - 11) < 0.01 && Math.abs(inkOf(moved).sum - inkOf(first).sum) < 1e-6, 'the same picture, whole pixels along');
  assert.ok(Math.abs(inkOf(other).x - inkOf(first).x - 0.25) < 0.1, 'and its own at another part of a pixel');
});

test('text on a layer that grows slowly moves evenly: plain, stroked, with a gradient, a character at a time', async () => {
  const styles: Record<string, TextStyle> = {
    plain: {}, stroked: { stroke: '#e5484d', strokeWidth: 2 }, gradient: { fill: linearGradient(['#ffd27a', '#ff5a36']) },
    'by character': { each: () => ({ opacity: 0.9 }) }
  };
  for (const [name, style] of Object.entries(styles)) {
    // (hung from its top, below the middle: it goes down as the layer grows, a pixel and a half in all)
    const film = composition({ size: [640, 360], fps: 24, duration: 3, background: '#000', layers: [layer(text('Mara Ellison', { size: 30, ...style }), { position: [320, 240], anchor: [0.5, 0], scale: tween(1, 1.08, { duration: 3 }) })] });
    const renderer = await createRenderer(film, { log: silentLogger });
    try {
      const heights: number[] = [];
      for (let frame = 0; frame < 72; frame += 2) {
        const surface = await renderer.frame(frame), data = surface.ctx.getImageData(0, 0, surface.width, surface.height).data;
        let sum = 0, sy = 0;
        for (let i = 0; i < data.length; i += 4) { const lit = (Math.max(data[i], data[i + 1]) / 255) ** 2.2; sum += lit; sy += lit * Math.floor(i / 4 / surface.width); }
        heights.push(sy / sum);
      }
      const steps = heights.slice(1).map((y, i) => y - heights[i]), moved = heights.at(-1)! - heights[0];
      assert.ok(moved > 1, `${name}: it moves down as the layer grows (${moved.toFixed(2)} px)`);
      assert.ok(steps.every(step => step > -0.06 && step < 0.25), `${name}: a little at a time, never a pixel at once (${steps.map(step => step.toFixed(2)).join(' ')})`);
    } finally { await renderer.close(); }
  }
});

test('exact text follows the selected baseline through fractional movement and zoom', () => {
  for (const baseline of ['middle', 'top', 'bottom', 'hanging', 'ideographic'] as const) {
    const set: Draw = ctx => { ctx.textBaseline = baseline; ctx.textAlign = 'center'; };
    const native = inkOf(picture(ctx => { set(ctx); ctx.fillText('Nova', 250, 55); }));
    const points = Array.from({ length: 11 }, (_, i) => inkOf(picture(ctx => {
      set(ctx);
      ctx.translate(250, i / 10);
      ctx.scale(1 + i / 1000, 1 + i / 1000);
      fillTextExact(ctx, 'Nova', 0, 55);
    })));
    const start = points[0];
    assert.ok(Math.abs(start.y - native.y) < 1, `${baseline} matches the canvas anchor`);
    for (const [i, point] of points.entries()) {
      const expected = start.y + i / 10 + (start.y + 0.5) * i / 1000;
      assert.ok(Math.abs(point.y - expected) < 0.15, `${baseline} at step ${i} moved to ${point.y}, expected ${expected}`);
    }
  }
});

test('text edges are independent of which font a render worker uses first', async () => {
  const render = async (first: string) => {
    // Each worker starts with an empty cache. Import a fresh module to simulate the two draw orders.
    const url = new URL('../src/glyphs.ts', import.meta.url);
    url.searchParams.set('first', first);
    const glyphs: typeof import('../src/glyphs.ts') = await import(url.href);
    picture(ctx => { ctx.font = first; glyphs.fillTextExact(ctx, 'First', 20, 70); });
    return picture(ctx => glyphs.fillTextExact(ctx, 'Hold the line', 20.23, 70.37));
  };
  const a = await render('40px monospace'), b = await render('500 40px sans-serif');
  assert.ok(a.every((value, i) => value === b[i]), 'the same frame is identical across workers');
});

test('what fillTextExact cannot draw from outlines, the canvas draws', () => {
  const same = (set: Draw, text: string, why: string) => {
    const canvas = picture(ctx => { set(ctx); ctx.fillText(text, 20.4, 70.4); }), exact = picture(ctx => { set(ctx); fillTextExact(ctx, text, 20.4, 70.4); });
    assert.ok(canvas.some((value, i) => i % 4 !== 3 && value > 0), `${why}: there is something to see`);
    assert.deepEqual(exact, canvas, why);
  };
  same(ctx => { const sweep = ctx.createLinearGradient(0, 0, W, 0); sweep.addColorStop(0, '#f00'); sweep.addColorStop(1, '#00f'); ctx.fillStyle = sweep; }, 'A gradient', 'a gradient it is not told the colors of');
  same(() => {}, 'café مرحبا', 'letters that join, and marks of their own');
  same(ctx => { ctx.direction = 'rtl'; }, 'Right', 'right-to-left layout');
  same(ctx => { ctx.font = '300px sans-serif'; }, 'Hg', 'text so large the canvas fills its outlines itself');
});
