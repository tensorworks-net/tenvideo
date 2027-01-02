// What a frame is drawn from can be large, and a film can have another of it every second: a decoder is a program that holds a
// hundred megabytes, a photo half as much. So what was not drawn for a while is let go of. It is had again where it is drawn next,
// if it ever is.
interface Held { seen: number; bytes: number; letGo: () => void }

export class Idle {
  private readonly patience: number;
  private readonly room: number;
  private readonly held = new Map<unknown, Held>();   // what was not drawn for the longest time first
  private bytes = 0;
  private frame = -1;
  private now = 0;                                    // how many frames were begun

  // `patience`: for how many frames a thing may go undrawn (few: a thread draws short runs of frames far apart, so in a film of
  // short cuts each of them is another clip). `room`: fewer bytes than that may stay for longer
  constructor({ patience = 3, room = 0 }: { patience?: number; room?: number } = {}) {
    this.patience = patience;
    this.room = room;
  }

  // Draws from `thing` in a frame. (While it does, nobody else can let go of it: two renders may run at once.)
  async draw<T>(thing: unknown, frame: number, bytes: number, letGo: () => void, draw: () => Promise<T>): Promise<T> {
    if (frame !== this.frame) { this.frame = frame; this.now++; }
    this.forget(thing);
    for (const [other, { seen, letGo }] of this.held) {
      if (this.now - seen <= this.patience || this.bytes + bytes < this.room) break;
      this.forget(other);
      letGo();
    }
    try { return await draw(); }
    finally { this.forget(thing); this.held.set(thing, { seen: this.now, bytes, letGo }); this.bytes += bytes; }
  }
  forget(thing: unknown): void {
    this.bytes -= this.held.get(thing)?.bytes ?? 0;
    this.held.delete(thing);
  }
}
// The one that everything in a render uses
export const idle = new Idle();
