// The Node side of the engine: starts a headless Chromium (through Playwright) with three.js and the engine in a
// page, serves that page what it loads, and talks to it. One runner serves every scene in the process; it starts
// when the first one needs it and closes when the last render that used it is over.
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve as resolvePath, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TenvideoError, type Logger, type PrepareContext, type Source } from '@tensorworks-net/tenvideo';
import { engine, type EngineConfig } from './engine.ts';
import { openLink, type Link, type Served } from './socket.ts';

export interface SceneSettings {
  // more command-line switches for Chromium (to try a real GPU: ['--use-angle=gl'] or ['--use-angle=vulkan'])
  args?: string[];
  channel?: string;          // Playwright's browser channel. Default: the full Chromium build, then its headless shell
  executablePath?: string;
  timeout?: number;          // seconds to wait for Chromium to start. Default 30
  // Leave the runner (and its Chromium) running when a render ends, for the next one. Call closeScenes() when
  // done, or the process will not end. Default false
  keep?: boolean;
}
const settings: SceneSettings = {};
// Changes how the next runner is started (one already running is not restarted: closeScenes() first)
export function configureScenes(next: SceneSettings): void { Object.assign(settings, next); }

export interface RunnerInfo {
  renderer: string;          // what draws: a GPU's name, or SwiftShader for software
  browser: string;           // Chromium's version
  three: string;             // three.js's revision
  maxTexture: number;        // the largest side of a picture or texture, in pixels
}

const TYPES: Record<string, string> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.hdr': 'application/octet-stream', '.exr': 'application/octet-stream'
};
// (three.js as installed: the page is given its files as they are, nothing bundled)
const THREE_ROOT = dirname(dirname(fileURLToPath(import.meta.resolve('three'))));
// a file inside a folder, or undefined when the path would leave it
const inside = (folder: string, path: string): string | undefined => { const full = normalize(join(folder, path)); return full === folder || full.startsWith(folder + sep) ? full : undefined; };

interface Reply { header: Record<string, any>; payload?: Buffer }

export class Runner {
  info!: RunnerInfo;
  private link!: Link;
  private browser: { close(): Promise<void> } | undefined;
  private waiting = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void }>();
  private nextId = 1;
  private nextScene = 1;
  private tail: Promise<unknown> = Promise.resolve();
  private closed: string | undefined;
  // folders the page may load from, by the number in their address
  private folders: string[] = [];

  static async start(log?: Logger): Promise<Runner> {
    const runner = new Runner();
    try { await runner.open(log); } catch (error) { await runner.close(); throw error; }
    return runner;
  }

  private async serve(path: string, page: () => string): Promise<Served | undefined> {
    if (path === '') return { type: 'text/html', body: page() };
    let file: string | undefined;
    if (path.startsWith('three/')) file = inside(THREE_ROOT, path.slice(6));
    else if (path.startsWith('file/')) {
      const [, number, ...rest] = path.split('/'), folder = this.folders[Number(number)];
      file = folder ? inside(folder, rest.join('/')) : undefined;
    }
    if (!file) return undefined;
    try { return { type: TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', body: await readFile(file) }; } catch { return undefined; }
  }

  // The address the page loads a file on this machine from (the file's folder is opened to it, for what the file names beside itself)
  address(file: string): string {
    const full = resolvePath(file), folder = dirname(full);
    let number = this.folders.indexOf(folder);
    if (number < 0) number = this.folders.push(folder) - 1;
    return `${this.link.page}file/${number}/${encodeURIComponent(full.slice(folder.length + 1))}`;
  }

  private async open(log?: Logger): Promise<void> {
    let playwright: typeof import('playwright');
    try { playwright = await import('playwright'); }
    catch { throw new TenvideoError('@tensorworks-net/tenvideo-3d draws scenes in Chromium, through Playwright, which is not installed. Run: npm install playwright && npx playwright install chromium'); }

    const config: EngineConfig = { socket: '', base: '' };
    const page = () => `<!doctype html><meta charset="utf-8"><title>Tenvideo 3D</title>
<script type="importmap">${JSON.stringify({ imports: { three: `${config.base}three/build/three.module.js`, 'three/addons/': `${config.base}three/examples/jsm/` } })}</script>
<script type="module">import * as THREE from 'three';
(${engine.toString()})(THREE, ${JSON.stringify(config)});</script>`;
    this.link = await openLink(path => this.serve(path, page));
    config.socket = this.link.url;
    config.base = this.link.page;

    const hello = new Promise<Reply>((resolve, reject) => this.waiting.set(0, { resolve, reject }));
    hello.catch(() => {});
    this.link.onMessage = message => this.receive(message);
    this.link.onClose = reason => this.fail(`the 3D runner stopped: ${reason}`);

    const args = [
      // (software WebGL where there is no GPU, which newer Chromium no longer falls back to by itself)
      '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--mute-audio', ...(settings.args ?? [])
    ];
    const launch = (channel: string | undefined) => playwright.chromium.launch({ headless: true, args, ...(channel ? { channel } : {}), ...(settings.executablePath ? { executablePath: settings.executablePath } : {}) });
    let browser: Awaited<ReturnType<typeof launch>>;
    try {
      browser = settings.channel || settings.executablePath ? await launch(settings.channel) : await launch('chromium').catch(() => launch(undefined));
    } catch (error) {
      if (/Executable doesn't exist|install/.test((error as Error).message)) throw new TenvideoError('Chromium is not installed for this version of Playwright. Run: npx playwright install chromium');
      throw error;
    }
    this.browser = browser;
    const tab = await browser.newPage({ viewport: { width: 320, height: 200 } });
    const said: string[] = [];
    tab.on('console', message => { if (message.type() === 'error') said.push(message.text()); });
    tab.on('pageerror', error => said.push(error.message));
    await tab.goto(this.link.page);

    const seconds = settings.timeout ?? 30;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TenvideoError(`the 3D engine did not start in ${seconds} s${said.length ? `: ${said.join('; ')}` : ''}`)), seconds * 1000); });
    const { header } = await Promise.race([hello, late]).finally(() => clearTimeout(timer));
    if (!header.ok) throw new TenvideoError(`the 3D engine could not start: ${header.error}`);
    this.info = { renderer: header.renderer, browser: browser.version(), three: header.three, maxTexture: header.maxTexture };
    log?.info(`3D: three.js r${this.info.three} on ${this.info.renderer || 'WebGL2'} in Chromium ${this.info.browser}`);
  }

  private receive(message: Buffer): void {
    const length = message.readUInt32LE(0);
    const header = JSON.parse(message.toString('utf8', 4, 4 + length)) as Record<string, any>;
    const waiter = this.waiting.get(header.id);
    if (!waiter) return;
    this.waiting.delete(header.id);
    if (!header.ok) { waiter.reject(new TenvideoError(`3D: ${header.error}`)); return; }
    waiter.resolve({ header, payload: header.bytes ? message.subarray(4 + length, 4 + length + header.bytes) : undefined });
  }

  private fail(reason: string): void {
    this.closed ??= reason;
    for (const waiter of this.waiting.values()) waiter.reject(new TenvideoError(this.closed));
    this.waiting.clear();
  }

  // One request and its answer. The engine answers them in the order they are made, one at a time
  call(header: Record<string, unknown>, payload?: Uint8Array | Uint8ClampedArray): Promise<Reply> {
    const run = () => new Promise<Reply>((resolve, reject) => {
      if (this.closed) { reject(new TenvideoError(this.closed)); return; }
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      const text = Buffer.from(JSON.stringify({ ...header, id, bytes: payload?.byteLength ?? 0 }), 'utf8'), head = Buffer.alloc(4);
      head.writeUInt32LE(text.length, 0);
      try { this.link.send(payload ? [head, text, Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength)] : [head, text]); } catch (error) { this.waiting.delete(id); reject(error as Error); }
    });
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => {});
    return result;
  }

  scene(): number { return this.nextScene++; }

  async close(): Promise<void> {
    this.fail('the 3D runner has been closed');
    try { await this.browser?.close(); } catch { /* it has gone already */ }
    await this.link?.close();
  }
}

// ---- the one runner ----
let shared: Promise<Runner> | undefined;
let holders = 0;

export function useRunner(log?: Logger): Promise<Runner> {
  if (!shared) {
    const starting: Promise<Runner> = Runner.start(log).catch(error => { if (shared === starting) shared = undefined; throw error; });
    shared = starting;
  }
  return shared;
}

// Closes the runner (and its Chromium). A render does this by itself; call it after drawing scenes any other way.
export async function closeScenes(): Promise<void> {
  const running = shared;
  shared = undefined;
  holders = 0;
  if (running) await (await running.catch(() => undefined))?.close();
}

// What draws the scenes on this machine (starts the runner to find out)
export async function sceneInfo(): Promise<RunnerInfo> { return (await useRunner()).info; }

// Holds the runner between a render's prepare and its end
export function keeper(): Pick<Source, 'prepare' | 'dispose'> & { prepare(context: PrepareContext): Promise<void>; dispose(): Promise<void> } {
  let held = false;
  return {
    async prepare(context: PrepareContext) { if (!held) { held = true; holders++; } await useRunner(context.log); },
    async dispose() { if (held) { held = false; if (--holders <= 0 && !settings.keep) await closeScenes(); } }
  };
}
