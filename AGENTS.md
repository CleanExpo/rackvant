# Agents working in this repo

Claude Code, Cursor and Codex all read this file.

## Sign-off standard: LIVE AND PROVEN
Nothing is done because it compiles, a build passes or a page loads. Before signing off any change that touches a customer
journey, run the full journey audit in `.agents/skills/full-journey-audit/SKILL.md`
(Claude Code: `/full-journey-audit`; Cursor: rule `.cursor/rules/full-journey-audit.mdc`).

Two agents test independently. Neither may be the only evidence for its own work. Disagreements go in
`audit/<date>/DISAGREEMENTS.md` and are settled by a reproducible run.

## Quick gates
```
npm ci
npm test && npm run test:lucas
npm run build
node scripts/capabilities.mjs          # CRM playground: pinned capability catalogue (108 since PR 6)
npm run audit:journeys                 # CRM playground: every role, page, button, device + golden journey
```
Chromium: these scripts use `/opt/pw-browsers/chromium` when it exists, else Playwright's own (`RV_CHROMIUM` overrides).

## Never without the owner's GO
Real charges, emails or SMS to real people, production data edits, merges, force pushes, turning on the live enquiry
endpoint (`RACKVANT_LAUNCH_APPROVED`).
