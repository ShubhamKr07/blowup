package com.shubhamkr.blowup

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SenderTest {
    private class FakeQueue(rows: List<Pending>) : Queue {
        val rows = rows.toMutableList()
        val failed = mutableMapOf<Long, String>()
        override fun pending() = rows.toList()
        override fun sent(ids: Collection<Long>) { rows.removeAll { it.id in ids } }
        override fun refuse(checkIds: Collection<Long>, reason: String) {
            rows.removeAll { it.checkId in checkIds }
            checkIds.forEach { failed[it] = reason }
        }
    }

    private fun p(id: Long, tab: String = AVAILABILITY, check: Long = id) = Pending(id, check, tab, listOf("row$id"))

    @Test
    fun sendsTabByTabInBatches() {
        val q = FakeQueue((1L..5L).map { p(it) } + p(6, SEARCH) + p(7, RUNS, 0))
        val calls = mutableListOf<String>()
        val result = flush(q, { tab, rows -> calls += "$tab:${rows.size}"; Reply.Ok }, batch = 2)
        assertEquals(Flush.Done, result)
        assertEquals(listOf("$AVAILABILITY:2", "$AVAILABILITY:2", "$AVAILABILITY:1", "$SEARCH:1", "$RUNS:1"), calls)
        assertTrue(q.rows.isEmpty())
    }

    @Test
    fun retryLeavesRowsPending() {
        val q = FakeQueue(listOf(p(1)))
        assertEquals(Flush.Later("busy"), flush(q, { _, _ -> Reply.Retry("busy") }))
        assertEquals(1, q.rows.size)
    }

    @Test
    fun refusedRowsFailTheirChecksAndTheRestIsSent() {
        val q = FakeQueue(listOf(p(1), p(2), p(3)))
        var first = true
        val result = flush(q, { _, rows ->
            if (first) { first = false; Reply.Invalid(mapOf(1 to "Selling price above MRP")) }
            else { assertEquals(listOf(listOf("row1"), listOf("row3")), rows); Reply.Ok }
        })
        assertTrue(result is Flush.Stop)
        assertEquals(mapOf(2L to "Bridge refused: Selling price above MRP"), q.failed)
        assertTrue(q.rows.isEmpty())
    }

    @Test
    fun fatalStopsAndKeepsRows() {
        val q = FakeQueue(listOf(p(1)))
        assertEquals(Flush.Stop("headers_mismatch: {}"), flush(q, { _, _ -> Reply.Fatal("headers_mismatch", "{}") }))
        assertEquals(1, q.rows.size)
    }

    @Test
    fun invalidWithoutRowNumbersStops() {
        val q = FakeQueue(listOf(p(1)))
        assertTrue(flush(q, { _, _ -> Reply.Invalid(mapOf(9 to "x")) }) is Flush.Stop)
        assertEquals(1, q.rows.size)
    }

    @Test
    fun parseReplyMapsBridgeErrors() {
        assertEquals(Reply.Ok, parseReply(JSONObject("""{"ok":true,"written":["a"],"skipped":[]}""")))
        assertEquals(Reply.Invalid(mapOf(0 to "a; b")),
            parseReply(JSONObject("""{"ok":false,"error":"invalid_rows","details":[{"row":0,"reasons":["a","b"]}]}""")))
        assertEquals(Reply.Retry("incomplete_run"), parseReply(JSONObject("""{"ok":false,"error":"incomplete_run"}""")))
        assertEquals(Reply.Retry("busy"), parseReply(JSONObject("""{"ok":false,"error":"busy"}""")))
        assertEquals(Reply.Retry("target_not_empty"), parseReply(JSONObject("""{"ok":false,"error":"target_not_empty","details":3}""")))
        assertEquals(Reply.Fatal("over_cap", """{"platform":"Blinkit"}"""),
            parseReply(JSONObject("""{"ok":false,"error":"over_cap","details":{"platform":"Blinkit"}}""")))
        assertEquals(Reply.Fatal("unauthorized", ""), parseReply(JSONObject("""{"ok":false,"error":"unauthorized"}""")))
    }
}
