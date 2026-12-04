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
