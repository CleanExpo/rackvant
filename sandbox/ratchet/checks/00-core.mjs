// Checks for capabilities the original playground already had (baseline).
export default {
  'WEB-01': async h => {
    await h.open();
    await h.page.evaluate(() => { localStorage.setItem('rackvant-sandbox-inbox', JSON.stringify([{ name: 'Zed Test', email: 'zed@x.example', company: 'Zed Freight', location: 'Geelong VIC 3220, Australia', service: 'Racking inspection', at: new Date().toISOString() }])); });
    await h.page.reload(); await h.page.waitForFunction(() => window.RV);
    const s = await h.state();
    const l = s.leads.find(x => x.company === 'Zed Freight');
    h.assert(l && l.stage === 'new', 'lead not created');
    h.assert(s.outbox.some(o => o.ref === l.id && o.kind === 'Auto-reply draft'), 'no auto-reply');
    h.assert(s.outbox.some(o => o.ref === l.id && o.channel === 'Slack'), 'no team alert');
    await h.go('#/leads'); await h.see('Zed Freight');
  },
  'OPS-01': async h => {
    await h.open('#/job/J-2003');
    await h.act('job-invoice').catch(() => {});
    let s = await h.state(); h.assert(!s.jobs.find(j => j.id === 'J-2003').invoice, 'invoiced before approval');
    await h.act('job-approve');
    s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2003').stage === 'approved', 'not approved');
    await h.act('job-invoice');
    s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2003').invoice?.state === 'DRAFT', 'no invoice draft');
  },
  'OPS-02': async h => {
    await h.open('#/asset/RV-ECK1-R02-B05');
    await h.see('RV-ECK1-R02-B05');
    h.assert(await h.page.locator('#view .qr').count() > 0, 'no QR');
    h.assert((await h.view()).toLowerCase().includes('beam connector'), 'no history');
  },
  'OPS-03': async h => {
    await h.open('#/job/J-2002');
    await h.act('job-finding'); await h.submit({ asset: 'RV-PBT1-R03-B01', risk: 'red', description: 'Beam lock missing', samplePhoto: true });
    await h.act('finding-photo', '[data-f="F-2"]').catch(() => {});
    await h.page.evaluate(() => { const j = window.RV.job('J-2002'); j.findings.forEach(f => f.photo ||= '/images/steel-640.webp'); window.RV.save(); window.RV.render(); });
    await h.act('job-submit');
    let s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2002').stage === 'booked', 'submitted without notice');
    const f = s.jobs.find(j => j.id === 'J-2002').findings.find(x => x.risk === 'red');
    await h.act('finding-notice', `[data-f="${f.id}"]`); await h.submit();
    await h.act('job-submit');
    s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2002').stage === 'review', 'not submitted after notice');
  },
  'OPS-04': async h => {
    await h.open('#/actions');
    await h.page.locator('.act-pick').first().check();
    await h.act('repair-from-actions');
    const s = await h.state(); const r = s.jobs.find(j => j.type === 'repair');
    h.assert(r && r.lines.length >= 2, 'no repair quote');
    await h.act('repair-quote'); await h.act('repair-customer-approve');
    await h.act('repair-assign'); await h.submit({ sub: 'SC-01' });
    const s2 = await h.state(); h.assert(s2.jobs.find(j => j.id === r.id).stage === 'scheduled', 'not scheduled with sub');
  },
  'SCH-01': async h => { await h.open('#/calendar'); h.assert(await h.page.locator('#view .cal, #view table').count() > 0, 'no calendar'); await h.see('Port Botany'); },
  'SCH-06': async h => { await h.open('#/reminders'); await h.act('remind'); const s = await h.state(); h.assert(s.outbox.some(o => /inspection due/i.test(o.subject)), 'no reminder draft'); },
  'SUB-01': async h => {
    await h.open('#/actions');
    await h.page.locator('.act-pick').first().check(); await h.act('repair-from-actions');
    await h.act('repair-quote'); await h.act('repair-customer-approve');
    await h.act('repair-assign'); await h.submit({ sub: 'SC-03' });
    const s = await h.state(); h.assert(!s.jobs.find(j => j.type === 'repair').subcontractorId, 'expired sub assigned');
  },
  'SVC-01': async h => {
    await h.open('#/portal', 'customer');
    const t = await h.view();
    h.assert(t.includes('Port Botany') && !t.includes('Christchurch'), 'portal not scoped');
  },
  'FIN-01': async h => {
    await h.open('#/job/J-2003'); await h.act('job-approve'); await h.act('job-invoice');
    const s = await h.state(); const o = s.outbox.find(x => x.kind === 'Invoice draft' && x.ref === 'J-2003');
    h.assert(o, 'no Xero invoice draft');
    h.assert(/TAX INVOICE/.test(o.body) && /(ABN|NZBN)/.test(o.body) && /GST (10|15)%/.test(o.body), 'tax invoice fields (ABN/NZBN + GST) missing');
  },
};
