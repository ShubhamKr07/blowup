#!/usr/bin/env bash
# Usage: scripts/spike/cmd.sh <dump|type|click|scroll|act> [arg]
# Sends one command to ShelfService and waits for its result. Exit 0 only when status is ok.
set -euo pipefail

op=${1:?usage: cmd.sh <dump|type|click|scroll> [arg]}
arg=${2:-}
out=spike/dumps
dev=/sdcard/Android/data/com.shubhamkr.blowup/files/req

mkdir -p "$out"
mkdir "$out/.lock" 2>/dev/null || { echo "another command is running (remove $out/.lock if it is stale)"; exit 1; }
trap 'rmdir "$out/.lock"' EXIT

id=$(uuidgen | tr 'A-Z' 'a-z')
echo "$id"
# The argument travels as base64 (only A-Z a-z 0-9 + / =), so adb's remote shell can't mangle
# spaces, quotes or Unicode. An empty argument is sent as no extra at all.
extra=()
if [ -n "$arg" ]; then extra=(--es arg64 "$(printf '%s' "$arg" | base64 | tr -d '\n')"); fi
adb shell am broadcast -a com.shubhamkr.blowup.CMD -p com.shubhamkr.blowup \
  --es op "$op" --es id "$id" ${extra[@]+"${extra[@]}"} >/dev/null

res=""
for _ in $(seq 40); do
  res=$(adb shell cat "$dev/$id/result.json" 2>/dev/null) && break
  res=""
  sleep 0.25
done
[ -n "$res" ] || { echo "timeout: no result for $id"; exit 1; }

printf '%s\n' "$res" | tee "$out/$id.result.json"
status=$(printf '%s' "$res" | python3 -c 'import json, sys; print(json.load(sys.stdin)["status"])')
# Only an ok dump has a dump.json to pull.
if [ "$op" = dump ] && [ "$status" = ok ]; then adb pull "$dev/$id/dump.json" "$out/$id.json" >/dev/null; fi
adb exec-out screencap -p > "$out/$id.png"

[ "$status" = ok ]
