import { EPSILON, TenvideoError } from '../types.ts';
import { projectDefinitions } from './catalog.ts';
import { parseDefinition } from './definition.ts';
import type { Json, Parameter, ProjectAsset, ProjectSegment, ProjectTrack, SegmentDefinition, VideoProject } from './model.ts';
import { allSegments, heldBy, holds, mapSegments } from './nest.ts';
import { automation, check, finite, identifier, json, object, validColor, validateLiteral } from './values.ts';

interface Node {
  segment: ProjectSegment;
  definition: SegmentDefinition;
  values: Record<string, Json>;
  within: string;              // the segment it is a value of, or ''
  held: string[];              // those that are values of it
  dependencies: Set<string>;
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

// Whether a value is one its parameter takes. `output` hears of the segments it refers to, and refuses those there are not. (The
// segments that are a value themselves are checked as the rest are, by planProject.)
function checkValue(field: Parameter, value: unknown, { duration, assets, output }: {
  duration: number; assets: ReadonlyMap<string, ProjectAsset>;
  output: (id: string, name: string) => void;
}) {
  if (holds(field) && value === undefined) return;
  check(value !== undefined, 'missing value');
  switch (field.type) {
    case 'number': case 'animated':
      automation(value, field, duration, (id, name) => { output(id, name); return () => 0; });
      break;
    case 'asset':
      if (value === null && field.default === null) break;   // (none is chosen yet, and the script knows what to do)
      check(identifier(value) && assets.get(value)?.kind === field.kind, 'expected a declared ' + field.kind + ' asset');
      break;
    case 'video': case 'audio':
      check(field.list ? Array.isArray(value) : value === null || object(value), field.list ? 'expected an array of tracks' : 'expected a segment or null');
      break;
    default: validateLiteral(field, value);
  }
}

function validateValues(node: Node, nodes: Map<string, Node>, assets: Map<string, ProjectAsset>) {
  const { segment, definition, values, within, dependencies } = node;
  for (const name of Object.keys(segment.values ?? {}))
    check(Object.hasOwn(definition.parameters, name), segment.id + ': unknown parameter ' + name);
  for (const [name, field] of Object.entries(definition.parameters)) {
    const value = segment.values && Object.hasOwn(segment.values, name) ? segment.values[name] : field.default;
    try {
      checkValue(field, value, {
        duration: segment.duration, assets,
        output(id, output) {
          check(nodes.get(id)?.definition.outputs?.includes(output), 'unknown output ' + id + '.' + output);
          // (it is read by the clock of the tracks they share)
          check(nodes.get(id)!.within === within, 'the output ' + id + '.' + output + ' is of a segment held by another');
          dependencies.add(id);
        }
      });
      values[name] = value!;
    } catch (error) {
      throw new TenvideoError(segment.id + '.' + name + ': ' + (error as Error).message);
    }
  }
}

const blank = (field: Parameter, assets: readonly ProjectAsset[]): Json | undefined => {
  switch (field.type) {
    case 'number': case 'animated': return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, 0));
    case 'choice': return field.options[0];
    case 'asset': return assets.find(asset => asset.kind === field.kind)?.id;
    case 'string': return '';
    case 'font': return 'sans-serif';
    case 'color': return '#ffffff';
    case 'boolean': return false;
    case 'ease': return 'linear';
    case 'target': case 'json': return null;
    default: return undefined;   // (nothing stands for a box, and no video is none)
  }
};

// A segment's values for a script that has changed: those it still takes, and something for each new parameter that has
// neither a value nor a default. (One for which there is nothing is left out, and parseProject says so.)
export function fitValues(definition: SegmentDefinition, segment: ProjectSegment, assets: readonly ProjectAsset[] = []): Record<string, Json> {
  const known = new Map(assets.map(asset => [asset.id, asset])), values: Record<string, Json> = {};
  for (const [name, field] of Object.entries(definition.parameters)) {
    const value = segment.values && Object.hasOwn(segment.values, name) ? segment.values[name] : undefined;
    try {
      checkValue(field, value, { duration: segment.duration, assets: known, output() {} });
      if (value !== undefined) values[name] = value;
    } catch {
      const made = field.default === undefined ? blank(field, assets) : undefined;
      if (made !== undefined) values[name] = made;
    }
  }
  return values;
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
  const { width, height, fps, scale, duration, background, tracks } = project;
  check([width, height].every(n => Number.isSafeInteger(n) && n > 0) && finite(fps) && fps > 0 &&
    finite(duration) && duration > 0, 'invalid project dimensions, frame rate or duration');
  check(scale === undefined || (finite(scale) && scale > 0), 'invalid project scale');
  check(background === undefined || validColor(background), 'invalid project background');
  check(Array.isArray(tracks) && (project.assets === undefined || Array.isArray(project.assets)), 'expected tracks and assets arrays');
  check(project.scripts === undefined || Array.isArray(project.scripts), 'expected a scripts array');
  const own = [...index(project.scripts ?? [], 'script').values()].map(({ id, source, definition }) => {
    check(typeof source === 'string', 'invalid source of script ' + id);
    return { ...parseDefinition(definition), id };
  });
  const assets = index(project.assets ?? [], 'asset'), scripts = index([...definitions, ...own], 'script');
  for (const asset of assets.values()) check(['video', 'audio', 'image'].includes(asset.kind) &&
    (asset.name === undefined || typeof asset.name === 'string'), 'invalid asset ' + asset.id);
  const nodes = new Map<string, Node>(), lanes = new Set<string>();
  function add(tracks: readonly ProjectTrack[], within: string) {
    for (const track of index(tracks, 'track').values()) addTrack(track, within);
  }
  function addTrack(track: ProjectTrack, within: string) {
    check(!lanes.has(track.id), 'duplicate track id: ' + track.id);
    lanes.add(track.id);
    check(Array.isArray(track.segments) && (track.name === undefined || typeof track.name === 'string') &&
      [track.solo, track.muted].every(v => v === undefined || typeof v === 'boolean') &&
      (track.volume === undefined || (finite(track.volume) && track.volume >= 0)), 'invalid track ' + track.id);
    for (const segment of track.segments as readonly ProjectSegment[]) {
      check(object(segment) && identifier(segment.id), 'invalid segment id');
      check(!nodes.has(segment.id), 'duplicate segment id: ' + segment.id);
      check(segment.name === undefined || typeof segment.name === 'string', segment.id + ': invalid name');
      check(identifier(segment.script), segment.id + ': invalid script id');
      const definition = scripts.get(segment.script);
      check(definition, segment.id + ': unknown script ' + segment.script);
      check(finite(segment.start) && segment.start >= 0 && finite(segment.duration) && segment.duration > 0 &&
        finite(segment.start + segment.duration), segment.id + ': invalid timing');
      check(segment.values === undefined || object(segment.values), segment.id + ': expected a parameter object');
      nodes.set(segment.id, { segment, definition, values: Object.create(null), within, held: [], dependencies: new Set() });
      for (const [name, field] of Object.entries(definition.parameters)) if (holds(field)) {
        check(definition.kind === 'layer', segment.id + ': only a layer takes a ' + field.type);
        try { checkValue(field, segment.values?.[name], { duration: segment.duration, assets, output() {} }); }
        catch (error) { throw new TenvideoError(segment.id + '.' + name + ': ' + (error as Error).message); }
      }
      for (const { tracks } of heldBy(definition, segment)) {
        add(tracks, segment.id);
        nodes.get(segment.id)!.held.push(...tracks.flatMap(track => track.segments.map(({ id }) => id)));
      }
    }
    validateJoins(track.segments, nodes);
  }
  add(tracks, '');
  for (const node of nodes.values()) validateValues(node, nodes, assets);
  const visiting = new Set<string>(), sorted = new Set<string>();
  function visit(id: string) {
    if (sorted.has(id)) return;
    check(!visiting.has(id), 'cyclic segment reference at ' + id);
    visiting.add(id);
    const { dependencies, held } = nodes.get(id)!;
    for (const inner of [...dependencies, ...held]) visit(inner);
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
  check(allSegments(project, definitions).some(segment => segment.id === id), 'unknown segment ' + id);
  const tracks = mapSegments(project, definitions, segment => segment.id !== id ? segment : { ...segment, values: { ...segment.values, [name]: value } });
  return parseProject({ ...project, tracks }, definitions);
}
