// The Node side of the engine: starts a headless Chromium (through Playwright) with Rive's runtime and the engine
// in a page, serves that page the runtime from node_modules, and talks to it. One runner serves every Rive
// animation in the process; it starts when the first one needs it and closes when the last render that used it
// is over.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TenvideoError, type Logger, type PrepareContext } from '@tensorworks-net/tenvideo';
import { engine, type EngineConfig } from './engine.ts';
import { openLink, type Link, type Served } from './socket.ts';

export interface RiveSettings {
  // more command-line switches for Chromium (to try a real GPU: ['--use-angle=gl'] or ['--use-angle=vulkan'])
  args?: string[];
  channel?: string;          // Playwright's browser channel. Default: the full Chromium build, then its headless shell
  executablePath?: string;
  timeout?: number;          // seconds to wait for Chromium to start. Default 30
  // Leave the runner (and its Chromium) running when a render ends, for the next one. Call closeRive() when
  // done, or the process will not end. Default false
  keep?: boolean;
}
const settings: RiveSettings = {};
// Changes how the next runner is started (one already running is not restarted: closeRive() first)
export function configureRive(next: RiveSettings): void { Object.assign(settings, next); }

export interface RiveRunnerInfo {
  browser: string;           // Chromium's version
  runtime: string;           // the version of @rive-app/canvas-advanced that draws
}

const TYPES: Record<string, string> = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };

// (the runtime as installed: the page is given its files as they are)
function runtimeFolder(): string {
  let main: string;
  try { main = fileURLToPath(import.meta.resolve('@rive-app/canvas-advanced')); }
  catch { throw new TenvideoError('@tensorworks-net/tenvideo-rive draws with Rive\'s runtime, @rive-app/canvas-advanced, which is not installed. Run: npm install @rive-app/canvas-advanced'); }
  return dirname(main);
}
const inside = (folder: string, path: string): string | undefined => { const full = normalize(join(folder, path)); return full.startsWith(folder + sep) ? full : undefined; };

interface Reply { header: Record<string, any>; payload?: Buffer }

export class Runner {
  info!: RiveRunnerInfo;
  private link!: Link;
  private browser: { close(): Promise<void> } | undefined;
  private waiting = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void }>();
  private nextId = 1;
  private nextNumber = 1;
  private tail: Promise<unknown> = Promise.resolve();
  private closed: string | undefined;
  // files already in the page, by what was loaded (the same file shown twice is loaded once)
  readonly loaded = new Map<string, Promise<{ file: number; info: unknown }>>();

  static async start(log?: Logger): Promise<Runner> {
    const runner = new Runner();
    try { await runner.open(log); } catch (error) { await runner.close(); throw error; }
    return runner;
  }

  private async open(log?: Logger): Promise<void> {
    const folder = runtimeFolder();
    let playwright: typeof import('playwright');
    try { playwright = await import('playwright'); }
    catch { throw new TenvideoError('@tensorworks-net/tenvideo-rive draws in Chromium, through Playwright, which is not installed. Run: npm install playwright && npx playwright install chromium'); }

    const config: EngineConfig = { socket: '', wasm: '' };
    const page = () => `<!doctype html><meta charset="utf-8"><title>Tenvideo Rive</title>
<script type="module">import init from './rive/canvas_advanced.mjs';
(${engine.toString()})(init, ${JSON.stringify(config)});</script>`;
    const serve = async (path: string): Promise<Served | undefined> => {
      if (path === '') return { type: 'text/html', body: page() };
      const file = path.startsWith('rive/') ? inside(folder, path.slice(5)) : undefined;
      if (!file) return undefined;
      try { return { type: TYPES[extname(file)] ?? 'application/octet-stream', body: await readFile(file) }; } catch { return undefined; }
    };
    this.link = await openLink(serve);
    config.socket = this.link.url;
    config.wasm = `${this.link.page}rive/rive.wasm`;

    const hello = new Promise<Reply>((resolve, reject) => this.waiting.set(0, { resolve, reject }));
    hello.catch(() => {});
    this.link.onMessage = message => this.receive(message);
    this.link.onClose = reason => this.fail(`the Rive runner stopped: ${reason}`);

    const args = [
      // (software WebGL where there is no GPU, which newer Chromium no longer falls back to by itself: the canvas
      // runtime draws feathered edges and image meshes with it)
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
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TenvideoError(`the Rive engine did not start in ${seconds} s${said.length ? `: ${said.join('; ')}` : ''}`)), seconds * 1000); });
    const { header } = await Promise.race([hello, late]).finally(() => clearTimeout(timer));
    if (!header.ok) throw new TenvideoError(`the Rive engine could not start: ${header.error}`);
    let runtime = '';
    try { runtime = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version; } catch { /* unknown, then */ }
    this.info = { browser: browser.version(), runtime };
    log?.info(`rive: @rive-app/canvas-advanced ${runtime} in Chromium ${this.info.browser}`);
  }

  private receive(message: Buffer): void {
    const length = message.readUInt32LE(0);
    const header = JSON.parse(message.toString('utf8', 4, 4 + length)) as Record<string, any>;
    const waiter = this.waiting.get(header.id);
    if (!waiter) return;
    this.waiting.delete(header.id);
    if (!header.ok) { waiter.reject(new TenvideoError(`rive: ${header.error}`)); return; }
    waiter.resolve({ header, payload: header.bytes ? message.subarray(4 + length, 4 + length + header.bytes) : undefined });
  }

  private fail(reason: string): void {
    this.closed ??= reason;
    for (const waiter of this.waiting.values()) waiter.reject(new TenvideoError(this.closed));
    this.waiting.clear();
  }

  // One request and its answer. The engine answers them in the order they are made, one at a time
  call(header: Record<string, unknown>, payload?: Uint8Array): Promise<Reply> {
    const run = () => new Promise<Reply>((resolve, reject) => {
      if (this.closed) { reject(new TenvideoError(this.closed)); return; }
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      const text = Buffer.from(JSON.stringify({ ...header, id, bytes: payload?.byteLength ?? 0 }), 'utf8'), head = Buffer.alloc(4);
      head.writeUInt32LE(text.length, 0);
      try { this.link.send(payload ? [head, text, payload] : [head, text]); } catch (error) { this.waiting.delete(id); reject(error as Error); }
    });
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => {});
    return result;
  }

  // a number for a new file or player
  number(): number { return this.nextNumber++; }

  async close(): Promise<void> {
    this.fail('the Rive runner has been closed');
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

// Closes the runner (and its Chromium). A render does this by itself; call it after drawing Rive animations any other way.
export async function closeRive(): Promise<void> {
  const running = shared;
  shared = undefined;
  holders = 0;
  if (running) await (await running.catch(() => undefined))?.close();
}

// What draws the animations on this machine (starts the runner to find out)
export async function riveRunnerInfo(): Promise<RiveRunnerInfo> { return (await useRunner()).info; }

// Holds the runner between a render's prepare and its end
export function keeper(): { prepare(context: PrepareContext): Promise<Runner>; dispose(): Promise<void> } {
  let held = false;
  return {
    async prepare(context: PrepareContext) { if (!held) { held = true; holders++; } return useRunner(context.log); },
    async dispose() { if (held) { held = false; if (--holders <= 0 && !settings.keep) await closeRive(); } }
  };
}
