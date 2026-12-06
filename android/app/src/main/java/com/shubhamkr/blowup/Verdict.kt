package com.shubhamkr.blowup

/** A window as the guard sees it. type uses AccessibilityWindowInfo's constants. */
data class Win(val pkg: String?, val type: Int, val layer: Int)

/** Windows drawn over apps that are not apps (HyperOS draws System UI as application windows). Calibrated on the tablet. */
val OVERLAYS = setOf("com.android.systemui")

/**
 * Safe to act only when every non-overlay application window on screen belongs to Blinkit (it may stack copies).
 * Another app in split screen or a floating window makes this false.
 */
fun blinkitAlone(wins: List<Win>, appType: Int): Boolean {
    val apps = wins.filter { it.type == appType && it.pkg !in OVERLAYS }
    return apps.isNotEmpty() && apps.all { it.pkg == BLINKIT }
}

/** What the owner sees while the guard waits: the other apps on screen, or that the reader sees nothing at all. */
fun pauseReason(wins: List<Win>, appType: Int): String {
    if (wins.isEmpty()) return "Paused: the reader sees no windows. Press Stop, then turn Shelf Audit reader off and on in Accessibility"
    val apps = wins.filter { it.type == appType && it.pkg !in OVERLAYS }
    val others = apps.filter { it.pkg != BLINKIT }.map { it.pkg ?: "unknown app" }.distinct()
    val what = if (others.isEmpty()) "Blinkit is not on screen" else "Blinkit is not alone on screen (also: ${others.joinToString()})"
    return "Paused: $what. Bring it back, or press Stop"
}

/**
 * True when a text present in every "before" sample is gone after the action.
 * The samples span about 2 s, so texts that rotate on their own (banners, placeholders) are not in all of them.
 */
fun changedBeyondChurn(before: List<Set<String>>, after: Set<String>): Boolean =
    (before.reduce { a, b -> a intersect b } - after).isNotEmpty()

/** The header shows the PIN, or the first word of any "/"-separated part of its Area (case ignored). */
fun headerMatches(header: String, p: Pin): Boolean {
    val h = " ${norm(header)} "
    val words = p.area.split("/").mapNotNull { norm(it).split(" ").firstOrNull()?.takeIf(String::isNotEmpty) }
    return h.contains(p.pin) || words.any { h.contains(" $it ") }
}

private val BLOCK_WORDS = listOf("captcha", "verify you are human", "are you a robot", "access denied", "unusual activity",
    "too many requests")

/** A reason to stop the run at once, or null. A login screen with a Skip button is not a wall. */
fun blockReason(texts: Collection<String>): String? {
    val all = texts.joinToString("\n").lowercase()
    BLOCK_WORDS.firstOrNull { it in all }?.let { return it }
    val login = "enter mobile number" in all || "enter your mobile" in all || ("login" in all && "otp" in all)
    return if (login && "skip" !in all) "login wall" else null
}
