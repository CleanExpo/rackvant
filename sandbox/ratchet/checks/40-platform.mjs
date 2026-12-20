// Checks for the platform module: automations, search, audit, notifications, import, privacy,
// support cases (SLA), NPS feedback and the document vault. Each drives the UI like a person would.
const newLead = async (h, company, email) => {
  await h.go('#/leads'); await h.act('new-lead');
  await h.submit({ company, name: 'Test Person', email, location: 'Geelong VIC 3220, Australia' });
  const s = await h.state(); const l = s.leads.find(x => x.company === company);
  h.assert(l, `lead ${company} not created`); return l;
};

export default {
  'PLT-01': async h => {
    await h.open('#/automations');
    await h.see('Tell the office about every new enquiry');
    // Switch the new-lead rule off: a new lead must not trigger it.
    await h.act('plt-rule-toggle', '[data-id="R-1"]');
    let s = await h.state(); h.assert(!s.plt.rules.find(r => r.id === 'R-1').on, 'rule did not switch off');
    const off = await newLead(h, 'Rule Off Pty Ltd', 'off@ruleoff.example');
    s = await h.state();
    h.assert(!s.plt.runs.some(r => r.ruleId === 'R-1' && r.ref === off.id), 'disabled rule still ran');
    h.assert(!s.plt.notes.some(n => n.source === 'rule R-1' && n.text.includes('Rule Off Pty Ltd')), 'disabled rule still notified');
    // Back on: the next lead runs it, records history and notifies the office.
    await h.go('#/automations'); await h.act('plt-rule-toggle', '[data-id="R-1"]');
    const on = await newLead(h, 'Rule On Pty Ltd', 'on@ruleon.example');
    s = await h.state();
    const run = s.plt.runs.find(r => r.ruleId === 'R-1' && r.ref === on.id);
    h.assert(run && run.outcome === 'done' && run.event === 'lead:new' && !run.test, 'no real run recorded for R-1');
    h.assert(s.plt.notes.some(n => n.role === 'office' && n.source === 'rule R-1' && n.text.includes('Rule On Pty Ltd') && !n.read), 'office not notified by rule');
    // Test rule is a dry run: recorded as a test, sends nothing.
    await h.go('#/automations');
    const notesBefore = s.plt.notes.length, outBefore = s.outbox.length;
    await h.act('plt-rule-test', '[data-id="R-2"]');
    s = await h.state();
    h.assert(s.plt.runs[0].ruleId === 'R-2' && s.plt.runs[0].test, 'test run not recorded');
    h.assert(s.plt.notes.length === notesBefore && s.outbox.length === outBefore, 'test run had side effects');
    // A rule built in the UI with a condition, fired by real work in Xero.
    await h.act('plt-rule-new');
    await h.submit({ name: 'Tell accounts about NZ payments', trigger: 'invoice:paid', cond: 'country', condValue: 'NZ', action: 'slack', target: '#accounts', message: 'Paid: {label}' });
    s = await h.state(); const mine = s.plt.rules.find(r => r.name === 'Tell accounts about NZ payments');
    h.assert(mine && mine.on, 'new rule not saved');
    await h.go('#/job/J-2003'); await h.act('job-approve'); await h.act('job-invoice'); await h.act('job-paid');
    s = await h.state();
    h.assert(s.outbox.some(o => o.channel === 'Slack' && o.to === '#accounts' && o.ref === 'J-2003'), 'new rule did not post to Slack');
    h.assert(s.plt.runs.some(r => r.ruleId === mine.id && r.event === 'invoice:paid' && r.outcome === 'done'), 'new rule run not in history');
    h.assert(s.plt.runs.some(r => r.ruleId === 'R-5' && r.ref === 'J-2003' && r.outcome === 'skipped'), 'condition (invoice over $2,000) not evaluated');
    h.assert(!s.plt.runs.some(r => r.ruleId === 'R-11'), 'switched-off rule R-11 ran');
    await h.go('#/automations'); await h.see('Tell accounts about NZ payments');
    h.assert((await h.view()).includes('invoice:paid'), 'run history not shown');
  },

  'PLT-02': async h => {
    await h.open('#/dashboard');
    await h.page.keyboard.press('/');
    h.assert(await h.page.evaluate(() => document.activeElement?.id) === 'plt-side-q', "'/' did not focus search");
    await h.page.keyboard.type('port botany'); await h.page.keyboard.press('Enter'); await h.page.waitForTimeout(100);
    h.assert(h.page.url().includes('#/search/port'), 'search view not opened');
    await h.see('Port Botany DC');
    let t = await h.view();
    h.assert(t.includes('J-2002') && /Site/.test(t) && /Job/.test(t), 'site and job not both found');
    // Live search box in the view: contacts, assets, subcontractors and provider records (support cases).
    for (const [q, want] of [['priya', 'Harbourline Logistics Pty Ltd'], ['RV-ECK1-R02-B05', 'RV-ECK1-R02-B05'], ['steelfix', 'Steelfix Racking Repairs'], ['fresh food', 'Fresh Food Co'], ['freezer bay repair', 'CS-102']]) {
      await h.page.fill('#plt-q', q); await h.page.waitForTimeout(80);
      h.assert((await h.view()).includes(want), `search "${q}" missed ${want}`);
    }
    h.assert(await h.page.evaluate(() => document.activeElement?.id) === 'plt-q', 'search box lost focus while typing');
    await h.page.fill('#plt-q', 'port botany'); await h.page.waitForTimeout(80);
    await h.page.locator('#view a.plt-res', { hasText: 'Port Botany DC' }).first().click(); await h.page.waitForTimeout(80);
    h.assert(h.page.url().endsWith('#/site/S-001'), 'result did not open the site');
  },

  'PLT-03': async h => {
    await h.open('#/lead/L-1001');
    await h.act('lead-stage', '[data-stage="contacted"]');
    await h.role('office');
    await h.go('#/lead/L-1004'); await h.act('lead-stage', '[data-stage="contacted"]');
    const s = await h.state();
    h.assert(s.plt.audit.some(a => a.who === 'Office admin' && a.ref === 'L-1004' && /Metro Furniture/.test(a.what)), 'office change not audited');
    h.assert(s.plt.audit.some(a => a.who === 'Mario (owner)' && a.ref === 'L-1001'), 'owner change not audited');
    await h.go('#/audit');
    await h.page.selectOption('#plt-aud-who', 'Office admin'); await h.page.waitForTimeout(80);
    let t = await h.view();
    h.assert(t.includes('Metro Furniture') && !t.includes('Lead contacted: Fresh Food Co'), 'person filter wrong');
    await h.page.selectOption('#plt-aud-who', ''); await h.page.waitForTimeout(50);
    await h.page.fill('#plt-aud-ref', 'L-1001'); await h.page.waitForTimeout(80);
    t = await h.view();
    h.assert(t.includes('Lead contacted: Fresh Food Co') && t.includes('Mario (owner)') && !t.includes('Metro Furniture'), 'record filter wrong');
    await h.act('plt-audit-clear');
    await h.page.fill('#plt-aud-q', 'metro furniture'); await h.page.waitForTimeout(80);
    t = await h.view();
    h.assert(t.includes('Lead contacted: Metro Furniture Group') && !t.includes('Fresh Food Co'), 'text filter wrong');
  },

  'PLT-04': async h => {
    await h.open('#/leads');
    await newLead(h, 'Bell Test Pty Ltd', 'bell@belltest.example');
    let s = await h.state();
    const n = s.plt.notes.find(x => x.role === 'office' && x.text.includes('Bell Test Pty Ltd'));
    h.assert(n && !n.read, 'no unread office notification');
    const officeUnread = s.plt.notes.filter(x => x.role === 'office' && !x.read).length;
    const ownerUnread = s.plt.notes.filter(x => x.role === 'owner' && !x.read).length;
    // Owner sees per-person unread counts.
    await h.go('#/notifications');
    h.assert(await h.page.locator(`#view [data-unread="office"]`).innerText() === String(officeUnread), 'per-role count wrong');
    h.assert(await h.page.locator('#nav a[href="#/notifications"] .count').innerText() === String(ownerUnread), 'owner bell count wrong');
    // Office logs in and sees its own inbox and badge.
    await h.role('office'); await h.go('#/notifications');
    await h.see('Bell Test Pty Ltd');
    h.assert(await h.page.locator('#nav a[href="#/notifications"] .count').innerText() === String(officeUnread), 'office bell count wrong');
    await h.act('plt-note-read', `[data-id="${n.id}"]`);
    s = await h.state();
    h.assert(s.plt.notes.find(x => x.id === n.id).read, 'not marked read');
    const after = officeUnread - 1;
    const badge = await h.page.locator('#nav a[href="#/notifications"] .count').count() ? await h.page.locator('#nav a[href="#/notifications"] .count').innerText() : '0';
    h.assert(badge === String(after), `badge did not drop (${badge} vs ${after})`);
    await h.act('plt-note-all');
    s = await h.state();
    h.assert(!s.plt.notes.some(x => x.role === 'office' && !x.read), 'mark all read failed');
    h.assert(s.plt.notes.filter(x => x.role === 'owner' && !x.read).length === ownerUnread, "marking office read touched the owner's inbox");
  },

  'PLT-05': async h => {
    await h.open('#/import');
    await h.page.fill('#plt-csv', 'company,country,contact\nNo Email Co,AU,Pat');
    await h.act('plt-import-check'); await h.see('Missing required column');
    const csv = [
      'company,country,abn,nzbn,industry,contact,email,phone,role',
      'Coastal Cold Chain Pty Ltd,AU,53 004 085 616,,Cold storage,Nadia Faulkner,nadia@coastalcold.example,0400 555 101,WHS manager',
      'Coastal Cold Chain Pty Ltd,AU,53 004 085 616,,Cold storage,Ivan Petrov,ivan@coastalcold.example,,Supervisor',
      'Taranaki Timber Ltd,NZ,,9429045551239,Building merchants,Hemi Walker,hemi@taranakitimber.example,,Yard manager',
      'Broken ABN Traders,AU,12 345 678 901,,Retail,Sue Grant,sue@brokenabn.example,,Owner',
      'No At Sign Logistics,AU,49 093 669 660,,3PL,Raj Patel,raj.noatsign.example,,Ops',
      'Short NZBN Ltd,NZ,,942904100200,Cold storage,Mere Smith,mere@shortnzbn.example,,Manager',
      'Harbourline Logistics Pty Ltd,AU,51 824 753 556,,3PL,Priya Natarajan,priya@harbourline.example,,WHS lead',
      'Copycat Pty Ltd,AU,,,Retail,Nadia Again,NADIA@coastalcold.example,,Buyer',
    ].join('\n');
    await h.page.fill('#plt-csv', csv);
    await h.act('plt-import-check');
    const t = await h.view();
    for (const m of ['fails the ATO checksum', 'not a valid address', 'must be 13 digits', 'already a contact in the CRM', 'same email as row 2', '3 ready', '5 with errors']) h.assert(t.includes(m), `missing validation: ${m}`);
    const before = (await h.state()).customers.length;
    await h.act('plt-import-go');
    const s = await h.state();
    h.assert(s.customers.length === before + 2, `expected 2 new customers, got ${s.customers.length - before}`);
    const cc = s.customers.find(c => c.name === 'Coastal Cold Chain Pty Ltd');
    h.assert(cc && cc.contacts.length === 2 && cc.abn === '53 004 085 616' && cc.country === 'AU', 'AU customer/contacts wrong');
    h.assert(s.customers.find(c => c.name === 'Taranaki Timber Ltd')?.nzbn === '9429045551239', 'NZ customer wrong');
    for (const bad of ['Broken ABN Traders', 'No At Sign Logistics', 'Short NZBN Ltd', 'Copycat Pty Ltd']) h.assert(!s.customers.some(c => c.name === bad), `${bad} imported`);
    h.assert(s.customers.find(c => c.id === 'C-001').contacts.length === 2, 'duplicate contact added to existing customer');
    await h.go('#/customers'); await h.see('Coastal Cold Chain Pty Ltd');
  },

  'PLT-06': async h => {
    await h.open('#/privacy');
    await h.page.fill('#plt-priv-email', 'grace@freshfoodco.example');
    await h.act('plt-priv-find');
    const json = await h.page.locator('#plt-priv-json').innerText();
    const data = JSON.parse(json);
    h.assert(data.leads.length === 1 && data.leads[0].company === 'Fresh Food Co' && data.emailsAndMessages && data.activity, 'export preview incomplete');
    const [dl] = await Promise.all([h.page.waitForEvent('download'), h.act('plt-priv-download')]);
    h.assert(/\.json$/.test(dl.suggestedFilename()), 'no JSON download');
    await h.act('plt-priv-erase');
    await h.submit({ reason: 'Asked by email to delete all her details', jurisdiction: 'AU', confirm: true });
    let s = await h.state();
    const l = s.leads.find(x => x.id === 'L-1001');
    h.assert(l.name === 'Erased person' && !l.email.includes('grace'), 'lead not anonymised');
    const blob = JSON.stringify(s);
    h.assert(!blob.includes('grace@freshfoodco.example') && !blob.includes('Grace Fulton'), 'personal data still held somewhere');
    h.assert(s.plt.privacy[0].type === 'Erasure' && s.plt.privacy[0].reason.includes('Asked by email'), 'request not recorded with reason');
    h.assert(s.plt.audit.some(a => a.kind === 'privacy' && a.what.includes(s.plt.privacy[0].id)), 'erasure not audited');
    // A customer contact with a paid tax invoice: anonymise the person, keep the invoice.
    await h.page.fill('#plt-priv-email', 'priya@harbourline.example');
    await h.act('plt-priv-find');
    await h.see('Must be kept'); await h.see('XI-0377');
    await h.act('plt-priv-erase');
    await h.submit({ reason: 'Left Harbourline; asked to be removed', jurisdiction: 'AU', confirm: true });
    s = await h.state();
    h.assert(s.jobs.find(j => j.id === 'J-2004').invoice?.id === 'XI-0377', 'tax invoice was deleted');
    h.assert(!s.customers.find(c => c.id === 'C-001').contacts.some(p => p.email === 'priya@harbourline.example'), 'contact not anonymised');
    h.assert(s.plt.privacy[0].kept.some(k => /XI-0377/.test(k) && /5 years/.test(k)), 'retention not explained');
    await h.see('kept until');
  },

  'SVC-02': async h => {
    // Customer raises an urgent request in the portal: 4-hour clock.
    await h.open('#/cases', 'customer');
    h.assert(!(await h.view()).includes('freezer bay repair'), 'customer sees another customer\'s case');
    await h.act('plt-case-new');
    await h.submit({ site: 'S-001', subject: 'Upright hit in Run B', detail: 'Forklift hit an upright, bay offloaded.', priority: 'urgent' });
    let s = await h.state();
    const cc = s.plt.cases.find(c => c.subject === 'Upright hit in Run B');
    h.assert(cc && cc.customerId === 'C-001' && cc.channel === 'Customer portal', 'portal case not created');
    h.assert(new Date(cc.dueAt) - new Date(cc.createdAt) === 4 * 3600000, 'urgent SLA is not 4 hours');
    await h.see('left');
    // Office logs a phone call from 5 hours ago as urgent: breached at once, flagged and escalated.
    await h.role('office'); await h.go('#/cases'); await h.act('plt-case-new');
    const fiveAgo = await h.page.evaluate(() => { const d = new Date(Date.now() - 5 * 3600000); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
    await h.submit({ customer: 'C-003', subject: 'Leaning upright in aisle 4', priority: 'urgent', channel: 'Phone', received: fiveAgo });
    s = await h.state();
    const br = s.plt.cases.find(c => c.subject === 'Leaning upright in aisle 4');
    h.assert(br && br.breachedAt, 'breach not flagged');
    h.assert(s.plt.notes.some(n => n.role === 'owner' && n.ref === br.id && /SLA breached/.test(n.text)), 'owner not alerted by case:breach');
    h.assert(s.outbox.some(o => o.channel === 'Slack' && o.to === '#service' && o.ref === br.id), 'no Slack breach post');
    h.assert(s.plt.audit.some(a => a.ref === br.id && a.events.includes('case:breach')), 'case:breach event not seen');
    await h.see('BREACHED');
    // High priority received last Friday 4 pm is due Monday 4 pm (1 business day, weekend skipped).
    await h.go('#/cases'); await h.act('plt-case-new');
    const fri = await h.page.evaluate(() => { const d = new Date(); d.setHours(16, 0, 0, 0); while (d.getDay() !== 5 || d > new Date()) d.setDate(d.getDate() - 1); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
    await h.submit({ customer: 'C-004', subject: 'Need SWMS before Monday', priority: 'high', channel: 'Email', received: fri });
    s = await h.state();
    const hi = s.plt.cases.find(c => c.subject === 'Need SWMS before Monday');
    const due = await h.page.evaluate(x => { const d = new Date(x); return [d.getDay(), d.getHours()]; }, hi.dueAt);
    h.assert(due[0] === 1 && due[1] === 16, `high SLA due ${due} not Monday 16:00`);
    // Resolve the breached case.
    await h.go(`#/case/${br.id}`); await h.act('plt-case-resolve'); await h.submit({ text: 'Bay offloaded and isolated; repair quoted.' });
    s = await h.state();
    h.assert(s.plt.cases.find(c => c.id === br.id).status === 'resolved', 'not resolved');
    await h.see('resolved late');
  },

  'SVC-03': async h => {
    await h.open('#/job/J-2003');
    await h.act('job-approve');
    let s = await h.state();
    const sv = s.plt.surveys.find(x => x.jobId === 'J-2003');
    h.assert(sv && sv.score === null && sv.customerId === 'C-002', 'no survey after approval');
    h.assert(s.outbox.some(o => o.channel === 'Outlook' && o.ref === 'J-2003' && /How did we go/.test(o.subject) && o.to === 'aroha@southerncold.example' && o.status === 'Draft (not sent)'), 'survey email not drafted');
    // Harbourline answers its own pending survey in the portal with a low score.
    await h.role('customer'); await h.go('#/feedback');
    let t = await h.view();
    h.assert(t.includes('J-2004') && !t.includes('J-2003'), 'customer survey list not scoped');
    await h.act('plt-nps-answer', '[data-id="NPS-5"]');
    await h.submit({ score: '3', comment: 'Report arrived late and the invoice was wrong.' });
    s = await h.state();
    const a = s.plt.surveys.find(x => x.id === 'NPS-5');
    h.assert(a.score === 3 && a.answeredAt, 'answer not saved');
    h.assert(s.plt.audit.some(x => x.events.includes('feedback:low') || /feedback:low/.test(x.what)), 'no feedback:low event');
    const fu = s.plt.cases.find(c => /Follow up low feedback/.test(c.subject) && c.customerId === 'C-001');
    h.assert(fu && fu.priority === 'high', 'low score did not open a follow-up case');
    // NPS report reflects the answer.
    await h.role('owner'); await h.go('#/feedback');
    const answered = s.plt.surveys.filter(x => x.score != null);
    const expect = Math.round(100 * (answered.filter(x => x.score >= 9).length - answered.filter(x => x.score <= 6).length) / answered.length);
    h.assert(await h.page.locator('#plt-nps').innerText() === String(expect), 'NPS report wrong');
    await h.see('Report arrived late');
  },

  'SVC-04': async h => {
    await h.open('#/docs');
    await h.act('plt-doc-add');
    await h.submit({ customer: 'C-001', site: 'S-001', type: 'SWMS', expires: '2027-06-30', name: 'SWMS: replace upright Run B', file: 'swms-run-b.pdf', shared: true });
    await h.act('plt-doc-add');
    await h.submit({ customer: 'C-002', site: 'S-003', type: 'Certificate', expires: '', name: 'Southern freezer load certificate', file: 'cert.pdf', shared: true });
    let s = await h.state();
    const d = s.plt.docs.find(x => x.name === 'SWMS: replace upright Run B');
    h.assert(d && d.type === 'SWMS' && d.siteId === 'S-001' && d.expires === '2027-06-30', 'document not stored with type/site/expiry');
    await h.see('expiring within 30 days');
    // A site from another customer is refused.
    await h.act('plt-doc-add');
    await h.submit({ customer: 'C-001', site: 'S-003', type: 'Other', name: 'Wrong site doc', file: 'x.pdf' });
    await h.page.locator('#modal button[value="cancel"]').click().catch(() => {});
    s = await h.state(); h.assert(!s.plt.docs.some(x => x.name === 'Wrong site doc'), 'doc saved against another customer\'s site');
    // Approving a report files it in the vault automatically.
    await h.go('#/job/J-2003'); await h.act('job-approve');
    s = await h.state(); h.assert(s.plt.docs.some(x => x.ref === 'J-2003' && x.type === 'Inspection report' && x.customerId === 'C-002'), 'approved report not filed');
    // The customer sees only their own documents.
    await h.role('customer'); await h.go('#/docs');
    const t = await h.view();
    h.assert(t.includes('SWMS: replace upright Run B') && t.includes('public liability certificate'), 'customer cannot see own docs');
    h.assert(!t.includes('Southern freezer load certificate') && !t.includes('freezer store induction') && !t.includes('J-2003'), 'customer sees another customer\'s docs');
  },
};
