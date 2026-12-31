import { defineSegment, layer, TenvideoError, type SegmentScript } from '@tensorworks-net/tenvideo';
import { subjectDefinition } from './definition.ts';
import { aura, outline, silhouette, spotlight } from './draw.ts';
import { track, type Box, type Tracked } from './track.ts';

// All runtime settings, especially cache/model paths, come from the host. Keep styling out
// of the tracking request so restyling uses the same cached masks.
export type SubjectTracker = (file: string, request: { box: Box; at: number; from: number; to: number }) => Promise<Tracked>;
export function subjectScript(follow: SubjectTracker = track): SegmentScript {
  return defineSegment(subjectDefinition, async (values, { segment, project }) => {
    const { asset, subject, at, trim, fit, effect, color, width, glow, opacity } = values;
    if (at >= segment.duration) throw new TenvideoError(segment.id + ': subject frame outside segment');
    const tracked = await follow(asset, { box: subject, at: trim + at, from: trim, to: trim + segment.duration });
    // A drawing source sees clip time, whereas parameter automation starts at the segment.
    const lineWidth = typeof width === 'number' ? width : (time: number) =>
      width(time - trim, { duration: segment.duration, fps: project.fps });
    const source = effect === 'mask' ? silhouette(tracked) : effect === 'aura' ? aura(tracked) :
      effect === 'spotlight' ? spotlight(tracked) : outline(tracked, { color, width: lineWidth, glow });
    return { layer: layer(source, { trim, fit, opacity }) };
  });
}
