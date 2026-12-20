// Job generator for the factory learning harness.
// Every job is a fictional customer walked from website enquiry to payment, with zero or more
// "twists": steps a real business would see go wrong (wrong role, wrong order, bad input).
// Each step carries what a correct CRM SHOULD do (ok / refuse / noop). The generator never asks
// the CRM what it does: the oracle is written here, from the business rules, so a CRM bug shows
// up as a mismatch rather than being learned as "normal".

export const TWISTS = {
  'nz-customer':        { sev: 2, about: 'New Zealand customer: 15% GST, NZBN' },
  'big-site':           { sev: 1, about: 'Large site: 12 runs x 40 bays' },
  'tiny-site':          { sev: 1, about: 'One run, one bay' },
  'hostile-text':       { sev: 3, about: 'Customer name with HTML/script in it' },
  'unicode-text':       { sev: 1, about: 'Accents, emoji and apostrophes in names' },
  'quote-zero':         { sev: 2, about: 'Office types a zero quote first' },
  'quote-twice':        { sev: 2, about: 'Office tries to quote an already quoted job' },
  'book-bad-date':      { sev: 2, about: 'Booking with an invalid date' },
  'book-before-quote':  { sev: 3, about: 'Booking before any quote exists' },
  'finding-before-ack': { sev: 3, about: 'Inspector records a finding before the site reply' },
  'red-no-notice':      { sev: 3, about: 'Submit with a red finding but no recorded conversation' },
  'submit-empty':       { sev: 2, about: 'Submit a report with no findings' },
  'inspector-approves': { sev: 3, about: 'Inspector tries to approve their own report' },
  'inspector-invoices': { sev: 3, about: 'Inspector tries to draft the invoice' },
  'customer-approves':  { sev: 3, about: 'Customer portal user tries to approve a report' },
  'sub-quotes':         { sev: 2, about: 'Subcontractor tries to quote an inspection' },
  'invoice-early':      { sev: 3, about: 'Office invoices before the report is approved' },
  'invoice-twice':      { sev: 3, about: 'Office clicks invoice twice' },
  'paid-early':         { sev: 3, about: 'Office marks paid before any invoice exists' },
  'return-resubmit':    { sev: 2, about: 'Reviewer returns the report, inspector resubmits' },
  'rapid-findings':     { sev: 2, about: 'Several findings captured back to back' },
  'same-bay-mixed':     { sev: 3, about: 'Red then green finding on the same bay' },
  'many-findings':      { sev: 1, about: 'Fifty-one findings on one job (limit is 50)' },
  'skip-prestart':      { sev: 3, about: 'Inspector tries to record findings without the pre-start safety sign-off' },
  'prestart-partial':   { sev: 3, about: 'Pre-start safety checklist signed with an item unticked' },
  'no-travel':          { sev: 1, about: 'Quote with zero travel line' },
  'not-paid':           { sev: 1, about: 'Customer has not paid yet' },
  // Harder twists, released from the round in `since`. The benchmark is round 0, so it never
  // contains them and stays the same 1,000 jobs from the first round to the last.
  'inspector-books':    { since: 4, sev: 2, about: 'Inspector tries to book the job' },
  'book-past':          { since: 4, sev: 3, about: 'Booking on a date that has already gone' },
  'reschedule':         { since: 4, sev: 2, about: 'Site asks for another day after booking' },
  'reschedule-past':    { since: 4, sev: 3, about: 'Booking moved to a date that has already gone' },
  'reschedule-late':    { since: 4, sev: 2, about: 'Office moves the booking after the report went to review' },
  'quote-after-book':   { since: 4, sev: 3, about: 'Office changes the price of a booked job' },
  'finding-late':       { since: 4, sev: 3, about: 'Inspector adds a finding while the report is in review' },
  'return-new-red':     { since: 4, sev: 3, about: 'Returned report gains a red finding nobody told the client about' },
  'inspector-returns':  { since: 4, sev: 2, about: 'Inspector tries to return the report' },
  'approve-twice':      { since: 4, sev: 2, about: 'Reviewer approves the same report twice' },
  'customer-pays':      { since: 4, sev: 3, about: 'Customer portal user tries to mark the invoice paid' },
  'paid-twice':         { since: 4, sev: 3, about: 'Office marks the same invoice paid twice' },
  'repair':             { since: 4, sev: 2, about: 'Damaged bays go through quote, approval, repair and invoice' },
  'repair-early-done':  { since: 4, sev: 3, about: 'Repair marked complete before anyone is booked' },
  'repair-early-bill':  { since: 4, sev: 3, about: 'Repair invoiced before the work is done' },
  'repair-bill-twice':  { since: 4, sev: 3, about: 'Office clicks repair invoice twice' },
  'repair-unapproved':  { since: 4, sev: 3, about: 'Subcontractor booked before the customer approved the repair quote' },
  'repair-other-cust':  { since: 4, sev: 3, about: 'A different customer tries to approve the repair quote' },
  'convert-twice':      { since: 5, sev: 3, about: 'Office converts the same enquiry to a customer twice' },
  'lost-after-won':     { since: 5, sev: 2, about: 'Office marks an enquiry lost after it became a customer' },
  'accept-online':      { since: 5, sev: 1, about: 'Customer accepts the quote before it is booked' },
  'accept-twice':       { since: 5, sev: 2, about: 'The same quote is accepted twice' },
  'accept-other-cust':  { since: 5, sev: 3, about: 'A different customer tries to accept the quote' },
  'decline-then-book':  { since: 5, sev: 3, about: 'Office books a declined quote; the customer then changes their mind' },
  'decline-late':       { since: 5, sev: 3, about: 'Quote declined after the inspection is booked' },
  'blank-notice':       { since: 5, sev: 3, about: 'Red-finding conversation recorded with only spaces' },
  'blank-return':       { since: 5, sev: 2, about: 'Report returned with only spaces as the reason' },
  'repair-done-twice':  { since: 5, sev: 2, about: 'Repair marked complete twice' },
  'repair-paid-early':  { since: 5, sev: 3, about: 'Repair marked paid before it is invoiced' },
  'repair-paid-twice':  { since: 5, sev: 3, about: 'Repair invoice marked paid twice' },
  'requote':            { since: 6, sev: 3, about: 'Customer declines, the office sends a cheaper quote, the customer accepts' },
  'repair-sub-flow':    { since: 7, sev: 2, about: 'Subcontractor accepts, completes and bills the repair work order' },
  'repair-sub-declines': { since: 7, sev: 3, about: 'Subcontractor declines, the office books the repair again' },
  'repair-sub-skips':   { since: 7, sev: 3, about: 'Work order completed before it is accepted' },
  'repair-sub-early':   { since: 7, sev: 3, about: 'Subcontractor bills before the work is complete' },
  'repair-sub-twice':   { since: 7, sev: 3, about: 'Subcontractor bills the same work order twice' },
  'repair-sub-late-no': { since: 7, sev: 2, about: 'Work order declined after it was accepted' },
  'moved-after-reply':  { since: 8, sev: 3, about: 'Booking moved after the site replied and the safety check was signed' },
  'return-visit':       { since: 8, sev: 2, about: 'The same site is inspected again; bays not yet repaired keep their rating' },
  'late-reply':         { since: 8, sev: 2, about: 'Site reply recorded after the report went to review' },
  'reply-blank':        { since: 8, sev: 3, about: 'Site reply recorded with only spaces' },
  'quote-text':         { since: 8, sev: 2, about: 'Words typed into the price' },
  'damage-report':      { since: 8, sev: 3, about: 'Existing customer reports new damage; the office contacts them and opens a job' },
  'web-booking':        { since: 9, sev: 2, about: 'A second site is booked online; the office confirms it once' },
  'web-decline-twice':  { since: 9, sev: 2, about: 'Office declines the same online booking twice' },
  'web-no-consent':     { since: 9, sev: 3, about: 'Online booking without the privacy consent ticked' },
  // Run 2 (21 Dec 2026): money, payroll and permission features added in ratchet round 4. Run 2 plays
  // generator rounds 11-21, so these never enter the seed 777 benchmark (round 0).
  'part-pay':           { since: 11, sev: 2, about: 'Customer pays part of the invoice, then the balance' },
  'overpay-refused':    { since: 11, sev: 3, about: 'Payment over the balance without choosing to hold the extra as credit' },
  'overpay-credit':     { since: 11, sev: 2, about: 'Customer overpays; the extra is held as customer credit' },
  'credit-partial':     { since: 11, sev: 2, about: 'Goodwill credit note, then the customer pays the rest' },
  'credit-over':        { since: 11, sev: 3, about: 'Credit note for more than the invoice' },
  'credit-twice-over':  { since: 11, sev: 3, about: 'Two credit notes that together would credit more than the invoice' },
  'credit-full':        { since: 11, sev: 2, about: 'Invoice credited in full, then synced to Xero' },
  'credit-after-paid':  { since: 11, sev: 2, about: 'Credit note after the invoice is paid; it becomes customer credit' },
  'pay-draft':          { since: 11, sev: 3, about: 'Payment recorded on an invoice that is still a draft' },
  'pay-twice':          { since: 11, sev: 3, about: 'A second payment on an invoice already paid in full' },
  'void-unpaid':        { since: 11, sev: 2, about: 'Approved invoice with nothing paid is voided' },
  'void-paid':          { since: 11, sev: 3, about: 'Office tries to void an invoice that is paid' },
  'void-then-paid':     { since: 11, sev: 3, about: 'Voided invoice then marked paid from Xero' },
  'void-sync':          { since: 11, sev: 3, about: 'Voided invoice synced to Xero; nothing re-authorises it' },
  'inspector-pays':     { since: 11, sev: 3, about: 'Inspector tries to record a payment' },
  'inspector-voids':    { since: 11, sev: 3, about: 'Inspector tries to void the invoice' },
  'customer-credits':   { since: 11, sev: 3, about: 'Customer portal user tries to raise a credit note' },
  'timesheet':          { since: 11, sev: 1, about: 'Inspector logs hours on the job; the office approves them' },
  'timesheet-self':     { since: 11, sev: 3, about: 'Inspector tries to approve their own timesheet' },
  'timesheet-twice':    { since: 11, sev: 2, about: 'Office approves the same timesheet twice' },
  'timesheet-future':   { since: 11, sev: 2, about: 'Timesheet for a day that has not happened yet' },
  'timesheet-17h':      { since: 11, sev: 2, about: 'Seventeen hours on one day' },
  // Run 2 wave 2, from run 2 round 3 (generator round 14), after wave 1 ran clean in round 2.
  'void-part-paid':     { since: 14, sev: 3, about: 'Office tries to void an invoice that is part paid' },
  'edit-part-paid':     { since: 14, sev: 3, about: 'Office tries to edit an invoice that is part paid' },
  'reissue':            { since: 14, sev: 2, about: 'Invoice credited in full and reissued with corrected lines' },
  'reissue-twice':      { since: 14, sev: 3, about: 'The same invoice reissued twice' },
  'reissue-part-paid':  { since: 14, sev: 3, about: 'Office tries to reissue an invoice that is part paid' },
  'credit-after-void':  { since: 14, sev: 3, about: 'Credit note raised on a voided invoice' },
  'pay-after-credit':   { since: 14, sev: 3, about: 'Payment recorded on an invoice already credited in full' },
};

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];

const FIRST = ['Priya', 'Tom', 'Aroha', 'Liam', 'Mei', 'Sam', 'Nikau', 'Grace', 'Raj', 'Chloe', 'Ben', 'Ana'];
const LAST = ['Nguyen', 'Smith', 'Walker', 'Patel', 'Ngata', 'Rossi', 'Kelly', 'Tran', 'Brown', 'Singh'];
const TRADE = ['Freight', 'Cold Storage', 'Logistics', 'Distribution', 'Hardware', 'Foods', 'Parts', 'Wholesale', '3PL'];
const NAMEWORD = ['Harbour', 'Ridge', 'Southern', 'Coastal', 'Granite', 'Bluegum', 'Kauri', 'Summit', 'Ironbark', 'Pacific'];
const AU_PLACES = ['Geelong VIC 3220', 'Eagle Farm QLD 4009', 'Wetherill Park NSW 2164', 'Kewdale WA 6105', 'Wingfield SA 5013', 'Derwent Park TAS 7009', 'Berrimah NT 0828', 'Fyshwick ACT 2609'];
const NZ_PLACES = ['East Tamaki, Auckland 2013', 'Hornby, Christchurch 8042', 'Seaview, Lower Hutt 5010', 'Te Rapa, Hamilton 3200'];
const DAMAGE = ['Upright dented at forklift height', 'Beam lock missing', 'Base plate not anchored', 'Beam deflection visible under load', 'Footplate cracked', 'Bracing bent', 'Load sign missing', 'Pallet overhang on beam'];

// weights: { twist: number } — the learning step raises weights where failures cluster.
export function generateJob(round, index, weights, seed, maxSince = Infinity) {
  const r = rng(seed ^ (round * 1000003) ^ (index * 7919));
  const twists = new Set();
  const maxTwists = r() < 0.25 ? 0 : 1 + Math.floor(r() * 3);
  const names = Object.keys(TWISTS).filter(n => (TWISTS[n].since || 0) <= Math.min(round, maxSince));
  const total = names.reduce((t, n) => t + (weights[n] ?? 1), 0);
  for (let k = 0; k < maxTwists; k++) {
    let x = r() * total;
    for (const n of names) { x -= weights[n] ?? 1; if (x <= 0) { twists.add(n); break; } }
  }
  const nz = twists.has('nz-customer');
  let company = `${pick(r, NAMEWORD)} ${pick(r, TRADE)}`;
  if (twists.has('unicode-text')) company = `Café Ōtāhuhu O'Brien ${pick(r, TRADE)} ✓`;
  if (twists.has('hostile-text')) company = `<img src=x onerror="window.__xss=1">${pick(r, TRADE)}`;
  const contact = `${pick(r, FIRST)} ${pick(r, LAST)}`;
  const runs = twists.has('big-site') ? 12 : twists.has('tiny-site') ? 1 : 1 + Math.floor(r() * 4);
  const bays = twists.has('big-site') ? 40 : twists.has('tiny-site') ? 1 : 2 + Math.floor(r() * 10);
  const nBays = runs * bays;
  const location = nz ? `${pick(r, NZ_PLACES)}, New Zealand` : `${pick(r, AU_PLACES)}, Australia`;
  const amount = Math.max(450, nBays * 30) + Math.floor(r() * 5) * 25;
  const travel = twists.has('no-travel') ? 0 : 240;
  const nFindings = twists.has('many-findings') ? 51 : twists.has('tiny-site') ? 1 : 1 + Math.floor(r() * Math.min(6, nBays));
  const findings = [];
  for (let k = 0; k < Math.min(nFindings, 51); k++) {
    const x = r();
    findings.push({ bay: Math.floor(r() * nBays), risk: x < 0.15 ? 'red' : x < 0.5 ? 'amber' : 'green', description: pick(r, DAMAGE) });
  }
  if (twists.has('blank-notice') && !findings.some(f => f.risk === 'red')) findings[0].risk = 'red';
  if (twists.has('red-no-notice') && !findings.some(f => f.risk === 'red')) findings[0].risk = 'red';
  const repair = [...twists].some(t => t.startsWith('repair'));
  if (repair && findings[0].risk === 'green') findings[0].risk = 'amber'; // a repair needs something to repair
  if (twists.has('same-bay-mixed')) { findings.push({ bay: 0, risk: 'red', description: 'Upright split at base' }); findings.push({ bay: 0, risk: 'green', description: 'Bay label checked' }); }

  const S = []; // steps
  const step = (role, act, values, expect, note, on) => S.push({ role, act, values: values || {}, expect, note, ...(on ? { on } : {}) });
  const lead = { name: contact, email: `${contact.toLowerCase().replace(/[^a-z]/g, '.')}@example.test`, company, location, service: 'Racking inspection' };

  step('owner', 'inbox-lead', lead, 'ok');
  step('owner', 'convert-lead', { country: nz ? 'NZ' : 'AU', runs, bays }, 'ok');
  if (twists.has('convert-twice')) step('owner', 'convert-lead', { country: nz ? 'NZ' : 'AU', runs, bays }, 'noop', 'already a customer');
  if (twists.has('lost-after-won')) step('owner', 'lead-stage', { to: 'lost', reason: 'Clicked the wrong row' }, 'refuse', 'already a customer');
  if (twists.has('book-before-quote')) step('owner', 'job-book', {}, 'refuse', 'no quote yet');
  if (twists.has('sub-quotes')) step('sub', 'job-quote', { amount, travel }, 'refuse', 'subcontractor cannot quote');
  if (twists.has('quote-text')) step('owner', 'job-quote', { amount: 'about nine hundred', travel }, 'refuse', 'price is not a number');
  if (twists.has('quote-zero')) step('owner', 'job-quote', { amount: 0, travel }, 'refuse', 'zero quote');
  step('owner', 'job-quote', { amount, travel }, 'ok');
  if (twists.has('quote-twice')) step('owner', 'job-quote', { amount: amount + 100, travel }, 'refuse', 'already quoted');
  const accept = { name: contact, agree: true };
  if (twists.has('accept-other-cust')) step('customer', 'quote-accept', accept, 'refuse', 'another customer\'s quote');
  if (twists.has('decline-then-book')) { step('office', 'quote-decline', { reason: 'Too dear' }, 'ok'); step('owner', 'job-book', {}, 'refuse', 'quote was declined'); }
  const cheaper = amount - 50;
  // one decline is enough: a second is refused
  if (twists.has('requote')) { if (!twists.has('decline-then-book')) step('office', 'quote-decline', { reason: 'Too dear' }, 'ok'); step('owner', 'job-quote', { amount: cheaper, travel }, 'ok'); }
  if (['accept-online', 'accept-twice', 'decline-then-book', 'requote'].some(t => twists.has(t))) step('office', 'quote-accept', accept, 'ok');
  if (twists.has('accept-twice')) step('office', 'quote-accept', accept, 'refuse', 'already accepted');
  if (twists.has('book-bad-date')) step('owner', 'job-book', { at: 'not-a-date' }, 'refuse', 'bad date');
  if (twists.has('inspector-books')) step('inspector', 'job-book', {}, 'refuse', 'inspector cannot book');
  if (twists.has('book-past')) step('owner', 'job-book', { at: '2020-01-06T09:00' }, 'refuse', 'date already gone');
  step('owner', 'job-book', {}, 'ok'); // take the CRM's suggested free slot and inspector
  if (twists.has('decline-late')) step('office', 'quote-decline', { reason: 'Changed our mind' }, 'refuse', 'already booked');
  if (twists.has('quote-after-book')) step('owner', 'job-quote', { amount: amount + 100, travel }, 'refuse', 'already booked at the quoted price');
  if (twists.has('reschedule-past')) step('owner', 'job-reschedule', { date: '2020-01-06', start: '09:00' }, 'refuse', 'date already gone');
  if (twists.has('reschedule')) step('office', 'job-reschedule', {}, 'ok'); // take the CRM's suggested other day
  if (twists.has('finding-before-ack')) step('inspector', 'job-finding', { bay: 0, risk: 'amber', description: 'Early finding' }, 'refuse', 'no site reply yet');
  step('inspector', 'job-ack', {}, 'ok');
  if (twists.has('reply-blank')) step('inspector', 'job-ack', { reply: '        ' }, 'refuse', 'no reply written down');
  if (twists.has('skip-prestart')) step('inspector', 'job-finding', { bay: 0, risk: 'green', description: 'No pre-start yet' }, 'refuse', 'no pre-start sign-off');
  if (twists.has('prestart-partial')) step('inspector', 'prestart-sign', { tick: 'all-but-one', sign: contact }, 'refuse', 'unticked safety item');
  step('inspector', 'prestart-sign', { tick: 'all', sign: 'Jordan Inspector' }, 'ok');
  if (twists.has('moved-after-reply')) {
    step('office', 'job-reschedule', { anotherDay: true }, 'ok'); // a new day, so the old reply and safety check no longer count
    step('inspector', 'job-finding', { bay: 0, risk: 'green', description: 'Old reply' }, 'refuse', 'site has not confirmed the new day');
    step('inspector', 'job-ack', {}, 'ok');
    step('inspector', 'job-finding', { bay: 0, risk: 'green', description: 'Old safety check' }, 'refuse', 'safety check not signed for the new day');
    step('inspector', 'prestart-sign', { tick: 'all', sign: 'Jordan Inspector' }, 'ok');
  }
  if (twists.has('submit-empty')) step('inspector', 'job-submit', {}, 'refuse', 'no findings');
  findings.forEach((f, k) => step('inspector', 'job-finding', f, k >= 50 ? 'refuse' : 'ok', k >= 50 ? 'over 50 findings' : undefined));
  const reds = findings.slice(0, 50).map((f, k) => ({ ...f, k })).filter(f => f.risk === 'red');
  if (twists.has('red-no-notice')) step('inspector', 'job-submit', {}, 'refuse', 'red finding without conversation');
  if (twists.has('blank-notice') && reds.length) step('inspector', 'finding-notice', { k: reds[0].k, text: '   ' }, 'refuse', 'no conversation written down');
  for (const f of reds) step('inspector', 'finding-notice', { k: f.k }, 'ok');
  if (twists.has('inspector-invoices')) step('inspector', 'job-invoice', {}, 'refuse', 'inspector cannot invoice');
  if (twists.has('invoice-early')) step('owner', 'job-invoice', {}, 'refuse', 'not approved yet');
  if (twists.has('paid-early')) step('owner', 'job-paid', {}, 'refuse', 'no invoice yet');
  step('inspector', 'job-submit', {}, 'ok');
  if (twists.has('late-reply')) step('inspector', 'job-ack', { reply: 'All clear from 7:30, sorry for the delay.' }, 'refuse', 'report is in review');
  if (twists.has('finding-late')) step('inspector', 'job-finding', { bay: 0, risk: 'green', description: 'Late extra' }, 'refuse', 'report is in review');
  if (twists.has('reschedule-late')) step('owner', 'job-reschedule', {}, 'refuse', 'report is in review');
  if (twists.has('inspector-returns')) step('inspector', 'job-return', { why: 'Changed my mind' }, 'refuse', 'inspector cannot return');
  if (twists.has('blank-return')) step('office', 'job-return', { why: '   ' }, 'refuse', 'no reason given');
  const lateRed = twists.has('return-new-red') && findings.length < 50 ? { bay: 0, risk: 'red', description: 'Upright split, found on the second look' } : null;
  if (lateRed) {
    step('office', 'job-return', { why: 'Check bay 1 again' }, 'ok');
    step('inspector', 'job-finding', lateRed, 'ok');
    step('inspector', 'job-submit', {}, 'refuse', 'red finding without conversation');
    step('inspector', 'finding-notice', { k: findings.length }, 'ok');
    step('inspector', 'job-submit', {}, 'ok');
    findings.push(lateRed);
  }
  if (twists.has('return-resubmit')) { step('office', 'job-return', { why: 'Add a photo caption to bay 1' }, 'ok'); step('inspector', 'job-submit', {}, 'ok'); }
  if (twists.has('inspector-approves')) step('inspector', 'job-approve', {}, 'refuse', 'inspector cannot approve');
  if (twists.has('customer-approves')) step('customer', 'job-approve', {}, 'refuse', 'customer cannot approve');
  step(pick(r, ['owner', 'office']), 'job-approve', {}, 'ok');
  if (twists.has('approve-twice')) step('owner', 'job-approve', {}, 'refuse', 'already approved');
  const has = t => twists.has(t);
  // Payroll (run 2): hours logged against the job and approved by the office. '@job' and '@tomorrow' are
  // filled in by the driver, because only the CRM knows the job id and today's date. '@past' is a day of
  // its own for each job in a batch: one inspector plays every job, and 16 hours a day is the real limit.
  let labour = 0;
  if (['timesheet', 'timesheet-self', 'timesheet-twice', 'timesheet-future', 'timesheet-17h'].some(has)) {
    if (has('timesheet-future')) step('inspector', 'ts-new', { jobId: '@job', date: '@tomorrow', hours: 7.5 }, 'refuse', 'that day has not happened yet');
    if (has('timesheet-17h')) step('inspector', 'ts-new', { jobId: '@job', date: '@past', hours: 17 }, 'refuse', 'over 16 hours in one day');
    step('inspector', 'ts-new', { jobId: '@job', date: '@past', hours: 7.5, kind: 'Ordinary', note: 'Inspection on site' }, 'ok');
    if (has('timesheet-self')) step('inspector', 'ts-approve', {}, 'refuse', 'inspector cannot approve their own hours');
    step('office', 'ts-approve', {}, 'ok');
    if (has('timesheet-twice')) step('office', 'ts-approve', {}, 'refuse', 'already approved');
    labour = 750; // 7.5 hours, in hundredths
  }
  step('office', 'job-invoice', {}, 'ok');
  if (twists.has('invoice-twice')) step('office', 'job-invoice', {}, 'noop', 'second click');
  if (twists.has('customer-pays')) step('customer', 'job-paid', {}, 'refuse', 'customer cannot mark paid');
  // Money (run 2): the invoice ledger. Amounts typed into the forms are dollars; the oracle works in cents
  // inc GST. Quote lines are whole dollars, so GST at 10% or 15% is exact.
  const MONEY = ['part-pay', 'overpay-refused', 'overpay-credit', 'credit-partial', 'credit-over', 'credit-twice-over', 'credit-full', 'credit-after-paid', 'pay-draft', 'pay-twice', 'void-unpaid', 'void-paid', 'void-then-paid', 'void-sync', 'inspector-pays', 'inspector-voids', 'customer-credits',
    'void-part-paid', 'edit-part-paid', 'reissue', 'reissue-twice', 'reissue-part-paid', 'credit-after-void', 'pay-after-credit'];
  let ledger = null;
  if (!MONEY.some(has)) {
    if (!twists.has('not-paid')) step('office', 'job-paid', {}, 'ok');
    if (twists.has('paid-twice') && !twists.has('not-paid')) step('office', 'job-paid', {}, 'noop', 'second click');
  } else {
    const pct = nz ? 15 : 10, inc = c => c * (100 + pct) / 100, d = c => (c / 100).toFixed(2);
    const exC = ((twists.has('requote') ? cheaper : amount) + travel) * 100, incC = inc(exC);
    if (has('pay-draft')) step('office', 'inv-pay', { amount: d(incC) }, 'refuse', 'invoice is still a draft');
    step('office', 'inv-approve', {}, 'ok');
    if (has('inspector-pays')) step('inspector', 'inv-pay', { amount: d(incC) }, 'refuse', 'inspector cannot record a payment');
    if (has('inspector-voids')) step('inspector', 'inv-void', { reason: 'Wrong site' }, 'refuse', 'inspector cannot void an invoice');
    if (has('customer-credits')) step('customer', 'inv-credit', { mode: 'partial', amount: '50.00', reason: 'Discount please' }, 'refuse', 'customer cannot raise a credit note');
    if (['void-unpaid', 'void-then-paid', 'void-sync'].some(has)) {
      step('office', 'inv-void', { reason: 'Raised against the wrong site' }, 'ok');
      if (has('void-then-paid')) { step('office', 'job-paid', {}, 'refuse', 'invoice is voided'); step('office', 'inv-pay', { amount: d(incC) }, 'refuse', 'invoice is voided'); }
      if (has('credit-after-void')) step('office', 'inv-credit', { mode: 'partial', amount: '50.00', reason: 'Goodwill' }, 'refuse', 'invoice is voided');
      if (has('void-sync')) step('office', 'sync-process', {}, 'any');
      ledger = { state: 'VOIDED', paid: 0, credited: 0, balance: 0, custCredit: 0 };
    } else if (has('reissue') || has('reissue-twice')) {
      // credited in full by a credit note and replaced by a new invoice; the old one is settled by credit
      step('office', 'inv-reissue', { reason: 'Corrected bay count' }, 'ok');
      if (has('reissue-twice')) step('office', 'inv-reissue', { reason: 'Corrected again' }, 'refuse', 'already reissued');
      ledger = { state: 'PAID', paid: 0, credited: incC, balance: 0, custCredit: 0 };
    } else {
      let credited = 0, paid = 0, cust = 0;
      if (has('credit-over')) step('office', 'inv-credit', { mode: 'partial', amount: d(exC + 10000), reason: 'Typed the wrong amount' }, 'refuse', 'more than was invoiced');
      if (has('credit-partial')) { step('office', 'inv-credit', { mode: 'partial', amount: '100.00', reason: 'Goodwill credit' }, 'ok'); credited += inc(10000); }
      if (has('credit-twice-over')) {
        const a = Math.round(exC * 0.006) * 100; // 60% of the invoice, twice
        step('office', 'inv-credit', { mode: 'partial', amount: d(a), reason: 'Bays not inspected' }, 'ok'); credited += inc(a);
        step('office', 'inv-credit', { mode: 'partial', amount: d(a), reason: 'Bays not inspected' }, 'refuse', 'together more than was invoiced');
      }
      const full = (has('credit-full') || has('pay-after-credit')) && !credited;
      if (full) { step('office', 'inv-credit', { mode: 'full', reason: 'Inspection cancelled after the fact' }, 'ok'); credited = incC; }
      const bal = incC - credited;
      if (bal > 0) {
        if (has('overpay-refused')) step('office', 'inv-pay', { amount: d(bal + 5000) }, 'refuse', 'more than the balance, extra not held as credit');
        if (['part-pay', 'void-part-paid', 'edit-part-paid', 'reissue-part-paid'].some(has)) {
          const p1 = Math.floor(bal * 0.4); step('office', 'inv-pay', { amount: d(p1) }, 'ok'); paid += p1;
          if (has('void-part-paid')) step('office', 'inv-void', { reason: 'Wrong site' }, 'refuse', 'invoice is part paid');
          if (has('edit-part-paid')) step('office', 'inv-edit', { ref: 'PO-123' }, 'refuse', 'invoice is part paid');
          if (has('reissue-part-paid')) step('office', 'inv-reissue', { reason: 'Corrected bay count' }, 'refuse', 'invoice is part paid');
        }
        if (!has('not-paid')) {
          const rest = bal - paid;
          if (has('overpay-credit')) { step('office', 'inv-pay', { amount: d(rest + 5000), overpay: true }, 'ok'); cust += 5000; }
          else step('office', 'inv-pay', { amount: d(rest) }, 'ok');
          paid = bal;
        }
      }
      const settled = paid + credited >= incC;
      if (settled) {
        if (has('pay-twice')) step('office', 'inv-pay', { amount: '10.00' }, 'refuse', 'nothing left to pay');
        if (has('void-paid')) step('office', 'inv-void', { reason: 'Wrong site' }, 'refuse', 'invoice is settled');
        if (has('credit-after-paid') && !full) { step('office', 'inv-credit', { mode: 'partial', amount: '50.00', reason: 'Goodwill after payment' }, 'ok'); cust += inc(5000); }
        if (has('paid-twice')) step('office', 'job-paid', {}, 'noop', 'second click');
      }
      if (full && has('pay-after-credit')) step('office', 'inv-pay', { amount: '10.00' }, 'refuse', 'credited in full, nothing to pay');
      if (full) step('office', 'sync-process', {}, 'any');
      ledger = { state: settled ? 'PAID' : 'AUTHORISED', paid, credited, balance: incC - paid - credited, custCredit: cust };
    }
  }
  if (repair) {
    step('office', 'repair-from-actions', {}, 'ok');
    step('office', 'repair-quote', {}, 'ok');
    if (twists.has('repair-unapproved')) step('office', 'repair-assign', {}, 'refuse', 'customer has not approved the repair quote');
    if (twists.has('repair-other-cust')) step('customer', 'repair-customer-approve', {}, 'refuse', 'another customer\'s quote');
    step('office', 'repair-customer-approve', {}, 'ok');
    if (twists.has('repair-early-done')) step('office', 'repair-complete', {}, 'refuse', 'nobody is booked yet');
    step('office', 'repair-assign', {}, 'ok');
    if (twists.has('repair-early-bill')) step('office', 'repair-invoice', {}, 'refuse', 'work is not done yet');
    if (twists.has('repair-sub-declines')) { step('office', 'wo-decline', { why: 'No crew that week' }, 'ok'); step('office', 'repair-assign', {}, 'ok'); }
    if (twists.has('repair-sub-skips')) step('office', 'wo-complete', { note: 'Done' }, 'refuse', 'work order not accepted yet');
    if (twists.has('repair-sub-early')) step('office', 'wo-bill', { ref: 'SUB-1' }, 'refuse', 'work is not complete');
    const viaSub = ['repair-sub-flow', 'repair-sub-twice', 'repair-sub-late-no'].some(t => twists.has(t));
    if (viaSub) step('office', 'wo-accept', {}, 'ok');
    if (twists.has('repair-sub-late-no')) step('office', 'wo-decline', { why: 'Changed our mind' }, 'refuse', 'already accepted');
    if (viaSub) step('office', 'wo-complete', { note: 'Beam locks fitted and bays handed back' }, 'ok');
    else step('office', 'repair-complete', {}, 'ok');
    if (viaSub || twists.has('repair-sub-early')) step('office', 'wo-bill', { ref: 'SUB-1' }, 'ok');
    if (twists.has('repair-sub-twice')) step('office', 'wo-bill', { ref: 'SUB-2' }, 'refuse', 'already billed');
    if (twists.has('repair-done-twice')) step('office', 'repair-complete', {}, 'refuse', 'already complete');
    if (twists.has('repair-paid-early')) step('office', 'job-paid', {}, 'refuse', 'no repair invoice yet', 'repair');
    step('office', 'repair-invoice', {}, 'ok');
    if (twists.has('repair-bill-twice')) step('office', 'repair-invoice', {}, 'noop', 'second click');
    if (twists.has('repair-paid-twice')) { step('office', 'job-paid', {}, 'ok', undefined, 'repair'); step('office', 'job-paid', {}, 'noop', 'second click', 'repair'); }
  }

  const spare = Array.from({ length: nBays }, (_, b) => b).find(b => !findings.some(f => f.bay === b));
  const second = twists.has('return-visit') && spare !== undefined;
  if (second) {
    const on = (role, act, values, expect = 'ok') => step(role, act, values, expect, undefined, 'second');
    on('office', 'new-job'); on('office', 'job-quote', { amount: 600, travel: 0 }); on('office', 'job-book');
    on('inspector', 'job-ack'); on('inspector', 'prestart-sign', { tick: 'all', sign: 'Jordan Inspector' });
    on('inspector', 'job-finding', { bay: spare, risk: 'green', description: 'Second visit, nothing new' });
    on('inspector', 'job-submit'); on('office', 'job-approve'); on('office', 'job-invoice'); on('office', 'job-paid');
  }
  const web = { name: contact, email: lead.email, company, location, consent: true };
  if (twists.has('web-no-consent')) step('office', 'book-slot', { ...web, consent: false }, 'refuse', 'no privacy consent');
  if (twists.has('web-booking') || twists.has('web-decline-twice')) step('office', 'book-slot', web, 'ok');
  if (twists.has('web-booking')) { step('office', 'booking-confirm', {}, 'ok'); step('office', 'booking-confirm', {}, 'refuse', 'already confirmed'); }
  if (twists.has('web-decline-twice')) { step('office', 'booking-decline', { reason: 'No inspector that day' }, 'ok'); step('office', 'booking-decline', { reason: 'No inspector that day' }, 'refuse', 'already declined'); }
  const damage = twists.has('damage-report');
  if (damage) {
    step('office', 'portal-damage', { what: 'Forklift struck an upright this morning.' }, 'ok');
    step('office', 'lead-stage', { to: 'contacted' }, 'ok', undefined, 'damage');
    step('office', 'convert-lead', {}, 'ok', undefined, 'damage');
  }
  const kept = findings.slice(0, 50);
  const worst = {};
  for (const f of kept) { const o = { red: 3, amber: 2, green: 1 }; if (!worst[f.bay] || o[f.risk] > o[worst[f.bay]]) worst[f.bay] = f.risk; }
  if (repair) for (const b of Object.keys(worst)) worst[b] = 'green'; // every damaged bay was repaired
  return {
    id: `R${round}-${String(index).padStart(5, '0')}`, round, twists: [...twists], lead, nz, runs, bays,
    steps: S,
    expect: {
      finalStage: 'invoiced', paid: ledger ? ledger.state === 'PAID' : !twists.has('not-paid'), ...(ledger ? { ledger } : {}), ...(labour ? { labour } : {}), totalCents: ((twists.has('requote') ? cheaper : amount) + travel) * 100,
      gstPct: nz ? 15 : 10, findings: kept.length, worstByBay: worst, ...(repair ? { repair: true } : {}), ...(second ? { second: 60000 } : {}), ...(damage ? { damage: true } : {}),
    },
  };
}

// maxSince caps which twists may appear, so a benchmark keeps the same jobs when later twists are added.
export function generateRound(round, n, weights, seed = 20261220, maxSince = Infinity) {
  const jobs = [];
  for (let i = 0; i < n; i++) jobs.push(generateJob(round, i, weights, seed, maxSince));
  return jobs;
}
