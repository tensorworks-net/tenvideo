// Checks a recording against what it is meant to be: that the page's clock stepped exactly 1/fps a frame; that
// nothing moving ever shows the same picture twice (no duplicated frames); that the camera never cut into a
// field being typed in; and how smoothly the pointer moved.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { frameFile, type Size } from '@tensorworks-net/tenvideo';
import { contains } from './camera.ts';
import type { FrameRecord, InputMoment } from './timeline.ts';

export interface RecordingData { records: FrameRecord[]; viewport: Size; seconds: number; moments?: InputMoment[] }
export interface RecordingReport { lines: string[]; problems: string[] }

// frame numbers as ranges: 3, 7–12
function spans(frames: number[]) {
  const out: string[] = [];
  for (let i = 0; i < frames.length; i++) {
    let j = i;
    while (j + 1 < frames.length && frames[j + 1] === frames[j] + 1) j++;
    out.push(i === j ? `${frames[i]}` : `${frames[i]}–${frames[j]}`);
    i = j;
  }
  return out.slice(0, 8).join(', ') + (out.length > 8 ? '…' : '');
}

export function checkRecording(dir: string, { records, viewport, seconds }: RecordingData, fps: number, pixelWidth: number): RecordingReport {
  const lines: string[] = [], problems: string[] = [];
  const dt = 1000 / fps, length = records.length / fps;

  // the timeline: page time steps by exactly 1/fps
  let wander = 0;
  for (let i = 1; i < records.length; i++) wander = Math.max(wander, Math.abs(records[i].pageTime - records[i - 1].pageTime - dt));
  lines.push(`timeline: ${records.length} frames at ${fps} fps = ${length.toFixed(3)} s; page clock steps ${dt.toFixed(3)} ms ±${wander.toFixed(6)} ms`);
  if (wander > 0.01) problems.push(`the page clock wandered by ${wander} ms`);

  // duplicates: frames where the pointer or the camera moved, yet the picture is the one before
  const scale = pixelWidth / viewport.width;
  const hashes = records.map(r => createHash('sha1').update(readFileSync(join(dir, frameFile(r.frame)))).digest('hex'));
  let motion = 0, distinct = Math.min(1, records.length);
  const repeated: number[] = [];
  for (let i = 1; i < records.length; i++) {
    const a = records[i - 1], b = records[i];
    if (hashes[i] !== hashes[i - 1]) distinct++;
    // (moved at least a quarter of a device pixel: less can rightly draw the same picture; a pointer not drawn, a
    // finger in the air, moves nothing on screen)
    const drawn = a.shown !== false && b.shown !== false;
    const moving = (drawn && Math.hypot(b.cursor[0] - a.cursor[0], b.cursor[1] - a.cursor[1]) * scale >= 0.25) || Math.abs(a.zoom - b.zoom) * pixelWidth >= 0.25;
    if (!moving) continue;
    motion++;
    if (hashes[i] === hashes[i - 1]) repeated.push(i);
  }
  lines.push(`frames: ${distinct} distinct pictures; ${motion} frames with the pointer or camera moving, ${repeated.length} of them repeating the frame before${repeated.length ? ` (${spans(repeated)})` : ''}`);
  if (repeated.length) problems.push(`${repeated.length} frames repeat the one before while something moves (${spans(repeated)})`);

  // the camera never cuts into the text field being typed in
  const typed = records.filter(r => r.field).length;
  const cut = records.filter(r => r.field && r.view && !contains(r.view, r.field, 0.5)).map(r => r.frame);
  if (typed) lines.push(`typing: ${typed} frames with a field being typed in, ${cut.length} of them with the field cut off by the camera${cut.length ? ` (${spans(cut)})` : ''}`);
  if (cut.length) problems.push(`${cut.length} frames cut off the text field being typed in (${spans(cut)})`);

  // the pointer: speed changes from frame to frame (a hitch shows as a spike), during moves
  const speeds = records.slice(1).map((r, i) => (r.shown === false || records[i].shown === false ? 0 : Math.hypot(r.cursor[0] - records[i].cursor[0], r.cursor[1] - records[i].cursor[1])));
  let jump = 0;
  for (let i = 1; i < speeds.length; i++) if (speeds[i] > 0 && speeds[i - 1] > 0) jump = Math.max(jump, Math.abs(speeds[i] - speeds[i - 1]));
  if (speeds.some(speed => speed > 0)) lines.push(`pointer: fastest ${Math.max(...speeds).toFixed(1)} CSS px/frame; largest change of speed between frames ${jump.toFixed(2)} px/frame`);
  const waited = records.reduce((sum, r) => sum + r.waitedMs, 0);
  lines.push(`recorded in ${seconds.toFixed(0)} s (${(seconds / Math.max(length, 1 / fps)).toFixed(1)}× its length), ${(waited / 1000).toFixed(0)} s of it letting the page settle`);
  return { lines, problems };
}
