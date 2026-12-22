import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { assetPath, fetchAsset, fetchAssets, TenvideoError } from '../src/index.ts';

const cacheDir = mkdtempSync(join(tmpdir(), 'tenvideo-assets-'));
after(() => rmSync(cacheDir, { recursive: true, force: true }));
const digest = (data: string) => createHash('sha256').update(data).digest('hex');

test('one download for concurrent renders, with offline reuse and repair of a damaged file', async t => {
  const url = 'https://example.org/v1/animal.glb?download=1';
  const options = { cacheDir, sha256: digest('model') };
  const get = t.mock.method(globalThis, 'fetch', async () => new Response('model'));
  const file = assetPath(url, options);
  assert.equal(existsSync(file), false);
  assert.equal(basename(file), 'animal.glb');
  assert.notEqual(assetPath(url, { cacheDir }), file);
  assert.deepEqual(await Promise.all([fetchAsset(url, options), fetchAsset(new URL(url), options)]), [file, file]);
  assert.equal(await fetchAsset(url, options), file);
  assert.equal(get.mock.callCount(), 1);
  writeFileSync(file, 'wrong');
  await fetchAsset(url, options);
  assert.equal(get.mock.callCount(), 2);
  assert.equal(readFileSync(file, 'utf8'), 'model');
});

test('failed, partial and incorrect downloads leave no files and can be retried', async t => {
  const url = 'https://example.org/v1/Brand.otf';
  const options = { cacheDir, sha256: digest('font') };
  const dir = dirname(assetPath(url, options));
  const replies = [new Response(null, { status: 404 }), new Response('font', { headers: { 'content-length': '42' } }), new Response('oops'), new Response('font')];
  t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  for (const reason of [/404/, /incomplete download/, /SHA-256 mismatch/]) {
    await assert.rejects(fetchAsset(url, options), error => error instanceof TenvideoError && reason.test(error.message));
    assert.deepEqual(readdirSync(dir), []);
  }
  assert.equal(readFileSync(await fetchAsset(url, options), 'utf8'), 'font');
});

test('a model directory keeps related files together, and versions apart', async t => {
  const base = 'https://github.com/example/models/releases/download/v1';
  const files = { 'model.json': digest('{}'), 'matte.onnx': digest('weights') };
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    urls.push(url.href);
    return new Response(url.pathname.endsWith('.json') ? '{}' : 'weights');
  });
  await assert.rejects(fetchAssets(base, { ...files, '../escape': digest('oops') }, { cacheDir }), /plain file name/);
  await assert.rejects(fetchAssets(base, { ...files, 'other.onnx': 'invalid' }, { cacheDir }), /SHA-256/);
  await assert.rejects(fetchAsset('file:///tmp/example', { cacheDir }), /http or https/);
  assert.deepEqual(urls, []);
  const folder = await fetchAssets(base, files, { cacheDir });
  assert.deepEqual(readdirSync(folder).sort(), ['matte.onnx', 'model.json']);
  assert.equal(await fetchAssets(base + '/', { 'matte.onnx': files['matte.onnx'], 'model.json': files['model.json'] }, { cacheDir }), folder);
  assert.deepEqual(urls, [base + '/matte.onnx', base + '/model.json']);
  assert.notEqual(await fetchAssets(base + '-2', files, { cacheDir }), folder);
});
