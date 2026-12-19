// Frame any sized source at draw time. Different windows can share the same take.
import { Path2D, TenvideoError, type Context2D, type Size, type Source } from '@tensorworks-net/tenvideo';

export interface TitleBar extends Size {
  title: string;
  time: number;
  color: string;
  background: string;
}
export type ChromeStyle = 'mac' | 'windows' | 'gnome' | ((ctx: Context2D, bar: TitleBar) => void);

export interface ChromeOptions {
  style?: ChromeStyle;
  theme?: 'light' | 'dark';
  title?: string;
  /** Logical pixels. Built-in bars scale with source width unless overridden. */
  height?: number;
  radius?: number;
  background?: string;
  color?: string;
  border?: string | false;
  cropTop?: number;    // remove a client-drawn title bar before adding this one
}

// Design sizes for a 1440-unit viewport. Keep controls, text and padding in
// this coordinate system even when the caller specifies a different height.
const barHeights = { mac: 32, windows: 34, gnome: 42 };

function titleBar(ctx: Context2D, style: ChromeStyle, bar: TitleBar, scale: number) {
  const { title, background, color } = bar;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, bar.width, bar.height);
  ctx.fillStyle = ctx.strokeStyle = color;
  if (typeof style === 'function') return style(ctx, bar);
  ctx.scale(scale, scale);
  const width = bar.width / scale, height = barHeights[style];
  const y = height / 2;
  const dot = (x: number, radius: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  if (style === 'mac') {
    ['#ff5f57', '#febc2e', '#28c840'].forEach((fill, i) => dot(16 + i * 20, 6, fill));
  } else {
    const x = width - (style === 'windows' ? 23 : 21);
    if (style === 'gnome') {
      ctx.save();
      ctx.globalAlpha *= 0.12;
      dot(x, 12, color);
      ctx.restore();
    } else {
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 50.5, y - 4.5, 9, 9);
      ctx.fillRect(x - 97, Math.floor(y), 10, 1);
    }
    ctx.lineWidth = style === 'gnome' ? 1.6 : 1.1;
    ctx.beginPath();
    ctx.moveTo(x - 4.5, y - 4.5); ctx.lineTo(x + 4.5, y + 4.5);
    ctx.moveTo(x + 4.5, y - 4.5); ctx.lineTo(x - 4.5, y + 4.5);
    ctx.stroke();
  }
  const left = style === 'windows' ? 16 : style === 'mac' ? 82 : 44;
  const right = width - (style === 'windows' ? 138 : left);
  if (title && right > left) {
    ctx.fillStyle = color;
    ctx.font = style === 'windows' ? '13px "Segoe UI", sans-serif'
      : style === 'mac' ? '600 13px Inter, sans-serif' : '600 14px Inter, sans-serif';
    ctx.textAlign = style === 'windows' ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, style === 'windows' ? left : width / 2, y, right - left);
  }
}

export function windowChrome(content: Source, options: ChromeOptions | ChromeStyle = {}): Source {
  const settings = typeof options === 'object' ? options : { style: options };
  const { style = 'mac', theme = 'light', title = content.name ?? '', cropTop = 0,
    background = theme === 'dark' ? '#252529' : '#f3f3f5', color = theme === 'dark' ? '#ededf0' : '#26262a',
    border = theme === 'dark' ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.16)' } = settings;
  if (typeof style !== 'function' && !['mac', 'windows', 'gnome'].includes(style)) throw new TenvideoError(`windowChrome(): unknown style "${style}"`);
  if (![settings.height ?? 0, settings.radius ?? 0, cropTop].every(n => Number.isFinite(n) && n >= 0)) throw new TenvideoError('windowChrome(): height, radius and cropTop must be non-negative');
  function barHeight(width: number) {
    if (settings.height !== undefined) return settings.height;
    if (typeof style === 'function') return 42;
    // Keep even-sized takes suitable for direct 4:2:0 output.
    const ideal = barHeights[style] * width / 1440;
    return 2 * Math.max(1, Math.round(ideal / 2));
  }
  function size(inner: Size): Size {
    if (cropTop >= inner.height) throw new TenvideoError('windowChrome(): cropTop must leave some of the picture visible');
    return { width: inner.width, height: inner.height - cropTop + barHeight(inner.width) };
  }
  const self: Source = {
    kind: 'window', name: content.name, size: content.size && size(content.size),
    sources: () => [content],
    async prepare(context) {
      await context.prepare(content);
      if (!content.size) throw new TenvideoError('windowChrome(): give the content a size');
      self.size = size(content.size);
      self.duration = content.duration;
      self.markers = content.markers;
    },
    audio: shown => content.audio?.(shown) ?? [],
    async draw(ctx, frame) {
      const { width, height: total } = frame.size;
      const height = barHeight(width);
      const scale = typeof style === 'function' || !height ? 1 : height / barHeights[style];
      const radius = settings.radius ?? (style === 'mac' ? 10 : 8) * scale;
      const shape = new Path2D();
      shape.roundRect(0, 0, width, total, Math.min(radius, width / 2, total / 2));
      ctx.save();
      try {
        ctx.clip(shape);
        ctx.save();
        try {
          ctx.beginPath();
          ctx.rect(0, height, width, total - height);
          ctx.clip();
          ctx.translate(0, height - cropTop);
          await content.draw(ctx, { ...frame, size: content.size!, floats: undefined });
        } finally { ctx.restore(); }
        if (height > 0) {
          ctx.save();
          try {
            ctx.beginPath();
            ctx.rect(0, 0, width, height);
            ctx.clip();
            titleBar(ctx, style, { width, height, title, background, color, time: frame.time }, scale);
          } finally { ctx.restore(); }
        }
        if (border) {
          ctx.strokeStyle = border;
          ctx.lineWidth = 2 * scale;
          ctx.stroke(shape);
          ctx.fillStyle = border;
          ctx.fillRect(0, height - scale, width, scale);
        }
      } finally { ctx.restore(); }
    }
  };
  return self;
}
