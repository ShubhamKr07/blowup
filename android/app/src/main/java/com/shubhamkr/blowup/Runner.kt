package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityService
import android.os.Environment
import java.io.File

fun shotsDir(svc: android.content.Context, runId: String) =
    File(svc.getExternalFilesDir(Environment.DIRECTORY_PICTURES), runId.replace(Regex("[^0-9A-Za-z-]"), "_"))

/**
 * Sends what is left, then the Runs row (spec 4.7). Used at the end of a run and by "Close as Partial".
 * The Runs row is queued only once every log row is in the sheet, so its Done count matches what the bridge holds.
 */
fun closeRun(store: Store, send: Send, run: RunInfo): String {
    var f: Flush = Flush.Later("not tried")
    for (wait in listOf(0L, 5L, 15L, 60L)) { // spec 6: back off 5 s, 15 s, 60 s
        Thread.sleep(wait * 1_000)
        f = flush(store, send)
        if (f is Flush.Done && !store.runRowQueued(run.id)) {
            val (done, failed) = store.counts(run.id)
            store.queueRunRow(runRow(run.id, run.prospects, run.region, run.planned, done, failed))
            f = flush(store, send)
        }
        if (f !is Flush.Later) break
    }
    val (done, failed) = store.counts(run.id)
    return when (f) {
        Flush.Done -> { store.endRun(run.id); "Run ${run.id} closed: $done done, $failed failed of ${run.planned}" }
        is Flush.Later -> "Rows not all sent yet (${f.why}); press Close as Partial to retry"
        is Flush.Stop -> "Sheet refused rows (${f.why}); fix the sheet, then press Close as Partial"
    }
}

/** One run (spec 4): checks in plan order, each saved with its rows, rows sent as they come, Runs row at the end. */
class Runner(
    private val svc: AccessibilityService, private val store: Store, private val bridge: Bridge,
    private val setup: Setup, private val plan: Plan, private val picked: List<Prospect>, private val region: String,
) {
    @Volatile var stopRequested = false

    fun run(progress: (String) -> Unit): String {
        val run = RunInfo(runIdAt(System.currentTimeMillis()), picked.map { it.brand }, region, plan.checks.size)
        val ids = store.startRun(run, plan.checks.map { it.label })
        val samples = plan.checks.indices.shuffled().take(20).toSet()
        val reader = Reader(svc) {
            progress("Paused: Blinkit is not alone on screen. Bring it back, or press Stop")
            stopRequested
        }
        val blinkit = Blinkit(reader, setup.topN)
        val byBrand = picked.associateBy { it.brand }
        val competitorPrice = mutableMapOf<Triple<String, String, Int>, Double?>()
        var stop: String? = null
        var pin: String? = null
        var pinOk = false
        var resetFailed = false
        var shotsFailed = 0
        for ((i, c) in plan.checks.withIndex()) {
            if (stopRequested) { stop = "Stopped by you"; break }
            progress("${i + 1}/${plan.checks.size} · ${c.pin.pin} · ${c.kind.name.lowercase()} ${c.item}")
            try {
                if (c.pin.pin != pin) { pin = c.pin.pin; pinOk = blinkit.setLocation(c.pin) }
                if (!pinOk) {
                    store.finish(ids[i], "failed", "Location not confirmed", emptyList())
                    continue
                }
                if (c.kind == Kind.SEARCH) {
                    val cards = blinkit.search(c.item)
                    val ts = timestampAt(System.currentTimeMillis())
                    if (cards.isEmpty()) store.finish(ids[i], "failed", "No results read", emptyList())
                    else {
                        val short = cards.size < setup.topN
                        val notes = if (short) "Only ${cards.size} results" else ""
                        store.finish(ids[i], if (short) "flagged" else "done", notes, c.prospects.map { p ->
                            SEARCH to searchRow(ts, run.id, c, p, searchStats(cards, setup.topN, p, byBrand.getValue(p).competitors), notes)
                        })
                    }
                } else {
                    val r = blinkit.checkSku(c.item, c.link)
                    val ts = timestampAt(System.currentTimeMillis())
                    val slot = Triple(c.pin.pin, c.prospects.single(), c.skuIndex)
                    if (c.kind == Kind.COMPETITOR_SKU) competitorPrice[slot] = r.price.takeIf { r.listed }
                    store.finish(ids[i], if (r.flagged) "flagged" else "done", r.notes,
                        listOf(skuRow(ts, run.id, c, r, competitorPrice[slot])))
                }
                if (i in samples) { // the check is already saved; a failed screenshot only counts as missing
                    val name = checkKey(run.id, c.pin.pin, c.item, c.prospects.first()).replace(Regex("[^0-9A-Za-z.-]"), "_")
                    if (runCatching { reader.screenshot(File(shotsDir(svc, run.id), "$name.png")) }.getOrDefault(false) != true) shotsFailed++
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
                // A block screen behind the error stops the run; it is never reset past (spec 4.6).
                val block = runCatching { blockReason(reader.texts()) }.getOrNull()
                if (block != null) {
                    store.finish(ids[i], "failed", "Block screen: $block", emptyList())
                    stop = "Block screen ($block): run stopped, nothing was tried to get past it"
                    break
                }
                store.finish(ids[i], "failed", e.message ?: e.toString(), emptyList())
                // Reset: relaunch Blinkit and set the location again; a second failure in a row stops the run (spec 4.6).
                if (resetFailed) { stop = "Screen still not recognised after a reset: ${e.message}"; break }
                resetFailed = true
                pin = null
            }
            val f = flush(store, bridge)
            if (f is Flush.Stop) { stop = f.why; break }
        }
        val shots = if (shotsFailed > 0) "$shotsFailed sampled screenshot(s) could not be saved" else null
        return listOfNotNull(stop, shots, closeRun(store, bridge, run)).joinToString(". ")
    }
}
