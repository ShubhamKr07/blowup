package com.shubhamkr.blowup

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.concurrent.thread

/** Setup checklist (F2), plan (F1) and run controls (F10). One scrolling page, rebuilt on every change. */
class MainActivity : Activity() {
    private val prefs by lazy { getSharedPreferences("ui", MODE_PRIVATE) }
    private val store by lazy { Store(this) }
    private lateinit var page: LinearLayout
    private var setup: Setup? = null
    private val picked = mutableSetOf<String>()
    private var region: String? = null
    private val pins = mutableSetOf<String>()
    private val keywords = mutableSetOf<String>()
    private var message = ""
    private var closing = false
    private var sweep = false
    private var sweepKeyword: Keyword? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        page = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(40, 40, 40, 40) }
        setContentView(ScrollView(this).apply { fitsSystemWindows = true; addView(page) })
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun render() {
        page.removeAllViews()
        val ready = renderSetup()
        renderPlan(ready)
        renderRun()
        if (message.isNotEmpty()) line(message)
    }

    /** Returns whether every setup item is done. */
    private fun renderSetup(): Boolean {
        heading("1. Setup")
        val saved = Secrets.load(this) != null
        line("Bridge details: ${if (saved) "saved" else "not saved"}")
        val url = EditText(this).apply { hint = "Bridge web app URL"; inputType = InputType.TYPE_TEXT_VARIATION_URI }
        val secret = EditText(this).apply {
            hint = "Bridge secret"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        page.addView(url)
        page.addView(secret)
        button("Save bridge details") {
            val u = url.text.toString().trim()
            val s = secret.text.toString().trim()
            message = if (bridgeUrlOk(u) && s.length >= 32) { Secrets.save(this, u, s); "Bridge details saved" }
            else "Enter the Apps Script web app URL (https://script.google.com/macros/s/…/exec) and the 32+ character secret"
            render()
        }
        val access = getSystemService(AccessibilityManager::class.java)
            .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
            .any { it.resolveInfo.serviceInfo.packageName == packageName }
        line("Accessibility service: ${if (access) "on" else "off (first: App info › ⋮ › Allow restricted settings)"}")
        if (!access) button("Open Accessibility settings") { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        val blinkit = packageManager.getLaunchIntentForPackage(BLINKIT) != null
        line("Blinkit installed: ${if (blinkit) "yes" else "no"}")
        val notify = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        line("Notifications: ${if (notify) "allowed" else "not allowed"}")
        if (!notify) button("Allow notifications") { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1) }
        line("Done once on the tablet (tick when done):")
        HYPEROS.forEach { item ->
            page.addView(CheckBox(this).apply {
                text = item
                isChecked = prefs.getBoolean(item, false)
                setOnCheckedChangeListener { _, on -> prefs.edit().putBoolean(item, on).apply(); render() }
            })
        }
        return saved && access && blinkit && notify && HYPEROS.all { prefs.getBoolean(it, false) }
    }

    private fun renderPlan(ready: Boolean) {
        heading("2. Plan")
        button("Load setup from the sheet") { load() }
        val s = setup ?: return
        check("Category sweep (one keyword at every PIN) instead of a brand audit", sweep) { on ->
            sweep = on
            region = null
            sweepKeyword = null
        }
        if (sweep) return renderSweep(s, ready)
        line("Prospects (Status = Ready for audit):")
        s.prospects.forEach { p ->
            check(p.brand, p.brand in picked) { on ->
                if (on) picked += p.brand else picked -= p.brand
                region = null
            }
        }
        val chosen = s.prospects.filter { it.brand in picked }
        if (chosen.isEmpty()) return
        line("Region:")
        s.pins.map { it.region }.distinct().forEach { r ->
            check(r, r == region) { on ->
                region = if (on) r else null
                pins.clear(); keywords.clear()
                if (on) {
                    pins += s.pins.filter { it.region == r && (it.availability || it.search) }.map { it.pin }
                    keywords += keywordChoices(s, chosen)
                }
            }
        }
        val reg = region ?: return
        line("PINs:")
        s.pins.filter { it.region == reg && (it.availability || it.search) }.forEach { p ->
            check("${p.pin} ${p.area}", p.pin in pins) { on -> if (on) pins += p.pin else pins -= p.pin }
        }
        line("Keywords:")
        keywordChoices(s, chosen).forEach { k -> check(k, k in keywords) { on -> if (on) keywords += k else keywords -= k } }
        val plan = plan(s, chosen, reg, pins, keywords)
        line(plan.checks.groupBy { it.pin.pin }.entries.joinToString("\n") { (pin, cs) -> "$pin: ${cs.size} checks" })
        line("Total: ${plan.checks.size} checks, ${plan.rows} rows, about ${plan.minutes} min. Blinkit left today: ${plan.remainingCap} rows.")
        plan.problems.forEach { line("⚠ $it") }
        val svc = ShelfService.instance
        val creds = Secrets.load(this)
        // One run at a time in the outbox: an unfinished run must be closed first.
        val unfinished = store.openRun() != null
        if (unfinished) line("⚠ Close the unfinished run (section 3) before starting another")
        button("Start run", enabled = ready && plan.canStart && svc != null && creds != null && !ShelfService.running && !unfinished) {
            val ok = svc!!.start(store, Bridge(creds!!.first, creds.second), s, plan, chosen, reg)
            message = if (ok) "Run started; Blinkit takes over the screen" else "A run is already going"
            render()
        }
    }

    /** Category sweep plan (sweep spec 3): a region, one keyword, then one search per PIN with Search checks = Y. */
    private fun renderSweep(s: Setup, ready: Boolean) {
        line("Region:")
        s.pins.map { it.region }.distinct().forEach { r -> check(r, r == region) { on -> region = if (on) r else null } }
        val reg = region ?: return
        line("Keyword:")
        sweepKeywords(s).groupBy { it.category }.forEach { (category, ks) ->
            line(category)
            ks.forEach { k -> check(k.keyword, k == sweepKeyword) { on -> sweepKeyword = if (on) k else null } }
        }
        val k = sweepKeyword ?: return
        val plan = sweepPlan(s, reg, k)
        line("${plan.pins.size} PINs: ${plan.pins.joinToString(", ") { it.pin }}")
        line("Up to ${plan.pins.size * s.topN} rows, about ${plan.minutes} min. Blinkit left today: ${plan.remainingCap} rows.")
        plan.problems.forEach { line("⚠ $it") }
        val svc = ShelfService.instance
        val creds = Secrets.load(this)
        val unfinished = store.openRun() != null
        if (unfinished) line("⚠ Close the unfinished run (section 3) before starting another")
        button("Start sweep", enabled = ready && plan.canStart && svc != null && creds != null && !ShelfService.running && !unfinished) {
            val ok = svc!!.startSweep(store, Bridge(creds!!.first, creds.second), s, plan)
            message = if (ok) "Sweep started; Blinkit takes over the screen" else "A run is already going"
            render()
        }
    }

    private fun renderRun() {
        heading("3. Run")
        line("Status: ${ShelfService.status.ifEmpty { "no run yet" }}")
        if (ShelfService.running) button("Stop run") { ShelfService.instance?.stopRun(); render() }
        button("Refresh") { render() }
        val open = store.openRun()
        if (open != null && !ShelfService.running) {
            line("Unfinished run ${open.id}")
            button(if (closing) "Closing…" else "Close as Partial", enabled = !closing) {
                val creds = Secrets.load(this) ?: return@button
                closing = true
                render()
                thread {
                    val result = closeRun(store, Bridge(creds.first, creds.second), open)
                    runOnUiThread { closing = false; message = result; render() }
                }
            }
        }
        val last = store.lastRun()
        if (last != null && !ShelfService.running) {
            val problems = store.problems(last)
            line("Run $last: ${problems.size} failed or flagged checks")
            problems.forEach { line("• $it") }
        }
        button("Delete screenshots") {
            getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.deleteRecursively()
            message = "Screenshots deleted"
            render()
        }
    }

    private fun load() {
        val creds = Secrets.load(this) ?: run { message = "Save the bridge details first"; render(); return }
        message = "Loading…"
        render()
        thread {
            val result = runCatching {
                val j = Bridge(creds.first, creds.second).setup()
                if (!j.optBoolean("ok")) error("${j.optString("error")}: ${j.opt("details") ?: ""}")
                parseSetup(j)
            }
            runOnUiThread {
                result.onSuccess { setup = it; message = "Setup loaded" }.onFailure { message = "Setup failed: ${it.message}" }
                render()
            }
        }
    }

    private fun heading(t: String) = page.addView(TextView(this).apply { text = t; textSize = 22f; setPadding(0, 32, 0, 8) })
    private fun line(t: String) = page.addView(TextView(this).apply { text = t; textSize = 16f })

    private fun button(t: String, enabled: Boolean = true, onClick: () -> Unit) = page.addView(Button(this).apply {
        text = t
        isEnabled = enabled
        setOnClickListener { onClick() }
    })

    private fun check(t: String, on: Boolean, onChange: (Boolean) -> Unit) = page.addView(CheckBox(this).apply {
        text = t
        isChecked = on
        setOnCheckedChangeListener { _: View, v: Boolean -> onChange(v); render() }
    })

    companion object {
        val HYPEROS = listOf(
            "Autostart on for Shelf Audit",
            "Battery saver: No restrictions",
            "Shelf Audit locked in recents",
            "Phone layout set from the Mac (wm size 1080x2400, wm density 420)",
        )
    }
}
