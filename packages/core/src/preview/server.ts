// The live preview: a small HTTP server (Node's own, no framework) that serves one page and the frames it asks
// for. The page shows the frame at the playhead, a timeline to scrub, play and pause, the layer tree, the module's
// compositions and, for a function export, its options.
//
//   tenvideo preview film.ts            const preview = await startPreview({ file: 'film.ts' }); preview.url
//
// The composition is loaded and drawn in a child process (child.ts). When the module, or any file of yours it
// imports, changes, a new child loads it and the old one is stopped: ES modules cannot be unloaded or imported
// afresh in the same process, and a new process is the one way to be sure nothing of the old code is left.
import { fork, type ChildProcess } from 'node:child_process';
import { watch, type FSWatcher } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname } from 'node:path';
import { modulePath, setOption } from '../load.ts';
import { silentLogger } from '../log.ts';
import type { Logger } from '../source.ts';
import { TenvideoError } from '../types.ts';
import type { ChildRequest, ChildState } from './child.ts';
import { page } from './page.ts';

export interface PreviewOptions {
  file: string;                          // the module
  comp?: string;                         // which export to show first. Default 'default'
  options?: Record<string, unknown>;     // what a function export is called with, to begin with
  port?: number;                         // Default 3000, or the next free port; 0 for any
  host?: string;                         // Default 127.0.0.1: the preview is not served to the network unless asked
  scale?: number;                        // the frames' scale to begin with. Default 0.5
  cacheDir?: string;
  reuse?: boolean;                       // take recordings from the cache as they are
  log?: Logger;
}

export interface Preview {
  readonly url: string;
  readonly version: number;              // goes up by one with every reload
  reload(): Promise<void>;               // load the module afresh, as a change to it does
  close(): Promise<void>;
}

export interface PreviewState {
  version: number;
  file: string;
  status: 'loading' | 'ready' | 'error';
  error?: string;
  comp: string;
  state?: Omit<ChildState, 'files'>;
}

// a request without its number, which the child wrapper adds
type Ask = { [K in ChildRequest['type']]: Omit<Extract<ChildRequest, { type: K }>, 'id'> }[ChildRequest['type']];

const childUrl = () => new URL(import.meta.url.endsWith('.ts') ? './child.ts' : './child.js', import.meta.url);

// one child process and the requests waiting on its answers
class Child {
  readonly process: ChildProcess;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private next = 1;
  exited = false;
  onExit?: (code: number | null) => void;

  constructor(file: string, log: Logger) {
    this.process = fork(childUrl(), [file], { execArgv: process.execArgv, serialization: 'advanced', stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    this.process.on('message', (message: { id?: number; ok?: boolean; result?: unknown; error?: string; files?: string[]; type?: string; level?: string; message?: string; label?: string; done?: number; total?: number }) => {
      if (message.type === 'log') {
        if (message.level === 'warn') log.warn(message.message!);
        else if (message.level === 'info') log.info(message.message!);
        else log.progress(message.label!, message.done!, message.total);
        return;
      }
      const waiter = this.waiting.get(message.id!);
      if (!waiter) return;
      this.waiting.delete(message.id!);
      if (message.ok) waiter.resolve(message.result);
      else waiter.reject(Object.assign(new TenvideoError(message.error ?? 'failed'), { files: message.files }));
    });
    this.process.on('exit', code => {
      this.exited = true;
      for (const { reject } of this.waiting.values()) reject(new TenvideoError(`the preview's renderer stopped (${code === null ? 'killed' : `exit ${code}`})`));
      this.waiting.clear();
      this.onExit?.(code);
    });
  }

  ask<T>(request: Ask): Promise<T> {
    if (this.exited) return Promise.reject(new TenvideoError('the preview\'s renderer has stopped'));
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.process.send({ ...request, id });
    });
  }

  stop() { this.onExit = undefined; if (!this.exited) this.process.kill('SIGTERM'); }
}

const readBody = async (request: IncomingMessage): Promise<string> => {
  let text = '';
  for await (const chunk of request) { text += chunk; if (text.length > 1 << 20) throw new TenvideoError('too much'); }
  return text;
};

export async function startPreview(options: PreviewOptions): Promise<Preview> {
  const file = modulePath(options.file);
  const log = options.log ?? silentLogger;
  let comp = options.comp ?? 'default', scriptOptions = options.options ?? {}, scale = options.scale ?? 0.5;
  let version = 0, status: PreviewState['status'] = 'loading', error: string | undefined, state: ChildState | undefined;
  let child: Child | undefined, loading: Promise<void> = Promise.resolve(), closed = false;
  const listeners = new Set<ServerResponse>();
  let watchers: FSWatcher[] = [], timer: NodeJS.Timeout | undefined;

  const snapshot = (): PreviewState => ({ version, file, status, error, comp, state: state && { compositions: state.compositions, current: state.current } });
  const broadcast = () => {
    const data = `event: state\ndata: ${JSON.stringify({ version, status })}\n\n`;
    for (const listener of listeners) listener.write(data);
  };

  // (the folders of the files the composition is made of are watched, and a change to one of those files reloads
  // it: a folder, because editors often save by writing a new file and renaming it over the old)
  const watchFiles = (list: readonly string[]) => {
    for (const watcher of watchers) watcher.close();
    watchers = [];
    const byFolder = new Map<string, Set<string>>();
    for (const path of new Set([file, ...list])) {
      const folder = dirname(path);
      if (!byFolder.has(folder)) byFolder.set(folder, new Set());
      byFolder.get(folder)!.add(basename(path));
    }
    for (const [folder, names] of byFolder) {
      try {
        watchers.push(watch(folder, (_, name) => {
          if (!name || !names.has(basename(String(name)))) return;
          clearTimeout(timer);
          timer = setTimeout(() => { log.info(`${basename(String(name))} changed: reloading`); void reload(); }, 120);
        }));
      } catch { /* a folder that cannot be watched: its files are not */ }
    }
  };

  // a new child for the module as it now is, and the composition chosen in it
  const restart = async () => {
    version++;
    status = 'loading';
    broadcast();
    const old = child;
    child = undefined;
    old?.stop();
    const fresh = new Child(file, log);
    try {
      state = await fresh.ask<ChildState>({ type: 'load', comp, options: scriptOptions, scale, cacheDir: options.cacheDir, reuse: options.reuse });
      child = fresh;
      status = 'ready';
      error = undefined;
      fresh.onExit = code => { if (child === fresh) { child = undefined; status = 'error'; error = `the preview's renderer stopped (exit ${code}): change a file to load it again`; broadcast(); } };
      watchFiles(state.files);
    } catch (failure) {
      fresh.stop();
      status = 'error';
      error = (failure as Error).message;
      watchFiles((failure as { files?: string[] }).files ?? []);
    }
    broadcast();
  };
  const reload = (): Promise<void> => loading = loading.then(() => closed ? undefined : restart());

  // another composition, or other options, in the same child (the code has not changed, so no need for a new one)
  const select = (next: string, nextOptions: Record<string, unknown>): Promise<void> => loading = loading.then(async () => {
    comp = next;
    scriptOptions = nextOptions;
    if (!child) return restart();
    version++;
    status = 'loading';
    broadcast();
    try {
      state = await child.ask<ChildState>({ type: 'load', comp, options: scriptOptions, scale, cacheDir: options.cacheDir, reuse: options.reuse });
      status = 'ready';
      error = undefined;
    } catch (failure) {
      status = 'error';
      error = (failure as Error).message;
    }
    broadcast();
  });

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://preview');
    const json = (value: unknown, code = 200) => { response.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(value)); };
    try {
      if (request.method === 'GET' && url.pathname === '/') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end(page);
      } else if (request.method === 'GET' && url.pathname === '/state') {
        json(snapshot());
      } else if (request.method === 'GET' && url.pathname === '/events') {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        response.write(`event: state\ndata: ${JSON.stringify({ version, status })}\n\n`);
        listeners.add(response);
        request.on('close', () => listeners.delete(response));
      } else if (request.method === 'GET' && url.pathname === '/frame') {
        await loading;
        if (!child || status !== 'ready') { json({ error: error ?? 'not ready' }, 503); return; }
        const n = Number(url.searchParams.get('n') ?? 0), quality = Number(url.searchParams.get('q') ?? 80);
        const wanted = Number(url.searchParams.get('scale') ?? scale);
        if (!Number.isFinite(n) || !(wanted > 0 && wanted <= 4) || !(quality >= 1 && quality <= 100)) { json({ error: 'n, scale (up to 4) and q (1 to 100) are numbers' }, 400); return; }
        if (wanted !== scale) { scale = wanted; }
        const { bytes, ms } = await child.ask<{ bytes: Uint8Array; ms: number }>({ type: 'frame', n, scale, quality });
        response.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'x-render-ms': ms.toFixed(1), 'x-version': String(version) });
        response.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      } else if (request.method === 'POST' && url.pathname === '/select') {
        const body = JSON.parse((await readBody(request)) || '{}') as { comp?: string; set?: string[] };
        const next: Record<string, unknown> = {};
        for (const item of body.set ?? []) setOption(next, item);
        await select(body.comp ?? comp, next);
        json(snapshot());
      } else {
        json({ error: 'not found' }, 404);
      }
    } catch (failure) {
      if (!response.headersSent) json({ error: (failure as Error).message }, (failure as Error).name === 'TenvideoError' ? 400 : 500);
      else response.end();
    }
  });

  // the port asked for; when none was, 3000 or the first free one after it
  const listen = (port: number) => new Promise<void>((resolve, reject) => {
    const failed = (problem: Error) => { server.off('listening', done); reject(problem); };
    const done = () => { server.off('error', failed); resolve(); };
    server.once('error', failed);
    server.once('listening', done);
    server.listen(port, options.host ?? '127.0.0.1');
  });
  for (let port = options.port ?? 3000; ; port++) {
    try { await listen(port); break; } catch (problem) {
      if ((problem as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw problem;
      if (options.port !== undefined || port >= 3020) throw new TenvideoError(`port ${port} is in use: pick another with --port`);
    }
  }
  const address = server.address() as AddressInfo;
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  const url = `http://${options.host && !options.host.includes(':') ? options.host : host}:${address.port}/`;

  await reload();
  return {
    url,
    get version() { return version; },
    reload,
    async close() {
      closed = true;
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
      for (const listener of listeners) listener.end();
      child?.stop();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  };
}
