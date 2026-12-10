// Compositions for the parallel rendering tests and the speed measurement: text, shapes, gradients and effects
// that move, so every frame differs and each takes some work to draw. Loaded by worker threads by module path.
//
//   node --conditions=source packages/core/src/cli.ts render packages/core/test/fixtures/busy.ts --set seconds=4
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { threadId } from 'node:worker_threads';
import {
  blur, composition, defineSource, dropShadow, ellipse, glow, grain, layer, linearGradient, paint, rect, solid, star, text, type Composition, type SizeLike
} from '../../src/index.ts';

export interface BusyOptions {
  size?: SizeLike;
  seconds?: number;
  fps?: number;
  words?: string;
  count?: number;          // shapes going round
  background?: boolean;    // false: transparent where nothing is drawn
  grain?: boolean;         // film grain over everything (hard work for an encoder)
}

export function busy({ size = [320, 180], seconds = 2, fps = 30, words = 'Parallel', count = 12, background = true, grain: grainy = true }: BusyOptions = {}): Composition {
  const [width, height] = Array.isArray(size) ? size : [(size as { width: number }).width, (size as { height: number }).height];
  const unit = width / 320;
  return composition({
    name: 'busy', size: [width, height], fps, duration: seconds,
    layers: [
      ...(background ? [solid(time => linearGradient(['#0f172a', '#4338ca', '#db2777'], { angle: 120 + time * 40 }))] : []),
      ...Array.from({ length: count }, (_, i) => layer(i % 2 ? star({ size: [28 * unit, 28 * unit], fill: '#facc15' }) : ellipse({ size: [24 * unit, 24 * unit], fill: `hsl(${i * 30}, 80%, 60%)` }), {
        position: time => {
          const angle = time * 1.3 + (i / count) * Math.PI * 2;
          return [width / 2 + Math.cos(angle) * width * 0.35, height / 2 + Math.sin(angle) * height * 0.33];
        },
        rotation: time => time * 90 + i * 15,
        effects: i % 3 === 0 ? [blur(time => 1 + 2 * Math.abs(Math.sin(time * 2 + i)))] : [dropShadow({ y: 3 * unit, blur: 6 * unit })]
      })),
      layer(rect({ size: [150 * unit, 54 * unit], radius: 12 * unit, fill: 'rgba(255,255,255,0.12)' }), { position: [width / 2, height / 2], effects: [dropShadow({ y: 6 * unit, blur: 18 * unit })] }),
      layer(text(words, { size: 30 * unit, weight: 700, fill: '#fff' }), {
        position: [width / 2, height / 2], scale: time => 1 + 0.08 * Math.sin(time * 3),
        effects: [glow({ radius: 8 * unit })]
      }),
      layer(text(time => `${time.toFixed(2)} s`, { size: 12 * unit, fill: '#cbd5e1' }), { position: [width - 36 * unit, height - 14 * unit] }),
      ...(grainy ? [layer(solid('#808080'), { opacity: 0.12, blend: 'overlay', effects: [grain({ amount: 0.6 })] })] : [])
    ]
  });
}
export default busy;

// the same, with nothing beneath: frames that keep transparency
export const clear = () => busy({ background: false, seconds: 1 });

// a composition that fails part way, at frame 7
export const broken = () => composition({
  size: [64, 36], fps: 10, duration: 2,
  layers: [solid('#123'), paint((ctx, frame) => { if (frame.frame === 7) throw new Error('frame 7 cannot be drawn'); ctx.fillStyle = '#fff'; ctx.fillRect(frame.frame * 4, 0, 4, 36); })]
});

// a composition that comes out differently on every thread: what a module must not do
export const differs = () => composition({ size: [64, 36], fps: 10, duration: threadId === 0 ? 2 : 3, layers: [solid('#000')] });

// A source that bakes into the cache as a browser recording does: made when the cache does not have it or the
// render did not ask to reuse it, and noted in made.log each time it is made
export const baked = () => {
  let colour = '#000';
  const source = defineSource({
    kind: 'baked', size: { width: 64, height: 36 }, duration: 2,
    prepare(context) {
      const dir = join(context.cacheDir, 'baked'), file = join(dir, 'colour.txt');
      if (!(context.reuse && existsSync(file))) {
        mkdirSync(dir, { recursive: true });
        appendFileSync(join(dir, 'made.log'), `made on thread ${threadId}\n`);
        writeFileSync(file, '#3a7');
      }
      colour = '#3a7';
    },
    draw(ctx, frame) { ctx.fillStyle = colour; ctx.fillRect(0, 0, 64, 36); ctx.fillStyle = '#fff'; ctx.fillRect(frame.frame * 3, 10, 3, 16); }
  });
  return composition({ size: [64, 36], fps: 10, layers: [source] });
};
