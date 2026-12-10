// A small writer of Rive (.riv) files, for the tests: the format is a header, then a flat list of objects, each a
// type key and its properties. The keys are those of Rive's runtime (rive-app/rive-runtime, the generated *_base.hpp
// headers). Only what the tests draw is here: an artboard, rectangles with solid fills, linear animations of
// numbers, a state machine with inputs and layers, and a text run.
//
//   const bytes = testFile({ font: readFileSync('Inter.otf') });
type Value = ['uint', number] | ['float', number] | ['string', string] | ['color', number] | ['bool', boolean] | ['bytes', Uint8Array];
export interface RivObject { type: number; props: [key: number, value: Value][] }

const uint = (n: number): Value => ['uint', n];
const float = (n: number): Value => ['float', n];
const str = (s: string): Value => ['string', s];

function varuint(out: number[], n: number): void {
  do { let byte = n & 0x7f; n = Math.floor(n / 128); if (n) byte |= 0x80; out.push(byte); } while (n);
}

export function writeRiv(objects: RivObject[]): Uint8Array {
  const out: number[] = [...Buffer.from('RIVE'), 7, 0];
  varuint(out, 1);          // file id
  out.push(0);              // no properties this runtime would not know
  const scratch = Buffer.alloc(4);
  for (const object of objects) {
    varuint(out, object.type);
    for (const [key, [kind, value]] of object.props) {
      varuint(out, key);
      if (kind === 'uint') varuint(out, value);
      else if (kind === 'float') { scratch.writeFloatLE(value, 0); out.push(...scratch); }
      else if (kind === 'color') { scratch.writeUInt32LE(value >>> 0, 0); out.push(...scratch); }
      else if (kind === 'bool') out.push(value ? 1 : 0);
      else { const bytes = kind === 'string' ? Buffer.from(value, 'utf8') : value; varuint(out, bytes.length); for (const byte of bytes) out.push(byte); }
    }
    out.push(0);
  }
  return Uint8Array.from(out);
}

// ---- the objects, by the names Rive gives them ----
const T = {
  backboard: 23, artboard: 1, shape: 3, rectangle: 7, fill: 20, solidColor: 18,
  linearAnimation: 31, keyedObject: 25, keyedProperty: 26, keyFrameDouble: 30,
  stateMachine: 53, bool: 59, number: 56, trigger: 58, layer: 57,
  animationState: 61, anyState: 62, entryState: 63, exitState: 64, transition: 65,
  boolCondition: 71, numberCondition: 70, triggerCondition: 68,
  fontAsset: 141, fileAssetContents: 106, text: 134, textStylePaint: 137, textValueRun: 135
};
const P = {
  name: 4, parent: 5, width: 7, height: 8, x: 13, y: 14, opacity: 18, rectWidth: 20, rectHeight: 21, color: 37,
  animName: 55, fps: 56, duration: 57, loop: 59, objectId: 51, propertyKey: 53, frame: 67, interpolation: 68, value: 70,
  smName: 138, numberValue: 140, boolValue: 141, animationId: 149, stateTo: 151, inputId: 155, op: 156, conditionValue: 157,
  assetName: 203, assetId: 204, bytes: 212, fontSize: 274, fontAssetId: 279, styleId: 272, text: 268, sizing: 284
};
const o = (type: number, ...props: [number, Value][]): RivObject => ({ type, props });

// A filled rectangle, centred on (x, y), as four objects: the shape, its path, its fill and the fill's colour
function box(name: string, parent: number, at: number, x: number, y: number, size: number, color: number): RivObject[] {
  return [
    o(T.shape, [P.name, str(name)], [P.parent, uint(parent)], [P.x, float(x)], [P.y, float(y)]),
    o(T.rectangle, [P.parent, uint(at)], [P.rectWidth, float(size)], [P.rectHeight, float(size)]),
    o(T.fill, [P.parent, uint(at)]),
    o(T.solidColor, [P.parent, uint(at + 2)], [P.color, ['color', color]])
  ];
}

// An animation that keys numbers of objects: [object, property, [frame, value][]] at 60 frames a second
function animation(name: string, frames: number, loop: number, keys: [number, number, [number, number][]][]): RivObject[] {
  const out = [o(T.linearAnimation, [P.animName, str(name)], [P.fps, uint(60)], [P.duration, uint(frames)], [P.loop, uint(loop)])];
  for (const [object, property, values] of keys) {
    out.push(o(T.keyedObject, [P.objectId, uint(object)]), o(T.keyedProperty, [P.propertyKey, uint(property)]));
    for (const [frame, value] of values) out.push(o(T.keyFrameDouble, [P.frame, uint(frame)], [P.interpolation, uint(1)], [P.value, float(value)]));
  }
  return out;
}

// A state machine layer of two animation states, entered at the first. `to` and `back` are the conditions
// (objects) that move from the first to the second and from the second to the first.
function layer(name: string, first: number, second: number, to: RivObject[], back: RivObject[]): RivObject[] {
  return [
    o(T.layer, [P.smName, str(name)]),
    o(T.animationState, [P.animationId, uint(first)]), ...(to.length ? [o(T.transition, [P.stateTo, uint(1)]), ...to] : []),
    o(T.animationState, [P.animationId, uint(second)]), ...(back.length ? [o(T.transition, [P.stateTo, uint(0)]), ...back] : []),
    o(T.anyState),
    o(T.entryState), o(T.transition, [P.stateTo, uint(0)]),
    o(T.exitState)
  ];
}

export interface TestFileOptions {
  font?: Uint8Array;        // embedded, for the text run; without it the text has a font asset to be given at load
  withText?: boolean;       // Default: true when a font is given
}

// The tests' file: a 200×100 artboard "Main" with
//   - "box", a red 20×20 square at (30, 50), which animation "slide" moves to x = 170 over one second
//   - "lamp", a blue 20×20 square at (170, 30): animations "dark" and "lit" set its opacity to 0 and 1
//   - "marker", a green 10×10 square at (100, 85): animations "left" and "right" put it at x = 20 and x = 180
//   - "bob", animation "pingpong", 1 s, back and forth: moves "box" from y = 30 to y = 70 and back
//   - a text run "label" at (100, 20), when there is text
//   - state machine "machine": inputs lit (boolean), level (number), flash (trigger), and three layers:
//       lamp: dark ⇄ lit as `lit` is false or true
//       marker: left ⇄ right as `level` is above 0.5 or not
//       flash: "home" holds the box at x = 30 until `flash` fires, then "slide" plays once
export function testFile({ font, withText = !!font }: TestFileOptions = {}): Uint8Array {
  const objects: RivObject[] = [o(T.backboard)];
  if (withText) {
    objects.push(o(T.fontAsset, [P.assetName, str('Inter')], [P.assetId, uint(1)]));
    if (font) objects.push(o(T.fileAssetContents, [P.bytes, ['bytes', font]]));
  }
  objects.push(o(T.artboard, [P.name, str('Main')], [P.width, float(200)], [P.height, float(100)]));
  // (ids are places in the artboard's list: the artboard is 0)
  objects.push(...box('box', 0, 1, 30, 50, 20, 0xffff0000), ...box('lamp', 0, 5, 170, 30, 20, 0xff0000ff), ...box('marker', 0, 9, 100, 85, 10, 0xff00ff00));
  if (withText) objects.push(
    o(T.text, [P.name, str('caption')], [P.parent, uint(0)], [P.x, float(100)], [P.y, float(20)], [P.sizing, uint(0)]),
    o(T.textStylePaint, [P.parent, uint(13)], [P.fontSize, float(16)], [P.fontAssetId, uint(0)]),
    o(T.fill, [P.parent, uint(14)]),
    o(T.solidColor, [P.parent, uint(15)], [P.color, ['color', 0xff000000]]),
    o(T.textValueRun, [P.name, str('label')], [P.parent, uint(13)], [P.styleId, uint(14)], [P.text, str('hi')])
  );
  objects.push(
    ...animation('slide', 60, 0, [[1, P.x, [[0, 30], [60, 170]]]]),        // 0
    ...animation('dark', 1, 0, [[5, P.opacity, [[0, 0]]]]),                // 1
    ...animation('lit', 1, 0, [[5, P.opacity, [[0, 1]]]]),                 // 2
    ...animation('left', 1, 0, [[9, P.x, [[0, 20]]]]),                     // 3
    ...animation('right', 1, 0, [[9, P.x, [[0, 180]]]]),                   // 4
    ...animation('pingpong', 60, 2, [[1, P.y, [[0, 30], [60, 70]]]]),      // 5
    ...animation('home', 1, 0, [[1, P.x, [[0, 30]]]])                      // 6
  );
  objects.push(
    o(T.stateMachine, [P.animName, str('machine')]),
    o(T.bool, [P.smName, str('lit')], [P.boolValue, ['bool', false]]),
    o(T.number, [P.smName, str('level')], [P.numberValue, float(0)]),
    o(T.trigger, [P.smName, str('flash')]),
    ...layer('lamp', 1, 2, [o(T.boolCondition, [P.inputId, uint(0)], [P.op, uint(0)])], [o(T.boolCondition, [P.inputId, uint(0)], [P.op, uint(1)])]),
    ...layer('marker', 3, 4, [o(T.numberCondition, [P.inputId, uint(1)], [P.op, uint(5)], [P.conditionValue, float(0.5)])], [o(T.numberCondition, [P.inputId, uint(1)], [P.op, uint(2)], [P.conditionValue, float(0.5)])]),
    ...layer('flash', 6, 0, [o(T.triggerCondition, [P.inputId, uint(2)])], [])
  );
  return writeRiv(objects);
}
