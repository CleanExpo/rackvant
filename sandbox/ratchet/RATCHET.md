# 10x ratchet: RACKVANT full-suite business CRM

## Step 0 (pinned 20 Dec 2026, before any build)

1. **Metric**: capabilities from the pinned catalogue (`capabilities.json`, 65 items, 11 domains) whose browser check passes. A check drives the playground UI in real Chromium; a page error fails it. Run: `node scripts/capabilities.mjs`.
2. **Baseline**: 9 / 65, measured on the `sandbox` branch playground (`results/r0-baseline.json`).
3. **10x target**: 90. The catalogue caps at 65 (7.2x), so reaching 65/65 triggers catalogue v2 (a bigger, harder bar) rather than a stop.
4. **Budget**: 3 rounds, about 4 hours wall clock, 4 parallel builders per round. Stop early if a round gains under 2% twice.

Quality gate 2: a judge from a different model family (via Vercel AI Gateway) scores each round blind on the rubric below. Claude does not judge Claude.

### Judge rubric (pinned)
- Fit for a 1-to-50 person AU/NZ field-service business (0-10)
- Workflows connect end to end rather than sitting in silos (0-10)
- Correctness of AU/NZ rules: GST, ABN/NZBN, Fair Work, super/KiwiSaver, WHS, privacy (0-10)
- Usability for office staff and field staff (0-10)
- Honest checks: each test proves the capability, not just that a page renders (0-10)

## Protected areas (stop and ask the founder)
Real payments, real logins, real customer data, a production database, sending real email/SMS, writing to a real Xero file. The playground stays sample-data and browser-only.

## Evidence registry
| Round | Strategy | Score | Kept? | Why |
| --- | --- | --- | --- | --- |
| 0 | Existing playground | 9/65 | baseline | |
| 1 | Four parallel domain builders (people, money, growth, platform) | 65/65 (7.2x) | kept | Stable on 2 runs; judge openai/gpt-5.2 37/50 |
| 1→2 | Catalogue v2 pinned: 14 harder capabilities from the judge's gaps | 65/79 | bar raised | |
| 2 | Four challengers on the judge's weak spots: adversarial tenancy, hourly scheduling + field Today view, sync queue + tax codes, workspace nav + command palette | 79/79 | kept | Stable on 2 runs. One stale check fixed: KiwiSaver employer minimum is 3.5% from 1 Apr 2026 |
| 2→3 | Catalogue v3 pinned: client's 7 design templates become the design system (DS-01..09) | 79/88 | bar raised | |
| 3 | Three design builders on a shared component library (ui.js) | 88/88 | kept | Stable on 2 runs; judge openai/gpt-5.2 43/50 (was 37/50) |

| 3→4 | Catalogue v4 pinned after the person's GO on security, real Xero/M365 test accounts and payroll | 88/108 | bar raised | Built on the factory loop's fixes (PR 5) |
| 4 | Three builders: red-team security, production Xero and Graph adapters with strict mocks, payroll officer's audit | 108/108 | kept | Live calls to Xero/Graph not possible from this machine; smoke runner reports SKIPPED without test-account credentials |

## Result and handoff (budget of 3 rounds reached, 20 Dec 2026)

- Metric: 9 capabilities → 88 (9.8x), across a catalogue that was raised twice (65 → 79 → 88).
- Independent judge (openai/gpt-5.2 via Vercel AI Gateway, model confirmed in the provider response): 37/50 → 43/50.
- Next three strategies, from the judge: (1) security and resilience hardening beyond tenancy (rate limits, upload scanning, immutable audit, alerting); (2) prove integrations against real Xero, Microsoft 365 and SMS sandboxes with contract tests, plus finance edge cases (credit notes, part payments, write-offs, invoice changes after issue); (3) payroll and HR depth (leave accruals, termination pay, STP Phase 2 / NZ payday filing, award overtime and allowances, contractor vs employee guardrails).
- Founder GO needed before any of: connecting a real Xero file, a real Microsoft 365 tenant, real SMS, real customer data, or a production database.
