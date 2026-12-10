// Captions as a layer: the right page at the right time, the spoken word highlighted, words popping in, files
// and loaders as input. Frames are drawn and their pixels counted.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { composition, createRenderer, layer, silentLogger, solid, type Source } from '@tensorworks-net/tenvideo';
import { captions, type Caption, type CaptionsOptions } from '../src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-captions-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// two words of the same width, side by side on one line, either side of the middle: from 0.5 to 1.0 s and 1.0 to 1.5 s
const said: Caption[] = [{ text: 'MMMM MMMM', start: 0.5, end: 1.5, words: [{ text: 'MMMM', start: 0.5, end: 1 }, { text: 'MMMM', start: 1, end: 1.5 }] }];
const W = 400, H = 200;
const plain: CaptionsOptions = { size: 40, stroke: false, shadow: false, place: 'middle', fade: 0, color: '#ffffff' };

type Counts = { red: number; white: number; blue: number; green: number; lit: number };
// how many pixels of each colour are in the left and right halves of the frame at a time (not counting a band
// down the middle, where a box round one word may reach past the space between them)
async function look(source: Source, time: number): Promise<{ left: Counts; right: Counts; rows: [number, number] }> {
  const film = composition({ size: [W, H], fps: 30, duration: 3, layers: [solid('#000000'), layer(source)] });
  const renderer = await createRenderer(film, { log: silentLogger, cacheDir: dir });
  try {
    const surface = await renderer.frame(Math.round(time * 30));
    const { data } = surface.ctx.getImageData(0, 0, W, H);
    const zero = (): Counts => ({ red: 0, white: 0, blue: 0, green: 0, lit: 0 });
    const left = zero(), right = zero();
    let top = H, bottom = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r + g + b > 120) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
      if (Math.abs(x - W / 2) < 6) continue;
      const side = x < W / 2 ? left : right;
      if (r + g + b > 120) side.lit++;
      if (r > 200 && g < 60 && b < 60) side.red++;
      if (r > 200 && g > 200 && b > 200) side.white++;
      if (b > 200 && r < 60 && g < 60) side.blue++;
      if (g > 200 && r < 60 && b < 60) side.green++;
    }
    return { left, right, rows: [top, bottom] };
  } finally { await renderer.close(); }
}

test('nothing is shown before the first word or after the page has gone; the source lasts as long as its pages', async () => {
  const source = captions(said, { ...plain, look: 'karaoke', pages: { hold: 0.3 } });
  assert.equal(source.pages.length, 1);
  assert.ok(Math.abs(source.duration! - 1.8) < 1e-9);
  assert.equal((await look(source, 0.2)).left.lit + (await look(source, 0.2)).right.lit, 0);
  assert.equal((await look(source, 2)).left.lit, 0);
  assert.ok((await look(source, 0.7)).left.lit > 100);
});

test('karaoke: the spoken word is in the highlight colour, the other in the text colour', async () => {
  const source = captions(said, { ...plain, look: 'karaoke', highlight: { color: '#ff0000' } });
  const first = await look(source, 0.7);
  assert.ok(first.left.red > 100, `the first word is red (${first.left.red})`);
  assert.equal(first.right.red, 0);
  assert.ok(first.right.white > 100, 'the second word is white');
  assert.ok(first.left.white < first.left.red / 10);
  const second = await look(source, 1.2);
  assert.ok(second.right.red > 100, 'then the second word is red');
  assert.equal(second.left.red, 0);
  assert.ok(second.left.white > 100, 'and the first white again');
});

test('karaoke: spoken and upcoming words can have colours of their own', async () => {
  const source = captions(said, { ...plain, look: 'karaoke', highlight: { color: '#ff0000' }, spoken: '#00ff00', upcoming: '#0000ff' });
  const first = await look(source, 0.7);
  assert.ok(first.left.red > 100 && first.right.blue > 100);
  const second = await look(source, 1.2);
  assert.ok(second.left.green > 100 && second.right.red > 100);
});

test('karaoke: a box behind the spoken word, sliding from the word before', async () => {
  const source = captions(said, { ...plain, look: 'karaoke', highlight: { box: '#0000ff', move: 0.2 } });
  const first = await look(source, 0.7);
  assert.ok(first.left.blue > 500, `a box behind the first word (${first.left.blue})`);
  assert.equal(first.right.blue, 0);
  const settled = await look(source, 1.3);
  assert.ok(settled.right.blue > 500 && settled.left.blue === 0, 'then behind the second');
  // part way through the slide, the box is between the two
  const sliding = await look(source, 1.1);
  assert.ok(sliding.left.blue > 0 && sliding.right.blue > 0, 'on its way');
});

test('pop: words are not there until they are said', async () => {
  const source = captions(said, { ...plain, look: 'pop' });
  const first = await look(source, 0.8);
  assert.ok(first.left.white > 100);
  assert.equal(first.right.lit, 0, 'the second word has not come yet');
  const both = await look(source, 1.3);
  assert.ok(both.left.white > 100 && both.right.white > 100);
  // part way into its pop, a word is smaller than it will be
  const popping = await look(source, 1.03), popped = await look(source, 1.3);
  assert.ok(popping.right.lit < popped.right.lit * 0.9, `${popping.right.lit} < ${popped.right.lit}`);
});

test('word: one word at a time, in the middle', async () => {
  const source = captions(said, { ...plain, look: 'word', size: 40 });
  assert.equal(source.pages.length, 2);
  const first = await look(source, 0.8), second = await look(source, 1.3);
  // (each is centred, so each straddles the middle)
  assert.ok(first.left.white > 50 && first.right.white > 50);
  assert.ok(second.left.white > 50 && second.right.white > 50);
});

test('subtitles: a dark box behind the line, at the bottom', async () => {
  const source = captions(said, { size: 24, box: { color: '#0000ff' } });
  const { left, right, rows } = await look(source, 1);
  assert.ok(left.blue > 200 && right.blue > 200);
  assert.ok(rows[0] > H / 2, `in the bottom half (from row ${rows[0]})`);
});

test('each: words can be shown any way, from their timing', async () => {
  const source = captions(said, { ...plain, look: 'karaoke', highlight: false, each: word => (word.index === 1 ? { color: '#00ff00' } : word.state === 'active' ? { opacity: 0 } : undefined) });
  const { left, right } = await look(source, 0.7);
  assert.equal(left.lit, 0);
  assert.ok(right.green > 100);
});

test('a page that is too wide is scaled down to fit', async () => {
  const wide = captions([{ text: 'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', start: 0, end: 1 }], { ...plain, size: 60 });
  const { rows } = await look(wide, 0.5);
  assert.ok(rows[1] - rows[0] < 50, `scaled to the frame's width, so shorter than 60 units (${rows[1] - rows[0]})`);
});

test('input from a subtitle file and from a function, read when the render prepares', async () => {
  const file = join(dir, 'lines.srt');
  writeFileSync(file, '1\n00:00:00,500 --> 00:00:01,500\nMMMM MMMM\n');
  const fromFile = captions(file, { ...plain, look: 'karaoke', highlight: { color: '#ff0000' } });
  assert.equal(fromFile.pages.length, 0, 'not yet read');
  const first = await look(fromFile, 0.7);
  assert.ok(first.left.red > 100 && first.right.white > 100, 'words timed by estimate are highlighted in turn');
  assert.equal(fromFile.pages.length, 1);
  let cacheDir = '';
  const fromLoader = captions(async context => { cacheDir = context.cacheDir; return said; }, plain);
  assert.ok((await look(fromLoader, 1)).left.white > 100);
  assert.equal(cacheDir, dir, 'the loader was given the render\'s cache folder');
});

test('a look that does not exist is an error that names the ones that do', () => {
  assert.throws(() => captions(said, { look: 'neon' as never }), /subtitles, karaoke, pop, word/);
});
