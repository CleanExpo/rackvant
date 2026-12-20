// Checks for the money & supply chain module (public/playground/modules/money.js).
// Each check drives the UI (buttons, forms, role switcher) and then asserts the real outcome in state and on screen.
const M = s => s.money;
const jobCost = (h, id) => h.page.evaluate(x => window.RV.api.money.jobCost(x), id);

// Corrective action -> repair job -> quote -> customer approval, all through the core UI. Returns the repair job id.
async function repairReadyToAssign(h, pick = 0) {
  await h.go('#/actions');
  await h.page.locator('.act-pick').nth(pick).check();
  await h.act('repair-from-actions');
  const s = await h.state();
  const r = s.jobs.filter(j => j.type === 'repair' && j.stage === 'draft').pop();
  h.assert(r, 'no repair job created');
  await h.act('repair-quote'); await h.act('repair-customer-approve');
  return r.id;
}

export default {
  'SUP-01': async h => {
    await h.open('#/suppliers');
    await h.see('Apex Rack Parts'); await h.see('30 days end of month'); await h.see('Fixings & anchors');
    await h.act('sup-new');
    await h.submit({ name: 'Coastal Steel Supplies', category: 'Racking parts', terms: 21, abn: '12 345 678 901', contact: 'Ivy Lam', email: 'ivy@coastal.example', phone: '02 9000 9999' });
    let s = await h.state();
    h.assert(!M(s).suppliers.some(x => x.name === 'Coastal Steel Supplies'), 'supplier with an invalid ABN was accepted');
    await h.submit({ abn: '33 912 296 510' });
    s = await h.state();
    const sup = M(s).suppliers.find(x => x.name === 'Coastal Steel Supplies');
    h.assert(sup && sup.termsDays === 21 && sup.contacts[0].email === 'ivy@coastal.example' && sup.category === 'Racking parts', 'supplier not saved with terms, category and contact');
    await h.see('Coastal Steel Supplies'); await h.see('Ivy Lam');
  },

  'SUP-02': async h => {
    await h.open('#/actions');
    const rid = await repairReadyToAssign(h, 1); // red finding at RV-ECK1-R02-B05
    await h.go('#/pos');
    await h.act('po-from-job');
    await h.submit({ job: rid, deliverTo: 'WH' });
    let s = await h.state();
    const pos = M(s).pos.filter(p => p.jobId === rid);
    h.assert(pos.length === 2 && pos.every(p => p.status === 'draft'), `expected 2 draft POs (racking parts + fixings), got ${pos.length}`);
    h.assert(pos.some(p => p.lines.some(l => l.sku === 'UPR-3000')) && pos.some(p => p.lines.some(l => l.sku === 'ANC-M12')), 'PO lines not derived from the red finding');
    const first = pos.find(p => p.supplierId === 'SUP-01');
    await h.go(`#/po/${first.id}`);
    h.assert(!(await h.page.locator('#view [data-act="po-send"]').count()), 'draft PO can be sent to Xero before approval');
    await h.act('po-approve');
    await h.act('po-send');
    s = await h.state();
    h.assert(M(s).pos.find(p => p.id === first.id).status === 'sent', 'PO not marked sent');
    const ob = s.outbox.find(o => o.channel === 'Xero' && o.kind === 'Purchase order draft' && o.ref === first.id);
    h.assert(ob && /Draft/.test(ob.status) && ob.body.includes(rid) && ob.body.includes('UPR-3000'), 'no Xero PO draft referencing the job and parts');
    h.assert(s.jobs.find(j => j.id === rid).activity.some(a => a.text.includes(first.id)), 'job timeline does not show the PO');
  },

  'SUP-03': async h => {
    await h.open('#/po/PO-1003');
    let s = await h.state();
    const van0 = M(s).stock['ANC-M12']['VAN-1'], wh0 = M(s).stock['ANC-M12'].WH;
    await h.act('po-receive');
    await h.submit({ loc: 'VAN-1', r_0: 20 });
    s = await h.state();
    let p = M(s).pos.find(x => x.id === 'PO-1003');
    h.assert(p.status === 'part received' && p.lines[0].received === 20, 'partial receipt not recorded');
    h.assert(M(s).stock['ANC-M12']['VAN-1'] === van0 + 20, 'van stock not increased');
    await h.see('part received');
    await h.act('po-receive');
    await h.submit({ loc: 'WH', r_0: 30 });
    s = await h.state();
    p = M(s).pos.find(x => x.id === 'PO-1003');
    h.assert(p.status === 'received' && M(s).stock['ANC-M12'].WH === wh0 + 30, 'final receipt did not update warehouse stock');
    h.assert(M(s).receipts.filter(r => r.poId === 'PO-1003').length === 2, 'goods-received notes missing');
    h.assert(!(await h.page.locator('#view [data-act="po-receive"]').count()), 'can still receive a fully received PO');
  },

  'SUP-04': async h => {
    await h.open('#/stock');
    await h.see('Low stock'); await h.see('Upright frame 3000 mm at Van 1 · Jordan');
    h.assert(await h.page.locator('#view td[data-cell="UPR-3000|VAN-1"] .tag.red').count() === 1, 'van upright not flagged low');
    h.assert(await h.page.locator('#view td[data-cell="BEAM-2700|WH"] .tag.red').count() === 0, 'healthy stock flagged low');
    await h.act('stock-reorder');
    const s = await h.state();
    const po = M(s).pos.find(p => p.status === 'draft' && p.lines.some(l => l.sku === 'BP-STD'));
    h.assert(po && po.deliverTo === 'WH' && po.supplierId === 'SUP-01', 'no reorder PO for low warehouse base plates');
    h.assert(!M(s).pos.some(p => p.status === 'draft' && p.lines.some(l => l.sku === 'ANC-M12')), 'reordered anchors that are already on an open PO');
    await h.go('#/dashboard');
    await h.page.locator('#mm-dash').waitFor();
    h.assert((await h.page.locator('#mm-dash').innerText()).includes('Low-stock alerts'), 'no low-stock dashboard card');
  },

  'SUP-05': async h => {
    await h.open('#/job/J-2002', 'inspector');
    await h.page.locator('#mm-jobcost a').click(); await h.page.waitForTimeout(60);
    await h.act('use-parts');
    await h.submit({ loc: 'VAN-1', sku: 'BEAM-2700', qty: 2 });
    let s = await h.state();
    h.assert(M(s).stock['BEAM-2700']['VAN-1'] === 0, 'van stock not deducted');
    const c = M(s).costs.find(x => x.jobId === 'J-2002' && x.kind === 'parts');
    h.assert(c && c.cents === 19000, 'parts cost not added to the job');
    await h.see('2 × Box beam 2700 mm from Van 1');
    await h.act('use-parts');
    await h.submit({ loc: 'VAN-1', sku: 'BEAM-2700', qty: 1 });
    s = await h.state();
    h.assert(M(s).stock['BEAM-2700']['VAN-1'] === 0 && M(s).costs.filter(x => x.jobId === 'J-2002').length === 1, 'used parts that were not in the van');
    const jc = await jobCost(h, 'J-2002');
    h.assert(jc.parts === 19000, 'jobCost() does not include the parts');
  },

  'SUP-06': async h => {
    await h.open('#/bills');
    await h.see('BILL-3002'); await h.see('only 6 received');
    await h.act('bill-approve', '[data-id="BILL-3002"]');
    let s = await h.state();
    h.assert(M(s).bills.find(b => b.id === 'BILL-3002').status !== 'approved', 'approved a bill for goods not received');
    h.assert((await h.toastText()).includes('only 6 received'), 'block reason not shown');
    // Price mismatch on a new bill is also caught.
    await h.go('#/po/PO-1003');
    await h.act('po-receive'); await h.submit({ loc: 'WH', r_0: 50 });
    await h.act('bill-new'); await h.submit({ ref: 'BL-4410', q_0: 50, p_0: '5.20' });
    s = await h.state();
    const nb = M(s).bills.find(b => b.ref === 'BL-4410');
    await h.go('#/bills'); await h.see('above the PO price');
    await h.act('bill-approve', `[data-id="${nb.id}"]`);
    s = await h.state(); h.assert(M(s).bills.find(b => b.id === nb.id).status !== 'approved', 'approved a bill priced above the PO');
    // Receive the rest of PO-1002 and the gloves bill now matches.
    await h.go('#/po/PO-1002');
    await h.act('po-receive'); await h.submit({ loc: 'WH', r_0: 6, r_1: 0 });
    await h.go('#/bills');
    await h.act('bill-approve', '[data-id="BILL-3002"]');
    s = await h.state();
    h.assert(M(s).bills.find(b => b.id === 'BILL-3002').status === 'approved', 'matched bill not approved');
    h.assert(s.outbox.some(o => o.channel === 'Xero' && o.kind === 'Bill draft (ACCPAY)' && o.ref === 'BILL-3002' && /3-way match/.test(o.body)), 'no Xero bill draft after approval');
  },

  'SAL-02': async h => {
    await h.open('#/quotebook');
    await h.act('q-new'); await h.submit({ site: 'S-006', title: 'Hamilton inspection' });
    await h.act('q-line'); await h.submit({ code: 'INSP-BAY', qty: 10 });
    await h.act('q-line'); await h.submit({ code: 'CALLOUT', qty: 1 });
    let t = await h.page.locator('#q-totals').innerText();
    h.assert(t.includes('GST 15%') && t.includes('$460.00') && t.includes('$69.00') && t.includes('$529.00') && t.includes('NZD'), `NZ totals wrong: ${t}`);
    await h.go('#/quotebook');
    await h.act('q-new'); await h.submit({ site: 'S-001', title: 'Port Botany inspection' });
    await h.act('q-line'); await h.submit({ code: 'INSP-BAY', qty: 32 });
    await h.act('q-line'); await h.submit({ code: 'TRAVEL', qty: 15 });
    t = await h.page.locator('#q-totals').innerText();
    // 32 × $28 + 15 km × $1.10 = $912.50; GST 10% = $91.25; total $1,003.75
    h.assert(t.includes('GST 10%') && t.includes('$912.50') && t.includes('$91.25') && t.includes('$1,003.75'), `AU totals wrong: ${t}`);
    await h.act('q-send');
    const s = await h.state();
    const q = M(s).quotes.find(x => x.title === 'Port Botany inspection');
    h.assert(q.status === 'sent', 'quote not sent');
    const ob = s.outbox.find(o => o.channel === 'Xero' && o.kind === 'Quote draft' && o.ref === q.id);
    h.assert(ob && ob.body.includes('GST 10%: $91.25') && ob.body.includes('ABN 51 824 753 556'), 'Xero quote draft missing GST/ABN');
  },

  'SAL-05': async h => {
    await h.open('#/quotebook');
    await h.see('expired quote'); await h.see('Q-1002 v1');
    await h.go('#/quotev/Q-1002-v1');
    await h.see('can no longer be accepted');
    h.assert(!(await h.page.locator('#view [data-act="q-accept"]').count()), 'expired quote still offers "Customer accepted"');
    let s = await h.state();
    h.assert(M(s).quotes.find(q => q.id === 'Q-1002-v1').status === 'sent' && !M(s).quotes.find(q => q.id === 'Q-1002-v1').jobId, 'expired quote was accepted');
    await h.act('q-revise');
    s = await h.state();
    const v2 = M(s).quotes.find(q => q.id === 'Q-1002-v2');
    h.assert(v2 && v2.status === 'draft' && M(s).quotes.find(q => q.id === 'Q-1002-v1').status === 'superseded', 'revision did not create v2 and supersede v1');
    await h.see('Q-1002 v2');
    await h.act('q-send'); await h.act('q-accept');
    s = await h.state();
    const q2 = M(s).quotes.find(q => q.id === 'Q-1002-v2');
    const exp = new Date(q2.expires + 'T00:00') - new Date(new Date().toISOString().slice(0, 10) + 'T00:00');
    h.assert(Math.round(exp / 86400000) === 30, 'new version does not expire in 30 days');
    h.assert(q2.status === 'accepted' && s.jobs.some(j => j.id === q2.jobId && j.stage === 'quoted'), 'accepted v2 did not create a job');
    await h.go('#/quotev/Q-1002-v1'); await h.see('superseded');
  },

  'OPS-05': async h => {
    await h.open('#/jobcost/J-2002');
    await h.act('use-parts'); await h.submit({ loc: 'WH', sku: 'UPR-3000', qty: 1 });
    await h.act('cost-add'); await h.submit({ kind: 'subs', text: 'Labour hire: second inspector half day', amount: '300' });
    const jc = await jobCost(h, 'J-2002');
    const labour = await h.page.evaluate(() => Math.round(Number(window.RV.api.people?.labourCents?.('J-2002')) || 0));
    h.assert(jc.revenue === 120000 && jc.parts === 18500 && jc.subs === 30000 && jc.labour === labour, `cost parts wrong: ${JSON.stringify(jc)}`);
    h.assert(jc.margin === 120000 - labour - 18500 - 30000, 'margin wrong');
    h.assert(Math.abs(jc.marginPct - (jc.margin / 120000 * 100)) < 0.1, 'margin % wrong');
    const fmt = c => (c / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
    await h.see(fmt(jc.margin));
    await h.go('#/jobcost');
    await h.see('J-2002');
  },

  'FIN-02': async h => {
    await h.open('#/job/J-2003');
    await h.act('job-approve'); await h.act('job-invoice');
    await h.go('#/ar');
    const card = async label => h.page.locator(`#view [data-bucket="${label}"]`).innerText();
    h.assert((await card('Current')).includes('3 invoices'), 'current bucket wrong (2 Xero + new CRM invoice)');
    h.assert((await card('1–30 days')).includes('1 invoice'), '1–30 bucket wrong');
    h.assert((await card('31–60 days')).includes('1 invoice'), '31–60 bucket wrong');
    h.assert((await card('61–90 days')).includes('1 invoice'), '61–90 bucket wrong');
    h.assert((await card('90+ days')).includes('1 invoice') && (await card('90+ days')).includes('$4,532.00'), '90+ bucket wrong (INV-0291 $4,120 + 10% GST)');
    // NZ invoice carries 15% GST: $2,380 + 15% = $2,737.00
    h.assert((await card('31–60 days')).includes('$2,737.00'), 'NZ GST not applied in ageing');
    const s = await h.state();
    await h.see(s.jobs.find(j => j.id === 'J-2003').invoice.id);
    await h.act('inv-paid', '[data-id="INV-0295"]');
    h.assert((await card('61–90 days')).includes('0 invoices'), 'paid invoice still aged');
  },

  'FIN-03': async h => {
    await h.open('#/ar');
    await h.act('dun-draft', '[data-id="INV-0301"]');
    await h.act('dun-draft', '[data-id="INV-0301"]');
    await h.act('dun-draft', '[data-id="INV-0291"]');
    let s = await h.state();
    const mine = s.outbox.filter(o => o.ref === 'INV-0301' && o.channel === 'Outlook');
    h.assert(mine.length === 2 && mine.some(o => o.kind === 'Overdue reminder (polite)') && mine.some(o => o.kind === 'Overdue reminder (firm)'), 'polite then firm reminders not drafted');
    h.assert(mine.every(o => o.status === 'Draft (not sent)' && o.to === 'priya@harbourline.example'), 'reminders not Outlook drafts to the customer');
    h.assert(s.outbox.some(o => o.ref === 'INV-0291' && o.kind === 'Overdue reminder (final)' && /Final notice/.test(o.subject)), 'no final notice for 90+ invoice with 2 earlier reminders');
    h.assert(!s.outbox.some(o => o.ref === 'INV-0304' && /reminder/i.test(o.kind)), 'reminder drafted for an invoice not yet due');
    await h.act('dun-all');
    s = await h.state();
    const run = s.outbox.filter(o => /Overdue reminder/.test(o.kind));
    h.assert(run.some(o => o.ref === 'INV-0295') && run.some(o => o.ref === 'INV-0298') && run.filter(o => o.ref === 'INV-0301').length === 2, 'bulk run should draft for overdue invoices not reminded this week only');
    await h.see('firm ·');
  },

  'FIN-04': async h => {
    await h.open('#/customer/C-001');
    await h.act('new-site'); await h.submit({ name: 'Geelong cross-dock', address: '1 Sample Rd, Geelong VIC 3220', runs: 1, bays: 2 });
    await h.go('#/xero');
    await h.see('Fleetcare Vehicle Services'); await h.see('NZ-WKO'); await h.see('Unmapped sites'); await h.see('Tracking category: Region');
    let s = await h.state();
    const site = s.sites.find(x => x.name === 'Geelong cross-dock');
    await h.act('xero-region', `[data-id="${site.id}"]`); await h.submit({ region: 'AU-VIC' });
    await h.act('xero-sync');
    s = await h.state();
    const L = M(s).xero.linked;
    h.assert(L['SUP-04'] && L['C-005'] && L.ROWSPACER && L['NZ-WKO'] && L['AU-VIC'], 'sync did not create missing contacts/items/regions');
    h.assert(M(s).regionMap[site.id] === 'AU-VIC', 'region mapping not saved');
    h.assert(M(s).xero.log[0].ok && /created 3 contact/.test(M(s).xero.log[0].text), `sync log wrong: ${M(s).xero.log[0].text}`);
    h.assert(s.outbox.some(o => o.channel === 'Xero' && o.kind === 'Sync (simulated)'), 'no simulated sync in outbox');
    await h.see('created 3 contact');
    h.assert(!(await h.view()).includes('will create'), 'items still waiting after sync');
  },

  'FIN-05': async h => {
    await h.open('#/cashflow');
    h.assert(await h.page.locator('#cf-table thead th').count() === 14, 'not 13 weekly columns');
    const cell = (row, col) => h.page.locator(`#cf-table tbody tr:nth-child(${row}) td:nth-child(${col + 1})`).innerText();
    const num = t => Number(t.replace(/[^0-9.-]/g, '')) * (t.trim().startsWith('-') ? 1 : 1);
    const in1 = num(await cell(2, 1));
    h.assert(in1 > 0 && (await cell(4, 1)).includes('14,560'), 'week 1 receivables/payroll missing');
    await h.see('Bills out'); await h.see('BAS / GST');
    // Paying an overdue invoice removes it from expected receipts.
    await h.go('#/ar'); await h.act('inv-paid', '[data-id="INV-0291"]');
    await h.go('#/cashflow');
    const in1b = num(await cell(2, 1));
    h.assert(Math.round((in1 - in1b) * 100) === 453200, `paying INV-0291 should drop week 1 receipts by $4,532 (was ${in1}, now ${in1b})`);
    await h.act('cash-settings'); await h.submit({ opening: 0, payroll: 20000 });
    await h.see('Cash goes negative');
    h.assert((await cell(4, 5)).includes('20,000'), 'payroll setting not applied');
  },

  'FIN-06': async h => {
    await h.open('#/profit');
    await h.see('J-1987');
    await h.act('profit-by', '[data-by="region"]');
    await h.see('AU-QLD'); await h.see('NZ-CAN');
    const before = await jobCost(h, 'J-2004');
    const rowText = () => h.page.locator('#view tr[data-row="AU-NSW"]').innerText();
    const r0 = await rowText();
    await h.go('#/jobcost/J-2004');
    await h.act('cost-add'); await h.submit({ kind: 'other', text: 'Disposal of damaged beam', amount: '150' });
    await h.go('#/profit');
    h.assert((await h.page.locator('#view .btn.primary[data-act="profit-by"]').innerText()) === 'By region', 'tab not kept');
    const r1 = await rowText();
    h.assert(r0 !== r1, 'region profit did not change after adding a cost');
    const after = await jobCost(h, 'J-2004');
    h.assert(after.margin === before.margin - 15000, 'job margin not reduced by the cost');
    await h.act('profit-by', '[data-by="customer"]');
    await h.see('Banksia Hardware Distribution'); await h.see('Harbourline Logistics Pty Ltd');
  },

  'SUB-02': async h => {
    await h.open('#/sub-onboarding');
    await h.see('Hunter Valley Rack Co'); await h.see('fails the ABN checksum');
    await h.act('onb-activate', '[data-id="SC-05"]');
    let s = await h.state();
    h.assert(s.subcontractors.find(x => x.id === 'SC-05').active === false, 'activated without documents');
    h.assert((await h.toastText()).includes('SWMS'), 'activation block does not list the missing items');
    // Cannot be assigned while pending.
    const rid = await repairReadyToAssign(h, 0);
    await h.act('repair-assign'); await h.submit({ sub: 'SC-05' });
    s = await h.state(); h.assert(!s.jobs.find(j => j.id === rid).subcontractorId, 'pending subcontractor was assigned');
    await h.page.locator('#modal button[value="cancel"]').click();
    // Fix the documents one by one: still blocked until all four.
    await h.go('#/sub-onboarding');
    await h.act('onb-edit', '[data-id="SC-05"]'); await h.submit({ taxId: '33 912 296 510', swms: true, agreement: false });
    await h.act('onb-activate', '[data-id="SC-05"]');
    s = await h.state(); h.assert(s.subcontractors.find(x => x.id === 'SC-05').active === false, 'activated without a signed agreement');
    await h.act('onb-edit', '[data-id="SC-05"]'); await h.submit({ agreement: true, signer: 'Kate Moss, 20 Dec 2026' });
    await h.act('onb-activate', '[data-id="SC-05"]');
    s = await h.state(); h.assert(s.subcontractors.find(x => x.id === 'SC-05').active === true, 'not activated with all four documents');
    await h.go(`#/job/${rid}`);
    await h.act('repair-assign'); await h.submit({ sub: 'SC-05' });
    s = await h.state(); h.assert(s.jobs.find(j => j.id === rid).subcontractorId === 'SC-05', 'activated subcontractor could not be assigned');
  },

  'SUB-03': async h => {
    await h.open('#/actions');
    const r1 = await repairReadyToAssign(h, 0);
    await h.act('repair-assign'); await h.submit({ sub: 'SC-01' });
    const r2 = await repairReadyToAssign(h, 0);
    await h.act('repair-assign'); await h.submit({ sub: 'SC-01' });
    let s = await h.state();
    const w1 = M(s).workOrders.find(w => w.jobId === r1), w2 = M(s).workOrders.find(w => w.jobId === r2);
    h.assert(w1?.status === 'offered' && w2?.status === 'offered', 'work orders not offered to the subcontractor');
    await h.role('sub'); await h.go('#/sub-work');
    await h.see('My work orders');
    await h.act('wo-decline', `[data-id="${w2.id}"]`); await h.submit({ why: 'Crew on another site that week' });
    await h.act('wo-accept', `[data-id="${w1.id}"]`);
    await h.act('wo-complete', `[data-id="${w1.id}"]`); await h.submit();
    s = await h.state();
    h.assert(M(s).workOrders.find(w => w.id === w1.id).status === 'completed' && s.jobs.find(j => j.id === r1).stage === 'completed', 'accepted work order not completed');
    const j2 = s.jobs.find(j => j.id === r2);
    h.assert(M(s).workOrders.find(w => w.id === w2.id).status === 'declined' && j2.stage === 'customer approved' && !j2.subcontractorId, 'decline did not hand the job back for reassignment');
    const t = await h.view();
    h.assert(!t.includes('Queensland Rack Services') && !t.includes('WO-501'), 'portal shows another subcontractor\'s work');
  },

  'SUB-04': async h => {
    await h.open('#/actions');
    const rid = await repairReadyToAssign(h, 0);
    await h.act('repair-assign'); await h.submit({ sub: 'SC-01' });
    let s = await h.state();
    const w = M(s).workOrders.find(x => x.jobId === rid);
    await h.role('sub'); await h.go('#/sub-work');
    await h.act('wo-accept', `[data-id="${w.id}"]`);
    await h.act('wo-complete', `[data-id="${w.id}"]`); await h.submit();
    await h.act('wo-bill', `[data-id="${w.id}"]`); await h.submit({ ref: 'SF-2291', amount: (w.valueCents / 100).toFixed(2), gst: true });
    s = await h.state();
    const b = M(s).bills.find(x => x.woId === w.id);
    h.assert(b && b.status === 'submitted' && b.cents === w.valueCents && b.gstCents === Math.round(w.valueCents * 0.1), 'sub bill not recorded against the work order');
    await h.role('owner'); await h.go('#/bills');
    await h.see('SF-2291');
    await h.act('bill-approve', `[data-id="${b.id}"]`);
    s = await h.state();
    h.assert(M(s).bills.find(x => x.id === b.id).status === 'approved', 'sub bill not approved');
    const ob = s.outbox.find(o => o.channel === 'Xero' && o.kind === 'Bill draft (ACCPAY)' && o.ref === b.id);
    h.assert(ob && ob.body.includes(w.id) && ob.body.includes('320 Subcontractors'), 'no Xero bill for the sub');
    const jc = await jobCost(h, rid);
    h.assert(jc.subs === w.valueCents, 'sub bill not added to job cost');
  },

  'SUB-05': async h => {
    await h.open('#/sub-scorecard');
    const row = () => h.page.locator('#view tr[data-sub="SC-01"]');
    let t = await row().innerText();
    h.assert(t.includes('67%') && t.includes('4.7 / 5'), `seeded scorecard wrong: ${t}`);
    h.assert((await row().locator('[data-k="callbacks"]').innerText()).trim() === '1', 'callbacks wrong');
    // New work: complete on time, rate 3, then record a callback.
    const rid = await repairReadyToAssign(h, 0);
    await h.act('repair-assign'); await h.submit({ sub: 'SC-01' });
    let s = await h.state(); const w = M(s).workOrders.find(x => x.jobId === rid);
    await h.role('sub'); await h.go('#/sub-work');
    await h.act('wo-accept', `[data-id="${w.id}"]`); await h.act('wo-complete', `[data-id="${w.id}"]`); await h.submit();
    await h.role('owner'); await h.go('#/sub-work');
    await h.act('wo-rate', `[data-id="${w.id}"]`); await h.submit({ rating: '3' });
    await h.act('wo-callback', `[data-id="${w.id}"]`); await h.submit({ why: 'Beam lock missing' });
    await h.go('#/sub-scorecard');
    t = await row().innerText();
    h.assert(t.includes('75%') && t.includes('4.3 / 5'), `scorecard not updated: ${t}`);
    h.assert((await row().locator('[data-k="callbacks"]').innerText()).trim() === '2', 'callback not counted');
  },
};
