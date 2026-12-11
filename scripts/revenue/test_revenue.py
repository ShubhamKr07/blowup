"""Tests for revenue.py. Run: python3 -m unittest discover -s scripts/revenue -v
Page snippets here are made up; they only mimic the shape of the real pages."""
import datetime
import email.message
import http.client
import io
import unittest
import urllib.error

import revenue as R

TODAY = datetime.date(2026, 12, 11)


def inc42(title, body):
    return "<html><head><title>%s — Funding, Revenue &amp; Investors (2026) | Inc42</title></head><body>%s</body></html>" % (title, body)


def article(title, body):
    return "<html><head><title>%s - Entrackr</title></head><body><p>%s</p></body></html>" % (title, body)


class Names(unittest.TestCase):
    def test_slugs(self):
        self.assertEqual(R.slugs("Minimalist"), ["minimalist"])
        self.assertEqual(R.slugs("Dot & Key"), ["dot-and-key", "dotandkey"])
        self.assertEqual(R.slugs("The Derma Co"), ["the-derma-co", "derma-co"])
        self.assertEqual(R.slugs("Re'equil"), ["re-equil", "reequil"])

    def test_title_check(self):
        self.assertTrue(R.title_ok(inc42("Dot & Key", ""), "Dot & Key"))
        self.assertTrue(R.title_ok(inc42("Dot and Key", ""), "Dot & Key"))
        self.assertTrue(R.title_ok(inc42("dot &amp; key", ""), "Dot & Key"))
        self.assertFalse(R.title_ok(inc42("Dot & Key Wellness", ""), "Dot & Key"))
        self.assertFalse(R.title_ok("<html>no title</html>", "Dot & Key"))


class Inc42(unittest.TestCase):
    def test_sentence_form(self):
        p = inc42("Glowco", "Glowco reported revenue of ₹517.6 Cr in FY25, an increase of 47.9% from FY24 (₹350.1 Cr).")
        r = R.parse_inc42(p, TODAY)
        self.assertEqual((r["latest"], r["last"], r["fy"], r["note"]), (517.6, 350.1, 25, None))

    def test_summary_line_alone_gives_no_figure(self):
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "Revenue: ₹110 Cr+ (FY25) +10% Prev. FY"), TODAY))

    def test_decrease_sentence(self):
        p = inc42("Glowco", "revenue of ₹80 Cr in FY25, a decrease of 20% from FY24 (₹100 Cr)")
        self.assertEqual(R.parse_inc42(p, TODAY)["last"], 100.0)

    def test_both_forms_differ_sentence_wins_with_note(self):
        p = inc42("Glowco", "Revenue: ₹448.3 Cr+ (FY25) +32.83% Prev. FY ... "
                            "revenue of ₹517.6 Cr in FY25, an increase of 47.9% from FY24 (₹350.1 Cr)")
        r = R.parse_inc42(p, TODAY)
        self.assertEqual(r["latest"], 517.6)
        self.assertEqual(r["note"], "page also shows Rs 448.3 Cr")

    def test_newest_fy_wins_over_older_sentence_first(self):
        p = inc42("Glowco", "revenue of ₹50 Cr in FY23, an increase of 5% from FY22 (₹47.6 Cr). "
                            "revenue of ₹70 Cr in FY24, an increase of 40% from FY23 (₹50 Cr).")
        self.assertEqual(R.parse_inc42(p, TODAY)["fy"], 24)

    def test_near_conflict_is_still_a_conflict_but_rounding_agrees(self):
        near = inc42("Glowco", "revenue of ₹517.6 Cr in FY25, an increase of 5% from FY24 (₹490 Cr). "
                               "revenue of ₹517.4 Cr in FY25, an increase of 5% from FY24 (₹490 Cr).")
        self.assertIsNone(R.parse_inc42(near, TODAY))
        rounded = inc42("Glowco", "revenue of ₹515 Cr in FY25, an increase of 5% from FY24 (₹490 Cr). "
                                  "revenue of ₹514.8 Cr in FY25, an increase of 5% from FY24 (₹490.2 Cr).")
        self.assertEqual(R.parse_inc42(rounded, TODAY)["latest"], 514.8)

    def test_conflicting_sentences_same_fy_is_a_miss(self):
        p = inc42("Glowco", "revenue of ₹50 Cr in FY25, an increase of 5% from FY24 (₹47.6 Cr). "
                            "revenue of ₹60 Cr in FY25, an increase of 5% from FY24 (₹57 Cr).")
        self.assertIsNone(R.parse_inc42(p, TODAY))

    def test_previous_year_not_fy_minus_one_is_dropped(self):
        p = inc42("Glowco", "revenue of ₹50 Cr in FY25, an increase of 25% from FY23 (₹40 Cr)")
        self.assertIsNone(R.parse_inc42(p, TODAY)["last"])

    def test_lakh_and_future_fy_ignored(self):
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "revenue of ₹50 L in FY25, an increase of 5% from FY24 (₹47 L)"), TODAY))
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "revenue of ₹50 Cr in FY29, an increase of 5% from FY28 (₹47 Cr)"), TODAY))
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "No financials yet."), TODAY))

    def test_funding(self):
        body = "revenue of ₹50 Cr in FY25, an increase of 5% from FY24 (₹47.6 Cr) Last funding: DATE"
        self.assertEqual(R.parse_inc42(inc42("Glowco", body.replace("DATE", "28/07/2025")), TODAY)["funding"], "Y")
        self.assertEqual(R.parse_inc42(inc42("Glowco", body.replace("DATE", "28/07/2021")), TODAY)["funding"], "N")
        self.assertIsNone(R.parse_inc42(inc42("Glowco", body.replace("DATE", "unknown")), TODAY)["funding"])

    def test_fy_now(self):
        self.assertEqual(R.fy_now(datetime.date(2026, 3, 31)), 26)
        self.assertEqual(R.fy_now(datetime.date(2026, 4, 1)), 27)


class Entrackr(unittest.TestCase):
    def test_sentence_with_and_without_from(self):
        p = article("Glowco FY25 revenue grows", "Glowco's revenue from operations grew 49% to Rs 517 crore in FY25 "
                                                  "from Rs 347 crore in FY24. Losses narrowed.")
        self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY), {"fy": 25, "latest": 517.0, "last": 347.0})
        p = article("Glowco numbers", "Glowco posted revenue of Rs 120 crore in FY2025.")
        self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY), {"fy": 25, "latest": 120.0, "last": None})

    def test_rounded_headline_agrees_with_precise_body(self):
        p = article("Glowco revenue spikes 48% to Rs 515 Cr in FY25",
                    "Glowco revenue spikes 48% to Rs 515 Cr in FY25. "
                    "Glowco's revenue from operations spiked to Rs 514.8 crore in FY25, from Rs 347.4 crore in FY24.")
        self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY), {"fy": 25, "latest": 514.8, "last": 347.4})

    def test_financial_year_range_is_not_read_as_its_first_year(self):
        p = article("Glowco FY25", "Glowco's revenue rose to Rs 100 crore in FY2024-25 from Rs 80 crore in FY2023-24.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_short_and_quoted_years_still_read(self):
        for fy in ("FY25", "FY2025", "FY'25", "FY 25"):
            p = article("Glowco FY25", "Glowco's revenue rose to Rs 60 crore in %s." % fy)
            self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY)["fy"], 25, fy)

    def test_half_rounds_up_for_agreement(self):
        p = article("Glowco FY25", "Glowco's revenue was Rs 515 crore in FY25. Glowco's revenue hit Rs 514.5 crore in FY25.")
        self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY)["latest"], 514.5)

    def test_different_precise_figures_conflict(self):
        p = article("Glowco FY25", "Glowco's revenue was Rs 514.8 crore in FY25. Glowco's revenue hit Rs 514.6 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_other_company_sentence_ignored(self):
        p = article("Glowco and peers: FY25 roundup", "Glowco raised funds last year. "
                                                       "Rivalco's revenue rose to Rs 900 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_title_must_name_brand(self):
        p = article("Beauty startups in FY25", "Glowco's revenue rose to Rs 100 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_amount_too_far_from_revenue(self):
        p = article("Glowco update", "Glowco's revenue " + "x" * 130 + " Rs 100 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_ampersand_brand(self):
        p = article("Dot & Key FY25", "Dot and Key's revenue rose to Rs 300 crore in FY25.")
        self.assertEqual(R.parse_entrackr(p, "Dot & Key", TODAY)["latest"], 300.0)

    def test_article_links_page_order_revenue_only(self):
        tag = ('<a href="/fintrackr/glowco-nears-rs-70-cr-income-in-fy26-1300">a</a>'
               '<a href="https://entrackr.com/news/glowco-raises-rs-10-cr-1200">b</a>'
               '<a href="/2024/09/glowco-posts-rs-35-cr-revenue-in-fy24/">c</a>'
               '<a href="/fintrackr/glowco-nears-rs-70-cr-income-in-fy26-1300">dup</a>'
               '<a href="/rss/tags/glowco">feed</a>')
        self.assertEqual(R.article_links(tag), ["/fintrackr/glowco-nears-rs-70-cr-income-in-fy26-1300",
                                                "/2024/09/glowco-posts-rs-35-cr-revenue-in-fy24/"])


class FakeOpener:
    """Answers from a dict url -> str body or int HTTP code or (code, location) or Exception."""

    def __init__(self, pages):
        self.pages, self.seen = pages, []

    def open(self, req, timeout):
        url = req.full_url
        self.seen.append((url, req.get_header("User-agent")))
        a = self.pages.get(url, 404)
        if isinstance(a, Exception):
            raise a
        if isinstance(a, tuple) or isinstance(a, int):
            code, loc = a if isinstance(a, tuple) else (a, None)
            h = email.message.Message()
            if loc:
                h["Location"] = loc
            raise urllib.error.HTTPError(url, code, "x", h, None)
        return io.BytesIO(a.encode())


class Clock:
    def __init__(self):
        self.t, self.slept = 1000.0, []

    def now(self):
        return self.t

    def sleep(self, s):
        self.slept.append(s)
        self.t += s


def fetcher(pages):
    o, c = FakeOpener(pages), Clock()
    return R.Fetcher(opener=o, clock=c.now, sleep=c.sleep), o, c


ROBOTS = "https://inc42.com/robots.txt"


class Fetching(unittest.TestCase):
    def test_robots_fetched_with_our_agent_and_disallowed_never_requested(self):
        f, o, _ = fetcher({ROBOTS: "User-agent: *\nDisallow: /company/secret/\n"})
        self.assertIsNone(f.get("https://inc42.com/company/secret/"))
        self.assertEqual(o.seen, [(ROBOTS, R.AGENT)])

    def test_robots_unreadable_means_retry_and_no_request(self):
        for answer in (503, 403, 404, (301, "/elsewhere"), OSError("timeout"), http.client.IncompleteRead(b"")):
            f, o, _ = fetcher({ROBOTS: answer})
            with self.assertRaises(R.Retry):
                f.get("https://inc42.com/company/glowco/")
            with self.assertRaises(R.Retry):
                f.get("https://inc42.com/company/other/")  # the site is stopped: robots.txt not asked again
            self.assertEqual([u for u, _ in o.seen], [ROBOTS], answer)

    def test_truncated_page_is_a_retry(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": http.client.IncompleteRead(b"x")})
        with self.assertRaises(R.Retry):
            f.get("https://inc42.com/company/a/")

    def test_redirect_must_stay_https_and_go_somewhere_new(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": (301, "http://inc42.com/company/a/"),
                           "https://inc42.com/company/b/": (301, "")})
        self.assertIsNone(f.get("https://inc42.com/company/a/"))
        self.assertIsNone(f.get("https://inc42.com/company/b/"))
        self.assertEqual(len([u for u, _ in o.seen if u != ROBOTS]), 2)

    def test_redirect_to_home_page_is_no_page(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": (301, "https://inc42.com/")})
        self.assertIsNone(f.get("https://inc42.com/company/a/"))
        self.assertEqual(f.trail, ["https://inc42.com/company/a/ redirect to home page (no page)"])
        self.assertEqual(len([u for u, _ in o.seen if u != ROBOTS]), 1)

    def test_trail_says_what_each_address_gave(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": 404, "https://inc42.com/company/b/": "B"})
        f.allow(2)
        f.get("https://inc42.com/company/a/")
        f.get("https://inc42.com/company/b/")
        f.get("https://inc42.com/company/c/")
        self.assertEqual(f.trail, ["https://inc42.com/company/a/ 404", "https://inc42.com/company/b/ read",
                                   "https://inc42.com/company/c/ not read (page budget)"])
        f.allow(1)
        self.assertEqual(f.trail, [])

    def test_page_budget_counts_redirect_hops(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": (301, "/company/a-co/"),
                           "https://inc42.com/company/a-co/": "page", "https://inc42.com/company/b/": "B"})
        f.allow(2)
        self.assertEqual(f.get("https://inc42.com/company/a/"), "page")
        self.assertEqual(f.trail[0], "https://inc42.com/company/a/ redirect to https://inc42.com/company/a-co/")
        self.assertIsNone(f.get("https://inc42.com/company/b/"))
        self.assertEqual(len([u for u, _ in o.seen if u != ROBOTS]), 2)
        f.allow(1)
        self.assertEqual(f.get("https://inc42.com/company/b/"), "B")

    def test_requests_are_gap_seconds_apart(self):
        f, o, c = fetcher({ROBOTS: "", "https://inc42.com/company/a/": "A", "https://inc42.com/company/b/": "B"})
        f.get("https://inc42.com/company/a/")
        f.get("https://inc42.com/company/b/")
        self.assertEqual(c.slept, [R.GAP, R.GAP])

    def test_same_site_redirect_followed_once_if_allowed(self):
        f, o, _ = fetcher({ROBOTS: "User-agent: *\nDisallow: /blocked/\n",
                           "https://inc42.com/company/a/": (301, "/company/a-co/"),
                           "https://inc42.com/company/a-co/": "page",
                           "https://inc42.com/company/b/": (302, "https://other.example/x"),
                           "https://inc42.com/company/c/": (302, "/blocked/c")})
        self.assertEqual(f.get("https://inc42.com/company/a/"), "page")
        self.assertIsNone(f.get("https://inc42.com/company/b/"))
        self.assertIsNone(f.get("https://inc42.com/company/c/"))
        self.assertNotIn("https://other.example/x", [u for u, _ in o.seen])
        self.assertNotIn("https://inc42.com/blocked/c", [u for u, _ in o.seen])

    def test_refusal_stops_the_site(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": 429})
        with self.assertRaises(R.Retry):
            f.get("https://inc42.com/company/a/")
        with self.assertRaises(R.Retry):
            f.get("https://inc42.com/company/b/")
        self.assertNotIn("https://inc42.com/company/b/", [u for u, _ in o.seen])


SENTENCE = "Glowco reported revenue of ₹50 Cr in FY25, an increase of 25% from FY24 (₹40 Cr). Last funding: 01/01/2026"


class Lookup(unittest.TestCase):
    def test_found_on_inc42(self):
        pages = {"https://inc42.com/company/glowco/": inc42("Glowco", SENTENCE)}
        kind, e = R.lookup(pages.get, "Glowco", TODAY)
        self.assertEqual(kind, "found")
        self.assertEqual(e, {"brand": "Glowco", "latest": 50.0, "last": 40.0, "fy": 25, "funding": "Y",
                             "source": "Unconfirmed: Inc42 FY25 https://inc42.com/company/glowco/"})

    def test_wrong_company_page_falls_back_to_entrackr(self):
        pages = {"https://inc42.com/company/glowco/": inc42("Glowco Foods", SENTENCE),
                 "https://entrackr.com/tags/glowco": '<a href="/news/glowco-fy25-revenue-500">x</a>',
                 "https://entrackr.com/news/glowco-fy25-revenue-500":
                     article("Glowco FY25", "Glowco's revenue rose to Rs 60 crore in FY25 from Rs 50 crore in FY24.")}
        kind, e = R.lookup(pages.get, "Glowco", TODAY)
        self.assertEqual((kind, e["latest"], e["funding"]), ("found", 60.0, None))
        self.assertEqual(e["source"], "Unconfirmed: Entrackr FY25 https://entrackr.com/news/glowco-fy25-revenue-500")

    def test_all_sources_answer_without_figure_is_a_miss(self):
        kind, e = R.lookup({}.get, "Glowco", TODAY)
        self.assertEqual(kind, "miss")
        self.assertEqual(e, {"brand": "Glowco", "latest": None, "source": "Not found: Inc42, Entrackr (2026-12-11)"})

    def test_a_retryable_failure_is_not_a_miss(self):
        def get(url):
            if "inc42" in url:
                raise R.Retry("timeout")
            return None
        self.assertEqual(R.lookup(get, "Glowco", TODAY), ("retry", "timeout"))

    def test_home_page_redirect_tries_the_second_spelling(self):
        o = FakeOpener({"https://inc42.com/robots.txt": "",
                        "https://inc42.com/company/dot-and-key/": (301, "https://inc42.com/"),
                        "https://inc42.com/company/dotandkey/": inc42("Dot & Key",
                            "revenue of ₹60 Cr in FY25, an increase of 20% from FY24 (₹50 Cr)")})
        c = Clock()
        f = R.Fetcher(opener=o, clock=c.now, sleep=c.sleep)
        f.allow(R.MAX_PAGES)
        kind, e = R.lookup(f.get, "Dot & Key", TODAY)
        self.assertEqual((kind, e["latest"], e["last"]), ("found", 60.0, 50.0))
        self.assertIn("https://inc42.com/company/dotandkey/", e["source"])

    def test_inc42_unreachable_uses_the_entrackr_figure(self):
        hit = {"https://entrackr.com/tags/glowco": '<a href="/news/glowco-fy25-revenue-500">x</a>',
               "https://entrackr.com/news/glowco-fy25-revenue-500":
                   article("Glowco FY25", "Glowco's revenue rose to Rs 60 crore in FY25.")}

        def get(url):
            if "inc42" in url:
                raise R.Retry("inc42.com refused (HTTP 429)")
            return hit.get(url)
        kind, e = R.lookup(get, "Glowco", TODAY)
        self.assertEqual((kind, e["latest"], e["funding"]), ("found", 60.0, None))
        self.assertEqual(e["source"], "Unconfirmed: Entrackr FY25 https://entrackr.com/news/glowco-fy25-revenue-500")

    def test_lookup_never_asks_more_than_the_page_budget(self):
        o = FakeOpener({"https://inc42.com/robots.txt": "", "https://entrackr.com/robots.txt": "",
                        "https://entrackr.com/tags/dotandkey":
                            "".join('<a href="/news/dot-and-key-fy25-revenue-%d">x</a>' % i for i in range(5))})
        c = Clock()
        f = R.Fetcher(opener=o, clock=c.now, sleep=c.sleep)
        f.allow(R.MAX_PAGES)
        R.lookup(f.get, "Dot & Key", TODAY)
        self.assertLessEqual(len([u for u, _ in o.seen if not u.endswith("/robots.txt")]), R.MAX_PAGES)

    def test_entrackr_retry_after_inc42_answered_is_a_retry(self):
        def get(url):
            if "entrackr" in url:
                raise R.Retry("entrackr.com HTTP 503")
            return None
        self.assertEqual(R.lookup(get, "Glowco", TODAY), ("retry", "entrackr.com HTTP 503"))

import contextlib
import lookup as CLI


class Command(unittest.TestCase):
    def run_cli(self, argv, results, write_reply=None):
        calls = []

        def call(body):
            calls.append(body)
            if "found" in body:
                return write_reply or {"ok": True, "written": [e["brand"] for e in body["found"]], "skipped": []}
            return {"ok": True, "todo": list(results)}

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = CLI.main(argv, call=call, look=lambda get, b, t: results[b], today=TODAY)
        return code, calls, out.getvalue()

    def test_writes_found_and_misses_but_not_retries(self):
        hit = {"brand": "A", "latest": 50.0, "last": None, "fy": 25, "funding": None, "source": "Unconfirmed: Inc42 FY25 u"}
        miss = {"brand": "B", "latest": None, "source": "Not found: Inc42, Entrackr (2026-12-11)"}
        code, calls, out = self.run_cli([], {"A": ("found", hit), "B": ("miss", miss), "C": ("retry", "timeout")})
        self.assertEqual(code, 0)
        self.assertEqual(calls[1], {"op": "revenue", "found": [hit, miss]})
        self.assertIn("summary: 1 found, 1 not found, 1 to retry (C)", out)

    def test_dry_run_writes_nothing(self):
        code, calls, out = self.run_cli(["--dry-run"], {"A": ("retry", "x")})
        self.assertEqual(len(calls), 1)
        self.assertIn("dry run: nothing written", out)

    def test_unknown_argument_is_refused_before_any_call(self):
        code, calls, out = self.run_cli(["--dryrun"], {})
        self.assertEqual((code, calls), (2, []))

    def test_one_brand_error_does_not_lose_the_others(self):
        hit = {"brand": "A", "latest": 50.0, "last": None, "fy": 25, "funding": None, "source": "Unconfirmed: Inc42 FY25 u"}
        calls, out = [], io.StringIO()

        def call(body):
            calls.append(body)
            return {"ok": True, "written": ["A"], "skipped": []} if "found" in body else {"ok": True, "todo": ["A", "B"]}

        def look(get, b, t):
            if b == "B":
                raise ValueError("boom")
            return ("found", hit)
        with contextlib.redirect_stdout(out):
            code = CLI.main([], call=call, look=look, today=TODAY)
        self.assertEqual(code, 0)
        self.assertEqual(calls[1]["found"], [hit])
        self.assertIn("RETRY  B: unexpected ValueError: boom", out.getvalue())

    def test_page_budget_miss_is_marked(self):
        miss = {"brand": "A", "latest": None, "source": "Not found: Inc42, Entrackr (2026-12-11)"}
        calls, out = [], io.StringIO()

        def call(body):
            calls.append(body)
            return {"ok": True, "written": ["A"], "skipped": []} if "found" in body else {"ok": True, "todo": ["A"]}

        def look(get, b, t):
            get.__self__.trail.append("https://entrackr.com/news/a-revenue-1 not read (page budget)")
            return ("miss", dict(miss))
        with contextlib.redirect_stdout(out):
            CLI.main([], call=call, look=look, today=TODAY)
        self.assertEqual(calls[1]["found"][0]["source"], "Not found: Inc42, Entrackr (2026-12-11; page budget)")

    def test_bridge_refusal_is_reported(self):
        code, calls, out = self.run_cli([], {"A": ("miss", {"brand": "A", "latest": None, "source": "Not found"})},
                                        write_reply={"ok": False, "error": "headers_mismatch"})
        self.assertEqual(code, 1)
        self.assertIn("bridge refused the write", out)


if __name__ == "__main__":
    unittest.main()
