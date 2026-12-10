// Compositions from modules. A composition is an object full of functions, so it cannot be sent to another thread
// or process; what can be sent is where it comes from: a module, the name it is exported under and, when that
// export is a function, the options it is called with. The command line, the render workers and the preview all
// load compositions this way.
//
//   const film = await loadComposition({ module: 'film.ts', export: 'teaser', options: { title: 'Launch day' } });
//   await render({ module: import.meta.url, export: 'film' }, { concurrency: 4 });
import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isSource, type Source } from './source.ts';
import { TenvideoError } from './types.ts';

export interface CompositionRef {
  module: string | URL;                    // a path, or a file: URL (`import.meta.url` from inside the module)
  export?: string;                         // the export's name. Default 'default'
  options?: Record<string, unknown>;       // what a function export is called with
}

export const isCompositionRef = (value: unknown): value is CompositionRef =>
  !!value && typeof value === 'object' && !isSource(value) &&
  (typeof (value as CompositionRef).module === 'string' || (value as CompositionRef).module instanceof URL);

// The module's file, as an absolute path
export function modulePath(module: string | URL): string {
  const path = module instanceof URL || module.startsWith('file:') ? fileURLToPath(module) : resolvePath(module);
  if (!existsSync(path)) throw new TenvideoError(`there is no file ${path}`);
  return path;
}

export async function importModule(module: string | URL): Promise<Record<string, unknown>> {
  return (await import(pathToFileURL(modulePath(module)).href)) as Record<string, unknown>;
}

// The names a module exports that may be compositions: finished sources, and functions that may make one
// (the default first, the rest by name)
export const candidateExports = (module: Record<string, unknown>): string[] =>
  Object.keys(module).filter(name => isSource(module[name]) || typeof module[name] === 'function').sort((a, b) => Number(b === 'default') - Number(a === 'default'));

// The composition a module exports: the export named (or the default), called with `options` if it is a function
export async function loadComposition(ref: CompositionRef): Promise<Source> {
  const path = modulePath(ref.module);
  const module = await importModule(path);
  return compositionFrom(module, ref.export ?? 'default', ref.options ?? {}, path);
}

// The same, from a module already imported (`path` names it in messages)
export async function compositionFrom(module: Record<string, unknown>, name: string, options: Record<string, unknown>, path: string): Promise<Source> {
  const file = basename(path);
  let exported = module[name];
  if (exported === undefined) {
    const names = candidateExports(module);
    throw new TenvideoError(`${file} has no ${name === 'default' ? 'default export' : `export named "${name}"`}${names.length ? ` (it exports: ${names.join(', ')}; pick one with --comp)` : ''}`);
  }
  // (a function is called for the composition, with the options given: a script whose values can be changed from
  // outside, by the command line or by another script that imports it)
  if (typeof exported === 'function') exported = await (exported as (options: Record<string, unknown>) => unknown)(options);
  else if (Object.keys(options).length) throw new TenvideoError(`options (--set, --props) need ${file}'s ${name} export to be a function that takes options; it is a ${isSource(exported) ? 'finished composition' : typeof exported}`);
  if (!isSource(exported)) throw new TenvideoError(`${file}'s ${name} export is not a composition${typeof module[name] === 'function' ? ' (it is a function, and what it returned is not one either)' : ''}`);
  exported.name ??= name === 'default' ? basename(path, extname(path)) : name;
  return exported;
}

// `over` laid onto `base`: objects inside both are merged, anything else in `over` wins
export function mergeOptions(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const under = out[key];
    out[key] = isPlain(value) && isPlain(under) ? mergeOptions(under, value) : value;
  }
  return out;
}
const isPlain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

// Options from a JSON file, for --props
export function readOptions(file: string): Record<string, unknown> {
  const path = resolvePath(file);
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch (error) {
    throw new TenvideoError((error as NodeJS.ErrnoException).code === 'ENOENT' ? `there is no file ${path}` : `${file} is not JSON: ${(error as Error).message}`);
  }
  if (!isPlain(value)) throw new TenvideoError(`${file} must hold a JSON object ({ "title": "…" }), not ${Array.isArray(value) ? 'a list' : typeof value}`);
  return value;
}

// One `name=value` (--set) into `options`. The value is read as JSON where it is JSON (a number, true, a list, an
// object) and is otherwise the text as written; a dotted name sets a value inside an object.
export function setOption(options: Record<string, unknown>, item: string): Record<string, unknown> {
  const cut = item.indexOf('=');
  if (cut < 1) throw new TenvideoError(`--set takes name=value, not "${item}"`);
  const names = item.slice(0, cut).split('.'), text = item.slice(cut + 1);
  let value: unknown = text;
  try { value = JSON.parse(text); } catch { /* not JSON: the text itself */ }
  let into = options;
  for (const name of names.slice(0, -1)) {
    if (!isPlain(into[name])) into[name] = {};
    into = into[name] as Record<string, unknown>;
  }
  into[names.at(-1)!] = value;
  return options;
}

export interface OptionField {
  name: string;
  value?: string;      // its default as --set would write it, when that can be read from the code
  code?: string;       // the default as written in the code, when it cannot
}

// The options a function export takes, read from its code: the names in a first parameter written as
// `{ title = 'Hello', seconds = 3 }`, with their defaults. A best effort, for the preview's fields: a function
// that takes its options any other way has none to show (and can still be given any with name=value).
export function optionFields(fn: Function): OptionField[] {
  const code = Function.prototype.toString.call(fn);
  const open = code.indexOf('(');
  if (open < 0) return [];
  const start = skipSpace(code, open + 1);
  if (code[start] !== '{') return [];
  const end = closing(code, start);
  if (end < 0) return [];
  return splitTop(code.slice(start + 1, end)).flatMap(part => {
    const item = part.trim();
    if (!item || item.startsWith('...')) return [];
    const eq = topIndex(item, '='), head = (eq < 0 ? item : item.slice(0, eq)).trim(), colon = topIndex(head, ':');
    const name = (colon < 0 ? head : head.slice(0, colon)).trim().replace(/^['"]|['"]$/g, '');
    if (!/^[\w$]+$/.test(name)) return [];
    if (eq < 0) return [{ name }];
    const code = item.slice(eq + 1).trim();
    const value = literal(code);
    return [value === undefined ? { name, code } : { name, value }];
  });
}

const skipSpace = (text: string, at: number) => { while (at < text.length && /\s/.test(text[at])) at++; return at; };
// the index of the bracket that closes the one at `start`, past strings and template literals
function closing(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') { i = endOfString(text, i); continue; }
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') { if (--depth === 0) return i; }
  }
  return -1;
}
function endOfString(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) { if (text[i] === '\\') i++; else if (text[i] === quote) return i; }
  return text.length;
}
// the first `char` at depth 0 (not inside brackets or strings), or -1
function topIndex(text: string, char: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') { i = endOfString(text, i); continue; }
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') depth--;
    // (`=>` and `==` are not an assignment)
    else if (depth === 0 && c === char && !(char === '=' && (text[i + 1] === '>' || text[i + 1] === '='))) return i;
  }
  return -1;
}
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  for (let at = topIndex(rest, ','); at >= 0; at = topIndex(rest, ',')) { parts.push(rest.slice(0, at)); rest = rest.slice(at + 1); }
  parts.push(rest);
  return parts;
}
// a default written as a plain value (a number, a string, a list or object of them), as --set would take it
function literal(code: string): string | undefined {
  try {
    // (the code's own quotes become JSON's: 'a' and `a` are "a")
    const json = code.replace(/'((?:[^'\\]|\\.)*)'|`((?:[^`\\$]|\\.)*)`/g, (_, a: string | undefined, b: string | undefined) => JSON.stringify((a ?? b ?? '').replace(/\\(.)/g, '$1')))
      .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":').replace(/,(\s*[}\]])/g, '$1');
    const value: unknown = JSON.parse(json);
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch { return undefined; }
}
