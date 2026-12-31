import { axes, map, type Animatable } from '../animate.ts';
import type { Ease } from '../ease.ts';
import { blur, saturate } from '../effects/index.ts';
import { layer, type Layer, type LayerLike } from '../layer.ts';
import { matte } from '../mask.ts';
import { audio } from '../sources/audio.ts';
import { adjustment } from '../sources/backdrop.ts';
import { image } from '../sources/image.ts';
import { solid } from '../sources/solid.ts';
import { text } from '../sources/text.ts';
import { video } from '../sources/video.ts';
import { crossfade, dip, push, wipe, type Transition } from '../transitions/index.ts';
import { builtins } from './catalog.ts';
import type { Json, Parameter, ProjectSegment, SegmentDefinition, SubjectBox, Target, VideoProject } from './model.ts';

type Resolved<P extends Parameter> =
  P extends { type: 'choice'; options: readonly (infer T)[] } ? T :
  P extends { type: 'number' } ? number :
  P extends { type: 'animated' } ? Animatable<number> :
  P extends { type: 'boolean' } ? boolean :
  P extends { type: 'ease' } ? Ease :
  P extends { type: 'box' } ? SubjectBox :
  P extends { type: 'target' } ? Target | null :
  P extends { type: 'segment' } ? Layer :
  P extends { type: 'json' } ? Json : string;

export type SegmentValues<D extends SegmentDefinition> = { [K in keyof D['parameters']]: Resolved<D['parameters'][K]> };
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

// Only host-installed scripts run. A file identifies them by id, never by URL or module path.
export function defineSegment<const D extends SegmentDefinition>(
  definition: D, build: (values: SegmentValues<D>, context: SegmentContext) => SegmentResult | Promise<SegmentResult>
): SegmentScript {
  return { definition, build: (values, context) => build(values as SegmentValues<D>, context) };
}

function placement({ x, y, rotation, opacity, scale }: Pick<SegmentValues<typeof builtins.text>, 'x' | 'y' | 'rotation' | 'opacity' | 'scale'>, project: VideoProject) {
  const position = axes(map(x, v => v * project.width), map(y, v => v * project.height));
  return { position, rotation, opacity, scale };
}

export const projectScripts: readonly SegmentScript[] = [
  defineSegment(builtins.solid, ({ color, opacity }) => ({ layer: layer(solid(color), { opacity }) })),
  defineSegment(builtins.text, (values, { project }) => {
    const background = values.background === 'transparent' ? undefined : { fill: values.background };
    return { layer: layer(text(values.text, { font: values.font, size: values.size, weight: values.weight, italic: values.italic, fill: values.color, background }), placement(values, project)) };
  }),
  defineSegment(builtins.image, (values, { project }) => ({
    layer: layer(image(values.asset), { fit: values.fit, ...placement(values, project) })
  })),
  defineSegment(builtins.video, (values, { project }) => {
    const { asset, fit, trim, speed, loop, volume } = values;
    return { layer: layer(video(asset), { fit, trim, speed, loop, volume, ...placement(values, project) }) };
  }),
  defineSegment(builtins.audio, ({ asset, fadeIn, fadeOut, trim, speed, loop, volume }) => ({
    layer: layer(audio(asset, { fadeIn, fadeOut }), { trim, speed, loop, volume })
  })),
  defineSegment(builtins.adjustment, ({ blur: radius, saturation, opacity }) => ({
    layer: adjustment([blur(radius), saturate(saturation)], { opacity })
  })),
  defineSegment(builtins.mask, ({ source, mask, invert }) => ({ layer: layer(source, { mask: matte(mask, { invert }) }) })),
  defineSegment(builtins.transition, ({ effect, direction, ease }, { segment }) => ({
    transition: { crossfade, dip, push, wipe }[effect]({ duration: segment.duration, from: direction, ease })
  })),
  defineSegment(builtins.control, ({ value }) => ({ outputs: { value } }))
];
