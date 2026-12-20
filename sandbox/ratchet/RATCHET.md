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
