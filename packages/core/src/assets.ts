// Linked assets become ordinary local files. Keep the original file names so loaders can infer the
// format, and so the files of a model can refer to one another.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { TenvideoError } from './types.ts';

export const defaultCacheDir = () => resolve(process.env.TENVIDEO_CACHE || '.tenvideo');

export interface AssetOptions {
  cacheDir?: string;      // Default: $TENVIDEO_CACHE or .tenvideo
  sha256?: string;        // expected file digest in hex
}

function address(source: string | URL): URL {
  const url = URL.parse(source);
  if (!url || !['https:', 'http:'].includes(url.protocol)) throw new TenvideoError('Give an http or https URL for the asset');
  return url;
}

function checksum(value?: string): string | undefined {
  if (value !== undefined && !/^[a-f0-9]{64}$/i.test(value)) throw new TenvideoError('An asset SHA-256 must be 64 hexadecimal digits');
  return value?.toLowerCase();
}

function directory(cacheDir: string | undefined, key: unknown): string {
  const hash = createHash('sha256').update(JSON.stringify(key)).digest('hex');
  return join(cacheDir ? resolve(cacheDir) : defaultCacheDir(), 'assets', hash);
}

// The path without doing any I/O, for synchronous readers and for seeding an offline cache.
export function assetPath(source: string | URL, { cacheDir, sha256 }: AssetOptions = {}): string {
  const url = address(source);
  const name = basename(url.pathname).replace(/[^\w.-]/g, '_') || 'file';
  return join(directory(cacheDir, [url.href, checksum(sha256)]), name);
}

// Fetch once, then work offline. A changed URL or checksum gets its own cache entry.
export async function fetchAsset(source: string | URL, options: AssetOptions = {}): Promise<string> {
  return cacheFile(address(source), assetPath(source, options), checksum(options.sha256));
}

// A set of files served side by side, such as an ONNX model export. Key the whole folder by the
// manifest so that changing one graph never overwrites part of a model another render is using.
export async function fetchAssets(base: string | URL, files: Readonly<Record<string, string>>, { cacheDir }: Pick<AssetOptions, 'cacheDir'> = {}): Promise<string> {
  const url = address(base);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  const entries = Object.keys(files).sort().map(name => {
    if (!/^[\w-][\w.-]*$/.test(name) || !files[name]) throw new TenvideoError(`Expected a plain file name and SHA-256 for each asset, got "${name}"`);
    return [name, checksum(files[name])] as const;
  });
  if (!entries.length) throw new TenvideoError('Give at least one file to fetchAssets()');
  const dir = directory(cacheDir, [url.href, entries]);
  for (const [name, sha256] of entries) await cacheFile(new URL(name, url), join(dir, name), sha256);
  return dir;
}

const pending = new Map<string, Promise<string>>();

// Also used by loadFont() for files in its existing URL cache.
export function cacheFile(url: URL, file: string, sha256?: string): Promise<string> {
  let work = pending.get(file);
  if (!work) {
    work = download(url, file, sha256).finally(() => pending.delete(file));
    pending.set(file, work);
  }
  return work;
}

async function cached(file: string, sha256?: string): Promise<boolean> {
  try {
    if (!(await stat(file)).size) return false;
    if (!sha256) return true;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex') === sha256;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function download(url: URL, file: string, sha256?: string): Promise<string> {
  if (await cached(file, sha256)) return file;
  await mkdir(dirname(file), { recursive: true });
  // Workers may reach the same file at once. Only a complete, verified file gets the final name.
  const part = `${file}.${randomUUID()}.part`;
  try {
    const reply = await fetch(url, { signal: AbortSignal.timeout(600_000), headers: { 'user-agent': 'tenvideo' } });
    if (reply.status !== 200 || !reply.body) throw new Error(`${reply.status} ${reply.statusText}`);
    const hash = sha256 && createHash('sha256');
    let size = 0;
    await pipeline(reply.body, async function* (chunks) {
      for await (const chunk of chunks) {
        size += chunk.byteLength;
        if (hash) hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(part, { flags: 'wx' }));
    const length = reply.headers.get('content-length');
    if (!size || (length && !reply.headers.has('content-encoding') && size !== Number(length))) throw new Error('incomplete download');
    if (hash && hash.digest('hex') !== sha256) throw new Error('SHA-256 mismatch');
    await rename(part, file);
    return file;
  } catch (error) {
    await rm(part, { force: true });
    const reason = (error as Error & { cause?: Error }).cause?.message ?? (error as Error).message;
    throw new TenvideoError(`Could not download ${basename(file)} from ${url.host} (${reason}). No valid cached copy at ${file}.`, { cause: error });
  }
}
