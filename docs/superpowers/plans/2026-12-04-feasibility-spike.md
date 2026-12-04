# Feasibility Spike (Milestone 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Superseded in places by the findings** (`docs/spike/2026-12-04-feasibility-findings.md`, 5 Dec): Blinkit runs as a guest, Zepto and Instamart logged in; Instamart is out of v1; `settings put secure` does enable the service without Security settings; commands run on a background `HandlerThread`, not the main thread; the reader gained the `act` op, `scroll gesture`, and `method`/`actions` fields in results. The code blocks match the committed code; where prose here disagrees, the findings win.

**Goal:** Prove on the Redmi Pad 2 that an Accessibility Service can read product name, selling price, MRP, stock state, rating and the "Ad" tag in Blinkit, Zepto and Instamart, drive each app (type, click, scroll, change location), and survive 3 hours on HyperOS.

**Architecture:** A zero-dependency Kotlin Android app (`android/`) with one Accessibility Service and one status screen. The Mac sends commands over `adb shell am broadcast`. The service runs them one at a time on a background thread, checks a postcondition for each, and writes results under a per-request folder that the Mac pulls. A heartbeat line every 60 s, plus a Mac-side checker bounded by start and end times, proves survival.

**Tech Stack:** Kotlin 2.2.10, Android Gradle Plugin 8.11.0, Gradle 8.14.3 (all already in `~/.gradle`), compileSdk/targetSdk 36, minSdk 33, Android SDK framework only (`org.json`, `android.accessibilityservice`), JUnit 4 for unit tests, bash + awk + python3 on the Mac, adb.

**Spec:** `docs/superpowers/specs/2026-12-04-feasibility-spike-design.md`

## Global Constraints

- Device: Redmi Pad 2 (HyperOS). Data source is the native apps, never the websites.
- App: plain Kotlin, package and applicationId `com.shubhamkr.blowup`, minSdk 33. No Expo, no EAS, no AndroidX, no third-party runtime libraries (JUnit 4 for unit tests only).
- Build locally: `cd android && ./gradlew assembleDebug`; install with `adb install -r app/build/outputs/apk/debug/app-debug.apk`.
- Java: `export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"` before any Gradle command.
- The app has no INTERNET permission. Nothing leaves the tablet except over adb.
- The service acts only when the active window's package is one of the three target packages in `shelf_service.xml`. It refuses everything else.
- Password nodes are never dumped or matched: text becomes `"<redacted>"`.
- Commands are accepted only from senders holding `android.permission.DUMP` (the adb shell).
- Apps run as **guest** (no login; decided 4 Dec). Deny location permission in every app; set the delivery location through the app's own picker.
- During any run, the tablet is in **phone layout**: `adb shell wm size 1080x2400 && adb shell wm density 420`; restore with `adb shell wm size reset && adb shell wm density reset` (Blinkit's tablet-layout picker is blank).
- No SIM on the tablet, so "Install via USB" and "USB debugging (Security settings)" cannot be enabled: install new APKs by `adb push … /sdcard/Download/shelf-audit-spike.apk` and tapping it in File Manager; enable the service in Settings › Accessibility (after App info › ⋮ › Allow restricted settings).
- The repo is public. `spike/dumps/` is git-ignored. The findings doc must not contain PIN codes, addresses, account names, phone numbers, emails or order details.
- Never try to get past a login wall, CAPTCHA or block screen. Stop and record it.
- Device file root: `/sdcard/Android/data/com.shubhamkr.blowup/files` (written `$DEV` below).

## File Structure

| Path | Responsibility |
| --- | --- |
| `.gitignore` | Ignore `spike/dumps/` and Android build output |
| `android/settings.gradle.kts`, `android/build.gradle.kts`, `android/app/build.gradle.kts` | Gradle build, versions pinned |
| `android/gradlew`, `android/gradlew.bat`, `android/gradle/wrapper/*` | Gradle wrapper (generated) |
| `android/app/src/main/AndroidManifest.xml` | Activity, service, no permissions |
| `android/app/src/main/res/xml/shelf_service.xml` | Service config, including the three target packages (single source of truth) |
| `android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt` | Status screen: service on or off, last heartbeat, settings button |
| `android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt` | Heartbeat, command receiver, dump/type/click/scroll with postconditions |
| `android/app/src/main/java/com/shubhamkr/blowup/Verdict.kt` | Pure rules: which status a command gets, and what counts as a screen change |
| `android/app/src/test/java/com/shubhamkr/blowup/VerdictTest.kt` | Unit tests for `Verdict.kt` |
| `scripts/spike/cmd.sh` | Mac: lock, fresh request ID, base64 argument, broadcast, wait for result, pull dump and screenshot |
| `scripts/spike/survival.sh` | Mac: `start` / `check` / `verdict` for the 3-hour run |
| `scripts/spike/test_survival.sh` | Tests `survival.sh verdict` on generated logs |
| `docs/spike/2026-12-04-feasibility-findings.md` | Findings (date in the name = the day the spike runs) |

## Execution waves (decided 4 Dec: subagents, in parallel where possible)

Code steps that need no tablet run first and in parallel; every step that touches the tablet runs later, one at a time, with Shubham.

| Wave | Runs in parallel | Needs |
| --- | --- | --- |
| A | Task 1 (Shubham, tablet setup) · Task 2 Steps 1–7 (subagent) · Task 4 Steps 1–3 (subagent) | nothing |
| B | Task 3 Steps 1–8 (subagent) | Task 2 Steps 1–7 committed locally (shares `app/build.gradle.kts` and replaces `ShelfService.kt`) |
| C | Task 2 Steps 8–10, then Task 3 Steps 9–14, then Task 4 Steps 4–5 (sequential, tablet) | Waves A and B |
| D | Task 5, then Task 6 (tablet) | Wave C |

In waves A and B, a subagent commits only its own files and runs no `adb` command. Task 2 Step 10's commit moves to the end of Step 7 for wave A (`git add .gitignore android/`), and Task 3's commit moves to the end of Step 8; the tablet checks in wave C then verify those commits. Per the global CLAUDE.md, code subagents run on GLM (`mcp__glm__glm_agent`) where the router advises it.

---

### Task 1: Tablet setup (manual, with the user)

**Files:** none. Output: the values recorded in Step 5, used in Task 2 and in the findings doc.

**Interfaces:**
- Produces: the three target package names, the HyperOS and Android versions.

- [ ] **Step 1: Turn on USB debugging**

On the Redmi Pad 2: Settings › About device › tap "OS version" 7 times. Sign in to Shubham's personal Xiaomi account on the tablet first (decided 4 Dec): HyperOS only lets you turn on the next two switches with one. Then Settings › Additional settings › Developer options, and turn on:
- **USB debugging**
- **Install via USB**: without it, `adb install` fails with `INSTALL_FAILED_USER_RESTRICTED` and Task 2 stalls.
- **USB debugging (Security settings)**: needed for `adb shell settings put` (Task 2 Step 8 fallback) and for `adb` to inject input.

Menu names may differ by HyperOS version; record the ones used. Connect over USB and accept the RSA prompt.

Run: `adb devices`
Expected: one line ending in `device` (not `unauthorized`).

Run: `adb shell getprop persist.security.adbinput`
Expected: `1` (Security settings on; the property name is from older MIUI builds, so treat an empty result as "check the switch by eye"). If an install later fails with `INSTALL_FAILED_USER_RESTRICTED`, recheck "Install via USB".

- [ ] **Step 2: Install the three apps and log in**

From the Play Store: Blinkit, Zepto, and the **standalone Instamart app** (decided 4 Dec; not the Instamart tab inside Swiggy). Log in to each with the second phone number. Set a Delhi NCR delivery address in each.

- [ ] **Step 3: Record package names**

Run: `adb shell pm list packages | grep -iE 'grofers|blinkit|zepto|swiggy|instamart'`
Expected: lines like `package:com.grofers.customerapp` and `package:com.zeptoconsumerapp`, plus the standalone Instamart app's package (its name isn't known in advance; ignore `in.swiggy.android` if the Swiggy app is also installed). Write down the exact three names.

- [ ] **Step 4: Record versions**

Run: `adb shell getprop ro.build.version.release; adb shell getprop ro.mi.os.version.name; adb shell getprop ro.product.model`
Expected: Android version (e.g. `15`), HyperOS version, model `2505DRP06I` or similar. Write them down.

- [ ] **Step 5: Set the supported run configuration**

On the tablet: Developer options › Stay awake on. These two are set after Task 2 installs the app: Autostart on for "Shelf Audit", and Battery › No restrictions for it.

---

### Task 2: App scaffold, status screen and heartbeat

**Files:**
- Modify: `.gitignore`
- Create: `android/settings.gradle.kts`, `android/build.gradle.kts`, `android/app/build.gradle.kts`
- Create: `android/app/src/main/AndroidManifest.xml`
- Create: `android/app/src/main/res/xml/shelf_service.xml`
- Create: `android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt`
- Create: `android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt`
- Generated: `android/gradlew`, `android/gradlew.bat`, `android/gradle/wrapper/gradle-wrapper.jar`, `android/gradle/wrapper/gradle-wrapper.properties`

**Interfaces:**
- Consumes: Task 1's package names.
- Produces: `ShelfService` (class `com.shubhamkr.blowup.ShelfService`) writing `$DEV/heartbeat.log` lines `<epochSec> <instanceId> <nodeCount> <package>` every 60 s; `MainActivity`. Task 3 replaces `ShelfService.kt` wholesale.

- [ ] **Step 1: Ignore dumps and build output**

Append to `.gitignore`:

```gitignore
spike/dumps/
android/.gradle/
android/**/build/
android/local.properties
android/.idea/
android/.kotlin/
```

- [ ] **Step 2: Gradle build files**

`android/settings.gradle.kts`:

```kotlin
pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositories { google(); mavenCentral() }
}
rootProject.name = "blowup"
include(":app")
```

`android/build.gradle.kts`:

```kotlin
plugins {
    id("com.android.application") version "8.11.0" apply false
    id("org.jetbrains.kotlin.android") version "2.2.10" apply false
}
```

`android/app/build.gradle.kts`:

```kotlin
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.shubhamkr.blowup"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.shubhamkr.blowup"
        minSdk = 33
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions { jvmTarget = JvmTarget.JVM_17 }
}
```

- [ ] **Step 3: Manifest and service config**

`android/app/src/main/AndroidManifest.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="Shelf Audit" android:allowBackup="false">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
        <service
            android:name=".ShelfService"
            android:exported="true"
            android:label="Shelf Audit reader"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/shelf_service" />
        </service>
    </application>
</manifest>
```

`android/app/src/main/res/xml/shelf_service.xml`. Replace `INSTAMART_PACKAGE` with the standalone Instamart package recorded in Task 1 Step 3, and check the other two against Task 1's list (comma-separated, no spaces). If Task 1 isn't done yet, keep the placeholder: Step 8 replaces it before installing.

```xml
<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagReportViewIds|flagIncludeNotImportantViews|flagRetrieveInteractiveWindows"
    android:canRetrieveWindowContent="true"
    android:canPerformGestures="true"
    android:notificationTimeout="100"
    android:packageNames="com.grofers.customerapp,com.zeptoconsumerapp,INSTAMART_PACKAGE" />
```

- [ ] **Step 4: Status screen**

`android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt`:

```kotlin
package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.io.File

class MainActivity : Activity() {
    private lateinit var status: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        status = TextView(this).apply { textSize = 18f; setPadding(48, 48, 48, 48) }
        val open = Button(this).apply {
            text = "Open Accessibility settings"
            setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            fitsSystemWindows = true
            addView(status)
            addView(open)
        })
    }

    override fun onResume() {
        super.onResume()
        val on = getSystemService(AccessibilityManager::class.java)
            .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
            .any { it.resolveInfo.serviceInfo.packageName == packageName }
        val last = File(getExternalFilesDir(null), "heartbeat.log")
            .takeIf { it.exists() }?.readLines()?.lastOrNull() ?: "none"
        status.text = "Service: ${if (on) "ON" else "OFF"}\nLast heartbeat: $last"
    }
}
```

- [ ] **Step 5: Service with heartbeat only**

`android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt`:

```kotlin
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
        clearCache() // read the live screen, not a cached copy
        walk(activeRoot())
        return out
    }
}
```

- [ ] **Step 6: Generate the Gradle wrapper**

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
cd android && ~/.gradle/wrapper/dists/gradle-8.14.3-bin/*/gradle-8.14.3/bin/gradle wrapper --gradle-version 8.14.3
```

Expected: `BUILD SUCCESSFUL`; `android/gradlew` and `android/gradle/wrapper/gradle-wrapper.properties` exist.

- [ ] **Step 7: Build**

Run: `cd android && ./gradlew assembleDebug`
Expected: `BUILD SUCCESSFUL`; `android/app/build/outputs/apk/debug/app-debug.apk` exists.

- [ ] **Step 8: Install and enable on the tablet**

First make sure `shelf_service.xml` has Task 1's three packages (Step 3), then rebuild:

Run: `grep -c INSTAMART_PACKAGE android/app/src/main/res/xml/shelf_service.xml; (cd android && ./gradlew assembleDebug)`
Expected: `0`, then `BUILD SUCCESSFUL`.

Run: `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`
Expected: `Success`.

On the tablet: open Shelf Audit (status shows `Service: OFF`), tap "Open Accessibility settings", find "Shelf Audit reader" (HyperOS may list it under "Downloaded apps"), turn it on. **Record** whether HyperOS asked for "Allow restricted settings" first. If the toggle is greyed out and can't be enabled from the UI, enable it from the Mac and record that too:

```bash
adb shell settings put secure enabled_accessibility_services com.shubhamkr.blowup/.ShelfService
adb shell settings put secure accessibility_enabled 1
```

(This replaces any other enabled accessibility services. Acceptable on a tablet used only for audits.)

Then set Autostart on and Battery › No restrictions for Shelf Audit, and lock it in recents (Task 1 Step 5).

- [ ] **Step 9: Verify the heartbeat**

Reopen Shelf Audit. Expected: `Service: ON` and a `Last heartbeat` line. Wait 2 minutes, then run:

`adb shell cat /sdcard/Android/data/com.shubhamkr.blowup/files/heartbeat.log`
Expected: at least 2 lines; first field increases by about 60 each line; second field the same UUID on each line; last field the foreground package; third field `0` unless a target app is in front.

- [ ] **Step 10: Commit**

```bash
git add .gitignore android/
git status --short   # must show no build/, .gradle/ or local.properties
git commit -m "Add spike app: status screen and heartbeat service"
```

---

### Task 3: Commands with postconditions, and cmd.sh

**Files:**
- Modify: `android/app/build.gradle.kts` (JUnit for tests only)
- Create: `android/app/src/main/java/com/shubhamkr/blowup/Verdict.kt`
- Create: `android/app/src/test/java/com/shubhamkr/blowup/VerdictTest.kt`
- Modify (replace whole file): `android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt`
- Create: `scripts/spike/cmd.sh`

**Interfaces:**
- Consumes: Task 2's app, manifest and `shelf_service.xml`.
- Produces:
  - `Verdict.kt` (top-level, pure): `fun changedBeyondChurn(before1: Set<String>, before2: Set<String>, after: Set<String>): Boolean`; `fun outcome(acted: Boolean, alreadyHeld: Boolean, held: Boolean, pkg: String?, nowPkg: String?): Pair<String, String>` returning `(status, reason)`.
  - Broadcast action `com.shubhamkr.blowup.CMD` with string extras `op` (`dump|type|click|scroll`), `id`, and optional `arg64` (the argument as base64 of its UTF-8 bytes; absent means empty).
  - Per request: `$DEV/req/<id>/result.json` = `{"requestId","op","arg","package","status":"ok|error|inconclusive","reason","node":{text,desc,viewId,class,clickable,enabled,scrollable,editable,bounds}}`. For `dump`, also `$DEV/req/<id>/dump.json` = `{"requestId","package","nodes":[node,...]}`. A reused ID writes `$DEV/req/<id>/duplicate.json` with `status:"error", reason:"duplicate id"` and leaves the rest alone.
  - `scripts/spike/cmd.sh <op> [arg]`: prints the request ID first, then the result JSON. Exits 0 only on `ok`. Saves `spike/dumps/<id>.result.json`, `spike/dumps/<id>.png`, and for `dump` `spike/dumps/<id>.json`.

**Rules the service must follow** (from the spec and the Codex plan review):
- `ok` needs all three: the action was accepted (`performAction` or `dispatchGesture` returned `true`), the postcondition was not already true before acting, and it is true after.
- A rejected action is `error` even if the screen changes by itself.
- Screens that change on their own (auto-rotating banners) must not count as a result. The service takes two snapshots 500 ms apart before acting; for `click` and `scroll`, a change means a text present in both snapshots is gone afterwards. New text appearing never counts on its own.

- [ ] **Step 1: Add JUnit for unit tests**

In `android/app/build.gradle.kts`, append at the end of the file:

```kotlin
dependencies {
    testImplementation("junit:junit:4.13.2")
}
```

- [ ] **Step 2: Write the failing test**

`android/app/src/test/java/com/shubhamkr/blowup/VerdictTest.kt`:

```kotlin
package com.shubhamkr.blowup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VerdictTest {
    private val pkg = "com.grofers.customerapp"

    @Test
    fun rejectedActionIsErrorEvenIfScreenChanged() {
        assertEquals("error", outcome(acted = false, alreadyHeld = false, held = true, pkg = pkg, nowPkg = pkg).first)
    }

    @Test
    fun alreadyTrueBeforeActionIsInconclusive() {
        assertEquals("inconclusive", outcome(acted = true, alreadyHeld = true, held = true, pkg = pkg, nowPkg = pkg).first)
    }

    @Test
    fun leavingTheAppIsInconclusive() {
        val (status, reason) = outcome(acted = true, alreadyHeld = false, held = true, pkg = pkg, nowPkg = "com.android.launcher")
        assertEquals("inconclusive", status)
        assertTrue(reason.contains("com.android.launcher"))
    }

    @Test
    fun acceptedActionWithoutEffectIsInconclusive() {
        assertEquals("inconclusive", outcome(acted = true, alreadyHeld = false, held = false, pkg = pkg, nowPkg = pkg).first)
    }

    @Test
    fun acceptedActionWithEffectIsOk() {
        assertEquals("ok" to "", outcome(acted = true, alreadyHeld = false, held = true, pkg = pkg, nowPkg = pkg))
    }

    @Test
    fun bannerChurnAloneIsNotAChange() {
        val b1 = setOf("Search", "Banner 1")
        val b2 = setOf("Search", "Banner 2")
        val after = setOf("Search", "Banner 3")
        assertFalse(changedBeyondChurn(b1, b2, after))
    }

    @Test
    fun realChangeAlongsideChurnIsAChange() {
        val b1 = setOf("Search", "Banner 1")
        val b2 = setOf("Search", "Banner 2")
        val after = setOf("sunscreen", "Banner 3")
        assertTrue(changedBeyondChurn(b1, b2, after))
    }

    @Test
    fun addOnlyChangeIsNotCountedSoItCannotFalselyPass() {
        val s = setOf("Search", "Cart")
        assertFalse(changedBeyondChurn(s, s, s + "New sheet"))
    }

    @Test
    fun stillScreenWithNoChangeIsNotAChange() {
        val s = setOf("Search", "Cart")
        assertFalse(changedBeyondChurn(s, s, s))
    }
}
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd android && ./gradlew testDebugUnitTest`
Expected: FAIL with `Unresolved reference 'outcome'` and `Unresolved reference 'changedBeyondChurn'`.

- [ ] **Step 4: Write Verdict.kt**

`android/app/src/main/java/com/shubhamkr/blowup/Verdict.kt`:

```kotlin
package com.shubhamkr.blowup

/**
 * True when a text present in both snapshots taken before the action is gone after it.
 * Texts that change on their own (rotating banners, timers) are never in both snapshots, so they never count.
 * ponytail: an action that only adds content (nothing disappears) reports inconclusive, never a false ok;
 * add an "appeared" rule if the spike shows such actions.
 */
fun changedBeyondChurn(before1: Set<String>, before2: Set<String>, after: Set<String>): Boolean =
    ((before1 intersect before2) - after).isNotEmpty()

/** Status and reason for a type, click or scroll command. Only an accepted action with an observed effect is ok. */
fun outcome(acted: Boolean, alreadyHeld: Boolean, held: Boolean, pkg: String?, nowPkg: String?): Pair<String, String> = when {
    !acted -> "error" to "action rejected"
    alreadyHeld -> "inconclusive" to "postcondition already true before the action"
    nowPkg != pkg -> "inconclusive" to "foreground changed to $nowPkg"
    !held -> "inconclusive" to "action accepted but postcondition failed"
    else -> "ok" to ""
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd android && ./gradlew testDebugUnitTest`
Expected: `BUILD SUCCESSFUL`; `android/app/build/test-results/testDebugUnitTest/TEST-com.shubhamkr.blowup.VerdictTest.xml` shows `tests="9" failures="0" errors="0"`.

- [ ] **Step 6: Replace ShelfService.kt**

```kotlin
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
```

- [ ] **Step 7: Build, test and install**

Run: `cd android && ./gradlew testDebugUnitTest assembleDebug && adb install -r app/build/outputs/apk/debug/app-debug.apk`
Expected: `BUILD SUCCESSFUL`, then `Success`. In Accessibility settings the service is still on (turn it on again if the reinstall turned it off).

- [ ] **Step 8: Write cmd.sh**

`scripts/spike/cmd.sh`:

```bash
#!/usr/bin/env bash
# Usage: scripts/spike/cmd.sh <dump|type|click|scroll|act> [arg]
# Sends one command to ShelfService and waits for its result. Exit 0 only when status is ok.
set -euo pipefail

op=${1:?usage: cmd.sh <dump|type|click|scroll> [arg]}
arg=${2:-}
out=spike/dumps
dev=/sdcard/Android/data/com.shubhamkr.blowup/files/req

mkdir -p "$out"
mkdir "$out/.lock" 2>/dev/null || { echo "another command is running (remove $out/.lock if it is stale)"; exit 1; }
trap 'rmdir "$out/.lock"' EXIT

id=$(uuidgen | tr 'A-Z' 'a-z')
echo "$id"
# The argument travels as base64 (only A-Z a-z 0-9 + / =), so adb's remote shell can't mangle
# spaces, quotes or Unicode. An empty argument is sent as no extra at all.
extra=()
if [ -n "$arg" ]; then extra=(--es arg64 "$(printf '%s' "$arg" | base64 | tr -d '\n')"); fi
adb shell am broadcast -a com.shubhamkr.blowup.CMD -p com.shubhamkr.blowup \
  --es op "$op" --es id "$id" ${extra[@]+"${extra[@]}"} >/dev/null

res=""
for _ in $(seq 40); do
  res=$(adb shell cat "$dev/$id/result.json" 2>/dev/null) && break
  res=""
  sleep 0.25
done
[ -n "$res" ] || { echo "timeout: no result for $id"; exit 1; }

printf '%s\n' "$res" | tee "$out/$id.result.json"
status=$(printf '%s' "$res" | python3 -c 'import json, sys; print(json.load(sys.stdin)["status"])')
# Only an ok dump has a dump.json to pull.
if [ "$op" = dump ] && [ "$status" = ok ]; then adb pull "$dev/$id/dump.json" "$out/$id.json" >/dev/null; fi
adb exec-out screencap -p > "$out/$id.png"

[ "$status" = ok ]
```

Run: `chmod +x scripts/spike/cmd.sh`

- [ ] **Step 9: Verify dump on a target app**

```bash
adb shell monkey -p com.grofers.customerapp 1 >/dev/null; sleep 5
scripts/spike/cmd.sh dump; echo "exit=$?"
```

Expected: a UUID line, a JSON line containing `"status":"ok"` and `"package":"com.grofers.customerapp"`, `exit=0`. `spike/dumps/<id>.json` exists and `grep -c '"bounds"' spike/dumps/<id>.json` prints a number above 10. `spike/dumps/<id>.png` opens as a screenshot.

- [ ] **Step 10: Verify the argument round trip**

With Blinkit still in front (`dump` ignores `arg` but echoes it back in `result.json`):

```bash
for a in "sunscreen" "sunscreen spf 50" "L'Oréal \"Revitalift\" 30 ml" "  two  spaces  " "₹499 · 4.2★" ""; do
  scripts/spike/cmd.sh dump "$a" >/dev/null || true
  got=$(python3 -c 'import json,sys,glob,os; f=max(glob.glob("spike/dumps/*.result.json"), key=os.path.getmtime); print(json.load(open(f))["arg"], end="")')
  if [ "$got" = "$a" ]; then echo "ok   [$a]"; else echo "FAIL [$a] -> [$got]"; fi
done
```

Expected: six `ok` lines, no `FAIL`.

- [ ] **Step 11: Verify the foreground guard**

```bash
adb shell am start -n com.shubhamkr.blowup/.MainActivity >/dev/null; sleep 2
scripts/spike/cmd.sh dump; echo "exit=$?"
```

Expected: `"status":"error"`, reason `foreground com.shubhamkr.blowup not allowed`, `exit=1`, no `<id>.json` pulled.

- [ ] **Step 12: Verify duplicate-ID refusal and the lock**

```bash
adb shell monkey -p com.grofers.customerapp 1 >/dev/null; sleep 5
DEV=/sdcard/Android/data/com.shubhamkr.blowup/files
adb shell am broadcast -a com.shubhamkr.blowup.CMD -p com.shubhamkr.blowup --es op dump --es id dup-test >/dev/null; sleep 3
adb shell am broadcast -a com.shubhamkr.blowup.CMD -p com.shubhamkr.blowup --es op dump --es id dup-test >/dev/null; sleep 3
adb shell ls $DEV/req/dup-test; adb shell cat $DEV/req/dup-test/duplicate.json; echo
adb shell rm -r $DEV/req/dup-test
mkdir -p spike/dumps/.lock; scripts/spike/cmd.sh dump; echo "exit=$?"; rmdir spike/dumps/.lock
```

Expected: the folder lists `dump.json duplicate.json result.json`; `duplicate.json` has `"reason":"duplicate id"`; the locked run prints `another command is running…` and `exit=1`.

- [ ] **Step 13: Verify type, click and scroll in Blinkit**

With Blinkit open on its home screen:

```bash
scripts/spike/cmd.sh click "Search"; echo "exit=$?"
scripts/spike/cmd.sh type "sunscreen"; echo "exit=$?"
scripts/spike/cmd.sh type "sunscreen"; echo "exit=$?"
scripts/spike/cmd.sh dump
```

Expected:
- `click` returns `ok` with a `node` whose bounds sit on the search bar. If it reports `N matches`, rerun with the exact label it lists.
- The first `type` returns `ok` and its `node.editable` is `true`.
- The second `type` returns `inconclusive` with `postcondition already true before the action`, which shows the already-held guard.
- The dump's screenshot shows "sunscreen" in the field.

Then submit the search by clicking a suggestion from the dump, using an exact suggestion text (e.g. `scripts/spike/cmd.sh click "sunscreen spf 50"`). On the results page:

```bash
scripts/spike/cmd.sh scroll; echo "exit=$?"
scripts/spike/cmd.sh click "Add"; echo "exit=$?"
```

Expected: `scroll` returns `ok` with the results list as its `node` (the largest scrollable node). `click "Add"` returns `error` with `N matches:` (N > 1), which shows the ambiguity guard. Do not add anything to the cart.

- [ ] **Step 14: Commit**

```bash
git add android/app/build.gradle.kts android/app/src scripts/spike/cmd.sh
git commit -m "Add spike commands: dump, type, click, scroll with postconditions"
```

---

### Task 4: Survival checker

**Files:**
- Create: `scripts/spike/survival.sh`
- Create: `scripts/spike/test_survival.sh`

**Interfaces:**
- Consumes: `$DEV/heartbeat.log` (Task 2 format).
- Produces: `scripts/spike/survival.sh start` (deletes the device log, writes tablet epoch to `spike/dumps/survival-t0`); `survival.sh check` (pulls to `spike/dumps/heartbeat-<T0>.log`, prints verdict, exit 0 = PASS); `survival.sh verdict <log> <t0> <now>` (pure check, exit 0 = PASS).

- [ ] **Step 1: Write the failing test**

`scripts/spike/test_survival.sh`:

```bash
#!/usr/bin/env bash
# Tests survival.sh verdict on generated heartbeat logs.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
t0=1000
now=$((t0 + 10900))
fail=0

expect() { # expect <PASS|FAIL> <name> <log>
  if out=$("$here/survival.sh" verdict "$3" "$t0" "$now"); then got=PASS; else got=FAIL; fi
  if [ "$got" = "$1" ]; then echo "ok   $2: $out"; else echo "FAIL $2: expected $1, got $out"; fail=1; fi
}

seq $((t0 + 30)) 60 $((t0 + 10890)) | awk '{print $1" A 10 com.grofers.customerapp"}' > "$tmp/clean"
expect PASS clean "$tmp/clean"

{ echo "500 A 10 com.grofers.customerapp"; cat "$tmp/clean"; } > "$tmp/stale"
expect FAIL stale-line "$tmp/stale"

head -100 "$tmp/clean" > "$tmp/died"
expect FAIL died-early "$tmp/died"

{ head -50 "$tmp/clean"; tail -n +51 "$tmp/clean" | sed 's/ A / B /'; } > "$tmp/restart"
expect FAIL restarted "$tmp/restart"

tail -n +3 "$tmp/clean" > "$tmp/latestart"
expect FAIL late-first-beat "$tmp/latestart"

: > "$tmp/empty"
expect FAIL empty "$tmp/empty"

if "$here/survival.sh" verdict "$tmp/clean" "$t0" $((t0 + 3600)) >/dev/null; then echo "FAIL short-run: expected FAIL"; fail=1; else echo "ok   short-run"; fi

rm -r "$tmp"
exit $fail
```

Run: `chmod +x scripts/spike/test_survival.sh && scripts/spike/test_survival.sh`
Expected: FAIL (`survival.sh: No such file or directory` on every case).

- [ ] **Step 2: Write survival.sh**

`scripts/spike/survival.sh`:

```bash
#!/usr/bin/env bash
# Usage: scripts/spike/survival.sh start | check | verdict <log> <t0> <now>
# start: empty the tablet's heartbeat log and record T0 (tablet clock).
# check: after >= 3 h, pull the log and judge only this run. Exit 0 = PASS.
set -euo pipefail

dir=spike/dumps
dev=/sdcard/Android/data/com.shubhamkr.blowup/files

verdict() { # verdict <log> <t0> <now>
  awk -v t0="$2" -v now="$3" '
    BEGIN { p = t0 }
    $1 < t0 { stale++ }
    { if ($1 - p > 120) g++; p = $1; ids[$2] }
    END {
      if (now - p > 120) g++
      n = 0; for (i in ids) n++
      ok = (now - t0 >= 10800 && g == 0 && n == 1 && stale == 0)
      print NR " lines, " g+0 " gaps>120s, " n " instances, " stale+0 " stale: " (ok ? "PASS" : "FAIL")
      exit (ok ? 0 : 1)
    }' "$1"
}

case "${1:-}" in
  start)
    mkdir -p "$dir"
    adb shell rm -f "$dev/heartbeat.log"
    adb shell date +%s | tr -d '\r' > "$dir/survival-t0"
    echo "T0=$(cat "$dir/survival-t0"); run check after $(date -v+3H +%H:%M)"
    ;;
  check)
    t0=$(cat "$dir/survival-t0")
    now=$(adb shell date +%s | tr -d '\r')
    log="$dir/heartbeat-$t0.log"
    adb pull "$dev/heartbeat.log" "$log" >/dev/null || { echo "FAIL: no heartbeat.log on the tablet"; exit 1; }
    verdict "$log" "$t0" "$now"
    ;;
  verdict)
    verdict "$2" "$3" "$4"
    ;;
  *)
    echo "usage: $0 start | check | verdict <log> <t0> <now>"
    exit 2
    ;;
esac
```

Run: `chmod +x scripts/spike/survival.sh`

- [ ] **Step 3: Run the tests**

Run: `scripts/spike/test_survival.sh; echo "exit=$?"`
Expected: seven `ok` lines (clean shows `PASS`, the rest `FAIL`), `exit=0`.

- [ ] **Step 4: Smoke-test against the tablet**

```bash
scripts/spike/survival.sh start
# wait 2-3 minutes
scripts/spike/survival.sh check; echo "exit=$?"
```

Expected: `start` prints `T0=<epoch>`. `check` prints 2–3 lines, `0 gaps>120s, 1 instances, 0 stale: FAIL` (FAIL only because 3 h haven't passed), `exit=1`.

- [ ] **Step 5: Commit**

```bash
git add scripts/spike/survival.sh scripts/spike/test_survival.sh
git commit -m "Add spike survival checker with tests"
```

---

### Task 5: Read and drive the three apps; findings part 1

**Files:**
- Create: `docs/spike/2026-12-04-feasibility-findings.md` (rename to the actual run date)

**Interfaces:**
- Consumes: `scripts/spike/cmd.sh` (Task 3), Task 1's recorded versions and packages.

The user is at the tablet to open apps and pick product cards; Claude runs `cmd.sh` and reads dumps against their screenshots. On any login wall, CAPTCHA or block screen: stop that app, record it, move on.

- [ ] **Step 1: Write the findings skeleton**

`docs/spike/2026-12-04-feasibility-findings.md`:

```markdown
# Feasibility Spike Findings

Spec: docs/superpowers/specs/2026-12-04-feasibility-spike-design.md

## Device

| Item | Value |
| --- | --- |
| Model | |
| HyperOS version | |
| Android version | |
| "Allow restricted settings" needed after adb install | yes / no |
| Service enabled via | Settings UI / adb settings put |

## Reading (Accessibility tree vs screenshot)

Each cell: yes (text) / yes (desc) / no, plus a short note. States: in stock (IS), out of stock (OOS), sponsored (AD).

| Field | Blinkit | Zepto | Instamart |
| --- | --- | --- | --- |
| Product name | | | |
| Selling price | | | |
| MRP (struck-through) | | | |
| Stock state (IS / OOS) | | | |
| Rating and count | | | |
| "Ad" / "Sponsored" tag | | | |

## Driving

Each cell: ok / inconclusive / error, plus the workaround and its result.

| Command | Blinkit | Zepto | Instamart |
| --- | --- | --- | --- |
| click search bar | | | |
| type keyword | | | |
| click suggestion | | | |
| scroll results (x2) | | | |
| location: click header, type PIN, click suggestion, header updated | | | |

## Survival (3 h)

| Item | Value |
| --- | --- |
| Settings on | Stay awake, charging, Autostart, No restrictions, locked in recents |
| survival.sh check output | |

## Decision per app

| App | Read pass | Drive pass | Decision |
| --- | --- | --- | --- |
| Blinkit | | | |
| Zepto | | | |
| Instamart | | | |

## PRD edits needed

- Decision table: "Expo development build (EAS), sideloaded APK" becomes "Plain Kotlin Android app, Gradle debug APK, adb install".
- Architecture: "Native module … Expo Modules API … EAS" paragraph rewritten for a single Kotlin app.
- F2: device wording confirmed as Redmi Pad 2 with the HyperOS steps found here.
- Open questions: remove the Galaxy A71 line.
```

Fill the Device table from Task 1 and Task 2 Step 8.

- [ ] **Step 2: Blinkit — search and results**

User opens Blinkit on the home screen. Run, in order, checking each exit code:

```bash
scripts/spike/cmd.sh dump
scripts/spike/cmd.sh click "Search"        # use the exact label from the dump if it differs
scripts/spike/cmd.sh type "sunscreen"
scripts/spike/cmd.sh dump                  # read suggestion texts from this dump
scripts/spike/cmd.sh click "<an exact suggestion text>"
scripts/spike/cmd.sh dump                  # results page
scripts/spike/cmd.sh scroll
scripts/spike/cmd.sh dump
scripts/spike/cmd.sh scroll
scripts/spike/cmd.sh dump
```

For each results dump, open `spike/dumps/<id>.png` beside `spike/dumps/<id>.json` and, for each product card on screen, find its name, selling price, MRP, rating, Add/"Notify me" button and any "Ad" label in the JSON. Record yes (text) / yes (desc) / no in the Driving and Reading tables.

- [ ] **Step 3: Blinkit — three product cards**

User opens, one at a time, an in-stock product, an out-of-stock product ("Notify me" or similar) and a sponsored product (a card tagged "Ad"; try other keywords such as "face wash", "shampoo", "protein" if none shows). After each: `scripts/spike/cmd.sh dump`. Record the six fields per state.

- [ ] **Step 4: Blinkit — location change**

```bash
scripts/spike/cmd.sh click "<address header text from the home dump>"
scripts/spike/cmd.sh dump                  # find the location search field
scripts/spike/cmd.sh click "<search field label>"   # if the field is not already focused
scripts/spike/cmd.sh type "<a Delhi NCR PIN>"
scripts/spike/cmd.sh dump                  # read suggestions
scripts/spike/cmd.sh click "<exact suggestion text>"
scripts/spike/cmd.sh dump                  # header must now show the new area
```

Record in the location row. Do not write the PIN or the address in the findings doc; write "header updated: yes/no".

- [ ] **Step 5: Zepto — Steps 2 to 4 again**

User opens Zepto (`adb shell monkey -p com.zeptoconsumerapp 1`). Repeat Steps 2, 3 and 4 with Zepto's labels.

- [ ] **Step 6: Instamart — Steps 2 to 4 again**

User opens the standalone Instamart app. Repeat Steps 2, 3 and 4.

- [ ] **Step 7: Retry failures once with a workaround**

For each `inconclusive` or `error` cell, try one workaround through `cmd.sh`: a more specific `click` label, clicking the field before `type`, or `scroll` on a different screen. Record what was tried and whether it returned `ok`.

- [ ] **Step 8: Scrub and commit**

```bash
grep -nE '\b[1-8][0-9]{5}\b|[6-9][0-9]{9}|@[a-z0-9.-]+\.[a-z]{2,}' docs/spike/*-feasibility-findings.md || echo "clean"
```

Expected: `clean` (no PIN codes, mobile numbers or emails). Fix any hit, then:

```bash
git add docs/spike/
git commit -m "Add spike findings: reading and driving"
```

---

### Task 6: 3-hour survival run and decision

**Files:**
- Modify: `docs/spike/2026-12-04-feasibility-findings.md`

**Interfaces:**
- Consumes: `scripts/spike/survival.sh` (Task 4), findings from Task 5.

- [ ] **Step 1: Set up and start**

Tablet charging, Stay awake on, Autostart on, battery No restrictions, Shelf Audit locked in recents, service on. User opens Blinkit on a results page and leaves the tablet alone.

Run: `scripts/spike/survival.sh start`
Expected: `T0=<epoch>; run check after HH:MM`.

- [ ] **Step 2: Check after 3 hours**

Run: `scripts/spike/survival.sh check; echo "exit=$?"`
Expected: about 180 lines, `0 gaps>120s, 1 instances, 0 stale: PASS`, `exit=0`.

If FAIL: record the output and the settings, change one HyperOS setting (the one most likely to blame: battery restriction, Autostart, recents lock), and repeat from Step 1. Each run writes its own `heartbeat-<T0>.log`.

- [ ] **Step 3: Decide per app**

Fill the Survival table and the Decision table. Per app:
- Read pass: all six fields found in the tree for IS, OOS and AD states and matching the screenshot. Any missing field means FAIL and "milestone 1b needed for <fields>".
- Drive pass: every Driving row `ok`, directly or after a recorded workaround.
- Decision: "go to pilot", or "milestone 1b (OCR) for <fields>", or "blocked: <reason>".

- [ ] **Step 4: Scrub and commit**

```bash
grep -nE '\b[1-8][0-9]{5}\b|[6-9][0-9]{9}|@[a-z0-9.-]+\.[a-z]{2,}' docs/spike/*-feasibility-findings.md || echo "clean"
git add docs/spike/
git commit -m "Complete spike findings: survival and per-app decision"
```

Expected: `clean`, then the commit.
