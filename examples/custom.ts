// Writing your own: a source, an effect and a transition, each a few lines against the same contracts the
// built-in ones use. docs/modules.md walks through this file.
//
//   npx tenvideo render examples/custom.ts
//   npx tenvideo render examples/custom.ts --comp scanlinesFilm     the effect and the transition alone
//
// All four are exported and take their values as options, so they work in any script:
//
//   import { blinds, countdown, scanlines, warm } from './custom.ts';
//   layer(anything, { effects: [scanlines(0.4), warm(0.5)] })
import {
  composition, defineEffect, defineSource, defineTransition, easeInOutCubic, layer, param, pixelEffect, sequence, solid, text,
  type Animatable, type Composition, type Effect, type Source, type Transition, type TransitionOptions
} from '@tensorworks-net/tenvideo';

// ---- a source: a ring that fills as its layer's time passes ------------------------------------------------------
export function countdown({ size = 300, color = '#38bdf8', seconds = 3 }: { size?: number; color?: string; seconds?: number } = {}): Source {
  return defineSource({
    kind: 'countdown',
    size: { width: size, height: size },
    duration: seconds,
    draw(ctx, frame) {
      const middle = size / 2, radius = size * 0.42, done = Math.min(1, frame.time / seconds);
      ctx.lineWidth = size * 0.06;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.beginPath(); ctx.arc(middle, middle, radius, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = color;
      ctx.beginPath(); ctx.arc(middle, middle, radius, -Math.PI / 2, -Math.PI / 2 + done * Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${size * 0.34}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.max(1, Math.ceil(seconds - frame.time))), middle, middle + size * 0.02);
    }
  });
}

// ---- an effect, the short way: a CSS filter -----------------------------------------------------------------------
export const warm = (amount: Animatable<number> = 1): Effect => defineEffect({
  kind: 'warm',
  css: frame => { const a = param(amount, frame); return `sepia(${0.35 * a}) saturate(${1 + 0.4 * a})`; }
});

// ---- an effect, the long way: on the pixels -----------------------------------------------------------------------
// Darkens every other pair of rows, like a television's scanlines
export const scanlines = (strength = 0.25): Effect =>
  pixelEffect('scanlines', (data, width, height, frame) => {
    const every = Math.max(2, Math.round(4 * frame.density));
    for (let y = 0; y < height; y++) {
      if (y % every >= every / 2) continue;
      for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
        data[i] *= 1 - strength; data[i + 1] *= 1 - strength; data[i + 2] *= 1 - strength;
      }
    }
  });

// ---- a transition: the new clip opens like blinds -----------------------------------------------------------------
export const blinds = ({ slats = 12, ...options }: TransitionOptions & { slats?: number } = {}): Transition =>
  defineTransition('blinds', options, easeInOutCubic, (ctx, { from, to, progress, size }) => {
    from.draw(ctx);
    const slat = size.height / slats;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < slats; i++) ctx.rect(0, i * slat, size.width, slat * progress);
    ctx.clip();
    to.draw(ctx);
    ctx.restore();
  });

// A plain card with a few words on it
export const card = (words: string, background: string, seconds = 2) =>
  layer(composition({ size: [1280, 720], layers: [solid(background), text(words, { size: 90, weight: 700, font: 'Inter, sans-serif' })] }), { duration: seconds });

// The scanlines and the blinds alone: one card under the effect, and the transition opening on the next
//   npx tenvideo render examples/custom.ts --comp scanlinesFilm --set strength=0.4 --set slats=20
export function scanlinesFilm({ words = ['scanlines', 'blinds'], colors = ['#0e7490', '#1d4ed8'], strength = 0.25, slats = 12, seconds = 2.5 }: { words?: string[]; colors?: string[]; strength?: number; slats?: number; seconds?: number } = {}): Composition {
  return composition({
    size: [1280, 720],
    fps: 60,
    layers: [
      sequence([
        layer(card(words[0], colors[0], seconds), { effects: [scanlines(strength)] }),
        blinds({ duration: 0.8, slats }),
        card(words[1], colors[1], seconds)
      ])
    ]
  });
}

export function customFilm({ color = '#38bdf8', seconds = 3, slats = 12 }: { color?: string; seconds?: number; slats?: number } = {}): Composition {
  return composition({
    size: [1280, 720],
    fps: 60,
    layers: [
      sequence([
        layer(composition({ size: [1280, 720], layers: [solid('#0f172a'), countdown({ color, seconds })] }), { effects: [scanlines()] }),
        blinds({ duration: 0.8, slats }),
        card('your own source', '#1d4ed8'),
        blinds({ duration: 0.8, slats: slats * 2 }),
        layer(card('effect and transition', '#0e7490'), { effects: [warm()] })
      ])
    ]
  });
}

export default customFilm;
