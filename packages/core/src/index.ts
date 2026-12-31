// Tenvideo: video from code.
//
//   import { composition, layer, solid, text, fade, render } from '@tensorworks-net/tenvideo';
//
//   const hello = composition({
//     size: [1920, 1080], duration: 3,
//     layers: [solid('#101418'), layer(text('Hello', { size: 160 }), { enter: fade(), exit: fade() })]
//   });
//   await render(hello, { out: 'hello.mp4' });
//
// The pieces: sources say what is drawn, layers place them in space and time, groups and sequences arrange
// layers, effects, masks, motions and transitions change how they look and move, and render() turns the whole
// into files. docs/architecture.md has the long version.

export * from './vocabulary.ts';

// ---- files, fonts and frames on this machine ----
export { fontInfo, googleFont, loadFont, type FontCacheOptions, type GoogleFontOptions } from './fonts.ts';
export { assetPath, defaultCacheDir, fetchAsset, fetchAssets, type AssetOptions } from './assets.ts';
export { hasFont, native, registerFont, registerFontsFromDir } from './canvas.ts';
export { frameFile, framePattern, FrameStoreWriter, pngSize, readStore, type StoreMeta } from './store.ts';
export { audioMix, levelExpression, type AudioMix, type AudioMixOptions } from './mix.ts';
export { videoStream, type VideoStream } from './sources/video.ts';
export { frames, type FramesOptions, type FramesSource } from './sources/frames.ts';

// ---- rendering ----
export { renderProfiles, type RenderProfile, createRenderer, frameBlur, frameSpan, outputPaths, pixelLayouts, render, renderStill, stillFormat, type FrameBlur, type FramePixels, type PixelLayout, type RenderedFile, type Renderer, type RendererOptions, type RenderOptions, type RenderResult, type StillOptions } from './render.ts';
export { joinParts, renderPart, renderSound, type JoinPartsOptions, type RenderPartOptions, type RenderSoundOptions } from './parts.ts';
export { acquireFloats, blendFloats, FrameSum, fromFloats, fromLinear, LINEAR, mixBytes, releaseFloats, toFloats, toLinear } from './deep.ts';
export { aac, av1, ffmpegSink, flac, formats, gif, hardwareEncoders, jpegSequence, mp3, mp4, parseBitrate, pngSequence, prores, videoEncoders, wav, webm, webpSequence, type Av1Options, type GifOptions, type HardwareEncoder, type JpegSequenceOptions, type Mp4Options, type OutputContext, type OutputFormat, type PngSequenceOptions, type ProresOptions, type Sink, type SoundFileOptions, type VideoEncoder, type WebmOptions, type WebpSequenceOptions, type X264Preset } from './output.ts';
export { encoderWorks, ffmpegVersion, hardwareArgs, hasEncoder, hasFilter, probe, runFfmpeg, vaapiDevice, type MediaInfo } from './ffmpeg.ts';
export { consoleLogger, silentLogger } from './log.ts';
export { candidateExports, compositionFrom, importModule, isCompositionRef, loadComposition, mergeOptions, modulePath, optionFields, readOptions, setOption, type CompositionRef, type OptionField } from './load.ts';
export { defaultConcurrency, parallelFrames, planChunks, type ParallelFrame, type ParallelOptions } from './parallel.ts';
export { startPreview, type Preview, type PreviewOptions, type PreviewState } from './preview/server.ts';

// ---- editable projects ----
export * from './project/index.ts';
export { compileProject, type ProjectOptions } from './project/compile.ts';
export { projectScripts } from './project/scripts.ts';
export { scriptLoader, type ScriptLoaderOptions } from './project/load.ts';
