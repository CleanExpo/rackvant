// Checks for the integration queue, inbound webhooks, reconciliation and line-level tax codes (money.js, growth.js).
// Each check drives the UI (buttons, forms) and then asserts the real outcome in state and on screen.
const Y = s => s.money.sync;
const cents = d => Math.round(Number(d) * 100);
const fmt = c => (c / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });

// Approve the seeded NZ report J-2003 and draft its invoice through the core UI. Returns the invoice id.
async function draftJ2003Invoice(h) {
  await h.go('#/job/J-2003'); await h.act('job-approve'); await h.act('job-invoice');
  const s = await h.state();
  const inv = s.jobs.find(j => j.id === 'J-2003').invoice;
  h.assert(inv, 'invoice not drafted');
  return inv.id;
}

export default {
  'INT-01': async h => {
    await h.open('#/sync');
    // Xero goes down, then the office drafts an invoice.
    await h.act('sync-outage', '[data-system="xero"][data-mode="down"]');
    await h.see('Simulated outage on');
    const id = await draftJ2003Invoice(h);
    const key = `xero:invoice:${id}`;
    let s = await h.state();
    let items = Y(s).items.filter(i => i.key === key);
    h.assert(items.length === 1 && items[0].status === 'retrying', `invoice push not queued for retry: ${JSON.stringify(items.map(i => i.status))}`);
    h.assert(/503/.test(items[0].attempts[0].error) && !items[0].attempts[0].ok, 'failure not recorded with its error');
    h.assert(!Y(s).records[`invoice:${id}`], 'invoice reached Xero during an outage');
    h.assert(s.outbox.filter(o => o.kind === 'Invoice draft' && o.ref === 'J-2003').length === 1, 'human-readable outbox record missing or doubled');
    // The failure is visible on the queue page.
    await h.go('#/sync');
    await h.see(key); await h.see('503 Service Unavailable');
    // Two more tries while still down: exponential backoff 30 s, 60 s, 120 s.
    await h.act('sync-process'); await h.act('sync-process');
    s = await h.state();
    let it = Y(s).items.find(i => i.key === key);
    h.assert(it.attempts.length === 3 && it.attempts.every(a => !a.ok), `expected 3 failed attempts, got ${it.attempts.length}`);
    h.assert(JSON.stringify(it.attempts.map(a => a.delayMs)) === JSON.stringify([30000, 60000, 120000]), `backoff not exponential: ${it.attempts.map(a => a.delayMs)}`);
    // Lost responses: Xero saves the invoice but the CRM sees a timeout, so it retries with the same key.
    await h.act('sync-outage', '[data-system="xero"][data-mode="timeout"]');
    await h.act('sync-process');
    s = await h.state();
    it = Y(s).items.find(i => i.key === key);
    h.assert(it.status === 'retrying' && Y(s).records[`invoice:${id}`]?.creates === 1, 'timeout case not simulated (Xero should hold it once, CRM still retrying)');
    // Outage clears: the next run succeeds, and Xero still has exactly one invoice.
    await h.act('sync-outage', '[data-system="xero"][data-mode=""]');
    await h.act('sync-process');
    s = await h.state();
    it = Y(s).items.find(i => i.key === key);
    const rec = Y(s).records[`invoice:${id}`];
    h.assert(it.status === 'done' && it.attempts.length === 5 && it.attempts[4].ok && it.attempts[4].replay, `invoice not pushed after outage: ${it.status}/${it.attempts.length}`);
    h.assert(rec.creates === 1 && rec.writes === 1 && rec.calls === 2, `invoice duplicated in Xero: ${JSON.stringify({ c: rec.creates, w: rec.writes, n: rec.calls })}`);
    // Processing again, or pressing "Push again", never re-sends it.
    await h.act('sync-process');
    await h.act('sync-again', `[data-key="${key}"]`);
    h.assert((await h.toastText()).includes('no duplicate'), 'duplicate push not explained');
    s = await h.state();
    h.assert(Y(s).items.filter(i => i.key === key).length === 1 && Y(s).items.find(i => i.key === key).attempts.length === 5 && Y(s).records[`invoice:${id}`].creates === 1, 'second push created a duplicate');
    h.assert((await h.page.locator('#sync-dupes').innerText()).trim() === '0', 'page reports records created twice');

    // Dead letter: a quote pushed during a long outage fails 5 times, then "Retry now" recovers it once.
    await h.act('sync-outage', '[data-system="xero"][data-mode="down"]');
    await h.go('#/quotev/Q-1003-v1'); await h.act('q-send');
    for (let n = 0; n < 4; n++) { await h.go('#/sync'); await h.act('sync-process'); }
    s = await h.state();
    const q = Y(s).items.find(i => i.key === 'xero:quote:Q-1003-v1');
    h.assert(q && q.status === 'dead' && q.attempts.length === 5, `quote not dead-lettered after 5 attempts: ${q?.status}/${q?.attempts.length}`);
    h.assert(Y(s).items.find(i => i.key === 'm365:mail:quote:Q-1003-v1')?.status === 'done', 'M365 draft should not be affected by a Xero outage');
    await h.act('sync-process');
    s = await h.state(); h.assert(Y(s).items.find(i => i.key === 'xero:quote:Q-1003-v1').attempts.length === 5, 'dead letter retried automatically');
    await h.see('Dead letters: 1');
    h.assert(await h.page.locator(`#sync-dead [data-act="sync-retry"][data-id="${q.id}"]`).count() === 1, 'no Retry now on the dead letter');
    await h.act('sync-outage', '[data-system="xero"][data-mode=""]');
    await h.page.locator(`#sync-dead [data-act="sync-retry"][data-id="${q.id}"]`).click(); await h.page.waitForTimeout(80);
    s = await h.state();
    h.assert(Y(s).items.find(i => i.id === q.id).status === 'done' && Y(s).records['quote:Q-1003-v1']?.creates === 1, 'Retry now did not push the quote exactly once');
    h.assert(!(await h.page.locator('#sync-dead').count()), 'dead-letter banner still shown');
  },

  'INT-02': async h => {
    await h.open('#/sync');
    // A payment can't arrive for an invoice that is still stuck in the queue.
    await h.act('sync-outage', '[data-system="xero"][data-mode="down"]');
    const id = await draftJ2003Invoice(h);
    await h.go('#/sync');
    await h.act('wh-xero-paid'); await h.submit({ invoice: id });
    let s = await h.state();
    h.assert(s.jobs.find(j => j.id === 'J-2003').invoice.state !== 'PAID', 'payment applied to an invoice Xero does not have');
    h.assert((await h.toastText()).includes('has not reached Xero'), 'no reason given for refusing the webhook');
    await h.page.locator('#modal button[value="cancel"]').click();
    // Reconciliation shows the gap against the queue.
    h.assert((await h.page.locator(`#recon tr[data-recon="${id}"]`).innerText()).includes('push is retrying'), 'reconciliation does not show the queued push');
    await h.act('sync-outage', '[data-system="xero"][data-mode=""]');
    await h.act('sync-process');
    // Xero says paid.
    await h.act('wh-xero-paid'); await h.submit({ invoice: id, eventId: 'evt-test-0001' });
    s = await h.state();
    const j = s.jobs.find(x => x.id === 'J-2003');
    h.assert(j.invoice.state === 'PAID' && j.activity.filter(a => /paid/i.test(a.text)).length === 1, 'webhook did not mark the invoice paid');
    h.assert(Y(s).records[`invoice:${id}`].status === 'PAID', 'Xero side not paid');
    await h.go('#/ar');
    h.assert(!(await h.view()).includes(id), 'paid invoice still in receivables');
    // Replaying the same event changes nothing.
    await h.go('#/sync');
    const first = Y(s).inbound.find(e => e.eventId === 'evt-test-0001');
    await h.act('wh-replay', `[data-id="${first.id}"]`);
    s = await h.state();
    h.assert(Y(s).inbound.filter(e => e.eventId === 'evt-test-0001').length === 2 && Y(s).inbound[0].duplicate === true, 'replay not recorded as a duplicate');
    h.assert(s.jobs.find(x => x.id === 'J-2003').activity.filter(a => /paid/i.test(a.text)).length === 1, 'replayed webhook paid the invoice twice');
    await h.see('duplicate ignored');

    // M365: a lead replies. It lands in the shared inbox, stops nurture and marks the lead replied.
    s = await h.state();
    h.assert(s.growth.nurture.some(n => n.leadId === 'L-1004' && n.status === 'scheduled'), 'precondition: L-1004 has scheduled follow-ups');
    const emails0 = s.growth.emails.length;
    await h.act('wh-m365-reply'); await h.submit({ who: 'lead:L-1004', subject: 'Re: Racking inspection', body: 'Yes, Tuesday 8am works.' });
    s = await h.state();
    const em = s.growth.emails[0];
    h.assert(s.growth.emails.length === emails0 + 1 && em.from === 'kofi@metrofurn.example' && em.match?.type === 'lead' && em.match.id === 'L-1004', 'reply not in the shared inbox matched to the lead');
    h.assert(!s.growth.nurture.some(n => n.leadId === 'L-1004' && n.status === 'scheduled'), 'nurture not stopped');
    const l = s.leads.find(x => x.id === 'L-1004');
    h.assert(l.repliedAt && l.stage === 'contacted', 'lead not marked replied');
    const ev = Y(s).inbound[0];
    await h.act('wh-replay', `[data-id="${ev.id}"]`);
    s = await h.state();
    h.assert(s.growth.emails.length === emails0 + 1, 'replayed Graph notification added the email twice');
    await h.go('#/lead/L-1004'); await h.see('replied');
    await h.go('#/inbox'); await h.see('Re: Racking inspection');

    // Reconciliation after seeded drift: one invoice paid in Xero only, one edited in Xero.
    await h.go('#/sync');
    const recon = () => h.page.locator('#recon').innerText();
    let r = await recon();
    h.assert(r.includes('INV-0298') && /CRM AUTHORISED, Xero PAID/.test(r), 'status drift not listed');
    h.assert(r.includes('INV-0304') && r.includes('Xero $2,112.00'), 'amount drift not listed');
    await h.act('sync-fix', '[data-id="INV-0298"]');
    await h.act('sync-fix', '[data-id="INV-0304"]');
    s = await h.state();
    h.assert(s.money.invoices.find(i => i.id === 'INV-0298').state === 'PAID', 'INV-0298 not marked paid from Xero');
    h.assert(s.money.invoices.find(i => i.id === 'INV-0304').cents === 192000, 'INV-0304 amount not taken from Xero');
    await h.see('CRM and Xero agree');
    await h.go('#/ar');
    h.assert(!(await h.view()).includes('INV-0298'), 'INV-0298 still owed in receivables');
    h.assert((await h.page.locator('#view tr[data-inv="INV-0304"]').innerText()).includes(fmt(211200)), 'receivables not using the reconciled amount');
  },

  'CMP-02': async h => {
    await h.open('#/quotebook');
    // AU quote with mixed tax codes, including two lines whose GST rounds half a cent up.
    await h.act('q-new'); await h.submit({ site: 'S-001', title: 'Mixed tax quote' });
    await h.act('q-line'); await h.submit({ code: 'INSP-BAY', qty: 10, tax: 'OUTPUT' }); // $280.00 → $28.00
    await h.act('q-line'); await h.submit({ code: 'EXPORTKIT', qty: 1 }); // export kit defaults to GST-free: $249.90 → $0.00
    await h.act('q-line'); await h.submit({ code: 'SAFETYLOCK', qty: 3 }); // $59.85 → $5.985 → $5.99
    await h.act('q-line'); await h.submit({ code: 'SAFETYLOCK', qty: 5 }); // $99.75 → $9.975 → $9.98
    let s = await h.state();
    const q = s.money.quotes.find(x => x.title === 'Mixed tax quote');
    h.assert(JSON.stringify(q.lines.map(l => l.taxCode)) === JSON.stringify(['OUTPUT', 'EXEMPTOUTPUT', 'OUTPUT', 'OUTPUT']), `tax codes wrong: ${q.lines.map(l => l.taxCode)}`);
    let t = await h.page.locator('#q-totals').innerText();
    // Sub $689.50; GST per line 28.00 + 0 + 5.99 + 9.98 = $43.97 (rounding the total would give $43.96); total $733.47.
    h.assert(t.includes('$689.50') && t.includes('$43.97') && t.includes('$733.47') && t.includes('GST-free on $249.90'), `AU mixed totals wrong: ${t}`);
    h.assert((await h.page.locator('#view tr[data-line="1"]').innerText()).includes('EXEMPTOUTPUT'), 'line tax code not shown');
    h.assert((await h.page.locator('#view tr[data-line="2"]').innerText()).includes('$5.99'), 'per-line GST not shown');
    // An NZ quote only offers NZ codes; OUTPUT (AU 10%) is not available.
    await h.go('#/quotebook');
    await h.act('q-new'); await h.submit({ site: 'S-006', title: 'NZ tax quote' });
    await h.act('q-line');
    const opts = await h.page.locator('#modal [name="tax"] option').evaluateAll(os => os.map(o => o.value));
    h.assert(opts.includes('OUTPUT2') && opts.includes('EXEMPTOUTPUT') && !opts.includes('OUTPUT'), `NZ tax options wrong: ${opts}`);
    await h.submit({ code: 'TRAVEL', qty: 3 }); // 3 km × $1.10 = $3.30, NZ GST 15% = $0.495 → $0.50
    t = await h.page.locator('#q-totals').innerText();
    h.assert(t.includes('GST 15%') && t.includes('$0.50') && t.includes('$3.80') && t.includes('NZD'), `NZ GST wrong: ${t}`);
    // Send the AU quote: the Xero body lists every line with its tax code and adds up exactly.
    await h.go(`#/quotev/${q.id}`); await h.act('q-send');
    s = await h.state();
    const ob = s.outbox.find(o => o.kind === 'Quote draft' && o.ref === q.id);
    h.assert(ob && ob.body.includes('Tax EXEMPTOUTPUT') && ob.body.includes('Tax OUTPUT') && ob.body.includes('GST total: $43.97') && ob.body.includes('Total inc GST: $733.47'), 'Xero quote text missing line tax codes or totals');
    const qp = s.money.sync.items.find(i => i.key === `xero:quote:${q.id}`).payload;
    const sumL = qp.LineItems.reduce((a, l) => a + cents(l.LineAmount), 0), sumT = qp.LineItems.reduce((a, l) => a + cents(l.TaxAmount), 0);
    h.assert(qp.LineAmountTypes === 'Exclusive' && qp.LineItems.length === 4 && qp.LineItems.every(l => l.TaxType), 'Xero body not line-level exclusive');
    h.assert(sumL === 68950 && sumT === 4397 && cents(qp.SubTotal) === 68950 && cents(qp.TotalTax) === 4397 && cents(qp.Total) === 73347, `Xero quote body does not reconcile: ${sumL}/${sumT}/${qp.Total}`);
    // Accept, do the repair and invoice it: the invoice keeps the codes and matches the Xero draft to the cent.
    await h.act('q-accept');
    s = await h.state();
    const rid = s.money.quotes.find(x => x.id === q.id).jobId;
    await h.go(`#/job/${rid}`);
    await h.act('repair-assign'); await h.submit({ sub: 'SC-01' });
    await h.act('repair-complete'); await h.act('repair-invoice');
    s = await h.state();
    const inv = s.jobs.find(j => j.id === rid).invoice;
    h.assert(inv && inv.cents === 68950, 'invoice ex-GST amount wrong');
    const iob = s.outbox.find(o => o.kind === 'Invoice draft' && o.ref === rid);
    h.assert(iob && /TAX INVOICE/.test(iob.body) && /ABN/.test(iob.body) && (iob.body.match(/· Tax (OUTPUT|EXEMPTOUTPUT) /g) || []).length === 4 && iob.body.includes('GST total: $43.97') && iob.body.includes('Total inc GST: $733.47'), 'tax invoice text does not list each line with its tax code');
    const ip = s.money.sync.items.find(i => i.key === `xero:invoice:${inv.id}`).payload;
    h.assert(ip.LineItems.map(l => l.TaxType).join() === 'OUTPUT,EXEMPTOUTPUT,OUTPUT,OUTPUT' && cents(ip.TotalTax) === 4397 && cents(ip.Total) === 73347 && ip.LineItems.reduce((a, l) => a + cents(l.TaxAmount), 0) === 4397, 'Xero invoice draft does not carry the line tax codes');
    await h.go(`#/invoice/${inv.id}`);
    await h.see('Reconciles with the Xero draft');
    h.assert((await h.page.locator('#inv-totals').innerText()).includes('$733.47'), 'invoice page total wrong');
    await h.go('#/ar');
    h.assert((await h.page.locator(`#view tr[data-inv="${inv.id}"]`).innerText()).includes('$733.47'), 'receivables do not use line-level GST');
    // Change one line to GST-free on the draft: a new revision is pushed and still reconciles.
    await h.go(`#/invoice/${inv.id}`);
    await h.act('inv-tax', '[data-i="0"]'); await h.submit({ tax: 'EXEMPTOUTPUT' });
    s = await h.state();
    const rev = s.money.sync.items.find(i => i.key === `xero:invoice:${inv.id}:rev2`);
    h.assert(rev?.status === 'done' && cents(rev.payload.TotalTax) === 1597 && s.money.sync.records[`invoice:${inv.id}`].tax === 1597 && s.money.sync.records[`invoice:${inv.id}`].creates === 1, 'revised tax code not pushed as an update');
    await h.see('Reconciles with the Xero draft');
    h.assert((await h.page.locator('#inv-totals').innerText()).includes(fmt(68950 + 1597)), 'invoice total not updated after the tax change');
  },
};
