package com.shubhamkr.blowup

enum class Kind { COMPETITOR_SKU, HERO_SKU, SEARCH }

data class Check(
    val kind: Kind, val pin: Pin, val item: String, val prospects: List<String>,
    val searchType: String = "", val tier: String = "",
    val skuIndex: Int = -1, val competitorBrand: String = "", val link: String = "",
) {
    /** Log rows this check writes: one per prospect for a search, one for a SKU check. */
    val rows get() = if (kind == Kind.SEARCH) prospects.size else 1
    val label get() = "${pin.pin} ${kind.name.lowercase()} $item"
}

data class Plan(val checks: List<Check>, val problems: List<String>, val remainingCap: Int, val minutes: Int) {
    val rows get() = checks.sumOf { it.rows }
    val canStart get() = problems.isEmpty()
}

/** The bridge's own rule: a Keywords row applies to a prospect of its category when its Prospect is blank or that prospect. */
fun applies(k: Keyword, p: Prospect) = k.category == p.category && (k.prospect.isEmpty() || k.prospect == p.brand)

/** Keyword texts the plan screen offers for these prospects. */
fun keywordChoices(setup: Setup, picked: List<Prospect>): List<String> =
    setup.keywords.filter { k -> picked.any { applies(k, it) } }.map { it.keyword }.distinct()

/** The competitor among Competitors 1-3 that a competitor SKU names; null when none or several do. */
fun competitorBrandOf(sku: String, p: Prospect): String? = p.competitors.filter { belongs(sku, it) }.singleOrNull()

/**
 * Checks in run order (spec 4.3): by PIN; at each PIN the SKU checks (competitor SKU before its hero SKU), then generic
 * searches shared by the prospects they apply to, then each prospect's own-brand and competitor-brand searches.
 */
fun plan(setup: Setup, picked: List<Prospect>, region: String, pins: Set<String>, keywords: Set<String>,
         secondsPerCheck: Int = 40): Plan {
    val problems = mutableListOf<String>()
    val checks = mutableListOf<Check>()
    for (p in picked) if (region !in p.regions) problems += "${p.brand} is not audited in $region"
    val rows = setup.keywords.filter { it.keyword in keywords }
    for (pin in setup.pins.filter { it.region == region && it.pin in pins }) {
        fun searches(type: String, forProspects: List<Prospect>) =
            rows.filter { it.type == type }.map { it.keyword }.distinct().mapNotNull { kw ->
                val matching = rows.filter { it.keyword == kw && it.type == type }
                val hits = forProspects.filter { p -> matching.any { applies(it, p) } }
                if (hits.isEmpty()) null
                else Check(Kind.SEARCH, pin, kw, hits.map { it.brand }, type,
                    matching.first { k -> hits.any { applies(k, it) } }.tier)
            }
        if (pin.availability) for (p in picked) for (i in 0 until 5) {
            val hero = p.heroSkus[i]
            if (hero.isEmpty()) continue
            val comp = p.competitorSkus[i]
            if (comp.isNotEmpty()) {
                val brand = competitorBrandOf(comp, p)
                if (brand == null) problems += "${p.brand}: competitor SKU \"$comp\" must name exactly one of its Competitors 1-3"
                else checks += Check(Kind.COMPETITOR_SKU, pin, comp, listOf(p.brand), skuIndex = i,
                    competitorBrand = brand, link = p.competitorLinks[i])
            }
            checks += Check(Kind.HERO_SKU, pin, hero, listOf(p.brand), skuIndex = i, link = p.heroLinks[i])
        }
        if (!pin.search) continue
        checks += searches("Generic", picked)
        for (p in picked) {
            val own = p.brand.lowercase()
            checks += Check(Kind.SEARCH, pin, own, listOf(p.brand), "Own brand")
            checks += searches("Own brand", listOf(p)).filter { it.item != own }
            val names = p.competitors.map(String::lowercase).distinct()
            names.forEach { checks += Check(Kind.SEARCH, pin, it, listOf(p.brand), "Competitor brand") }
            checks += searches("Competitor brand", listOf(p)).filter { it.item !in names }
        }
    }
    val remaining = setup.dailyCap - (setup.today[PLATFORM] ?: 0)
    val rowCount = checks.sumOf { it.rows }
    if (checks.isEmpty()) problems += "Nothing to check"
    if (rowCount > remaining) problems += "The plan writes $rowCount rows; Blinkit has $remaining left today"
    return Plan(checks, problems, remaining, (checks.size * secondsPerCheck + 59) / 60)
}
