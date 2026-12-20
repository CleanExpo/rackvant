// Design-system checks for the app shell (DS-01), the KPI card (DS-02), the dashboard (DS-03) and the jobs board (DS-05).
// Each check drives the page as a person would (clicks, typing, role switcher, viewport) and then asserts computed
// style, structure and that the numbers on screen equal what the saved state implies.

const css = (h, sel, prop) => h.page.locator(sel).first().evaluate((el, p) => getComputedStyle(el)[p], prop);
const ownUnread = (s, r) => (s.plt?.notes || []).filter(n => n.role === r && !n.read).length;
const today = () => new Date().toISOString().slice(0, 10);
const kpiVal = async (h, label) => {
  const card = h.page.locator('#view .ds-kpi', { has: h.page.locator('.ds-kpi-label', { hasText: label }) }).first();
  return (await card.locator('.ds-kpi-val b').innerText()).trim();
};

export default {
  'DS-01': async h => {
    await h.open('#/dashboard', 'owner');
    // White sidebar, an outline icon on every workspace header and link, pale-blue pill on the current page.
    h.assert(await css(h, '.side', 'backgroundColor') === 'rgb(255, 255, 255)', 'sidebar is not white');
    const bare = await h.page.locator('#nav .ws-h, #nav a').evaluateAll(els => els.filter(e => !e.querySelector(':scope > svg.ico')).length);
    h.assert(!bare, `${bare} sidebar entries have no icon`);
    h.assert(await h.page.locator('#nav a svg.ico[stroke="currentColor"][fill="none"]').count() >= 5, 'icons are not outline icons');
    const pill = h.page.locator('#nav a[aria-current="page"]');
    h.assert(await pill.getAttribute('href') === '#/dashboard', 'dashboard not marked current');
    const bg = await pill.evaluate(e => getComputedStyle(e).backgroundColor);
    const [r, g, b] = bg.match(/\d+/g).map(Number);
    h.assert(b > 240 && r < b - 10 && r > 200, `active item is not a pale-blue pill (${bg})`);
    h.assert(parseFloat(await pill.evaluate(e => getComputedStyle(e).borderRadius)) >= 6, 'active item is not rounded');

    // Top bar: search box plus round search, bell, messages and settings buttons.
    const top = h.page.locator('#topbar');
    h.assert(await top.locator('#plt-side-q').isVisible(), 'search box is not in the top bar');
    for (const id of ['cmdk-open', 'tb-bell', 'tb-msgs', 'tb-settings']) {
      const el = top.locator(`#${id}`);
      h.assert(await el.isVisible(), `top bar button #${id} missing`);
      const box = await el.boundingBox();
      h.assert(Math.abs(box.width - box.height) < 2 && await el.evaluate(e => getComputedStyle(e).borderRadius) === '50%', `#${id} is not a round button`);
      h.assert(await el.locator('svg.ico').count() === 1, `#${id} has no icon`);
    }
    // '/' still focuses search (now in the top bar) and the round search button opens the palette.
    await h.page.keyboard.press('/');
    h.assert(await h.page.evaluate(() => document.activeElement?.closest('#topbar') && document.activeElement.id === 'plt-side-q'), "'/' did not focus the top-bar search");
    await h.page.keyboard.press('Escape'); await h.page.locator('#main').focus();
    await top.locator('#cmdk-open').click();
    h.assert(await h.page.locator('#cmdk[open]').count() === 1, 'round search button did not open the palette');
    await h.page.keyboard.press('Escape');

    // Bell shows the current role's unread count and follows real work.
    let s = await h.state();
    const bellN = async () => (await top.locator('#tb-bell .tb-badge').count()) ? Number(await top.locator('#tb-bell .tb-badge').innerText()) : 0;
    h.assert(await bellN() === ownUnread(s, 'owner'), `owner bell ${await bellN()} vs ${ownUnread(s, 'owner')} unread`);
    await h.go('#/leads'); await h.act('new-lead');
    await h.submit({ company: 'Topbar Bell Pty Ltd', name: 'Ari Shah', email: 'ari@topbar.test', location: 'Geelong VIC 3220, Australia' });
    await h.role('office'); await h.go('#/dashboard');
    s = await h.state();
    const officeN = ownUnread(s, 'office');
    h.assert(officeN > 0 && s.plt.notes.some(n => n.role === 'office' && /Topbar Bell/.test(n.text)), 'setup: office not notified of the new lead');
    h.assert(await bellN() === officeN, `office bell ${await bellN()} vs ${officeN} unread`);
    await top.locator('#tb-bell').click(); await h.page.waitForTimeout(80);
    h.assert(await h.page.evaluate(() => location.hash) === '#/notifications', 'bell did not open notifications');
    await h.act('plt-note-all');
    s = await h.state();
    h.assert(ownUnread(s, 'office') === 0 && await bellN() === 0, 'bell badge did not clear after mark all read');
    await top.locator('#tb-msgs').click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.evaluate(() => location.hash) === '#/inbox' && await h.page.locator('#view h2').count(), 'messages button did not open the shared inbox');
    await top.locator('#tb-settings').click(); await h.page.waitForTimeout(60);
    h.assert(['#/sandbox', '#/integrations'].includes(await h.page.evaluate(() => location.hash)), 'settings button went nowhere');

    // Page head: title, subtitle and a primary action with a plus icon (Dashboard and Jobs).
    for (const [hash, title] of [['#/dashboard', 'Dashboard'], ['#/jobs', 'Jobs']]) {
      await h.role('owner'); await h.go(hash);
      h.assert((await h.page.locator('#view .ds-head h2').innerText()).trim() === title, `${title}: no template page title`);
      h.assert((await h.page.locator('#view .ds-head p').innerText()).trim().length > 10, `${title}: no subtitle`);
      const prim = h.page.locator('#view .ds-head .ds-primary');
      h.assert(await prim.locator('svg.ico').count() === 1 && await prim.evaluate(e => getComputedStyle(e).backgroundColor) === 'rgb(33, 79, 229)', `${title}: primary action missing its plus icon or blue fill`);
    }
    // The primary action really works: Jobs' "New inspection job" opens the job form.
    await h.act('new-job'); await h.page.locator('#modal[open]').waitFor();
    await h.page.locator('#modal button[value="cancel"]').click();

    // Playing-as switcher stays in the sidebar's bottom card; portal roles lose staff-only buttons.
    h.assert(await h.page.locator('.side .side-foot #role').isVisible(), 'role switcher not in the sidebar card');
    await h.role('customer');
    h.assert(!(await top.locator('#tb-msgs').count()) && !(await h.page.locator('#plt-side-q').isVisible()), 'customer sees staff messages or search');

    // No sideways scroll at 390px on every main view.
    await h.role('owner');
    await h.page.setViewportSize({ width: 390, height: 844 });
    const views = await h.page.evaluate(() => ['dashboard', 'jobs', 'dispatch', 'technicians', 'team', 'inventory', 'stock', 'automations', 'reports', 'leads', 'customers', 'assets', 'calendar', 'notifications', 'ar', 'inbox', 'cases'].filter(k => window.RV.V[k]));
    h.assert(views.length >= 10, 'too few main views to test');
    for (const v of views) {
      await h.go(`#/${v}`);
      const w = await h.page.evaluate(() => document.documentElement.scrollWidth);
      h.assert(w <= 390, `#/${v} scrolls sideways at 390px (${w}px)`);
    }
    h.assert(await h.page.locator('#topbar #tb-bell').isVisible(), 'top bar lost on a phone');
  },

  'DS-02': async h => {
    await h.open('#/dashboard', 'owner');
    // Component anatomy: label, large value, tinted round icon chip, delta pill, sub line.
    const card = h.page.locator('#view .ds-kpi').first();
    for (const sel of ['.ds-kpi-label', '.ds-kpi-val b', '.ds-chip svg.ico', '.ds-kpi-sub']) h.assert(await card.locator(sel).count() === 1, `KPI card lacks ${sel}`);
    const chip = card.locator('.ds-chip');
    h.assert(await chip.evaluate(e => getComputedStyle(e).borderRadius) === '50%' && await chip.evaluate(e => getComputedStyle(e).backgroundColor) !== 'rgba(0, 0, 0, 0)', 'icon chip is not a tinted circle');
    h.assert(parseFloat(await card.locator('.ds-kpi-val b').evaluate(e => getComputedStyle(e).fontSize)) >= 24, 'KPI value is not large');
    h.assert(parseFloat(await css(h, '#view .ds-kpi', 'borderRadius')) === 12, 'KPI card radius is not 12px');
    const tones = await h.page.locator('#view .ds-kpis').first().locator('.ds-chip').evaluateAll(els => els.map(e => e.className));
    h.assert(tones.some(t => /green/.test(t)) && tones.some(t => /red/.test(t)), 'KPI chips are not tinted by meaning');

    // Values equal what the data implies, and change with real work done through the UI.
    let s = await h.state();
    const active = j => !['invoiced', 'enquiry', 'draft'].includes(j.stage) && !(j.type === 'inspection' && j.stage === 'approved') && !(j.type === 'repair' && j.stage === 'completed');
    h.assert(Number(await kpiVal(h, 'Active jobs')) === s.jobs.filter(active).length, 'Active jobs KPI does not match the jobs');
    const delayed0 = Number(await kpiVal(h, 'Delayed / overdue'));
    const overdueSites = s.sites.filter(x => x.nextDue < today()).length;
    h.assert(delayed0 >= overdueSites, 'Delayed KPI misses overdue re-inspections');
    const delta = h.page.locator('#view .ds-kpi', { has: h.page.locator('.ds-kpi-label', { hasText: 'Active jobs' }) }).locator('.ds-delta');
    if (await delta.count()) h.assert(/^\+\d+ this week$/.test(await delta.innerText()) && await delta.evaluate(e => getComputedStyle(e).borderRadius) !== '0px', 'delta pill wrong');
    // Record a hold-up on J-2002: Delayed goes up by one.
    await h.go('#/job/J-2002'); await h.act('hold'); await h.submit({ note: 'Loading dock closed for a stocktake' });
    await h.go('#/dashboard');
    h.assert(Number(await kpiVal(h, 'Delayed / overdue')) === delayed0 + 1, 'Delayed KPI did not follow the hold-up');
    // Approve J-2003 (review -> approved): Active jobs drops by one.
    const act0 = Number(await kpiVal(h, 'Active jobs'));
    await h.go('#/job/J-2003'); await h.act('job-approve'); await h.go('#/dashboard');
    s = await h.state();
    h.assert(Number(await kpiVal(h, 'Active jobs')) === act0 - 1 && Number(await kpiVal(h, 'Active jobs')) === s.jobs.filter(active).length, 'Active jobs KPI did not follow the approval');
    // Field staff = people in field roles from the people module.
    const field = s.ppl.staff.filter(p => !['left', 'inactive'].includes(p.status) && /inspector|installer|apprentice|technician|crew|field|rigger|fitter/i.test(p.role)).length;
    h.assert(Number(await kpiVal(h, 'Field staff')) === field, 'Field staff KPI wrong');
    // A KPI card with a link opens its page.
    await h.page.locator('#view .ds-kpi[data-href="#/jobs"]').first().click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.evaluate(() => location.hash) === '#/jobs', 'KPI card link did not open Jobs');

    // Other pages that use the same component (built by other builders) render real KPI cards too.
    const others = await h.page.evaluate(() => [['technicians', 'team'], ['inventory', 'stock'], ['automations'], ['reports']].map(ks => ks.find(k => window.RV.V[k])).filter(Boolean));
    for (const v of others) {
      await h.go(`#/${v}`);
      const n = await h.page.locator('#view .ds-kpi').count();
      h.assert(n >= 3, `#/${v} has ${n} KPI cards (want the shared component)`);
      h.assert(await h.page.locator('#view .ds-kpi .ds-chip svg').count() >= 3, `#/${v} KPI cards lack icon chips`);
      const vals = await h.page.locator('#view .ds-kpi .ds-kpi-val b').allInnerTexts();
      h.assert(vals.every(v => /\d|—/.test(v)), `#/${v} KPI values are not numbers`);
    }
  },

  'DS-03': async h => {
    await h.open('#/dashboard', 'owner');
    h.assert(await h.page.locator('#view .ds-kpis').first().locator('.ds-kpi').count() === 4, 'KPI row is not four cards');
    const labels = await h.page.locator('#view .ds-kpis').first().locator('.ds-kpi-label').allInnerTexts();
    h.assert(['Active jobs', 'Field staff', 'Completed today', 'Delayed / overdue'].every(l => labels.includes(l)), `KPI labels: ${labels.join(', ')}`);
    // Two-column template layout: alerts on the left, recent activity + map on the right.
    const al = await h.page.locator('#dash-alerts').boundingBox(), rec = await h.page.locator('#view .dash-recent').boundingBox(), map = await h.page.locator('#view .dash-map').boundingBox();
    h.assert(al.x < rec.x && Math.abs(al.y - rec.y) < 4 && map.y > rec.y && Math.abs(map.x - rec.x) < 2, 'dashboard is not in the template layout');

    // Alerts & delays: typed tags with working action links, computed from the data.
    let s = await h.state();
    const types = await h.page.locator('#dash-alerts .dash-al').evaluateAll(els => els.map(e => e.dataset.type));
    const want = { 'red-finding': true, 'licence-expiry': s.ppl.staff.some(p => p.licences.some(l => l.expires && l.expires <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10))), 'overdue-invoice': s.money.invoices.some(i => i.state !== 'PAID' && i.due < today()), 'low-stock': true, 'sla-breach': s.plt.cases.some(c => c.breachedAt && !['resolved', 'closed'].includes(c.status)) };
    for (const [t, expected] of Object.entries(want)) if (expected) h.assert(types.includes(t), `no "${t}" alert`);
    const reds = s.jobs.flatMap(j => j.findings.filter(f => f.risk === 'red' && f.action !== 'repaired' && (j.stage === 'review' || ['approved', 'invoiced'].includes(j.stage))));
    h.assert(types.filter(t => t === 'red-finding').length === reds.length, 'red finding alerts do not match open red findings');
    const tagTone = await h.page.locator('#dash-alerts .dash-al[data-type="red-finding"] .al-tag').first().evaluate(e => getComputedStyle(e).color);
    h.assert(/rgb\(1[6-9]\d, 3\d, 2\d\)/.test(tagTone), `red finding tag is not red (${tagTone})`);
    // Every action link goes to a real page (not the not-found view).
    const links = await h.page.locator('#dash-alerts .al-act').evaluateAll(as => [...new Set(as.map(a => a.getAttribute('href')))]);
    for (const href of links) {
      await h.go(href);
      h.assert(!/Not found|does not exist/.test(await h.view()) && await h.page.evaluate(() => location.hash) === href, `alert link ${href} is broken`);
    }
    // Clicking a low-stock action opens Stock; a licence action opens Licences.
    await h.go('#/dashboard');
    await h.page.locator('#dash-alerts .dash-al[data-type="low-stock"] .al-act').first().click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.evaluate(() => location.hash) === '#/stock', 'low-stock action did not open stock');
    await h.go('#/dashboard');
    // Search filters the list live and keeps focus.
    await h.page.fill('#dash-alert-q', 'overdue'); await h.page.waitForTimeout(40);
    const shown = await h.page.locator('#dash-alerts .dash-al:visible').allInnerTexts();
    h.assert(shown.length && shown.every(t => /overdue/i.test(t)), 'alert search did not filter');
    h.assert(await h.page.evaluate(() => document.activeElement?.id) === 'dash-alert-q', 'alert search lost focus');
    await h.page.fill('#dash-alert-q', '');
    // Fixing the cause removes the alert: mark an overdue invoice paid in Receivables.
    const od = s.money.invoices.find(i => i.state !== 'PAID' && i.due < today());
    if (od) {
      await h.go('#/ar'); await h.page.locator(`#view [data-act="inv-paid"][data-id="${od.id}"]`).click(); await h.page.waitForTimeout(80);
      await h.go('#/dashboard');
      h.assert(!(await h.page.locator('#dash-alerts .dash-al', { hasText: `${od.id} is` }).count()), 'paid invoice still listed as overdue');
    }

    // Recent activity: job id, service, lead, ETA and a status pill per open job, linked to the job.
    s = await h.state();
    const rows = h.page.locator('#view .dash-recent tbody tr[data-job]');
    const ids = await rows.evaluateAll(trs => trs.map(t => t.dataset.job));
    h.assert(ids.length && ids.every(id => s.jobs.some(j => j.id === id)), 'recent activity rows are not real jobs');
    const j2002 = rows.filter({ hasText: 'J-2002' });
    const tx = await j2002.innerText();
    h.assert(/Jordan Reid/.test(tx) && /8:00/.test(tx), 'J-2002 row lacks its lead or ETA');
    h.assert(await j2002.locator('.ds-status').count() === 1, 'no status pill');
    h.assert(/Scheduled|On site today/.test(await j2002.locator('.ds-status').innerText()), 'J-2002 status pill wrong');
    const sortBtn = h.page.locator('#view [data-act="dash-sort"]');
    await sortBtn.click(); await h.page.waitForTimeout(40); await sortBtn.click(); await h.page.waitForTimeout(40);
    const byId = await h.page.locator('#view .dash-recent tbody tr[data-job]').evaluateAll(trs => trs.map(t => t.dataset.job));
    h.assert(/Job ID/.test(await h.page.locator('#view [data-act="dash-sort"]').innerText()) && byId.join() === [...byId].sort().reverse().join(), 'sort by job id does not work');
    await h.page.locator('#view .dash-recent tbody tr[data-job="J-2002"]').click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.evaluate(() => location.hash) === '#/job/J-2002', 'row does not open the job');

    // Crew & site locations: schematic regions with counts from real sites, jobs and staff. No street map.
    await h.go('#/dashboard');
    h.assert(!(await h.page.locator('#view .dash-map img, #view .dash-map iframe').count()), 'map uses an image or embed');
    const nsw = h.page.locator('#view .rg[data-region="NSW"]');
    const nswSites = s.sites.filter(x => /NSW/.test(x.region + x.address)).length;
    const nswCrew = s.ppl.staff.filter(p => /NSW/.test(p.base) && /inspector|installer|apprentice|technician|crew|field|rigger|fitter/i.test(p.role) && !['left', 'inactive'].includes(p.status)).length;
    h.assert(Number(await nsw.locator('[data-n="sites"]').innerText()) === nswSites && Number(await nsw.locator('[data-n="crew"]').innerText()) === nswCrew, 'NSW counts wrong');
    h.assert(await h.page.locator('#view .rg[data-region="NZS"] [data-n="sites"]').innerText() === String(s.sites.filter(x => /Canterbury|Christchurch|Otago/.test(x.region + x.address)).length), 'NZ South Island count wrong');
    // A new site added through the UI shows up in its region.
    const wa0 = Number(await h.page.locator('#view .rg[data-region="WA"] [data-n="sites"]').innerText());
    await h.go('#/customer/C-004'); await h.act('new-site');
    await h.page.locator('#modal[open]').waitFor();
    const fields = await h.page.locator('#modal [name]').evaluateAll(els => els.map(e => e.name));
    const vals = { name: 'Kewdale cross-dock', address: '1 Sample Way, Kewdale WA 6105' };
    await h.submit(Object.fromEntries(Object.entries(vals).filter(([k]) => fields.includes(k))));
    await h.go('#/dashboard');
    h.assert(Number(await h.page.locator('#view .rg[data-region="WA"] [data-n="sites"]').innerText()) === wa0 + 1, 'new WA site not counted on the map');

    // Existing dashboard content and module cards stay below.
    await h.see('Needs a human'); await h.see('Re-inspections due');
    h.assert(await h.page.locator('#mm-dash').count() === 1, 'module dashboard cards missing');
  },

  'DS-05': async h => {
    await h.open('#/jobs', 'owner');
    let s = await h.state();
    // Filter pills with counts that match the data.
    const pills = await h.page.locator('#view .ds-tabs .ds-tab').evaluateAll(bs => bs.map(b => ({ key: b.dataset.tab, n: Number(b.querySelector('.ds-count')?.textContent), on: b.classList.contains('on') })));
    const p = k => pills.find(x => x.key === k);
    h.assert(p('all')?.n === s.jobs.length && p('inspection')?.n === s.jobs.filter(j => j.type === 'inspection').length && p('repair')?.n === s.jobs.filter(j => j.type === 'repair').length && p('all').on, 'pill counts wrong');
    // Stage columns with counts; each card has ID chip, site, value, lead, date and priority pill.
    const cols = await h.page.locator('#view .jb-col').evaluateAll(cs => cs.map(c => ({ key: c.dataset.col, title: c.querySelector('h3').textContent, n: c.querySelectorAll('.jb-card').length })));
    h.assert(['enquiry', 'quoted', 'booked', 'review', 'done'].every(k => cols.some(c => c.key === k)), `inspection stage columns missing: ${cols.map(c => c.key)}`);
    for (const c of cols) h.assert(c.title.includes(`(${c.n})`), `${c.key} column count wrong`);
    const card = h.page.locator('#view .jb-card[data-job="J-2002"]');
    h.assert(await card.locator('.ds-id').innerText() === '#J-2002' && /Port Botany DC/.test(await card.innerText()) && /\$1,200\.00/.test(await card.innerText()) && /Lead: Jordan Reid/.test(await card.innerText()) && /Date: 21 Dec|Date: \d+ \w{3}/.test(await card.innerText()), 'J-2002 card fields missing');
    h.assert(await card.locator('.ds-status').count() === 1 && /High|Medium|Low/.test(await card.locator('.ds-status').innerText()), 'no priority pill');
    h.assert(await h.page.locator('#view .jb-col[data-col="booked"] .jb-card[data-job="J-2002"]').count() === 1 && await h.page.locator('#view .jb-col[data-col="review"] .jb-card[data-job="J-2003"]').count() === 1, 'cards in the wrong column');
    h.assert(parseFloat(await css(h, '#view .jb-card', 'borderRadius')) >= 8, 'card not rounded');

    // Real work moves a card: approve J-2003, it moves from Review to Approved / invoiced.
    await h.page.locator('#view .jb-card[data-job="J-2003"]').click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.evaluate(() => location.hash) === '#/job/J-2003', 'card does not open its job');
    await h.act('job-approve');
    await h.go('#/jobs');
    h.assert(await h.page.locator('#view .jb-col[data-col="done"] .jb-card[data-job="J-2003"]').count() === 1 && !(await h.page.locator('#view .jb-col[data-col="review"] .jb-card').count()), 'approved job did not move columns');
    // Raise a repair from the actions it created: repair columns appear and the Repairs pill counts it.
    await h.go('#/actions');
    await h.page.locator('#view .act-pick').first().check();
    await h.act('repair-from-actions');
    s = await h.state();
    const rep = s.jobs.find(j => j.type === 'repair');
    h.assert(rep, 'setup: repair job not created');
    await h.go('#/jobs');
    await h.page.locator('#view .ds-tab[data-tab="repair"]').click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.locator('#view .ds-tab.on').getAttribute('data-tab') === 'repair', 'pill did not switch');
    const repCols = await h.page.locator('#view .jb-col').evaluateAll(cs => cs.map(c => c.dataset.col));
    h.assert(repCols.join() === 'r-quote,r-approved,r-scheduled,r-done', `repair stage columns wrong: ${repCols}`);
    h.assert(await h.page.locator(`#view .jb-col[data-col="r-quote"] .jb-card[data-job="${rep.id}"]`).count() === 1 && await h.page.locator('#view .jb-card[data-job="J-2002"]').count() === 0, 'repair filter shows the wrong cards');
    h.assert(Number(await h.page.locator('#view .ds-tab[data-tab="repair"] .ds-count').innerText()) === 1, 'Repairs pill count did not update');
    // Delayed filter follows a hold-up.
    await h.go(`#/job/J-2002`); await h.act('hold'); await h.submit({ note: 'Forklift on hire is late' });
    await h.go('#/jobs');
    await h.page.locator('#view .ds-tab[data-tab="late"]').click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.locator('#view .jb-card').evaluateAll(cs => cs.map(c => c.dataset.job).join()) === 'J-2002', 'Delayed filter wrong');
    h.assert(/High/.test(await h.page.locator('#view .jb-card[data-job="J-2002"] .ds-status').innerText()), 'held-up job not high priority');

    // Board / list switch, remembered across a reload.
    await h.page.locator('#view .ds-tab[data-tab="all"]').click(); await h.page.waitForTimeout(40);
    await h.page.locator('#view [data-act="jobs-view"][data-view="list"]').click(); await h.page.waitForTimeout(60);
    h.assert(!(await h.page.locator('#view .jb-board').count()) && await h.page.locator('#view table.jb-table tbody tr[data-job]').count() === s.jobs.length + 0, 'list view not shown');
    await h.page.reload(); await h.page.waitForFunction(() => document.querySelector('#view')?.children.length);
    h.assert(await h.page.locator('#view table.jb-table').count() === 1, 'list view not remembered after reload');
    const row = await h.page.locator('#view table.jb-table tr[data-job="J-2002"]').innerText();
    h.assert(/Delayed/.test(row) && /Jordan Reid/.test(row) && /High/.test(row), 'list row lacks status, lead or priority');
    await h.page.locator('#view [data-act="jobs-view"][data-view="board"]').click(); await h.page.waitForTimeout(60);
    h.assert(await h.page.locator('#view .jb-board').count() === 1, 'board view not restored');
    // Inspector: inspections only, no repair pill, no create button.
    await h.role('inspector'); await h.go('#/jobs');
    h.assert(!(await h.page.locator('#view .ds-tab[data-tab="repair"]').count()) && !(await h.page.locator('#view .jb-card[data-job="' + rep.id + '"]').count()) && !(await h.page.locator('#view [data-act="new-job"]').count()), 'inspector sees repairs or the create button');
  },
};
