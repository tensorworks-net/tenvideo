// Rendered sound as a WAV file: 16-bit stereo, which everything reads.
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { threadId } from 'node:worker_threads';
import { rng } from './dsp.ts';
import type { Rendered } from './score.ts';

const HEADER = 44;

export function encodeWav({ left, right, sampleRate }: Pick<Rendered, 'left' | 'right' | 'sampleRate'>): Buffer {
  const frames = left.length, data = Buffer.alloc(HEADER + frames * 4), random = rng(20261209);
  data.write('RIFF', 0); data.writeUInt32LE(36 + frames * 4, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22); data.writeUInt32LE(sampleRate, 24); data.writeUInt32LE(sampleRate * 4, 28);
  data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(frames * 4, 40);
  // (a little noise before rounding, so the quietest tails fade into hiss and not into a buzz)
  const put = (sample: number, at: number) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample * 32767 + random() - random()))), at);
  for (let i = 0; i < frames; i++) { put(left[i], HEADER + i * 4); put(right[i], HEADER + i * 4 + 2); }
  return data;
}

// Writes it whole or not at all (to a temporary name first), so a render that is interrupted leaves no half file.
// The temporary name is this writer's alone (process, thread and a random part), so two threads or processes
// writing the same file at once do not trip over each other; whichever finishes last leaves its copy, and they
// are the same.
export function writeWav(file: string, rendered: Pick<Rendered, 'left' | 'right' | 'sampleRate'>): string {
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}-${threadId}-${randomBytes(4).toString('hex')}.part`;
  writeFileSync(partial, encodeWav(rendered));
  try { renameSync(partial, file); }
  catch (error) {
    // (where a rename cannot replace a file another writer has just put there, that file will do)
    rmSync(partial, { force: true });
    if (!existsSync(file)) throw error;
  }
  return file;
}

// How long a WAV written here lasts, in seconds, from its header (undefined if it is not one)
export function wavSeconds(file: string): number | undefined {
  try {
    const head = Buffer.alloc(HEADER), handle = openSync(file, 'r');
    try { readSync(handle, head, 0, HEADER, 0); } finally { closeSync(handle); }
    if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 36, 40) !== 'data') return undefined;
    const frames = Math.min(head.readUInt32LE(40), statSync(file).size - HEADER) / 4;
    return frames > 0 ? frames / head.readUInt32LE(24) : undefined;
  } catch { return undefined; }
}
