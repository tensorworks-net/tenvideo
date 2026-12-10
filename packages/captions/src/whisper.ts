// Transcription on this machine, with whisper.cpp: no account, no upload, word times included.
//
//   const words = await transcribe('talk.wav', { model: 'base.en' });          captions, cached by the file's content
//   layer(captions(transcription('talk.wav'), { look: 'karaoke' }))           …transcribed when the render prepares
//
// The first time, whisper.cpp is fetched and built (git and CMake and a C++ compiler are needed for that) and the
// model is downloaded, into a folder that is shared by every project (~/.cache/tenvideo/whisper, or
// TENVIDEO_WHISPER_DIR). installWhisper() and whisperModel() do those two steps alone, for a setup script.
// A transcript is kept in the render's cache folder under a hash of the file and the options, so a render never
// transcribes the same sound twice.
//
// transcribe(file, { engine: 'openai' }) sends the sound to OpenAI's API instead (openai.ts), when OPENAI_API_KEY
// is set.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { defaultCacheDir, TenvideoError, runFfmpeg, silentLogger, type Logger, type PrepareContext } from '@tensorworks-net/tenvideo';
import type { Caption } from './caption.ts';
import { transcribeOpenAI } from './openai.ts';
import { fromWhisperCpp, type WhisperCppJson } from './transcripts.ts';

// The whisper.cpp release that is built. Its command-line program and JSON are what this file was written against.
export const WHISPER_VERSION = '1.9.6';
export const WHISPER_REPOSITORY = 'https://github.com/ggml-org/whisper.cpp';
const MODELS = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
// (bumped when what is made of a transcript changes, so captions cached before are made again)
const FORMAT = 1;

// The models whisper.cpp publishes. The `.en` ones know only English and are better at it; larger is slower and
// more accurate. Quantized versions (`base.en-q5_1`, `large-v3-turbo-q5_0`, …) are smaller and also work.
export const WHISPER_MODELS = ['tiny', 'tiny.en', 'base', 'base.en', 'small', 'small.en', 'medium', 'medium.en', 'large-v1', 'large-v2', 'large-v3', 'large-v3-turbo'] as const;
export type WhisperModel = (typeof WHISPER_MODELS)[number] | (string & {});

export const whisperDir = (): string => process.env.TENVIDEO_WHISPER_DIR || join(homedir(), '.cache', 'tenvideo', 'whisper');

const exe = process.platform === 'win32' ? '.exe' : '';
const sourceDir = (dir: string, version: string) => join(dir, `whisper.cpp-${version}`);
const binaryIn = (source: string) => [join(source, 'build', 'bin', `whisper-cli${exe}`), join(source, 'build', 'bin', 'Release', `whisper-cli${exe}`)].find(existsSync);

export interface WhisperLocation {
  dir?: string;              // Default whisperDir()
  version?: string;          // Default WHISPER_VERSION
}

// The whisper.cpp program to run, if there is one: WHISPER_CPP_PATH, one built by installWhisper(), or
// whisper-cli on the PATH.
export function findWhisper({ dir = whisperDir(), version = WHISPER_VERSION }: WhisperLocation = {}): string | undefined {
  if (process.env.WHISPER_CPP_PATH) return process.env.WHISPER_CPP_PATH;
  const built = binaryIn(sourceDir(dir, version));
  if (built) return built;
  const onPath = spawnSync(`whisper-cli${exe}`, ['--help'], { stdio: 'ignore', timeout: 10_000 });
  return onPath.error ? undefined : `whisper-cli${exe}`;
}

export interface InstallOptions extends WhisperLocation {
  log?: Logger;
  signal?: AbortSignal;
  jobs?: number;             // compile jobs at once. Default: the number of processors
  // Extra CMake options, such as ['-DGGML_CUDA=1'] for NVIDIA GPUs or ['-DGGML_VULKAN=1']
  cmake?: string[];
}

// Runs a program, keeping the end of what it prints for an error message. `onLine` sees each line it prints.
function run(command: string, args: readonly string[], { cwd, signal, onLine, what }: { cwd?: string; signal?: AbortSignal; onLine?: (line: string) => void; what: string }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '', partial = '';
    const read = (chunk: Buffer) => {
      const text = chunk.toString();
      tail = (tail + text).slice(-4000);
      if (!onLine) return;
      const lines = (partial + text).split(/\r?\n|\r/);
      partial = lines.pop() ?? '';
      lines.forEach(onLine);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', error => reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new TenvideoError(`${what}: ${command} was not found`) : error));
    child.on('close', code => {
      if (code === 0) resolve();
      else reject(new TenvideoError(`${what} failed (exit ${code}):\n${tail.trim().split('\n').slice(-15).join('\n')}`));
    });
  });
}

const has = (command: string, args = ['--version']) => !spawnSync(command, args, { stdio: 'ignore', timeout: 10_000 }).error;

// Fetches whisper.cpp at WHISPER_VERSION and builds its command-line program. Returns the program's path; does
// nothing but that when it is already built.
export async function installWhisper({ dir = whisperDir(), version = WHISPER_VERSION, log = silentLogger, signal, jobs = availableParallelism(), cmake = [] }: InstallOptions = {}): Promise<string> {
  const source = sourceDir(dir, version);
  const built = binaryIn(source);
  if (built) return built;

  // what building needs, said all at once
  const missing: string[] = [];
  if (!has('git')) missing.push('git');
  if (!has('cmake')) missing.push('CMake (3.14 or later)');
  if (process.platform !== 'win32' && !(process.env.CXX && has(process.env.CXX)) && !has('c++') && !has('g++') && !has('clang++'))
    missing.push('a C++ compiler (g++ or clang++)');
  if (missing.length) {
    const how = process.platform === 'darwin' ? 'On macOS: xcode-select --install, then brew install cmake.'
      : process.platform === 'win32' ? 'On Windows: install Git, CMake and Visual Studio with "Desktop development with C++".'
      : 'On Debian or Ubuntu: sudo apt-get install git cmake g++ make.';
    const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0];
    throw new TenvideoError(`Building whisper.cpp needs ${list}, which ${missing.length === 1 ? 'is' : 'are'} not installed. ${how} Or build whisper.cpp yourself and set WHISPER_CPP_PATH to its whisper-cli.`);
  }

  // (built in a folder of its own and moved into place when done, so a build that stops half way is not taken
  // for a finished one; linked statically, so the program does not look for its libraries where it was built)
  const building = `${source}.building`;
  rmSync(building, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  log.info(`Building whisper.cpp ${version} in ${source} (once; this takes a few minutes)`);
  await run('git', ['clone', '--quiet', '--depth', '1', '--branch', `v${version}`, WHISPER_REPOSITORY, building], { signal, what: `fetching whisper.cpp ${version}` });
  await run('cmake', ['-S', building, '-B', join(building, 'build'), '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_EXAMPLES=ON', ...cmake], { signal, what: 'configuring whisper.cpp' });
  await run('cmake', ['--build', join(building, 'build'), '--config', 'Release', '--target', 'whisper-cli', '-j', String(jobs)], {
    signal, what: 'building whisper.cpp',
    onLine: line => { const done = line.match(/^\[\s*(\d+)%\]/); if (done) log.progress('building whisper.cpp', Number(done[1]), 100); }
  });
  renameSync(building, source);
  const binary = binaryIn(source);
  if (!binary) throw new TenvideoError(`whisper.cpp was built in ${source}, but its whisper-cli program is not where it should be (build/bin)`);
  return binary;
}

export interface ModelOptions extends WhisperLocation {
  log?: Logger;
  signal?: AbortSignal;
}

// The path to a model, downloaded from whisper.cpp's models on Hugging Face the first time. A path to a .bin
// file of your own is used as it is.
export async function whisperModel(model: WhisperModel = 'base.en', { dir = whisperDir(), log = silentLogger, signal }: ModelOptions = {}): Promise<string> {
  if (model.endsWith('.bin')) {
    if (!existsSync(model)) throw new TenvideoError(`the whisper model ${model} does not exist`);
    return model;
  }
  if (!/^[\w.-]+$/.test(model)) throw new TenvideoError(`"${model}" is not a whisper model name. Use one of ${WHISPER_MODELS.join(', ')}, or a path to a .bin file.`);
  const file = join(dir, 'models', `ggml-${model}.bin`);
  if (existsSync(file)) return file;
  mkdirSync(join(dir, 'models'), { recursive: true });
  const url = `${process.env.TENVIDEO_WHISPER_MODELS || MODELS}/ggml-${model}.bin`;
  let reply: Response;
  try { reply = await fetch(url, { signal, headers: { 'User-Agent': 'tenvideo-captions' } }); }
  catch (error) { throw new TenvideoError(`could not download the whisper model ${model} from ${url}: ${(error as Error).message}`); }
  if (reply.status === 404) throw new TenvideoError(`there is no whisper model called "${model}". Use one of ${WHISPER_MODELS.join(', ')} (or a quantized one, such as base.en-q5_1).`);
  if (!reply.ok || !reply.body) throw new TenvideoError(`could not download the whisper model ${model} from ${url}: ${reply.status} ${reply.statusText}`);
  const total = Number(reply.headers.get('content-length')) || undefined;
  const part = `${file}.part`;
  let done = 0;
  const count = new Transform({
    transform(chunk: Buffer, _encoding, callback) { done += chunk.length; log.progress(`downloading ${model}`, Math.round(done / 1e6), total && Math.round(total / 1e6)); callback(null, chunk); }
  });
  try {
    await pipeline(Readable.fromWeb(reply.body as import('node:stream/web').ReadableStream), count, createWriteStream(part));
  } catch (error) {
    rmSync(part, { force: true });
    throw new TenvideoError(`downloading the whisper model ${model} stopped: ${(error as Error).message}`);
  }
  if (total && statSync(part).size !== total) { rmSync(part, { force: true }); throw new TenvideoError(`the whisper model ${model} did not download whole; try again`); }
  renameSync(part, file);
  return file;
}

export interface TranscribeOptions extends WhisperLocation {
  // 'whisper.cpp' (default) runs on this machine; 'openai' sends the sound to OpenAI (needs OPENAI_API_KEY)
  engine?: 'whisper.cpp' | 'openai';
  // whisper.cpp: a name from WHISPER_MODELS or a .bin file. Default 'base.en'. OpenAI: default 'whisper-1'
  model?: WhisperModel;
  // The language spoken, as a code ('en', 'de', 'ja'), or 'auto' to have it found. Default: 'en' for a .en
  // model, 'auto' otherwise
  language?: string;
  prompt?: string;           // text in the style of what is said, and names it should spell right
  translate?: boolean;       // into English. Default false
  threads?: number;          // whisper.cpp. Default: up to 8 processors
  // Fetch and build whisper.cpp and download the model when they are not there. Default true
  install?: boolean;
  cacheDir?: string;         // where transcripts are kept. Default: the render cache folder (.tenvideo)
  cache?: boolean;           // use and keep transcripts there. Default true
  annotations?: boolean;     // keep whisper's notes for what is not speech ([MUSIC]). Default false
  args?: string[];           // more arguments for whisper-cli
  apiKey?: string;           // OpenAI. Default: OPENAI_API_KEY
  log?: Logger;
  signal?: AbortSignal;
}

const hashFile = async (file: string): Promise<string> => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
};

// Speech in a sound or video file, as captions with word times
export async function transcribe(file: string, options: TranscribeOptions = {}): Promise<Caption[]> {
  const { engine = 'whisper.cpp', cacheDir = defaultCacheDir(), cache = true, log = silentLogger } = options;
  if (!existsSync(file)) throw new TenvideoError(`transcribe: ${file} does not exist`);
  const model = options.model ?? (engine === 'openai' ? 'whisper-1' : 'base.en');
  const language = options.language ?? (/\.en\b/.test(model) ? 'en' : 'auto');
  const settings = { FORMAT, engine, model: basename(model), language, prompt: options.prompt, translate: options.translate ?? false, annotations: options.annotations ?? false, args: options.args ?? [] };
  const key = createHash('sha256').update(await hashFile(file)).update(JSON.stringify(settings)).digest('hex').slice(0, 20);
  const stem = basename(file, extname(file)).replace(/[^\w.-]+/g, '-').slice(0, 40) || 'audio';
  const kept = join(cacheDir, 'captions', `${stem}-${key}.json`);
  if (cache && existsSync(kept)) {
    try { return JSON.parse(readFileSync(kept, 'utf8')) as Caption[]; } catch { /* (unreadable: made again) */ }
  }

  const began = Date.now();
  const result = engine === 'openai'
    ? await transcribeOpenAI(file, { model, language: language === 'auto' ? undefined : language, prompt: options.prompt, apiKey: options.apiKey, signal: options.signal, scratch: join(cacheDir, 'captions') })
    : await transcribeLocally(file, { ...options, model, language, workDir: join(cacheDir, 'captions'), key });
  if (cache) {
    mkdirSync(join(cacheDir, 'captions'), { recursive: true });
    writeFileSync(kept, JSON.stringify(result));
  }
  log.info(`Transcribed ${basename(file)} with ${engine === 'openai' ? `OpenAI ${model}` : `whisper.cpp ${basename(model)}`} in ${((Date.now() - began) / 1000).toFixed(1)} s`);
  return result;
}

async function transcribeLocally(file: string, options: TranscribeOptions & { model: WhisperModel; language: string; workDir: string; key: string }): Promise<Caption[]> {
  const { model, language, workDir, key, install = true, threads = Math.min(8, availableParallelism()), log = silentLogger, signal, args = [] } = options;
  const location = { dir: options.dir, version: options.version };
  let binary = findWhisper(location);
  if (!binary) {
    if (!install) throw new TenvideoError('whisper.cpp is not installed. Run installWhisper() from @tensorworks-net/tenvideo-captions, or set WHISPER_CPP_PATH to a whisper-cli you have built.');
    binary = await installWhisper({ ...location, log, signal });
  }
  if (!install && !model.endsWith('.bin') && !existsSync(join(location.dir ?? whisperDir(), 'models', `ggml-${model}.bin`)))
    throw new TenvideoError(`the whisper model ${model} has not been downloaded. Run whisperModel('${model}') from @tensorworks-net/tenvideo-captions.`);
  const modelFile = await whisperModel(model, { ...location, log, signal });

  // whisper.cpp reads 16 kHz mono WAV: anything FFmpeg can read is turned into that first
  mkdirSync(workDir, { recursive: true });
  const wav = join(workDir, `${key}.wav`), output = join(workDir, `${key}.whisper`);
  try {
    await runFfmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], `reading the sound of ${basename(file)}`).done;
    await run(binary, [
      '-m', modelFile, '-f', wav, '-l', language, '-t', String(threads),
      '-ojf', '-of', output, '-np', '-pp',
      ...(options.translate ? ['-tr'] : []), ...(options.prompt ? ['--prompt', options.prompt] : []), ...args
    ], {
      signal, what: `transcribing ${basename(file)} with whisper.cpp`,
      onLine: line => { const done = line.match(/progress\s*=\s*(\d+)%/); if (done) log.progress(`transcribing ${basename(file)}`, Number(done[1]), 100); }
    });
    // (read as Latin-1 so that characters whisper wrote a byte at a time survive: see fromWhisperCpp)
    const json = JSON.parse(readFileSync(`${output}.json`, 'latin1')) as WhisperCppJson;
    return fromWhisperCpp(json, { annotations: options.annotations });
  } finally {
    rmSync(wav, { force: true });
    rmSync(`${output}.json`, { force: true });
  }
}

// transcribe() as captions() input: done while the render prepares, kept in the render's cache folder
export const transcription = (file: string, options: Omit<TranscribeOptions, 'cacheDir' | 'log' | 'signal'> = {}) =>
  (context: PrepareContext): Promise<Caption[]> => transcribe(file, { ...options, cacheDir: context.cacheDir, log: context.log, signal: context.signal });
