import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileProject, composition, createRenderer, defineInput, defineSegment, projectScripts, scriptLoader, silentLogger, solid, text, withInputs, type Source, type TextStyle } from '../src/index.ts';
import { allSegments, findInput, fitValues, isShown, parseDefinition, parseProject, projectDefinitions, setParameter, type ProjectSegment, type SegmentDefinition, type VideoProject } from '@tensorworks-net/tenvideo/project';
import { near, noFfmpeg, pixel } from './helpers.ts';

const film = (...segments: ProjectSegment[]): VideoProject => ({
  version: 1, width: 32, height: 16, fps: 20, duration: 5, tracks: [{ id: 'main', segments }]
});
const red = { id: 'a', start: 1, duration: 2, script: 'solid', values: { color: 'red' } };
const blue = { ...red, id: 'b', start: 2, values: { color: 'blue' } };
const joinClips = { id: 'cut', script: 'transition', start: 2, duration: 1 };
const scene = film(red, joinClips, blue);

test('JSON round trip, absolute gaps, easing edits and actual transition pixels', async () => {
  const original = parseProject(JSON.parse(JSON.stringify(scene)), JSON.parse(JSON.stringify(projectDefinitions)));
  const edited = setParameter(original, projectDefinitions, 'cut', 'ease', [0, 0, 1, 0]);
  const before = await compileProject(original), after = await compileProject(edited);
  near(await pixel(before, 2.5, 8, 8), [128, 0, 128, 255]);
  near(await pixel(after, 2.5, 8, 8), [223, 0, 32, 255]);
  near(await pixel(after, 0.5, 8, 8), [0, 0, 0, 0]);
  near(await pixel(after, 3.5, 8, 8), [0, 0, 255, 255]);
  near(await pixel(after, 4, 8, 8), [0, 0, 0, 0]);
  assert.deepEqual(original, scene);
});

test('a project names its segments, and is rendered at its own scale unless the render asks for a size', async () => {
  const comp = await compileProject({ ...scene, scale: 1.5 });
  for (const [options, size] of [[{}, [48, 24]], [{ scale: 1 }, [32, 16]], [{ height: 32 }, [64, 32]]] as const) {
    const renderer = await createRenderer(comp, { ...options, log: silentLogger });
    assert.deepEqual([renderer.width, renderer.height], size);
    await renderer.close();
  }
  assert.equal(parseProject(film({ ...red, name: 'Opening' })).tracks[0].segments[0].name, 'Opening');
  assert.throws(() => parseProject(film({ ...red, name: 3 as never })), /invalid name/);
  for (const scale of [0, -1, '2']) assert.throws(() => parseProject({ ...scene, scale }), /scale/);
});

test('overlap, solo, muted dependencies, numeric outputs and keyframes in producer time', async () => {
  const project = film(red);
  const input = { segment: 'drive', output: 'value' };
  const layer = { ...blue, start: 0, duration: 4, values: { color: 'blue', opacity: { op: 'multiply', left: input, right: 0.5 } } };
  const drive: ProjectSegment = { id: 'drive', script: 'control', start: 1, duration: 2,
    values: { value: { keyframes: [{ at: 0, value: 0 }, { at: 2, value: 1, ease: 'easeInQuad' }] } } };
  const comp = await compileProject({ ...project, tracks: [
    { ...project.tracks[0], solo: true }, { id: 'overlay', solo: true, segments: [layer] },
    { id: 'signals', muted: true, segments: [drive] },
    { id: 'excluded', segments: [{ ...blue, id: 'hidden' }] }
  ] });
  near(await pixel(comp, 2, 8, 8), [223, 0, 32, 255]);
  near(await pixel(comp, 3, 8, 8), [0, 0, 0, 0]);
});

test('custom async scripts are built once each, and a mask takes two videos', async () => {
  let calls = 0;
  const script = defineSegment({ id: 'stencil', kind: 'layer', parameters: { width: { type: 'number', default: 8 } } },
    async ({ width }) => { calls++; return { layer: solid('white', { size: [width, 16] }) }; });
  const shape = { id: 'shape', script: 'stencil', start: 0, duration: 2 }, video = { ...red, start: 0 };
  const at = async (values: Record<string, unknown>, x: number) => pixel(await compileProject(film({ id: 'masked', script: 'mask', start: 0, duration: 2, values: values as never }), { scripts: [script] }), 1, x, 8);
  near(await at({ video, mask: shape }, 16), [255, 0, 0, 255]);
  assert.equal(calls, 1);
  near(await at({ video, mask: shape }, 1), [0, 0, 0, 0]);
  near(await at({ video, mask: shape, invert: true }, 1), [255, 0, 0, 255]);
  // (and nothing is hidden until there is one)
  for (const values of [{ video }, { video, mask: null }]) near(await at(values, 1), [255, 0, 0, 255]);
  // (trimmed or sped, it is the same moment of both: this mask opens after two seconds of its own)
  const opens = { id: 'opens', script: 'solid', start: 0, duration: 4, values: { color: 'white', opacity: { keyframes: [{ at: 0, value: 0 }, { at: 2, value: 0 }, { at: 2.01, value: 1 }] } } };
  for (const [trim, speed, seen] of [[0, 1, 0], [1.5, 1, 255], [0, 3, 255], [0, 1.5, 0]]) near(await at({ video: { ...video, duration: 4 }, mask: opens, trim, speed }, 8), [255, 0, 0, seen].map(value => seen && value));
  // (and one without its `return` is said to be)
  const nothing = defineSegment({ id: 'nothing', kind: 'layer', parameters: {} }, () => undefined as never);
  await assert.rejects(compileProject(film({ id: 'a', script: 'nothing', start: 0, duration: 1 }), { scripts: [nothing] }), /a: script returned the wrong kind of result/);
});

test('text is drawn in the font the host resolves, with its weight and style, and by its name without a host', async () => {
  const title = { ...red, script: 'text', values: { text: 'mmmm', size: 12, font: 'Source Sans 3', weight: 700, italic: true } };
  const asked: unknown[] = [];
  const comp = await compileProject(film(title), { resolveFont: async (family, { text, weight, italic }) => { asked.push([family, text, weight, italic]); return 'monospace'; } });
  assert.deepEqual(asked, [['Source Sans 3', 'mmmm', 700, true]]);
  // (each frame as text() itself draws it)
  const drawn = async (source: Source, time: number) => {
    const renderer = await createRenderer(source, { log: silentLogger });
    try { return Buffer.from((await renderer.frame(Math.round(time * renderer.fps))).ctx.getImageData(0, 0, 32, 16).data); } finally { await renderer.close(); }
  };
  const like = (style: TextStyle) => composition({ size: [32, 16], fps: 20, duration: 1, layers: [text('mmmm', { size: 12, ...style })] });
  const expected = await drawn(like({ font: 'monospace', weight: 700, italic: true }), 0);
  assert.ok(expected.some(byte => byte), 'nothing was drawn');
  assert.deepEqual(await drawn(comp, 1.5), expected);
  assert.notDeepEqual(await drawn(like({ font: 'monospace' }), 0), expected);
  const plain = await compileProject(film({ ...title, values: { text: 'mmmm', size: 12, font: 'monospace' } }));
  assert.deepEqual(await drawn(plain, 1.5), await drawn(like({ font: 'monospace' }), 0));
  for (const font of ['', ' Lato', 'Lato, Arial', '"Lato"', 'La\nto', 4]) assert.throws(() => parseProject(film({ ...title, values: { text: '', font } })), /a.font: expected the name of one font family/);
});

test('a video can be a value of another, one or a list, and so on: timed from its start, and drawn by its script', async () => {
  const list = { id: 'inner', segments: [red, joinClips, blue] };
  const held = (id: string, values: object, start = 1, duration = 2, script = 'group') => ({ id, script, start, duration, values }) as unknown as ProjectSegment;
  const group = held('group', { trim: 1, videos: [list] });
  const at = async (segment: ProjectSegment, time: number, x = 8) => pixel(await compileProject(film(segment)), time, x, 8);
  // (a second into what it holds, which is where the red begins)
  near(await at(group, 0.5), [0, 0, 0, 0]);
  near(await at(group, 1.5), [255, 0, 0, 255]);
  near(await at(group, 2.5), [128, 0, 128, 255]);
  near(await at(group, 3.5), [0, 0, 0, 0]);
  near(await at(held('group', { trim: 1, speed: 2, videos: [list] }), 2.25), [0, 0, 255, 255]);
  near(await at(held('group', { trim: 1, opacity: 0.5, scale: 0.5, videos: [list] }), 1.5, 16), [255, 0, 0, 128]);
  near(await at(held('group', { trim: 1, scale: 0.5, videos: [list] }), 1.5, 2), [0, 0, 0, 0]);
  // what is muted in a list is not there
  near(await at(held('outer', { videos: [{ id: 'more', segments: [group] }] }, 1, 3), 2.5), [255, 0, 0, 255]);
  near(await at(held('outer', { videos: [{ id: 'more', muted: true, segments: [group] }] }, 1, 3), 2.5), [0, 0, 0, 0]);
  // a script that does something to one, which may hold others itself: the whole of a film is such a script
  const grey = held('grey', { color: '#808080' }, 0, 3, 'solid'), grain = held('grain', { amount: 1, video: grey }, 0, 3, 'grain');
  const whole = film(held('film', { video: held('video', { videos: [{ id: 'all', segments: [grain] }] }, 0, 3), audio: null }, 0, 3, 'film'));
  const comp = await compileProject(whole), seen = await Promise.all([2, 6, 10, 14, 18, 22].map(x => pixel(comp, 1, x, 8)));
  assert.ok(new Set(seen.map(String)).size > 2, seen.join(' '));
  assert.deepEqual(allSegments(whole, projectDefinitions).map(({ id }) => id), ['film', 'video', 'grain', 'grey']);
  const changed = setParameter(whole, projectDefinitions, 'grey', 'color', 'lime');
  assert.equal(allSegments(changed, projectDefinitions).at(-1)!.values!.color, 'lime');
  // nothing in one is nothing to see
  near(await at(held('empty', {}, 0, 3, 'grain'), 1), [0, 0, 0, 0]);
  for (const [bad, message] of [
    [held('group', { videos: [{ id: 'main', segments: [] }] }), /duplicate track/],
    [held('group', { videos: [{ id: 'inner', segments: [{ ...red, id: 'group' }] }] }), /duplicate segment/],
    [held('group', { videos: red }), /group.videos: expected an array/],
    [held('grain', { video: [list] }, 0, 3, 'grain'), /grain.video: expected a segment/],
    [held('grain', { video: joinClips }, 0, 3, 'grain'), /transition/]
  ] as const) assert.throws(() => parseProject(film(bad)), message);
});

test('the sound of what a script holds is at the speed and the volume of all that holds it', { skip: noFfmpeg }, async () => {
  const song = { id: 'song', script: 'audio', start: 1, duration: 2, values: { asset: 'song', volume: 0.5, speed: 2 } };
  const mix = { id: 'mix', script: 'mix', start: 1, duration: 2, values: { volume: 0.5, speed: 2, sounds: [{ id: 'sound', segments: [song] }] } } as unknown as ProjectSegment;
  const comp = await compileProject({ ...film(mix), assets: [{ id: 'song', kind: 'audio' }] }, { resolveAsset: () => join(import.meta.dirname, '../../../examples/assets/speech.m4a') });
  const renderer = await createRenderer(comp, { log: silentLogger });
  const [clip] = renderer.audio();
  await renderer.close();
  assert.deepEqual([clip.start, clip.duration, clip.speed, clip.volume], [1.5, 1, 4, 0.25]);
});

test('audio resolves once, crosses at the join and carries track and segment gain', { skip: noFfmpeg }, async () => {
  let calls = 0;
  const clip = { ...red, script: 'audio', values: { asset: 'music', trim: 0.25, volume: 'progress' } };
  const project = film(clip, joinClips, { ...clip, id: 'other', start: 2 });
  const comp = await compileProject({ ...project, assets: [{ id: 'music', kind: 'audio' }],
    tracks: [{ ...project.tracks[0], volume: 0.4 }] }, {
    resolveAsset: () => { calls++; return join(import.meta.dirname, '../../../examples/assets/speech.m4a'); }
  });
  const renderer = await createRenderer(comp, { log: silentLogger });
  try {
    const [a, b] = renderer.audio();
    assert.equal(calls, 1);
    assert.deepEqual([a.start, a.trim, a.volume, a.envelope!(1), a.fadeOut, b.start, b.fadeIn], [1, 0.25, 0.4, 0.5, 1, 2, 1]);
  } finally { await renderer.close(); }
});

test('bad inputs fail before scripts or asset resolvers run', async () => {
  const parse = (input: unknown) => parseProject(input, projectDefinitions);
  assert.throws(() => parse({ ...scene, version: 2 }), /version/);
  assert.throws(() => parse(film(red, red)), /duplicate/);
  assert.throws(() => parse(film({ ...red, duration: Infinity })), /JSON/);
  assert.throws(() => parse(film({ ...red, script: 'constructor' })), /unknown script/);
  assert.throws(() => parse(film(red, { ...joinClips, start: 1.5 }, blue)), /overlap/);
  assert.throws(() => parse(film({ ...red, values: { color: 'red', opacity: 'process.exit()' } })), /expression/);
  assert.throws(() => setParameter(scene, projectDefinitions, 'cut', 'ease', 'constructor'), /cut.ease/);
  assert.throws(() => setParameter(scene, projectDefinitions, 'cut', 'ease', [2, 0, 1, 1]), /cut.ease/);
  assert.throws(() => setParameter(scene, projectDefinitions, 'a', '__proto__', {}), /unknown parameter/);
  assert.throws(() => setParameter(scene, projectDefinitions, 'a', 'opacity', 1.5), /range/);
  assert.throws(() => setParameter(scene, projectDefinitions, 'a', 'opacity', { segment: 'b', output: 'value' }), /unknown output/);
  assert.throws(() => setParameter(scene, projectDefinitions, 'a', 'opacity', { keyframes: [{ at: 2, value: 1 }, { at: 1, value: 0 }] }), /backwards/);
  const audio = { id: 'sound', script: 'audio', start: 0, duration: 1, values: { asset: 'speech' } };
  await assert.rejects(compileProject(film(audio)), /declared audio/);
  const assets = [{ id: 'speech', kind: 'audio' }] as const;
  await assert.rejects(compileProject({ ...film(audio), assets }), /no file resolved/);
  const signal = (id: string, segment: string) => ({ id, script: 'control', start: 0, duration: 1, values: { value: { segment, output: 'value' } } });
  await assert.rejects(compileProject({ ...film(audio, signal('x', 'y'), signal('y', 'x')), assets },
    { resolveAsset: () => assert.fail('resolver ran') }), /cyclic/);
});

test('the scripts a clip begins with say of themselves what the catalogue does', () => {
  assert.deepEqual(projectScripts.map(script => script.definition), projectDefinitions);
});

const source = `import { defineSegment, layer, solid, type Ease } from '@tensorworks-net/tenvideo';
export default defineSegment({
  label: 'Half', kind: 'layer',
  parameters: { color: { type: 'color', default: 'lime' }, part: { type: 'number', min: 0, max: 1, default: 0.5 } }
}, ({ color, part }, { project }) => {
  const width: number = project.width * part;
  return { layer: layer(solid(color, { size: [width, project.height] }), { position: [width / 2, project.height / 2] }) };
});`;

test('a project brings a script of its own, which runs only where the host says so and may be ahead of what is kept beside it', async () => {
  const own = (text: string, values = {}) => ({ ...film({ ...red, script: 'half', values }),
    scripts: [{ id: 'half', source: text, definition: { id: 'half', kind: 'layer', parameters: { color: { type: 'color', default: 'lime' }, old: { type: 'number', default: 1 } } } }] }) as VideoProject;
  const project = parseProject(JSON.parse(JSON.stringify(own(source, { color: 'blue', old: 3 }))));
  await assert.rejects(compileProject(project), /loadScript/);
  const comp = await compileProject(project, { loadScript: scriptLoader() });
  near(await pixel(comp, 1.5, 4, 8), [0, 0, 255, 255]);
  near(await pixel(comp, 1.5, 28, 8), [0, 0, 0, 0]);
  const load = (text: string) => compileProject(own(text), { loadScript: scriptLoader() });
  await assert.rejects(load('export const nothing = 1;'), /script half: .*export default/);
  await assert.rejects(load(source.replace("'layer',", "'film',")), /kind of a script/);
  assert.throws(() => parseProject({ ...project, scripts: [{ ...project.scripts![0], id: 'solid' }] }), /duplicate script/);
});

test('values are fitted to a script that has changed, and fields appear when others ask for them', () => {
  const definition = parseDefinition({ kind: 'layer', parameters: {
    color: { type: 'color' }, size: { type: 'number', min: 3 }, mode: { type: 'choice', options: ['a', 'b'] }, photo: { type: 'asset', kind: 'image' },
    note: { type: 'string', default: 'hi', when: { mode: ['b'], photo: true } }
  } });
  const segment: ProjectSegment = { id: 'x', script: 'x', start: 0, duration: 1, values: { color: 'red', size: 1, gone: 4, note: 7 } };
  assert.deepEqual(fitValues(definition, segment, [{ id: 'cat', kind: 'image' }]), { color: 'red', size: 3, mode: 'a', photo: 'cat' });
  assert.deepEqual(fitValues(definition, segment), { color: 'red', size: 3, mode: 'a' });
  const shown = (values: Record<string, string | null>) => isShown(definition.parameters.note, name => values[name]);
  assert.deepEqual([shown({ mode: 'b', photo: 'cat' }), shown({ mode: 'a', photo: 'cat' }), shown({ mode: 'b', photo: null })], [true, false, false]);
  for (const parameters of [{ '__proto__x y': { type: 'color' } }, { a: { type: 'code' } }, { a: { type: 'choice', options: [] } }, { a: { type: 'color', label: 3 } }, { a: { type: 'color', when: 'b' } }])
    assert.throws(() => parseDefinition({ kind: 'layer', parameters }));
});

test('an input belongs to the script that exports it, and any script of the project can name it', () => {
  const dial = defineInput({ types: ['number', 'animated'], height: 90 }, () => {});
  const half = defineSegment({ kind: 'layer', parameters: { turn: { type: 'number', default: 0, editor: 'dial' } } }, () => ({}));
  const definition = parseDefinition(JSON.parse(JSON.stringify(withInputs(half.definition, { default: half, dial, other: 3 }))));
  assert.deepEqual(definition.inputs, { dial: { types: ['number', 'animated'], height: 90 } });
  const script = (id: string, definition: SegmentDefinition) => ({ id, source: id, definition: { ...definition, id } });
  const { inputs: _, ...without } = definition;
  const project = { version: 1, width: 4, height: 4, fps: 10, duration: 1, tracks: [], scripts: [script('first', definition), script('second', without), script('third', definition)] } satisfies VideoProject;
  const { turn } = definition.parameters;
  assert.equal(findInput(project, 'second', turn)?.script.id, 'first');
  assert.equal(findInput(project, 'third', turn)?.script.id, 'third');
  assert.equal(findInput(project, 'text', turn)?.name, 'dial');
  assert.equal(findInput(project, 'second', { type: 'color', editor: 'dial' }), undefined);
  assert.equal(findInput(project, 'second', { type: 'number', editor: 'toString' }), undefined);
  assert.throws(() => parseDefinition({ ...definition, parameters: { tint: { type: 'color', editor: 'dial' } } }), /tint: the input dial is for number, animated, not color/);
  assert.throws(() => parseDefinition({ ...definition, inputs: { dial: { types: [] } } }), /types of value/);
  assert.throws(() => parseDefinition({ ...definition, inputs: { dial: { types: ['number'], height: 5000 } } }), /height/);
});
