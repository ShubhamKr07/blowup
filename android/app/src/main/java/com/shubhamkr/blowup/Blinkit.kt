package com.shubhamkr.blowup

/**
 * Blinkit screen texts the adapter looks for. From the spike (phone layout, guest); confirmed or corrected on the tablet
 * in the calibration task, which is the only place these should change.
 */
object BlinkitLabels {
    /** The home search bar shows a rotating placeholder that starts with: Search " */
    const val SEARCH_BAR = "Search \""
    /** Opens the location picker from the cold-start popup; otherwise the header's address line (it has a comma) is tapped. */
    val PICKER_OPENERS = arrayOf("Select location manually")
    val LOCATION_SEARCH = arrayOf("Search delivery location", "Search for area")
    /** The button at the bottom; the screen's title says the same, so only matches below the header count. */
    val CONFIRM = arrayOf("Confirm location", "Confirm & proceed")
    val POPUPS = arrayOf("Skip login", "Ok, got it!", "Close")
    /** Nodes whose bottom edge is above this (px, phone layout 1080x2400) form the header; the search bar (y 316+) is below it. */
    const val HEADER_MAX_Y = 300
    /** Search results scroll under the search bar: a card whose top is at or above this is cut and may have lost its Ad badge. */
    const val LIST_TOP_Y = 258
    /** Cards cut to under this height are ignored on that screen (sweep row reading); rows are about 920 px tall. */
    const val MIN_ROW_PX = 300
    /** Shown above results when Blinkit had nothing for the query and shows other products instead. */
    const val FALLBACK = "Showing results for"
    /** Sweep scroll: a slow swipe up (1.5 s) moves the results about 470 px with no fling (calibration 2026-12-07). */
    const val NUDGE_X = 540f
    const val NUDGE_FROM_Y = 1900f
    const val NUDGE_TO_Y = 1400f
}

/** Blinkit steps (spec 5). Throws Blocked / NotInFront / Unrecognised; the runner decides what they mean for the run. */
class Blinkit(private val r: Reader, private val topN: Int) {
    private val L = BlinkitLabels

    /** Sets the delivery location to [p] through the picker and confirms it in the header; two tries. */
    fun setLocation(p: Pin): Boolean {
        r.launch()
        repeat(2) {
            dismissPopups()
            if (!r.clickLabel(*L.PICKER_OPENERS) && !r.click { it.b <= L.HEADER_MAX_Y && it.t > 150 && it.label.contains(",") }) return@repeat
            r.clickLabel(*L.LOCATION_SEARCH) // the field may already have focus
            if (!r.type(p.pin)) return@repeat
            val area = p.area.split("/").first().trim()
            val suggestion = { n: N -> !n.editable && (n.label.contains(p.pin) || (area.isNotEmpty() && n.label.contains(area, true))) }
            r.waitFor(8_000) { r.snapshot().any(suggestion) }
            if (!r.click(suggestion)) return@repeat
            r.click { n -> n.t > L.HEADER_MAX_Y && L.CONFIRM.any { n.label.equals(it, ignoreCase = true) } }
            dismissPopups()
            if (r.waitFor(8_000) { headerMatches(header(), p) }) return true
        }
        return false
    }

    /** Types [q] and reads up to N cards in reading order; fewer means the list ended (three scrolls added nothing). */
    fun search(q: String): List<Card> {
        openSearch()
        if (!r.type(q)) throw Unrecognised("search field")
        if (r.keyboardShown()) r.back() // the keyboard hides half the results; Back closes only the keyboard
        if (!r.waitFor(10_000) { parseCards(r.snapshot()).isNotEmpty() }) {
            blockReason(r.texts())?.let { throw Blocked(it) }
            return emptyList()
        }
        // One card per (name, size), first sighting kept: a card cut off under the header loses its "Ad" badge later.
        val seen = LinkedHashMap<Pair<String, String>, Card>()
        var stuck = 0
        while (true) {
            val added = parseCards(r.snapshot()).count { seen.putIfAbsent(it.name to it.size, it) == null }
            if (seen.size >= topN) break
            stuck = if (added == 0) stuck + 1 else 0
            if (stuck >= 3) break
            r.scroll()
        }
        return seen.values.take(topN)
    }

    /**
     * Category sweep read (sweep spec 4): N slots in reading order, joined screen by screen. Stops as Partial when the
     * rows cannot be joined in exactly one way, or after three scrolls add nothing. [firstScreen] runs once, on the
     * first screen of results (the PIN's screenshot).
     */
    fun sweep(q: String, firstScreen: () -> Unit = {}): SweepRead {
        openSearch()
        if (!r.type(q)) throw Unrecognised("search field")
        if (r.keyboardShown()) r.back()
        if (!r.waitFor(10_000) { parseCards(r.snapshot()).isNotEmpty() }) {
            blockReason(r.texts())?.let { throw Blocked(it) }
            return SweepRead(emptyList(), false, "No results read")
        }
        if (r.texts().any { it.startsWith(L.FALLBACK) }) return SweepRead(emptyList(), false, "Blinkit showed other products (no results for \"$q\")")
        val slots = Slots()
        var idle = 0
        var first = true
        while (true) {
            val join = slots.join(screenRows(r.snapshot()))
            if (first) { first = false; firstScreen() }
            when (join) {
                Join.LOST -> return SweepRead(slots.take(topN), false, "Read stopped: row alignment lost")
                Join.AMBIGUOUS -> return SweepRead(slots.take(topN), false, "Read stopped: rows repeat, alignment unclear")
                Join.NO_PROGRESS -> if (++idle >= 3) return SweepRead(slots.take(topN), false, "Only ${slots.count} results (end of list not confirmed)")
                Join.ADDED -> idle = 0
            }
            if (slots.count >= topN) return SweepRead(slots.take(topN), true, "")
            r.nudge()
        }
    }

    /** Hero or competitor SKU check (F7): exact match in search; near match (flagged); the saved link, if it shows this SKU; else not listed (flagged). */
    fun checkSku(sku: String, link: String): SkuResult {
        val cards = search(sku)
        cards.firstOrNull { matchSku(sku, it.name, it.size) == Match.EXACT }?.let {
            return SkuResult(true, it.inStock, it.price, it.mrp, it.ratingCount, if (it.inStock) "" else "Out of stock shown", false)
        }
        cards.firstOrNull { matchSku(sku, it.name, it.size) == Match.NEAR }?.let {
            return SkuResult(false, null, null, null, null, "Near match: ${it.size}", true)
        }
        if (link.isNotEmpty()) {
            r.openLink(link)
            var nodes = emptyList<N>()
            if (!r.waitFor(10_000) { nodes = r.snapshot(); parseProductPage(nodes) != null }) throw Unrecognised("product page")
            if (!pageShows(sku, nodes)) return SkuResult(false, null, null, null, null, "Saved link shows another product", true)
            val pg = parseProductPage(nodes)!!
            return SkuResult(true, pg.inStock, pg.price, pg.mrp, pg.ratingCount, "Read from product link", false)
        }
        return SkuResult(false, null, null, null, null, "Not found in search; no Blinkit link", true)
    }

    private fun header() = r.snapshot().filter { it.b <= L.HEADER_MAX_Y }.joinToString(" ") { it.label }

    private fun dismissPopups() {
        repeat(3) {
            if (r.texts().none { t -> L.POPUPS.any { t.contains(it, ignoreCase = true) } }) return
            r.clickLabel(*L.POPUPS)
        }
    }

    private fun openSearch() {
        repeat(4) {
            if (r.snapshot().any { it.editable }) return
            if (!r.clickLabel(L.SEARCH_BAR)) r.back()
        }
        if (r.snapshot().none { it.editable }) throw Unrecognised("search bar")
    }
}
