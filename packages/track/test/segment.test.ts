import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileProject, createRenderer, silentLogger } from '@tensorworks-net/tenvideo';
import { objectDefinition, projectDefinitions, setParameter, type VideoProject } from '@tensorworks-net/tenvideo/project';
import { subjectDefinition } from '@tensorworks-net/tenvideo-track/project';
import { loadTrack, objectScript, subjectScript, useTracker } from '../src/index.ts';

test('the subject editor drives a tracking request, a mask and a restyled outline', async () => {
  const definitions = [...projectDefinitions, subjectDefinition];
  const project: VideoProject = {
    version: 1, width: 320, height: 180, fps: 30, duration: 2,
    assets: [{ id: 'skater', kind: 'video' }],
    tracks: [{ id: 'effects', segments: [{
      id: 'person', script: 'subject', start: 0, duration: 2,
      values: { asset: 'skater', subject: [467, 123, 617, 490], effect: 'mask', trim: 1, at: 0.5 }
    }] }]
  };
  assert.throws(() => setParameter(project, definitions, 'person', 'subject', [4, 1, 2, 3]), /subject/);
  const kept = loadTrack(join(import.meta.dirname, '../../../examples/assets/skater.track'));
  const script = subjectScript(async (file, request) => {
    assert.equal(file, 'resolved.webm');
    assert.deepEqual(request, { box: [467, 123, 617, 490], from: 1, to: 3, at: 1.5 });
    return kept;
  });
  async function draw(input: VideoProject) {
    const comp = await compileProject(input, { scripts: [script], resolveAsset: () => 'resolved.webm' });
    const renderer = await createRenderer(comp, { log: silentLogger });
    try {
      const { ctx } = await renderer.frame(15);
      return ctx.getImageData(0, 0, 320, 180).data.filter((value, i) => i % 4 === 3 && value > 0).length;
    } finally { await renderer.close(); }
  }
  const mask = await draw(project);
  const line = await draw(setParameter(project, definitions, 'person', 'effect', 'outline'));
  assert.ok(mask > line && line > 0);
});

test('a video has its effect on the object pointed out in it, wherever the clip has been trimmed to', async () => {
  const definitions = [...projectDefinitions, objectDefinition];
  const examples = join(import.meta.dirname, '../../../examples/assets');
  const kept = loadTrack(join(examples, 'skater.track'));
  const base: VideoProject = {
    version: 1, width: 320, height: 180, fps: 30, duration: 1,
    assets: [{ id: 'rink', kind: 'video' }],
    tracks: [{ id: 'picture', segments: [{ id: 'jump', script: 'object', start: 0, duration: 1, values: { asset: 'rink', fit: 'contain', trim: 2, speed: 2, volume: 0 } }] }]
  };
  const target = { at: 0.5, box: [467, 123, 617, 490] };
  for (const bad of [{ ...target, at: -1 }, { ...target, box: [4, 1, 2, 3] }, { ...target, outline: [[1, 2, 3]] }, 'skater'])
    assert.throws(() => setParameter(base, definitions, 'jump', 'target', bad), /target/);
  const asked: unknown[] = [];
  assert.deepEqual(objectScript.definition, objectDefinition);
  useTracker(async (_file, request) => { asked.push(request); return kept; });
  async function draw(input: VideoProject) {
    const comp = await compileProject(input, { scripts: [objectScript], resolveAsset: () => join(examples, 'skater.webm') });
    const renderer = await createRenderer(comp, { log: silentLogger });
    try { return (await renderer.frame(5)).ctx.getImageData(0, 0, 320, 180).data; } finally { await renderer.close(); }
  }
  const plain = await draw(base);
  assert.deepEqual(asked, []);
  const picked = setParameter(base, definitions, 'jump', 'target', target);
  const [outlined, spotlit, cut] = await Promise.all(['outline', 'spotlight', 'cutout'].map(effect => draw(setParameter(picked, definitions, 'jump', 'effect', effect))));
  assert.deepEqual(asked[0], { box: target.box, at: 0.5, from: 0.5, to: 4 });
  const changed = (data: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - plain[i]) + Math.abs(data[i + 1] - plain[i + 1]) + Math.abs(data[i + 2] - plain[i + 2]) > 24) n++; return n / (320 * 180); };
  // (a line round the skater, then all but the skater, a small part of the picture)
  assert.ok(changed(outlined) > 0.001 && changed(outlined) < 0.05, `outline ${changed(outlined)}`);
  assert.ok(changed(spotlit) > 0.6, `spotlight ${changed(spotlit)}`);
  assert.ok(changed(cut) > 0.6, `cutout ${changed(cut)}`);
  useTracker();
});
