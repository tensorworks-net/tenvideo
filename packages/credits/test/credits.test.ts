// Credits: the list, its styles, and the crawl, pages and ticker that show it
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, createRenderer, layer, paint, silentLogger, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import { billing, cards, crawl, credit, creditsStyle, creditsStyles, heading, legal, logos, names, note, pageBreak, parseCredits, roles, song, space, ticker, title, type Block, type CardsSource, type CrawlSource, type TickerSource } from '../src/index.ts';

interface Picture { width: number; height: number; data: Uint8ClampedArray }
// frames of a source shown by itself on black, at the times asked
async function framesOf<T extends Source>(source: T, times: readonly number[], { size = [640, 360] as Vec2, fps = 24 } = {}): Promise<Picture[]> {
  const renderer = await createRenderer(composition({ size, fps, background: '#000', layers: [layer(source, { position: [0, 0], anchor: [0, 0] })] }), { log: silentLogger });
  try {
    const out: Picture[] = [];
    for (const time of times) {
      const surface = await renderer.frame(Math.round(time * renderer.fps));
      out.push({ width: surface.width, height: surface.height, data: new Uint8ClampedArray(surface.ctx.getImageData(0, 0, surface.width, surface.height).data) });
    }
    return out;
  } finally { await renderer.close(); }
}
// the box round everything that is not black (or that is about one color), and how much of it there is
function ink(p: Picture, color?: readonly number[]) {
  let count = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    const i = (y * p.width + x) * 4, [r, g, b] = [p.data[i], p.data[i + 1], p.data[i + 2]];
    if (color ? Math.abs(r - color[0]) + Math.abs(g - color[1]) + Math.abs(b - color[2]) > 90 : r + g + b < 120) continue;
    count++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { count, x0, y0, x1, y1, middle: [(x0 + x1) / 2, (y0 + y1) / 2] };
}
const same = (a: Picture, b: Picture) => a.data.every((value, i) => Math.abs(value - b.data[i]) <= 1);
const SIZE: Vec2 = [640, 360];
const plain = { size: 20, role: { color: '#ff0000' }, name: { color: '#00ff00', caps: false, tracking: 0 }, lead: { color: '#00ff00' }, heading: { color: '#0000ff' } };
const RED = [255, 0, 0], GREEN = [0, 255, 0], BLUE = [0, 0, 255];

test('credits are written as blocks, or as plain text', () => {
  assert.deepEqual(roles({ Gaffer: 'Ayo Brandt', Grips: ['A', 'B'] }), roles([['Gaffer', 'Ayo Brandt'], ['Grips', ['A', 'B']]]));
  assert.deepEqual(credit('Written by', 'A', ['B', 'C']), { type: 'credit', role: 'Written by', names: ['A', 'B', 'C'] });
  const parsed = parseCredits(`
    = The Film
    == A subtitle
    ! Directed by :: Mara Ellison
    // a remark
    # Cast
    Ines :: Odile Marchetti
    Roe :: Tobias Arkwright :: Someone Else
    :: And Another

    - One
    - Two
    ~ Low Tide :: Written by X :: Performed by Y
    > Thanks to
    > everyone.
    >> Small print.
    ---
    # After the break
  `);
  assert.deepEqual(parsed, [
    title('The Film', 'A subtitle'), credit('Directed by', 'Mara Ellison'), heading('Cast'),
    roles([['Ines', 'Odile Marchetti'], ['Roe', ['Tobias Arkwright', 'Someone Else', 'And Another']]]),
    names(['One', 'Two']), song('Low Tide', 'Written by X', 'Performed by Y'), note('Thanks to everyone.'), legal('Small print.'), pageBreak(), heading('After the break')
  ].map(block => JSON.parse(JSON.stringify(block))));
  assert.throws(() => parseCredits('just some words'), /line 1 is neither a role with a name/);
  assert.throws(() => parseCredits(':: A Name'), /no role above it/);
  assert.throws(() => parseCredits('== under nothing'), /no title above it/);
  assert.throws(() => roles([['Gaffer'] as unknown as [string, string]]), /each row is \[role, name\]/);
  assert.throws(() => logos([]), /give a source/);
});

test('a style is a preset, with what is changed laid over it', () => {
  assert.equal(creditsStyle().layout, 'split');
  assert.equal(creditsStyle('classic').layout, 'leaders');
  const changed = creditsStyle({ preset: 'cinema', font: 'Jost', size: 40, role: { italic: true } });
  assert.equal(changed.font, 'Jost');
  assert.equal(changed.size, 40);
  assert.deepEqual(changed.role, { ...creditsStyles.cinema.role, italic: true });        // the rest of the look is kept
  assert.deepEqual(creditsStyles.cinema.role, { scale: 0.84, weight: 300, color: '#c9c9c4' });   // and the preset is not touched
  assert.throws(() => creditsStyle('noir' as 'cinema'), /there is no style "noir" \(there are cinema, classic, modern, minimal, playful, typewriter\)/);
  assert.throws(() => creditsStyle({ width: 1.5 }), /width is a part of the frame's/);
  // a preset's several colors give way to one that is asked for
  assert.ok(creditsStyle('playful').name.colors!.length > 1);
  assert.equal(creditsStyle({ preset: 'playful', name: { color: '#123456' } }).name.colors, undefined);
});

test('a crawl comes up from below by whole pixels and leaves at the top', async () => {
  const source = crawl([heading('Cast'), roles([['Ines', 'Odile'], ['Roe', 'Tobias']])], { size: SIZE, style: plain, speed: 100 }) as CrawlSource;
  const [first, a, b, c] = await framesOf(source, [0, 1, 1 + 1 / 24, 1 + 2 / 24]);
  assert.equal(source.speed, 96);                                    // 100 units a second is 4.17 pixels a frame at 24: it moves 4
  assert.ok(Math.abs(source.duration! - (source.height + 360) / 96) < 1e-9);
  assert.equal(ink(first).count, 0);                                 // nothing yet: it begins below the frame
  assert.equal(ink(a).y0 - ink(b).y0, 4);
  assert.equal(ink(b).y0 - ink(c).y0, 4);
  const [late, last] = await framesOf(source, [source.duration! - 0.25, source.duration! - 1 / 24]);
  assert.ok(ink(late).count > 0 && ink(late).y1 < 40, 'the last line is near the top just before the end');
  assert.equal(ink(last).count, 0);
});

test('a crawl with a duration takes exactly that long; with a hold it stops with its last block mid-frame', async () => {
  const blocks = [roles([['Ines', 'Odile'], ['Roe', 'Tobias']]), space(2), pageBreak(), heading('The End'), legal('© MMXXVI')];
  const timed = crawl(blocks, { size: SIZE, style: plain, duration: 7 }) as CrawlSource;
  await framesOf(timed, [0]);
  assert.equal(timed.duration, 7);
  assert.ok(Math.abs(timed.speed - (timed.height + 360) / 7) < 1e-9);

  const held = crawl(blocks, { size: SIZE, style: plain, speed: 120, end: 'hold', hold: 2 }) as CrawlSource;
  const [moving] = await framesOf(held, [2.5]);
  const [a, b] = await framesOf(held, [held.duration! - 1.5, held.duration! - 1 / 24]);
  assert.ok(ink(moving, RED).count > 0);
  assert.ok(same(a, b), 'nothing moves during the hold');
  assert.ok(Math.abs(ink(a).middle[1] - 180) <= 3, `what follows the break is in the middle of the frame (it is at ${ink(a).middle[1]})`);
  assert.equal(ink(a, RED).count, 0);                                // and the roles above have gone off the top, near as they were
  assert.throws(() => crawl(blocks, { speed: 100, duration: 5 }), /a speed or a duration, not both/);
  assert.throws(() => crawl([space(2)]), /no credits to show/);
  await assert.rejects(framesOf(crawl(blocks, { size: SIZE, duration: 3, end: 'hold', hold: 4 }), [0]), /leaves no time to move/);
});

test('roles and names are set as the layout says', async () => {
  const one = (layout: 'split' | 'stacked' | 'leaders' | 'left') => cards([roles([['Gaffer', 'Ayo Brandt']])], { size: SIZE, style: { ...plain, layout, width: 0.8 }, transition: 'cut', hold: 2 });
  const [[split], [stacked], [leaders], [left]] = await Promise.all([one('split'), one('stacked'), one('leaders'), one('left')].map(source => framesOf(source, [1])));
  // split: the role ends just left of the middle, the name begins just right of it, on one line
  assert.ok(ink(split, RED).x1 < 320 && ink(split, RED).x1 > 290 && ink(split, GREEN).x0 > 320 && ink(split, GREEN).x0 < 350);
  assert.ok(Math.abs(ink(split, RED).y1 - ink(split, GREEN).y1) <= 6);
  // stacked: both about the middle, the role above
  assert.ok(Math.abs(ink(stacked, RED).middle[0] - 320) < 4 && Math.abs(ink(stacked, GREEN).middle[0] - 320) < 4 && ink(stacked, RED).y1 < ink(stacked, GREEN).y0);
  // leaders: the role from the column's left edge, the name to its right edge, dots between
  assert.ok(Math.abs(ink(leaders, RED).x0 - 64) <= 3 && Math.abs(ink(leaders, GREEN).x1 - 576) <= 3);
  // left: both from the left edge
  assert.ok(Math.abs(ink(left, RED).x0 - 64) <= 3 && Math.abs(ink(left, GREEN).x0 - 64) <= 3 && ink(left, RED).y1 < ink(left, GREEN).y0);

  // names in columns: three across, the row that is short centered
  const [grid] = await framesOf(cards([names(['Aaaa', 'Bbbb', 'Cccc', 'Dddd'], { columns: 3 })], { size: SIZE, style: plain, transition: 'cut', hold: 2 }), [1]);
  const box = ink(grid, GREEN);
  assert.ok(box.x0 < 190 && box.x1 > 450 && Math.abs(box.middle[0] - 320) < 6);
});

test('pages: a credit by itself has one, lists go on to the next, a heading stays with what it heads', async () => {
  const many = Array.from({ length: 30 }, (_, i) => [`Role ${i + 1}`, `Name ${i + 1}`] as [string, string]);
  const source = cards([title('The Film'), credit('Directed by', 'Mara Ellison'), credit('Written by', 'A', 'B'), heading('Cast'), roles(many), heading('Thanks'), names(['A', 'B'])], { size: SIZE, style: plain, hold: 1, in: 0.5, out: 0.5, gap: 0.25 }) as CardsSource;
  const [gap, arriving, there] = await framesOf(source, [2.1, 2.5, 3.2]);
  const kinds = source.pages.map(page => page.blocks.map(block => block.type).join('+'));
  assert.deepEqual(kinds.slice(0, 3), ['title', 'credit', 'credit']);
  assert.equal(kinds[3], 'heading+roles');
  assert.ok(kinds.length > 5 && kinds.slice(4, -1).every(kind => kind === 'roles'), kinds.join(' | '));   // thirty rows take more pages than one
  assert.ok(kinds.at(-1)!.endsWith('heading+names') && kinds.every(kind => !kind.endsWith('heading')), kinds.join(' | '));
  const rows = source.pages.flatMap(page => page.blocks).flatMap(block => (block.type === 'roles' ? block.rows : []));
  assert.deepEqual(rows.map(row => row[0]), many.map(row => row[0]));                          // every row is on some page, in order
  assert.deepEqual(source.pages.slice(0, 2).map(page => [page.start, page.end]), [[0, 2], [2.25, 4.25]]);
  assert.equal(source.duration, source.pages.at(-1)!.end);
  assert.equal(ink(gap).count, 0);                                                             // between pages: nothing
  assert.ok(ink(there).count > 0);
  const strength = (p: Picture) => p.data.reduce((sum, value, i) => sum + (i % 4 === 3 ? 0 : value), 0);
  assert.ok(strength(arriving) < strength(there), 'a page fades in');
  // no page is taller than it may be
  for (const time of source.pages.map(page => (page.start + page.end) / 2)) {
    const [frame] = await framesOf(source, [time]);
    assert.ok(ink(frame).y1 - ink(frame).y0 <= 360 * 0.72 + 2);
  }
});

test('pages can cut, rise line by line, drift and spread', async () => {
  const blocks = [credit('Directed by', 'Mara Ellison')];
  const [cut] = await framesOf(cards(blocks, { size: SIZE, style: plain, transition: 'cut', hold: 2 }), [0]);
  assert.ok(ink(cut, RED).count > 0, 'a cut is there from its first frame');
  const rising = cards(blocks, { size: SIZE, style: plain, transition: 'rise', stagger: 0.5, in: 0.4, hold: 2 });
  const [early, settled] = await framesOf(rising, [0.3, 1.5]);
  assert.ok(ink(early, RED).count > 0 && ink(early, GREEN).count === 0, 'the second line arrives after the first');
  assert.ok(ink(early).y0 > ink(settled).y0, 'and each comes up from below');
  const [narrow, wide] = await framesOf(cards(blocks, { size: SIZE, style: plain, transition: 'cut', hold: 4, spread: 0.3, drift: 0.1 }), [0.1, 3.9]);
  assert.ok(ink(wide, GREEN).x1 - ink(wide, GREEN).x0 > (ink(narrow, GREEN).x1 - ink(narrow, GREEN).x0) * 1.2, 'its letters drift apart');
  assert.ok(Math.abs(ink(wide, GREEN).middle[0] - 320) < 4, 'about the middle');
});

test('a page that grows slowly moves evenly, not a pixel at a time', async () => {
  // (the name is green, below the middle: as the page grows it moves down by about a pixel and a half over the three seconds)
  const page = cards([credit('Directed by', 'Mara Ellison')], { size: SIZE, style: plain, transition: 'cut', hold: 4, drift: 0.2 });
  const times = Array.from({ length: 37 }, (_, i) => 0.5 + i / 12);
  const heights = (await framesOf(page, times)).map(p => {
    let sum = 0, sy = 0;
    for (let i = 0; i < p.data.length; i += 4) { const light = (p.data[i + 1] / 255) ** 2.2; sum += light; sy += light * Math.floor(i / 4 / p.width); }
    return sy / sum;
  });
  const steps = heights.slice(1).map((y, i) => y - heights[i]), moved = heights.at(-1)! - heights[0];
  assert.ok(moved > 1, `it moves down as the page grows (${moved.toFixed(2)} px)`);
  assert.ok(steps.every(step => step > -0.05 && step < 0.3), `a little in every frame, never a pixel in one (${steps.map(step => step.toFixed(2)).join(' ')})`);
});

test('lines and letters can take colors in turn; pages can pop and bob', async () => {
  const colors = ['#ff0000', '#00ff00', '#0000ff'];
  const style = { size: 24, color: '#ffffff', name: { colors }, title: { scale: 2, colors, colorBy: 'letter' as const, caps: false, tracking: 0 } };
  const [lines] = await framesOf(cards([names(['Aaaa', 'Bbbb', 'Cccc', 'Dddd', 'Eeee', 'Ffff'], { columns: 1 })], { size: SIZE, style, transition: 'cut', hold: 2 }), [1]);
  assert.ok([RED, GREEN, BLUE].filter(color => ink(lines, color).count > 0).length >= 2, 'lines are of more than one color');
  const [letters] = await framesOf(cards([title('HHH')], { size: SIZE, style, transition: 'cut', hold: 2 }), [1]);
  const [r, g, b] = [RED, GREEN, BLUE].map(color => ink(letters, color));
  assert.ok(r.count > 0 && g.count > 0 && b.count > 0 && r.x1 < g.x0 && g.x1 < b.x0, 'each letter has the next color, left to right');
  assert.ok(Math.abs((r.x0 + b.x1) / 2 - 320) < 3, 'and the word is where it would have been');

  // a plate behind a line: wider and taller than the words on it
  const [plated] = await framesOf(cards([credit('Directed by', 'Mara Ellison')], { size: SIZE, style: { ...plain, role: { color: '#ffffff', plate: '#0000ff' } }, transition: 'cut', hold: 2 }), [1]);
  const [words, plate] = [ink(plated, [255, 255, 255]), ink(plated, BLUE)];
  assert.ok(plate.count > words.count && plate.x0 < words.x0 - 4 && plate.x1 > words.x1 + 4 && plate.y0 < words.y0 && plate.y1 > words.y1, JSON.stringify([words, plate]));
  assert.ok(Math.abs(plate.middle[0] - 320) < 3 && plate.y1 < ink(plated, GREEN).y0, 'in the middle, clear of the name under it');

  const popping = cards([credit('Directed by', 'Mara Ellison')], { size: SIZE, style: plain, transition: 'pop', in: 0.5, hold: 2, bob: 6 });
  const [small, a, b2] = await framesOf(popping, [0.1, 1.2, 1.5]);
  const wide = (p: Picture) => ink(p, GREEN).x1 - ink(p, GREEN).x0;
  assert.ok(wide(small) < wide(a) * 0.8, 'a line springs out from small');
  assert.ok(Math.abs(ink(a, GREEN).middle[0] - 320) < 3 && Math.abs(ink(small, GREEN).middle[0] - 320) < 3, 'about its own middle');
  assert.notEqual(ink(a, GREEN).y0, ink(b2, GREEN).y0, 'and bobs once it is there');
});

test('a ticker runs the credits in one line from right to left', async () => {
  const source = ticker([heading('Cast'), roles([['Ines', 'Odile'], ['Roe', 'Tobias']]), names(['A', 'B'])], { size: [640, 60], style: plain, speed: 120 }) as TickerSource;
  const [first, a, b] = await framesOf(source, [0, 2, 2 + 1 / 24], { size: [640, 60] });
  assert.equal(ink(first).count, 0);
  assert.equal(ink(a, BLUE).x0 - ink(b, BLUE).x0, 5);                // 120 units a second is 5 pixels a frame
  assert.ok(ink(a, BLUE).x0 < ink(a, RED).x0 && ink(a, RED).x0 < ink(a, GREEN).x0, 'in the order they were given');
  assert.ok(Math.abs(source.duration! - (source.length + 640) / 120) < 1e-9);
});

test('logos are drawn at the size asked, and a billing block keeps to its column', async () => {
  const logo = paint(ctx => { ctx.fillStyle = '#f0f'; ctx.fillRect(0, 0, 200, 100); }, { size: [200, 100] });
  const [frame] = await framesOf(cards([logos([logo, logo], { height: 2, gap: 1 })], { size: SIZE, style: plain, transition: 'cut', hold: 2 }), [1]);
  const box = ink(frame, [255, 0, 255]);
  assert.ok(Math.abs(box.y1 - box.y0 + 1 - 40) <= 2 && Math.abs(box.x1 - box.x0 + 1 - 180) <= 2 && Math.abs(box.middle[0] - 320) <= 2, JSON.stringify(box));   // two of 80 × 40, 20 apart
  await assert.rejects(framesOf(cards([logos(paint(() => {}))], { size: SIZE }), [0]), /a logo needs a size of its own/);

  const entries: Block = billing(['A studio presents', ['a film by', 'Someone Withalongname'], ['music by', 'Another Person'], ['edited by', 'A Third Person'], ['directed by', 'Someone Withalongname']], { width: 0.6 });
  const [block] = await framesOf(cards([entries], { size: SIZE, style: { ...plain, color: '#ffffff' }, transition: 'cut', hold: 2 }), [1]);
  const set = ink(block);
  assert.ok(set.x0 >= 0.2 * 640 * 0.8 + 64 - 3 && set.x1 <= 640 - (0.2 * 640 * 0.8 + 64) + 3, JSON.stringify(set));
  assert.ok(set.y1 - set.y0 > 60, 'it takes more than one line');
  assert.ok(Math.abs(set.x1 - set.x0 - 0.6 * 0.8 * 640) < 8, 'and its lines are set to the full width');
});
