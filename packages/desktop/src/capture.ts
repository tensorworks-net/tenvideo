// With -fbdir, Xvfb exposes its live framebuffer as a memory-mapped XWD file. Read it directly:
// no screenshot subprocess per tick and no mouse cursor baked into the pixels.
import { closeSync, openSync, readSync } from 'node:fs';
import { createCanvas, ImageData, TenvideoError, type FrameStoreWriter, type PixelData, type Size } from '@tensorworks-net/tenvideo';

export class Screen {
  private readonly fd: number;
  private readonly offset: number;
  private readonly width: number;
  private readonly image: PixelData;
  private current: Buffer;
  private previous?: Buffer;
  private png?: Promise<Buffer>;
  private readonly queue: Promise<Buffer>[] = [];

  constructor(file: string, { width, height }: Size) {
    this.fd = openSync(file, 'r');
    try {
      const header = Buffer.alloc(100);
      this.read(header, 0);
      const field = (index: number) => header.readUInt32BE(index * 4);
      // XWD v7 ZPixmap, depth 24, little-endian BGRX, followed by 12 bytes per colour table entry.
      if (field(1) !== 7 || field(2) !== 2 || field(3) !== 24 || field(4) !== width || field(5) !== height ||
          field(7) !== 0 || field(11) !== 32 || field(12) !== width * 4 || field(14) !== 0xff0000 || field(16) !== 0xff) {
        throw new TenvideoError('desktop(): unexpected Xvfb framebuffer format (expected little-endian 24-bit XWD)');
      }
      this.offset = field(0) + 12 * field(19);
      this.width = width;
      this.current = Buffer.allocUnsafe(width * height * 4);
      this.image = new ImageData(width, height);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  private read(bytes: Buffer, offset: number) {
    if (readSync(this.fd, bytes, 0, bytes.length, offset) !== bytes.length) throw new TenvideoError('desktop(): incomplete Xvfb framebuffer');
  }

  pixel(x: number, y: number): [number, number, number] {
    const bgr = Buffer.alloc(3);
    this.read(bgr, this.offset + (y * this.width + x) * 4);
    return [bgr[2], bgr[1], bgr[0]];
  }

  async capture(writer: FrameStoreWriter) {
    this.read(this.current, this.offset);
    // Most of an interaction is still. Reuse that PNG while the vector pointer moves on top.
    if (!this.png || !this.previous?.equals(this.current)) {
      const { width, height, data } = this.image;
      const raw = this.current;
      for (let i = 0; i < raw.length; i += 4) {
        data[i] = raw[i + 2]; data[i + 1] = raw[i + 1]; data[i + 2] = raw[i]; data[i + 3] = 255;
      }
      const canvas = createCanvas(width, height);
      canvas.getContext('2d').putImageData(this.image, 0, 0);
      this.png = canvas.encode('png');
      this.png.catch(() => {});   // observed in order below, even if the next encode finishes first
      this.current = this.previous ?? Buffer.allocUnsafe(raw.length);
      this.previous = raw;
    }
    // Bound outstanding encodes on slow machines. Writer order is always capture order.
    this.queue.push(this.png);
    if (this.queue.length > 3) await writer.write(await this.queue.shift()!);
  }

  async flush(writer: FrameStoreWriter) {
    for (const png of this.queue) await writer.write(await png);
  }

  close() { closeSync(this.fd); }
}
