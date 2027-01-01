import type { Animatable } from '../animate.ts';
import type { Ease } from '../ease.ts';
import type { Layer, LayerLike } from '../layer.ts';
import type { Transition } from '../transitions/transition.ts';
import type { Json, Parameter, ProjectSegment, SegmentDefinition, SubjectBox, Target, VideoProject } from './model.ts';

type Resolved<P extends Parameter> =
  P extends { type: 'choice'; options: readonly (infer T)[] } ? T :
  P extends { type: 'number' } ? number :
  P extends { type: 'animated' } ? Animatable<number> :
  P extends { type: 'boolean' } ? boolean :
  P extends { type: 'ease' } ? Ease :
  P extends { type: 'box' } ? SubjectBox :
  P extends { type: 'target' } ? Target | null :
  P extends { type: 'video' | 'audio'; list: true } ? readonly Layer[] :
  P extends { type: 'video' | 'audio'; default: null } ? Layer | null :
  P extends { type: 'video' | 'audio' } ? Layer :
  P extends { type: 'json' } ? Json :
  P extends { type: 'asset'; default: null } ? string | null : string;

export type SegmentValues<D extends Pick<SegmentDefinition, 'parameters'>> = { [K in keyof D['parameters']]: Resolved<D['parameters'][K]> };
export interface SegmentContext {
  project: VideoProject;
  segment: ProjectSegment;
}
export interface SegmentResult {
  layer?: LayerLike;
  transition?: Transition;
  outputs?: Record<string, Animatable<number>>;
}
export interface SegmentScript {
  definition: SegmentDefinition;
  build(values: Record<string, unknown>, context: SegmentContext): SegmentResult | Promise<SegmentResult>;
}

// A script: what it is and which values it takes, and what it makes of them. One whose source is in a project has no id in
// it, since the project says which it is (ProjectScript).
export function defineSegment<const D extends Omit<SegmentDefinition, 'id'> & { id?: string }>(
  definition: D, build: (values: SegmentValues<D>, context: SegmentContext) => SegmentResult | Promise<SegmentResult>
): SegmentScript {
  return { definition: { id: '', ...definition }, build: (values, context) => build(values as SegmentValues<D>, context) };
}
