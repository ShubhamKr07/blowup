package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityService
import java.io.File

/**
 * One category sweep (sweep spec 3-5), all or nothing (owner, 2026-12-11): every PIN must be read in full. Rows are held
 * in memory; a PIN that fails or is cut short halts the attempt and nothing of it reaches the Store or the sheet. A
 * halted attempt restarts once from the first PIN with a new Run ID; only a complete attempt is saved, sent and closed.
 */
class SweepRunner(
    private val svc: AccessibilityService, private val store: Store, private val bridge: Bridge,
    private val setup: Setup, private val plan: SweepPlan,
) {
    @Volatile var stopRequested = false

    private var lastId: String? = null

    private class Attempt(val run: RunInfo, val rows: List<List<List<Any>>>, val shotsFailed: Int)

    fun run(progress: (String) -> Unit): String {
        val reader = Reader(svc) { why ->
            progress(why)
            stopRequested
        }
        var first: Halt? = null
        val done = try {
            withOneRestart({ h ->
                first = h
                progress("Attempt 1 discarded (${h.message}); starting again from the first PIN")
            }) { n -> attempt(n, reader, progress) }
        } catch (h: Halt) {
            val earlier = first?.let { "attempt 1: ${it.message}; attempt 2: " }.orEmpty()
            return "Sweep incomplete, nothing written to the sheet ($earlier${h.message})"
        }
        val run = done.run
        store.saveComplete(run, plan.pins.map { "${it.pin} sweep ${plan.keyword.keyword}" }, done.rows.map { r -> r.map { SWEEP to it } })
        val shots = if (done.shotsFailed > 0) "${done.shotsFailed} screenshot(s) could not be saved" else null
        return listOfNotNull(first?.let { "Restarted once (attempt 1: ${it.message})" }, shots, closeRun(store, bridge, run))
            .joinToString(". ")
    }

    /** Reads every PIN in plan order; returns its rows, or throws Halt. A halted attempt's screenshots are deleted. */
    private fun attempt(n: Int, reader: Reader, progress: (String) -> Unit): Attempt {
        val k = plan.keyword
        // A new Run ID for every attempt, later than any saved run: a restart never reuses an ID or its screenshot folder.
        val id = freshRunId(maxOf(lastId ?: "", store.lastRun() ?: "").ifEmpty { null }, System::currentTimeMillis, Thread::sleep) { stopRequested }
        lastId = id
        val run = RunInfo(id, listOf("Sweep: ${k.keyword}"), plan.region, plan.pins.size)
        val dir = shotsDir(svc, run.id)
        val blinkit = Blinkit(reader, setup.topN)
        val rows = mutableListOf<List<List<Any>>>()
        var shotsFailed = 0
        try {
            for ((i, p) in plan.pins.withIndex()) {
                if (stopRequested) throw Halt("Stopped by you", false)
                progress("${if (n > 1) "Attempt $n · " else ""}${i + 1}/${plan.pins.size} · ${p.pin} · sweep ${k.keyword}")
                val read = try {
                    if (!blinkit.setLocation(p)) throw Halt("${p.pin}: Location not confirmed", true)
                    var shotSaved = false
                    val r = blinkit.sweep(k.keyword) {
                        // The PIN's evidence; a failed screenshot only counts as missing, the read goes on.
                        shotSaved = runCatching { reader.screenshot(File(dir, "${p.pin}.png")) }.getOrDefault(false) == true
                        if (!shotSaved) shotsFailed++
                    }
                    keepOnlyFull(p.pin, r) to shotSaved
                } catch (e: Halt) {
                    throw e
                } catch (e: Blocked) {
                    throw Halt("Block screen (${e.message}) at ${p.pin}: run stopped, nothing was tried to get past it", false)
                } catch (e: NotInFront) {
                    throw Halt("Stopped by you while Blinkit was not in front", false)
                } catch (e: Exception) {
                    // A block screen behind the error stops the run; it is never reset past (pilot spec 4.6).
                    runCatching { blockReason(reader.texts()) }.getOrNull()?.let {
                        throw Halt("Block screen ($it) at ${p.pin}: run stopped, nothing was tried to get past it", false)
                    }
                    throw Halt("${p.pin}: ${e.message ?: e}", true)
                }
                rows += sweepRows(timestampAt(System.currentTimeMillis()), run.id, k, p, read.first, setup.brands,
                    if (read.second) "${p.pin}.png" else "")
            }
        } catch (h: Halt) {
            dir.deleteRecursively()
            throw h
        }
        return Attempt(run, rows, shotsFailed)
    }
}
