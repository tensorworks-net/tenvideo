// A video made in parts and joined: every frame there, at its time, the same pictures and the same sound as in one go.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { audio, composition, joinParts, layer, mp4, planParts, probe, prores, renderPart, renderSound, render, silentLogger, webm, type OutputFormat } from '../src/index.ts';
import { busy } from './fixtures/busy.ts';
import { noFfmpeg } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-parts-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const shared = { log: silentLogger, cacheDir: join(dir, 'cache') };

test('parts cover every frame once and begin at key frames', () => {
  assert.deepEqual(planParts({ frames: 300, fps: 30, parts: 1 }), [[0, 299]]);
  assert.deepEqual(planParts({ frames: 300, fps: 30, parts: 2 }), [[0, 119], [120, 299]]);
  assert.deepEqual(planParts({ frames: 50, fps: 30, parts: 4 }), [[0, 49]], 'too short to share');
  for (const [frames, fps, parts, shortest] of [[1, 24, 9, 2], [7201, 59.94, 7, 2], [1000, 25, 40, 2], [5000, 30, 12, 10]]) {
    const plan = planParts({ frames, fps, parts, shortest });
    assert.equal(plan[0][0], 0);
    assert.equal(plan.at(-1)![1], frames - 1);
    plan.slice(1).forEach(([first], i) => {
      assert.equal(first, plan[i][1] + 1);
      assert.equal(first % Math.round(fps * 2), 0);
    });
    assert.ok(plan.length <= parts);
    if (plan.length > 1) assert.ok(plan.slice(0, -1).every(([first, last]) => (last - first + 1) / fps >= shortest - 0.1));
  }
  assert.throws(() => planParts({ frames: 10, fps: 30, parts: 0 }), /whole number/);
});

const raw = (file: string, args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, ...args, '-'], { maxBuffer: 1 << 30 });
// the worst frame's mean error between two videos, over their brightness
function difference(a: string, b: string): number {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'psnr=stats_file=-', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return Math.min(...[...out.stdout.matchAll(/psnr_y:(\S+)/g)].map(match => match[1] === 'inf' ? 100 : Number(match[1])));
}

for (const [name, format, fps] of [
  ['H.264', mp4({ encoder: 'software' }), 30], ['H.265 at 29.97', mp4({ codec: 'hevc', encoder: 'software', preset: 'veryfast' }), 30000 / 1001], ['ProRes', prores({ profile: 'hq' }), 25]
] as [string, OutputFormat, number][]) {
  test(`${name}: joined parts are the video made in one go`, { skip: noFfmpeg }, async () => {
    const own = join(dir, name.replace(/\W/g, '')), ext = format.extension, tone = join(dir, 'tone.wav');
    // (a tone that rises all the way through, so a shift in time shows)
    if (!existsSync(tone)) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.4*sin(2*PI*(200*t+40*t*t)):s=48000:d=9', tone]);
    const film = composition({ name: 'film', size: [320, 180], fps, duration: 7.5, layers: [layer(busy({ seconds: 7.5 }), { fit: 'cover' }), layer(audio(tone), { start: 0.3 })] });
    const whole = await render(film, { ...shared, formats: [format], out: join(own, `whole${ext}`) });
    const parts = planParts({ frames: whole.frames, fps, parts: 3 });
    assert.equal(parts.length, 3);
    // (in any order)
    const files = parts.map((_, i) => join(own, `part-${i}${ext}`));
    for (const i of [2, 0, 1]) assert.deepEqual((await renderPart(film, parts[i], { ...shared, format, out: files[i] })).problems, []);
    const sound = await renderSound(film, { ...shared, format, out: join(own, `sound${format.partSound!().extension}`) });
    const { path, info } = await joinParts(files, { format, sound, frames: whole.frames, fps, out: join(own, `joined${ext}`) });
    const one = whole.files[0].info!, joined = probe(path, { countFrames: true });
    assert.deepEqual({ ...joined.video }, { ...one.video });
    assert.deepEqual(info.audio, one.audio);
    assert.ok(Math.abs(joined.duration - one.duration) < 0.03, `${joined.duration} and ${one.duration}`);
    assert.ok(difference(path, whole.files[0].path) > 38, 'the pictures match, frame for frame');
    const [a, b] = [path, whole.files[0].path].map(file => { const bytes = raw(file, ['-vn', '-ac', '1', '-f', 's16le']); return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1); });
    let worst = 0;
    for (let i = 0; i < 48000 * 7.4; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    assert.ok(worst < 200, `the sound is the same, sample for sample (worst ${worst})`);
    // it decodes from end to end without a complaint
    assert.equal(spawnSync('ffmpeg', ['-v', 'warning', '-i', path, '-f', 'null', '-'], { encoding: 'utf8' }).stderr, '');
  });
}

test('what cannot be joined is refused, and nothing is left behind', { skip: noFfmpeg }, async () => {
  const film = busy({ seconds: 4 }), format = mp4({ encoder: 'software' });
  const make = (name: string, part: [number, number], other = format) => renderPart(film, part, { ...shared, format: other, out: join(dir, name) });
  await make('a.mp4', [0, 59]); await make('b.mp4', [60, 119]); await make('c.mp4', [60, 119], mp4({ encoder: 'software', chroma: '4:4:4' }));
  const out = join(dir, 'refused.mp4');
  await assert.rejects(joinParts([join(dir, 'a.mp4'), join(dir, 'c.mp4')], { out, frames: 120, fps: 30 }), /not encoded as/);
  await assert.rejects(joinParts([join(dir, 'a.mp4')], { out, frames: 120, fps: 30 }), /60 frames, not 120/);
  await assert.rejects(joinParts([], { out, frames: 120, fps: 30 }), /no parts/);
  assert.equal(existsSync(out), false);
  await assert.rejects(async () => renderPart(film, [0, 59], { ...shared, format: webm() }), /cannot be made in parts/);
  assert.equal(await renderSound(film, { ...shared, out: join(dir, 'none.m4a') }), undefined, 'a silent film has no sound file');
});

test('the command line renders parts and joins them', { skip: noFfmpeg }, () => {
  const cli = (...args: string[]) => {
    const run = spawnSync(process.execPath, ['--conditions=source', fileURLToPath(new URL('../src/cli.ts', import.meta.url)), ...args], { encoding: 'utf8', cwd: dir });
    return { code: run.status, text: run.stdout + run.stderr };
  };
  const file = fileURLToPath(new URL('./fixtures/busy.ts', import.meta.url)), film = ['render', file, '--set', 'seconds=4', '-j', '1'];
  for (const n of [1, 2]) assert.equal(cli(...film, '--part', `${n}/2`, '-o', `cli-${n}.mp4`).code, 0);
  assert.match(cli(...film, '--part', 'sound').text, /no sound/);
  assert.match(cli(...film, '--part', '3/2').text, /--part is/);
  assert.match(cli(...film, '--part', '3/3').text, /makes 2 parts/);
  const joined = cli('join', 'cli-1.mp4', 'cli-2.mp4', '-o', 'cli.mp4');
  assert.equal(joined.code, 0, joined.text);
  assert.equal(probe(join(dir, 'cli.mp4'), { countFrames: true }).video!.frames, 120);
});
