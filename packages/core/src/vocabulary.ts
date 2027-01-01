// Everything a picture is described and drawn with, which is the same in Node and in a browser (browser/index.ts). What
// needs a machine (files, fonts from the network, FFmpeg, rendering) is added by index.ts.

// ---- the vocabulary ----
export { clamp, lerp, read, toSize, TenvideoError, type Lazy, type Rect, type Size, type SizeLike, type Vec2 } from './types.ts';
export * from './ease.ts';
export * from './animate.ts';
export { formatColor, isColor, mixColor, parseColor, type Rgba } from './color.ts';
export * from './fill.ts';
export { drawOutline, drawOutlines, flattenPath, mixOutline, mixOutlines, outline, splitOutline, subdivide, transformOutline, type Matrix, type MixOptions, type Outline, type OutlineStyle } from './outline.ts';
export { drift, driftPoint, noise2D, noise3D, noise4D, type DriftOptions, type Seed } from './noise.ts';
export { alongPath, measurePath, mixPaths, motionPath, motionPathData, pathBounds, pathLength, resamplePath, tweenPath, type AlongPathOptions, type MotionKey, type MotionKeyLike, type MotionPathOptions, type PathLike, type PathMeasure } from './paths.ts';
export { fillTextExact, strokeTextExact } from './glyphs.ts';

// ---- the contracts modules are written against ----
export { defineSource, isSource, type DrawContext, type FloatTarget, type Logger, type Morphable, type PrepareContext, type Source } from './source.ts';
export * from './effects/effect.ts';
export * from './transitions/transition.ts';
export type { Motion, MotionFrame, MotionOptions, MotionState, Side } from './motion.ts';
export { breathe, createCanvas, DOMMatrix, drawPicture, ImageData, loadImage, Path2D, readPixels, type Canvas, type Context2D, type Drawable, type Image, type Path, type PixelData } from './canvas.ts';
export { SurfacePool, type Surface } from './surface.ts';
export { drawLayer, drawLayers, layerMatrix, layerOutlines, layerState, type FrameScope, type LayerState } from './compositor.ts';
export { audioClip, clipLevel, layerAudio, steadyRemap, type AudioClip } from './audio.ts';
export { Accumulator, acquireAccumulator, blurSettings, motionBlur, releaseAccumulator, shutterTimes, trail, type MotionBlurOptions, type MotionBlurSourceOptions, type TrailOptions, type WrapOptions } from './motionblur.ts';

// ---- layers and what arranges them ----
export { fitScale, isLayer, layer, layerName, timeOf, toLayer, type BlendMode, type Fit, type Layer, type LayerLike, type LayerProps, type Timing } from './layer.ts';
export { sourceSpan, sourceTimeAt, speedRamp, type SpeedRampOptions } from './layer.ts';
export { allSources, composition, describeTree, group, isComposition, layerSources, type Composition, type CompositionOptions, type Group, type GroupOptions } from './group.ts';
export { sequence, type SequenceItem, type SequenceOptions } from './sequence.ts';
export { isOverlay, overlay, type Overlay, type OverlayOptions } from './sequence.ts';
export { timingNotes } from './group.ts';
export { clipEllipse, clipPath, clipRect, lumaToAlpha, matte, type ClipMask, type Insets, type Mask, type MatteMask } from './mask.ts';

// ---- what comes in the box ----
export { solid } from './sources/solid.ts';
export { ellipse, line, path, polygon, rect, shape, type ShapeStyle } from './sources/shape.ts';
export { arc, arrow, callout, heart, pie, rays, regularPolygon, roundedPolygon, star, triangle, type ArrowOptions, type CalloutOptions, type PieOptions, type RaysOptions, type RegularPolygonOptions, type ShapeDirection, type StarOptions, type TriangleOptions } from './sources/shape.ts';
export { text, type TextStyle, type TextUnit, type TextUnitState } from './sources/text.ts';
export { fitText, measureText, roundedLineBoxes, type TextBackground, type TextFit, type TextLineBox, type TextSource } from './sources/text.ts';
export { cursor, cursorShapes, cursorSvg, drawCursor, type CursorClick, type CursorColours, type CursorOptions, type CursorPart, type CursorShape, type CursorStyle } from './sources/cursor.ts';
export { image, type ImageOptions } from './sources/image.ts';
export { video, type VideoOptions } from './sources/video.ts';
export { audio, type AudioOptions } from './sources/audio.ts';
export { paint, type PaintOptions } from './sources/paint.ts';
export { parted, type Part, type Parted, type PartedOptions, type PartFrame } from './sources/parted.ts';
export { adjustment, backdrop } from './sources/backdrop.ts';
export { blur, brightness, chromaKey, colorMatrix, contrast, dropShadow, glow, grain, grayscale, hueRotate, invert, levels, pixelate, saturate, sepia, tint, vignette } from './effects/index.ts';
export type { ChromaKeyOptions, DropShadowOptions, GlowOptions, GrainOptions, LevelsOptions, VignetteOptions } from './effects/index.ts';
export { curves, curveTable, duotone, exposure, gradientMap, lut, parseCube, posterize, readCube, shadowsHighlights, threshold, vibrance, whiteBalance, type CubeLut, type CurvesOptions, type GradientMapOptions, type LutOptions, type ShadowsHighlightsOptions, type ThresholdOptions, type WhiteBalanceOptions } from './effects/color.ts';
export { directionalBlur, sharpen, streakSurface, zoomBlur, zoomSurface, type DirectionalBlurOptions, type SharpenOptions, type ZoomBlurOptions } from './effects/blurs.ts';
export { cornerPin, mirror, reflection, tile, tilt, type CornerPinOptions, type MirrorOptions, type ReflectionOptions, type TileOptions, type TiltOptions } from './effects/distort.ts';
export { distanceTransform, longShadow, scanlines, stroke, type LongShadowOptions, type ScanlinesOptions, type StrokeOptions } from './effects/stylize.ts';
export { drawQuad, mapPoint, projectPoint, quadArea, quadToQuad, rotatePoint, squareToQuad, turnCorners, type DrawQuadOptions, type Homography, type Quad, type TurnOptions, type Vec3 } from './warp.ts';
export { masked, type MaskedOptions } from './effects/masked.ts';
export { combine, fade, focus, grow, iris, pop, reveal, slide } from './motion.ts';
export { cover, crossfade, dip, irisWipe, push, wipe, zoom } from './transitions/index.ts';
export { uncover, whip, type Corner, type CoverOptions, type WhipOptions, type WipeOptions } from './transitions/index.ts';
export { blinds, clockWipe, drawThrough, placePicture, sidePicture, split, type BlindsOptions, type ClockWipeOptions, type SplitOptions } from './transitions/wipes.ts';
export { cube, flip, type TurnTransitionOptions } from './transitions/perspective.ts';
export { morph, pairsBetween, settledBy, type MorphOptions, type MorphPair } from './transitions/morph.ts';

// ---- the scripts of editable projects ----
export { defineInput, withInputs } from './project/input.ts';
export { defineSegment, type SegmentContext, type SegmentResult, type SegmentScript, type SegmentValues } from './project/segment.ts';
export { placement } from './project/placement.ts';
