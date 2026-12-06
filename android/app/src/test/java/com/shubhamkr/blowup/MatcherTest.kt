package com.shubhamkr.blowup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MatcherTest {
    @Test
    fun skuMatching() {
        assertEquals(Match.EXACT, matchSku(HERO1, "Fixture Co Sunscreen SPF 50", "50g"))
        assertEquals(Match.EXACT, matchSku(HERO1, "Fixture Co Sunscreen SPF 50 50g", ""))
        assertEquals(Match.EXACT, matchSku("Fixture Co 10% Serum - 30 ml", "Fixture Co 10% Serum", "30 ml"))
        assertEquals(Match.NEAR, matchSku(HERO1, "Fixture Co Sunscreen SPF 50", "100 g"))
        assertEquals(Match.NONE, matchSku(HERO1, "Other Brand Sunscreen", "50g"))
        assertEquals(Match.NONE, matchSku(HERO1, "", "50g"))
    }

    @Test
    fun brandAttributionUsesWholeWords() {
        assertTrue(belongs("Minimalist 10% Niacinamide Face Serum", "Minimalist"))
        assertTrue(belongs("Test Rival Sunscreen 50g (fictional)", RIVAL))
        assertFalse(belongs("Minimalistic Serum", "Minimalist"))
        assertFalse(belongs("Anything", ""))
        assertFalse(belongs("Brand Serum", "Brand (India)")) // only the "(fictional)" marker is ignored
        assertFalse(belongs("Fixture Co Sunscreen", FIX)) // "test fixture co" is not in the card name
    }

    @Test
    fun moneyAndCount() {
        assertEquals(1299.0, money("₹1,299")!!, 0.0)
        assertEquals(349.5, money("MRP ₹349.5")!!, 0.0)
        assertNull(money("free"))
        assertEquals(1234, count("(1,234)"))
        assertEquals(2500, count("2.5k"))
        assertNull(count(null))
    }

    private fun n(text: String = "", desc: String = "", id: String = "", l: Int, t: Int, r: Int, b: Int) =
        N(text, desc, if (id.isEmpty()) "" else "$BLINKIT:id/$id", l, t, r, b)

    @Test
    fun parseCardsReadsFieldsInReadingOrder() {
        val nodes = listOf(
            // Second row, read last.
            n(desc = "Test Rival Sunscreen is out of stock, 50 g", l = 0, t = 1000, r = 500, b = 1800),
            n(text = "Test Rival Sunscreen", id = "tv_name", l = 10, t = 1500, r = 490, b = 1550),
            // First row, right column, sponsored.
            n(desc = "Fixture Co Face Wash is available for ₹199, 100 ml", l = 540, t = 100, r = 1040, b = 900),
            n(text = "Ad", l = 560, t = 120, r = 600, b = 140),
            n(text = "₹199", id = "price", l = 560, t = 700, r = 700, b = 740),
            // First row, left column, with MRP and rating count; plus a stacked copy with the same bounds.
            n(desc = "Fixture Co Sunscreen SPF 50 is available for ₹299, 50 g", l = 0, t = 100, r = 500, b = 900),
            n(desc = "Fixture Co Sunscreen SPF 50 is available for ₹299, 50 g", l = 0, t = 100, r = 500, b = 900),
            n(text = "Fixture Co Sunscreen SPF 50", id = "tv_name", l = 10, t = 500, r = 490, b = 550),
            n(text = "50 g", id = "tv_uom_title", l = 10, t = 560, r = 200, b = 600),
            n(text = "₹299", id = "price", l = 10, t = 700, r = 150, b = 740),
            n(text = "₹349", id = "mrp", l = 160, t = 700, r = 300, b = 740),
            n(text = "(1,234)", id = "rating_start_view", l = 10, t = 620, r = 200, b = 660),
        )
        assertEquals(listOf(
            Card("Fixture Co Sunscreen SPF 50", "50 g", 299.0, 349.0, true, false, 1234),
            Card("Fixture Co Face Wash", "100 ml", 199.0, 199.0, true, true, null),
            Card("Test Rival Sunscreen", "50 g", null, null, false, false, null),
        ), parseCards(nodes))
    }

    @Test
    fun valuesMayBeInTheContentDescription() { // as on the tablet (Blinkit 18.43): text empty, value in desc
        val nodes = listOf(
            n(desc = "Foxtale Glow Sunscreen is available for ₹312, 50 ml", l = 0, t = 100, r = 500, b = 900),
            n(desc = "₹312", id = "price", l = 10, t = 700, r = 150, b = 740),
            n(desc = "₹375", id = "mrp", l = 160, t = 700, r = 300, b = 740),
        )
        assertEquals(375.0, parseCards(nodes).single().mrp!!, 0.0)
    }

    @Test
    fun productPage() {
        val page = listOf(
            n(text = "₹299", id = "product_price", l = 0, t = 0, r = 1, b = 1),
            n(text = "MRP ₹349", id = "product_mrp", l = 0, t = 0, r = 1, b = 1),
            n(text = "Out of stock", id = "first_tag_view", l = 0, t = 0, r = 1, b = 1),
        )
        assertEquals(Card("", "", 299.0, 349.0, false, false, null), parseProductPage(page))
        assertNull(parseProductPage(listOf(n(text = "Home", l = 0, t = 0, r = 1, b = 1))))
        val named = page + listOf(n(text = "Fixture Co Sunscreen SPF 50", l = 0, t = 0, r = 1, b = 1),
            n(text = "50g", l = 0, t = 0, r = 1, b = 1), n(text = "Fixture Co", l = 0, t = 0, r = 1, b = 1))
        assertTrue(pageShows(HERO1, named))
        assertFalse(pageShows(HERO1, page + listOf(n(text = "Fixture Co", l = 0, t = 0, r = 1, b = 1)))) // brand label only
        assertFalse(pageShows(HERO1, page + listOf(n(text = "Fixture Co Sunscreen SPF 50", l = 0, t = 0, r = 1, b = 1),
            n(text = "100g", l = 0, t = 0, r = 1, b = 1)))) // other pack
    }

    @Test
    fun searchStatsCountsTopNOnly() {
        val cards = listOf(
            card("Test Rival Sunscreen", ad = true),
            card("Fixture Co Sunscreen", ad = true),
            card("Other Sunscreen"),
            card("Fixture Co Sunscreen Gel"),
            card("Fixture Co Lotion"), // 5th: outside top 4
        )
        assertEquals(Stats(2, 1, 1, 2, RIVAL, true), searchStats(cards, 4, "Fixture Co", listOf(RIVAL)))
        assertEquals(Stats(null, 0, 0, 0, "Other Sunscreen", false),
            searchStats(listOf(card("Other Sunscreen")), 10, "Fixture Co", listOf(RIVAL)))
    }
}
