package com.shubhamkr.blowup

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlannerTest {
    private val allPins = setOf("110017", "999999")
    private val allKw = setOf("sunscreen", "face wash")

    @Test
    fun orderIsByPinThenSkusThenSearches() {
        val p = plan(setup(), listOf(FIXTURE), "Delhi NCR", allPins, allKw)
        assertEquals(listOf(
            "110017 competitor_sku $COMP1", "110017 hero_sku $HERO1", "110017 hero_sku $HERO2",
            "110017 search sunscreen", "110017 search face wash",
            "110017 search ${FIX.lowercase()}", "110017 search ${RIVAL.lowercase()}",
            "999999 competitor_sku $COMP1", "999999 hero_sku $HERO1", "999999 hero_sku $HERO2",
            "999999 search sunscreen", "999999 search face wash",
            "999999 search ${FIX.lowercase()}", "999999 search ${RIVAL.lowercase()}",
        ), p.checks.map { it.label })
        assertTrue(p.canStart)
        assertEquals(RIVAL, p.checks[0].competitorBrand)
        assertEquals(0, p.checks[0].skuIndex)
        assertEquals("High", p.checks.first { it.item == "face wash" }.tier)
        assertEquals("Own brand", p.checks[5].searchType)
        assertEquals("Competitor brand", p.checks[6].searchType)
        assertEquals(14, p.rows)
        assertEquals(10, p.minutes) // 14 × 40 s, rounded up
    }

    @Test
    fun untickedPinsAndKeywordsAreLeftOut() {
        val p = plan(setup(), listOf(FIXTURE), "Delhi NCR", setOf("999999"), setOf("sunscreen"))
        assertTrue(p.checks.all { it.pin.pin == "999999" })
        assertEquals(listOf("sunscreen"), p.checks.filter { it.searchType == "Generic" }.map { it.item })
    }

    @Test
    fun genericSearchIsSharedOnlyByProspectsItAppliesTo() {
        val other = FIXTURE.copy(brand = "Example: GlowLab (fictional)", competitors = emptyList(),
            heroSkus = five(), competitorSkus = five())
        val health = FIXTURE.copy(brand = "Whey Co", category = "Health & supplements", competitors = emptyList(),
            heroSkus = five(), competitorSkus = five())
        val s = setup(listOf(FIXTURE, other, health))
        val p = plan(s, listOf(FIXTURE, other, health), "Delhi NCR", setOf("110017"),
            setOf("sunscreen", "glowlab vitamin c", "whey protein"))
        val sun = p.checks.single { it.item == "sunscreen" }
        assertEquals(listOf(FIX, other.brand), sun.prospects)
        assertEquals(2, sun.rows)
        assertEquals(listOf("Whey Co"), p.checks.single { it.item == "whey protein" }.prospects)
        // A keyword scoped to one prospect is searched for that prospect only.
        assertEquals(listOf(other.brand), p.checks.single { it.item == "glowlab vitamin c" }.prospects)
        assertEquals(listOf("sunscreen", "face wash", "glowlab vitamin c", "whey protein"),
            keywordChoices(s, listOf(FIXTURE, other, health)))
        assertEquals(listOf("sunscreen", "face wash"), keywordChoices(s, listOf(FIXTURE)))
    }

    @Test
    fun capCountsRowsNotChecks() {
        val p = plan(setup(today = 87), listOf(FIXTURE), "Delhi NCR", allPins, allKw)
        assertEquals(13, p.remainingCap)
        assertFalse(p.canStart)
        assertTrue(p.problems.single().contains("14 rows"))
    }

    @Test
    fun competitorSkuMustNameExactlyOneCompetitor() {
        val bad = FIXTURE.copy(competitorSkus = five("Unbranded Sunscreen 50g"))
        val p = plan(setup(listOf(bad)), listOf(bad), "Delhi NCR", setOf("110017"), allKw)
        assertFalse(p.canStart)
        assertTrue(p.problems.single().contains("Unbranded Sunscreen 50g"))
    }

    @Test
    fun emptyPlanAndWrongRegionAreProblems() {
        assertTrue("Nothing to check" in plan(setup(), listOf(FIXTURE), "Delhi NCR", emptySet(), allKw).problems)
        val delhiOnly = FIXTURE.copy(regions = listOf("Delhi NCR"))
        assertTrue(plan(setup(listOf(delhiOnly)), listOf(delhiOnly), "Bengaluru", setOf("560034"), allKw)
            .problems.any { it.contains("not audited in Bengaluru") })
    }

    @Test
    fun parseSetupReadsTheBridgeReply() {
        val prospect = JSONObject().put("Brand", FIX).put("Category", "Beauty & personal care")
            .put("Regions to audit", "Delhi NCR; Bengaluru").put("Competitor 1", RIVAL).put("Competitor 2", "")
            .put("Hero SKU 1", HERO1).put("Hero SKU 2", HERO2).put("Competitor SKU 1", COMP1)
            .put("Hero SKU 1 Blinkit link", "https://blinkit.com/prn/x/prid/1")
        val region = JSONObject().put("Region", "Delhi NCR").put("City", "Delhi").put("PIN code", "110017")
            .put("Area", "Saket").put("Availability checks? (Y/N)", "Y").put("Search checks? (Y/N)", "N")
        val kw = { active: String -> JSONObject().put("Category", "Beauty & personal care").put("Keyword", "sunscreen")
            .put("Search type", "Generic").put("Prospect (blank = all in category)", "").put("Active? (Y/N)", active)
            .put("Search volume tier (High/Medium/Low)", "Medium") }
        val j = JSONObject().put("ok", true)
            .put("settings", JSONObject().put("window", 30).put("dailyCap", 100).put("topN", 10))
            .put("prospects", JSONArray().put(prospect)).put("regions", JSONArray().put(region))
            .put("keywords", JSONArray().put(kw("Y")).put(kw("N"))).put("today", JSONObject().put("Blinkit", 7))
        val s = parseSetup(j)
        assertEquals(listOf("Delhi NCR", "Bengaluru"), s.prospects[0].regions)
        assertEquals(listOf(RIVAL), s.prospects[0].competitors)
        assertEquals(five(HERO1, HERO2), s.prospects[0].heroSkus)
        assertEquals("https://blinkit.com/prn/x/prid/1", s.prospects[0].heroLinks[0])
        assertEquals(Pin("Delhi NCR", "Delhi", "110017", "Saket", availability = true, search = false), s.pins.single())
        assertEquals(1, s.keywords.size)
        assertEquals(10, s.topN)
        assertEquals(7, s.today["Blinkit"])
    }
}
