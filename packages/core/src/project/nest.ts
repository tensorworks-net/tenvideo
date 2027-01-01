import type { ProjectSegment, ProjectTrack } from './model.ts';

// Every segment of these tracks and of the tracks within them, each before what it holds
export function allSegments(tracks: readonly ProjectTrack[]): ProjectSegment[] {
  return tracks.flatMap(track => track.segments.flatMap(segment => [segment, ...allSegments(segment.tracks ?? [])]));
}

// The same tracks with every segment as `change` has it. What a segment holds is changed first.
export function mapSegments(tracks: readonly ProjectTrack[], change: (segment: ProjectSegment) => ProjectSegment): readonly ProjectTrack[] {
  return tracks.map(track => ({ ...track, segments: track.segments.map(segment =>
    change(segment.tracks ? { ...segment, tracks: mapSegments(segment.tracks, change) } : segment)) }));
}

// The tracks that are seen and heard: none that is muted, and when any is solo only those
export function mixed(tracks: readonly ProjectTrack[]): readonly ProjectTrack[] {
  const solo = tracks.some(track => track.solo);
  return tracks.filter(track => !track.muted && (!solo || track.solo));
}
