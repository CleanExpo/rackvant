# Factory results: 100,000 fictional jobs, 10 rounds

The same 1,000 benchmark jobs ran after every round of fixes. They passed **64.9%** of the time in round 1 and **99.4%** in round 10. Every benchmark failure in round 10 was one check: a step taking longer than 0.4 seconds on a busy Mac.

| Round | Benchmark pass | Without speed check | Benchmark mean score | Round pass | Distinct faults | Jev cards answered / unstable | Fixes made from it |
|---|---|---|---|---|---|---|---|
| 1 | 64.9% | 67.0% | 95.23 | 67.1% | 31 | 250 / 0 | `ef3b3fe` bay keeps its worst finding, `51c647a` sites no longer share bay tags, `e445de9` no payment without an invoice |
| 2 | 93.5% | 93.5% | 98.28 | 88.8% | 18 | 250 / 0 | `60d5e6c` large sites booked over several days, `85afa33` red-finding call needs a finding, `dc694b6` test driver fault |
| 3 | 100.0% | 100.0% | 100 | 98.9% | 12 | 107 / 0 | none needed (speed check only) |
| 4 | 100.0% | 100.0% | 100 | 81.9% | 20 | 250 / 0 | `dfe0aba` paid once, `e2416e4` no subcontractor before customer approval, `0075029` repair invoiced once and only when complete |
| 5 | 99.5% | 100.0% | 99.98 | 88.1% | 28 | 250 / 0 | `2a61c55` enquiry converted once, `0c55a63` spaces are not an answer, `35dda80` declined quote is revised or accepted before booking |
| 6 | 99.8% | 100.0% | 99.99 | 91.0% | 6 | 250 / 0 | `f1022dc` won enquiry stays won, `42d821b` reschedule suggests a free slot |
| 7 | 99.5% | 100.0% | 99.98 | 99.9% | 11 | 15 / 0 | `7622241` existing customer's damage report opens a job at their site |
| 8 | 100.0% | 100.0% | 100 | 99.9% | 8 | 14 / 0 | none needed (speed check only) |
| 9 | 99.5% | 100.0% | 99.98 | 95.9% | 12 | 250 / 0 | `3dc0895` online booking declined once |
| 10 | 99.4% | 100.0% | 99.98 | 99.9% | 6 | 10 / 0 | before the round: `17a6197` and `5629e20` local dates, `2cbfd52` multi-day bookings, `8dbd84b` quote declined once. After it: none needed (speed check only) |

Smoke round 0 is not counted.

## How to read this

- **Compare the benchmark, not the round pass rate.** The benchmark jobs are identical every time (seed 777). The round jobs got harder on purpose: new job types were added before rounds 4 to 9, so the round pass rate drops and recovers.
- **What improved is the CRM.** Each round's failures chose the fixes and shifted the next round's mix of job types. No AI model was trained. The scored jobs are kept on the Mac mini in `sandbox/factory/.out/training-rK.jsonl` and are not committed.
- **Code scored every job. Jev ranked a sample:** 1,646 cards, all answered, none unstable, US$0.05 recorded. Clean rounds had fewer failures to send, so this is below the planned 2,500. Jev's ranking was advisory and changed no pass or fail.
- **The speed check depends on how busy the Mac is.** It is reported, not removed.

## What the 100,000 jobs did not find

- An independent review, not the loop, found that 11 places read only the first day of a multi-day booking.
- Testing those fixes showed that the CRM took today's date from UTC: until 10 am in Brisbane it showed yesterday, and New Zealand dates could be a day out. The loop missed it because it never compared the screen's date with the wall clock.
- Both now have checks in `sandbox/factory/checks/`. Run `node sandbox/factory/checks/local-dates.mjs` and `node sandbox/factory/checks/multi-day-visits.mjs`.

## Mistakes in the harness, and in my own fixes

- The test driver cut long invoices short, which reported false GST faults in rounds 2 and 4. It no longer cuts them (`dc694b6`, `a147d3e`).
- My round 5 and 6 enquiry fixes blocked damage reports from existing customers. Round 7 caught it and `7622241` corrected it.
- My first date fix stopped the stock and invoice sample data loading. The capability checks caught it before round 10 and `5629e20` corrected it.

## Remaining faults

Only `slow-step` remains, in 10 of 10,000 round 10 jobs. The steps were adding a finding, the site reply, signing the pre-start, booking a slot, quoting and approving.

## Limits

- All of this ran in the sandbox CRM with made-up data. It shows the rules hold there, not in live use.
- The jobs test rules someone thought to write down. A fault nobody wrote a rule for can still pass.
- Next improvement to the loop: play jobs at different times of day and in New Zealand time.
