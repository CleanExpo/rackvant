# Factory run 2: 100,000 more fictional jobs on the latest sandbox

Run 2 played the CRM as it stood after ratchet round 4 and the journey audit (sandbox at `b11aebd`: part payments, credit notes, voids, Xero and Microsoft 365 sync, payroll, security hardening). It added 29 new job twists for those features and a second benchmark.

## Headline

- **Seed 778 benchmark** (1,000 jobs that include the new money and payroll twists): **98.2%** in round 1, **100.0%** in Round 10.
- **Seed 777 benchmark** (the same 1,000 jobs as run 1): **99.9%** in round 1, **100.0%** in Round 10.
- **Round jobs:** 92.2% passed in round 1, 100.0% in Round 10.

| Round | Seed 777 benchmark | Seed 777 without speed check | Seed 778 benchmark | Seed 778 without speed check | Round pass | Distinct faults | Jev cards answered / unstable | Fixes made from it |
|---|---|---|---|---|---|---|---|---|
| 1 | 99.9% | 100.0% | 98.2% | 98.2% | 92.2% | 7 | 250 / 0 | `a0a83ad` a voided invoice can no longer be marked paid |
| 2 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 3 | 3 / 0 | none needed; wave 2 twists added for round 3 (`5e812d8`) |
| 3 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2 | 3 / 0 | none needed |
| 4 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2 | 3 / 0 | none needed |
| 5 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2 | 4 / 0 | none needed |
| 6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2 | 2 / 0 | none needed |
| 7 | 99.4% | 100.0% | 100.0% | 100.0% | 99.9% | 6 | 6 / 0 | none needed (speed check only) |
| 8 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2 | 2 / 0 | none needed |
| 9 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2 | 2 / 0 | none needed |
| 10 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 1 | 1 / 0 | none needed |

Smoke round 0 (1,000 jobs, 10 Jev cards) is not counted.

## Compared with run 1 (20 December, afternoon)

- Run 1 took the seed 777 benchmark from **64.9%** to **99.4%** over 100,000 jobs, with fixes between its rounds (see RESULTS.md).
- Run 2 started from that improved CRM. Seed 777 began at 99.9%, so the gains from run 1 held after ratchet round 4 and the journey audit changed the code.
- Run 2's new twists found one real fault, where run 1's found many. A likely reason, not proven: the round 4 money code checks Xero's own rules (approved invoices only, never more than the balance, no edits once paid or credited) before anything is pushed.

## New twists

- **Wave 1 (from smoke round 0, 22 twists):** part payment then balance, overpayment refused or held as credit, partial, oversized, double and full credit notes, credit after payment, payment on a draft, payment twice, void unpaid, void paid, void then marked paid, void then Xero sync, inspector payment and void, customer credit note, timesheet logged and approved, self-approval, double approval, a future day, 17 hours in a day.
- **Wave 2 (from round 3, 7 twists, after wave 1 ran clean in round 2):** credit and reissue, reissue twice, reissue, void or edit a part-paid invoice, credit note on a voided invoice, payment after a full credit.
- The seed 778 benchmark is drawn from every wave 1 twist and stays the same 1,000 jobs in every round (checked by rebuilding it). The seed 777 benchmark is byte-identical to run 1's (`node sandbox/factory/checks/bench777-unchanged.mjs`).

## Faults found and fixed

- **A voided invoice could be marked paid.** "Simulate Xero payment", the Xero paid webhook and reconciliation all set a VOIDED invoice to PAID, and the Xero record followed. Found in 18 of 1,000 smoke jobs and 768 of 10,000 round 1 jobs (`void-then-paid`). One rule now decides when an invoice can take a payment; the payment button no longer shows on a voided invoice.
- **Everything else was the speed check:** single steps over 0.4 seconds on a busy Mac, in a handful of jobs per round.

## Mistakes in the harness

- The trial play showed two harness mistakes before any round counted: one inspector logged 7.5 hours on every job in a batch, which hit the real 16-hour daily limit; and the Xero queue lists newest first, which made the void check read the order backwards. Both were fixed in the harness, not the CRM.

## Jev

276 cards ranked, 0 unstable, US$0.01 recorded. Jev's ranking ordered the faults; it changed no pass or fail. Clean rounds send few or no cards.

## Limits

- Sandbox CRM, made-up data, no real Xero, Microsoft 365, email or SMS calls. The playground has no network code; Xero and Microsoft 365 are simulated in the browser.
- Jobs test the rules someone wrote down. Write-offs (owner step-up) and applying customer credit to a second invoice are not yet in the twists.
- Still not done from run 1's list: playing jobs at different times of day and in New Zealand time.
