#!/usr/bin/env bash
# Usage: scripts/spike/survival.sh start | check | verdict <log> <t0> <now>
# start: empty the tablet's heartbeat log and record T0 (tablet clock).
# check: after >= 3 h, pull the log and judge only this run. Exit 0 = PASS.
set -euo pipefail

dir=spike/dumps
dev=/sdcard/Android/data/com.shubhamkr.blowup/files

verdict() { # verdict <log> <t0> <now>
  awk -v t0="$2" -v now="$3" '
    BEGIN { p = t0 }
    $1 < t0 { stale++ }
    { if ($1 - p > 120) g++; p = $1; ids[$2] }
    END {
      if (now - p > 120) g++
      n = 0; for (i in ids) n++
      ok = (now - t0 >= 10800 && g == 0 && n == 1 && stale == 0)
      print NR " lines, " g+0 " gaps>120s, " n " instances, " stale+0 " stale: " (ok ? "PASS" : "FAIL")
      exit (ok ? 0 : 1)
    }' "$1"
}

case "${1:-}" in
  start)
    mkdir -p "$dir"
    adb shell rm -f "$dev/heartbeat.log"
    adb shell date +%s | tr -d '\r' > "$dir/survival-t0"
    echo "T0=$(cat "$dir/survival-t0"); run check after $(date -v+3H +%H:%M)"
    ;;
  check)
    t0=$(cat "$dir/survival-t0")
    now=$(adb shell date +%s | tr -d '\r')
    log="$dir/heartbeat-$t0.log"
    adb pull "$dev/heartbeat.log" "$log" >/dev/null || { echo "FAIL: no heartbeat.log on the tablet"; exit 1; }
    verdict "$log" "$t0" "$now"
    ;;
  verdict)
    verdict "$2" "$3" "$4"
    ;;
  *)
    echo "usage: $0 start | check | verdict <log> <t0> <now>"
    exit 2
    ;;
esac
