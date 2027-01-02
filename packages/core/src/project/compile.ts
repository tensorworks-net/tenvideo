import { resolve, type Animatable } from '../animate.ts';
import { composition, group, type Composition } from '../group.ts';
import { layer, type Layer } from '../layer.ts';
import { sequence, type SequenceItem } from '../sequence.ts';
import { isTransition } from '../transitions/transition.ts';
import type { Json, ProjectAsset, ProjectScript, ProjectSegment, ProjectTrack, SegmentDefinition, VideoProject } from './model.ts';
import { allSegments, heldBy, mapSegments, mixed } from './nest.ts';
import { projectScripts } from './scripts.ts';
import type { SegmentResult, SegmentScript } from './segment.ts';
import { parseDefinition } from './definition.ts';
import { fitValues, planProject } from './validate.ts';
import { automation, check, finite, identifier, projectEase } from './values.ts';

export interface ProjectOptions {
  scripts?: readonly SegmentScript[];   // in addition to the built-ins
  // Runs a script that came with the project and gives what it exports. It is a program by whoever made the file: without this
  // a project that needs one is refused. scriptLoader() runs it here, with everything this process may do.
  loadScript?: (script: ProjectScript) => Promise<SegmentScript>;
  resolveAsset?: (asset: ProjectAsset) => string | Promise<string>;
  // What to draw a named family with, as `font` of text() has it. The segment's other values are given too, since the files
  // needed can depend on its text, weight and italic. By default a family that is installed or registered under that name.
  resolveFont?: (family: string, values: Readonly<Record<string, Json>>) => string | Promise<string>;
}

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/;
const byName = (family: string) => GENERIC.test(family) ? family : `"${family}", sans-serif`;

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

// The project's own scripts that a segment uses, run, and the project as they say it is: a definition is kept beside a source
// for those who do not run it, and may be behind it.
async function withScripts(project: VideoProject, definitions: readonly SegmentDefinition[], load: ProjectOptions['loadScript']): Promise<{ project: VideoProject; own: SegmentScript[] }> {
  const segments = allSegments(project, definitions);
  const used = (project.scripts ?? []).filter(script => segments.some(segment => segment.script === script.id));
  if (!used.length) return { project, own: [] };
  check(load, 'this project brings scripts of its own: give compileProject a loadScript to run them');
  const own = await Promise.all(used.map(async script => {
    const loaded = await load(script);
    return { ...loaded, definition: { ...parseDefinition(loaded.definition), id: script.id } };
  }));
  const changed = new Map(own.map(script => [script.definition.id, script.definition]));
  return { own, project: {
    ...project,
    scripts: used.map(script => ({ ...script, definition: changed.get(script.id)! })),
    tracks: mapSegments(project, definitions, segment => {
      const definition = changed.get(segment.script);
      return definition ? { ...segment, values: fitValues(definition, segment, project.assets) } : segment;
    })
  } };
}

export async function compileProject(input: VideoProject, options: ProjectOptions = {}): Promise<Composition> {
  const installed = [...projectScripts, ...(options.scripts ?? [])], definitions = installed.map(s => s.definition);
  // (all of it is checked before anything of it runs, and again as its own scripts say it is)
  const plan = planProject(input, definitions), given = await withScripts(plan.project, definitions, options.loadScript);
  const scripts = [...installed, ...given.own];
  const { project, assets, nodes, sorted } = given.own.length ? planProject(given.project, definitions) : plan;
  const registry = new Map(scripts.map(s => [s.definition.id, s]));
  const held = (tracks: readonly ProjectTrack[]) => mixed(tracks).flatMap(track => track.segments.map(s => s.id));
  // Muting removes a track from the mix. Its outputs may still feed tracks in the mix.
  const tracks = mixed(project.tracks), needed = new Set(held(tracks));
  for (const id of [...sorted].reverse()) if (needed.has(id))
    for (const inner of [...nodes.get(id)!.dependencies, ...heldBy(nodes.get(id)!.definition, nodes.get(id)!.segment).flatMap(({ tracks }) => held(tracks))]) needed.add(inner);

  const { width, height, duration, fps, scale, background } = project;
  const layersOf = (track: ProjectTrack, duration?: number): Layer[] => {
    const layers = arrange(track.segments, results);
    return duration === undefined && track.volume === undefined ? layers : [layer(group({ name: track.name ?? track.id, duration, layers }), { volume: track.volume })];
  };
  const results = new Map<string, SegmentResult>(), files = new Map<string, string>();
  for (const id of sorted) {
    if (!needed.has(id)) continue;
    const { segment, definition, values } = nodes.get(id)!;
    const resolved: Record<string, unknown> = Object.create(null);
    for (const [name, field] of Object.entries(definition.parameters)) {
      const value = values[name];
      switch (field.type) {
        case 'asset': {
          const key = value as string | null;
          if (key === null) { resolved[name] = null; break; }
          if (!files.has(key)) {
            const path = await options.resolveAsset?.(assets.get(key)!);
            check(identifier(path), id + ': no file resolved for asset ' + key);
            files.set(key, path);
          }
          resolved[name] = files.get(key);
          break;
        }
        // one is a layer as large as the project, however it is timed in there, and a list has each of its own
        case 'video': case 'audio': {
          const { tracks } = heldBy(definition, segment).find(held => held.name === name)!, layers = mixed(tracks).flatMap(track => layersOf(track));
          resolved[name] = field.list ? layers : field.default === null && !layers.length ? null : layer(group({ name, size: [width, height], layers }));
          break;
        }
        case 'ease': resolved[name] = projectEase(value); break;
        case 'font': resolved[name] = await (options.resolveFont ?? byName)(value as string, values); break;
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
    const result: SegmentResult = await registry.get(definition.id)!.build(resolved, { project, segment }) ?? {};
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
  return composition({ width, height, duration, fps, scale, background, layers: tracks.flatMap(track => layersOf(track, duration)) });
}
