package com.shubhamkr.blowup

/**
 * True when a text present in both snapshots taken before the action is gone after it.
 * Texts that change on their own (rotating banners, timers) are never in both snapshots, so they never count.
 * ponytail: an action that only adds content (nothing disappears) reports inconclusive, never a false ok;
 * add an "appeared" rule if the spike shows such actions.
 */
fun changedBeyondChurn(before1: Set<String>, before2: Set<String>, after: Set<String>): Boolean =
    ((before1 intersect before2) - after).isNotEmpty()

/** Status and reason for a type, click or scroll command. Only an accepted action with an observed effect is ok. */
fun outcome(acted: Boolean, alreadyHeld: Boolean, held: Boolean, pkg: String?, nowPkg: String?): Pair<String, String> = when {
    !acted -> "error" to "action rejected"
    alreadyHeld -> "inconclusive" to "postcondition already true before the action"
    nowPkg != pkg -> "inconclusive" to "foreground changed to $nowPkg"
    !held -> "inconclusive" to "action accepted but postcondition failed"
    else -> "ok" to ""
}
