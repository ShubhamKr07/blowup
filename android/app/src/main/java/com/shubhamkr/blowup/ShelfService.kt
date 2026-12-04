package com.shubhamkr.blowup

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Base64
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

class ShelfService : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private var cmdThread: HandlerThread? = null
    private var instanceId = ""
    private val files get() = getExternalFilesDir(null)!!
    // serviceInfo is null until the service is connected (and briefly around reinstalls); treat that as no targets.
    private val targets get() = serviceInfo?.packageNames?.toSet().orEmpty()

    private val heartbeat = object : Runnable {
        override fun run() {
            val pkg = activeRoot()?.packageName?.toString()
            val count = if (pkg in targets) nodes().size else 0
            File(files, "heartbeat.log").appendText("${System.currentTimeMillis() / 1000} $instanceId $count $pkg\n")
            main.postDelayed(this, 60_000)
        }
    }

    // Runs on cmdThread, so commands are serial and may sleep while the main thread keeps the node cache fresh.
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val id = intent.getStringExtra("id") ?: return
            val arg = intent.getStringExtra("arg64")
                ?.let { String(Base64.decode(it, Base64.DEFAULT), Charsets.UTF_8) }
                .orEmpty()
            handle(id, intent.getStringExtra("op").orEmpty(), arg)
        }
    }

    override fun onServiceConnected() {
        instanceId = UUID.randomUUID().toString()
        // A fresh thread per connection: the same instance can be unbound and connected again.
        val thread = HandlerThread("shelf-cmd").apply { start() }
        cmdThread = thread
        // Only senders holding DUMP (the adb shell) can reach this receiver.
        registerReceiver(receiver, IntentFilter(ACTION), Manifest.permission.DUMP, Handler(thread.looper), RECEIVER_EXPORTED)
        main.post(heartbeat)
    }

    // HyperOS can unbind the service without destroying it (seen after a toggle), so stop on both.
    override fun onUnbind(intent: Intent?): Boolean {
        stop()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        stop()
        super.onDestroy()
    }

    private fun stop() {
        main.removeCallbacks(heartbeat)
        runCatching { unregisterReceiver(receiver) }
        cmdThread?.quitSafely()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    private fun handle(id: String, op: String, arg: String) {
        val dir = File(files, "req/$id")
        val res = JSONObject().put("requestId", id).put("op", op).put("arg", arg)
        if (dir.exists()) {
            save(File(dir, "duplicate.json"), res.put("status", "error").put("reason", "duplicate id"))
            return
        }
        dir.mkdirs()
        val (status, reason) = try {
            execute(op, arg, dir, res)
        } catch (e: Exception) {
            "error" to "exception: $e"
        }
        save(File(dir, "result.json"), res.put("status", status).put("reason", reason))
    }

    private fun execute(op: String, arg: String, dir: File, res: JSONObject): Pair<String, String> {
        val pkg = activeRoot()?.packageName?.toString()
        res.put("package", pkg ?: "")
        if (pkg !in targets) return "error" to "foreground $pkg not allowed"
        val all = nodes()
        val target: AccessibilityNodeInfo = when (op) {
            "dump" -> {
                save(File(dir, "dump.json"), JSONObject()
                    .put("requestId", res.getString("requestId"))
                    .put("package", pkg)
                    .put("nodes", JSONArray(all.map(::describe))))
                return "ok" to ""
            }
            "type" -> all.firstOrNull { it.isFocused && it.isEditable }
                ?: all.filter { it.isEditable }.singleOrNull()
                ?: return "error" to "no focused editable node and ${all.count { it.isEditable }} editable nodes"
            "click" -> {
                val hits = all.filter { label(it).contains(arg, ignoreCase = true) }
                val exact = hits.filter { label(it).equals(arg, ignoreCase = true) }
                val picked = exact.ifEmpty { hits }
                    // Compose UIs (Instamart) often mark no node clickable; then target the hit itself, tapped by gesture.
                    .map { hit -> hit to (clickableAncestor(hit) ?: hit) }
                    // Same on-screen rectangle = same tap target (apps sometimes stack identical copies of a screen).
                    .distinctBy { Rect().also(it.second::getBoundsInScreen) }
                picked.singleOrNull()?.second
                    ?: return "error" to "${picked.size} matches: " + picked.joinToString(" | ") { label(it.first) }
            }
            // Instamart's Compose lists expose no scrollable node; then swipe over the whole window.
            // Spike diagnostic: `act <actionId>` runs that action on the last labelled node exposing it
            // (the bottom of the list, e.g. SHOW_ON_SCREEN to bring the next row into view, as TalkBack does).
            "act" -> all.lastOrNull { n -> label(n).isNotEmpty() && n.actionList.any { it.id == arg.toIntOrNull() } }
                ?: return "error" to "no node exposes action $arg"
            "scroll" -> all.filter { it.isScrollable }.maxByOrNull(::area)
                ?: all.firstOrNull()
                ?: return "error" to "no scrollable node"
            else -> return "error" to "unknown op $op"
        }
        res.put("node", describe(target))

        // Two snapshots before acting, so texts that change on their own are ignored.
        val before1 = visibleTexts()
        Thread.sleep(500)
        val before2 = visibleTexts()
        val changed = { changedBeyondChurn(before1, before2, visibleTexts()) }
        val typed = { target.refresh() && target.text?.toString() == arg }

        val alreadyHeld = op == "type" && typed()
        var acted = when (op) {
            "type" -> target.performAction(
                AccessibilityNodeInfo.ACTION_SET_TEXT,
                Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, arg) })
            "click" -> target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            "act" -> target.performAction(arg.toInt())
            // `scroll gesture` skips the scroll action, to test the swipe on its own (spike diagnostic).
            else -> arg != "gesture" && target.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
        }
        var method = "action"
        // Some apps (Zepto) reject ACTION_CLICK on nodes marked clickable; a real tap still works.
        if (op == "click" && !acted) {
            method = "gesture"
            acted = tap(target)
        }
        var held = acted && waitFor(if (op == "type") typed else changed)
        if (op == "scroll" && !held) {
            method = "gesture"
            acted = swipe(target)
            held = acted && waitFor(changed)
        }
        res.put("method", method)
        // The active window is briefly null while a screen changes; wait for it to settle.
        var nowPkg: String? = null
        waitFor { nowPkg = activeRoot()?.packageName?.toString(); nowPkg != null }
        return outcome(acted, alreadyHeld, held, pkg, nowPkg)
    }

    private fun waitFor(check: () -> Boolean): Boolean {
        repeat(8) {
            Thread.sleep(250)
            if (check()) return true
        }
        return false
    }

    /** Tap at the node's centre; returns whether the system accepted the gesture. */
    private fun tap(n: AccessibilityNodeInfo): Boolean {
        val r = Rect().also(n::getBoundsInScreen)
        val path = Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        return dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 50)).build(), null, null)
    }

    /** Vertical swipe over the node; returns whether the system accepted the gesture. */
    private fun swipe(n: AccessibilityNodeInfo): Boolean {
        val r = Rect().also(n::getBoundsInScreen)
        val path = Path().apply {
            moveTo(r.exactCenterX(), r.top + r.height() * 0.7f)
            for (i in 1..10) lineTo(r.exactCenterX(), r.top + r.height() * (0.7f - 0.04f * i))
        }
        return dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 600)).build(), gestureLog, null)
    }

    // ponytail: log only; the postcondition already decides ok/inconclusive.
    private val gestureLog = object : GestureResultCallback() {
        override fun onCompleted(d: GestureDescription?) { android.util.Log.i("ShelfService", "gesture completed") }
        override fun onCancelled(d: GestureDescription?) { android.util.Log.w("ShelfService", "gesture cancelled") }
    }

    // The top application window is what is on screen. The "active" window can be a stale one behind it
    // (two stacked Instamart search screens) or null (no focused window), so it is only the fallback.
    // HyperOS also draws System UI overlays as application windows, so prefer the top target-app window.
    private fun activeRoot(): AccessibilityNodeInfo? {
        val roots = windows.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
            .sortedByDescending { it.layer }.mapNotNull { it.root }
        return roots.firstOrNull { it.packageName?.toString() in targets } ?: roots.firstOrNull() ?: rootInActiveWindow
    }

    private fun nodes(): List<AccessibilityNodeInfo> {
        val out = mutableListOf<AccessibilityNodeInfo>()
        fun walk(n: AccessibilityNodeInfo?) {
            if (n == null) return
            out += n
            for (i in 0 until n.childCount) walk(n.getChild(i))
        }
        clearCache() // read the live screen, not a cached copy
        walk(activeRoot())
        return out
    }

    private fun visibleTexts(): Set<String> =
        nodes().filter { it.isVisibleToUser }.map(::label).filter { it.isNotEmpty() }.toSet() +
            "pkg:${activeRoot()?.packageName}"

    private fun label(n: AccessibilityNodeInfo): String =
        if (n.isPassword) "" else listOfNotNull(n.text, n.contentDescription).joinToString(" ")

    private tailrec fun clickableAncestor(n: AccessibilityNodeInfo?): AccessibilityNodeInfo? =
        if (n == null || n.isClickable) n else clickableAncestor(n.parent)

    private fun area(n: AccessibilityNodeInfo): Int =
        Rect().also(n::getBoundsInScreen).let { it.width() * it.height() }

    private fun describe(n: AccessibilityNodeInfo): JSONObject = JSONObject()
        .put("text", if (n.isPassword) "<redacted>" else n.text?.toString().orEmpty())
        .put("desc", n.contentDescription?.toString().orEmpty())
        .put("viewId", n.viewIdResourceName.orEmpty())
        .put("class", n.className?.toString().orEmpty())
        .put("clickable", n.isClickable)
        .put("enabled", n.isEnabled)
        .put("scrollable", n.isScrollable)
        .put("editable", n.isEditable)
        .put("bounds", Rect().also(n::getBoundsInScreen).flattenToString())
        .put("actions", JSONArray(n.actionList.map { it.id }))

    // Write then rename, so the Mac never reads a half-written file.
    private fun save(f: File, json: JSONObject) {
        val tmp = File(f.parentFile, f.name + ".tmp")
        tmp.writeText(json.toString())
        tmp.renameTo(f)
    }

    companion object {
        const val ACTION = "com.shubhamkr.blowup.CMD"
    }
}
