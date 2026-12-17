"""Seed Supabase's pins and keywords once from the Google Sheet.

Spec: docs/superpowers/specs/2026-12-18-supabase-data-design.md (section 4, Seeding). Run once by hand:
    .venv/bin/python scripts/supabase/seed_lists.py              # reads the sheet through the bridge; prints counts
    .venv/bin/python scripts/supabase/seed_lists.py --selftest   # offline
Copies the lists the sweep used from the sheet: PINs with Search checks = Y, and active generic keywords with no
prospect, each with category_rank = the order its category first appears in that keyword list. Top N is not seeded
(it is a schedule setting in config.json). Safe to run again (upsert). Uses scrape/supabase.env through the sweep's own Supabase call.
"""
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scrape"))
import scheduled_sweep as sweep  # noqa: E402

BRIDGE_ENV = ROOT / "bridge" / ".env"
UPSERT = {"Prefer": "resolution=merge-duplicates"}


def bridge_env():
    env = {}
    for line in BRIDGE_ENV.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            env[key.strip()] = value.strip().strip("'\"")
    return env


def load_sheet(post=httpx.post):
    """PINs (Search checks = Y) and sweep keywords, through the bridge setup op (read only), one entry each."""
    env = bridge_env()
    r = post(env["BRIDGE_URL"], json={"op": "setup", "secret": env["BRIDGE_SECRET"]},
             follow_redirects=True, timeout=90)
    d = r.json()
    if not d.get("ok"):
        raise RuntimeError(f"bridge setup failed: {d.get('error')} {d.get('details', '')}")

    def text(v):
        return "" if v is None else str(v).strip()

    def yes(v):
        return text(v).upper() == "Y"

    pins = {text(x["PIN code"]): {"pin": text(x["PIN code"]), "region": text(x["Region"]), "city": text(x["City"]),
                                  "area": text(x["Area"])}
            for x in d["regions"] if yes(x["Search checks? (Y/N)"])}
    keywords = {text(x["Keyword"]): {"keyword": text(x["Keyword"]), "category": text(x["Category"])}
                for x in d["keywords"]
                if yes(x["Active? (Y/N)"]) and text(x["Search type"]).lower() == "generic"
                and not text(x["Prospect (blank = all in category)"]) and text(x["Keyword"])}
    return {"pins": list(pins.values()), "keywords": list(keywords.values())}  # keywords in sheet order


def seed(lists):
    """Upsert the lists (every row searched / active); a keyword's category_rank is the order in which its
    category first appears in the sheet's keyword list. Returns the counts line."""
    ranks = {}
    for k in lists["keywords"]:
        ranks.setdefault(k["category"], len(ranks) + 1)
    sweep.supabase("POST", "pins?on_conflict=pin", [{**p, "search": True} for p in lists["pins"]], UPSERT)
    sweep.supabase("POST", "keywords?on_conflict=keyword",
                   [{**k, "category_rank": ranks[k["category"]], "active": True} for k in lists["keywords"]], UPSERT)
    return f"pins {len(lists['pins'])}, keywords {len(lists['keywords'])}, categories {len(ranks)}"


def selftest():
    import tempfile
    global BRIDGE_ENV

    class Reply:
        def __init__(self, d):
            self.d = d

        def json(self):
            return self.d

    region = {"Region": "Delhi NCR", "City": "New Delhi", "PIN code": 110017, "Area": "Saket",
              "Search checks? (Y/N)": "y"}
    generic = {"Active? (Y/N)": "Y", "Search type": "Generic", "Prospect (blank = all in category)": ""}
    payload = {"ok": True,
               "regions": [region, {**region, "PIN code": "110017"},
                           {"Region": "R", "City": "C", "PIN code": 1, "Area": "A", "Search checks? (Y/N)": "N"}],
               "keywords": [{"Keyword": 555, "Category": "Cat", "Active? (Y/N)": "Y", "Search type": "Generic",
                             "Prospect (blank = all in category)": None},
                            {"Keyword": "", "Category": "Cat", "Active? (Y/N)": "Y", "Search type": "Generic",
                             "Prospect (blank = all in category)": ""},
                            {"Keyword": "x", "Category": "Cat", "Active? (Y/N)": "Y", "Search type": "Branded",
                             "Prospect (blank = all in category)": ""},
                            {"Keyword": "zinc", "Category": "Other", **generic},
                            {"Keyword": "aloe", "Category": "Cat", **generic}]}
    with tempfile.TemporaryDirectory() as d:
        BRIDGE_ENV = Path(d) / "bridge.env"
        BRIDGE_ENV.write_text("BRIDGE_URL=https://example.invalid\nBRIDGE_SECRET=s\n", encoding="utf-8")
        lists = load_sheet(post=lambda *a, **k: Reply(payload))
        assert lists == {"pins": [{"pin": "110017", "region": "Delhi NCR", "city": "New Delhi", "area": "Saket"}],
                         "keywords": [{"keyword": "555", "category": "Cat"}, {"keyword": "zinc", "category": "Other"},
                                      {"keyword": "aloe", "category": "Cat"}]}
        try:
            load_sheet(post=lambda *a, **k: Reply({"ok": False, "error": "bad secret"}))
        except RuntimeError as exc:
            assert "bad secret" in str(exc)
        else:
            raise AssertionError("expected RuntimeError")
        sweep.SUPABASE_ENV = Path(d) / "supabase.env"
        sweep.SUPABASE_ENV.write_text("SUPABASE_URL=https://fake.supabase.co\nSUPABASE_SECRET_KEY=sb_secret_fake\n",
                                      encoding="utf-8")
        sweep.SUPABASE_ENV.chmod(0o600)
        fake = sweep.supabase_http = sweep._FakeSupabase()
        assert seed(lists) == "pins 1, keywords 3, categories 2"
        assert [c["path"] for c in fake.calls] == ["pins?on_conflict=pin", "keywords?on_conflict=keyword"]
        assert fake.calls[0]["body"] == [{"pin": "110017", "region": "Delhi NCR", "city": "New Delhi", "area": "Saket",
                                          "search": True}]
        assert fake.calls[1]["body"] == [  # category rank: order of the category's first keyword in the sheet
            {"keyword": "555", "category": "Cat", "category_rank": 1, "active": True},
            {"keyword": "zinc", "category": "Other", "category_rank": 2, "active": True},
            {"keyword": "aloe", "category": "Cat", "category_rank": 1, "active": True}]
        assert all(c["method"] == "POST" and c["headers"]["Prefer"] == "resolution=merge-duplicates"
                   for c in fake.calls)
    print("selftest passed")


if __name__ == "__main__":
    if sys.argv[1:] == ["--selftest"]:
        selftest()
    else:
        print(seed(load_sheet()))
