import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TenvideoError } from '../types.ts';
import type { ProjectScript } from './model.ts';
import type { SegmentScript } from './segment.ts';

export interface ScriptLoaderOptions {
  // What scripts can import besides Tenvideo itself: the name of a module, and the URL of its file
  modules?: Readonly<Record<string, string | URL>>;
}

const engine = new URL(import.meta.url.endsWith('.ts') ? '../index.ts' : '../index.js', import.meta.url);

// `loadScript` for compileProject: each script is written to a file and imported, its types stripped as it is. It is then a
// program of this process like any other, with its files and its network. Give it only to projects whose makers you trust, or
// in a process that has nothing to lose (a container without a network).
export function scriptLoader({ modules = {} }: ScriptLoaderOptions = {}): (script: ProjectScript) => Promise<SegmentScript> {
  return async ({ id, source }) => {
    const folder = await mkdtemp(join(tmpdir(), 'tenvideo-script-'));
    try {
      // (what it imports by name is found beside it: the very modules this process has)
      for (const [name, url] of Object.entries({ '@tensorworks-net/tenvideo': engine, ...modules })) {
        const place = join(folder, 'node_modules', name);
        await mkdir(place, { recursive: true });
        await writeFile(join(place, 'package.json'), JSON.stringify({ name, type: 'module', exports: './index.js' }));
        await writeFile(join(place, 'index.js'), `export * from ${JSON.stringify(String(url))};\n`);
      }
      const file = join(folder, 'script.mts');
      await writeFile(file, source);
      const script = (await import(pathToFileURL(file).href)).default as SegmentScript | undefined;
      if (typeof script?.build !== 'function' || !script.definition) throw new TenvideoError('it has no `export default defineSegment(…)`');
      return script;
    } catch (error) {
      throw new TenvideoError(`script ${id}: ${(error as Error).message}`, { cause: error });
    } finally { await rm(folder, { recursive: true, force: true }); }
  };
}
