package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityService
import java.io.File

/**
 * One category sweep (sweep spec 3-5): one check per PIN, in plan order. A PIN is done (Complete), flagged (Partial)
 * or failed (no rows kept); its rows are saved with its state, sent as they come, and the Runs row closes the run.
 */
class SweepRunner(
    private val svc: AccessibilityService, private val store: Store, private val bridge: Bridge,
    private val setup: Setup, private val plan: SweepPlan,
) {
    @Volatile var stopRequested = false

    fun run(progress: (String) -> Unit): String {
        val k = plan.keyword
        val run = RunInfo(runIdAt(System.currentTimeMillis()), listOf("Sweep: ${k.keyword}"), plan.region, plan.pins.size)
        val ids = store.startRun(run, plan.pins.map { "${it.pin} sweep ${k.keyword}" })
        val reader = Reader(svc) {
            progress("Paused: Blinkit is not alone on screen. Bring it back, or press Stop")
            stopRequested
        }
        val blinkit = Blinkit(reader, setup.topN)
        var stop: String? = null
        var resetFailed = false
        var shotsFailed = 0
        for ((i, p) in plan.pins.withIndex()) {
            if (stopRequested) { stop = "Stopped by you"; break }
            progress("${i + 1}/${plan.pins.size} · ${p.pin} · sweep ${k.keyword}")
            try {
                if (!blinkit.setLocation(p)) {
                    store.finish(ids[i], "failed", "Location not confirmed", emptyList())
                    continue
                }
                val shot = "${p.pin}.png"
                var shotSaved = false
                val read = blinkit.sweep(k.keyword) {
                    // The PIN's evidence; a failed screenshot only counts as missing, the read goes on.
                    shotSaved = runCatching { reader.screenshot(File(shotsDir(svc, run.id), shot)) }.getOrDefault(false) == true
                    if (!shotSaved) shotsFailed++
                }
                if (read.slots.isEmpty()) {
                    store.finish(ids[i], "failed", read.note, emptyList())
                } else {
                    val rows = sweepRows(timestampAt(System.currentTimeMillis()), run.id, k, p, read, setup.brands,
                        if (shotSaved) shot else "")
                    store.finish(ids[i], if (read.complete) "done" else "flagged", read.note, rows.map { SWEEP to it })
                }
                resetFailed = false
            } catch (e: Blocked) {
                store.finish(ids[i], "failed", "Block screen: ${e.message}", emptyList())
                stop = "Block screen (${e.message}): run stopped, nothing was tried to get past it"
                break
            } catch (e: NotInFront) {
                store.finish(ids[i], "failed", e.message.orEmpty(), emptyList())
                stop = "Stopped by you while Blinkit was not in front"
                break
            } catch (e: Exception) {
                // A block screen behind the error stops the run; it is never reset past (pilot spec 4.6).
                val block = runCatching { blockReason(reader.texts()) }.getOrNull()
                if (block != null) {
                    store.finish(ids[i], "failed", "Block screen: $block", emptyList())
                    stop = "Block screen ($block): run stopped, nothing was tried to get past it"
                    break
                }
                store.finish(ids[i], "failed", e.message ?: e.toString(), emptyList())
                // The next PIN starts with a relaunch (setLocation); a second failure in a row stops the run.
                if (resetFailed) { stop = "Screen still not recognised after a reset: ${e.message}"; break }
                resetFailed = true
            }
            val f = flush(store, bridge)
            if (f is Flush.Stop) { stop = f.why; break }
        }
        val shots = if (shotsFailed > 0) "$shotsFailed screenshot(s) could not be saved" else null
        return listOfNotNull(stop, shots, closeRun(store, bridge, run)).joinToString(". ")
    }
}
