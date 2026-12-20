// People & operations module: team directory, onboarding, licences, timesheets -> Xero Payroll draft, leave,
// permissions matrix (custom roles), org chart, WHS register, training, dispatch board, pre-start SWMS/JHA and the growth plan.
// Owns kit.api.people. All sample data; nothing leaves the browser.
import { localDay } from '../data.js';

const NS = 'ppl';
const CASUAL_LOADING = 0.25;
// Effective-dated payroll rules (CMP-01). Pay runs look up the rate in force on the pay date, which in this
// sandbox is the pay period end (weekly, Monday to Sunday). The ATO applies the super guarantee rate in force
// on the day wages are paid; Inland Revenue applies the KiwiSaver rate in force on the pay day.
const DEFAULT_PAY_RULES = [
  { id: 'PRL-1', country: 'AU', kind: 'super', rate: 0.11, from: '2023-07-01', source: 'Superannuation Guarantee (Administration) Act 1992 s19' },
  { id: 'PRL-2', country: 'AU', kind: 'super', rate: 0.115, from: '2024-07-01', source: 'Superannuation Guarantee (Administration) Act 1992 s19' },
  { id: 'PRL-3', country: 'AU', kind: 'super', rate: 0.12, from: '2025-07-01', source: 'Superannuation Guarantee (Administration) Act 1992 s19 (final legislated step)' },
  { id: 'PRL-4', country: 'NZ', kind: 'kiwisaver', rate: 0.03, from: '2013-04-01', source: 'KiwiSaver Act 2006 s101D' },
  { id: 'PRL-5', country: 'NZ', kind: 'kiwisaver', rate: 0.035, from: '2026-04-01', source: 'KiwiSaver Act 2006 s101D as amended by Budget 2025' },
  { id: 'PRL-6', country: 'NZ', kind: 'kiwisaver', rate: 0.04, from: '2028-04-01', source: 'KiwiSaver Act 2006 s101D as amended by Budget 2025' },
];
const RULE_LABEL = { super: 'Superannuation guarantee (employer, % of ordinary time earnings)', kiwisaver: 'KiwiSaver compulsory employer contribution (% of gross pay)' };
const pct = r => `${Math.round(r * 1000) / 10}%`;
// Scheduling (SCH-08): working window, job duration and travel by region.
const DAY_START = 7 * 60, DAY_END = 17 * 60;
const HOURS_PER_BAY = 0.1, MIN_JOB_HOURS = 2;
const DEFAULT_HOURS = { inspection: 3, repair: 4, install: 8 };
const NEAR = { 'ACT|NSW': 180, 'Auckland|Waikato': 90, 'Canterbury|Otago': 270, 'Auckland|Northland': 120, 'Bay of Plenty|Waikato': 90 };
const NZ_PLACES = [[/christchurch|hornby|canterbury/i, 'Canterbury'], [/hamilton|te rapa|waikato/i, 'Waikato'], [/auckland/i, 'Auckland'], [/wellington/i, 'Wellington'], [/dunedin|otago|queenstown/i, 'Otago'], [/tauranga|bay of plenty/i, 'Bay of Plenty'], [/whang/i, 'Northland']];
// WHS notifiable incidents (CMP-03): one regulator per state / territory, WorkSafe for New Zealand.
const REGULATORS = {
  NSW: { name: 'SafeWork NSW', phone: '13 10 50', law: 'Work Health and Safety Act 2011 (NSW) ss 35–39' },
  QLD: { name: 'WorkSafe QLD (Workplace Health and Safety Queensland)', phone: '1300 362 128', law: 'Work Health and Safety Act 2011 (Qld) ss 35–39' },
  VIC: { name: 'WorkSafe Victoria', phone: '13 23 60', law: 'Occupational Health and Safety Act 2004 (Vic) ss 37–39' },
  SA: { name: 'SafeWork SA', phone: '1800 777 209', law: 'Work Health and Safety Act 2012 (SA) ss 35–39' },
  WA: { name: 'WorkSafe WA', phone: '1300 307 877', law: 'Work Health and Safety Act 2020 (WA) ss 35–39' },
  ACT: { name: 'WorkSafe ACT', phone: '(02) 6207 3000', law: 'Work Health and Safety Act 2011 (ACT) ss 35–39' },
  TAS: { name: 'WorkSafe Tasmania', phone: '1300 366 322', law: 'Work Health and Safety Act 2012 (Tas) ss 35–39' },
  NT: { name: 'NT WorkSafe', phone: '1800 019 115', law: 'Work Health and Safety (National Uniform Legislation) Act 2011 (NT) ss 35–39' },
  NZ: { name: 'WorkSafe New Zealand', phone: '0800 030 040', law: 'Health and Safety at Work Act 2015 ss 23–25 and 55–57' },
};
const OUTCOMES = [['none', 'Nobody hurt'], ['firstaid', 'Minor injury: first aid only (small cut, bruise, splinter)'], ['medical', 'Saw a GP or clinic, not admitted to hospital'], ['serious', 'Serious injury or illness (pick the type below)'], ['death', 'Someone died']];
const SERIOUS = [['', '— not a serious injury —'], ['admission', 'Admitted to hospital as an in-patient for immediate treatment'], ['amputation', 'Amputation of any part of the body'], ['head', 'Serious head injury'], ['eye', 'Serious eye injury'], ['burn', 'Serious burn'], ['degloving', 'Skin separated from tissue (degloving or scalping)'], ['spinal', 'Spinal injury'], ['bodily', 'Loss of a bodily function'], ['laceration', 'Serious lacerations'], ['substance', 'Medical treatment within 48 hours of exposure to a substance']];
const DANGEROUS = [['', '— none of these —'], ['racking', 'Collapse or partial collapse of racking or another structure'], ['implement', 'Uncontrolled implement: a beam, pallet, load or tool fell or was released from a height'], ['plant', 'Collapse, overturning or failure of registered plant (e.g. boom-type EWP, crane)'], ['fire', 'Uncontrolled fire, explosion or implosion'], ['spill', 'Uncontrolled escape, spill or leak of a substance, gas or steam (e.g. ammonia in a cold store)'], ['electric', 'Electric shock']];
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

// Vans (DS-04 / DS-06): the fleet each field crew drives. crew[0] is the crew lead. Sample regos.
const VANS = [
  { id: 'VAN-01', name: 'Van 01', model: 'Ford Transit', rego: 'RVN-101 (NSW)', base: 'Sydney NSW', crew: ['P-01'] },
  { id: 'VAN-02', name: 'Van 02', model: 'Toyota HiAce', rego: 'RVN-102 (NSW)', base: 'Sydney NSW', crew: ['P-03', 'P-06'] },
  { id: 'VAN-03', name: 'Van 03', model: 'Mercedes Sprinter', rego: 'RVN-103 (QLD)', base: 'Brisbane QLD', crew: ['P-05'] },
  { id: 'VAN-04', name: 'Van 04', model: 'Ford Transit', rego: 'RVN104 (NZ)', base: 'Christchurch', crew: ['P-04'] },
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
const roundUpHalf = n => Math.ceil(n * 2 - 1e-9) / 2;
// SCH-08: how long a job takes on site. Inspection: 0.1 h a bay (minimum 2 h). Repair: 1.5 h a repair line + 1 h setup.
function jobHours(j) {
  if (!j) return DEFAULT_HOURS.inspection;
  if (j.type === 'repair') { const lines = (j.lines || []).filter(l => !/labour|isolation|disposal|travel/i.test(l.text)); return Math.max(MIN_JOB_HOURS, roundUpHalf(lines.length * 1.5 + 1)); }
  if (j.type === 'install') return DEFAULT_HOURS.install;
  return Math.max(MIN_JOB_HOURS, roundUpHalf(kit.S.assets.filter(a => a.siteId === j.siteId).length * HOURS_PER_BAY));
}
function hoursWhy(j) {
  if (j.type === 'repair') return `${(j.lines || []).filter(l => !/labour|isolation|disposal|travel/i.test(l.text)).length} repair line(s) × 1.5 h + 1 h setup`;
  const bays = kit.S.assets.filter(a => a.siteId === j.siteId).length;
  return `${bays} bays × ${HOURS_PER_BAY} h a bay${bays * HOURS_PER_BAY < MIN_JOB_HOURS ? `, minimum ${MIN_JOB_HOURS} h` : ''}`;
}
const estHours = j => Number(j?.booking?.hours) || jobHours(j);
// A site too big for one day is visited over several: kit.visits lists every day; here day 1 also gets estimated hours.
const VISIT_MAX = 10, VISIT_SPLIT = 8;
const totalHours = j => Number(j?.booking?.totalHours) || estHours(j);
const visits = j => kit.visits(j).map((v, i) => i ? v : { ...v, hours: estHours(j) });
const visitOn = (j, date) => visits(j).find(v => v.date === date);
const lastVisit = j => visits(j).at(-1)?.date;
const leaveClashes = l => kit.S.jobs.filter(j => j.stage === 'booked' && jobStaffId(j) === l.staffId && visits(j).some(v => v.date >= l.from && v.date <= l.to));
const daysText = j => visits(j).length > 1 ? `${visits(j).length} days on site: ${visits(j).map(v => `${kit.fmtDate(v.date)} ${v.start} (${v.hours} h)`).join(', ')}` : '';
const toMin = t => { const [h, m] = String(t || '').split(':').map(Number); return h * 60 + (m || 0); };
const toTime = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const fmtMins = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
function regionOf(text) {
  const t = String(text || '');
  const au = t.match(/\b(NSW|VIC|QLD|SA|WA|ACT|TAS|NT)\b/);
  if (au) return au[1];
  for (const [re, r] of NZ_PLACES) if (re.test(t)) return r;
  if (/sydney/i.test(t)) return 'NSW'; if (/melbourne/i.test(t)) return 'VIC'; if (/brisbane/i.test(t)) return 'QLD'; if (/perth/i.test(t)) return 'WA'; if (/adelaide/i.test(t)) return 'SA';
  return null;
}
const AU_REGIONS = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'ACT', 'TAS', 'NT'];
const countryOfRegion = r => r == null ? null : AU_REGIONS.includes(r) ? 'AU' : 'NZ';
const siteRegion = s => s ? (s.region && (AU_REGIONS.includes(s.region) || s.country === 'NZ') ? s.region : regionOf(s.address)) : null;
const baseRegion = p => regionOf(p?.base) || (p?.country === 'NZ' ? 'Canterbury' : 'NSW');
// Travel time between two regions, one way, in minutes. Same region is a metro drive.
function travelMins(a, b) {
  if (a == null || b == null) return 0;
  if (a === b) return 45;
  const k = [a, b].sort().join('|');
  if (NEAR[k]) return NEAR[k];
  if (countryOfRegion(a) !== countryOfRegion(b)) return 480; // trans-Tasman flight
  return 240; // interstate / inter-island flight with airport time
}
const travelHow = m => m >= 480 ? 'trans-Tasman flight' : m >= 240 ? 'flight, including airport time' : m > 45 ? 'regional drive' : 'metro drive';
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
// ---------- payroll rules (effective-dated) ----------
function payRules() { const p = P(); if (!p) return DEFAULT_PAY_RULES; if (!Array.isArray(p.payRules)) p.payRules = DEFAULT_PAY_RULES.map(r => ({ ...r })); return p.payRules; }
// Each rule runs from its own start date to the day before the next rule of the same country and kind starts.
function rulesFor(country) {
  const kind = country === 'NZ' ? 'kiwisaver' : 'super';
  const list = payRules().filter(r => r.country === country && r.kind === kind).sort((a, b) => a.from.localeCompare(b.from));
  return list.map((r, i) => ({ ...r, to: list[i + 1] ? kit.addDays(list[i + 1].from, -1) : null }));
}
function rateOn(country, date) {
  const list = rulesFor(country);
  const r = [...list].reverse().find(x => x.from <= date);
  return r || list[0];
}
function rates(p, date = kit.today()) {
  const base = p.payCents;
  if (p.country === 'NZ') { const ks = rateOn('NZ', date).rate; const cost = Math.round(base * (1 + ks + 0.01 + 0.08)); return { base, cost, note: `base + ${pct(ks)} KiwiSaver + ~1% ACC levy + 8% holiday pay accrual` }; }
  const sg = rateOn('AU', date).rate;
  if (p.type === 'Casual') { const pay = Math.round(base * (1 + CASUAL_LOADING)); return { base: pay, cost: Math.round(pay * (1 + sg + 0.035)), note: `base + 25% casual loading, then ${pct(sg)} super + ~3.5% workers comp` }; }
  return { base, cost: Math.round(base * (1 + sg + 0.035 + 0.08)), note: `base + ${pct(sg)} super + ~3.5% workers comp + ~8% leave accrual` };
}
// Weekly pay periods, Monday to Sunday, paid on the Sunday.
function periodEnd(date) { const w = dow(date); return w === 0 ? date : kit.addDays(date, 7 - w); }

// ---------- the contract: kit.api.people ----------
function staffList() {
  return (P()?.staff || []).map(p => ({ id: p.id, name: p.name, label: p.label, role: p.role, type: p.type, skills: [...p.skills], licences: p.licences.map(l => ({ kind: l.kind, expires: l.expires })), managerId: p.managerId || null, status: p.status, country: p.country }));
}
function onLeave(staffId, date) { return (P()?.leave || []).find(l => l.staffId === staffId && l.status === 'approved' && l.from <= date && l.to >= date); }
// Day-level blocks: not started, weekend, public holiday, approved leave.
function dayBlock(p, date) {
  if (p.status === 'inactive') return `${p.name} no longer works here.`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return 'Pick a valid date.';
  if (p.start && date < p.start) return `${p.name} does not start until ${kit.fmtDate(p.start)}.`;
  if (p.leaving && date > p.leaving) return `${p.name}'s employment ends on ${kit.fmtDate(p.leaving)}.`;
  if (dow(date) === 0 || dow(date) === 6) return `${kit.fmtDate(date)} is a weekend.`;
  if (holiday(date, p.country)) return `${kit.fmtDate(date)} is a public holiday (${holiday(date, p.country)}) for ${p.name}.`;
  const lv = onLeave(p.id, date);
  if (lv) return `${p.name} is on approved ${lv.kind.toLowerCase()} from ${kit.fmtDate(lv.from)} to ${kit.fmtDate(lv.to)}.`;
  return '';
}
// Everything that holds a person's time on a day: booked jobs, online bookings (growth) and Outlook busy time.
function commitments(staffId, date, exceptJobId) {
  const out = [];
  for (const j of kit.S.jobs) {
    const vis = j.id === exceptJobId || jobStaffId(j) !== staffId ? null : visitOn(j, date);
    if (!vis) continue;
    const from = toMin(vis.start);
    out.push({ from, to: from + Math.round(vis.hours * 60), region: siteRegion(kit.site(j.siteId)), label: `${j.id} at ${kit.site(j.siteId)?.name || 'site'}`, ref: j.id });
  }
  for (const b of kit.S.growth?.bookings || []) if (b.staffId === staffId && b.date === date && ['provisional', 'confirmed'].includes(b.status) && !b.jobId) out.push({ from: toMin(b.start), to: b.end ? toMin(b.end) : toMin(b.start) + 120, region: regionOf(kit.lead(b.leadId)?.location), label: `online booking ${b.id}`, ref: b.id });
  for (const b of kit.S.growth?.busy || []) if (b.staffId === staffId && b.date === date) out.push({ from: toMin(b.start), to: toMin(b.end), region: null, label: 'Outlook busy time', ref: b.id });
  return out.sort((a, b) => a.from - b.from);
}
// Can this person be on this site from start for this many hours, leaving room to travel between jobs?
function fitWindow(p, date, startMin, hours, region, exceptJobId) {
  const end = startMin + Math.round(hours * 60);
  const day = kit.fmtDate(date);
  if (startMin < DAY_START) return { ok: false, why: `${toTime(startMin)} is before the 07:00 start of the working day.` };
  if (end > DAY_END) return { ok: false, why: `${hours} h on site from ${toTime(startMin)} finishes at ${toTime(end)}, after the 17:00 finish. Start by ${toTime(Math.max(DAY_START, DAY_END - Math.round(hours * 60)))} or split it over two days.` };
  for (const c of commitments(p.id, date, exceptJobId)) {
    if (startMin < c.to && c.from < end) return { ok: false, clash: c, why: `${p.name} is already booked ${toTime(c.from)}–${toTime(c.to)} on ${day} (${c.label}). This job needs ${toTime(startMin)}–${toTime(end)}, which overlaps.` };
    const tr = c.region == null ? 0 : travelMins(c.region, region);
    if (end <= c.from && end + tr > c.from) return { ok: false, clash: c, why: `${p.name} needs ${fmtMins(tr)} to travel to ${c.label} (${toTime(c.from)}, ${travelHow(tr)}). Finish here by ${toTime(c.from - tr)}: start by ${toTime(c.from - tr - Math.round(hours * 60))} or pick another day.` };
    if (startMin >= c.to && c.to + tr > startMin) return { ok: false, clash: c, why: `${p.name} finishes ${c.label} at ${toTime(c.to)} and needs ${fmtMins(tr)} to travel here (${travelHow(tr)}). Earliest start is ${toTime(c.to + tr)}.` };
  }
  return { ok: true, why: '', end };
}
// Where the person comes from and how long it takes: the previous job that day, or their base.
function travelPlan(p, date, startMin, region, exceptJobId) {
  const before = commitments(p.id, date, exceptJobId).filter(c => c.to <= startMin && c.region != null).pop();
  if (before) { const m = travelMins(before.region, region); return { mins: m, from: before.label, how: travelHow(m), leave: toTime(before.to) }; }
  const m = travelMins(baseRegion(p), region);
  return { mins: m, from: `${p.base} base`, how: travelHow(m), leave: toTime(startMin - m) };
}
// kit.api.people.isAvailable(staffId, date[, { start, hours, siteId, exceptJobId }])
// Without a time: is the person working that day with at least an hour free? With a time: does this exact booking fit?
function isAvailable(staffId, date, opts) {
  const o = typeof opts === 'string' ? { exceptJobId: opts } : (opts || {});
  const p = person(staffId);
  if (!p) return { ok: false, why: 'Unknown team member.' };
  const blocked = dayBlock(p, date);
  if (blocked) return { ok: false, why: blocked };
  const region = o.siteId ? siteRegion(kit.site(o.siteId)) : baseRegion(p);
  if (o.start) {
    if (!/^\d{2}:\d{2}$/.test(o.start)) return { ok: false, why: 'Enter a start time like 08:00.' };
    return fitWindow(p, date, toMin(o.start), Number(o.hours) || DEFAULT_HOURS.inspection, region, o.exceptJobId);
  }
  const hours = Number(o.hours) || 1;
  for (let m = DAY_START; m + hours * 60 <= DAY_END; m += 15) if (fitWindow(p, date, m, hours, region, o.exceptJobId).ok) return { ok: true, why: '' };
  const cs = commitments(p.id, date, o.exceptJobId);
  return { ok: false, why: `${p.name} is already booked on ${kit.fmtDate(date)} (${cs.map(c => `${toTime(c.from)}–${toTime(c.to)} ${c.label}`).join('; ')}) with no ${hours} h gap left between 07:00 and 17:00.` };
}
function freeHours(p, date) {
  const cs = commitments(p.id, date); let t = DAY_START, free = 0;
  for (const c of cs) { free += Math.max(0, c.from - t); t = Math.max(t, c.to); }
  return (free + Math.max(0, DAY_END - t)) / 60;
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
// kit.api.people.freeSlots(fromDate, days, jobType[, hours | { hours, siteId, staffId }])
// Hourly start times (07:00 to 17:00 less the job length) where the whole job, plus travel either side, fits.
function freeSlots(fromDate = kit.today(), days = 10, jobType = 'inspection', opts) {
  const o = typeof opts === 'number' ? { hours: opts } : (opts || {});
  const hours = Number(o.hours) || DEFAULT_HOURS[jobType] || DEFAULT_HOURS.inspection;
  const out = [];
  for (const d of workDays(fromDate, days)) for (const p of P()?.staff || []) {
    if (o.staffId && p.id !== o.staffId) continue;
    if (!qualified(p.id, jobType).ok || dayBlock(p, d)) continue;
    const region = o.siteId ? siteRegion(kit.site(o.siteId)) : baseRegion(p);
    for (let m = DAY_START; m + hours * 60 <= DAY_END; m += 60) if (fitWindow(p, d, m, hours, region, o.exceptJobId).ok) out.push({ date: d, start: toTime(m), end: toTime(m + Math.round(hours * 60)), hours, staffId: p.id, name: p.name });
  }
  return out;
}
function labourCents(jobId) { return kit.sum((P()?.timesheets || []).filter(t => t.jobId === jobId && ['approved', 'exported'].includes(t.status)), t => tsCost(t)); }
// Job labour cost: award-covered staff are costed on what they are actually paid for the hours (PAY-06: overtime,
// weekend and public holiday rates, casual minimum engagement), times the same on-cost factor; others as before.
function tsCost(t) { const p = person(t.staffId); if (!p) return 0; if (awardCovered(p)) { const r = rates(p, t.date); return Math.round(tsPay(t) * r.cost / r.base); } return Math.round(t.hours * rates(p, t.date).cost * (t.kind === 'Overtime' ? 1.5 : 1)); }

// ---------- booking and rescheduling (dispatch board, job page, Today view) ----------
const liveEvent = (o, jobId) => o.ref === jobId && o.channel === 'Outlook' && o.kind === 'Calendar event' && !/^CANCELLED/.test(o.subject || '');
const reminderSms = (o, jobId) => o.ref === jobId && o.channel === 'SMS' && /reminder/i.test(o.kind || '');
const customerNotice = (o, jobId) => o.ref === jobId && o.status === 'Draft (not sent)' && (['Booking confirmation draft', 'Reschedule notice draft'].includes(o.kind) || (o.kind === 'Email draft' && /^Inspection booked/.test(o.subject || '')));
function eventText(j, p, date, start, hours, trip) {
  const s = kit.site(j.siteId);
  return `${kit.fmtDate(date)} ${start}–${toTime(toMin(start) + Math.round(hours * 60))} (${hours} h on site: ${hoursWhy(j)})\nTravel: ${fmtMins(trip.mins)} from ${trip.from} (${trip.how}); ${trip.mins >= 240 && / base$/.test(trip.from) ? 'overnight travel: fly in the day before and book accommodation' : `leave by ${trip.leave}`}\nInspector: ${p.name}\n${s.address}\nPre-start SWMS/JHA must be signed on the job before findings.`;
}
function assign(jobId, staffId, date, start = '08:00', hours, opts = {}) {
  const j = kit.job(jobId);
  kit.rule(j && j.type === 'inspection', 'Pick an inspection job.');
  kit.rule(['quoted', 'booked'].includes(j.stage), j.stage === 'enquiry' ? `${j.id} needs a quote before it can be booked. Draft the quote on the job first.` : `${j.id} is already ${j.stage}; it cannot be rebooked.`);
  kit.rule(j.stage !== 'quoted' || j.quote?.state !== 'DECLINED', `The customer declined the quote for ${j.id}. They need to accept it before it can be booked.`);
  const p = person(staffId); kit.rule(p, 'Pick a team member.');
  const q = qualified(staffId, 'inspection'); kit.rule(q.ok, q.why);
  kit.rule(/^\d{2}:\d{2}$/.test(start || ''), 'Enter a start time like 08:00.');
  kit.rule(/^\d{4}-\d{2}-\d{2}$/.test(date || '') && date >= kit.today(), 'That day has passed. Pick today or a later date.');
  const total = Number(hours) > 0 ? Math.round(Number(hours) * 4) / 4 : totalHours(j);
  kit.rule(total >= 0.5 && total <= 80, 'A booking is between half an hour and 80 hours on site.');
  const h = total > VISIT_MAX ? VISIT_SPLIT : total; // day 1; the rest follows on this person's next free days
  const prev = j.stage === 'booked' && j.booking?.at ? { at: j.booking.at, staffId: jobStaffId(j), hours: totalHours(j), name: person(jobStaffId(j))?.name || j.inspector } : null;
  if (prev) kit.rule(!(prev.at === `${date}T${start}` && prev.staffId === staffId && prev.hours === total), 'That is the booking it already has. Pick a new time or person.');
  const a = isAvailable(staffId, date, { start, hours: h, siteId: j.siteId, exceptJobId: j.id }); kit.rule(a.ok, a.why);
  const moreDays = [];
  for (let left = total - h, d = date, i = 0; left > 0; i++) {
    kit.rule(i < 60, `${p.name} does not have enough free days in the next 60 to finish this ${total} h site. Pick another start or person.`);
    d = kit.addDays(d, 1); const dayHours = Math.min(VISIT_SPLIT, left);
    if (isAvailable(staffId, d, { start, hours: dayHours, siteId: j.siteId, exceptJobId: j.id }).ok) { moreDays.push({ date: d, start, hours: dayHours }); left -= dayHours; }
  }
  const s = kit.site(j.siteId), c = kit.customer(j.customerId);
  const trip = travelPlan(p, date, toMin(start), siteRegion(s), j.id);
  const old = j.booking || {};
  j.booking = { ...old, at: `${date}T${start}`, end: toTime(toMin(start) + Math.round(h * 60)), calendarId: old.calendarId || `OUT-CAL-${kit.next('cal', '')}`, hours: h, staffId, travelMins: trip.mins, travelFrom: trip.from, totalHours: moreDays.length ? total : undefined, moreDays: moreDays.length ? moreDays : undefined };
  const span = daysText(j);
  j.inspector = p.label; j.inspectorId = p.id;
  if (j.stage === 'quoted') { j.stage = 'booked'; if (j.quote) j.quote.state = 'ACCEPTED'; }
  const when = kit.fmtDateTime(j.booking.at);
  const evTo = `${p.email}; Shared inspections calendar`, evSubject = `Inspection: ${s.name} (${j.id})`, evBody = eventText(j, p, date, start, h, trip) + (span ? `\n${span}` : '');
  // One day-before reminder for every day on site. Returns the first.
  const remind = () => visits(j).map(v => kit.send('SMS', 'Day-before reminder (scheduled)', c.contacts[0]?.phone || 'site contact', `Reminder for ${kit.fmtDate(v.date)}`, `RACKVANT: reminder, ${firstName(p)} arrives ${kit.fmtDate(v.date)} at ${v.start} for your racking inspection at ${s.name}. Reply STOP to opt out.\n(Queued to send ${kit.fmtDate(prevWorkDay(v.date))} 9:00 am)`, j.id, `Scheduled for ${prevWorkDay(v.date)} 09:00 (simulated)`))[0];
  if (!prev) {
    j.booking.eventOb = kit.send('Outlook', 'Calendar event', evTo, evSubject, evBody, j.id).id;
    j.booking.noticeOb = kit.send('Outlook', 'Booking confirmation draft', c.contacts[0]?.email || c.name, `Racking inspection confirmed: ${kit.fmtDate(date)}`, `Hi ${c.contacts[0]?.name || ''},\n\nYour racking inspection at ${s.name} is booked for ${when}. ${firstName(p)} from RACKVANT will arrive at ${start} and needs about ${total} hours on site${span ? ` over ${moreDays.length + 1} days.\n${span}` : ''}.\n\nPlease reply in writing to confirm aisles will be clear and forklift traffic paused in the runs being inspected.\n\nKind regards,\nRACKVANT`, j.id, 'Draft (not sent)').id;
    j.booking.smsOb = remind().id;
    kit.jobAct(j, `Booked for ${when} to ${j.booking.end} (${h} h) with ${p.name}${span ? `; ${span}` : ''}; travel ${fmtMins(trip.mins)} from ${trip.from}`);
    kit.emit('people:assigned', { job: j, staffId, date });
    return j;
  }
  // SCH-07 reschedule cascade: one Outlook event updated in place, old reminder cancelled, one new reminder, one live customer notice.
  const moved = prev.at.slice(0, 10) !== date;
  const stamp = new Date().toISOString();
  const was = `${kit.fmtDateTime(prev.at)} with ${prev.name}`;
  let ev = kit.S.outbox.find(o => o.id === old.eventOb && liveEvent(o, j.id)) || kit.S.outbox.find(o => liveEvent(o, j.id));
  if (ev) Object.assign(ev, { to: evTo, subject: evSubject, body: `${evBody}\n\nUpdated ${kit.fmtDateTime(stamp)}: moved from ${was}.`, status: 'Updated', updatedAt: stamp, updates: (ev.updates || 0) + 1 });
  else ev = Object.assign(kit.send('Outlook', 'Calendar event', evTo, evSubject, `${evBody}\n\nUpdated: moved from ${was}.`, j.id, 'Updated'), { updates: 1 });
  for (const o of kit.S.outbox.filter(x => liveEvent(x, j.id) && x !== ev)) { o.status = 'Cancelled'; o.subject = `CANCELLED: ${o.subject}`; o.cancelledAt = stamp; } // tidy any stray duplicate events
  const cancelled = [];
  for (const o of kit.S.outbox.filter(x => reminderSms(x, j.id) && x.status !== 'Cancelled')) { o.status = 'Cancelled'; o.cancelledAt = stamp; o.body = `${o.body}\n(Cancelled ${kit.fmtDateTime(stamp)}: booking moved to ${when})`; cancelled.push(o.id); }
  const sms = remind();
  for (const o of kit.S.outbox.filter(x => customerNotice(x, j.id))) { o.status = 'Superseded (not sent)'; o.supersededAt = stamp; }
  const reason = String(opts.reason || '').trim();
  const notice = kit.send('Outlook', 'Reschedule notice draft', c.contacts[0]?.email || c.name, `Racking inspection moved to ${kit.fmtDate(date)} ${start}`, `Hi ${c.contacts[0]?.name?.split(' ')[0] || ''},\n\nWe need to move your racking inspection at ${s.name}.\n\nWas: ${kit.fmtDateTime(prev.at)}\nNow: ${when} to ${j.booking.end} with ${p.name}${span ? `\n${span}` : ''}${reason ? `\nWhy: ${reason}` : ''}\n\n${moved ? 'Because the day has changed, please reply in writing again to confirm aisles will be clear and forklift traffic paused in the runs being inspected on the new day.' : 'Everything else stays the same.'}\n\nSorry for the change, and thanks for your patience.\nRACKVANT`, j.id, 'Draft (not sent)');
  Object.assign(j.booking, { eventOb: ev.id, smsOb: sms.id, noticeOb: notice.id, reschedules: (old.reschedules || 0) + 1, previous: [...(old.previous || []), { at: prev.at, staffId: prev.staffId, hours: prev.hours, movedAt: stamp, reason }] });
  const cleared = [];
  if (moved && j.acknowledgement) { (j.ackHistory ||= []).push({ ...j.acknowledgement, forDate: prev.at.slice(0, 10) }); j.acknowledgement = null; cleared.push('site reply (ask the site to confirm the new day)'); }
  if (moved && j.prestart) { (j.prestartHistory ||= []).push(j.prestart); delete j.prestart; cleared.push('pre-start (sign again on the day)'); }
  kit.jobAct(j, `Rescheduled from ${was} to ${when}–${j.booking.end} with ${p.name}${reason ? ` (${reason})` : ''}. Outlook event ${j.booking.calendarId} updated, ${cancelled.length} reminder(s) cancelled, new reminder queued, customer notice drafted${cleared.length ? `; cleared ${cleared.join(' and ')}` : ''}`);
  if (prev.staffId !== staffId) kit.api.notify?.('inspector', `${j.id} moved: ${prev.name} → ${p.name}, ${when}`, j.id);
  kit.api.audit?.({ what: `Booking ${j.id} rescheduled from ${prev.at} to ${j.booking.at}`, ref: j.id, kind: 'scheduling', before: prev.at, after: j.booking.at });
  kit.emit('job:rescheduled', { job: j, from: prev, to: { ...j.booking } });
  kit.emit('people:assigned', { job: j, staffId, date });
  return j;
}
function prevWorkDay(d) { let x = kit.addDays(d, -1); for (let i = 0; i < 7 && dow(x) % 6 === 0; i++) x = kit.addDays(x, -1); return x; }

// ---------- seed ----------
function seed(S, now) {
  const d = n => localDay(now + n * 86400000);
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
  // PAY-01..07 seed: award coverage, STP settings, leave loading, allowances and opening leave balances (hours).
  const payset = { 'P-01': { award: 'none', leaveLoading: 0, openA: 190, openP: 60 }, 'P-02': { award: 'none', leaveLoading: 0.175, openA: 120, openP: 52 }, 'P-03': { award: 'annualised', leaveLoading: 0.175, openA: 96, openP: 45 }, 'P-04': { award: 'none', leaveLoading: 0, studentLoan: true, earningsBeforeCents: Math.round(4200 * 40 * 250 / 7) }, 'P-05': { award: 'MA000010', leaveLoading: 0.175, allowances: { firstAid: true, tools: false } }, 'P-06': { award: 'MA000010', leaveLoading: 0.175, allowances: { firstAid: false, tools: true } }, 'P-07': { award: 'MA000010', leaveLoading: 0 } };
  const leaveLedger = [];
  for (const p of staff) {
    const c = payset[p.id] || {};
    Object.assign(p, { award: c.award || 'none', incomeType: 'SAW', taxTreatment: 'RTXXXX', leaveLoading: c.leaveLoading || 0, allowances: c.allowances || { firstAid: false, tools: false }, studentLoan: !!c.studentLoan, earningsBeforeCents: c.earningsBeforeCents || 0 });
    if (p.country !== 'AU' || p.type === 'Casual') continue;
    const days = Math.max(0, (now - new Date(p.start + 'T12:00').getTime()) / 86400000), accr = days / 7 * p.hoursPerWeek;
    const a = c.openA ?? Math.round(accr * ANNUAL_PER_HOUR * 100) / 100, pp = c.openP ?? Math.round(accr * PERSONAL_PER_HOUR * 100) / 100;
    leaveLedger.push({ id: `LL-${leaveLedger.length + 1}`, staffId: p.id, type: 'annual', hours: a, why: 'Opening balance (sample)', ref: null, date: p.start }, { id: `LL-${leaveLedger.length + 2}`, staffId: p.id, type: 'personal', hours: pp, why: 'Opening balance (sample)', ref: null, date: p.start });
  }
  S[NS] = { staff, leave, timesheets, training, incidents, roles: [], payruns: [], leaveLedger, leavePay: [], finalPays: [], classifications: [], stpFinal: {}, cashOuts: [], payConfig: { ...DEFAULT_PAYCFG }, award: { ...DEFAULT_AWARD }, payRules: DEFAULT_PAY_RULES.map(r => ({ ...r })), extraDemand: 0, hireTriggered: null, vans: VANS.map(v => ({ ...v, crew: [...v.crew] })) };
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
  `<div class="grid g4" style="margin-bottom:16px"><div class="card kpi"><span>Waiting for approval</span><b>${all.filter(t => t.status === 'submitted').length}</b></div><div class="card kpi"><span>Approved, not yet in payroll</span><b>${hrs(kit.sum(ready, t => t.hours))}</b></div><div class="card kpi"><span>Exported to Xero Payroll</span><b>${P().payruns.length}</b><small>draft pay runs</small></div><div class="card kpi"><span>Super guarantee today</span><b>${pct(rateOn('AU', kit.today()).rate)}</b><small>of ordinary time earnings. NZ KiwiSaver employer ${pct(rateOn('NZ', kit.today()).rate)}. <a href="#/payrules">Payroll rules by date</a></small></div></div>` + tsTable(list) +
  (P().payruns.length ? `<div class="card mt"><h3>Pay run drafts</h3><ul class="list">${P().payruns.map(r => `<li data-payrun="${esc(r.id)}"><span><b>${esc(r.id)}</b> · ${esc(r.country)} · ${r.periodEnd ? `week ending ${kit.fmtDate(r.periodEnd)} · ` : ''}${r.lines.length} employee(s)<br><span class="small muted">${r.rate != null ? `${r.country === 'NZ' ? 'KiwiSaver' : 'super'} rate ${pct(r.rate)} · ` : ''}drafted ${kit.fmtDateTime(r.at)} · gross ${money(r.gross)} · ${r.country === 'NZ' ? 'KiwiSaver employer' : 'super'} ${money(r.super)}</span></span>${pill('Draft in Xero Payroll (simulated)', 'blue')}</li>`).join('')}</ul></div>` : '');
}

function vLeave() {
  const mgr = isManager();
  const mine = me();
  const list = [...P().leave].filter(l => mgr || l.staffId === mine?.id).sort((a, b) => b.from.localeCompare(a.from));
  return kit.head('Leave', 'Request leave here. Once a manager approves it, the dispatch board will not let anyone book that person on those days.', kit.btn('leave-new', '+ Leave request', 'primary')) +
  `<div class="table-wrap"><table><thead><tr><th>Person</th><th>Type</th><th>From</th><th>To</th><th>Working days</th><th>Note</th><th>Status</th><th></th></tr></thead><tbody>${list.map(l => { const p = person(l.staffId); const n = workDaysBetween(l.from, l.to, p?.country).length; const clash = leaveClashes(l); return `<tr><td>${personLink(p)}</td><td>${esc(l.kind)}</td><td>${kit.fmtDate(l.from)}</td><td>${kit.fmtDate(l.to)}</td><td>${n}</td><td class="small">${esc(l.note || '')}${clash.length ? `<br><span class="tag red">clashes with ${clash.map(j => j.id).join(', ')}</span>` : ''}</td><td>${pill(l.status, l.status === 'approved' ? 'green' : l.status === 'pending' ? 'amber' : 'grey')}${l.decidedBy ? `<br><span class="small muted">${esc(l.decidedBy)}</span>` : ''}</td><td class="actions">${l.status === 'pending' && mgr ? kit.btn('leave-approve', 'Approve', 'small primary', `data-id="${l.id}"`) + kit.btn('leave-decline', 'Decline', 'small', `data-id="${l.id}"`) : ''}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No leave requests.</td></tr>'}</tbody></table></div>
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
  `<div class="grid g4" style="margin-bottom:16px"><div class="card kpi"><span>Open entries</span><b>${list.filter(i => i.status === 'open').length}</b></div><div class="card kpi"><span>Open corrective actions</span><b>${openActs.length}</b><small>${openActs.filter(a => kit.daysUntil(a.due) < 0).length} overdue</small></div><div class="card kpi"><span>Notifiable incidents</span><b>${list.filter(i => i.notifiable).length}</b><small>${list.filter(i => i.notifiable && !i.notified).length} not yet recorded as notified</small></div><div class="card kpi"><span>Days since last incident</span><b>${(() => { const l = list.filter(i => i.kind === 'Incident').map(i => i.date).sort().pop(); return l ? -kit.daysUntil(l) : '—'; })()}</b></div></div>` +
  list.map(i => `<div class="card" style="margin-bottom:12px" data-incident="${i.id}"><div class="between"><div><b>${esc(i.id)} · ${esc(i.kind)}</b> ${pill(i.severity, { Low: 'grey', Medium: 'amber', High: 'red' }[i.severity])} ${i.notifiable ? pill('notifiable', 'red') : ''} ${pill(i.status, i.status === 'open' ? 'amber' : 'green')}<div class="small muted">${kit.fmtDate(i.date)} · ${esc(kit.site(i.siteId)?.name || 'Office / travel')} · reported by ${esc(person(i.staffId)?.name || 'unknown')}${i.jobId ? ` · <a href="#/job/${i.jobId}">${esc(i.jobId)}</a>` : ''}</div></div><div class="actions">${i.status === 'open' && mgr ? kit.btn('whs-action', '+ Corrective action', 'small', `data-id="${i.id}"`) + kit.btn('whs-close', 'Close', 'small', `data-id="${i.id}"`) : ''}</div></div>
  <p>${esc(i.description)}</p>${i.notifiable ? `<div class="gate err" data-notifiable="${esc(i.id)}"><b>Notifiable incident: ${esc(i.decision?.regulator || (i.country === 'NZ' ? 'WorkSafe New Zealand' : 'state WHS regulator'))}${i.decision?.phone ? ` · ${esc(i.decision.phone)}` : ''}</b><p>${esc(i.decision?.why || 'Reported as notifiable.')} Notify immediately, preserve the incident site until an inspector releases it, and keep the notification record for at least 5 years.${i.notified ? `<br>✓ Regulator notified ${kit.fmtDateTime(i.notified.at)} by ${esc(i.notified.by)}${i.notified.ref ? ` (reference ${esc(i.notified.ref)})` : ''}.` : ` ${kit.btn('whs-notified', 'Record that we notified them', 'small danger', `data-id="${i.id}"`)}`}</p></div>` : i.decision ? `<p class="small muted" data-not-notifiable="${esc(i.id)}">Not notifiable: ${esc(i.decision.why)}</p>` : ''}
  <ul class="list">${i.actions.map(a => `<li><span>${a.done ? '✓' : '○'} ${esc(a.text)}<br><span class="small muted">${esc(a.control)} control · ${esc(person(a.ownerId)?.name || '')} · due ${kit.fmtDate(a.due)}</span></span>${a.done ? pill('done', 'green') : (mgr || a.ownerId === me()?.id ? kit.btn('whs-done', 'Mark done', 'small', `data-id="${i.id}" data-a="${a.id}"`) : pill(kit.daysUntil(a.due) < 0 ? 'overdue' : 'open', kit.daysUntil(a.due) < 0 ? 'red' : 'amber'))}</li>`).join('') || '<li class="muted">No corrective actions yet.</li>'}</ul></div>`).join('');
}

function vDispatch() {
  const days = workDays(V_dispatchStart(), 10);
  const st = P().staff.filter(p => p.status !== 'inactive' && p.skills.some(s => ['inspection', 'repair', 'install', 'install-assist'].includes(s)));
  const unbooked = kit.S.jobs.filter(j => j.type === 'inspection' && ['enquiry', 'quoted'].includes(j.stage));
  const mgr = isManager();
  const cell = (p, d) => {
    const jobs = kit.S.jobs.filter(j => visitOn(j, d) && jobStaffId(j) === p.id).sort((a, b) => visitOn(a, d).start.localeCompare(visitOn(b, d).start));
    const lv = onLeave(p.id, d);
    const hol = holiday(d, p.country);
    const bits = jobs.map(j => { const vis = visitOn(j, d), from = toMin(vis.start); return `<div class="evrow"><a class="ev ${j.type === 'repair' ? 'repair' : ''}" href="#/job/${j.id}" title="${esc(kit.site(j.siteId)?.name)} · ${vis.hours} h on site">${esc(toTime(from))}–${esc(toTime(from + Math.round(vis.hours * 60)))} ${esc(j.id)}<br>${esc(kit.site(j.siteId)?.name)}</a>${mgr && j.stage === 'booked' ? `<button class="btn small dmove" data-act="job-reschedule" data-id="${j.id}" title="Move ${esc(j.id)} to another time or person">Move</button>` : ''}</div>`; }).join('');
    const free = !lv && !hol ? freeHours(p, d) : 0;
    const mark = lv ? `<span class="tag grey">${esc(lv.kind.split(' ')[0])} leave</span>` : hol ? `<span class="tag grey">${esc(hol)}</span>` : jobs.length ? `<span class="small muted">${hrs(free)} free</span>` : '';
    return `<td class="dcell ${lv || hol ? 'off' : ''}" data-staff="${p.id}" data-date="${d}">${mark}${bits}${mgr ? `<button class="btn small dplus" data-act="dispatch-assign" data-staff="${p.id}" data-date="${d}" title="Book ${esc(p.name)} on ${kit.fmtDate(d)}">+</button>` : ''}</td>`;
  };
  const q = p => qualified(p.id, 'inspection');
  return U().pageHead('Dispatch & routes', 'Field staff by day for the next 10 working days, 07:00 to 17:00. Press + to book, Move to reschedule. Each job takes its on-site hours (0.1 h a bay, at least 2 h) plus travel between sites; the board refuses overlaps, too little travel time, leave, public holidays, unfinished onboarding and expired tickets.', '', kit.btn('dispatch-move', '‹ Week', '', 'data-d="-7"') + kit.btn('dispatch-move', 'Today', '', 'data-d="0"') + kit.btn('dispatch-move', 'Week ›', '', 'data-d="7"')) +
  `<div class="between" style="margin-bottom:12px">${U().tabs([{ key: 'day', label: 'Day' }, { key: 'week', label: 'Week' }], 'week', 'dispatch-view')}<span class="small muted">10 working days from ${esc(kit.fmtDate(days[0]))}</span></div><div class="table-wrap"><table class="dispatch"><thead><tr><th>Person</th>${days.map(d => `<th class="small">${new Date(d + 'T12:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}</th>`).join('')}</tr></thead><tbody>${st.map(p => `<tr><td><b>${personLink(p)}</b><br><span class="small muted">${esc(p.base)}</span><br>${q(p).ok ? pill('inspection', 'green') : `<span class="tag amber" title="${esc(q(p).why)}">${p.skills.includes('inspection') ? 'blocked' : 'not an inspector'}</span>`}</td>${days.map(d => cell(p, d)).join('')}</tr>`).join('')}</tbody></table></div>
  <div class="grid g2 mt"><div class="card"><h3>Waiting to be booked <small>inspection jobs</small></h3><ul class="list">${unbooked.map(j => `<li><span><a href="#/job/${j.id}">${esc(j.id)}</a> · ${esc(kit.site(j.siteId)?.name)}<br><span class="small muted">${esc(kit.customer(j.customerId)?.name)} · ${jobHours(j)} h on site (${esc(hoursWhy(j))})</span></span>${j.stage === 'quoted' ? pill('ready to book', 'blue') : pill('needs a quote first', 'grey')}</li>`).join('') || '<li class="muted">Every inspection job is booked.</li>'}</ul></div>
  <div class="card"><h3>Who cannot be booked right now</h3><ul class="list">${st.filter(p => p.skills.includes('inspection') && !q(p).ok).map(p => `<li><span>${personLink(p)}<br><span class="small muted">${esc(q(p).why)}</span></span></li>`).join('') || '<li class="muted">Everyone is clear.</li>'}</ul>
  <p class="small muted">Travel between sites: 45 min in the same metro region, 1.5 to 4.5 h for regional drives (e.g. Sydney to Canberra 3 h), 4 h interstate or between islands by air, 8 h trans-Tasman.</p></div></div>`;
}
let dispatchOffset = 0;
function V_dispatchStart() { return kit.addDays(kit.today(), dispatchOffset); }

// ---------- DS-04: Dispatch & routes day timeline (template 2) ----------
// One row per field person (with their van), hour axis 07:00-17:00, job blocks placed by the real booking start and
// on-site hours (jobHours), travel blocks from travelMins, a current-time line, crew status from the booking times
// against the clock, and a right-hand panel: a schematic route per region and the unassigned jobs to book.
const U = () => kit.ui;
const SPAN = DAY_END - DAY_START;
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const pctOf = m => Math.max(0, Math.min(100, ((m - DAY_START) / SPAN) * 100));
const ampm = m => { const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
const FIELD_SKILLS = ['inspection', 'repair', 'install', 'install-assist'];
const isFieldPerson = p => p.skills.some(s => FIELD_SKILLS.includes(s));
function vans() { const p = P(); if (!Array.isArray(p.vans)) p.vans = VANS.map(v => ({ ...v, crew: [...v.crew] })); return p.vans; }
const vanOf = id => vans().find(v => v.crew.includes(id));
const vanText = v => v ? `${v.name} · ${v.model} (${v.rego})` : '';
function defaultDay() { const t = kit.today(); return isWorkDay(t) ? t : workDays(t, 1)[0]; }
const DONE = ['review', 'approved', 'invoiced', 'paid', 'closed', 'completed'];
// Everything on one person's day, with minutes from midnight: job blocks, the travel before each, other busy time.
function dayPlan(p, date) {
  const jobs = kit.S.jobs.filter(j => visitOn(j, date) && jobStaffId(j) === p.id).sort((a, b) => visitOn(a, date).start.localeCompare(visitOn(b, date).start));
  const blocks = [];
  for (const j of jobs) {
    const vis = visitOn(j, date), from = toMin(vis.start), to = from + Math.round(vis.hours * 60);
    const region = siteRegion(kit.site(j.siteId));
    // the stored trip is day 1's
    const trip = date === bookingDate(j) && j.booking.travelMins != null && j.booking.travelFrom ? { mins: j.booking.travelMins, from: j.booking.travelFrom, how: travelHow(j.booking.travelMins) } : travelPlan(p, date, from, region, j.id);
    if (trip.mins) blocks.push({ kind: 'travel', from: from - trip.mins, to: from, mins: trip.mins, label: `Travel ${fmtMins(trip.mins)}`, why: `from ${trip.from} (${trip.how})`, job: j });
    blocks.push({ kind: 'job', from, to, job: j, region, early: trip.mins && from - trip.mins < DAY_START ? trip.mins : 0 });
  }
  for (const c of commitments(p.id, date)) if (!kit.job(c.ref)) blocks.push({ kind: 'busy', from: c.from, to: c.to, label: c.label });
  return blocks.sort((a, b) => a.from - b.from || (a.kind === 'travel' ? -1 : 1));
}
// Crew status right now (or the plan for another day). tone feeds the pill, dot the avatar presence dot.
function crewStatus(p, date = kit.today(), m = nowMin()) {
  if (p.status === 'inactive') return { text: 'Inactive', tone: 'grey', dot: '' };
  if (onboardLeft(p).length) return { text: 'Onboarding', tone: 'amber', dot: '' };
  const lv = onLeave(p.id, date);
  if (lv) return { text: 'Leave', tone: 'grey', dot: 'red', why: `${lv.kind} to ${kit.fmtDate(lv.to)}` };
  const blocked = dayBlock(p, date);
  if (blocked) return { text: 'Off', tone: 'grey', dot: '', why: blocked };
  const plan = dayPlan(p, date);
  const v = vanOf(p.id), lead = v && v.crew[0] !== p.id ? person(v.crew[0]) : null;
  if (lead && !plan.some(b => b.kind === 'job')) { const ls = crewStatus(lead, date, m); if (!['Leave', 'Off', 'Inactive', 'Onboarding'].includes(ls.text)) return { ...ls, why: `With ${lead.name} in ${v.name}` }; }
  if (date !== kit.today()) { const n = plan.filter(b => b.kind === 'job').length; return n ? { text: `${n} job${n === 1 ? '' : 's'} booked`, tone: 'blue', dot: 'blue' } : { text: 'Free', tone: 'grey', dot: 'blue' }; }
  const at = plan.find(b => b.from <= m && m < b.to && b.kind !== 'busy');
  if (at?.kind === 'job') return { text: 'On site', tone: 'green', dot: 'green', job: at.job };
  if (at?.kind === 'travel') return { text: 'Travel', tone: 'amber', dot: 'amber', job: at.job };
  return { text: 'Idle', tone: 'grey', dot: 'blue' };
}
function jobBlock(b, date) {
  const j = b.job, s = kit.site(j.siteId), m = nowMin(), isToday = date === kit.today();
  const live = isToday && b.from <= m && m < b.to;
  const st = DONE.includes(j.stage) || (isToday && m >= b.to) ? ['Completed', 'green'] : live ? ['On site', 'green'] : ['Scheduled', 'blue'];
  const prog = live ? Math.round(((m - b.from) / (b.to - b.from)) * 100) : 0;
  return `<a class="dsp-job${live ? ' live' : ''}${st[0] === 'Completed' ? ' done' : ''}" href="#/job/${esc(j.id)}" data-job="${esc(j.id)}" data-from="${b.from}" data-to="${b.to}" style="left:${pctOf(b.from)}%;width:${pctOf(b.to) - pctOf(b.from)}%" title="${esc(`${j.id} · ${s?.name} · ${toTime(b.from)}–${toTime(b.to)} (${hoursWhy(j)})`)}"><b>#${esc(j.id)} · ${esc(s?.name || 'site')}</b><span>${esc(j.type[0].toUpperCase() + j.type.slice(1))} · ${toTime(b.from)}–${toTime(b.to)}${b.early ? ` · left ${toTime(b.from - b.early)}` : ''}</span>${live ? `<i class="dsp-prog"><i style="width:${prog}%"></i></i>` : ''}${U().status(st[0], st[1])}</a>`;
}
function vDay(date) {
  const ui = U(), mgr = isManager(), today = kit.today(), isToday = date === today, m = nowMin();
  const regions = [...new Set(P().staff.filter(p => p.status !== 'inactive' && isFieldPerson(p)).map(baseRegion))];
  const st = P().staff.filter(p => p.status !== 'inactive' && isFieldPerson(p) && (!dayRegion || baseRegion(p) === dayRegion))
    .sort((a, b) => (vanOf(a.id)?.name || 'Z').localeCompare(vanOf(b.id)?.name || 'Z') || (vanOf(a.id)?.crew.indexOf(a.id) ?? 0) - (vanOf(b.id)?.crew.indexOf(b.id) ?? 0));
  const hours = Array.from({ length: SPAN / 60 + 1 }, (_, i) => DAY_START + i * 60);
  const dlabel = new Date(date + 'T12:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
  // A crew member who rides with their van's lead and has no bookings of their own shares the lead's row.
  const rowFor = p => { const v = vanOf(p.id); return !v || v.crew[0] === p.id || dayPlan(p, date).some(b => b.kind === 'job') || !person(v.crew[0]) || person(v.crew[0]).status === 'inactive'; };
  const row = p => {
    const v = vanOf(p.id), cs = crewStatus(p, date), plan = dayPlan(p, date);
    const riders = v && v.crew[0] === p.id ? v.crew.slice(1).map(person).filter(x => x && !rowFor(x)) : [];
    const lead = v && v.crew[0] === p.id, role = v ? (lead ? `Crew lead · ${v.crew.length} member${v.crew.length === 1 ? '' : 's'}${riders.length ? ` (with ${riders.map(x => x.name).join(', ')})` : ''}` : `Crew member, ${v.name} (lead ${person(v.crew[0])?.name || '—'})`) : 'No van assigned';
    const blocks = plan.map(b => b.kind === 'job' ? jobBlock(b, date) : b.kind === 'travel' ? `<div class="dsp-travel${b.to - DAY_START < 30 ? ' stub' : ''}" data-travel-for="${esc(b.job.id)}" data-mins="${b.mins}" data-from="${b.from}" style="left:${pctOf(b.from)}%;width:${pctOf(b.to) - pctOf(b.from)}%" title="${esc(`${b.label} ${b.why}`)}">${b.to - DAY_START < 30 ? `<span class="sr-only">${esc(b.label)} ${esc(b.why)}</span>` : esc(b.label)}</div>` : `<div class="dsp-busy" style="left:${pctOf(b.from)}%;width:${pctOf(b.to) - pctOf(b.from)}%" title="${esc(b.label)}">${esc(b.label)}</div>`).join('');
    const off = cs.text === 'Leave' || cs.text === 'Off';
    return `<div class="dsp-row" data-staff="${p.id}" data-status="${esc(cs.text)}"><div class="dsp-who">${ui.avatar(p.name, cs.dot, 34)}<div><b>${v ? `${esc(v.name)} · ` : ''}${personLink(p)}</b><small>${esc(role)}</small></div><span class="dsp-pill" title="${esc(cs.why || '')}">${ui.status(cs.text, cs.tone)}</span></div><div class="dsp-track${off ? ' off' : ''}">${off ? `<div class="dsp-offnote">${esc(cs.why || cs.text)}</div>` : ''}${blocks}${mgr && !off ? `<button class="dsp-add" data-act="dispatch-assign" data-staff="${p.id}" data-date="${date}" title="Book ${esc(p.name)} on ${esc(kit.fmtDate(date))}" aria-label="Book ${esc(p.name)} on ${esc(kit.fmtDate(date))}">${ui.icon('plus', 14)}</button>` : ''}</div></div>`;
  };
  const nowLine = isToday && m >= DAY_START && m <= DAY_END ? `<div class="dsp-now" data-now="${m}" style="left:${pctOf(m)}%"><span>Now ${ampm(m)}</span></div>` : '';
  // right panel: schematic route per region (base -> sites in time order), not a street map
  const legs = {};
  for (const p of P().staff.filter(x => x.status !== 'inactive')) {
    const jobs = dayPlan(p, date).filter(b => b.kind === 'job');
    if (!jobs.length) continue;
    const r = jobs[0].region || baseRegion(p);
    (legs[r] ||= []).push({ p, jobs, travel: dayPlan(p, date).filter(b => b.kind === 'travel') });
  }
  const route = Object.keys(legs).length ? Object.entries(legs).map(([r, list]) => `<div class="dsp-region" data-region="${esc(r)}"><div class="between"><b>${esc(r)}</b>${ui.chip(countryOfRegion(r) === 'NZ' ? 'New Zealand' : 'Australia')}</div>${list.map(({ p, jobs, travel }) => `<ol class="dsp-route" data-route-staff="${p.id}"><li class="base"><i></i><span>${esc(vanOf(p.id)?.name || p.name)} leaves ${esc(p.base)} base</span></li>${jobs.map(b => { const t = travel.find(x => x.job === b.job); return `${t ? `<li class="leg"><span>${esc(fmtMins(t.mins))} · ${esc(travelHow(t.mins))}</span></li>` : ''}<li class="stop"><i></i><span><a href="#/job/${esc(b.job.id)}">${esc(kit.site(b.job.siteId)?.name)}</a> · ${toTime(b.from)}–${toTime(b.to)}<small>${esc(kit.site(b.job.siteId)?.address || '')}</small></span></li>`; }).join('')}</ol>`).join('')}</div>`).join('') : `<p class="muted small">No site visits on ${esc(kit.fmtDate(date))}.</p>`;
  const un = unassigned();
  const unCards = un.map(j => { const h = jobHours(j), val = kit.jobTotal(j); return `<div class="dsp-un" data-unassigned="${esc(j.id)}"><div class="between"><b>#${esc(j.id)} · ${esc(kit.site(j.siteId)?.name)}</b>${ui.icon('grip', 16)}</div><small>${esc(kit.customer(j.customerId)?.name || '')} · ${esc(siteRegion(kit.site(j.siteId)) || '')}</small><div class="small">${h} h on site | ${val ? `Quote ${money(val)} ex GST` : 'No quote yet'}</div>${j.stage === 'quoted' ? (mgr ? `<button class="btn small primary" data-act="dispatch-book-job" data-id="${esc(j.id)}">Book a slot</button>` : '') : `<a class="btn small" href="#/job/${esc(j.id)}">Needs a quote first</a>`}</div>`; }).join('') || '<p class="muted small">Every inspection job is booked.</p>';
  const nav = `<div class="dsp-daynav">${kit.btn('dispatch-day', ui.icon('chevron', 16, 'flip'), 'small', 'data-d="-1" aria-label="Previous working day"')}<button class="btn small" data-act="dispatch-day" data-d="0">${ui.icon('calendar', 16)} ${isToday ? 'Today, ' : ''}${esc(new Date(date + 'T12:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }))}</button>${kit.btn('dispatch-day', ui.icon('chevron', 16), 'small', 'data-d="1" aria-label="Next working day"')}</div>`;
  return ui.pageHead('Dispatch & routes', 'Schedule field crews and vans, plan travel between sites, and see who is on site right now.', mgr && un.some(j => j.stage === 'quoted') ? ui.primaryBtn('dispatch-book-job', 'Book next job', `data-id="${esc(un.find(j => j.stage === 'quoted').id)}"`) : '', nav) +
  `<div class="dsp-grid"><section class="card dsp-tl" id="dsp-day" data-date="${date}"><div class="between dsp-tlhead"><div><h3>Crew & van timeline</h3><p class="small muted">${esc(dlabel)} · on-site hours from the bays at each site, travel from the last job or base</p></div><div class="flex">${ui.tabs([{ key: 'day', label: 'Day' }, { key: 'week', label: 'Week' }], 'day', 'dispatch-view')}<select id="dsp-region" aria-label="Filter crews by region"><option value="">All crews (${P().staff.filter(p => p.status !== 'inactive' && isFieldPerson(p)).length})</option>${regions.map(r => `<option value="${esc(r)}" ${r === dayRegion ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></div></div>
  <div class="dsp-scroll"><div class="dsp-inner"><div class="dsp-axis">${hours.map(h => `<span style="left:${pctOf(h)}%">${ampm(h).replace(':00', '')}</span>`).join('')}</div>${nowLine}${st.filter(rowFor).map(row).join('') || '<p class="muted">No field crews in this region.</p>'}</div></div></section>
  <aside class="dsp-side"><section class="card" id="dsp-routes"><h3>Route plan by region</h3><p class="small muted">Schematic of each van's stops in order with travel time. Open the address in your maps app from the job.</p>${route}</section>
  <section class="card" id="dsp-unassigned"><h3>Unassigned jobs (${un.length})</h3>${unCards}</section></aside></div>`;
}
let dayRegion = '';
const unassigned = () => kit.S.jobs.filter(j => j.type === 'inspection' && ['enquiry', 'quoted'].includes(j.stage) && !j.booking?.at);

// ---------- DS-06: Technicians & crews (template 4) ----------
const LIC_SHORT = { 'White card (general construction induction)': 'White card', 'Site Safe passport (NZ)': 'Site Safe', 'Forklift licence (LF)': 'Forklift LF', 'Forklift OSH certificate + F endorsement (NZ)': 'Forklift F (NZ)', 'EWP high risk licence (WP, boom 11 m+)': 'EWP boom WP', 'EWP yellow card (under 11 m)': 'EWP yellow card', 'First aid (HLTAID011)': 'First aid', 'Driver licence': 'Driver licence' };
const LIC_FILTER = [['induction', 'White card / Site Safe', /white card|induction|site safe/i], ['forklift', 'Forklift', /forklift/i], ['ewp', 'EWP', /ewp/i], ['firstaid', 'First aid', /first aid/i], ['driver', 'Driver licence', /driver/i]];
const TECH_TABS = [['all', 'All'], ['inspector', 'Inspectors'], ['apprentice', 'Apprentices'], ['sub', 'Subcontractors'], ['office', 'Office']];
let techTab = 'all', techLic = '';
// Worst certificate first: expired (red), renewing within 60 days (amber), otherwise all active (green).
function certLine(list) {
  const dated = list.filter(x => x.expires).map(x => ({ ...x, d: kit.daysUntil(x.expires) })).sort((a, b) => a.d - b.d);
  const w = dated[0];
  if (w && w.d < 0) return { tone: 'red', text: `${w.name} expired ${-w.d} d ago` };
  if (w && w.d <= 60) return { tone: 'amber', text: `${w.name} renews in ${w.d} d` };
  return { tone: 'green', text: 'All active' };
}
function techList() {
  const staff = P().staff.filter(p => p.status !== 'inactive').map(p => ({ kind: 'staff', id: p.id, p, group: p.type === 'Apprentice' ? 'apprentice' : p.skills.some(s => ['inspection', 'repair', 'install'].includes(s)) ? 'inspector' : 'office' }));
  const subs = (kit.S.subcontractors || []).map(s => ({ kind: 'sub', id: s.id, s, group: 'sub' }));
  return [...staff, ...subs];
}
function techMatchesLic(t, cat) {
  if (!cat) return true;
  const re = LIC_FILTER.find(f => f[0] === cat)?.[2];
  if (t.kind === 'staff') return t.p.licences.some(l => l.cat === cat && (!l.expires || kit.daysUntil(l.expires) >= 0));
  return re ? re.test(`${t.s.competence} ${t.s.trade}`) : false;
}
function nextJob(p) {
  const today = kit.today();
  return kit.S.jobs.filter(j => jobStaffId(j) === p.id && j.booking?.at && j.stage === 'booked' && lastVisit(j) >= today).sort((a, b) => kit.visitAt(a).localeCompare(kit.visitAt(b)))[0];
}
function utilisation(from, days) {
  const field = P().staff.filter(p => p.status !== 'inactive' && isFieldPerson(p) && !onboardLeft(p).length);
  let cap = 0, booked = 0;
  const range = days > 0 ? workDays(from, days) : (() => { const out = []; let d = kit.addDays(from, -1); for (let i = 0; out.length < -days && i < 60; i++) { if (isWorkDay(d)) out.push(d); d = kit.addDays(d, -1); } return out; })();
  for (const p of field) for (const d of range) { if (dayBlock(p, d)) continue; cap += p.hoursPerWeek / 5; booked += kit.sum(dayPlan(p, d).filter(b => b.kind === 'job'), b => (b.to - b.from) / 60); }
  return { cap, booked, pct: cap ? Math.round((booked / cap) * 100) : 0 };
}
function techCard(t) {
  const ui = U();
  if (t.kind === 'sub') {
    const s = t.s, ins = kit.daysUntil(s.insuranceExpiry);
    const stt = !s.active ? ['Onboarding', 'amber', ''] : ins < 0 ? ['Blocked: insurance', 'red', 'red'] : ['Available', 'blue', 'blue'];
    const cert = certLine([{ name: 'Public liability insurance', expires: s.insuranceExpiry }]);
    const wo = (kit.S.money?.workOrders || []).filter(w => w.subId === s.id && ['offered', 'accepted'].includes(w.status));
    return `<article class="ds-tech" data-tech="${esc(s.id)}" data-group="sub" data-search="${esc(`${s.name} ${s.trade} ${s.regions} ${s.competence}`.toLowerCase())}"><div class="ds-tech-top">${ui.avatar(s.name, stt[2], 48)}<div><h3>${esc(s.name)}</h3><p>Subcontractor · ${esc(s.trade)}</p></div>${ui.status(stt[0], stt[1])}</div>
    ${ui.chip(`Own vehicle · ${s.regions}`)}<p class="ds-tech-job">Current job: ${wo.length ? `<b>${wo.map(w => esc(`${w.id} (${w.jobId})`)).join(', ')}</b>` : '<span class="muted">No open work orders</span>'}</p><div>${ui.chip(s.competence)}${s.rating ? ui.chip(`Rating ${s.rating} / 5`) : ''}</div>
    <p class="ds-cert" data-cert="${cert.tone}">Certification expiry: <b class="${cert.tone}">${esc(cert.text)}</b></p><a class="ds-tech-link" href="#/subcontractors">View profile & schedule ${ui.icon('chevron', 14)}</a></article>`;
  }
  const p = t.p, v = vanOf(p.id), cs = crewStatus(p), nj = nextJob(p), cur = cs.job;
  const q = t.group === 'inspector' && p.skills.includes('inspection') ? qualified(p.id, 'inspection') : { ok: true };
  const label = cs.text === 'Idle' ? (q.ok ? 'Available' : 'Not bookable') : cs.text === 'Travel' ? 'En route' : cs.text === 'On site' ? 'On-site' : cs.text;
  const tone = cs.text === 'Idle' ? (q.ok ? 'blue' : 'red') : cs.tone;
  const cert = certLine(p.licences.map(l => ({ name: LIC_SHORT[l.kind] || l.kind, expires: l.expires })));
  const jobText = cur ? `<b>#${esc(cur.id)} ${esc(kit.site(cur.siteId)?.name || '')}</b>` : nj ? `Next: <b>#${esc(nj.id)} ${esc(kit.site(nj.siteId)?.name || '')}</b> <span class="muted">${esc(kit.fmtDateTime(kit.visitAt(nj)))}</span>` : t.group === 'office' ? '<span class="muted">Office based</span>' : v && v.crew[0] !== p.id ? `Assigned with ${esc(v.name)}` : '<span class="muted">No booked work</span>';
  return `<article class="ds-tech" data-tech="${esc(p.id)}" data-group="${t.group}" data-status="${esc(label)}" title="${esc(q.ok ? cs.why || '' : q.why)}" data-search="${esc(`${p.name} ${p.role} ${p.base} ${v ? vanText(v) : ''} ${p.licences.map(l => l.kind).join(' ')}`.toLowerCase())}"><div class="ds-tech-top">${ui.avatar(p.name, cs.dot, 48)}<div><h3>${esc(p.name)}</h3><p>${esc(p.role)}</p></div>${ui.status(label, tone)}</div>
  ${v ? ui.chip(vanText(v), 'van') : ui.chip(t.group === 'office' ? `Office · ${p.base}` : `No van · ${p.base}`)}<p class="ds-tech-job">Current job: ${jobText}</p><div>${p.licences.map(l => { const d = l.expires ? kit.daysUntil(l.expires) : 999; return ui.chip(LIC_SHORT[l.kind] || l.kind, d < 0 ? 'bad' : ''); }).join('') || '<span class="small muted">No licences on file</span>'}</div>
  <p class="ds-cert" data-cert="${cert.tone}">Certification expiry: <b class="${cert.tone}">${esc(cert.text)}</b></p><a class="ds-tech-link" href="#/person/${esc(p.id)}">View profile & schedule ${ui.icon('chevron', 14)}</a></article>`;
}
function vTechnicians() {
  const ui = U(), all = techList(), today = kit.today();
  const fieldStaff = all.filter(t => t.kind === 'staff' && t.group !== 'office');
  const subsActive = all.filter(t => t.kind === 'sub' && t.s.active);
  const statuses = fieldStaff.map(t => crewStatus(t.p));
  const onSite = statuses.filter(s => s.text === 'On site').length, travel = statuses.filter(s => s.text === 'Travel').length;
  const lic = P().staff.filter(p => p.status !== 'inactive').flatMap(p => p.licences.filter(l => l.expires).map(l => kit.daysUntil(l.expires)));
  const soon = lic.filter(d => d >= 0 && d <= 30).length, expired = lic.filter(d => d < 0).length;
  const ahead = utilisation(today, 10), before = utilisation(today, -10), delta = ahead.pct - before.pct;
  const kpis = ui.kpis([
    { label: 'Total technicians', value: String(fieldStaff.length + subsActive.length), sub: `${fieldStaff.length} field employees, ${subsActive.length} active subcontractors`, icon: 'users', tone: 'blue' },
    { label: 'Active on site', value: String(onSite), sub: `On a booked job right now${travel ? ` · ${travel} travelling` : ''}`, icon: 'pin', tone: 'green' },
    { label: 'Licences expiring soon', value: String(soon), sub: `Action required within 30 days${expired ? ` · ${expired} expired` : ''}`, icon: 'alert', tone: soon || expired ? 'amber' : 'green', href: '#/licences' },
    { label: 'Avg. utilisation', value: `${ahead.pct}%`, sub: `${hrs(Math.round(ahead.booked * 10) / 10)} booked of ${hrs(Math.round(ahead.cap))} next 10 working days`, icon: 'chart', tone: 'blue', delta: `${delta >= 0 ? '+' : ''}${delta} pts`, deltaTone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat' },
  ]);
  const inTab = t => techTab === 'all' || t.group === techTab;
  const list = all.filter(t => inTab(t) && techMatchesLic(t, techLic));
  const tabs = ui.tabs(TECH_TABS.map(([key, label]) => ({ key, label, count: all.filter(t => (key === 'all' || t.group === key) && techMatchesLic(t, techLic)).length })), techTab, 'tech-tab');
  return ui.pageHead('Technicians & field crews', 'Crew availability, high risk work licences and the vans each crew drives. Status comes from today\'s bookings, leave and the clock.', isManager() ? ui.primaryBtn('ppl-new', 'Add technician') : '') + kpis +
  `<div class="ds-tech-bar">${tabs}<div class="flex"><label class="ds-search">${ui.icon('search', 16)}<input id="tech-q" type="search" placeholder="Search name, licence, van…" aria-label="Search technicians"></label><label class="ds-select">${ui.icon('filter', 16)}<select id="tech-lic" aria-label="Filter by licence"><option value="">Filter by licence</option>${LIC_FILTER.map(([k, l]) => `<option value="${k}" ${k === techLic ? 'selected' : ''}>${esc(l)} (in date)</option>`).join('')}</select></label></div></div>
  <div class="ds-tech-grid" id="tech-grid">${list.map(techCard).join('') || '<div class="empty">Nobody matches this tab and licence filter.</div>'}</div>`;
}

// ---------- SCH-09: the inspector's Today view (built for a phone) ----------
const mapsLink = address => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address || '')}`;
function vToday(id) {
  const p = (id && isManager() ? person(id) : null) || me();
  const day = kit.today();
  if (!p) return kit.head('Today', 'This role is not linked to a team member. Managers can open #/today/P-03 to see someone\'s day.');
  const nextAfter = j => { const v = visits(j).find(x => x.date > day); return `${v.date}T${v.start}`; };
  const jobs = kit.S.jobs.filter(j => jobStaffId(j) === p.id && visitOn(j, day)).sort((a, b) => visitOn(a, day).start.localeCompare(visitOn(b, day).start));
  const next = kit.S.jobs.filter(j => jobStaffId(j) === p.id && j.stage === 'booked' && lastVisit(j) > day).sort((a, b) => nextAfter(a).localeCompare(nextAfter(b))).slice(0, 3);
  const blocked = dayBlock(p, day);
  const card = j => {
    const s = kit.site(j.siteId), c = kit.customer(j.customerId);
    const vis = visitOn(j, day), from = toMin(vis.start), to = from + Math.round(vis.hours * 60);
    const trip = travelPlan(p, day, from, siteRegion(s), j.id);
    const booked = j.stage === 'booked';
    const missing = j.findings.filter(f => !f.photo).length, redOpen = j.findings.filter(f => f.risk === 'red' && !f.notice).length;
    const steps = [
      j.prestart ? `<li class="ok">✓ Pre-start signed ${kit.fmtDateTime(j.prestart.at)}</li>` : `<li class="todo">○ Pre-start SWMS/JHA not signed</li>`,
      j.acknowledgement ? '<li class="ok">✓ Site confirmed preparation in writing</li>' : '<li class="todo">○ Site\'s written reply not recorded</li>',
      `<li class="${j.findings.length && !missing ? 'ok' : 'todo'}">${j.findings.length && !missing ? '✓' : '○'} ${j.findings.length} finding${j.findings.length === 1 ? '' : 's'}${missing ? `, ${missing} need a photo` : ''}${redOpen ? `, ${redOpen} red need the call recorded` : ''}</li>`,
    ].join('');
    const btns = !booked ? `<p class="small muted">${j.stage === 'review' ? 'Submitted for review. Nothing more to do on site.' : `Stage: ${esc(j.stage)}`}</p>` : [
      j.prestart ? '' : kit.btn('prestart-sign', 'Sign pre-start', 'primary', `data-id="${j.id}"`),
      j.acknowledgement ? '' : kit.btn('job-ack', 'Record site reply', '', `data-id="${j.id}"`),
      j.prestart && j.acknowledgement ? kit.btn('job-finding', '+ Add finding', 'primary', `data-id="${j.id}"`) : '',
      ...j.findings.filter(f => f.risk === 'red' && !f.notice).map(f => kit.btn('finding-notice', `Record call: ${esc(f.assetId)}`, 'danger', `data-id="${j.id}" data-f="${f.id}"`)),
      j.findings.length ? kit.btn('job-submit', 'Submit for review', '', `data-id="${j.id}"`) : '',
    ].join('');
    return `<article class="tcard" data-job="${j.id}">
      <div class="ttime"><b>${toTime(from)}–${toTime(to)}</b> ${pill(j.stage, j.stage === 'booked' ? 'blue' : 'amber')}</div>
      <h3>${esc(s.name)} <span class="muted small">${esc(j.id)}</span></h3>
      <p class="taddr">${esc(s.address)}</p>
      <div class="tlinks"><a class="btn" data-maps href="${esc(mapsLink(s.address))}" target="_blank" rel="noopener">Directions</a>${c.contacts[0]?.phone ? `<a class="btn" href="tel:${esc(c.contacts[0].phone.replace(/\s/g, ''))}">Call ${esc(c.contacts[0].name.split(' ')[0])}</a>` : ''}</div>
      <p class="small muted">Travel ${fmtMins(trip.mins)} from ${esc(trip.from)} (${esc(trip.how)})${trip.mins >= 240 && / base$/.test(trip.from) ? ': overnight travel, fly in the day before' : `: leave by ${trip.leave}`}. About ${estHours(j)} h on site.${/freezer|cold/i.test(s.name) ? ' Cold store: freezer PPE, buddy system, 15-minute radio check-ins.' : ''}</p>
      <ul class="tsteps">${steps}</ul>
      <div class="tbtns">${btns}</div>
    </article>`;
  };
  return `<div class="today">` + kit.head(`Today · ${firstName(p)}`, `${new Date(day + 'T12:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })} · ${jobs.length} site visit${jobs.length === 1 ? '' : 's'}`, kit.btn('whs-new', 'Report a hazard') + kit.btn('ts-new', '+ Timesheet')) +
    (blocked && !jobs.length ? `<div class="gate">${esc(blocked)}</div>` : '') +
    (jobs.map(card).join('') || '<div class="empty">Nothing booked for you today.</div>') +
    (next.length ? `<div class="card mt"><h3>Coming up</h3><ul class="list">${next.map(j => `<li><span><a href="#/job/${j.id}">${esc(j.id)}</a> · ${esc(kit.site(j.siteId)?.name)}<br><span class="small muted">${kit.fmtVisits(j, kit.addDays(day, 1))}</span></span></li>`).join('')}</ul></div>` : '') + `</div>`;
}

// ---------- CMP-01: payroll rules settings page ----------
let ruleCheck = null;
function vPayRules() {
  const owner = kit.role === 'owner';
  const t = kit.today();
  const table = country => { const list = rulesFor(country); const now = rateOn(country, t); return `<div class="table-wrap"><table><thead><tr><th>Rule</th><th>Rate</th><th>From</th><th>To</th><th>Source</th><th></th></tr></thead><tbody>${list.map(r => `<tr data-rule="${esc(r.id)}"><td>${esc(r.id)}</td><td><b>${pct(r.rate)}</b></td><td>${kit.fmtDate(r.from)}</td><td>${r.to ? kit.fmtDate(r.to) : 'until changed'}</td><td class="small">${esc(r.source || '')}</td><td>${r.id === now.id ? pill('in force today', 'green') : r.from > t ? pill('scheduled', 'blue') : pill('past', 'grey')}</td></tr>`).join('')}</tbody></table></div>`; };
  return kit.head('Payroll rules', 'Rates change on fixed dates, so every rule has an effective date. Each pay run uses the rule in force on its pay date (weekly periods, Monday to Sunday, paid on the Sunday), so a back-dated timesheet is paid at the rate for its own pay week.', owner ? kit.btn('payrule-new', '+ Rate change', 'primary') : '') +
  `<div class="grid g2"><div class="card"><h3>Australia: ${esc(RULE_LABEL.super)}</h3>${table('AU')}<p class="small muted">Paid on ordinary time earnings (overtime excluded). The ATO applies the rate in force on the day wages are paid, not the day the work was done. Under Payday Super (from 1 July 2026) it must reach the employee's fund within 7 business days of each payday.</p></div>
  <div class="card"><h3>New Zealand: ${esc(RULE_LABEL.kiwisaver)}</h3>${table('NZ')}<p class="small muted">Employer contribution on gross pay for KiwiSaver members, less ESCT. Applies to pay days on or after the rule date.</p></div></div>
  <div class="card mt"><h3>Check a pay date</h3><div class="row" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end"><div><label for="payrule-date">Pay date</label><input id="payrule-date" type="date" value="${esc(ruleCheck?.date || t)}"></div>${kit.btn('payrule-check', 'Show rates', 'primary')}</div>
  <div id="payrule-result" class="mt">${ruleCheck ? `<p>Pay date <b>${kit.fmtDate(ruleCheck.date)}</b>: super guarantee <b data-rate="AU">${pct(rateOn('AU', ruleCheck.date).rate)}</b> (rule ${esc(rateOn('AU', ruleCheck.date).id)}) · KiwiSaver employer <b data-rate="NZ">${pct(rateOn('NZ', ruleCheck.date).rate)}</b> (rule ${esc(rateOn('NZ', ruleCheck.date).id)})</p>` : ''}</div></div>`;
}

function vMe() {
  const p = me();
  if (!p) return kit.head('My time, leave and tickets', 'This role is not linked to a team member.');
  const ts = P().timesheets.filter(t => t.staffId === p.id).sort((a, b) => b.date.localeCompare(a.date));
  const mine = kit.S.jobs.filter(j => jobStaffId(j) === p.id && j.booking && lastVisit(j) >= kit.today()).sort((a, b) => kit.visitAt(a).localeCompare(kit.visitAt(b)));
  return kit.head(`Hi ${firstName(p)}`, 'Your bookings, timesheets, leave and tickets.', kit.btn('ts-new', '+ Timesheet', 'primary') + kit.btn('leave-new', '+ Leave request') + kit.btn('whs-new', 'Report a hazard')) +
  `<div class="grid g2"><div class="card"><h3>Your upcoming site visits</h3><ul class="list">${mine.map(j => `<li><span><a href="#/job/${j.id}">${esc(j.id)}</a> · ${esc(kit.site(j.siteId)?.name)}<br><span class="small muted">${kit.fmtVisits(j, kit.today())}</span></span>${j.prestart ? pill('pre-start signed', 'green') : pill('pre-start to sign', 'amber')}</li>`).join('') || '<li class="muted">Nothing booked.</li>'}</ul></div>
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
    ['team', 'Team, technicians, org chart, licences, training', ['team', 'technicians', 'person', 'orgchart', 'licences', 'training']],
    ['timesheets', 'Timesheets and payroll', ['timesheets', 'me', 'today', 'payrules', 'payroll', 'award']],
    ['leave', 'Leave', ['leave']],
    ['whs', 'WHS register', ['whs']],
    ['subs', 'Subcontractors', ['subcontractors', 'subportal', 'contractors']],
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
const NAV_LABEL = { dashboard: 'Dashboard', leads: 'Leads', customers: 'Customers & sites', assets: 'Asset register', reminders: 'Re-inspections', jobs: 'Jobs', actions: 'Corrective actions', calendar: 'Calendar', dispatch: 'Dispatch board', technicians: 'Technicians & crews', team: 'Team', orgchart: 'Org chart', licences: 'Licences & tickets', training: 'Training', timesheets: 'Timesheets', leave: 'Leave', whs: 'WHS register', subcontractors: 'Subcontractors', outbox: 'Outbox', integrations: 'Connections', assistant: 'AI assistant', growthplan: 'Growth plan', permissions: 'Roles & permissions' };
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
    const booked = kit.sum(kit.S.jobs.flatMap(visits).filter(v => v.date >= ws && v.date <= we), v => v.hours);
    const due = kit.S.sites.filter(s => s.nextDue >= ws && s.nextDue <= we && !kit.S.jobs.some(j => j.siteId === s.id && j.booking && bookingDate(j) >= kit.addDays(s.nextDue, -60)));
    const dueHours = kit.sum(due, s => jobHours({ type: 'inspection', siteId: s.id }));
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

// ---------- CMP-03: is this incident notifiable, and to whom? ----------
function regulatorFor(siteId, reporter) {
  const s = kit.site(siteId);
  if (s) { if (s.country === 'NZ') return { key: 'NZ', ...REGULATORS.NZ }; const r = siteRegion(s); return { key: r, ...(REGULATORS[r] || REGULATORS.NSW) }; }
  if (reporter?.country === 'NZ') return { key: 'NZ', ...REGULATORS.NZ };
  const r = baseRegion(reporter); return { key: REGULATORS[r] ? r : 'NSW', ...(REGULATORS[r] || REGULATORS.NSW) };
}
function whsDecision(v, reporter) {
  const reg = regulatorFor(v.siteId, reporter);
  const label = (list, k) => list.find(x => x[0] === k)?.[1] || k;
  let category = null, why = '';
  if (v.outcome === 'death') { category = 'death'; why = 'The death of a person.'; }
  else if (v.outcome === 'serious' && v.seriousType) { category = 'serious injury or illness'; why = `Serious injury or illness: ${label(SERIOUS, v.seriousType).toLowerCase()}.`; }
  else if (v.dangerous) { category = 'dangerous incident'; why = `Dangerous incident: ${label(DANGEROUS, v.dangerous).toLowerCase()}, which exposed someone to a serious risk even though ${v.outcome === 'none' ? 'nobody was hurt' : 'the injury itself is not on the serious list'}.`; }
  else if (v.notifiable) { category = 'reported as notifiable'; why = 'The person reporting it ticked "if in doubt, notify". Call the regulator and let them decide.'; }
  if (category) return { notifiable: true, category, why, regulator: reg.name, phone: reg.phone, law: reg.law, key: reg.key };
  const minor = { none: 'nobody was hurt and nothing on the dangerous-incident list happened', firstaid: 'first aid only is not a serious injury', medical: 'a GP or clinic visit without admission to hospital is not a serious injury on its own', serious: 'pick the type of serious injury to decide' }[v.outcome] || 'nothing on the notifiable list happened';
  return { notifiable: false, category: null, why: `${minor[0].toUpperCase()}${minor.slice(1)}. Keep it on the register, investigate and add corrective actions.`, regulator: reg.name, phone: reg.phone, law: reg.law, key: reg.key };
}
function verdictHtml(d) {
  return d.notifiable
    ? `<div class="gate err"><b>Notifiable: call ${esc(d.regulator)} on ${esc(d.phone)} now</b><p>${esc(d.why)} Notify immediately and preserve the incident site. A notice is drafted for you when you report this.</p></div>`
    : `<div class="gate"><b>Not notifiable</b><p>${esc(d.why)}</p></div>`;
}
function regulatorNotice(i, d, s, reporter) {
  const nz = d.key === 'NZ';
  return `NOTIFY IMMEDIATELY: phone ${d.regulator} on ${d.phone} (or use their online form) as soon as you are aware. This draft is the record of that notice and the basis of the written notice they can ask for within 48 hours.\n\n` +
    `Notifiable ${nz ? 'event' : 'incident'}: ${d.category}\nWhy: ${d.why}\nWhen: ${kit.fmtDate(i.date)}\nWhere: ${s ? `${s.name}, ${s.address}` : 'Office / travel'}\nWhat happened: ${i.description}\nReported by: ${reporter?.name || 'unknown'} (RACKVANT)\nLaw: ${d.law}\n\n` +
    `Preserve the incident site: do not disturb the site until an inspector arrives or ${d.regulator} says it can be released. You may only help or remove an injured person, remove a person who has died, make the site safe to stop a further incident, or assist a police investigation.\n` +
    `Keep this record for at least 5 years.${nz ? '' : ' A person conducting a business or undertaking can be fined for not notifying.'}\n\n(Sandbox: nothing has been sent.)`;
}

// ---------- pre-start on job page ----------
function prestartCard(j) {
  if (j.type !== 'inspection' || !['booked', 'review', 'approved', 'invoiced'].includes(j.stage)) return '';
  if (j.prestart) return `<div class="gate" id="prestart-card"><b>Pre-start SWMS/JHA signed</b><p>${esc(j.prestart.name)} · ${kit.fmtDateTime(j.prestart.at)}${j.prestart.hazards ? ` · hazards noted: ${esc(j.prestart.hazards)}` : ''}</p></div>`;
  if (j.stage !== 'booked') return '';
  return `<div class="gate warn" id="prestart-card"><b>Pre-start SWMS/JHA not signed</b><p>The inspector signs the pre-start checklist on site before any findings can be added. ${kit.btn('prestart-sign', 'Sign pre-start', 'small primary', `data-id="${j.id}"`)}</p></div>`;
}

function bookingCard(j) {
  if (!j.booking?.at || !['booked', 'review'].includes(j.stage)) return '';
  const p = person(jobStaffId(j)); const from = toMin(j.booking.at.slice(11, 16)); const h = estHours(j);
  const trip = j.booking.travelMins != null ? { mins: j.booking.travelMins, from: j.booking.travelFrom } : p ? travelPlan(p, bookingDate(j), from, siteRegion(kit.site(j.siteId)), j.id) : null;
  return `<div class="gate" id="booking-card"><b>On site ${kit.fmtDate(bookingDate(j))} ${toTime(from)}–${toTime(from + Math.round(h * 60))} · ${h} h</b><p>${daysText(j) ? `<b>${esc(daysText(j))}</b><br>` : ''}${esc(hoursWhy(j))}${trip ? ` · travel ${fmtMins(trip.mins)} from ${esc(trip.from)}` : ''}${j.booking.calendarId ? ` · Outlook event ${esc(j.booking.calendarId)}${j.booking.reschedules ? ` (moved ${j.booking.reschedules} time${j.booking.reschedules === 1 ? '' : 's'})` : ''}` : ''}</p></div>`;
}

// ---------- install ----------
// =====================================================================================================
// PAY-01..07: payroll depth. Leave balances and accruals, leave loading and cash-out, termination pay,
// the award rules engine, STP Phase 2 pay events, NZ payday filing and the contractor guardrail.
// Every rate below is a configurable sample value. Rules were checked on 20 Dec 2026 against the sources
// in the comments; Xero Payroll does the real calculation, the CRM only prepares and checks drafts.
// =====================================================================================================
const pad2 = n => String(n).padStart(2, '0');
const round2 = n => Math.round(n * 100) / 100;
// Award modelled: Manufacturing and Associated Industries and Occupations Award 2020 [MA000010].
// https://awards.fairwork.gov.au/MA000010.html : cl 17.2(a) day workers average 38 ordinary hours a week, cl 17.2(b) up to
// 8 a day; cl 11.1(a)(ii) casual loading 25%; cl 11.2 casual minimum 4 consecutive hours (3 if agreed); cl 17.2(h) public
// holiday 250%. Overtime (cl 32): 150% for the first 3 hours then 200%, Sunday 200%, public holiday 250%
// (https://www.fairwork.gov.au/tools-and-resources/library/K600602_Calculating-overtime-pay-in-the-Manufacturing-Award).
// Allowances (cl 30, Schedule D): first aid and tool allowances are weekly dollar amounts that change each 1 July, so the
// figures below are SAMPLE values; set them from the current Fair Work pay guide.
const DEFAULT_AWARD = {
  code: 'MA000010', name: 'Manufacturing and Associated Industries and Occupations Award 2020',
  ordinaryWeekly: 38, ordinaryDaily: 8, otFirstHours: 3, otFirstRate: 1.5, otAfterRate: 2,
  saturdayFirstHours: 3, saturdayFirstRate: 1.5, saturdayAfterRate: 2, sundayRate: 2, publicHolidayRate: 2.5,
  casualLoading: 0.25, casualMinEngagement: 4, firstAidWeeklyCents: 2160, toolWeeklyCents: 2050,
  loadingOnTermination: true, // cl 34 annual leave loading: confirm against the current award before relying on it
};
const AWARD_FIELDS = [
  ['ordinaryWeekly', 'Ordinary hours a week', 'h', 'cl 17.2(a)'], ['ordinaryDaily', 'Ordinary hours a day (then overtime)', 'h', 'cl 17.2(b)'],
  ['otFirstHours', 'Overtime hours at the first rate (each day)', 'h', 'cl 32'], ['otFirstRate', 'Overtime first rate', '×', 'cl 32'], ['otAfterRate', 'Overtime after that', '×', 'cl 32'],
  ['saturdayFirstHours', 'Saturday hours at the first rate', 'h', 'cl 32'], ['saturdayFirstRate', 'Saturday first rate', '×', 'cl 32'], ['saturdayAfterRate', 'Saturday after that', '×', 'cl 32'],
  ['sundayRate', 'Sunday', '×', 'cl 32/33'], ['publicHolidayRate', 'Public holiday', '×', 'cl 17.2(h)'],
  ['casualLoading', 'Casual loading', '%', 'cl 11.1(a)(ii)'], ['casualMinEngagement', 'Casual minimum engagement', 'h', 'cl 11.2'],
  ['firstAidWeeklyCents', 'First aid allowance a week (sample)', '$', 'cl 30, Sch D'], ['toolWeeklyCents', 'Tool allowance a week (sample)', '$', 'cl 30.2(c)'],
];
// NES leave, https://www.fairwork.gov.au/leave/annual-leave and https://www.fairwork.gov.au/leave/sick-and-carers-leave :
// full-time and part-time employees accrue 4 weeks annual leave and 10 days personal/carer's leave a year, progressively,
// by ordinary hours worked (4/52 and 2/52 of ordinary hours). Casuals accrue neither; they get the 25% loading.
const ANNUAL_PER_HOUR = 4 / 52, PERSONAL_PER_HOUR = 2 / 52;
// Cash-out, https://www.fairwork.gov.au/leave/annual-leave/cashing-out-annual-leave : separate signed written agreement each
// time, at least 4 weeks must remain, award model term caps it at 2 weeks in any 12 months, paid as if the leave were taken.
const DEFAULT_PAYCFG = { cashOutMaxWeeks: 2, cashOutsPer12m: 2, smallBusinessLimit: 15 };
// NES notice, https://www.fairwork.gov.au/ending-employment/notice-and-final-pay/notice-period : up to 1 year 1 week,
// 1-3 years 2 weeks, 3-5 years 3 weeks, over 5 years 4 weeks; plus 1 week if 45 or older with at least 2 years' service.
const noticeWeeksFor = years => years <= 1 ? 1 : years <= 3 ? 2 : years <= 5 ? 3 : 4;
// NES redundancy, https://www.fairwork.gov.au/ending-employment/redundancy/redundancy-pay-and-entitlements : weeks by
// completed years of service; nothing under 1 year; small business employers (fewer than 15 employees, counting associated
// entities) are exempt. Casuals are not entitled.
const REDUNDANCY = [[1, 4], [2, 6], [3, 7], [4, 8], [5, 10], [6, 11], [7, 13], [8, 14], [9, 16], [10, 12]];
const redundancyWeeks = years => { let w = 0; for (const [y, n] of REDUNDANCY) if (years >= y) w = n; return w; };
// STP Phase 2, https://www.ato.gov.au/businesses-and-organisations/hiring-and-paying-your-workers/single-touch-payroll/in-detail/single-touch-payroll-phase-2-employer-reporting-guidelines/stp-phase-2-reporting-quick-reference-guide :
// gross is disaggregated (salary and wages, overtime, allowances by type, paid leave by type, ...). Paid leave types
// C cash out in service, U unused leave on termination, P paid parental, W workers' compensation, A ancillary/defence, O other
// (annual leave taken and its loading, personal leave). Allowance types AD CD KN LD OD QN RD TD. Finalise by 14 July.
const INCOME_TYPES = { SAW: 'Salary and wages', CHP: 'Closely held payees', IAA: 'Inbound assignees to Australia', WHM: 'Working holiday makers', SWP: 'Seasonal worker programme', FEI: 'Foreign employment income', JPD: 'Joint petroleum development area', VOL: 'Voluntary agreement', LAB: 'Labour hire', OSP: 'Other specified payments' };
const LEAVE_TYPES = ['C', 'U', 'P', 'W', 'A', 'O'];
const ALLOWANCE_TYPES = ['AD', 'CD', 'KN', 'LD', 'OD', 'QN', 'RD', 'TD'];
const EMPLOYMENT_BASIS = { 'Full-time': 'F', 'Part-time': 'P', Casual: 'C', Apprentice: 'F' };
// Tax treatment codes are 6 characters: a 2-letter category then 4 option characters (X = none). The categories this
// business uses: RT regular, WH working holiday maker, ND no TFN quoted.
const TT_CATEGORIES = { RT: 'Regular', WH: 'Working holiday maker', ND: 'No TFN quoted' };
const SAMPLE_PAYER = { abn: '51 824 753 556', branch: '001', name: 'RACKVANT Pty Ltd (sample)' };
// PAYG withholding ESTIMATE only (Xero Payroll applies the ATO tax tables from each TFN declaration). Resident rates
// 2026-27: 0 to $18,200 nil, 15% to $45,000 (16% before 1 July 2026), 30% to $135,000, 37% to $190,000, 45% above, plus 2%
// Medicare levy. https://www.ato.gov.au/tax-rates-and-codes/tax-rates-australian-residents
function auTaxYear(annual, date) {
  const low = date >= '2026-07-01' ? 0.15 : 0.16;
  const bands = [[18200, 0], [45000, low], [135000, 0.30], [190000, 0.37], [Infinity, 0.45]];
  let tax = 0, prev = 0; for (const [top, r] of bands) { if (annual > prev) tax += (Math.min(annual, top) - prev) * r; prev = top; }
  return tax + annual * 0.02;
}
// NZ estimates (tax code M), checked against the 1 April 2026 payroll changes summary and ird.govt.nz:
// PAYE 10.5% to $15,600, 17.5% to $53,500, 30% to $78,100, 33% to $180,000, 39% above
// (https://www.ird.govt.nz/income-tax/income-tax-for-individuals/tax-codes-and-tax-rates-for-individuals/tax-rates-for-individuals);
// ACC earners' levy 1.75% from 1 April 2026 (1.67% before) up to $156,641; KiwiSaver default employee rate 3.5% from
// 1 April 2026 (https://www.ird.govt.nz/kiwisaver/kiwisaver-employers); ESCT bands on the employee's annual earnings plus
// employer contributions: 10.5% to $18,720, 17.5% to $64,200, 30% to $93,720, 33% to $216,000, 39% above
// (https://www.ird.govt.nz/kiwisaver/kiwisaver-employers/making-deductions-and-contributions/employer-superannuation-contribution-tax-esct);
// student loan 12% of pay over the repayment threshold, $24,128 a year ($464 a week) for 2026-27, unchanged
// (https://www.ird.govt.nz/student-loans/living-in-new-zealand-with-a-student-loan/repaying-my-student-loan-when-i-earn-salary-or-wages).
function nzPayeYear(annual, date) {
  const bands = [[15600, 0.105], [53500, 0.175], [78100, 0.30], [180000, 0.33], [Infinity, 0.39]];
  let tax = 0, prev = 0; for (const [top, r] of bands) { if (annual > prev) tax += (Math.min(annual, top) - prev) * r; prev = top; }
  const acc = date >= '2026-04-01' ? 0.0175 : 0.0167, accMax = date >= '2026-04-01' ? 156641 : 152790;
  return tax + Math.min(annual, accMax) * acc;
}
const ESCT_BANDS = [[18720, 0.105], [64200, 0.175], [93720, 0.30], [216000, 0.33], [Infinity, 0.39]];
const esctRate = annual => ESCT_BANDS.find(([top]) => annual <= top)[1];
const SL_WEEKLY_THRESHOLD_CENTS = 46400, SL_RATE = 0.12;
const ksEmployeeDefault = date => date >= '2026-04-01' ? 0.035 : 0.03;

// ---------- calendars: public holidays and working days ----------
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return `${y}-${pad2(Math.floor((h + l - 7 * m + 114) / 31))}-${pad2(((h + l - 7 * m + 114) % 31) + 1)}`;
}
const nthMonday = (y, mo, n) => { let d = `${y}-${pad2(mo)}-01`; while (dow(d) !== 1) d = kit.addDays(d, 1); return kit.addDays(d, 7 * (n - 1)); };
// Christmas/Boxing and 1/2 January pairs move to the next working days when they fall on a weekend.
function pairDays(a, out, names) {
  const b = kit.addDays(a, 1);
  if (dow(a) === 6) { out[kit.addDays(a, 2)] = `${names[0]} (observed)`; out[kit.addDays(a, 3)] = `${names[1]} (observed)`; }
  else if (dow(a) === 0) { out[b] = names[1]; out[kit.addDays(a, 2)] = `${names[0]} (observed)`; }
  else { out[a] = names[0]; if (dow(b) === 6) out[kit.addDays(b, 2)] = `${names[1]} (observed)`; else out[b] = names[1]; }
}
const mondayise = (d, name, out) => { out[dow(d) === 6 ? kit.addDays(d, 2) : dow(d) === 0 ? kit.addDays(d, 1) : d] = name; };
// NZ national public holidays (Holidays Act 2003 s44, Mondayised; Matariki dates fixed by the Te Kāhui o Matariki Public
// Holiday Act 2022). https://www.employment.govt.nz/leave-and-holidays/public-holidays/public-holidays-and-anniversary-dates
// Regional anniversary days are not included.
const MATARIKI = { 2024: '2024-06-28', 2025: '2025-06-20', 2026: '2026-07-10', 2027: '2027-06-25', 2028: '2028-07-14', 2029: '2029-07-06', 2030: '2030-06-21' };
const holCache = {};
function nzHolidays(y) {
  if (holCache[`NZ${y}`]) return holCache[`NZ${y}`];
  const out = {}; const e = easter(y);
  pairDays(`${y}-01-01`, out, ["New Year's Day", 'Day after New Year']);
  mondayise(`${y}-02-06`, 'Waitangi Day', out); mondayise(`${y}-04-25`, 'Anzac Day', out);
  out[kit.addDays(e, -2)] = 'Good Friday'; out[kit.addDays(e, 1)] = 'Easter Monday';
  out[nthMonday(y, 6, 1)] = "King's Birthday"; if (MATARIKI[y]) out[MATARIKI[y]] = 'Matariki'; out[nthMonday(y, 10, 4)] = 'Labour Day';
  pairDays(`${y}-12-25`, out, ['Christmas Day', 'Boxing Day']);
  return (holCache[`NZ${y}`] = out);
}
// AU national public holidays only (state days such as Labour Day or the Melbourne Cup are not modelled).
// https://www.fairwork.gov.au/employment-conditions/public-holidays
function auHolidays(y) {
  if (holCache[`AU${y}`]) return holCache[`AU${y}`];
  const out = {}; const e = easter(y);
  mondayise(`${y}-01-01`, "New Year's Day", out); mondayise(`${y}-01-26`, 'Australia Day', out);
  out[kit.addDays(e, -2)] = 'Good Friday'; out[kit.addDays(e, 1)] = 'Easter Monday'; out[`${y}-04-25`] = 'Anzac Day';
  out[nthMonday(y, 6, 2)] = "King's Birthday (most states)"; pairDays(`${y}-12-25`, out, ['Christmas Day', 'Boxing Day']);
  return (holCache[`AU${y}`] = out);
}
const payHoliday = (d, country) => (country === 'NZ' ? nzHolidays : auHolidays)(Number(d.slice(0, 4)))[d] || HOLIDAYS[country]?.[d];
// IRD working days for payday filing exclude weekends, public holidays and 25 December to 15 January.
// https://www.ird.govt.nz/updates/news-folder/2026/end-of-year-closedown-and-payment-dates-over-the-holiday-season
const nzFilingDay = d => dow(d) % 6 !== 0 && !payHoliday(d, 'NZ') && !(d.slice(5) >= '12-25' || d.slice(5) <= '01-15');
// Employment information is due within 2 working days after payday when filed electronically.
// https://www.ird.govt.nz/employing-staff/payday-filing/overview-of-payday-filing
function eiDue(payday) { let d = payday, n = 0; for (let i = 0; n < 2 && i < 60; i++) { d = kit.addDays(d, 1); if (nzFilingDay(d)) n++; } return d; }
const fyOf = d => { const y = Number(d.slice(0, 4)), s = Number(d.slice(5, 7)) >= 7 ? y : y - 1; return { key: `${s}-${pad2((s + 1) % 100)}`, start: `${s}-07-01`, end: `${s + 1}-06-30`, due: `${s + 1}-07-14` }; };
const yearsBetween = (a, b) => (new Date(b + 'T12:00') - new Date(a + 'T12:00')) / (365.25 * 86400000);
const dailyHours = p => (p.hoursPerWeek || 38) / 5;

// ---------- payroll state (lazy so older saved states upgrade) ----------
function pay() {
  const s = P();
  s.leaveLedger ||= []; s.leavePay ||= []; s.finalPays ||= []; s.classifications ||= []; s.stpFinal ||= {}; s.cashOuts ||= [];
  s.payConfig = { ...DEFAULT_PAYCFG, ...(s.payConfig || {}) };
  s.award = { ...DEFAULT_AWARD, ...(s.award || {}) };
  for (const p of s.staff) {
    if (p.incomeType == null) p.incomeType = 'SAW';
    if (p.taxTreatment == null) p.taxTreatment = 'RTXXXX';
    if (p.award === undefined) p.award = p.country === 'AU' && !/owner|admin/i.test(p.role) ? 'MA000010' : 'none';
    if (p.leaveLoading == null) p.leaveLoading = p.country === 'AU' && p.type !== 'Casual' && p.award !== 'none' ? 0.175 : 0;
    p.allowances ||= { firstAid: false, tools: false };
    if (p.studentLoan == null) p.studentLoan = false;
  }
  return s;
}
const awardCfg = () => pay().award;
const awardCovered = p => { if (p.award === undefined) pay(); return p.country === 'AU' && p.award === 'MA000010'; };
const accrues = p => p.type !== 'Casual';

// ---------- PAY-01 leave balances ----------
// AU: a ledger in hours (opening balance, accruals per pay run, deductions for leave taken or cashed out).
// NZ: annual holidays are an entitlement of 4 weeks at each 12-month anniversary (Holidays Act 2003 s16); sick leave is
// 10 days after 6 months and every 12 months after, carrying over to a 20-day maximum (s63, s66).
// https://www.employment.govt.nz/leave-and-holidays/annual-holidays and .../sick-leave
function bucketFor(p, kind) {
  if (/annual/i.test(kind)) return 'annual';
  if (/personal|carer|sick/i.test(kind) && !/compassion/i.test(kind)) return p.country === 'NZ' ? 'sick' : 'personal';
  return null;
}
function nzGrants(p, type, at = kit.today()) {
  if (!p.start || at < p.start) return 0;
  const yrs = yearsBetween(p.start, at);
  if (type === 'annual') return Math.floor(yrs) * 4 * p.hoursPerWeek;
  if (type === 'sick') return yrs >= 0.5 ? Math.floor(yrs - 0.5 + 1) * 10 * dailyHours(p) : 0;
  return 0;
}
function balance(p, type, at = kit.today()) {
  const led = kit.sum(pay().leaveLedger.filter(e => e.staffId === p.id && e.type === type && (e.date || '') <= at), e => e.hours);
  if (p.country === 'NZ') { const b = nzGrants(p, type, at) + led; return type === 'sick' ? Math.min(b, 20 * dailyHours(p)) : b; }
  return led;
}
function balances(p) {
  if (p.country === 'NZ') return [['annual', 'Annual holidays', balance(p, 'annual')], ['sick', 'Sick leave', balance(p, 'sick')]];
  return [['annual', 'Annual leave', balance(p, 'annual')], ['personal', "Personal/carer's leave", balance(p, 'personal')]];
}
function nzNextEntitlement(p, type) {
  if (!p.start) return null;
  const months = type === 'annual' ? 12 : 6;
  const d = new Date(p.start + 'T12:00'); d.setMonth(d.getMonth() + months);
  const first = localDay(d.getTime());
  return first > kit.today() ? first : null;
}
const pendingHours = (p, type, exceptId) => kit.sum(P().leave.filter(l => l.staffId === p.id && l.status === 'pending' && l.id !== exceptId && bucketFor(p, l.kind) === type), l => leaveHours(p, l));
function leaveHours(p, l) { return workDaysBetween(l.from, l.to, p.country).filter(d => !payHoliday(d, p.country)).length * dailyHours(p); }
// Throws a RuleError with a plain-English reason when this request would take a balance below zero.
function checkLeave(p, l, approving) {
  const type = bucketFor(p, l.kind);
  if (!type) return null;
  const label = balances(p).find(b => b[0] === type)?.[1] || type;
  kit.rule(!(p.country === 'AU' && p.type === 'Casual'), `${p.name} is a casual. Casuals do not get paid annual or personal leave under the National Employment Standards; their 25% casual loading is paid instead. Record this as unpaid leave.`);
  const need = leaveHours(p, l);
  const have = balance(p, type) - (approving ? 0 : 0) - pendingHours(p, type, l.id);
  if (p.country === 'NZ' && type === 'annual' && nzNextEntitlement(p, 'annual') && need > have) kit.rule(false, `${p.name} is not entitled to annual holidays until 12 months' continuous employment (${kit.fmtDate(nzNextEntitlement(p, 'annual'))}). Holidays in advance need a written agreement; until then use unpaid leave.`);
  if (p.country === 'NZ' && type === 'sick' && nzNextEntitlement(p, 'sick') && need > have) kit.rule(false, `${p.name} is not entitled to sick leave until 6 months' continuous employment (${kit.fmtDate(nzNextEntitlement(p, 'sick'))}).`);
  kit.rule(need <= have + 1e-6, `Not enough ${label.toLowerCase()}: ${p.name} has ${round2(Math.max(0, have))} h available${pendingHours(p, type, l.id) ? ' after other pending requests' : ''} and this request needs ${round2(need)} h (${workDaysBetween(l.from, l.to, p.country).length} working days × ${round2(dailyHours(p))} h). Balances cannot go negative: shorten the request or take the rest as unpaid leave.`);
  return { type, hours: need };
}
function ledger(staffId, type, hours, why, ref, date = kit.today()) { pay().leaveLedger.push({ id: `LL-${pay().leaveLedger.length + 1}`, staffId, type, hours: round2(hours), why, ref, date }); }
// Paid leave becomes pay items in the pay week it falls in (STP paid leave type O; cash-out C).
function queueLeavePay(p, l, type) {
  const days = workDaysBetween(l.from, l.to, p.country).filter(d => !payHoliday(d, p.country));
  const byWeek = {}; for (const d of days) { const e = periodEnd(d); byWeek[e] = (byWeek[e] || 0) + dailyHours(p); }
  for (const [end, hours] of Object.entries(byWeek)) pay().leavePay.push({ id: `LP-${pay().leavePay.length + 1}`, staffId: p.id, leaveId: l.id, stp: 'O', bucket: type, hours, loading: type === 'annual' ? (p.leaveLoading || 0) : 0, periodEnd: end, status: 'pending', label: type === 'annual' ? (p.country === 'NZ' ? 'Annual holidays' : 'Annual leave') : p.country === 'NZ' ? 'Sick leave' : "Personal/carer's leave" });
}

// ---------- PAY-06 award engine ----------
// One person's week of timesheets -> pay items. Award-covered staff get the MA000010 rules; everyone else is paid
// ordinary hours at their rate and "Overtime" entries at time and a half (the existing behaviour).
function payWeek(p, list, end) {
  const items = [], per = {};
  const add = (code, label, hours, rateCents, tsId, kind, ote) => { const cents = Math.round(hours * rateCents); items.push({ code, label, hours: round2(hours), rateCents: Math.round(rateCents), cents, tsId, kind, ote }); if (tsId) per[tsId] = (per[tsId] || 0) + cents; };
  if (!awardCovered(p)) {
    const r = rates(p, end).base;
    for (const t of list) t.kind === 'Overtime' ? add('OT', 'Overtime (time and a half)', t.hours, r * 1.5, t.id, 'overtime', false) : add('ORD', 'Ordinary Hours', t.hours, r, t.id, 'saw', true);
    return { items, per };
  }
  const A = awardCfg(), base = p.payCents, casual = p.type === 'Casual';
  const ordRate = casual ? base * (1 + A.casualLoading) : base;
  let weekOrd = 0;
  for (const d of [...new Set(list.map(t => t.date))].sort()) {
    const ts = list.filter(t => t.date === d), w = dow(d), hol = payHoliday(d, 'AU');
    if (hol) { for (const t of ts) add('PH', `Public holiday, ${hol} (${A.publicHolidayRate * 100}%)`, t.hours, base * A.publicHolidayRate, t.id, 'overtime', false); }
    else if (w === 0) { for (const t of ts) add('SUN', `Sunday (${A.sundayRate * 100}%)`, t.hours, base * A.sundayRate, t.id, 'overtime', false); }
    else if (w === 6) {
      let used = 0;
      for (const t of ts) { const first = Math.max(0, Math.min(t.hours, A.saturdayFirstHours - used)); used += t.hours; if (first) add('SAT1', `Saturday first ${A.saturdayFirstHours} h (${A.saturdayFirstRate * 100}%)`, first, base * A.saturdayFirstRate, t.id, 'overtime', false); if (t.hours - first > 1e-9) add('SAT2', `Saturday after ${A.saturdayFirstHours} h (${A.saturdayAfterRate * 100}%)`, t.hours - first, base * A.saturdayAfterRate, t.id, 'overtime', false); }
    } else {
      let dayOrd = 0, dayOt = 0;
      for (const t of ts) {
        const ord = t.kind === 'Overtime' ? 0 : Math.max(0, Math.min(t.hours, A.ordinaryDaily - dayOrd, A.ordinaryWeekly - weekOrd));
        const ot = t.hours - ord;
        if (ord) add('ORD', 'Ordinary Hours', ord, ordRate, t.id, 'saw', true);
        if (ot > 1e-9) { const first = Math.max(0, Math.min(ot, A.otFirstHours - dayOt)); dayOt += ot; if (first) add('OT1', `Overtime first ${A.otFirstHours} h (${A.otFirstRate * 100}%)`, first, base * A.otFirstRate, t.id, 'overtime', false); if (ot - first > 1e-9) add('OT2', `Overtime after ${A.otFirstHours} h (${A.otAfterRate * 100}%)`, ot - first, base * A.otAfterRate, t.id, 'overtime', false); }
        dayOrd += ord; weekOrd += ord;
      }
    }
    const worked = kit.sum(ts, t => t.hours);
    if (casual && worked < A.casualMinEngagement) add('MIN', `Casual minimum engagement top-up to ${A.casualMinEngagement} h`, A.casualMinEngagement - worked, ordRate, ts[0].id, 'saw', true);
  }
  if (list.length && p.allowances?.firstAid) add('FA', 'First aid allowance (weekly)', 1, A.firstAidWeeklyCents, null, 'allowance:QN', true);
  if (list.length && p.allowances?.tools) add('TOOL', 'Tool allowance (weekly)', 1, A.toolWeeklyCents, null, 'allowance:TD', true);
  return { items, per };
}
const COUNTED = ['approved', 'exported'];
// Gross pay attributable to one timesheet (penalties and minimum engagement included), used for job labour cost.
function tsPay(t) {
  const p = person(t.staffId); if (!p) return 0;
  const end = periodEnd(t.date);
  const week = P().timesheets.filter(x => x.staffId === t.staffId && periodEnd(x.date) === end && (x.id === t.id || COUNTED.includes(x.status)));
  return payWeek(p, week, end).per[t.id] || 0;
}

// ---------- pay run building blocks ----------
function lineFor(p, ts, leaveItems, end, country, rule) {
  const r = rates(p, end), { items } = payWeek(p, ts, end);
  for (const x of leaveItems) {
    const c = Math.round(x.hours * p.payCents);
    items.push({ code: x.stp === 'C' ? 'CASH' : 'LEAVE', label: `${x.label}${x.stp === 'C' ? ' cashed out (written agreement)' : ' taken'}`, hours: x.hours, rateCents: p.payCents, cents: c, kind: `leave:${x.stp}`, ote: x.stp === 'O', leavePayId: x.id });
    if (x.loading) items.push({ code: 'LOAD', label: `Annual leave loading ${pct(x.loading)}`, hours: 0, rateCents: 0, cents: Math.round(c * x.loading), kind: `leave:${x.stp}`, ote: x.stp === 'O' });
  }
  const sumOf = f => kit.sum(items.filter(f), i => i.cents), hOf = f => kit.sum(items.filter(f), i => i.hours);
  const ordItems = i => i.code === 'ORD';
  const ord = round2(hOf(ordItems)), ot = round2(hOf(i => i.kind === 'overtime'));
  const ordC = sumOf(ordItems), otC = sumOf(i => i.kind === 'overtime');
  const gross = sumOf(() => true), ote = sumOf(i => i.ote);
  const sup = country === 'NZ' ? Math.round(gross * rule.rate) : Math.round(ote * rule.rate);
  const line = { staffId: p.id, name: p.name, type: p.type, ord, ot, ordC, otC, gross, ote, super: sup, rate: awardCovered(p) && p.type === 'Casual' ? Math.round(p.payCents * (1 + awardCfg().casualLoading)) : awardCovered(p) ? p.payCents : r.base, items };
  if (country === 'AU') line.paygw = Math.round(auTaxYear(gross / 100 * 52, end) / 52) * 100;
  else {
    const annual = gross / 100 * 52, ksE = p.ksRate ?? ksEmployeeDefault(end);
    line.paye = Math.round(nzPayeYear(annual, end) / 52 * 100);
    line.ksEmployee = Math.round(gross * ksE); line.ksRateEmployee = ksE;
    line.esctRate = esctRate(annual + annual * rule.rate); line.esct = Math.round(sup * line.esctRate);
    line.studentLoan = p.studentLoan ? Math.max(0, Math.round((gross - SL_WEEKLY_THRESHOLD_CENTS) * SL_RATE)) : 0;
  }
  return line;
}
function lineText(l, country, rule) {
  const extra = l.items.filter(i => i.code !== 'ORD').map(i => `  ${i.label}: ${i.hours && !/allowance|loading/i.test(i.label) ? `${hrs(i.hours)} @ ${money(i.rateCents)} = ` : ''}${money(i.cents)}`).join('\n');
  return `${l.name} (${l.type})${l.ord ? `\n  Ordinary Hours: ${hrs(l.ord)} @ ${money(l.rate)} = ${money(l.ordC)}` : ''}${extra ? `\n${extra}` : ''}\n  Gross: ${money(l.gross)}\n  ${country === 'NZ' ? `KiwiSaver employer contribution ${pct(rule.rate)}: ${money(l.super)} (ESCT applies)` : `Superannuation guarantee ${pct(rule.rate)} of OTE: ${money(l.super)} (overtime excluded)`}` +
    (country === 'NZ' ? `\n  Estimates for checking: PAYE ${money(l.paye)} · KiwiSaver employee ${pct(l.ksRateEmployee)} ${money(l.ksEmployee)} · ESCT ${pct(l.esctRate)} ${money(l.esct)}${l.studentLoan ? ` · student loan ${money(l.studentLoan)}` : ''}` : `\n  PAYG withholding estimate: ${money(l.paygw)}`) +
    (l.accrued ? `\n  Leave accrued: annual ${round2(l.accrued.annual)} h, personal/carer's ${round2(l.accrued.personal)} h` : '');
}
// AU leave accrues on ordinary hours worked plus paid leave taken (not on overtime, cash-outs or casual hours).
function accrueFor(run) {
  if (run.country !== 'AU') return;
  for (const l of run.lines) {
    const p = person(l.staffId); if (!p || !accrues(p)) continue;
    const base = kit.sum(l.items.filter(i => i.code === 'ORD' || i.code === 'LEAVE'), i => i.hours);
    if (!base) continue;
    l.accrued = { annual: base * ANNUAL_PER_HOUR, personal: base * PERSONAL_PER_HOUR };
    ledger(p.id, 'annual', l.accrued.annual, `Accrued in ${run.id} (${round2(base)} ordinary h × 4/52)`, run.id, run.payDate);
    ledger(p.id, 'personal', l.accrued.personal, `Accrued in ${run.id} (${round2(base)} ordinary h × 2/52)`, run.id, run.payDate);
  }
}

// ---------- PAY-04 STP Phase 2 pay event ----------
const abnOk = v => { const d = String(v || '').replace(/\s/g, ''); if (!/^\d{11}$/.test(d)) return false; const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19]; return d.split('').reduce((s, c, i) => s + (Number(c) - (i ? 0 : 1)) * w[i], 0) % 89 === 0; };
function disaggregate(l) {
  const by = f => kit.sum(l.items.filter(f), i => i.cents);
  const allowances = ALLOWANCE_TYPES.map(type => ({ type, amountCents: by(i => i.kind === `allowance:${type}`) })).filter(a => a.amountCents);
  const paidLeave = LEAVE_TYPES.map(type => ({ type, amountCents: by(i => i.kind === `leave:${type}`) })).filter(a => a.amountCents);
  return { grossCents: by(i => i.kind === 'saw'), overtimeCents: by(i => i.kind === 'overtime'), allowances, paidLeave };
}
const totalOf = g => g.grossCents + g.overtimeCents + kit.sum(g.allowances, a => a.amountCents) + kit.sum(g.paidLeave, a => a.amountCents);
function ytdFor(staffId, fy, uptoRun) {
  const runs = pay().payruns.filter(r => r.country === 'AU' && fyOf(r.payDate).key === fy && (r === uptoRun || r.payDate <= uptoRun.payDate));
  const acc = { grossCents: 0, overtimeCents: 0, allowances: {}, paidLeave: {}, paygwCents: 0, superCents: 0, oteCents: 0 };
  for (const r of runs) for (const l of r.lines.filter(x => x.staffId === staffId)) {
    const g = disaggregate(l);
    acc.grossCents += g.grossCents; acc.overtimeCents += g.overtimeCents; acc.paygwCents += l.paygw || 0; acc.superCents += l.super; acc.oteCents += l.ote;
    for (const a of g.allowances) acc.allowances[a.type] = (acc.allowances[a.type] || 0) + a.amountCents;
    for (const a of g.paidLeave) acc.paidLeave[a.type] = (acc.paidLeave[a.type] || 0) + a.amountCents;
  }
  return { grossCents: acc.grossCents, overtimeCents: acc.overtimeCents, allowances: Object.entries(acc.allowances).map(([type, amountCents]) => ({ type, amountCents })), paidLeave: Object.entries(acc.paidLeave).map(([type, amountCents]) => ({ type, amountCents })), paygwCents: acc.paygwCents, superLiabilityCents: acc.superCents, oteCents: acc.oteCents };
}
function payee(p, extra = {}) { return { payeeId: p.id, name: p.name, employmentBasis: EMPLOYMENT_BASIS[p.type] || 'F', incomeType: p.incomeType, taxTreatment: p.taxTreatment, startDate: p.start, ...extra }; }
function buildPayEvent(run) {
  const fy = fyOf(run.payDate).key;
  return {
    event: 'PAYEVNT', stpPhase: 2, simulated: true, payer: { ...SAMPLE_PAYER }, runId: run.id, payDate: run.payDate, periodStart: run.periodStart, periodEnd: run.periodEnd, financialYear: fy, finalisation: false,
    payees: run.lines.map(l => { const p = person(l.staffId); return payee(p, { period: { ...disaggregate(l), paygwCents: l.paygw || 0, superLiabilityCents: l.super, oteCents: l.ote }, ytd: ytdFor(p.id, fy, run) }); }),
  };
}
// Schema check: returns a list of plain-English problems. An empty list means the event can be lodged.
function validateStp(ev) {
  const errs = [];
  const isCents = v => Number.isInteger(v) && v >= 0;
  if (!ev || typeof ev !== 'object') return ['Pay event is missing.'];
  if (ev.event !== 'PAYEVNT') errs.push('event must be PAYEVNT.');
  if (ev.stpPhase !== 2) errs.push('stpPhase must be 2.');
  if (!ev.payer || !abnOk(ev.payer.abn)) errs.push('Payer ABN is missing or fails the checksum.');
  if (!ev.payer?.branch || !/^\d{3}$/.test(ev.payer.branch)) errs.push('Payer branch must be 3 digits (e.g. 001).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.payDate || '')) errs.push('Pay date is missing or not a date.');
  if (!/^\d{4}-\d{2}$/.test(ev.financialYear || '') || (ev.payDate && fyOf(ev.payDate).key !== ev.financialYear)) errs.push('Financial year is missing or does not match the pay date.');
  if (typeof ev.finalisation !== 'boolean') errs.push('finalisation must be true or false.');
  if (!Array.isArray(ev.payees) || !ev.payees.length) { errs.push('At least one payee is required.'); return errs; }
  for (const x of ev.payees) {
    const who = x?.name || x?.payeeId || 'a payee';
    if (!x?.payeeId) errs.push(`${who}: payee ID is missing.`);
    if (!x?.name) errs.push(`${who}: name is missing.`);
    if (!['F', 'P', 'C', 'L', 'V', 'D', 'N'].includes(x?.employmentBasis)) errs.push(`${who}: employment basis must be F, P, C, L, V, D or N.`);
    if (!INCOME_TYPES[x?.incomeType]) errs.push(`${who}: income type "${x?.incomeType ?? ''}" is not one of ${Object.keys(INCOME_TYPES).join(', ')}.`);
    const tt = String(x?.taxTreatment ?? '');
    if (!/^[A-Z]{2}[A-Z0-9]{4}$/.test(tt) || !TT_CATEGORIES[tt.slice(0, 2)]) errs.push(`${who}: tax treatment code "${tt}" must be 6 characters starting with ${Object.keys(TT_CATEGORIES).join(', ')} (e.g. RTXXXX).`);
    else if ((x.incomeType === 'WHM') !== (tt.slice(0, 2) === 'WH')) errs.push(`${who}: income type ${x.incomeType} does not match tax treatment ${tt} (working holiday makers use WHM with a WH code, and only they do).`);
    for (const [k, g] of [['period', x?.period], ['ytd', x?.ytd]]) {
      if (!g) { if (k === 'period' && ev.finalisation) continue; errs.push(`${who}: ${k} amounts are missing.`); continue; }
      for (const f of ['grossCents', 'overtimeCents', 'paygwCents', 'superLiabilityCents']) if (!isCents(g[f])) errs.push(`${who}: ${k}.${f} must be whole cents, zero or more.`);
      for (const a of g.allowances || []) if (!ALLOWANCE_TYPES.includes(a.type) || !isCents(a.amountCents)) errs.push(`${who}: ${k} allowance type "${a.type}" is not valid.`);
      for (const a of g.paidLeave || []) if (!LEAVE_TYPES.includes(a.type) || !isCents(a.amountCents)) errs.push(`${who}: ${k} paid leave type "${a.type}" is not valid.`);
      if (!Array.isArray(g.allowances) || !Array.isArray(g.paidLeave)) errs.push(`${who}: ${k} allowances and paid leave must be lists.`);
    }
    if (x?.period && x?.ytd && isCents(x.period.grossCents) && isCents(x.ytd.grossCents) && x.ytd.grossCents < x.period.grossCents) errs.push(`${who}: year-to-date gross is less than this pay.`);
  }
  return errs;
}
function buildFinalisation(fy) {
  const runs = pay().payruns.filter(r => r.country === 'AU' && fyOf(r.payDate).key === fy).sort((a, b) => a.payDate.localeCompare(b.payDate));
  const last = runs.at(-1);
  const ids = [...new Set(runs.flatMap(r => r.lines.map(l => l.staffId)))];
  return { event: 'PAYEVNT', stpPhase: 2, simulated: true, payer: { ...SAMPLE_PAYER }, runId: `FIN-${fy}`, payDate: last?.payDate, financialYear: fy, finalisation: true, payees: ids.map(id => payee(person(id), { ytd: ytdFor(id, fy, last), finalised: true })) };
}

// ---------- PAY-05 NZ employment information ----------
function eiFor(run) {
  return { payday: run.payDate, due: eiDue(run.payDate), status: 'to file', lines: run.lines.map(l => ({ staffId: l.staffId, name: l.name, irdNumber: 'held in Xero Payroll', taxCode: person(l.staffId)?.studentLoan ? 'M SL' : 'M', grossCents: l.gross, payeCents: l.paye, studentLoanCents: l.studentLoan, ksEmployeeCents: l.ksEmployee, ksEmployerCents: l.super, esctCents: l.esct, esctRate: l.esctRate })) };
}
const eiOverdue = r => r.ei && r.ei.status !== 'filed' && kit.today() > r.ei.due;

// ---------- PAY-03 termination ----------
function headcount() { return P().staff.filter(p => p.status !== 'inactive' && !p.leaving).length; }
function nzGrossSinceStart(p) { return (p.earningsBeforeCents || 0) + kit.sum(P().payruns.filter(r => r.country === 'NZ'), r => kit.sum(r.lines.filter(l => l.staffId === p.id), l => l.gross)); }
function holidayPaidSoFar(p) { return kit.sum(P().payruns, r => kit.sum(r.lines.filter(l => l.staffId === p.id), l => kit.sum(l.items.filter(i => i.code === 'LEAVE' && /annual/i.test(i.label)), i => i.cents))); }
function terminationCalc(p, v) {
  const last = v.lastDay, years = yearsBetween(p.start, last), casual = p.type === 'Casual', lines = [], notes = [];
  const rate = p.payCents, wk = p.hoursPerWeek;
  const add = (label, cents, stp, note = '') => lines.push({ label, cents: Math.round(cents), stp, note });
  if (p.country === 'NZ') {
    // Holidays Act 2003 s23 and s25: under 12 months, 8% of gross earnings less holiday pay already paid; otherwise
    // unused entitlement at the greater of ordinary or average weekly pay plus 8% since the last anniversary.
    // https://www.employment.govt.nz/leave-and-holidays/annual-holidays/calculating-annual-holiday-pay/annual-holidays-when-employment-ends
    const gross = nzGrossSinceStart(p);
    if (years < 1) { const paid = holidayPaidSoFar(p); add(`Holiday pay: 8% of gross earnings ${money(gross)} since ${kit.fmtDate(p.start)}${paid ? ` less ${money(paid)} already paid` : ''}`, Math.max(0, gross * 0.08 - paid), 'holiday-pay', 'Under 12 months: paid as 8% of gross earnings (Holidays Act 2003 s23).'); }
    else { const owed = Math.max(0, balance(p, 'annual')); add(`Annual holidays owed: ${round2(owed)} h × ${money(rate)}`, owed * rate, 'holiday-pay'); const since = gross * (years % 1); add('8% of gross earnings since the last anniversary', since * 0.08, 'holiday-pay'); }
    add(`Notice: ${v.noticeWeeks} week(s) as the employment agreement says${v.notice === 'paid' ? ', paid in lieu' : ', worked'}`, v.notice === 'paid' ? v.noticeWeeks * wk * rate : 0, 'notice');
    add(`Sick leave balance ${round2(balance(p, 'sick'))} h: not paid out`, 0, 'none', 'Sick leave is not paid out when employment ends (Holidays Act 2003).');
    return { lines, notes, years, total: kit.sum(lines, l => l.cents) };
  }
  // AU (National Employment Standards)
  const employer = ['redundancy', 'dismissal'].includes(v.reason);
  let nw = 0;
  if (casual) notes.push('Casual employees are not entitled to NES notice or redundancy pay.');
  else if (v.reason === 'misconduct') notes.push('Serious misconduct: no notice is required (Fair Work Act s123(1)(b)).');
  else if (employer) { nw = noticeWeeksFor(years) + (v.over45 && years >= 2 ? 1 : 0); notes.push(`NES notice: ${noticeWeeksFor(years)} week(s) for ${round2(years)} years' service${v.over45 && years >= 2 ? ' + 1 week because the employee is 45 or older with at least 2 years\' service' : ''}.`); }
  else notes.push('Resignation: the employee gives notice; check the award or contract for how much.');
  if (nw) add(`Notice: ${nw} week(s)${v.notice === 'paid' ? ' paid in lieu' : ' worked (paid in the normal pay runs)'}`, v.notice === 'paid' ? nw * wk * rate : 0, 'notice');
  const al = Math.max(0, balance(p, 'annual'));
  if (!casual) {
    add(`Unused annual leave: ${round2(al)} h × ${money(rate)}`, al * rate, 'U');
    const loadOk = p.leaveLoading && (p.award === 'none' ? false : awardCfg().loadingOnTermination);
    if (loadOk) add(`Annual leave loading ${pct(p.leaveLoading)} on unused leave (the award pays it on termination)`, al * rate * p.leaveLoading, 'U');
    else if (p.leaveLoading) notes.push('Leave loading is not paid on termination for this employee (award setting).');
    add(`Personal/carer's leave ${round2(Math.max(0, balance(p, 'personal')))} h: not paid out`, 0, 'none', 'Personal/carer\'s leave is not paid out at termination (NES).');
  }
  if (v.reason === 'redundancy' && !casual) {
    const n = headcount() + Number(v.associated || 0);
    if (n < P().payConfig.smallBusinessLimit) notes.push(`Small business exemption: ${n} employee(s) including associated entities, under ${P().payConfig.smallBusinessLimit}, so NES redundancy pay does not apply (Fair Work Act s121(1)(b)).`);
    else { const rw = redundancyWeeks(Math.floor(years + 1e-9)); add(`Redundancy pay: ${rw} week(s) for ${Math.floor(years)} completed year(s) of service`, rw * wk * rate, 'redundancy', rw ? '' : 'Under 1 year of service: nil.'); if (!rw) notes.push('Under 1 year of service: no redundancy pay.'); }
  }
  return { lines, notes, years, total: kit.sum(lines, l => l.cents), employer, noticeWeeks: nw };
}

// ---------- PAY-07 contractor or employee ----------
// Australia: the Fair Work Act s15AA (from 26 Aug 2024) looks at the real substance and practical reality of the whole
// relationship; sham contracting is prohibited by ss 357-359.
// https://www.fairwork.gov.au/find-help-for/independent-contractors/independent-contractors/employee-or-independent-contractor
// https://www.fairwork.gov.au/find-help-for/independent-contractors/sham-contracting
// Super: a contractor paid mainly for their labour is an employee for super guarantee purposes (SGAA s12(3)).
// https://www.ato.gov.au/businesses-and-organisations/super-for-employers/working-out-if-you-have-to-pay-super/contractors
// New Zealand: Employment Relations Act 2000 s6, the real nature of the relationship.
// https://www.employment.govt.nz/starting-employment/who-is-an-employee/contractors-vs-employees
const CLASSIFY_Q = [
  ['control', 'We decide how, when and where the work is done', 2, true],
  ['tools', 'They supply their own tools, equipment and vehicle', 1, false],
  ['insurance', 'They hold their own public liability insurance', 1, false],
  ['abn', 'They have an ABN (or NZBN) and invoice us', 1, false],
  ['results', 'They are paid for a result (a quoted job), not by the hour', 2, false],
  ['delegate', 'They can send someone else or subcontract the work', 2, false],
  ['defects', 'They fix their own defective work at their own cost', 1, false],
  ['exclusive', 'They work only for us', 1, true],
  ['uniform', 'They wear our uniform and are presented as part of our team', 1, true],
  ['labour', 'The contract is wholly or mainly for their labour (not materials, plant or a business outcome)', 0, true],
];
function classify(answers = {}) {
  const yes = k => answers[k] === true || answers[k] === 'yes' || answers[k] === 'on';
  let score = 0; const reasons = [];
  for (const [k, q, w, employeeIfYes] of CLASSIFY_Q) { if (!w) continue; const pointsToEmployee = employeeIfYes ? yes(k) : !yes(k); if (pointsToEmployee) { score += w; reasons.push(`${employeeIfYes ? '' : 'Not: '}${q}`); } }
  const risk = score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
  const superApplies = yes('labour');
  const warnings = [];
  if (risk !== 'low') warnings.push('Sham contracting warning: it is unlawful to call an employee a contractor, to mislead someone about it, or to dismiss an employee to re-engage them as a contractor (Fair Work Act ss 357–359; penalties apply to the business and the people involved).');
  if (superApplies) warnings.push('Super applies: a contractor paid wholly or principally for their labour is treated as an employee for the super guarantee. Pay 12% super on the labour part of their invoices (SGAA s12(3)).');
  if (risk === 'high') warnings.push('Do not engage as a contractor. Offer employment (with a contract, Fair Work Information Statement, super and leave) or change the arrangement so it is genuinely a business-to-business contract.');
  return { score, risk, verdict: risk === 'high' ? 'Likely an employee' : risk === 'medium' ? 'Mixed: get advice before engaging' : 'Likely a genuine contractor', superApplies, warnings, reasons };
}

// ---------- payroll views ----------
const toneFor = risk => ({ high: 'red', medium: 'amber', low: 'green' }[risk]);
function balancesHtml(p) {
  if (p.country === 'AU' && p.type === 'Casual') return '<p class="small muted" data-balances="casual">Casual: no paid annual or personal leave accrues. A 25% casual loading is paid on every ordinary hour instead.</p>';
  return `<ul class="list" data-balances="${esc(p.id)}">${balances(p).map(([k, label, h]) => { const next = p.country === 'NZ' ? nzNextEntitlement(p, k) : null; return `<li data-bal="${k}"><span><b>${esc(label)}</b><br><span class="small muted">${next ? `entitled from ${kit.fmtDate(next)}` : p.country === 'NZ' ? (k === 'annual' ? '4 weeks at each 12-month anniversary' : '10 days a year after 6 months, up to 20 days') : k === 'annual' ? '4 weeks a year, accrued per pay run (4/52 of ordinary hours)' : '10 days a year, accrued per pay run (2/52 of ordinary hours)'}</span></span><b data-hours="${round2(h)}">${round2(h)} h</b></li>`; }).join('')}</ul>`;
}
function payrollCard(p) {
  const mgr = isManager(); if (!mgr) return '';
  const award = p.award === 'MA000010' ? 'Manufacturing Award (MA000010)' : p.award === 'annualised' ? 'Annualised wage arrangement (MA000010 cl 28)' : 'Award free / not modelled';
  const fp = P().finalPays.find(f => f.staffId === p.id);
  return `<div class="grid g2 mt" id="ppl-pay"><div class="card"><div class="between"><h3>Leave balances</h3>${p.country === 'AU' && p.type !== 'Casual' ? kit.btn('leave-cashout', 'Cash out leave', 'small', `data-id="${p.id}"`) : ''}</div>${balancesHtml(p)}${p.leaveLoading ? `<p class="small muted">Annual leave loading ${pct(p.leaveLoading)} is paid with annual leave.</p>` : ''}</div>
  <div class="card"><div class="between"><h3>Payroll settings</h3><span>${kit.btn('ppl-payset', 'Edit', 'small', `data-id="${p.id}"`)} ${p.status !== 'inactive' ? kit.btn('ppl-terminate', 'End employment', 'small danger', `data-id="${p.id}"`) : ''}</span></div><dl class="kv"><dt>Award</dt><dd>${esc(award)}</dd>${p.country === 'AU' ? `<dt>STP income type</dt><dd>${esc(p.incomeType)} · ${esc(INCOME_TYPES[p.incomeType] || 'unknown')}</dd><dt>Tax treatment</dt><dd>${esc(p.taxTreatment)}</dd><dt>Leave loading</dt><dd>${p.leaveLoading ? pct(p.leaveLoading) : 'none'}</dd><dt>Allowances</dt><dd>${[p.allowances.firstAid && 'first aid', p.allowances.tools && 'tools'].filter(Boolean).join(', ') || 'none'}</dd>` : `<dt>Tax code</dt><dd>${p.studentLoan ? 'M SL (student loan)' : 'M'}</dd><dt>KiwiSaver employee</dt><dd>${pct(p.ksRate ?? ksEmployeeDefault(kit.today()))}</dd>`}</dl>${fp ? `<div class="gate warn" data-finalpay="${esc(fp.id)}"><b>Employment ends ${kit.fmtDate(fp.lastDay)}</b><p>Final pay draft ${esc(fp.id)}: ${money(fp.total)} gross. <a href="#/payroll">Payroll</a></p></div>` : ''}</div></div>`;
}
function vPayroll() {
  const ui = U(); pay();
  const runs = P().payruns;
  const au = runs.filter(r => r.country === 'AU'), nz = runs.filter(r => r.country === 'NZ');
  const toLodge = au.filter(r => r.stpStatus !== 'lodged'), overdue = nz.filter(eiOverdue);
  const fys = [...new Set(au.map(r => fyOf(r.payDate).key))].sort().reverse();
  const stpRow = r => { const errs = r.stpStatus === 'lodged' ? [] : validateStp(buildPayEvent(r)); const st = r.stpStatus === 'lodged' ? ['Lodged (simulated)', 'green'] : errs.length ? ['Fails validation', 'red'] : ['Ready to lodge', 'blue']; return `<tr data-run="${esc(r.id)}"><td><b>${esc(r.id)}</b><br><span class="small muted">week ending ${kit.fmtDate(r.periodEnd)}</span></td><td>${kit.fmtDate(r.payDate)}</td><td>${esc(fyOf(r.payDate).key)}</td><td class="num">${money(r.gross)}</td><td>${r.lines.length}</td><td>${ui.status(st[0], st[1])}${errs.length && r.stpStatus !== 'lodged' ? `<div class="small" data-stp-errors="${esc(r.id)}">${errs.slice(0, 3).map(e => `<div class="red">${esc(e)}</div>`).join('')}</div>` : ''}</td><td>${r.stpStatus !== 'lodged' ? kit.btn('stp-lodge', 'Lodge via Xero Payroll', 'small primary', `data-id="${esc(r.id)}"`) : ''} ${kit.btn('stp-view', 'View JSON', 'small', `data-id="${esc(r.id)}"`)}</td></tr>`; };
  const eiRow = r => `<tr data-ei="${esc(r.id)}"><td><b>${esc(r.id)}</b></td><td>${kit.fmtDate(r.ei.payday)}</td><td data-due="${esc(r.ei.due)}">${kit.fmtDate(r.ei.due)}</td><td class="small">${r.ei.lines.map(l => `${esc(l.name)}: gross ${money(l.grossCents)}, PAYE ${money(l.payeCents)}, KiwiSaver ${money(l.ksEmployeeCents)} + ${money(l.ksEmployerCents)}, ESCT ${money(l.esctCents)}${l.studentLoanCents ? `, SL ${money(l.studentLoanCents)}` : ''}`).join('<br>')}</td><td>${r.ei.status === 'filed' ? ui.status('Filed (simulated)', 'green') : eiOverdue(r) ? ui.status('Overdue', 'red') : ui.status('Due', 'amber')}</td><td>${r.ei.status !== 'filed' ? kit.btn('ei-file', 'File with IR via Xero', 'small primary', `data-id="${esc(r.id)}"`) : ''}</td></tr>`;
  const fins = Object.entries(P().stpFinal);
  return ui.pageHead('Payroll & STP', 'Pay runs come from approved timesheets and approved leave. Australian pay runs report to the ATO through Single Touch Payroll Phase 2; New Zealand pay runs file employment information with Inland Revenue. Lodging is simulated through the Xero Payroll outbox.', kit.btn('ts-payroll', 'Create pay runs', 'primary'), `<a class="btn" href="#/award">Award rules</a><a class="btn" href="#/contractors">Contractor check</a>`) +
  ui.kpis([
    { label: 'Pay runs', value: String(runs.length), sub: `${au.length} Australia · ${nz.length} New Zealand`, icon: 'dollar', tone: 'blue' },
    { label: 'STP pay events to lodge', value: String(toLodge.length), sub: `${au.length - toLodge.length} lodged`, icon: 'doc', tone: toLodge.length ? 'amber' : 'green' },
    { label: 'NZ filings overdue', value: String(overdue.length), sub: `${nz.filter(r => r.ei?.status !== 'filed').length} not yet filed`, icon: 'clock', tone: overdue.length ? 'red' : 'green' },
    { label: 'Final pays drafted', value: String(P().finalPays.length), sub: 'termination wizard', icon: 'users', tone: 'blue' },
  ]) +
  `<section class="card mt" id="stp-runs"><h3>Australia: Single Touch Payroll Phase 2</h3><p class="small muted">Each pay event disaggregates gross into salary and wages, overtime, allowances by type and paid leave by type, with income type, tax treatment code and year-to-date figures. It is checked against the schema before it can be lodged.</p><div class="table-wrap"><table><thead><tr><th>Pay run</th><th>Pay date</th><th>Year</th><th>Gross</th><th>Payees</th><th>STP</th><th></th></tr></thead><tbody>${au.map(stpRow).join('') || '<tr><td colspan="7" class="muted">No Australian pay runs yet.</td></tr>'}</tbody></table></div>
  <div class="between mt"><div><b>Year-end finalisation</b><p class="small muted">Finalise each financial year by 14 July so employees' income statements are "tax ready".</p>${fins.map(([fy, f]) => `<div data-final="${esc(fy)}">${esc(fy)}: finalised ${kit.fmtDateTime(f.at)} · due ${kit.fmtDate(f.due)} ${f.late ? ui.status('Late', 'red') : ui.status('On time', 'green')}</div>`).join('')}</div>${fys.length ? `<span><select id="stp-fy" aria-label="Financial year to finalise">${fys.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select> ${kit.btn('stp-finalise', 'Finalise year', '')}</span>` : ''}</div></section>
  <section class="card mt" id="nz-ei"><h3>New Zealand: payday filing</h3><p class="small muted">Employment information is due within 2 working days after each payday (weekends, NZ public holidays and 25 December to 15 January do not count). Amounts are estimates for checking; Xero Payroll calculates the real figures.</p><div class="table-wrap"><table><thead><tr><th>Pay run</th><th>Payday</th><th>Due</th><th>PAYE, KiwiSaver, ESCT, student loan</th><th>Status</th><th></th></tr></thead><tbody>${nz.map(eiRow).join('') || '<tr><td colspan="6" class="muted">No New Zealand pay runs yet.</td></tr>'}</tbody></table></div></section>
  <section class="card mt" id="final-pays"><h3>Final pay drafts</h3><ul class="list">${P().finalPays.map(f => `<li data-finalpay="${esc(f.id)}"><span><b>${esc(f.id)}</b> · ${esc(f.name)} · last day ${kit.fmtDate(f.lastDay)}<br><span class="small muted">${f.lines.map(l => `${esc(l.label)}: ${money(l.cents)}`).join(' · ')}</span></span><b>${money(f.total)}</b></li>`).join('') || '<li class="muted">None. End someone\'s employment from their team page.</li>'}</ul></section>
  <section class="card mt"><h3>Leave balances</h3><div class="table-wrap"><table><thead><tr><th>Person</th><th>Country</th><th>Annual</th><th>Personal / sick</th></tr></thead><tbody>${P().staff.filter(p => p.status !== 'inactive').map(p => { const b = balances(p); return `<tr data-balrow="${esc(p.id)}"><td>${personLink(p)}</td><td>${p.country}</td><td>${p.country === 'AU' && p.type === 'Casual' ? 'casual: loading instead' : `${round2(b[0][2])} h`}</td><td>${p.country === 'AU' && p.type === 'Casual' ? '—' : `${round2(b[1][2])} h`}</td></tr>`; }).join('')}</tbody></table></div></section>`;
}
function vAward() {
  const ui = U(), A = awardCfg(), owner = isManager();
  const fmt = (k, unit) => unit === '$' ? money(A[k]) : unit === '%' ? pct(A[k]) : unit === '×' ? `${Math.round(A[k] * 1000) / 10}%` : `${A[k]} h`;
  const covered = P().staff.filter(awardCovered);
  return ui.pageHead('Award rules', `Rules applied from timesheets into pay runs and job labour cost for award-covered staff. Modelled on the ${esc(A.name)} [${esc(A.code)}]. Allowance amounts are sample values: update them each 1 July from the Fair Work pay guide.`, owner ? kit.btn('award-edit', 'Edit rules', 'primary') : '') +
  `<div class="grid g2"><section class="card" id="award-rules"><h3>Rates and thresholds</h3><div class="table-wrap"><table><thead><tr><th>Rule</th><th>Value</th><th>Award clause</th></tr></thead><tbody>${AWARD_FIELDS.map(([k, label, unit, cl]) => `<tr data-rule="${k}"><td>${esc(label)}</td><td><b>${fmt(k, unit)}</b></td><td class="small">${esc(cl)}</td></tr>`).join('')}<tr><td>Leave loading paid on termination</td><td><b>${A.loadingOnTermination ? 'yes' : 'no'}</b></td><td class="small">cl 34 (check)</td></tr></tbody></table></div><p class="small muted">Source: <a href="https://awards.fairwork.gov.au/MA000010.html" target="_blank" rel="noopener">awards.fairwork.gov.au/MA000010</a>. Saturday and Sunday work for day workers is overtime; public holidays use the public holiday rate. Overtime, weekend and public holiday penalties are not ordinary time earnings for super.</p></section>
  <section class="card"><h3>Who it applies to</h3><ul class="list">${P().staff.filter(p => p.country === 'AU').map(p => `<li><span>${personLink(p)}<br><span class="small muted">${esc(p.type)} · ${p.award === 'MA000010' ? 'award rules apply' : p.award === 'annualised' ? 'annualised wage arrangement (cl 28): reconcile each year' : 'award free / not modelled'}</span></span>${ui.status(p.award === 'MA000010' ? 'Award' : p.award === 'annualised' ? 'Annualised' : 'Not covered', p.award === 'MA000010' ? 'blue' : 'grey')}</li>`).join('')}</ul><p class="small muted">${covered.length} people on award rules. New Zealand has no modern awards; NZ staff are paid under their employment agreement.</p></section></div>
  <section class="card mt" id="cashout-rules"><div class="between"><h3>Leave cash-out settings</h3>${owner ? kit.btn('paycfg-edit', 'Edit', 'small') : ''}</div><p>At most <b data-cfg="weeks">${P().payConfig.cashOutMaxWeeks} week(s)</b> and <b data-cfg="count">${P().payConfig.cashOutsPer12m} cash-out(s)</b> in any 12 months, each under its own signed written agreement, leaving at least 4 weeks of annual leave. <a href="https://www.fairwork.gov.au/leave/annual-leave/cashing-out-annual-leave" target="_blank" rel="noopener">Fair Work: cashing out annual leave</a></p></section>`;
}
function vContractors() {
  const ui = U(), list = [...pay().classifications].reverse(), mgr = isManager();
  return ui.pageHead('Contractor check', 'Before anyone is engaged as a contractor or subcontractor, answer the classification questions. A high-risk result blocks engagement; contractors paid mainly for their labour are flagged for super.', mgr ? kit.btn('ctr-classify', 'New classification check', 'primary') : '', mgr ? kit.btn('ctr-engage', 'Engage a contractor') : '') +
  ui.kpis([
    { label: 'Classification checks', value: String(list.length), sub: `${list.filter(c => c.engagedAs).length} engaged`, icon: 'clipboard', tone: 'blue' },
    { label: 'Likely employees', value: String(list.filter(c => c.result.risk === 'high').length), sub: 'blocked from contractor engagement', icon: 'alert', tone: 'red' },
    { label: 'Mixed results', value: String(list.filter(c => c.result.risk === 'medium').length), sub: 'need recorded advice', icon: 'shield', tone: 'amber' },
    { label: 'Super applies', value: String(list.filter(c => c.result.superApplies).length), sub: 'paid mainly for labour', icon: 'percent', tone: 'blue' },
  ]) +
  `<div class="gate warn mt"><b>Sham contracting</b><p>It is unlawful to misrepresent employment as an independent contracting arrangement (Fair Work Act ss 357–359). In New Zealand the Employment Relations Authority looks at the real nature of the relationship (ERA 2000 s6). When in doubt, get advice. <a href="https://www.fairwork.gov.au/find-help-for/independent-contractors/sham-contracting" target="_blank" rel="noopener">Fair Work: sham contracting</a></p></div>` +
  `<section class="card mt" id="ctr-list"><h3>Classification checks</h3><ul class="list">${list.map(c => `<li data-classification="${esc(c.id)}"><span><b>${esc(c.id)} · ${esc(c.name)}</b> ${ui.status(c.result.verdict, toneFor(c.result.risk))}${c.result.superApplies ? ` ${ui.status('Super applies', 'amber')}` : ''}${c.engagedAs ? ` ${ui.status(`Engaged as ${c.engagedAs}`, 'green')}` : ''}<br><span class="small muted">${kit.fmtDate(c.date)} · score ${c.result.score} · ${esc(c.result.reasons.join('; ') || 'no employee indicators')}</span>${c.result.warnings.map(w => `<div class="small" data-warning>${esc(w)}</div>`).join('')}</span></li>`).join('') || '<li class="muted">No checks yet.</li>'}</ul></section>`;
}

function install(k) {
  kit = k;
  const { V, A } = kit;
  kit.api.people = { staff: staffList, isAvailable: (id, d, opts) => isAvailable(id, d, opts), qualified, freeSlots, labourCents, assign: (jobId, staffId, date, start, hours) => assign(jobId, staffId, date, start, hours), reschedule: (jobId, staffId, date, start, hours, reason) => assign(jobId, staffId, date, start, hours, { reason }), jobHours: jobId => jobHours(kit.job(jobId)), travelMins: (fromSiteId, toSiteId) => travelMins(siteRegion(kit.site(fromSiteId)), siteRegion(kit.site(toSiteId))), payRate: (country, date) => ({ ...rateOn(country, date) }),
    // PAY-01..07
    classify, validateStp, buildPayEvent: runId => { const r = P()?.payruns.find(x => x.id === runId); return r ? buildPayEvent(r) : null; }, leaveBalance: (staffId, type) => { const p = person(staffId); return p ? round2(balance(p, type)) : null; }, eiDue, termination: (staffId, v) => { const p = person(staffId); return p ? terminationCalc(p, v) : null; } };
  if (kit.ROLES.inspector) kit.ROLES.inspector.home = 'today';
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
  table.dispatch .evrow{display:flex;gap:3px;align-items:flex-start}table.dispatch .evrow .ev{flex:1}
  table.dispatch .dmove{padding:2px 5px;font-size:10px;margin-top:2px}
  .whs-guide{border:1px solid var(--line,#dde3ea);border-radius:6px;padding:10px 12px;display:grid;gap:10px}.whs-guide legend{font-weight:700;padding:0 4px}
  .today{max-width:640px}
  .today .tcard{background:#fff;border:1px solid var(--line,#dde3ea);border-radius:10px;padding:14px;margin-bottom:12px;overflow-wrap:anywhere}
  .today .tcard h3{margin:4px 0 2px;font-size:17px}.today .ttime{display:flex;justify-content:space-between;align-items:center;font-size:16px}
  .today .taddr{margin:0 0 8px}.today .tlinks,.today .tbtns{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}
  .today .tlinks .btn,.today .tbtns .btn{min-height:44px;display:inline-flex;align-items:center;justify-content:center;flex:1 1 140px}
  .today .tsteps{list-style:none;padding:0;margin:8px 0;display:grid;gap:4px}.today .tsteps .ok{color:var(--green,#1d7a46)}.today .tsteps .todo{color:#9a5b00}
  @media(max-width:600px){.today .head{align-items:flex-start}.today .head .actions{width:100%}.today .head .actions .btn{flex:1}}
  </style>`);

  V.team = vTeam; V.person = vPerson; V.orgchart = vOrg; V.timesheets = vTimesheets; V.leave = vLeave; V.licences = vLicences;
  V.training = vTraining; V.whs = vWhs; V.dispatch = id => /^\d{4}-\d{2}-\d{2}$/.test(id || '') ? vDay(id) : id === 'day' ? vDay(defaultDay()) : vDispatch(); V.technicians = vTechnicians; V.permissions = vPermissions; V.growthplan = vGrowth; V.me = vMe;
  V.today = vToday; V.payrules = vPayRules;
  V.payroll = vPayroll; V.award = vAward; V.contractors = vContractors;
  const personView = V.person;
  V.person = id => { const html = personView(id); const p = person(id); if (!p || !P()) return html; pay(); return html + payrollCard(p); };
  const leaveView = V.leave;
  V.leave = id => { pay(); const mine = me(); const list = isManager() ? P().staff.filter(p => p.status !== 'inactive') : [mine].filter(Boolean); return leaveView(id) + `<section class="card mt" id="leave-balances"><h3>Leave balances</h3><div class="grid g3">${list.map(p => `<div><b>${personLink(p)}</b> <span class="small muted">${esc(p.type)} · ${p.country}</span>${balancesHtml(p)}</div>`).join('')}</div></section>`; };

  // job page: pre-start card + who is booked
  const jobView = V.job;
  V.job = id => {
    let html = jobView(id); const j = kit.job(id);
    if (j && j.type === 'inspection') {
      const card = prestartCard(j) + bookingCard(j);
      if (card) html = html.replace('<div class="grid g2">', card + '<div class="grid g2">');
      if (j.stage === 'booked' && isManager()) html = html.replace('<div class="actions">', `<div class="actions">${kit.btn('job-reschedule', 'Reschedule', '', `data-id="${j.id}"`)}`);
    }
    return html;
  };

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

  // job booking from the job page also checks people availability, hours on site, travel and tickets
  A['job-book'] = el => {
    const j = kit.job(el.dataset.id);
    const opts = P().staff.filter(p => p.skills.includes('inspection') && p.status !== 'inactive').map(p => [p.label, `${p.name}${qualified(p.id, 'inspection').ok ? '' : ' (blocked)'}`]);
    const cur = byLabel(j.inspector);
    const h = jobHours(j);
    const day1 = h > VISIT_MAX ? VISIT_SPLIT : h;
    let slots = freeSlots(kit.addDays(kit.today(), 1), 15, 'inspection', { hours: day1, siteId: j.siteId });
    if (!slots.length) slots = freeSlots(kit.addDays(kit.today(), 1), 60, 'inspection', { hours: day1, siteId: j.siteId });
    const slot = slots.find(s => !cur || s.staffId === cur.id) || slots[0];
    kit.modal('Book inspection (Outlook)', kit.field('at', 'Date and arrival time', { type: 'datetime-local', value: `${slot?.date || kit.addDays(kit.today(), 3)}T${slot?.start || '08:00'}` }) + `<div class="row">${kit.field('inspector', 'Inspector', { options: opts, value: slot ? person(slot.staffId).label : j.inspector })}${kit.field('hours', 'Hours on site', { type: 'number', value: h, required: false, attrs: 'min="0.5" max="80" step="0.25"', hint: hoursWhy(j) })}</div>`, 'Book', v => {
      kit.staffOnly();
      kit.rule(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v.at), 'Enter a valid date and time.');
      const p = byLabel(v.inspector); kit.rule(p, 'Pick an inspector.');
      assign(j.id, p.id, v.at.slice(0, 10), v.at.slice(11, 16), v.hours);
    }, `<p class="small muted">About ${h} h on site (${esc(hoursWhy(j))}).${h > VISIT_MAX ? ` Too big for one day: it is booked as ${Math.ceil(h / VISIT_SPLIT)} visits of up to ${VISIT_SPLIT} h on the inspector's next free days.` : ''} Only people who are qualified, in date and free for the whole visit, with travel time from their last job, can be booked. Working day 07:00 to 17:00.</p>`);
  };
  // SCH-07: reschedule a booked job (job page and dispatch board)
  A['job-reschedule'] = el => {
    const j = kit.job(el.dataset.id);
    if (!j?.booking?.at) return kit.toast('This job has no booking to move.');
    const cur = person(jobStaffId(j));
    const opts = P().staff.filter(p => p.skills.includes('inspection') && p.status !== 'inactive').map(p => [p.id, `${p.name}${qualified(p.id, 'inspection').ok ? '' : ' (blocked)'}`]);
    const h = totalHours(j);
    const others = days => freeSlots(kit.addDays(kit.today(), 1), days, 'inspection', { hours: h > VISIT_MAX ? VISIT_SPLIT : h, siteId: j.siteId, exceptJobId: j.id, staffId: cur?.id }).filter(s => `${s.date}T${s.start}` !== j.booking.at).slice(0, 4);
    const near = others(10), alt = near.length ? near : others(60); // a full fortnight must not leave the form suggesting the booking it already has
    kit.modal(`Reschedule ${j.id}`, `<div class="row">${kit.field('date', 'New date', { type: 'date', value: alt[0]?.date || bookingDate(j) })}${kit.field('start', 'Arrive', { type: 'time', value: alt[0]?.start || j.booking.at.slice(11, 16) })}</div><div class="row">${kit.field('staffId', 'Inspector', { options: opts, value: cur?.id })}${kit.field('hours', 'Hours on site', { type: 'number', value: h, attrs: 'min="0.5" max="80" step="0.25"' })}</div>` + kit.field('reason', 'Why is it moving? (goes in the customer notice)', { value: 'Site asked for a different day', required: false }), 'Move booking', v => {
      mustManage();
      kit.rule(j.stage === 'booked', `${j.id} is ${j.stage}; only booked jobs can be moved.`);
      assign(j.id, v.staffId, v.date, v.start, v.hours, { reason: v.reason });
      kit.toast(`${j.id} moved to ${kit.fmtDate(v.date)} ${v.start}. Outlook event updated, old SMS reminder cancelled, new one queued, customer notice drafted.`);
    }, `<p class="small muted">Now: ${kit.fmtDateTime(j.booking.at)} with ${esc(cur?.name || j.inspector)}, ${h} h on site. The move runs the same checks as a new booking. ${alt.length ? `Free for ${esc(cur?.name?.split(' ')[0] || 'them')}: ${alt.map(s => `${kit.fmtDate(s.date)} ${s.start}`).join(', ')}.` : ''}</p>`);
  };

  // payroll rules (CMP-01)
  A['payrule-check'] = () => { const d = document.getElementById('payrule-date')?.value; if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return kit.toast('Pick a pay date.'); ruleCheck = { date: d }; kit.render(); };
  A['payrule-new'] = () => kit.modal('Schedule a rate change', `<div class="row">${kit.field('country', 'Country', { options: [['AU', 'Australia: super guarantee'], ['NZ', 'New Zealand: KiwiSaver employer']] })}${kit.field('rate', 'New rate %', { type: 'number', value: 12, attrs: 'min="0" max="30" step="0.1"' })}</div>` + kit.field('from', 'Applies to pay dates from', { type: 'date', value: kit.addDays(kit.today(), 30) }) + kit.field('source', 'Source (law or ATO / IRD notice)', { value: 'ATO / IRD published rate' }), 'Add rule', v => {
    kit.rule(kit.role === 'owner', 'Only the owner can change payroll rules.');
    const rate = Number(v.rate) / 100; kit.rule(rate > 0 && rate < 0.3, 'Enter a rate between 0 and 30%.');
    const list = rulesFor(v.country); kit.rule(!list.some(r => r.from === v.from), 'There is already a rule starting that day. Pick another date.');
    kit.rule(v.from > kit.today(), 'Rate changes are added ahead of time. Past rates are fixed so old pay runs can be re-checked.');
    const r = { id: kit.next('payrule', 'PRL-'), country: v.country, kind: v.country === 'NZ' ? 'kiwisaver' : 'super', rate, from: v.from, source: v.source, addedBy: kit.who().label, addedAt: new Date().toISOString() };
    if (payRules().some(x => x.id === r.id)) r.id = `PRL-${Date.now().toString(36)}`;
    payRules().push(r);
    kit.log(`Payroll rule ${r.id}: ${v.country} ${pct(rate)} from ${kit.fmtDate(v.from)}`); kit.api.audit?.({ what: `Payroll rule added: ${v.country} ${pct(rate)} from ${v.from}`, ref: r.id, kind: 'payroll' });
  }, '<p class="small muted">Past rules cannot be changed: pay runs already drafted were calculated with them.</p>');
  // live "is it notifiable?" answer in the WHS form
  const whsLive = e => {
    const box = document.getElementById('whs-verdict'); if (!box || !e.target.closest?.('#modal')) return;
    const f = document.getElementById('modal-form'); const v = Object.fromEntries(new FormData(f).entries());
    box.innerHTML = verdictHtml(whsDecision(v, me()));
  };
  document.addEventListener('change', whsLive); document.addEventListener('input', whsLive);

  // dispatch
  A['dispatch-move'] = el => { const d = Number(el.dataset.d); dispatchOffset = d ? dispatchOffset + d : 0; kit.render(); };
  A['dispatch-assign'] = el => {
    const p = person(el.dataset.staff), d = el.dataset.date;
    const jobs = kit.S.jobs.filter(j => j.type === 'inspection' && ['quoted', 'booked', 'enquiry'].includes(j.stage));
    const cs = commitments(p.id, d);
    kit.modal(`Book ${p.name} on ${kit.fmtDate(d)}`, kit.field('job', 'Inspection job', { options: jobs.map(j => [j.id, `${j.id} · ${kit.site(j.siteId)?.name} · ${j.stage} · ${estHours(j)} h${j.booking ? ' (' + kit.fmtDate(bookingDate(j)) + ')' : ''}`]) }) + `<div class="row">${kit.field('start', 'Arrive', { type: 'time', value: '08:00' })}${kit.field('hours', 'Hours on site', { type: 'number', value: '', required: false, attrs: 'min="0.5" max="80" step="0.25" placeholder="auto"', hint: 'Leave blank to use 0.1 h a bay (minimum 2 h)' })}</div>`, 'Book and notify', v => {
      mustManage();
      const j = assign(v.job, p.id, d, v.start, v.hours);
      kit.toast(`${j.id} booked with ${p.name}, ${j.booking.at.slice(11, 16)}–${j.booking.end}. Calendar event, confirmation email draft and day-before SMS queued.`);
    }, `<p class="small muted">${esc(p.role)} · ${esc(p.base)}. ${cs.length ? `Already that day: ${cs.map(c => `${toTime(c.from)}–${toTime(c.to)} ${esc(c.label)}`).join('; ')}.` : 'Nothing else booked that day.'} Checks: onboarding, qualified, tickets in date, not on leave, inside 07:00–17:00, no overlap and enough travel time between sites.</p>`);
  };

  // DS-04 day view: Day / Week tabs, day navigation, region filter, book an unassigned job
  A['dispatch-view'] = el => { const d = document.getElementById('dsp-day')?.dataset.date; location.hash = el.dataset.tab === 'day' ? `#/dispatch/${d || defaultDay()}` : '#/dispatch'; };
  A['dispatch-day'] = el => {
    const cur = document.getElementById('dsp-day')?.dataset.date || defaultDay(), n = Number(el.dataset.d);
    let d = n ? kit.addDays(cur, n) : defaultDay();
    for (let i = 0; n && !isWorkDay(d) && i < 10; i++) d = kit.addDays(d, n);
    location.hash = `#/dispatch/${d}`;
  };
  A['dispatch-book-job'] = el => {
    const j = kit.job(el.dataset.id); if (!j) return kit.toast('Pick a job.');
    const h = jobHours(j), from = document.getElementById('dsp-day')?.dataset.date || defaultDay();
    const start = from < kit.today() ? kit.today() : from, m = nowMin();
    const slots = freeSlots(start, 10, 'inspection', { hours: h > VISIT_MAX ? VISIT_SPLIT : h, siteId: j.siteId }).filter(x => x.date > kit.today() || toMin(x.start) > m);
    const first = slots[0];
    const opts = P().staff.filter(p => p.skills.includes('inspection') && p.status !== 'inactive').map(p => [p.id, `${p.name}${qualified(p.id, 'inspection').ok ? '' : ' (blocked)'}`]);
    kit.modal(`Book ${j.id} · ${kit.site(j.siteId)?.name}`, `<div class="row">${kit.field('staffId', 'Inspector', { options: opts, value: first?.staffId })}${kit.field('date', 'Date', { type: 'date', value: first?.date || start })}</div><div class="row">${kit.field('start', 'Arrive', { type: 'time', value: first?.start || '08:00' })}${kit.field('hours', 'Hours on site', { type: 'number', value: h, attrs: 'min="0.5" max="80" step="0.25"', hint: hoursWhy(j) })}</div>`, 'Book and notify', v => {
      mustManage();
      const done = assign(j.id, v.staffId, v.date, v.start, v.hours);
      kit.toast(`${done.id} booked with ${person(v.staffId).name}, ${kit.fmtDate(v.date)} ${done.booking.at.slice(11, 16)}–${done.booking.end}. Calendar event, confirmation draft and day-before SMS queued.`);
      setTimeout(() => { location.hash = `#/dispatch/${v.date}`; }, 0);
    }, `<p class="small muted">${esc(kit.customer(j.customerId)?.name || '')} · ${h} h on site · ${kit.jobTotal(j) ? `quote ${money(kit.jobTotal(j))} ex GST` : 'no quote yet'}. ${slots.length ? `Next free slots: ${slots.slice(0, 4).map(x => `${kit.fmtDate(x.date)} ${x.start} ${esc(x.name.split(' ')[0])}`).join(', ')}.` : 'No free slot in the next 10 working days.'} The same rules as the board apply: qualified, tickets in date, not on leave, 07:00–17:00, no overlap, enough travel time.</p>`);
  };
  // DS-06 technicians: tabs, licence filter, search (filters cards in place so typing keeps focus)
  A['tech-tab'] = el => { techTab = el.dataset.tab; kit.render(); };
  document.addEventListener('change', e => {
    if (e.target.id === 'tech-lic') { techLic = e.target.value; kit.render(); }
    if (e.target.id === 'dsp-region') { dayRegion = e.target.value; kit.render(); }
  });
  document.addEventListener('input', e => {
    if (e.target.id !== 'tech-q') return;
    const q = e.target.value.trim().toLowerCase();
    for (const c of document.querySelectorAll('#tech-grid .ds-tech')) c.hidden = !!q && !c.dataset.search.includes(q);
  });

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
    kit.modal('New timesheet', (mgr ? kit.field('staffId', 'Person', { options: P().staff.map(p => [p.id, p.name]), value: mine?.id }) : '') + kit.field('jobId', 'Job', { options: [['', 'Non-job time (travel, training, yard)'], ...jobs.map(j => [j.id, `${j.id} · ${kit.site(j.siteId)?.name}`])], required: false }) + `<div class="row">${kit.field('date', 'Date', { type: 'date', value: kit.today() })}${kit.field('hours', 'Hours', { type: 'number', value: 7.6, attrs: 'min="0.25" max="16" step="any"' })}</div>` + kit.field('kind', 'Type', { options: ['Ordinary', 'Overtime'] }) + kit.field('note', 'What you did', { required: false }), 'Submit', v => {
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
    mustManage(); pay();
    const ready = P().timesheets.filter(t => t.status === 'approved');
    // paid leave and cash-outs wait for the pay week they fall in, once that week has started
    const leaveReady = P().leavePay.filter(x => x.status === 'pending' && kit.addDays(x.periodEnd, -6) <= kit.today());
    kit.rule(ready.length || leaveReady.length, 'Approve some timesheets first.');
    const made = [];
    for (const country of ['AU', 'NZ']) {
      const all = ready.filter(t => person(t.staffId)?.country === country), lvAll = leaveReady.filter(x => person(x.staffId)?.country === country);
      if (!all.length && !lvAll.length) continue;
      // one draft pay run per weekly period; each period uses the rate in force on its pay date (the period end)
      for (const end of [...new Set([...all.map(t => periodEnd(t.date)), ...lvAll.map(x => x.periodEnd)])].sort()) {
        const ts = all.filter(t => periodEnd(t.date) === end), lv = lvAll.filter(x => x.periodEnd === end);
        const rule = rateOn(country, end);
        const lines = [...new Set([...ts.map(t => t.staffId), ...lv.map(x => x.staffId)])].map(sid => lineFor(person(sid), ts.filter(t => t.staffId === sid), lv.filter(x => x.staffId === sid), end, country, rule));
        const run = { id: kit.next('payrun', 'PR-'), country, at: new Date().toISOString(), periodStart: kit.addDays(end, -6), periodEnd: end, payDate: end, ruleId: rule.id, rate: rule.rate, lines, gross: kit.sum(lines, l => l.gross), super: kit.sum(lines, l => l.super), timesheetIds: ts.map(t => t.id), leavePayIds: lv.map(x => x.id) };
        P().payruns.unshift(run);
        accrueFor(run);
        for (const x of lv) { x.status = 'paid'; x.runId = run.id; }
        if (country === 'AU') { run.stp = buildPayEvent(run); run.stpStatus = 'ready'; } else run.ei = eiFor(run);
        const body = `Pay period ${kit.fmtDate(run.periodStart)} to ${kit.fmtDate(end)} (weekly), pay date ${kit.fmtDate(end)}\nRate in force on the pay date: ${country === 'NZ' ? 'KiwiSaver employer' : 'super guarantee'} ${pct(rule.rate)} (payroll rule ${rule.id}, from ${kit.fmtDate(rule.from)})\n\n` +
          lines.map(l => lineText(l, country, rule)).join('\n\n') +
          `\n\nTotal gross ${money(run.gross)} · ${country === 'NZ' ? 'KiwiSaver' : 'super'} ${money(run.super)}\n${country === 'NZ' ? `PAYE, student loan and KiwiSaver deductions are calculated by Xero Payroll NZ; employment information is due to Inland Revenue by ${kit.fmtDate(run.ei.due)} (2 working days after payday).` : 'PAYG withholding is calculated by Xero Payroll from each TFN declaration; the STP Phase 2 pay event is checked here and lodged from Payroll & STP once a person approves it.'}\nTimesheets: ${run.timesheetIds.join(', ')}${lv.length ? `\nPaid leave items: ${lv.map(x => x.id).join(', ')}` : ''}`;
        kit.send('Xero Payroll', 'Pay run draft', `Xero Payroll ${country}`, `Draft pay run ${run.id} (${country}) · period ending ${kit.fmtDate(end)} · ${lines.length} employee(s) · ${round2(kit.sum(lines, l => l.ord + l.ot))} h`, body, null, 'Draft (not sent)');
        for (const t of ts) { t.status = 'exported'; t.payrunId = run.id; }
        kit.log(`Pay run ${run.id} drafted in Xero Payroll ${country} for the week ending ${kit.fmtDate(end)}: ${money(run.gross)} gross, ${country === 'NZ' ? 'KiwiSaver' : 'super'} at ${pct(rule.rate)}`);
        made.push(run);
      }
    }
    kit.toast(`${made.length} draft pay run${made.length === 1 ? '' : 's'} created in the Xero Payroll outbox, one per pay week. Nothing was paid.`);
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
      pay(); const chk = checkLeave(person(staffId), l); if (chk) l.hours = chk.hours;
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
    const clash = leaveClashes(l);
    pay(); const chk = checkLeave(p, l, true);
    l.status = 'approved';
    if (chk) { l.hours = chk.hours; ledger(p.id, chk.type, -chk.hours, `${l.kind} ${kit.fmtDate(l.from)} to ${kit.fmtDate(l.to)}`, l.id); queueLeavePay(p, l, chk.type); } l.decidedBy = kit.who().label; l.decidedAt = new Date().toISOString();
    kit.send('Outlook', 'Calendar event', `${p.email}; Shared team calendar`, `${p.name}: ${l.kind}`, `${kit.fmtDate(l.from)} to ${kit.fmtDate(l.to)} (out of office)`, null, 'Simulated');
    kit.log(`Leave approved for ${p.name} (${kit.fmtDate(l.from)} to ${kit.fmtDate(l.to)})`);
    kit.toast(clash.length ? `Approved. ${clash.map(j => j.id).join(', ')} still booked with ${p.name} on those days: rebook on the dispatch board.` : `Leave approved. ${p.name} cannot be booked on those days.`);
  });
  A['leave-decline'] = el => kit.modal('Decline leave', kit.field('why', 'Reason (shared with the employee)', { value: 'We are short in the field that week. Can we look at the following week?' }), 'Decline', v => { mustManage(); const l = P().leave.find(x => x.id === el.dataset.id); l.status = 'declined'; l.decidedBy = kit.who().label; l.reason = v.why; kit.log(`Leave declined for ${person(l.staffId).name}`); });


  // ---------- PAY-01..07 actions ----------
  const cb = (name, label, on) => `<div><label style="display:flex;gap:8px;font-weight:400;align-items:flex-start"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} style="width:auto;margin-top:3px"> <span>${esc(label)}</span></label></div>`;
  A['ppl-payset'] = el => { pay(); const p = person(el.dataset.id); kit.modal(`Payroll settings: ${p.name}`, p.country === 'AU'
    ? kit.field('award', 'Award coverage', { options: [['MA000010', 'Manufacturing Award (MA000010): penalties, overtime and allowances apply'], ['annualised', 'Annualised wage arrangement (MA000010 cl 28)'], ['none', 'Award free / award not modelled']], value: p.award }) +
      `<div class="row">${kit.field('incomeType', 'STP income type', { options: Object.entries(INCOME_TYPES).map(([k, v]) => [k, `${k} · ${v}`]), value: p.incomeType })}${kit.field('taxTreatment', 'Tax treatment code', { value: p.taxTreatment, hint: '6 characters, e.g. RTXXXX (regular), WHXXXX (working holiday maker)' })}</div>` +
      kit.field('leaveLoading', 'Annual leave loading %', { type: 'number', value: round2((p.leaveLoading || 0) * 100), attrs: 'min="0" max="50" step="0.5"', hint: '17.5 where the award or contract says so; 0 to turn it off' }) +
      cb('firstAid', 'Appointed first aider: pay the weekly first aid allowance', p.allowances.firstAid) + cb('tools', 'Tradesperson supplying own tools: pay the weekly tool allowance', p.allowances.tools)
    : cb('studentLoan', 'Has a student loan (tax code M SL)', p.studentLoan) + kit.field('ksRate', 'KiwiSaver employee rate', { options: [['', `Default (${pct(ksEmployeeDefault(kit.today()))})`], ['0.03', '3%'], ['0.035', '3.5%'], ['0.04', '4%'], ['0.06', '6%'], ['0.08', '8%'], ['0.1', '10%']], value: p.ksRate ?? '', required: false }),
  'Save', v => {
    mustManage();
    if (p.country === 'AU') {
      const tt = String(v.taxTreatment || '').trim().toUpperCase();
      kit.rule(/^[A-Z]{2}[A-Z0-9]{4}$/.test(tt), 'A tax treatment code is 6 letters or digits, like RTXXXX.');
      const ll = Number(v.leaveLoading); kit.rule(ll >= 0 && ll <= 50, 'Leave loading is a percentage between 0 and 50.');
      Object.assign(p, { award: v.award, incomeType: v.incomeType, taxTreatment: tt, leaveLoading: ll / 100, allowances: { firstAid: !!v.firstAid, tools: !!v.tools } });
      const probe = validateStp({ event: 'PAYEVNT', stpPhase: 2, payer: SAMPLE_PAYER, payDate: kit.today(), financialYear: fyOf(kit.today()).key, finalisation: false, payees: [payee(p, { period: { grossCents: 0, overtimeCents: 0, allowances: [], paidLeave: [], paygwCents: 0, superLiabilityCents: 0 }, ytd: { grossCents: 0, overtimeCents: 0, allowances: [], paidLeave: [], paygwCents: 0, superLiabilityCents: 0 } })] });
      if (probe.length) kit.toast(`Saved, but STP will reject this: ${probe[0]}`);
    } else Object.assign(p, { studentLoan: !!v.studentLoan, ksRate: v.ksRate ? Number(v.ksRate) : undefined });
    kit.log(`Payroll settings updated: ${p.name}`); kit.api.audit?.({ what: `Payroll settings changed for ${p.name}`, ref: p.id, kind: 'payroll' });
  }); };

  A['leave-cashout'] = el => { pay(); const p = person(el.dataset.id); const four = 4 * p.hoursPerWeek; kit.modal(`Cash out annual leave: ${p.name}`,
    `<p class="small">Balance ${round2(balance(p, 'annual'))} h. At least 4 weeks (${four} h) must remain after the cash-out. Company limit: ${P().payConfig.cashOutMaxWeeks} week(s) and ${P().payConfig.cashOutsPer12m} cash-out(s) in any 12 months.</p>` +
    `<div class="row">${kit.field('hours', 'Hours to cash out', { type: 'number', value: 7.6, attrs: 'min="0.25" step="0.25"' })}${kit.field('signedOn', 'Agreement signed on', { type: 'date', value: kit.today() })}</div>` +
    cb('agreement', 'A separate written agreement for this cash-out is signed by the employee and by us, and a copy is kept', false) +
    kit.field('note', 'Agreement reference', { value: 'Cash-out agreement (Fair Work template)', required: false }), 'Record cash-out', v => {
    mustManage();
    kit.rule(p.country === 'AU', 'Cash-out here follows the Australian rules. For New Zealand, up to 1 week a year can be cashed out on the employee\'s written request (Holidays Act s28A); record it in Xero Payroll.');
    kit.rule(p.type !== 'Casual', 'Casuals have no annual leave to cash out.');
    kit.rule(!!v.agreement, 'Annual leave can only be cashed out under a separate written agreement signed by the employee and the employer. Tick the box once it is signed and a copy is kept.');
    const h = Number(v.hours); kit.rule(h > 0, 'Enter the hours to cash out.');
    const left = balance(p, 'annual') - pendingHours(p, 'annual') - h;
    kit.rule(left >= four - 1e-6, `Cashing out ${h} h would leave ${round2(left)} h. At least 4 weeks (${four} h) of annual leave must remain after a cash-out.`);
    const yearAgo = kit.addDays(kit.today(), -365), recent = P().cashOuts.filter(c => c.staffId === p.id && c.date > yearAgo);
    kit.rule(recent.length < P().payConfig.cashOutsPer12m, `${p.name} has already cashed out leave ${recent.length} time(s) in the last 12 months; the limit is ${P().payConfig.cashOutsPer12m}.`);
    const cap = P().payConfig.cashOutMaxWeeks * p.hoursPerWeek;
    kit.rule(kit.sum(recent, c => c.hours) + h <= cap + 1e-6, `That would make ${round2(kit.sum(recent, c => c.hours) + h)} h cashed out in 12 months; the limit is ${P().payConfig.cashOutMaxWeeks} weeks (${cap} h).`);
    const c = { id: `CO-${P().cashOuts.length + 1}`, staffId: p.id, hours: h, date: kit.today(), signedOn: v.signedOn, agreement: v.note || 'written agreement', by: kit.who().label };
    P().cashOuts.push(c);
    ledger(p.id, 'annual', -h, `Cashed out under written agreement ${c.id}`, c.id);
    pay().leavePay.push({ id: `LP-${P().leavePay.length + 1}`, staffId: p.id, leaveId: c.id, stp: 'C', bucket: 'annual', hours: h, loading: p.leaveLoading || 0, periodEnd: periodEnd(kit.today()), status: 'pending', label: 'Annual leave' });
    kit.log(`Annual leave cashed out: ${p.name} ${h} h (agreement signed ${kit.fmtDate(v.signedOn)})`);
    kit.toast(`${h} h cashed out. It will be paid in the next pay run (STP paid leave type C).`);
  }); };

  A['ppl-terminate'] = el => { pay(); const p = person(el.dataset.id); const nz = p.country === 'NZ'; kit.modal(`End employment: ${p.name}`,
    `<p class="small muted">${esc(p.type)} · started ${kit.fmtDate(p.start)} · ${nz ? 'New Zealand (Holidays Act 2003)' : 'Australia (National Employment Standards)'}. This drafts the final pay in Xero Payroll; nothing is paid.</p>` +
    `<div class="row">${kit.field('lastDay', 'Last day of employment', { type: 'date', value: kit.addDays(kit.today(), 14) })}${kit.field('reason', 'Reason', { options: [['resignation', 'Resignation'], ['redundancy', 'Redundancy'], ['dismissal', 'Dismissal (not serious misconduct)'], ['misconduct', 'Dismissal for serious misconduct']] })}</div>` +
    `<div class="row">${kit.field('notice', 'Notice', { options: [['paid', 'Paid in lieu'], ['worked', 'Worked']] })}${nz ? kit.field('noticeWeeks', 'Notice in the employment agreement (weeks)', { type: 'number', value: 2, attrs: 'min="0" max="12"' }) : kit.field('associated', 'Employees of associated entities (for the 15-employee test)', { type: 'number', value: 0, attrs: 'min="0" max="500"' })}</div>` +
    (nz ? '' : cb('over45', 'The employee is 45 or older', false)), 'Draft final pay', v => {
    mustManage();
    kit.rule(/^\d{4}-\d{2}-\d{2}$/.test(v.lastDay || '') && v.lastDay >= p.start, 'Pick a last day on or after their start date.');
    kit.rule(!P().finalPays.some(f => f.staffId === p.id), `${p.name} already has a final pay draft.`);
    const calc = terminationCalc(p, { lastDay: v.lastDay, reason: v.reason, notice: v.notice, over45: !!v.over45, associated: Number(v.associated || 0), noticeWeeks: Number(v.noticeWeeks || 0) });
    const cessation = { resignation: 'V', redundancy: 'R', dismissal: 'F', misconduct: 'F' }[v.reason];
    const fp = { id: `FP-${P().finalPays.length + 1}`, staffId: p.id, name: p.name, country: p.country, lastDay: v.lastDay, reason: v.reason, lines: calc.lines, notes: calc.notes, total: calc.total, years: round2(calc.years), cessationType: nz ? null : cessation, at: new Date().toISOString() };
    P().finalPays.push(fp); p.leaving = v.lastDay;
    const body = `Final pay for ${p.name} (${p.type}), last day ${kit.fmtDate(v.lastDay)}, ${round2(calc.years)} years' service\n\n${calc.lines.map(l => `${l.label}: ${money(l.cents)}${l.stp === 'U' ? ' [STP paid leave U]' : ''}`).join('\n')}\n\nTotal gross ${money(calc.total)}\n${calc.notes.map(n => `• ${n}`).join('\n')}${nz ? '\nFile the final pay in the next employment information (payday filing).' : `\nSTP: report the employment end date ${v.lastDay} and cessation type ${cessation} in the pay event for this final pay.`}`;
    kit.send('Xero Payroll', 'Final pay draft', `Xero Payroll ${p.country}`, `Final pay draft ${fp.id}: ${p.name}`, body, p.id, 'Draft (not sent)');
    kit.log(`Final pay drafted for ${p.name}: ${money(calc.total)}`); kit.api.audit?.({ what: `Employment ending for ${p.name} on ${v.lastDay} (${v.reason})`, ref: p.id, kind: 'payroll' });
    kit.toast(`Final pay draft ${fp.id} created: ${money(calc.total)} gross.`);
  }); };

  const runById = id => P().payruns.find(r => r.id === id);
  A['stp-lodge'] = el => kit.wrap(() => {
    mustManage(); pay(); const r = runById(el.dataset.id); kit.rule(r && r.country === 'AU', 'Pick an Australian pay run.');
    kit.rule(r.stpStatus !== 'lodged', `${r.id} is already lodged.`);
    r.stp = buildPayEvent(r); // uses each employee's current STP settings, as Xero would
    const errs = validateStp(r.stp);
    kit.rule(!errs.length, `STP pay event for ${r.id} was not lodged: ${errs[0]}${errs.length > 1 ? ` (and ${errs.length - 1} more)` : ''}`);
    const ob = kit.send('Xero Payroll', 'STP pay event (Phase 2)', 'ATO via Xero Payroll AU', `STP pay event ${r.id} · pay date ${kit.fmtDate(r.payDate)} · ${r.lines.length} payee(s)`, JSON.stringify(r.stp, null, 2), r.id, 'Simulated');
    Object.assign(r, { stpStatus: 'lodged', stpLodgedAt: new Date().toISOString(), stpOb: ob.id });
    kit.log(`STP pay event lodged for ${r.id} (simulated)`); kit.toast(`STP pay event for ${r.id} passed the checks and was lodged through Xero Payroll (simulated).`);
  });
  A['stp-view'] = el => { const r = runById(el.dataset.id); const ev = r.stpStatus === 'lodged' ? r.stp : buildPayEvent(r); kit.modal(`STP pay event ${r.id}`, `<pre class="small" style="max-height:60vh;overflow:auto;white-space:pre-wrap" id="stp-json">${esc(JSON.stringify(ev, null, 2))}</pre>`, 'Close', () => {}); };
  A['stp-finalise'] = () => kit.wrap(() => {
    mustManage(); pay();
    const fy = document.getElementById('stp-fy')?.value; kit.rule(fy, 'Pick a financial year.');
    const f = fyOf(`${Number(fy.slice(0, 4))}-07-01`);
    kit.rule(kit.today() > f.end, `The ${fy} financial year ends on ${kit.fmtDate(f.end)}. Finalise after the last pay run of the year, by ${kit.fmtDate(f.due)}.`);
    kit.rule(!P().stpFinal[fy], `${fy} is already finalised.`);
    const unlodged = P().payruns.filter(r => r.country === 'AU' && fyOf(r.payDate).key === fy && r.stpStatus !== 'lodged');
    kit.rule(!unlodged.length, `Lodge every pay event for ${fy} first (${unlodged.map(r => r.id).join(', ')}).`);
    const ev = buildFinalisation(fy), errs = validateStp(ev);
    kit.rule(!errs.length, `Finalisation for ${fy} failed the checks: ${errs[0]}`);
    const ob = kit.send('Xero Payroll', 'STP finalisation', 'ATO via Xero Payroll AU', `STP finalisation ${fy} · ${ev.payees.length} employee(s)`, JSON.stringify(ev, null, 2), `FIN-${fy}`, 'Simulated');
    P().stpFinal[fy] = { at: new Date().toISOString(), due: f.due, late: kit.today() > f.due, ob: ob.id, payees: ev.payees.length };
    kit.log(`STP finalisation for ${fy} lodged (simulated)${kit.today() > f.due ? ', after the 14 July due date' : ''}`);
    kit.toast(`${fy} finalised for ${ev.payees.length} employee(s)${kit.today() > f.due ? `. It was due ${kit.fmtDate(f.due)}, so it is late.` : '.'}`);
  });
  A['ei-file'] = el => kit.wrap(() => {
    mustManage(); const r = runById(el.dataset.id); kit.rule(r?.ei, 'Pick a New Zealand pay run.'); kit.rule(r.ei.status !== 'filed', 'Already filed.');
    const late = kit.today() > r.ei.due;
    const ob = kit.send('Xero Payroll', 'Employment information (payday filing)', 'Inland Revenue via Xero Payroll NZ', `Employment information ${r.id} · payday ${kit.fmtDate(r.ei.payday)} · due ${kit.fmtDate(r.ei.due)}`, JSON.stringify(r.ei, null, 2), r.id, 'Simulated');
    Object.assign(r.ei, { status: 'filed', filedAt: new Date().toISOString(), late, ob: ob.id });
    kit.log(`Employment information filed for ${r.id}${late ? ' (late)' : ''}`); kit.toast(`Employment information for ${r.id} filed (simulated)${late ? `; it was due ${kit.fmtDate(r.ei.due)}` : ''}.`);
  });
  A['award-edit'] = () => { const Aw = awardCfg(); kit.modal('Award rules (sample values)', AWARD_FIELDS.map(([k, label, unit, cl]) => kit.field(`a_${k}`, `${label} (${unit === '$' ? '$' : unit === 'h' ? 'hours' : '%'}) · ${cl}`, { type: 'number', value: unit === '$' ? Aw[k] / 100 : unit === '%' || unit === '×' ? round2(Aw[k] * 100) : Aw[k], attrs: 'min="0" step="0.01"' })).join('') + cb('a_loadingOnTermination', 'Pay annual leave loading on unused leave at termination', Aw.loadingOnTermination), 'Save rules', v => {
    mustManage();
    const next = { ...Aw };
    for (const [k, label, unit] of AWARD_FIELDS) { const n = Number(v[`a_${k}`]); kit.rule(Number.isFinite(n) && n >= 0, `${label}: enter a number.`); next[k] = unit === '$' ? Math.round(n * 100) : unit === '%' || unit === '×' ? n / 100 : n; if (unit === '×') kit.rule(n >= 100, `${label} must be at least 100%.`); }
    kit.rule(next.ordinaryDaily > 0 && next.ordinaryWeekly >= next.ordinaryDaily, 'Ordinary weekly hours must be at least the daily hours.');
    next.loadingOnTermination = !!v.a_loadingOnTermination; P().award = next; kit.log('Award rules updated');
  }); };
  A['paycfg-edit'] = () => { pay(); const c = P().payConfig; kit.modal('Leave cash-out settings', `<div class="row">${kit.field('cashOutMaxWeeks', 'Most weeks cashed out in any 12 months', { type: 'number', value: c.cashOutMaxWeeks, attrs: 'min="0" max="52" step="0.5"' })}${kit.field('cashOutsPer12m', 'Most cash-outs in any 12 months', { type: 'number', value: c.cashOutsPer12m, attrs: 'min="0" max="12"' })}</div>`, 'Save', v => { mustManage(); Object.assign(c, { cashOutMaxWeeks: Number(v.cashOutMaxWeeks), cashOutsPer12m: Number(v.cashOutsPer12m) }); kit.log('Leave cash-out settings updated'); }); };

  A['ctr-classify'] = () => kit.modal('Contractor or employee?', `<div class="row">${kit.field('name', 'Person or business')}${kit.field('country', 'Country', { options: [['AU', 'Australia'], ['NZ', 'New Zealand']] })}</div><p class="small muted">Tick each statement that is true of how the work will really be done, not just what the contract says.</p>` + CLASSIFY_Q.map(([k, q]) => cb(`q_${k}`, q, false)).join(''), 'Check', v => {
    mustManage();
    const answers = Object.fromEntries(CLASSIFY_Q.map(([k]) => [k, !!v[`q_${k}`]]));
    const result = classify(answers);
    if (v.country === 'NZ') result.superApplies = false;
    const c = { id: `CC-${P().classifications.length + 1}`, name: v.name.trim(), country: v.country, answers, result, date: kit.today(), by: kit.who().label };
    P().classifications.push(c);
    kit.log(`Contractor classification ${c.id} for ${c.name}: ${result.verdict}`);
    kit.toast(`${c.name}: ${result.verdict}.${result.superApplies ? ' Super applies (mainly labour).' : ''}`);
  });
  A['ctr-engage'] = () => { pay(); const open = P().classifications.filter(c => !c.engagedAs); kit.modal('Engage a contractor or subcontractor', kit.field('cc', 'Classification check', { options: [['', '— none: run the check first —'], ...open.map(c => [c.id, `${c.id} · ${c.name} · ${c.result.verdict}`])], required: false }) +
    `<div class="row">${kit.field('abn', 'ABN (AU, 11 digits) or NZBN (NZ, 13 digits)')}${kit.field('trade', 'Trade', { value: 'Racking repair' })}</div><div class="row">${kit.field('regions', 'Regions', { value: 'NSW' })}${kit.field('expiry', 'Public liability insurance expires', { type: 'date', value: kit.addDays(kit.today(), 365) })}</div>` + cb('advice', 'For a mixed result: we have taken advice and recorded why this is a genuine business-to-business contract', false), 'Engage (pending onboarding)', v => {
    mustManage();
    const c = P().classifications.find(x => x.id === v.cc);
    kit.rule(c, 'Run the contractor classification check before engaging anyone as a contractor.');
    kit.rule(c.result.risk !== 'high', `${c.name} looks like an employee (score ${c.result.score}). Engaging them as a contractor risks sham contracting (Fair Work Act ss 357–359). Offer employment instead, or change the arrangement and check again.`);
    kit.rule(c.result.risk !== 'medium' || v.advice, `${c.name} has a mixed result. Take advice and tick the box to record why it is a genuine contract before engaging.`);
    const digits = String(v.abn).replace(/\s/g, '');
    if (c.country === 'AU') kit.rule(abnOk(digits), `ABN "${v.abn}" fails the checksum. Check it on the ABN Lookup.`); else kit.rule(/^94\d{11}$/.test(digits), 'An NZBN is 13 digits starting with 94.');
    const id = `SC-${String(Math.max(0, ...kit.S.subcontractors.map(s => Number(String(s.id).slice(3)) || 0)) + 1).padStart(2, '0')}`;
    kit.S.subcontractors.push({ id, name: c.name, trade: v.trade, regions: v.regions, insuranceExpiry: v.expiry, competence: 'Onboarding in progress', rating: 0, active: false, abn: c.country === 'AU' ? digits : '', nzbn: c.country === 'NZ' ? digits : '', classificationId: c.id, classification: c.result.verdict, superApplies: c.result.superApplies });
    c.engagedAs = id;
    kit.log(`${c.name} engaged as subcontractor ${id} after classification ${c.id}${c.result.superApplies ? ' (super guarantee applies to the labour part)' : ''}`);
    kit.api.audit?.({ what: `Contractor engaged: ${c.name} (${c.result.verdict})`, ref: id, kind: 'contractors' });
    kit.toast(`${c.name} added as ${id}, pending onboarding.${c.result.superApplies ? ' Remember: pay 12% super on the labour part of their invoices.' : ''}`);
  }); };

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
  A['whs-new'] = () => { const mine = me(); kit.modal('Report incident, near miss or hazard', `<div class="row">${kit.field('kind', 'What is it?', { options: ['Hazard', 'Near miss', 'Incident'] })}${kit.field('severity', 'Severity', { options: ['Low', 'Medium', 'High'], value: 'Medium' })}</div><div class="row">${kit.field('date', 'Date', { type: 'date', value: kit.today() })}${kit.field('siteId', 'Where', { options: [['', 'Office / travel'], ...kit.S.sites.map(s => [s.id, `${s.name} (${s.country === 'NZ' ? 'NZ' : siteRegion(s)})`])], required: false })}</div>` + kit.field('description', 'What happened or what could happen', { type: 'textarea' }) +
    `<fieldset class="whs-guide"><legend>Is it notifiable? Answer these three questions</legend>${kit.field('outcome', '1. Was anyone hurt?', { options: OUTCOMES, value: 'none' })}${kit.field('seriousType', '2. If seriously hurt or ill, which applies?', { options: SERIOUS, value: '', required: false })}${kit.field('dangerous', '3. Did any of these happen, even if nobody was hurt?', { options: DANGEROUS, value: '', required: false })}
    <div><label style="display:flex;gap:8px;font-weight:400"><input type="checkbox" name="notifiable" style="width:auto"> Not sure? If in doubt, treat it as notifiable and call the regulator</label></div><div id="whs-verdict" aria-live="polite">${verdictHtml(whsDecision({ outcome: 'none' }, mine))}</div></fieldset>`, 'Report', v => {
    kit.rule(v.description.trim().length > 5, 'Describe it in a sentence or two.');
    kit.rule(v.outcome !== 'serious' || v.seriousType, 'You said someone was seriously hurt: pick which serious injury or illness applies (question 2).');
    kit.rule(v.date <= kit.today(), 'The date cannot be in the future.');
    const s = kit.site(v.siteId);
    const d = whsDecision(v, mine);
    const sev = d.notifiable && d.category !== 'reported as notifiable' ? 'High' : v.severity;
    const i = { id: kit.next('whs', 'WHS-'), kind: d.notifiable && v.kind === 'Hazard' ? 'Incident' : v.kind, date: v.date, siteId: v.siteId || null, jobId: null, staffId: mine?.id || null, severity: sev, notifiable: d.notifiable, country: s?.country || mine?.country || 'AU', outcome: v.outcome, seriousType: v.seriousType || null, dangerous: v.dangerous || null, decision: { category: d.category, why: d.why, regulator: d.regulator, phone: d.phone, key: d.key }, description: v.description.trim(), status: 'open', actions: [] };
    if (P().incidents.some(x => x.id === i.id)) i.id = `WHS-${Date.now().toString(36)}`;
    P().incidents.unshift(i);
    kit.send('Slack', 'Channel post', '#whs', `${i.notifiable ? 'NOTIFIABLE ' : ''}${i.kind} reported: ${s?.name || 'office'}`, `${i.description}${i.notifiable ? `\nCall ${d.regulator} on ${d.phone} now. Preserve the site.` : ''}`, null);
    if (i.notifiable) { const o = kit.send('Outlook', 'Regulator notification draft', `${d.regulator} (${d.phone})`, `Notifiable ${d.key === 'NZ' ? 'event' : 'incident'} ${i.id}: ${d.category} at ${s?.name || 'office / travel'}`, regulatorNotice(i, d, s, mine), i.id, 'Draft (not sent)'); i.noticeOb = o.id; }
    kit.api.notify?.('owner', `${i.notifiable ? `NOTIFIABLE: call ${d.regulator} now. ` : ''}${i.kind} reported (${i.severity})`, i.id);
    kit.api.audit?.({ what: `WHS ${i.kind} ${i.id} reported${i.notifiable ? ` (notifiable to ${d.regulator})` : ''}`, ref: i.id, kind: 'whs' });
    kit.log(`${i.kind} reported: ${i.id}${i.notifiable ? ` (notifiable, ${d.regulator})` : ''}`);
    kit.toast(i.notifiable ? `${i.id} is notifiable: call ${d.regulator} on ${d.phone} now and keep the site as it is. Notice drafted in the outbox.` : `${i.id} logged on the WHS register (not notifiable).`);
  }, '<p class="small muted">Report everything, even near misses. Death, a serious injury or illness, or a dangerous incident must be notified to the regulator immediately.</p>'); };
  A['whs-notified'] = el => { const i = P().incidents.find(x => x.id === el.dataset.id); kit.modal(`Record notification to ${i.decision?.regulator || 'the regulator'}`, kit.field('ref', 'Regulator reference number (if given)', { required: false }) + kit.field('note', 'Who you spoke to and what they said', { type: 'textarea', value: 'Inspector will attend; keep the area isolated until released.' }), 'Record', v => {
    i.notified = { at: new Date().toISOString(), by: kit.who().label, ref: (v.ref || '').trim(), note: v.note.trim() };
    if (i.noticeOb) { const o = kit.S.outbox.find(x => x.id === i.noticeOb); if (o) o.status = `Notified by phone ${kit.fmtDateTime(i.notified.at)} (simulated)`; }
    kit.log(`${i.id}: regulator notification recorded`); kit.api.audit?.({ what: `${i.id} regulator notified`, ref: i.id, kind: 'whs' });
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
    { group: 'People & safety', items: [['technicians', 'Technicians & crews'], ['team', 'Team'], ['orgchart', 'Org chart'], ['timesheets', 'Timesheets'], ['leave', 'Leave'], ['licences', 'Licences & tickets'], ['training', 'Training'], ['whs', 'WHS register'], ['payroll', 'Payroll & STP'], ['award', 'Award rules'], ['contractors', 'Contractor check'], ['payrules', 'Payroll rules'], ['permissions', 'Roles & permissions'], ['growthplan', 'Growth plan']], who: 'staff' },
  ],
  roleNav: { inspector: [['today', 'Today'], ['me', 'My time, leave & tickets']] }, // "Report a hazard" is a button on Today and My time (keeps the field menu at 14 links)
  access: { inspector: ['today', 'me', 'whs'] },
  seed,
  install,
};
