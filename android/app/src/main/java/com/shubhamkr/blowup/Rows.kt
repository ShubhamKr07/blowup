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
