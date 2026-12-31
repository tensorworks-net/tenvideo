import type { Json, Parameter, SegmentDefinition } from './model.ts';
import { check, finite, identifier, json, object } from './values.ts';

const types = ['number', 'animated', 'choice', 'asset', 'string', 'font', 'color', 'boolean', 'box', 'target', 'ease', 'segment', 'json'];
const name = /^(?!__proto__$)[\p{L}_$][\p{L}\p{N}_$]*$/u;
const words = (value: unknown) => value === undefined || typeof value === 'string';

// A script's definition that comes from outside: from a file, or from a script nobody has vouched for. Whether each default is
// a value of its parameter is checked with the values, where it is used.
export function parseDefinition(input: unknown): SegmentDefinition {
  json(input);
  check(object(input), 'expected a definition');
  const { kind, label, parameters, outputs } = input;
  check(kind === 'layer' || kind === 'transition' || kind === 'control', 'the kind of a script is layer, transition or control');
  check(words(label), 'the label of a script is text');
  check(object(parameters), 'expected parameters');
  check(outputs === undefined || (Array.isArray(outputs) && outputs.every(identifier)), 'expected a list of output names');
  for (const [key, field] of Object.entries(parameters)) {
    check(name.test(key), 'invalid parameter name ' + key);
    check(object(field) && types.includes(field.type as string), key + ': unknown parameter type');
    check(words(field.label) && words(field.editor), key + ': the label and the editor are text');
    check([field.min, field.max].every(limit => limit === undefined || finite(limit)), key + ': min and max are numbers');
    if (field.type === 'choice') check(Array.isArray(field.options) && field.options.length > 0 && field.options.every(option => typeof option === 'string'), key + ': expected a list of options');
    if (field.type === 'asset') check(['video', 'audio', 'image'].includes(field.kind as string), key + ': the kind of an asset is video, audio or image');
    check(field.when === undefined || (object(field.when) && Object.values(field.when).every(value => value === true || Array.isArray(value))), key + ': invalid `when`');
  }
  return input as unknown as SegmentDefinition;
}

// Whether a field is to be shown, as its `when` has it. `valueOf` gives another parameter's value.
export function isShown(field: Parameter, valueOf: (name: string) => Json | undefined): boolean {
  return Object.entries(field.when ?? {}).every(([other, wanted]) => {
    const value = valueOf(other);
    return wanted === true ? value !== undefined && value !== null && value !== false && value !== '' : wanted.some(option => JSON.stringify(option) === JSON.stringify(value));
  });
}
