// files.ts in a browser
import { TenvideoError } from '../types.ts';

export const readText = (path: string): string => { throw new TenvideoError(`${path} cannot be read here: a file is there only when the video is rendered`); };
export const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
