// Layers, the way an image editor has them, moving: blend modes, masks, mattes, effects, an adjustment layer,
// and frosted glass.
//
//   npx tenvideo render examples/layers.ts
//
//   npx tenvideo render examples/layers.ts --comp mattesFilm      the matte and the glass alone
//
// The three demonstrations and the card they sit in are exported, each with its values as options:
//
//   import { glass, lights, showcase } from './layers.ts';
//   layer(lights({ colors: ['#f0f', '#0ff', '#ff0'], speed: 2 }), { scale: 0.5 })
import {
  adjustment, backdrop, blur, clipRect, composition, dropShadow, ellipse, fade, group, grow, keyframes, layer, linearGradient, matte, path,
  rect, saturate, slide, solid, text, tween, vignette, wiggle, type Composition, type Group, type Layer, type LayerLike, type Vec2
} from '@tensorworks-net/tenvideo';

const font = 'Inter, sans-serif';
export const label = (words: string, position: Vec2, start = 0): Layer =>
  layer(text(words, { size: 30, font, fill: '#94a3b8', letterSpacing: 2 }), { position, start, enter: fade({ duration: 0.6 }) });

// 1. Blend modes: lights that add up to white where they meet
export function lights({ colors = ['#ff3b30', '#34c759', '#0a84ff'], size = 480, speed = 0.9 }: { colors?: string[]; size?: number; speed?: number } = {}): Group {
  return group({
    size: [size, size],
    layers: colors.map((color, i) =>
      layer(ellipse({ size: [size * 0.58, size * 0.58], fill: color }), {
        blend: 'screen',
        // (each circles the middle, an equal part of a turn apart)
        position: time => {
          const angle = time * speed + (i * Math.PI * 2) / colors.length;
          return [size / 2 + Math.cos(angle) * size / 6, size / 2 + Math.sin(angle) * size / 6];
        }
      }))
  });
}

// 2. A matte: a turning gradient shows only where the letters are
export function matted({ words = 'MATTE', colors = ['#f472b6', '#facc15', '#22d3ee'], size = 480, turn = 50 }: { words?: string; colors?: string[]; size?: number; turn?: number } = {}): Group {
  return group({
    size: [size, size],
    layers: [
      layer(solid(time => linearGradient(colors, { angle: 90 + time * turn })), {
        mask: matte(text(words, { size: (size * 1.23) / Math.max(4, words.length), weight: 900, font }))
      })
    ]
  });
}

// 3. Frosted glass: a backdrop layer blurs whatever is beneath it, and is cut to a rounded box
export function glass({ words = 'glass', amount = 18 }: { words?: string; amount?: number } = {}): Group {
  return group({
    size: [480, 480],
    layers: [
      layer(rect({ size: [150, 150], radius: 28, fill: '#f97316' }), { position: [150, 170], rotation: time => time * 40 }),
      layer(ellipse({ size: [170, 170], fill: '#a855f7' }), { position: keyframes<Vec2>([[0, [330, 330]], [3, [250, 250], 'easeInOutSine'], [6, [330, 330], 'easeInOutSine']], { loop: true }) }),
      layer(backdrop({ size: [300, 190] }), { position: [240, 260], mask: clipRect({ radius: 28 }), effects: [blur(amount), saturate(1.4)] }),
      layer(rect({ size: [300, 190], radius: 28, fill: 'rgba(255, 255, 255, 0.14)', stroke: 'rgba(255, 255, 255, 0.5)', strokeWidth: 1.5 }), { position: [240, 260] }),
      layer(text(words, { size: 44, weight: 600, font }), { position: [240, 260] })
    ]
  });
}

// 2 and 3 alone, side by side: a film of just the matte and the glass
//   npx tenvideo render examples/layers.ts --comp mattesFilm --set words=LAYER --set on=frost
export function mattesFilm({ words = 'MATTE', on = 'glass', colors = ['#1e293b', '#0f172a'], seconds = 6 }: { words?: string; on?: string; colors?: string[]; seconds?: number } = {}): Composition {
  return composition({
    size: [1920, 1080],
    fps: 60,
    duration: seconds,
    layers: [
      solid(linearGradient(colors)),
      layer(matted({ words }), { position: [520, 540], scale: 1.5, enter: fade({ duration: 0.6 }) }),
      layer(glass({ words: on }), { position: [1400, 540], scale: 1.5, start: 0.3, enter: fade({ duration: 0.6 }) })
    ]
  });
}

// A dark rounded card with a shadow, holding anything 480 units square
export function showcase(content: LayerLike, { position = [960, 500], start = 0, size = 480, fill = '#0b1220' }: { position?: Vec2; start?: number; size?: number; fill?: string } = {}): Layer {
  return layer(group({
    size: [size, size],
    layers: [rect({ size: [size, size], radius: 36, fill }), layer(content, { mask: clipRect({ radius: 36 }) })]
  }), {
    position, start,
    effects: [dropShadow({ y: 24, blur: 60, color: 'rgba(0, 0, 0, 0.5)' })],
    enter: grow({ from: 0.9, duration: 0.7 })
  });
}

export function layersFilm({ title = 'Layers', seconds = 7 }: { title?: string; seconds?: number } = {}): Composition {
  return composition({
    size: [1920, 1080],
    fps: 60,
    duration: seconds,
    layers: [
      solid(linearGradient(['#1e293b', '#0f172a'])),
      showcase(lights(), { position: [400, 500], start: 0.2 }), showcase(matted(), { position: [960, 500], start: 0.5 }), showcase(glass(), { position: [1520, 500], start: 0.8 }),
      label('BLEND MODES', [400, 800], 0.6), label('MATTES', [960, 800], 0.9), label('BACKDROP EFFECTS', [1520, 800], 1.2),
      // a line that draws itself on, and a title that never quite sits still
      layer(path('M0 20 C 120 -20, 240 60, 360 20 S 600 -20, 720 20', { size: [720, 40], stroke: '#38bdf8', strokeWidth: 5, lineCap: 'round', trim: tween([0, 0] as const, [0, 1] as const, { start: 1.2, duration: 1.6 }) }), { position: [960, 930] }),
      layer(text(title, { size: 72, weight: 800, font }), { position: [960, 150], rotation: wiggle(0.6, 1.2), enter: slide({ from: 'top', duration: 0.8 }) }),
      // over everything: colour that arrives, and a vignette, as one adjustment layer
      // (add grain({ amount: 0.05 }) for film grain; moving noise makes a much larger file at the default quality)
      adjustment([saturate(tween(0, 1, { duration: 1.5 })), vignette({ amount: 0.45 })])
    ]
  });
}

export default layersFilm;
