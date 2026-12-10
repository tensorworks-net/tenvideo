// The engine and its link: programs, textures, buffers and pixels, through the shared file and through the socket.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { PassRequest } from '../src/engine.ts';
import { closeShaders, configureShaders, Runner, ShaderCompileError } from '../src/runner.ts';
import { unmask } from '../src/socket.ts';

const VERTEX = '#version 300 es\nin vec2 fw_corner;\nvoid main() { gl_Position = vec4(fw_corner, 0.0, 1.0); }';
const head = '#version 300 es\nprecision highp float;\nout vec4 color;\n';

after(() => closeShaders());

test('unmask undoes a frame mask at any offset and length', () => {
  const mask = Uint8Array.from([0x12, 0xa7, 0x5c, 0xff]);
  for (const [start, length] of [[0, 0], [0, 1], [0, 64], [1, 63], [3, 17], [5, 1024], [2, 3]]) {
    const plain = Buffer.alloc(start + length + 3);
    for (let i = 0; i < plain.length; i++) plain[i] = (i * 31 + 7) & 255;
    const masked = Buffer.from(plain);
    for (let i = 0; i < length; i++) masked[start + i] ^= mask[i & 3];
    unmask(masked, start, length, mask);
    assert.deepEqual(masked, plain, `start ${start}, length ${length}`);
  }
});

for (const link of ['auto', 'socket'] as const) {
  test(`a runner draws, reads textures and keeps buffers (pixels by ${link === 'auto' ? 'file' : 'socket'})`, async () => {
    configureShaders({ link });
    const runner = await Runner.start();
    try {
      if (link === 'socket') assert.equal(runner.info.link, 'socket');
      assert.ok(runner.info.maxTexture >= 4096);
      const width = 64, height = 32;

      // a gradient: red grows to the right, green grows upwards (GL's y), blue from a uniform
      const gradient = await runner.compile(VERTEX, `${head}uniform float blue; uniform vec2 size;\nvoid main() { color = vec4(gl_FragCoord.xy / size, blue, 1.0); }`);
      assert.deepEqual(gradient.uniforms.map(u => `${u.type} ${u.name}`).sort(), ['float blue', 'vec2 size']);
      let pixels = (await runner.render(width, height, [{ program: gradient.id, uniforms: { blue: 0.5, size: [width, height] }, samplers: {} }]))!;
      assert.equal(pixels.length, width * height * 4);
      const at = (x: number, y: number) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
      // (the first row is the top one: where GL's y is greatest)
      assert.deepEqual(at(0, 0), [2, 251, 128, 255]);
      assert.deepEqual(at(63, 31), [253, 4, 128, 255]);

      // a texture comes back as it went in: the right way up, alpha not multiplied in
      const picture = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) picture.set([x * 4, y * 8, 200, y < 16 ? 255 : 100], (y * width + x) * 4);
      await runner.texture('t/picture', picture, width, height, { filter: 'nearest' });
      const copy = await runner.compile(VERTEX, `${head}uniform sampler2D image; uniform vec2 size;\nvoid main() { color = texture(image, gl_FragCoord.xy / size); }`);
      pixels = (await runner.render(width, height, [{ program: copy.id, uniforms: { size: [width, height] }, samplers: { image: { texture: 't/picture' } } }]))!;
      assert.deepEqual(Buffer.from(pixels), Buffer.from(picture));

      // a buffer that reads itself counts frames: each render adds 1/255 to what the one before left
      const count = await runner.compile(VERTEX, `${head}uniform sampler2D self;\nvoid main() { color = texelFetch(self, ivec2(gl_FragCoord.xy), 0) + vec4(1.0 / 255.0); }`);
      const show = await runner.compile(VERTEX, `${head}uniform sampler2D counter;\nvoid main() { color = vec4(texelFetch(counter, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }`);
      const passes: PassRequest[] = [
        { program: count.id, target: 't/count', float: true, uniforms: {}, samplers: { self: { buffer: 't/count' } } },
        { program: show.id, uniforms: {}, samplers: { counter: { buffer: 't/count' } } }
      ];
      for (let n = 1; n <= 3; n++) {
        pixels = (await runner.render(width, height, passes))!;
        assert.equal(pixels[0], n, `after ${n} renders`);
      }
      assert.equal(await runner.render(width, height, passes.slice(0, 1), false), undefined);
      await runner.forget('t/', true);
      pixels = (await runner.render(width, height, passes))!;
      assert.equal(pixels[0], 1, 'started over');

      // a mistake comes back as the compiler's words
      await assert.rejects(runner.compile(VERTEX, `${head}void main() { color = vec4(nothing); }`), (error: unknown) => error instanceof ShaderCompileError && error.stage === 'fragment' && /nothing/.test(error.log));

      // a full HD picture both ways, timed
      const big = new Uint8Array(1920 * 1080 * 4).fill(180);
      const began = performance.now();
      for (let i = 0; i < 5; i++) {
        await runner.texture('t/big', big, 1920, 1080);
        pixels = (await runner.render(1920, 1080, [{ program: copy.id, uniforms: { size: [1920, 1080] }, samplers: { image: { texture: 't/big' } } }]))!;
      }
      assert.equal(pixels[pixels.length - 2], 180);
      console.log(`  1080p in and out by ${runner.info.link}: ${((performance.now() - began) / 5).toFixed(0)} ms a frame (${runner.info.renderer})`);
    } finally {
      await runner.close();
      configureShaders({ link: 'auto' });
    }
  });
}
