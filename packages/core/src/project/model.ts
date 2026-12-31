// The file format and the catalogue can travel between a browser and a render worker as JSON.
// No module paths, executable code, local file names or editor documents are read from a project.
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

export interface ProjectSegment {
  id: string;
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
  duration: number;
  background?: string;
  assets?: readonly ProjectAsset[];
  tracks: readonly ProjectTrack[];
}

export type Parameter = {
  label?: string;
  editor?: string;  // A key in the host's trusted editor catalogue
  default?: Json;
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
