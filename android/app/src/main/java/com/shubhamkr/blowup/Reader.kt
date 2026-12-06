package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.Display
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.random.Random

class Blocked(reason: String) : Exception(reason)
class NotInFront : Exception("Blinkit not in front")
class Unrecognised(what: String) : Exception("Screen not recognised: $what")

/** Reads and drives Blinkit's top window (spike reader, hardened per spec 8). Every driving action is paced and guarded. */
class Reader(
    private var svc: AccessibilityService, private val pace: Boolean = true,
    /** Called every few seconds with the reason while Blinkit is not alone on screen; return true to give up (owner pressed Stop). */
    private val waiting: (String) -> Boolean = { true },
) {
    private val app = AccessibilityWindowInfo.TYPE_APPLICATION

    // clearCache first: a cached window list can be stale (calibration saw null packages on the first read).
    fun windows(): List<Win> {
        svc.clearCache()
        var w = svc.windows
        if (w.isEmpty()) ShelfService.copies.firstOrNull { it !== svc && it.windows.isNotEmpty() }?.let {
            Log.w(ShelfService.TAG, "reader ${System.identityHashCode(svc)} saw no windows; switched to ${System.identityHashCode(it)}")
            svc = it
            w = it.windows
        }
        return w.map { Win(it.root?.packageName?.toString(), it.type, it.layer) }
    }

    fun alone() = blinkitAlone(windows(), app)

    fun keyboardShown() = svc.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }

    private fun root(): AccessibilityNodeInfo? = svc.windows.filter { it.type == app }
        .sortedByDescending { it.layer }.mapNotNull { it.root }
        .firstOrNull { it.packageName?.toString() == BLINKIT }

    private fun raw(): List<AccessibilityNodeInfo> {
        val out = mutableListOf<AccessibilityNodeInfo>()
        fun walk(n: AccessibilityNodeInfo?) {
            if (n == null) return
            out += n
            for (i in 0 until n.childCount) walk(n.getChild(i))
        }
        svc.clearCache() // read the live screen, not a cached copy
        walk(root())
        return out.filter { it.isVisibleToUser }
    }

    private fun toN(n: AccessibilityNodeInfo): N {
        val r = Rect().also(n::getBoundsInScreen)
        val secret = n.isPassword
        return N(if (secret) "" else n.text?.toString().orEmpty(), if (secret) "" else n.contentDescription?.toString().orEmpty(),
            n.viewIdResourceName.orEmpty(), r.left, r.top, r.right, r.bottom, n.isEditable)
    }

    fun snapshot(): List<N> = raw().map(::toN)

    fun texts(): Set<String> = snapshot().map { it.label }.filter(String::isNotEmpty).toSet()

    /** Polls [cond] for up to [ms]; a block screen seen meanwhile stops the run (Blocked), never waited out. */
    fun waitFor(ms: Long, cond: () -> Boolean): Boolean {
        val end = System.currentTimeMillis() + ms
        while (true) {
            blockReason(texts())?.let { throw Blocked(it) }
            if (cond()) return true
            if (System.currentTimeMillis() >= end) return false
            Thread.sleep(250)
        }
    }

    /** Human pace (3-8 s), then: Blinkit alone on screen (else wait for the owner), and no block screen. */
    private fun guard() {
        if (pace) Thread.sleep(3_000L + Random.nextLong(5_001))
        waitAlone()
        blockReason(texts())?.let { throw Blocked(it) }
    }

    private fun waitAlone() {
        while (true) {
            val w = windows()
            if (blinkitAlone(w, app)) return
            if (waiting(pauseReason(w, app))) throw NotInFront()
            Thread.sleep(3_000)
        }
    }

    /** Four samples over about 2 s, so texts that rotate on their own are not in all of them. */
    private fun samples(read: () -> Set<String>): List<Set<String>> =
        (0 until 4).map { if (it > 0) Thread.sleep(500); read() }

    /** Clicks the first node matching [match] (never a password field); true when the screen then changed. */
    fun click(match: (N) -> Boolean): Boolean {
        guard()
        val node = raw().firstOrNull { n -> !n.isPassword && toN(n).let { it.r > it.l && it.b > it.t && match(it) } } ?: return false
        val before = samples(::texts)
        val target = clickableAncestor(node) ?: node
        // Some apps reject ACTION_CLICK on nodes marked clickable; a real tap still works.
        if (!target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) tap(target)
        return waitFor(2_500) { changedBeyondChurn(before, texts()) }
    }

    fun clickLabel(vararg labels: String) =
        click { n -> labels.any { it.isNotEmpty() && n.label.contains(it, ignoreCase = true) } }

    /** Sets the text of the focused (else the only) editable, non-password field; true when the field holds it. */
    fun type(text: String): Boolean {
        guard()
        val fields = raw().filter { it.isEditable && !it.isPassword }
        val field = fields.firstOrNull { it.isFocused } ?: fields.singleOrNull() ?: return false // several, none focused: refuse
        field.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
            })) return false
        return waitFor(2_000) { raw().any { it.isEditable && !it.isPassword && it.text?.toString() == text } }
    }

    /** Scrolls the largest scrollable list; true when texts inside that list changed (not the whole screen). */
    fun scroll(): Boolean {
        guard()
        val list = raw().filter { it.isScrollable }.maxByOrNull { Rect().also(it::getBoundsInScreen).let { r -> r.width() * r.height() } }
            ?: return false
        val box = toN(list)
        val inBox = { snapshot().filter { it.inside(box) }.map { it.label }.filter(String::isNotEmpty).toSet() }
        val before = samples(inBox)
        if (!list.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD) ||
            !waitFor(2_500) { changedBeyondChurn(before, inBox()) }) swipe(list)
        return waitFor(2_500) { changedBeyondChurn(before, inBox()) }
    }

    /** A slow, short swipe up the results (sweep reading): about 470 px with no fling, so rows overlap between screens. */
    fun nudge() {
        guard()
        val l = BlinkitLabels
        val path = Path().apply { moveTo(l.NUDGE_X, l.NUDGE_FROM_Y); lineTo(l.NUDGE_X, l.NUDGE_TO_Y) }
        svc.dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 1_500)).build(), null, null)
        Thread.sleep(2_500) // the gesture takes 1.5 s; the list then settles
    }

    fun back() {
        guard()
        svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        Thread.sleep(1_500)
    }

    /** Brings Blinkit to the front from its launcher entry (paced like every other action). */
    fun launch() {
        if (pace) Thread.sleep(3_000L + Random.nextLong(5_001))
        val i = svc.packageManager.getLaunchIntentForPackage(BLINKIT) ?: throw Unrecognised("Blinkit is not installed")
        // Fresh task: Blinkit would otherwise resume the last screen (a previous PIN's search results), where the
        // location picker cannot be opened (2026-12-07 sweep, second PIN "Location not confirmed").
        svc.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        if (!waitFor(15_000) { alone() }) waitAlone()
    }

    /** Opens a saved Blinkit product link in the Blinkit app (shown at the location set in the app). */
    fun openLink(url: String) {
        guard()
        svc.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(BLINKIT).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        Thread.sleep(3_000)
    }

    /** Saves the screen as PNG; false if Android refused. */
    fun screenshot(f: File): Boolean {
        val done = CountDownLatch(1)
        var ok = false
        svc.takeScreenshot(Display.DEFAULT_DISPLAY, svc.mainExecutor, object : AccessibilityService.TakeScreenshotCallback {
            override fun onSuccess(s: AccessibilityService.ScreenshotResult) {
                try {
                    Bitmap.wrapHardwareBuffer(s.hardwareBuffer, s.colorSpace)?.copy(Bitmap.Config.ARGB_8888, false)?.let { bmp ->
                        f.parentFile?.mkdirs()
                        f.outputStream().use { ok = bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    }
                } finally {
                    s.hardwareBuffer.close()
                    done.countDown()
                }
            }
            override fun onFailure(code: Int) = done.countDown()
        })
        done.await(10, TimeUnit.SECONDS)
        return ok
    }

    private tailrec fun clickableAncestor(n: AccessibilityNodeInfo?): AccessibilityNodeInfo? =
        if (n == null || n.isClickable) n else clickableAncestor(n.parent)

    private fun tap(n: AccessibilityNodeInfo): Boolean {
        val r = Rect().also(n::getBoundsInScreen)
        val path = Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        return svc.dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 50)).build(), null, null)
    }

    private fun swipe(n: AccessibilityNodeInfo): Boolean {
        val r = Rect().also(n::getBoundsInScreen)
        val path = Path().apply {
            moveTo(r.exactCenterX(), r.top + r.height() * 0.7f)
            for (i in 1..10) lineTo(r.exactCenterX(), r.top + r.height() * (0.7f - 0.04f * i))
        }
        return svc.dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 600)).build(), null, null)
    }
}
