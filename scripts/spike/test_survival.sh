#!/usr/bin/env bash
# Tests survival.sh verdict on generated heartbeat logs.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
t0=1000
now=$((t0 + 10900))
fail=0

expect() { # expect <PASS|FAIL> <name> <log>
  if out=$("$here/survival.sh" verdict "$3" "$t0" "$now"); then got=PASS; else got=FAIL; fi
  if [ "$got" = "$1" ]; then echo "ok   $2: $out"; else echo "FAIL $2: expected $1, got $out"; fail=1; fi
}

seq $((t0 + 30)) 60 $((t0 + 10890)) | awk '{print $1" A 10 com.grofers.customerapp"}' > "$tmp/clean"
expect PASS clean "$tmp/clean"

{ echo "500 A 10 com.grofers.customerapp"; cat "$tmp/clean"; } > "$tmp/stale"
expect FAIL stale-line "$tmp/stale"

head -100 "$tmp/clean" > "$tmp/died"
expect FAIL died-early "$tmp/died"

{ head -50 "$tmp/clean"; tail -n +51 "$tmp/clean" | sed 's/ A / B /'; } > "$tmp/restart"
expect FAIL restarted "$tmp/restart"

tail -n +3 "$tmp/clean" > "$tmp/latestart"
expect FAIL late-first-beat "$tmp/latestart"

: > "$tmp/empty"
expect FAIL empty "$tmp/empty"

if "$here/survival.sh" verdict "$tmp/clean" "$t0" $((t0 + 3600)) >/dev/null; then echo "FAIL short-run: expected FAIL"; fail=1; else echo "ok   short-run"; fi

rm -r "$tmp"
exit $fail
