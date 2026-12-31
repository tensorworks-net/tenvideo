// Tenvideo in a browser: everything a picture is described and drawn with, on the browser's own canvas, for an editor to show
// a composition as it is worked on. Files are for the page to open (host.ts), and rendering is for Node.
//
// A file here stands for the one of the same name in the folder above: whatever bundles this has to take, say,
// browser/canvas.ts wherever canvas.ts is imported. docs/projects.md says how.
export * from '../vocabulary.ts';
export { probe } from './ffmpeg.ts';
export { useHost, type BrowserHost } from './host.ts';
export { levels, openFilm, type Film, type Sound } from './film.ts';
export { beginPlayers } from './sources/video.ts';
export * from '../project/index.ts';
export { compileProject, type ProjectOptions } from '../project/compile.ts';
export { projectScripts } from '../project/scripts.ts';
