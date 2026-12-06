package com.shubhamkr.blowup

import org.json.JSONObject

/** One outbox row. checkId 0 = the Runs row. */
data class Pending(val id: Long, val checkId: Long, val tab: String, val row: List<Any>)

interface Queue {
    /** Unsent rows, oldest first. */
    fun pending(): List<Pending>
    fun sent(ids: Collection<Long>)
    /** Drop these checks' unsent rows and mark the checks failed with [reason], in one transaction. */
    fun refuse(checkIds: Collection<Long>, reason: String)
}

sealed interface Reply {
    data object Ok : Reply
    /** invalid_rows: batch index → reasons. */
    data class Invalid(val badRows: Map<Int, String>) : Reply
    data class Retry(val why: String) : Reply
    data class Fatal(val error: String, val details: String) : Reply
}

fun interface Send {
    fun append(tab: String, rows: List<List<Any>>): Reply
}

sealed interface Flush {
    data object Done : Flush
    data class Later(val why: String) : Flush
    data class Stop(val why: String) : Flush
}

private val RETRY = setOf("busy", "internal", "target_not_empty", "incomplete_run")

fun parseReply(j: JSONObject): Reply {
    val error = j.optString("error", "")
    return when {
        j.optBoolean("ok") -> Reply.Ok
        error == "invalid_rows" -> j.getJSONArray("details").let { a ->
            Reply.Invalid((0 until a.length()).map(a::getJSONObject).associate { d ->
                val reasons = d.getJSONArray("reasons")
                d.getInt("row") to (0 until reasons.length()).joinToString("; ") { reasons.getString(it) }
            })
        }
        error in RETRY -> Reply.Retry(error)
        else -> Reply.Fatal(error.ifEmpty { "unknown" }, j.opt("details")?.toString().orEmpty())
    }
}

/**
 * Send every pending row, one tab at a time, up to [batch] per request (spec 6).
 * Refused rows fail their checks and the rest is still sent; the result is then Stop, so the run ends.
 */
fun flush(q: Queue, send: Send, batch: Int = 50): Flush {
    var refused: String? = null
    while (true) {
        val next = q.pending().groupBy { it.tab }.entries.firstOrNull()
            ?: return refused?.let { Flush.Stop(it) } ?: Flush.Done
        val rows = next.value.take(batch)
        when (val r = send.append(next.key, rows.map { it.row })) {
            Reply.Ok -> q.sent(rows.map { it.id })
            is Reply.Retry -> return Flush.Later(r.why)
            is Reply.Fatal -> return Flush.Stop("${r.error}: ${r.details}")
            is Reply.Invalid -> {
                val bad = r.badRows.filterKeys { it in rows.indices }
                if (bad.isEmpty()) return Flush.Stop("invalid_rows without row numbers")
                bad.forEach { (i, why) -> q.refuse(listOf(rows[i].checkId), "Bridge refused: $why") }
                refused = "The bridge refused ${bad.size} row(s); see failed checks"
            }
        }
    }
}
