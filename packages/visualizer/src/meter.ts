// Two small ways to show how loud a sound is: a level meter (one bar a channel, lit in segments, with a marker
// that holds the peak) and a circle that swells with the sound.
//
//   layer(meter(music, { size: [60, 400] }), { position: [1800, 540] })
//   layer(pulse(music, { band: 'kick', size: [400, 400], color: '#f472b6' }))
import { fillStyle, linearGradient, resolve, toSize, type Animatable, type Fill, type SizeLike, type Source } from '@tensorworks-net/tenvideo';
import { levelAt, levelTrack, levelValue, peakAt, type Band, type LevelTrack } from './analysis.ts';
import type { AudioData, AudioInput, DecodeOptions } from './audio.ts';
import { describeSound, prepareSound, soundTime } from './common.ts';
import type { SyncOptions } from './level.ts';

export interface MeterOptions extends SyncOptions, Omit<DecodeOptions, 'channels'> {
  name?: string;
  size?: SizeLike;                       // Default: the size of what it is placed in
  channels?: 'mono' | 'stereo';          // one bar, or one for each side (a mono sound shows the same in both). Default 'stereo'
  direction?: 'up' | 'right';            // which way the bars fill. Default 'up'
  segments?: number;                     // lights in each bar; 0 for a smooth bar. Default 24
  gap?: Animatable<number>;              // units between segments, and between the bars. Default 3
  radius?: Animatable<number>;           // of the corners. Default 2
  // The lit part: a colour, or a gradient over the whole meter. Default green, then amber, then red near the top
  color?: Animatable<Fill>;
  track?: Animatable<string> | false;    // the unlit part. Default 'rgba(255, 255, 255, 0.1)'
  decibels?: Animatable<readonly [number, number]>;   // shown as empty and as full, below full scale. Default [-48, 0]
  measure?: 'rms' | 'peak';              // Default 'rms'
  window?: number;                       // seconds each reading is over. Default 0.05
  attack?: Animatable<number>;           // Default 0.02
  release?: Animatable<number>;          // Default 0.3
  peaks?: boolean | { hold?: number; fall?: number; color?: Animatable<Fill> };   // a marker on the recent peak. Default true
}

const SIGNAL = [[0, '#22c55e'], [0.65, '#22c55e'], [0.82, '#eab308'], [1, '#ef4444']] as const;

export function meter(input: AudioInput, options: MeterOptions = {}): Source & { readonly sound?: AudioData } {
  const {
    name = 'meter', size, channels = 'stereo', direction = 'up', segments = 24, gap = 3, radius = 2, track = 'rgba(255, 255, 255, 0.1)', decibels = [-48, 0],
    measure = 'rms', window = 0.05, attack = 0.02, release = 0.3, peaks = true, offset = 0, sampleRate, cacheDir
  } = options;
  const color = options.color ?? linearGradient(SIGNAL, { angle: direction === 'up' ? 0 : 90 });
  const peak = peaks === true ? {} : peaks || undefined;
  let sound: AudioData | undefined;
  const tracksAt = (rate: number): LevelTrack[] => {
    const sides = channels === 'stereo' ? [0, Math.min(1, sound!.channels.length - 1)] : [undefined];
    return sides.map(channel => levelTrack(sound!, rate, { channel: channels === 'stereo' ? channel : undefined, measure, window, normalize: false }, 'meter'));
  };
  const self: Source & { sound?: AudioData } = {
    kind: 'meter', name, size: size ? toSize(size) : undefined,
    async prepare(context) {
      sound = self.sound = await prepareSound(input, context, { sampleRate, cacheDir, channels: channels === 'stereo' ? 'all' : 'mono' }, 'meter');
      tracksAt(context.fps);
    },
    draw(ctx, frame) {
      const at = <T>(value: Animatable<T>) => resolve(value, frame.time, frame);
      const { width, height } = frame.size, time = soundTime(frame, offset), range = at(decibels);
      const shape = { scale: 'db' as const, floor: range[0], ceiling: range[1], attack: at(attack), release: at(release) };
      const bars = tracksAt(frame.fps), space = at(gap), round = at(radius);
      const across = direction === 'up' ? width : height, along = direction === 'up' ? height : width;
      const thick = (across - space * (bars.length - 1)) / bars.length;
      // a rectangle `from` to `to` (0 to 1) along bar `i`
      const piece = (i: number, from: number, to: number) => {
        const a = i * (thick + space), lo = from * along, hi = to * along;
        if (direction === 'up') ctx.roundRect(a, height - hi, thick, hi - lo, Math.min(round, thick / 2, (hi - lo) / 2));
        else ctx.roundRect(lo, a, hi - lo, thick, Math.min(round, thick / 2, (hi - lo) / 2));
      };
      const lit = fillStyle(ctx, at(color), frame.size);
      const cells = Math.max(0, Math.round(segments)), cell = cells ? (along + space) / cells : 0;
      const cellAt = (k: number): [number, number] => [(k * cell) / along, (k * cell + cell - space) / along];
      const levels = bars.map(item => levelAt(item, time, shape));
      ctx.save();
      if (track !== false) {
        ctx.beginPath();
        bars.forEach((_, i) => { if (cells) for (let k = 0; k < cells; k++) piece(i, ...cellAt(k)); else piece(i, 0, 1); });
        ctx.fillStyle = at(track);
        ctx.fill();
      }
      ctx.beginPath();
      levels.forEach((value, i) => {
        if (!cells) { if (value > 0) piece(i, 0, value); return; }
        // (a segment lights once the level reaches its middle)
        for (let k = 0; k < cells; k++) { const [lo, hi] = cellAt(k); if (value >= (lo + hi) / 2) piece(i, lo, hi); }
      });
      ctx.fillStyle = lit;
      ctx.fill();
      if (peak) {
        const top = new Float32Array(1);
        ctx.beginPath();
        bars.forEach((item, i) => {
          peakAt(time * item.analyser.rate, 1, item.analyser.rate, peak.hold ?? 1, peak.fall ?? 0.6, levelValue(item, shape), top);
          const value = Math.max(top[0], levels[i]);
          if (value <= 0.005) return;
          if (cells) { const k = Math.min(cells - 1, Math.max(0, Math.round(value * cells - 0.5))); piece(i, ...cellAt(k)); }
          else piece(i, Math.max(0, value - 3 / along), value);
        });
        ctx.fillStyle = peak.color === undefined ? lit : fillStyle(ctx, at(peak.color), frame.size);
        ctx.fill();
      }
      ctx.restore();
    },
    describe: () => `${describeSound(input)}, ${channels}`
  };
  return self;
}

export interface PulseOptions extends SyncOptions, Omit<DecodeOptions, 'channels'> {
  name?: string;
  size?: SizeLike;                      // Default: the size of what it is placed in
  band?: Band;                          // swell with these frequencies only ('kick', [40, 120]…). Default: all
  radius?: Animatable<number>;          // at silence, in units. Default 0.3 × half the smaller side
  grow?: Animatable<number>;            // units added at the loudest. Default 0.6 × half the smaller side
  color?: Animatable<Fill>;             // Default '#f8fafc'
  ring?: Animatable<number> | false;    // the width of a ring, instead of a disc. Default false
  glow?: Animatable<number>;            // units of glow around it at the loudest. Default 0
  attack?: Animatable<number>;          // Default 0.01
  release?: Animatable<number>;         // Default 0.2
  scale?: 'linear' | 'db';              // see level(). Default 'linear'
  floor?: Animatable<number>;           // for 'db'. Default -30
}

export function pulse(input: AudioInput, options: PulseOptions = {}): Source & { readonly sound?: AudioData } {
  const { name = 'pulse', size, band, radius, grow, color = '#f8fafc', ring = false, glow = 0, attack = 0.01, release = 0.2, scale = 'linear', floor = -30, offset = 0, sampleRate, cacheDir } = options;
  const self: Source & { sound?: AudioData } = {
    kind: 'pulse', name, size: size ? toSize(size) : undefined,
    async prepare(context) {
      self.sound = await prepareSound(input, context, { sampleRate, cacheDir }, 'pulse');
      levelTrack(self.sound, context.fps, { band }, 'pulse');
    },
    draw(ctx, frame) {
      const at = <T>(value: Animatable<T>) => resolve(value, frame.time, frame);
      const { width, height } = frame.size, half = Math.min(width, height) / 2;
      const value = levelAt(levelTrack(self.sound!, frame.fps, { band }, 'pulse'), soundTime(frame, offset), { attack: at(attack), release: at(release), scale, floor: at(floor) });
      const r = Math.max(0, at(radius ?? half * 0.3) + at(grow ?? half * 0.6) * value), paint = fillStyle(ctx, at(color), frame.size);
      ctx.save();
      const blur = at(glow) * value;
      if (blur > 0) { ctx.shadowColor = typeof paint === 'string' ? paint : '#ffffff'; ctx.shadowBlur = blur * frame.density; }
      ctx.beginPath();
      if (ring === false) {
        ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2);
        ctx.fillStyle = paint;
        ctx.fill();
      } else {
        const wide = at(ring);
        ctx.arc(width / 2, height / 2, Math.max(0, r - wide / 2), 0, Math.PI * 2);
        ctx.lineWidth = wide;
        ctx.strokeStyle = paint;
        ctx.stroke();
      }
      ctx.restore();
    },
    describe: () => `${describeSound(input)}${band ? `, ${typeof band === 'string' ? band : band.join('–') + ' Hz'}` : ''}`
  };
  return self;
}
