import { axes, defineSegment, group, layer, map, matte, TenvideoError, video, type SegmentScript } from '@tensorworks-net/tenvideo';
import { objectDefinition } from '@tensorworks-net/tenvideo/project';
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

// A video and an effect on the thing pointed out in it, as one layer: they are trimmed, sped up and placed together.
export function objectScript(follow: SubjectTracker = track): SegmentScript {
  return defineSegment(objectDefinition, async (values, { segment, project }) => {
    const { asset, target, effect, color, fit, trim, speed, loop, volume, x, y, rotation, opacity, scale } = values;
    const position = axes(map(x, v => v * project.width), map(y, v => v * project.height));
    const props = { fit, trim, speed, loop, volume, position, rotation, opacity, scale };
    const footage = video(asset);
    if (!target) return { layer: layer(footage, props) };
    // All that is shown, and the frame it was pointed out in, which can since have been trimmed away
    const from = loop ? 0 : Math.min(trim, target.at);
    const to = loop ? Infinity : Math.max(trim + segment.duration * speed, target.at + 0.001);
    const tracked = await follow(asset, { box: target.box, at: target.at, from, to });
    const { size, duration } = tracked;
    const layers = effect === 'cutout' ? [layer(footage, { mask: matte(silhouette(tracked)) })] :
      [footage, effect === 'spotlight' ? spotlight(tracked) : outline(tracked, { color, width: Math.max(size.width, size.height) / 240 })];
    return { layer: layer(group({ size, duration, layers }), props) };
  });
}
