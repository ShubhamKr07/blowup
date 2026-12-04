package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityService
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.io.File
import java.util.UUID

class ShelfService : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private var instanceId = ""
    private val files get() = getExternalFilesDir(null)!!
    private val targets get() = serviceInfo.packageNames?.toSet().orEmpty()

    private val heartbeat = object : Runnable {
        override fun run() {
            val pkg = rootInActiveWindow?.packageName?.toString()
            val count = if (pkg in targets) nodes().size else 0
            File(files, "heartbeat.log").appendText("${System.currentTimeMillis() / 1000} $instanceId $count $pkg\n")
            main.postDelayed(this, 60_000)
        }
    }

    override fun onServiceConnected() {
        instanceId = UUID.randomUUID().toString()
        main.post(heartbeat)
    }

    override fun onDestroy() {
        main.removeCallbacks(heartbeat)
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    private fun nodes(): List<AccessibilityNodeInfo> {
        val out = mutableListOf<AccessibilityNodeInfo>()
        fun walk(n: AccessibilityNodeInfo?) {
            if (n == null) return
            out += n
            for (i in 0 until n.childCount) walk(n.getChild(i))
        }
        walk(rootInActiveWindow)
        return out
    }
}
