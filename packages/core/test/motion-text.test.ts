// Text that fits a space, sits on boxes that hug its lines, and wraps long words and Chinese and Japanese.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, createCanvas, fitText, measureText, roundedLineBoxes, text } from '../src/index.ts';
import { near, pixels } from './helpers.ts';

const close = (actual: number, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ? `${message}: ` : ''}expected ${expected} ± ${tolerance}, got ${actual}`);

const widthAt = (value: string, size: number, font = 'sans-serif') => {
  const ctx = createCanvas(1, 1).getContext('2d');
  ctx.font = `400 ${size}px ${font}`;
  return ctx.measureText(value).width;
};

test('fitText finds the largest size that fits a width, a number of lines, or a box', () => {
  const size = fitText('Hello, world', { width: 600 });
  const width = widthAt('Hello, world', size);
  assert.ok(width <= 600 && width > 595, `one line filling the width (${width} at ${size})`);
  assert.ok(fitText('Hello, world', { width: 600, max: 40 }) === 40, 'never past max');
  assert.ok(fitText('Hello, world', { width: 0.5, min: 3 }) === 3, 'never under min');
  const words = 'the quick brown fox jumps over the lazy dog';
  const two = fitText(words, { width: 500, lines: 2 });
  const measured = measureText(words, { size: two, maxWidth: 500 });
  assert.ok(measured.lines.length <= 2 && measured.width <= 500, `two lines (${measured.lines.length}, ${measured.width})`);
  assert.ok(fitText(words, { width: 500, lines: 2 }, ) > fitText(words, { width: 500 }), 'two lines allow a larger size than one');
  const boxed = fitText(words, { width: 300, height: 200 });
  const inBox = measureText(words, { size: boxed, maxWidth: 300 });
  assert.ok(inBox.height <= 200 && inBox.width <= 300, `within the box (${inBox.width} × ${inBox.height})`);
  assert.ok(measureText(words, { size: boxed * 1.1, maxWidth: 300 }).height > 200 || measureText(words, { size: boxed * 1.1, maxWidth: 300 }).width > 300, 'and only just');
  assert.throws(() => fitText('x', { width: 0 }), /width above 0/);
});

test('text({ fit }) sizes itself per value', () => {
  const short = text('Hi', { fit: { width: 400 } }), long = text('Hello there, everyone', { fit: { width: 400 } });
  assert.ok(Math.abs(short.size!.width - 400) <= 1 && Math.abs(long.size!.width - 400) <= 1, `both as wide as the space (${short.size!.width}, ${long.size!.width})`);
  assert.ok(short.size!.height > long.size!.height * 3, 'the short one much larger');
  const capped = text('Hi', { fit: { width: 400, max: 50 } });
  assert.equal(capped.size!.height, 60, 'held at max (50 at 1.2 line height)');
});

test('wrapping breaks a word longer than the line, and wraps Chinese and Japanese without spaces', () => {
  const long = measureText('a supercalifragilisticexpialidocious word', { size: 20, maxWidth: 120 });
  assert.ok(long.lines.length >= 3, `broken up (${long.lines.join(' | ')})`);
  for (const line of long.lines) assert.ok(widthAt(line, 20) <= 120 + 1e-6, `"${line}" fits`);
  assert.equal(long.lines.join('').replace(/\s/g, ''), 'asupercalifragilisticexpialidociousword', 'nothing lost');
  const japanese = 'これは日本語の文章です。スペースがなくても改行されます。';
  const ja = measureText(japanese, { size: 20, maxWidth: 140 });
  assert.ok(ja.lines.length >= 3, `wrapped (${ja.lines.join(' | ')})`);
  assert.equal(ja.lines.join(''), japanese);
  for (const line of ja.lines) assert.ok(!/^[。、]/.test(line), `no line starts with closing punctuation (${line})`);
  const chinese = measureText('我们在这里测试中文文本的自动换行功能是否正常工作', { size: 20, maxWidth: 100 });
  assert.ok(chinese.lines.length >= 3);
  for (const line of chinese.lines) assert.ok(widthAt(line, 20) <= 100 + 20, `"${line}" about fits`);
  // the source's own box agrees
  assert.ok(text('supercalifragilisticexpialidocious', { size: 20, maxWidth: 100 }).size!.width <= 100);
});

test('roundedLineBoxes joins lines of different widths into one rounded outline', () => {
  const { corners } = roundedLineBoxes([{ x: 0, y: 0, width: 200, height: 40 }, { x: 50, y: 40, width: 100, height: 40 }], 10);
  assert.equal(corners.length, 1, 'one outline for lines that touch');
  const { corners: apart } = roundedLineBoxes([{ x: 0, y: 0, width: 200, height: 40 }, { x: 0, y: 0, width: 0, height: 0 }, { x: 0, y: 80, width: 100, height: 40 }], 10);
  assert.equal(apart.length, 2, 'an empty line parts them');
  // edges closer than the radius are evened out: two near-equal lines make one rectangle's rounded outline
  const { corners: even } = roundedLineBoxes([{ x: 0, y: 0, width: 200, height: 40 }, { x: 3, y: 40, width: 194, height: 40 }], 10);
  const xs = even[0].map(p => p[0]);
  assert.ok(Math.min(...xs) === 0 && Math.max(...xs) === 200, 'widened to the wider line');
});

test('a text background hugs each line, with the inside corners filled round', async () => {
  // a wide line over a narrow one, centred, on a red box; the text itself is drawn transparent
  const caption = text('wide wide wide\nnarrow', { size: 40, align: 'center', fill: 'rgba(0,0,0,0)', background: { fill: '#f00', padding: [20, 10], radius: 12 } });
  const { width, height } = caption.size!;
  const narrow = widthAt('narrow', 40), wide = widthAt('wide wide wide', 40);
  assert.ok(Math.abs(width - (Math.ceil(wide) + 40)) <= 1, `the padding is in its box (${width})`);
  const comp = composition({ size: [width, height], duration: 1, layers: [caption] });
  const cx = width / 2, lineHeight = 48;
  const narrowEdge = cx + narrow / 2 + 20;
  const [inPadding, besideNarrow, insideCorner, outsideCorner] = await pixels(comp, 0, [
    [5, lineHeight / 2],                          // in the wide line's padding, at its left
    [narrowEdge + 30, lineHeight * 1.5],          // beside the narrow line: nothing
    [narrowEdge + 3, lineHeight + 2],             // just outside the narrow line where it meets the wide one: filled by the inside rounding
    [1, 1]                                        // the outside top-left corner: rounded off
  ]);
  near(inPadding, [255, 0, 0, 255], 2, 'the padding');
  near(besideNarrow, [0, 0, 0, 0], 2, 'beside the narrow line');
  near(insideCorner, [255, 0, 0, 255], 40, 'the inside corner');
  near(outsideCorner, [0, 0, 0, 0], 2, 'the outside corner');
});

test('a text source says where its lines are, as it draws them', async () => {
  const caption = text('a long first line\nshort', { size: 40, align: 'right', background: { fill: '#f00', padding: [10, 6] } });
  const [first, second] = caption.lines();
  assert.equal(first.text, 'a long first line');
  assert.equal(first.height, 48);
  assert.equal(second.y - first.y, 48, 'one line height apart');
  close(first.x + first.width, second.x + second.width, 1e-9, 'right aligned');
  close(first.x, 10, 1, 'inside the padding (the box is rounded up to whole units)');
  assert.ok(first.baseline > first.y && first.baseline < first.y + 48);
  // ink is where the line says it is: the second line's box has white in it, the space left of it has none
  const comp = composition({ size: [caption.size!.width, caption.size!.height], duration: 1, layers: [text('a long first line\nshort', { size: 40, align: 'right' })] });
  const plain = text('a long first line\nshort', { size: 40, align: 'right' }).lines()[1];
  const row: [number, number][] = [];
  for (let x = 0; x < caption.size!.width - 20; x++) row.push([x, Math.round(plain.baseline - 10)]);
  const inked = (await pixels(comp, 0, row)).map((p, x) => (p[3] > 128 ? x : -1)).filter(x => x >= 0);
  assert.ok(inked.length && Math.min(...inked) >= plain.x - 2, `ink starts at the line's x (${Math.min(...inked)} vs ${plain.x})`);
  // fitted text: the lines follow the fitted size
  const fitted = text('fit me', { fit: { width: 300 } }).lines();
  close(fitted[0].width, 300, 1);
});
