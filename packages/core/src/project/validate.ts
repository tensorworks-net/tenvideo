import { EPSILON, TenvideoError } from '../types.ts';
import { projectDefinitions } from './catalog.ts';
import type { Json, ProjectAsset, ProjectSegment, SegmentDefinition, VideoProject } from './model.ts';
import { automation, check, finite, identifier, object, validColor, validateLiteral } from './values.ts';

interface Node {
  segment: ProjectSegment;
  definition: SegmentDefinition;
  values: Record<string, Json>;
  dependencies: Set<string>;
}

// Also used on structured-clone messages. Reject cycles, binary objects and non-JSON numbers.
function json(value: unknown, depth = 0): void {
  check(depth < 64, 'project value is too deeply nested or cyclic');
  if (value === null || finite(value) || typeof value === 'string' || typeof value === 'boolean') return;
  check(Array.isArray(value) || object(value), 'expected JSON data');
  for (const item of Array.isArray(value) ? value : Object.values(value)) json(item, depth + 1);
}

function index<T extends { id: string }>(items: readonly T[], kind: string): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    check(object(item) && identifier(item.id), 'invalid ' + kind + ' id');
    check(!map.has(item.id), 'duplicate ' + kind + ' id: ' + item.id);
    map.set(item.id, item);
  }
  return map;
}

function validateValues(node: Node, nodes: Map<string, Node>, assets: Map<string, ProjectAsset>) {
  const { segment, definition, values, dependencies } = node;
  for (const name of Object.keys(segment.values ?? {}))
    check(Object.hasOwn(definition.parameters, name), segment.id + ': unknown parameter ' + name);
  for (const [name, field] of Object.entries(definition.parameters)) {
    const value = segment.values && Object.hasOwn(segment.values, name) ? segment.values[name] : field.default;
    try {
      check(value !== undefined, 'missing value');
      switch (field.type) {
        case 'number': case 'animated':
          automation(value, field, segment.duration, (id, output) => {
            check(nodes.get(id)?.definition.outputs?.includes(output), 'unknown output ' + id + '.' + output);
            dependencies.add(id);
            return () => 0;
          });
          break;
        case 'asset':
          check(identifier(value) && assets.get(value)?.kind === field.kind, 'expected a declared ' + field.kind + ' asset');
          break;
        case 'segment':
          check(identifier(value) && nodes.get(value)?.definition.kind === 'layer', 'expected a layer segment');
          dependencies.add(value);
          break;
        default: validateLiteral(field, value);
      }
      values[name] = value;
    } catch (error) {
      throw new TenvideoError(segment.id + '.' + name + ': ' + (error as Error).message);
    }
  }
}

// A transition occupies exactly the overlap of its two neighbours. That lets sequence() handle
// the sound and picture together without shifting a later segment or silently shortening a cut.
function validateJoins(segments: readonly ProjectSegment[], nodes: Map<string, Node>) {
  for (const [i, join] of segments.entries()) {
    if (nodes.get(join.id)!.definition.kind !== 'transition') continue;
    const previous = segments[i - 2];
    const chained = previous && nodes.get(previous.id)!.definition.kind === 'transition';
    const a = segments[i - 1], b = segments[i + 1];
    check(a && b && nodes.get(a.id)!.definition.kind === 'layer' && nodes.get(b.id)!.definition.kind === 'layer' &&
      Math.abs(join.start - b.start) < EPSILON && Math.abs(a.start + a.duration - join.start - join.duration) < EPSILON &&
      join.duration <= Math.min(a.duration, b.duration) + EPSILON &&
      (!chained || join.start >= previous.start + previous.duration - EPSILON),
      join.id + ': transition must match its adjacent clips’ overlap without another transition');
  }
}

export function planProject(input: unknown, definitions: readonly SegmentDefinition[]) {
  json(input);
  check(object(input) && input.version === 1, 'unsupported project version');
  const project = input as unknown as VideoProject;
  const { width, height, fps, duration, background, tracks } = project;
  check([width, height].every(n => Number.isSafeInteger(n) && n > 0) && finite(fps) && fps > 0 &&
    finite(duration) && duration > 0, 'invalid project dimensions, frame rate or duration');
  check(background === undefined || validColor(background), 'invalid project background');
  check(Array.isArray(tracks) && (project.assets === undefined || Array.isArray(project.assets)), 'expected tracks and assets arrays');
  const assets = index(project.assets ?? [], 'asset'), scripts = index(definitions, 'script');
  for (const asset of assets.values()) check(['video', 'audio', 'image'].includes(asset.kind) &&
    (asset.name === undefined || typeof asset.name === 'string'), 'invalid asset ' + asset.id);
  const nodes = new Map<string, Node>();
  for (const track of index(tracks, 'track').values()) {
    check(Array.isArray(track.segments) && (track.name === undefined || typeof track.name === 'string') &&
      [track.solo, track.muted].every(v => v === undefined || typeof v === 'boolean') &&
      (track.volume === undefined || (finite(track.volume) && track.volume >= 0)), 'invalid track ' + track.id);
    for (const segment of track.segments as readonly ProjectSegment[]) {
      check(object(segment) && identifier(segment.id), 'invalid segment id');
      check(!nodes.has(segment.id), 'duplicate segment id: ' + segment.id);
      check(identifier(segment.script), segment.id + ': invalid script id');
      const definition = scripts.get(segment.script);
      check(definition, segment.id + ': unknown script ' + segment.script);
      check(finite(segment.start) && segment.start >= 0 && finite(segment.duration) && segment.duration > 0 &&
        finite(segment.start + segment.duration), segment.id + ': invalid timing');
      check(segment.values === undefined || object(segment.values), segment.id + ': expected a parameter object');
      nodes.set(segment.id, { segment, definition, values: Object.create(null), dependencies: new Set() });
    }
  }
  for (const track of tracks) validateJoins(track.segments, nodes);
  for (const node of nodes.values()) validateValues(node, nodes, assets);
  const visiting = new Set<string>(), sorted = new Set<string>();
  function visit(id: string) {
    if (sorted.has(id)) return;
    check(!visiting.has(id), 'cyclic segment reference at ' + id);
    visiting.add(id);
    for (const dependency of nodes.get(id)!.dependencies) visit(dependency);
    visiting.delete(id);
    sorted.add(id);
  }
  for (const id of nodes.keys()) visit(id);
  return { project, nodes, sorted, assets };
}

export function parseProject(input: unknown, definitions: readonly SegmentDefinition[] = projectDefinitions): VideoProject {
  return planProject(input, definitions).project;
}

// Replace exactly one binding and validate the complete graph before returning a new snapshot.
export function setParameter(project: VideoProject, definitions: readonly SegmentDefinition[], id: string, name: string, value: Json): VideoProject {
  let found = false;
  const tracks = project.tracks.map(track => {
    if (!track.segments.some(segment => segment.id === id)) return track;
    found = true;
    return { ...track, segments: track.segments.map(segment => segment.id !== id ? segment :
      { ...segment, values: { ...segment.values, [name]: value } }) };
  });
  check(found, 'unknown segment ' + id);
  return parseProject({ ...project, tracks }, definitions);
}
