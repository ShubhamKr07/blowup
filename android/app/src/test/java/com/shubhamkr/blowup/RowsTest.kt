package com.shubhamkr.blowup

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class RowsTest {
    private val runId = "2026-12-05 09:00"
    private val ts = "2026-12-05 09:01:02"
    private val checks = plan(setup(), listOf(FIXTURE), "Delhi NCR", setOf("110017"), setOf("sunscreen")).checks
    private val comp = checks[0]
    private val hero = checks[1]
    private val search = checks.first { it.item == "sunscreen" }

    @Test
    fun runIdAndTimestampAreAsiaKolkata() {
        val millis = 1_764_906_062_000L // 2025-12-05 03:41:02 UTC
        assertEquals("2025-12-05 09:11", runIdAt(millis))
        assertEquals("2025-12-05 09:11:02", timestampAt(millis))
    }

    @Test
    fun heroRowListedCarriesCompetitorPrice() {
        val (tab, row) = skuRow(ts, runId, hero, SkuResult(true, true, 299.0, 349.0, 120, "", false), 279.5)
        assertEquals(AVAILABILITY, tab)
        assertEquals(listOf<Any>(ts, "App", FIX, "Delhi NCR", "Delhi", "110017", "Blinkit", HERO1, "Y", "Y",
            299L, 349L, 279.5, "", "", 120L, runId, "$runId|Blinkit|110017|$HERO1|$FIX"), row)
    }

    @Test
    fun notListedBlanksStockPricesAndCount() {
        val (_, row) = skuRow(ts, runId, hero, SkuResult(false, null, null, null, null, "Not found in search; no Blinkit link", true), 279.0)
        assertEquals(listOf<Any>("N", "", "", "", "", "Not found in search; no Blinkit link", "", ""), row.subList(8, 16))
    }

    @Test
    fun competitorRowHasBrandBeforeRunId() {
        val (tab, row) = skuRow(ts, runId, comp, SkuResult(true, false, 250.0, 250.0, null, "", false), null)
        assertEquals(COMPETITOR, tab)
        assertEquals(19, row.size)
        assertEquals(listOf<Any>("", RIVAL, runId, "$runId|Blinkit|110017|$COMP1|$FIX"), row.subList(15, 19))
    }

    @Test
    fun searchAndRunsRows() {
        val row = searchRow(ts, runId, search, FIX, Stats(2, 1, 0, 3, RIVAL, true), "")
        assertEquals(listOf<Any>(ts, "App", FIX, "Delhi NCR", "Delhi", "110017", "Blinkit", "Generic", "sunscreen",
            2L, 1L, 0L, 3L, RIVAL, "Y", "", "Medium", runId, "$runId|Blinkit|110017|sunscreen|$FIX"), row)
        assertEquals(listOf<Any>(runId, FIX, "Delhi NCR", 6L, 5L, 0L, "Partial"), runRow(runId, listOf(FIX), "Delhi NCR", 6, 5, 0))
        assertEquals("Complete", runRow(runId, listOf(FIX), "Delhi NCR", 6, 5, 1)[6])
    }

    /** Written for scripts/bridge/check_rows.js, which runs them through the bridge's own validateRow. */
    @Test
    fun writeRowsForTheBridgeCheck() {
        val own = checks.first { it.searchType == "Own brand" }
        val rows = listOf(
            skuRow(ts, runId, hero, SkuResult(true, true, 299.0, 349.0, 120, "", false), 279.0),
            skuRow(ts, runId, hero, SkuResult(false, null, null, null, null, "Not found in search; no Blinkit link", true), null),
            skuRow(ts, runId, hero, SkuResult(true, false, 299.0, 299.0, null, "Read from product link", false), null),
            skuRow(ts, runId, comp, SkuResult(true, true, 250.0, 260.0, 40, "", false), null),
            SEARCH to searchRow(ts, runId, search, FIX, Stats(2, 1, 0, 3, RIVAL, true), ""),
            SEARCH to searchRow(ts, runId, search, FIX, Stats(null, 0, 0, 0, "Other Sunscreen", false), "Only 4 results"),
            SEARCH to searchRow(ts, runId, own, FIX, Stats(1, 2, 0, 1, FIX, false), ""),
        )
        val out = JSONArray(rows.map { (tab, row) -> JSONObject().put("tab", tab).put("row", JSONArray(row)) })
        File("build/rows-sample.json").apply { parentFile.mkdirs() }.writeText(out.toString(1))
    }
}
