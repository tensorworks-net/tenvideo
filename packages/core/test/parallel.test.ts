// Rendering on several threads: the same frames, byte for byte, as on one; frames back in order; errors from a
// worker; the cache made once, not once per worker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultConcurrency, planChunks, probe, render, silentLogger, type OutputFormat, type RenderOptions } from '../src/index.ts';
import { busy } from './fixtures/busy.ts';
import { noFfmpeg } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-parallel-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const module = fileURLToPath(new URL('./fixtures/busy.ts', import.meta.url));

// a format that keeps a hash of every frame it is given, in the order given
function hashes(alpha = false): OutputFormat & { seen: string[] } {
  const seen: string[] = [];
  return {
    name: alpha ? 'hashes-alpha' : 'hashes', extension: '.hash', alpha, even: false, description: 'frame hashes', seen,
    open: path => ({ path, async write(pixels) { seen.push(createHash('sha1').update(pixels).digest('hex')); }, async finish() {}, abort() {} })
  };
}
const frames = async (input: Parameters<typeof render>[0], options: RenderOptions & { alpha?: boolean }) => {
  const format = hashes(options.alpha);
  const result = await render(input, { log: silentLogger, verify: false, cacheDir: join(dir, 'cache'), out: join(dir, 'x.hash'), ...options, formats: [format] });
  return { seen: format.seen, result };
};

test('several threads draw the same frames as one, in order', { skip: noFfmpeg }, async () => {
  const one = await frames({ module, options: { seconds: 1.5 } }, { concurrency: 1 });
  const three = await frames({ module, options: { seconds: 1.5 } }, { concurrency: 3 });
  assert.equal(one.result.workers, 1);
  assert.equal(three.result.workers, 3);
  assert.equal(three.seen.length, 45);
  assert.equal(new Set(one.seen).size, 45, 'every frame differs, so the order shows');
  assert.deepEqual(three.seen, one.seen);
  // the composition object itself, drawn here, is the same again
  assert.deepEqual((await frames(busy({ seconds: 1.5 }), {})).seen, one.seen);
});

test('transparent frames, a stretch, and small runs come out the same', { skip: noFfmpeg }, async () => {
  const one = await frames({ module, export: 'clear' }, { alpha: true });
  const four = await frames({ module, export: 'clear' }, { alpha: true, concurrency: 4 });
  assert.deepEqual(four.seen, one.seen);
  const stretch = await frames({ module, export: 'clear' }, { alpha: true, concurrency: 2, frameRange: [5, 17] });
  assert.deepEqual(stretch.seen, one.seen.slice(5, 18));
  const seconds = await frames({ module, export: 'clear' }, { alpha: true, concurrency: 2, range: [0.25, 0.5] });
  assert.deepEqual(seconds.seen, one.seen.slice(7, 15));
});

test('a real file from several threads is the file from one', { skip: noFfmpeg }, async () => {
  const options = { log: silentLogger, cacheDir: join(dir, 'cache') };
  const a = await render({ module, options: { seconds: 1 } }, { ...options, out: join(dir, 'one'), concurrency: 1 });
  const b = await render({ module, options: { seconds: 1 } }, { ...options, out: join(dir, 'two'), concurrency: 3 });
  assert.deepEqual(b.problems, []);
  const same = (x: string, y: string) => createHash('sha1').update(readFileSync(x)).digest('hex') === createHash('sha1').update(readFileSync(y)).digest('hex');
  assert.ok(same(a.files[0].path, b.files[0].path), 'the two MP4s are the same bytes');
});

test('a worker that fails stops the render and says why', { skip: noFfmpeg }, async () => {
  await assert.rejects(frames({ module, export: 'broken' }, { concurrency: 2 }), /frame 7 cannot be drawn/);
  await assert.rejects(frames({ module, export: 'differs' }, { concurrency: 2 }), /came out differently in a worker/);
  await assert.rejects(frames({ module, export: 'nothing' }, { concurrency: 2 }), /has no export named "nothing" \(it exports: .*busy/);
  // a composition object cannot be loaded by another thread: asked for threads, that is said; on auto, it draws here
  await assert.rejects(frames(busy({ seconds: 2 }), { concurrency: 2 }), /needs the composition as a module/);
  assert.equal((await frames(busy({ seconds: 2 }), { concurrency: 'auto' })).result.workers, 1);
  await assert.rejects(frames({ module }, { concurrency: 0 }), /concurrency is a whole number/);
});

test('what bakes into the cache is made once, by the main thread', { skip: noFfmpeg }, async () => {
  const cacheDir = join(dir, 'baked-cache');
  const one = await frames({ module, export: 'baked' }, { cacheDir, concurrency: 1 });
  const three = await frames({ module, export: 'baked' }, { cacheDir, concurrency: 3 });
  assert.deepEqual(three.seen, one.seen);
  // (made again by each render, as a recording is without --reuse, but only on the main thread: thread 0)
  assert.deepEqual(readFileSync(join(cacheDir, 'baked', 'made.log'), 'utf8').trim().split('\n'), ['made on thread 0', 'made on thread 0']);
});

test('how many threads, and how the frames are shared out', () => {
  const big = defaultConcurrency({ frames: 10_000, frameBytes: 1920 * 1080 * 4 });
  assert.ok(big >= 1 && big <= 16);
  assert.equal(defaultConcurrency({ frames: 20, frameBytes: 1000 }), 1, 'a short render stays on one thread');
  // (there is not room for a large video's decoder on every thread)
  assert.equal(defaultConcurrency({ frames: 10_000, frameBytes: 1920 * 1080 * 4, held: 1e12 }), 1);
  for (const [workers, frames, fps] of [[4, 300, 30], [8, 3600, 60], [2, 3, 30], [16, 100, 24]]) {
    const { chunk, window } = planChunks({ workers, frames, frameBytes: 1920 * 1080 * 4, fps });
    assert.ok(chunk >= 1 && chunk <= Math.ceil(fps), `runs of at most a second (${chunk})`);
    assert.ok(window >= chunk * workers, 'room for every worker to have a run');
  }
  assert.ok(planChunks({ workers: 4, frames: 1000, frameBytes: 3840 * 2160 * 4, fps: 30 }).window * 3840 * 2160 * 4 <= 1.2 * (1 << 30) + 3840 * 2160 * 4 * 8, 'about a gigabyte of 4K frames waiting at most');
});

test('the command line: threads, --props, --frames, list, and options no format takes', { skip: noFfmpeg }, () => {
  const cli = join(import.meta.dirname, '..', 'src', 'cli.ts');
  const run = (...args: string[]) => spawnSync(process.execPath, ['--conditions=source', cli, ...args], { encoding: 'utf8', cwd: dir });
  const props = join(dir, 'props.json');
  writeFileSync(props, JSON.stringify({ seconds: 3, words: 'From a file', size: [64, 36] }));
  const out = join(dir, 'cli.mp4');
  const made = run('render', module, '--props', props, '--set', 'seconds=1', '--frames', '5-14', '-j', '2', '-o', out);
  assert.equal(made.status, 0, made.stderr);
  assert.match(made.stderr, /64×36 at 30 fps, 0\.33s \(10 frames\), on 2 threads/, '--set over --props, and the frames asked for');
  assert.equal(probe(out, { countFrames: true }).video!.frames, 10);
  const master = join(dir, 'master.mov');
  const high = run('render', module, '--profile', 'master', '--props', props, '--frames', '0-1', '-j', '2', '-o', master);
  assert.equal(high.status, 0, high.stderr);
  assert.match(high.stderr, /supersampled 4×/);
  assert.equal(probe(master).video?.codec, 'prores');
  const custom = run('render', module, '--profile', 'production', '-f', 'mp4', '--supersample', '1', '--frames', '0', '-o', out);
  assert.equal(custom.status, 0, custom.stderr);
  assert.doesNotMatch(custom.stderr, /supersampled/);
  assert.equal(probe(out).video?.codec, 'h264');
  assert.match(run('render', module, '--profile', 'unknown').stderr, /--profile/);
  assert.match(run('render', module, '--profile', 'production', '--preview').stderr, /preview mode/);
  const listed = run('list', module);
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /^default\s+320×180\s+30 fps\s+2\.00s\s+60 frames\s+function of size, seconds, fps, words, count, background/m);
  assert.match(listed.stdout, /^clear\s+320×180/m);
  assert.doesNotMatch(listed.stdout, /^differs.*threads/m);
  assert.match(run('render', module, '-f', 'webm', '--chroma', '444').stderr, /--chroma does not apply to webm/);
  assert.match(run('render', module, '--frames', 'ten').stderr, /--frames takes the first and last frame/);
  assert.match(run('render', module, '-j', 'many').stderr, /--concurrency is a whole number/);
  assert.match(run('render', module, '--props', join(dir, 'missing.json')).stderr, /there is no file/);
  const end = run('still', module, '--at', 'end', '-o', join(dir, 'end.jpg'));
  assert.equal(end.status, 0, end.stderr);
  assert.match(run('still', module, '--at', '9').stderr, /no frame at 9s: busy is 2s long/);
  assert.match(run('formats').stdout, /^av1\s+AV1 MP4/m);
});
