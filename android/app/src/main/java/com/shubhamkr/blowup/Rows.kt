package com.shubhamkr.blowup

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Result of a hero or competitor SKU check. inStock is null only when not listed. */
data class SkuResult(val listed: Boolean, val inStock: Boolean?, val price: Double?, val mrp: Double?,
                     val ratingCount: Int?, val notes: String, val flagged: Boolean)

const val AVAILABILITY = "Availability Log"
const val COMPETITOR = "Competitor Availability Log"
const val SEARCH = "Search Log"
const val RUNS = "Runs"
const val SWEEP = "Sweep Log"

fun stamp(millis: Long, pattern: String): String =
    SimpleDateFormat(pattern, Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Kolkata") }.format(Date(millis))

fun runIdAt(millis: Long) = stamp(millis, "yyyy-MM-dd HH:mm")
fun timestampAt(millis: Long) = stamp(millis, "yyyy-MM-dd HH:mm:ss")

fun checkKey(runId: String, pin: String, item: String, prospect: String) =
    listOf(runId, PLATFORM, pin, item, prospect).joinToString("|")

private fun yn(b: Boolean?): String = when (b) { true -> "Y"; false -> "N"; null -> "" }

/** Whole numbers as integers (the bridge checks Number.isInteger for counts), blank when null. */
private fun num(d: Double?): Any = d?.let { if (it % 1.0 == 0.0) it.toLong() else it } ?: ""

private fun place(c: Check) = listOf(c.pin.region, c.pin.city, c.pin.pin, PLATFORM)

/** Tab and row for a SKU check: Availability Log (18 columns) or Competitor Availability Log (19). */
fun skuRow(ts: String, runId: String, c: Check, r: SkuResult, competitorPrice: Double?): Pair<String, List<Any>> {
    val prospect = c.prospects.single()
    val listed = r.listed
    val row = listOf<Any>(ts, "App", prospect) + place(c) + listOf(
        c.item, yn(listed),
        if (listed) yn(r.inStock) else "",
        if (listed) num(r.price) else "",
        if (listed) num(r.mrp) else "",
        if (listed && c.kind == Kind.HERO_SKU) num(competitorPrice) else "",
        r.notes, "",
        if (listed) r.ratingCount?.toLong() ?: "" else "")
    val key = checkKey(runId, c.pin.pin, c.item, prospect)
    return if (c.kind == Kind.COMPETITOR_SKU) COMPETITOR to row + listOf(c.competitorBrand, runId, key)
    else AVAILABILITY to row + listOf(runId, key)
}

/** Search Log row (19 columns: A-Q, then Run ID and Check key) for one prospect. */
fun searchRow(ts: String, runId: String, c: Check, prospect: String, s: Stats, notes: String): List<Any> =
    listOf<Any>(ts, "App", prospect) + place(c) + listOf(
        c.searchType, c.item, s.bestRank?.toLong() ?: "", s.organic.toLong(), s.sponsored.toLong(),
        s.totalSponsored.toLong(), s.brandAt1, yn(s.firstAd), notes, c.tier,
        runId, checkKey(runId, c.pin.pin, c.item, prospect))

/** Runs row (7 columns). */
fun runRow(runId: String, prospects: List<String>, region: String, planned: Int, done: Int, failed: Int): List<Any> =
    listOf(runId, prospects.joinToString("; "), region, planned.toLong(), done.toLong(), failed.toLong(),
        if (done + failed == planned) "Complete" else "Partial")

fun sweepKey(runId: String, pin: String, slot: Int) = listOf(runId, PLATFORM, pin, slot).joinToString("|")

/**
 * Sweep Log rows (23 columns, A-W) for one PIN's read, slot 1 first (category sweep spec 5). An in-stock card always
 * has a price (the card regex needs one), so prices are blank only for an out-of-stock card that shows none.
 */
fun sweepRows(ts: String, runId: String, k: Keyword, p: Pin, read: SweepRead, aliases: List<BrandAlias>,
              shot: String): List<List<Any>> = read.slots.mapIndexed { i, c ->
    val (brand, alias) = resolveBrand(c.name, aliases)
    val price = c.price.takeIf { it != null && it > 0 }
    val mrp = c.mrp?.takeIf { price != null && it >= price } ?: price
    // An MRP below the price is a misread (e.g. a per-unit price): keep the row, but say what was read.
    val misread = c.mrp?.takeIf { price != null && it < price }?.let { "MRP read as Rs ${num(it)}, below price" }
    listOf(ts, "App", k.keyword, p.region, p.city, p.pin, PLATFORM, k.category, p.area, (i + 1).toLong(),
        c.name, c.size, num(price), num(mrp), yn(c.ad), yn(c.inStock), brand, alias,
        if (read.complete) "Complete" else "Partial", listOfNotNull(read.note.ifEmpty { null }, misread).joinToString("; "),
        shot, runId, sweepKey(runId, p.pin, i + 1))
}
