import type { Json, Parameter, ParameterInput, ProjectEase, ProjectScript, SegmentDefinition, SubjectBox, Target, VideoProject } from './model.ts';

// A way to edit a value, which a script brings: exported beside its segment (or from a script of its own), and named by any
// parameter of the project as its `editor`. `mount` runs in a sandboxed frame of an editor, never where a video is drawn.
type Edited<T extends Parameter['type']> =
  T extends 'number' | 'animated' ? number :
  T extends 'boolean' ? boolean :
  T extends 'ease' ? ProjectEase :
  T extends 'box' ? SubjectBox :
  T extends 'target' ? Target | null :
  T extends 'json' ? Json :
  T extends 'asset' ? string | null : string;

// One frame of the segment's video, `at` seconds into its file, which is `width` × `height`. The pixels are RGBA, `columns` × `rows`.
export interface InputPicture { id: string; at: number; width: number; height: number; columns: number; rows: number; pixels: Uint8ClampedArray<ArrayBuffer> }
export interface InputState<T> {
  value: T | undefined;      // undefined while a required value has not been chosen
  parameter: Parameter;      // with its label, bounds and options
  picture?: InputPicture;    // for an input that asks for it, once it is read
}
export interface InputFrame<T> {
  body: HTMLElement;         // empty, and all of it the input's
  change(value: T): void;    // as often as it likes, also during a drag: what comes too soon is left out, but never the last
}
export interface InputScript<T = never> {
  input: ParameterInput;
  mount(frame: InputFrame<T>): void | ((state: InputState<T>) => void);
}

// `mount` fills the frame, and what it returns is called with the value at once and whenever that changes
export function defineInput<const D extends ParameterInput>(
  input: D, mount: (frame: InputFrame<Edited<D['types'][number]>>) => void | ((state: InputState<Edited<D['types'][number]>>) => void)
): InputScript<Edited<D['types'][number]>> {
  return { input, mount };
}

// A script's definition with the inputs its module exports, by the names they are exported under
export function withInputs(definition: SegmentDefinition, exports: Readonly<Record<string, unknown>>): SegmentDefinition {
  const inputs = Object.entries(exports).flatMap(([name, value]) => {
    const script = name === 'default' ? undefined : value as Partial<InputScript> | undefined;
    return typeof script?.mount === 'function' && script.input ? [[name, script.input] as const] : [];
  });
  const { inputs: _, ...rest } = definition;
  return inputs.length ? { ...rest, inputs: Object.fromEntries(inputs) } : rest;
}

// The input a parameter of a script names, and the script of the project that brings it: its own before another's. None when
// no script has one of that name for values of that type, and then it is for the host to know the name.
export function findInput(project: VideoProject, script: string, field: Parameter): { script: ProjectScript; name: string; input: ParameterInput } | undefined {
  const { editor: name } = field;
  if (!name) return;
  const all = project.scripts ?? [], own = all.find(({ id }) => id === script);
  for (const script of own ? [own, ...all] : all) {
    const { inputs } = script.definition, input = inputs && Object.hasOwn(inputs, name) ? inputs[name] : undefined;
    if (input?.types.includes(field.type)) return { script, name, input };
  }
}
