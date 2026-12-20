---
name: "full-journey-audit"
description: "Full app end-to-end journey, functionality and integration audit until LIVE AND PROVEN, with Claude Code and Cursor independently testing and challenging each other before sign-off."
---

# Full journey audit: LIVE AND PROVEN

The app is one connected, commercially ready product, or it isn't done. Code existing, a build passing or a page loading
proves nothing. Every feature must be connected, operational, persistent, tested and independently verified.
Act as a Principal Software Engineer, QA Automation Engineer, UX Specialist and a real paying customer, all at once.

Use it whenever Phill asks for a full audit, an end-to-end or customer-journey audit, "is it commercially ready", "test everything", "LIVE AND PROVEN", or before signing off any of his applications (RestoreAssist, CARSI, Unite-Group, Synthex, Colosseum, Disaster Recovery, NRPG, TradeHall, ATO-APP, CCW-CRM).

## Step 0: the 10x, before spending anything (ten-x-ratchet)
Write these at the top of the audit report (and the Linear parent issue):
1. **Metric:** journeys PROVEN / journeys mapped. A journey is PROVEN only when it passed end to end in a real browser AND
   the data was seen arriving downstream (database row, email, PDF, report, billing record) AND the second agent reproduced it.
2. **Baseline:** measure it on day one, before fixing anything.
3. **Target:** 100% of mapped journeys PROVEN in production with test accounts, or each gap tied to a named external blocker.
4. **Gate 1:** the repo's own checks (its check script or CI commands), plus the Playwright journey suite this audit writes.
   Every new test is seen to fail once on purpose before it counts.
5. **Budget:** subscription accounts only (Claude Max, Cursor, Codex when back); no API keys or paid credits; round count and
   wall clock set per run. The budget is the stop, not a review count.

## 1. Discover
Inventory every page, route, feature, button, form, workflow, API endpoint, background job, integration and user role.
Read the router, the API layer, the schema, env var names (never values) and the nav. Flag anything incomplete, orphaned
(no way in), duplicated, disconnected (no data out) or placeholder ("coming soon", lorem, TODO, mock data, dead buttons).
Output: `audit/<date>/INVENTORY.md`.

## 2. Map
For every role, map each journey entry -> completion (sign-up, trial, onboarding, core job, payment, export, support,
cancel). For each step: what must happen before, during and after; which data is handed to which system; what the customer
sees. Output: `audit/<date>/JOURNEYS.md` and the coverage matrix `audit/<date>/MATRIX.csv`
(journey, step, role, desktop/tablet/mobile, happy/unhappy/unexpected, persistence, downstream check, Claude result,
Cursor result, evidence link, Linear ticket, status).

## 3. Test (Playwright, real browser)
- Every journey, every applicable role, at 390 px (mobile), 768 px (tablet) and 1440 px (desktop).
- Happy path, wrong input, empty input, huge input, double submit, back button, slow network.
- Persistence: save, refresh, log out, log back in, return to the work: it must still be there.
- Screenshot every step; keep traces for failures. Tests live in the repo (`e2e/journeys/`), not in a scratch folder.
- Test data only: seeded test accounts, the payment provider's test mode and test cards, test inboxes.

## 4. Validate connectivity
Trace each journey's data: UI -> API -> database -> integrations -> final output. Query the database (read only) to see the
row. Check emails, notifications, reports, PDFs, billing events and automations actually fire with the right content.
Hunt silent failures: swallowed errors, 200 responses with error bodies, queued jobs that never run, webhooks with no handler.

## 5. Remediate
Fix root causes, not symptoms. Reconnect broken workflows, finish incomplete features, remove friction. Every fix gets a
permanent regression test (committed BEFORE the fix, seen failing, then passing). Re-test the affected journey and every
journey that depends on it. Work on a branch; open a draft PR per fix group; the merge is Phill's. Payments, logins,
customer data and database migrations: build to pass, then stop for Phill with the review receipt.

## 6. Independent validation (two agents, neither marks its own work)
- Claude Code and Cursor (Codex when available) each run the journeys independently from a fresh clone and fresh accounts.
  Cursor follows `.cursor/rules/full-journey-audit.mdc` in the repo.
- Each one tries to break the other's PASS results and re-runs the other's FAIL results.
- A journey is PROVEN only when both agree with evidence. Disagreements go in `audit/<date>/DISAGREEMENTS.md` and are settled
  by a reproducible test run, not by argument.
- No agent may be the sole evidence for its own fix.

## 7. Prove completion
- Keep MATRIX.csv current; every row has evidence (screenshot, trace, test output, DB query result).
- Every defect is a Linear ticket with repro steps, fix PR and proof.
- After Phill merges and the authorised deployment finishes: repeat the real customer journeys in PRODUCTION with controlled
  test accounts and safe test data. Record the deployed commit.
- Before any irreversible action, real charge, real email or SMS to a real person, or anything that reaches customers:
  stop and get Phill's approval.

## Ratchet and stop rules
- After the first full PASS, run the ten-x-ratchet: challengers try to cut steps, time or friction per journey; keep a change
  only if it beats the incumbent by 5%+ on the metric and breaks no test.
- Stop when every journey is PROVEN, or a genuine external blocker remains (name it and the one step Phill must take), or
  two ratchet rounds in a row keep nothing, or the budget ends. "Never satisfied" means never stopping early, not never
  stopping.

## Report to Phill (plain English, dot points, numbers)
- Journeys PROVEN: baseline -> now (of N mapped)
- Defects found / fixed / blocked, with Linear links
- What Claude and Cursor disagreed on and how it was settled
- What needs his GO (merges, real charges, external messages, money)
- Status word: LIVE AND PROVEN only when the production re-run passed; otherwise NOT YET, with what's left.

## Never
Real charges, emails to real customers, production data edits, force pushes, merges, secrets in logs, editing locked tests,
calling something done because it compiles or loads.
## In this repo (RACKVANT)
Same procedure, with these concrete commands. Any agent (Claude Code, Cursor, Codex) runs them from a fresh clone.

| Gate | Command | Proves |
|---|---|---|
| Unit | `npm test` and `npm run test:lucas` | enquiry API guards, Lucas workflow rules |
| Build | `npm run build` | 35 site pages, titles, schema, local links |
| Website journeys | `npm run preview` then `BROWSER_EXECUTABLE=<chromium> npm run test:browser` | every page, 4 widths, axe, enquiry brief, films, demo, 404, closed live endpoint |
| CRM capabilities | `node scripts/capabilities.mjs` | the pinned 88-capability catalogue |
| CRM journey audit | `npm run audit:journeys` (`--sweep=quick` for a fast pass, `--phases=4` for the golden journey only) | every role × page × device, every visible button clicked, access control, golden journey with reloads and role hand-offs, unhappy input |

- Results: `docs/journey-audit/latest.json` (or `--json=`), screenshots in `test-results/journey-audit/`.
- The audit record for a run lives in `audit/<date>/`: INVENTORY.md, JOURNEYS.md, MATRIX.csv, DISAGREEMENTS.md, run JSON.
- The second agent fills the "second agent" column of MATRIX.csv from its own run, never by copying the first.
- Production: the site is preview-only and the live enquiry endpoint returns 503 until launch approval
  (`RACKVANT_LAUNCH_APPROVED`). Production re-runs wait for that GO; until then the status word is NOT YET.
