# CLAUDE.md — BlowUp

## Coding principles

Ported from `~/network-optimization-studio/CLAUDE.md` hard rules #11–#12.

1. **Overkill check first, then completeness.** For any technical implementation or discussion, the FIRST question to answer is: **is what I'm recommending overkill?**
   - **If no** — confirm explicitly that the recommended approach has no alternative that is simpler, easier to execute, and carries less technical debt.
   - **If yes** — explore, evaluate, and offer an alternative that is simpler, easier to execute, and minimizes technical debt.
   - **In either case**, the selected approach must **completely bridge the gap** between the ask and the current state — no partial or "most of the way" solutions.
   - **Ask the user clarifying questions** whenever the ask, the current state, or the gap is ambiguous — do not fill ambiguity with assumptions.
2. **Run the simplicity skills before writing code — `andrej-karpathy-skills:karpathy-guidelines` AND `ponytail:ponytail` — and `ponytail:ponytail-review` on the review pass.** Applies to the lead whenever it edits code and to any subagent that writes code; invoke both at the start of the task, not retroactively as justification. Karpathy sets the approach (think before coding, surgical changes, explicit verify step per item); ponytail's ladder picks the implementation (YAGNI → reuse what's here → stdlib → native platform → installed dependency → one line → minimum that works).
   - Neither skill licenses cutting validation, error handling, security, or accessibility, and neither overrides another rule in this file.
   - **Test code is exempt** — explicitness and redundancy are the point there; minimizing lines in a test is how you get a test that cannot fail.
