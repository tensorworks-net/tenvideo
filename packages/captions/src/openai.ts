// Transcription by OpenAI's API, for when whisper.cpp cannot be built or a larger model is wanted. The sound is
// made small first (16 kHz mono FLAC, about a megabyte a minute), since the API takes files of up to 25 MB.
//
//   const words = await transcribeOpenAI('talk.wav');                      OPENAI_API_KEY must be set
//   const words = await transcribe('talk.wav', { engine: 'openai' });     the same, cached (whisper.ts)
//
// Only the whisper-1 model gives word times (response_format verbose_json with timestamp_granularities), so it is
// the default. Untested against the live API in this package's tests: they have no key.
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { TenvideoError, runFfmpeg } from '@tensorworks-net/tenvideo';
import type { Caption } from './caption.ts';
import { fromOpenAI, type OpenAITranscription } from './transcripts.ts';

export interface OpenAIOptions {
  model?: string;            // Default 'whisper-1'
  language?: string;         // ISO 639-1 ('en'). Default: found by the API
  prompt?: string;           // text in the style of what is said, and names it should spell right
  apiKey?: string;           // Default: OPENAI_API_KEY
  baseUrl?: string;          // Default: OPENAI_BASE_URL, or https://api.openai.com/v1
  signal?: AbortSignal;
  scratch?: string;          // a folder for the small copy of the sound. Default: the system's temporary folder
}

const LIMIT = 25 * 1024 * 1024;

export async function transcribeOpenAI(file: string, { model = 'whisper-1', language, prompt, apiKey = process.env.OPENAI_API_KEY, baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1', signal, scratch = tmpdir() }: OpenAIOptions = {}): Promise<Caption[]> {
  if (!apiKey) throw new TenvideoError('Transcribing with OpenAI needs an API key: set OPENAI_API_KEY, or pass apiKey. To transcribe on this machine instead, leave engine as whisper.cpp.');
  mkdirSync(scratch, { recursive: true });
  const small = join(scratch, `${basename(file).replace(/[^\w.-]+/g, '-')}-${process.pid}-${Date.now()}.flac`);
  try {
    await runFfmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'flac', small], `reading the sound of ${basename(file)}`).done;
    if (statSync(small).size > LIMIT) throw new TenvideoError(`${basename(file)} is too long to send to OpenAI in one piece (more than 25 MB even as 16 kHz mono FLAC, about 25 minutes). Cut it into parts, transcribe each, and join them with mergeCaptions and shiftCaptions.`);
    const form = new FormData();
    form.append('file', new Blob([readFileSync(small)], { type: 'audio/flac' }), 'audio.flac');
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('timestamp_granularities[]', 'segment');
    if (language) form.append('language', language);
    if (prompt) form.append('prompt', prompt);
    let reply: Response;
    try { reply = await fetch(`${baseUrl.replace(/\/$/, '')}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal }); }
    catch (error) { throw new TenvideoError(`could not reach OpenAI to transcribe ${basename(file)}: ${(error as Error).message}`); }
    const body = await reply.text();
    if (!reply.ok) {
      let message = body;
      try { message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? body; } catch { /* (not JSON: the text as it is) */ }
      throw new TenvideoError(`OpenAI could not transcribe ${basename(file)} (${reply.status}): ${message.trim().slice(0, 500)}`);
    }
    return fromOpenAI(JSON.parse(body) as OpenAITranscription);
  } finally {
    rmSync(small, { force: true });
  }
}
