// Fonts from Google Fonts and from URLs: downloaded once, kept in the cache, used offline after that.
// These reach the internet the first time (fonts.googleapis.com and fonts.gstatic.com).
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createCanvas, TenvideoError, fontInfo, googleFont, hasFont, loadFont, registerFont } from '../src/index.ts';

const cache = mkdtempSync(join(tmpdir(), 'fw-fonts-'));
after(() => rmSync(cache, { recursive: true, force: true }));

// fetch replaced for the length of `run`, so that any attempt to use the network fails (and is counted)
let attempts = 0;
async function offline<T>(run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { attempts++; throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND fonts.googleapis.com') }); }) as typeof fetch;
  try { return await run(); } finally { globalThis.fetch = real; }
}

// how much ink a line of text in a family and weight puts down
const inkOf = (family: string, weight: number) => {
  const ctx = createCanvas(500, 60).getContext('2d');
  ctx.font = `${weight} 40px "${family}"`;
  ctx.fillText('Wide words in a font', 5, 45);
  const data = ctx.getImageData(0, 0, 500, 60).data;
  let ink = 0;
  for (let i = 3; i < data.length; i += 4) ink += data[i];
  return ink;
};

test('googleFont downloads a family once, registers its weights, and works offline from the cache', async () => {
  const family = await googleFont('Roboto Slab', { weights: [400, 700], cacheDir: cache });
  assert.equal(family, 'Roboto Slab');
  assert.ok(hasFont('Roboto Slab'), 'registered');
  const files = readdirSync(join(cache, 'fonts', 'google'));
  assert.ok(files.filter(f => f.endsWith('.ttf')).length >= 2 && files.some(f => f.endsWith('.css')), `kept in the cache (${files.join(', ')})`);
  assert.ok(inkOf(family, 700) > inkOf(family, 400) * 1.2, `the bold is its own face (${inkOf(family, 400)}, ${inkOf(family, 700)})`);
  // again, with no network: from the cache, without trying to fetch
  attempts = 0;
  assert.equal(await offline(() => googleFont('Roboto Slab', { weights: [700, 400], cacheDir: cache })), 'Roboto Slab');
  assert.equal(attempts, 0, 'no download was tried');
});

test('googleFont says clearly what is wrong: offline and not cached, or no such family', async () => {
  await assert.rejects(offline(() => googleFont('Lobster', { cacheDir: cache })), (error: Error) => {
    assert.ok(error instanceof TenvideoError);
    assert.match(error.message, /could not download the font "Lobster".*ENOTFOUND.*not in the cache/s);
    return true;
  });
  await assert.rejects(googleFont('No Such Family Anywhere', { cacheDir: cache }), /Google Fonts has no family "No Such Family Anywhere"/);
  await assert.rejects(googleFont('Inter', { weights: [450.5], cacheDir: cache }), /whole numbers/);
});

test('loadFont takes a URL, keeps it, and reads the family name from the file', async () => {
  // a font file's address, from the stylesheet the test above kept
  const css = readdirSync(join(cache, 'fonts', 'google')).filter(f => f.endsWith('.css')).map(f => readFileSync(join(cache, 'fonts', 'google', f), 'utf8')).join('');
  const url = /url\(([^)]+\.ttf)\)/.exec(css)?.[1];
  assert.ok(url, 'a font URL');
  const family = await loadFont(url, undefined, { cacheDir: cache });
  assert.equal(family, 'Roboto Slab', 'named as the file names itself');
  const kept = readdirSync(join(cache, 'fonts', 'url'));
  assert.equal(kept.length, 1);
  assert.equal(fontInfo(readFileSync(join(cache, 'fonts', 'url', kept[0]))).family, 'Roboto Slab');
  // cached: offline is fine; a name given is used
  assert.equal(await offline(() => loadFont(url, 'Slab Again', { cacheDir: cache })), 'Slab Again');
  assert.ok(hasFont('Slab Again'));
  // and from a file path
  assert.equal(await loadFont(join(cache, 'fonts', 'url', kept[0]), 'From A File'), 'From A File');
  await assert.rejects(loadFont(join(cache, 'missing.ttf')), /no font file/);
});

test('registerFont tells the faces of one family apart by the weight each file has', () => {
  const dir = join(cache, 'fonts', 'google');
  const files = readdirSync(dir).filter(f => f.endsWith('.ttf')).map(f => join(dir, f));
  // the bold first: without its weight the canvas would draw whichever came last for every weight
  files.sort((a, b) => (fontInfo(readFileSync(b)).weight ?? 0) - (fontInfo(readFileSync(a)).weight ?? 0));
  for (const file of files) registerFont(file, 'Slab Pair');
  assert.ok(inkOf('Slab Pair', 700) > inkOf('Slab Pair', 400) * 1.2, `${inkOf('Slab Pair', 400)}, ${inkOf('Slab Pair', 700)}`);
});
