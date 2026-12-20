// People & operations module: team directory, onboarding, licences, timesheets -> Xero Payroll draft, leave,
// permissions matrix (custom roles), org chart, WHS register, training, dispatch board, pre-start SWMS/JHA and the growth plan.
// Owns kit.api.people. All sample data; nothing leaves the browser.

const NS = 'ppl';
const SG_RATE = 0.12;            // Superannuation guarantee from 1 July 2025
const KS_EMPLOYER = 0.03;        // KiwiSaver compulsory employer contribution
const CASUAL_LOADING = 0.25;
const HOLIDAYS = {
  AU: { '2026-12-25': 'Christmas Day', '2026-12-28': 'Boxing Day (observed)', '2027-01-01': "New Year's Day", '2027-01-26': 'Australia Day', '2027-03-26': 'Good Friday', '2027-03-29': 'Easter Monday' },
  NZ: { '2026-12-25': 'Christmas Day', '2026-12-28': 'Boxing Day (Mondayised)', '2027-01-01': "New Year's Day", '2027-01-04': 'Day after New Year (Mondayised)', '2027-02-08': 'Waitangi Day (Mondayised)', '2027-03-26': 'Good Friday', '2027-03-29': 'Easter Monday' },
};
// Licence categories that each job type needs (in date). AU staff need a white card, NZ staff a Site Safe passport.
const REQUIRED = { inspection: ['induction'], repair: ['induction', 'ewp'], install: ['induction', 'ewp', 'forklift'] };
const LICENCE_KINDS = [
  ['White card (general construction induction)', 'induction'],
  ['Site Safe passport (NZ)', 'induction'],
  ['Forklift licence (LF)', 'forklift'],
  ['Forklift OSH certificate + F endorsement (NZ)', 'forklift'],
  ['EWP high risk licence (WP, boom 11 m+)', 'ewp'],
  ['EWP yellow card (under 11 m)', 'ewp'],
  ['First aid (HLTAID011)', 'firstaid'],
  ['Driver licence', 'driver'],
];
const COURSES = ['Company induction', 'AS 4084.2 rack inspection training', 'Manual handling', 'Working at heights awareness', 'Cold-store PPE and freezer entry', 'Mental health first aid'];
const ONBOARD = {
  AU: [['contract', 'Employment contract signed'], ['fwis', 'Fair Work Information Statement given'], ['tfn', 'TFN declaration lodged (number kept in Xero Payroll, not here)'], ['super', 'Super choice form / stapled fund check done'], ['bank', 'Bank details entered in Xero Payroll'], ['emergency', 'Emergency contact recorded'], ['induction', 'Company induction completed']],
  NZ: [['contract', 'Employment agreement signed (written, as the Employment Relations Act requires)'], ['ird', 'IRD number and tax code (IR330) received (kept in Xero Payroll, not here)'], ['kiwisaver', 'KiwiSaver deduction form (KS2) given or opt-out noted'], ['bank', 'Bank details entered in Xero Payroll'], ['emergency', 'Emergency contact recorded'], ['induction', 'Company induction completed']],
};
const EXTRA_ONBOARD = { Casual: [['cleis', 'Casual Employment Information Statement given']], Apprentice: [['training', 'Training contract registered with the state apprenticeship office']] };
const PRESTART = [
  'Signed in at site reception and did the site induction',
  'Aisles being inspected are isolated and forklift traffic is excluded (confirmed with the site contact)',
  'PPE on: hi-vis, steel caps, hard hat; freezer PPE for cold stores',
  'No climbing racking: ladder or EWP only, with a spotter for any work above 2 m',
  'Emergency exits, first aid kit and assembly point located',
  'Any high risk construction work has its own SWMS, read and signed',
];
const ROADMAP = [
  [1, 1, 'Founder does everything', 'Owner inspects, quotes and invoices. Use the CRM from day one so nothing lives in your head.'],
  [2, 3, 'First field inspector + part-time office admin', 'Free the owner to sell. Register for PAYG withholding and set up Xero Payroll with Single Touch Payroll.'],
  [4, 6, 'Full-time office admin / scheduler, first apprentice', 'Dispatch board and timesheets become daily tools. Appoint a first aider; consult workers on WHS.'],
  [7, 10, 'Operations lead, second inspection crew, repair installer', 'Split sales from operations. Start a training matrix and quarterly toolbox talks.'],
  [11, 15, 'WHS and quality coordinator, bookkeeper / payroll officer', 'From 15 employees you are no longer a Fair Work "small business employer": redundancy pay and unfair dismissal rules change.'],
  [16, 25, 'State team leaders (NSW, QLD), NZ regional lead, account manager', 'Check state payroll tax thresholds (NSW $1.2m of annual wages). Formal HSR elections if workers ask.'],
  [26, 35, 'HR advisor, estimator, second scheduler, fleet coordinator', 'Written policies, performance reviews, a learning plan per role.'],
  [36, 50, 'General manager operations, finance manager, training coordinator', 'Owner moves to strategy. Each state runs its own dispatch board; the CRM roles matrix keeps access tight.'],
];

let kit;
const P = () => kit.S[NS];
const esc = v => kit.esc(v);
const money = c => kit.money(c);
const hrs = n => `${Math.round(n * 100) / 100} h`;
const dow = d => new Date(d + 'T12:00').getDay();
const holiday = (d, country = 'AU') => HOLIDAYS[country]?.[d];
const isWorkDay = (d, country = 'AU') => dow(d) !== 0 && dow(d) !== 6 && !holiday(d, country);
function workDays(from, n, country = 'AU') { const out = []; let d = from; for (let i = 0; out.length < n && i < 400; i++) { if (isWorkDay(d, country)) out.push(d); d = kit.addDays(d, 1); } return out; }
const person = id => P()?.staff.find(p => p.id === id);
const byLabel = label => P()?.staff.find(p => p.label === label || p.name === label);
const firstName = p => p.name.split(' ')[0];
const jobStaffId = j => j.inspectorId || byLabel(j.inspector)?.id;
const bookingDate = j => j.booking?.at?.slice(0, 10);
const estHours = j => j.booking?.hours || Math.max(3, Math.ceil(kit.S.assets.filter(a => a.siteId === j.siteId).length / 8));
const mgrRoles = ['owner', 'office'];
const customRole = () => P()?.roles.find(r => r.key === kit.role);
const isManager = () => mgrRoles.includes(kit.role) || !!customRole()?.approve;
const mustManage = () => kit.rule(isManager(), 'Only the owner, office or a role with approval rights can do this. Change "Playing as".');
const me = () => byLabel(kit.who()?.label);
const isField = () => kit.role === 'inspector' || !!customRole()?.field;

function licStatus(l) {
  const d = kit.daysUntil(l.expires);
  if (!l.expires) return { d: 999, cls: 'grey', text: 'no expiry' };
  if (d < 0) return { d, cls: 'red', text: `expired ${-d} d ago` };
  if (d <= 30) return { d, cls: 'red', text: `expires in ${d} d` };
  if (d <= 60) return { d, cls: 'amber', text: `expires in ${d} d` };
  return { d, cls: 'green', text: 'in date' };
}
function onboardItems(p) { return [...(ONBOARD[p.country] || ONBOARD.AU), ...(EXTRA_ONBOARD[p.type] || [])]; }
function onboardLeft(p) { return onboardItems(p).filter(([k]) => !p.onboarding?.[k]); }
function rates(p) {
  const base = p.payCents;
  if (p.country === 'NZ') { const cost = Math.round(base * (1 + KS_EMPLOYER + 0.01 + 0.08)); return { base, cost, note: 'base + 3% KiwiSaver + ~1% ACC levy + 8% holiday pay accrual' }; }
  if (p.type === 'Casual') { const pay = Math.round(base * (1 + CASUAL_LOADING)); return { base: pay, cost: Math.round(pay * (1 + SG_RATE + 0.035)), note: 'base + 25% casual loading, then 12% super + ~3.5% workers comp' }; }
  return { base, cost: Math.round(base * (1 + SG_RATE + 0.035 + 0.08)), note: 'base + 12% super + ~3.5% workers comp + ~8% leave accrual' };
}

// ---------- the contract: kit.api.people ----------
function staffList() {
  return (P()?.staff || []).map(p => ({ id: p.id, name: p.name, label: p.label, role: p.role, type: p.type, skills: [...p.skills], licences: p.licences.map(l => ({ kind: l.kind, expires: l.expires })), managerId: p.managerId || null, status: p.status, country: p.country }));
}
function onLeave(staffId, date) { return (P()?.leave || []).find(l => l.staffId === staffId && l.status === 'approved' && l.from <= date && l.to >= date); }
function bookedOn(staffId, date, exceptJobId) { return kit.S.jobs.find(j => j.id !== exceptJobId && j.booking && bookingDate(j) === date && jobStaffId(j) === staffId); }
function isAvailable(staffId, date, exceptJobId) {
  const p = person(staffId);
  if (!p) return { ok: false, why: 'Unknown team member.' };
  if (p.status === 'inactive') return { ok: false, why: `${p.name} no longer works here.` };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return { ok: false, why: 'Pick a valid date.' };
  if (p.start && date < p.start) return { ok: false, why: `${p.name} does not start until ${kit.fmtDate(p.start)}.` };
  if (dow(date) === 0 || dow(date) === 6) return { ok: false, why: `${kit.fmtDate(date)} is a weekend.` };
  if (holiday(date, p.country)) return { ok: false, why: `${kit.fmtDate(date)} is a public holiday (${holiday(date, p.country)}) for ${p.name}.` };
  const lv = onLeave(staffId, date);
  if (lv) return { ok: false, why: `${p.name} is on approved ${lv.kind.toLowerCase()} from ${kit.fmtDate(lv.from)} to ${kit.fmtDate(lv.to)}.` };
  const b = bookedOn(staffId, date, exceptJobId);
  if (b) return { ok: false, why: `${p.name} is already booked on ${kit.fmtDate(date)} (${b.id} at ${kit.site(b.siteId)?.name}). One site visit per person per day.` };
  return { ok: true, why: '' };
}
function qualified(staffId, jobType = 'inspection') {
  const p = person(staffId);
  if (!p) return { ok: false, why: 'Unknown team member.' };
  const left = onboardLeft(p);
  if (p.status === 'onboarding' || left.length) return { ok: false, why: `${p.name} has not finished onboarding (${left.length} item${left.length === 1 ? '' : 's'} left: ${left.map(x => x[1].split(' (')[0]).join('; ')}). Finish it on their team page first.` };
  if (!p.skills.includes(jobType)) return { ok: false, why: `${p.name} is not qualified for ${jobType} work (skills: ${p.skills.join(', ') || 'none recorded'}).` };
  for (const cat of REQUIRED[jobType] || []) {
    const ls = p.licences.filter(l => l.cat === cat);
    if (!ls.length) return { ok: false, why: `${p.name} has no ${cat === 'induction' ? 'white card / Site Safe passport' : cat.toUpperCase() + ' licence'} on file, which ${jobType} work needs.` };
    if (!ls.some(l => !l.expires || kit.daysUntil(l.expires) >= 0)) { const l = ls[0]; return { ok: false, why: `${p.name}'s ${l.kind} expired on ${kit.fmtDate(l.expires)}. Record the renewal before booking.` }; }
  }
  return { ok: true, why: '' };
}
function freeSlots(fromDate = kit.today(), days = 10, jobType = 'inspection') {
  const out = [];
  for (const d of workDays(fromDate, days)) for (const p of P()?.staff || []) if (qualified(p.id, jobType).ok && isAvailable(p.id, d).ok) out.push({ date: d, start: '08:00', staffId: p.id, name: p.name });
  return out;
}
function labourCents(jobId) { return kit.sum((P()?.timesheets || []).filter(t => t.jobId === jobId && ['approved', 'exported'].includes(t.status)), t => tsCost(t)); }
function tsCost(t) { const p = person(t.staffId); if (!p) return 0; return Math.round(t.hours * rates(p).cost * (t.kind === 'Overtime' ? 1.5 : 1)); }

// ---------- booking (shared by the dispatch board and the job page) ----------
function assign(jobId, staffId, date, start = '08:00', hours) {
  const j = kit.job(jobId);
  kit.rule(j && j.type === 'inspection', 'Pick an inspection job.');
  kit.rule(['quoted', 'booked'].includes(j.stage), j.stage === 'enquiry' ? `${j.id} needs a quote before it can be booked. Draft the quote on the job first.` : `${j.id} is already ${j.stage}; it cannot be rebooked.`);
  const p = person(staffId); kit.rule(p, 'Pick a team member.');
  const q = qualified(staffId, 'inspection'); kit.rule(q.ok, q.why);
  const a = isAvailable(staffId, date, j.id); kit.rule(a.ok, a.why);
  kit.rule(/^\d{2}:\d{2}$/.test(start), 'Enter a start time like 08:00.');
  const s = kit.site(j.siteId), c = kit.customer(j.customerId);
  const wasBooked = j.stage === 'booked';
  j.booking = { at: `${date}T${start}`, calendarId: `OUT-CAL-${kit.next('cal', '')}`, hours: Number(hours) || estHours(j), staffId };
  j.inspector = p.label; j.inspectorId = p.id;
  if (j.stage === 'quoted') { j.stage = 'booked'; if (j.quote) j.quote.state = 'ACCEPTED'; }
  const when = kit.fmtDateTime(j.booking.at);
  kit.send('Outlook', 'Calendar event', `${p.email}; Shared inspections calendar`, `Inspection: ${s.name} (${j.id})`, `${when}, about ${j.booking.hours} h\nInspector: ${p.name}\n${s.address}\nPre-start SWMS/JHA must be signed on the job before findings.`, j.id);
  kit.send('Outlook', 'Booking confirmation draft', c.contacts[0]?.email || c.name, `Racking inspection ${wasBooked ? 'rescheduled' : 'confirmed'}: ${kit.fmtDate(date)}`, `Hi ${c.contacts[0]?.name || ''},\n\nYour racking inspection at ${s.name} is ${wasBooked ? 'now' : ''} booked for ${when}. ${firstName(p)} from RACKVANT will arrive at ${start} and needs about ${j.booking.hours} hours.\n\nPlease reply in writing to confirm aisles will be clear and forklift traffic paused in the runs being inspected.\n\nKind regards,\nRACKVANT`, j.id, 'Draft (not sent)');
  kit.send('SMS', 'Day-before reminder (scheduled)', c.contacts[0]?.phone || 'site contact', `Reminder for ${kit.fmtDate(date)}`, `RACKVANT: reminder, ${firstName(p)} arrives ${kit.fmtDate(date)} at ${start} for your racking inspection at ${s.name}. Reply STOP to opt out.\n(Queued to send ${kit.fmtDate(prevWorkDay(date))} 9:00 am)`, j.id, `Scheduled for ${prevWorkDay(date)} 09:00 (simulated)`);
  kit.jobAct(j, `${wasBooked ? 'Rescheduled' : 'Booked'} for ${when} with ${p.name} (dispatch)`);
  kit.emit('people:assigned', { job: j, staffId, date });
  return j;
}
function prevWorkDay(d) { let x = kit.addDays(d, -1); for (let i = 0; i < 7 && dow(x) % 6 === 0; i++) x = kit.addDays(x, -1); return x; }

// ---------- seed ----------
function seed(S, now) {
  const d = n => new Date(now + n * 86400000).toISOString().slice(0, 10);
  const L = (kind, expires, number = '') => ({ id: `LC-${Math.random().toString(36).slice(2, 7)}`, kind, cat: LICENCE_KINDS.find(k => k[0] === kind)?.[1] || 'other', expires, number });
  const done = (country, type, except = []) => Object.fromEntries([...(ONBOARD[country]), ...(EXTRA_ONBOARD[type] || [])].map(([k]) => [k, !except.includes(k)]));
  const staff = [
    { id: 'P-01', name: 'Mario Bianchi', label: 'Mario (owner)', role: 'Owner and lead inspector', type: 'Full-time', country: 'AU', base: 'Sydney NSW', email: 'mario@rackvant.example', phone: '0400 900 001', skills: ['inspection', 'repair', 'install'], managerId: null, status: 'active', start: d(-900), payCents: 5500, hoursPerWeek: 38, fieldShare: 0.4, onboarding: done('AU', 'Full-time'),
      licences: [L('White card (general construction induction)', null, 'WC-NSW-0001'), L('Forklift licence (LF)', d(700), 'LF-1234567'), L('EWP high risk licence (WP, boom 11 m+)', d(900), 'WP-998877'), L('First aid (HLTAID011)', d(420))] },
    { id: 'P-02', name: 'Sophie Tran', label: 'Office admin', role: 'Office admin and scheduler', type: 'Full-time', country: 'AU', base: 'Sydney NSW', email: 'office@rackvant.example', phone: '0400 900 002', skills: [], managerId: 'P-01', status: 'active', start: d(-400), payCents: 3600, hoursPerWeek: 38, fieldShare: 0, onboarding: done('AU', 'Full-time'),
      licences: [L('First aid (HLTAID011)', d(45)), L('Driver licence', d(1500))] },
    { id: 'P-03', name: 'Jordan Reid', label: 'Jordan (inspector)', role: 'Racking inspector', type: 'Full-time', country: 'AU', base: 'Sydney NSW', email: 'jordan@rackvant.example', phone: '0400 900 003', skills: ['inspection', 'repair'], managerId: 'P-01', status: 'active', start: d(-300), payCents: 4500, hoursPerWeek: 38, fieldShare: 0.85, onboarding: done('AU', 'Full-time'),
      licences: [L('White card (general construction induction)', null, 'WC-NSW-2231'), L('Forklift licence (LF)', d(19), 'LF-7654321'), L('EWP yellow card (under 11 m)', d(500)), L('First aid (HLTAID011)', d(300))] },
    { id: 'P-04', name: 'Ana Silva', label: 'Ana (inspector)', role: 'Racking inspector (NZ)', type: 'Full-time', country: 'NZ', base: 'Christchurch', email: 'ana@rackvant.example', phone: '021 900 004', skills: ['inspection'], managerId: 'P-01', status: 'active', start: d(-250), payCents: 4200, hoursPerWeek: 40, fieldShare: 0.85, onboarding: done('NZ', 'Full-time'),
      licences: [L('Site Safe passport (NZ)', d(400), 'SS-55123'), L('Forklift OSH certificate + F endorsement (NZ)', d(800)), L('First aid (HLTAID011)', d(52))] },
    { id: 'P-05', name: 'Kai Walker', label: 'Kai (inspector)', role: 'Racking inspector', type: 'Full-time', country: 'AU', base: 'Brisbane QLD', email: 'kai@rackvant.example', phone: '0400 900 005', skills: ['inspection'], managerId: 'P-01', status: 'active', start: d(-120), payCents: 4300, hoursPerWeek: 38, fieldShare: 0.85, onboarding: done('AU', 'Full-time'),
      licences: [L('White card (general construction induction)', d(-6), 'WC-QLD-7781 (interstate card, renewal pending)'), L('First aid (HLTAID011)', d(700))] },
    { id: 'P-06', name: 'Tegan Moore', label: 'Tegan (apprentice)', role: 'Apprentice racking installer (Cert III)', type: 'Apprentice', country: 'AU', base: 'Sydney NSW', email: 'tegan@rackvant.example', phone: '0400 900 006', skills: ['install-assist'], managerId: 'P-03', status: 'active', start: d(-60), payCents: 2400, hoursPerWeek: 38, fieldShare: 0.9, onboarding: done('AU', 'Apprentice'),
      licences: [L('White card (general construction induction)', null, 'WC-NSW-9001')] },
    { id: 'P-07', name: 'Sam Patel', label: 'Sam (casual)', role: 'Casual inspector (peak periods)', type: 'Casual', country: 'AU', base: 'Sydney NSW', email: 'sam@rackvant.example', phone: '0400 900 007', skills: ['inspection'], managerId: 'P-03', status: 'onboarding', start: d(3), payCents: 3800, hoursPerWeek: 16, fieldShare: 0.9, onboarding: done('AU', 'Casual', ['super', 'induction', 'cleis']),
      licences: [L('White card (general construction induction)', null, 'WC-NSW-4410')] },
  ];
  const leave = [
    { id: 'LV-1', staffId: 'P-04', kind: 'Annual holidays', from: workDays(d(1), 3, 'NZ')[2], to: workDays(d(1), 5, 'NZ')[4], status: 'approved', note: 'Family trip', decidedBy: 'Mario (owner)' },
    { id: 'LV-2', staffId: 'P-03', kind: 'Annual leave', from: d(40), to: d(44), status: 'pending', note: 'Wedding in Cairns' },
    { id: 'LV-3', staffId: 'P-05', kind: "Personal/carer's leave", from: d(-10), to: d(-10), status: 'approved', note: 'Sick (certificate not needed for one day)', decidedBy: 'Office admin' },
  ];
  const timesheets = [
    { id: 'TS-1', staffId: 'P-04', jobId: 'J-2003', date: d(-2), hours: 7.5, kind: 'Ordinary', note: 'Freezer inspection, 18 bays', status: 'approved', approvedBy: 'Mario (owner)' },
    { id: 'TS-2', staffId: 'P-04', jobId: 'J-2003', date: d(-1), hours: 2, kind: 'Ordinary', note: 'Report write-up', status: 'submitted' },
    { id: 'TS-3', staffId: 'P-03', jobId: 'J-2002', date: d(-1), hours: 1.5, kind: 'Ordinary', note: 'Pre-visit call and site plan review', status: 'submitted' },
    { id: 'TS-4', staffId: 'P-03', jobId: 'J-2004', date: d(-200), hours: 6, kind: 'Ordinary', note: 'Eastern Creek inspection', status: 'exported', approvedBy: 'Mario (owner)' },
    { id: 'TS-5', staffId: 'P-01', jobId: 'J-2001', date: d(-2), hours: 1, kind: 'Ordinary', note: 'Phone scoping with Banksia', status: 'approved', approvedBy: 'Mario (owner)' },
  ];
  const training = [
    ...['P-01', 'P-02', 'P-03', 'P-04', 'P-05', 'P-06'].map((id, i) => ({ id: `TR-${i + 1}`, staffId: id, course: 'Company induction', date: d(-60 - i * 30), provider: 'RACKVANT (internal)', expires: null })),
    { id: 'TR-7', staffId: 'P-03', course: 'AS 4084.2 rack inspection training', date: d(-280), provider: 'Industry RTO (sample)', expires: d(450) },
    { id: 'TR-8', staffId: 'P-04', course: 'AS 4084.2 rack inspection training', date: d(-240), provider: 'Industry RTO (sample)', expires: d(490) },
    { id: 'TR-9', staffId: 'P-04', course: 'Cold-store PPE and freezer entry', date: d(-200), provider: 'Southern Cold Stores site team', expires: d(165) },
    { id: 'TR-10', staffId: 'P-05', course: 'AS 4084.2 rack inspection training', date: d(-100), provider: 'Industry RTO (sample)', expires: d(630) },
    { id: 'TR-11', staffId: 'P-06', course: 'Manual handling', date: d(-50), provider: 'RACKVANT (internal)', expires: d(680) },
  ];
  const incidents = [
    { id: 'WHS-1', kind: 'Hazard', date: d(-12), siteId: 'S-004', jobId: null, staffId: 'P-05', severity: 'Medium', notifiable: false, description: 'Forklifts reversing across the pedestrian walkway at the Run C end; no exclusion barrier while we inspect.', status: 'open',
      actions: [{ id: 'CA-1', text: 'Agree a written forklift exclusion zone with the site before every visit (administrative control)', control: 'Administrative', ownerId: 'P-02', due: d(5), done: false }] },
    { id: 'WHS-2', kind: 'Near miss', date: d(-40), siteId: 'S-003', jobId: null, staffId: 'P-04', severity: 'High', notifiable: false, description: 'Freezer door closed behind inspector during a 40-minute entry; door release worked.', status: 'closed',
      actions: [{ id: 'CA-2', text: 'Buddy system and radio check-in every 15 minutes for freezer entries', control: 'Administrative', ownerId: 'P-04', due: d(-30), done: true }] },
  ];
  S[NS] = { staff, leave, timesheets, training, incidents, roles: [], payruns: [], extraDemand: 0, hireTriggered: null };
  const j3 = S.jobs.find(j => j.id === 'J-2003'); if (j3) { j3.inspectorId = 'P-04'; j3.prestart = { by: 'P-04', name: 'Ana Silva', at: new Date(now - 2 * 86400000).toISOString(), items: PRESTART.map(() => true), hazards: 'Freezer: buddy system and 15-minute radio check-ins in place.' }; }
  for (const id of ['J-2001', 'J-2002', 'J-2004']) { const j = S.jobs.find(x => x.id === id); if (j && !j.inspectorId) j.inspectorId = staff.find(p => p.label === j.inspector)?.id; }
}

// ---------- views ----------
const pill = (text, cls) => kit.tag(text, cls);
function personLink(p) { return p ? `<a href="#/person/${p.id}">${esc(p.name)}</a>` : '—'; }
function statusTag(p) { const left = onboardLeft(p).length; return p.status === 'inactive' ? pill('inactive', 'grey') : p.status === 'onboarding' || left ? pill(`onboarding · ${left} left`, 'amber') : pill('active', 'green'); }

function vTeam() {
  const st = P().staff;
  const alerts = st.flatMap(p => p.licences.filter(l => licStatus(l).d <= 60).map(l => ({ p, l })));
  return kit.head('Team', `${st.filter(p => p.status !== 'inactive').length} people across Australia and New Zealand. Click a name for their onboarding, tickets, training, timesheets and leave.`, (isManager() ? kit.btn('ppl-new', '+ Team member', 'primary') : '') + `<a class="btn" href="#/orgchart">Org chart</a><a class="btn" href="#/dispatch">Dispatch board</a>`) +
  `<div class="grid g4" style="margin-bottom:16px"><div class="card kpi"><span>Headcount</span><b>${st.filter(p => p.status !== 'inactive').length}</b><small>${['Full-time', 'Part-time', 'Casual', 'Apprentice'].map(t => `${st.filter(p => p.type === t).length} ${t.toLowerCase()}`).join(' · ')}</small></div>
  <div class="card kpi"><span>Tickets expiring ≤ 60 d</span><b>${alerts.length}</b><small><a href="#/licences">Licences register</a></small></div>
  <div class="card kpi"><span>Onboarding open</span><b>${st.filter(p => onboardLeft(p).length).length}</b><small>cannot be rostered yet</small></div>
  <div class="card kpi"><span>Leave waiting for approval</span><b>${P().leave.filter(l => l.status === 'pending').length}</b><small><a href="#/leave">Leave</a></small></div></div>
  <div class="table-wrap"><table><thead><tr><th>Name</th><th>Role</th><th>Employment</th><th>Reports to</th><th>Based</th><th>Can do</th><th>Status</th></tr></thead><tbody>${st.map(p => `<tr class="click" data-act="nav" data-to="#/person/${p.id}"><td><b>${esc(p.name)}</b><br><span class="small muted">${esc(p.email)}</span></td><td>${esc(p.role)}</td><td>${esc(p.type)} · ${p.country}</td><td>${esc(person(p.managerId)?.name || '—')}</td><td>${esc(p.base)}</td><td class="small">${esc(p.skills.join(', ') || 'office')}</td><td>${statusTag(p)}</td></tr>`).join('')}</tbody></table></div>`;
}

function vPerson(id) {
  const p = person(id); if (!p) return kit.notFound();
  const r = rates(p);
  const items = onboardItems(p);
  const left = onboardLeft(p);
  const tr = P().training.filter(t => t.staffId === id);
  const ts = P().timesheets.filter(t => t.staffId === id).slice(-8).reverse();
  const lv = P().leave.filter(l => l.staffId === id);
  const mgr = isManager();
  const q = ['inspection', 'repair', 'install'].map(t => [t, qualified(id, t)]);
  return kit.head(p.name, `${esc(p.role)} · ${esc(p.type)} · ${p.country === 'NZ' ? 'New Zealand' : 'Australia'} · ${statusTag(p)}`, mgr ? kit.btn('ppl-edit', 'Edit details', '', `data-id="${p.id}"`) + kit.btn('ppl-licence', '+ Licence / ticket', '', `data-id="${p.id}"`) + kit.btn('ppl-train', '+ Training', '', `data-id="${p.id}"`) : '', '<a href="#/team">Team</a> /') +
  `<div class="grid g2"><div class="card"><h3>Details</h3><dl class="kv"><dt>Email</dt><dd>${esc(p.email)}</dd><dt>Mobile</dt><dd>${esc(p.phone)}</dd><dt>Based</dt><dd>${esc(p.base)}</dd><dt>Reports to</dt><dd>${personLink(person(p.managerId))}</dd><dt>Started</dt><dd>${kit.fmtDate(p.start)}</dd><dt>Hours</dt><dd>${p.hoursPerWeek} h a week${p.type === 'Casual' ? ' (as offered)' : ''}</dd>${mgr ? `<dt>Pay rate</dt><dd>${money(r.base)}/h${p.country === 'NZ' ? ' NZD' : ''}</dd><dt>Cost rate</dt><dd>${money(r.cost)}/h <span class="small muted">(${esc(r.note)})</span></dd>` : ''}<dt>Can be booked for</dt><dd>${q.map(([t, x]) => `${pill(t, x.ok ? 'green' : 'grey')}`).join(' ')}${q.some(([t, x]) => !x.ok && p.skills.includes(t)) ? `<div class="small muted">${esc(q.find(([t, x]) => !x.ok && p.skills.includes(t))[1].why)}</div>` : ''}</dd></dl></div>
  <div class="card"><h3>Onboarding <small>${left.length ? `${items.length - left.length} of ${items.length} done · cannot be rostered until complete` : 'complete'}</small></h3>
  <ul class="list">${items.map(([k, label]) => `<li><label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" data-act="ppl-onb" data-id="${p.id}" data-k="${k}" ${p.onboarding?.[k] ? 'checked' : ''} ${mgr ? '' : 'disabled'} style="width:auto;margin-top:3px"> <span>${esc(label)}</span></label>${p.onboarding?.[k] ? pill('done', 'green') : pill('to do', 'amber')}</li>`).join('')}</ul>
  <p class="small muted">Tax file / IRD numbers and bank details are entered straight into Xero Payroll. The CRM only records that they were received (Privacy Act APP 11 / NZ Privacy Act 2020 IPP 5: keep what you need, protect it).</p></div></div>
  <div class="grid g2 mt"><div class="card"><h3>Licences and tickets</h3><ul class="list">${p.licences.map(l => { const s = licStatus(l); return `<li><span><b>${esc(l.kind)}</b><br><span class="small muted">${esc(l.number || '')} ${l.expires ? '· expires ' + kit.fmtDate(l.expires) : ''}</span></span><span>${pill(s.text, s.cls)} ${mgr ? kit.btn('ppl-renew', 'Renew', 'small', `data-id="${p.id}" data-l="${l.id}"`) : ''}</span></li>`; }).join('') || '<li class="muted">None recorded.</li>'}</ul></div>
  <div class="card"><h3>Training and inductions</h3><ul class="list">${tr.map(t => `<li><span><b>${esc(t.course)}</b><br><span class="small muted">${kit.fmtDate(t.date)} · ${esc(t.provider)}</span></span>${t.expires ? pill(kit.daysUntil(t.expires) < 0 ? 'refresher overdue' : 'refresh ' + kit.fmtDate(t.expires), kit.daysUntil(t.expires) < 0 ? 'red' : 'grey') : pill('done', 'green')}</li>`).join('') || '<li class="muted">No training recorded.</li>'}</ul></div></div>
  <div class="grid g2 mt"><div class="card"><h3>Recent timesheets</h3>${tsTable(ts, false)}</div>
  <div class="card"><h3>Leave</h3><ul class="list">${lv.map(l => `<li><span>${esc(l.kind)}<br><span class="small muted">${kit.fmtDate(l.from)} to ${kit.fmtDate(l.to)}</span></span>${pill(l.status, l.status === 'approved' ? 'green' : l.status === 'pending' ? 'amber' : 'grey')}</li>`).join('') || '<li class="muted">No leave on record.</li>'}</ul></div></div>`;
}

function tsTable(list, actions = true) {
  if (!list.length) return '<div class="empty">No timesheets.</div>';
  const mgr = isManager();
  return `<div class="table-wrap"><table><thead><tr>${actions ? '<th></th>' : ''}<th>Date</th><th>Person</th><th>Job</th><th>Hours</th><th>Type</th><th>Note</th><th>Cost</th><th>Status</th>${actions ? '<th></th>' : ''}</tr></thead><tbody>${list.map(t => { const p = person(t.staffId); return `<tr>${actions ? `<td>${t.status === 'submitted' && mgr ? `<input type="checkbox" class="ts-pick" value="${t.id}" aria-label="Select ${t.id}">` : ''}</td>` : ''}<td>${kit.fmtDate(t.date)}</td><td>${esc(p?.name)}</td><td>${t.jobId ? `<a href="#/job/${t.jobId}">${esc(t.jobId)}</a>` : '<span class="muted">non-job</span>'}</td><td>${hrs(t.hours)}</td><td>${esc(t.kind)}</td><td class="small">${esc(t.note)}</td><td>${mgr ? money(tsCost(t)) : '—'}</td><td>${pill(t.status, { submitted: 'amber', approved: 'blue', exported: 'green', rejected: 'red' }[t.status])}</td>${actions ? `<td>${t.status === 'submitted' && mgr ? kit.btn('ts-approve', 'Approve', 'small', `data-id="${t.id}"`) : ''}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>`;
}

function vTimesheets() {
  const all = [...P().timesheets].sort((a, b) => b.date.localeCompare(a.date));
  const mgr = isManager();
  const mine = me();
  const list = mgr ? all : all.filter(t => t.staffId === mine?.id);
  const ready = all.filter(t => t.status === 'approved');
  return kit.head('Timesheets', 'Hours against jobs. Approved hours become job labour cost at each person\'s cost rate, then go to Xero Payroll as a draft pay run.', kit.btn('ts-new', '+ Timesheet', 'primary') + (mgr ? kit.btn('ts-approve-sel', 'Approve selected') + kit.btn('ts-payroll', `Send to Xero Payroll (${ready.length})`, '', ready.length ? '' : 'disabled') : '')) +
  `<div class="grid g4" style="margin-bottom:16px"><div class="card kpi"><span>Waiting for approval</span><b>${all.filter(t => t.status === 'submitted').length}</b></div><div class="card kpi"><span>Approved, not yet in payroll</span><b>${hrs(kit.sum(ready, t => t.hours))}</b></div><div class="card kpi"><span>Exported to Xero Payroll</span><b>${P().payruns.length}</b><small>draft pay runs</small></div><div class="card kpi"><span>Super guarantee</span><b>12%</b><small>of ordinary time earnings (from 1 Jul 2025). NZ: 3% KiwiSaver</small></div></div>` + tsTable(list) +
  (P().payruns.length ? `<div class="card mt"><h3>Pay run drafts</h3><ul class="list">${P().payruns.map(r => `<li><span><b>${esc(r.id)}</b> · ${esc(r.country)} · ${r.lines.length} employee(s)<br><span class="small muted">${kit.fmtDateTime(r.at)} · gross ${money(r.gross)} · ${r.country === 'NZ' ? 'KiwiSaver employer' : 'super'} ${money(r.super)}</span></span>${pill('Draft in Xero Payroll (simulated)', 'blue')}</li>`).join('')}</ul></div>` : '');
}

function vLeave() {
  const mgr = isManager();
  const mine = me();
  const list = [...P().leave].filter(l => mgr || l.staffId === mine?.id).sort((a, b) => b.from.localeCompare(a.from));
  return kit.head('Leave', 'Request leave here. Once a manager approves it, the dispatch board will not let anyone book that person on those days.', kit.btn('leave-new', '+ Leave request', 'primary')) +
  `<div class="table-wrap"><table><thead><tr><th>Person</th><th>Type</th><th>From</th><th>To</th><th>Working days</th><th>Note</th><th>Status</th><th></th></tr></thead><tbody>${list.map(l => { const p = person(l.staffId); const n = workDaysBetween(l.from, l.to, p?.country).length; const clash = kit.S.jobs.filter(j => j.booking && jobStaffId(j) === l.staffId && bookingDate(j) >= l.from && bookingDate(j) <= l.to && j.stage === 'booked'); return `<tr><td>${personLink(p)}</td><td>${esc(l.kind)}</td><td>${kit.fmtDate(l.from)}</td><td>${kit.fmtDate(l.to)}</td><td>${n}</td><td class="small">${esc(l.note || '')}${clash.length ? `<br><span class="tag red">clashes with ${clash.map(j => j.id).join(', ')}</span>` : ''}</td><td>${pill(l.status, l.status === 'approved' ? 'green' : l.status === 'pending' ? 'amber' : 'grey')}${l.decidedBy ? `<br><span class="small muted">${esc(l.decidedBy)}</span>` : ''}</td><td class="actions">${l.status === 'pending' && mgr ? kit.btn('leave-approve', 'Approve', 'small primary', `data-id="${l.id}"`) + kit.btn('leave-decline', 'Decline', 'small', `data-id="${l.id}"`) : ''}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No leave requests.</td></tr>'}</tbody></table></div>
  <p class="small muted mt">Australia: 4 weeks annual leave and 10 days personal/carer's leave a year for full-time staff under the National Employment Standards (casuals get a loading instead). New Zealand: 4 weeks annual holidays and 10 days sick leave after 6 months (Holidays Act 2003).</p>`;
}
function workDaysBetween(a, b, country) { const out = []; for (let d = a, i = 0; d <= b && i < 400; d = kit.addDays(d, 1), i++) if (isWorkDay(d, country)) out.push(d); return out; }

function vLicences() {
  const rows = P().staff.filter(p => p.status !== 'inactive').flatMap(p => p.licences.map(l => ({ p, l, s: licStatus(l) }))).sort((a, b) => a.s.d - b.s.d);
  const due = rows.filter(r => r.s.d <= 60);
  return kit.head('Licences and tickets', 'Every high risk work licence, white card, first aid and driver licence, with alerts at 60 and 30 days before expiry. An expired ticket blocks booking for work that needs it.', isManager() ? kit.btn('lic-remind', `Send renewal reminders (${due.filter(r => r.s.d >= 0).length})`, 'primary') : '') +
  `<div class="grid g4" style="margin-bottom:16px">${[['Expired', rows.filter(r => r.s.d < 0).length, 'red'], ['Within 30 days', rows.filter(r => r.s.d >= 0 && r.s.d <= 30).length, 'red'], ['31 to 60 days', rows.filter(r => r.s.d > 30 && r.s.d <= 60).length, 'amber'], ['In date', rows.filter(r => r.s.d > 60).length, 'green']].map(([t, n, c]) => `<div class="card kpi"><span><span class="dot ${c}"></span>${t}</span><b>${n}</b></div>`).join('')}</div>
  <div class="table-wrap"><table><thead><tr><th>Person</th><th>Licence / ticket</th><th>Number</th><th>Expires</th><th>Status</th><th>Blocks</th><th></th></tr></thead><tbody>${rows.map(({ p, l, s }) => `<tr><td>${personLink(p)}</td><td>${esc(l.kind)}</td><td class="small">${esc(l.number || '—')}</td><td>${l.expires ? kit.fmtDate(l.expires) : 'no expiry'}</td><td>${pill(s.text, s.cls)}${l.reminded ? '<br><span class="small muted">reminder drafted</span>' : ''}</td><td class="small">${s.d < 0 ? esc(Object.entries(REQUIRED).filter(([, cats]) => cats.includes(l.cat)).map(([t]) => t).join(', ') || '—') : '—'}</td><td>${isManager() ? kit.btn('ppl-renew', 'Record renewal', 'small', `data-id="${p.id}" data-l="${l.id}"`) : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

function vTraining() {
  const st = P().staff.filter(p => p.status !== 'inactive');
  const cell = (p, c) => { const t = P().training.filter(x => x.staffId === p.id && x.course === c).sort((a, b) => b.date.localeCompare(a.date))[0]; if (!t) return '<td class="muted small">—</td>'; const over = t.expires && kit.daysUntil(t.expires) < 0; return `<td>${pill(over ? 'overdue' : kit.fmtDate(t.date), over ? 'red' : 'green')}</td>`; };
  return kit.head('Training and inductions', 'Who has done which course. Recording the company induction also ticks it off the person\'s onboarding checklist.', isManager() ? kit.btn('ppl-train', '+ Record training', 'primary') : '') +
  `<div class="table-wrap"><table><thead><tr><th>Person</th>${COURSES.map(c => `<th class="small">${esc(c)}</th>`).join('')}</tr></thead><tbody>${st.map(p => `<tr><td>${personLink(p)}</td>${COURSES.map(c => cell(p, c)).join('')}</tr>`).join('')}</tbody></table></div>
  <div class="card mt"><h3>Latest records</h3><ul class="list">${[...P().training].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8).map(t => `<li><span>${esc(person(t.staffId)?.name)} · <b>${esc(t.course)}</b><br><span class="small muted">${kit.fmtDate(t.date)} · ${esc(t.provider)}</span></span>${t.expires ? pill('refresh ' + kit.fmtDate(t.expires), 'grey') : ''}</li>`).join('')}</ul></div>`;
}

function vOrg() {
  const st = P().staff.filter(p => p.status !== 'inactive');
  const node = p => { const kids = st.filter(x => x.managerId === p.id); return `<li data-person="${p.id}"><a href="#/person/${p.id}"><b>${esc(p.name)}</b></a> <span class="small muted">${esc(p.role)}</span> ${statusTag(p)}${kids.length ? `<ul>${kids.map(node).join('')}</ul>` : ''}</li>`; };
  const roots = st.filter(p => !p.managerId || !person(p.managerId));
  const spans = st.map(p => [p, st.filter(x => x.managerId === p.id).length]).filter(([, n]) => n);
  return kit.head('Org chart', 'Built from each person\'s "reports to". Change it on their team page and the chart redraws.', '<a class="btn" href="#/team">Team</a>') +
  `<div class="grid g2"><div class="card"><h3>Reporting lines</h3><ul class="tree" id="org-tree">${roots.map(node).join('')}</ul></div>
  <div class="card"><h3>Span of control</h3><ul class="list">${spans.map(([p, n]) => `<li><span>${esc(p.name)}</span>${pill(`${n} direct report${n === 1 ? '' : 's'}`, n > 7 ? 'amber' : 'grey')}</li>`).join('')}</ul><p class="small muted">Past about 7 direct reports a manager stops coaching and starts firefighting. The growth plan shows when to add a team leader.</p></div></div>`;
}

function vWhs() {
  const mgr = isManager();
  const list = [...P().incidents].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.date.localeCompare(a.date));
  const openActs = P().incidents.flatMap(i => i.actions.filter(a => !a.done));
  return kit.head('WHS register', 'Incidents, near misses and hazards, each with corrective actions ranked by the hierarchy of controls. An entry only closes when every action is done.', kit.btn('whs-new', '+ Report incident or hazard', 'primary')) +
  `<div class="grid g4" style="margin-bottom:16px"><div class="card kpi"><span>Open entries</span><b>${list.filter(i => i.status === 'open').length}</b></div><div class="card kpi"><span>Open corrective actions</span><b>${openActs.length}</b><small>${openActs.filter(a => kit.daysUntil(a.due) < 0).length} overdue</small></div><div class="card kpi"><span>Notifiable incidents</span><b>${list.filter(i => i.notifiable).length}</b><small>regulator told immediately</small></div><div class="card kpi"><span>Days since last incident</span><b>${(() => { const l = list.filter(i => i.kind === 'Incident').map(i => i.date).sort().pop(); return l ? -kit.daysUntil(l) : '—'; })()}</b></div></div>` +
  list.map(i => `<div class="card" style="margin-bottom:12px" data-incident="${i.id}"><div class="between"><div><b>${esc(i.id)} · ${esc(i.kind)}</b> ${pill(i.severity, { Low: 'grey', Medium: 'amber', High: 'red' }[i.severity])} ${i.notifiable ? pill('notifiable', 'red') : ''} ${pill(i.status, i.status === 'open' ? 'amber' : 'green')}<div class="small muted">${kit.fmtDate(i.date)} · ${esc(kit.site(i.siteId)?.name || 'Office / travel')} · reported by ${esc(person(i.staffId)?.name || 'unknown')}${i.jobId ? ` · <a href="#/job/${i.jobId}">${esc(i.jobId)}</a>` : ''}</div></div><div class="actions">${i.status === 'open' && mgr ? kit.btn('whs-action', '+ Corrective action', 'small', `data-id="${i.id}"`) + kit.btn('whs-close', 'Close', 'small', `data-id="${i.id}"`) : ''}</div></div>
  <p>${esc(i.description)}</p>${i.notifiable ? `<div class="gate err"><b>Notifiable incident</b><p>Regulator notification drafted (${i.country === 'NZ' ? 'WorkSafe NZ' : 'state WHS regulator, e.g. SafeWork NSW'}). Do not disturb the site until an inspector says so, and keep records for at least 5 years.</p></div>` : ''}
  <ul class="list">${i.actions.map(a => `<li><span>${a.done ? '✓' : '○'} ${esc(a.text)}<br><span class="small muted">${esc(a.control)} control · ${esc(person(a.ownerId)?.name || '')} · due ${kit.fmtDate(a.due)}</span></span>${a.done ? pill('done', 'green') : (mgr || a.ownerId === me()?.id ? kit.btn('whs-done', 'Mark done', 'small', `data-id="${i.id}" data-a="${a.id}"`) : pill(kit.daysUntil(a.due) < 0 ? 'overdue' : 'open', kit.daysUntil(a.due) < 0 ? 'red' : 'amber'))}</li>`).join('') || '<li class="muted">No corrective actions yet.</li>'}</ul></div>`).join('');
}

function vDispatch() {
  const days = workDays(V_dispatchStart(), 10);
  const st = P().staff.filter(p => p.status !== 'inactive' && p.skills.some(s => ['inspection', 'repair', 'install', 'install-assist'].includes(s)));
  const unbooked = kit.S.jobs.filter(j => j.type === 'inspection' && ['enquiry', 'quoted'].includes(j.stage));
  const cell = (p, d) => {
    const jobs = kit.S.jobs.filter(j => j.booking && bookingDate(j) === d && jobStaffId(j) === p.id);
    const lv = onLeave(p.id, d);
    const hol = holiday(d, p.country);
    const bits = jobs.map(j => `<a class="ev ${j.type === 'repair' ? 'repair' : ''}" href="#/job/${j.id}" title="${esc(kit.site(j.siteId)?.name)}">${esc(j.booking.at.slice(11, 16))} ${esc(j.id)}<br>${esc(kit.site(j.siteId)?.name)}</a>`).join('');
    const mark = lv ? `<span class="tag grey">${esc(lv.kind.split(' ')[0])} leave</span>` : hol ? `<span class="tag grey">${esc(hol)}</span>` : '';
    return `<td class="dcell ${lv || hol ? 'off' : ''}" data-staff="${p.id}" data-date="${d}">${mark}${bits}${isManager() ? `<button class="btn small dplus" data-act="dispatch-assign" data-staff="${p.id}" data-date="${d}" title="Book ${esc(p.name)} on ${kit.fmtDate(d)}">+</button>` : ''}</td>`;
  };
  const q = p => qualified(p.id, 'inspection');
  return kit.head('Dispatch board', 'Field staff by day for the next 10 working days. Press + in a cell to book an inspection. The board refuses clashes, leave, public holidays, unfinished onboarding and expired tickets.', kit.btn('dispatch-move', '‹ Week', '', 'data-d="-7"') + kit.btn('dispatch-move', 'Today', '', 'data-d="0"') + kit.btn('dispatch-move', 'Week ›', '', 'data-d="7"')) +
  `<div class="table-wrap"><table class="dispatch"><thead><tr><th>Person</th>${days.map(d => `<th class="small">${new Date(d + 'T12:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}</th>`).join('')}</tr></thead><tbody>${st.map(p => `<tr><td><b>${personLink(p)}</b><br><span class="small muted">${esc(p.base)}</span><br>${q(p).ok ? pill('inspection', 'green') : `<span class="tag amber" title="${esc(q(p).why)}">${p.skills.includes('inspection') ? 'blocked' : 'not an inspector'}</span>`}</td>${days.map(d => cell(p, d)).join('')}</tr>`).join('')}</tbody></table></div>
  <div class="grid g2 mt"><div class="card"><h3>Waiting to be booked <small>inspection jobs</small></h3><ul class="list">${unbooked.map(j => `<li><span><a href="#/job/${j.id}">${esc(j.id)}</a> · ${esc(kit.site(j.siteId)?.name)}<br><span class="small muted">${esc(kit.customer(j.customerId)?.name)} · about ${estHours(j)} h</span></span>${j.stage === 'quoted' ? pill('ready to book', 'blue') : pill('needs a quote first', 'grey')}</li>`).join('') || '<li class="muted">Every inspection job is booked.</li>'}</ul></div>
  <div class="card"><h3>Who cannot be booked right now</h3><ul class="list">${st.filter(p => p.skills.includes('inspection') && !q(p).ok).map(p => `<li><span>${personLink(p)}<br><span class="small muted">${esc(q(p).why)}</span></span></li>`).join('') || '<li class="muted">Everyone is clear.</li>'}</ul></div></div>`;
}
let dispatchOffset = 0;
function V_dispatchStart() { return kit.addDays(kit.today(), dispatchOffset); }

function vMe() {
  const p = me();
  if (!p) return kit.head('My time, leave and tickets', 'This role is not linked to a team member.');
  const ts = P().timesheets.filter(t => t.staffId === p.id).sort((a, b) => b.date.localeCompare(a.date));
  const mine = kit.S.jobs.filter(j => jobStaffId(j) === p.id && j.booking && bookingDate(j) >= kit.today()).sort((a, b) => a.booking.at.localeCompare(b.booking.at));
  return kit.head(`Hi ${firstName(p)}`, 'Your bookings, timesheets, leave and tickets.', kit.btn('ts-new', '+ Timesheet', 'primary') + kit.btn('leave-new', '+ Leave request') + kit.btn('whs-new', 'Report a hazard')) +
  `<div class="grid g2"><div class="card"><h3>Your upcoming site visits</h3><ul class="list">${mine.map(j => `<li><span><a href="#/job/${j.id}">${esc(j.id)}</a> · ${esc(kit.site(j.siteId)?.name)}<br><span class="small muted">${kit.fmtDateTime(j.booking.at)}</span></span>${j.prestart ? pill('pre-start signed', 'green') : pill('pre-start to sign', 'amber')}</li>`).join('') || '<li class="muted">Nothing booked.</li>'}</ul></div>
  <div class="card"><h3>Your tickets</h3><ul class="list">${p.licences.map(l => { const s = licStatus(l); return `<li><span>${esc(l.kind)}</span>${pill(s.text, s.cls)}</li>`; }).join('')}</ul></div></div>
  <div class="card mt"><h3>Your timesheets</h3>${tsTable(ts, false)}</div>
  <div class="card mt"><h3>Your leave</h3><ul class="list">${P().leave.filter(l => l.staffId === p.id).map(l => `<li><span>${esc(l.kind)} · ${kit.fmtDate(l.from)} to ${kit.fmtDate(l.to)}</span>${pill(l.status, l.status === 'approved' ? 'green' : 'amber')}</li>`).join('') || '<li class="muted">None.</li>'}</ul></div>`;
}

// ---------- permissions ----------
function moduleCatalogue() {
  const base = [
    ['sales', 'Sales and leads', ['dashboard', 'leads', 'lead']],
    ['customers', 'Customers, sites and assets', ['customers', 'customer', 'site', 'assets', 'asset', 'reminders']],
    ['jobs', 'Jobs, calendar and corrective actions', ['jobs', 'job', 'actions', 'calendar', 'field']],
    ['dispatch', 'Dispatch board', ['dispatch']],
    ['team', 'Team, org chart, licences, training', ['team', 'person', 'orgchart', 'licences', 'training']],
    ['timesheets', 'Timesheets and payroll', ['timesheets', 'me']],
    ['leave', 'Leave', ['leave']],
    ['whs', 'WHS register', ['whs']],
    ['subs', 'Subcontractors', ['subcontractors', 'subportal']],
    ['comms', 'Outbox, connections, assistant', ['outbox', 'integrations', 'assistant']],
    ['growthplan', 'Growth plan', ['growthplan']],
    ['permissions', 'Roles and permissions', ['permissions']],
  ];
  const known = new Set(base.flatMap(b => b[2]));
  for (const m of kit.MODULES) {
    if (m.id === 'people') continue;
    const views = (m.nav || []).flatMap(n => n.items.map(i => i[0])).filter(v => !known.has(v));
    if (views.length) base.push([`mod:${m.id}`, `${(m.nav[0]?.group) || m.id} (${m.id})`, views]);
  }
  return base;
}
function builtinAccess(roleKey, modKey) {
  if (['owner', 'office'].includes(roleKey)) return modKey === 'permissions' ? roleKey === 'owner' : true;
  if (roleKey === 'inspector') return ['jobs', 'customers', 'timesheets', 'whs'].includes(modKey) ? 'partial' : false;
  if (roleKey === 'customer') return modKey === 'customers' ? 'partial' : false;
  if (roleKey === 'sub') return modKey === 'subs' ? 'partial' : false;
  return false;
}
function registerRole(r) {
  const cat = moduleCatalogue();
  const views = [...new Set(cat.filter(c => r.modules.includes(c[0])).flatMap(c => c[2]))];
  kit.ROLES[r.key] = {
    label: r.label, note: `Custom role: ${r.modules.length} module${r.modules.length === 1 ? '' : 's'}.${r.approve ? ' Can approve timesheets and leave.' : ' View and enter only.'}`, can: r.field ? ['field'] : [], custom: true, views, home: views[0] || 'sandbox',
    nav: () => [[r.label, moduleCatalogue().filter(c => r.modules.includes(c[0])).flatMap(c => c[2].filter(v => NAV_LABEL[v] || navLabel(v)).map(v => [v, NAV_LABEL[v] || navLabel(v)]))]],
  };
  const sel = document.getElementById('role');
  if (sel && !sel.querySelector(`option[value="${r.key}"]`)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(r.key)}">${esc(r.label)}</option>`);
  else if (sel) sel.querySelector(`option[value="${r.key}"]`).textContent = r.label;
}
const NAV_LABEL = { dashboard: 'Dashboard', leads: 'Leads', customers: 'Customers & sites', assets: 'Asset register', reminders: 'Re-inspections', jobs: 'Jobs', actions: 'Corrective actions', calendar: 'Calendar', dispatch: 'Dispatch board', team: 'Team', orgchart: 'Org chart', licences: 'Licences & tickets', training: 'Training', timesheets: 'Timesheets', leave: 'Leave', whs: 'WHS register', subcontractors: 'Subcontractors', outbox: 'Outbox', integrations: 'Connections', assistant: 'AI assistant', growthplan: 'Growth plan', permissions: 'Roles & permissions' };
function navLabel(v) { for (const m of kit.MODULES) for (const n of m.nav || []) for (const [k, l] of n.items) if (k === v) return l; return null; }
function syncRoles() {
  const S = kit.S; if (!S?.[NS]) return;
  const keys = new Set(P().roles.map(r => r.key));
  for (const [k, r] of Object.entries(kit.ROLES)) if (r.custom && !keys.has(k)) { delete kit.ROLES[k]; document.querySelector(`#role option[value="${k}"]`)?.remove(); }
  for (const r of P().roles) registerRole(r);
}
function vPermissions() {
  const cat = moduleCatalogue();
  const owner = kit.role === 'owner';
  const builtins = [['owner', 'Owner'], ['office', 'Office admin'], ['inspector', 'Inspector (field)'], ['customer', 'Customer portal'], ['sub', 'Subcontractor portal']];
  const mark = v => v === true ? '<span class="tag green">full</span>' : v === 'partial' ? '<span class="tag blue">own records</span>' : '<span class="muted">—</span>';
  return kit.head('Roles and permissions', 'Who can open which part of the CRM. Built-in roles are fixed; add custom roles as the team grows (scheduler, bookkeeper, team leader) and tick the modules they need. Changes apply the moment you switch "Playing as".', owner ? kit.btn('role-new', '+ Custom role', 'primary') : '') +
  (owner ? '' : '<div class="gate warn"><b>Owner only</b><p>Only the owner can change roles. You can see the matrix.</p></div>') +
  `<div class="table-wrap"><table class="perm"><thead><tr><th>Module</th>${builtins.map(([, l]) => `<th class="small">${l}</th>`).join('')}${P().roles.map(r => `<th class="small">${esc(r.label)}${r.approve ? '<br><span class="muted">approver</span>' : ''}${owner ? `<br>${kit.btn('role-delete', 'Remove', 'small danger', `data-key="${esc(r.key)}"`)}` : ''}</th>`).join('')}</tr></thead><tbody>${cat.map(([k, label, views]) => `<tr><td><b>${esc(label)}</b><br><span class="small muted">${esc(views.join(', '))}</span></td>${builtins.map(([rk]) => `<td>${mark(builtinAccess(rk, k))}</td>`).join('')}${P().roles.map(r => `<td><input type="checkbox" data-act="role-toggle" data-key="${esc(r.key)}" data-mod="${esc(k)}" ${r.modules.includes(k) ? 'checked' : ''} ${owner ? '' : 'disabled'} aria-label="${esc(r.label)}: ${esc(label)}" style="width:auto"></td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <p class="small muted mt">Least privilege: give each role only what the job needs. Every change is written to the activity log for audit.</p>`;
}

// ---------- growth plan ----------
function weekStart(d) { const w = dow(d); return kit.addDays(d, w === 0 ? -6 : 1 - w); }
function growthWeeks() {
  const start = weekStart(kit.today());
  const field = P().staff.filter(p => p.status !== 'inactive' && p.skills.includes('inspection'));
  const out = [];
  for (let w = 0; w < 8; w++) {
    const ws = kit.addDays(start, w * 7), we = kit.addDays(ws, 6);
    let cap = 0;
    for (const p of field) { const days = workDaysBetween(ws, kit.addDays(ws, 4), p.country).filter(d => !onLeave(p.id, d)); cap += (p.hoursPerWeek / 5) * days.length * p.fieldShare * (qualified(p.id, 'inspection').ok ? 1 : 0); }
    const booked = kit.sum(kit.S.jobs.filter(j => j.booking && bookingDate(j) >= ws && bookingDate(j) <= we), j => estHours(j));
    const due = kit.S.sites.filter(s => s.nextDue >= ws && s.nextDue <= we && !kit.S.jobs.some(j => j.siteId === s.id && j.booking && bookingDate(j) >= kit.addDays(s.nextDue, -60)));
    const dueHours = kit.sum(due, s => Math.max(3, Math.ceil(kit.S.assets.filter(a => a.siteId === s.id).length / 8)));
    const demand = booked + dueHours + Number(P().extraDemand || 0);
    out.push({ ws, cap: Math.round(cap * 10) / 10, booked, dueHours, extra: Number(P().extraDemand || 0), demand, util: cap ? demand / cap : (demand ? 9.99 : 0) });
  }
  return out;
}
function hiringTrigger(weeks) { let run = 0, best = 0, from = null, at = null; for (const w of weeks) { if (w.util > 0.85) { run++; if (run === 1) from = w.ws; if (run > best) { best = run; at = from; } } else run = 0; } return best >= 3 ? { weeks: best, from: at } : null; }
function vGrowth() {
  const weeks = growthWeeks();
  const trig = hiringTrigger(weeks);
  const head = P().staff.filter(p => p.status !== 'inactive').length;
  const stage = ROADMAP.find(r => head >= r[0] && head <= r[1]) || ROADMAP[ROADMAP.length - 1];
  const nextStage = ROADMAP[ROADMAP.indexOf(stage) + 1];
  const max = Math.max(...weeks.map(w => Math.max(w.cap, w.demand)), 1);
  return kit.head('Growth plan', 'Headcount, field capacity against booked and due work for the next 8 weeks, and when to hire on the road from 1 to 50 people.', isManager() ? kit.btn('growth-scenario', 'What if we win more work?', 'primary') : '') +
  `<div class="grid g4" style="margin-bottom:16px"><div class="card kpi"><span>Headcount</span><b>${head}</b><small>${P().staff.filter(p => p.skills.includes('inspection') && p.status !== 'inactive').length} can inspect · stage: ${esc(stage[2])}</small></div><div class="card kpi"><span>Capacity next 8 weeks</span><b>${hrs(Math.round(kit.sum(weeks, w => w.cap)))}</b><small>field hours after leave and office time</small></div><div class="card kpi"><span>Demand next 8 weeks</span><b>${hrs(Math.round(kit.sum(weeks, w => w.demand)))}</b><small>booked + re-inspections due${P().extraDemand ? ` + ${P().extraDemand} h/week scenario` : ''}</small></div><div class="card kpi"><span>Peak utilisation</span><b>${Math.round(Math.max(...weeks.map(w => w.util)) * 100)}%</b><small>hire trigger: over 85% for 3+ weeks</small></div></div>` +
  (trig ? `<div class="gate err" id="hire-trigger"><b>Hiring trigger: utilisation over 85% for ${trig.weeks} weeks from ${kit.fmtDate(trig.from)}</b><p>Recruit ${nextStage && head + 1 >= nextStage[0] ? esc(nextStage[2].split(',')[0]) : 'another field inspector'} now; a new starter needs about 4 weeks to onboard (contract, ${'Fair Work Information Statement'}, TFN, super, induction, white card check) before they can be rostered. ${isManager() ? kit.btn('growth-hire', 'Start a hiring request', 'small primary') : ''}</p></div>` : `<div class="gate"><b>No hiring trigger</b><p>Utilisation stays at or under 85% for at least one week in every 3. Keep selling.</p></div>`) +
  `<div class="card"><h3>Capacity and demand by week <small>bars: demand; line marker: capacity</small></h3>${weeks.map(w => `<div class="between small" style="margin-bottom:8px;gap:10px"><span style="width:110px">w/c ${kit.fmtDate(w.ws)}</span><span style="flex:1;position:relative;background:#eef1f4;height:16px;border-radius:4px;overflow:hidden"><span style="position:absolute;left:0;top:0;height:16px;width:${Math.min(100, (w.demand / max) * 100)}%;background:${w.util > 0.85 ? 'var(--red)' : w.util > 0.7 ? '#e39a00' : 'var(--blue)'}"></span><span style="position:absolute;top:0;height:16px;width:2px;background:var(--ink);left:${Math.min(99.5, (w.cap / max) * 100)}%"></span></span><span style="width:210px;text-align:right">${hrs(w.demand)} of ${hrs(w.cap)} · <b>${Math.round(w.util * 100)}%</b></span></div>`).join('')}
  <p class="small muted">Demand = booked jobs + annual re-inspections falling due that are not yet booked${P().extraDemand ? ' + scenario hours' : ''}. Capacity = each inspector's weekly hours × share of time in the field, minus approved leave and public holidays; people still onboarding or with an expired ticket count as zero.</p></div>
  <div class="card mt"><h3>Staffing roadmap: 1 to 50</h3><div class="table-wrap"><table><thead><tr><th>Headcount</th><th>Hire next</th><th>What changes</th></tr></thead><tbody>${ROADMAP.map(r => `<tr ${r === stage ? 'style="background:#f4f7ff"' : ''}><td><b>${r[0] === r[1] ? r[0] : `${r[0]}–${r[1]}`}</b>${r === stage ? ' ' + pill('you are here', 'blue') : ''}</td><td>${esc(r[2])}</td><td class="small">${esc(r[3])}</td></tr>`).join('')}</tbody></table></div></div>`;
}

// ---------- pre-start on job page ----------
function prestartCard(j) {
  if (j.type !== 'inspection' || !['booked', 'review', 'approved', 'invoiced'].includes(j.stage)) return '';
  if (j.prestart) return `<div class="gate" id="prestart-card"><b>Pre-start SWMS/JHA signed</b><p>${esc(j.prestart.name)} · ${kit.fmtDateTime(j.prestart.at)}${j.prestart.hazards ? ` · hazards noted: ${esc(j.prestart.hazards)}` : ''}</p></div>`;
  if (j.stage !== 'booked') return '';
  return `<div class="gate warn" id="prestart-card"><b>Pre-start SWMS/JHA not signed</b><p>The inspector signs the pre-start checklist on site before any findings can be added. ${kit.btn('prestart-sign', 'Sign pre-start', 'small primary', `data-id="${j.id}"`)}</p></div>`;
}

// ---------- install ----------
function install(k) {
  kit = k;
  const { V, A } = kit;
  kit.api.people = { staff: staffList, isAvailable: (id, d) => isAvailable(id, d), qualified, freeSlots, labourCents, assign: (jobId, staffId, date, start) => assign(jobId, staffId, date, start) };
  // pre-register saved custom roles so "Playing as" survives a reload
  try { const saved = JSON.parse(localStorage.getItem('rackvant-playground-v1') || 'null'); for (const r of saved?.[NS]?.roles || []) registerRole(r); } catch {}
  kit.on('render', () => { syncRoles(); });

  document.head.insertAdjacentHTML('beforeend', `<style id="mod-people">
  table.dispatch td{vertical-align:top;min-width:96px;font-size:11px}
  table.dispatch td.off{background:#f3f4f6}
  table.dispatch .ev{display:block;background:#e3eafa;color:#1c3fae;border-radius:3px;padding:3px 5px;margin:2px 0;text-decoration:none;font-size:11px}
  table.dispatch .ev.repair{background:var(--green-bg);color:var(--green)}
  table.dispatch .dplus{opacity:.35;margin-top:3px}
  table.dispatch td:hover .dplus{opacity:1}
  table.perm td,table.perm th{text-align:center}table.perm td:first-child,table.perm th:first-child{text-align:left}
  #org-tree li{padding:4px 0}
  </style>`);

  V.team = vTeam; V.person = vPerson; V.orgchart = vOrg; V.timesheets = vTimesheets; V.leave = vLeave; V.licences = vLicences;
  V.training = vTraining; V.whs = vWhs; V.dispatch = vDispatch; V.permissions = vPermissions; V.growthplan = vGrowth; V.me = vMe;

  // job page: pre-start card + who is booked
  const jobView = V.job;
  V.job = id => { let html = jobView(id); const j = kit.job(id); if (j && j.type === 'inspection') { const card = prestartCard(j); if (card) html = html.replace('<div class="grid g2">', card + '<div class="grid g2">'); } return html; };

  // pre-start gate: field users must sign before adding findings
  const addFinding = A['job-finding'];
  A['job-finding'] = el => {
    const j = kit.job(el.dataset.id);
    if (j && j.type === 'inspection' && !j.prestart && isField()) { kit.toast('Sign the pre-start SWMS/JHA before adding findings.'); return A['prestart-sign'](el); }
    return addFinding(el);
  };
  A['prestart-sign'] = el => {
    const j = kit.job(el.dataset.id);
    const s = kit.site(j.siteId);
    const extra = /freezer|cold/i.test(s.name) ? '<p class="small"><b>Cold store:</b> buddy system and 15-minute radio check-ins for freezer entries.</p>' : '';
    const p = me();
    kit.modal(`Pre-start SWMS/JHA · ${j.id}`, PRESTART.map((t, i) => `<div><label style="display:flex;gap:8px;font-weight:400"><input type="checkbox" name="c${i}" style="width:auto"> ${esc(t)}</label></div>`).join('') + extra + kit.field('hazards', 'Site hazards seen today (optional; anything here goes on the WHS register)', { type: 'textarea', required: false }) + kit.field('sign', 'Sign with your full name', { value: p?.name || '' }), 'Sign and start work', v => {
      kit.rule(j.stage === 'booked', 'The pre-start is signed on the day of a booked inspection.');
      const missing = PRESTART.filter((_, i) => !v[`c${i}`]);
      kit.rule(!missing.length, `Not safe to start: "${missing[0]}" is not ticked. Fix it or stop work and call the office.`);
      kit.rule((v.sign || '').trim().length >= 3, 'Sign with your full name.');
      j.prestart = { by: p?.id || null, name: v.sign.trim(), at: new Date().toISOString(), items: PRESTART.map(() => true), hazards: (v.hazards || '').trim() };
      if (j.prestart.hazards) { const inc = { id: kit.next('whs', 'WHS-'), kind: 'Hazard', date: kit.today(), siteId: j.siteId, jobId: j.id, staffId: p?.id, severity: 'Medium', notifiable: false, description: j.prestart.hazards, status: 'open', actions: [] }; P().incidents.unshift(inc); kit.api.notify?.('office', `Hazard noted at pre-start on ${j.id}: ${inc.description}`, inc.id); }
      kit.jobAct(j, `Pre-start SWMS/JHA signed by ${j.prestart.name}`);
      kit.toast('Pre-start signed. You can add findings now.');
    }, `<p class="small muted">${esc(s.name)} · tick every item. If one cannot be ticked, do not start; call the office.</p>`);
  };

  // job booking from the job page also checks people availability and tickets
  A['job-book'] = el => {
    const j = kit.job(el.dataset.id);
    const opts = P().staff.filter(p => p.skills.includes('inspection') && p.status !== 'inactive').map(p => [p.label, `${p.name}${qualified(p.id, 'inspection').ok ? '' : ' (blocked)'}`]);
    const cur = byLabel(j.inspector);
    const slot = freeSlots(kit.addDays(kit.today(), 1), 15).find(s => !cur || s.staffId === cur.id) || freeSlots(kit.addDays(kit.today(), 1), 15)[0];
    kit.modal('Book inspection (Outlook)', kit.field('at', 'Date and time', { type: 'datetime-local', value: `${slot?.date || kit.addDays(kit.today(), 3)}T08:00` }) + kit.field('inspector', 'Inspector', { options: opts, value: slot ? person(slot.staffId).label : j.inspector }), 'Book', v => {
      kit.staffOnly();
      kit.rule(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v.at), 'Enter a valid date and time.');
      const p = byLabel(v.inspector); kit.rule(p, 'Pick an inspector.');
      assign(j.id, p.id, v.at.slice(0, 10), v.at.slice(11, 16));
    }, '<p class="small muted">Only people who are qualified, in date and free that day can be booked.</p>');
  };

  // dispatch
  A['dispatch-move'] = el => { const d = Number(el.dataset.d); dispatchOffset = d ? dispatchOffset + d : 0; kit.render(); };
  A['dispatch-assign'] = el => {
    const p = person(el.dataset.staff), d = el.dataset.date;
    const jobs = kit.S.jobs.filter(j => j.type === 'inspection' && ['quoted', 'booked', 'enquiry'].includes(j.stage));
    kit.modal(`Book ${p.name} on ${kit.fmtDate(d)}`, kit.field('job', 'Inspection job', { options: jobs.map(j => [j.id, `${j.id} · ${kit.site(j.siteId)?.name} · ${j.stage}${j.booking ? ' (' + kit.fmtDate(bookingDate(j)) + ')' : ''}`]) }) + `<div class="row">${kit.field('start', 'Arrive', { type: 'time', value: '08:00' })}${kit.field('hours', 'Hours on site', { type: 'number', value: 4, attrs: 'min="1" max="12" step="0.5"' })}</div>`, 'Book and notify', v => {
      mustManage();
      const j = assign(v.job, p.id, d, v.start, v.hours);
      kit.toast(`${j.id} booked with ${p.name}. Calendar event, confirmation email draft and day-before SMS queued.`);
    }, `<p class="small muted">${esc(p.role)} · ${esc(p.base)}. Checks: onboarding complete, qualified for inspections, tickets in date, not on leave, not already booked that day.</p>`);
  };

  // team
  const editFields = p => kit.field('name', 'Full name', { value: p?.name || '' }) + `<div class="row">${kit.field('role', 'Job title', { value: p?.role || 'Racking inspector' })}${kit.field('type', 'Employment type', { options: ['Full-time', 'Part-time', 'Casual', 'Apprentice'], value: p?.type || 'Full-time' })}</div><div class="row">${kit.field('country', 'Country', { options: [['AU', 'Australia'], ['NZ', 'New Zealand']], value: p?.country || 'AU' })}${kit.field('base', 'Based in', { value: p?.base || 'Sydney NSW' })}</div><div class="row">${kit.field('email', 'Work email', { type: 'email', value: p?.email || '' })}${kit.field('phone', 'Mobile', { value: p?.phone || '' })}</div><div class="row">${kit.field('managerId', 'Reports to', { options: [['', '— nobody —'], ...P().staff.filter(x => x.id !== p?.id).map(x => [x.id, x.name])], value: p?.managerId || 'P-01', required: false })}${kit.field('skills', 'Can do (comma separated)', { value: (p?.skills || ['inspection']).join(', '), required: false, hint: 'inspection, repair, install, install-assist' })}</div><div class="row">${kit.field('pay', 'Base pay rate $/h', { type: 'number', value: p ? p.payCents / 100 : 40, attrs: 'min="0" step="0.01"' })}${kit.field('hoursPerWeek', 'Hours a week', { type: 'number', value: p?.hoursPerWeek || 38, attrs: 'min="1" max="60"' })}</div>`;
  const applyEdit = (p, v) => {
    kit.rule(v.name.trim().length > 1, 'Enter a name.');
    if (v.managerId) { let m = person(v.managerId), guard = 0; while (m && guard++ < 60) { kit.rule(m.id !== p.id, `${p.name || v.name} cannot report to someone who reports to them.`); m = person(m.managerId); } }
    Object.assign(p, { name: v.name.trim(), role: v.role, type: v.type, country: v.country, base: v.base, email: v.email, phone: v.phone, managerId: v.managerId || null, skills: v.skills.split(',').map(s => s.trim()).filter(Boolean), payCents: Math.round(Number(v.pay) * 100), hoursPerWeek: Number(v.hoursPerWeek) });
  };
  A['ppl-new'] = () => kit.modal('New team member', editFields(null) + kit.field('start', 'Start date', { type: 'date', value: kit.addDays(kit.today(), 14) }), 'Add and start onboarding', v => {
    mustManage();
    const p = { id: kit.next('person', 'P-0'), label: '', licences: [], onboarding: {}, status: 'onboarding', start: v.start, fieldShare: 0.85 };
    if (P().staff.some(x => x.id === p.id)) p.id = `P-${Date.now().toString(36)}`;
    applyEdit(p, v); p.label = p.name; P().staff.push(p);
    kit.send('Outlook', 'Welcome email draft', p.email, `Welcome to RACKVANT, ${firstName(p)}`, `Hi ${firstName(p)},\n\nWelcome aboard. Before your first day please return your signed ${p.country === 'NZ' ? 'employment agreement, IR330 tax code declaration and KiwiSaver form' : 'contract, TFN declaration and super choice form'}. ${p.country === 'NZ' ? '' : 'We have attached the Fair Work Information Statement' + (p.type === 'Casual' ? ' and the Casual Employment Information Statement' : '') + '.'}\n\nRACKVANT`, null, 'Draft (not sent)');
    kit.log(`New team member: ${p.name} (onboarding)`); kit.api.audit?.({ what: `Team member added: ${p.name} (${p.type})`, ref: p.id, kind: 'people' });
    location.hash = `#/person/${p.id}`;
  });
  A['ppl-edit'] = el => { const p = person(el.dataset.id); kit.modal(`Edit ${p.name}`, editFields(p), 'Save', v => { mustManage(); applyEdit(p, v); kit.log(`Team details updated: ${p.name}`); }); };
  A['ppl-onb'] = el => kit.wrap(() => {
    mustManage(); const p = person(el.dataset.id); p.onboarding ||= {}; p.onboarding[el.dataset.k] = !p.onboarding[el.dataset.k];
    if (p.status === 'onboarding' && !onboardLeft(p).length) { p.status = 'active'; kit.log(`${p.name} finished onboarding and can now be rostered`); kit.toast(`${p.name} finished onboarding and can now be rostered.`); }
    else if (p.status === 'active' && onboardLeft(p).length) p.status = 'onboarding';
  });
  A['ppl-licence'] = el => kit.modal('Add licence or ticket', kit.field('kind', 'Type', { options: LICENCE_KINDS.map(x => x[0]) }) + `<div class="row">${kit.field('number', 'Number', { required: false })}${kit.field('expires', 'Expires', { type: 'date', required: false, value: kit.addDays(kit.today(), 365 * 5) })}</div>`, 'Add', v => {
    mustManage(); const p = person(el.dataset.id);
    p.licences.push({ id: `LC-${Date.now().toString(36)}`, kind: v.kind, cat: LICENCE_KINDS.find(x => x[0] === v.kind)[1], number: v.number, expires: v.expires || null });
    kit.log(`${v.kind} recorded for ${p.name}`);
  });
  A['ppl-renew'] = el => { const p = person(el.dataset.id), l = p.licences.find(x => x.id === el.dataset.l); kit.modal(`Renew ${l.kind}`, kit.field('expires', 'New expiry date', { type: 'date', value: kit.addDays(kit.today(), 365 * 5) }) + kit.field('number', 'Card / licence number', { value: l.number || '', required: false }), 'Save renewal', v => {
    mustManage(); kit.rule(kit.daysUntil(v.expires) > 0, 'The new expiry date must be in the future.');
    l.expires = v.expires; l.number = v.number; delete l.reminded; kit.log(`${l.kind} renewed for ${p.name} to ${kit.fmtDate(v.expires)}`);
  }); };
  A['lic-remind'] = () => kit.wrap(() => {
    mustManage(); let n = 0;
    for (const p of P().staff) for (const l of p.licences) { const s = licStatus(l); if (s.d >= 0 && s.d <= 60 && !l.reminded) { kit.send('Outlook', 'Licence renewal reminder', p.email, `Your ${l.kind} ${s.text}`, `Hi ${firstName(p)},\n\nYour ${l.kind} expires on ${kit.fmtDate(l.expires)} (${s.d} days). Book the renewal and send a photo of the new card to the office. ${REQUIRED.inspection.includes(l.cat) || l.cat === 'ewp' || l.cat === 'forklift' ? 'Once it expires the dispatch board cannot book you for work that needs it.' : ''}\n\nRACKVANT office`, null, 'Draft (not sent)'); l.reminded = kit.today(); n++; } }
    kit.toast(n ? `${n} renewal reminder${n === 1 ? '' : 's'} drafted in Outlook.` : 'No new reminders to send.'); kit.log(`Licence renewal reminders drafted: ${n}`);
  });
  A['ppl-train'] = el => kit.modal('Record training', (el.dataset.id ? '' : kit.field('staffId', 'Person', { options: P().staff.map(p => [p.id, p.name]) })) + kit.field('course', 'Course', { options: COURSES }) + `<div class="row">${kit.field('date', 'Completed', { type: 'date', value: kit.today() })}${kit.field('expires', 'Refresher due (optional)', { type: 'date', required: false })}</div>` + kit.field('provider', 'Provider', { value: 'RACKVANT (internal)' }), 'Save', v => {
    mustManage(); const staffId = el.dataset.id || v.staffId; const p = person(staffId);
    kit.rule(v.date <= kit.today(), 'Training cannot be completed in the future.');
    P().training.push({ id: kit.next('training', 'TR-'), staffId, course: v.course, date: v.date, provider: v.provider, expires: v.expires || null });
    if (v.course === 'Company induction') { p.onboarding ||= {}; p.onboarding.induction = true; if (p.status === 'onboarding' && !onboardLeft(p).length) { p.status = 'active'; kit.toast(`${p.name} finished onboarding and can now be rostered.`); } }
    kit.log(`Training recorded: ${p.name} completed ${v.course}`);
  });

  // timesheets
  A['ts-new'] = () => {
    const mgr = isManager(); const mine = me();
    const jobs = kit.S.jobs.filter(j => !['invoiced'].includes(j.stage) || j.type === 'repair');
    kit.modal('New timesheet', (mgr ? kit.field('staffId', 'Person', { options: P().staff.map(p => [p.id, p.name]), value: mine?.id }) : '') + kit.field('jobId', 'Job', { options: [['', 'Non-job time (travel, training, yard)'], ...jobs.map(j => [j.id, `${j.id} · ${kit.site(j.siteId)?.name}`])], required: false }) + `<div class="row">${kit.field('date', 'Date', { type: 'date', value: kit.today() })}${kit.field('hours', 'Hours', { type: 'number', value: 7.6, attrs: 'min="0.25" max="16" step="0.25"' })}</div>` + kit.field('kind', 'Type', { options: ['Ordinary', 'Overtime'] }) + kit.field('note', 'What you did', { required: false }), 'Submit', v => {
      const staffId = mgr ? v.staffId : mine?.id; kit.rule(staffId, 'This role is not linked to a team member.');
      const h = Number(v.hours); kit.rule(h > 0 && h <= 16, 'Hours must be between 0.25 and 16.');
      kit.rule(v.date <= kit.today(), 'Timesheets are for work already done.');
      const dayTotal = kit.sum(P().timesheets.filter(t => t.staffId === staffId && t.date === v.date), t => t.hours) + h;
      kit.rule(dayTotal <= 16, `That makes ${dayTotal} h on ${kit.fmtDate(v.date)}. Check for a duplicate entry.`);
      const t = { id: kit.next('timesheet', 'TS-'), staffId, jobId: v.jobId || null, date: v.date, hours: h, kind: v.kind, note: v.note || '', status: 'submitted' };
      if (P().timesheets.some(x => x.id === t.id)) t.id = `TS-${Date.now().toString(36)}`;
      P().timesheets.push(t); kit.log(`Timesheet: ${person(staffId).name} ${h} h${t.jobId ? ' on ' + t.jobId : ''}`, t.jobId || undefined);
      kit.api.notify?.('office', `Timesheet to approve: ${person(staffId).name} ${h} h`, t.id);
    });
  };
  const approveTs = t => { t.status = 'approved'; t.approvedBy = kit.who().label; t.approvedAt = new Date().toISOString(); if (t.jobId) { const j = kit.job(t.jobId); if (j) kit.jobAct(j, `Labour approved: ${person(t.staffId)?.name} ${hrs(t.hours)} (${money(tsCost(t))} cost)`); } kit.emit('timesheet:approved', { timesheet: t, cents: tsCost(t) }); };
  A['ts-approve'] = el => kit.wrap(() => { mustManage(); const t = P().timesheets.find(x => x.id === el.dataset.id); kit.rule(t?.status === 'submitted', 'Only submitted timesheets can be approved.'); approveTs(t); kit.toast('Timesheet approved. Its cost is now on the job.'); });
  A['ts-approve-sel'] = () => kit.wrap(() => { mustManage(); const ids = [...document.querySelectorAll('.ts-pick:checked')].map(x => x.value); kit.rule(ids.length, 'Tick the timesheets to approve.'); for (const id of ids) approveTs(P().timesheets.find(x => x.id === id)); kit.toast(`${ids.length} timesheet(s) approved.`); });
  A['ts-payroll'] = () => kit.wrap(() => {
    mustManage();
    const ready = P().timesheets.filter(t => t.status === 'approved');
    kit.rule(ready.length, 'Approve some timesheets first.');
    for (const country of ['AU', 'NZ']) {
      const ts = ready.filter(t => person(t.staffId)?.country === country); if (!ts.length) continue;
      const lines = [...new Set(ts.map(t => t.staffId))].map(sid => {
        const p = person(sid), r = rates(p), mine = ts.filter(t => t.staffId === sid);
        const ord = kit.sum(mine.filter(t => t.kind !== 'Overtime'), t => t.hours), ot = kit.sum(mine.filter(t => t.kind === 'Overtime'), t => t.hours);
        const ordC = Math.round(ord * r.base), otC = Math.round(ot * r.base * 1.5);
        const sup = country === 'NZ' ? Math.round((ordC + otC) * KS_EMPLOYER) : Math.round(ordC * SG_RATE);
        return { staffId: sid, name: p.name, type: p.type, ord, ot, ordC, otC, gross: ordC + otC, super: sup, rate: r.base };
      });
      const run = { id: kit.next('payrun', 'PR-'), country, at: new Date().toISOString(), lines, gross: kit.sum(lines, l => l.gross), super: kit.sum(lines, l => l.super), timesheetIds: ts.map(t => t.id) };
      P().payruns.unshift(run);
      const body = lines.map(l => `${l.name} (${l.type})\n  Ordinary Hours: ${hrs(l.ord)} @ ${money(l.rate)} = ${money(l.ordC)}${l.ot ? `\n  Overtime (time and a half): ${hrs(l.ot)} = ${money(l.otC)}` : ''}\n  Gross: ${money(l.gross)}\n  ${country === 'NZ' ? `KiwiSaver employer contribution 3%: ${money(l.super)} (ESCT applies)` : `Superannuation guarantee 12% of OTE: ${money(l.super)} (overtime excluded)`}`).join('\n\n') +
        `\n\nTotal gross ${money(run.gross)} · ${country === 'NZ' ? 'KiwiSaver' : 'super'} ${money(run.super)}\n${country === 'NZ' ? 'PAYE, student loan and KiwiSaver deductions are calculated by Xero Payroll NZ; payday filing to Inland Revenue after approval.' : 'PAYG withholding is calculated by Xero Payroll from each TFN declaration; the pay run is reported to the ATO through Single Touch Payroll once a person approves it in Xero.'}\nTimesheets: ${run.timesheetIds.join(', ')}`;
      kit.send('Xero Payroll', 'Pay run draft', `Xero Payroll ${country}`, `Draft pay run ${run.id} (${country}) · ${lines.length} employee(s) · ${kit.sum(lines, l => l.ord + l.ot)} h`, body, null, 'Draft (not sent)');
      for (const t of ts) { t.status = 'exported'; t.payrunId = run.id; }
      kit.log(`Pay run ${run.id} drafted in Xero Payroll ${country}: ${money(run.gross)} gross`);
    }
    kit.toast('Draft pay run(s) created in the Xero Payroll outbox. Nothing was paid.');
  });

  // leave
  A['leave-new'] = () => {
    const mgr = isManager(); const mine = me();
    const kinds = ['Annual leave', "Personal/carer's leave", 'Compassionate leave', 'Long service leave', 'Unpaid leave', 'Annual holidays (NZ)', 'Sick leave (NZ)'];
    kit.modal('Leave request', (mgr ? kit.field('staffId', 'Person', { options: P().staff.map(p => [p.id, p.name]), value: mine?.id }) : '') + kit.field('kind', 'Type', { options: kinds }) + `<div class="row">${kit.field('from', 'First day', { type: 'date', value: kit.addDays(kit.today(), 14) })}${kit.field('to', 'Last day', { type: 'date', value: kit.addDays(kit.today(), 15) })}</div>` + kit.field('note', 'Note for your manager', { required: false }), 'Request', v => {
      const staffId = mgr ? v.staffId : mine?.id; kit.rule(staffId, 'This role is not linked to a team member.');
      kit.rule(v.from && v.to && v.from <= v.to, 'The last day must be on or after the first day.');
      kit.rule(!P().leave.some(l => l.staffId === staffId && l.status !== 'declined' && l.from <= v.to && l.to >= v.from), 'There is already leave requested over those dates.');
      const l = { id: kit.next('leave', 'LV-'), staffId, kind: v.kind, from: v.from, to: v.to, note: v.note || '', status: 'pending', requestedAt: new Date().toISOString() };
      if (P().leave.some(x => x.id === l.id)) l.id = `LV-${Date.now().toString(36)}`;
      P().leave.push(l);
      const p = person(staffId), m = person(p.managerId);
      kit.send('Outlook', 'Leave request', m?.email || 'office@rackvant.example', `Leave request: ${p.name}, ${kit.fmtDate(v.from)} to ${kit.fmtDate(v.to)}`, `${p.name} asked for ${v.kind.toLowerCase()} from ${kit.fmtDate(v.from)} to ${kit.fmtDate(v.to)}.\n${v.note || ''}\nApprove or decline in the CRM under Leave.`, null, 'Simulated');
      kit.api.notify?.('office', `Leave request from ${p.name}`, l.id);
      kit.log(`Leave requested: ${p.name} ${kit.fmtDate(v.from)} to ${kit.fmtDate(v.to)}`);
      kit.toast('Leave requested. Your manager has been notified.');
    });
  };
  A['leave-approve'] = el => kit.wrap(() => {
    mustManage(); const l = P().leave.find(x => x.id === el.dataset.id); kit.rule(l?.status === 'pending', 'Already decided.');
    const p = person(l.staffId);
    const clash = kit.S.jobs.filter(j => j.stage === 'booked' && j.booking && jobStaffId(j) === l.staffId && bookingDate(j) >= l.from && bookingDate(j) <= l.to);
    l.status = 'approved'; l.decidedBy = kit.who().label; l.decidedAt = new Date().toISOString();
    kit.send('Outlook', 'Calendar event', `${p.email}; Shared team calendar`, `${p.name}: ${l.kind}`, `${kit.fmtDate(l.from)} to ${kit.fmtDate(l.to)} (out of office)`, null, 'Simulated');
    kit.log(`Leave approved for ${p.name} (${kit.fmtDate(l.from)} to ${kit.fmtDate(l.to)})`);
    kit.toast(clash.length ? `Approved. ${clash.map(j => j.id).join(', ')} still booked with ${p.name} on those days: rebook on the dispatch board.` : `Leave approved. ${p.name} cannot be booked on those days.`);
  });
  A['leave-decline'] = el => kit.modal('Decline leave', kit.field('why', 'Reason (shared with the employee)', { value: 'We are short in the field that week. Can we look at the following week?' }), 'Decline', v => { mustManage(); const l = P().leave.find(x => x.id === el.dataset.id); l.status = 'declined'; l.decidedBy = kit.who().label; l.reason = v.why; kit.log(`Leave declined for ${person(l.staffId).name}`); });

  // permissions
  A['role-new'] = () => { const cat = moduleCatalogue(); kit.modal('New custom role', kit.field('label', 'Role name', { value: 'Scheduler' }) + `<div><label>Modules this role can open</label>${cat.map(([k, l]) => `<label style="display:flex;gap:8px;font-weight:400"><input type="checkbox" name="m_${esc(k)}" style="width:auto"> ${esc(l)}</label>`).join('')}</div><div><label style="display:flex;gap:8px;font-weight:400"><input type="checkbox" name="approve" style="width:auto"> Can approve timesheets and leave, and book work</label><label style="display:flex;gap:8px;font-weight:400"><input type="checkbox" name="field" style="width:auto"> Field role (must sign pre-starts)</label></div>`, 'Create role', v => {
    kit.rule(kit.role === 'owner', 'Only the owner can create roles.');
    const label = (v.label || '').trim(); kit.rule(label.length >= 2, 'Name the role.');
    const key = 'r-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    kit.rule(!kit.ROLES[key] || kit.ROLES[key].custom && !P().roles.some(r => r.key === key), 'A role with that name already exists.');
    const modules = cat.map(c => c[0]).filter(k => v[`m_${k}`]); kit.rule(modules.length, 'Tick at least one module.');
    const r = { key, label, modules, approve: !!v.approve, field: !!v.field, createdAt: new Date().toISOString() };
    P().roles.push(r); registerRole(r);
    kit.log(`Custom role created: ${label} (${modules.length} modules)`); kit.api.audit?.({ what: `Custom role created: ${label}`, ref: key, kind: 'permissions', after: modules });
    kit.toast(`Role "${label}" created. Pick it under "Playing as" to see what it sees.`);
  }); };
  A['role-toggle'] = el => kit.wrap(() => {
    kit.rule(kit.role === 'owner', 'Only the owner can change roles.');
    const r = P().roles.find(x => x.key === el.dataset.key); const m = el.dataset.mod;
    r.modules = r.modules.includes(m) ? r.modules.filter(x => x !== m) : [...r.modules, m];
    registerRole(r); kit.log(`Role ${r.label}: ${r.modules.includes(m) ? 'granted' : 'removed'} ${m}`); kit.api.audit?.({ what: `Role ${r.label}: ${r.modules.includes(m) ? 'granted' : 'removed'} ${m}`, ref: r.key, kind: 'permissions', after: [...r.modules] });
  });
  A['role-delete'] = el => kit.wrap(() => { kit.rule(kit.role === 'owner', 'Only the owner can change roles.'); P().roles = P().roles.filter(r => r.key !== el.dataset.key); syncRoles(); kit.log(`Custom role removed: ${el.dataset.key}`); });

  // WHS
  A['whs-new'] = () => { const mine = me(); kit.modal('Report incident, near miss or hazard', `<div class="row">${kit.field('kind', 'What is it?', { options: ['Hazard', 'Near miss', 'Incident'] })}${kit.field('severity', 'Severity', { options: ['Low', 'Medium', 'High'], value: 'Medium' })}</div><div class="row">${kit.field('date', 'Date', { type: 'date', value: kit.today() })}${kit.field('siteId', 'Where', { options: [['', 'Office / travel'], ...kit.S.sites.map(s => [s.id, s.name])], required: false })}</div>` + kit.field('description', 'What happened or what could happen', { type: 'textarea' }) + `<div><label style="display:flex;gap:8px;font-weight:400"><input type="checkbox" name="notifiable" style="width:auto"> Notifiable: death, serious injury or illness, or a dangerous incident (e.g. racking collapse)</label></div>`, 'Report', v => {
    kit.rule(v.description.trim().length > 5, 'Describe it in a sentence or two.');
    const s = kit.site(v.siteId);
    const i = { id: kit.next('whs', 'WHS-'), kind: v.kind, date: v.date, siteId: v.siteId || null, jobId: null, staffId: mine?.id || null, severity: v.severity, notifiable: !!v.notifiable, country: s?.country || 'AU', description: v.description.trim(), status: 'open', actions: [] };
    if (P().incidents.some(x => x.id === i.id)) i.id = `WHS-${Date.now().toString(36)}`;
    P().incidents.unshift(i);
    kit.send('Slack', 'Channel post', '#whs', `${i.kind} reported: ${s?.name || 'office'}`, i.description, null);
    if (i.notifiable) kit.send('Outlook', 'Regulator notification draft', i.country === 'NZ' ? 'WorkSafe NZ (0800 030 040)' : 'State WHS regulator (e.g. SafeWork NSW 13 10 50)', `Notifiable incident ${i.id}`, `Notifiable incident at ${s?.name || 'unknown'} on ${kit.fmtDate(i.date)}.\n${i.description}\n\nNotify the regulator immediately by phone, then in writing within 48 hours if asked. Preserve the site.`, null, 'Draft (not sent)');
    kit.api.notify?.('owner', `${i.kind} reported (${i.severity})`, i.id);
    kit.log(`${i.kind} reported: ${i.id}`); kit.toast(`${i.id} logged on the WHS register.`);
  }); };
  A['whs-action'] = el => kit.modal('Corrective action', kit.field('text', 'Action') + `<div class="row">${kit.field('control', 'Hierarchy of controls', { options: ['Elimination', 'Substitution', 'Isolation', 'Engineering', 'Administrative', 'PPE'], value: 'Engineering' })}${kit.field('ownerId', 'Owner', { options: P().staff.map(p => [p.id, p.name]) })}</div>` + kit.field('due', 'Due', { type: 'date', value: kit.addDays(kit.today(), 14) }), 'Add action', v => {
    mustManage(); const i = P().incidents.find(x => x.id === el.dataset.id); kit.rule(v.text.trim(), 'Describe the action.');
    i.actions.push({ id: kit.next('ca', 'CA-'), text: v.text.trim(), control: v.control, ownerId: v.ownerId, due: v.due, done: false });
    kit.send('Outlook', 'Task', person(v.ownerId)?.email, `WHS action for ${i.id}`, `${v.text}\nDue ${kit.fmtDate(v.due)}`, null, 'Simulated');
    kit.log(`Corrective action added to ${i.id}`);
  }, '<p class="small muted">Prefer controls higher up the list: remove the hazard before relying on rules or PPE.</p>');
  A['whs-done'] = el => kit.wrap(() => { const i = P().incidents.find(x => x.id === el.dataset.id); const a = i.actions.find(x => x.id === el.dataset.a); kit.rule(isManager() || a.ownerId === me()?.id, 'Only the action owner or a manager can close it.'); a.done = true; a.doneAt = new Date().toISOString(); kit.log(`Corrective action done on ${i.id}: ${a.text}`); });
  A['whs-close'] = el => kit.wrap(() => {
    mustManage(); const i = P().incidents.find(x => x.id === el.dataset.id);
    kit.rule(i.actions.length, 'Add at least one corrective action before closing.');
    kit.rule(i.actions.every(a => a.done), `${i.actions.filter(a => !a.done).length} corrective action(s) still open.`);
    i.status = 'closed'; i.closedAt = new Date().toISOString(); i.closedBy = kit.who().label; kit.log(`${i.id} closed`); kit.toast(`${i.id} closed.`);
  });

  // growth
  A['growth-scenario'] = () => kit.modal('What if we win more work?', kit.field('extraHours', 'Extra field hours a week (e.g. a 3-site contract)', { type: 'number', value: P().extraDemand || 40, attrs: 'min="0" max="2000"' }), 'Update plan', v => { mustManage(); const n = Number(v.extraHours); kit.rule(n >= 0, 'Enter zero or more hours.'); P().extraDemand = n; const t = hiringTrigger(growthWeeks()); if (t && !P().hireTriggered) { P().hireTriggered = new Date().toISOString(); kit.api.notify?.('owner', `Hiring trigger: utilisation over 85% for ${t.weeks} weeks`, 'growthplan'); } if (!t) P().hireTriggered = null; kit.log(`Growth scenario: +${n} h a week`); });
  A['growth-hire'] = () => kit.wrap(() => {
    mustManage(); const head = P().staff.filter(p => p.status !== 'inactive').length; const stage = ROADMAP.find(r => head + 1 >= r[0] && head + 1 <= r[1]) || ROADMAP.at(-1);
    kit.send('Slack', 'Channel post', '#leadership', 'Hiring request: field inspector', `Utilisation is over 85% for 3+ weeks. Proposed hire: racking inspector (full-time, ${stage[2]}). Budget the cost rate, 4 weeks to onboard, and a white card / Site Safe check before the first booking.`, null);
    kit.log('Hiring request raised from the growth plan'); kit.toast('Hiring request posted to #leadership (simulated).');
  });

  // dashboard + search
  kit.DASH.push(() => {
    if (!P()) return '';
    const exp = P().staff.flatMap(p => p.licences.filter(l => licStatus(l).d <= 30).map(l => ({ p, l })));
    const items = [
      [exp.length, `ticket${exp.length === 1 ? '' : 's'} expired or expiring within 30 days`, '#/licences', 'red'],
      [P().leave.filter(l => l.status === 'pending').length, 'leave request(s) to approve', '#/leave', 'amber'],
      [P().timesheets.filter(t => t.status === 'submitted').length, 'timesheet(s) to approve', '#/timesheets', 'amber'],
      [P().staff.filter(p => onboardLeft(p).length).length, 'person still onboarding (cannot be rostered)', '#/team', 'amber'],
      [P().incidents.flatMap(i => i.actions.filter(a => !a.done)).length, 'open WHS corrective action(s)', '#/whs', 'amber'],
    ];
    return `<div class="card"><h3>People and safety <small><a href="#/team">Team</a></small></h3><ul class="list">${items.map(([n, t, h, c]) => `<li><a href="${h}">${esc(t)}</a>${kit.tag(String(n), n ? c : 'green')}</li>`).join('')}</ul></div>`;
  });
  kit.searchProviders.push(q => {
    if (!P()) return [];
    const s = String(q || '').toLowerCase(); if (!s) return [];
    return [
      ...P().staff.filter(p => `${p.name} ${p.role} ${p.email}`.toLowerCase().includes(s)).map(p => ({ type: 'Person', label: p.name, sub: p.role, href: `#/person/${p.id}` })),
      ...P().incidents.filter(i => `${i.id} ${i.description}`.toLowerCase().includes(s)).map(i => ({ type: 'WHS', label: `${i.id} · ${i.kind}`, sub: i.description.slice(0, 60), href: '#/whs' })),
    ];
  });
}

export default {
  id: 'people',
  nav: [
    { group: 'Run the business', items: [['dispatch', 'Dispatch board']] },
    { group: 'People & safety', items: [['team', 'Team'], ['orgchart', 'Org chart'], ['timesheets', 'Timesheets'], ['leave', 'Leave'], ['licences', 'Licences & tickets'], ['training', 'Training'], ['whs', 'WHS register'], ['permissions', 'Roles & permissions'], ['growthplan', 'Growth plan']], who: 'staff' },
  ],
  roleNav: { inspector: [['me', 'My time, leave & tickets'], ['whs', 'Report a hazard']] },
  access: { inspector: ['me', 'whs'] },
  seed,
  install,
};
