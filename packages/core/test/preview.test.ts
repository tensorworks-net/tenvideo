// The live preview: its page, its state, frames as JPEG, switching compositions and options, and reloading when
// the module or a file it imports changes (including a change that breaks it, and the one that mends it).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createCanvas, loadImage, optionFields, silentLogger, startPreview, type PreviewState } from '../src/index.ts';
import { near } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-preview-'));
after(() => rmSync(dir, { recursive: true, force: true }));
// (the module lives outside the workspace: its import of '@tensorworks-net/tenvideo' is pointed at this checkout)
mkdirSync(join(dir, 'node_modules', '@tensorworks-net'), { recursive: true });
execFileSync('ln', ['-sfn', join(import.meta.dirname, '..'), join(dir, 'node_modules', '@tensorworks-net', 'tenvideo')]);

const colourFile = join(dir, 'colour.ts'), file = join(dir, 'film.ts');
writeFileSync(colourFile, `export const colour = '#ff0000';\n`);
writeFileSync(file, `import { composition, paint, solid } from '@tensorworks-net/tenvideo';
import { colour } from './colour.ts';
export default composition({ size: [64, 36], fps: 10, duration: 2, layers: [solid(colour), paint((ctx, frame) => { ctx.fillStyle = '#fff'; ctx.fillRect(frame.frame * 2, 0, 2, 36); })] });
export function card({ background = '#0000ff', seconds = 1, words = 'Hello, there' }: { background?: string; seconds?: number; words?: string } = {}) {
  return composition({ name: 'card', size: [32, 32], fps: 5, duration: seconds, layers: [solid(background)] });
}
export const helper = (amount = 1) => amount * 2;
`);

const middle = async (bytes: ArrayBuffer, x = 40, y = 18) => {
  const picture = await loadImage(Buffer.from(bytes)), canvas = createCanvas(picture.width, picture.height), ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0);
  return { size: [picture.width, picture.height], at: [...ctx.getImageData(x, y, 1, 1).data] as [number, number, number, number] };
};

test('the preview serves its page, the state, and frames, and follows the files', async () => {
  const preview = await startPreview({ file, port: 0, log: silentLogger, scale: 1 });
  try {
    const get = (path: string) => fetch(new URL(path, preview.url));
    const state = async () => (await (await get('/state')).json()) as PreviewState;
    const frame = async (query: string) => { const reply = await get(`/frame?${query}`); assert.equal(reply.status, 200, await reply.clone().text()); assert.equal(reply.headers.get('content-type'), 'image/jpeg'); return reply.arrayBuffer(); };
    // wait for the server to have loaded the module again
    const settled = async (after: number) => {
      for (let i = 0; i < 100; i++) { const now = await state(); if (now.version > after && now.status !== 'loading') return now; await new Promise(resolve => setTimeout(resolve, 100)); }
      throw new Error('the preview did not reload');
    };

    assert.match(await (await get('/')).text(), /<title>Tenvideo preview<\/title>/);
    const first = await state();
    assert.equal(first.status, 'ready', first.error);
    assert.deepEqual(first.state!.compositions.map(entry => entry.name), ['default', 'card'], 'compositions only, not the helper');
    assert.deepEqual(first.state!.compositions[1].fields, [{ name: 'background', value: '#0000ff' }, { name: 'seconds', value: '1' }, { name: 'words', value: 'Hello, there' }]);
    assert.deepEqual([first.state!.current.frames, first.state!.current.fps, first.state!.current.width], [20, 10, 64]);
    assert.ok(first.state!.current.tree.some(line => /\[solid\]/.test(line)));

    let picture = await middle(await frame('n=5&q=90'));
    assert.deepEqual(picture.size, [64, 36]);
    near(picture.at, [255, 0, 0, 255], 24, 'red');
    near((await middle(await frame('n=5&q=90'), 11, 18)).at, [255, 255, 255, 255], 30, 'frame 5 has its bar at x = 10');
    assert.deepEqual((await middle(await frame('n=5&scale=0.5'))).size, [32, 18], 'at half scale');
    assert.equal((await get('/frame?n=1&scale=9')).status, 400);

    // another composition, with options
    const chosen = await (await fetch(new URL('/select', preview.url), { method: 'POST', body: JSON.stringify({ comp: 'card', set: ['background=#00ff00', 'seconds=2'] }) })).json() as PreviewState;
    assert.equal(chosen.status, 'ready', chosen.error);
    assert.deepEqual([chosen.state!.current.frames, chosen.state!.current.options], [10, { background: '#00ff00', seconds: 2 }]);
    near((await middle(await frame('n=0&scale=1'), 16, 16)).at, [0, 255, 0, 255], 24, 'green');
    await fetch(new URL('/select', preview.url), { method: 'POST', body: JSON.stringify({ comp: 'default' }) });

    // a file the module imports changes: the preview loads it again, in a new process
    let version = (await state()).version;
    writeFileSync(colourFile, `export const colour = '#ffff00';\n`);
    let now = await settled(version);
    assert.equal(now.status, 'ready', now.error);
    near((await middle(await frame('n=0&scale=1'))).at, [255, 255, 0, 255], 24, 'yellow after the change');

    // a change that breaks it is shown, and the change that mends it brings it back
    version = now.version;
    writeFileSync(colourFile, `export const colour = ;\n`);
    now = await settled(version);
    assert.equal(now.status, 'error');
    assert.match(now.error!, /SyntaxError|Unexpected token|Expression expected/i);
    assert.equal((await get('/frame?n=0')).status, 503);
    version = now.version;
    writeFileSync(colourFile, `export const colour = '#00ffff';\n`);
    now = await settled(version);
    assert.equal(now.status, 'ready', now.error);
    near((await middle(await frame('n=0&scale=1'))).at, [0, 255, 255, 255], 24, 'cyan once mended');

    // the page hears of reloads as they happen
    const events = await get('/events');
    const reader = events.body!.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: state\ndata: \{"version":\d+,"status":"ready"\}/);
    await reader.cancel();
  } finally {
    await preview.close();
  }
});

test('the options a function takes are read from its code', () => {
  function film({ title = 'Launch day', colors = ['#0f172a', "#312e81"], seconds = 3, look = { size: [64, 36] }, renamed: inner = 2, tween = (t = 0) => t * 2, plain }: Record<string, any> = {}) { return [title, colors, seconds, look, inner, tween, plain]; }
  assert.deepEqual(optionFields(film), [
    { name: 'title', value: 'Launch day' },
    { name: 'colors', value: '["#0f172a","#312e81"]' },
    { name: 'seconds', value: '3' },
    { name: 'look', value: '{"size":[64,36]}' },
    { name: 'renamed', value: '2' },
    { name: 'tween', code: '(t = 0) => t * 2' },
    { name: 'plain' }
  ]);
  assert.deepEqual(optionFields((options: unknown) => options), []);
  assert.deepEqual(optionFields(() => 1), []);
});
