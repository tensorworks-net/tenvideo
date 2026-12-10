// What travels between Node and the page: a scene's description once, then its state for each frame. Everything
// here is plain data (the animated values have been worked out for the frame by the time they are sent).
export type V3 = [number, number, number];

export interface WireTexture { file?: string; key?: string; repeat?: [number, number] }
export interface WireMaterial {
  kind: 'standard' | 'physical' | 'unlit' | 'shadow' | 'normal';
  side: 'front' | 'back' | 'double';
  flat: boolean;
  wireframe: boolean;
  transparent: boolean;
  maps: Record<string, WireTexture>;
  props: Record<string, number | string | boolean>;
}
export type WireGeometry =
  | { kind: 'box'; size: V3; radius: number }
  | { kind: 'sphere'; radius: number; segments: number }
  | { kind: 'cylinder'; top: number; bottom: number; height: number; segments: number; open: boolean }
  | { kind: 'torus'; radius: number; tube: number; segments: number }
  | { kind: 'plane'; size: [number, number] }
  // shapes: each an outline and its holes, as x, y, x, y… in the scene's units, y up
  | { kind: 'extrude'; shapes: { outer: number[]; holes: number[][] }[]; depth: number; bevel: number; bevelSegments: number; smooth: number };
export interface WireNode {
  id: string;
  kind: 'mesh' | 'group' | 'model' | 'custom';
  name: string;
  cast: boolean;
  receive: boolean;
  geometry?: WireGeometry;
  material?: WireMaterial;
  children?: WireNode[];
  url?: string;                          // a model's file, or a custom object's module
  format?: string;
  fit?: number;
  center?: boolean;
  ground?: boolean;
  overrides?: Record<string, WireMaterial>;
}
export interface WireLight {
  id: string;
  kind: 'ambient' | 'hemisphere' | 'sun' | 'point' | 'spot';
  shadow?: { size: number; area: number; bias: number; normalBias: number; radius: number };
}
export interface WireScene {
  nodes: WireNode[];
  lights: WireLight[];
  environment: false | { kind: 'studio' } | { kind: 'file'; url: string; format: string };
  shadows: 'soft' | 'hard' | false;
}
export interface WireNodeState {
  p: V3; r: V3; s: V3; v: boolean; o: number;
  m?: Record<string, number | string | boolean>;                           // its material's values
  mm?: Record<string, Record<string, number | string | boolean>>;          // a model's replaced materials' values, by name
  a?: { clip: number; time: number; weight: number }[];                    // a model's animations
  props?: Record<string, unknown>;                                         // a custom object's values
}
export interface WireLightState { color: string; ground?: string; intensity: number; position?: V3; target?: V3; distance?: number; angle?: number; penumbra?: number; decay?: number }
export interface WireState {
  time: number;
  camera: { kind: 'perspective' | 'orthographic'; position: V3; target: V3; up: V3; fov: number; near: number; far: number; height: number };
  nodes: Record<string, WireNodeState>;
  lights: Record<string, WireLightState>;
  background: string | null;             // a colour, 'environment', or null for none (clear)
  backgroundBlur: number;
  environmentIntensity: number;
  environmentRotation: number;
  tone: 'none' | 'neutral' | 'aces' | 'agx' | 'cineon' | 'reinhard';
  exposure: number;
  fog: null | { color: string; near: number; far: number; density: number };
}
// What a model turned out to hold
export interface ModelInfo {
  clips: { name: string; duration: number }[];
  materials: string[];
  meshes: string[];
  size: V3;                              // of its box, in its own units, before any fitting
  center: V3;
}
