package com.shubhamkr.blowup

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Category sweep logic. Screens r0-r3, n5, n6 are real Blinkit dumps from the tablet (sunscreen, 2026-12-07). */
class SweepTest {
    private fun screen(name: String): List<N> {
        val a = JSONObject(javaClass.getResource("/sweep/$name.json")!!.readText()).getJSONArray("nodes")
        return (0 until a.length()).map(a::getJSONObject).map {
            val b = it.getString("bounds").split(",").map(String::toInt)
            N(it.optString("text"), it.optString("desc"), it.optString("id"), b[0], b[1], b[2], b[3], it.optBoolean("editable"))
        }
    }

    private fun names(rows: List<List<Seen>>) = rows.map { r -> r.map { it.card.name.split(" ").take(2).joinToString(" ") } }

    @Test
    fun screenRowsGroupsCardsByTopEdgeAndMarksCutTops() {
        val r0 = screenRows(screen("r0"))
        assertEquals(listOf(listOf("Lacto Calamine", "Dot &", "Hyphen Filter"), listOf("Minimalist Sunscreen", "Hyphen All", "The Derma")), names(r0))
        assertEquals(listOf(true, false, true), r0[0].map { it.card.ad })
        assertTrue(r0.flatten().none { it.topCut })
        val n6 = screenRows(screen("n6"))
        assertEquals(listOf(true, true), n6[0].map { it.topCut }) // under the search bar: Ad badge lost
        assertEquals(listOf(false, false), n6[0].map { it.card.ad })
        assertEquals(3, n6.size)
    }

    @Test
    fun realScreensJoinIntoTenSlotsInShopperOrder() {
        val s = Slots()
        assertEquals(Join.ADDED, s.join(screenRows(screen("r0"))))
        assertEquals(Join.NO_PROGRESS, s.join(screenRows(screen("r1")))) // the cut row became whole; nothing new
        assertEquals(Join.ADDED, s.join(screenRows(screen("r2"))))
        assertEquals(Join.ADDED, s.join(screenRows(screen("r3"))))
        val slots = s.take(10)
        assertEquals(listOf("Lacto Calamine Vizible Tinted Sunscreen", "Dot & Key Vitamin C + E Super Bright Sunscreen",
            "Hyphen Filter Shield Max Defence Sunscreen", "Minimalist Sunscreen with Niacinamide", "Hyphen All I Need Sunscreen",
            "The Derma Co 1% Hyaluronic Sunscreen Gel Aqua", "Minimalist Light Fluid Face Sunscreen",
            "Dot & Key Watermelon Cooling Sunscreen", "Biluma UVA & UVB Sunscreen", "Beauty of Joseon Rice + Probiotics Sunscreen"),
            slots.map { it.name })
        assertEquals(listOf(true, false, true, false, true, false, true, false, true, false), slots.map { it.ad })
        assertEquals(1035.0, slots[8].price!!, 0.0)
    }

    @Test
    fun adBadgeComesFromTheSightingWithTheTopInView() {
        val s = Slots()
        s.join(screenRows(screen("n5")))
        assertEquals(Join.ADDED, s.join(screenRows(screen("n6"))))
        val slots = s.take(10)
        assertEquals("Minimalist Light Fluid Face Sunscreen", slots[0].name)
        assertTrue(slots[0].ad) // n6 shows it cut, without the badge
        assertEquals(8, slots.size)
    }

    private fun row(vararg names: String, cut: Boolean = false, ad: Boolean = false) = names.map { Seen(card(it, ad = ad), cut) }

    @Test
    fun adAndOrganicCopiesOfOneProductStayTwoSlots() {
        val s = Slots()
        s.join(listOf(row("A", "B", "C"), row("X", "Y", "Z", ad = true)))
        assertEquals(Join.ADDED, s.join(listOf(row("X", "Y", "Z", cut = true), row("X", "Q", "R"))))
        assertEquals(listOf("A", "B", "C", "X", "Y", "Z", "X", "Q", "R"), s.take(10).map { it.name })
        assertEquals(listOf(true, true, true, false), s.take(10).subList(3, 7).map { it.ad }) // badge kept from the uncut sighting
    }

    @Test
    fun rowsThatDifferOnlyByTheAdBadgeDoNotJoin() {
        val s = Slots()
        s.join(listOf(row("A", "B", "C"), row("X", "Y", "Z", ad = true)))
        // The ad row scrolled away; the organic copy of the same products must not be taken for it.
        assertEquals(Join.LOST, s.join(listOf(row("X", "Y", "Z"), row("D", "E", "F"))))
        val t = Slots()
        t.join(listOf(row("A", "B", "C"), row("X", "Y", "Z", ad = true)))
        // The same ad row seen cut at the top (badge hidden) still joins.
        assertEquals(Join.ADDED, t.join(listOf(row("X", "Y", "Z", cut = true), row("D", "E", "F"))))
    }

    @Test
    fun aFirstScreenThatStartsCutIsLost() {
        assertEquals(Join.LOST, Slots().join(listOf(row("A", "B", "C", cut = true), row("D", "E", "F"))))
        assertEquals(Join.LOST, Slots().join(screenRows(screen("n6"))))
    }

    @Test
    fun repeatedRowsAreAmbiguousAndAGapIsLost() {
        val s = Slots()
        s.join(listOf(row("A", "B", "C"), row("A", "B", "C")))
        assertEquals(Join.AMBIGUOUS, s.join(listOf(row("A", "B", "C"), row("A", "B", "C"), row("D", "E", "F"))))
        val t = Slots()
        t.join(listOf(row("A", "B", "C")))
        assertEquals(Join.LOST, t.join(listOf(row("D", "E", "F"))))
        assertEquals(Join.NO_PROGRESS, t.join(listOf(row("A", "B", "C"))))
        assertEquals(Join.NO_PROGRESS, t.join(emptyList()))
    }

    private val aliases = listOf(
        BrandAlias("Dot & Key", "Dot & Key", "Beauty & personal care"),
        BrandAlias("dr sheth", "Dr. Sheth's", "Beauty & personal care"),
        BrandAlias("Lakmé", "Lakme", "Beauty & personal care"),
        BrandAlias("lotus", "Lotus Herbals", "Beauty & personal care"),
        BrandAlias("lotus herbals", "Lotus Herbals", "Beauty & personal care"),
        BrandAlias("Minimalist", "Minimalist", "Beauty & personal care"),
    )

    @Test
    fun brandResolution() {
        assertEquals("Dot & Key" to "Dot & Key", resolveBrand("Dot and Key Watermelon Cooling Sunscreen", aliases))
        assertEquals("Dr. Sheth's" to "dr sheth", resolveBrand("Dr. Sheth's Ceramide & Vitamin C Sunscreen", aliases))
        assertEquals("Lakme" to "Lakmé", resolveBrand("Lakme Sun Expert SPF 50", aliases))
        assertEquals("Lotus Herbals" to "lotus herbals", resolveBrand("Lotus Herbals Safe Sun", aliases)) // longest alias
        assertEquals(CHECK to "Minimalist", resolveBrand("Combo of 2 - Minimalist Sunscreen", aliases))
        assertEquals(AMBIGUOUS to "Dot & Key; Minimalist", resolveBrand("Dot & Key + Minimalist Sun Kit", aliases))
        assertEquals(UNMAPPED to "", resolveBrand("Biluma UVA & UVB Sunscreen", aliases))
        assertEquals(UNMAPPED to "", resolveBrand("Minimalistic Serum", aliases)) // whole words only
    }

    @Test
    fun sweepPlanUsesSearchPinsAndReservesTopNRowsEach() {
        val kw = sweepKeywords(setup()).first { it.keyword == "sunscreen" }
        assertEquals(listOf("sunscreen", "face wash", "whey protein"), sweepKeywords(setup()).map { it.keyword })
        val p = sweepPlan(setup(), "Delhi NCR", kw)
        assertEquals(listOf("110017", "999999"), p.pins.map { it.pin })
        assertTrue(p.canStart)
        assertEquals(listOf("The sweep can write 20 rows; Blinkit has 15 left today"), sweepPlan(setup(today = 85), "Delhi NCR", kw).problems)
        assertEquals(listOf("No PINs in Mumbai have Search checks = Y"), sweepPlan(setup(), "Mumbai", kw).problems)
    }

    private val runId = "2026-12-05 09:00"
    private val ts = "2026-12-05 09:01:02"
    private val kw = Keyword("Beauty & personal care", "sunscreen", "Generic", "", "Medium")

    @Test
    fun sweepRowsCarrySlotsBrandsAndTheReadOutcome() {
        val read = SweepRead(listOf(card("Dot & Key Watermelon Cooling Sunscreen", ad = true),
            Card("Minimalist Sunscreen", "50 g", null, null, false, false, null),
            Card("Biluma UVA & UVB Sunscreen", "50 ml", 1035.0, 999.0, true, false, null)), false, "Read stopped: row alignment lost")
        val rows = sweepRows(ts, runId, kw, DELHI, read, aliases, "110017.png")
        assertEquals(listOf<Any>(ts, "App", "sunscreen", "Delhi NCR", "Delhi", "110017", "Blinkit", "Beauty & personal care",
            "Malviya Nagar / Saket", 1L, "Dot & Key Watermelon Cooling Sunscreen", "50 g", 299L, 299L, "Y", "Y", "Dot & Key",
            "Dot & Key", "Partial", "Read stopped: row alignment lost", "110017.png", runId, "$runId|Blinkit|110017|1"), rows[0])
        assertEquals(listOf<Any>("", "", "N", "N", "Minimalist"), rows[1].slice(listOf(12, 13, 14, 15, 16))) // out of stock, no price
        // An MRP read below the price is a misread: MRP falls back to the price and Notes says what was read.
        assertEquals(listOf<Any>(1035L, 1035L, UNMAPPED, ""), rows[2].slice(listOf(12, 13, 16, 17)))
        assertEquals("Read stopped: row alignment lost; MRP read as Rs 999, below price", rows[2][19])
        assertEquals("Read stopped: row alignment lost", rows[1][19])
        val clean = sweepRows(ts, runId, kw, DELHI, SweepRead(read.slots.drop(2), true, ""), aliases, "")
        assertEquals("MRP read as Rs 999, below price", clean[0][19])
        assertTrue(rows.all { it.size == 23 })
    }

    /** Written for scripts/bridge/check_rows.js, which runs them through the bridge's own validateRow. */
    @Test
    fun writeSweepRowsForTheBridgeCheck() {
        val read = SweepRead(listOf(card("Dot & Key Watermelon Cooling Sunscreen", ad = true),
            Card("Minimalist Sunscreen", "50 g", null, null, false, false, null)), true, "")
        val out = JSONArray(sweepRows(ts, runId, kw, DELHI, read, aliases, "").map { JSONObject().put("tab", SWEEP).put("row", JSONArray(it)) })
        out.put(JSONObject().put("tab", RUNS).put("row", JSONArray(runRow(runId, listOf("Sweep: sunscreen"), "Delhi NCR", 2, 1, 1))))
        File("build/sweep-rows-sample.json").apply { parentFile.mkdirs() }.writeText(out.toString(1))
    }

    @Test
    fun parseSetupReadsBrandsWhenPresent() {
        fun reply(brands: JSONArray?) = JSONObject().put("ok", true)
            .put("settings", JSONObject().put("window", 30).put("dailyCap", 100).put("topN", 10))
            .put("prospects", JSONArray()).put("regions", JSONArray()).put("keywords", JSONArray())
            .apply { if (brands != null) put("brands", brands) }
        val b = JSONArray().put(JSONObject().put("Alias", "dot & key").put("Brand", "Dot & Key").put("Category", "Beauty & personal care"))
            .put(JSONObject().put("Alias", "").put("Brand", "Blank").put("Category", ""))
        assertEquals(listOf(BrandAlias("dot & key", "Dot & Key", "Beauty & personal care")), parseSetup(reply(b)).brands)
        assertEquals(emptyList<BrandAlias>(), parseSetup(reply(null)).brands)
    }

    // All-or-nothing sweeps (owner, 2026-12-11): a PIN that is not read in full halts the attempt.
    @Test
    fun onlyAFullReadIsKept() {
        val full = SweepRead(List(10) { card("Dot & Key Sunscreen $it") }, true, "")
        assertEquals(full, keepOnlyFull("110017", full))
        val short = assertThrows(Halt::class.java) {
            keepOnlyFull("110017", SweepRead(List(4) { card("x $it") }, false, "Read stopped: row alignment lost"))
        }
        assertEquals("110017: Read stopped: row alignment lost", short.message)
        assertTrue(short.retry)
        assertEquals("110017: No results read", assertThrows(Halt::class.java) { keepOnlyFull("110017", SweepRead(emptyList(), false, "")) }.message)
    }

    @Test
    fun aSweepRestartsOnceAfterARetryableHalt() {
        val tried = mutableListOf<Int>()
        val restarts = mutableListOf<String>()
        // First attempt halts, second completes: the second's result is kept.
        assertEquals("rows of 2", withOneRestart({ restarts += it.message!! }) { n ->
            tried += n; if (n == 1) throw Halt("110017: Location not confirmed", true) else "rows of $n" })
        assertEquals(listOf(1, 2), tried)
        assertEquals(listOf("110017: Location not confirmed"), restarts)
        // Both halt: the second halt is reported, there is no third attempt.
        tried.clear()
        val twice = assertThrows(Halt::class.java) {
            withOneRestart({}) { n -> tried += n; throw Halt("attempt $n failed", true) }
        }
        assertEquals("attempt 2 failed", twice.message)
        assertEquals(listOf(1, 2), tried)
        // A final halt (block screen, Stop) is never retried.
        tried.clear()
        val final = assertThrows(Halt::class.java) {
            withOneRestart({}) { n -> tried += n; throw Halt("Stopped by you", false) }
        }
        assertFalse(final.retry)
        assertEquals(listOf(1), tried)
    }

    @Test
    fun aRestartInTheSameMinuteWaitsForANewRunId() {
        val t0 = 1_765_430_000_000L // some instant; the test only compares against runIdAt of it
        var t = t0
        val slept = mutableListOf<Long>()
        val first = runIdAt(t0)
        val second = freshRunId(first, { t }, { slept += it; t += it })
        assertTrue("$second > $first", second > first)
        assertTrue(slept.isNotEmpty())
        assertEquals(first, freshRunId(null, { t0 }, { error("no wait without a previous ID") }))
        assertEquals("Stopped by you", assertThrows(Halt::class.java) { freshRunId(first, { t0 }, {}, { true }) }.message)
    }
}
