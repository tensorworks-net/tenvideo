// @tensorworks-net/tenvideo-captions: captions as data, as a layer, and from speech.
//
//   import { captions, transcription, writeCaptionFiles } from '@tensorworks-net/tenvideo-captions';
//
//   layer(audio('talk.wav')),
//   layer(captions(transcription('talk.wav'), { look: 'karaoke' }))
//
// Data: Caption and Word (caption.ts); SRT and WebVTT (subtitles.ts); transcripts from whisper.cpp, OpenAI and
// ElevenLabs (transcripts.ts); pages of a few words for the screen (pages.ts). Layer: captions() (source.ts).
// Speech: transcribe() with whisper.cpp built on this machine (whisper.ts) or OpenAI's API (openai.ts). Files:
// reading, writing beside a render, adding as a subtitle track (files.ts).
export { allWords, captionAt, captionsText, endsSentence, joinWords, mergeCaptions, scaleCaptions, sentences, shiftCaptions, wordsOf, type Caption, type SentenceOptions, type Word } from './caption.ts';
export { formatTimestamp, parseSrt, parseSubtitles, parseTimestamp, parseVtt, toSrt, toVtt, type VttOptions, type WriteOptions } from './subtitles.ts';
export {
  fromAlignment, fromElevenLabs, fromOpenAI, fromTranscript, fromWhisperCpp,
  type AlignmentOptions, type CharacterAlignment, type ElevenLabsOptions, type ElevenLabsTranscript, type ElevenLabsWord,
  type OpenAISegment, type OpenAITranscription, type OpenAIWord, type WhisperCppJson, type WhisperCppOptions, type WhisperCppSegment, type WhisperCppToken
} from './transcripts.ts';
export { pageAt, pageIndexAt, paginate, pagesToCaptions, type Page, type PageOptions } from './pages.ts';
export {
  captions, LOOKS,
  type BoxStyle, type CaptionLook, type CaptionsInput, type CaptionsOptions, type CaptionsSource, type CaptionWord, type CaptionWordState, type HighlightStyle, type ShadowStyle
} from './source.ts';
export { embedCaptions, formatCaptions, readCaptions, writeCaptionFiles, writeCaptions, type CaptionFilesOptions, type CaptionFormat, type EmbedOptions, type WriteCaptionsOptions } from './files.ts';
export {
  findWhisper, installWhisper, transcribe, transcription, whisperDir, whisperModel, WHISPER_MODELS, WHISPER_REPOSITORY, WHISPER_VERSION,
  type InstallOptions, type ModelOptions, type TranscribeOptions, type WhisperLocation, type WhisperModel
} from './whisper.ts';
export { transcribeOpenAI, type OpenAIOptions } from './openai.ts';
