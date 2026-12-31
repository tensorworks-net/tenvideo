import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import type { EditorOptions } from '../src/project/editor.ts';
import type { VideoProject } from '../src/project/index.ts';

const skip = existsSync(chromium.executablePath()) ? false : 'Chromium is not installed';
test('an opaque iframe can only edit its own parameter, through its private port', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // Serve the source graph directly. A Node or native dependency here breaks the browser test.
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<body></body>' });
      if (!/^\/(project\/)?[a-z]+\.ts$/.test(path)) return route.abort();
      const source = readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
      await route.fulfill({ contentType: 'text/javascript', body: stripTypeScriptTypes(source) });
    });
    await page.goto('https://editor.test/');
    const result = await page.evaluate(async () => {
      const load = (path: string) => import(path);
      const { mountParameterEditor }: typeof import('../src/project/editor.ts') = await load('/project/editor.ts');
      const { projectDefinitions }: typeof import('../src/project/index.ts') = await load('/project/index.ts');
      const clip = { id: 'a', start: 0, duration: 2, script: 'solid', values: { color: 'blue' } };
      let project: VideoProject = { version: 1, width: 4, height: 4, fps: 10, duration: 3, tracks: [{ id: 'main', segments: [
        clip, { id: 'cut', start: 1, duration: 1, script: 'transition' }, { ...clip, id: 'b', start: 1 }
      ] }] };
      const html = `<script>
        onmessage = ({ ports: [port], data }) => {
          if (data.type !== 'tenvideo:connect') return;
          let isolated = false;
          try { parent.document.body } catch { isolated = true }
          port.onmessage = ({ data: state }) => {
            const {revision, type} = state;
            if (type === 'invalid') {
              port.postMessage({type: 'change', revision, value: [0, 0, 1, 0]});
              port.postMessage({type: 'change', revision, value: 'linear'});
            } else if (revision === 1 && isolated && state.context.at === 1 && state.value === 'linear' && !state.project) {
              parent.postMessage({type: 'change', revision, value: 'easeInQuad'}, '*');
              port.postMessage({type: 'change', revision, value: 'not an easing'});
            } else if (revision === 2) {
              port.postMessage({type: 'change', revision, value: 'easeOutQuad', segment: 'a', parameter: 'color'});
            }
          };
        };
      </script>`;
      let errors = 0;
      const changes: unknown[] = [];
      const done = Promise.withResolvers<void>();
      const options: EditorOptions = {
        definitions: projectDefinitions, documents: new Map([['easing', html]]), segment: 'cut', parameter: 'ease',
        read: () => project, context: () => ({ at: 1 }), onError: () => errors++,
        commit(next) {
          project = next;
          changes.push(next.tracks[0].segments[1].values!.ease);
          if (changes.length === 2) done.resolve();
        }
      };
      const editor = mountParameterEditor(document.body, options);
      await Promise.race([done.promise, new Promise((_, reject) => setTimeout(() => reject(Error('no editor reply')), 3000))]);
      const sandbox = editor.frame.sandbox.value;
      editor.close();
      const color = project.tracks[0].segments[0].values!.color;
      project = { ...project, tracks: [{ id: 'draft', segments: [
        { id: 'new', start: 0, duration: 2, script: 'pick' }
      ] }] };
      const picked = Promise.withResolvers<void>();
      const picker = mountParameterEditor(document.body, {
        ...options, segment: 'new', parameter: 'box',
        definitions: [{ id: 'pick', kind: 'layer', parameters: { box: { type: 'box', editor: 'picker' } } }],
        documents: new Map([['picker', `<script>
          onmessage = ({ ports: [port] }) => {
            port.onmessage = ({ data }) => {
              if (data.value === undefined) port.postMessage({type: 'change', revision: data.revision, value: [0, 0, 4, 4]});
            };
          };
        </script>`]]),
        commit(next) { project = next; picked.resolve(); }
      });
      await Promise.race([picked.promise, new Promise((_, reject) => setTimeout(() => reject(Error('no selection')), 3000))]);
      const box = project.tracks[0].segments[0].values!.box;
      project = { ...project, tracks: [] };
      picker.refresh();
      return { sandbox, changes, errors, color, box, closed: !editor.frame.isConnected && !picker.frame.isConnected };
    });
    assert.deepEqual(result, { sandbox: 'allow-scripts', changes: [[0, 0, 1, 0], 'easeOutQuad'], errors: 1, color: 'blue', box: [0, 0, 4, 4], closed: true });
  } finally { await browser.close(); }
});
