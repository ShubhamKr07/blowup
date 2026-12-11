"""Revenue lookup for Prospects: find a brand's revenue on allowed public pages.

Spec: docs/superpowers/specs/2026-12-11-revenue-lookup-design.md. Standard library only. Sources, in order:
the Inc42 company page, then the brand's Entrackr tag page and at most 2 of its revenue articles.
robots.txt is obeyed, requests are at least GAP seconds apart, and a site that refuses (403/429) is not asked again
in the run.
"""
import datetime
import html
import http.client
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

AGENT = "BlowUpRevenueResearch/0.1"
GAP = 10.0          # seconds between any two requests, robots.txt included
MAX_PAGES = 5       # page requests per brand (robots.txt not counted)
INC42 = "https://inc42.com/company/%s/"
ENTRACKR = "https://entrackr.com"
NUM = r"(\d[\d,]*(?:\.\d+)?)"


class Retry(Exception):
    """A failure worth trying again on a later run (network, timeout, 5xx, refusal, robots.txt unreadable)."""


# ---- names -------------------------------------------------------------------------------------------------

def norm(s):
    """Lower case, '&' read as 'and', everything but letters and digits dropped."""
    return re.sub(r"[^a-z0-9]+", "", html.unescape(s).lower().replace("&", " and "))


def slugs(brand):
    """Address slugs to try, in order: 'Dot & Key' -> ['dot-and-key', 'dotandkey']."""
    s = re.sub(r"[^a-z0-9]+", "-", brand.lower().replace("&", " and ")).strip("-")
    alt = s[4:] if s.startswith("the-") else s.replace("-", "")
    return [s] if not alt or alt == s else [s, alt]


def page_title(page):
    """The <title> up to the first ' — ', ' - ' or ' | '."""
    m = re.search(r"<title[^>]*>(.*?)</title>", page, re.S | re.I)
    if not m:
        return ""
    t = " ".join(html.unescape(m.group(1)).split())
    cuts = [i for i in (t.find(" — "), t.find(" - "), t.find(" | ")) if i >= 0]
    return t[:min(cuts)] if cuts else t


def title_ok(page, brand):
    return norm(page_title(page)) == norm(brand)


def page_text(page):
    """Visible text: scripts and styles dropped, tags replaced by spaces, entities decoded, spaces collapsed."""
    t = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S | re.I)
    t = re.sub(r"<[^>]+>", " ", t)
    return " ".join(html.unescape(t).split())


# ---- figures -----------------------------------------------------------------------------------------------

def fy_now(today):
    """Indian financial year number: April 2026 to March 2027 is FY27."""
    return today.year % 100 + (1 if today.month >= 4 else 0)


def fy_of(s):
    return int(s) % 100


def amount(s):
    return float(s.replace(",", ""))


def _newest(cands, today):
    """Candidates (fy, latest, ...) with a valid FY (FY18 to now) and latest > 0; those of the newest FY."""
    ok = [c for c in cands if 18 <= c["fy"] <= fy_now(today) and c["latest"] > 0]
    if not ok:
        return []
    top = max(c["fy"] for c in ok)
    return [c for c in ok if c["fy"] == top]


def _decimals(x):
    t = fmt(x)
    return len(t) - t.index(".") - 1 if "." in t else 0


def _same(a, b):
    """Equal, or one is the other rounded (a headline's 'Rs 515 Cr' for the body's 'Rs 514.8 crore')."""
    d = min(_decimals(a), _decimals(b))
    return abs(a - b) <= 0.5 * 10 ** -d + 1e-9  # not round(): banker's rounding makes 514.5 -> 514


def _one(cands):
    """The figure among same-FY candidates, or None when two of them differ beyond rounding (a conflict).
    Agreeing figures give the one with a previous year, then the most precise."""
    if any(not _same(a["latest"], b["latest"]) for a in cands for b in cands):
        return None
    return max(cands, key=lambda c: (c["last"] is not None, _decimals(c["latest"])))


INC42_SENTENCE = re.compile(
    r"revenue of ₹\s?" + NUM + r" Cr in FY ?(\d{2,4}), an? (increase|decrease) of ([\d.]+)% from FY ?(\d{2,4})"
    r" \(₹\s?" + NUM + r" Cr\)", re.I)
INC42_SUMMARY = re.compile(r"Revenue: ₹\s?" + NUM + r" Cr\+? \(FY ?(\d{2,4})\)", re.I)
INC42_FUNDING = re.compile(r"Last funding:\s*(\d{2})/(\d{2})/(\d{4})")


def parse_inc42(page, today):
    """{latest, last, fy, funding, note} from an Inc42 company page, or None (no figure, or a conflict).
    Figures come only from the FAQ sentence 'reported revenue of ...': the page's 'Revenue: ... (FYyy)' summary line
    can be a different measure (seen: Rs 448.3 Cr against the sentence's and Entrackr's operating revenue of about
    Rs 515 Cr), so it is only noted when it differs."""
    text = page_text(page)
    sent = []
    for m in INC42_SENTENCE.finditer(text):
        fy, prev, b = fy_of(m.group(2)), fy_of(m.group(5)), amount(m.group(6))
        sent.append({"fy": fy, "latest": amount(m.group(1)), "last": b if prev == fy - 1 and b > 0 else None})
    newest = _newest(sent, today)
    pick = _one(newest) if newest else None
    if pick is None:
        return None
    note = None
    for m in INC42_SUMMARY.finditer(text):
        a = amount(m.group(1))
        if fy_of(m.group(2)) == pick["fy"] and not _same(a, pick["latest"]):
            note = "page also shows Rs %s Cr" % fmt(a)
            break
    return {"latest": pick["latest"], "last": pick["last"], "fy": pick["fy"], "funding": funding(text, today),
            "note": note}


def funding(text, today):
    """Y if the page's last funding date is within 730 days of today, N if older, None if no date."""
    m = INC42_FUNDING.search(text)
    if not m:
        return None
    try:
        d = datetime.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None
    return "Y" if 0 <= (today - d).days <= 730 else "N"


def fmt(x):
    return ("%.1f" % x).rstrip("0").rstrip(".")


ARTICLE_LINK = re.compile(
    r'href="(?:https://entrackr\.com)?(/(?:fintrackr|news|snippets|exclusive|report|\d{4}/\d{2})/[^"#?]+)"')
REVENUE_SLUG = re.compile(r"revenue|income|fy-?\d|profit|loss")


def article_links(tag_page):
    """Revenue-related article paths on an Entrackr tag page, in page order (the tag page lists newest first)."""
    paths = []
    for p in ARTICLE_LINK.findall(tag_page):
        if p not in paths and REVENUE_SLUG.search(p.rstrip("/").rsplit("/", 1)[-1]):
            paths.append(p)
    return paths


def brand_pattern(brand):
    """The brand as it may be written in a sentence: words in order, '&' or 'and' between, any punctuation."""
    words = re.findall(r"[A-Za-z0-9]+|&", brand)
    parts = ["(?:&|and)" if w == "&" or w.lower() == "and" else re.escape(w) for w in words]
    return re.compile(r"\b" + r"\W*".join(parts) + r"\b", re.I)


ENTRACKR_FIGURE = re.compile(
    r"revenue.{0,120}?Rs\.?\s?" + NUM + r"\s?(?:crore|Cr)\b\s+in\s+FY\s?'?(\d{2,4})(?!\d|-\d)"
    r"(?:.{0,80}?from\s+Rs\.?\s?" + NUM + r"\s?(?:crore|Cr)\b\s+in\s+FY\s?'?(\d{2,4})(?!\d|-\d))?", re.I)


def parse_entrackr(page, brand, today):
    """{latest, last, fy} from an Entrackr article about this brand, or None."""
    if norm(brand) not in norm(page_title(page)):
        return None
    who = brand_pattern(brand)
    cands = []
    for sentence in re.split(r"(?<=[.!?])\s+", page_text(page)):
        b, r = who.search(sentence), re.search(r"revenue", sentence, re.I)
        if not b or not r or b.start() > r.start():
            continue
        m = ENTRACKR_FIGURE.search(sentence, r.start())
        if not m:
            continue
        fy = fy_of(m.group(2))
        last = None
        if m.group(3) and fy_of(m.group(4)) == fy - 1 and amount(m.group(3)) > 0:
            last = amount(m.group(3))
        cands.append({"fy": fy, "latest": amount(m.group(1)), "last": last})
    newest = _newest(cands, today)
    return _one(newest) if newest else None


# ---- fetching ----------------------------------------------------------------------------------------------

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # urllib then raises HTTPError with the 3xx code; Fetcher decides


class Fetcher:
    """Polite GET: robots.txt per site (fetched with AGENT; unreadable means retry), GAP seconds between requests,
    at most `left` page requests until allow() is called again, no automatic redirects, one same-site redirect
    followed if allowed, a refusing site stopped for the run."""

    def __init__(self, opener=None, clock=time.monotonic, sleep=time.sleep):
        self.opener = opener or urllib.request.build_opener(_NoRedirect)
        self.clock, self.sleep = clock, sleep
        self.robots, self.stopped, self.last = {}, set(), None
        self.left, self.trail = MAX_PAGES, []

    def allow(self, pages):
        """Page requests the next brand may make (robots.txt not counted, redirect hops counted)."""
        self.left, self.trail = pages, []  # trail: what each address gave, for the MISS line

    def _open(self, url):
        if self.last is not None:
            wait = GAP - (self.clock() - self.last)
            if wait > 0:
                self.sleep(wait)
        self.last = self.clock()
        req = urllib.request.Request(url, headers={"User-Agent": AGENT})
        with self.opener.open(req, timeout=20) as resp:
            return resp.read(3_000_000).decode("utf-8", "replace")

    def _rules(self, host):
        if host not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                rp.parse(self._open("https://%s/robots.txt" % host).splitlines())
            except urllib.error.HTTPError as e:
                self.stopped.add(host)  # nothing more is asked of this site in the run
                raise Retry("%s robots.txt unreadable (HTTP %d)" % (host, e.code))
            except (urllib.error.URLError, OSError, http.client.HTTPException) as e:
                self.stopped.add(host)
                raise Retry("%s robots.txt unreadable (%s)" % (host, e))
            self.robots[host] = rp
        return self.robots[host]

    def get(self, url, hops=1):
        """The page's HTML, or None when there is no page (404/410, disallowed, redirect elsewhere). Raises Retry."""
        host = urllib.parse.urlsplit(url).netloc
        if host in self.stopped:
            raise Retry("%s refused earlier in this run" % host)
        # A used-up page budget reads as no page (a rerun would hit the same cap); lookup.py marks such a miss
        # 'page budget' in H (owner, 2026-12-11).
        if not self._rules(host).can_fetch(AGENT, url):
            self.trail.append(url + " disallowed")
            return None
        if self.left <= 0:
            self.trail.append(url + " not read (page budget)")
            return None
        self.left -= 1
        try:
            page = self._open(url)
            self.trail.append(url + " read")
            return page
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                self.trail.append("%s %d" % (url, e.code))
                return None
            if e.code in (403, 429):
                self.stopped.add(host)
                raise Retry("%s refused (HTTP %d)" % (host, e.code))
            if e.code in (301, 302, 303, 307, 308):
                to = urllib.parse.urljoin(url, e.headers.get("Location") or "")
                same = urllib.parse.urlsplit(to)
                if same.netloc == host and same.path in ("", "/"):  # the site's answer for an unknown company
                    self.trail.append("%s redirect to home page (no page)" % url)
                    return None
                if hops > 0 and to != url and same.scheme == "https" and same.netloc == host:
                    self.trail.append("%s redirect to %s" % (url, to))
                    return self.get(to, hops - 1)
                self.trail.append("%s redirect to %s not followed" % (url, to))
                return None
            raise Retry("%s HTTP %d" % (url, e.code))
        except (urllib.error.URLError, OSError, http.client.HTTPException) as e:
            raise Retry("%s %s" % (url, e))


# ---- one brand ---------------------------------------------------------------------------------------------

def lookup(get, brand, today):
    """('found', entry) | ('miss', entry) | ('retry', reason). get(url) -> HTML or None, may raise Retry.
    If Inc42 cannot be reached, an Entrackr figure is still used (owner, 2026-12-11); with no Entrackr figure the brand
    is a retry, not a miss, because Inc42 never answered."""
    retry = None
    try:
        for s in slugs(brand):
            url = INC42 % s
            p = get(url)
            if p is None:
                continue
            r = parse_inc42(p, today) if title_ok(p, brand) else None
            if r:
                src = "Unconfirmed: Inc42 FY%d %s" % (r["fy"], url) + ("; " + r["note"] if r["note"] else "")
                return "found", entry(brand, r, r["funding"], src)
            break
    except Retry as e:
        retry = str(e)
    try:
        tag = None
        for s in slugs(brand):
            tag = get(ENTRACKR + "/tags/" + s)
            if tag is not None:
                break
        results = []
        for path in article_links(tag or "")[:2]:
            p = get(ENTRACKR + path)
            r = parse_entrackr(p, brand, today) if p else None
            if r:
                results.append((r, ENTRACKR + path))
    except Retry as e:
        return "retry", retry or str(e)
    if results:
        top = max(r["fy"] for r, _ in results)
        r, url = next(x for x in results if x[0]["fy"] == top)
        return "found", entry(brand, r, None, "Unconfirmed: Entrackr FY%d %s" % (r["fy"], url))
    if retry:
        return "retry", retry
    return "miss", {"brand": brand, "latest": None, "source": "Not found: Inc42, Entrackr (%s)" % today.isoformat()}


def entry(brand, r, fund, source):
    return {"brand": brand, "latest": r["latest"], "last": r["last"], "fy": r["fy"], "funding": fund,
            "source": source}
