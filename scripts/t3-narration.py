"""Build the T3 Code voice track. Rendering the film never runs this script."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import textwrap
import wave

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'examples/assets/t3-tour'
CACHE = ROOT / '.tenvideo/kokoro'
EXPORT = ROOT / 'out/t3-code-narration'
FPS, RATE = 30, 24000
SAMPLES = RATE // FPS
script = json.loads((ASSETS / 'script.json').read_text())
voice, speed = script['voice'], script['speed']
engine = None


def wav(path, data):
    with wave.open(str(path), 'wb') as out:
        out.setparams((1, 2, RATE, 0, 'NONE', 'PCM'))
        out.writeframes(data)


def speech(text):
    # Cache only the spoken words. The same clip works after a cut or pause changes.
    global engine
    key = hashlib.sha256(json.dumps(['kokoro-v1.0', voice, speed, text]).encode()).hexdigest()
    path = CACHE / f'{key}.wav'
    if not path.exists():
        import numpy as np
        if engine is None:
            from kokoro_onnx import Kokoro
            models = Path(os.environ['KOKORO_DIR'])
            engine = Kokoro(str(models / 'kokoro-v1.0.onnx'), str(models / 'voices-v1.0.bin'))
        audio, rate = engine.create(text, voice=voice, speed=speed, lang='en-us', trim=False)
        assert rate == RATE
        # Retain a little room for soft consonants, and align the level of adjacent lines.
        voiced = np.flatnonzero(np.abs(audio) > 0.002)
        audio = audio[max(0, voiced[0] - 720):voiced[-1] + 2160].copy()
        ramp = np.linspace(0, 1, 120)
        audio[:120] *= ramp
        audio[-120:] *= ramp[::-1]
        audio *= min(0.117 / np.sqrt(np.mean(audio**2)), 0.86 / np.max(np.abs(audio)))
        wav(path, np.rint(audio * 32767).astype('<i2').tobytes())
    with wave.open(str(path), 'rb') as src:
        return src.readframes(src.getnframes())


def stamp(frame):
    ms = round(frame * 1000 / FPS)
    return f'{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}'


def build():
    CACHE.mkdir(parents=True, exist_ok=True)
    clips = EXPORT / 'clips'
    clips.mkdir(parents=True, exist_ok=True)
    track = bytearray(12 * SAMPLES * 2)
    cues, captions, lines = {}, [], []
    for n, (name, text, gap) in enumerate(script['lines'], 1):
        data = speech(text)
        start = len(track) // (2 * SAMPLES)
        track.extend(data)
        track.extend(bytes(-len(track) % (2 * SAMPLES)))
        end = len(track) // (2 * SAMPLES)
        track.extend(bytes(gap * 2 * SAMPLES))
        cues[name] = start
        wav(clips / f'{n:02}-{name}.wav', data)
        position = stamp(start)[3:].replace(',', '.')
        lines.append(f'[{position}]  {text}')
        captions.append(f'{n}\n{stamp(start)} --> {stamp(end)}\n{textwrap.fill(text, 48)}\n')
        print(f'{name:14} {start / FPS:6.2f} - {end / FPS:6.2f}', flush=True)
    wav(ASSETS / 'narration.wav', track)
    timing = {'fps': FPS, 'frames': len(track) // (2 * SAMPLES), 'cues': cues}
    (ASSETS / 'timing.json').write_text(json.dumps(timing, indent=2) + '\n')
    for name in ['script.json', 'narration.wav', 'timing.json']:
        shutil.copyfile(ASSETS / name, EXPORT / name)
    (EXPORT / 'script.txt').write_text(f"T3 Code\nKokoro · {voice} · English\n\n" + '\n\n'.join(lines) + '\n')
    (EXPORT / 't3-code-tour.srt').write_text('\n'.join(captions))


if __name__ == '__main__':
    build()
