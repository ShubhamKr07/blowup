# Supabase Data (Part 1 of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The scheduled sweep reads its PIN and keyword lists from a new Supabase project (`blinkit-data`, Mumbai) and pushes every run, record and rows, to it in one all-or-nothing call; `runs.jsonl` stays the source of truth for what still needs pushing; the portal shows unpushed runs and runs with missing files and can retry a push.

**Architecture:** `raw_response_model.py` gets one dict, `DB_COLUMNS`, mapping each CSV header to its database column and type (`COLUMNS` becomes its key list), plus `db_row()` for the type conversion. `scheduled_sweep.py` gets the Supabase REST helper (`supabase()`, key from `scrape/supabase.env`, mode `600` enforced), `get_lists()` (replaces `get_sheet()`, falls back to `scrape/sweeps/lists.json`), and the push (`push()`, `push_runs()`, `unpushed()`; called after every run, up to 5 per tick, and by `--push` / `--push --run`). `run()` drops duplicate rows (same PIN, keyword, slot) before writing files and counts them in the record. Top N becomes a schedule setting in `config.json`. The schema lives in `supabase/migrations/0001_init.sql` (tables, indexes, RLS on with no policies, `push_run()`); `scripts/supabase/seed_lists.py` copies the lists from the sheet once (the bridge read moves there). The portal reads lists through `get_lists`, marks runs, and adds `POST /schedule/push`.

**Tech Stack:** Python 3.14 (`.venv`), stdlib plus `httpx` (already installed), Supabase (Postgres 15+, PostgREST at `/rest/v1`), the existing stdlib HTTP portal, the Supabase connector (MCP) for project creation, migration and SQL checks.

**Spec:** `docs/superpowers/specs/2026-12-18-supabase-data-design.md`

## Global Constraints

- Run all Python with `/Users/shubhamkr/blowup/.venv/bin/python`. All commands run from `/Users/shubhamkr/blowup`.
- No new dependencies: stdlib and `httpx` only. Supabase is reached over its REST API only: `/rest/v1/<table>` and `/rest/v1/rpc/push_run`, with headers `apikey: <secret key>` and `Authorization: Bearer <secret key>`. No Supabase client library.
- No network in any selftest: `selftest()` points `SUPABASE_ENV` at a missing file and `supabase_http` at a function that raises `httpx.ConnectError`; tests that need Supabase use `_FakeSupabase`.
- Spec values, verbatim (section 3):
  - `pins`: `pin text primary key`, `region text`, `city text`, `area text`, `search boolean not null default true`.
  - `keywords`: `keyword text primary key`, `category text`, `category_rank int` (the category's place in the rotation order), `active boolean not null default true`.
  - `runs`: `run_id text primary key` (`YYYY-MM-DD_HHMMSS`), `started_at timestamptz`, `ended_at timestamptz`, `keywords text[]`, `pins int`, `rows int`, `status text check (status in ('done','capped','blocked','partial','error'))`, `blinkit_requests int`, `nominatim_requests int`, `errors int`, `left_out jsonb`, `error text`, `duplicates_dropped int not null default 0`, `files_missing boolean not null default false`, `pushed_at timestamptz` (set only by `push_run`, when the run and all its rows are in).
  - `results`: one row per product slot. `run_id text not null references runs on delete cascade`, then one column per entry of `raw_response_model.COLUMNS` in snake_case. `observed_at timestamptz` (from "Timestamp"; the push sends it with an explicit `+05:30` offset, so the database never guesses a zone), `slot int`, prices, discounts, rating and inventory as `numeric`/`int`, the Y/N columns as `boolean`, everything else `text`. Empty strings become null. Primary key `(run_id, pin_code, keyword, slot)`.
  - Function `push_run(run jsonb, rows jsonb) returns int`: in one transaction, refuses the whole call before any write if any row's `run_id` is not the run's (a missing one counts as different), then upserts the `runs` row, deletes that run's `results`, inserts the given rows, sets `pushed_at = now()`, and returns the row count. Either the run and all its rows are in, or nothing changed. `execute` is revoked from `anon` and `authenticated`; only the secret key can call it.
  - Indexes: `results (keyword, observed_at)`, `results (brand)`, `results (pin_code)`.
  - Row level security is on for every table with no policies.
- Spec values, verbatim (section 4):
  - `get_lists(fresh)` replaces `get_sheet(fresh)` and returns the same shape (`pins`, `keywords`, `top_n`, `loaded`): pins with `search = true`, keywords with `active = true` in rotation order (`order=category_rank,keyword`), and `top_n` from the schedule settings in `scrape/sweeps/config.json` (not from Supabase). The keyword cursor keeps counting from where it is. Saved as `scrape/sweeps/lists.json`; any failure (network, paused project, bad reply) falls back to that saved copy, and with no copy the run fails to start as today (an `error` record). `load_sheet`, `bridge_env` and `sheet.json` leave the sweep.
  - Duplicate rows: more than one row for the same PIN code, keyword and slot in a run: `run()` keeps the first and drops the rest before it writes any file. The `runs.jsonl` record gets `duplicates_dropped` (0 normally; an older line without it counts as 0); `sweep.log` gets one line `Run <id>: dropped N duplicate rows` only when N > 0; the count goes to `runs.duplicates_dropped`.
  - After a run writes its files and its `runs.jsonl` line, it makes one call to `push_run` with the run record and all its rows. A failed push is logged and never changes the run's status, the breaker or the daily ceiling.
  - `runs.jsonl` is the source of truth: a run needs pushing when its ID is in `runs.jsonl` but not in `pushed` in state (a list of run IDs, changed under the state lock, added to only after `push_run` succeeds).
  - Every tick, after its own decision, pushes up to **5** unpushed runs, **oldest first**. `--push` does the same by hand, with no limit, and prints one line per run.
  - Runs with status `error` have no rows file by design; they are pushed with their record and no rows, never flagged.
  - Any other run whose `runs/<run_id>.json` is gone or unreadable: `push_run` is called with the run record, no rows and `files_missing = true`; the run counts as pushed and ticks never send it again; its ID is kept in `files_missing` in state; `sweep.log` gets one line when first found: `Run <id>: rows file missing; pushed as files_missing`.
  - Manual retry: `scheduled_sweep.py --push --run <run_id>` or the portal's **Retry push** button. Rows file back: `push_run` replaces the rows, clears `files_missing` in Supabase and in state. Still missing: prints `Rows file still missing; nothing changed` and changes nothing.
  - Key custody: `scrape/supabase.env` (URL + secret key), git-ignored, mode `600`; the sweep refuses to push if the file is readable by others, with a message saying how to fix it. The key never appears in portal pages or replies, logs, `runs.jsonl`, error messages or the repo; errors name the file, never its contents. 401/403 from Supabase logs `Supabase key missing or rejected: check scrape/supabase.env`; runs continue.
  - Seeding: `scripts/supabase/seed_lists.py` reads today's lists from the sheet once through the bridge and upserts `pins` and `keywords`; `category_rank` is the order in which a keyword's category first appears in the sheet's sweep keyword list (today: Beauty & personal care 1, Health & supplements 2, Healthy & premium food 3, Functional beverages 4, Baby care 5, Pet care 6, Home & cleaning 7, Electronics accessories 8, Sexual wellness 9). Top N is not seeded. Prints counts only.
- Spec values, verbatim (section 5): **Top N** (1 to 50, default 10) is a number field in the Schedule settings, saved in `config.json` next to `keywords_per_run`. Schedule section checklists come from `get_lists`; keyword groups follow `category_rank`; "Reload from sheet" becomes **"Reload lists"** (`POST /schedule/reload` reads Supabase and saves `lists.json`). Runs table: **"not pushed"** (grey) while waiting, **"files missing"** (red, no download), and a small note **"N duplicates dropped"** when `duplicates_dropped` > 0. **Retry push** calls `POST /schedule/push` with `{"run_id": …}` (JSON, behind the portal password); the portal checks the ID against the run ID pattern and `runs.jsonl` (400 otherwise), calls the same push function as `--push --run`, and shows `Pushed: N rows`, `Rows file still missing; nothing changed`, or the push error. A second click while one is going gets **`push already in progress`**.
- Unchanged: everything in the 2026-12-17 sweep spec (locks, ceiling, breaker, block rules, day planning, the rotation cursor; only the keyword order changes) and the portal's manual search and downloads.
- Claude never reads, prints or edits the secret key. Only the owner writes `scrape/supabase.env`. Checks print only whether the file exists, its mode, and a count of filled lines. Never read `bridge/.env` (the seed script reads it when run; nobody opens it).
- Live Blinkit requests: at most one real run (1 keyword, 3 PINs), in Task 6 only. No Supabase, Blinkit, Nominatim or bridge contact in Tasks 1 to 5.
- The launchd job ticks the working copy of `scrape/scheduled_sweep.py` every 15 minutes. The schedule stays **off** (as it is now) until Task 6 ends; ticks only print `off` and, from Task 3 on, a push-failed line while `scrape/supabase.env` does not exist.
- Project rule (CLAUDE.md): invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code; `ponytail:ponytail-review` on the review pass.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Owner decisions (2026-12-18, also in the spec)

- Four tables: no `settings` table. Top N is a schedule setting in `config.json` (`DEFAULT_CONFIG` `top_n` 10, range 1 to 50, a number field in the portal). `get_lists` keeps its shape; its `top_n` comes from the config.
- Keyword rotation order: by category in the portal's current order, then A to Z inside each category, stored as `keywords.category_rank` (seeded from the order categories first appear in the sheet). The cursor keeps counting, so the first run after the switch picks up at the same index in the new order.
- Duplicate rows in a run (same PIN code, keyword, slot): the first is kept, the rest dropped in `run()` before any file is written, logged once, and counted in `duplicates_dropped` (record, `runs` table, portal note).

## Decisions this plan makes where the spec is silent (flag to owner)

- `push_run` also revokes `execute` from `public`: Postgres grants it to `public` by default, so revoking only from `anon` and `authenticated` would leave both able to call it. `service_role` gets an explicit grant.
- A push batch (tick, `--push`) stops at the first "Supabase can't be used" failure (unreachable, HTTP 5xx including a paused project, 401/403, key file missing or open to others): the rest would fail the same way. Any other failed push (e.g. a row Supabase refuses) is logged and the batch goes on, so one bad run never holds back the others. Such a run is retried (and logged) every tick until fixed.
- The mode-`600` check guards list reads too (same key). A refused file means lists come from `lists.json`.
- Seeding copies exactly the rows the sweep used from the sheet (PINs with Search checks = Y, active generic keywords with no prospect), all with `search` / `active` = true; a PIN or keyword listed twice is stored once.
- A run's `rows` and `pins` in `runs` keep the `runs.jsonl` counts even when `files_missing` is true (then `results` has none of its rows).
- The `POST /schedule/push` 400 check is an offline in-process portal check (Task 5 Step 6), not part of `--selftest`: the portal is a separate module. `--selftest` covers the same validation inside `push()`.
- Spec live tests 4 and 5 share the one real Blinkit run: it is made with a wrong key (test 5), pushed after the key is restored, then pushed again (test 4).

Overkill check: the plan adds no client library, no queue, no new file beyond the migration, its check script and the seed script; the push reuses `runs.jsonl` and the existing state lock. No simpler design meets the spec's all-or-nothing push and crash recovery.

## Not covered (known limits, owner decision)

- A portal Retry push and a manual `--push` at the same second could race (both send the same run; `push_run` replaces the rows, so the result is the same). Ticks never push `files_missing` runs, so the portal and ticks do not overlap.

## File map

| File | Change | Responsibility |
|---|---|---|
| `scrape/raw_response_model.py` | modify | `DB_COLUMNS` (header → column, type), `COLUMNS = list(DB_COLUMNS)`, `db_row()` |
| `scrape/scheduled_sweep.py` | modify | Top N setting, key file, `supabase()`, `get_lists()`, duplicate drop, push, retry, `--push [--run]`, selftests |
| `blinkit_portal/portal.py` | modify | Top N field, lists from `get_lists`, Reload lists, run marks and duplicates note, Retry push, `POST /schedule/push` |
| `supabase/migrations/0001_init.sql` | create | tables, indexes, RLS, `push_run` (with run-ID guard), grants |
| `supabase/tests/push_run_checks.sql` | create | rerunnable database checks of `push_run` (spec test 8), run through the connector |
| `scripts/supabase/seed_lists.py` | create | one-time copy of the sheet's lists into Supabase (bridge read moves here) |
| `.gitignore` | modify | ignore `scrape/supabase.env` |

---

### Task 1: Database column map next to COLUMNS

**Files:**
- Modify: `scrape/raw_response_model.py` (imports, the `COLUMNS` list, new `db_row()` after `write_csv()`)
- Modify: `scrape/scheduled_sweep.py` (import line, new `_t_db_row`)

**Interfaces:**
- Consumes: nothing new.
- Produces (module `raw_response_model`):
  - `DB_COLUMNS: dict[str, tuple[str, str]]`: sheet header → (results column, kind), kind one of `"text"`, `"int"`, `"numeric"`, `"bool"`, `"timestamptz"`; insertion order = CSV order. `"Run ID"` maps to `run_id`.
  - `COLUMNS = list(DB_COLUMNS)` (same 51 headers, same order as before).
  - `db_row(row: dict) -> (dict, list[str])`: one database row keyed by column name, and the headers whose cells did not fit their type (sent as null). Empty string or missing → `None`; `"Y"`/`"N"` → `True`/`False`; numbers checked finite (`int` must be whole); "Timestamp" `YYYY-MM-DD HH:MM:SS` → `YYYY-MM-DDTHH:MM:SS+05:30`; non-string text values → JSON text.

- [ ] **Step 1: Write the failing test**

In `scrape/scheduled_sweep.py`, replace:

```python
from raw_response_model import extract_rows, write_csv
```

with:

```python
from raw_response_model import COLUMNS, DB_COLUMNS, db_row, extract_rows, write_csv
```

and add right after `_t_config_and_lock()` (before `_t_sheet()`):

```python
def _t_db_row():
    row = {h: "" for h in COLUMNS}
    row.update({"Timestamp": "2026-12-17 21:26:47", "Slot": "3", "Sponsored? (Y/N)": "Y", "In stock? (Y/N)": "N",
                "Selling price (Rs)": 464, "MRP (Rs)": "abc", "Rating": 4.7, "Discount (%)": 14.86,
                "Inventory units": 2, "Product ID": 643311, "Brand": "Foxtale", "Run ID": "2026-12-17_212641"})
    db, bad = db_row(row)
    assert db["observed_at"] == "2026-12-17T21:26:47+05:30" and db["slot"] == 3
    assert db["sponsored"] is True and db["in_stock"] is False
    assert db["selling_price_rs"] == 464 and db["mrp_rs"] is None and bad == ["MRP (Rs)"]  # bad number -> null
    assert db["rating"] == 4.7 and db["discount_pct"] == 14.86 and db["inventory_units"] == 2
    assert db["product_id"] == "643311" and db["brand"] == "Foxtale" and db["run_id"] == "2026-12-17_212641"
    assert db["notes"] is None and db["category_l0"] is None and db["discount_rs"] is None  # empty -> null
    assert len(COLUMNS) == 51 and set(db) == {name for name, _ in DB_COLUMNS.values()} and len(db) == 51
    assert all(re.fullmatch(r"[a-z][a-z0-9_]*", name) for name in db)                       # snake_case
    for header, value in (("Rating", float("nan")), ("Inventory units", "2.5"), ("Sponsored? (Y/N)", "maybe"),
                          ("Timestamp", "17/12/2026 21:26")):
        db, bad = db_row({**row, header: value})
        assert db[DB_COLUMNS[header][0]] is None and set(bad) == {"MRP (Rs)", header}
    assert db_row({})[0]["observed_at"] is None and db_row({})[1] == []                      # missing -> null
```

- [ ] **Step 2: Run to see it fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: FAIL with `ImportError: cannot import name 'DB_COLUMNS' from 'raw_response_model'`.

- [ ] **Step 3: Implement the map**

In `scrape/raw_response_model.py`, add `import math` after `import json`, then replace the whole `COLUMNS = [ ... ]` assignment (from `COLUMNS = [` through its closing `]`) with:

```python
# One entry per column, in CSV order: sheet header -> (Supabase results column, type).
# COLUMNS is its key list, so the CSV, the JSON and the database never drift (spec 2026-12-18 section 3).
DB_COLUMNS = {
    "Timestamp": ("observed_at", "timestamptz"),
    "Source": ("source", "text"),
    "Keyword": ("keyword", "text"),
    "Region": ("region", "text"),
    "City": ("city", "text"),
    "PIN code": ("pin_code", "text"),
    "Platform": ("platform", "text"),
    "Category": ("category", "text"),
    "Area": ("area", "text"),
    "Slot": ("slot", "int"),
    "Product": ("product", "text"),
    "Size": ("size", "text"),
    "Selling price (Rs)": ("selling_price_rs", "numeric"),
    "MRP (Rs)": ("mrp_rs", "numeric"),
    "Sponsored? (Y/N)": ("sponsored", "bool"),
    "In stock? (Y/N)": ("in_stock", "bool"),
    "Brand": ("brand", "text"),
    "Matched alias": ("matched_alias", "text"),
    "Read": ("read", "text"),
    "Notes": ("notes", "text"),
    "Screenshot": ("screenshot", "text"),
    "Run ID": ("run_id", "text"),
    "Check key": ("check_key", "text"),
    "Product ID": ("product_id", "text"),
    "Merchant/store ID": ("merchant_store_id", "text"),
    "Merchant type": ("merchant_type", "text"),
    "ETA identifier": ("eta_identifier", "text"),
    "Product type": ("product_type", "text"),
    "Category L0": ("category_l0", "text"),
    "Category L1": ("category_l1", "text"),
    "Category L2": ("category_l2", "text"),
    "Rating": ("rating", "numeric"),
    "Offer": ("offer", "text"),
    "Offer type": ("offer_type", "text"),
    "Discount (Rs)": ("discount_rs", "numeric"),
    "Discount (%)": ("discount_pct", "numeric"),
    "Inventory units": ("inventory_units", "int"),
    "Inventory limit": ("inventory_limit", "int"),
    "Inventory text": ("inventory_text", "text"),
    "Currency": ("currency", "text"),
    "Badge": ("badge", "text"),
    "Product state": ("product_state", "text"),
    "Ad type": ("ad_type", "text"),
    "Ad campaign ID": ("ad_campaign_id", "text"),
    "Ad subcampaign ID": ("ad_subcampaign_id", "text"),
    "Ad cost ID": ("ad_cost_id", "text"),
    "Ad asset ID": ("ad_asset_id", "text"),
    "Widget type": ("widget_type", "text"),
    "Widget variation": ("widget_variation", "text"),
    "Product highlights ID": ("product_highlights_id", "text"),
    "Search result reason": ("search_result_reason", "text"),
}
COLUMNS = list(DB_COLUMNS)
```

Add after `write_csv()`:

```python
def _to_db(value, kind):
    """One non-empty cell as its database type; raises ValueError, KeyError or TypeError if it does not fit."""
    if kind == "text":
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    if kind == "bool":
        return {"Y": True, "N": False}[str(value).strip().upper()]
    if kind == "timestamptz":  # the extractor writes India time with no zone: say so, so the database never guesses
        return datetime.strptime(str(value).strip(), "%Y-%m-%d %H:%M:%S").isoformat() + "+05:30"
    number = float(value)
    if not math.isfinite(number) or (kind == "int" and not number.is_integer()):
        raise ValueError(value)
    if kind == "int":
        return int(number)
    return value if isinstance(value, (int, float)) else number


def db_row(row):
    """(row for the Supabase results table, headers whose cells did not fit their type and were sent as null).
    Empty cells become null."""
    out, bad = {}, []
    for header, (name, kind) in DB_COLUMNS.items():
        value = row.get(header)
        if value is None or value == "":
            out[name] = None
            continue
        try:
            out[name] = _to_db(value, kind)
        except (ValueError, KeyError, TypeError):
            out[name] = None
            bad.append(header)
    return out, bad
```

- [ ] **Step 4: Run to see it pass, and check COLUMNS did not change**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected (log lines from the run tests in between are normal): `ok _t_config_and_lock`, `ok _t_db_row`, `ok _t_sheet`, `ok _t_geocode`, `ok _t_run`, `ok _t_breaker`, `ok _t_tick`, `selftest passed`.

Run:

```bash
cd /Users/shubhamkr/blowup && .venv/bin/python -c "
import subprocess, sys; sys.path.insert(0, 'scrape'); import raw_response_model as m
old = subprocess.run(['git', 'show', 'HEAD:scrape/raw_response_model.py'], capture_output=True, text=True).stdout
ns = {}; exec(old.split('def _walk')[0], ns); print(ns['COLUMNS'] == m.COLUMNS, len(m.COLUMNS))"
```

Expected: `True 51`

- [ ] **Step 5: Commit**

```bash
git add scrape/raw_response_model.py scrape/scheduled_sweep.py
git commit -m "feat: one column map from sheet headers to Supabase columns and types

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Top N setting, key file, REST helper and lists from Supabase

**Files:**
- Modify: `scrape/scheduled_sweep.py` (`DEFAULT_CONFIG`, `validate_config`, constants, replace `bridge_env`/`load_sheet`/`get_sheet`, `start_run`, `selftest`, `_t_config_and_lock`, `_t_sheet` → `_t_lists`, `_t_tick`)
- Modify: `blinkit_portal/portal.py` (`schedule_payload`, `post_reload`, page JavaScript: lists and the Top N field)
- Modify: `.gitignore`

**Interfaces:**
- Consumes: `read_json`, `write_json`, `log`, `now`, `DIR` (existing).
- Produces (module `scheduled_sweep`):
  - `DEFAULT_CONFIG["top_n"] = 10`; `validate_config` returns `top_n` (whole number 1 to 50, else `ValueError("Top N must be between 1 and 50.")` / `"Top N must be a whole number."`).
  - `SUPABASE_ENV: Path` (`scrape/supabase.env`), `KEY_MSG = "Supabase key missing or rejected: check scrape/supabase.env"`
  - `class SupabaseUnavailable(RuntimeError)`: Supabase can't be used at all (unreachable, HTTP 5xx, 401/403, key file missing, incomplete or open to others).
  - `supabase_http` (module global, default `httpx.request`): the only function that sends to Supabase; tests replace it.
  - `supabase_env() -> {"SUPABASE_URL", "SUPABASE_SECRET_KEY", ...}`: raises `SupabaseUnavailable` (mode not `600`-safe → message with `chmod 600 scrape/supabase.env`; missing/incomplete → `KEY_MSG`).
  - `supabase(method: str, path: str, body=None, headers: dict | None = None) -> JSON | None`: `path` is relative to `/rest/v1/`; raises `SupabaseUnavailable` or `RuntimeError("Supabase HTTP <code>: <body start>")`.
  - `load_lists() -> {"pins": [{"pin", "region", "city", "area"}], "keywords": [{"keyword", "category"}] in rotation order (category_rank, then keyword), "loaded": str}` (two GETs; this is what `lists.json` holds)
  - `get_lists(fresh=True) -> {**load_lists() shape, "top_n": load_config()["top_n"]}`, falls back to `DIR/lists.json`; raises `RuntimeError("No saved lists yet and Supabase could not be read (check scrape/supabase.env).")`.
  - Removed: `BRIDGE_ENV`, `bridge_env`, `load_sheet`, `get_sheet`.
  - Test helpers: `_supabase_env(mode=0o600)`, `class _FakeSupabase` (`.calls` list of `{"method", "path", "body", "headers", "status"}`, `.status`, `.tables`, `.pushes()`), `_offline()`.
- Portal: `GET /schedule` payload keys `sheet`/`sheet_error` become `lists`/`lists_error`; `POST /schedule/reload` calls `load_lists()` and writes `lists.json`; the Settings form sends `top_n`.

- [ ] **Step 1: Write the failing test**

In `_t_config_and_lock()`, replace:

```python
    assert c["run_times"] == ["09:00", "16:00"] and c["keywords_per_run"] == 2 and c["enabled"] is True
```

with:

```python
    assert c["run_times"] == ["09:00", "16:00"] and c["keywords_per_run"] == 2 and c["enabled"] is True
    assert c["top_n"] == 10 and validate_config({**good, "top_n": "25"})["top_n"] == 25
```

and replace:

```python
                {"keywords_per_run": float("inf")}, {"daily_request_cap": float("inf")}):
```

with:

```python
                {"keywords_per_run": float("inf")}, {"daily_request_cap": float("inf")},
                {"top_n": 0}, {"top_n": 51}, {"top_n": "x"}):
```

Replace the whole `_t_sheet()` function with:

```python
def _supabase_env(mode=0o600):
    SUPABASE_ENV.write_text("SUPABASE_URL=https://fake.supabase.co\nSUPABASE_SECRET_KEY=sb_secret_fake\n",
                            encoding="utf-8")
    SUPABASE_ENV.chmod(mode)


class _FakeSupabase:
    """Stands in for httpx.request: records every call and answers like Supabase's REST API."""
    def __init__(self):
        self.calls, self.status = [], 200
        self.tables = {"pins": [{"pin": "110017", "region": "Delhi NCR", "city": "Delhi", "area": None}],
                       "keywords": [{"keyword": "sunscreen", "category": "Beauty"}]}

    def __call__(self, method, url, json=None, headers=None, timeout=None):
        path = url.split("/rest/v1/", 1)[1]
        self.calls.append({"method": method, "path": path, "body": json, "headers": headers, "status": self.status})
        if self.status != 200:
            return httpx.Response(self.status, json={"message": "fake failure"})
        if path == "rpc/push_run":
            return httpx.Response(200, json=len(json["rows"]))
        return httpx.Response(200, json=self.tables[path.split("?")[0]])

    def pushes(self):
        """Bodies of the push_run calls that succeeded."""
        return [c["body"] for c in self.calls if c["path"] == "rpc/push_run" and c["status"] == 200]


def _offline(*args, **kwargs):
    raise httpx.ConnectError("selftest is offline")


def _t_lists():
    global supabase_http
    fake = supabase_http = _FakeSupabase()
    try:
        get_lists(fresh=True)               # no supabase.env and no saved copy: the run fails to start
    except RuntimeError as exc:
        assert "lists" in str(exc)
    else:
        raise AssertionError("expected RuntimeError")
    assert fake.calls == []                 # no key file: nothing sent
    _supabase_env()
    lists = get_lists(fresh=True)
    assert lists["pins"] == [{"pin": "110017", "region": "Delhi NCR", "city": "Delhi", "area": ""}]
    assert lists["keywords"] == [{"keyword": "sunscreen", "category": "Beauty"}] and lists["top_n"] == 10
    assert read_json(DIR / "lists.json", None) == {k: v for k, v in lists.items() if k != "top_n"}  # Top N: config
    paths = [c["path"] for c in fake.calls]
    assert len(paths) == 2 and paths[0].startswith("pins?") and "search=eq.true" in paths[0]
    assert paths[1].startswith("keywords?") and "active=eq.true" in paths[1]
    assert "order=category_rank,keyword" in paths[1]          # rotation order: category rank, then A to Z
    assert fake.calls[0]["headers"] == {"apikey": "sb_secret_fake", "Authorization": "Bearer sb_secret_fake"}
    fake.status = 503                       # down or paused: the saved copy
    assert get_lists(fresh=True) == lists
    fake.status, fake.tables["pins"] = 200, [{"oops": 1}]   # bad reply: the saved copy
    assert get_lists(fresh=True) == lists
    _supabase_env(mode=0o644)               # readable by others: refused before any request
    n = len(fake.calls)
    assert get_lists(fresh=True) == lists and len(fake.calls) == n
    save_config({**load_config(), "top_n": 5})   # Top N follows the schedule settings, fresh or saved copy
    assert get_lists(fresh=False)["top_n"] == 5 and get_lists(fresh=False)["pins"] == lists["pins"]
```

In `_t_tick()`, replace:

```python
    # The real start_run is used: selftest points BRIDGE_ENV at a missing file and there is no sheet copy.
```

with:

```python
    # The real start_run is used: selftest points SUPABASE_ENV at a missing file and there is no lists copy.
```

and replace:

```python
    assert last["run_id"] == "2026-01-05_100100" and last["status"] == "error" and "sheet" in last["error"]
```

with:

```python
    assert last["run_id"] == "2026-01-05_100100" and last["status"] == "error" and "lists" in last["error"]
```

- [ ] **Step 2: Run to see it fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: FAIL in `_t_config_and_lock` with `KeyError: 'top_n'`.

- [ ] **Step 3: Implement**

In `DEFAULT_CONFIG`, replace:

```python
    "keywords_per_run": 1,
```

with:

```python
    "keywords_per_run": 1,
    "top_n": 10,             # products kept per search (was the sheet's Top N)
```

In `validate_config()`, replace:

```python
        "keywords_per_run": whole("keywords_per_run", 1, 10, "Keywords per run"),
```

with:

```python
        "keywords_per_run": whole("keywords_per_run", 1, 10, "Keywords per run"),
        "top_n": whole("top_n", 1, 50, "Top N"),
```

(`config.json` files saved before this change have no `top_n`; `load_config()` fills it from `DEFAULT_CONFIG`.)

Replace:

```python
BRIDGE_ENV = HERE.parent / "bridge" / ".env"
```

with:

```python
SUPABASE_ENV = HERE / "supabase.env"  # URL and secret key: git-ignored, mode 600, never printed or logged
KEY_MSG = "Supabase key missing or rejected: check scrape/supabase.env"
```

Replace the three functions `bridge_env()`, `load_sheet()` and `get_sheet()` (from `def bridge_env():` through the last line of `get_sheet`, `    return sheet`) with:

```python
class SupabaseUnavailable(RuntimeError):
    """Supabase can't be used right now (down, paused, or the key file missing, refused or open to others):
    every later call would fail the same way."""


supabase_http = httpx.request  # the only way out to Supabase; the selftest swaps in a fake


def supabase_env():
    """SUPABASE_URL and SUPABASE_SECRET_KEY from scrape/supabase.env, refused unless only the owner can read it.
    Errors name the file, never its contents."""
    try:
        if SUPABASE_ENV.stat().st_mode & 0o077:
            raise SupabaseUnavailable(
                "scrape/supabase.env can be read by other accounts: run chmod 600 scrape/supabase.env")
        lines = SUPABASE_ENV.read_text(encoding="utf-8").splitlines()
    except OSError:
        raise SupabaseUnavailable(KEY_MSG) from None
    env = {}
    for line in lines:
        key, sep, value = line.partition("=")
        if sep and not key.strip().startswith("#"):
            env[key.strip()] = value.strip().strip("'\"")
    if not env.get("SUPABASE_URL") or not env.get("SUPABASE_SECRET_KEY"):
        raise SupabaseUnavailable(KEY_MSG)
    return env


def supabase(method, path, body=None, headers=None):
    """One call to Supabase's REST API (/rest/v1/<path>) with the secret key; returns the reply's JSON, None if empty.
    Raises SupabaseUnavailable when Supabase can't be used at all, RuntimeError for any other refused call."""
    env = supabase_env()
    key = env["SUPABASE_SECRET_KEY"]
    try:
        r = supabase_http(method, f"{env['SUPABASE_URL'].rstrip('/')}/rest/v1/{path}", json=body, timeout=60,
                          headers={"apikey": key, "Authorization": f"Bearer {key}", **(headers or {})})
    except httpx.HTTPError as exc:
        raise SupabaseUnavailable(f"Supabase unreachable ({type(exc).__name__})") from None
    if r.status_code in (401, 403):
        raise SupabaseUnavailable(KEY_MSG)
    if r.status_code >= 500:  # also a paused project
        raise SupabaseUnavailable(f"Supabase HTTP {r.status_code}")
    if r.status_code >= 300:
        raise RuntimeError(f"Supabase HTTP {r.status_code}: {r.text[:200]}")
    return r.json() if r.content else None


def load_lists():
    """PINs with search = true and keywords with active = true, from Supabase. Keywords come in rotation order:
    by category rank (the portal's category order), then A to Z."""
    pins = supabase("GET", "pins?select=pin,region,city,area&search=eq.true&order=pin")
    keywords = supabase("GET", "keywords?select=keyword,category&active=eq.true&order=category_rank,keyword")
    return {
        "pins": [{k: p[k] or "" for k in ("pin", "region", "city", "area")} for p in pins],
        "keywords": [{"keyword": k["keyword"], "category": k["category"] or ""} for k in keywords],
        "loaded": now().isoformat(timespec="seconds"),
    }


def get_lists(fresh=True):
    """Fresh from Supabase (saved as lists.json), or the saved copy if Supabase fails or fresh is False.
    top_n comes from the schedule settings (config.json), never from Supabase."""
    lists = None
    if fresh:
        try:
            lists = load_lists()
            write_json(DIR / "lists.json", lists)
        except Exception as exc:  # network, paused project, bad reply: the saved copy
            log(f"Lists reload failed, using the last copy: {exc}")
    if lists is None:
        lists = read_json(DIR / "lists.json", None)
    if lists is None:
        raise RuntimeError("No saved lists yet and Supabase could not be read (check scrape/supabase.env).")
    return {**lists, "top_n": load_config()["top_n"]}
```

In `start_run()`, replace:

```python
        return run(get_sheet(fresh=True), load_config(), run_id)
```

with:

```python
        return run(get_lists(fresh=True), load_config(), run_id)
```

Replace the whole `selftest()` function with:

```python
def selftest():
    import tempfile
    global DIR, GEOCODE_CACHE, SUPABASE_ENV, supabase_http
    tests = [f for name, f in list(globals().items()) if name.startswith("_t_")]
    for fn in tests:
        with tempfile.TemporaryDirectory() as d:
            DIR, GEOCODE_CACHE, SUPABASE_ENV = Path(d) / "sweeps", Path(d) / "geocode.json", Path(d) / "supabase.env"
            supabase_http = _offline  # no test reaches the network
            fn()
            print("ok", fn.__name__)
    print("selftest passed")
```

Append to `.gitignore` under `# blinkit scraper outputs and caches`:

```
scrape/supabase.env
```

- [ ] **Step 4: Run to see it pass**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok` for `_t_config_and_lock`, `_t_db_row`, `_t_lists`, `_t_geocode`, `_t_run`, `_t_breaker`, `_t_tick`, then `selftest passed`. (`_t_run` and `_t_tick` build configs from `DEFAULT_CONFIG`, so they carry `top_n` too.)

Run: `grep -nE "bridge|BRIDGE|sheet\.json|get_sheet|load_sheet" scrape/scheduled_sweep.py; git check-ignore scrape/supabase.env`
Expected: only `scrape/supabase.env` (from `git check-ignore`); the grep prints nothing.

- [ ] **Step 5: Portal reads the lists**

In `blinkit_portal/portal.py`, replace the first lines of `schedule_payload()`:

```python
def schedule_payload(sheet_error=""):
    sheet = None
    try:
        sheet = sweep.get_sheet(fresh=not (sweep.DIR / "sheet.json").exists())
    except RuntimeError as exc:
        sheet_error = sheet_error or str(exc)
```

with:

```python
def schedule_payload(lists_error=""):
    lists = None
    try:
        lists = sweep.get_lists(fresh=not (sweep.DIR / "lists.json").exists())
    except RuntimeError as exc:
        lists_error = lists_error or str(exc)
```

and in its `return {` replace:

```python
        "config": sweep.load_config(), "sheet": sheet, "sheet_error": sheet_error,
```

with:

```python
        "config": sweep.load_config(), "lists": lists, "lists_error": lists_error,
```

Replace the whole `post_reload()` method with:

```python
    def post_reload(self, data):
        error = ""
        try:
            sweep.write_json(sweep.DIR / "lists.json", sweep.load_lists())
        except Exception as exc:  # the message names scrape/supabase.env at most, never the key
            error = f"Reload lists failed: {exc}"
        self.send(200, json.dumps(schedule_payload(error)))
```

Update the page JavaScript (these strings occur only in `PAGE`):

```bash
cd /Users/shubhamkr/blowup && sed -i '' \
  -e 's/S\.sheet_error/S.lists_error/g' -e 's/S\.sheet/S.lists/g' \
  -e "s/btn('Reload from sheet', 'mini')/btn('Reload lists', 'mini')/" \
  -e "s/'Reloaded from the sheet\.'/'Reloaded lists.'/" blinkit_portal/portal.py
grep -n -i "sheet" blinkit_portal/portal.py
```

Expected: the grep prints nothing.

Add the Top N field to the Settings form. Replace:

```js
  const kpr = inp('number', c.keywords_per_run, {min: 1, max: 10, required: true});
```

with:

```js
  const kpr = inp('number', c.keywords_per_run, {min: 1, max: 10, required: true});
  const topn = inp('number', c.top_n, {min: 1, max: 50, required: true});
```

replace:

```js
  g.append(onl, field('Keywords per run', kpr), field('Max random delay (minutes)', delay), field('Daily Blinkit request ceiling', cap));
```

with:

```js
  g.append(onl, field('Keywords per run', kpr), field('Top N (products kept per search)', topn),
    field('Max random delay (minutes)', delay), field('Daily Blinkit request ceiling', cap));
```

and replace:

```js
    const body = {enabled: on.checked, keywords_per_run: kpr.value, max_delay_min: delay.value, daily_request_cap: cap.value,
```

with:

```js
    const body = {enabled: on.checked, keywords_per_run: kpr.value, top_n: topn.value, max_delay_min: delay.value, daily_request_cap: cap.value,
```

The keyword checklist groups by category in the order keywords arrive, which is now `category_rank` order; `checks()` needs no change.

- [ ] **Step 6: Check the portal (no Supabase contact: `scrape/supabase.env` does not exist yet)**

Run:

```bash
cd /Users/shubhamkr/blowup && test ! -e scrape/supabase.env && echo "no key file"
.venv/bin/python -c "import sys; sys.path.insert(0, 'blinkit_portal'); import portal; print(portal.PAGE.split('<script>')[1].split('</script>')[0])" \
  | node -e "new Function(require('fs').readFileSync(0, 'utf8')); console.log('JS OK')"
PORTAL_PASSWORD= PORT=8791 .venv/bin/python blinkit_portal/portal.py > "$CLAUDE_JOB_DIR/tmp/portal.log" 2>&1 &
PORTAL=$!; sleep 2; B=http://127.0.0.1:8791
curl -s -o /dev/null -w 'GET / %{http_code}\n' $B/
curl -s -X POST -H 'Content-Type: application/json' -d '{"query":""}' $B/run; echo
curl -s -X POST -H 'Content-Type: application/json' -d '{"query":"x","pin_code":"12ab"}' $B/run; echo
curl -s -o /dev/null -w 'traversal %{http_code}\n' --path-as-is $B/files/../.gitignore
curl -s -o /dev/null -w 'sweep traversal %{http_code}\n' --path-as-is $B/sweeps/../config.json
curl -s -o /dev/null -w 'run download %{http_code}\n' $B/sweeps/2026-12-17_211618.csv
curl -s $B/schedule | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); print(d['lists'], d['lists_error'], len(d['runs']))"
curl -s -X POST -H 'Content-Type: application/json' -d '{}' $B/schedule/reload | .venv/bin/python -c "import json,sys; print(json.load(sys.stdin)['lists_error'])"
curl -s -o /dev/null -w 'text/plain %{http_code}\n' -X POST -H 'Content-Type: text/plain' -d '{}' $B/schedule/reload
curl -s $B/schedule | .venv/bin/python -c "import json,sys; c=json.load(sys.stdin)['config']; c['top_n']=51; print(json.dumps(c))" \
  | curl -s -X POST -H 'Content-Type: application/json' --data-binary @- $B/schedule; echo
curl -s $B/schedule | .venv/bin/python -c "import json,sys; print('top_n', json.load(sys.stdin)['config']['top_n'])"
kill $PORTAL
```

Expected:

```
no key file
JS OK
GET / 200
{"error": "Query is required (max 100 characters)."}
{"error": "PIN code must be exactly 6 digits."}
traversal 404
sweep traversal 404
run download 200
None No saved lists yet and Supabase could not be read (check scrape/supabase.env). 4
Reload lists failed: Supabase key missing or rejected: check scrape/supabase.env
text/plain 415
{"error": "Top N must be between 1 and 50."}
top_n 10
```

(The rejected save changes nothing; `top_n 10` comes from `DEFAULT_CONFIG` because the live `config.json` has no `top_n` yet.)

- [ ] **Step 7: Commit**

```bash
git add scrape/scheduled_sweep.py blinkit_portal/portal.py .gitignore
git commit -m "feat: sweep and portal read PIN and keyword lists from Supabase, with lists.json fallback; Top N is a schedule setting

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Duplicate drop, push every run, retry per tick, `--push` and `--push --run`

**Files:**
- Modify: `scrape/scheduled_sweep.py` (docstring, constants, `run()` duplicate drop and record field, push functions after `append_record()`, `start_run`, `tick`, `main`, new `_t_duplicates` and `_t_push`)

**Interfaces:**
- Consumes: `supabase`, `SupabaseUnavailable`, `KEY_MSG` (Task 2); `db_row` (Task 1); `change_state`, `load_state`, `read_json`, `append_record`, `log`, `DIR` (existing).
- Produces:
  - `run()` drops rows whose `(PIN code, Keyword, Slot)` already appeared in the run (first kept) before writing the CSV and JSON; its record gains `"duplicates_dropped": int`; logs `Run <id>: dropped N duplicate rows` only when N > 0.
  - `RUN_ID_RE` (`^\d{4}-\d{2}-\d{2}_\d{6}$`), `RETRY_PER_TICK = 5`
  - `run_records() -> {run_id: record}` from `runs.jsonl`, oldest first; a repeated ID keeps its last record; unparseable lines skipped.
  - `find_run(run_id) -> record | None` (None for a malformed or unknown ID).
  - `unpushed() -> [run_id]` oldest first: in `runs.jsonl`, not in `state["pushed"]`.
  - `run_row(rec: dict, files_missing: bool) -> dict`: the `runs` table row (keys `run_id, started_at, ended_at, keywords, pins, rows, status, blinkit_requests, nominatim_requests, errors, left_out, error, duplicates_dropped, files_missing`; `duplicates_dropped` 0 when the record has none).
  - `push(run_id, manual=False) -> str`: one `POST rpc/push_run` with body `{"run": run_row(...), "rows": [db_row(...) with run_id]}`; returns `"Pushed: N rows"` or `"rows file missing; pushed as files_missing"` or (manual only) `"Rows file still missing; nothing changed"`; raises `ValueError("Unknown run ID.")`, `SupabaseUnavailable`, `RuntimeError`. State keys `pushed` and `files_missing` (sorted lists of run IDs) change only after `push_run` succeeds, under the state lock.
  - `push_runs(run_ids, out=log) -> None`: one line per run (`Run <id>: <result>` or `Run <id>: push failed (...)`), never raises, stops at `SupabaseUnavailable`.
  - `start_run` pushes its run after writing it; `tick()` = `run_due_slot()` (the old tick body) then `push_runs(unpushed()[:5])`.
  - CLI: `--push` (every unpushed run, prints one line each, or `Nothing to push.`), `--push --run RUN_ID` (prints the result; exit 1 with `Push failed: <reason>`).
  - Test helper `_error_record(run_id) -> dict`.

- [ ] **Step 1: Write the failing test**

Add after `_t_tick()` (above `selftest()`):

```python
def _error_record(run_id):
    return {"run_id": run_id, "start": "2026-01-05T11:00:00+05:30", "end": "2026-01-05T11:00:01+05:30",
            "keywords": [], "pins": 0, "rows": 0, "status": "error", "blinkit_requests": 0,
            "nominatim_requests": 0, "left_out": [], "errors": 0, "error": "RuntimeError('x')"}


def _t_duplicates():
    import contextlib
    import io
    _warm_cache()
    page = _fake_page()
    page["response"]["snippets"].append({"widget_meta": {  # a second product at slot 2 in the same search
        "product_id": 99, "product_position": 2, "name": "Dup", "price": 1, "mrp": 1, "state": "available",
        "product_state": "", "brand": "D"}})
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        rec = run(_SHEET, DEFAULT_CONFIG, "2026-01-05_090000", search_fn=lambda kw, loc: (200, page),
                  sleep=lambda s: None)
        clean = run(_SHEET, DEFAULT_CONFIG, "2026-01-05_100000", search_fn=lambda kw, loc: (200, _fake_page()),
                    sleep=lambda s: None)
    saved = read_json(DIR / "runs" / "2026-01-05_090000.json", [])
    csv_lines = (DIR / "runs" / "2026-01-05_090000.csv").read_text(encoding="utf-8-sig").splitlines()
    assert rec["duplicates_dropped"] == 3 and rec["rows"] == 30 and rec["status"] == "done"
    assert len(saved) == 30 and len(csv_lines) == 31                       # CSV, JSON and record agree
    assert "Dup" not in {r["Product"] for r in saved}                       # the first row for a slot is kept
    assert len({(r["PIN code"], r["Keyword"], r["Slot"]) for r in saved}) == 30
    assert clean["duplicates_dropped"] == 0
    logged = out.getvalue()
    assert logged.count("Run 2026-01-05_090000: dropped 3 duplicate rows") == 1 and "2026-01-05_100000: dropped" not in logged
    assert find_run("2026-01-05_090000")["duplicates_dropped"] == 3
    old = {k: v for k, v in clean.items() if k != "duplicates_dropped"}      # a runs.jsonl line from before
    assert run_row(old, False)["duplicates_dropped"] == 0 and run_row(rec, False)["duplicates_dropped"] == 3


def _t_push():
    import contextlib
    import io
    global supabase_http
    _warm_cache()
    _supabase_env()
    fake = supabase_http = _FakeSupabase()
    nosleep = lambda s: None  # noqa: E731
    ok = lambda kw, loc: (200, _fake_page())  # noqa: E731
    at = lambda hm: datetime.fromisoformat(f"2026-01-05T{hm}:00+05:30")  # noqa: E731
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        # A run saved to runs.jsonl but never pushed (as after a crash) is found and sent by the next tick.
        run(_SHEET, DEFAULT_CONFIG, "2026-01-05_090000", search_fn=ok, sleep=nosleep)
        assert unpushed() == ["2026-01-05_090000"]
        assert tick(clock=lambda: at("09:30")) == "off"
        assert len(fake.pushes()) == 1 and unpushed() == [] and load_state()["pushed"] == ["2026-01-05_090000"]
        first = fake.pushes()[0]
        assert first["run"]["run_id"] == "2026-01-05_090000" and first["run"]["status"] == "done"
        assert first["run"]["files_missing"] is False and first["run"]["started_at"].endswith("+05:30")
        assert first["run"]["duplicates_dropped"] == 0
        assert len(first["rows"]) == 30 and {r["run_id"] for r in first["rows"]} == {"2026-01-05_090000"}
        assert all(r["observed_at"].endswith("+05:30") and isinstance(r["slot"], int) for r in first["rows"])
        assert sum(r["sponsored"] is True for r in first["rows"]) == 3   # one ad per search, booleans not "Y"
        call = fake.calls[-1]
        assert call["method"] == "POST" and call["path"] == "rpc/push_run"
        assert call["headers"] == {"apikey": "sb_secret_fake", "Authorization": "Bearer sb_secret_fake"}
        # Pushing the same run again sends the same payload.
        assert push("2026-01-05_090000") == "Pushed: 30 rows" and fake.pushes()[1] == first
        # A failed push leaves the run unpushed and never touches its status, the breaker or the ceiling.
        run(_SHEET, DEFAULT_CONFIG, "2026-01-05_100000", search_fn=ok, sleep=nosleep)
        before = {k: load_state().get(k) for k in ("consecutive_failures", "requests", "tripped", "pause_until")}
        fake.status = 503
        push_runs(["2026-01-05_100000"])
        assert unpushed() == ["2026-01-05_100000"] and find_run("2026-01-05_100000")["status"] == "done"
        assert {k: load_state().get(k) for k in before} == before
        fake.status = 401
        try:
            push("2026-01-05_100000")
        except SupabaseUnavailable as exc:
            assert str(exc) == KEY_MSG
        else:
            raise AssertionError("expected SupabaseUnavailable")
        fake.status = 200
        tick(clock=lambda: at("10:30"))                       # the next tick retries it
        assert unpushed() == [] and fake.pushes()[-1]["run"]["run_id"] == "2026-01-05_100000"
        # A run that failed to start has no rows file by design: pushed with no rows, never flagged.
        append_record(_error_record("2026-01-05_110000"))
        tick(clock=lambda: at("11:30"))
        last = fake.pushes()[-1]
        assert last["run"]["run_id"] == "2026-01-05_110000" and last["rows"] == []
        assert last["run"]["files_missing"] is False and load_state()["files_missing"] == []
        # Rows file gone: pushed once with files_missing and no rows, logged once, never sent again by ticks.
        run(_SHEET, DEFAULT_CONFIG, "2026-01-05_120000", search_fn=ok, sleep=nosleep)
        rows_file = DIR / "runs" / "2026-01-05_120000.json"
        saved = read_json(rows_file, None)
        rows_file.unlink()
        tick(clock=lambda: at("12:30"))
        tick(clock=lambda: at("12:45"))
        sent = [p for p in fake.pushes() if p["run"]["run_id"] == "2026-01-05_120000"]
        assert len(sent) == 1 and sent[0]["rows"] == [] and sent[0]["run"]["files_missing"] is True
        assert load_state()["files_missing"] == ["2026-01-05_120000"] and unpushed() == []
        # --push --run while the file is still missing changes nothing and sends nothing.
        n = len(fake.calls)
        assert push("2026-01-05_120000", manual=True) == "Rows file still missing; nothing changed"
        assert len(fake.calls) == n and load_state()["files_missing"] == ["2026-01-05_120000"]
        # Once the file is back, --push --run sends the run in full and clears the mark.
        write_json(rows_file, saved)
        assert push("2026-01-05_120000", manual=True) == "Pushed: 30 rows"
        assert fake.pushes()[-1]["run"]["files_missing"] is False and len(fake.pushes()[-1]["rows"]) == 30
        assert load_state()["files_missing"] == []
        # Unknown or malformed run IDs are refused before anything is sent.
        n = len(fake.calls)
        for bad in ("2099-01-01_000000", "../runs", "", None, 5):
            try:
                push(bad, manual=True)
            except ValueError:
                continue
            raise AssertionError(f"accepted {bad!r}")
        assert len(fake.calls) == n and find_run("../runs") is None
        # Right after a run (here one that fails to start: a bad lists reply and no saved copy),
        # start_run pushes it without waiting for a tick.
        fake.tables["pins"] = [{"oops": 1}]
        try:
            start_run("2026-01-05_140000", take_lock("2026-01-05_140000"))
        except RuntimeError:
            pass
        else:
            raise AssertionError("expected RuntimeError from start_run")
        assert fake.pushes()[-1]["run"]["run_id"] == "2026-01-05_140000" and unpushed() == []
        # The retry sends at most 5 per tick, oldest first.
        ids = [f"2026-01-06_0{i}0000" for i in range(7)]
        for run_id in ids:
            append_record(_error_record(run_id))
        n = len(fake.pushes())
        tick(clock=lambda: at("13:00"))
        assert [p["run"]["run_id"] for p in fake.pushes()[n:]] == ids[:5] and unpushed() == ids[5:]
        # A supabase.env readable by others is refused before any request.
        _supabase_env(mode=0o644)
        n = len(fake.calls)
        try:
            push(ids[5])
        except SupabaseUnavailable as exc:
            assert "chmod 600" in str(exc)
        else:
            raise AssertionError("expected SupabaseUnavailable")
        assert len(fake.calls) == n and unpushed() == ids[5:]
    logged = out.getvalue()
    assert logged.count("rows file missing; pushed as files_missing") == 1
    assert "sb_secret_fake" not in logged                     # the key never reaches the log
```

- [ ] **Step 2: Run to see it fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok` for the seven earlier tests, then FAIL in `_t_duplicates` with `KeyError: 'duplicates_dropped'`.

- [ ] **Step 3: Implement the duplicate drop and the push**

In `run()`, replace:

```python
    runs_dir = DIR / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)
```

with:

```python
    # One row per PIN, keyword and slot: keep the first, drop the rest before any file is written,
    # so the CSV, the JSON and Supabase (primary key run_id, pin_code, keyword, slot) agree.
    seen, kept = set(), []
    for r in rows:
        key = (r["PIN code"], r["Keyword"], str(r["Slot"]))
        if key not in seen:
            seen.add(key)
            kept.append(r)
    dropped, rows = len(rows) - len(kept), kept
    if dropped:
        log(f"Run {run_id}: dropped {dropped} duplicate rows")

    runs_dir = DIR / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)
```

and in the record a few lines below, replace:

```python
        "left_out": left_out, "errors": errors, "error": error,
```

with:

```python
        "left_out": left_out, "errors": errors, "error": error, "duplicates_dropped": dropped,
```

In the module docstring, replace:

```python
Spec: docs/superpowers/specs/2026-12-17-scheduled-sweep-design.md
```

with:

```python
Spec: docs/superpowers/specs/2026-12-17-scheduled-sweep-design.md
      docs/superpowers/specs/2026-12-18-supabase-data-design.md (lists from and runs pushed to Supabase)
```

and replace:

```python
    .venv/bin/python scrape/scheduled_sweep.py --selftest  # offline checks
```

with:

```python
    .venv/bin/python scrape/scheduled_sweep.py --selftest  # offline checks
    .venv/bin/python scrape/scheduled_sweep.py --push      # push every unpushed run to Supabase
    .venv/bin/python scrape/scheduled_sweep.py --push --run 2026-12-17_211618   # send one run again
```

Replace:

```python
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
```

with:

```python
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
RUN_ID_RE = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}$")
RETRY_PER_TICK = 5       # unpushed runs a tick sends, oldest first
```

Add after `append_record()`:

```python
def run_records():
    """runs.jsonl as {run_id: record}, oldest first. A repeated ID keeps its last record; a half-written line is skipped."""
    try:
        lines = (DIR / "runs.jsonl").read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return {}
    records = {}
    for line in lines:
        try:
            rec = json.loads(line)
            records[rec["run_id"]] = rec
        except (ValueError, KeyError, TypeError):
            continue
    return records


def find_run(run_id):
    """The runs.jsonl record for a well-formed run ID, or None."""
    if not isinstance(run_id, str) or not RUN_ID_RE.fullmatch(run_id):
        return None
    return run_records().get(run_id)


def unpushed():
    """IDs in runs.jsonl that are not in state's pushed list, oldest first. runs.jsonl is the source of truth,
    so a crash between saving a run and pushing it leaves the run findable."""
    pushed = set(load_state().get("pushed", []))
    return [run_id for run_id in run_records() if run_id not in pushed]


def run_row(rec, files_missing):
    """A runs.jsonl record as a row of the runs table (push_run sets pushed_at)."""
    return {"run_id": rec["run_id"], "started_at": rec["start"], "ended_at": rec["end"],
            "keywords": rec["keywords"], "pins": rec["pins"], "rows": rec["rows"], "status": rec["status"],
            "blinkit_requests": rec["blinkit_requests"], "nominatim_requests": rec["nominatim_requests"],
            "errors": rec["errors"], "left_out": rec["left_out"], "error": rec["error"],
            "duplicates_dropped": rec.get("duplicates_dropped", 0),  # older runs.jsonl lines have none
            "files_missing": files_missing}


def push(run_id, manual=False):
    """Send one run's record and all its rows in one push_run call, then mark it pushed. Returns a one-line result.
    A rows file that is gone or unreadable: pushed once with no rows as files_missing; when manual (--push --run,
    the portal's Retry push), nothing changes instead. Raises ValueError for an unknown run, and on a failed push."""
    rec = find_run(run_id)
    if rec is None:
        raise ValueError("Unknown run ID.")
    rows = [] if rec["status"] == "error" else read_json(DIR / "runs" / f"{run_id}.json", None)  # error: no file
    missing = not isinstance(rows, list)
    if missing and manual:
        return "Rows file still missing; nothing changed"
    db_rows, bad = [], set()
    for r in [] if missing else rows:
        row, cells = db_row(r)
        db_rows.append({**row, "run_id": run_id})
        bad.update(cells)
    if bad:
        log(f"Run {run_id}: cells that are not a valid number or time sent as null in {', '.join(sorted(bad))}")
    n = supabase("POST", "rpc/push_run", {"run": run_row(rec, missing), "rows": db_rows})

    def mark(state):  # only after push_run succeeded
        state["pushed"] = sorted(set(state.get("pushed", [])) | {run_id})
        flagged = set(state.get("files_missing", [])) - {run_id}
        if missing:
            flagged.add(run_id)
        state["files_missing"] = sorted(flagged)

    change_state(mark)
    return "rows file missing; pushed as files_missing" if missing else f"Pushed: {n} rows"


def push_runs(run_ids, out=log):
    """Push each run in order, one line each. Never raises: a run that fails stays unpushed for the next tick.
    When Supabase can't be used at all, stop: the rest would fail the same way."""
    for i, run_id in enumerate(run_ids):
        try:
            out(f"Run {run_id}: {push(run_id)}")
        except SupabaseUnavailable as exc:
            out(f"Run {run_id}: push failed ({exc}); {len(run_ids) - i} run(s) wait for the next try")
            return
        except Exception as exc:
            out(f"Run {run_id}: push failed ({exc}); will retry")
```

In `start_run()`, replace:

```python
    finally:
        lock.close()
```

with:

```python
    finally:
        lock.close()
        push_runs([run_id])  # right after the run's files and runs.jsonl line; a failed push waits for a tick
```

Replace the first two lines of `tick()`:

```python
def tick(clock=now, runner=None, rng=random):
    """launchd entry: run a due slot if the schedule is on, not paused or tripped, and no run is going."""
```

with:

```python
def tick(clock=now, runner=None, rng=random):
    """launchd entry: run a due slot (run_due_slot), then push up to RETRY_PER_TICK unpushed runs, oldest first."""
    try:
        return run_due_slot(clock, runner, rng)
    finally:
        push_runs(unpushed()[:RETRY_PER_TICK])


def run_due_slot(clock=now, runner=None, rng=random):
    """Run a due slot if the schedule is on, not paused or tripped, and no run is going."""
```

(The rest of the old `tick` body stays as the body of `run_due_slot`.)

Replace the whole `main()` function with:

```python
def main():
    ap = argparse.ArgumentParser(description="Scheduled Blinkit sweep (see the module docstring).")
    group = ap.add_mutually_exclusive_group(required=True)
    for flag in ("--tick", "--now", "--resume", "--selftest", "--push"):
        group.add_argument(flag, action="store_true")
    ap.add_argument("--run", metavar="RUN_ID", help="with --push: send this one run again")
    args = ap.parse_args()
    if args.run is not None and not args.push:
        ap.error("--run works only with --push")
    if args.selftest:
        return selftest()
    if args.resume:
        resume()
        return log("Resumed: breaker and pause cleared.")
    if args.push:
        if args.run is not None:
            try:
                return print(push(args.run, manual=True))
            except Exception as exc:  # the message names scrape/supabase.env at most, never the key
                raise SystemExit(f"Push failed: {exc}")
        ids = unpushed()
        return push_runs(ids, out=print) if ids else print("Nothing to push.")
    try:
        log(tick() if args.tick else run_now())
    except Exception as exc:  # launchd has no one watching: leave a readable line before the traceback
        log(f"Run failed: {exc!r}")
        raise
```

- [ ] **Step 4: Run to see it pass**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok` for `_t_config_and_lock`, `_t_db_row`, `_t_lists`, `_t_geocode`, `_t_run`, `_t_breaker`, `_t_tick`, `_t_duplicates`, `_t_push`, then `selftest passed`.

- [ ] **Step 5: CLI smoke (no network: `scrape/supabase.env` does not exist; reads the real `runs.jsonl` only)**

Run:

```bash
cd /Users/shubhamkr/blowup && test ! -e scrape/supabase.env && echo "no key file"
.venv/bin/python scrape/scheduled_sweep.py --push --run nope; echo "exit $?"
.venv/bin/python scrape/scheduled_sweep.py --push
.venv/bin/python scrape/scheduled_sweep.py --resume --run 2026-12-17_211618 2>&1 | tail -1
```

Expected:

```
no key file
Push failed: Unknown run ID.
exit 1
Run 2026-12-17_211618: push failed (Supabase key missing or rejected: check scrape/supabase.env); 4 run(s) wait for the next try
scheduled_sweep.py: error: --run works only with --push
```

(`Push failed: …` and the argparse error go to stderr; the last command exits before `--resume` does anything.)

- [ ] **Step 6: Commit**

```bash
git add scrape/scheduled_sweep.py
git commit -m "feat: drop duplicate rows in a run; push every sweep run to Supabase, with retry per tick, --push and --push --run

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Schema migration and the one-time seed

**Files:**
- Create: `supabase/migrations/0001_init.sql`
- Create: `supabase/tests/push_run_checks.sql`
- Create: `scripts/supabase/seed_lists.py`
- Modify: `scrape/scheduled_sweep.py` (new `_t_migration`)

**Interfaces:**
- Consumes: `DB_COLUMNS` (Task 1); `supabase`, `SUPABASE_ENV`, `supabase_http`, `_FakeSupabase` (Task 2); `run_row`, `_error_record` (Task 3).
- Produces:
  - SQL objects: tables `public.pins`, `public.keywords` (with `category_rank`), `public.runs` (with `duplicates_dropped`), `public.results`; indexes `results_keyword_observed_at`, `results_brand`, `results_pin_code`; function `public.push_run(run jsonb, rows jsonb) returns int` (executable by `service_role` only; raises `push_run: every row must belong to run <id>` before any write if a row's `run_id` differs or is missing).
  - `supabase/tests/push_run_checks.sql`: run as one `execute_sql` call; ends with the row `push_run checks passed | 0`, or fails with the failed check's message.
  - `seed_lists.py`: `bridge_env() -> dict`, `load_sheet(post=httpx.post) -> {"pins", "keywords"}` (keywords in sheet order), `seed(lists) -> "pins N, keywords N, categories N"`; CLI: no argument (live seed) or `--selftest` (offline).

- [ ] **Step 1: Write the failing test**

In `scrape/scheduled_sweep.py`, add after `_t_push()`:

```python
def _t_migration():
    sql = (HERE.parent / "supabase" / "migrations" / "0001_init.sql").read_text(encoding="utf-8")

    def columns(table):
        body = re.search(rf"create table public\.{table} \((.*?)\n\);", sql, re.S).group(1)
        return {line.split()[0]: line.split()[1].rstrip(",") for line in body.strip().splitlines()
                if not line.strip().startswith("primary key")}

    assert columns("results") == {name: "boolean" if kind == "bool" else kind for name, kind in DB_COLUMNS.values()}
    assert set(columns("runs")) == set(run_row(_error_record("2026-01-05_110000"), False)) | {"pushed_at"}
    assert columns("runs")["duplicates_dropped"] == "int"
    assert columns("keywords") == {"keyword": "text", "category": "text", "category_rank": "int", "active": "boolean"}
    assert "settings" not in sql                                  # four tables: Top N lives in config.json
    for table in ("pins", "keywords", "runs", "results"):
        assert f"alter table public.{table} enable row level security;" in sql
    assert "create policy" not in sql
    assert "revoke execute on function public.push_run(jsonb, jsonb) from public, anon, authenticated;" in sql
    assert "every row must belong to run" in sql                  # the run-ID guard
    checks = (HERE.parent / "supabase" / "tests" / "push_run_checks.sql").read_text(encoding="utf-8")
    assert "public.push_run(" in checks and checks.count("delete from public.runs where run_id = 'test-push_run-checks'") == 2
```

Create `scripts/supabase/seed_lists.py` with the test first:

```python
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
```

- [ ] **Step 2: Run both to see them fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok` for the nine earlier tests, then FAIL with `FileNotFoundError: [Errno 2] No such file or directory: '/Users/shubhamkr/blowup/supabase/migrations/0001_init.sql'`.

Run: `/Users/shubhamkr/blowup/.venv/bin/python scripts/supabase/seed_lists.py --selftest`
Expected: FAIL with `NameError: name 'load_sheet' is not defined`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/0001_init.sql`:

```sql
-- Part 1 of 4: scheduled-sweep data. Spec: docs/superpowers/specs/2026-12-18-supabase-data-design.md, section 3.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

create table public.pins (
  pin text primary key,
  region text,
  city text,
  area text,
  search boolean not null default true
);

create table public.keywords (
  keyword text primary key,
  category text,
  category_rank int,  -- rotation order: category rank, then keyword A to Z
  active boolean not null default true
);

create table public.runs (
  run_id text primary key,
  started_at timestamptz,
  ended_at timestamptz,
  keywords text[],
  pins int,
  rows int,
  status text check (status in ('done', 'capped', 'blocked', 'partial', 'error')),
  blinkit_requests int,
  nominatim_requests int,
  errors int,
  left_out jsonb,
  error text,
  duplicates_dropped int not null default 0,
  files_missing boolean not null default false,
  pushed_at timestamptz
);

-- One column per raw_response_model.DB_COLUMNS entry ("Run ID" is run_id); the selftest checks they match.
create table public.results (
  run_id text not null references public.runs on delete cascade,
  observed_at timestamptz,
  source text,
  keyword text,
  region text,
  city text,
  pin_code text,
  platform text,
  category text,
  area text,
  slot int,
  product text,
  size text,
  selling_price_rs numeric,
  mrp_rs numeric,
  sponsored boolean,
  in_stock boolean,
  brand text,
  matched_alias text,
  read text,
  notes text,
  screenshot text,
  check_key text,
  product_id text,
  merchant_store_id text,
  merchant_type text,
  eta_identifier text,
  product_type text,
  category_l0 text,
  category_l1 text,
  category_l2 text,
  rating numeric,
  offer text,
  offer_type text,
  discount_rs numeric,
  discount_pct numeric,
  inventory_units int,
  inventory_limit int,
  inventory_text text,
  currency text,
  badge text,
  product_state text,
  ad_type text,
  ad_campaign_id text,
  ad_subcampaign_id text,
  ad_cost_id text,
  ad_asset_id text,
  widget_type text,
  widget_variation text,
  product_highlights_id text,
  search_result_reason text,
  primary key (run_id, pin_code, keyword, slot)
);

create index results_keyword_observed_at on public.results (keyword, observed_at);
create index results_brand on public.results (brand);
create index results_pin_code on public.results (pin_code);

-- Row level security on, no policies: the public (anon) key reads and writes nothing. Part 2 adds read policies.
alter table public.pins enable row level security;
alter table public.keywords enable row level security;
alter table public.runs enable row level security;
alter table public.results enable row level security;

-- One transaction: the run and all its rows are in, or nothing changed.
create function public.push_run(run jsonb, rows jsonb)
returns int
language plpgsql
set search_path = ''
as $$
declare
  n int;
begin
  -- Every row must belong to this run (a missing run_id counts as different): checked before any write.
  if exists (select 1 from jsonb_array_elements(push_run.rows) r
             where r ->> 'run_id' is distinct from push_run.run ->> 'run_id') then
    raise exception 'push_run: every row must belong to run %', push_run.run ->> 'run_id';
  end if;
  insert into public.runs
  select * from jsonb_populate_record(null::public.runs, push_run.run || jsonb_build_object('pushed_at', now()))
  on conflict (run_id) do update set
    started_at = excluded.started_at,
    ended_at = excluded.ended_at,
    keywords = excluded.keywords,
    pins = excluded.pins,
    rows = excluded.rows,
    status = excluded.status,
    blinkit_requests = excluded.blinkit_requests,
    nominatim_requests = excluded.nominatim_requests,
    errors = excluded.errors,
    left_out = excluded.left_out,
    error = excluded.error,
    duplicates_dropped = excluded.duplicates_dropped,
    files_missing = excluded.files_missing,
    pushed_at = excluded.pushed_at;  -- now(), in the same transaction as the rows below
  delete from public.results where run_id = push_run.run ->> 'run_id';
  insert into public.results
  select * from jsonb_populate_recordset(null::public.results, push_run.rows);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Postgres grants execute to public by default: revoke it there too, or anon could still call push_run.
revoke execute on function public.push_run(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.push_run(jsonb, jsonb) to service_role;
```

Create `supabase/tests/push_run_checks.sql` (run live in Task 6; offline, `_t_migration` checks only that it exists, calls `push_run` and cleans up at both ends):

```sql
-- Rerunnable checks for public.push_run (spec section 7, test 8). Run the whole file through the Supabase
-- connector's execute_sql right after the migration, and again any time. Any failed check raises an error, so the
-- script fails loudly. It uses the test-only run ID 'test-push_run-checks' (real run IDs are YYYY-MM-DD_HHMMSS)
-- and deletes it at the start (in case an earlier run was cut short) and at the end. No Blinkit requests.

delete from public.runs where run_id = 'test-push_run-checks';  -- its results go with it (on delete cascade)

do $$
declare
  test_id constant text := 'test-push_run-checks';
  test_run jsonb := jsonb_build_object(
    'run_id', 'test-push_run-checks', 'started_at', '2026-01-05T09:00:00+05:30',
    'ended_at', '2026-01-05T09:05:00+05:30', 'keywords', jsonb_build_array('test keyword'), 'pins', 1,
    'rows', 2, 'status', 'done', 'blinkit_requests', 1, 'nominatim_requests', 0, 'errors', 0,
    'left_out', '[]'::jsonb, 'error', '', 'duplicates_dropped', 0, 'files_missing', false);
  row1 jsonb := jsonb_build_object('run_id', 'test-push_run-checks', 'pin_code', '110017',
    'keyword', 'test keyword', 'slot', 1, 'brand', 'A', 'observed_at', '2026-01-05T09:01:00+05:30');
  row2 jsonb := row1 || '{"slot": 2, "brand": "B"}';
  old_time constant timestamptz := '2000-01-01T00:00:00Z';
  n int;
begin
  -- 1. A normal push stores the run and its rows and sets pushed_at.
  n := public.push_run(test_run, jsonb_build_array(row1, row2));
  assert n = 2, 'normal push: push_run did not return 2';
  assert (select count(*) from public.results where run_id = test_id) = 2, 'normal push: results is not 2 rows';
  assert (select pushed_at is not null and status = 'done' from public.runs where run_id = test_id),
    'normal push: run row or pushed_at missing';

  -- 2. A repeat push replaces the rows: same count, new values in.
  n := public.push_run(test_run, jsonb_build_array(row1 || '{"brand": "A2"}', row2));
  assert n = 2 and (select count(*) from public.results where run_id = test_id) = 2, 'repeat push: count changed';
  assert (select brand from public.results where run_id = test_id and slot = 1) = 'A2',
    'repeat push: new value not stored';

  -- 3. A duplicate primary key fails the whole call: run row, results and pushed_at unchanged.
  --    (pushed_at is set to an old time first: now() is fixed inside one transaction, so a leaked write would show.)
  update public.runs set pushed_at = old_time where run_id = test_id;
  begin
    perform public.push_run(test_run || '{"status": "partial"}', jsonb_build_array(row1, row1));
    raise exception 'duplicate key push was accepted';
  exception when unique_violation then
    null;
  end;
  assert (select status = 'done' and pushed_at = old_time from public.runs where run_id = test_id),
    'duplicate key push changed the run row or pushed_at';
  assert (select count(*) from public.results where run_id = test_id) = 2
    and (select brand from public.results where run_id = test_id and slot = 1) = 'A2',
    'duplicate key push changed the results';

  -- 4. A row for a different run, or with no run_id, is refused and changes nothing.
  begin
    perform public.push_run(test_run || '{"status": "partial"}', jsonb_build_array(row1, row2 || '{"run_id": "other-run"}'));
    raise exception 'row for another run was accepted';
  exception when raise_exception then
    if sqlerrm not like 'push_run: every row must belong to run%' then raise; end if;
  end;
  begin
    perform public.push_run(test_run || '{"status": "partial"}', jsonb_build_array(row1, row2 - 'run_id'));
    raise exception 'row with no run_id was accepted';
  exception when raise_exception then
    if sqlerrm not like 'push_run: every row must belong to run%' then raise; end if;
  end;
  assert (select status = 'done' and pushed_at = old_time from public.runs where run_id = test_id),
    'refused push changed the run row or pushed_at';
  assert (select count(*) from public.results where run_id = test_id) = 2, 'refused push changed the results';
  assert not exists (select 1 from public.runs where run_id = 'other-run'), 'refused push created another run';

  -- 5. files_missing and pushed_at are set by the same call; a later full push clears files_missing.
  update public.runs set pushed_at = null where run_id = test_id;
  n := public.push_run(test_run || '{"files_missing": true}', '[]'::jsonb);
  assert n = 0 and (select count(*) from public.results where run_id = test_id) = 0,
    'files_missing push: rows were left';
  assert (select files_missing and pushed_at is not null from public.runs where run_id = test_id),
    'files_missing push: files_missing or pushed_at not set';
  n := public.push_run(test_run, jsonb_build_array(row1, row2));
  assert n = 2 and (select not files_missing from public.runs where run_id = test_id),
    'full push: files_missing not cleared';
end $$;

delete from public.runs where run_id = 'test-push_run-checks';
select 'push_run checks passed' as result, (select count(*) from public.runs where run_id = 'test-push_run-checks') as left_behind;
```

- [ ] **Step 4: Write the seed functions (the bridge read moves here from the sweep)**

In `scripts/supabase/seed_lists.py`, add after `UPSERT = {...}` (above `selftest()`):

```python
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
```

- [ ] **Step 5: Run both to see them pass**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok` for `_t_config_and_lock`, `_t_db_row`, `_t_lists`, `_t_geocode`, `_t_run`, `_t_breaker`, `_t_tick`, `_t_duplicates`, `_t_push`, `_t_migration`, then `selftest passed`.

Run: `/Users/shubhamkr/blowup/.venv/bin/python scripts/supabase/seed_lists.py --selftest`
Expected: `selftest passed`

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/0001_init.sql supabase/tests/push_run_checks.sql scripts/supabase/seed_lists.py scrape/scheduled_sweep.py
git commit -m "feat: Supabase schema migration with push_run checks, and one-time list seeding from the sheet

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Portal run marks, duplicates note, Retry push and `POST /schedule/push`

**Files:**
- Modify: `blinkit_portal/portal.py` (`PUSH_LOCK`, `recent_runs`, `schedule_payload`, POST routes, `post_push`, CSS, runs-table JavaScript)

**Interfaces:**
- Consumes: `sweep.run_records`, `sweep.find_run`, `sweep.push(run_id, manual=True)` (Task 3); `sweep.load_state` (existing).
- Produces:
  - `GET /schedule`: every entry of `runs` gains `"pushed": bool` and `"files_missing": bool` (from state).
  - `POST /schedule/push` body `{"run_id": "YYYY-MM-DD_HHMMSS"}` → 200 `{...schedule payload, "message": "Pushed: N rows" | "Rows file still missing; nothing changed"}`; 400 `{"error": "Unknown run ID."}` for a malformed or unknown ID (or a body that is not an object); 409 `{"error": "push already in progress"}`; 502 `{"error": "Push failed: <reason>"}`.
  - Page: the "Left out / error" cell adds `N duplicates dropped` when the run's `duplicates_dropped` > 0 (older records without the field show nothing).
  - Page: last column of the runs table shows `Download` plus grey `not pushed` while unpushed; for a run in `files_missing`, red `files missing` and a `Retry push` button instead of `Download`.

- [ ] **Step 1: Write the failing check**

Run:

```bash
cd /Users/shubhamkr/blowup && PORTAL_PASSWORD= .venv/bin/python - <<'EOF'
import http.client, json, pathlib, sys, tempfile, threading
sys.path.insert(0, "blinkit_portal")
import portal
import scheduled_sweep as s
d = pathlib.Path(tempfile.mkdtemp())
s.DIR, s.SUPABASE_ENV = d / "sweeps", d / "no.env"   # temp data, no key file: nothing reaches Supabase
s.append_record({"run_id": "2026-01-05_090000", "start": "2026-01-05T09:00:00+05:30",
                 "end": "2026-01-05T09:00:01+05:30", "keywords": [], "pins": 0, "rows": 0, "status": "error",
                 "blinkit_requests": 0, "nominatim_requests": 0, "left_out": [], "errors": 0, "error": "x"})
s.update_state(pushed=["2026-01-05_090000"], files_missing=["2026-01-05_090000"])
portal.Handler.log_message = lambda *a: None          # keep request lines out of the output
srv = portal.ThreadingHTTPServer(("127.0.0.1", 0), portal.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()

def call(method, path, body=None, ctype="application/json"):
    c = http.client.HTTPConnection("127.0.0.1", srv.server_port)
    c.request(method, path, None if body is None else json.dumps(body), {"Content-Type": ctype})
    r = c.getresponse()
    return r.status, json.loads(r.read())

print([(r["run_id"], r["pushed"], r["files_missing"]) for r in call("GET", "/schedule")[1]["runs"]])
print(call("POST", "/schedule/push", {"run_id": "nope"}))
print(call("POST", "/schedule/push", {"run_id": "2099-01-01_000000"}))
print(call("POST", "/schedule/push", ["2026-01-05_090000"]))
print(call("POST", "/schedule/push", {"run_id": "2026-01-05_090000"}, "text/plain")[0])
portal.PUSH_LOCK.acquire()
print(call("POST", "/schedule/push", {"run_id": "2026-01-05_090000"}))
portal.PUSH_LOCK.release()
print(call("POST", "/schedule/push", {"run_id": "2026-01-05_090000"}))
srv.shutdown()
EOF
```

Expected now: one log line `[…] Lists reload failed, using the last copy: Supabase key missing or rejected: check scrape/supabase.env`, then FAIL with `KeyError: 'pushed'` (the runs carry no marks yet).

- [ ] **Step 2: Payload marks and one run parser**

In `blinkit_portal/portal.py`, add after `SWEEP_FILE_RE = ...`:

```python
PUSH_LOCK = threading.Lock()  # one portal push at a time
```

Replace the whole `recent_runs()` function with:

```python
def recent_runs(limit=100):
    """Newest first. A line that does not parse (half-written by a crash) is skipped, so the page always loads."""
    return list(sweep.run_records().values())[::-1][:limit]
```

In `schedule_payload()`, replace:

```python
        "plan": plan, "runs": recent_runs(),
```

with:

```python
        "plan": plan,
        "runs": [{**r, "pushed": r["run_id"] in pushed, "files_missing": r["run_id"] in missing}
                 for r in recent_runs()],
```

and add right after `state = sweep.load_state()` in the same function:

```python
    pushed, missing = set(state.get("pushed", [])), set(state.get("files_missing", []))
```

- [ ] **Step 3: The push endpoint**

In `do_POST`, replace:

```python
                  "/schedule/resume": self.post_resume, "/schedule/reload": self.post_reload}
```

with:

```python
                  "/schedule/resume": self.post_resume, "/schedule/reload": self.post_reload,
                  "/schedule/push": self.post_push}
```

Add after `post_reload()`:

```python
    def post_push(self, data):
        """Retry push: the same push as `scheduled_sweep.py --push --run`, one at a time."""
        run_id = data.get("run_id") if isinstance(data, dict) else None
        if sweep.find_run(run_id) is None:  # run ID pattern and runs.jsonl
            return self.send(400, json.dumps({"error": "Unknown run ID."}))
        if not PUSH_LOCK.acquire(blocking=False):
            return self.send(409, json.dumps({"error": "push already in progress"}))
        try:
            message = sweep.push(run_id, manual=True)
        except Exception as exc:  # the message names scrape/supabase.env at most, never the key
            return self.send(502, json.dumps({"error": f"Push failed: {exc}"}))
        finally:
            PUSH_LOCK.release()
        self.send(200, json.dumps({**schedule_payload(), "message": message}))
```

- [ ] **Step 4: CSS and the runs table**

In the `<style>` block, replace:

```
 .ok{color:#0c831f}.bad{color:#c62828}
```

with:

```
 .ok{color:#0c831f}.bad{color:#c62828}.grey{color:#888}
```

In the page JavaScript, replace:

```js
      const b = btn('Download', 'mini'); b.onclick = () => dl(r.run_id);
      const td = el('td'); td.append(b); tr.append(td); tbody.append(tr);
```

with:

```js
      const td = el('td');
      if (r.files_missing) {
        const retry = btn('Retry push', 'mini');
        retry.onclick = async () => {
          retry.disabled = true;
          try { S = await api('/schedule/push', {run_id: r.run_id}); drawSched(S.message, S.message.startsWith('Pushed')); }
          catch (e) { say(e.message); retry.disabled = false; }
        };
        td.append(el('span', 'files missing', 'bad'), ' ', retry);
      } else {
        const b = btn('Download', 'mini'); b.onclick = () => dl(r.run_id); td.append(b);
        if (!r.pushed) td.append(' ', el('span', 'not pushed', 'grey'));
      }
      tr.append(td); tbody.append(tr);
```

Also in the runs table, replace:

```js
       [r.error, ...r.left_out].filter(Boolean).join('; ')].forEach(v => tr.append(el('td', v)));
```

with:

```js
       [r.error, ...r.left_out, r.duplicates_dropped ? `${r.duplicates_dropped} duplicates dropped` : '']
         .filter(Boolean).join('; ')].forEach(v => tr.append(el('td', v)));
```

- [ ] **Step 5: Check the page script parses**

Run:

```bash
cd /Users/shubhamkr/blowup && .venv/bin/python -c "import sys; sys.path.insert(0, 'blinkit_portal'); import portal; print(portal.PAGE.split('<script>')[1].split('</script>')[0])" \
  | node -e "new Function(require('fs').readFileSync(0, 'utf8')); console.log('JS OK')"
grep -c "innerHTML" blinkit_portal/portal.py
```

Expected: `JS OK`, then `0`.

- [ ] **Step 6: Run the Step 1 check to see it pass**

Run the Step 1 command again.
Expected:

```
[('2026-01-05_090000', True, True)]
(400, {'error': 'Unknown run ID.'})
(400, {'error': 'Unknown run ID.'})
(400, {'error': 'Unknown run ID.'})
415
(409, {'error': 'push already in progress'})
(502, {'error': 'Push failed: Supabase key missing or rejected: check scrape/supabase.env'})
```

(preceded by the same `Lists reload failed …` log line). Also rerun Task 2 Step 6 (portal on port 8791): same output as there.

- [ ] **Step 7: Commit**

```bash
git add blinkit_portal/portal.py
git commit -m "feat: portal marks unpushed runs and runs with missing files, with Retry push

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Live setup and verification

**Files:**
- No tracked files change. Local only: `scrape/supabase.env` (owner writes it), `scrape/sweeps/lists.json`, `scrape/sweeps/state.json`, `scrape/sweeps/runs.jsonl` and run files from one real run.

**Interfaces:**
- Consumes: everything above; the Supabase connector tools `list_organizations`, `get_organization`, `list_projects`, `create_project`, `get_project`, `get_project_url`, `apply_migration`, `list_tables`, `execute_sql`, `get_advisors`, `get_publishable_keys`.

- [ ] **Step 1: Offline checks first**

Run: `.venv/bin/python scrape/scheduled_sweep.py --selftest | tail -1 && .venv/bin/python scripts/supabase/seed_lists.py --selftest`
Expected: `selftest passed` twice (spec test 1).

- [ ] **Step 2: OWNER CHECKPOINT: free-project limit and OK to create**

With the connector: `list_organizations`, then for the owner's organization `get_organization` (plan) and `list_projects` (count that organization's projects whose status is `ACTIVE_HEALTHY`; the free plan allows at most 2 active free projects per organization). Then ask the owner with AskUserQuestion, giving the organization name, its plan and the active project count: "Create Supabase project `blinkit-data` in Mumbai (`ap-south-1`) on the free plan?" If the organization is already at 2 active free projects, offer the spec's choices instead: a new organization, pausing another project, or a paid plan. Do not continue without the owner's OK.

- [ ] **Step 3: Create the project and apply the migration**

1. `create_project` with name `blinkit-data`, region `ap-south-1`, the chosen organization (give any cost confirmation the connector asks for only after the owner's OK in Step 2; free plan, $0). Poll `get_project` until status is `ACTIVE_HEALTHY`.
2. `apply_migration` with name `0001_init` and the full text of `supabase/migrations/0001_init.sql`.
3. `list_tables` (schema `public`): expected exactly the four tables `pins`, `keywords`, `runs`, `results`, each with RLS enabled.
4. `execute_sql`:
   ```sql
   select has_function_privilege('anon', 'public.push_run(jsonb, jsonb)', 'execute') as anon,
          has_function_privilege('authenticated', 'public.push_run(jsonb, jsonb)', 'execute') as authenticated,
          has_function_privilege('service_role', 'public.push_run(jsonb, jsonb)', 'execute') as service_role,
          (select count(*) from pg_policies where schemaname = 'public') as policies;
   ```
   Expected: `false | false | true | 0`.
5. `get_advisors` type `security`: expected only the INFO notice "RLS Enabled No Policy" for the four tables; no ERROR or WARN item. If a WARN appears, stop and report it.
6. Database checks (spec test 8), before any seeding or real push: `execute_sql` with the full text of `supabase/tests/push_run_checks.sql`.
   Expected: one row `push_run checks passed | 0`. Any ERROR (an assertion message such as `duplicate key push changed the results`) is a failure: stop and report it.
   Then `execute_sql`: `select (select count(*) from public.runs) as runs, (select count(*) from public.results) as results;` Expected: `0 | 0` (nothing left behind).

- [ ] **Step 4: OWNER STEP: the secret key (Claude never reads, prints or edits it)**

Give the owner the project URL from `get_project_url` and these instructions:

1. In the Supabase dashboard for `blinkit-data`: Project Settings → API Keys → Secret keys → copy the `default` secret key (`sb_secret_…`).
2. In Terminal:
   ```bash
   cd /Users/shubhamkr/blowup && touch scrape/supabase.env && chmod 600 scrape/supabase.env && nano scrape/supabase.env
   ```
3. Write exactly two lines, then save (Ctrl-O, Enter, Ctrl-X):
   ```
   SUPABASE_URL=<the project URL above>
   SUPABASE_SECRET_KEY=<the secret key>
   ```

Then check, without showing the contents:

```bash
cd /Users/shubhamkr/blowup && stat -f '%N exists, mode %Lp' scrape/supabase.env
grep -cE '^(SUPABASE_URL|SUPABASE_SECRET_KEY)=.' scrape/supabase.env
git check-ignore scrape/supabase.env && git status --porcelain scrape/
```

Expected: `scrape/supabase.env exists, mode 600`, then `2`, then `scrape/supabase.env` and nothing from `git status`. If the mode is not `600`, ask the owner to run `chmod 600 scrape/supabase.env`.

- [ ] **Step 5: Seed and read the lists back (spec test 2)**

Run: `.venv/bin/python scripts/supabase/seed_lists.py`
Expected: `pins 20, keywords 72, categories 9` (one bridge read; the sheet's current counts if the owner changed it).

`execute_sql`:

```sql
select (select count(*) from public.pins where search) as pins,
       (select count(*) from public.keywords where active) as keywords;
select category_rank, category, count(*) as keywords from public.keywords group by 1, 2 order by 1;
```

Expected: `20 | 72`; then 9 rows, ranks 1 to 9 in this order: Beauty & personal care, Health & supplements, Healthy & premium food, Functional beverages, Baby care, Pet care, Home & cleaning, Electronics accessories, Sexual wellness (counts add up to 72).

Start the portal and reload the lists:

```bash
cd /Users/shubhamkr/blowup && PORTAL_PASSWORD= PORT=8791 .venv/bin/python blinkit_portal/portal.py > "$CLAUDE_JOB_DIR/tmp/portal.log" 2>&1 &
PORTAL=$!; sleep 2; B=http://127.0.0.1:8791
curl -s -X POST -H 'Content-Type: application/json' -d '{}' $B/schedule/reload \
  | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); l=d['lists']; print(len(l['pins']), len(l['keywords']), l['top_n'], repr(d['lists_error'])); print(list(dict.fromkeys(k['category'] for k in l['keywords'])))"
test -f scrape/sweeps/lists.json && echo "lists.json saved"
```

Expected: `20 72 10 ''` (10 is the Top N schedule setting), then the 9 categories in the rank order above, then `lists.json saved`. Keep the portal running for later steps.

- [ ] **Step 6: Push the 4 existing runs (spec test 3)**

Run: `.venv/bin/python scrape/scheduled_sweep.py --push`
Expected (unless a launchd tick sent them first, in which case `Nothing to push.`):

```
Run 2026-12-17_211618: Pushed: 30 rows
Run 2026-12-17_211945: Pushed: 20 rows
Run 2026-12-17_212633: Pushed: 0 rows
Run 2026-12-17_212641: Pushed: 30 rows
```

`execute_sql`:

```sql
select r.run_id, r.status, r.rows, r.files_missing, r.pushed_at is not null as pushed,
       (select count(*) from public.results x where x.run_id = r.run_id) as results, r.duplicates_dropped
from public.runs r order by r.run_id;
```

Expected 4 rows: `2026-12-17_211618 | done | 30 | false | true | 30 | 0`, `2026-12-17_211945 | capped | 20 | false | true | 20 | 0`, `2026-12-17_212633 | capped | 0 | false | true | 0 | 0`, `2026-12-17_212641 | done | 30 | false | true | 30 | 0` (80 results in all; these old lines have no `duplicates_dropped`, which counts as 0).

Run: `curl -s $B/schedule | .venv/bin/python -c "import json,sys; print([(r['run_id'], r['pushed'], r['files_missing']) for r in json.load(sys.stdin)['runs']])"`
Expected: the 4 runs, each `True, False`.

- [ ] **Step 7: India time reads back as written (spec test 7)**

Run: `sed -n 2p scrape/sweeps/runs/2026-12-17_212641.csv | cut -d, -f1,6,10`
Expected: `2026-12-17 21:26:47,560034,1`

`execute_sql`:

```sql
select to_char(observed_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') as india, observed_at
from public.results
where run_id = '2026-12-17_212641' and pin_code = '560034' and keyword = 'niacinamide serum' and slot = 1;
```

Expected: `india` = `2026-12-17 21:26:47`; `observed_at` = `2026-12-17 15:56:47+00` (the same instant, shown in UTC).

- [ ] **Step 8: The anon key sees nothing and cannot push (spec test 6)**

Get the publishable key with the connector's `get_publishable_keys` (public by design, starts `sb_publishable_`). It is the one value known only at run time: write it into the `ANON=` line when running the commands.

```bash
cd /Users/shubhamkr/blowup && ANON='<value returned by get_publishable_keys>'
URL=$(grep '^SUPABASE_URL=' scrape/supabase.env | cut -d= -f2-)
for t in pins keywords runs results; do printf '%s ' $t; curl -s "$URL/rest/v1/$t?select=*" -H "apikey: $ANON"; echo; done
curl -s -w ' HTTP %{http_code}\n' -X POST "$URL/rest/v1/rpc/push_run" -H "apikey: $ANON" \
  -H 'Content-Type: application/json' -d '{"run": {}, "rows": []}'
```

(Only the `SUPABASE_URL` line is read from the key file, into a shell variable; nothing is printed from it.)
Expected: `pins []`, `keywords []`, `runs []`, `results []`; then a JSON error with `"code":"42501"` (permission denied for function push_run) and `HTTP 401` (or `403`). Any `200` is a failure: stop and report.

- [ ] **Step 9: One real run, made with a wrong key (spec tests 5 and 4; 3 Blinkit requests, the only live ones)**

1. Keep the current settings and limit the run to 1 keyword and 3 PINs:
   ```bash
   cd /Users/shubhamkr/blowup && cp scrape/sweeps/config.json scrape/sweeps/config.before-live.json
   .venv/bin/python - <<'EOF'
   import sys; sys.path.insert(0, "scrape"); import scheduled_sweep as s
   keep = {"110017", "400050", "560034"}
   pins = s.get_lists(fresh=False)["pins"]
   s.save_config({**s.load_config(), "enabled": False, "keywords_per_run": 1,
                  "exclude_pins": sorted(p["pin"] for p in pins if p["pin"] not in keep)})
   print(len(pins) - len(s.load_config()["exclude_pins"]), "PINs kept")
   EOF
   ```
   Expected: `3 PINs kept`.
2. Swap in a wrong key without reading the real one (the real file moves into the git-ignored `scrape/sweeps/`):
   ```bash
   cd /Users/shubhamkr/blowup && mv scrape/supabase.env scrape/sweeps/supabase.env.real
   install -m 600 /dev/null scrape/supabase.env
   grep '^SUPABASE_URL=' scrape/sweeps/supabase.env.real >> scrape/supabase.env
   echo 'SUPABASE_SECRET_KEY=sb_secret_wrong_on_purpose' >> scrape/supabase.env
   stat -f '%N mode %Lp' scrape/supabase.env
   ```
   Expected: `scrape/supabase.env mode 600`.
3. Run: `.venv/bin/python scrape/scheduled_sweep.py --now` (2 to 4 minutes: two 30–120 s gaps).
   Expected, in order:
   ```
   [...] Lists reload failed, using the last copy: Supabase key missing or rejected: check scrape/supabase.env
   [...] Run <run_id>: done, 30 rows, 3 Blinkit + 0 Nominatim requests
   [...] Run <run_id>: push failed (Supabase key missing or rejected: check scrape/supabase.env); 1 run(s) wait for the next try
   [...] ran
   ```
   (If Blinkit repeated a slot, a `Run <run_id>: dropped N duplicate rows` line comes before the `done` line and `rows` is lower by N.) If the status is `blocked` or `partial`, stop all live Blinkit work and report to the owner (no second run).
4. Run:
   ```bash
   cd /Users/shubhamkr/blowup && RUN=$(tail -1 scrape/sweeps/runs.jsonl | .venv/bin/python -c "import json,sys; print(json.load(sys.stdin)['run_id'])")
   .venv/bin/python -c "import sys; sys.path.insert(0, 'scrape'); import scheduled_sweep as s; print(s.unpushed() == ['$RUN'], s.find_run('$RUN')['status'])"
   ```
   Expected: `True done` (the run finished `done` and waits unpushed).
5. Restore the real key, then tick:
   ```bash
   cd /Users/shubhamkr/blowup && mv scrape/sweeps/supabase.env.real scrape/supabase.env && stat -f '%N mode %Lp' scrape/supabase.env
   .venv/bin/python scrape/scheduled_sweep.py --tick
   ```
   Expected: `scrape/supabase.env mode 600`, then `[...] Run <run_id>: Pushed: 30 rows` and `[...] off` (if a launchd tick pushed it first, only `off`).
6. Print the count query for this run, then pass the printed line to `execute_sql`:
   ```bash
   echo "select count(*) filter (where run_id = '$RUN') as this_run, count(*) as total from public.results;"
   ```
   Expected result: `30 | 110`.
7. Push it again: `.venv/bin/python scrape/scheduled_sweep.py --push --run $RUN`
   Expected: `Pushed: 30 rows`. Repeat the step 6 query: still `30 | 110` (spec test 4: the run lands once).
8. Restore the settings: `mv scrape/sweeps/config.before-live.json scrape/sweeps/config.json`

(If Blinkit returns fewer than 10 products at a PIN, `rows` is below 30; use the run's `rows` value from `runs.jsonl` in every expected count above.)

- [ ] **Step 10: Database checks again, next to real data (spec test 8)**

`execute_sql` with the full text of `supabase/tests/push_run_checks.sql` (the script is rerunnable and touches only its test run ID).
Expected: one row `push_run checks passed | 0`.

Then `execute_sql`:

```sql
select (select count(*) from public.runs) as runs, (select count(*) from public.results) as results,
       (select count(*) from public.runs where run_id like 'test-%') as test_runs;
```

Expected: `5 | 110 | 0` (the real runs are untouched; use the real counts from Step 9 if `rows` was below 30).

- [ ] **Step 11: Existing behaviour and clean up**

1. Rerun Task 2 Step 6's portal commands against the running portal (skip its first two lines and the portal start): the same output except the `/schedule` line, which now prints the lists (not `None`) with an empty error, and the reload line, which prints an empty line (no error).
2. Open `http://127.0.0.1:8791/` in a browser: the Schedule section shows a **Top N** field set to 10, 20 PINs and 72 keywords (groups in the category rank order of Step 5), a **Reload lists** button, and 5 runs with Download buttons and no `not pushed` or `files missing` marks.
3. `kill $PORTAL`
4. Run: `.venv/bin/python scrape/scheduled_sweep.py --push` → `Nothing to push.`; `git status --porcelain` → no output.
5. Restart the owner's portal on port 8787, which still holds the pre-branch code in memory (old Save drops `top_n`, no push marks): `P=$(lsof -tiTCP:8787 -sTCP:LISTEN)`; `ps -o command= -p $P` (command line only; never print its environment, which may hold `PORTAL_PASSWORD`); `kill $P`; start it again with the same command in the same environment, logging to `scrape/sweeps/portal.log`, detached. Check: `curl -s http://127.0.0.1:8787/schedule` (add `-u x:<password>` if it asks) has a `lists` key and no `sheet` key, and the page shows the **Top N** field.

No commit: this task changes no tracked file.

---

## Spec coverage

| Spec item | Task |
|---|---|
| 2 decisions (sweep on this Mac, Supabase, Mumbai, fresh history, lists seeded once) | 4, 6 |
| 3 four tables (no `settings`), `keywords.category_rank`, `runs.duplicates_dropped`, column map in one dict next to COLUMNS, types, empty → null, `+05:30` | 1, 3, 4 |
| 3 `push_run` (one transaction, run-ID guard, revoked from anon/authenticated), indexes, RLS no policies | 4, 6 (Steps 3, 8, 10) |
| 3 key custody (`supabase.env`, git-ignored, mode 600, never printed, errors name the file) | 2, 3, 6 (Step 4) |
| 3 volume, free plan pause (handled as section 4 failures) | 2, 3 (fallback and retry) |
| 4 `get_lists` (rotation order by `category_rank`, `top_n` from config) and `lists.json` fallback; `load_sheet`/`bridge_env`/`sheet.json` leave the sweep | 2 |
| 4 duplicate rows dropped in `run()`, counted, logged once | 3 |
| 4 push after every run; failed push changes nothing else | 3 |
| 4 `runs.jsonl` source of truth, `pushed` in state, crash recovery, the 4 old runs | 3, 6 (Step 6) |
| 4 retry up to 5 per tick oldest first; `--push` | 3 |
| 4 error runs pushed with no rows, never flagged | 3 |
| 4 missing files: pushed once as `files_missing`, logged once, `files_missing` in state, `--push --run` | 3 |
| 4 seeding `scripts/supabase/seed_lists.py` (pins, keywords, `category_rank`) | 4, 6 (Step 5) |
| 5 Top N field, lists from `get_lists` (keyword groups in rank order), Reload lists, local exclude lists unchanged | 2 |
| 5 runs table marks, duplicates note, Retry push, `POST /schedule/push` (400, one at a time) | 5 |
| 6 failure handling (down/paused, crash, bad cell, partial push, 401/403) | 2, 3, 4, 6 (Steps 9, 10) |
| 7 test 1 (selftest items) | 1–5 (`_t_config_and_lock` Top N, `_t_db_row`, `_t_lists`, `_t_duplicates`, `_t_push`, `_t_migration`; portal 400 in Task 5 Step 6) |
| 7 tests 2–8 (live) | 6 (Steps 5, 6, 9, 9, 8, 7, and 3 + 10 for the `push_run_checks.sql` suite) |
| 8 limits (free-project limit, owner chooses) | 6 (Step 2) |
