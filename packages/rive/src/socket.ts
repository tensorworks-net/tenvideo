// A WebSocket server of one connection, on this machine only: how pixels come back from the page that draws the
// Rive animations, with a small HTTP server beside it for what that page loads (the Rive runtime and its
// WebAssembly). (The socket is @tensorworks-net/tenvideo-3d's, which has the same need; modules do not depend on each other, so
// it is here too.) Pictures are megabytes a frame. Through the browser's debugging protocol they would travel as
// base64 inside JSON, several times slower. Only what this needs of the protocol: binary messages, whole or in
// fragments, from one client that must know the path it was given.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { endianness } from 'node:os';

export interface Link {
  readonly url: string;                      // what the page's script connects to (ws://…)
  readonly page: string;                     // where the pages given are served (http://…/), '/' first
  send(message: Uint8Array[]): void;         // one message, given in pieces
  onMessage?: (message: Buffer) => void;
  onClose?: (reason: string) => void;
  connected: Promise<void>;                  // resolved once the page has connected
  close(): Promise<void>;
}

const LITTLE = endianness() === 'LE';

// Undoes a client frame's mask in place: byte i of the frame's payload, at target[start + i], was XORed with mask[i % 4]
export function unmask(target: Buffer, start: number, length: number, mask: Uint8Array): void {
  let i = 0;
  if (LITTLE) {
    const base = target.byteOffset + start;
    while (i < length && ((base + i) & 3)) { target[start + i] ^= mask[i & 3]; i++; }
    const words = (length - i) >> 2;
    if (words > 0) {
      const key = (mask[i & 3] | (mask[(i + 1) & 3] << 8) | (mask[(i + 2) & 3] << 16) | (mask[(i + 3) & 3] << 24)) >>> 0;
      const view = new Uint32Array(target.buffer, base + i, words);
      for (let w = 0; w < words; w++) view[w] ^= key;
      i += words * 4;
    }
  }
  for (; i < length; i++) target[start + i] ^= mask[i & 3];
}

export interface Served { type: string; body: string | Uint8Array }
// `serve`: what to answer over HTTP beside the socket, by path ('' is the page itself); undefined is a 404
export async function openLink(serve: (path: string) => Served | undefined | Promise<Served | undefined>): Promise<Link> {
  const secret = randomBytes(16).toString('hex');
  const server: Server = createServer(async (request, response) => {
    let found: Served | undefined;
    try { found = request.url?.startsWith(`/${secret}/`) ? await serve(decodeURIComponent(request.url.slice(secret.length + 2).split('?')[0])) : undefined; } catch { found = undefined; }
    if (!found) { response.statusCode = 404; response.end(); return; }
    response.setHeader('content-type', found.type);
    response.setHeader('cache-control', 'no-store');
    response.end(found.body);
  });
  let socket: Duplex | undefined;
  let connect!: () => void;
  const link: Link = {
    url: '', page: '',
    connected: new Promise<void>(resolve => { connect = resolve; }),
    send(message) {
      if (!socket) throw new Error('the Rive page is not connected');
      let length = 0;
      for (const piece of message) length += piece.byteLength;
      // (a whole binary message; its length written the shortest way that holds it, as the protocol demands)
      let head: Buffer;
      if (length < 126) head = Buffer.from([0x82, length]);
      else if (length < 65536) { head = Buffer.alloc(4); head[0] = 0x82; head[1] = 126; head.writeUInt16BE(length, 2); }
      else { head = Buffer.alloc(10); head[0] = 0x82; head[1] = 127; head.writeBigUInt64BE(BigInt(length), 2); }
      socket.cork();
      socket.write(head);
      for (const piece of message) socket.write(piece);
      socket.uncork();
    },
    close: () => new Promise<void>(resolve => { socket?.destroy(); server.close(() => resolve()); server.closeAllConnections?.(); })
  };

  server.on('upgrade', (request, duplex) => {
    const key = request.headers['sec-websocket-key'];
    if (socket || request.url !== `/${secret}` || typeof key !== 'string') { duplex.destroy(); return; }
    socket = duplex;
    (duplex as Duplex & { setNoDelay?(on: boolean): void }).setNoDelay?.(true);
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    duplex.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);

    // ---- frames in ----
    let pending: Buffer[] = [], have = 0;                // bytes received and not yet parsed
    let parts: Buffer[] = [];                            // the payloads of the message being put together
    const take = (count: number): Buffer => {
      // the next `count` received bytes, as one buffer of their own
      const out = Buffer.allocUnsafeSlow(count);
      let at = 0;
      while (at < count) {
        const first = pending[0], want = count - at;
        if (first.length <= want) { first.copy(out, at); at += first.length; pending.shift(); }
        else { first.copy(out, at, 0, want); pending[0] = first.subarray(want); at += want; }
      }
      have -= count;
      return out;
    };
    const peek = (count: number): Buffer => {
      if (pending[0].length < count) pending = [Buffer.concat(pending)];
      return pending[0];
    };
    const fail = (reason: string) => { duplex.destroy(); link.onClose?.(reason); };
    duplex.on('data', (chunk: Buffer) => {
      pending.push(chunk);
      have += chunk.length;
      for (;;) {
        if (have < 2) return;
        const start = peek(Math.min(have, 14));
        const fin = (start[0] & 0x80) !== 0, opcode = start[0] & 0x0f, masked = (start[1] & 0x80) !== 0;
        let length = start[1] & 0x7f, header = 2;
        if (length === 126) { if (have < 4) return; length = start.readUInt16BE(2); header = 4; }
        else if (length === 127) { if (have < 10) return; length = Number(start.readBigUInt64BE(2)); header = 10; }
        if (!masked) return fail('an unmasked frame');
        if (have < header + 4 + length) return;
        const mask = Uint8Array.from(peek(header + 4).subarray(header, header + 4));
        take(header + 4);
        const payload = take(length);
        unmask(payload, 0, length, mask);
        if (opcode === 8) return fail('the page closed the connection');
        if (opcode === 9) { duplex.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
        if (opcode === 10) continue;
        parts.push(payload);
        if (fin) {
          const message = parts.length === 1 ? parts[0] : Buffer.concat(parts);
          parts = [];
          link.onMessage?.(message);
        }
      }
    });
    duplex.on('error', error => link.onClose?.((error as Error).message));
    duplex.on('close', () => link.onClose?.('the connection closed'));
    connect();
  });

  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve()); });
  const address = server.address();
  const host = `127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  Object.assign(link, { url: `ws://${host}/${secret}`, page: `http://${host}/${secret}/` });
  return link;
}
