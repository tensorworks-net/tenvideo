// @tensorworks-net/tenvideo-shader: GLSL shaders as layers, effects and transitions.
//
//   import { shader, shaderEffect, shaderTransition } from '@tensorworks-net/tenvideo-shader';
//
//   layer(shader(code, { uniforms: { speed: 0.4, tint: '#8cb0ff' } }))                 a shader draws the layer
//   layer(photo, { effects: [shaderEffect(code)] })                                   a shader changes a layer
//   adjustment([shaderEffect(code)], { mask: clipEllipse() })                         …or everything beneath one, within a mask
//   layer(photo, { effects: [masked(shaderEffect(code), matte(shape))] })             …or part of a layer
//   layer(photo, { mask: matte(shader(code), { mode: 'luma' }) })                     a shader is the mask
//   sequence([one, shaderTransition(code, { duration: 0.8 }), two])                   a shader takes one clip to the next
//
// The code can be written for Shadertoy (`mainImage`, with buffers and channels), gl-transitions (`transition`),
// ISF (a JSON description, then `main`) or be a plain fragment shader; which is told from the code. Shaders run
// in a headless Chromium's WebGL2, through Playwright: the compiler those collections are written for. See README.md.
export { shader, shaderEffect, shaderTransition, type ShaderEffectOptions, type ShaderOptions, type ShaderSource, type ShaderTransitionOptions } from './shader.ts';
export { noiseTexture, shadertoy, type NoiseOptions, type ShadertoyOptions, type ShadertoySource } from './shadertoy.ts';
export { ShaderProgram, type BufferOptions, type ChannelInput, type FrameArgs, type Pixels, type Role, type ShaderCode, type ShaderInfo, type TextureInput, type TextureOptions, type UniformInput, type UniformValue } from './program.ts';
export { detectDialect, uniformDefaults, type Dialect, type IsfHeader, type IsfInput, type IsfPass } from './glsl.ts';
export { closeShaders, configureShaders, shaderInfo, type RunnerInfo, type ShaderSettings } from './runner.ts';
export type { Filter, Wrap } from './engine.ts';
export {
  bulge, chromaticAberration, crt, displace, flowGradient, glitch, glitchCut, glsl, halftone, kaleidoscope, lightRays, liquid, mosaic, noiseDissolve, ripple, silk, starfield,
  type BulgeOptions, type ChromaticAberrationOptions, type CrtOptions, type DisplaceOptions, type FlowGradientOptions, type GlitchCutOptions, type GlitchOptions, type HalftoneOptions,
  type KaleidoscopeOptions, type LightRaysOptions, type LiquidOptions, type MosaicOptions, type NoiseDissolveOptions, type PictureOptions, type RippleOptions, type SilkOptions, type StarfieldOptions
} from './library.ts';
export {
  burlap, checkerboard, dotGrid, edgePoint, filmBurn, fractalNoise, gridlines, kept, lightLeak, lightning, paper, rain, rings, snow, starburst, stripes, tvStatic, zigzag,
  type BurlapOptions, type DotGridOptions, type FilmBurnOptions, type FractalNoiseOptions, type GridlinesOptions, type LightLeakOptions, type LightningOptions,
  type PaperOptions, type PatternOptions, type RainOptions, type RingsOptions, type SnowOptions, type StarburstOptions, type StripesOptions, type TvStaticOptions, type ZigzagOptions
} from './library/generators.ts';
export {
  contourLines, cylinder, edgeDetect, emboss, fisheye, lensBlur, magnify, nightVision, progressiveBlur, roughenEdges, shine, sphere, thermal, tiltShift, tvSwitchOff, waveWarp,
  type ContourLinesOptions, type CylinderOptions, type EdgeDetectOptions, type EmbossOptions, type FisheyeOptions, type LensBlurOptions, type MagnifyOptions, type NightVisionOptions,
  type ProgressiveBlurOptions, type RoughenEdgesOptions, type ShineOptions, type SphereOptions, type ThermalOptions, type TiltShiftOptions, type TvSwitchOffOptions, type WaveWarpOptions
} from './library/effects.ts';
export {
  crossZoom, doorway, dreamyZoom, filmBurnCut, pageCurl, pixelDissolve, rippleWipe, swirl,
  type CrossZoomOptions, type DoorwayOptions, type DreamyZoomOptions, type FilmBurnCutOptions, type PageCurlOptions, type PixelDissolveOptions, type RippleWipeOptions, type SwirlOptions
} from './library/transitions.ts';
