// Records a small page for real: Chromium, the virtual clock, input, the camera. Skipped where Chromium is not
// installed (npx playwright install chromium).
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { composition, createRenderer, layer, readStore, silentLogger, timeOf, type Logger, type Source } from '@tensorworks-net/tenvideo';
import { chromium } from 'playwright';
import { browser } from '../src/index.ts';

const noChromium = existsSync(chromium.executablePath()) ? false : 'Chromium is not installed (npx playwright install chromium)';
const dir = mkdtempSync(join(tmpdir(), 'tenvideo-browser-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// A page with one of everything the recorder puts on its clock: a CSS animation, a transition, a timer, an
// animation-frame loop; and a button and a field to act on.
const page = join(dir, 'page.html');
writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>test page</title>
<style>
  html, body { margin: 0; background: #fff; font: 14px sans-serif; }
  #slider { position: absolute; left: 0; top: 0; width: 20px; height: 20px; background: #f00; animation: slide 1s linear forwards; animation-play-state: paused; }
  @keyframes slide { to { transform: translateX(200px); } }
  #timer { position: absolute; left: 0; top: 40px; width: 20px; height: 20px; background: #000; }
  #raf { position: absolute; left: 0; top: 80px; width: 20px; height: 20px; background: #00f; }
  #go { position: absolute; left: 100px; top: 120px; width: 80px; height: 30px; }
  #light { position: absolute; left: 200px; top: 120px; width: 30px; height: 30px; background: #888; transition: background-color .4s linear; }
  #light.on { background: #0f0; }
  #name { position: absolute; left: 100px; top: 160px; width: 150px; }
</style>
<div id="slider"></div><div id="timer"></div><div id="raf"></div>
<button id="go">Go</button><div id="light"></div><input id="name" aria-label="Name">
<script>
  document.getElementById('go').addEventListener('click', () => document.getElementById('light').classList.add('on'));
  window.begin = () => {
    document.getElementById('slider').style.animationPlayState = 'running';
    setTimeout(() => { document.getElementById('timer').style.background = '#0ff'; }, 500);
    const start = performance.now(), raf = document.getElementById('raf');
    const step = now => { raf.style.transform = 'translateX(' + Math.min(200, (now - start) / 5) + 'px)'; requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
</script>`);

const lines: string[] = [];
const log: Logger = { info: message => lines.push(message), warn: message => lines.push(`! ${message}`), progress() {} };
let plays = 0;
const recording = browser({
  name: 'test page', url: pathToFileURL(page).href, viewport: [320, 200], maxDuration: 20,
  async play(demo) {
    plays++;
    await demo.page.evaluate(() => (window as unknown as { begin(): void }).begin());
    await demo.pause(1);                                              // frames 0–9: the page's own motion
    demo.mark('click');
    await demo.click(demo.page.locator('#go'), { duration: 0.5, before: 0.1, hold: 0.1, after: 0.6 });
    demo.mark('typing');
    await demo.click(demo.page.getByLabel('Name'), { duration: 0.3, after: 0.1 });
    await demo.camera.zoomTo(demo.page.getByLabel('Name'), { zoom: 2, padding: 0, duration: 0.3, wait: true });
    await demo.type('Ada L', { perChar: 0.1, jitter: 0 });
    assert.equal(await demo.page.getByLabel('Name').inputValue(), 'Ada L');
    await demo.camera.reset({ duration: 0.3, wait: true });
    await demo.pause(0.2);                                            // (a move arrives on the frame after its last)
  }
});

const cacheDir = join(dir, 'cache');
async function shots(source: Source, times: number[], points: [number, number][], options: { reuse?: boolean } = {}) {
  const renderer = await createRenderer(source, { log, cacheDir, fps: 10, ...options });
  try {
    const out: number[][][] = [];
    for (const time of times) {
      const surface = await renderer.frame(Math.round(time * 10));
      out.push(points.map(([x, y]) => [...surface.ctx.getImageData(x, y, 1, 1).data]));
    }
    return { out, duration: renderer.duration, frames: renderer.frames };
  } finally { await renderer.close(); }
}
const is = (pixel: number[], [r, g, b]: number[], message: string) => assert.ok(Math.abs(pixel[0] - r) < 12 && Math.abs(pixel[1] - g) < 12 && Math.abs(pixel[2] - b) < 12, `${message}: got ${pixel}`);

test('frame n is the page at exactly n / fps: animations, timers and animation frames', { skip: noChromium }, async () => {
  // The first frame is one tick after the clock stops, so frame n shows the page (n + 1) / 10 s on. The timer set
  // for 0.5 s fires on frame 4; the animation-frame box has gone 20 px for each tick; and the CSS animation,
  // begun after the clock stopped, starts from nothing on the first frame, as it would in a browser.
  const { out } = await shots(recording, [0, 0.2, 0.3, 0.4], [[10, 10], [30, 10], [50, 10], [10, 50], [70, 90]]);
  const [frame0, frame2, frame3, frame4] = out;
  is(frame0[0], [255, 0, 0], 'frame 0: the slider at 0–20');
  is(frame0[1], [255, 255, 255], 'frame 0: not yet at 30');
  is(frame2[2], [255, 0, 0], 'frame 2: the slider at 40–60');
  is(frame2[0], [255, 255, 255], 'frame 2: gone from the left');
  is(frame3[3], [0, 0, 0], 'frame 3 (0.4 s): the timer has not fired');
  is(frame4[3], [0, 255, 255], 'frame 4 (0.5 s): the timer has fired');
  is(frame2[4], [0, 0, 255], 'frame 2: the animation-frame box at 60–80');
  assert.equal(plays, 1);
});

test('the recording knows its length, its markers and its pointer', { skip: noChromium }, async () => {
  const { duration, frames } = await shots(recording, [0], [[0, 0]], { reuse: true });
  assert.equal(plays, 1, 'reused from the cache, not recorded again');
  assert.ok(lines.some(line => /from the cache/.test(line)));
  // 1 + (0.5 + 0.1 + 0.1 + 0.6) + (0.3 + 0.11 + 0.075 + 0.1 → frames) + 0.3 + typing + 0.3
  assert.equal(recording.markers!.click, 1);
  assert.equal(recording.markers!.typing, 2.3);
  assert.equal(frames, Math.round(duration * 10));
  assert.ok(duration > 3.5 && duration < 6, `a plausible length (${duration})`);
  const pointer = recording.pointerAt(1.9)!;
  assert.ok(Math.abs(pointer.x - 140) < 1 && Math.abs(pointer.y - 135) < 1, `the pointer rests on the button after clicking it (${pointer.x}, ${pointer.y})`);
  // what was clicked and typed, and when: the press of the first click is 0.6 s after it began (0.5 moving, 0.1 before)
  assert.deepEqual(recording.moments.map(moment => moment.type), ['click', 'click', 'key', 'key', 'key', 'key', 'key']);
  assert.equal(recording.moments[0].time, 1.6);
  assert.deepEqual(recording.moments.slice(2).map(moment => moment.key).join(''), 'Ada L');
  assert.ok(Math.abs(recording.moments[3].time - recording.moments[2].time - 0.1) < 1e-9, 'a key every tenth of a second, as asked');
  const store = readStore(recording.store!.dir)!;
  assert.deepEqual([store.width, store.height, store.fps, store.size], [320, 200, 10, { width: 320, height: 200 }]);
  assert.equal(lines.filter(line => line.startsWith('!')).join('\n'), '', 'no check failed');
  assert.ok(lines.some(line => /page clock steps 100\.000 ms ±0\.000000 ms/.test(line)), 'the clock was exact');
});

test('input lands, on the virtual clock: a click starts a transition that then runs in video time', { skip: noChromium }, async () => {
  // the press is at 1.6 s, the release at 1.7 s; the light turns from grey to green over 0.4 s
  const { out } = await shots(recording, [1.5, 1.9, 2.25], [[215, 135]], { reuse: true });
  is(out[0][0], [136, 136, 136], 'grey before the click');
  assert.ok(out[1][0][1] > 150 && out[1][0][1] < 250 && out[1][0][0] > 10, `part way to green shortly after (${out[1][0]})`);
  is(out[2][0], [0, 255, 0], 'green once the transition is over');
});

test('the pointer is drawn, and the camera zooms with real pixels', { skip: noChromium }, async () => {
  const typing = recording.markers!.typing;
  // while typing, the camera is at 2× on the field: its text is twice the size, and the frame is still 320×200
  const { out } = await shots(recording, [1.95, typing + 1.2], [[143, 143], [160, 100]], { reuse: true });
  assert.ok(out[0][0][0] < 80, `the pointer's arrow is over the button (${out[0][0]})`);
  const zoomed = recording.store!.meta.data as { records: { zoom: number }[] };
  assert.ok(zoomed.records.some(record => Math.abs(record.zoom - 2) < 0.01), 'frames were captured at 2×');
  assert.ok(zoomed.records.at(-1)!.zoom === 1, 'and the camera came back');
});

test('a recording is a layer like any other: placed, timed by its markers, in a composition', { skip: noChromium }, async () => {
  const shown = layer(recording, { start: 1, scale: 0.5, position: [80, 50], anchor: [0, 0] });
  const flash = layer({ kind: 'flash', flat: true, draw(ctx, frame) { ctx.fillStyle = '#f0f'; ctx.fillRect(0, 0, frame.size.width, frame.size.height); } }, { start: timeOf(shown, recording.marker('click')), duration: 0.2 });
  const comp = composition({ size: [320, 200], fps: 10, duration: 4, layers: [shown, flash] });
  const { out } = await shots(comp, [0.5, 1, 1.9, 2], [[85, 55], [5, 5]], { reuse: true });
  assert.equal(out[0][0][3], 0, 'nothing before the layer starts');
  is(out[1][0], [255, 0, 0], 'the page, at half size, moved to 80,50: its slider at 80–90 on its first frame');
  assert.equal(out[2][1][3], 0, 'no flash before the click');
  is(out[3][1], [255, 0, 255], 'the flash at the click: 1 s into the recording, 2 s into the composition');
});

test('mistakes are reported in words', { skip: noChromium }, async () => {
  const empty = browser({ name: 'empty', url: pathToFileURL(page).href, viewport: [320, 200], async play() {} });
  await assert.rejects(createRenderer(empty, { log: silentLogger, cacheDir, fps: 10 }), /recorded no frames/);
  const long = browser({ name: 'long', url: pathToFileURL(page).href, viewport: [320, 200], maxDuration: 0.5, async play(demo) { await demo.pause(2); } });
  await assert.rejects(createRenderer(long, { log: silentLogger, cacheDir, fps: 10 }), /longer than/);
  // (a recording that failed leaves no half-made store in the cache)
  const leftovers = readdirSync(join(cacheDir, 'browser'), { recursive: true }).map(String).filter(name => name.includes('.part-'));
  assert.deepEqual(leftovers, [], 'no half-made stores');
  assert.throws(() => recording.marker('nope')(), /no marker "nope" \(it has: click, typing\)/);
});

test('two recordings of one name in a film are refused, not left to record over each other', { skip: noChromium }, async () => {
  // (each paints the page its own colour: were they kept in one folder, the first layer would show the second's)
  const painted = (color: string) => browser({
    name: 'twin', url: pathToFileURL(page).href, viewport: [320, 200],
    async play(demo) { await demo.page.evaluate(paint => { document.body.innerHTML = ''; document.documentElement.style.background = document.body.style.background = paint; }, color); await demo.pause(0.3); }
  });
  const comp = composition({ size: [320, 200], fps: 10, duration: 0.3, layers: [layer(painted('#ff0000'), { position: [0, 0], anchor: [0, 0], scale: 0.5 }), layer(painted('#0000ff'), { position: [160, 100], anchor: [0, 0], scale: 0.5 })] });
  await assert.rejects(createRenderer(comp, { log: silentLogger, cacheDir, fps: 10 }), /two recordings are called "twin".*Give each its own `name`/);
  // (once a film is done with, its names are free again)
  const { out } = await shots(composition({ size: [320, 200], fps: 10, duration: 0.3, layers: [painted('#00ff00')] }), [0.1], [[5, 5]]);
  is(out[0][0], [0, 255, 0], 'the one recording, alone');
});

test('a browser that cannot be set up is closed again', { skip: noChromium || process.platform !== 'linux' ? 'needs Chromium, and ps as Linux has it' : false }, async () => {
  // (a time zone that does not exist is found out after Chromium has started, and it must not be left running)
  const running = () => execSync(`ps -o comm= --ppid ${process.pid} || true`).toString().split('\n').filter(name => /chrom/i.test(name)).length;
  const lost = browser({ name: 'lost', url: pathToFileURL(page).href, viewport: [320, 200], timezone: 'Nowhere/Never', async play(demo) { await demo.pause(0.1); } });
  await assert.rejects(createRenderer(lost, { log: silentLogger, cacheDir, fps: 10 }), /time ?zone/i);
  assert.equal(running(), 0);
});
