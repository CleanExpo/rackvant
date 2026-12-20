// Design-system checks for the field screens in people.js (round 3): Dispatch & routes day timeline (DS-04,
// template 2-dispatch-routes.jpg) and Technicians & crews (DS-06, template 4-technicians.jpg).
// The browser clock is pinned to Monday 15 Feb 2027 (a working day in AU and NZ), so the seed's "tomorrow"
// booking (J-2002, Port Botany, Jordan, 08:00, 32 bays = 3.5 h) is on Tuesday 16 Feb.

const MONDAY = '2027-02-15', TUE = '2027-02-16';
const pin = (h, t = '06:00') => h.page.clock.install({ time: new Date(`${MONDAY}T${t}:00Z`) });
const at = (h, t) => h.page.clock.setFixedTime(new Date(`${MONDAY}T${t}:00Z`));
const modalOpen = h => h.page.locator('#modal[open]').count();
async function cancelModal(h) { if (await modalOpen(h)) await h.page.locator('#modal button[value="cancel"]').click(); await h.page.waitForTimeout(60); }
const job = (s, id) => s.jobs.find(j => j.id === id);
const box = loc => loc.boundingBox();
const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;
const daysUntil = d => Math.round((new Date(d + 'T00:00') - new Date(MONDAY + 'T00:00')) / 86400000);

export default {
  'DS-04': async h => {
    await pin(h);
    await h.open('#/dispatch');
    // the week board is still there, with a Day / Week switch
    h.assert(await h.page.locator('#view table.dispatch').count(), 'week board missing');
    await h.act('dispatch-view', '[data-tab="day"]');
    h.assert(await h.page.evaluate(() => location.hash) === `#/dispatch/${MONDAY}`, 'Day tab did not open today\'s day view');
    const day = h.page.locator('#dsp-day');
    h.assert(await day.getAttribute('data-date') === MONDAY, 'day view not on Monday');
    const axis = await h.page.locator('#view .dsp-axis span').allInnerTexts();
    h.assert(axis.length === 11 && axis[0] === '7 am' && axis[10] === '5 pm', `hour axis is not 7 am to 5 pm: ${axis.join(',')}`);
    // unassigned jobs: hours and quote value come from the job, enquiries need a quote first
    let s = await h.state();
    const E = s.jobs.find(j => j.type === 'inspection' && j.stage === 'quoted' && !j.booking);
    h.assert(E, 'seed has no quoted, unbooked inspection');
    const val = E.quote.lines.reduce((a, l) => a + l.cents, 0);
    const card = h.page.locator(`#dsp-unassigned [data-unassigned="${E.id}"]`);
    const ct = await card.innerText();
    h.assert(/2 h on site/.test(ct) && ct.includes(`$${(val / 100).toLocaleString('en-AU', { minimumFractionDigits: 2 })}`), `unassigned card lacks hours or quote value: ${ct}`);
    h.assert(/Needs a quote first/.test(await h.page.locator('#dsp-unassigned [data-unassigned="J-2001"]').innerText()), 'enquiry offered for booking without a quote');
    // booking from the card runs the same rules: Ana on approved leave is refused and nothing changes
    const lv = s.ppl.leave.find(l => l.staffId === 'P-04' && l.status === 'approved');
    const before = s.outbox.length;
    await card.locator('[data-act="dispatch-book-job"]').click();
    await h.submit({ staffId: 'P-04', date: lv.from, start: '08:00' });
    h.assert(/on approved/i.test(await h.toastText()), 'leave clash not refused from the unassigned card');
    s = await h.state(); h.assert(!job(s, E.id).booking && s.outbox.length === before, 'refused booking changed something');
    await h.fill({ staffId: 'P-03', date: MONDAY, start: '07:00' });
    await h.page.locator('#modal button[value="ok"]').click(); await h.page.waitForTimeout(150);
    s = await h.state(); const b = job(s, E.id);
    h.assert(b.stage === 'booked' && b.booking.at === `${MONDAY}T07:00` && b.inspectorId === 'P-03' && b.booking.hours === 2, 'unassigned job not booked');
    h.assert(s.outbox.some(o => o.ref === E.id && o.kind === 'Calendar event'), 'no Outlook event for the booking');
    h.assert(!(await h.page.locator(`#dsp-unassigned [data-unassigned="${E.id}"]`).count()), 'booked job still listed as unassigned');
    // the block sits at 07:00 and is 2 of the 10 hours wide
    const track = h.page.locator('#view .dsp-row[data-staff="P-03"] .dsp-track');
    const blk = h.page.locator(`#view .dsp-row[data-staff="P-03"] .dsp-job[data-job="${E.id}"]`);
    h.assert(await blk.count(), 'booked job not on the timeline');
    let tb = await box(track), bb = await box(blk);
    h.assert(near(bb.x, tb.x) && near(bb.width, tb.width * 0.2), `block not placed 07:00-09:00 (x ${bb.x - tb.x}, w ${bb.width}/${tb.width})`);
    // current-time line and crew status follow the clock
    await at(h, '08:10'); await h.go('#/dispatch/day'); await h.go(`#/dispatch/${MONDAY}`);
    const now = h.page.locator('#view .dsp-now');
    h.assert(await now.getAttribute('data-now') === '490', 'current-time line not at 8:10');
    const nb = await box(now); tb = await box(track);
    h.assert(near(nb.x + 1, tb.x + tb.width * (70 / 600), 4), 'current-time line in the wrong place');
    h.assert(/8:10 am/.test(await now.innerText()), 'current-time label missing');
    const st = id => h.page.locator(`#view .dsp-row[data-staff="${id}"]`).getAttribute('data-status');
    h.assert(await st('P-03') === 'On site' && await st('P-01') === 'Idle', `statuses wrong at 8:10: Jordan ${await st('P-03')}, Mario ${await st('P-01')}`);
    h.assert(/On site/.test(await h.page.locator('#view .dsp-row[data-staff="P-03"] .dsp-pill').innerText()), 'status pill not shown');
    h.assert(/with Tegan Moore/.test(await h.page.locator('#view .dsp-row[data-staff="P-03"] .dsp-who').innerText()), 'crew member not listed on the van row');
    await at(h, '06:30'); await h.go('#/dispatch/day'); await h.go(`#/dispatch/${MONDAY}`);
    h.assert(await st('P-03') === 'Travel', `not travelling at 06:30: ${await st('P-03')}`);
    h.assert(!(await h.page.locator('#view .dsp-now').count()), 'current-time line drawn before 07:00');
    // route schematic lists the stop for its region (no street map)
    const route = await h.page.locator('#dsp-routes [data-region="NSW"]').innerText();
    h.assert(/Van 02/.test(route) && /Eastern Creek overflow · 07:00–09:00/.test(route), `route panel missing the stop: ${route}`);
    // next day: travel block ends where the job starts, with travelMins from the region pair
    await h.act('dispatch-day', '[data-d="1"]');
    h.assert(await h.page.evaluate(() => location.hash) === `#/dispatch/${TUE}`, 'next-day button did not move to Tuesday');
    const j2 = h.page.locator('#view .dsp-row[data-staff="P-03"] .dsp-job[data-job="J-2002"]');
    h.assert(await j2.getAttribute('data-from') === '480' && await j2.getAttribute('data-to') === '690', 'J-2002 not 08:00-11:30');
    const tr = h.page.locator('#view .dsp-travel[data-travel-for="J-2002"]');
    const mins = await h.page.evaluate(() => window.RV.api.people.travelMins('S-001', 'S-001'));
    h.assert(await tr.getAttribute('data-mins') === String(mins), 'travel block minutes differ from travelMins');
    const trb = await box(tr), j2b = await box(j2); tb = await box(track);
    h.assert(near(trb.x + trb.width, j2b.x, 2) && near(trb.width, tb.width * (mins / 600), 3), 'travel block not placed before the job');
    // region filter narrows the crews
    await h.page.selectOption('#dsp-region', 'QLD'); await h.page.waitForTimeout(80);
    const rows = await h.page.locator('#view .dsp-row').evaluateAll(r => r.map(x => x.dataset.staff));
    h.assert(rows.length === 1 && rows[0] === 'P-05', `region filter wrong: ${rows}`);
    // Ana shows Leave on a leave day
    await h.page.selectOption('#dsp-region', ''); await h.go(`#/dispatch/${lv.from}`);
    h.assert(await st('P-04') === 'Leave', 'leave not shown as crew status');
    // design: white 12px cards
    const css = await day.evaluate(e => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopLeftRadius]; });
    h.assert(css[0] === 'rgb(255, 255, 255)' && css[1] === '12px', `timeline card style ${css}`);
  },

  'DS-06': async h => {
    await pin(h);
    await h.open('#/dispatch');
    // Jordan is booked from 07:00 on Monday through the board, then it is 08:00
    let s = await h.state(); const E = s.jobs.find(j => j.type === 'inspection' && j.stage === 'quoted' && !j.booking);
    await h.page.locator(`#view [data-act="dispatch-assign"][data-staff="P-03"][data-date="${MONDAY}"]`).click();
    await h.submit({ job: E.id, start: '07:00' });
    await at(h, '08:00');
    await h.go('#/technicians');
    s = await h.state();
    // KPI row computed from state
    const k = h.page.locator('#view .ds-kpi');
    h.assert(await k.count() === 4 && await h.page.locator('#view .ds-kpi .ds-chip svg').count() === 4, 'KPI row needs 4 cards with icon chips');
    const vals = await h.page.locator('#view .ds-kpi-val b').allInnerTexts();
    const field = s.ppl.staff.filter(p => p.status !== 'inactive' && (p.type === 'Apprentice' || p.skills.some(x => ['inspection', 'repair', 'install'].includes(x))));
    const subs = s.subcontractors.filter(x => x.active);
    const soon = s.ppl.staff.filter(p => p.status !== 'inactive').flatMap(p => p.licences).filter(l => l.expires && daysUntil(l.expires) >= 0 && daysUntil(l.expires) <= 30).length;
    h.assert(vals[0] === String(field.length + subs.length), `total ${vals[0]} != ${field.length + subs.length}`);
    h.assert(vals[1] === '2', `active on site should be Jordan + apprentice Tegan riding in Van 02, got ${vals[1]}`);
    h.assert(vals[2] === String(soon), `licences expiring ${vals[2]} != ${soon}`);
    h.assert(/^\d+%$/.test(vals[3]), 'utilisation not a percentage');
    // Jordan's card: on site, presence dot, van, current job, licence chips, amber renewal line
    const jc = h.page.locator('#view .ds-tech[data-tech="P-03"]');
    const jt = await jc.innerText();
    const lf = s.ppl.staff.find(p => p.id === 'P-03').licences.find(l => l.kind === 'Forklift licence (LF)');
    h.assert(await jc.getAttribute('data-status') === 'On-site' && await jc.locator('.ds-dot.green').count(), 'Jordan not on site with a green dot');
    h.assert(/Van 02 · Toyota HiAce/.test(jt) && jt.includes(`#${E.id}`) && /White card/.test(jt) && /Forklift LF/.test(jt), `Jordan card incomplete: ${jt}`);
    h.assert(await jc.locator('.ds-cert').getAttribute('data-cert') === 'amber' && jt.includes(`Forklift LF renews in ${daysUntil(lf.expires)} d`), 'amber renewal line wrong');
    const kai = h.page.locator('#view .ds-tech[data-tech="P-05"]');
    h.assert(await kai.locator('.ds-cert').getAttribute('data-cert') === 'red' && /White card expired \d+ d ago/.test(await kai.innerText()), 'expired licence not red');
    h.assert(await kai.getAttribute('data-status') === 'Not bookable', 'Kai with an expired white card shown as available');
    h.assert(await h.page.locator('#view .ds-tech[data-tech="P-01"] .ds-cert').getAttribute('data-cert') === 'green' && /All active/.test(await h.page.locator('#view .ds-tech[data-tech="P-01"]').innerText()), 'Mario not all active');
    h.assert(await h.page.locator('#view .ds-tech[data-tech="P-01"] a[href="#/person/P-01"]').count(), 'no profile & schedule link');
    // tabs with counts: subcontractors come from S.subcontractors
    const subTab = h.page.locator('#view [data-act="tech-tab"][data-tab="sub"]');
    h.assert((await subTab.innerText()).includes(String(s.subcontractors.length)), 'subcontractor tab count wrong');
    await subTab.click(); await h.page.waitForTimeout(80);
    let groups = await h.page.locator('#view .ds-tech').evaluateAll(c => c.map(x => x.dataset.group));
    h.assert(groups.length === s.subcontractors.length && groups.every(g => g === 'sub'), `subcontractor tab shows ${groups}`);
    const sc3 = await h.page.locator('#view .ds-tech[data-tech="SC-03"] .ds-cert').getAttribute('data-cert');
    h.assert(sc3 === 'red', 'expired subcontractor insurance not red');
    await h.act('tech-tab', '[data-tab="apprentice"]');
    const ids = await h.page.locator('#view .ds-tech').evaluateAll(c => c.map(x => x.dataset.tech));
    h.assert(ids.length === 1 && ids[0] === 'P-06', `apprentice tab shows ${ids}`);
    h.assert(await h.page.locator('#view .ds-tech[data-tech="P-06"]').getAttribute('data-status') === 'On-site', 'apprentice riding with Jordan not on site');
    // filter by licence: in-date forklift only
    await h.act('tech-tab', '[data-tab="all"]');
    await h.page.selectOption('#tech-lic', 'forklift'); await h.page.waitForTimeout(80);
    const fl = await h.page.locator('#view .ds-tech').evaluateAll(c => c.map(x => x.dataset.tech));
    const want = s.ppl.staff.filter(p => p.status !== 'inactive' && p.licences.some(l => l.cat === 'forklift' && (!l.expires || daysUntil(l.expires) >= 0))).map(p => p.id);
    h.assert(want.every(id => fl.includes(id)) && !fl.includes('P-05') && !fl.includes('P-02'), `licence filter wrong: ${fl}`);
    await h.page.selectOption('#tech-lic', '');
    // search filters cards in place
    await h.page.fill('#tech-q', 'transit');
    const vis = await h.page.locator('#view .ds-tech:visible').evaluateAll(c => c.map(x => x.dataset.tech));
    h.assert(vis.length === 2 && vis.includes('P-01') && vis.includes('P-04'), `search for Transit vans shows ${vis}`);
    // renewing Kai's white card turns his line green and makes him bookable
    await h.go('#/person/P-05');
    const wc = s.ppl.staff.find(p => p.id === 'P-05').licences.find(l => /White card/.test(l.kind));
    await h.act('ppl-renew', `[data-id="P-05"][data-l="${wc.id}"]`); await h.submit({ expires: '2031-01-31' });
    await h.go('#/technicians');
    h.assert(await kai.locator('.ds-cert').getAttribute('data-cert') === 'green' && await kai.getAttribute('data-status') === 'Available', 'renewal did not update the card');
    // design: white 12px cards in a grid
    const css = await jc.evaluate(e => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopLeftRadius, getComputedStyle(e.parentElement).display]; });
    h.assert(css[0] === 'rgb(255, 255, 255)' && css[1] === '12px' && css[2] === 'grid', `card style ${css}`);
  },
};
