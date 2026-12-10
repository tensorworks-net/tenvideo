// The shaders that come with the module: each compiles, draws something, and leaves a picture alone when told to do nothing.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { composition, createRenderer, layer, paint, sequence, silentLogger, type Effect, type LayerLike, type Transition } from '@tensorworks-net/tenvideo';
import { near, pixel } from '../../core/test/helpers.ts';
import {
  bulge, chromaticAberration, closeShaders, configureShaders, crt, displace, flowGradient, glitch, glitchCut, glsl, halftone, kaleidoscope, lightRays, liquid, mosaic,
  noiseDissolve, ripple, shaderEffect, silk, starfield
} from '../src/index.ts';

before(() => configureShaders({ keep: true }));
after(async () => { configureShaders({ keep: false }); await closeShaders(); });

// every pixel of a frame
async function picture(source: LayerLike, time = 0, size: [number, number] = [96, 64]): Promise<Uint8ClampedArray> {
  const renderer = await createRenderer(composition({ size, duration: 2, fps: 30, layers: [source] }), { log: silentLogger });
  try { return (await renderer.frame(Math.round(time * 30))).ctx.getImageData(0, 0, size[0], size[1]).data; } finally { await renderer.close(); }
}
// how many different colours a picture has, and how far two pictures are apart on average (0 to 255)
const colours = (data: Uint8ClampedArray) => { const seen = new Set<number>(); for (let i = 0; i < data.length; i += 4) seen.add(data[i + 3] * 16777216 + ((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])); return seen.size; };
const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]); return sum / a.length; };

// a picture with edges, colours and a transparent border to try effects on
const card = () => paint(ctx => {
  ctx.fillStyle = '#2255cc'; ctx.fillRect(16, 12, 64, 40);
  ctx.fillStyle = '#ffcc00'; ctx.fillRect(28, 22, 18, 18);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(52, 20, 20, 6);
}, { size: [96, 64] });
const on = (effect: Effect) => layer(card(), { effects: [effect] });

test('the pictures draw, move, and come out the same twice', async () => {
  for (const [name, make] of Object.entries({ flowGradient: () => flowGradient({ resolution: 1 }), silk: () => silk(), lightRays: () => lightRays({ resolution: 1 }), starfield: () => starfield({ density: 6, drift: [0, 30] }) })) {
    const first = await picture(make(), 0.5);
    assert.ok(colours(first) > 20, `${name} draws more than a flat colour (${colours(first)} colours)`);
    assert.equal(apart(first, await picture(make(), 0.5)), 0, `${name} is the same when drawn again`);
    assert.ok(apart(first, await picture(make(), 1.5)) > 0.2, `${name} moves`);
  }
  // options reach the shader: red and green only, no blue anywhere
  const warm = await picture(flowGradient({ colors: ['#ff0000', '#00ff00'], resolution: 1 }), 0);
  let blue = 0;
  for (let i = 2; i < warm.length; i += 4) blue = Math.max(blue, warm[i]);
  assert.ok(blue <= 2, `no blue in a red and green gradient (found ${blue})`);
});

test('each effect changes the picture, and does nothing when its strength is 0', async () => {
  const plain = await picture(layer(card()));
  const strong: Record<string, Effect> = {
    chromaticAberration: chromaticAberration({ amount: 8 }), crt: crt(), glitch: glitch({ amount: 1, seed: 2 }), ripple: ripple({ amplitude: 6, wavelength: 20 }),
    halftone: halftone({ size: 6 }), 'halftone in ink': halftone({ size: 6, ink: '#101010' }), kaleidoscope: kaleidoscope({ sides: 4, angle: 20 }), bulge: bulge({ radius: 40, strength: 0.7 }), displace: displace({ amount: 8, scale: 4 })
  };
  for (const [name, effect] of Object.entries(strong)) assert.ok(apart(plain, await picture(on(effect), 0.3)) > 1, `${name} changes the picture`);
  const none: Record<string, Effect> = {
    chromaticAberration: chromaticAberration({ amount: 0 }), glitch: glitch({ amount: 0 }), ripple: ripple({ amplitude: 0 }), bulge: bulge({ strength: 0 }), displace: displace({ amount: 0 }),
    crt: crt({ curve: 0, scanlines: 0, vignette: 0, aberration: 0, flicker: 0 })
  };
  for (const [name, effect] of Object.entries(none)) {
    const same = await picture(on(effect), 0.3);
    let worst = 0;
    for (let i = 0; i < plain.length; i++) worst = Math.max(worst, Math.abs(plain[i] - same[i]));
    // (crt fades the last hundredth of the picture at its edges)
    assert.ok(name === 'crt' ? apart(plain, same) < 0.5 : worst <= 2, `${name} at zero leaves the picture as it was (off by up to ${worst})`);
  }
});

test('an effect that works in premultiplied colour keeps a transparent edge clean', async () => {
  // a red square on nothing, over white, moved half a pixel: its edge is half red, half white
  const halfPixel = 'void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = texture(iChannel0, (fragCoord + vec2(0.5, 0.0)) / iResolution.xy); }';
  const over = (premultiplied: boolean) => composition({ size: [32, 16], duration: 1, background: '#fff', layers: [layer(paint(ctx => { ctx.fillStyle = '#f00'; ctx.fillRect(8, 0, 16, 16); }, { size: [32, 16] }), { effects: [shaderEffect(halfPixel, { premultiplied })] })] });
  near(await pixel(over(true), 0, 7, 8), [255, 128, 128, 255], 3, 'clean');
  // (mixed as plain colours, the invisible pixel beside it, which is black, darkens it)
  near(await pixel(over(false), 0, 7, 8), [191, 128, 128, 255], 4, 'darkened');
});

test('each transition starts as the first clip, ends as the second, and is neither in between', async () => {
  const one = () => layer(paint(ctx => { ctx.fillStyle = '#c33'; ctx.fillRect(0, 0, 96, 64); ctx.fillStyle = '#fff'; ctx.fillRect(10, 10, 30, 20); }, { size: [96, 64] }), { duration: 1 });
  const two = () => layer(paint(ctx => { ctx.fillStyle = '#36c'; ctx.fillRect(0, 0, 96, 64); ctx.fillStyle = '#000'; ctx.fillRect(50, 30, 36, 24); }, { size: [96, 64] }), { duration: 1 });
  const first = await picture(one()), second = await picture(two());
  const all: Record<string, () => Transition> = { noiseDissolve: () => noiseDissolve({ duration: 0.6 }), liquid: () => liquid({ duration: 0.6 }), glitchCut: () => glitchCut({ duration: 0.6 }), mosaic: () => mosaic({ duration: 0.6 }) };
  for (const [name, make] of Object.entries(all)) {
    // (the clips overlap from 0.4 s to 1 s)
    const film = () => sequence([one(), make(), two()], { size: [96, 64] });
    assert.ok(apart(first, await picture(film(), 0.4)) < 1.5, `${name} begins as the first clip`);
    assert.ok(apart(second, await picture(film(), 1 - 1 / 30)) < 6, `${name} is nearly the second clip at its last frame`);
    const middle = await picture(film(), 0.7);
    assert.ok(apart(first, middle) > 5 && apart(second, middle) > 5, `${name} is something of its own in the middle`);
    assert.equal(apart(second, await picture(film(), 1.2)), 0, `${name} leaves the second clip alone afterwards`);
  }
});

test('the code of every shader is there to read', () => {
  assert.ok(Object.keys(glsl).length >= 50);
  const shared = ['noise', 'gradientNoise', 'burn'];
  for (const [name, code] of Object.entries(glsl)) {
    if (shared.includes(name)) assert.match(code, /float (fbm|gnoise)|vec4 burnAt/, name);
    else assert.match(code, /void mainImage|vec4 transition/, name);
  }
});
