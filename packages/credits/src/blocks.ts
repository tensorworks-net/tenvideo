// What credits are made of: a list of blocks, top to bottom. The same list is shown as a crawl, as pages, as a
// ticker; how it looks is the style's business, not the list's.
//
//   const credits = [
//     title('The Quiet Meridian'),
//     credit('Directed by', 'Mara Ellison'),
//     heading('Cast'),
//     roles([['Ines Calder', 'Odile Marchetti'], ['Captain Roe', 'Tobias Arkwright']]),
//     heading('Second Unit'),
//     names(['Ayo Brandt', 'Lucia Ferrant', 'Kenji Mori'], { columns: 3 }),
//     song('Low Tide', 'Written by Hollis Vane', 'Performed by The Lanterns'),
//     legal('© 2026 Northlight Pictures. All rights reserved.')
//   ];
//
// parseCredits() makes the same list from plain text, which is how long credits are best kept.
import { isSource, TenvideoError, type Source } from '@tensorworks-net/tenvideo';
import type { PairLayout } from './style.ts';

export type BillingEntry = string | readonly [label: string, name: string];

export type Block =
  | { readonly type: 'title'; readonly text: string; readonly sub?: string }
  | { readonly type: 'heading'; readonly text: string }
  | { readonly type: 'roles'; readonly rows: readonly (readonly [role: string, names: readonly string[]])[]; readonly layout?: PairLayout }
  | { readonly type: 'names'; readonly names: readonly string[]; readonly columns?: number }
  | { readonly type: 'credit'; readonly role: string; readonly names: readonly string[] }
  | { readonly type: 'song'; readonly title: string; readonly lines: readonly string[] }
  | { readonly type: 'text'; readonly text: string; readonly look: 'note' | 'legal'; readonly width?: number; readonly align?: 'left' | 'center' }
  | { readonly type: 'logos'; readonly items: readonly Source[]; readonly height?: number; readonly gap?: number }
  | { readonly type: 'billing'; readonly entries: readonly BillingEntry[]; readonly options: BillingOptions }
  | { readonly type: 'space'; readonly lines: number }
  | { readonly type: 'break' };

export interface BillingOptions {
  font?: string;               // Default: the style's. A condensed face is the look (and `condense` makes any face one)
  weight?: number | string;
  scale?: number;              // the names' size, as a multiple of the style's. Default 1.7
  condense?: number;           // how much narrower than drawn the letters are set: 0.6 is six tenths as wide. Default 0.62
  label?: number;              // the small words' size, as a part of the names'. Default 0.42
  width?: number;              // of the block, as a part of the style's column. Default 1
  justify?: boolean;           // every line but the last set to the block's full width. Default true
  color?: string;
}

const list = (names: string | readonly string[]) => (typeof names === 'string' ? [names] : [...names]);

// The film's title (on as many lines as it has line breaks), with a smaller line under it if there is one
export const title = (text: string, sub?: string): Block => ({ type: 'title', text, sub });
// A department's heading: "Camera", "Visual Effects"
export const heading = (text: string): Block => ({ type: 'heading', text });
// Roles and who had them, a row each: [role, name] or [role, [names]]; or an object, { 'Gaffer': 'Ayo Brandt' }.
// A cast list is the same thing with characters for roles.
export function roles(rows: readonly (readonly [string, string | readonly string[]])[] | Readonly<Record<string, string | readonly string[]>>, options: { layout?: PairLayout } = {}): Block {
  const pairs = Array.isArray(rows) ? rows as readonly (readonly [string, string | readonly string[]])[] : Object.entries(rows);
  for (const row of pairs) if (!Array.isArray(row) || typeof row[0] !== 'string' || row[1] === undefined) throw new TenvideoError(`roles(): each row is [role, name] or [role, [names]] (one was ${JSON.stringify(row)})`);
  return { type: 'roles', rows: pairs.map(([role, names]) => [role, list(names)] as const), layout: options.layout };
}
// Names with no roles, in columns (as many as suit how many names there are, unless told)
export const names = (people: readonly string[], options: { columns?: number } = {}): Block => ({ type: 'names', names: [...people], columns: options.columns });
// A credit that stands by itself, the name larger: "Directed by" over the director's name. In pages it has a page
// to itself.
export const credit = (role: string, ...people: (string | readonly string[])[]): Block => ({ type: 'credit', role, names: people.flatMap(list) });
// A song: its title, then a line for each of who wrote it, who performs it, by whose courtesy
export const song = (name: string, ...lines: string[]): Block => ({ type: 'song', title: name, lines });
// A paragraph: thanks, where it was filmed. `width` is a part of the style's column
export const note = (text: string, options: { width?: number; align?: 'left' | 'center' } = {}): Block => ({ type: 'text', text, look: 'note', ...options });
// The small print
export const legal = (text: string, options: { width?: number; align?: 'left' | 'center' } = {}): Block => ({ type: 'text', text, look: 'legal', ...options });
// Logos or any other sources (images, shapes, compositions) in a row, each `height` lines of the style's size tall
export function logos(items: Source | readonly Source[], options: { height?: number; gap?: number } = {}): Block {
  const all = isSource(items) ? [items] : [...items as readonly Source[]];
  if (!all.length || !all.every(isSource)) throw new TenvideoError('logos(): give a source or a list of sources (image(), shape(), a composition…)');
  return { type: 'logos', items: all, ...options };
}
// A billing block, as at the foot of a film's poster: tall narrow capitals, the small words ("directed by") set
// small beside the names. Entries are [small words, name], or a string set large by itself.
export const billing = (entries: readonly BillingEntry[], options: BillingOptions = {}): Block => ({ type: 'billing', entries: [...entries], options });
// Empty lines
export const space = (lines = 1): Block => ({ type: 'space', lines });
// In pages, a new page begins here; in a crawl, a longer gap
export const pageBreak = (): Block => ({ type: 'break' });

// Credits from plain text, a line each:
//
//   = The Quiet Meridian            the title (== a line under it)
//   ! Directed by :: Mara Ellison   a credit by itself
//   # Cast                          a heading
//   Ines Calder :: Odile Marchetti  a role and who had it (more names: "a :: b :: c", or lines beginning "::")
//   - Ayo Brandt                    a name with no role; lines of these together are set in columns
//   ~ Low Tide :: Written by …      a song, and its lines
//   > With thanks to …              a paragraph (lines together are one)
//   >> © 2026 …                     small print, the same way
//   ---                             a new page
//   // …                            a remark, left out
//
// and an empty line ends whatever block was being gathered.
export function parseCredits(text: string): Block[] {
  const blocks: Block[] = [];
  let rows: [string, string[]][] | undefined, people: string[] | undefined, paragraph: { look: 'note' | 'legal'; lines: string[] } | undefined;
  const flush = () => {
    if (rows) blocks.push({ type: 'roles', rows });
    if (people) blocks.push({ type: 'names', names: people });
    if (paragraph) blocks.push({ type: 'text', look: paragraph.look, text: paragraph.lines.join(' ') });
    rows = people = paragraph = undefined;
  };
  const parts = (value: string) => value.split('::').map(part => part.trim());
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim(), fail = (why: string) => new TenvideoError(`parseCredits(): line ${index + 1} ${why}: "${line}"`);
    if (!line) return flush();
    if (line.startsWith('//')) return;
    if (/^-{3,}$/.test(line)) { flush(); blocks.push(pageBreak()); return; }
    if (line.startsWith('>')) {
      const look = line.startsWith('>>') ? 'legal' : 'note', words = line.replace(/^>+\s*/, '');
      if (paragraph?.look !== look) { flush(); paragraph = { look, lines: [] }; }
      paragraph!.lines.push(words);
      return;
    }
    if (line.startsWith('- ')) { if (!people) { flush(); people = []; } people!.push(line.slice(2).trim()); return; }
    if (line.startsWith('::')) {
      if (!rows?.length) throw fail('gives another name, but there is no role above it');
      rows.at(-1)![1].push(...parts(line.slice(2)).filter(Boolean));
      return;
    }
    if (line.startsWith('==')) {
      const last = blocks.at(-1);
      if (rows || people || paragraph || last?.type !== 'title') throw fail('is a line for under a title, but there is no title above it');
      blocks[blocks.length - 1] = { ...last, sub: line.slice(2).trim() };
      return;
    }
    if (line.startsWith('=')) { flush(); blocks.push(title(line.slice(1).trim())); return; }
    if (line.startsWith('#')) { flush(); blocks.push(heading(line.replace(/^#+\s*/, ''))); return; }
    if (line.startsWith('!')) {
      const [role, ...who] = parts(line.slice(1));
      if (!who.length) throw fail('is a credit with no name (write "! Directed by :: A Name")');
      flush(); blocks.push(credit(role, who));
      return;
    }
    if (line.startsWith('~')) { const [name, ...lines] = parts(line.slice(1)); flush(); blocks.push(song(name, ...lines)); return; }
    const [role, ...who] = parts(line);
    if (!who.length) throw fail('is neither a role with a name ("Gaffer :: A Name") nor anything else credits are written with');
    if (!rows) { flush(); rows = []; }
    rows!.push([role, who.filter(Boolean)]);
  });
  flush();
  return blocks;
}
