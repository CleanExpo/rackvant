# Full journey audit, 20 Dec 2026 (RACKVANT)

Skill: `.agents/skills/full-journey-audit/SKILL.md`. Linear parent: UNI-4150.
Commit audited: branch `claude/project-thread-570g5s` on top of `sandbox` (PRs 4 and 5 merged).

## Step 0 (ten-x-ratchet)
| | |
|---|---|
| Metric | journeys PROVEN / journeys mapped (PROVEN = passes end to end in a real browser, downstream output seen, second agent reproduced it) |
| Baseline | 0 / 11 PROVEN. First agent alone: 7 / 11 passing (J4, J5 stuck at "booked"; J6–J9 passed but with the menu filling the phone screen on every tap) |
| Now | 0 / 11 PROVEN; first agent: 9 / 11 passing. Remaining 2 are external blockers (launch approval, real integrations) |
| Target | 11 / 11 PROVEN in production with test accounts, or each gap tied to a named external blocker |
| Gate 1 | `npm test`, `npm run test:lucas`, `npm run build`, `npm run test:browser`, `node scripts/capabilities.mjs`, `npm run audit:journeys` |
| Budget | subscription only, one session |

## Status word: NOT YET
- Second agent (Cursor) has not run yet. Nothing is PROVEN until it reproduces the matrix.
- Production re-run waits for the launch GO: the live enquiry endpoint returns 503 by design and the site is preview only.

## Defects
| Ticket | Defect | Found by | Seen failing | Fixed |
|---|---|---|---|---|
| UNI-4151 | Inspection job never offers "Submit for review" (or "payment") as the next step; following the highlighted button adds findings forever | golden journey (phase 4) | `baseline-run.json`: 22 "+ Finding" steps, stuck at booked; control run on old code: 6 findings | yes |
| UNI-4152 | Bay page scrolls sideways on phones (447 px on a 390 px screen) | sweep (phase 1) | `baseline-run.json` overflow ×3 | yes |
| UNI-4154 | On phones and tablets the full menu fills the screen on every tap | friction check (phase 1) | owner content at 964 px on an 844 px screen | yes |
| UNI-4155 | 8 action handlers have no automated test | coverage diff | n/a | open |
| (UNI-4154 regression) | The menu fix moved `#nav` and the platform module's search box failed to install (16 capability checks red) | capability gate, the second suite | 72/88 | yes, 88/88 |

The audit runner itself had a blind spot: errors thrown while the app boots were cleared before the first page check, so the
regression above passed the sweep. Fixed: start-up errors are now a finding, and the control (old platform.js) reports them.

## Positive controls (each check seen failing on purpose)
| Check | Mutation | Result |
|---|---|---|
| Access (phase 3) | `allowed()` returns true | 31 access findings |
| Dead button (phase 1) | button with an act that has no handler | 6 findings (every role × width that sees it) |
| Crash (phase 2) | `A.remind` throws | 1 crash finding with stack |
| Overflow (phase 1) | the unfixed bay page | 3 findings |
| Golden journey (phase 4) | the unfixed next-step buttons | 6 findings |
| Friction (phase 1) | the unfixed mobile menu | 2 findings |
| Start-up errors | the broken platform.js search install | 2 findings |

## Files
- `INVENTORY.md`, `JOURNEYS.md`, `MATRIX.csv`, `DISAGREEMENTS.md`
- `baseline-run.json` (before fixes), `full-run.json` (after fixes: phases 1, 3, 4 at 3 widths), `click-run.json` (phase 2: every action clicked), `shots/`

## Final gate results (this commit)
- `npm test` 10/10, `npm run test:lucas` 4/4, `npm run build` 35 pages 0 errors
- `npm run test:browser` 32 pages, 7 flows, 0 axe violations, 0 errors
- `node scripts/capabilities.mjs` 88/88
- `npm run audit:journeys` 196 role-pages at 1440/768/390, 144 actions clicked with modals submitted, 21-step golden journey, 5 unhappy cases, 0 findings
