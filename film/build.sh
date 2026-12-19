#!/bin/zsh
# Build the FloodSight demo film from the live app (dev server on :5179 must be running).
#   film/build.sh            render every take, mix, master, export
#   film/build.sh A C        re-render only takes A and C, then mix, master, export
#   film/build.sh mix        skip rendering: mix, master, export from the takes on disk
set -e
cd "$(dirname "$0")/.."
FF="$HOME/Documents/Codex/2026-11-28/use-my-three-socle-clips-socle/work/video_deps/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1"
URL="http://localhost:5179/?rec&film"
OUT=film/out
mkdir -p $OUT/takes
[ -x film/render ] || swiftc -O film/render.swift -o film/render
printf '{ "commits": %s, "since": "Dec 18" }\n' "$(git rev-list --count HEAD)" > film/meta.json

TAKES=(A B R C E)
if [ "$1" = "mix" ]; then TAKES=(); elif [ $# -gt 0 ]; then TAKES=("$@"); fi
for t in $TAKES; do
  echo "== take $t"
  ./film/render shot "$URL" $OUT/takes/$t.mp4 $t 60 > $OUT/takes/$t.log 2>&1 || { tail -5 $OUT/takes/$t.log; exit 1; }
  tail -1 $OUT/takes/$t.log
done

echo "== mix"
node film/audio/mix.cjs
# master: measure integrated loudness, bring it to -15 LUFS, limit true peaks at -1.8 dBTP
I=$("$FF" -hide_banner -i $OUT/mix.wav -af ebur128=framelog=quiet -f null - 2>&1 | awk '/Integrated loudness/{f=1} f&&/I:/{print $2; exit}')
G=$(python3 -c "print(round(-15.0 - ($I), 2))")
echo "mix at $I LUFS -> gain $G dB"
"$FF" -hide_banner -y -loglevel error -i $OUT/mix.wav -af "volume=${G}dB,alimiter=limit=0.81:attack=3:release=60:level=disabled" -ar 48000 -c:a pcm_s16le $OUT/master.wav
"$FF" -hide_banner -i $OUT/master.wav -af ebur128=peak=true:framelog=quiet -f null - 2>&1 | grep -E "^\s+(I|Peak):" | tr -s ' '

echo "== export"
printf "file 'takes/%s.mp4'\n" A B R C E > $OUT/concat.txt
"$FF" -hide_banner -y -loglevel error -f concat -safe 0 -i $OUT/concat.txt -i $OUT/master.wav \
  -map 0:v -map 1:a -c:v libx264 -preset slow -crf 16 -profile:v high -pix_fmt yuv420p -r 60 -g 30 -bf 2 \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
  -c:a aac -b:a 384k -ar 48000 -movflags +faststart -shortest $OUT/floodsight-genhacks.mp4
"$FF" -hide_banner -i $OUT/floodsight-genhacks.mp4 2>&1 | grep -E "Duration|Stream" | tr -s ' '
echo "done: $OUT/floodsight-genhacks.mp4  (captions: $OUT/captions.srt)"
