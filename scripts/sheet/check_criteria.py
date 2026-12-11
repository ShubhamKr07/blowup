"""Check that every log COUNTIFS/SUMIFS/AVERAGEIFS on a sheet tab carries the
milestone 2 criteria right after its Platform pair (Availability Log and All
Searches), and that no formula still reads 'Search Log'!.

Usage:
  python3 scripts/sheet/check_criteria.py DUMP.json "Leaderboard" leaderboard
  python3 scripts/sheet/check_criteria.py DUMP.json "Scorecard" scorecard
  python3 scripts/sheet/check_criteria.py --selftest

DUMP.json is a Google Sheets get_spreadsheet result (includeGridData, fields
sheets.properties.title + sheets.data.rowData.values.userEnteredValue +
startRow/startColumn), either raw or wrapped as {"content": {...}}.
Prints one line per cell whose Platform pairs are not all followed by the
expected suffix, then a summary; exits 1 if any cell is wrong.
"""
import json
import re
import sys

PLATFORM = {
    "Availability Log": r"'Availability Log'!\$G:\$G,(?:\"[^\"]*\"|\$?[A-Z]+\$?[0-9]+)",
    "All Searches": r"'All Searches'!\$G:\$G,(?:\"[^\"]*\"|\$?[A-Z]+\$?[0-9]+)",
}
SUFFIX = {
    "leaderboard": {"Availability Log": ",'Availability Log'!$T:$T,\"Y\"",
                    "All Searches": ",'All Searches'!$Y:$Y,\"Y\""},
    "scorecard": {"Availability Log": ",'Availability Log'!$Q:$Q,RUNSEL,'Availability Log'!$T:$T,AVGSEL",
                  "All Searches": ",'All Searches'!$V:$V,RUNSEL,'All Searches'!$Y:$Y,AVGSEL"},
}


def col(i):
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def calls(f):
    """Yield the argument text of every COUNTIFS/SUMIFS/AVERAGEIFS call in f."""
    for m in re.finditer(r"(?:COUNTIFS|SUMIFS|AVERAGEIFS)\(", f, re.I):
        depth, i = 1, m.end()
        while i < len(f) and depth:
            depth += {"(": 1, ")": -1}.get(f[i], 0)
            i += 1
        yield f[m.end():i - 1]


def bad_cells(formulas, mode):
    """formulas: {address: formula}. Returns [(address, reason)].

    Every aggregate call that references a log must carry, for each log it
    references, exactly one Platform pair (whole column $G:$G) followed by
    the mode's suffix. Calls with no Platform pair, a bounded or relative G
    range, a missing suffix or a doubled suffix all fail.
    """
    out = []
    for addr, f in formulas.items():
        if "'Search Log'!" in f:
            out.append((addr, "still reads 'Search Log'! (category searches now come from 'All Searches')"))
        for n, args in enumerate(calls(f), 1):
            for log, pat in PLATFORM.items():
                if f"'{log}'!" not in args:
                    continue
                suffix = SUFFIX[mode][log]
                pairs = len(re.findall(pat, args))
                good = len(re.findall(pat + re.escape(suffix) + r"(?!" + re.escape(suffix) + ")", args))
                if pairs != 1 or good != 1:
                    out.append((addr, f"call {n}, {log}: {pairs} platform pairs, {good} with suffix"))
    return out


def formulas_of(dump, title):
    content = dump.get("content", dump)
    out = {}
    for sh in content["sheets"]:
        if sh["properties"]["title"] != title:
            continue
        for blk in sh.get("data", []):
            r0, c0 = blk.get("startRow", 0), blk.get("startColumn", 0)
            for ri, row in enumerate(blk.get("rowData", [])):
                for ci, v in enumerate(row.get("values", [])):
                    f = v.get("userEnteredValue", {}).get("formulaValue")
                    if f:
                        out[f"{col(c0 + ci)}{r0 + ri + 1}"] = f
    return out


def selftest():
    ok = "=COUNTIFS('Availability Log'!$C:$C,$B6,'Availability Log'!$G:$G,\"*\",'Availability Log'!$T:$T,\"Y\",'Availability Log'!$I:$I,\"Y\")"
    missing = "=COUNTIFS('All Searches'!$C:$C,$B6,'All Searches'!$G:$G,\"*\",'All Searches'!$H:$H,\"Generic\")"
    doubled = "=COUNTIFS('Availability Log'!$G:$G,$A43,'Availability Log'!$T:$T,\"Y\",'Availability Log'!$T:$T,\"Y\")"
    no_platform = "=COUNTIFS('Availability Log'!$C:$C,$B6,'Availability Log'!$T:$T,\"Y\")"
    bounded = "=COUNTIFS('Availability Log'!$G$2:$G$5000,\"*\",'Availability Log'!$T:$T,\"Y\")"
    half = ok + "+COUNTIFS('Availability Log'!$C:$C,$B6,'Availability Log'!$G:$G,\"*\")"
    search_ok = "=COUNTIFS('All Searches'!$C:$C,$B6,'All Searches'!$G:$G,\"*\",'All Searches'!$Y:$Y,\"Y\",'All Searches'!$H:$H,\"Generic\")"
    old_log = "=COUNTIFS('Search Log'!$C:$C,$B6,'Search Log'!$G:$G,\"*\",'Search Log'!$Y:$Y,\"Y\",'Search Log'!$H:$H,\"Generic\")"
    old_ref = "=IF($B6=\"\",\"\",INDEX('Search Log'!$A:$A,2))"
    res = dict(bad_cells({"A1": ok, "A2": missing, "A3": doubled, "A4": no_platform,
                          "A5": bounded, "A6": half, "A7": search_ok, "A8": old_log,
                          "A9": old_ref}, "leaderboard"))
    for a in ("A1", "A7"):
        assert a not in res, (a, res)
    for a in ("A2", "A3", "A4", "A5", "A6", "A8", "A9"):
        assert a in res, (a, res)
    assert "Search Log" in res["A9"], res["A9"]
    sc = "=SUMIFS('All Searches'!$R:$R,'All Searches'!$G:$G,$A43,'All Searches'!$V:$V,RUNSEL,'All Searches'!$Y:$Y,AVGSEL)"
    assert bad_cells({"B43": sc}, "scorecard") == []
    sc_old = sc.replace("All Searches", "Search Log")
    assert [a for a, _ in bad_cells({"B43": sc_old}, "scorecard")] == ["B43"]
    print("selftest ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--selftest"]:
        selftest()
        sys.exit(0)
    path, title, mode = sys.argv[1:4]
    fs = formulas_of(json.load(open(path)), title)
    bad = bad_cells(fs, mode)
    for addr, why in bad:
        print(addr, why)
    with_logs = sum(1 for f in fs.values() if any(f"'{l}'!" in a for a in calls(f) for l in PLATFORM))
    print(f"{title}: {with_logs} cells with log aggregates, {len(bad)} wrong")
    sys.exit(1 if bad else 0)
