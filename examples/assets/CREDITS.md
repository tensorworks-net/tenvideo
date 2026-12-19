# What is in this folder, and whose it is

- `Fox.glb`: the Fox from Khronos's glTF Sample Assets (https://github.com/KhronosGroup/glTF-Sample-Assets, Models/Fox).
  The model is by PixelMannen, in the public domain (CC0 1.0). Its rigging and animation are by tomkranis, and its
  conversion to glTF by @AsoboStudio and @scurest: both under Creative Commons Attribution 4.0
  (https://creativecommons.org/licenses/by/4.0/). It is here unchanged.
- `burst.json`: made for these examples; under the project's own license.
- `speech.m4a`: a voice made for these examples with the eSpeak NG speech synthesizer (`espeak-ng -v en-us -s 150`),
  and `speech.json`, what whisper.cpp's tiny.en model heard in it; both under the project's own license.
- `t3-tour/narration.wav` was synthesized locally from the original script in `t3-tour/script.json`
  with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) v1.0, using the `af_heart` voice
  and [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx). The tour uses Inter from Google Fonts.
- `skater.webm`: "2025 Skate America Jason Brown 3A" by FloweringDagwood, from Wikimedia Commons
  (https://commons.wikimedia.org/wiki/File:2025_Skate_America_Jason_Brown_3A.webm), under Creative Commons Attribution
  4.0 (https://creativecommons.org/licenses/by/4.0/). Changed: scaled down to 1280×720 and encoded again.
  `skater.track` is the skater's outline in every frame of it, made for these examples by `track.ts` with SAM 2.1
  (base+), and his alpha matte, made by the same call with MatAnyone 2 (a model whose code and weights are under the
  S-Lab License 1.0, for non-commercial use); the file is under the project's own license.

- `tensorworks-dark.svg` is the Tensorworks wordmark for dark backgrounds, from the Tensorworks media kit. The cinematic credits use its vector paths to animate a silver cube above the wordmark and Labs label.
