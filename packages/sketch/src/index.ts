// @tensorworks-net/tenvideo-sketch: drawings that look drawn by hand, and draw themselves on.
//
//   import { annotate, roughArrow, roughRect, sketch } from '@tensorworks-net/tenvideo-sketch';
//
//   layer(sketch([roughRect({ x: 40, y: 40, width: 300, height: 160, fill: '#fde68a' }), roughArrow([340, 120], [600, 120])], { duration: 2 }))
//   annotate(titleLayer, { type: 'underline', start: 1 })
//
// The parts: rough.ts is the hand (how a line, a curve or an oval comes out), fill.ts the hatching, marks.ts what
// the pen leaves and how much of it is drawn at a moment, shapes.ts the shapes as sources, annotate.ts the
// annotations.
export {
  roughArc, roughArrow, roughCircle, roughEllipse, roughLine, roughPath, roughPolygon, roughRect, sketch, sketchShape, progressAt, ellipseRing, splitAtCorners,
  type Pen, type RoughArcOptions, type RoughArrowOptions, type RoughCircleOptions, type RoughEllipseOptions, type RoughPathOptions, type RoughPolygonOptions,
  type RoughRectOptions, type Sketch, type SketchOptions, type SketchShape, type SketchStyle, type SketchTiming
} from './shapes.ts';
export {
  annotate, annotateInTurn, annotation, annotationMarks, ovalAround, ANNOTATION_DURATION,
  type AnnotateItem, type AnnotateOptions, type AnnotationLook, type AnnotationOptions, type AnnotationSource, type AnnotationStyle, type AnnotationTarget,
  type AnnotationType, type BracketSide
} from './annotate.ts';
export { fillMarks, hatchSpans, type FillOptions, type FillStyle, type Span } from './fill.ts';
export { areaMark, dotMark, drawMarks, lineMark, markTime, pace, type Mark, type MarkOptions, type PaceOptions } from './marks.ts';
export { distance, hashSeed, lengthsOf, quadratic, random, roughen, roughOval, trimLine, type HandOptions, type OvalOptions, type RoughenOptions } from './rough.ts';
