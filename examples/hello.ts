// The smallest useful composition: a background, a title that arrives and leaves, a line beneath it.
//
//   npx tenvideo render examples/hello.ts
//   npx tenvideo render examples/hello.ts --set title="Hello, world" --set seconds=6
//   npx tenvideo still examples/hello.ts --at 1.5
//
// It is a function with its values as options, so another script can use it with other ones:
//
//   import { hello } from './hello.ts';
//   sequence([layer(hello({ title: 'Part one' })), crossfade(), layer(hello({ title: 'Part two', colors: ['#022c22', '#065f46'] }))])
import { composition, fade, layer, linearGradient, slide, solid, text, type Composition } from '@tensorworks-net/tenvideo';

export interface HelloOptions {
  title?: string;
  subtitle?: string;
  colors?: string[];         // the background's gradient
  accent?: string;           // the subtitle's colour
  seconds?: number;          // Default 4
  font?: string;
}

export function hello({ title = 'Hello, Tenvideo', subtitle = 'video from code', colors = ['#0f172a', '#312e81'], accent = '#a5b4fc', seconds = 4, font = 'Inter, sans-serif' }: HelloOptions = {}): Composition {
  return composition({
    size: [1920, 1080],
    fps: 60,
    duration: seconds,
    layers: [
      solid(linearGradient(colors, { angle: 135 })),
      layer(text(title, { size: 150, weight: 700, font }), {
        position: [960, 500],
        enter: slide({ from: 'bottom', distance: 60, duration: 0.8 }),
        exit: fade({ duration: 0.5 })
      }),
      layer(text(subtitle, { size: 52, fill: accent, font, letterSpacing: 4 }), {
        start: 0.5,
        position: [960, 650],
        enter: fade({ duration: 0.8 }),
        exit: fade({ duration: 0.5 })
      })
    ]
  });
}

export default hello;
