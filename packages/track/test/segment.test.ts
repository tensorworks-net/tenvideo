import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileProject, createRenderer, silentLogger } from '@tensorworks-net/tenvideo';
import { projectDefinitions, setParameter, type VideoProject } from '@tensorworks-net/tenvideo/project';
import { subjectDefinition } from '@tensorworks-net/tenvideo-track/project';
import { loadTrack, subjectScript } from '../src/index.ts';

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
