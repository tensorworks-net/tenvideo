import { resolve, type Animatable } from '../animate.ts';
import { composition, group, type Composition } from '../group.ts';
import { layer, type Layer } from '../layer.ts';
import { sequence, type SequenceItem } from '../sequence.ts';
import { isTransition } from '../transitions/transition.ts';
import type { Json, ProjectAsset, ProjectSegment, VideoProject } from './model.ts';
import { projectScripts, type SegmentResult, type SegmentScript } from './scripts.ts';
import { planProject } from './validate.ts';
import { automation, check, finite, identifier, projectEase } from './values.ts';

export interface ProjectOptions {
  scripts?: readonly SegmentScript[];   // in addition to the built-ins
  resolveAsset?: (asset: ProjectAsset) => string | Promise<string>;
  // What to draw a named family with, as `font` of text() has it. The segment's other values are given too, since the files
  // needed can depend on its text, weight and italic. By default a family that is installed or registered under that name.
  resolveFont?: (family: string, values: Readonly<Record<string, Json>>) => string | Promise<string>;
}

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/;
const installed = (family: string) => GENERIC.test(family) ? family : `"${family}", sans-serif`;

// Assemble consecutive joins into one sequence. All other layers retain their absolute times,
// including gaps and intentional overlaps on the same track.
function arrange(segments: readonly ProjectSegment[], results: Map<string, SegmentResult>): Layer[] {
  const layers: Layer[] = [];
  for (let i = 0; i < segments.length; i++) {
    const { id, start, duration } = segments[i], item = results.get(id)!;
    if (!item.layer) continue;
    if (!results.get(segments[i + 1]?.id)?.transition) {
      layers.push(layer(item.layer, { name: id, start, duration }));
      continue;
    }
    const clips: SequenceItem[] = [layer(item.layer, { name: id, start: 0, duration })];
    while (i + 1 < segments.length) {
      const join = results.get(segments[i + 1].id)!.transition;
      if (!join) break;
      const next = segments[i + 2];
      clips.push(join, layer(results.get(next.id)!.layer!, { name: next.id, start: 0, duration: next.duration }));
      i += 2;
    }
    layers.push(layer(sequence(clips), { start }));
  }
  return layers;
}

export async function compileProject(input: VideoProject, options: ProjectOptions = {}): Promise<Composition> {
  const scripts = [...projectScripts, ...(options.scripts ?? [])];
  const { project, assets, nodes, sorted } = planProject(input, scripts.map(s => s.definition));
  const registry = new Map(scripts.map(s => [s.definition.id, s]));
  const solo = project.tracks.some(track => track.solo);
  const tracks = project.tracks.filter(track => !track.muted && (!solo || track.solo));
  // Muting removes a track from the mix. Its outputs may still feed tracks in the mix.
  const needed = new Set(tracks.flatMap(track => track.segments.map(s => s.id)));
  for (const id of [...sorted].reverse()) if (needed.has(id))
    for (const dependency of nodes.get(id)!.dependencies) needed.add(dependency);

  const results = new Map<string, SegmentResult>(), files = new Map<string, string>();
  for (const id of sorted) {
    if (!needed.has(id)) continue;
    const { segment, definition, values } = nodes.get(id)!;
    const resolved: Record<string, unknown> = Object.create(null);
    for (const [name, field] of Object.entries(definition.parameters)) {
      const value = values[name];
      switch (field.type) {
        case 'asset': {
          const key = value as string;
          if (!files.has(key)) {
            const path = await options.resolveAsset?.(assets.get(key)!);
            check(identifier(path), id + ': no file resolved for asset ' + key);
            files.set(key, path);
          }
          resolved[name] = files.get(key);
          break;
        }
        case 'segment': {
          const key = value as string;
          resolved[name] = layer(results.get(key)!.layer!, { start: 0, duration: nodes.get(key)!.segment.duration });
          break;
        }
        case 'ease': resolved[name] = projectEase(value); break;
        case 'font': resolved[name] = await (options.resolveFont ?? installed)(value as string, values); break;
        case 'animated':
          resolved[name] = automation(value, field, segment.duration, (key, output) => {
            const producer = nodes.get(key)!.segment, signal = results.get(key)!.outputs![output];
            const info = { duration: producer.duration, fps: project.fps };
            return time => {
              const t = segment.start + time - producer.start;
              return t < 0 || t >= producer.duration ? 0 : resolve(signal, t, info);
            };
          });
          break;
        default: resolved[name] = value;
      }
    }
    const result = await registry.get(definition.id)!.build(resolved, { project, segment });
    check(!!result.layer === (definition.kind === 'layer') && !!result.transition === (definition.kind === 'transition'),
      id + ': script returned the wrong kind of result');
    if (result.transition) check(isTransition(result.transition) && result.transition.duration === segment.duration,
      id + ': transition must have the segment duration');
    for (const output of definition.outputs ?? []) {
      const signal: Animatable<number> | undefined = result.outputs?.[output];
      check(result.outputs && Object.hasOwn(result.outputs, output) && (finite(signal) || typeof signal === 'function'),
        id + ': missing numeric output ' + output);
    }
    results.set(id, result);
  }
  const { width, height, duration, fps, background } = project;
  const layers = tracks.map(track => layer(group({
    name: track.name ?? track.id, duration, layers: arrange(track.segments, results)
  }), { volume: track.volume }));
  return composition({ width, height, duration, fps, background, layers });
}
