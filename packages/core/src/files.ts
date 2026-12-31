// Reading the files a composition names. In a browser there are none to read (browser/files.ts).
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

export const readText = (path: string): string => readFileSync(path, 'utf8');
// the name a source is shown by
export const fileName = (path: string): string => basename(path);
