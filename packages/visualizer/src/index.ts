// @tensorworks-net/tenvideo-visualizer: sound made visible, and pictures that move with the music.
//
//   import { beats, level, spectrum, waveform } from '@tensorworks-net/tenvideo-visualizer';
//
//   const music = song(generate({ style: 'synthwave', seed: 3 }));            // or 'music.mp3', or a midiSong()
//   layers: [
//     layer(music),
//     layer(spectrum(music, { size: [1600, 320], bars: 64 }), { position: [960, 760] }),
//     layer(waveform(music, { mode: 'overview', size: [1600, 80] }), { position: [960, 980] }),
//     layer(logo, { scale: map(level(music, { band: 'kick' }), v => 1 + 0.2 * v) })
//   ]
//   const { times } = await beats(music);                                     // for cutting to the music
export { audioSamples, isAudioData, loadAudio, loadAudioNow, type AudioData, type AudioInput, type DecodeOptions } from './audio.ts';
export { complexFft, realFft, windowFunction, windowGain, type ComplexFft, type RealFft, type WindowName } from './fft.ts';
export {
  analyser, bandDb, bandEdges, bandLayout, bandLevels, bandRange, bandReader, bands, envelope, envelopeLevel, levelAt, levelTrack, levelValue, peakAt, smoothAt, waveformAt,
  type AnalysisOptions, type Analyser, type Band, type BandLayout, type BandLevelOptions, type BandName, type BandReader, type Envelope, type FrequencyScale,
  type LevelShape, type LevelTrack, type LevelTrackOptions, type Smoothing, type WaveformAtOptions
} from './analysis.ts';
export { level, syncOffset, type LevelOptions, type SyncOptions } from './level.ts';
export { beats, findBeats, findOnsets, onsets, onsetStrength, type BeatGrid, type BeatOptions, type OnsetOptions, type OnsetStrength } from './beats.ts';
export { spectrum, type PeakOptions, type SpectrumOptions, type SpectrumSource } from './spectrum.ts';
export { waveform, type WaveformOptions, type WaveformSource } from './waveform.ts';
export { meter, pulse, type MeterOptions, type PulseOptions } from './meter.ts';
export { smoothPath, traceSmooth, type PathSink, type SmoothOptions } from './path.ts';
