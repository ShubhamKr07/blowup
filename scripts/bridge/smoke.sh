#!/usr/bin/env bash
# Live smoke test for the sheet bridge. Uses only the test prospect, except the refresh step:
# it runs the real sweep-to-Prospects refresh (the same op as the daily trigger) on live data.
# Usage: scripts/bridge/smoke.sh [step]   steps: auth setup append resend invalid incomplete conflict refresh revenue all
set -uo pipefail   # no -e: every step runs and failures are counted, so cleanup always follows
cd "$(dirname "$0")/../.."
set -a; . bridge/.env; set +a
: "${BRIDGE_URL:?}"; : "${BRIDGE_SECRET:?}"
FIX="Test: Fixture Co (fictional)"
RID="2026-01-01 00:01"
RID2="${RID%:*}:59"
TS="$(TZ=Asia/Kolkata date +%Y-%m-%d\ %H:%M:%S)"

post() { curl -sSL -H 'Content-Type: application/json' --data-binary @- "$BRIDGE_URL"; }
call() { python3 -c 'import json,os,sys; b=json.loads(sys.argv[1]); b.setdefault("secret", os.environ["BRIDGE_SECRET"]); print(json.dumps(b))' "$1" | post; }
FAILFILE=$(mktemp)   # expect runs in a pipeline subshell (macOS bash 3.2), so failures go to a file
# expect WANT [written=N] [skipped=N] [setup]  -- exits non-zero on any mismatch; caller counts it
expect() {
  python3 -c '
import json, sys
raw = sys.stdin.read()
try: r = json.loads(raw)
except Exception: print("FAIL not JSON:", raw[:200]); sys.exit(1)
want, checks = sys.argv[1], sys.argv[2:]
got = r.get("error") or ("ok" if r.get("ok") else "?")
bad = [] if got == want else ["status " + got]
for c in checks:
    if c == "setup":
        if r.get("settings") != {"window": 30, "dailyCap": 100, "topN": 10}: bad.append("settings %s" % r.get("settings"))
        if any(h != "ok" for h in r.get("headers", {"-": "missing"}).values()): bad.append("headers %s" % r.get("headers"))
        if any(p.get("Brand") == "Test: Fixture Co (fictional)" for p in r.get("prospects", [])): bad.append("fixture listed")
        if not isinstance(r.get("today"), dict): bad.append("today missing")
    else:
        k, n = c.split("=")
        if len(r.get(k, [])) != int(n): bad.append("%s %d != %s" % (k, len(r.get(k, [])), n))
print("PASS" if not bad else "FAIL", want, bad, json.dumps({k: v for k, v in r.items() if k in ("written", "skipped", "details", "added", "updated", "warning", "todo")})[:300])
sys.exit(1 if bad else 0)' "$@" || echo x >> "$FAILFILE"
}
k() { printf '%s|%s|%s|%s|%s' "$1" Blinkit 110017 "$2" "$FIX"; }

AV=$(python3 - "$RID" "$TS" "$FIX" "$(k "$RID" 'Fixture Co Sunscreen SPF 50 50g')" "$(k "$RID" 'Fixture Co Face Wash 100ml')" <<'PY'
import json,sys
rid,ts,fix,k1,k2=sys.argv[1:]
print(json.dumps([[ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Fixture Co Sunscreen SPF 50 50g","Y","Y",299,349,"","smoke test",4.1,120,rid,k1],
                  [ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Fixture Co Face Wash 100ml","N","","","","","smoke test","","",rid,k2]]))
PY
)
CAL=$(python3 - "$RID" "$TS" "$FIX" "$(k "$RID" 'Test Rival Sunscreen 50g (fictional)')" <<'PY'
import json,sys
rid,ts,fix,k1=sys.argv[1:]
print(json.dumps([[ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Test Rival Sunscreen 50g (fictional)","Y","N","","","","smoke test","","","Test Rival (fictional)",rid,k1]]))
PY
)
SL=$(python3 - "$RID" "$TS" "$FIX" "$(k "$RID" 'sunscreen')" "$(k "$RID" 'fixture co')" <<'PY'
import json,sys
rid,ts,fix,k1,k2=sys.argv[1:]
print(json.dumps([[ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Generic","sunscreen",2,1,0,3,"Test Rival (fictional)","Y","smoke test","Medium",rid,k1],
                  [ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Own brand","fixture co",1,2,0,1,"Fixture Co","N","smoke test","",rid,k2]]))
PY
)
RUN=$(python3 -c 'import json,sys; print(json.dumps([[sys.argv[1],sys.argv[2],"Delhi NCR",6,5,0,"Partial"]]))' "$RID" "$FIX")

app() { call "{\"op\":\"append\",\"tab\":\"$1\",\"rows\":$2}"; }
step="${1:-all}"
run() { [ "$step" = all ] || [ "$step" = "$1" ]; }

if run auth;  then echo '{"secret":"wrong-secret-wrong-secret-wrong-secret","op":"setup"}' | post | expect unauthorized; fi
if run setup; then call '{"op":"setup"}' | expect ok setup; fi
if run append; then
  app "Availability Log" "$AV" | expect ok written=2 skipped=0
  app "Competitor Availability Log" "$CAL" | expect ok written=1 skipped=0
  app "Search Log" "$SL" | expect ok written=2 skipped=0
  app "Runs" "$RUN" | expect ok written=1 skipped=0
fi
if run resend; then
  app "Availability Log" "$AV" | expect ok written=0 skipped=2
  app "Competitor Availability Log" "$CAL" | expect ok written=0 skipped=1
  app "Search Log" "$SL" | expect ok written=0 skipped=2
  app "Runs" "$RUN" | expect ok written=0 skipped=1
fi
if run invalid; then
  BAD=$(echo "$AV" | python3 -c 'import json,sys; r=json.load(sys.stdin); r[0][10]="Rs 299"; print(json.dumps(r))')
  app "Availability Log" "$BAD" | expect invalid_rows
fi
if run incomplete; then
  app "Runs" "$(python3 -c 'import json,sys; print(json.dumps([[sys.argv[1],sys.argv[2],"Delhi NCR",4,4,0,"Complete"]]))' "$RID2" "$FIX")" | expect incomplete_run
fi
if run conflict; then
  app "Runs" "$(python3 -c 'import json,sys; print(json.dumps([[sys.argv[1],sys.argv[2],"Delhi NCR",6,4,0,"Partial"]]))' "$RID" "$FIX")" | expect conflict
fi
if run refresh; then
  call '{"op":"refresh"}' | expect ok
  call '{"op":"refresh"}' | expect ok added=0 updated=0   # idempotent: the second run changes nothing
fi
if run revenue; then
  # Read-only: todo never lists the Test row, and an entry for it is refused, so nothing is written.
  call '{"op":"revenue"}' | expect ok
  call "{\"op\":\"revenue\",\"found\":[{\"brand\":\"$FIX\",\"latest\":null,\"source\":\"Not found: smoke\"}]}" | expect ok written=0 skipped=1
fi
FAILS=$(wc -l < "$FAILFILE" | tr -d ' '); rm -f "$FAILFILE"
echo "run id: $RID; failures: $FAILS"
exit $(( FAILS > 0 ))
