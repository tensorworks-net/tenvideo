// Caption files in and out: reading any kind this package knows, writing SRT and VTT, putting them next to a
// render, and adding them to a video as a subtitle track a player can turn on.
//
//   const lines = readCaptions('talk.srt');                       or .vtt, or a transcript's .json
//   writeCaptions('talk.vtt', lines);                             the format from the file's extension
//   writeCaptionFiles('out/promo.mp4', lines);                    out/promo.srt and out/promo.vtt
//   await embedCaptions('out/promo.mp4', lines, { language: 'eng' });   a subtitle track in the file itself
//
// To burn captions into the picture, there is nothing to write: they are a layer (captions(), source.ts).
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, basename } from 'node:path';
import { TenvideoError, runFfmpeg } from '@tensorworks-net/tenvideo';
import type { Caption } from './caption.ts';
import { paginate, pagesToCaptions, type PageOptions } from './pages.ts';
import { parseSubtitles, toSrt, toVtt, type VttOptions } from './subtitles.ts';
import { fromTranscript } from './transcripts.ts';

export type CaptionFormat = 'srt' | 'vtt';

// Captions from a file: SRT or VTT (told apart by their content), or a transcript as JSON (fromTranscript).
export function readCaptions(file: string): Caption[] {
  let content: string;
  try { content = readFileSync(file, 'utf8'); }
  catch (error) { throw new TenvideoError(`could not read the captions file ${file}: ${(error as Error).message}`); }
  const trimmed = content.replace(/^﻿/, '').trimStart();
  if (extname(file).toLowerCase() === '.json' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let json: unknown;
    try { json = JSON.parse(trimmed); }
    catch (error) { throw new TenvideoError(`${file} is not valid JSON: ${(error as Error).message}`); }
    return fromTranscript(json);
  }
  return parseSubtitles(content);
}

const formatOf = (file: string): CaptionFormat => {
  const extension = extname(file).toLowerCase().slice(1);
  if (extension === 'srt' || extension === 'vtt') return extension;
  throw new TenvideoError(`writeCaptions: say which format to write ${file} in ({ format: 'srt' } or 'vtt'), or end its name in .srt or .vtt`);
};

export interface WriteCaptionsOptions extends VttOptions {
  format?: CaptionFormat;    // Default: from the file's extension
  // Write pages rather than the captions as they are: shorter cues, as they would be shown. `true` for the
  // default pages (two lines of up to 32 characters), or the options for them.
  pages?: boolean | PageOptions;
}

export function formatCaptions(captions: readonly Caption[], format: CaptionFormat, { pages, ...options }: Omit<WriteCaptionsOptions, 'format'> = {}): string {
  const cues = pages ? pagesToCaptions(paginate(captions, pages === true ? {} : pages)) : captions;
  return format === 'srt' ? toSrt(cues, options) : toVtt(cues, options);
}

export function writeCaptions(file: string, captions: readonly Caption[], { format, ...options }: WriteCaptionsOptions = {}): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, formatCaptions(captions, format ?? formatOf(file), options));
  return file;
}

export interface CaptionFilesOptions extends Omit<WriteCaptionsOptions, 'format'> {
  formats?: CaptionFormat[];   // Default ['srt', 'vtt']
}

// Subtitle files beside a video, with its name: out/promo.mp4 → out/promo.srt, out/promo.vtt. Returns their paths.
export function writeCaptionFiles(video: string, captions: readonly Caption[], { formats = ['srt', 'vtt'], ...options }: CaptionFilesOptions = {}): string[] {
  const stem = join(dirname(video), basename(video, extname(video)));
  return formats.map(format => writeCaptions(`${stem}.${format}`, captions, { ...options, format }));
}

export interface EmbedOptions extends Omit<WriteCaptionsOptions, 'format'> {
  language?: string;         // ISO 639-2, as players show it: 'eng', 'deu'. Default 'und' (not said)
  title?: string;            // the track's name in a player's menu
  out?: string;              // write here instead of replacing the video
}

// Adds captions to a video file as a subtitle track (mov_text in MP4 and MOV, WebVTT in WebM, SubRip in MKV),
// without encoding the picture or the sound again. Players show it when it is turned on.
export async function embedCaptions(video: string, captions: readonly Caption[], { language = 'und', title, out, ...options }: EmbedOptions = {}): Promise<string> {
  const extension = extname(out ?? video).toLowerCase();
  const codec = extension === '.webm' ? 'webvtt' : extension === '.mkv' ? 'srt' : extension === '.mp4' || extension === '.mov' || extension === '.m4v' ? 'mov_text' : undefined;
  if (!codec) throw new TenvideoError(`embedCaptions: ${basename(out ?? video)} cannot hold a subtitle track Tenvideo knows how to write; use .mp4, .mov, .webm or .mkv`);
  const target = out ?? video;
  const temporary = join(dirname(target), `.${basename(target, extension)}.captions${extension}`);
  const subtitles = join(dirname(target), `.${basename(target, extension)}.captions.${codec === 'webvtt' ? 'vtt' : 'srt'}`);
  writeFileSync(subtitles, formatCaptions(captions, codec === 'webvtt' ? 'vtt' : 'srt', options));
  try {
    await runFfmpeg([
      '-i', video, '-i', subtitles,
      '-map', '0', '-map', '-0:s', '-map', '1:0',      // (everything in the video but any subtitles it had, then ours)
      '-c', 'copy', '-c:s', codec,
      '-metadata:s:s:0', `language=${language}`, ...(title ? ['-metadata:s:s:0', `title=${title}`] : []),
      temporary
    ], 'adding captions').done;
    renameSync(temporary, target);
  } finally {
    rmSync(subtitles, { force: true });
    rmSync(temporary, { force: true });
  }
  return target;
}
