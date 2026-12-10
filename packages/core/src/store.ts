// Frame stores: a folder of numbered lossless frames (000000.png, 000001.png…) with a meta.json beside them
// saying what they are. This is how anything that has to be made in one pass from start to finish (a browser
// recording, a simulation) becomes something the compositor can show at any time, at any speed, as often as it
// likes: it is recorded once into a store, and from then on it is frames. Stores live in the cache folder and are
// reused between renders when the key they were made with still matches.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { threadId } from 'node:worker_threads';
import type { Size } from './types.ts';

export interface StoreMeta {
  version: 1;
  fps: number;
  frames: number;
  width: number;                       // pixels of each frame
  height: number;
  size?: Size;                         // the units the frames stand for (a recording's viewport). Default: their pixels
  markers?: Record<string, number>;    // named moments, seconds
  key?: string;                        // what the frames were made from: the same key means the same frames
  complete: boolean;                   // false while being written, and for ever if the writing failed
  data?: Record<string, unknown>;      // whatever its maker wants kept with it (a recording's pointer track)
}

export const frameFile = (index: number) => `${String(index).padStart(6, '0')}.png`;
export const framePattern = '%06d.png';

// The store in `dir`, if there is a finished one
export function readStore(dir: string): StoreMeta | undefined {
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as StoreMeta;
    return meta.version === 1 && meta.complete && meta.frames > 0 && existsSync(join(dir, frameFile(meta.frames - 1))) ? meta : undefined;
  } catch { return undefined; }
}

// meta.json, written under another name and renamed into place: a reader sees the old one or the new one whole
function writeMeta(dir: string, meta: StoreMeta): void {
  const file = join(dir, 'meta.json'), part = `${file}.${process.pid}-${threadId}.part`;
  writeFileSync(part, JSON.stringify(meta));
  renameSync(part, file);
}

export class FrameStoreWriter {
  readonly dir: string;
  private readonly head: Pick<StoreMeta, 'fps' | 'key'>;
  // (the frames are written into a folder of their own beside `dir`, which becomes `dir` only when the store is
  // finished: until then a finished store already there is untouched, and anything reading it, another thread of
  // the same render say, goes on reading it)
  private readonly part: string;
  private inFlight: Promise<void>[] = [];
  private failed: unknown;
  private count = 0;

  // starts a store that will be `dir` once finished
  constructor(dir: string, head: Pick<StoreMeta, 'fps' | 'key'>) {
    this.dir = dir;
    this.head = head;
    this.part = `${dir}.part-${process.pid}-${threadId}-${randomBytes(4).toString('hex')}`;
    mkdirSync(this.part, { recursive: true });
    writeMeta(this.part, { version: 1, ...head, frames: 0, width: 0, height: 0, complete: false });
  }

  get frames() { return this.count; }

  // the next frame, as PNG bytes (a few writes are in flight at once; one that fails is reported by the next call)
  async write(png: Buffer): Promise<void> {
    if (this.failed) throw this.failed;
    const writing = writeFile(join(this.part, frameFile(this.count++)), png);
    writing.catch(error => { this.failed ??= error; });
    this.inFlight.push(writing);
    if (this.inFlight.length > 6) await this.inFlight.shift()!.catch(() => {});
    if (this.failed) throw this.failed;
  }

  async finish(rest: Pick<StoreMeta, 'width' | 'height'> & Partial<Pick<StoreMeta, 'size' | 'markers' | 'data'>>): Promise<StoreMeta> {
    await Promise.allSettled(this.inFlight);
    this.inFlight = [];
    if (this.failed) { this.abort(); throw this.failed; }
    const meta: StoreMeta = { version: 1, ...this.head, frames: this.count, ...rest, complete: true };
    writeMeta(this.part, meta);
    // (the old store is moved aside and the new one put in its place, then the old one is removed)
    const old = `${this.dir}.old-${process.pid}-${threadId}-${randomBytes(4).toString('hex')}`;
    let moved = false;
    try { renameSync(this.dir, old); moved = true; } catch { /* there was none */ }
    renameSync(this.part, this.dir);
    if (moved) rmSync(old, { recursive: true, force: true });
    return meta;
  }

  // gives up: the frames written so far are removed, and any store already at `dir` stays as it was
  abort(): void {
    rmSync(this.part, { recursive: true, force: true });
  }
}

// A PNG's width and height, from its header
export const pngSize = (png: Buffer): Size => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
