import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { composition, createRenderer, layer, paint, readStore, silentLogger, timeOf, type Source } from '@tensorworks-net/tenvideo';
import { desktop, DesktopDemo, windowChrome, type DesktopOptions } from '../src/index.ts';

const cacheDir = mkdtempSync(join(tmpdir(), 'tenvideo-test-'));
after(() => rmSync(cacheDir, { recursive: true, force: true }));
const options = { fps: 10, cacheDir, log: silentLogger };
const skip = process.platform !== 'linux' || ['Xvfb', 'xauth', 'xdotool', 'xev'].some(
  tool => spawnSync('which', [tool]).status !== 0
) ? 'requires Linux with Xvfb, xauth, xdotool and x11-utils' : false;

const sample = async (source: Source, points: [number, number][], frame = 2) => {
  const renderer = await createRenderer(source, options);
  try {
    const { ctx } = await renderer.frame(frame);
    return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
  } finally { await renderer.close(); }
};

test('chrome clips the source, replaces its old bar, and passes on timing and audio', async () => {
  const content = paint((ctx, frame) => {
    assert.deepEqual(frame.size, { width: 260, height: 120 });
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 260, 12);
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 12, 260, 108);
  }, { size: [260, 120], duration: 1 });
  content.markers = { go: 0.1 };
  let shown: number | undefined;
  content.audio = seconds => { shown = seconds; return []; };
  const mac = windowChrome(content, { style: 'mac', cropTop: 12, height: 40 });
  const [corner, red, body] = await sample(mac, [[0, 0], [20, 20], [20, 41]]);
  assert.equal(corner[3], 0);
  assert.deepEqual(red, [255, 95, 87, 255]);
  assert.deepEqual(body, [0, 0, 255, 255]);
  assert.deepEqual(mac.size, { width: 260, height: 148 });
  assert.equal(mac.duration, 1);
  assert.equal(mac.markers?.go, 0.1);
  mac.audio!(0.8);
  assert.equal(shown, 0.8);
  assert.throws(() => windowChrome(content, { cropTop: 120 }), /cropTop/);
  for (const style of ['windows', 'gnome'] as const) {
    const [control, blank] = await sample(windowChrome(content, { style, height: 40, theme: 'dark' }), [[style === 'windows' ? 233 : 240, 20], [100, 20]]);
    assert.ok(control[0] > blank[0] + 50);
  }
  const custom = windowChrome(content, (ctx, bar) => {
    assert.equal(bar.time, 0.2);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, bar.width, 300); // the custom painter is clipped to the bar
  });
  assert.deepEqual(await sample(custom, [[20, 20], [20, 60]]), [[0, 255, 0, 255], [0, 0, 255, 255]]);
});

test('built-in bars scale with the logical width and an explicit height resizes the controls', async () => {
  const panel = (width: number) => paint(() => {}, { size: [width, 100], duration: 1 });
  for (const [style, height] of [['mac', 32], ['windows', 34], ['gnome', 42]] as const) {
    assert.equal(windowChrome(panel(1440), style).size!.height, 100 + height);
    assert.equal(windowChrome(panel(2880), style).size!.height, 100 + height * 2);
    assert.equal(windowChrome(panel(1920), style).size!.height % 2, 0);
  }
  for (const bar of [windowChrome(panel(2880)), windowChrome(panel(720), { height: 64 })]) {
    assert.equal(bar.size!.height, 164);
    const [red, yellow, green] = await sample(bar, [[32, 32], [72, 32], [112, 32]]);
    assert.deepEqual(red, [255, 95, 87, 255]);
    assert.deepEqual(yellow, [254, 188, 46, 255]);
    assert.deepEqual(green, [40, 200, 64, 255]);
  }
});

test('the T3 camera moves the mac controls and cropped app together', async () => {
  const { default: t3Demo } = await import('../../../examples/desktop.ts');
  const markers = { open: 4, terminal: 6, changes: 12, code: 15, wide: 18 };
  // Replace the X11 take with a green mark 16 units below the original title bar.
  const scene = t3Demo({ take: {
    kind: 'desktop', size: { width: 1440, height: 900 }, duration: 20, markers,
    moments: [], pointerAt: () => undefined, marker: name => () => markers[name as keyof typeof markers],
    draw(ctx) {
      ctx.fillStyle = '#00ff00';
      ctx.fillRect(10, 62, 12, 12);
    }
  } });
  const red = [255, 95, 87, 255], green = [0, 255, 0, 255];
  assert.deepEqual(await sample(scene, [[256, 150], [256, 182]], 0), [red, green]);
  // At 1.4 s the window has panned left and the distance should grow from 32 to 40.
  const [control, marker, oldControl] = await sample(scene, [[80, 146], [80, 186], [256, 150]], 14);
  assert.deepEqual(control, red);
  assert.deepEqual(marker, green);
  assert.notDeepEqual(oldControl, red);
});

const app = { command: '/bin/sh', args: ['-c', 'exec xev -name Events >events'], windowTitle: '^Events$', viewport: [260, 160] } as const;

test('slow hover, selection and text paints stay on the scripted input frames', async () => {
  const frames: number[][] = [];
  const controller = new AbortController();
  let visible = 0, pending = 0, polls = 0;
  const display = {
    home: '', file: '', signal: controller.signal,
    async input(action: string, ...args: string[]) {
      if (action === 'mousedown') return;
      polls = 0;
      pending = action === 'mousemove' ? Number(args[0]) : action === 'mouseup' ? 100 : args.at(-1)!.charCodeAt(0);
    }
  };
  // A delayed display. Only the third read sees each new state.
  const demo = new DesktopDemo(display, {
    pixel() {
      if (++polls === 3) visible = pending;
      return [visible, 0, 0];
    }
  }, { width: 100, height: 100 }, 100, 1, async p => { frames.push([p.x, visible]); }, 0);
  const red = () => demo.pixel([0, 0])[0];
  await demo.click([40, 20], {
    duration: 0.02, ease: t => t, before: 0, hold: 0.01, after: 0.01,
    hover: point => red() === point.x, ready: () => red() === 100
  });
  await demo.type('ab', { perChar: 0.01, jitter: 0, ready: async (key, i) => {
    assert.equal(demo.time, (4 + i) / 100);
    return red() === key.charCodeAt(0);
  } });
  await demo.press('Enter', { after: 0.01, ready: () => red() === 'R'.charCodeAt(0) });
  assert.deepEqual(frames, [[20, 20], [40, 40], [40, 40], [40, 100], [40, 97], [40, 98], [40, 82]]);
  assert.deepEqual(demo.moments.map(m => m.time), [0.02, 0.04, 0.05, 0.06]);
  assert.equal(demo.time, 0.07);
  const waiting = demo.press('Escape', { ready: () => false });
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.throws(() => desktop({ ...app, name: 'bad', settle: -1, play() {} }), /settle/);
});

test('records real X11 input, markers and a pointer, then replays without launching anything', { skip }, async () => {
  let plays = 0, home = '';
  const script: DesktopOptions = {
    ...app, name: 'events', pixelRatio: 2, cache: true, pointer: [0.5, 0.5],
    setup(path) { home = path; },
    async prepare(stage) {
      assert.equal(stage.home, home);
      await stage.until(() => stage.pixel([200, 100])[0] === 255, { timeout: 3 });
      await stage.press('Escape', { after: 0 });
    },
    async play(demo) {
      plays++;
      await demo.pause(0.2);
      demo.mark('start');
      await demo.click([100, 98], { duration: 0.2, before: 0.1, hold: 0.1, after: 0.1 });
      await demo.type('hi-', { perChar: 0.1, jitter: 0 });
      await demo.press('Control+j', { after: 0.2 });
      await demo.drag([100, 98], [120, 98], { duration: 0.2 });
      await demo.scroll(-1, { duration: 0.1 });
      demo.showPointer(false);
      await demo.pause(0.2);
      const events = readFileSync(join(home, 'events'), 'utf8');
      assert.match(events, /ButtonPress event[^]*root:\(200,196\)/);
      assert.match(events, /keysym 0x68, h\)/);
      assert.match(events, /keysym 0x2d, minus\)/);
      assert.match(events, /state 0x4, keycode \d+ \(keysym 0x6a, j\)/);
      assert.match(events, /button 4,/);
    }
  };
  const take = desktop(script);
  assert.equal(take.pointerAt(0), undefined);
  const screen = layer(windowChrome(take), { start: 0.3 });
  const start = timeOf(screen, take.marker('start'));
  const renderer = await createRenderer(composition({ size: [300, 240], layers: [screen] }), options);
  try {
    assert.equal(start(), 0.5);
    assert.equal(existsSync(home), false);
    assert.equal(take.duration, 2);
    assert.equal(take.moments[0].time, 0.5);
    assert.deepEqual(take.moments.map(m => m.key ?? m.type), ['click', 'h', 'i', '-', 'Control+j', 'click']);
    assert.deepEqual(take.pointerAt(0.6), { x: 100, y: 98, shown: true });
    assert.deepEqual(take.pointerAt(100), { x: 120, y: 98, shown: false });
    assert.equal(take.store?.meta.width, 520);
    assert.throws(take.marker('missing'), /no marker/);
    await assert.rejects(createRenderer(desktop(script), options), /distinct name/);
  } finally { await renderer.close(); }
  const cached = desktop(script);
  const [tip] = await sample(cached, [[134, 89]], 0);
  assert.ok(tip[0] < 80, 'the vector cursor is visible');
  assert.deepEqual(cached.moments, take.moments);
  assert.equal(plays, 1);
  const replay = desktop({ ...script, cursor: false, command: '/does/not/exist' });
  const reader = await createRenderer(replay, { ...options, reuse: true });
  try {
    await reader.frame(12);
    const frame = await reader.frame(0);
    assert.equal(frame.ctx.getImageData(134, 89, 1, 1).data[0], 255);
    assert.equal(replay.marker('start')(), 0.2);
  } finally { await reader.close(); }
});

test('aborts, timeouts, startup failures and empty takes clean up without replacing good footage', { skip }, async () => {
  let home = '', cleanups = 0;
  const base: DesktopOptions = {
    ...app, name: 'failure',
    setup(path) { home = path; },
    teardown(path) {
      assert.equal(path, home);
      assert.ok(existsSync(path));
      cleanups++;
    },
    play: demo => demo.pause(0.2)
  };
  const good = desktop(base);
  await sample(good, []);
  assert.equal(cleanups, 1);
  const { dir } = good.store!;
  const meta = readStore(dir)!;
  const controller = new AbortController();
  for (const [change, expected] of [
    [{ command: '/no/such/command' }, /could not start/],
    [{ windowTitle: '^wrong$', startupTimeout: 0.2 }, /no visible window/],
    [{ command: '/bin/false', args: [] }, /exited early/],
    [{ play() {} }, /no frames/],
    [{ maxDuration: 0.1 }, /maxDuration/],
    [{ async play(demo) { setTimeout(() => controller.abort(new Error('cancelled')), 50); await demo.pause(4); } }, /cancelled/]
  ] as [Partial<DesktopOptions>, RegExp][]) {
    const before: number = cleanups;
    await assert.rejects(createRenderer(desktop({ ...base, ...change }), { ...options, signal: controller.signal }), expected);
    assert.equal(cleanups, before + 1);
    assert.equal(existsSync(home), false);
    assert.deepEqual(readStore(dir), meta);
    assert.equal(readdirSync(join(cacheDir, 'desktop')).some(name => name.includes('.part-')), false);
  }
});
