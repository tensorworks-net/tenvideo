#!/usr/bin/env node
// tenvideo: render compositions from the command line.
//
//   tenvideo render <file> [options]     render a composition to video (or sound, or frames)
//   tenvideo join <parts…> -o <file>     the parts of a render made with --part, as one video
//   tenvideo still <file> --at <s>       one frame, as a PNG, JPEG or WebP
//   tenvideo preview <file>              a live preview in the browser, reloaded when the file changes
//   tenvideo list <file>                 the compositions a module exports
//   tenvideo info <file>                 its size, length and layer tree
//   tenvideo formats                     the output formats, and which this machine can write
//   tenvideo doctor                      what is installed and working
//
// <file> is a JavaScript or TypeScript module whose default export is a composition (or any source with a size,
// or a function returning one). A module with several compositions exports them by name: pick one with --comp.
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, extname, resolve as resolvePath } from 'node:path';
import { parseArgs } from 'node:util';
import { native } from './canvas.ts';
import { encoderWorks, ffmpegVersion, hasEncoder, probe } from './ffmpeg.ts';
import { describeTree, isComposition } from './group.ts';
import { candidateExports, compositionFrom, importModule, loadComposition, mergeOptions, modulePath, optionFields, readOptions, setOption, type CompositionRef } from './load.ts';
import { consoleLogger, silentLogger } from './log.ts';
import { av1, aac, formats, gif, hardwareEncoders, jpegSequence, mp3, mp4, videoEncoders, webm, webpSequence, type OutputFormat, type VideoEncoder, type X264Preset } from './output.ts';
import { joinParts, planParts, renderPart, renderSound } from './parts.ts';
import { startPreview } from './preview/server.ts';
import { createRenderer, render, renderProfiles, type RenderProfile, renderStill, stillFormat, type RendererOptions } from './render.ts';
import { isSource, type Source } from './source.ts';
import { TenvideoError } from './types.ts';

const usage = `tenvideo: video from code

  tenvideo render <file> [options]     render a composition to video (or sound, or frames)
  tenvideo join <parts…> -o <file>     one video from parts rendered with --part (add --sound <file>)
  tenvideo still <file> --at <seconds> one frame, as a PNG (or .jpg, .webp by the name given to -o)
  tenvideo preview <file>              a live preview in the browser, reloaded when the file changes
  tenvideo list <file>                 the compositions it exports, with their size and length
  tenvideo info <file>                 its size, length and layer tree
  tenvideo formats                     the output formats this machine can write
  tenvideo doctor                      what is installed and working

Choosing what to render
      --comp <name>         which export of <file> (default: its default export)
      --set <name=value>    a value for the script's options, when that export is a function that takes
                            them; as often as needed: --set title="Launch day" --set bpm=120
      --props <file.json>   options from a JSON file; --set values are laid over them
      --from <s> --to <s>   render only this stretch, in seconds
      --frames <a-b>        …or these frames, both included (--frames 0-59)
      --part <n/of>         …or one part of it, for another machine to do the rest: --part 2/4. Pictures only:
                            --part sound writes the whole sound. mp4, hevc, av1 and prores can be joined
      --at <s>              (still) the moment to draw, up to the length; "end" for the last frame (default 0)

Size and time
      --scale <n>           pixels per unit: 2 renders a 1920×1080 composition at 3840×2160 (default 1)
      --width <px>          …or the output's width or height: the scale follows, and the other side is
      --height <px>         made even for the formats that need it
      --fps <n>             frames a second (default: the composition's)
      --preview             a quick look: half size, 30 fps at most, fast encoding

Quality (each frame made of several pictures, averaged as light; slower by as many)
      --motion-blur         blur whatever moves: each frame drawn at 8 moments of a half-open shutter
      --samples <n>         …at this many moments instead (2 to 256); more for faster movement
      --shutter <degrees>   …with the shutter open this much of the frame: 180 is half (the default), 360 all
      --profile <name>      render defaults: production (2×, HEVC Main10) or master (4×, ProRes 4444)
                            --supersample and --format override these defaults
      --supersample <n>     draw each frame n times larger each way and average it down (2 to 4):
                            cleaner thin lines, small type and edges
      --linear              blend layers in linear light, where a composition does not say itself
                            (fades, glows and soft edges mix as light does; it changes the look)
                            With any of these, prores, hevc, av1 and png16 are given 16-bit frames

Output
  -o, --out <path>          the file to write; with several formats, a folder, or a file name that each
                            format's file goes beside (-o film.mp4 -f mp4,wav: film.mp4 and film.wav)
  -f, --format <names>      comma-separated (default mp4): ${Object.keys(formats).join(', ')}
      --muted               leave the sound out
      --encoder <which>     mp4/hevc: ${videoEncoders.join(', ')} (default auto)
      --crf <n>             mp4/hevc/av1/webm: the quality number, lower is better and bigger
                            (mp4's default is 14; 10 is a master to keep, 18 a small file)
      --bitrate <rate>      mp4/hevc/av1/webm: a target bitrate instead (8M, 2500k)
      --preset <name>       mp4/hevc: x264's speed, ultrafast to veryslow (default slow); av1: 0 to 13
      --chroma <4:4:4>      mp4/hevc: full colour resolution, for sharp screen recordings (default 4:2:0)
      --audio-bitrate <r>   the sound's bitrate in mp4/hevc/av1/webm/mp3/aac (default 192k)
      --loop <n>            gif: how often it plays: forever (default), once, or a number of times
      --quality <n>         still, jpeg and webp: 1 to 100 (default 92 for a still, 90 for frames)
      --no-verify           skip reading the files back to check them

Running
  -j, --concurrency <n>     threads that draw frames (default: one per core but one, as memory allows;
                            1 draws on the main thread only)
      --reuse               use recordings already in the cache without making them again
      --cache <dir>         where sources keep what is slow to make (default ./.tenvideo)
      --port <n>            (preview) the port to serve on (default 3000, or the next free one)
      --host <name>         (preview) the address to serve on (default 127.0.0.1)
  -q, --quiet               only errors and the result
  -h, --help
  -v, --version`;

const parse = () => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' }, format: { type: 'string', short: 'f' }, comp: { type: 'string' }, set: { type: 'string', multiple: true }, props: { type: 'string' },
        scale: { type: 'string' }, width: { type: 'string' }, height: { type: 'string' }, fps: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, frames: { type: 'string' }, part: { type: 'string' }, sound: { type: 'string' },
        preview: { type: 'boolean' }, profile: { type: 'string' }, encoder: { type: 'string' }, crf: { type: 'string' }, bitrate: { type: 'string' }, preset: { type: 'string' }, chroma: { type: 'string' },
        'audio-bitrate': { type: 'string' }, loop: { type: 'string' }, quality: { type: 'string' }, muted: { type: 'boolean' }, concurrency: { type: 'string', short: 'j' },
        reuse: { type: 'boolean' }, cache: { type: 'string' }, at: { type: 'string' }, port: { type: 'string' }, host: { type: 'string' },
        'motion-blur': { type: 'boolean' }, samples: { type: 'string' }, shutter: { type: 'string' }, supersample: { type: 'string' }, linear: { type: 'boolean' },
        'no-verify': { type: 'boolean' }, quiet: { type: 'boolean', short: 'q' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }
      }
    });
  } catch (error) {
    console.error(`tenvideo: ${(error as Error).message}\n\ntenvideo --help lists the options.`);
    process.exit(1);
  }
};
const { positionals, values } = parse();
const [command, file, ...extra] = positionals;

const number = (name: 'scale' | 'width' | 'height' | 'fps' | 'from' | 'to' | 'at' | 'crf' | 'quality' | 'port' | 'samples' | 'shutter' | 'supersample'): number | undefined => {
  const text = values[name];
  if (text === undefined) return undefined;
  const value = Number(text);
  if (text.trim() === '' || !Number.isFinite(value)) throw new TenvideoError(`--${name} takes a number, not "${text}"`);
  return value;
};
const whole = (name: 'width' | 'height' | 'port'): number | undefined => {
  const value = number(name);
  if (value !== undefined && !(Number.isInteger(value) && value > 0)) throw new TenvideoError(`--${name} takes a whole number greater than 0, not "${values[name]}"`);
  return value;
};

// What --props and --set give together: { title: 'Launch day', bpm: 120 }
function scriptOptions(): Record<string, unknown> {
  const fromFile = values.props ? readOptions(values.props) : {};
  const set: Record<string, unknown> = {};
  for (const item of values.set ?? []) setOption(set, item);
  return mergeOptions(fromFile, set);
}

const reference = (path: string | undefined): CompositionRef => {
  if (!path) throw new TenvideoError(`name the file that exports the composition: tenvideo ${command} <file>`);
  return { module: modulePath(path), export: values.comp ?? 'default', options: scriptOptions() };
};

// The size the options ask for: a scale, or a width or height in pixels (halved, like the scale, for a preview)
function sizing(): { scale?: number; width?: number; height?: number } {
  const scale = number('scale'), width = whole('width'), height = whole('height');
  if (scale !== undefined && (width !== undefined || height !== undefined)) throw new TenvideoError('give --scale, or --width or --height, not both');
  if (scale !== undefined && !(scale > 0)) throw new TenvideoError('--scale must be greater than 0');
  const half = (value: number | undefined) => value === undefined || !values.preview ? value : Math.max(1, Math.round(value / 2));
  if (width !== undefined || height !== undefined) return { width: half(width), height: half(height) };
  return { scale: values.preview ? (scale ?? 1) / 2 : scale };
}

// What each frame is to be made of: motion blur (asked for by name, or by giving its samples or shutter),
// supersampling, linear light
function quality(): Pick<RendererOptions, 'motionBlur' | 'supersample' | 'linear'> {
  const samples = number('samples'), shutter = number('shutter'), supersample = number('supersample');
  const blurred = values['motion-blur'] || samples !== undefined || shutter !== undefined;
  return { motionBlur: blurred ? { samples, shutter } : undefined, supersample, linear: values.linear };
}

// "30-59" → [30, 59]
function frameRange(): [number, number] | undefined {
  if (values.frames === undefined) return undefined;
  const match = values.frames.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!match) throw new TenvideoError(`--frames takes the first and last frame, both included: --frames 30-59 (or one frame: --frames 30), not "${values.frames}"`);
  return [Number(match[1]), Number(match[2] ?? match[1])];
}

// The formats asked for, with the options that apply to each. An option no chosen format takes is a mistake
// worth saying, not something to ignore.
function pickFormats(profile?: RenderProfile, usual?: VideoEncoder, otherwise = 'mp4'): OutputFormat[] {
  const names = (values.format ?? (profile ? renderProfiles[profile].format : otherwise)).split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
  const used = new Set<string>();
  const take = <T>(flag: string, value: T): T => { if (value !== undefined) used.add(flag); return value; };
  const crf = values.crf === undefined ? undefined : Number(values.crf), quality = values.quality === undefined ? undefined : Number(values.quality);
  if (crf !== undefined && !(crf >= 0 && crf <= 63)) throw new TenvideoError('--crf is a number from 0 to 63 (lower is better: try 10 to 20 for mp4)');
  if (quality !== undefined && !(quality >= 1 && quality <= 100)) throw new TenvideoError('--quality is a number from 1 to 100');
  const encoder = values.encoder as VideoEncoder | undefined;
  if (encoder && !videoEncoders.includes(encoder)) throw new TenvideoError(`--encoder is one of ${videoEncoders.join(', ')}`);
  const chroma = values.chroma === undefined ? undefined : values.chroma.replace(/^(\d)(\d)(\d)$/, '$1:$2:$3');
  if (chroma !== undefined && chroma !== '4:4:4' && chroma !== '4:2:0') throw new TenvideoError('--chroma is 4:4:4 or 4:2:0');
  const bitrate = values.bitrate, audioBitrate = values['audio-bitrate'], preset = values.preset;
  let loop: boolean | number | undefined;
  if (values.loop !== undefined) {
    const text = values.loop.trim().toLowerCase();
    loop = text === 'forever' || text === 'true' ? true : text === 'once' || text === 'false' ? false : Number(text);
    if (typeof loop === 'number' && !(Number.isInteger(loop) && loop >= 1)) throw new TenvideoError('--loop is forever, once or how many times the GIF plays (2, 3…)');
  }
  const picked = names.map(name => {
    if (!formats[name]) throw new TenvideoError(`no format "${name}" (there are: ${Object.keys(formats).join(', ')})`);
    switch (name) {
      case 'mp4': case 'hevc':
        if (preset !== undefined && /^\d+$/.test(preset)) throw new TenvideoError(`--preset for ${name} is one of x264's: ultrafast, superfast, veryfast, faster, fast, medium, slow, slower, veryslow`);
        return mp4({
          codec: name === 'hevc' ? 'hevc' : 'h264', encoder: take('encoder', encoder) ?? usual, crf: take('crf', crf), bitrate: take('bitrate', bitrate),
          preset: take('preset', preset as X264Preset | undefined), chroma: take('chroma', chroma as '4:2:0' | '4:4:4' | undefined), audioBitrate: take('audio-bitrate', audioBitrate)
        });
      case 'av1': {
        const speed = preset === undefined ? undefined : Number(preset);
        if (speed !== undefined && !(Number.isInteger(speed) && speed >= 0 && speed <= 13)) throw new TenvideoError('--preset for av1 is a number from 0 (slowest) to 13');
        return av1({ crf: take('crf', crf), bitrate: take('bitrate', bitrate), preset: take('preset', speed), audioBitrate: take('audio-bitrate', audioBitrate) });
      }
      case 'webm': case 'webm-alpha':
        return webm({ alpha: name === 'webm-alpha', crf: take('crf', crf), bitrate: take('bitrate', bitrate), audioBitrate: take('audio-bitrate', audioBitrate) });
      case 'gif': return gif({ loop: take('loop', loop) });
      case 'jpeg': return jpegSequence({ quality: take('quality', quality) });
      case 'webp': return webpSequence({ quality: take('quality', quality) });
      case 'mp3': return mp3({ bitrate: take('audio-bitrate', audioBitrate) });
      case 'aac': return aac({ bitrate: take('audio-bitrate', audioBitrate) });
      default: return formats[name]();
    }
  });
  const unused = (['encoder', 'crf', 'bitrate', 'preset', 'chroma', 'audio-bitrate', 'loop', 'quality'] as const).filter(flag => values[flag] !== undefined && !used.has(flag));
  if (unused.length) throw new TenvideoError(`${unused.map(flag => `--${flag}`).join(', ')} ${unused.length === 1 ? 'does' : 'do'} not apply to ${names.join(', ')} (tenvideo --help says which formats take what)`);
  return picked;
}

function concurrency(): number | 'auto' {
  const text = values.concurrency;
  if (text === undefined || text === 'auto') return 'auto';
  const value = Number(text);
  if (!(Number.isInteger(value) && value >= 1)) throw new TenvideoError(`--concurrency is a whole number of threads, 1 or more (or auto), not "${text}"`);
  return value;
}

// "1.5" → 1.5; "end" → the last frame
function moment(): number | 'end' {
  if (values.at?.trim().toLowerCase() === 'end') return 'end';
  return number('at') ?? 0;
}

const shown = (seconds: number) => `${seconds.toFixed(2)}s`;

async function main(): Promise<void> {
  if (values.version) { console.log(packageVersion()); return; }
  if (values.help || !command) { console.log(usage); return; }
  if (extra.length && command !== 'join') throw new TenvideoError(`one file at a time: "${extra.join(' ')}" is more than ${command} takes (options start with --)`);
  const profile = values.profile as RenderProfile | undefined;
  if (profile !== undefined && (command !== 'render' || !Object.hasOwn(renderProfiles, profile))) {
    throw new TenvideoError('--profile requires render and a value of production or master');
  }
  const log = consoleLogger({ quiet: values.quiet });
  const shared = { log, cacheDir: values.cache, reuse: values.reuse, preview: values.preview, ...quality() };
  switch (command) {
    case 'render': {
      const ref = reference(file), source = await loadComposition(ref);
      const fps = number('fps') ?? (values.preview && isComposition(source) ? Math.min(30, source.fps) : undefined);
      const from = number('from'), to = number('to'), frames = frameRange();
      if (frames && (from !== undefined || to !== undefined)) throw new TenvideoError('give --from/--to or --frames, not both');
      if (values.part !== undefined) {
        if (frames || from !== undefined || to !== undefined || values.muted) throw new TenvideoError('--part takes the place of --from, --to, --frames and --muted');
        const [format, ...more] = pickFormats(profile, 'software');
        if (more.length) throw new TenvideoError('--part renders one format at a time');
        const drawn = { ...shared, ...sizing(), fps, supersample: shared.supersample ?? (profile && renderProfiles[profile].supersample) };
        if (values.part === 'sound') {
          const written = await renderSound(ref, { ...drawn, format, out: values.out ?? `out/sound${format.partSound?.().extension ?? ''}` });
          console.log(written ?? 'The composition has no sound: join its parts without --sound.');
          break;
        }
        const [, n, of] = values.part.match(/^(\d+)\/(\d+)$/) ?? [];
        if (!n || Number(n) < 1 || Number(n) > Number(of)) throw new TenvideoError(`--part is a part and how many there are, as 2/4, or sound; not "${values.part}"`);
        const renderer = await createRenderer(source, drawn), whole = { frames: renderer.frames, fps: renderer.fps };
        await renderer.close();
        const parts = planParts({ ...whole, parts: Number(of) }), part = parts[Number(n) - 1];
        if (!part) throw new TenvideoError(`the video is short: it makes ${parts.length} part${parts.length === 1 ? '' : 's'}, not ${of}`);
        const { problems } = await renderPart(ref, part, { ...drawn, format, out: values.out ?? `out/part-${n}${format.extension}`, concurrency: concurrency(), verify: !values['no-verify'] });
        if (problems.length) process.exitCode = 2;
        break;
      }
      const result = await render(ref, {
        ...shared, ...sizing(), fps, profile, out: values.out, formats: pickFormats(profile), verify: !values['no-verify'], muted: values.muted, concurrency: concurrency(),
        range: from !== undefined || to !== undefined ? [from ?? 0, to ?? Infinity] : undefined, frameRange: frames
      });
      if (values.quiet) for (const written of result.files) console.log(written.path);
      if (result.problems.length) process.exitCode = 2;
      break;
    }
    case 'join': {
      if (!file || !values.out) throw new TenvideoError('name the parts in order and the file to write: tenvideo join part-1.mp4 part-2.mp4 --sound sound.m4a -o film.mp4');
      const parts = [file, ...extra], found = parts.map(part => probe(part, { countFrames: true }).video);
      if (found.some(video => !video)) throw new TenvideoError(`${parts[found.findIndex(video => !video)]} has no video in it`);
      const [format] = pickFormats(undefined, 'software', extname(values.out).toLowerCase() === '.mov' ? 'prores' : 'mp4');
      const { path } = await joinParts(parts, { format, out: values.out, sound: values.sound, fps: number('fps') ?? found[0]!.fps, frames: found.reduce((sum, video) => sum + video!.frames, 0) });
      console.log(path);
      break;
    }
    case 'still': {
      const ref = reference(file), source = await loadComposition(ref);
      const out = values.out ?? `out/${source.name ?? 'still'}.png`;
      stillFormat(out);
      await renderStill(source, moment(), { ...shared, ...sizing(), fps: number('fps'), out, quality: number('quality') });
      console.log(resolvePath(out));
      break;
    }
    case 'info': {
      const source = await loadComposition(reference(file));
      const renderer = await createRenderer(source, { ...shared, ...sizing(), fps: number('fps') });
      try {
        console.log(`${source.name} [${source.kind}]  ${renderer.size.width}×${renderer.size.height} units → ${renderer.width}×${renderer.height} px, ${renderer.fps} fps, ${renderer.duration.toFixed(3)}s (${renderer.frames} frames)`);
        for (const line of describeTree(source)) console.log(line);
        const sounds = renderer.audio();
        if (sounds.length) console.log(`sound: ${sounds.map(clip => `${basename(clip.file)} ${clip.start.toFixed(2)}s → ${(clip.start + clip.duration).toFixed(2)}s`).join(', ')}`);
      } finally { await renderer.close(); }
      break;
    }
    case 'list': {
      if (!file) throw new TenvideoError('name the file: tenvideo list <file>');
      const path = modulePath(file), module = await importModule(path);
      let found = 0;
      for (const name of candidateExports(module)) {
        const exported = module[name], fn = typeof exported === 'function';
        let source: Source;
        try { source = await compositionFrom(module, name, {}, path); } catch (error) {
          // (a function that is not a composition (an effect, a part) is left out; one that fails to make one says so)
          if (fn && !/is not a composition/.test((error as Error).message)) console.log(`${name.padEnd(16)} (a function that failed without options: ${(error as Error).message})`);
          continue;
        }
        if (!isSource(source) || !source.size) continue;
        found++;
        const takes = fn ? optionFields(exported as Function).map(field => field.name) : [];
        const about = `${fn ? `  function${takes.length ? ` of ${takes.join(', ')}` : ''}` : ''}${source.name && source.name !== name ? `  "${source.name}"` : ''}`;
        try {
          const renderer = await createRenderer(source, { ...shared, log: silentLogger, reuse: true });
          console.log(`${name.padEnd(16)} ${`${renderer.width}×${renderer.height}`.padEnd(10)} ${`${renderer.fps} fps`.padEnd(7)} ${shown(renderer.duration).padStart(8)} ${`${renderer.frames} frames`.padStart(12)}${about}`);
          await renderer.close();
        } catch (error) {
          console.log(`${name.padEnd(16)} ${source.size.width}×${source.size.height}  (could not be prepared: ${(error as Error).message})${about}`);
        }
      }
      if (!found) throw new TenvideoError(`${basename(path)} exports no compositions (a composition, a source with a size, or a function that makes one)`);
      break;
    }
    case 'preview': {
      const ref = reference(file);
      const preview = await startPreview({ file: String(ref.module), comp: ref.export, options: ref.options, port: whole('port'), host: values.host, cacheDir: values.cache, log });
      console.log(`Preview of ${basename(String(ref.module))} at ${preview.url}  (Ctrl-C to stop)`);
      const stop = () => { void preview.close().finally(() => process.exit(0)); };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      break;
    }
    case 'formats': {
      for (const [name, make] of Object.entries(formats)) {
        const format = make(), missing = format.check?.();
        console.log(`${name.padEnd(14)} ${format.description}${missing ? `  (not here: ${missing})` : ''}`);
      }
      break;
    }
    case 'doctor': {
      const ffmpeg = ffmpegVersion();
      console.log(`tenvideo   ${packageVersion()}`);
      console.log(`node         ${process.version}`);
      console.log(`cores        ${availableParallelism()} (renders draw on up to ${Math.max(1, Math.min(16, availableParallelism() - 1))} thread${availableParallelism() > 2 ? "s" : ""})`);
      console.log(`canvas       @napi-rs/canvas (Skia), ${native.GlobalFonts.families.length} font families found`);
      console.log(`ffmpeg       ${ffmpeg ?? 'NOT FOUND: install FFmpeg, or set FFMPEG_PATH'}`);
      if (ffmpeg) {
        const encoders: [string, string][] = [
          ['libx264', 'mp4'], ['libx265', 'hevc'], ['libsvtav1', 'av1 (fast)'], ['libaom-av1', 'av1'], ['prores_ks', 'prores'], ['libvpx-vp9', 'webm'], ['libopus', 'webm sound'],
          ['gif', 'gif'], ['png', 'png'], ['mjpeg', 'jpeg'], ['libwebp', 'webp'], ['aac', 'aac and mp4 sound'], ['libmp3lame', 'mp3'], ['flac', 'flac']
        ];
        for (const [encoder, format] of encoders) console.log(`  ${encoder.padEnd(18)} ${hasEncoder(encoder) ? 'yes' : `no (${format} will not work)`}`);
        for (const kind of hardwareEncoders()) {
          for (const codec of ['h264', 'hevc']) {
            const name = `${codec}_${kind}`;
            console.log(`  ${name.padEnd(18)} ${encoderWorks(name) ? 'yes (hardware encoding)' : hasEncoder(name) ? 'no: built in, but it does not work here (the CPU encoders are used)' : 'no (the CPU encoders are used)'}`);
          }
        }
      } else process.exitCode = 1;
      break;
    }
    default:
      throw new TenvideoError(`no command "${command}" (render, join, still, preview, list, info, formats, doctor)`);
  }
}

function packageVersion(): string {
  try { return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version; } catch { return 'unknown'; }
}

main().catch(error => {
  // (a mistake in a composition is reported in a line; anything else is a bug, and shows where)
  console.error(error instanceof TenvideoError || (error as Error)?.name === 'TenvideoError' ? `tenvideo: ${(error as Error).message}` : error);
  process.exitCode = 1;
});
