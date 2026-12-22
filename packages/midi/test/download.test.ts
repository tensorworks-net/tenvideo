import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('a fresh install only fetches the default recordings when asked to play them', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tenvideo-soundfont-'));
  const previous = process.env.TENVIDEO_CACHE;
  process.env.TENVIDEO_CACHE = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.TENVIDEO_CACHE;
    else process.env.TENVIDEO_CACHE = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const get = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const { bundledSoundfont, configureMidi, loadSoundfont, midiSong, soundfontPresets } = await import('../src/index.ts');
  const score = { tracks: [{ instrument: 'Celli Tremolo', play: 'C3' }] };
  const song = midiSong(score);
  assert.ok(soundfontPresets().length > 250);
  assert.deepEqual(song.tracks[0].patch, { program: 44, bank: 40 });
  assert.ok(song.midi().length > 0);
  assert.throws(() => loadSoundfont(), /await ensureSoundfont/);
  const custom = join(dir, 'missing.sf2');
  await assert.rejects(async () => midiSong(score, { soundfont: custom }).render(), /no soundfont/);
  assert.equal(get.mock.callCount(), 0);
  await assert.rejects(song.render(), /offline.*ensureSoundfont.*configureMidi/);
  assert.equal(get.mock.callCount(), 1);
  assert.equal(existsSync(bundledSoundfont), false);
  configureMidi({ soundfont: custom });
  await assert.rejects(midiSong({ tracks: [{ play: 'C4' }] }).render(), /no soundfont/);
  assert.equal(get.mock.callCount(), 1);
});
