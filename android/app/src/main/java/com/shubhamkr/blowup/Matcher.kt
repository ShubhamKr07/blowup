package com.shubhamkr.blowup

/** One on-screen node, reduced to what the parsers need. Bounds are screen pixels. */
data class N(val text: String, val desc: String, val id: String,
             val l: Int, val t: Int, val r: Int, val b: Int, val editable: Boolean = false) {
    val label get() = listOf(text, desc).filter(String::isNotEmpty).joinToString(" ")
    fun inside(o: N) = l >= o.l && t >= o.t && r <= o.r && b <= o.b
}

data class Card(val name: String, val size: String, val price: Double?, val mrp: Double?,
                val inStock: Boolean, val ad: Boolean, val ratingCount: Int?)

enum class Match { EXACT, NEAR, NONE }

/** Lower case, punctuation (except . and %) to spaces, single spaces. */
fun norm(s: String) = s.lowercase().replace(Regex("[^a-z0-9.% ]"), " ").replace(Regex("\\s+"), " ").trim()

/** True when [brand] appears in [text] as whole words, case and punctuation ignored. The sheet's test-data marker "(fictional)" is ignored. */
fun belongs(text: String, brand: String): Boolean {
    val b = norm(brand.replace("(fictional)", " ", ignoreCase = true))
    return b.isNotEmpty() && " ${norm(text)} ".contains(" $b ")
}

/** EXACT: the SKU equals the card's name, or name + pack size. NEAR: the SKU starts with the card's name (pack size differs). */
fun matchSku(sku: String, name: String, size: String): Match {
    val s = norm(sku)
    val n = norm(name)
    return when {
        n.isEmpty() -> Match.NONE
        s == n || s == norm("$name $size") -> Match.EXACT
        s.startsWith("$n ") -> Match.NEAR
        else -> Match.NONE
    }
}

fun money(s: String?): Double? =
    s?.let { Regex("\\d[\\d,]*(?:\\.\\d+)?").find(it)?.value?.replace(",", "")?.toDoubleOrNull() }

/** "(1,234)" → 1234, "2.5k" → 2500. */
fun count(s: String?): Int? {
    val m = s?.let { Regex("(\\d[\\d,]*(?:\\.\\d+)?)\\s*([kK])?").find(it) } ?: return null
    val v = m.groupValues[1].replace(",", "").toDoubleOrNull() ?: return null
    return (if (m.groupValues[2].isEmpty()) v else v * 1000).toInt()
}

private val CARD = Regex("^(.+?) is (?:available for ₹\\s?([\\d,.]+)|out of stock), (.+)$")

/** Blinkit result cards in reading order (top, then left). Stacked copies of a card (same bounds) count once. */
fun parseCards(nodes: List<N>): List<Card> = parseCardNodes(nodes).map { it.second }

/** As [parseCards], keeping each card's root node (its on-screen bounds) for the category sweep's row reading. */
fun parseCardNodes(nodes: List<N>): List<Pair<N, Card>> = nodes
    .mapNotNull { root -> CARD.find(root.desc)?.let { root to it } }
    .distinctBy { (n, _) -> listOf(n.l, n.t, n.r, n.b) }
    .sortedWith(compareBy({ it.first.t }, { it.first.l }))
    .map { (root, m) ->
        val inner = nodes.filter { it !== root && it.inside(root) }
        fun id(s: String) = inner.firstOrNull { it.id.endsWith("/$s") }?.label?.takeIf(String::isNotEmpty)
        val price = money(id("price")) ?: money(m.groupValues[2])
        Card(name = id("tv_name") ?: m.groupValues[1], size = id("tv_uom_title") ?: m.groupValues[3],
            price = price, mrp = money(id("mrp")) ?: price, inStock = m.groupValues[2].isNotEmpty(),
            ad = inner.any { it.text == "Ad" || it.desc == "Ad" }, ratingCount = count(id("rating_start_view")))
            .let { root to it }
    }

/** A Blinkit product page (opened from a saved link); null when the screen is not one. */
fun parseProductPage(nodes: List<N>): Card? {
    fun id(s: String) = nodes.firstOrNull { it.id.endsWith("/$s") }?.label?.takeIf(String::isNotEmpty)
    val price = money(id("product_price")) ?: return null
    val oos = nodes.any { it.label.contains("Out of stock", true) || it.label.contains("Notify me", true) }
    return Card("", "", price, money(id("product_mrp")) ?: price, !oos, false, count(id("second_tag_view")))
}

/** The product page shows [sku]: one text on it is the SKU, alone or with another text as its pack size. */
fun pageShows(sku: String, nodes: List<N>): Boolean {
    val texts = nodes.map { it.text }.filter(String::isNotEmpty)
    // ponytail: pairs every two texts (O(n²), ~200 nodes on a page); fine at this size.
    return texts.any { name -> (texts + "").any { size -> matchSku(sku, name, size) == Match.EXACT } }
}

data class Stats(val bestRank: Int?, val organic: Int, val sponsored: Int, val totalSponsored: Int,
                 val brandAt1: String, val firstAd: Boolean)

/** Search Log fields for one prospect from the cards read (spec 5, Search). [cards] must not be empty. */
fun searchStats(cards: List<Card>, topN: Int, prospect: String, competitors: List<String>): Stats {
    val top = cards.take(topN)
    val mine = top.withIndex().filter { belongs(it.value.name, prospect) }
    val first = top.first()
    return Stats(
        bestRank = mine.firstOrNull()?.index?.plus(1),
        organic = mine.count { !it.value.ad },
        sponsored = mine.count { it.value.ad },
        totalSponsored = top.count { it.ad },
        brandAt1 = (listOf(prospect) + competitors).firstOrNull { belongs(first.name, it) } ?: first.name,
        firstAd = first.ad,
    )
}
