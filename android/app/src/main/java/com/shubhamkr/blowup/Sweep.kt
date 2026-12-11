package com.shubhamkr.blowup

import java.text.Normalizer

// Category sweep (spec docs/superpowers/specs/2026-12-07-category-sweep-design.md): pure logic, unit-tested.

/** A card seen on one screen. topCut: its top is under the list's top edge, so its Ad badge may be hidden. */
data class Seen(val card: Card, val topCut: Boolean)

/**
 * Result cards on one screen, grouped into rows by their top edge, rows top to bottom, cards left to right (spec 4).
 * Cards cut to a sliver (under [minRow] px tall) are dropped; they are read on another screen.
 */
fun screenRows(nodes: List<N>, listTop: Int = BlinkitLabels.LIST_TOP_Y, minRow: Int = BlinkitLabels.MIN_ROW_PX): List<List<Seen>> =
    parseCardNodes(nodes).filter { (n, _) -> n.b - n.t >= minRow }
        .groupBy { (n, _) -> n.t }.toSortedMap().values
        .map { row -> row.sortedBy { it.first.l }.map { (n, c) -> Seen(c, n.t <= listTop) } }

enum class Join { ADDED, NO_PROGRESS, LOST, AMBIGUOUS }

/** Joins screens of result rows into one sequence of slots, in the order a shopper sees them (spec 4). */
class Slots {
    private val rows = mutableListOf<MutableList<Seen>>()

    val count get() = rows.sumOf { it.size }

    /**
     * Adds a screen: its first rows must repeat the last rows read, card by card, in exactly one way. Cards match on
     * name and size, and on the Ad badge when both sightings show the card's top (a top-cut card may have lost it).
     * No fit is LOST, several fits are AMBIGUOUS; nothing is guessed. A screen with no new rows is NO_PROGRESS.
     * Only the first row of a screen can be top-cut and it is always part of the overlap, so every slot's Ad badge
     * comes from a sighting with its top in view; a first screen that starts cut is LOST.
     */
    fun join(screen: List<List<Seen>>): Join {
        if (screen.isEmpty()) return Join.NO_PROGRESS
        if (rows.isEmpty()) {
            if (screen.flatten().any { it.topCut }) return Join.LOST
            screen.forEach { rows += it.toMutableList() }
            return Join.ADDED
        }
        fun same(a: Seen, b: Seen) = a.card.name == b.card.name && a.card.size == b.card.size &&
            (a.topCut || b.topCut || a.card.ad == b.card.ad)
        fun same(a: List<Seen>, b: List<Seen>) = a.size == b.size && a.indices.all { same(a[it], b[it]) }
        val fits = (1..minOf(rows.size, screen.size)).filter { k ->
            (0 until k).all { i -> same(rows[rows.size - k + i], screen[i]) }
        }
        if (fits.isEmpty()) return Join.LOST
        if (fits.size > 1) return Join.AMBIGUOUS
        val k = fits.single()
        for (i in 0 until k) {
            val old = rows[rows.size - k + i]
            screen[i].forEachIndexed { j, s -> if (old[j].topCut && !s.topCut) old[j] = s }
        }
        if (k == screen.size) return Join.NO_PROGRESS
        screen.drop(k).forEach { rows += it.toMutableList() }
        return Join.ADDED
    }

    /** The first [n] slots. A card's Ad badge comes from a sighting with its top in view. */
    fun take(n: Int): List<Card> = rows.flatten().take(n).map { it.card }
}

/** Lower case, accents dropped, & as "and", punctuation to spaces, single spaces. */
fun normBrand(s: String): String =
    Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "").lowercase()
        .replace("&", " and ").replace(Regex("[^a-z0-9 ]"), " ").replace(Regex("\\s+"), " ").trim()

const val UNMAPPED = "(unmapped)"
const val AMBIGUOUS = "(ambiguous)"
const val CHECK = "(check)"

/**
 * Brand and matched alias for a product name (spec 6). Aliases match whole words. One brand at the start of the
 * name is the brand; one brand later in the name is (check); two or more brands are (ambiguous); none is (unmapped).
 */
fun resolveBrand(name: String, aliases: List<BrandAlias>): Pair<String, String> {
    val n = " ${normBrand(name)} "
    val hits = aliases.mapNotNull { a ->
        val k = normBrand(a.alias)
        if (k.isEmpty()) null else n.indexOf(" $k ").takeIf { it >= 0 }?.let { at -> Triple(a, at, k.length) }
    }
    val brands = hits.map { it.first.brand }.distinct()
    return when {
        hits.isEmpty() -> UNMAPPED to ""
        brands.size > 1 -> AMBIGUOUS to hits.joinToString("; ") { it.first.alias }
        else -> {
            val lead = hits.filter { it.second == 0 }.maxByOrNull { it.third }
            if (lead != null) brands.single() to lead.first.alias
            else CHECK to hits.maxBy { it.third }.first.alias
        }
    }
}

/** Keywords a sweep can use: active (setup drops the rest) generic keywords for every prospect of a category. */
fun sweepKeywords(setup: Setup): List<Keyword> =
    setup.keywords.filter { it.type == "Generic" && it.prospect.isEmpty() }.distinctBy { it.category to it.keyword }

data class SweepPlan(val keyword: Keyword, val region: String, val pins: List<Pin>, val problems: List<String>,
                     val remainingCap: Int, val minutes: Int) {
    val canStart get() = problems.isEmpty()
}

/** One search per PIN of [region] with Search checks = Y; reserves PINs x TOPN rows against the daily limit (spec 3). */
fun sweepPlan(setup: Setup, region: String, keyword: Keyword, secondsPerPin: Int = 75): SweepPlan {
    val pins = setup.pins.filter { it.region == region && it.search }
    val remaining = setup.dailyCap - (setup.today[PLATFORM] ?: 0)
    val problems = mutableListOf<String>()
    if (pins.isEmpty()) problems += "No PINs in $region have Search checks = Y"
    val rows = pins.size * setup.topN
    if (rows > remaining) problems += "The sweep can write $rows rows; Blinkit has $remaining left today"
    return SweepPlan(keyword, region, pins, problems, remaining, (pins.size * secondsPerPin + 59) / 60)
}

/** How one PIN's read ended (spec 4): Complete with N slots, else Partial with the reason; no slots means Failed. */
data class SweepRead(val slots: List<Card>, val complete: Boolean, val note: String)

/** Stops a sweep attempt; nothing of it reaches the sheet. [retry]: the sweep may start again from the first PIN. */
class Halt(why: String, val retry: Boolean) : Exception(why)

/** Only a PIN read in full is kept (all-or-nothing sweeps, owner 2026-12-11); anything less halts the attempt. */
fun keepOnlyFull(pin: String, read: SweepRead): SweepRead =
    if (read.complete && read.slots.isNotEmpty()) read else throw Halt("$pin: ${read.note.ifEmpty { "No results read" }}", true)

/** A Run ID later than [last] (Run IDs have minute precision): waits for the next minute when needed. [stop] ends the wait. */
fun freshRunId(last: String?, now: () -> Long, sleep: (Long) -> Unit, stop: () -> Boolean = { false }): String {
    var id = runIdAt(now())
    while (last != null && id <= last) {
        if (stop()) throw Halt("Stopped by you", false)
        sleep(5_000)
        id = runIdAt(now())
    }
    return id
}

/** Runs [attempt] 1, and attempt 2 once if the first halts with retry; a final halt or the second halt is thrown. */
fun <T> withOneRestart(onRestart: (Halt) -> Unit, attempt: (Int) -> T): T =
    try { attempt(1) } catch (h: Halt) {
        if (!h.retry) throw h
        onRestart(h)
        attempt(2)
    }
