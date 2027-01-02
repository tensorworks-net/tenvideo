// A track on disk: what the tracker made of a clip, kept so it is made once.
//
// The file holds each frame's mask as the tracker gave it (a 256 × 256 grid of scores, a byte each, compressed), not
// the outline drawn from it: outlines are cheap to draw again, finer or smoother, and the scores are what cost
// minutes. A few hundred frames come to a megabyte or so.
//
// A track with a matte holds that too: each frame's, compressed by itself, after the masks. They are left as they
// are in the file and opened one at a time as they are drawn, since a clip's worth opened at once would be the size
// of the clip uncompressed.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { TenvideoError } from '@tensorworks-net/tenvideo';

export interface TrackData {
  width: number;            // the clip's picture, pixels
  height: number;
  rate: number;             // frames a second it was read at (as video() reads it)
  duration: number;         // the clip's length, seconds
  late?: number;            // how long after the clip begins its picture does (its sound can begin first)
  first: number;            // which of the clip's frames the first mask is of
  count: number;            // how many frames were tracked
  grid: number;             // a mask is grid × grid scores over the whole picture
  scale: number;            // a stored byte is a score × this, rounded (positive: the target)
  scores: number[];         // per frame: how sure the tracker is that the target is in it (positive: it is)
  model: string;
  masks: Int8Array;         // count × grid × grid
  matte?: MatteData;
}

export interface MatteData {
  width: number;            // the size the matte was made at: the clip's own, or smaller
  height: number;
  model: string;
  asked?: string;           // what it was made from, so a kept one is known to be of the same thing
  // per tracked frame: width × height bytes (255: all target), deflated; none for a frame the clip did not have
  frames: (Uint8Array | undefined)[];
}

const MAGIC = 'TENTRACK1\n';

export function writeTrack(file: string, data: TrackData): void {
  const { masks, matte, ...rest } = data, packed = deflateSync(Buffer.from(masks.buffer, masks.byteOffset, masks.byteLength));
  const header = Buffer.from(JSON.stringify({
    ...rest, scores: rest.scores.map(score => Math.round(score * 100) / 100),
    ...(matte ? { masksBytes: packed.length, matte: { width: matte.width, height: matte.height, model: matte.model, asked: matte.asked, sizes: matte.frames.map(frame => frame?.length ?? 0) } } : {})
  }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  mkdirSync(dirname(file), { recursive: true });
  // (written beside itself and moved into place, so a render reading it never finds half a file)
  const part = `${file}.${process.pid}.part`;
  writeFileSync(part, Buffer.concat([Buffer.from(MAGIC), length, header, packed, ...(matte?.frames ?? []).filter(frame => frame !== undefined)]));
  renameSync(part, file);
}

export function readTrack(file: string): TrackData {
  const bytes = readFileSync(file);
  if (bytes.subarray(0, MAGIC.length).toString() !== MAGIC) throw new TenvideoError(`${file} is not a track made by tenvideo-track`);
  const length = bytes.readUInt32LE(MAGIC.length), from = MAGIC.length + 4;
  const { masksBytes, matte, ...header } = JSON.parse(bytes.subarray(from, from + length).toString()) as Omit<TrackData, 'masks' | 'matte'> & { masksBytes?: number; matte?: Omit<MatteData, 'frames'> & { sizes: number[] } };
  const body = bytes.subarray(from + length), raw = inflateSync(matte ? body.subarray(0, masksBytes) : body);
  if (raw.length !== header.count * header.grid * header.grid) throw new TenvideoError(`${file} is cut short: it holds ${raw.length} bytes of masks, not ${header.count} frames' worth`);
  const data: TrackData = { ...header, masks: new Int8Array(raw.buffer, raw.byteOffset, raw.length) };
  if (matte) {
    const { sizes, ...rest } = matte;
    let at = masksBytes ?? 0;
    const frames = sizes.map(size => size ? body.subarray(at, at += size) : undefined);
    if (at > body.length || sizes.length !== header.count) throw new TenvideoError(`${file} is cut short: its matte ends before the last frame's`);
    data.matte = { ...rest, frames };
  }
  return data;
}
