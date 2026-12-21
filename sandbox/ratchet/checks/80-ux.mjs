// UX checks: role-shaped workspaces (UX-01) and the command palette (UX-02).
// Every step drives the sidebar or the keyboard as a person would; outcomes are read back from the
// page (what is visible, where the route went) and from saved state.

const visibleLinks = h => h.page.locator('#nav a:visible').evaluateAll(as => as.map(a => a.getAttribute('href').slice(2)));
const allLinks = h => h.page.locator('#nav a').evaluateAll(as => as.map(a => a.getAttribute('href').slice(2)));
const wsOpen = (h, key) => h.page.locator(`#nav .ws[data-ws="${key}"] .ws-h`).getAttribute('aria-expanded').then(v => v === 'true');
const OWNER_ONLY = ['leads', 'pipeline', 'ar', 'profit', 'cashflow', 'permissions', 'team', 'audit', 'automations', 'xero', 'pricebook', 'suppliers', 'pos', 'bills', 'timesheets', 'import', 'privacy', 'outbox', 'dashboard', 'customers'];

async function palette(h, q) {
  if (!(await h.page.locator('#cmdk[open]').count())) await h.page.keyboard.press('Control+k');
  await h.page.locator('#cmdk[open]').waitFor();
  await h.page.locator('#cmdk-q').fill(q);
  await h.page.waitForTimeout(30);
  return h.page.locator('#cmdk-list li[role="option"]').evaluateAll(lis => lis.map(li => ({ label: li.querySelector('span').textContent, go: li.dataset.go || null, create: li.dataset.create || null, selected: li.getAttribute('aria-selected') === 'true' })));
}

export default {
  'UX-01': async h => {
    await h.open('#/dashboard', 'owner');
    // Default: a handful of workspaces, only "Today" open, at most 9 entries visible.
    const headers = await h.page.locator('#nav .ws-h').count();
    h.assert(headers >= 6 && headers <= 9, `owner sees ${headers} top-level workspaces (want 6 to 9)`);
    let vis = await visibleLinks(h);
    h.assert(vis.length <= 9, `owner default shows ${vis.length} links expanded (max 9)`);
    h.assert(vis.includes('dashboard') && !vis.includes('ar') && !vis.includes('permissions'), 'only Today should be open by default');
    h.assert(await wsOpen(h, 'today') && !(await wsOpen(h, 'money')), 'default open state wrong');

    // Every view any module registers is in the owner's sidebar, and opening it really lands there.
    const registered = await h.page.evaluate(() => window.RV.MODULES.flatMap(m => (m.nav || []).flatMap(n => n.items.map(i => i[0]))));
    const inNav = new Set(await allLinks(h));
    const missing = registered.filter(k => !inNav.has(k));
    h.assert(registered.length > 30 && !missing.length, `module views missing from owner nav: ${missing.join(', ')}`);
    for (const k of registered) {
      const link = h.page.locator(`#nav a[href="#/${k}"]`);
      if (!(await link.isVisible())) {
        const ws = await link.evaluate(a => a.closest('.ws').dataset.ws);
        await h.page.locator(`#nav [data-ws-toggle="${ws}"]`).click();
      }
      // Wait for the render instead of a fixed 25 ms, which failed on a loaded machine; still must happen within 2 s.
      await link.click(); await h.page.waitForFunction(want => location.hash === want, `#/${k}`, { timeout: 2000 }).catch(() => {});
      const at = await h.page.evaluate(() => location.hash);
      h.assert(at === `#/${k}`, `clicking ${k} landed on ${at}`);
      const current = await h.page.locator(`#nav a[href="#/${k}"][aria-current="page"]`).waitFor({ state: 'visible', timeout: 2000 }).then(() => true, () => false);
      h.assert(current, `${k}: its workspace did not stay open with the link marked current`);
    }

    // Fresh reload on a deep link: that view's workspace opens by itself.
    await h.page.evaluate(() => localStorage.removeItem('rackvant-nav-open:owner'));
    await h.page.goto(`${h.base}/playground/#/pos`); await h.page.waitForFunction(() => document.querySelector('#view')?.children.length);
    h.assert(await wsOpen(h, 'supply') && !(await wsOpen(h, 'money')), 'current view workspace not auto-expanded');

    // Badges bubble to a collapsed header, and follow real work: add a lead through the UI.
    await h.go('#/dashboard');
    h.assert(!(await wsOpen(h, 'sales')), 'Sales should be collapsed on the dashboard');
    let s = await h.state();
    const newLeads = s.leads.filter(l => l.stage === 'new').length;
    const badge = async ws => Number((await h.page.locator(`#nav .ws[data-ws="${ws}"] .ws-badge`).innerText()).trim() || 0);
    const salesBefore = await badge('sales');
    h.assert(salesBefore >= newLeads && newLeads > 0, `Sales header badge ${salesBefore} does not include ${newLeads} new leads`);
    h.assert(await h.page.locator('#nav .ws[data-ws="sales"] .ws-badge .count').isVisible(), 'badge not visible on collapsed header');
    await h.act('new-lead');
    await h.submit({ company: 'Badge Test Pty Ltd', name: 'Sam Lee', email: 'sam@badge.test', location: 'Dandenong VIC 3175, Australia' });
    s = await h.state();
    h.assert(s.leads.some(l => l.company === 'Badge Test Pty Ltd' && l.stage === 'new'), 'lead not added');
    h.assert(await badge('sales') === salesBefore + 1, 'Sales header badge did not go up by one');

    // Open/closed state is remembered across reloads.
    await h.page.locator('#nav [data-ws-toggle="money"]').click();
    await h.page.locator('#nav [data-ws-toggle="today"]').click(); // collapse Today while standing on the dashboard
    h.assert(!(await h.page.locator('#nav a[href="#/dashboard"]').isVisible()), 'Today did not collapse');
    await h.page.reload(); await h.page.waitForFunction(() => document.querySelector('#view')?.children.length);
    await h.go('#/search');
    h.assert(await wsOpen(h, 'money'), 'Money open state not remembered');
    await h.go('#/leads');
    h.assert(!(await h.page.locator('#nav a[href="#/dashboard"]').isVisible()), 'Today collapsed state not remembered');
    // Keyboard: headers are real buttons.
    await h.page.locator('#nav [data-ws-toggle="today"]').focus(); await h.page.keyboard.press('Enter');
    h.assert(await h.page.locator('#nav a[href="#/dashboard"]').isVisible(), 'Enter on a header did not expand it');

    // Office: same compact default.
    await h.role('office'); await h.go('#/dashboard');
    h.assert((await visibleLinks(h)).length <= 9, 'office default too long');

    // Field and portal roles: only their few items, none of the office's.
    const small = { inspector: 14, customer: 8, sub: 4, visitor: 4 };
    for (const [r, max] of Object.entries(small)) {
      await h.role(r); await h.page.waitForTimeout(40);
      const links = await allLinks(h), shown = await visibleLinks(h);
      h.assert(links.length <= max && shown.length === links.length, `${r}: ${links.length} links (max ${max}), ${shown.length} visible`);
      const leak = links.filter(k => OWNER_ONLY.includes(k));
      h.assert(!leak.length, `${r} nav leaks office pages: ${leak.join(', ')}`);
    }
    await h.role('inspector');
    h.assert((await allLinks(h)).includes('field') && (await allLinks(h)).includes('me'), 'inspector lost My inspections / My time');
  },

  'UX-02': async h => {
    await h.open('#/dashboard', 'owner');
    // Visible button opens it; Esc closes it.
    await h.page.locator('#cmdk-open').click();
    h.assert(await h.page.locator('#cmdk[open]').count() === 1, 'palette button did not open the palette');
    await h.page.keyboard.press('Escape');
    h.assert(await h.page.locator('#cmdk[open]').count() === 0, 'Esc did not close');

    // Ctrl+K, fuzzy jump: an abbreviation finds Receivables, Enter goes there.
    let opts = await palette(h, 'rcvbl');
    h.assert(opts[0]?.go === 'ar', `fuzzy "rcvbl" top hit was ${opts[0]?.label}`);
    await h.page.keyboard.press('Enter');
    h.assert(await h.page.evaluate(() => location.hash) === '#/ar' && await h.page.locator('#cmdk[open]').count() === 0, 'Enter did not jump to Receivables');
    await h.see('Receivables');

    // Arrow keys move the selection; Enter runs the selected one.
    opts = await palette(h, 'cash');
    h.assert(opts.length >= 2 && opts[0].selected, 'first option not selected');
    await h.page.keyboard.press('ArrowDown');
    opts = await h.page.locator('#cmdk-list li[role="option"]').evaluateAll(l => l.map(li => ({ go: li.dataset.go, label: li.textContent, selected: li.getAttribute('aria-selected') === 'true' })));
    const second = opts.find(o => o.selected);
    h.assert(second && second === opts[1], 'ArrowDown did not move to the second option');
    await h.page.keyboard.press('ArrowUp'); await h.page.keyboard.press('Enter');
    h.assert(await h.page.evaluate(() => location.hash) === '#/cashflow', 'ArrowUp + Enter did not open Cash flow');

    // The palette lists every page the owner may open.
    opts = await palette(h, '');
    const goKeys = new Set(opts.map(o => o.go).filter(Boolean));
    const navKeys = await allLinks(h);
    h.assert(navKeys.every(k => goKeys.has(k)), `palette misses: ${navKeys.filter(k => !goKeys.has(k)).join(', ')}`);
    await h.page.keyboard.press('Escape');

    // Quick-create: lead.
    let s = await h.state(); const leads0 = s.leads.length;
    opts = await palette(h, 'new lead'); h.assert(opts[0]?.create === 'new-lead', 'new lead not top');
    await h.page.keyboard.press('Enter');
    await h.submit({ company: 'Palette Foods Pty Ltd', name: 'Kim Ng', email: 'kim@palette.test', location: 'Altona VIC 3018, Australia' });
    s = await h.state();
    h.assert(s.leads.length === leads0 + 1 && s.leads.some(l => l.company === 'Palette Foods Pty Ltd'), 'lead not created from palette');
    h.assert(await h.page.evaluate(() => location.hash).then(x => x.startsWith('#/lead')), 'not taken to Leads');

    // Quick-create: inspection job.
    const jobs0 = s.jobs.length;
    opts = await palette(h, 'new insp'); h.assert(opts[0]?.create === 'new-job', 'new inspection job not top');
    await h.page.keyboard.press('Enter');
    await h.submit({ site: s.sites[0].id });
    s = await h.state();
    const j = s.jobs[s.jobs.length - 1];
    h.assert(s.jobs.length === jobs0 + 1 && j.type === 'inspection' && j.siteId === s.sites[0].id, 'job not created from palette');
    h.assert(await h.page.evaluate(() => location.hash) === `#/job/${j.id}`, 'not taken to the new job');

    // Quick-create: timesheet.
    const ts0 = s.ppl.timesheets.length;
    opts = await palette(h, 'new timesheet'); h.assert(opts[0]?.create === 'ts-new', 'new timesheet not top');
    await h.page.keyboard.press('Enter');
    await h.submit({ hours: 3.5, note: 'Palette timesheet' });
    s = await h.state();
    h.assert(s.ppl.timesheets.length === ts0 + 1 && s.ppl.timesheets.some(t => t.note === 'Palette timesheet' && t.hours === 3.5), 'timesheet not created from palette');
    h.assert(await h.page.evaluate(() => location.hash) === '#/timesheets', 'not taken to Timesheets');

    // Quick-create: support case.
    const cases0 = s.plt.cases.length;
    opts = await palette(h, 'new case'); h.assert(opts[0]?.create === 'plt-case-new', 'new support case not top');
    await h.page.keyboard.press('Enter');
    await h.submit({ subject: 'Palette case: forklift strike on bay 4' });
    s = await h.state();
    h.assert(s.plt.cases.length === cases0 + 1 && s.plt.cases.some(c => c.subject.startsWith('Palette case')), 'case not created from palette');

    // Ctrl+K does nothing while a form is open (no stacked dialogs).
    await h.page.locator('#cmdk-open').click(); await h.page.keyboard.type('new lead'); await h.page.keyboard.press('Enter');
    await h.page.locator('#modal[open]').waitFor();
    await h.page.keyboard.press('Control+k');
    h.assert(await h.page.locator('#cmdk[open]').count() === 0, 'palette opened on top of a form');
    await h.page.locator('#modal button[value="cancel"]').click();

    // Role access: the inspector cannot reach office pages or office-only create actions through the palette.
    await h.role('inspector');
    opts = await palette(h, '');
    const insp = opts.map(o => o.go).filter(Boolean), creates = opts.map(o => o.create).filter(Boolean);
    const leak = insp.filter(k => OWNER_ONLY.includes(k));
    h.assert(!leak.length, `inspector palette leaks: ${leak.join(', ')}`);
    h.assert(!creates.includes('new-lead') && !creates.includes('new-job') && creates.includes('ts-new'), `inspector create list wrong: ${creates.join(', ')}`);
    opts = await palette(h, 'receivables');
    h.assert(!opts.some(o => o.go === 'ar'), 'inspector found Receivables');
    opts = await palette(h, 'new timesheet'); await h.page.keyboard.press('Enter');
    await h.submit({ hours: 2, note: 'Inspector palette entry' });
    s = await h.state();
    h.assert(s.ppl.timesheets.some(t => t.note === 'Inspector palette entry'), 'inspector timesheet not created');

    // Customer: only their portal pages; creating a request goes to their own account.
    await h.role('customer');
    opts = await palette(h, '');
    const cust = opts.map(o => o.go).filter(Boolean);
    h.assert(cust.length && !cust.some(k => OWNER_ONLY.includes(k) || ['jobs', 'assets', 'calendar', 'field'].includes(k)), `customer palette leaks: ${cust.join(', ')}`);
    h.assert(opts.every(o => !o.create || o.create === 'plt-case-new'), 'customer offered staff create actions');
    opts = await palette(h, 'leads');
    h.assert(!opts.some(o => o.go === 'leads'), 'customer found Leads');
    opts = await palette(h, 'new request'); h.assert(opts[0]?.create === 'plt-case-new' && opts[0].label === 'New support request', 'customer request not offered');
    await h.page.keyboard.press('Enter');
    await h.submit({ subject: 'Palette request from Harbourline' });
    s = await h.state();
    const c = s.plt.cases.find(x => x.subject === 'Palette request from Harbourline');
    h.assert(c && c.customerId === 'C-001', 'customer request not created for their own account');

    // Subcontractor: no staff pages at all.
    await h.role('sub');
    opts = await palette(h, '');
    h.assert(opts.every(o => !o.go || ['subportal', 'sub-work', 'notifications', 'sandbox'].includes(o.go)) && !opts.some(o => o.create), `sub palette leaks: ${opts.map(o => o.go || o.create).join(', ')}`);
  },
};
