// The file format and the catalogue can travel between a browser and a render worker as JSON.
// No module paths, local file names or editor documents are read from a project. Scripts can come with one, as text: a
// host decides whether, and where, they run (`loadScript` of compileProject).
import type { EaseName } from '../ease.ts';

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type ProjectEase = EaseName | readonly [number, number, number, number];
export type SubjectBox = readonly [left: number, top: number, right: number, bottom: number];
// Something pointed out in one frame of a video: when, in seconds into its file, and a box round it, in source pixels.
// `outline` is its edge in that frame as closed lines of x, y, x, y…, for an editor to draw. A tracker needs only the box.
export type Target = { at: number; box: SubjectBox; outline?: readonly (readonly number[])[] };
export type Expression = number | 'time' | 'progress' | { segment: string; output: string }
  | { op: 'add' | 'subtract' | 'multiply' | 'min' | 'max'; left: Expression; right: Expression };
export type Automation = Expression | { keyframes: readonly { at: number; value: number; ease?: ProjectEase }[] };

export interface ProjectAsset {
  id: string;
  kind: 'video' | 'audio' | 'image';
  name?: string;
}

// A script of the project's own: the source of a module whose default export is defineSegment(…). `definition` is what it
// says of itself, kept beside it so that a project can be read, checked and searched without running anything.
export interface ProjectScript {
  id: string;
  source: string;
  definition: SegmentDefinition;
}

export interface ProjectSegment {
  id: string;
  name?: string;    // for people only
  script: string;
  start: number;
  duration: number;
  values?: Readonly<Record<string, Json>>;
}

export interface ProjectTrack {
  id: string;
  name?: string;
  muted?: boolean;
  solo?: boolean;
  volume?: number;
  segments: readonly ProjectSegment[];
}

export interface VideoProject {
  version: 1;
  width: number;
  height: number;
  fps: number;
  scale?: number;   // pixels drawn for each of width and height when it is rendered: 1.5 makes 1280×720 a 1920×1080 file. Default 1
  duration: number;
  background?: string;
  assets?: readonly ProjectAsset[];
  scripts?: readonly ProjectScript[];
  tracks: readonly ProjectTrack[];
}

export type Parameter = {
  label?: string;
  editor?: string;  // a key in the host's trusted editor catalogue
  default?: Json;
  // Shown only while other parameters have one of these values, or (true) any but null, false and ''. It counts either way.
  when?: Readonly<Record<string, true | readonly Json[]>>;
} & (
  | { type: 'number' | 'animated'; min?: number; max?: number }
  | { type: 'choice'; options: readonly string[] }
  | { type: 'asset'; kind: ProjectAsset['kind'] }
  | { type: 'string' | 'font' | 'color' | 'boolean' | 'box' | 'target' | 'ease' | 'segment' | 'json' }
);

export interface SegmentDefinition {
  id: string;
  label?: string;
  kind: 'layer' | 'transition' | 'control';
  parameters: Readonly<Record<string, Parameter>>;
  outputs?: readonly string[];   // named numeric signals, in the producer's local time
}
