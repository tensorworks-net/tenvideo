// A title card: a gradient, a title that slides up, a line beneath it that fades in. Used by several scripts.
//
//   import { titleCard } from './lib/cards.ts';
//   sequence([titleCard('one', { note: 'the first' }), crossfade(), titleCard('two', { colors: ['#16a34a', '#15803d'] })])
import { fade, group, layer, linearGradient, slide, solid, text, toSize, type Layer, type LayerLike, type SizeLike } from '@tensorworks-net/tenvideo';

export interface TitleCardOptions {
  note?: string;                    // the line beneath the title
  colors?: string[];                // the gradient behind it. Default indigo to violet
  angle?: number;                   // …and its angle in degrees. Default 135
  size?: SizeLike;                  // Default 1920×1080
  duration?: number;                // seconds. Default 2; undefined: as long as what it is put in
  font?: string;                    // Default 'Inter, sans-serif'
  titleSize?: number;               // Default 170 on a 1080-high card, in proportion on others
  ink?: string;                     // the title's colour. Default white
  more?: LayerLike[];               // layers to add on top: a song, a picture
}

export function titleCard(title: string, { note, colors = ['#4f46e5', '#7c3aed'], angle = 135, size = [1920, 1080], duration = 2, font = 'Inter, sans-serif', titleSize, ink = '#fff', more = [] }: TitleCardOptions = {}): Layer {
  const { width, height } = toSize(size), unit = height / 1080, big = titleSize ?? 170 * unit;
  return layer(group({
    size: [width, height],
    layers: [
      solid(linearGradient(colors, { angle })),
      layer(text(title, { size: big, weight: 800, font, fill: ink }), { position: [width / 2, height * 0.463], enter: slide({ distance: 50 * unit, duration: 0.7 }) }),
      ...(note ? [layer(text(note, { size: big * 0.26, font, fill: ink }), { position: [width / 2, height * 0.463 + big * 0.94], opacity: 0.75, start: 0.25, enter: fade({ duration: 0.7 }) })] : []),
      ...more
    ]
  }), { duration });
}
