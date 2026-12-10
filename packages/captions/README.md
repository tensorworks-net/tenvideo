# @tensorworks-net/tenvideo-captions

Captions for [Tenvideo](https://www.npmjs.com/package/tenvideo) videos: read from subtitle files and transcripts, transcribed from speech on your own machine with [whisper.cpp](https://github.com/ggml-org/whisper.cpp), and shown as a layer, as subtitles or a few words at a time with the spoken word lit up.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-captions
```

```ts
import { audio, composition, layer, solid } from '@tensorworks-net/tenvideo';
import { captions, transcription } from '@tensorworks-net/tenvideo-captions';

export default composition({
  size: [1080, 1920],
  layers: [
    solid('#0f172a'),
    layer(audio('talk.wav')),
    layer(captions(transcription('talk.wav'), { look: 'karaoke' }))
  ]
});
```

The first render builds whisper.cpp and downloads its model; after that, the transcript of each file is kept in the cache folder and a render does not transcribe it again.

## Captions are data

A `Caption` is text with a `start` and an `end` in seconds, and its `words`, each with its own times and a `confidence`, when the transcriber gave them. Everything reads into this shape:

```ts
parseSubtitles(text)          // SRT or WebVTT, told apart by their content
readCaptions('talk.vtt')      // a file: .srt, .vtt, or a transcript's .json
fromWhisperCpp(json)          // whisper-cli -ojf (full JSON, with token times)
fromOpenAI(json)              // OpenAI's transcription API, response_format 'verbose_json'
fromElevenLabs(json)          // ElevenLabs speech to text (words, spacing, sound events, speakers)
fromAlignment(json)           // ElevenLabs text to speech "with timestamps": a time for each character
fromTranscript(json)          // any of these, by their shape
```

Reading subtitles is forgiving: byte-order marks, Windows line ends, times without hours or with a full stop, missing blank lines, VTT cue settings, notes and styles, and markup (`<i>`, `<font>`, `{\an8}`, `<c.yellow>`) are all dealt with. A VTT voice (`<v Ada>`) becomes the caption's `speaker`, and VTT karaoke timestamps (`<00:00:01.200>`) become word times.

`toSrt(captions)` and `toVtt(captions, { words: true })` write them back. `shiftCaptions`, `scaleCaptions` and `mergeCaptions` move, stretch and combine lists; `wordsOf(caption)` gives a caption's words, estimating their times from the length of each word when the caption has none.

## Pages

On screen, words come a page at a time. `paginate(captions, options)` breaks captions into pages and lines:

| Option | Default | |
|---|---|---|
| `maxCharacters` | 32 | a line's length |
| `maxLines` | 2 | |
| `maxWords` | none | `1` for one word at a time |
| `maxDuration` | 4 | seconds a page may be up |
| `pause` | 0.6 | seconds of silence that begin a new page |
| `sentences` | true | a sentence ends its page |
| `captions` | true | each caption begins a new page |
| `hold` | 0.6 | seconds a page stays after its last word, if the next has not come |
| `balance` | true | lines of about equal length, rather than a full first line |

## The layer

`captions(input, style)` is a source the size of whatever it is placed in. `input` is a list of captions, a file name, or a function of the render's prepare context that returns them (`transcription(file)` is one). The looks:

| `look` | |
|---|---|
| `'subtitles'` | the default: two lines at the bottom, on a dark box |
| `'karaoke'` | a few words at a time, the one being said in colour (or on a box: `highlight: { box: '#7c3aed' }`, which slides from word to word) |
| `'pop'` | each word pops in as it is said |
| `'word'` | one word at a time, big, in the middle |

Every look takes `font`, `size`, `weight`, `color`, `spoken` and `upcoming` (colours for words already said and yet to come), `stroke` and `strokeWidth`, `shadow`, `box` (behind each line), `highlight` (`color`, `stroke`, `box`, `padding`, `radius`, `scale`, `move`), `uppercase`, `maxWidth` (a page wider than this is scaled down), `align`, `place` (`'bottom'`, `'middle'`, `'top'`) and `margin` or a `position`, `fade`, `pop`, and `pages` (the options above; each look has its own defaults, in `LOOKS`).

`each` animates words your own way. It is told each word's text, times, place on its page, `state` (`'upcoming'`, `'active'` or `'spoken'`), `progress` through it and seconds `since` it began, and the state the look gave it; it returns an `opacity`, `offset`, `scale`, `rotation`, `color`, `stroke` or `box`:

```ts
captions(words, {
  look: 'pop',
  each: word => (word.state === 'active' ? { rotation: Math.sin(word.since * 20) * 4, color: '#facc15' } : undefined)
})
```

## Transcription

```ts
await transcribe('talk.wav', { model: 'base.en' })      // captions with word times
transcription('talk.wav', { model: 'base.en' })         // the same, as captions() input, run while the render prepares
```

Any file FFmpeg can read will do: it is turned into 16 kHz mono WAV, given to whisper.cpp, and read back with word times. Options: `model` (`tiny`, `base`, `small`, `medium`, `large-v3`, `large-v3-turbo`, their `.en` versions, quantized ones such as `base.en-q5_1`, or a path to a `.bin`), `language` (`'en'`, `'auto'`…), `prompt` (names it should spell right), `translate`, `threads`, `install` (false to fail rather than build), `cacheDir`, `cache`.

whisper.cpp is fetched at a fixed release (`WHISPER_VERSION`) and built with CMake into `~/.cache/tenvideo/whisper` (or `TENVIDEO_WHISPER_DIR`), which every project shares. Building needs git, CMake and a C++ compiler: on Debian or Ubuntu `sudo apt-get install git cmake g++ make`, on macOS `xcode-select --install` and `brew install cmake`. To do it ahead of time, or with GPU support:

```ts
await installWhisper({ cmake: ['-DGGML_CUDA=1'] });
await whisperModel('large-v3-turbo');
```

To use a whisper.cpp built some other way, set `WHISPER_CPP_PATH` to its `whisper-cli`.

`transcribe(file, { engine: 'openai' })` sends the sound to OpenAI's API instead, when `OPENAI_API_KEY` is set (model `whisper-1`, the one that gives word times). It is cached the same way.

## Out

```ts
writeCaptionFiles('out/talk.mp4', lines)                       // out/talk.srt and out/talk.vtt
writeCaptions('talk.srt', lines, { pages: { maxCharacters: 42 } })   // shorter cues, as shown
await embedCaptions('out/talk.mp4', lines, { language: 'eng' })     // a subtitle track players can turn on
```

To burn captions into the picture, use the layer.
