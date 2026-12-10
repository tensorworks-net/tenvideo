// The Node side of the engine: starts a headless Chromium (through Playwright) with the engine in a worker,
// and talks to it. One runner serves every shader in the process; it starts when the first one needs it and
// closes when the last render that used it is over.
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readSync, rmSync, statfsSync, statSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TenvideoError, type Logger, type PrepareContext, type Source } from '@tensorworks-net/tenvideo';
import { engine, type EngineConfig, type Filter, type PassRequest, type UniformInfo, type Wrap } from './engine.ts';
import { openLink, type Link } from './socket.ts';

export interface ShaderSettings {
  // more command-line switches for Chromium (to try a real GPU: ['--use-angle=gl'] or ['--use-angle=vulkan'])
  args?: string[];
  // Playwright's browser channel. Default: the full Chromium build, then its headless shell
  channel?: string;
  executablePath?: string;
  // 'socket' sends pixels through the socket even where the shared file works (much slower; for testing)
  link?: 'auto' | 'socket';
  // seconds to wait for Chromium to start. Default 30
  timeout?: number;
  // Leave the runner (and its Chromium) running when a render ends, for the next one: a script that renders many
  // films starts it once. Call closeShaders() when done, or the process will not end. Default false
  keep?: boolean;
}
const settings: ShaderSettings = {};
// Changes how the next runner is started (one already running is not restarted: closeShaders() first)
export function configureShaders(next: ShaderSettings): void { Object.assign(settings, next); }

export interface RunnerInfo {
  renderer: string;          // what draws: a GPU's name, or SwiftShader for software
  browser: string;           // Chromium's version
  maxTexture: number;        // the largest side of a picture or texture, in pixels
  floats: boolean;           // whether buffers can hold floats (they hold 8 bits a channel otherwise)
  link: 'file' | 'socket';   // how pixels travel
}

export interface Program { id: number; uniforms: UniformInfo[] }

// A program that did not compile or link: `log` is the compiler's own words
export class ShaderCompileError extends Error {
  readonly stage: string;
  readonly log: string;
  constructor(stage: string, log: string) { super(`${stage}: ${log}`); this.stage = stage; this.log = log; }
}

interface Reply { header: Record<string, any>; payload?: Buffer }

export class Runner {
  info!: RunnerInfo;
  private link!: Link;
  private context: { close(): Promise<void> } | undefined;
  private profile = '';
  private fd: number | undefined;
  private room = 0;
  private waiting = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void }>();
  private nextId = 1;
  private nextProgram = 1;
  private nextInstance = 1;
  private tail: Promise<unknown> = Promise.resolve();
  private programs = new Map<string, Promise<Program>>();
  private closed: string | undefined;
  private tidy: (() => void) | undefined;

  static async start(log?: Logger): Promise<Runner> {
    const runner = new Runner();
    try { await runner.open(log); } catch (error) { await runner.close(); throw error; }
    return runner;
  }

  private async open(log?: Logger): Promise<void> {
    let playwright: typeof import('playwright');
    try { playwright = await import('playwright'); }
    catch { throw new TenvideoError('@tensorworks-net/tenvideo-shader runs shaders in Chromium, through Playwright, which is not installed. Run: npm install playwright && npx playwright install chromium'); }

    const config: EngineConfig = { socket: '', marker: `tenvideo-shader-${randomBytes(16).toString('hex')}` };
    const pages = {
      '/': { type: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>Tenvideo shaders</title><script>new Worker("engine.js").onerror = event => console.error("engine: " + event.message);</script>' },
      '/engine.js': { type: 'text/javascript', body: '' }
    };
    this.link = await openLink(pages);
    config.socket = this.link.url;
    pages['/engine.js'].body = `(${engine.toString()})(${JSON.stringify(config)});`;

    const hello = new Promise<Reply>((resolve, reject) => this.waiting.set(0, { resolve, reject }));
    hello.catch(() => {});
    this.link.onMessage = message => this.receive(message);
    this.link.onClose = reason => this.fail(`the shader runner stopped: ${reason}`);

    // (the profile holds the shared file: in memory when the machine offers enough of it there)
    let base = tmpdir();
    try { if (existsSync('/dev/shm')) { const space = statfsSync('/dev/shm'); if (space.bavail * space.bsize > 512 * 1024 * 1024) base = '/dev/shm'; } } catch { /* the temporary folder, then */ }
    this.profile = mkdtempSync(join(base, 'tenvideo-shader-'));
    const profile = this.profile;
    // (one listener for each runner, taken off when it closes: a process that renders many films keeps none)
    this.tidy = () => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* it was worth a try */ } };
    process.once('exit', this.tidy);

    const args = [
      // (software WebGL where there is no GPU, which newer Chromium no longer falls back to by itself)
      '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--mute-audio', ...(settings.args ?? [])
    ];
    const launch = (channel: string | undefined) => playwright.chromium.launchPersistentContext(this.profile, {
      headless: true, args, viewport: { width: 320, height: 200 },
      ...(channel ? { channel } : {}), ...(settings.executablePath ? { executablePath: settings.executablePath } : {})
    });
    let context: Awaited<ReturnType<typeof launch>>;
    try {
      // (the full build first: it is the one @tensorworks-net/tenvideo-browser uses. Then Playwright's headless shell)
      context = settings.channel || settings.executablePath ? await launch(settings.channel) : await launch('chromium').catch(() => launch(undefined));
    } catch (error) {
      if (/Executable doesn't exist|install/.test((error as Error).message)) throw new TenvideoError('Chromium is not installed for this version of Playwright. Run: npx playwright install chromium');
      throw error;
    }
    this.context = context;
    const page = context.pages()[0] ?? await context.newPage();
    const said: string[] = [];
    page.on('console', message => { if (message.type() === 'error') said.push(message.text()); });
    page.on('pageerror', error => said.push(error.message));
    await page.goto(this.link.page);

    const seconds = settings.timeout ?? 30;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TenvideoError(`the shader engine did not start in ${seconds} s${said.length ? `: ${said.join('; ')}` : ''}`)), seconds * 1000); });
    const { header } = await Promise.race([hello, late]).finally(() => clearTimeout(timer));
    if (!header.ok) throw new TenvideoError(`the shader engine could not start: ${header.error}`);

    if (header.file && (settings.link ?? process.env.TENVIDEO_SHADER_LINK) !== 'socket') {
      const found = await findFile(this.profile, config.marker);
      if (found) { this.fd = openSync(found, 'r+'); this.room = statSync(found).size; }
    }
    this.info = { renderer: header.renderer, browser: context.browser()?.version() ?? '', maxTexture: header.maxTexture, floats: header.floats, link: this.fd === undefined ? 'socket' : 'file' };
    log?.info(`shaders: ${this.info.renderer || 'WebGL2'} in Chromium ${this.info.browser}${this.fd === undefined ? ' (pixels through the socket: slower)' : ''}`);
  }

  private receive(message: Buffer): void {
    const length = message.readUInt32LE(0);
    const header = JSON.parse(message.toString('utf8', 4, 4 + length)) as Record<string, any>;
    const waiter = this.waiting.get(header.id);
    if (!waiter) return;
    this.waiting.delete(header.id);
    if (!header.ok) { waiter.reject(header.stage ? new ShaderCompileError(header.stage, header.log ?? '') : new TenvideoError(`shader engine: ${header.error}`)); return; }
    let payload: Buffer | undefined;
    if (header.bytes) {
      if (header.via === 'file' && this.fd !== undefined) {
        payload = Buffer.allocUnsafeSlow(header.bytes);
        readSync(this.fd, payload, 0, header.bytes, 0);
        this.room = Math.max(this.room, header.bytes);
      } else payload = message.subarray(4 + length, 4 + length + header.bytes);
    }
    waiter.resolve({ header, payload });
  }

  private fail(reason: string): void {
    this.closed ??= reason;
    for (const waiter of this.waiting.values()) waiter.reject(new TenvideoError(this.closed));
    this.waiting.clear();
  }

  private exchange(header: Record<string, unknown>, inline?: Uint8Array): Promise<Reply> {
    return new Promise<Reply>((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      const text = Buffer.from(JSON.stringify({ ...header, id }), 'utf8'), head = Buffer.alloc(4);
      head.writeUInt32LE(text.length, 0);
      try { this.link.send(inline ? [head, text, inline] : [head, text]); } catch (error) { this.waiting.delete(id); reject(error as Error); }
    });
  }

  // One request and its answer. Requests are answered in the order they are made, one at a time (the shared
  // file holds one picture).
  private call(header: Record<string, unknown>, payload?: Uint8Array): Promise<Reply> {
    const run = async (): Promise<Reply> => {
      if (this.closed) throw new TenvideoError(this.closed);
      if (!payload) return this.exchange({ ...header, reply: this.fd === undefined ? 'inline' : 'file' });
      if (this.fd === undefined) return this.exchange({ ...header, bytes: payload.byteLength, via: 'inline', reply: 'inline' }, payload);
      if (payload.byteLength > this.room) { await this.exchange({ op: 'room', room: payload.byteLength }); this.room = payload.byteLength; }
      writeSync(this.fd, payload, 0, payload.byteLength, 0);
      return this.exchange({ ...header, bytes: payload.byteLength, via: 'file', reply: 'file' });
    };
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => {});
    return result;
  }

  // a prefix for the keys of one shader's textures and buffers
  instance(): string { return `i${this.nextInstance++}/`; }

  // Compiles and links a program (once, however many shaders share its code). Rejects with a ShaderCompileError.
  compile(vertex: string, fragment: string): Promise<Program> {
    const key = `${vertex}\u0000${fragment}`;
    let made = this.programs.get(key);
    if (!made) {
      const id = this.nextProgram++;
      made = this.call({ op: 'compile', program: id, vertex, fragment }).then(({ header }) => ({ id, uniforms: header.uniforms as UniformInfo[] }));
      this.programs.set(key, made);
      made.catch(() => {});
    }
    return made;
  }

  // RGBA bytes, not premultiplied, the top row first. `premultiply` has the texture hold colour times alpha.
  async texture(key: string, pixels: Uint8Array | Uint8ClampedArray, width: number, height: number, { filter, wrap, premultiply }: { filter?: Filter; wrap?: Wrap; premultiply?: boolean } = {}): Promise<void> {
    await this.call({ op: 'texture', key, width, height, filter, wrap, premultiply }, pixels as Uint8Array);
  }

  // Draws the passes in order and gives back the picture (the pass without a target), as texture() takes them
  async render(width: number, height: number, passes: PassRequest[], read = true): Promise<Buffer | undefined> {
    const { payload } = await this.call({ op: 'render', width, height, passes, read });
    return payload;
  }

  // frees an instance's textures and buffers, or only starts its buffers over
  async forget(prefix: string, buffersOnly = false): Promise<void> {
    if (!this.closed) await this.call({ op: 'forget', prefix, buffers: buffersOnly });
  }

  async close(): Promise<void> {
    this.fail('the shader runner has been closed');
    try { await this.context?.close(); } catch { /* it has gone already */ }
    if (this.fd !== undefined) { try { closeSync(this.fd); } catch { /* closed */ } this.fd = undefined; }
    await this.link?.close();
    if (this.profile) try { rmSync(this.profile, { recursive: true, force: true }); } catch { /* left for the system to clear */ }
    if (this.tidy) { process.removeListener('exit', this.tidy); this.tidy = undefined; }
  }
}

// The engine's file among Chromium's own, known by how it begins
async function findFile(profile: string, marker: string): Promise<string | undefined> {
  const want = Buffer.from(marker), head = Buffer.alloc(want.length);
  const search = (folder: string): string | undefined => {
    let names: string[];
    try { names = readdirSync(folder); } catch { return undefined; }
    for (const name of names) {
      const path = join(folder, name);
      try {
        const stats = statSync(path);
        if (stats.isDirectory()) { const inside = search(path); if (inside) return inside; }
        else if (stats.size === want.length) {
          const fd = openSync(path, 'r');
          try { if (readSync(fd, head, 0, want.length, 0) === want.length && head.equals(want)) return path; } finally { closeSync(fd); }
        }
      } catch { /* a file Chromium removed meanwhile */ }
    }
    return undefined;
  };
  for (let tries = 0; tries < 20; tries++) {
    const found = search(profile);
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return undefined;
}

// ---- the one runner ----
let shared: Promise<Runner> | undefined;
let holders = 0;

// The runner, started if it is not running
export function useRunner(log?: Logger): Promise<Runner> {
  if (!shared) {
    const starting: Promise<Runner> = Runner.start(log).catch(error => { if (shared === starting) shared = undefined; throw error; });
    shared = starting;
  }
  return shared;
}

// Closes the runner (and its Chromium). A render does this by itself; call it after drawing shaders any other way.
export async function closeShaders(): Promise<void> {
  const running = shared;
  shared = undefined;
  holders = 0;
  if (running) await (await running.catch(() => undefined))?.close();
}

// What draws the shaders on this machine (starts the runner to find out)
export async function shaderInfo(): Promise<RunnerInfo> { return (await useRunner()).info; }

// A source that draws nothing and keeps the runner alive between a render's prepare and its end: what an effect
// or a transition, which have no prepare of their own, hand to the core among their sources.
export function keeper(): Source {
  let held = false;
  return {
    kind: 'shader-runner',
    async prepare(context: PrepareContext) { if (!held) { held = true; holders++; } await useRunner(context.log); },
    draw() {},
    async dispose() { if (held) { held = false; if (--holders <= 0 && !settings.keep) await closeShaders(); } }
  };
}
