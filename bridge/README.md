# Sheet bridge

Apps Script web app bound to the live sheet. Spec: `docs/superpowers/specs/2026-12-05-sheet-bridge-design.md`.

- Tests: `node --test bridge/test/lib.test.js`
- `.clasp.json` (script ID) and `.env` (web app URL, secret) are git-ignored. To recreate `.clasp.json` on a new machine:
  `cd bridge && clasp clone <scriptId> --rootDir .` (the script ID is in the Apps Script editor under Project Settings).
- Push code: `cd bridge && clasp push -f`.
- Redeploy keeping the same URL: `clasp deploy -i <deploymentId> -d "<what changed>"` (deployment ID: `clasp deployments`).
- The secret lives only in Script properties (`BRIDGE_SECRET`, 32+ characters) and, for the smoke test, in `bridge/.env`. Rotate it there to revoke access.
- Requests are POST JSON. Apps Script runs `doPost`, then answers 302 to a googleusercontent URL that serves the result to a GET. Clients follow that redirect as GET (curl `-L` does; do not use `--post302`, which re-sends the POST and fails). On Android, read `Location` and GET it.
- Sweep to Prospects: `{"op":"refresh"}` recalculates Sweep Brands and adds qualifying sweep brands to Prospects (spec `docs/superpowers/specs/2026-12-11-sweep-to-prospects-design.md`). It also runs after every complete sweep Runs row and daily at 06:00 from a time-driven trigger. After the first push with the trigger scope, run `installTrigger` once from the script editor (it asks for the new permission).
- Revenue lookup: `{"op":"revenue"}` returns `todo` (Prospects brands with Latest revenue and Revenue source blank); `{"op":"revenue","found":[...]}` fills D, E, G, H blank-only and returns `written` and `skipped`. Used by `/usr/bin/python3 scripts/revenue/lookup.py` (spec `docs/superpowers/specs/2026-12-11-revenue-lookup-design.md`).
