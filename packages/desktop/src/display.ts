// A private X server per take. Only its children and our input driver get the display and cookie.
// A fresh home keeps first-run state repeatable even for applications with a single-instance lock.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { TenvideoError, type PrepareContext, type Size } from '@tensorworks-net/tenvideo';

const exec = promisify(execFile);

export interface LaunchOptions {
  command: string;
  args?: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  windowTitle?: string;            // xdotool regular expression identifying the main window
  startupTimeout?: number;         // seconds to wait for a visible top-level window
  setup?(home: string, context: PrepareContext): void | Promise<void>;
  teardown?(home: string): void | Promise<void>;
}

export interface Display {
  home: string;
  file: string;
  signal: AbortSignal;
  input(...args: string[]): Promise<void>;
}

function send(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;
  try { process.kill(-child.pid, signal); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

// Kill the whole group, including any grandchildren left behind by a launcher.
async function stop(child: ChildProcess) {
  send(child, 'SIGTERM');
  if (child.exitCode === null && child.signalCode === null && child.pid) {
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => send(child, 'SIGKILL'), 1000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
  send(child, 'SIGKILL');
}

export async function withDisplay<T>(options: LaunchOptions, size: Size, context: PrepareContext, run: (display: Display) => Promise<T>): Promise<T> {
  if (process.platform !== 'linux') throw new TenvideoError('desktop(): recording needs Linux with Xvfb, xauth and xdotool');
  context.signal.throwIfAborted();
  const dir = mkdtempSync(join(tmpdir(), 'tenvideo-desktop-'));
  const home = join(dir, 'home'), auth = join(dir, 'Xauthority');
  const display = ':' + randomInt(100, 50000);
  const env = { PATH: process.env.PATH, DISPLAY: display, XAUTHORITY: auth, HOME: home, LANG: 'C.UTF-8' };
  const failure = new AbortController();
  const signal = AbortSignal.any([context.signal, failure.signal]);
  const children: ChildProcess[] = [];
  const launch = (command: string, args: readonly string[], app: boolean) => {
    const child = spawn(command, args, {
      cwd: app ? options.cwd ?? home : dir,
      env: app ? {
        USER: process.env.USER, SHELL: process.env.SHELL, XDG_RUNTIME_DIR: dir, XDG_SESSION_TYPE: 'x11',
        GDK_BACKEND: 'x11', QT_QPA_PLATFORM: 'xcb', ...env, ...options.env, DISPLAY: display, XAUTHORITY: auth
      } : env,
      detached: true, stdio: ['ignore', 'ignore', 'pipe', app ? 'ignore' : 'pipe']
    });
    children.push(child);
    let tail = '';
    child.stderr!.on('data', data => { tail = (tail + data).slice(-1500); });
    child.on('error', error => failure.abort(new TenvideoError(`desktop(): could not start ${command} (${error.message})`)));
    child.on('exit', (code, killed) => failure.abort(new TenvideoError(`desktop(): ${command} exited early (${killed ?? code})\n${tail.trim()}`)));
    return child;
  };
  const killAll = () => { for (const child of children) send(child, 'SIGKILL'); };
  const cancel = () => failure.abort(new TenvideoError('desktop(): recording interrupted'));
  let started = false;
  process.once('exit', killAll);
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    mkdirSync(home);
    writeFileSync(auth, '', { mode: 0o600 });
    await exec('xauth', ['add', display, '.', randomBytes(16).toString('hex')], { env, signal });
    // A fixed candidate also works under WSL where only abstract sockets may be writable. Xvfb
    // reports readiness on fd 3, so a display already in use can never receive any of our input.
    const server = launch('Xvfb', [display, '-displayfd', '3', '-screen', '0', `${size.width}x${size.height}x24`,
      '-auth', auth, '-nolisten', 'tcp', '-noreset', '-nocursor', '-fbdir', dir], false);
    await new Promise<void>((resolve, reject) => {
      const ready = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
      ready.addEventListener('abort', () => reject(ready.reason), { once: true });
      server.stdio[3]!.once('data', () => resolve());
    });
    const xdo = async (...args: string[]) => (await exec('xdotool', args, { env, signal, timeout: 5000 })).stdout.trim();
    await xdo('getdisplaygeometry');
    started = true;
    await options.setup?.(home, context);
    signal.throwIfAborted();
    launch(options.command, options.args ?? [], true);
    const timeout = options.startupTimeout ?? 20;
    const deadline = performance.now() + timeout * 1000;
    let window = '';
    while (!window) {
      signal.throwIfAborted();
      try {
        window = (await xdo('search', '--onlyvisible', '--maxdepth', '1', '--name', options.windowTitle ?? '.')).split('\n').at(-1)!;
      } catch (error) {
        // search returns 1, with no diagnostic, while there is no match.
        if ((error as { code?: number }).code !== 1 || (error as { stderr?: string }).stderr) throw error;
      }
      if (window) break;
      if (performance.now() >= deadline) throw new TenvideoError(`desktop(): no visible window for ${options.command} after ${timeout}s (windowTitle: ${options.windowTitle ?? '.'})`);
      await sleep(60, undefined, { signal });
    }
    await xdo('windowmove', window, '0', '0', 'windowsize', window, String(size.width), String(size.height), 'windowfocus', window);
    await sleep(100, undefined, { signal });
    const result = await run({
      home, file: join(dir, 'Xvfb_screen0'), signal,
      async input(...args) { await xdo(...args); }
    });
    signal.throwIfAborted();
    return result;
  } catch (error) {
    signal.throwIfAborted();
    const { code, path } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' && (path === 'xdotool' || path === 'xauth')) {
      throw new TenvideoError(`desktop(): install Xvfb, xauth and xdotool to record Linux apps (${path} is missing)`);
    }
    throw error;
  } finally {
    try {
      for (const child of children.reverse()) await stop(child);
      if (started) await options.teardown?.(home);
    } finally {
      process.off('exit', killAll);
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
