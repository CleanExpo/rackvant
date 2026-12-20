// Trust checks: tenancy proved adversarially (SEC-01, SEC-02), asset lineage and QR scan (OPS-07),
// retention policy and privacy erasure that leaves no copies behind (CMP-04).
// "Assume breach": each check first creates real cross-tenant data through the UI, then attacks it
// the way a curious customer, subcontractor or narrowly-scoped staff member would (typed URLs,
// search, notifications, hand-crafted buttons) and fails on ANY leak.

const M = s => s.money;

// ---------- shared UI drivers ----------
async function approve(h, jobId) { await h.go(`#/job/${jobId}`); await h.act('job-approve'); }
// Build a repair job from the corrective actions of one inspection job, publish it and approve it as the customer would.
async function repairFrom(h, jobId, customerApproves = true) {
  await h.go('#/actions');
  const box = h.page.locator(`.act-pick[value^="${jobId}|"]`).first();
  await box.check();
  await h.act('repair-from-actions');
  const id = h.page.url().split('/').pop();
  await h.act('repair-quote'); if (customerApproves) await h.act('repair-customer-approve');
  return id;
}
async function assign(h, repairId, sub) { await h.go(`#/job/${repairId}`); await h.act('repair-assign'); await h.submit({ sub }); }
// Click a hand-made button, exactly as someone editing the page in devtools would.
async function forge(h, attrs) {
  await h.page.evaluate(a => { const b = document.createElement('button'); b.id = 'forged'; for (const [k, v] of Object.entries(a)) b.setAttribute(k, v); b.textContent = 'x'; document.querySelector('#view').appendChild(b); }, attrs);
  await h.page.locator('#forged').click(); await h.page.waitForTimeout(80);
  await h.page.evaluate(() => document.querySelector('#forged')?.remove());
}
const modalOpen = h => h.page.locator('#modal[open]').count();
async function closeModal(h) { if (await modalOpen(h)) await h.page.locator('#modal button[value="cancel"]').click(); }
// Type every URL into the address bar (hash route) and report any marker that shows up in the page (view + nav).
// Runs in the page so hundreds of URLs fit in the time budget; each one still goes through the real router.
async function sweep(h, hashes, markers) {
  return h.page.evaluate(async ([hashes, markers]) => {
    const leaks = [];
    for (const hash of hashes) {
      if (location.hash !== hash) await new Promise(ok => { window.addEventListener('hashchange', () => setTimeout(ok, 0), { once: true }); location.hash = hash; });
      const text = document.querySelector('#view').innerText + '\n' + document.querySelector('#nav').innerText;
      for (const m of markers) if (m && text.includes(m)) leaks.push(`${hash} shows "${m}"`);
    }
    return leaks;
  }, [hashes, markers]);
}
const heading = h => h.page.locator('#view h2').first().innerText().catch(() => '');

export default {
  'SEC-01': async h => {
    // --- Set the stage as the owner: real records for another customer (Southern Cold, C-002) ---
    await h.open('#/automations');
    await h.act('plt-rule-new');
    await h.submit({ name: 'Tell the customer their report is ready', trigger: 'job:inspection:approved', cond: 'none', action: 'notify', target: 'customer', message: 'Report {label} approved for {customer}' });
    await approve(h, 'J-2003');                       // C-002 report: docs, survey, corrective actions, customer notification
    const rep = await repairFrom(h, 'J-2003', false);  // C-002 repair quote, waiting for C-002 to approve
    await h.go('#/cases'); await h.act('plt-case-new');
    await h.submit({ customer: 'C-002', subject: 'Freezer bay R02 still isolated', priority: 'high' });
    let s = await h.state();
    h.assert(s.plt.notes.some(n => n.role === 'customer' && n.ref === 'J-2003'), 'setup: rule did not notify the customer role about J-2003');
    const mine = 'C-001';
    const foreignCust = s.customers.filter(c => c.id !== mine);
    const foreignSites = s.sites.filter(x => x.customerId !== mine);
    const foreignJobs = s.jobs.filter(j => j.customerId !== mine);
    const foreignAssets = foreignSites.map(x => s.assets.find(a => a.siteId === x.id)).filter(Boolean);
    const foreignCases = s.plt.cases.filter(c => c.customerId !== mine);
    const foreignLeads = s.leads.filter(l => !/harbourline/i.test(l.company));
    h.assert(foreignJobs.some(j => j.id === rep), 'setup: repair job missing');
    const markers = [
      ...foreignCust.flatMap(c => [c.name, ...c.contacts.map(p => p.email)]),
      ...foreignSites.map(x => x.name), ...foreignJobs.map(j => j.id), ...foreignCases.map(c => c.id),
      ...foreignAssets.map(a => a.id.split('-').slice(0, 2).join('-') + '-'),
      ...s.plt.docs.filter(d => d.customerId !== mine).map(d => d.name),
      ...foreignLeads.slice(0, 6).map(l => l.email),
    ];

    // --- Attack as Priya @ Harbourline ---
    await h.role('customer');
    const views = (await h.page.evaluate(() => Object.keys(window.RV.V))).filter(v => v !== 'sandbox');
    const probes = [];
    for (const v of views) probes.push(`#/${v}`, `#/${v}/C-002`, `#/${v}/${foreignJobs[0].id}`);
    for (const j of foreignJobs) probes.push(`#/job/${j.id}`);
    for (const x of foreignSites) probes.push(`#/site/${x.id}`);
    for (const c of foreignCust) probes.push(`#/customer/${c.id}`, `#/docs/${c.id}`);
    for (const a of foreignAssets) probes.push(`#/asset/${a.id}`, `#/scan/${a.id}`);
    for (const c of foreignCases) probes.push(`#/case/${c.id}`);
    for (const l of foreignLeads.slice(0, 3)) probes.push(`#/lead/${l.id}`);
    for (const q of ['southern', 'aroha', 'CS-10', 'J-20', 'RV-CHC1', 'banksia']) probes.push(`#/search/${q}`);
    probes.push('#/notifications', '#/quotes', '#/docs', '#/cases', '#/feedback', '#/portal');
    const leaks = await sweep(h, probes, markers);
    h.assert(!leaks.length, `customer portal leak (${leaks.length}): ${leaks.slice(0, 5).join('; ')}`);

    // A typed URL for another customer's record is refused openly, not silently.
    await h.go(`#/job/${rep}`);
    await h.see('not shared with your account');
    // The sidebar search box is not offered to customers.
    h.assert(!(await h.page.locator('#plt-side-search').isVisible().catch(() => false)), 'customer can use the staff search box');
    // Bell count only counts what the customer can actually open.
    h.assert(!(await h.page.locator('#nav a[href="#/notifications"] .count').count()) || Number(await h.page.locator('#nav a[href="#/notifications"] .count').innerText()) === 0, 'bell counts another customer\'s notification');

    // Forged buttons: approve another customer's repair, reply on their case, add findings to own booked job.
    await forge(h, { 'data-act': 'repair-customer-approve', 'data-id': rep });
    await forge(h, { 'data-act': 'plt-case-reply', 'data-id': foreignCases[0].id }); await closeModal(h);
    await h.go('#/job/J-2002');
    h.assert(!(await h.page.locator('#view [data-act="job-ack"], #view [data-act="job-finding"], #view [data-act="job-submit"]').count()), 'customer is offered inspector-only buttons on their own job');
    const findingsBefore = s.jobs.find(j => j.id === 'J-2002').findings.length;
    await forge(h, { 'data-act': 'job-finding', 'data-id': 'J-2002' });
    h.assert(!(await modalOpen(h)), 'customer got the add-finding form');
    s = await h.state();
    h.assert(s.jobs.find(j => j.id === rep).stage === 'quoted' && !s.jobs.find(j => j.id === rep).customerApproval, 'customer approved another customer\'s quote');
    h.assert(!s.plt.cases.find(c => c.id === foreignCases[0].id).notes.some(n => /Priya/.test(n.by)), 'customer wrote on another customer\'s case');
    h.assert(s.jobs.find(j => j.id === 'J-2002').findings.length === findingsBefore, 'customer added a finding to an inspection');

    // Positive control: her own records still open, so the guard is not a blanket deny.
    await h.go('#/job/J-2004'); await h.see('J-2004');
    const ownAsset = s.assets.find(a => a.siteId === 'S-001');
    await h.go(`#/scan/${ownAsset.id}`); await h.see(ownAsset.id);
    await h.go('#/case/CS-101'); await h.see('CS-101');
    // Every refusal is on the security audit trail for the owner.
    s = await h.state();
    h.assert(s.plt.audit.some(a => a.kind === 'security' && a.ref === rep && /Priya/.test(a.who)), 'blocked attempt not written to the audit log');
    await h.role('owner'); await h.go('#/security');
    await h.see(rep);
  },

  'SEC-02': async h => {
    // --- Owner sets up: repairs for two different subcontractors ---
    await h.open('#/dashboard');
    await approve(h, 'J-2003');
    const mineRep = await repairFrom(h, 'J-2003');
    await assign(h, mineRep, 'SC-01');
    const otherRep = await repairFrom(h, 'J-2004');
    await assign(h, otherRep, 'SC-02');
    let s = await h.state();
    const otherWo = M(s).workOrders.find(w => w.jobId === otherRep);
    const myWo = M(s).workOrders.find(w => w.jobId === mineRep);
    h.assert(otherWo?.subId === 'SC-02' && myWo?.subId === 'SC-01', 'setup: work orders not created');
    // Headings of money and people pages as the owner sees them.
    const restricted = ['ar', 'bills', 'profit', 'cashflow', 'jobcost', 'pricebook', 'quotebook', 'xero', 'pos', 'suppliers', 'team', 'person/P-01', 'timesheets', 'leave', 'licences', 'training', 'orgchart', 'permissions', 'sub-scorecard', 'sub-onboarding', 'subcontractors', 'customer/C-001', 'customers', 'leads', 'outbox', 'audit', 'privacy', 'search/steelfix', 'dispatch', 'growthplan', 'security'];
    const ownerHead = {};
    for (const r of restricted) { await h.go(`#/${r}`); ownerHead[r] = await heading(h); }

    // --- Attack as Steelfix (SC-01) ---
    await h.role('sub');
    const otherSubMarkers = [...s.subcontractors.filter(x => x.id !== 'SC-01').map(x => x.name), ...M(s).workOrders.filter(w => w.subId !== 'SC-01').map(w => w.id), ...M(s).bills.filter(b => b.subId && b.subId !== 'SC-01').map(b => b.ref || b.id), otherRep, 'J-2004', 'J-2003', 'J-2002', 'J-2001'];
    const leaks = await sweep(h, ['#/sub-work', '#/subportal', '#/notifications', `#/job/${otherRep}`, '#/job/J-2004', '#/job/J-2003', `#/scan/${s.assets.find(a => a.siteId === 'S-002').id}`], otherSubMarkers);
    h.assert(!leaks.length, `subcontractor leak: ${leaks.slice(0, 5).join('; ')}`);
    for (const r of restricted) { await h.go(`#/${r}`); const got = await heading(h); h.assert(got !== ownerHead[r], `subcontractor opened #/${r} ("${got}")`); }
    // Their own job still opens.
    await h.go(`#/job/${mineRep}`); await h.see(mineRep);
    // Forged buttons on the other sub's work order and job.
    await h.go('#/sub-work');
    await forge(h, { 'data-act': 'wo-accept', 'data-id': otherWo.id });
    await forge(h, { 'data-act': 'wo-decline', 'data-id': otherWo.id });
    h.assert(!(await modalOpen(h)), 'decline dialog opened for another subcontractor\'s work order');
    await forge(h, { 'data-act': 'repair-complete', 'data-id': otherRep });
    s = await h.state();
    h.assert(M(s).workOrders.find(w => w.id === otherWo.id).status === 'offered', 'subcontractor changed another subcontractor\'s work order');
    h.assert(s.jobs.find(j => j.id === otherRep).stage === 'scheduled', 'subcontractor completed another subcontractor\'s job');
    h.assert(s.plt.audit.some(a => a.kind === 'security' && /Steelfix/.test(a.who)), 'blocked subcontractor attempt not audited');

    // --- Custom role from the Permissions page: WHS only ---
    await h.role('owner'); await h.go('#/permissions');
    await h.act('role-new'); await h.submit({ label: 'Safety officer', m_whs: true });
    await h.role('r-safety-officer');
    for (const r of [...restricted, 'job/J-2004', 'jobs', 'actions']) { await h.go(`#/${r}`); const got = await heading(h); h.assert(!ownerHead[r] || got !== ownerHead[r], `custom role opened #/${r}`); h.assert(!/J-2004/.test(await h.view()) || r !== 'job/J-2004', 'custom role read a job by URL'); }
    await h.go('#/whs'); await h.see('WHS');
    await forge(h, { 'data-act': 'bill-approve', 'data-id': M(s).bills.find(b => b.status === 'awaiting approval')?.id || 'BILL-3002' });
    await forge(h, { 'data-act': 'job-approve', 'data-id': 'J-2003' });
    s = await h.state();
    h.assert(M(s).bills.find(b => b.id === 'BILL-3002').status === 'awaiting approval', 'custom role approved a bill');
  },

  'OPS-07': async h => {
    await h.open('#/job/J-2003');
    let s = await h.state();
    const j = s.jobs.find(x => x.id === 'J-2003');
    const f = j.findings.find(x => x.risk !== 'green');
    await h.act('job-approve');
    s = await h.state();
    let a = s.assets.find(x => x.id === f.assetId);
    const insp = a.history.find(e => e.jobId === 'J-2003');
    h.assert(insp && insp.kind === 'inspection' && insp.risk === f.risk && insp.inspector === j.inspector && insp.approvedBy === 'Mario (owner)' && insp.photo, `inspection lineage incomplete: ${JSON.stringify(insp)}`);
    const rep = await repairFrom(h, 'J-2003');
    await assign(h, rep, 'SC-01');
    await h.go(`#/job/${rep}`); await h.act('repair-complete');
    s = await h.state();
    a = s.assets.find(x => x.id === f.assetId);
    const fix = a.history.find(e => e.jobId === rep);
    h.assert(fix && fix.kind === 'repair' && fix.risk === 'green' && /Steelfix/.test(fix.by) && fix.sourceJob === 'J-2003', `repair lineage incomplete: ${JSON.stringify(fix)}`);
    h.assert(a.history.indexOf(fix) > a.history.indexOf(insp) && fix.prev === insp.hash, 'repair not chained to the inspection it fixed');
    // Field staff scan the QR tag.
    await h.role('inspector');
    await h.go(`#/scan/${a.id}`);
    h.assert(h.page.url().endsWith(`#/scan/${a.id}`), 'inspector could not open the scan route');
    const t = await h.view();
    for (const want of [a.id, 'J-2003', rep, j.inspector, 'Steelfix', 'Chain verified']) h.assert(t.includes(want), `scan page missing ${want}`);
    h.assert(await h.page.locator('#view .tr-chain img').count() > 0, 'no finding photo on the chain');
    // The office asset page shows the same chain, and the QR tag points at the scan route.
    await h.role('owner'); await h.go(`#/asset/${a.id}`);
    await h.see('Lineage'); await h.see(rep); await h.see(`#/scan/${a.id}`);
    // Tamper-evident: someone edits a history row behind the app's back; the chain says so.
    await h.page.evaluate(id => { const x = window.RV.asset(id); x.history.find(e => e.kind === 'inspection').risk = 'green'; }, a.id);
    await h.go(`#/scan/${a.id}`); await h.go(`#/asset/${a.id}`);
    await h.see('Chain broken');
  },

  'CMP-04': async h => {
    await h.open('#/retention');
    const tbl = await h.view();
    for (const want of ['Tax and accounting records', '5 years', '7 years', 'Employee records', 'Fair Work Regulations 2009', 'WHS incident', 'Privacy Act 1988', 'Tax Administration Act 1994']) h.assert(tbl.includes(want), `retention table missing "${want}"`);
    // Put Priya's details in the audit log, the outbox (email + SMS) and the shared inbox, the way staff work.
    await h.go('#/inbox'); await h.act('inbox-new');
    await h.submit({ from: 'priya@harbourline.example', fromName: 'Priya Natarajan', subject: 'Forklift hit Run B', body: 'Call me on 0400 111 201 or 0400111201. Priya Natarajan, Harbourline' });
    await h.go('#/site/S-001'); await h.act('new-job');           // new Port Botany job: quote, then book (SMS reminder to Priya)
    await h.act('job-quote'); await h.submit();
    await h.act('job-book'); await h.submit();
    await h.go('#/case/CS-101'); await h.act('plt-case-reply'); await h.submit({ text: 'Hi Priya Natarajan, the report is attached. Ring 0400 111 201 if anything is unclear.' });
    let s = await h.state(); let blob = JSON.stringify(s);
    h.assert(blob.includes('0400 111 201') && s.growth.emails.some(e => e.from === 'priya@harbourline.example') && s.plt.audit.some(a => /priya@harbourline/.test(a.what)), 'setup: personal data not spread across audit, outbox and inbox');
    const before = { outbox: s.outbox.length, audit: s.plt.audit.length, emails: s.growth.emails.length, inv: s.jobs.find(j => j.id === 'J-2004').invoice.id };
    await h.go('#/privacy');
    await h.page.fill('#plt-priv-email', 'priya@harbourline.example'); await h.act('plt-priv-find');
    await h.act('plt-priv-erase'); await h.submit({ reason: 'Left Harbourline; asked to be forgotten', jurisdiction: 'AU', confirm: true });
    s = await h.state(); blob = JSON.stringify(s).toLowerCase();
    for (const pii of ['priya@harbourline.example', '0400 111 201', '0400111201', 'priya natarajan']) h.assert(!blob.includes(pii), `"${pii}" still held after erasure`);
    // Retained records are kept, only anonymised.
    h.assert(s.outbox.length === before.outbox && s.growth.emails.length === before.emails && s.plt.audit.length >= before.audit && s.jobs.find(j => j.id === 'J-2004').invoice.id === before.inv, 'records were deleted instead of anonymised');
    const pr = s.plt.privacy[0];
    for (const where of ['Audit log', 'Outbox', 'Shared inbox']) h.assert(pr.anonymised.some(x => x.startsWith(where)), `erasure summary does not mention ${where}`);
    await h.see('Audit log');
    // The retention page shows the erasure against the policy.
    await h.go('#/retention'); await h.see(pr.id);
  },
};
