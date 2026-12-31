// @tensorworks-net/tenvideo-track: follow something through a clip, and draw with its outline.
//
//   import { video, layer, matte, composition } from '@tensorworks-net/tenvideo';
//   import { track, outline, aura, silhouette } from '@tensorworks-net/tenvideo-track';
//
//   const skater = await track('rink.webm', { box: [700, 185, 925, 735] });    // pointed out once, in the first frame
//   composition({ size: [1920, 1080], fps: 30, duration: 7, layers: [video('rink.webm'), aura(skater), outline(skater)] });
//
// The tracker is SAM 2.1 (Meta's Segment Anything for video), run by ONNX Runtime from TypeScript: no Python at
// render time. A clip is tracked once and the result cached. With { matte: true } MatAnyone adds the target's alpha
// matte, for a cut-out with the soft edge the target really has.
export { track, loadTrack, saveTrack, Tracked, type Alpha, type Bounds, type Box, type MatteOptions, type Prompt, type Shape, type ShapeOptions, type TrackOptions } from './track.ts';
export { aura, focusLines, ink, outline, silhouette, spotlight, trail, type AuraOptions, type FocusLinesOptions, type InkOptions, type OutlineOptions, type SilhouetteOptions, type SpotlightOptions, type TrailOptions } from './draw.ts';
export { contours, inside, normals, resample, smooth, tidy, trace, type Outline, type TidyOptions } from './contour.ts';
export { readTrack, writeTrack, type MatteData, type TrackData } from './store.ts';
export { loadMatte, loadModel, matteDir, modelDir, type Device, type MatteModel, type Model } from './model.ts';
export { subjectDefinition } from './definition.ts';
export { follow, objectScript, subjectScript, useTracker, type SubjectTracker, type TrackRequest } from './segment.ts';
