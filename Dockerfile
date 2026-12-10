# Everything Tenvideo needs to render, in one image: Node, FFmpeg, and Chromium for @tensorworks-net/tenvideo-browser and
# @tensorworks-net/tenvideo-shader (in a container shaders run on Chromium's software renderer).
# Renders made in this image come out the same on any machine, fonts included.
#
#   docker build -t tenvideo .
#   docker run --rm -v "$PWD":/work -w /work tenvideo npx tenvideo render my-video.ts
FROM mcr.microsoft.com/playwright:v1.65.1-noble

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-inter fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /work
