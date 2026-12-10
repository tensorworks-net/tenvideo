// A listening tour of @tensorworks-net/tenvideo-synth: seven seconds of music in each style it can write, then every sound
// effect, each named on screen as it plays.
//
//   npx tenvideo render examples/sounds.ts
//   npx tenvideo render examples/sounds.ts --set seed=3 --set seconds=5 --set 'styles=["lofi","house"]'
//
// Exported: a card that plays one style (`styleCard`) and the reel of sound effects (`sfxReel`).
import { composition, crossfade, fade, group, layer, linearGradient, sequence, slide, solid, text, type Composition, type Layer } from '@tensorworks-net/tenvideo';
import { generate, sfx, song, styles as everyStyle, type Style } from '@tensorworks-net/tenvideo-synth';

const font = 'Inter, sans-serif';
const colors: Record<Style, [string, string]> = {
  ambient: ['#0f766e', '#134e4a'], lofi: ['#7c2d12', '#431407'], corporate: ['#1d4ed8', '#1e3a8a'], cinematic: ['#3f3f46', '#18181b'],
  chiptune: ['#15803d', '#14532d'], house: ['#a21caf', '#581c87'], synthwave: ['#be185d', '#4c1d95'], acoustic: ['#b45309', '#78350f']
};
type SfxName = keyof typeof sfx;

// A card that names a style and plays a piece in it; in a sequence, the sound crosses over with the picture
export function styleCard(style: Style, { seed = 7, seconds = 7, gradient = colors[style] }: { seed?: number; seconds?: number; gradient?: string[] } = {}): Layer {
  return layer(group({
    size: [1280, 720],
    layers: [
      solid(linearGradient(gradient, { angle: 135 })),
      layer(text(style, { size: 130, weight: 800, font }), { position: [640, 310], enter: slide({ distance: 40, duration: 0.6 }) }),
      layer(text(`generate({ style: '${style}', seed: ${seed} })`, { size: 30, font, fill: 'rgba(255, 255, 255, 0.75)' }), { position: [640, 430], start: 0.3, enter: fade() }),
      layer(song(generate({ style, seed }), { name: style, loop: true }))
    ]
  }), { duration: seconds });
}

// Sound effects one after another, each named while it plays. `room` is how long each gets, in seconds
export function sfxReel({ names = Object.keys(sfx) as SfxName[], room = {}, title = 'sound effects' }: { names?: SfxName[]; room?: Partial<Record<SfxName, number>>; title?: string } = {}): Layer {
  const needs: Partial<Record<SfxName, number>> = { riser: 2.6, impact: 2.4, sparkle: 2.4, chime: 2, ding: 1.8, ...room };
  const effects: Layer[] = [];
  let at = 0.6;
  for (const name of names) {
    const length = needs[name] ?? 1.3;
    effects.push(
      layer(text(`sfx.${name}()`, { size: 90, weight: 700, font }), { position: [640, 360], start: at, duration: length, enter: fade({ duration: 0.12 }), exit: fade({ duration: 0.15 }) }),
      layer(sfx[name](), { start: at + 0.15 })
    );
    at += length;
  }
  return layer(group({
    size: [1280, 720],
    layers: [solid(linearGradient(['#0f172a', '#1e293b'])), layer(text(title, { size: 36, font, fill: '#94a3b8', letterSpacing: 4 }), { position: [640, 120] }), ...effects]
  }), { duration: at + 0.6 });
}

export function soundsFilm({ styles = [...everyStyle], seed = 7, seconds = 7 }: { styles?: Style[]; seed?: number; seconds?: number } = {}): Composition {
  const cards = styles.map(style => styleCard(style, { seed, seconds }));
  return composition({
    size: [1280, 720],
    fps: 30,
    layers: [sequence([...cards.flatMap(card => [card, crossfade({ duration: 0.6 })]), sfxReel()])]
  });
}

export default soundsFilm;
