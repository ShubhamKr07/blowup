package com.shubhamkr.blowup

// Fictional data mirroring bridge/test/lib.test.js, so rows built here also pass the bridge's validation.
const val FIX = "Test: Fixture Co (fictional)"
const val RIVAL = "Test Rival (fictional)"
const val HERO1 = "Fixture Co Sunscreen SPF 50 50g"
const val HERO2 = "Fixture Co Face Wash 100ml"
const val COMP1 = "Test Rival Sunscreen 50g (fictional)"

val DELHI = Pin("Delhi NCR", "Delhi", "110017", "Malviya Nagar / Saket", availability = true, search = true)
val DELHI2 = Pin("Delhi NCR", "Delhi", "999999", "Test Area (fictional)", availability = true, search = true)
val BLR = Pin("Bengaluru", "Bengaluru", "560034", "Koramangala", availability = true, search = true)

fun five(vararg v: String) = List(5) { v.getOrElse(it) { "" } }

val FIXTURE = Prospect(FIX, "Beauty & personal care", listOf("Delhi NCR", "Bengaluru"), listOf(RIVAL),
    five(HERO1, HERO2), five(COMP1), five(), five())

fun setup(prospects: List<Prospect> = listOf(FIXTURE), today: Int = 0) = Setup(
    prospects = prospects,
    pins = listOf(DELHI, DELHI2, BLR),
    keywords = listOf(
        Keyword("Beauty & personal care", "sunscreen", "Generic", "", "Medium"),
        Keyword("Beauty & personal care", "face wash", "Generic", "", "High"),
        Keyword("Beauty & personal care", "glowlab vitamin c", "Own brand", "Example: GlowLab (fictional)", "High"),
        Keyword("Health & supplements", "whey protein", "Generic", "", "Medium"),
    ),
    dailyCap = 100, topN = 10, today = mapOf("Blinkit" to today),
)

fun card(name: String, size: String = "50 g", price: Double? = 299.0, ad: Boolean = false, inStock: Boolean = true) =
    Card(name, size, price, price, inStock, ad, 120)
