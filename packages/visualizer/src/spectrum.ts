// The spectrum of a sound as it plays: bars from the low notes on the left to the treble on the right, as a line or
// a filled shape, or around a circle.
//
//   layer(spectrum(music, { size: [1600, 300], bars: 48, color: linearGradient(['#22d3ee', '#a855f7'], { angle: 90 }) }), { position: [960, 900] })
//   layer(spectrum('music.mp3', { style: 'radial', size: [800, 800], mirror: true }))
//   layer(spectrum(music, { style: 'area', mirror: true, decibels: [-60, -6] }))
//
// The sound is a file or any source with sound (a synth song, a MIDI piece, a composition). Its time is the
// layer's: set `offset` when the sound starts at another moment (see level.ts). Every number can change over time.
import { fillStyle, resolve, toSize, type Animatable, type Fill, type SizeLike, type Source } from '@tensorworks-net/tenvideo';
import { bandReader, type BandLevelOptions, type BandReader } from './analysis.ts';
import type { AudioData, AudioInput, DecodeOptions } from './audio.ts';
import { describeSound, prepareSound, soundTime } from './common.ts';
import type { SyncOptions } from './level.ts';
import { traceSmooth } from './path.ts';

export interface PeakOptions {
  color?: Animatable<Fill>;     // Default: the bars' colour
  hold?: number;                // seconds a marker stays at a peak. Default 0.5
  fall?: number;                // how fast it then falls, in heights a second. Default 1.5
  height?: Animatable<number>;  // units. Default 4
  gap?: Animatable<number>;     // units between a bar and its marker. Default 3
}

export interface SpectrumOptions extends Omit<BandLevelOptions, 'bands' | 'decibels' | 'tilt' | 'gain' | 'attack' | 'release'>, SyncOptions, Omit<DecodeOptions, 'channels'> {
  name?: string;
  bars?: number;                            // Default 64
  size?: SizeLike;                          // Default: the size of what it is placed in
  style?: 'bars' | 'line' | 'area' | 'radial';   // Default 'bars'
  // Bars and areas grow both ways from the middle; a line is drawn twice, above and below; a radial spectrum goes
  // down both sides of the circle from the top, low notes at the top. Default false
  mirror?: boolean;
  color?: Animatable<Fill>;                 // a colour or a gradient over the whole box. Default '#f8fafc'
  decibels?: Animatable<readonly [number, number]>;   // shown as nothing and as full height. Default [-55, -5]
  tilt?: Animatable<number>;                // dB an octave added above 1 kHz (taken below). Default 0
  gain?: Animatable<number>;                // Default 1
  attack?: Animatable<number>;              // seconds a bar takes to rise. Default 0.03
  release?: Animatable<number>;             // …and to fall. Default 0.25
  gap?: Animatable<number>;                 // units between bars. Default a third of each bar's room
  radius?: Animatable<number>;              // of a bar's corners. Default: round ends, half a bar's width
  // The height of a bar at silence. Default: its width, so round bars are dots (2 units with a radius of your own)
  minHeight?: Animatable<number>;
  lineWidth?: Animatable<number>;           // for 'line'. Default 4
  smooth?: boolean;                         // 'line' and 'area' curve through the bars' tops. Default true
  innerRadius?: Animatable<number>;         // 'radial': units from the centre to where bars begin. Default a quarter of the smaller side
  length?: Animatable<number>;              // 'radial': the longest a bar gets. Default a quarter of the smaller side
  rotation?: Animatable<number>;            // 'radial': degrees clockwise from the top to the lowest band. Default 0
  peaks?: boolean | PeakOptions;            // markers that stay on each bar's peak a moment, then fall. Default false
}

export interface SpectrumSource extends Source {
  readonly sound?: AudioData;     // once prepared
}

export function spectrum(input: AudioInput, options: SpectrumOptions = {}): SpectrumSource {
  const {
    name = 'spectrum', size, bars = 64, style = 'bars', mirror = false, color = '#f8fafc', decibels = [-55, -5], tilt = 0, gain = 1, attack = 0.03, release = 0.25,
    gap, radius, minHeight, lineWidth = 4, smooth = true, innerRadius, length, rotation = 0, peaks = false, offset = 0, sampleRate, cacheDir, ...rest
  } = options;
  const analysis = { ...rest, bands: bars };
  const peak = peaks === true ? {} : peaks || undefined;
  let reader: BandReader | undefined, rate = 0;
  const self: SpectrumSource = {
    kind: 'spectrum', name, size: size ? toSize(size) : undefined,
    async prepare(context) {
      const sound = await prepareSound(input, context, { sampleRate, cacheDir, channels: analysis.channel !== undefined ? 'all' : 'mono' }, 'spectrum');
      (self as { sound?: AudioData }).sound = sound;
      rate = context.fps;
      // (spectra are worked out as frames ask for them, once each: when frames are drawn on several threads, each
      // works out only those near its own frames)
      reader = bandReader(sound, rate, analysis, 'spectrum');
    },
    draw(ctx, frame) {
      const sound = self.sound!;
      if (!reader || rate !== frame.fps) reader = bandReader(sound, (rate = frame.fps), analysis, 'spectrum');
      const at = <T>(value: Animatable<T>) => resolve(value, frame.time, frame);
      const { width, height } = frame.size, count = reader.layout.count, time = soundTime(frame, offset);
      const now = { decibels: at(decibels), tilt: at(tilt), gain: at(gain) };
      const values = reader.at(time, new Float32Array(count), { ...now, attack: at(attack), release: at(release) });
      const tops = peak ? reader.peaks(time, peak.hold ?? 0.5, peak.fall ?? 1.5, new Float32Array(count), now) : undefined;
      if (tops) for (let b = 0; b < count; b++) tops[b] = Math.max(tops[b], values[b]);
      const fill = fillStyle(ctx, at(color), frame.size);
      ctx.save();

      if (style === 'radial') {
        const smaller = Math.min(width, height), inner = at(innerRadius ?? smaller / 4), longest = at(length ?? smaller / 4);
        const total = mirror ? count * 2 : count, slot = (2 * Math.PI * inner) / total;
        const space = at(gap ?? slot / 3), thick = Math.max(0.5, slot - space), round = at(radius ?? thick / 2);
        const least = at(minHeight ?? (radius === undefined ? thick : 2)), turn = (at(rotation) * Math.PI) / 180;
        const bar = (value: number, i: number, lift = 0, tall?: number) => {
          // the i-th spoke round the circle, from the top, clockwise; in a mirror the second half comes back up the left
          const step = mirror ? (i < count ? i + 0.5 : 2 * count - i - 0.5) / count * Math.PI * (i < count ? 1 : -1) : ((i + 0.5) / count) * 2 * Math.PI;
          const along = tall ?? least + value * Math.max(0, longest - least);
          ctx.save();
          ctx.translate(width / 2, height / 2);
          ctx.rotate(turn + step);
          ctx.roundRect(-thick / 2, -(inner + lift + along), thick, along, Math.min(round, thick / 2, along / 2));
          ctx.restore();
        };
        ctx.beginPath();
        for (let i = 0; i < total; i++) bar(values[i < count ? i : 2 * count - 1 - i], i);
        ctx.fillStyle = fill;
        ctx.fill();
        if (tops && peak) {
          const tall = at(peak.height ?? 4), space = at(peak.gap ?? 3);
          ctx.beginPath();
          for (let i = 0; i < total; i++) bar(0, i, least + tops[i < count ? i : 2 * count - 1 - i] * Math.max(0, longest - least) + space, tall);
          ctx.fillStyle = peak.color === undefined ? fill : fillStyle(ctx, at(peak.color), frame.size);
          ctx.fill();
        }
        ctx.restore();
        return;
      }

      const slot = width / count, space = at(gap ?? slot / 3), thick = Math.max(0.5, slot - space);
      const round = at(radius ?? thick / 2), least = Math.min(height, at(minHeight ?? (radius === undefined ? thick : 2)));
      const tallness = (value: number) => least + value * Math.max(0, height - least);
      if (style === 'bars') {
        ctx.beginPath();
        for (let b = 0; b < count; b++) {
          const tall = tallness(values[b]);
          ctx.roundRect(b * slot + space / 2, mirror ? (height - tall) / 2 : height - tall, thick, tall, Math.min(round, thick / 2, tall / 2));
        }
        ctx.fillStyle = fill;
        ctx.fill();
      } else {
        // (the curve runs from edge to edge, through the middle of each bar's room)
        const top = Array.from(values, (value, b) => [b * slot + slot / 2, mirror ? (height - tallness(value)) / 2 : height - tallness(value)] as [number, number]);
        top.unshift([0, top[0][1]]);
        top.push([width, top[top.length - 1][1]]);
        const trace = (points: [number, number][], move = true) => {
          if (smooth) traceSmooth(ctx, points, { move });
          else points.forEach(([x, y], i) => (i === 0 && move ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        };
        const below = top.map(([x, y]) => [x, height - y] as [number, number]).reverse();
        ctx.beginPath();
        if (style === 'area') {
          if (mirror) { trace(top); trace(below, false); }
          else { ctx.moveTo(0, height); trace(top, false); ctx.lineTo(width, height); }
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
        } else {
          trace(top);
          if (mirror) trace(below.reverse());
          ctx.lineWidth = at(lineWidth);
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.strokeStyle = fill;
          ctx.stroke();
        }
      }
      if (tops && peak) {
        const tall = at(peak.height ?? 4), above = at(peak.gap ?? 3);
        ctx.beginPath();
        for (let b = 0; b < count; b++) {
          const reach = tallness(tops[b]) + above;
          if (mirror) {
            ctx.rect(b * slot + space / 2, (height - reach) / 2 - tall, thick, tall);
            ctx.rect(b * slot + space / 2, (height + reach) / 2, thick, tall);
          } else ctx.rect(b * slot + space / 2, height - reach - tall, thick, tall);
        }
        ctx.fillStyle = peak.color === undefined ? fill : fillStyle(ctx, at(peak.color), frame.size);
        ctx.fill();
      }
      ctx.restore();
    },
    describe: () => `${describeSound(input)}, ${style}`
  };
  return self;
}
