package com.shubhamkr.blowup

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

/** Hosts the run (only an Accessibility service can read and drive Blinkit) and the adb dump used for calibration. */
class ShelfService : AccessibilityService() {

    // adb only (senders must hold DUMP): `adb shell am broadcast -a com.shubhamkr.blowup.DUMP`, then pull dump.json.
    private val dump = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            thread {
                val r = Reader(this@ShelfService, pace = false)
                val json = JSONObject()
                    .put("windows", JSONArray(r.windows().map { JSONObject().put("pkg", it.pkg).put("type", it.type).put("layer", it.layer) }))
                    .put("nodes", JSONArray(r.snapshot().map {
                        JSONObject().put("text", it.text).put("desc", it.desc).put("id", it.id).put("editable", it.editable)
                            .put("bounds", "${it.l},${it.t},${it.r},${it.b}")
                    }))
                File(getExternalFilesDir(null), "dump.json").writeText(json.toString(1))
            }
        }
    }

    private val stop = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { stopper?.invoke() }
    }

    override fun onServiceConnected() {
        instance = this
        copies += this
        Log.i(TAG, "connected ${System.identityHashCode(this)}, copies ${copies.size}")
        registerReceiver(dump, IntentFilter(DUMP), Manifest.permission.DUMP, null, RECEIVER_EXPORTED)
        registerReceiver(stop, IntentFilter(STOP), RECEIVER_NOT_EXPORTED)
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel("run", "Audit run", NotificationManager.IMPORTANCE_LOW))
    }

    // HyperOS can unbind the service without destroying it, so stop on both.
    override fun onUnbind(intent: Intent?): Boolean { shutdown(); return super.onUnbind(intent) }
    override fun onDestroy() { shutdown(); super.onDestroy() }

    private fun shutdown() {
        copies -= this
        Log.i(TAG, "shutdown ${System.identityHashCode(this)}, copies ${copies.size}")
        stopper?.invoke()
        runCatching { unregisterReceiver(dump) }
        runCatching { unregisterReceiver(stop) }
        if (instance === this) instance = null
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    /** Starts a brand audit on a background thread; false if a run is already going. */
    fun start(store: Store, bridge: Bridge, setup: Setup, plan: Plan, picked: List<Prospect>, region: String): Boolean {
        val r = Runner(this, store, bridge, setup, plan, picked, region)
        return launch({ r.stopRequested = true }) { r.run(it) }
    }

    /** Starts a category sweep on a background thread; false if a run is already going. */
    fun startSweep(store: Store, bridge: Bridge, setup: Setup, plan: SweepPlan): Boolean {
        val r = SweepRunner(this, store, bridge, setup, plan)
        return launch({ r.stopRequested = true }) { r.run(it) }
    }

    private fun launch(stop: () -> Unit, job: ((String) -> Unit) -> String): Boolean {
        if (running) return false
        running = true
        stopper = stop
        thread {
            val result = try { job { notifyProgress(it, ongoing = true) } } catch (e: Exception) { "Run error: $e" }
            status = result
            notifyProgress(result, ongoing = false)
            stopper = null
            running = false
        }
        return true
    }

    fun stopRun() { stopper?.invoke() }

    private fun notifyProgress(text: String, ongoing: Boolean) {
        status = text
        val b = Notification.Builder(this, "run").setSmallIcon(android.R.drawable.ic_menu_search)
            .setContentTitle("Shelf audit").setContentText(text).setOngoing(ongoing)
            .setStyle(Notification.BigTextStyle().bigText(text))
        if (ongoing) b.addAction(Notification.Action.Builder(null, "Stop",
            PendingIntent.getBroadcast(this, 0, Intent(STOP).setPackage(packageName), PendingIntent.FLAG_IMMUTABLE)).build())
        getSystemService(NotificationManager::class.java).notify(1, b.build())
    }

    companion object {
        const val DUMP = "com.shubhamkr.blowup.DUMP"
        const val STOP = "com.shubhamkr.blowup.STOP"
        const val TAG = "ShelfAudit"
        @Volatile var instance: ShelfService? = null
        // Every connected copy. Each `adb shell uiautomator dump` disconnects the service and Android binds a new copy, so a
        // run started just after a dump can hold a dead copy that sees no windows (2026-12-07 sweep); Reader then switches
        // to a connected copy. A copy shutting down also stops the run (stopper), so never dump while a run is going.
        val copies = java.util.concurrent.CopyOnWriteArrayList<ShelfService>()
        @Volatile var running = false
        // Stops whichever run is going (brand audit or category sweep). Shared by every copy of the service: HyperOS can
        // bind a new copy while a run holds the old one, and the app's Stop button reaches only the newest (2026-12-07).
        @Volatile private var stopper: (() -> Unit)? = null
        @Volatile var status = ""
    }
}
