// Rasterize an opaque background directly into the renderer's linear-light accumulator.
// Stop interpolation follows the canvas (sRGB). For normal source-over drawing the canvas
// contains just the premultiplied foreground, so the background never passes through bytes.
import { parseColor, type Rgba } from './color.ts';
import { toLinear } from './deep.ts';
import type { Gradient } from './fill.ts';
import { clamp, type Size } from './types.ts';

const light = new Float32Array(65536);
for (let i = 0; i < light.length; i++) light[i] = toLinear(i / 65535);

export type GradientRaster = (out: Float32Array, foreground?: Uint8Array) => void;

export function gradientRaster(fill: Gradient, size: Size, width: number, height: number): GradientRaster | undefined {
  const stops: { at: number; rgba: Rgba }[] = [];
  for (const [offset, color] of fill.stops) {
    // Unsupported CSS colors and transparent stops retain the native canvas behavior.
    let rgba;
    try { rgba = parseColor(color); } catch { return; }
    if (rgba[3] !== 1 || !rgba.every(Number.isFinite) || !Number.isFinite(offset)) return;
    stops.push({ at: clamp(offset), rgba });
  }
  if (stops.length < 2) return;
  stops.sort((a, b) => a.at - b.at);
  const { width: w, height: h } = size;
  const cx = fill.center[0] * w, cy = fill.center[1] * h;
  const angle = fill.angle * Math.PI / 180, dx = Math.sin(angle), dy = -Math.cos(angle);
  const span = Math.abs(w * dx) + Math.abs(h * dy);
  const radius = Math.max(1e-3, Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) * fill.radius);
  const stepX = w / width, stepY = h / height;
  return (out, foreground) => {
    let right = 1;
    for (let y = 0, i = 0; y < height; y++) {
      const v = (y + 0.5) * stepY;
      for (let x = 0; x < width; x++, i += 4) {
        const u = (x + 0.5) * stepX;
        let t;
        if (fill.type === 'linear') t = 0.5 + ((u - w / 2) * dx + (v - h / 2) * dy) / span;
        else if (fill.type === 'radial') t = Math.hypot(u - cx, v - cy) / radius;
        else {
          const turns = (Math.atan2(v - cy, u - cx) - angle) / (2 * Math.PI) + 0.25;
          t = turns - Math.floor(turns);
        }
        while (right > 1 && t < stops[right - 1].at) right--;
        while (right < stops.length - 1 && t >= stops[right].at) right++;
        const a = stops[right - 1], b = stops[right];
        const k = t >= b.at ? 1 : t <= a.at ? 0 : (t - a.at) / (b.at - a.at);
        const visible = foreground ? 1 - foreground[i + 3] / 255 : 1;
        for (let c = 0; c < 3; c++) {
          const background = a.rgba[c] + (b.rgba[c] - a.rgba[c]) * k;
          const value = (foreground ? foreground[i + c] : 0) + visible * background;
          out[i + c] = light[Math.min(65535, Math.round(value * 257))];
        }
        out[i + 3] = 1;
      }
    }
  };
}
