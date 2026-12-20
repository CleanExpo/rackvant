// Design-system checks for Racking inventory (DS-07), Automation & workflows (DS-08) and Reports (DS-09).
// Each drives the page as a person would (pills, search, pager, toggles, period picker, CSV export) and
// compares what is shown with what the saved state implies, plus the template's structure and styling.
import { readFile } from 'node:fs/promises';

const M = s => s.money;
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(d + 'T00:00').getTime() + n * 86400000 + 12 * 3600000).toISOString().slice(0, 10);
const dollars = c => (c / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/\.\d\d$/, '');
const kpiVal = (h, root, label) => h.page.locator(`${root} .ds-kpi`).filter({ hasText: label }).locator('.ds-kpi-val b').innerText();
const rowsText = h => h.page.locator('#inv-table tbody tr').allInnerTexts();
async function csvOf(h, act) {
  const [dl] = await Promise.all([h.page.waitForEvent('download'), h.page.locator(`#view [data-act="${act}"]`).first().click()]);
  const text = await readFile(await dl.path(), 'utf8');
  return { name: dl.suggestedFilename(), lines: text.trim().split(/\r?\n/) };
}
async function kpiCards(h, root, n) {
  const cards = h.page.locator(`${root} .ds-kpi`);
  h.assert(await cards.count() === n, `${root}: expected ${n} KPI cards, got ${await cards.count()}`);
  for (let i = 0; i < n; i++) {
    const chip = cards.nth(i).locator('.ds-chip svg');
    h.assert(await chip.count() === 1, `${root}: KPI ${i + 1} has no icon chip`);
    const st = await cards.nth(i).evaluate(e => { const c = getComputedStyle(e), ch = getComputedStyle(e.querySelector('.ds-chip')); return { r: c.borderTopLeftRadius, bg: c.backgroundColor, chipR: ch.borderTopLeftRadius, chipBg: ch.backgroundColor }; });
    h.assert(st.r === '12px' && st.bg === 'rgb(255, 255, 255)', `${root}: KPI card not a white 12px card (${st.r}, ${st.bg})`);
    h.assert(st.chipR === '50%' || parseFloat(st.chipR) >= 18, `${root}: icon chip not round`);
    h.assert(st.chipBg !== 'rgba(0, 0, 0, 0)' && st.chipBg !== 'rgb(255, 255, 255)', `${root}: icon chip not tinted`);
  }
}

export default {
  'DS-07': async h => {
    await h.open('#/stock');
    let s = await h.state();
    await kpiCards(h, '#inv-kpis', 4);
    // KPI values against state.
    h.assert(await kpiVal(h, '#inv-kpis', 'Total SKUs') === String(M(s).parts.length), 'Total SKUs does not match the parts list');
    const locs = M(s).locations.map(l => l.id);
    const value = M(s).parts.reduce((t, p) => t + p.costCents * locs.reduce((a, l) => a + (M(s).stock[p.sku]?.[l] || 0), 0), 0);
    h.assert(await kpiVal(h, '#inv-kpis', 'Total stock value') === dollars(value), `stock value KPI should be ${dollars(value)}`);
    const reservedState = M(s).reservations.reduce((t, r) => t + r.qty, 0);
    h.assert(parseInt(await kpiVal(h, '#inv-kpis', 'Reserved for jobs'), 10) >= reservedState, 'reserved units ignore the seeded reservations');
    // Template structure: pills with counts, 8 rows a page, SKU chips, status pills.
    const pills = await h.page.locator('#inv-table .ds-pill').allInnerTexts();
    for (const c of ['All components', 'Upright frames', 'Box beams', 'Base plates & anchors', 'Safety & locks', 'Fixings', 'PPE']) h.assert(pills.some(p => p.startsWith(c)), `no ${c} pill`);
    h.assert(await h.page.locator('#inv-table .ds-pill.on').evaluate(e => getComputedStyle(e).backgroundColor) === 'rgb(17, 24, 39)', 'active pill is not dark');
    h.assert(await h.page.locator('#inv-table tbody tr').count() === 8, 'page 1 does not show 8 items');
    h.assert(await h.page.locator('#inv-table tbody tr .ds-id').first().innerText() === 'RV-UP-3000', 'SKU chip missing');
    // Walk every page: count Low/Out pills, which must equal the Low stock alerts KPI; Out of stock really has 0 on hand.
    let lowSeen = 0, outSkus = [], seen = new Set();
    for (let pg = 1; pg <= 3; pg++) {
      if (pg > 1) await h.act('inv-page', `[data-page="${pg}"]`);
      h.assert((await h.page.locator('#inv-showing').innerText()).startsWith(`Showing ${(pg - 1) * 8 + 1}–`), `pager did not move to page ${pg}`);
      for (const tr of await h.page.locator('#inv-table tbody tr').all()) {
        const sku = await tr.getAttribute('data-sku'); seen.add(sku);
        const st = await tr.locator('.ds-status').innerText();
        if (st !== 'In stock') lowSeen++;
        if (st === 'Out of stock') outSkus.push(sku);
      }
    }
    h.assert(seen.size === M(s).parts.length, `pagination showed ${seen.size} of ${M(s).parts.length} items`);
    h.assert(String(lowSeen) === await kpiVal(h, '#inv-kpis', 'Low stock alerts'), 'low stock KPI does not match the status pills');
    h.assert(outSkus.length && outSkus.every(k => locs.every(l => !(M(s).stock[k]?.[l]))), 'Out of stock shown for an item that has stock');
    // Category pill filters to that category.
    await h.act('inv-cat', '[data-tab="Box beams"]');
    const beams = M(s).parts.filter(p => p.cat === 'Box beams').length;
    h.assert(await h.page.locator('#inv-table tbody tr').count() === beams && (await rowsText(h)).every(t => t.includes('Box beams')), 'Box beams pill did not filter');
    await h.act('inv-cat', '[data-tab="all"]');
    // Search by SKU.
    await h.page.locator('#inv-q').pressSequentially('RV-UP-48');
    let rows = await rowsText(h);
    h.assert(rows.length === 1 && rows[0].includes('Heavy duty upright frame') && rows[0].includes('4800 mm'), 'SKU search did not find RV-UP-4800');
    h.assert(await h.page.evaluate(() => document.activeElement?.id) === 'inv-q', 'search box lost focus while typing');
    await h.page.locator('#inv-q').fill('');
    await h.page.locator('#inv-q').dispatchEvent('input');
    // Real stock movement shows up under the location filter: transfer 3 beams to Van 1.
    await h.act('stock-transfer');
    await h.submit({ sku: 'RV-BM-1800', from: 'WH', to: 'VAN-1', qty: 3 });
    s = await h.state();
    h.assert(M(s).stock['RV-BM-1800']['VAN-1'] === 5, 'transfer not saved');
    await h.page.selectOption('#inv-loc', 'VAN-1'); await h.page.waitForTimeout(60);
    await h.page.locator('#inv-q').pressSequentially('RV-BM-1800');
    rows = await rowsText(h);
    h.assert(rows.length === 1 && /\b5 pairs\b/.test(rows[0]), `Van 1 filter does not show 5 pairs: ${rows[0]}`);
    // CSV export (real Blob download) of the filtered list.
    const csv = await csvOf(h, 'inv-export');
    h.assert(/^rackvant-stock-\d{4}-\d\d-\d\d\.csv$/.test(csv.name), 'bad CSV file name');
    h.assert(csv.lines[0].startsWith('SKU code,Xero item,Component') && csv.lines.length === 2 && csv.lines[1].startsWith('RV-BM-1800,RV-BM-1800,Box beam (pair)') && csv.lines[1].includes('Van 1 · Jordan,5,'), 'CSV does not hold the filtered row');
    // Primary action: add stock through a purchase order.
    await h.page.locator('#view .ds-primary[data-act="po-new"]').click();
    await h.submit({ supplier: 'SUP-01', sku: 'RV-UP-4800', qty: 6, deliverTo: 'WH' });
    s = await h.state();
    h.assert(M(s).pos.some(p => p.status === 'draft' && p.lines.some(l => l.sku === 'RV-UP-4800' && l.qty === 6)), 'Add stock / purchase order did not draft a PO');
  },

  'DS-08': async h => {
    await h.open('#/automations');
    let s = await h.state();
    await kpiCards(h, '#au-kpis', 3);
    const todayStart = new Date(today() + 'T00:00').getTime();
    const doneToday = st => st.plt.runs.filter(r => !r.test && r.outcome === 'done' && new Date(r.at).getTime() >= todayStart).length;
    h.assert(await kpiVal(h, '#au-kpis', 'Active automations') === String(s.plt.rules.filter(r => r.on).length), 'active automations KPI wrong');
    const t0 = doneToday(s);
    h.assert(await kpiVal(h, '#au-kpis', 'Actions triggered today') === String(t0), 'actions today KPI wrong');
    h.assert(/hrs\/wk$/.test(await kpiVal(h, '#au-kpis', 'Est. admin hours saved')), 'hours saved KPI missing');
    // Template rules are present as cards with WHEN/THEN, target, frequency, runs, tags and a switch.
    for (const name of ['Crew en route SMS alert', 'Unapproved quote follow-up', 'Low racking stock alert', 'AS 4084 annual inspection reminder', 'High-risk licence expiry alert', 'Job completion & Xero invoice']) {
      const c = h.page.locator('#au-cards .au-card').filter({ hasText: name });
      h.assert(await c.count() === 1, `no card for ${name}`);
      const t = await c.innerText();
      h.assert(/WHEN:/.test(t) && /THEN:/.test(t) && /Target/.test(t) && /Frequency/.test(t) && /Runs/.test(t) && /Edit workflow/.test(t), `${name} card is missing template parts`);
      h.assert(await c.locator('.ds-toggle[role="switch"]').count() === 1 && await c.locator('.ds-chipline').count() >= 2, `${name} has no toggle or tags`);
    }
    // Category tabs with counts filter the cards.
    const tabs = h.page.locator('#view .ds-tab');
    const all = Number(await tabs.filter({ hasText: 'All automations' }).locator('.ds-count').innerText());
    h.assert(all === s.plt.rules.length, 'All automations count wrong');
    const invCount = Number(await tabs.filter({ hasText: 'Inventory & purchasing' }).locator('.ds-count').innerText());
    await h.act('au-tab', '[data-tab="compliance"]');
    const compCount = Number(await tabs.filter({ hasText: 'Compliance & HR' }).locator('.ds-count').innerText());
    const cats = await h.page.locator('#au-cards .au-card').evaluateAll(cs => cs.map(c => c.dataset.cat));
    h.assert(cats.length === compCount && cats.every(c => c === 'compliance') && cats.length >= 3, 'Compliance tab did not filter');
    await h.act('au-tab', '[data-tab="inventory"]');
    h.assert(await h.page.locator('#au-cards .au-card').count() === invCount, 'inventory tab count does not match cards');
    // The switch really switches the rule: off -> using parts below reorder raises no PO.
    const low = h.page.locator('#au-cards .au-card').filter({ hasText: 'Low racking stock alert' });
    const id = await low.getAttribute('data-rule');
    await low.locator('.ds-toggle').click(); await h.page.waitForTimeout(60);
    s = await h.state();
    h.assert(!s.plt.rules.find(r => r.id === id).on, 'toggle did not switch the rule off');
    h.assert(await h.page.locator(`#au-cards .au-card[data-rule="${id}"] .ds-toggle`).getAttribute('aria-checked') === 'false', 'switch does not show off');
    const posBefore = M(s).pos.length;
    await h.go('#/jobcost/J-2002'); await h.act('use-parts');
    await h.submit({ loc: 'VAN-1', sku: 'BEAM-2700', qty: 2 });
    s = await h.state();
    h.assert(M(s).pos.length === posBefore && !s.plt.runs.some(r => r.ruleId === id && !r.sample), 'switched-off rule still raised a PO');
    // Back on: the next item to cross its reorder point drafts a PO for that van and records the run.
    await h.go('#/automations'); await h.act('au-tab', '[data-tab="all"]');
    await h.page.locator(`#au-cards .au-card[data-rule="${id}"] .ds-toggle`).click(); await h.page.waitForTimeout(60);
    await h.go('#/jobcost/J-2002'); await h.act('use-parts');
    await h.submit({ loc: 'VAN-1', sku: 'RS-300', qty: 2 });
    s = await h.state();
    const po = M(s).pos.find(p => p.status === 'draft' && p.deliverTo === 'VAN-1' && p.lines.some(l => l.sku === 'RS-300'));
    h.assert(po, 'low stock rule did not draft a PO');
    h.assert(s.plt.runs.some(r => r.ruleId === id && r.event === 'stock:low' && r.outcome === 'done' && !r.sample), 'low stock run not recorded');
    // Scheduled checks: quote follow-up, AS 4084 reminder and licence alert fire once, never twice.
    await h.go('#/automations');
    await h.act('plt-sched-run');
    s = await h.state();
    const fu = s.outbox.find(o => o.channel === 'Outlook' && o.ref === 'Q-1001' && /Q-1001/.test(o.body) && o.status === 'Draft (not sent)');
    h.assert(fu, 'no follow-up draft for the quote sent 6 days ago');
    h.assert(!s.outbox.some(o => o.ref === 'Q-1002' && o.kind === 'Email draft'), 'followed up an expired quote');
    h.assert(s.outbox.some(o => o.ref === 'S-005' && /AS 4084/.test(o.body)), 'no AS 4084 reminder for the Perth site due in 21 days');
    h.assert(s.plt.notes.some(n => n.role === 'office' && /Forklift/.test(n.text) && /Jordan/.test(n.text)), 'no licence expiry alert for Jordan');
    const runs1 = s.plt.runs.length, out1 = s.outbox.length;
    await h.act('plt-sched-run');
    s = await h.state();
    h.assert(s.plt.runs.length === runs1 && s.outbox.length === out1, 'daily checks fired twice');
    // KPIs and card run counts follow the real runs.
    h.assert(await kpiVal(h, '#au-kpis', 'Actions triggered today') === String(doneToday(s)) && doneToday(s) >= t0 + 4, 'actions today did not follow the new runs');
    const qid = s.plt.rules.find(r => r.key === 'quote-followup').id;
    const weekRuns = s.plt.runs.filter(r => r.ruleId === qid && !r.test && r.outcome === 'done' && Date.now() - new Date(r.at) < 7 * 86400000).length;
    h.assert(await h.page.locator(`#au-cards .au-card[data-rule="${qid}"] .au-runs`).innerText() === String(weekRuns), 'runs this week wrong on the card');
    // Edit workflow, View logs and Execution history work.
    await h.page.locator(`#au-cards .au-card[data-rule="${qid}"] [data-act="plt-rule-edit"]`).click();
    h.assert((await h.page.locator('#modal-body h3').innerText()) === `Edit rule ${qid}`, 'Edit workflow did not open the rule');
    await h.page.locator('#modal button[value="cancel"]').click();
    await h.act('au-view', '[data-view="logs"]');
    h.assert((await h.page.locator('#plt-logs').innerText()).includes(`Automation rule ${id}`), 'View logs does not show the switch changes');
    await h.act('au-view', '[data-view="runs"]');
    h.assert((await h.page.locator('#plt-runs').innerText()).includes('schedule:licence-expiring'), 'execution history missing the scheduled run');
  },

  'DS-09': async h => {
    await h.open('#/reports');
    let s = await h.state();
    await kpiCards(h, '#rep-kpis', 4);
    h.assert(await h.page.locator('#rep-kpis .ds-delta').count() >= 3, 'KPI delta pills missing');
    const t = today(), from = addDays(t, -29);
    const inR = (d, a, b) => d >= a && d <= b;
    const hist = M(s).reportHistory.jobs;
    const rev30 = hist.filter(j => inR(j.date, from, t)).reduce((a, j) => a + j.revenue, 0);
    h.assert(await kpiVal(h, '#rep-kpis', 'Monthly revenue') === dollars(rev30), `30-day revenue should be ${dollars(rev30)}`);
    const prev = hist.filter(j => inR(j.date, addDays(t, -59), addDays(t, -30))).reduce((a, j) => a + j.revenue, 0);
    h.assert((await h.page.locator('#rep-kpis .ds-kpi').first().innerText()).includes(dollars(prev)), 'previous-period comparison missing');
    const cost = hist.filter(j => inR(j.date, from, t)).reduce((a, j) => a + j.material + j.labour + j.subs, 0);
    h.assert(await kpiVal(h, '#rep-kpis', 'Avg. gross margin') === `${(((rev30 - cost) / rev30) * 100).toFixed(1)}%`, 'margin KPI wrong');
    h.assert((await h.page.locator('#rep-kpis').innerText()).includes('Target: 35.0% minimum'), '35% target missing');
    // Chart: one group per month with revenue/material bars and a labour line; service bars add up to revenue.
    h.assert(await h.page.locator('#rep-chart .rp-m').count() >= 6 && await h.page.locator('#rep-chart polyline.rp-lab').count() === 1, 'chart bars or labour line missing');
    const month = t.slice(0, 7);
    const mRev = hist.filter(j => j.date.startsWith(month)).reduce((a, j) => a + j.revenue, 0);
    h.assert((await h.page.locator(`#rep-chart .rp-m[data-month="${month}"] title`).textContent()).includes(`revenue ${(mRev / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })}`), 'current month bar does not match job data');
    const svc = await h.page.locator('#rep-service [data-service] .ds-share b').allInnerTexts();
    const svcSum = svc.reduce((a, x) => a + Number(x.replace(/[$,]/g, '')), 0);
    h.assert(svc.length === 4 && Math.abs(svcSum * 100 - rev30) < 400, 'service-type bars do not add up to revenue');
    // Crew table lists every crew lead with a margin pill.
    const crews = new Set(hist.filter(j => inR(j.date, from, t)).map(j => j.crew));
    h.assert(await h.page.locator('#rep-crews tbody tr').count() === crews.size && await h.page.locator('#rep-crews tbody .ds-status').count() === crews.size, 'crew table rows do not match crews in the period');
    // Live work flows in: approve and invoice J-2003, revenue goes up by the invoice.
    await h.go('#/job/J-2003'); await h.act('job-approve'); await h.act('job-invoice');
    s = await h.state();
    const inv = s.jobs.find(j => j.id === 'J-2003').invoice;
    h.assert(inv, 'invoice not drafted');
    await h.go('#/reports');
    h.assert(await kpiVal(h, '#rep-kpis', 'Monthly revenue') === dollars(rev30 + inv.cents), 'new invoice did not reach the revenue KPI');
    h.assert((await h.page.locator('#rep-crews').innerText()).includes('Ana Silva'), 'live job crew missing');
    // Period selector: Australian financial year from 1 July.
    await h.page.selectOption('#rep-period', 'fy'); await h.page.waitForTimeout(80);
    const fyStart = `${Number(t.slice(5, 7)) >= 7 ? t.slice(0, 4) : Number(t.slice(0, 4)) - 1}-07-01`;
    h.assert((await h.page.locator('#rep-period-label').innerText()).includes('from 1 July'), 'FY label missing');
    const imported = M(s).history.filter(x => inR(x.closedAt, fyStart, t));
    const fyRev = hist.filter(j => inR(j.date, fyStart, t)).reduce((a, j) => a + j.revenue, 0) + imported.reduce((a, x) => a + x.revenue, 0) + inv.cents;
    h.assert(await kpiVal(h, '#rep-kpis', 'FY revenue to date') === dollars(fyRev), `FY revenue should be ${dollars(fyRev)}`);
    // CSV export of the period's jobs.
    const csv = await csvOf(h, 'rep-export');
    const nFy = hist.filter(j => inR(j.date, fyStart, t)).length + imported.length + 1;
    h.assert(/^rackvant-report-fy-/.test(csv.name) && csv.lines[0].startsWith('Job,Date,Service,Crew lead') && csv.lines.length - 1 === nFy, `report CSV has ${csv.lines.length - 1} rows, want ${nFy}`);
    h.assert(csv.lines.some(l => l.startsWith('J-2003,') && l.endsWith(',CRM')), 'live job missing from CSV');
  },
};
