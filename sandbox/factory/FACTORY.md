# Factory learning harness (overnight loop)

Phill, 20 Dec 2026: "testing of 10,000 jobs overnight, Jev to evaluate, score and rank, use it as
training data, re-run, loop to 100,000 jobs." Decision taken on the card: **Jev ranks a sample**
(about 250 of the worst jobs per round); code scores all of them.

## What one round does

1. `generate.mjs` makes 10,000 fictional jobs, each a customer walked from website enquiry to
   payment with 0-3 "twists" (wrong role, wrong order, bad input, NZ GST, big site, hostile text...).
   Every step says what a correct CRM should do. That oracle is written from the business rules,
   never from what the code currently does.
2. `driver.js` plays each job in the real playground (`public/playground`) through the same action
   handlers the buttons call. Batches of 25 jobs per fresh page, several browser workers.
3. `score.mjs` scores every job 0-100 from weighted checks (steps, final stage, money, GST,
   re-inspection date, rack register shows the worst finding, crashes, script injection,
   outbox safety, speed) and groups failures into ranked fault signatures.
4. `jev.mjs` picks ~250 worst jobs spread across signatures, writes one short card each, adds
   them by sha256 with two reviewed templates (same options, reversed order) to
   `.jev-approved.json`, commits, and runs Pi-Dev-Ops `jev_platform scout`. Jev's urgency
   re-ranks the faults. It never changes a pass/fail.
5. Learning: the next round's twist mix shifts toward where failures cluster (floor so nothing is
   forgotten, bonus for rarely seen twists). Every job is a line of training data in
   `.out/training-rK.jsonl`.
6. A fixed **benchmark** of 1,000 jobs (same seed each round) is re-run every round. Its pass rate
   is the before/after number for "did the CRM get better".

## Between rounds (the fixer)

Take the top of `results/rK.json` `findings`. For each of up to 3 faults:
- Real CRM fault: fix it in `public/playground` (smallest change), then `node scripts/capabilities.mjs`
  must still pass every capability. Commit "Factory rK fix: <signature>".
- Harness mistake (the oracle asked for something the business does not want): fix the oracle in
  `generate.mjs`/`score.mjs`, and say so in the commit. Never weaken a check just to turn it green.

Then run the next round. Rounds 1-10 x 10,000 = 100,000 jobs.

## Run it

```bash
sandbox/factory/run-round.sh 1            # on the Mac mini (Jev needs the Vercel-injected key)
node sandbox/factory/loop.mjs --round=1 --jobs=500 --bench=100   # anywhere, no Jev
```

Results: `results/rK.json` (committed), `state.json` (weights + history), `.out/` (raw, not committed).
