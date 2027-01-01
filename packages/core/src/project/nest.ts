import type { Json, Parameter, ProjectSegment, ProjectTrack, SegmentDefinition, VideoProject } from './model.ts';

// A parameter of the type `video` or `audio` takes segments: one, or with `list` any number, on tracks. So a segment whose script
// has one holds others, and those can hold others in turn. These find their way in that.
export type Holding = Extract<Parameter, { type: 'video' | 'audio' }>;
export const holds = (field: Parameter): field is Holding => field.type === 'video' || field.type === 'audio';

export interface Held {
  name: string;        // of the parameter
  field: Holding;
  tracks: readonly ProjectTrack[];   // for a parameter that takes one, a track of its own with that on it, or nothing
}
export function heldBy(definition: SegmentDefinition, segment: ProjectSegment): Held[] {
  return Object.entries(definition.parameters).flatMap(([name, field]) => {
    if (!holds(field)) return [];
    const value = segment.values?.[name] as unknown;
    return [{ name, field, tracks: field.list ? (value ?? []) as readonly ProjectTrack[] : [{ id: segment.id + '/' + name, segments: value ? [value as ProjectSegment] : [] }] }];
  });
}
// The segment with something else in those parameters
export function withHeld(definition: SegmentDefinition, segment: ProjectSegment, change: (held: Held) => readonly ProjectTrack[]): ProjectSegment {
  const held = heldBy(definition, segment);
  if (!held.length) return segment;
  return { ...segment, values: { ...segment.values, ...Object.fromEntries(held.map(item => {
    const tracks = change(item);
    return [item.name, (item.field.list ? tracks : tracks.flatMap(track => track.segments)[0] ?? null) as unknown as Json];
  })) } };
}

// What each script of a project says of itself, by its id: those given, and the project's own
export function definitionsOf(project: Pick<VideoProject, 'scripts'>, definitions: readonly SegmentDefinition[]): ReadonlyMap<string, SegmentDefinition> {
  return new Map([...definitions.map(item => [item.id, item] as const), ...(project.scripts ?? []).map(({ id, definition }) => [id, definition] as const)]);
}
// Every segment of a project, each before what it holds
export function allSegments(project: VideoProject, definitions: readonly SegmentDefinition[]): ProjectSegment[] {
  const known = definitionsOf(project, definitions);
  const from = (tracks: readonly ProjectTrack[]): ProjectSegment[] => tracks.flatMap(track => track.segments.flatMap(segment =>
    [segment, ...heldBy(known.get(segment.script)!, segment).flatMap(held => from(held.tracks))]));
  return from(project.tracks);
}
// Its tracks with every segment as `change` has it. What a segment holds is changed first.
export function mapSegments(project: VideoProject, definitions: readonly SegmentDefinition[], change: (segment: ProjectSegment) => ProjectSegment): readonly ProjectTrack[] {
  const known = definitionsOf(project, definitions);
  const map = (tracks: readonly ProjectTrack[]): readonly ProjectTrack[] => tracks.map(track => ({ ...track,
    segments: track.segments.map(segment => change(withHeld(known.get(segment.script)!, segment, held => map(held.tracks)))) }));
  return map(project.tracks);
}

// The tracks that are seen and heard: none that is muted, and when any is solo only those
export function mixed(tracks: readonly ProjectTrack[]): readonly ProjectTrack[] {
  const solo = tracks.some(track => track.solo);
  return tracks.filter(track => !track.muted && (!solo || track.solo));
}
