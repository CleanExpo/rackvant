// Checks for the people & operations module (public/playground/modules/people.js).
// Each check drives the UI (buttons, modals, role switcher) and then asserts on saved state and visible text.

const modalOpen = h => h.page.locator('#modal[open]').count();
async function cancelModal(h) { if (await modalOpen(h)) await h.page.locator('#modal button[value="cancel"]').click(); await h.page.waitForTimeout(60); }
async function quoteJ2001(h) {
  await h.go('#/job/J-2001'); await h.act('job-quote'); await h.submit();
  const s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2001').stage === 'quoted', 'J-2001 not quoted');
}
const cell = (h, staff, date) => h.page.locator(`#view [data-act="dispatch-assign"][data-staff="${staff}"]${date ? `[data-date="${date}"]` : ''}`);
async function dispatch(h, staff, date, values, which = 'first') {
  await h.go('#/dispatch');
  const c = cell(h, staff, date); h.assert(await c.count(), `no dispatch cell for ${staff} ${date || ''}`);
  await (which === 'last' ? c.last() : c.first()).click(); await h.page.waitForTimeout(60);
  await h.submit(values);
}
const dates = (h, staff) => h.page.evaluate(s => [...document.querySelectorAll(`#view [data-act="dispatch-assign"][data-staff="${s}"]`)].map(b => b.dataset.date), staff);

export default {
  'PPL-01': async h => {
    await h.open('#/team');
    for (const t of ['Mario Bianchi', 'Jordan Reid', 'Ana Silva', 'Tegan Moore', 'Sam Patel', 'Apprentice', 'Casual']) await h.see(t);
    await h.act('ppl-new');
    await h.submit({ name: 'Lee Chen', role: 'Racking inspector', type: 'Part-time', country: 'AU', base: 'Melbourne VIC', email: 'lee@rackvant.example', phone: '0400 900 099', managerId: 'P-03', skills: 'inspection', pay: 44, hoursPerWeek: 24 });
    const s = await h.state();
    const p = s.ppl.staff.find(x => x.name === 'Lee Chen');
    h.assert(p && p.managerId === 'P-03' && p.type === 'Part-time' && p.status === 'onboarding', 'new person not saved with manager/type/status');
    h.assert(s.outbox.some(o => o.kind === 'Welcome email draft' && /Fair Work Information Statement/.test(o.body)), 'no welcome draft with FWIS');
    await h.go('#/team');
    const row = await h.page.locator('#view tr', { hasText: 'Lee Chen' }).innerText();
    h.assert(/Jordan Reid/.test(row) && /Part-time/.test(row) && /onboarding/.test(row), 'directory row missing manager/type/status');
  },
  'PPL-02': async h => {
    await h.open('#/job/J-2001'); await quoteJ2001(h);
    await dispatch(h, 'P-07', null, { job: 'J-2001' }, 'last');
    h.assert(/onboarding/i.test(await h.toastText()), 'no onboarding block message');
    let s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2001').stage === 'quoted', 'booked someone still onboarding');
    await cancelModal(h);
    await h.go('#/person/P-07'); await h.see('Super choice form');
    for (const k of ['super', 'induction', 'cleis']) await h.act('ppl-onb', `[data-k="${k}"]`);
    s = await h.state(); const sam = s.ppl.staff.find(p => p.id === 'P-07');
    h.assert(sam.status === 'active' && Object.values(sam.onboarding).every(Boolean), 'onboarding not completed');
    await h.see('complete');
    await dispatch(h, 'P-07', null, { job: 'J-2001' }, 'last');
    s = await h.state(); const j = s.jobs.find(x => x.id === 'J-2001');
    h.assert(j.stage === 'booked' && j.inspectorId === 'P-07', 'could not roster after onboarding complete');
  },
  'PPL-03': async h => {
    await h.open('#/licences');
    await h.see('Forklift licence (LF)'); await h.see('expired'); await h.see('expires in');
    const s0 = await h.state();
    const jordanLF = s0.ppl.staff.find(p => p.id === 'P-03').licences.find(l => l.kind === 'Forklift licence (LF)');
    const row = await h.page.locator('#view tr', { hasText: 'Jordan Reid' }).filter({ hasText: 'Forklift' }).innerText();
    h.assert(/expires in \d+ d/.test(row), '30-day alert not shown for Jordan forklift');
    await h.act('lic-remind');
    let s = await h.state();
    const rem = s.outbox.filter(o => o.kind === 'Licence renewal reminder');
    h.assert(rem.some(o => o.to === 'jordan@rackvant.example') && rem.some(o => o.to === 'ana@rackvant.example'), 'reminders for 30 and 60 day expiries not drafted');
    h.assert(!rem.some(o => o.to === 'mario@rackvant.example'), 'reminder sent for an in-date licence');
    h.assert(jordanLF.expires, 'seed missing');
    // Kai's white card has expired: he cannot be booked until the renewal is recorded
    h.assert(!(await h.page.evaluate(() => window.RV.api.people.qualified('P-05', 'inspection').ok)), 'expired ticket did not block');
    const kaiWC = s.ppl.staff.find(p => p.id === 'P-05').licences.find(l => l.cat === 'induction');
    await h.act('ppl-renew', `[data-l="${kaiWC.id}"]`);
    const d = new Date(Date.now() + 400 * 86400000).toISOString().slice(0, 10);
    await h.submit({ expires: d });
    s = await h.state();
    h.assert(s.ppl.staff.find(p => p.id === 'P-05').licences.find(l => l.id === kaiWC.id).expires === d, 'renewal not saved');
    h.assert(await h.page.evaluate(() => window.RV.api.people.qualified('P-05', 'inspection').ok), 'renewal did not unblock');
  },
  'PPL-04': async h => {
    await h.open('#/me', 'inspector');
    await h.see('Your timesheets');
    await h.act('ts-new');
    await h.submit({ jobId: 'J-2002', hours: 3, kind: 'Ordinary', note: 'Inspection, Port Botany runs A to D' });
    let s = await h.state();
    const t = s.ppl.timesheets.find(x => x.staffId === 'P-03' && x.jobId === 'J-2002' && x.hours === 3);
    h.assert(t && t.status === 'submitted', 'timesheet not submitted by inspector');
    h.assert(await h.page.evaluate(() => window.RV.api.people.labourCents('J-2002')) === 0, 'unapproved hours counted as cost');
    await h.go('#/timesheets');
    h.assert(!(await h.page.locator('#view [data-act="ts-approve"]').count()), 'inspector can approve');
    await h.role('owner'); await h.go('#/timesheets');
    await h.act('ts-approve', `[data-id="${t.id}"]`);
    s = await h.state(); h.assert(s.ppl.timesheets.find(x => x.id === t.id).status === 'approved', 'not approved');
    const cents = await h.page.evaluate(() => window.RV.api.people.labourCents('J-2002'));
    h.assert(cents === Math.round(3 * Math.round(4500 * 1.235)), `labour cost wrong: ${cents}`);
    await h.act('ts-payroll');
    s = await h.state();
    const au = s.outbox.find(o => o.channel === 'Xero Payroll' && /\(AU\)/.test(o.subject));
    h.assert(au && au.status === 'Draft (not sent)', 'no Xero Payroll AU draft');
    h.assert(/Jordan Reid[\s\S]*Ordinary Hours: 3 h @ \$45\.00 = \$135\.00[\s\S]*Superannuation guarantee 12% of OTE: \$16\.20/.test(au.body), 'pay run lines / 12% super wrong');
    h.assert(s.outbox.some(o => o.channel === 'Xero Payroll' && /\(NZ\)/.test(o.subject) && /KiwiSaver employer contribution 3\.5%/.test(o.body)), 'NZ pay run missing KiwiSaver');
    h.assert(s.ppl.timesheets.find(x => x.id === t.id).status === 'exported', 'timesheet not marked exported');
  },
  'PPL-05': async h => {
    await h.open('#/me', 'inspector');
    const d = await h.page.evaluate(() => window.RV.api.people.freeSlots(window.RV.today(), 10).find(s => s.staffId === 'P-03').date);
    await h.act('leave-new');
    await h.submit({ kind: 'Annual leave', from: d, to: d, note: 'Moving house' });
    let s = await h.state();
    const l = s.ppl.leave.find(x => x.staffId === 'P-03' && x.from === d);
    h.assert(l && l.status === 'pending', 'leave not requested');
    await h.role('owner');
    await quoteJ2001(h);
    await h.go('#/leave'); await h.see('Moving house');
    await h.act('leave-approve', `[data-id="${l.id}"]`);
    s = await h.state(); h.assert(s.ppl.leave.find(x => x.id === l.id).status === 'approved', 'not approved');
    await dispatch(h, 'P-03', d, { job: 'J-2001' });
    h.assert(/approved annual leave/i.test(await h.toastText()), 'leave did not block booking');
    s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2001').stage === 'quoted', 'booked onto leave');
  },
  'PPL-06': async h => {
    await h.open('#/permissions');
    await h.act('role-new');
    await h.submit({ label: 'Scheduler', m_dispatch: true, m_jobs: true, approve: true });
    let s = await h.state(); h.assert(s.ppl.roles.some(r => r.key === 'r-scheduler' && r.modules.includes('dispatch') && r.modules.includes('jobs')), 'role not saved');
    await h.role('r-scheduler');
    const nav = await h.page.locator('#nav').innerText();
    h.assert(/Dispatch board/.test(nav) && /Jobs/.test(nav) && !/Leads/.test(nav) && !/Timesheets/.test(nav), 'custom role nav wrong');
    await h.go('#/leads'); h.assert(!/Website enquiries land/.test(await h.view()), 'custom role could open Leads');
    await h.go('#/timesheets'); h.assert(!/Send to Xero Payroll/.test(await h.view()), 'custom role could open Timesheets');
    await h.role('owner'); await h.go('#/permissions');
    await h.act('role-toggle', '[data-key="r-scheduler"][data-mod="leave"]');
    s = await h.state(); h.assert(s.ppl.roles.find(r => r.key === 'r-scheduler').modules.includes('leave'), 'toggle not saved');
    await h.role('r-scheduler');
    h.assert(/Leave/.test(await h.page.locator('#nav').innerText()), 'granted module not visible');
    await h.go('#/leave'); await h.see('Once a manager approves it');
    await h.go('#/permissions'); h.assert(!/Built-in roles are fixed/.test(await h.view()), 'custom role reached permissions');
  },
  'PPL-07': async h => {
    await h.open('#/orgchart');
    h.assert(await h.page.locator('#org-tree li[data-person="P-01"] li[data-person="P-03"] li[data-person="P-06"]').count(), 'tree not built from managerId');
    await h.go('#/person/P-05'); await h.act('ppl-edit'); await h.submit({ managerId: 'P-03' });
    await h.go('#/person/P-01'); await h.act('ppl-edit'); await h.submit({ managerId: 'P-05' });
    h.assert(/cannot report to someone who reports to them/.test(await h.toastText()), 'reporting loop allowed');
    await cancelModal(h);
    const s = await h.state(); h.assert(s.ppl.staff.find(p => p.id === 'P-05').managerId === 'P-03' && !s.ppl.staff.find(p => p.id === 'P-01').managerId, 'manager change wrong');
    await h.go('#/orgchart');
    h.assert(await h.page.locator('#org-tree li[data-person="P-03"] li[data-person="P-05"]').count(), 'org chart did not redraw');
    await h.see('3 direct reports');
  },
  'PPL-08': async h => {
    await h.open('#/whs', 'inspector');
    await h.act('whs-new');
    await h.submit({ kind: 'Incident', severity: 'High', siteId: 'S-001', description: 'Beam dislodged by forklift and fell into the aisle; nobody hurt.', notifiable: true });
    let s = await h.state();
    const i = s.ppl.incidents.find(x => /Beam dislodged/.test(x.description));
    h.assert(i && i.staffId === 'P-03' && i.notifiable && i.status === 'open', 'incident not logged');
    h.assert(s.outbox.some(o => o.kind === 'Regulator notification draft' && /SafeWork/.test(o.to)), 'no regulator draft');
    await h.role('owner'); await h.go('#/whs');
    await h.act('whs-close', `[data-id="${i.id}"]`);
    h.assert((await h.state()).ppl.incidents.find(x => x.id === i.id).status === 'open', 'closed without actions');
    await h.act('whs-action', `[data-id="${i.id}"]`);
    await h.submit({ text: 'Fit beam safety locks to every beam in Run D', control: 'Engineering', ownerId: 'P-02' });
    await h.act('whs-close', `[data-id="${i.id}"]`);
    h.assert(/still open/.test(await h.toastText()), 'no open-action block');
    s = await h.state(); const a = s.ppl.incidents.find(x => x.id === i.id).actions[0];
    await h.act('whs-done', `[data-a="${a.id}"]`);
    await h.act('whs-close', `[data-id="${i.id}"]`);
    s = await h.state(); h.assert(s.ppl.incidents.find(x => x.id === i.id).status === 'closed', 'not closed after actions done');
  },
  'PPL-09': async h => {
    await h.open('#/training');
    await h.act('ppl-train');
    await h.submit({ staffId: 'P-07', course: 'Company induction', provider: 'RACKVANT (internal)' });
    let s = await h.state();
    h.assert(s.ppl.training.some(t => t.staffId === 'P-07' && t.course === 'Company induction'), 'training not recorded');
    h.assert(s.ppl.staff.find(p => p.id === 'P-07').onboarding.induction === true, 'induction did not tick onboarding');
    const row = await h.page.locator('#view tr', { hasText: 'Sam Patel' }).first().innerText();
    h.assert(!/^Sam Patel\s+—/.test(row.trim()), 'matrix cell not filled');
    await h.go('#/person/P-07'); await h.see('Company induction');
    const fut = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await h.go('#/training'); await h.act('ppl-train'); await h.submit({ staffId: 'P-06', course: 'Manual handling', date: fut });
    h.assert(/future/.test(await h.toastText()), 'future training accepted');
  },
  'SCH-02': async h => {
    await h.open('#/job/J-2001'); await quoteJ2001(h);
    await h.go('#/dispatch');
    const ths = await h.page.locator('#view table.dispatch thead th').count();
    h.assert(ths === 11, `expected 10 day columns, got ${ths - 1}`);
    for (const n of ['Jordan Reid', 'Ana Silva', 'Kai Walker', 'Tegan Moore']) await h.see(n);
    const anaFree = (await dates(h, 'P-04'))[(await dates(h, 'P-04')).length - 1];
    await dispatch(h, 'P-04', anaFree, { job: 'J-2001', start: '07:30', hours: 5 });
    const s = await h.state(); const j = s.jobs.find(x => x.id === 'J-2001');
    h.assert(j.stage === 'booked' && j.booking.at === `${anaFree}T07:30` && j.inspector === 'Ana (inspector)' && j.booking.hours === 5, 'job not booked from the board');
    await h.go('#/dispatch');
    h.assert(/J-2001/.test(await h.page.locator(`#view td[data-staff="P-04"][data-date="${anaFree}"]`).innerText()), 'board cell does not show the job');
  },
  'SCH-03': async h => {
    await h.open('#/job/J-2001'); await quoteJ2001(h);
    let s = await h.state();
    const lv = s.ppl.leave.find(l => l.staffId === 'P-04' && l.status === 'approved');
    await h.go('#/dispatch');
    await dispatch(h, 'P-04', lv.from, { job: 'J-2001' });
    h.assert(/on approved/i.test(await h.toastText()), 'leave clash not blocked');
    await cancelModal(h);
    const ds = await dates(h, 'P-03');
    const d = ds[ds.length - 1];
    await dispatch(h, 'P-03', d, { job: 'J-2001' });
    s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2001').inspectorId === 'P-03', 'first booking failed');
    await dispatch(h, 'P-03', d, { job: 'J-2002' });
    h.assert(/already booked/i.test(await h.toastText()), 'double booking not blocked');
    s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2002').booking.at.slice(0, 10) !== d, 'double booked');
  },
  'SCH-04': async h => {
    await h.open('#/job/J-2001'); await quoteJ2001(h);
    const ds = await (async () => { await h.go('#/dispatch'); return dates(h, 'P-06'); })();
    const d = ds[ds.length - 1];
    await dispatch(h, 'P-06', d, { job: 'J-2001' });
    h.assert(/not qualified for inspection/i.test(await h.toastText()), 'unqualified apprentice not blocked');
    await cancelModal(h);
    await dispatch(h, 'P-05', d, { job: 'J-2001' });
    h.assert(/expired/i.test(await h.toastText()), 'expired white card not blocked');
    await cancelModal(h);
    let s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2001').stage === 'quoted', 'blocked booking went through');
    // record Kai's renewal on his page, then he can take the job
    const wc = s.ppl.staff.find(p => p.id === 'P-05').licences.find(l => l.cat === 'induction');
    await h.go('#/person/P-05'); await h.act('ppl-renew', `[data-l="${wc.id}"]`); await h.submit();
    await dispatch(h, 'P-05', d, { job: 'J-2001' });
    s = await h.state(); h.assert(s.jobs.find(j => j.id === 'J-2001').inspectorId === 'P-05', 'qualified, in-date person could not be booked');
  },
  'SCH-05': async h => {
    await h.open('#/job/J-2001'); await quoteJ2001(h);
    await h.go('#/dispatch');
    const ds = await dates(h, 'P-03'); const d = ds[ds.length - 1];
    await dispatch(h, 'P-03', d, { job: 'J-2001', start: '09:00' });
    const s = await h.state();
    const mine = s.outbox.filter(o => o.ref === 'J-2001');
    const conf = mine.find(o => o.kind === 'Booking confirmation draft');
    h.assert(conf && conf.to === 'mick@banksiahw.example' && conf.status === 'Draft (not sent)' && /09:00/.test(conf.body), 'no customer confirmation draft');
    const sms = mine.find(o => o.channel === 'SMS' && /Day-before reminder/.test(o.kind));
    h.assert(sms && sms.to === '0400 222 301', 'no SMS reminder to site contact');
    const prev = (() => { let x = new Date(d + 'T12:00'); do { x = new Date(x.getTime() - 86400000); } while ([0, 6].includes(x.getDay())); return x.toISOString().slice(0, 10); })();
    h.assert(sms.status.includes(prev), `reminder not scheduled for the working day before (${sms.status})`);
    h.assert(mine.some(o => o.kind === 'Calendar event' && /jordan@rackvant\.example/.test(o.to)), 'no Outlook calendar event for the inspector');
    await h.go('#/outbox'); await h.see('Day-before reminder');
  },
  'OPS-06': async h => {
    await h.open('#/job/J-2002', 'inspector');
    await h.see('Pre-start SWMS/JHA not signed');
    const before = (await h.state()).jobs.find(j => j.id === 'J-2002').findings.length;
    await h.act('job-finding');
    await h.page.locator('#modal[open]').getByText('Pre-start SWMS/JHA').first().waitFor();
    await h.submit({ c0: true, c1: true, c2: true, c3: true, c4: true });
    h.assert(/Not safe to start/.test(await h.toastText()), 'partial pre-start accepted');
    h.assert(!(await h.state()).jobs.find(j => j.id === 'J-2002').prestart, 'prestart saved while incomplete');
    await h.submit({ c5: true, sign: 'Jordan Reid', hazards: 'Pallet wrap on the floor in aisle C' });
    let s = await h.state(); const j = s.jobs.find(x => x.id === 'J-2002');
    h.assert(j.prestart && j.prestart.name === 'Jordan Reid' && j.prestart.by === 'P-03', 'prestart not signed');
    h.assert(s.ppl.incidents.some(i => i.jobId === 'J-2002' && /Pallet wrap/.test(i.description)), 'pre-start hazard not on WHS register');
    h.assert(j.findings.length === before, 'finding added before pre-start');
    await h.see('Pre-start SWMS/JHA signed');
    await h.act('job-finding');
    await h.submit({ asset: 'RV-PBT1-R03-B01', risk: 'amber', description: 'Upright splayed 6 mm' });
    s = await h.state(); h.assert(s.jobs.find(x => x.id === 'J-2002').findings.length === before + 1, 'finding blocked after pre-start');
  },
  'PLT-07': async h => {
    await h.open('#/growthplan');
    await h.see('Staffing roadmap: 1 to 50'); await h.see('you are here'); await h.see('36–50');
    const rows = await h.page.locator('#view .between:has-text("w/c")').count();
    h.assert(rows === 8, `expected 8 weeks, got ${rows}`);
    h.assert(!(await h.page.locator('#hire-trigger').count()), 'trigger shown with spare capacity');
    await h.act('growth-scenario'); await h.submit({ extraHours: 150 });
    await h.page.locator('#hire-trigger').waitFor();
    h.assert(/over 85% for [3-8] weeks/.test(await h.page.locator('#hire-trigger').innerText()), 'trigger text wrong');
    await h.act('growth-hire');
    let s = await h.state(); h.assert(s.outbox.some(o => o.channel === 'Slack' && /Hiring request/.test(o.subject)), 'hiring request not raised');
    await h.act('growth-scenario'); await h.submit({ extraHours: 0 });
    h.assert(!(await h.page.locator('#hire-trigger').count()), 'trigger did not clear');
    // headcount follows the team
    const before = Number((await h.page.locator('#view .kpi b').first().innerText()).trim());
    await h.go('#/team'); await h.act('ppl-new'); await h.submit({ name: 'Riley Ford', email: 'riley@rackvant.example', phone: '0400 1', base: 'Sydney NSW' });
    await h.go('#/growthplan');
    h.assert(Number((await h.page.locator('#view .kpi b').first().innerText()).trim()) === before + 1, 'headcount not updated');
  },
};
