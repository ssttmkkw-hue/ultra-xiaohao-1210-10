#!/bin/bash
# parallel screenshots: tools/shots.sh "<query>|out|extra args" ...
cd "$(dirname "$0")/.."
for a in "$@"; do IFS='|' read -r q o x <<<"$a"; (eval timeout 58 node tools/shot.mjs "'$q'" "shots/$o.png" --wait 1500 $x 2>&1 | grep -vE "saved|ReadPixels" | head -14) & done; wait
