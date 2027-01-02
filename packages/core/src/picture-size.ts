// How large a picture is, as the beginning of its file says it, for the kinds photos and screenshots come in: JPEG, PNG and WebP.
// Decoding a phone's photo only to ask that takes a fifth of a second and fifty megabytes, and a film can have hundreds of them,
// each asked about in every thread. Undefined where only decoding it can tell.
import { open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Size } from './types.ts';

type Read = (at: number, length: number) => Promise<Buffer>;

export async function statedSize(source: string | URL | Buffer | Uint8Array): Promise<Size | undefined> {
  if (source instanceof Uint8Array) return sizeIn(async (at, length) => Buffer.from(source.subarray(at, at + length)));
  if (source instanceof URL ? source.protocol !== 'file:' : /^\s*(<|data:|https?:)/i.test(source)) return undefined;
  const file = await open(source instanceof URL ? fileURLToPath(source) : source).catch(() => undefined);
  if (!file) return undefined;
  try {
    return await sizeIn(async (at, length) => { const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at); return buffer.subarray(0, bytesRead); });
  } catch { return undefined; } finally { await file.close(); }
}

async function sizeIn(read: Read): Promise<Size | undefined> {
  const head = await read(0, 32), says = (at: number, text: string) => head.toString('latin1', at, at + text.length) === text;
  if (head.length < 30) return undefined;
  if (says(0, '\xff\xd8\xff')) return jpeg(read);
  if (says(0, '\x89PNG\r\n\x1a\n') && says(12, 'IHDR')) return png(read, { width: head.readUInt32BE(16), height: head.readUInt32BE(20) });
  if (!says(0, 'RIFF') || !says(8, 'WEBP')) return undefined;
  if (says(12, 'VP8 ')) return { width: head.readUInt16LE(26) & 0x3fff, height: head.readUInt16LE(28) & 0x3fff };
  if (says(12, 'VP8L')) return { width: (head.readUInt32LE(21) & 0x3fff) + 1, height: (head.readUInt32LE(21) >>> 14 & 0x3fff) + 1 };
  // (one with EXIF in it may be meant to be turned, and that comes at its end)
  return says(12, 'VP8X') && !(head[20] & 8) ? { width: head.readUIntLE(24, 3) + 1, height: head.readUIntLE(27, 3) + 1 } : undefined;
}

async function png(read: Read, size: Size): Promise<Size | undefined> {
  for (let at = 33, chunks = 0; chunks < 100; chunks++) {
    const chunk = await read(at, 8), kind = chunk.toString('latin1', 4, 8);
    if (kind === 'IDAT') return size;
    if (chunk.length < 8 || kind === 'eXIf') return undefined;
    at += 12 + chunk.readUInt32BE(0);
  }
}

async function jpeg(read: Read): Promise<Size | undefined> {
  let turn = 0;
  for (let at = 2, parts = 0; parts < 500; parts++) {
    const part = await read(at, 9);
    if (part.length < 9 || part[0] !== 0xff) return undefined;
    const kind = part[1], length = part.readUInt16BE(2);
    if (kind === 0xff) { at++; continue; }
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      const height = part.readUInt16BE(5), width = part.readUInt16BE(7);
      // (a phone held upright still writes its photo lying down, and says to turn it)
      return !height || !width ? undefined : turn > 4 ? { width: height, height: width } : { width, height };
    }
    if (kind < 0xc0 || kind >= 0xd0 && kind <= 0xda) return undefined;
    if (kind === 0xe1) turn ||= orientation(await read(at + 4, length - 2));
    at += 2 + length;
  }
}

// EXIF's orientation, 1 to 8 (5 and more lie on their side), or 0 where it says none
function orientation(exif: Buffer): number {
  const order = exif.toString('latin1', 6, 8), little = order === 'II';
  if (exif.toString('latin1', 0, 5) !== 'Exif\0' || exif.length < 14 || !little && order !== 'MM') return 0;
  const short = (at: number) => little ? exif.readUInt16LE(at) : exif.readUInt16BE(at), long = (at: number) => little ? exif.readUInt32LE(at) : exif.readUInt32BE(at);
  const begin = 6 + long(10);
  if (begin + 2 > exif.length) return 0;
  for (let at = begin + 2, left = short(begin); left > 0 && at + 12 <= exif.length; at += 12, left--) if (short(at) === 0x112 && short(at + 2) === 3 && long(at + 4) === 1 && short(at + 8) >= 1 && short(at + 8) <= 8) return short(at + 8);
  return 0;
}
