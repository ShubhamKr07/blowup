"""Check that every log COUNTIFS/SUMIFS/AVERAGEIFS on a sheet tab carries the
milestone 2 criteria right after its Platform pair.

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
    "Search Log": r"'Search Log'!\$G:\$G,(?:\"[^\"]*\"|\$?[A-Z]+\$?[0-9]+)",
}
SUFFIX = {
    "leaderboard": {"Availability Log": ',AV_IN,"Y"', "Search Log": ',SL_IN,"Y"'},
    "scorecard": {"Availability Log": ",AV_RUN,RUNSEL,AV_IN,AVGSEL",
                  "Search Log": ",SL_RUN,RUNSEL,SL_IN,AVGSEL"},
}


def col(i):
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def bad_cells(formulas, mode):
    """formulas: {address: formula}. Returns [(address, reason)]."""
    out = []
    for addr, f in formulas.items():
        for log, pat in PLATFORM.items():
            suffix = SUFFIX[mode][log]
            pairs = len(re.findall(pat, f))
            good = len(re.findall(pat + re.escape(suffix) + r"(?!" + re.escape(suffix) + ")", f))
            doubled = len(re.findall(re.escape(suffix + suffix), f))
            if pairs != good or doubled:
                out.append((addr, f"{log}: {pairs} platform pairs, {good} with suffix, {doubled} doubled"))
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
    ok = "=COUNTIFS('Availability Log'!$C:$C,$B6,'Availability Log'!$G:$G,\"*\",AV_IN,\"Y\",'Availability Log'!$I:$I,\"Y\")"
    missing = "=COUNTIFS('Search Log'!$C:$C,$B6,'Search Log'!$G:$G,\"*\",'Search Log'!$H:$H,\"Generic\")"
    doubled = "=COUNTIFS('Availability Log'!$G:$G,$A43,AV_IN,\"Y\",AV_IN,\"Y\")"
    res = dict(bad_cells({"A1": ok, "A2": missing, "A3": doubled}, "leaderboard"))
    assert "A1" not in res, res
    assert "A2" in res and "A3" in res, res
    sc = "=SUMIFS('Search Log'!$R:$R,'Search Log'!$G:$G,$A43,SL_RUN,RUNSEL,SL_IN,AVGSEL)"
    assert bad_cells({"B43": sc}, "scorecard") == []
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
    with_logs = sum(1 for f in fs.values() if "Log'!$G:$G" in f)
    print(f"{title}: {with_logs} cells with log formulas, {len(bad)} wrong")
    sys.exit(1 if bad else 0)
