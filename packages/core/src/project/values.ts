import { keyframes, type Animatable, type Animation } from '../animate.ts';
import { parseColor } from '../color.ts';
import { cubicBezier, easings, type Ease } from '../ease.ts';
import { clamp, TenvideoError } from '../types.ts';
import type { Parameter } from './model.ts';

export const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const identifier = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new TenvideoError(message);
}

// Also used on structured-clone messages. Reject cycles, binary objects and non-JSON numbers.
export function json(value: unknown, depth = 0): void {
  check(depth < 64, 'project value is too deeply nested or cyclic');
  if (value === null || finite(value) || typeof value === 'string' || typeof value === 'boolean') return;
  check(Array.isArray(value) || object(value), 'expected JSON data');
  for (const item of Array.isArray(value) ? value : Object.values(value)) json(item, depth + 1);
}

export function projectEase(value: unknown): Ease {
  if (typeof value === 'string' && Object.hasOwn(easings, value)) return easings[value as keyof typeof easings];
  check(Array.isArray(value) && value.length === 4 && value.every(finite), 'expected a named easing or four Bézier coordinates');
  return cubicBezier(value[0], value[1], value[2], value[3]);
}

type Signal = (segment: string, output: string) => (time: number) => number;
type Sample = (time: number) => number;
const operations = {
  add: (a: number, b: number) => a + b,
  subtract: (a: number, b: number) => a - b,
  multiply: (a: number, b: number) => a * b,
  min: Math.min, max: Math.max
};

// Build the expression once. No project text is interpreted as JavaScript.
function expression(value: unknown, duration: number, signal: Signal): Sample {
  if (finite(value)) return () => value;
  if (value === 'time') return t => t;
  if (value === 'progress') return t => clamp(t / duration);
  check(object(value), 'invalid numeric expression');
  if (identifier(value.segment) && identifier(value.output)) return signal(value.segment, value.output);
  check(typeof value.op === 'string' && Object.hasOwn(operations, value.op), 'unknown arithmetic operation');
  const op = operations[value.op as keyof typeof operations];
  const left = expression(value.left, duration, signal), right = expression(value.right, duration, signal);
  return t => op(left(t), right(t));
}

export function automation(value: unknown, field: Parameter & { type: 'number' | 'animated' }, duration: number, signal: Signal): Animatable<number> {
  const { min = -Infinity, max = Infinity } = field;
  const literal = (v: unknown) => {
    check(finite(v) && v >= min && v <= max, 'expected a finite number within the parameter range');
    return v;
  };
  if (field.type === 'number' || finite(value)) return literal(value);
  let sample: Animation<number>;
  if (object(value) && 'keyframes' in value) {
    check(Array.isArray(value.keyframes) && value.keyframes.length, 'expected at least one keyframe');
    sample = keyframes<number>(value.keyframes.map(key => {
      check(object(key) && finite(key.at) && key.at >= 0 && key.at <= duration, 'keyframe outside segment');
      return { at: key.at, value: literal(key.value), ease: key.ease === undefined ? undefined : projectEase(key.ease) };
    }));
  } else sample = expression(value, duration, signal);
  return (time, info) => {
    const result = sample(time, info);
    check(finite(result), 'non-finite automation result');
    return clamp(result, min, max);
  };
}

export function validColor(value: unknown): boolean {
  try { return typeof value === 'string' && parseColor(value).every(finite); }
  catch { return false; }
}

export function validateLiteral(field: Parameter, value: unknown): void {
  switch (field.type) {
    case 'string': check(typeof value === 'string', 'expected text'); break;
    // One family by its name, as in 'Source Sans 3', which can stand between quotation marks. No list and no CSS.
    case 'font': check(typeof value === 'string' && /^[^"\\,\p{C}]+$/u.test(value) && value.trim() === value, 'expected the name of one font family'); break;
    case 'boolean': check(typeof value === 'boolean', 'expected a boolean'); break;
    case 'color': check(validColor(value), 'invalid color'); break;
    case 'choice': check(typeof value === 'string' && field.options.includes(value), 'invalid choice'); break;
    case 'ease': projectEase(value); break;
    case 'box':
      check(Array.isArray(value) && value.length === 4 && value.every(finite) &&
        value[0] >= 0 && value[1] >= 0 && value[2] > value[0] && value[3] > value[1], 'expected [left, top, right, bottom] in source pixels');
      break;
    // null: nothing is pointed out yet
    case 'target':
      if (value === null) break;
      check(object(value) && finite(value.at) && value.at >= 0, 'expected { at, box }');
      validateLiteral({ type: 'box' }, value.box);
      check(value.outline === undefined || (Array.isArray(value.outline) && value.outline.every(line =>
        Array.isArray(line) && line.length >= 6 && line.length % 2 === 0 && line.every(finite))), 'expected outlines of x, y points');
      break;
    case 'json': break;
    default: throw new TenvideoError('unknown parameter type');
  }
}
