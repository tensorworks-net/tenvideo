// @tensorworks-net/tenvideo-3d: 3D scenes as Tenvideo layers. Models, shapes, extruded text, materials, lights, shadows and
// cameras, described as plain values (any of them a function of time) and drawn by three.js.
export {
  ambient, box, chrome, cone, custom, cylinder, extrude, floor, glass, glowing, gold, group3d, hemisphere, material, matte, metal, model, modelInfo, orbit, plane, plastic, point,
  projectPoint, rubber, scene, sphere, spin, spot, sun, text3d, threePoint, torus,
  type AmbientOptions, type BoxOptions, type CameraOptions, type ClipOptions, type Custom, type CustomOptions, type CylinderOptions, type ExtrudeOptions, type FloorOptions, type FogOptions,
  type Group3D, type HemisphereOptions, type Light, type MaterialOptions, type Mesh, type Model, type ModelOptions, type ObjectOptions, type OrbitOptions, type PlaneOptions, type PointOptions,
  type SceneObject, type SceneOptions, type SceneSource, type ShadowOptions, type ShapeOptions, type SphereOptions, type SpotOptions, type SunOptions, type Text3DOptions, type TextureLike,
  type TextureOptions, type ThreePointOptions, type TorusOptions, type Vec3
} from './scene.ts';
export { boundsOf, pathShapes, shapesOf, textShapes, type PathShapeOptions, type Shape, type TextShapeOptions } from './shapes.ts';
export { closeScenes, configureScenes, sceneInfo, type RunnerInfo, type SceneSettings } from './runner.ts';
export type { ModelInfo } from './wire.ts';
