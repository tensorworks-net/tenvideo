// Small tools for drawing with `paint`, shared by the scripts here: how far along something is, a pulse on the
// beat, and type set the way a tape sleeve sets it.
//
//   import { beatPulse, print, progress } from './lib/draw.ts';
import { easeOutCubic, type Context2D, type Ease } from '@tensorworks-net/tenvideo';

export const TAU = Math.PI * 2;
export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

// How far along (0 to 1) something is that begins at `start` and takes `length` seconds
export const progress = (time: number, start: number, length: number, ease: Ease = easeOutCubic) => ease(clamp01((time - start) / length));

// Which beat it is at `time`, counting from 0, and a value that is 1 on every beat and dies away before the next
export const beatNumber = (time: number, bpm = 120) => Math.floor((time * bpm) / 60 + 1e-6);
export const beatPulse = (time: number, bpm = 120, sharpness = 5) => Math.exp(-sharpness * (((time * bpm) / 60 + 1e-6) % 1));

export interface PrintStyle {
  size: number;
  color?: string;                            // Default white
  weight?: number;                           // Default 800
  align?: 'left' | 'center' | 'right';       // Default 'left'
  slant?: number;                            // how far it leans: 0.2 is an italic. Default 0
  wide?: number;                             // stretched sideways: 1.2 is a fifth wider. Default 1
  spacing?: number;                          // units between letters. Default 0
  alpha?: number;                            // Default 1
  font?: string;                             // Default 'Inter, sans-serif'
}

// A line of type at (x, y), its baseline
export function print(ctx: Context2D, words: string, x: number, y: number, { size, color = '#fff', weight = 800, align = 'left', slant = 0, wide = 1, spacing = 0, alpha = 1, font = 'Inter, sans-serif' }: PrintStyle) {
  if (alpha <= 0 || !words) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.transform(wide, 0, -slant, 1, 0, 0);
  ctx.globalAlpha *= alpha;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.letterSpacing = `${spacing}px`;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.fillText(words, 0, 0);
  ctx.restore();
}

// Type that fades in while it slides the last little way: its alpha, and how far it still has to go
export const entering = (time: number, start: number, { distance = 18, duration = 0.45 }: { distance?: number; duration?: number } = {}) => {
  const alpha = progress(time, start, duration);
  return { alpha, shift: -distance * (1 - alpha) };
};
