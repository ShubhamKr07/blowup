package com.shubhamkr.blowup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VerdictTest {
    private val app = 1 // AccessibilityWindowInfo.TYPE_APPLICATION

    @Test
    fun blinkitMustBeTheOnlyAppOnScreen() {
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1)), app))
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win(BLINKIT, app, 2)), app)) // stacked copies
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win("com.android.systemui", app, 9)), app))
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win("com.android.launcher", 3, 9)), app)) // not an app window
        assertFalse(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win("com.whatsapp", app, 5)), app)) // floating window above
        assertFalse(blinkitAlone(listOf(Win("com.whatsapp", app, 1), Win(BLINKIT, app, 5)), app)) // split screen
        assertFalse(blinkitAlone(listOf(Win("com.android.systemui", app, 1)), app))
        assertFalse(blinkitAlone(emptyList(), app))
    }

    @Test
    fun pauseReasonSaysWhatElseIsOnScreen() {
        assertEquals("Paused: Blinkit is not alone on screen (also: com.whatsapp). Bring it back, or press Stop",
            pauseReason(listOf(Win(BLINKIT, app, 1), Win("com.whatsapp", app, 5), Win("com.android.systemui", app, 9)), app))
        assertEquals("Paused: Blinkit is not alone on screen (also: unknown app). Bring it back, or press Stop",
            pauseReason(listOf(Win(BLINKIT, app, 1), Win(null, app, 5)), app))
        assertEquals("Paused: Blinkit is not on screen. Bring it back, or press Stop",
            pauseReason(listOf(Win("com.android.systemui", app, 1)), app))
        // A reader that lost its connection sees no windows at all (category sweep run, 2026-12-07).
        assertEquals("Paused: the reader sees no windows. Press Stop, then turn Shelf Audit reader off and on in Accessibility",
            pauseReason(emptyList(), app))
    }

    @Test
    fun rotatingTextIsNotAChange() {
        val before = listOf(setOf("Home", "Search \"milk\""), setOf("Home", "Search \"eggs\""), setOf("Home", "Search \"bread\""))
        assertFalse(changedBeyondChurn(before, setOf("Home", "Search \"rice\"")))
        assertTrue(changedBeyondChurn(before, setOf("Results", "Search \"rice\"")))
    }

    @Test
    fun headerCheck() {
        assertTrue(headerMatches("Delivery in 8 minutes · Saket, New Delhi 110017", DELHI))
        assertTrue(headerMatches("HOME - Malviya Nagar, Delhi", DELHI))
        assertTrue(headerMatches("Press Enclave, Saket, Delhi Division, New", DELHI)) // tablet: header cut short, no PIN
        assertFalse(headerMatches("Koramangala, Bengaluru 560034", DELHI))
    }

    @Test
    fun blockScreens() {
        assertEquals("captcha", blockReason(listOf("Please complete the CAPTCHA")))
        assertEquals("login wall", blockReason(listOf("Login", "Enter mobile number", "Continue")))
        assertNull(blockReason(listOf("Login", "Enter mobile number", "Skip login")))
        assertNull(blockReason(listOf("sunscreen", "ADD")))
    }
}
