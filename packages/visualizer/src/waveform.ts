// The shape of a sound: the whole of it with what has played filled in, a strip that scrolls past a line marking
// now, or an oscilloscope of the wave itself.
//
//   layer(waveform(music, { size: [1600, 160] }))                                         // scrolling bars
//   layer(waveform('talk.mp3', { mode: 'overview', size: [1600, 120], color: '#f43f5e' }))  // the whole file, filling as it plays
//   layer(waveform(music, { mode: 'scope', size: [800, 300], lineWidth: 3 }))              // the wave, now
//
// Heights are normalized: the loudest moment of the sound reaches the edge (times `gain`).
import { fillStyle, resolve, toSize, type Animatable, type Context2D, type DrawContext, type Fill, type SizeLike, type Source, type Vec2 } from '@tensorworks-net/tenvideo';
import { envelope, envelopeLevel, type Envelope } from './analysis.ts';
import type { AudioData, AudioInput, DecodeOptions } from './audio.ts';
import { describeSound, prepareSound, soundTime } from './common.ts';
import type { SyncOptions } from './level.ts';
import { traceSmooth } from './path.ts';

export interface WaveformOptions extends SyncOptions, Omit<DecodeOptions, 'channels'> {
  name?: string;
  size?: SizeLike;                    // Default: the size of what it is placed in
  // 'scroll': the sound around now, moving past a fixed point. 'overview': the whole sound (or `range` of it),
  // still, filling in as it plays. 'scope': the wave itself over the last moment, as an oscilloscope draws it.
  // Default 'scroll'
  mode?: 'scroll' | 'overview' | 'scope';
  style?: 'bars' | 'line' | 'fill';   // Default 'bars' ('line' for a scope)
  window?: Animatable<number>;        // seconds across the width. Default 6 for 'scroll', 0.03 for 'scope'
  range?: readonly [number, number];  // 'overview': the seconds of the sound shown. Default all of it
  bars?: number;                      // across the width. Default 72
  gap?: Animatable<number>;           // units between bars. Default a third of each bar's room
  radius?: Animatable<number>;        // of a bar's corners. Default: round ends
  minHeight?: Animatable<number>;     // a bar's height at silence. Default: its width (a dot)
  color?: Animatable<Fill>;           // what has played (all of it, for a scope). Default '#f8fafc'
  rest?: Animatable<Fill>;            // what is still to play. Default 'rgba(248, 250, 252, 0.35)'
  playhead?: Animatable<number>;      // 'scroll': where now is, as a fraction of the width. Default 0.5
  cursor?: Animatable<string> | false;     // a line at now in this colour. Default false
  cursorWidth?: Animatable<number>;   // Default 2
  lineWidth?: Animatable<number>;     // for 'line'. Default 3
  gain?: Animatable<number>;          // Default 1
  measure?: 'peak' | 'rms';           // what a bar's height is of. Default 'rms', which shows more of the music's shape
  mirror?: boolean;                   // bars and shapes grow both ways from the middle. Default true
  smooth?: boolean;                   // lines and shapes curve between points. Default true
  trigger?: boolean;                  // 'scope': start at a rising zero crossing, so a steady tone stands still. Default true
  channel?: number;                   // only this channel. Default: all, mixed
}

export interface WaveformSource extends Source {
  readonly sound?: AudioData;
}

export function waveform(input: AudioInput, options: WaveformOptions = {}): WaveformSource {
  const {
    name = 'waveform', size, mode = 'scroll', style = mode === 'scope' ? 'line' : 'bars', window = mode === 'scope' ? 0.03 : 6, range, bars = 72, gap, radius, minHeight,
    color = '#f8fafc', rest = 'rgba(248, 250, 252, 0.35)', playhead = 0.5, cursor = false, cursorWidth = 2, lineWidth = 3, gain = 1, measure = 'rms', mirror = true,
    smooth = true, trigger = true, channel, offset = 0, sampleRate, cacheDir
  } = options;
  let shape: Envelope | undefined, loudest = 1;
  const overview = new Map<string, Float32Array>();
  const self: WaveformSource = {
    kind: 'waveform', name, size: size ? toSize(size) : undefined,
    async prepare(context) {
      const sound = await prepareSound(input, context, { sampleRate, cacheDir, channels: channel !== undefined ? 'all' : 'mono' }, 'waveform');
      (self as { sound?: AudioData }).sound = sound;
      shape = envelope(sound, channel);
      // (the loudest a bar can be, so the loudest moment reaches the edge)
      let most = 0;
      if (measure === 'peak') most = shape.loudest;
      else for (let b = 0; b < shape.power.length; b++) most = Math.max(most, Math.sqrt(2 * shape.power[b]));
      loudest = most || 1;
    },
    draw(ctx, frame) {
      const sound = self.sound!, at = <T>(value: Animatable<T>) => resolve(value, frame.time, frame);
      const { width, height } = frame.size, now = soundTime(frame, offset), boost = at(gain);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.clip();
      if (mode === 'scope') drawScope(ctx, frame, sound, now);
      else {
        // the bars (or points) to draw: where each is, what it shows, and where now is across the width
        let items: { x: number; level: number }[], slot: number, split: number;
        if (mode === 'overview') {
          const [from, to] = range ?? [0, sound.duration], key = `${from}/${to}`;
          let levels = overview.get(key);
          if (!levels) {
            levels = new Float32Array(bars);
            for (let k = 0; k < bars; k++) levels[k] = envelopeLevel(shape!, from + ((to - from) * k) / bars, from + ((to - from) * (k + 1)) / bars, measure) / loudest;
            overview.set(key, levels);
          }
          slot = width / bars;
          items = Array.from(levels, (level, k) => ({ x: k * slot, level }));
          split = Math.max(0, Math.min(1, (now - from) / Math.max(1e-9, to - from))) * width;
        } else {
          // (bars are fixed to stretches of the sound, not to the screen, so they slide rather than flicker)
          const seconds = Math.max(1e-3, at(window)), step = seconds / bars, start = now - at(playhead) * seconds;
          slot = width / bars;
          items = [];
          for (let k = Math.floor(start / step); k * step < start + seconds; k++) {
            const from = k * step;
            items.push({ x: ((from - start) / seconds) * width, level: from + step <= 0 || (!sound.loop && from >= sound.duration) ? 0 : envelopeLevel(shape!, from, from + step, measure) / loudest });
          }
          split = at(playhead) * width;
        }
        const space = at(gap ?? slot / 3), thick = Math.max(0.5, slot - space), round = at(radius ?? thick / 2);
        const least = Math.min(height, at(minHeight ?? (radius === undefined ? thick : 2)));
        const tallness = (level: number) => least + Math.min(1, level * boost) * Math.max(0, height - least);
        const paint = () => {
          ctx.beginPath();
          if (style === 'bars') {
            for (const { x, level } of items) {
              const tall = tallness(level);
              ctx.roundRect(x + space / 2, mirror ? (height - tall) / 2 : height - tall, thick, tall, Math.min(round, thick / 2, tall / 2));
            }
            ctx.fill();
            return;
          }
          const top: Vec2[] = items.map(({ x, level }) => [x + slot / 2, mirror ? (height - tallness(level)) / 2 : height - tallness(level)]);
          const trace = (points: Vec2[], move = true) => {
            if (smooth) traceSmooth(ctx, points, { move });
            else points.forEach(([x, y], i) => (i === 0 && move ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
          };
          const below = top.map(([x, y]) => [x, height - y] as Vec2);
          if (style === 'fill') {
            if (mirror) { trace(top); trace(below.reverse(), false); }
            else { ctx.moveTo(top[0]?.[0] ?? 0, height); trace(top, false); ctx.lineTo(top[top.length - 1]?.[0] ?? width, height); }
            ctx.closePath();
            ctx.fill();
          } else {
            trace(top);
            if (mirror) trace(below);
            ctx.stroke();
          }
        };
        ctx.lineWidth = at(lineWidth);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        // what is to come, then what has played over it, cut at now
        ctx.fillStyle = ctx.strokeStyle = fillStyle(ctx, at(rest), frame.size);
        ctx.save();
        ctx.beginPath();
        ctx.rect(split, 0, width - split, height);
        ctx.clip();
        paint();
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, split, height);
        ctx.clip();
        ctx.fillStyle = ctx.strokeStyle = fillStyle(ctx, at(color), frame.size);
        paint();
        ctx.restore();
        if (cursor !== false) {
          ctx.fillStyle = at(cursor);
          const wide = at(cursorWidth);
          ctx.fillRect(split - wide / 2, 0, wide, height);
        }
      }
      ctx.restore();
    },
    describe: () => `${describeSound(input)}, ${mode}`
  };

  // the wave itself over `window` seconds: every sample when there are few enough, otherwise each column's lowest
  // and highest, so nothing is lost between the points drawn
  function drawScope(ctx: Context2D, frame: DrawContext, sound: AudioData, now: number) {
    const at = <T>(value: Animatable<T>) => resolve(value, frame.time, frame);
    const { width, height } = frame.size, samples = channel === undefined ? sound.mono : sound.channels[channel], length = samples.length;
    const count = Math.max(2, Math.round(at(window) * sound.sampleRate)), sample = (n: number) => {
      if (sound.loop && length) n = ((n % length) + length) % length;
      return n >= 0 && n < length ? samples[n] : 0;
    };
    let start = Math.round(now * sound.sampleRate) - count;
    if (trigger) {
      // (back from the start, up to one window, to where the wave crosses zero going up)
      for (let n = start; n > start - count; n--) if (sample(n - 1) < 0 && sample(n) >= 0) { start = n; break; }
    }
    const scale = (at(gain) / (shape!.loudest || 1)) * (mirror ? height / 2 : height), middle = mirror ? height / 2 : height;
    const columns = Math.max(2, Math.ceil(width * frame.density));
    const points: Vec2[] = [];
    if (count <= columns * 2) {
      for (let i = 0; i < count; i++) points.push([(i / (count - 1)) * width, middle - sample(start + i) * scale]);
    } else {
      for (let c = 0; c < columns; c++) {
        let low = Infinity, high = -Infinity;
        for (let n = Math.floor((c * count) / columns); n < Math.floor(((c + 1) * count) / columns); n++) { const s = sample(start + n); if (s < low) low = s; if (s > high) high = s; }
        const x = (c / (columns - 1)) * width;
        points.push([x, middle - high * scale], [x, middle - low * scale]);
      }
    }
    ctx.beginPath();
    if (smooth && count <= columns * 2) traceSmooth(ctx, points, { overshoot: true });
    else points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (style === 'fill') {
      ctx.lineTo(width, middle);
      ctx.lineTo(0, middle);
      ctx.closePath();
      ctx.fillStyle = fillStyle(ctx, at(color), frame.size);
      ctx.fill();
    } else {
      ctx.lineWidth = at(lineWidth);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = fillStyle(ctx, at(color), frame.size);
      ctx.stroke();
    }
  }
  return self;
}
