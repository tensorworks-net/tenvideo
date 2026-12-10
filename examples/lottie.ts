// A Lottie animation is a layer like any other: looped, slowed, scaled (it stays sharp: it is vectors), tinted.
//
//   npx tenvideo render examples/lottie.ts
//
// `burst()` is exported: the animation in assets/, as a source, for any script (promo.ts uses it).
import { composition, hueRotate, layer, linearGradient, solid, text, type Composition, type Source } from '@tensorworks-net/tenvideo';
import { lottie, type LottieOptions } from '@tensorworks-net/tenvideo-lottie';
import { join } from 'node:path';

export const burst = (options: LottieOptions = {}): Source => lottie(join(import.meta.dirname, 'assets/burst.json'), options);

export function lottieFilm({ caption = 'one file, three layers', seconds = 4 }: { caption?: string; seconds?: number } = {}): Composition {
  return composition({
    size: [1920, 1080],
    fps: 60,
    duration: seconds,
    layers: [
      solid(linearGradient(['#111827', '#1f2937'])),
      layer(burst(), { position: [480, 540], loop: true }),
      layer(burst(), { position: [960, 540], scale: 2.4, speed: 0.5, loop: true }),
      layer(burst(), { position: [1440, 540], loop: true, start: 0.5, rotation: 22.5, effects: [hueRotate(time => time * 90)] }),
      layer(text(caption, { size: 40, fill: '#9ca3af', font: 'Inter, sans-serif' }), { position: [960, 990] })
    ]
  });
}

export default lottieFilm;
