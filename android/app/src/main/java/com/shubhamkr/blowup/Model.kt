package com.shubhamkr.blowup

import org.json.JSONObject

const val BLINKIT = "com.grofers.customerapp"
const val PLATFORM = "Blinkit"

data class Prospect(
    val brand: String, val category: String, val regions: List<String>, val competitors: List<String>,
    // Five slots each, "" when blank, so Hero SKU i pairs with Competitor SKU i.
    val heroSkus: List<String>, val competitorSkus: List<String>,
    val heroLinks: List<String>, val competitorLinks: List<String>,
)

data class Pin(val region: String, val city: String, val pin: String, val area: String,
               val availability: Boolean, val search: Boolean)

data class Keyword(val category: String, val keyword: String, val type: String, val prospect: String, val tier: String)

/** A Brands tab row: a product name containing [alias] (whole words) is [brand]; [category] puts it on that roster. */
data class BrandAlias(val alias: String, val brand: String, val category: String)

data class Setup(val prospects: List<Prospect>, val pins: List<Pin>, val keywords: List<Keyword>,
                 val dailyCap: Int, val topN: Int, val today: Map<String, Int>,
                 val brands: List<BrandAlias> = emptyList())

/** The bridge's `setup` reply (objects keyed by the sheet's header names) as typed values. Inactive keywords are dropped. */
fun parseSetup(j: JSONObject): Setup {
    fun JSONObject.s(k: String) = optString(k, "").trim()
    fun JSONObject.five(prefix: String, suffix: String = "") = (1..5).map { s("$prefix $it$suffix") }
    fun list(k: String) = j.getJSONArray(k).let { a -> (0 until a.length()).map(a::getJSONObject) }
    val settings = j.getJSONObject("settings")
    val today = j.optJSONObject("today") ?: JSONObject()
    return Setup(
        prospects = list("prospects").map { p ->
            Prospect(p.s("Brand"), p.s("Category"),
                p.s("Regions to audit").split(";").map(String::trim).filter(String::isNotEmpty),
                (1..3).map { p.s("Competitor $it") }.filter(String::isNotEmpty),
                p.five("Hero SKU"), p.five("Competitor SKU"),
                p.five("Hero SKU", " Blinkit link"), p.five("Competitor SKU", " Blinkit link"))
        },
        pins = list("regions").map { r ->
            Pin(r.s("Region"), r.s("City"), r.s("PIN code"), r.s("Area"),
                r.s("Availability checks? (Y/N)") == "Y", r.s("Search checks? (Y/N)") == "Y")
        }.filter { it.pin.isNotEmpty() },
        keywords = list("keywords").filter { it.s("Active? (Y/N)") == "Y" }.map { k ->
            Keyword(k.s("Category"), k.s("Keyword"), k.s("Search type"),
                k.s("Prospect (blank = all in category)"), k.s("Search volume tier (High/Medium/Low)"))
        },
        dailyCap = settings.getInt("dailyCap"),
        topN = settings.getInt("topN"),
        today = today.keys().asSequence().associateWith { today.getInt(it) },
        // Optional so the app still loads a setup from a bridge without the Brands tab.
        brands = if (j.has("brands")) list("brands").map { b -> BrandAlias(b.s("Alias"), b.s("Brand"), b.s("Category")) }
            .filter { it.alias.isNotEmpty() && it.brand.isNotEmpty() } else emptyList(),
    )
}
