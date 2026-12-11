"""Fill Prospects revenue from allowed public pages (spec docs/superpowers/specs/2026-12-11-revenue-lookup-design.md).

Run with the macOS system Python, which checks HTTPS certificates against the system's trust store:
    /usr/bin/python3 scripts/revenue/lookup.py             look up, then write through the bridge
    /usr/bin/python3 scripts/revenue/lookup.py --dry-run   look up and print only
Needs BRIDGE_URL and BRIDGE_SECRET in bridge/.env, like scripts/bridge/smoke.sh.
"""
import datetime
import json
import os
import sys
import urllib.request

import revenue as R

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def env(path):
    out = {}
    with open(path) as fh:
        for line in fh:
            k, _, v = line.strip().partition("=")
            if k and not k.startswith("#"):
                out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def bridge(url, secret, body):
    data = json.dumps(dict(body, secret=secret)).encode()
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    # Apps Script answers a POST with a redirect to the result; urllib follows it as a GET.
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read().decode())


def describe(e):
    last = "Rs %s Cr" % R.fmt(e["last"]) if e["last"] is not None else "-"
    return "Rs %s Cr FY%d, last year %s, funding %s, %s" % (R.fmt(e["latest"]), e["fy"], last, e["funding"] or "-",
                                                          e["source"])


def main(argv, call=None, look=R.lookup, today=None):
    unknown = [a for a in argv if a != "--dry-run"]
    if unknown:
        print("unknown argument(s): %s; usage: lookup.py [--dry-run]" % " ".join(unknown))
        return 2
    dry = "--dry-run" in argv
    if call is None:
        cfg = env(os.path.join(ROOT, "bridge", ".env"))
        call = lambda body: bridge(cfg["BRIDGE_URL"], cfg["BRIDGE_SECRET"], body)
    today = today or datetime.date.today()
    r = call({"op": "revenue"})
    if not r.get("ok"):
        print("bridge refused: %s" % json.dumps(r))
        return 1
    print("%d brand(s) to look up" % len(r["todo"]))
    fetcher = R.Fetcher()
    found, retry, misses = [], [], 0
    for brand in r["todo"]:
        fetcher.allow(R.MAX_PAGES)
        try:
            kind, info = look(fetcher.get, brand, today)
        except Exception as e:  # one brand's unexpected error must not lose the others' results
            kind, info = "retry", "unexpected %s: %s" % (type(e).__name__, e)
        if kind == "retry":
            retry.append(brand)
            print("RETRY  %s: %s" % (brand, info))
            continue
        found.append(info)
        if kind == "found":
            print("FOUND  %s: %s" % (brand, describe(info)))
        else:
            misses += 1
            if any(t.endswith("(page budget)") for t in fetcher.trail):  # owner, 2026-12-11: tell these apart
                info["source"] = info["source"][:-1] + "; page budget)"
            print("MISS   %s: %s" % (brand, "; ".join(fetcher.trail) or "no request"))
    if dry:
        print("dry run: nothing written")
    elif found:
        w = call({"op": "revenue", "found": found})
        if not w.get("ok"):
            print("bridge refused the write: %s" % json.dumps(w))
            return 1
        print("written: %s" % (", ".join(w["written"]) or "none"))
        for s in w["skipped"]:
            print("skipped %s: %s" % (s["brand"], s["reason"]))
    print("summary: %d found, %d not found, %d to retry%s" % (len(found) - misses, misses, len(retry),
                                                              " (%s)" % ", ".join(retry) if retry else ""))
    if fetcher.stopped:
        print("sites not asked again this run: %s" % ", ".join(sorted(fetcher.stopped)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
