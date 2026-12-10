// Shaders as sources, effects, transitions and masks, in each dialect, read back pixel by pixel.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  adjustment, clipRect, composition, createRenderer, TenvideoError, layer, masked, matte, paint, sequence, silentLogger, solid,
  type Source
} from '@tensorworks-net/tenvideo';
import { near, pixel, pixels, type Pixel } from '../../core/test/helpers.ts';
import { closeShaders, configureShaders, detectDialect, noiseTexture, shader, shaderEffect, shaderInfo, shaderTransition, shadertoy, uniformDefaults } from '../src/index.ts';
import { isfSize } from '../src/glsl.ts';

// (one Chromium for the whole file, not one a render)
before(() => configureShaders({ keep: true }));
after(async () => { configureShaders({ keep: false }); await closeShaders(); });

const frame = (source: Source, size: [number, number] = [64, 32], seconds = 1) => composition({ size, duration: seconds, fps: 60, background: '#000', layers: [source] });
const toy = (body: string) => `void mainImage(out vec4 fragColor, in vec2 fragCoord) {\n${body}\n}`;
// a 20×20 red square
const square = () => paint(ctx => { ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 20, 20); }, { size: [20, 20] });
const INVERT = toy('  vec4 t = texture(iChannel0, fragCoord / iResolution.xy);\n  fragColor = vec4(1.0 - t.rgb, t.a);');

test('dialects are told from the code', () => {
  assert.equal(detectDialect('void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }'), 'shadertoy');
  assert.equal(detectDialect('vec4 transition(vec2 uv) { return getToColor(uv); }'), 'transition');
  assert.equal(detectDialect('/*{ "ISFVSN": "2", "INPUTS": [] }*/\nvoid main() { gl_FragColor = vec4(1.0); }'), 'isf');
  assert.equal(detectDialect('// void mainImage is not here\nvoid main() { gl_FragColor = vec4(1.0); }'), 'plain');
  assert.throws(() => detectDialect('float f() { return 1.0; }'), TenvideoError);
});

test('defaults written beside uniforms are read, and ISF pass sizes worked out', () => {
  assert.deepEqual(uniformDefaults('uniform float a; // = 0.3\nuniform vec2 d; // = vec2(0.0, 1.0)\nuniform vec3 c; /* = vec3(0.5) */\nuniform bool on; // = true\nuniform int n; // = 4\nuniform float none;'),
    { a: 0.3, d: [0, 1], c: [0.5, 0.5, 0.5], on: 1, n: 4 });
  assert.equal(isfSize('$WIDTH / 4', 100, { WIDTH: 640, HEIGHT: 360 }), 160);
  assert.equal(isfSize('floor($HEIGHT * $amount)', 1, { WIDTH: 640, HEIGHT: 360, amount: 0.5 }), 180);
  assert.equal(isfSize(undefined, 77, {}), 77);
  assert.throws(() => isfSize('process.exit()', 1, {}), /not arithmetic/);
});

test('a Shadertoy shader draws a layer, the right way up and opaque', async () => {
  const gradient = shader(toy('  fragColor = vec4(fragCoord / iResolution.xy, 0.25, 0.0);'));
  const [topLeft, bottomRight] = await pixels(frame(gradient), 0, [[0, 0], [63, 31]]);
  // (fragCoord counts up from the bottom, as on Shadertoy; alpha is 1 whatever the shader wrote)
  near(topLeft, [2, 251, 64, 255]);
  near(bottomRight, [253, 4, 64, 255]);
  const info = await shaderInfo();
  assert.ok(info.renderer.length > 0 && info.link === 'file', `${info.renderer}, pixels by ${info.link}`);
});

test('uniforms take numbers, colours, functions of time and their written defaults', async () => {
  const code = `uniform vec3 tint;\nuniform float level;\nuniform float k; // = 0.5\n${toy('  fragColor = vec4(tint * level, k);')}`;
  const made = shader(code, { alpha: true, uniforms: { tint: '#ff8000', level: time => time } });
  near(await pixel(composition({ size: [8, 8], duration: 1, layers: [made] }), 0.5, 4, 4), [128, 64, 0, 128], 3);
  assert.throws(() => shader(code, { uniforms: { colour: '#fff' } }), /no uniform named "colour"[\s\S]*tint/);
  await assert.rejects(pixel(frame(shader(code, { uniforms: { level: '#fff' } })), 0, 1, 1), /"level" is a float, and was given the text/);
  await assert.rejects(pixel(frame(shader(code, { uniforms: { tint: [1, 0] } })), 0, 1, 1), /"tint" \(vec3\) takes 3 numbers, and was given 2/);
});

test('a plain fragment shader gets time and size under their usual names, in either GLSL version', async () => {
  const old = shader('uniform float u_time;\nuniform vec2 u_resolution;\nvoid main() { gl_FragColor = vec4(gl_FragCoord.x / u_resolution.x, u_time, 0.0, 1.0); }');
  near(await pixel(frame(old), 0.5, 32, 10), [130, 128, 0, 255], 3);
  const modern = shader('#version 300 es\nprecision highp float;\nin vec2 vUv;\nout vec4 color;\nuniform float time;\nvoid main() { color = vec4(vUv, time, 1.0); }');
  near(await pixel(frame(modern), 0.25, 0, 0), [2, 251, 64, 255], 3);
});

test('a mistake in a shader is reported with the line it is on, in every dialect', async () => {
  const fails = async (source: Source, pattern: RegExp) => assert.rejects(pixel(frame(source), 0, 0, 0), (error: unknown) => {
    assert.ok(error instanceof TenvideoError, String(error));
    assert.match(error.message, pattern);
    return true;
  });
  await fails(shader(toy('  fragColor = vec4(1.0);\n  fragColor = oops;'), { name: 'broken' }), /shader "broken" did not compile:\n\s+line 3: 'oops'/);
  await fails(shader('void main() {\n\n  gl_FragColor = wrong;\n}'), /line 3: 'wrong'/);
  await fails(shader('#version 300 es\nprecision highp float;\nout vec4 c;\nvoid main() {\n  c = bad;\n}'), /line 5: 'bad'/);
  await fails(shader('/*{\n  "ISFVSN": "2"\n}*/\nvoid main() {\n  gl_FragColor = missing;\n}'), /line 5: 'missing'/);
  await fails(shader(toy('  fragColor = vec4(halved());'), { common: 'float halved() {\n  return nothing;\n}' }), /the common code, line 2: 'nothing'/);
  const clips = sequence([layer(solid('#f00'), { duration: 1 }), shaderTransition('vec4 transition(vec2 uv) {\n  return nope;\n}'), layer(solid('#00f'), { duration: 1 })]);
  await fails(clips, /line 2: 'nope'/);
});

test('channels read sources, layers and raw pixels', async () => {
  const copy = toy('  fragColor = texture(iChannel0, fragCoord / iResolution.xy);');
  // a source is used whole: 16×16, red in its top left quarter and blue elsewhere, stretched over the frame
  const quarters = paint(ctx => { ctx.fillStyle = '#00f'; ctx.fillRect(0, 0, 16, 16); ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 8, 8); }, { size: [16, 16] });
  const [a, b, c] = await pixels(frame(shader(copy, { channels: [{ source: quarters, filter: 'nearest' }] }), [64, 64]), 0, [[10, 10], [50, 10], [10, 50]]);
  near(a, [255, 0, 0, 255]);
  near(b, [0, 0, 255, 255]);
  near(c, [0, 0, 255, 255]);
  near(await pixel(frame(shader(toy('  fragColor = vec4(iChannelResolution[0].xy / 255.0, 0.0, 1.0);'), { channels: [quarters] }), [64, 64]), 0, 5, 5), [16, 16, 0, 255]);
  // a layer is drawn where it sits in the shader's box
  const placed = shader(copy, { alpha: true, channels: [layer(square(), { position: [48, 16] })] });
  const [inside, outside] = await pixels(composition({ size: [64, 64], duration: 1, layers: [placed] }), 0, [[48, 16], [16, 48]]);
  near(inside, [255, 0, 0, 255]);
  assert.equal(outside[3], 0);
  // pixels as they are, by name, and noise that is the same each time
  const data = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
  const named = shader(`uniform sampler2D pair;\n${toy('  fragColor = texture(pair, fragCoord / iResolution.xy);')}`, { uniforms: { pair: { pixels: { data, width: 2, height: 1 }, filter: 'nearest' } } });
  near((await pixels(frame(named), 0, [[5, 5], [60, 5]]))[1], [40, 50, 60, 255]);
  assert.deepEqual(noiseTexture({ seed: 3 }).pixels!.data.subarray(0, 64), noiseTexture({ seed: 3 }).pixels!.data.subarray(0, 64));
  assert.notDeepEqual(noiseTexture({ seed: 3 }).pixels!.data.subarray(0, 64), noiseTexture({ seed: 4 }).pixels!.data.subarray(0, 64));
});

test('a buffer that reads itself builds up frame by frame, and any frame can still be asked for', async () => {
  const counting = () => shader(toy('  fragColor = vec4(texelFetch(iChannel0, ivec2(fragCoord), 0).rgb, 1.0);'), {
    channels: ['A'],
    buffers: { A: { code: toy('  fragColor = texelFetch(iChannel0, ivec2(fragCoord), 0) + vec4(1.0 / 255.0);'), channels: ['A'] } }
  });
  // (frame n has been added to n + 1 times; asked for out of the blue, the frames before it are drawn first)
  assert.equal((await pixel(frame(counting()), 4 / 60, 3, 3))[0], 5);
  const made = counting(), renderer = await createRenderer(frame(made), { log: silentLogger });
  try {
    const red = async (index: number) => (await renderer.frame(index)).ctx.getImageData(3, 3, 1, 1).data[0];
    assert.deepEqual([await red(0), await red(1), await red(2)], [1, 2, 3]);
    assert.equal(await red(2), 3, 'the same frame again');
    assert.equal(await red(6), 7, 'skipping ahead');
    assert.equal(await red(1), 2, 'going back');
    assert.ok(made.program.stateful);
  } finally { await renderer.close(); }
  await assert.rejects(pixel(frame(shader(toy('  fragColor = texture(iChannel0, vec2(0.5));'), { channels: ['B'] })), 0, 0, 0), /reads a buffer named "B", and there is none/);
});

test('a shader as an effect changes a layer, lined up with it, with room to draw outside it', async () => {
  const centre = (effects: ReturnType<typeof shaderEffect>[]) => composition({ size: [64, 64], duration: 1, background: '#000', layers: [layer(square(), { position: [32, 32], effects })] });
  const [inside, outside] = await pixels(centre([shaderEffect(INVERT)]), 0, [[32, 32], [5, 5]]);
  near(inside, [0, 255, 255, 255]);
  near(outside, [0, 0, 0, 255]);
  // moved 8 units up and 8 to the right (in the shader, y grows upwards): only visible with padding
  const move = toy('  fragColor = texture(iChannel0, (fragCoord - vec2(8.0, 8.0) * iDensity) / iResolution.xy);');
  const [moved, left, clipped] = await pixels(centre([shaderEffect(move, { padding: 8 })]), 0, [[48, 16], [24, 40], [32, 32]]);
  near(moved, [255, 0, 0, 255]);
  near(left, [0, 0, 0, 255]);
  near(clipped, [255, 0, 0, 255]);
  near(await pixel(centre([shaderEffect(move, { padding: 8 })]), 0, 48, 16, { scale: 2 }), [0, 0, 0, 255], 2, 'at twice the size the same place is 96, 32');
  near(await pixel(centre([shaderEffect(move, { padding: 8 })]), 0, 96, 32, { scale: 2 }), [255, 0, 0, 255]);
  // a shader that writes alpha 1 everywhere, kept to the layer's own shape
  const green = toy('  fragColor = vec4(0.0, 1.0, 0.0, 1.0);');
  near(await pixel(centre([shaderEffect(green)]), 0, 32, 32), [0, 255, 0, 255]);
  const wide = composition({ size: [64, 64], duration: 1, background: '#000', layers: [layer(paint(ctx => { ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 20, 20); }, { size: [40, 20] }), { position: [32, 32], effects: [shaderEffect(green, { alpha: 'input' })] })] });
  const [kept, empty] = await pixels(wide, 0, [[20, 32], [44, 32]]);
  near(kept, [0, 255, 0, 255]);
  near(empty, [0, 0, 0, 255]);
});

test('a shader works through masks: an adjustment layer, part of a layer, and as the mask itself', async () => {
  const leftHalf = clipRect({ inset: [0, 32, 0, 0] });
  const graded = composition({ size: [64, 32], duration: 1, layers: [solid('#fff'), adjustment([shaderEffect(INVERT)], { mask: leftHalf })] });
  let [left, right] = await pixels(graded, 0, [[10, 16], [54, 16]]);
  near(left, [0, 0, 0, 255]);
  near(right, [255, 255, 255, 255]);
  const part = composition({ size: [64, 32], duration: 1, layers: [layer(solid('#fff'), { effects: [masked(shaderEffect(INVERT), leftHalf)] })] });
  [left, right] = await pixels(part, 0, [[10, 16], [54, 16]]);
  near(left, [0, 0, 0, 255]);
  near(right, [255, 255, 255, 255]);
  // white on the left, black on the right, as a luma matte: the layer shows on the left only
  const split = shader(toy('  fragColor = vec4(vec3(step(fragCoord.x, iResolution.x * 0.5)), 1.0);'));
  const cut = composition({ size: [64, 32], duration: 1, background: '#00f', layers: [layer(solid('#f00'), { mask: matte(split, { mode: 'luma' }) })] });
  [left, right] = await pixels(cut, 0, [[10, 16], [54, 16]]);
  near(left, [255, 0, 0, 255]);
  near(right, [0, 0, 255, 255]);
});

test('a shader as a transition takes one clip to the next', async () => {
  const film = (transition: ReturnType<typeof shaderTransition>) => composition({ size: [64, 32], fps: 60, layers: [sequence([layer(solid('#f00'), { duration: 1 }), transition, layer(solid('#00f'), { duration: 1 })])] });
  // gl-transitions code: the new clip comes in from the left, then from the bottom (uv's y grows upwards)
  const across = shaderTransition('uniform float lead; // = 0.0\nvec4 transition(vec2 uv) { return uv.x < progress + lead ? getToColor(uv) : getFromColor(uv); }', { duration: 0.5 });
  let [a, b] = await pixels(film(across), 0.75, [[8, 16], [56, 16]]);
  near(a, [0, 0, 255, 255]);
  near(b, [255, 0, 0, 255]);
  near(await pixel(film(across), 0.25, 8, 16), [255, 0, 0, 255], 2, 'before it begins');
  near(await pixel(film(across), 1.2, 56, 16), [0, 0, 255, 255], 2, 'after it ends');
  const upward = shaderTransition('vec4 transition(vec2 uv) { return uv.y < progress ? getToColor(uv) : getFromColor(uv); }', { duration: 0.5 });
  [a, b] = await pixels(film(upward), 0.625, [[30, 30], [30, 4]]);
  near(a, [0, 0, 255, 255]);
  near(b, [255, 0, 0, 255]);
  // the written default can be overridden like any uniform; and Shadertoy code gets the clips as channels 0 and 1
  const early = shaderTransition('uniform float lead; // = 0.0\nvec4 transition(vec2 uv) { return uv.x < progress + lead ? getToColor(uv) : getFromColor(uv); }', { duration: 0.5, uniforms: { lead: 0.45 } });
  near(await pixel(film(early), 0.75, 56, 16), [0, 0, 255, 255]);
  const mixed = shaderTransition(toy('  vec2 uv = fragCoord / iResolution.xy;\n  fragColor = mix(texture(iChannel0, uv), texture(iChannel1, uv), iProgress);'), { duration: 0.5 });
  near(await pixel(film(mixed), 0.75, 30, 16), [128, 0, 128, 255], 3);
  // a plain shader's samplers are found by their names
  const plain = shaderTransition('uniform sampler2D from, to;\nuniform float progress;\nuniform vec2 resolution;\nvoid main() { vec2 uv = gl_FragCoord.xy / resolution; gl_FragColor = uv.x > 0.5 ? texture2D(from, uv) : texture2D(to, uv); }', { duration: 0.5 });
  [a, b] = await pixels(film(plain), 0.75, [[8, 16], [56, 16]]);
  near(a, [0, 0, 255, 255]);
  near(b, [255, 0, 0, 255]);
});

test('ISF shaders: inputs with defaults, a filter, and passes with their own sizes and memory', async () => {
  const generator = `/*{
  "ISFVSN": "2",
  "INPUTS": [
    { "NAME": "level", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
    { "NAME": "tint", "TYPE": "color", "DEFAULT": [1, 0.5, 0, 1] }
  ]
}*/
void main() { gl_FragColor = vec4(tint.rgb * level, 1.0) + vec4(0.0, 0.0, isf_FragNormCoord.x, 0.0); }`;
  const made = shader(generator);
  assert.deepEqual(made.isf?.INPUTS?.map(input => input.NAME), ['level', 'tint']);
  near(await pixel(frame(made), 0, 63, 5), [128, 64, 253, 255], 3);
  near(await pixel(frame(shader(generator, { uniforms: { level: 1, tint: '#00ff00' } })), 0, 0, 5), [0, 255, 2, 255], 3);

  const filter = '/*{ "ISFVSN": "2", "INPUTS": [{ "NAME": "inputImage", "TYPE": "image" }] }*/\nvoid main() {\n  vec4 c = IMG_PIXEL(inputImage, gl_FragCoord.xy) * 0.5 + IMG_THIS_PIXEL(inputImage) * 0.5;\n  gl_FragColor = vec4(c.bgr, c.a * IMG_SIZE(inputImage).x / RENDERSIZE.x);\n}';
  const swapped = composition({ size: [64, 64], duration: 1, background: '#000', layers: [layer(square(), { position: [32, 32], effects: [shaderEffect(filter)] })] });
  near(await pixel(swapped, 0, 32, 32), [0, 0, 255, 255]);

  const passes = `/*{
  "ISFVSN": "2",
  "PASSES": [{ "TARGET": "small", "WIDTH": "$WIDTH / 4", "HEIGHT": "$HEIGHT / 4" }, { "TARGET": "count", "PERSISTENT": true, "FLOAT": true }, {}]
}*/
void main() {
  if (PASSINDEX == 0) gl_FragColor = vec4(1.0);
  else if (PASSINDEX == 1) gl_FragColor = IMG_THIS_PIXEL(count) + vec4(1.0 / 255.0);
  else gl_FragColor = vec4(IMG_THIS_PIXEL(count).r, IMG_SIZE(small) / 255.0, 1.0);
}`;
  near(await pixel(frame(shader(passes)), 2 / 60, 9, 9), [3, 16, 8, 255], 1);
});

test('a shader exported from Shadertoy comes with its tabs and channels', async () => {
  const exported = { Shader: { info: { name: 'Half', username: 'someone' }, renderpass: [
    { name: 'Common', type: 'common', code: 'float half_() { return 0.5; }', inputs: [], outputs: [] },
    { name: 'Buffer A', type: 'buffer', code: toy('  fragColor = vec4(half_());'), inputs: [], outputs: [{ id: '4dXGR8', channel: 0 }] },
    { name: 'Image', type: 'image', code: toy('  fragColor = vec4(texture(iChannel0, vec2(0.5)).r, step(0.0, texture(iChannel1, vec2(0.5)).r), 0.0, 1.0);'),
      inputs: [{ id: '4dXGR8', channel: 0, ctype: 'buffer', sampler: { filter: 'nearest', wrap: 'clamp' } }, { id: 'Xsf3zn', channel: 1, ctype: 'texture', filepath: '/media/a/noise.png', sampler: { filter: 'mipmap', wrap: 'repeat' } }], outputs: [] },
    { name: 'Sound', type: 'sound', code: 'vec2 mainSound(int s, float t) { return vec2(0.0); }', inputs: [], outputs: [] }
  ] } };
  const made = shadertoy(JSON.stringify(exported));
  assert.equal(made.credit, 'Half by someone');
  assert.equal(made.notes.length, 2);
  assert.match(made.notes.join('\n'), /Image\.1 reads one of Shadertoy's pictures/);
  assert.match(made.notes.join('\n'), /the Sound tab \(sound\) is left out/);
  near(await pixel(frame(made), 0, 20, 20), [128, 255, 0, 255], 2);
  assert.throws(() => shadertoy({ nothing: true }), /not a shader as Shadertoy exports it/);
});

// ---- buffers that remember, used more than once and drawn out of order ----
// Buffer A keeps a running mix of what it is applied to: half of what it held, half of the picture now
const MEMORY = toy('  fragColor = texture(iChannel0, fragCoord / iResolution.xy) * 0.5 + texture(iChannel1, fragCoord / iResolution.xy) * 0.5;');
const SHOW_A = toy('  fragColor = vec4(texture(iChannel0, fragCoord / iResolution.xy).rgb, 1.0);');

test('one effect with a buffer that remembers, on two layers, keeps a memory for each', async () => {
  const remembering = shaderEffect(SHOW_A, { channels: ['A'], buffers: { A: { code: MEMORY, channels: ['A', 'input'] } } });
  const card = (color: string) => paint(ctx => { ctx.fillStyle = color; ctx.fillRect(0, 0, 20, 20); }, { size: [20, 20] });
  const film = composition({
    size: [40, 20], duration: 1, fps: 30, background: '#000',
    layers: [layer(card('#f00'), { position: [10, 10], effects: [remembering] }), layer(card('#00f'), { position: [30, 10], effects: [remembering] })]
  });
  const renderer = await createRenderer(film, { log: silentLogger });
  try {
    let last: Uint8ClampedArray | undefined;
    for (let index = 0; index < 4; index++) last = (await renderer.frame(index)).ctx.getImageData(0, 0, 40, 20).data;
    // (after four frames each memory is 15/16 of its own card and none of the other's)
    const at = (x: number) => [...last!.subarray((10 * 40 + x) * 4, (10 * 40 + x) * 4 + 4)] as Pixel;
    near(at(10), [239, 0, 0, 255], 2, 'the red card');
    near(at(30), [0, 0, 239, 255], 2, 'the blue card');
  } finally { await renderer.close(); }
});

test('a transition with a buffer that remembers, drawn out of order, is the frame a full render draws', async () => {
  // the first clip changes colour every frame, so a replay given the wrong frame's picture comes out differently
  const changing = () => layer(paint((ctx, frame) => { ctx.fillStyle = `rgb(${Math.round(frame.time * 30) * 20}, 40, 0)`; ctx.fillRect(0, 0, 32, 16); }, { size: [32, 16] }), { duration: 1 });
  const film = () => composition({
    size: [32, 16], duration: 1.5, fps: 30, background: '#000',
    layers: [sequence([changing(), shaderTransition(SHOW_A, { duration: 0.5, channels: ['A'], buffers: { A: { code: MEMORY, channels: ['A', 'from'] } } }), layer(solid('#00f'), { duration: 1 })], { size: [32, 16] })]
  });
  const index = 24;   // 0.3 s into the transition, which starts at 0.5 s
  const inOrder = await createRenderer(film(), { log: silentLogger });
  let full: Pixel;
  try {
    for (let n = 15; n < index; n++) await inOrder.frame(n);
    full = [...(await inOrder.frame(index)).ctx.getImageData(16, 8, 1, 1).data] as Pixel;
  } finally { await inOrder.close(); }
  near(await pixel(film(), index / 30, 16, 8), full, 2);
});

test('starting and closing the engine again and again leaves no listeners behind', async () => {
  configureShaders({ keep: false });
  try {
    await shaderInfo(); await closeShaders();
    const before = process.listenerCount('exit');
    for (let n = 0; n < 3; n++) { await shaderInfo(); await closeShaders(); }
    assert.equal(process.listenerCount('exit'), before);
  } finally { configureShaders({ keep: true }); }
});
