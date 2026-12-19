#!/usr/bin/env bash
# Renders example films one after another, and says how each went. For a quick look at all of them, or for masters:
#
#   scripts/render-examples.sh                                   every film on the Labs page, as previews, to out/preview
#   scripts/render-examples.sh hello maps:routeFilm              only these
#   scripts/render-examples.sh maps 3d                           these scripts' whole films (their default exports)
#   OUT=out/masters ARGS="-f prores --scale 2" scripts/render-examples.sh
#   ARGS="--width 640 --crf 24" scripts/render-examples.sh 3d
#
# OUT   the folder the files go to (default out/preview)
# ARGS  what `tenvideo render` is given besides the file and -o (default --preview: half size, 30 fps at most)
# EXT   the files' extension (default mp4; mov for ProRes)
# A film is a script's name, or name:export for one of its other films (maps:routeFilm is `--comp routeFilm` of
# examples/maps.ts, written to <OUT>/maps.<EXT>). With no names, the films are the ones the Labs page shows: for a
# script that is a long showcase, the one film whose code is on the page, not the whole showcase.
# A film that fails does not stop the rest; the script ends with an error if any did. Each film's output is in
# <OUT>/<name>.log.
set -u
cd "$(dirname "$0")/.."
OUT=${OUT:-out/preview}
ARGS=${ARGS:---preview}
EXT=${EXT:-mp4}
names=("$@")
[ ${#names[@]} -eq 0 ] && names=(hello layers:mattesFilm transitions browser captions maps:routeFilm 3d:materialsFilm shaders:effectsFilm sketch:notes music visualizer custom:scanlinesFilm remix)
mkdir -p "$OUT"
failed=0
for film in "${names[@]}"; do
  name=${film%%:*}
  comp=()
  [ "$film" != "$name" ] && comp=(--comp "${film#*:}")
  started=$(date +%s)
  # shellcheck disable=SC2086 (ARGS is several words on purpose)
  if node --conditions=source packages/core/src/cli.ts render "examples/$name.ts" "${comp[@]}" -o "$OUT/$name.$EXT" $ARGS > "$OUT/$name.log" 2>&1; then
    echo "ok      $name  $(( $(date +%s) - started ))s  $(du -h "$OUT/$name.$EXT" | cut -f1)"
  else
    failed=$((failed + 1))
    echo "FAILED  $name  $(( $(date +%s) - started ))s  ($OUT/$name.log)"
  fi
done
[ $failed -eq 0 ]
