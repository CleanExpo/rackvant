// Growth module: the revenue engine from first website visit to a recurring contract.
// Public booking + callback pages (visitor role), lead scoring and round-robin assignment, marketing funnel,
// nurture drafts, sales pipeline forecast, online quote acceptance, service agreements, a simulated
// Microsoft 365 shared inbox, merge-field email templates and an Outlook calendar sync model.
// Everything is sample data in this browser. Emails and calendar events are outbox drafts/simulations only.
import { localDay } from '../data.js';
// Shared with the server adapter (integrations/graph/): the Graph bodies the CRM queues are the ones the real client sends.
import { toGraphEvent, toGraphEventPatch, toGraphCancel } from '../integrations/graph-map.js';
const CAL_MAILBOX = 'inspections@rackvant.example'; // shared calendar mailbox (sandbox address)
// INT-07: push a booking's Outlook event through the integration queue. Create carries a transactionId, so a
// retried create can't double-book; confirm is a PATCH; decline is POST .../cancel (organizer only).
function queueCalendar(op, b, l, extra = {}) {
  const sync = kit.api.sync; if (!sync?.enqueue) return null;
  try {
  const who = staffName(b.staffId);
  const ev = { ref: b.id, subject: `${op === 'create' ? 'TENTATIVE: ' : ''}${b.service} · ${l.company}`, date: b.date, start: b.start, end: b.end, location: l.location, body: `${op === 'create' ? 'Provisional' : 'Confirmed'} online booking ${b.id} with ${who}.`, tentative: op === 'create' };
  const body = op === 'create' ? toGraphEvent(ev) : op === 'update' ? toGraphEventPatch({ ...ev, tentative: false }) : toGraphCancel(extra.comment);
  const call = { create: `POST /users/${CAL_MAILBOX}/events`, update: `PATCH /users/${CAL_MAILBOX}/events/${b.eventId}`, cancel: `POST /users/${CAL_MAILBOX}/events/${b.eventId}/cancel` }[op];
  return sync.enqueue({ system: 'm365', op: `event-${op}`, key: `m365:event:${b.id}${op === 'create' ? '' : `:${op}`}`, recKey: `event:${b.id}`, ref: b.id, label: `Outlook event ${op} for ${b.id} (${call})`, payload: body }).item;
  } catch (e) { console.error(e); return null; }
}

const FALLBACK_ROSTER = [
  { id: 'ST-JORDAN', name: 'Jordan (inspector)', skills: ['inspection', 'repair'] },
  { id: 'ST-ANA', name: 'Ana (inspector)', skills: ['inspection'] },
];
const FALLBACK_SALES = [{ id: 'U-MARIO', name: 'Mario (owner)' }, { id: 'U-ELLA', name: 'Ella Brooks (sales)' }];
const SLOT_STARTS = ['08:00', '10:30', '13:30'];
const SLOT_MINUTES = 120;
const SERVICES = [
  ['Racking inspection', 'inspection', 'Visual inspection of every bay against AS 4084.2, with a green/amber/red register and report.'],
  ['Warehouse racking audit', 'inspection', 'Whole-of-site audit: load signs, layout, damage, records. Good for multi-site or insurer requests.'],
  ['Repair assessment', 'repair', 'Look at damaged bays, quote replacement parts and labour, and make the area safe.'],
];
const FREE_MAIL = ['gmail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.com.au', 'bigpond.com', 'bigpond.net.au', 'icloud.com', 'me.com', 'xtra.co.nz', 'optusnet.com.au'];
const AU_SERVED = /\b(NSW|VIC|QLD|ACT|SA|WA)\b/;
const AU_FAR = /\b(TAS|NT)\b/;
const NZ_SERVED = /(Auckland|Waikato|Hamilton|Wellington|Canterbury|Christchurch|Otago|Dunedin|Tauranga)/i;
const DEFAULT_PROBS = { 'lead-new': 10, 'lead-contacted': 25, 'lead-quoted': 50, 'job-enquiry': 40, 'job-quoted': 60, 'job-accepted': 90, 'repair-draft': 30, 'repair-quoted': 60, 'repair-approved': 90, renewal: 85 };
const PROB_LABELS = { 'lead-new': 'Lead: new', 'lead-contacted': 'Lead: contacted', 'lead-quoted': 'Lead: indicative quote', 'job-enquiry': 'Inspection job: not quoted', 'job-quoted': 'Inspection job: quote sent', 'job-accepted': 'Inspection job: quote accepted', 'repair-draft': 'Repair: draft', 'repair-quoted': 'Repair: quote sent', 'repair-approved': 'Repair: customer approved', renewal: 'Service agreement renewal' };
const NURTURE_DAYS = [2, 7, 21];

let kit;
const G = () => kit.S.growth;
const esc = v => kit.esc(v);
const cents = n => kit.money(n || 0);

// ---------- people / availability ----------
function roster() {
  try { const s = kit.api.people?.staff?.(); if (Array.isArray(s) && s.length) return s.filter(x => x.status !== 'inactive' && x.status !== 'left'); } catch (e) { console.error(e); }
  return FALLBACK_ROSTER;
}
const staffName = id => roster().find(s => s.id === id)?.name || FALLBACK_ROSTER.find(s => s.id === id)?.name || id || 'Unassigned';
const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const toTime = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const overlaps = (a1, a2, b1, b2) => a1 < b2 && b1 < a2;
const weekday = d => { const n = new Date(d + 'T00:00').getDay(); return n !== 0 && n !== 6; };

function fallbackSlots(from, days, jobType) {
  const out = [];
  const staff = roster().filter(s => !s.skills || !jobType || s.skills.includes(jobType) || (s.role || '').toLowerCase().includes('inspector'));
  for (let i = 0; i < days; i++) {
    const date = kit.addDays(from, i);
    if (!weekday(date)) continue;
    for (const s of staff) for (const start of SLOT_STARTS) out.push({ date, start, staffId: s.id });
  }
  // the host's own job bookings block the inspector named on the job
  const laterDay = (j, s) => (j.booking?.moreDays || []).some(v => v.date === s.date && overlaps(toMin(v.start), toMin(v.start) + v.hours * 60, toMin(s.start), toMin(s.start) + SLOT_MINUTES)) && j.inspector === staffName(s.staffId);
  return out.filter(s => !kit.S.jobs.some(j => laterDay(j, s)) && !kit.S.jobs.some(j => j.booking?.at?.slice(0, 10) === s.date && overlaps(toMin(j.booking.at.slice(11, 16)), toMin(j.booking.at.slice(11, 16)) + SLOT_MINUTES, toMin(s.start), toMin(s.start) + SLOT_MINUTES) && j.inspector === staffName(s.staffId)));
}
function rawSlots(from, days, jobType) {
  try {
    const r = kit.api.people?.freeSlots?.(from, days, jobType);
    if (Array.isArray(r)) return { src: 'people', slots: r };
  } catch (e) { console.error('people.freeSlots', e); }
  return { src: 'roster', slots: fallbackSlots(from, days, jobType) };
}
const bookedClash = s => G().bookings.some(b => b.status !== 'declined' && b.staffId === s.staffId && b.date === s.date && overlaps(toMin(b.start), toMin(b.start) + SLOT_MINUTES, toMin(s.start), toMin(s.start) + SLOT_MINUTES));
const busyClash = s => G().busy.find(b => b.staffId === s.staffId && b.date === s.date && overlaps(toMin(b.start), toMin(b.end), toMin(s.start), toMin(s.start) + SLOT_MINUTES));
function openSlots(jobType = 'inspection', days = 14) {
  const from = kit.addDays(kit.today(), 1);
  const { src, slots } = rawSlots(from, days, jobType);
  const seen = new Set();
  const list = slots.filter(s => s && s.date >= from && weekday(s.date) && !bookedClash(s) && !busyClash(s)).filter(s => { const k = `${s.date}|${s.start}|${s.staffId}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return { src, list, hidden: slots.filter(s => s && busyClash(s)).length };
}

// ---------- attribution (first touch in this browser session) ----------
const UTM = ['utm_source', 'utm_medium', 'utm_campaign'];
function captureAttribution() {
  try {
    const p = new URLSearchParams(location.search);
    if (UTM.some(k => p.get(k)) || !sessionStorage.getItem('rv-utm')) {
      const a = { landing: location.pathname + location.search, referrer: document.referrer || '' };
      for (const k of UTM) if (p.get(k)) a[k] = p.get(k).slice(0, 120);
      if (UTM.some(k => a[k]) || !sessionStorage.getItem('rv-utm')) sessionStorage.setItem('rv-utm', JSON.stringify(a));
    }
  } catch {}
}
function attribution() { try { return JSON.parse(sessionStorage.getItem('rv-utm') || '{}'); } catch { return {}; } }
const sourceOf = l => (l.utm_source || (/website/i.test(l.source || '') ? 'direct / organic' : l.source) || 'unknown').toLowerCase();

// ---------- lead scoring + assignment ----------
function scoreLead(l) {
  const text = `${l.message || ''} ${l.timing || ''} ${l.service || ''}`;
  const why = [];
  let fit = 0, urgency = 0;
  const size = `${l.size || ''} ${l.message || ''}`;
  const bays = Number((size.match(/(\d{1,4})\s*(?:pallet\s*)?(?:bays|bay)/i) || [])[1] || 0);
  const sites = Number((size.match(/(\d{1,3})\s*sites/i) || [])[1] || 0);
  if (sites >= 2) { fit += 20; why.push(`+20 fit: ${sites} sites`); }
  else if (bays >= 100) { fit += 20; why.push(`+20 fit: ${bays} bays`); }
  else if (bays >= 40) { fit += 14; why.push(`+14 fit: ${bays} bays`); }
  else if (bays > 0) { fit += 8; why.push(`+8 fit: ${bays} bays`); }
  else { fit += 6; why.push('+6 fit: size not given'); }
  const loc = l.location || '';
  if (AU_SERVED.test(loc) || NZ_SERVED.test(loc)) { fit += 15; why.push('+15 fit: region we serve'); }
  else if (AU_FAR.test(loc)) { fit += 5; why.push('+5 fit: TAS/NT needs a travel quote'); }
  else { fit += 8; why.push('+8 fit: region unclear'); }
  if (/inspection|audit|damage/i.test(l.service || '')) { fit += 15; why.push('+15 fit: core service'); }
  else if (/records|repair|callback|booking/i.test(l.service || '')) { fit += 12; why.push('+12 fit: related service'); }
  else { fit += 6; why.push('+6 fit: scope unclear'); }
  if (/shelving/i.test(size) && !/pallet|rack/i.test(size)) { fit -= 10; why.push('-10 fit: mostly shelving'); }
  if (/urgent|asap|immediately|today/i.test(text)) { urgency += 20; why.push('+20 urgency: urgent'); }
  if (/forklift hit|hit an upright|struck|impact|forklift damage/i.test(text)) { urgency += 20; why.push('+20 urgency: forklift impact'); }
  else if (/damage|dent|bent|collapse/i.test(text)) { urgency += 10; why.push('+10 urgency: damage'); }
  if (/insurer|insurance/i.test(text)) { urgency += 15; why.push('+15 urgency: insurer asking'); }
  if (/within (a|one|1|2|two) (week|weeks|month)|within 4 weeks|this week/i.test(text)) { urgency += 10; why.push('+10 urgency: wants it within a month'); }
  if (l.bookingId) { urgency += 10; why.push('+10 urgency: booked a slot online'); }
  if (l.callbackAt) { urgency += 5; why.push('+5 urgency: asked for a call'); }
  fit = Math.max(0, Math.min(50, fit)); urgency = Math.min(50, urgency);
  const total = fit + urgency;
  return { fit, urgency, total, grade: total >= 65 ? 'Hot' : total >= 40 ? 'Warm' : 'Cool', why, at: new Date().toISOString() };
}
const gradeCls = g => ({ Hot: 'red', Warm: 'amber', Cool: 'grey' }[g] || 'grey');
function salesTeam() {
  try {
    const s = kit.api.people?.staff?.();
    if (Array.isArray(s)) { const t = s.filter(x => /sales|owner|office|account|business dev/i.test(`${x.role} ${x.type}`) && !/inactive|left/i.test(x.status || '')); if (t.length >= 2) return t.map(x => ({ id: x.id, name: x.name })); }
  } catch (e) { console.error(e); }
  return FALLBACK_SALES;
}
function assign(l) {
  const team = salesTeam();
  const o = team[G().rr % team.length]; G().rr += 1;
  l.owner = o.name; l.ownerId = o.id; l.assignedAt = new Date().toISOString();
  return o;
}

// ---------- nurture ----------
function scheduleNurture(l) {
  if (G().nurture.some(n => n.leadId === l.id)) return;
  const base = localDay(l.createdAt || new Date());
  for (const d of NURTURE_DAYS) G().nurture.push({ id: kit.next('nurture', 'NU-'), leadId: l.id, day: d, due: kit.addDays(base, d), status: 'scheduled' });
}
function repliedSince(l) { return G().emails.some(e => e.match?.type === 'lead' && e.match.id === l.id && e.at >= (l.createdAt || '')); }
function stopReason(l) {
  if (!l) return 'Lead removed';
  if (['won', 'lost'].includes(l.stage)) return `Lead ${l.stage}`;
  if (repliedSince(l)) return 'They replied';
  return '';
}
function stopNurture(leadId, reason) {
  for (const n of G().nurture) if (n.leadId === leadId && n.status === 'scheduled') { n.status = 'stopped'; n.reason = reason; }
}
function runNurture() {
  let drafted = 0, stopped = 0;
  for (const n of G().nurture.filter(x => x.status === 'scheduled')) {
    const l = kit.lead(n.leadId);
    const why = stopReason(l);
    if (why) { stopNurture(n.leadId, why); stopped++; continue; }
    if (n.due > kit.today()) continue;
    const tpl = G().templates.find(t => t.id === `T-N${n.day}`);
    const m = mergeFor(tpl, l.id);
    const o = kit.send('Outlook', 'Nurture email draft', l.email, m.subject, m.body, l.id, 'Draft (not sent)');
    n.status = 'drafted'; n.outboxId = o.id; n.draftedAt = new Date().toISOString(); drafted++;
  }
  return { drafted, stopped };
}

// ---------- shared inbox matching ----------
const domainOf = e => String(e || '').toLowerCase().split('@')[1] || '';
function matchEmail(from) {
  const addr = String(from || '').toLowerCase().trim();
  for (const c of kit.S.customers) if (c.contacts.some(p => (p.email || '').toLowerCase() === addr)) return { type: 'customer', id: c.id, by: 'address' };
  for (const l of kit.S.leads) if ((l.email || '').toLowerCase() === addr) return { type: 'lead', id: l.id, by: 'address' };
  const d = domainOf(addr);
  if (!d || FREE_MAIL.includes(d)) return null;
  for (const c of kit.S.customers) if (c.contacts.some(p => domainOf(p.email) === d)) return { type: 'customer', id: c.id, by: 'domain' };
  for (const l of kit.S.leads) if (domainOf(l.email) === d) return { type: 'lead', id: l.id, by: 'domain' };
  return null;
}
function receiveEmail(e) {
  const em = { id: kit.next('email', 'EM-'), at: e.at || new Date().toISOString(), to: 'enquiries@rackvant.example (shared mailbox)', ...e };
  em.match = e.match || matchEmail(em.from);
  G().emails.unshift(em);
  if (em.match?.type === 'lead') stopNurture(em.match.id, 'They replied');
  return em;
}
const matchLabel = m => !m ? '' : m.type === 'customer' ? kit.customer(m.id)?.name : `${kit.lead(m.id)?.company} (lead)`;
const matchHref = m => !m ? '' : `#/${m.type}/${m.id}`;

// ---------- templates + merge fields ----------
function mergeContext(target) {
  const c = {};
  const me = kit.who()?.label || 'RACKVANT';
  c['me.name'] = me;
  const incGst = (lines, cust) => { const t = kit.api.money?.taxBreakdown?.((lines || []).map(l => ({ text: l.text, ex: l.cents, taxCode: l.taxCode })), cust?.country); return t ? t.total : Math.round(kit.sum(lines || [], l => l.cents) * (1 + kit.gstRate(cust))); };
  const putQuote = j => { if (j?.quote) { const sub = kit.jobTotal(j); const cust = kit.customer(j.customerId); c['quote.id'] = j.quote.id; c['quote.subtotal'] = cents(sub); c['quote.total'] = cents(incGst(j.quote.lines, cust)); } };
  if (/^J-/.test(target)) {
    const j = kit.job(target); if (!j) return c;
    const cust = kit.customer(j.customerId), s = kit.site(j.siteId), p = cust?.contacts[0];
    Object.assign(c, { 'contact.name': p?.name, 'contact.first': p?.name?.split(' ')[0], 'contact.email': p?.email, company: cust?.name, 'site.name': s?.name, 'site.address': s?.address, 'site.nextDue': kit.fmtDate(s?.nextDue), 'job.id': j.id });
    if (j.type === 'repair') { const t = kit.sum(j.lines || [], l => l.cents); c['quote.id'] = j.id; c['quote.subtotal'] = cents(t); c['quote.total'] = cents(incGst(j.lines, cust)); } else putQuote(j);
    if (j.booking?.at) c['booking.when'] = kit.fmtVisits(j);
  } else if (/^L-/.test(target)) {
    const l = kit.lead(target); if (!l) return c;
    Object.assign(c, { 'contact.name': l.name, 'contact.first': (l.name || '').split(' ')[0], 'contact.email': l.email, company: l.company, 'lead.service': (l.service || '').toLowerCase(), 'owner.name': l.owner || me, 'site.address': l.location });
    const b = G().bookings.find(x => x.id === l.bookingId); if (b) c['booking.when'] = `${kit.fmtDate(b.date)} ${b.start}`;
    if (l.quoteCents) { c['quote.subtotal'] = cents(l.quoteCents); c['quote.total'] = cents(Math.round(l.quoteCents * (/new zealand|\bnz\b/i.test(l.location) ? 1.15 : 1.1))); }
  } else if (/^C-/.test(target)) {
    const cust = kit.customer(target); if (!cust) return c;
    const p = cust.contacts[0]; const ss = kit.S.sites.filter(s => s.customerId === cust.id);
    Object.assign(c, { 'contact.name': p?.name, 'contact.first': p?.name?.split(' ')[0], 'contact.email': p?.email, company: cust.name });
    if (ss.length === 1) Object.assign(c, { 'site.name': ss[0].name, 'site.address': ss[0].address, 'site.nextDue': kit.fmtDate(ss[0].nextDue) });
  }
  if (!c['owner.name']) c['owner.name'] = me;
  return c;
}
function merge(text, ctx) {
  const missing = new Set();
  const out = String(text || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => { if (ctx[k] == null || ctx[k] === '') { missing.add(k); return `[${k}?]`; } return ctx[k]; });
  return { out, missing: [...missing] };
}
function mergeFor(tpl, target) {
  const ctx = mergeContext(target);
  const s = merge(tpl.subject, ctx), b = merge(tpl.body, ctx);
  return { subject: s.out, body: b.out, missing: [...new Set([...s.missing, ...b.missing])], to: ctx['contact.email'] };
}
const targetOptions = () => [
  ...kit.S.jobs.map(j => [j.id, `${j.id} · ${j.type} · ${kit.customer(j.customerId)?.name} · ${kit.site(j.siteId)?.name}`]),
  ...kit.S.leads.filter(l => !['won', 'lost'].includes(l.stage)).map(l => [l.id, `${l.id} · lead · ${l.company}`]),
  ...kit.S.customers.map(c => [c.id, `${c.id} · customer · ${c.name}`]),
];

// ---------- pipeline ----------
function estimateCents(l) {
  const bays = Number((`${l.size || ''} ${l.message || ''}`.match(/(\d{1,4})\s*(?:pallet\s*)?bays?/i) || [])[1] || 0);
  const sites = Number((`${l.size || ''}`.match(/(\d{1,3})\s*sites/i) || [])[1] || 0);
  if (sites) return sites * 120000;
  return bays ? Math.max(45000, bays * 3000) + 24000 : 120000;
}
function deals() {
  const P = G().probs, out = [];
  const month = d => (d || kit.today()).slice(0, 7);
  for (const l of kit.S.leads.filter(x => ['new', 'contacted', 'quoted'].includes(x.stage))) {
    const b = G().bookings.find(x => x.id === l.bookingId);
    const close = b ? b.date : kit.addDays((l.createdAt || '').slice(0, 10) || kit.today(), l.stage === 'quoted' ? 21 : 45);
    out.push({ ref: l.id, href: `#/lead/${l.id}`, name: l.company, stage: `lead-${l.stage}`, value: l.quoteCents || estimateCents(l), estimated: !l.quoteCents, owner: l.owner || '—', close: month(close < kit.today() ? kit.today() : close) });
  }
  for (const j of kit.S.jobs) {
    let stage = null, value = 0;
    if (j.type === 'inspection' && j.stage === 'enquiry') { stage = 'job-enquiry'; value = Math.max(45000, kit.S.assets.filter(a => a.siteId === j.siteId).length * 3000) + 24000; }
    if (j.type === 'inspection' && j.stage === 'quoted') { stage = j.quote?.state === 'ACCEPTED' ? 'job-accepted' : 'job-quoted'; value = kit.jobTotal(j); }
    if (j.type === 'repair' && ['draft', 'quoted', 'customer approved'].includes(j.stage)) { stage = { draft: 'repair-draft', quoted: 'repair-quoted', 'customer approved': 'repair-approved' }[j.stage]; value = kit.sum(j.lines || [], l => l.cents); }
    if (!stage) continue;
    out.push({ ref: j.id, href: `#/job/${j.id}`, name: `${kit.customer(j.customerId)?.name} · ${kit.site(j.siteId)?.name}`, stage, value, estimated: stage === 'job-enquiry', owner: j.inspector || '—', close: month(j.booking?.at?.slice(0, 10) || kit.addDays(kit.today(), 14)) });
  }
  for (const a of G().agreements.filter(x => x.status === 'active' && kit.daysUntil(x.nextDue) <= 90)) {
    out.push({ ref: a.id, href: '#/agreements', name: `${kit.customer(a.customerId)?.name} · ${kit.site(a.siteId)?.name} (renewal)`, stage: 'renewal', value: a.priceCents, estimated: false, owner: '—', close: month(a.nextDue < kit.today() ? kit.today() : a.nextDue) });
  }
  return out.map(d => ({ ...d, prob: P[d.stage] ?? 0, weighted: Math.round(d.value * (P[d.stage] ?? 0) / 100) }));
}

// ---------- bookings API (contract) ----------
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
function createProvisional(input = {}) {
  const { rule } = kit;
  const v = Object.fromEntries(Object.entries(input).map(([k, x]) => [k, typeof x === 'string' ? x.trim() : x]));
  rule(v.name && v.company && v.location, 'Please fill in your name, company and site location.');
  rule(EMAIL.test(v.email || ''), 'Please enter a valid email address.');
  rule(/^\d{4}-\d{2}-\d{2}$/.test(v.date || '') && /^\d{2}:\d{2}$/.test(v.start || ''), 'Pick a date and time from the list.');
  rule(v.date > kit.today(), 'Online bookings start from tomorrow.');
  const svc = SERVICES.find(s => s[0] === v.service) || SERVICES[0];
  const slot = { date: v.date, start: v.start, staffId: v.staffId };
  rule(!bookedClash(slot), 'Sorry, someone just booked that time. Please pick another slot.');
  rule(!busyClash(slot), 'That time is no longer free in our calendar. Please pick another slot.');
  const utm = { ...(v.utm || {}) };
  const l = { id: kit.next('lead', 'L-'), name: v.name, email: v.email, phone: v.phone || '', company: v.company, location: v.location, service: svc[0], size: v.size || '', timing: `Booked online for ${kit.fmtDate(v.date)} ${v.start}`, message: v.message || '', source: 'Website booking', stage: 'new', createdAt: new Date().toISOString() };
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'referrer', 'landing']) if (utm[k]) l[k] = String(utm[k]).slice(0, 300);
  const b = { id: kit.next('booking', 'BK-'), leadId: l.id, service: svc[0], jobType: svc[1], date: v.date, start: v.start, end: toTime(toMin(v.start) + SLOT_MINUTES), staffId: v.staffId || null, status: 'provisional', createdAt: l.createdAt };
  l.bookingId = b.id;
  kit.S.leads.unshift(l);
  G().bookings.unshift(b);
  const ev = kit.send('Outlook', 'Calendar event', `${staffName(b.staffId)} · shared inspections calendar`, `TENTATIVE: ${svc[0]} · ${l.company}`, `${kit.fmtDate(b.date)} ${b.start}–${b.end}\n${l.location}\nProvisional online booking ${b.id}. Office to confirm.`, b.id, 'Simulated (tentative)');
  b.eventId = `OUT-EVT-${ev.id.slice(3)}`;
  b.graphKey = queueCalendar('create', b, l)?.key || null;
  kit.send('Outlook', 'Auto-reply draft', l.email, `Provisional booking ${b.id}: ${kit.fmtDate(b.date)} ${b.start}`, `Hi ${l.name},\n\nThanks for booking a ${svc[0].toLowerCase()} for ${kit.fmtDate(b.date)} at ${b.start}. This is a provisional booking: we'll confirm by email within one business day once we've checked site access and travel.\n\nRACKVANT\n\n(Sandbox: not sent)`, l.id, 'Draft (not sent)');
  kit.send('Slack', 'Channel post', '#bookings', `Online booking: ${l.company}`, `${svc[0]} on ${kit.fmtDate(b.date)} ${b.start} with ${staffName(b.staffId)} (provisional)`, b.id);
  kit.S.events.unshift({ at: l.createdAt, text: `Provisional online booking ${b.id} from ${l.company}`, by: 'Website', ref: l.id });
  kit.emit('lead:new', { lead: l, booking: b });
  kit.emit('booking:provisional', { lead: l, booking: b });
  kit.api.notify?.('office', `Online booking ${b.id} from ${l.company} needs confirming`, b.id);
  kit.api.audit?.({ at: l.createdAt, by: 'Website visitor', action: 'booking.provisional', ref: b.id, detail: `${b.date} ${b.start}` });
  return { lead: l, booking: b };
}

// ---------- agreements ----------
function addMonths(d, n) { const x = new Date(d + 'T12:00'); x.setMonth(x.getMonth() + n); return localDay(x); }
function runRenewals(windowDays = 30) {
  const made = [], skipped = [];
  for (const a of G().agreements.filter(x => x.status === 'active')) {
    if (kit.daysUntil(a.nextDue) > windowDays) continue;
    const open = kit.S.jobs.find(j => j.siteId === a.siteId && j.type === 'inspection' && !['approved', 'invoiced'].includes(j.stage));
    if (open) { a.lastRun = { at: new Date().toISOString(), result: `Skipped: ${open.id} is already open for this site` }; skipped.push([a, open]); continue; }
    const j = kit.createJob(a.customerId, a.siteId);
    const cust = kit.customer(a.customerId), s = kit.site(a.siteId);
    j.title = 'Annual racking inspection (service agreement)';
    j.agreementId = a.id;
    j.quote = { id: kit.next('quote', 'XQ-0'), lines: [{ text: `Annual racking inspection under service agreement ${a.id} (${a.frequencyMonths}-monthly)`, cents: a.priceCents }], state: 'ACCEPTED', acceptedBy: 'Service agreement', acceptedAt: new Date().toISOString() };
    j.stage = 'quoted'; j.readyToBook = true;
    kit.jobAct(j, `Generated from service agreement ${a.id} (due ${kit.fmtDate(a.nextDue)}); price pre-agreed, ready to book`);
    kit.send('Outlook', 'Email draft', cust.contacts[0]?.email, `Your ${s.name} inspection is due ${kit.fmtDate(a.nextDue)}`, `Hi ${cust.contacts[0]?.name?.split(' ')[0]},\n\nUnder your service agreement ${a.id}, ${s.name} is due for its inspection on ${kit.fmtDate(a.nextDue)}. The agreed price is ${cents(a.priceCents)} ex GST. Reply with a couple of dates that suit and we'll lock one in.\n\nRACKVANT`, j.id, 'Draft (not sent)');
    a.jobs.push(j.id); a.lastRun = { at: new Date().toISOString(), result: `Created ${j.id}` };
    a.nextDue = addMonths(a.nextDue, Number(a.frequencyMonths) || 12);
    made.push([a, j]);
  }
  return { made, skipped };
}

// ---------- views ----------
const sectionTabs = cur => `<div class="actions" style="margin:-6px 0 14px">${[['pipeline', 'Pipeline'], ['funnel', 'Funnel'], ['bookings', 'Bookings & callbacks'], ['nurture', 'Nurture'], ['agreements', 'Agreements'], ['inbox', 'Shared inbox'], ['templates', 'Templates'], ['calsync', 'Calendar sync']].map(([k, t]) => `<a class="btn small ${k === cur ? 'primary' : ''}" href="#/${k}">${t}</a>`).join('')}</div>`;

function viewBook() {
  const V = kit.V;
  const svcName = V.book.service || SERVICES[0][0];
  const svc = SERVICES.find(s => s[0] === svcName) || SERVICES[0];
  const { list } = openSlots(svc[1], 14);
  const byDate = {};
  for (const s of list) (byDate[s.date] ||= []).push(s);
  const days = Object.keys(byDate).slice(0, 8);
  const a = attribution();
  const isVisitor = kit.role === 'visitor';
  return kit.head('Book a racking inspection', 'Pick a service and a time that suits. Times shown are when an inspector is actually free. We confirm every online booking by email within one business day.', isVisitor ? '' : '<span class="small muted">Staff preview of the public page</span>') +
  `<div class="card"><div class="row"><div><label for="book-service"><b>1. Service</b></label><select id="book-service" class="btn" style="font-weight:400">${SERVICES.map(s => `<option ${s[0] === svc[0] ? 'selected' : ''}>${esc(s[0])}</option>`).join('')}</select><p class="small muted">${esc(svc[2])}</p></div></div>
   <h3 class="mt">2. Pick a time <small>2-hour arrival window, weekdays</small></h3>
   ${days.length ? `<div class="gw-days">${days.map(d => `<div class="gw-day"><b>${new Date(d + 'T00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}</b>${byDate[d].map(s => `<button class="btn small gw-slot" data-act="book-slot" data-date="${s.date}" data-start="${esc(s.start)}" data-staff="${esc(s.staffId)}" data-service="${esc(svc[0])}">${esc(s.start)} <span class="muted">· ${esc(staffName(s.staffId).split(' ')[0])}</span></button>`).join('')}</div>`).join('')}</div>` : '<div class="empty">No free times in the next two weeks. Request a callback instead.</div>'}
   <p class="small muted mt">Prefer to talk first? <a href="#/callback">Request a callback</a>. Your details are used only to respond to this booking (Privacy Act APP 5 / NZ Privacy Act 2020 IPP 3).</p></div>
   <p class="small muted">Sandbox: arrived via ${esc(a.utm_source ? `${a.utm_source} / ${a.utm_medium || '—'} / ${a.utm_campaign || '—'}` : 'no UTM tags')} · landing ${esc(a.landing || '—')}. Add <code>?utm_source=…</code> to the URL to test attribution.</p>`;
}

function viewBooked(id) {
  const b = G().bookings.find(x => x.id === id);
  if (!b) return kit.head('Booking not found', 'That booking reference is not in this sandbox.');
  const l = kit.lead(b.leadId);
  return kit.head('Thanks, your booking is in', `Reference <b>${esc(b.id)}</b>. It is <b>provisional</b> until we confirm by email.`) +
  `<div class="card"><dl class="kv"><dt>Service</dt><dd>${esc(b.service)}</dd><dt>When</dt><dd>${kit.fmtDate(b.date)}, arrival ${esc(b.start)}–${esc(b.end)}</dd><dt>Inspector</dt><dd>${esc(staffName(b.staffId))}</dd><dt>Site</dt><dd>${esc(l?.location)}</dd><dt>Status</dt><dd>${kit.tag(b.status, b.status === 'confirmed' ? 'green' : 'amber')}</dd></dl>
  <p class="small muted">Before the visit, please have someone available who can clear aisles and pause forklift traffic near the bays being inspected.</p><a class="btn" href="#/book">Book another</a></div>`;
}

function viewCallback() {
  return kit.head('Talk to us', 'Ask for a call back at a time that suits, or a short Teams chat. A real person from our Sydney office replies.', '') +
  `<div class="grid g2"><div class="card"><h3>Request a callback</h3><p class="small muted">Tell us when to call. Business hours are 7:00 am to 5:00 pm, Monday to Friday.</p>${kit.btn('callback-request', 'Request a callback', 'primary', 'data-channel="callback"')}</div>
  <div class="card"><h3>Book a quick chat</h3><p class="small muted">A 15-minute Teams chat to talk through your site before we quote.</p>${kit.btn('callback-request', 'Request a chat', '', 'data-channel="chat"')}</div></div>
  <p class="small muted">Not for emergencies. If racking has collapsed or is unstable, keep people clear, offload if safe and call your WHS contact.</p>`;
}

function viewBookings() {
  const bs = G().bookings;
  const cbs = kit.S.leads.filter(l => l.callbackAt).sort((a, b) => a.callbackAt.localeCompare(b.callbackAt));
  const ready = kit.S.jobs.filter(j => j.readyToBook && j.stage === 'quoted');
  return kit.head('Online bookings & callbacks', 'Provisional bookings from the website, callback and chat requests, and accepted quotes waiting for a date.', `<a class="btn" href="#/book">Open public booking page</a>`) + sectionTabs('bookings') +
  `<div class="card"><h3>Provisional online bookings <small>confirm or decline</small></h3>${bs.length ? `<div class="table-wrap"><table><thead><tr><th>Ref</th><th>Who</th><th>Service</th><th>When</th><th>Inspector</th><th>Status</th><th></th></tr></thead><tbody>${bs.map(b => { const l = kit.lead(b.leadId); return `<tr data-booking="${b.id}"><td><b>${b.id}</b></td><td><a href="#/lead/${b.leadId}">${esc(l?.company)}</a><br><span class="small muted">${esc(l?.name)}</span></td><td>${esc(b.service)}</td><td>${kit.fmtDate(b.date)} ${esc(b.start)}</td><td>${esc(staffName(b.staffId))}</td><td>${kit.tag(b.status, b.status === 'confirmed' ? 'green' : b.status === 'declined' ? 'red' : 'amber')}</td><td class="actions">${b.status === 'provisional' ? kit.btn('booking-confirm', 'Confirm', 'small primary', `data-id="${b.id}"`) + kit.btn('booking-decline', 'Decline', 'small', `data-id="${b.id}"`) : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<div class="empty">No online bookings yet. Switch "Playing as" to Website visitor and book a slot.</div>'}</div>
  <div class="card mt"><h3>Callback and chat requests</h3>${cbs.length ? `<ul class="list">${cbs.map(l => `<li data-callback="${l.id}"><span><a href="#/lead/${l.id}"><b>${esc(l.company)}</b></a> · ${esc(l.name)} · ${esc(l.phone || l.email)}<br><span class="small muted">${l.channel === 'chat' ? 'Teams chat' : 'Phone call'} requested for <b>${kit.fmtDateTime(l.callbackAt)}</b> · owner ${esc(l.owner || 'unassigned')}</span></span><span>${l.callbackDone ? kit.tag('done', 'green') : (new Date(l.callbackAt) < new Date() ? kit.tag('overdue', 'red') : kit.tag('due', 'amber')) + ' ' + kit.btn('callback-done', 'Mark called', 'small', `data-id="${l.id}"`)}</span></li>`).join('')}</ul>` : '<div class="empty">No callback requests.</div>'}</div>
  <div class="card mt"><h3>Accepted quotes ready to book</h3>${ready.length ? `<ul class="list">${ready.map(j => `<li><span><a href="#/job/${j.id}"><b>${j.id}</b></a> · ${esc(kit.customer(j.customerId)?.name)} · ${esc(kit.site(j.siteId)?.name)}<br><span class="small muted">${j.agreementId ? `Service agreement ${esc(j.agreementId)}` : `Accepted online by ${esc(j.quote?.acceptedBy)}`} · ${cents(kit.jobTotal(j))} ex GST</span></span>${kit.tag('ready to book', 'green')}</li>`).join('')}</ul>` : '<div class="empty">Nothing waiting for a date.</div>'}</div>`;
}

function viewPipeline() {
  const ds = deals();
  const P = G().probs;
  const order = Object.keys(DEFAULT_PROBS);
  const total = kit.sum(ds, d => d.value), weighted = kit.sum(ds, d => d.weighted);
  const months = [];
  for (let i = 0; i < 6; i++) { const d = new Date(kit.today() + 'T12:00'); d.setDate(1); d.setMonth(d.getMonth() + i); months.push(localDay(d).slice(0, 7)); }
  const byMonth = months.map(m => [m, kit.sum(ds.filter(d => d.close === m), d => d.weighted), kit.sum(ds.filter(d => d.close === m), d => d.value)]);
  const later = kit.sum(ds.filter(d => d.close > months[5]), d => d.weighted);
  const max = Math.max(1, ...byMonth.map(x => x[2]));
  return kit.head('Sales pipeline', 'Every open lead, quote, repair and upcoming renewal with its value, stage probability and expected month. Weighted = value × probability.', kit.btn('pipe-probs', 'Edit stage probabilities')) + sectionTabs('pipeline') +
  `<div class="grid g3"><div class="card kpi"><span>Open deals</span><b>${ds.length}</b><small>${ds.filter(d => d.estimated).length} with estimated value</small></div><div class="card kpi"><span>Pipeline value</span><b id="pipe-total">${cents(total)}</b><small>ex GST</small></div><div class="card kpi"><span>Weighted forecast</span><b id="pipe-weighted" data-cents="${weighted}">${cents(weighted)}</b><small>probability-weighted, ex GST</small></div></div>
  <div class="card mt"><h3>Forecast by month <small>bar = full value, fill = weighted</small></h3><div class="table-wrap"><table><thead><tr><th>Month</th><th style="width:45%"></th><th>Weighted</th><th>Full value</th></tr></thead><tbody>${byMonth.map(([m, w, v]) => `<tr data-month="${m}"><td>${new Date(m + '-01T12:00').toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}</td><td><span class="gw-bar" style="width:${Math.round(v / max * 100)}%"><span style="width:${v ? Math.round(w / v * 100) : 0}%"></span></span></td><td><b>${cents(w)}</b></td><td>${cents(v)}</td></tr>`).join('')}${later ? `<tr><td>Later</td><td></td><td><b>${cents(later)}</b></td><td></td></tr>` : ''}</tbody></table></div></div>
  ${order.filter(st => ds.some(d => d.stage === st)).map(st => { const rows = ds.filter(d => d.stage === st); return `<div class="card mt" data-stage="${st}"><h3>${esc(PROB_LABELS[st])} <small>${P[st]}% · ${rows.length} deal${rows.length === 1 ? '' : 's'} · ${cents(kit.sum(rows, d => d.value))} → ${cents(kit.sum(rows, d => d.weighted))} weighted</small></h3><div class="table-wrap"><table><thead><tr><th>Deal</th><th>Owner</th><th>Expected</th><th>Value</th><th>Prob.</th><th>Weighted</th></tr></thead><tbody>${rows.map(d => `<tr class="click gw-deal" data-act="nav" data-to="${d.href}" data-ref="${esc(d.ref)}" data-value="${d.value}" data-prob="${d.prob}" data-weighted="${d.weighted}"><td><b>${esc(d.ref)}</b> · ${esc(d.name)}</td><td>${esc(d.owner)}</td><td>${esc(d.close)}</td><td>${cents(d.value)}${d.estimated ? ' <span class="small muted">est.</span>' : ''}</td><td>${d.prob}%</td><td><b>${cents(d.weighted)}</b></td></tr>`).join('')}</tbody></table></div></div>`; }).join('')}`;
}

function funnelRows(key) {
  const rows = {};
  for (const l of kit.S.leads) {
    const k = key(l);
    const r = rows[k] ||= { k, enquiries: 0, quoted: 0, won: 0, revenue: 0 };
    r.enquiries++;
    if (l.stage === 'quoted' || l.stage === 'won' || l.quoteCents) r.quoted++;
    if (l.stage === 'won') {
      r.won++;
      const inv = l.customerId ? kit.sum(kit.S.jobs.filter(j => j.customerId === l.customerId && j.invoice), j => j.invoice.cents) : 0;
      r.revenue += inv || l.wonCents || l.quoteCents || 0;
    }
  }
  return Object.values(rows).sort((a, b) => b.enquiries - a.enquiries || a.k.localeCompare(b.k));
}
function viewFunnel() {
  const bySrc = funnelRows(sourceOf);
  const byCamp = funnelRows(l => `${sourceOf(l)} / ${l.utm_medium || '—'} / ${l.utm_campaign || '—'}`);
  const pct = (a, b) => b ? `${Math.round(a / b * 100)}%` : '—';
  const table = (rows, attr) => `<div class="table-wrap"><table><thead><tr><th>${attr === 'src' ? 'Source' : 'Source / medium / campaign'}</th><th>Enquiries</th><th>Quoted</th><th>Won</th><th>Win rate</th><th>Revenue (ex GST)</th></tr></thead><tbody>${rows.map(r => `<tr data-${attr}="${esc(r.k)}" data-enquiries="${r.enquiries}" data-quoted="${r.quoted}" data-won="${r.won}" data-revenue="${r.revenue}"><td><b>${esc(r.k)}</b></td><td>${r.enquiries}</td><td>${r.quoted} <span class="small muted">${pct(r.quoted, r.enquiries)}</span></td><td>${r.won}</td><td>${pct(r.won, r.enquiries)}</td><td><b>${cents(r.revenue)}</b></td></tr>`).join('')}<tr><td><b>Total</b></td><td>${kit.sum(rows, r => r.enquiries)}</td><td>${kit.sum(rows, r => r.quoted)}</td><td>${kit.sum(rows, r => r.won)}</td><td>${pct(kit.sum(rows, r => r.won), kit.sum(rows, r => r.enquiries))}</td><td><b>${cents(kit.sum(rows, r => r.revenue))}</b></td></tr></tbody></table></div>`;
  const max = Math.max(1, ...bySrc.map(r => r.enquiries));
  return kit.head('Marketing funnel', 'Where enquiries come from and which sources turn into paid work. Source is the UTM source captured from the website, otherwise how the lead came in. Revenue is invoiced work for the won customer, or the won quote value until invoiced.') + sectionTabs('funnel') +
  `<div class="card"><h3>By source</h3>${table(bySrc, 'src')}</div>
  <div class="card mt"><h3>Enquiries → quoted → won</h3>${bySrc.map(r => `<div class="between small" style="margin-bottom:6px"><span style="width:150px">${esc(r.k)}</span><span style="flex:1"><span class="gw-bar" style="width:${Math.round(r.enquiries / max * 100)}%"><span style="width:${Math.round(r.quoted / r.enquiries * 100)}%"></span></span><span class="gw-bar won" style="width:${Math.round(r.enquiries / max * 100)}%"><span style="width:${Math.round(r.won / r.enquiries * 100)}%"></span></span></span><b style="width:40px;text-align:right">${r.enquiries}</b></div>`).join('')}<p class="small muted">Upper bar: share quoted. Lower bar: share won.</p></div>
  <div class="card mt"><h3>By campaign</h3>${table(byCamp, 'camp')}</div>`;
}

function viewNurture() {
  const ns = G().nurture;
  const due = ns.filter(n => n.status === 'scheduled' && n.due <= kit.today() && !stopReason(kit.lead(n.leadId)));
  const leads = [...new Set(ns.map(n => n.leadId))].map(id => kit.lead(id)).filter(Boolean);
  return kit.head('Nurture follow-ups', 'Leads that have not been won or lost get follow-up emails on day 2, 7 and 21. They are drafts in the Outlook outbox for a person to check and send. A reply from the lead, or marking it won or lost, stops the sequence.', kit.btn('nurture-run', `Draft due follow-ups (${due.length})`, 'primary')) + sectionTabs('nurture') +
  `<div class="gate"><b>Spam Act 2003 / NZ Unsolicited Electronic Messages Act 2007</b><p class="small">These are follow-ups to an enquiry the person made (inferred consent). Each draft names RACKVANT and tells them how to stop further follow-ups.</p></div>
  <div class="table-wrap mt"><table><thead><tr><th>Lead</th><th>Stage</th><th>Day 2</th><th>Day 7</th><th>Day 21</th><th></th></tr></thead><tbody>${leads.map(l => { const steps = NURTURE_DAYS.map(d => ns.find(n => n.leadId === l.id && n.day === d)); return `<tr data-nurture="${l.id}"><td><a href="#/lead/${l.id}"><b>${esc(l.company)}</b></a><br><span class="small muted">${esc(l.email)}</span></td><td>${kit.tag(l.stage, kit.stageCls(l.stage))}</td>${steps.map(n => `<td>${!n ? '—' : n.status === 'drafted' ? kit.tag('drafted', 'green') : n.status === 'stopped' ? `${kit.tag('stopped', 'grey')}<br><span class="small muted">${esc(n.reason)}</span>` : `${kit.tag(n.due <= kit.today() ? 'due now' : 'scheduled', n.due <= kit.today() ? 'amber' : 'blue')}<br><span class="small muted">${kit.fmtDate(n.due)}</span>`}</td>`).join('')}<td>${steps.some(n => n?.status === 'scheduled') ? kit.btn('nurture-reply', 'Simulate a reply', 'small', `data-id="${l.id}"`) : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
}

function viewAgreements() {
  const as = G().agreements;
  return kit.head('Service agreements', 'Annual (or more frequent) inspection contracts. "Run renewals" creates the next inspection job, at the agreed price and ready to book, for every agreement due in the next 30 days.', kit.btn('agreements-run', 'Run renewals', 'primary') + kit.btn('agreement-new', '+ Agreement')) + sectionTabs('agreements') +
  `<div class="grid g3"><div class="card kpi"><span>Active agreements</span><b>${as.filter(a => a.status === 'active').length}</b></div><div class="card kpi"><span>Contracted annual value</span><b>${cents(kit.sum(as.filter(a => a.status === 'active'), a => Math.round(a.priceCents * 12 / (Number(a.frequencyMonths) || 12))))}</b><small>ex GST</small></div><div class="card kpi"><span>Due in 30 days</span><b>${as.filter(a => a.status === 'active' && kit.daysUntil(a.nextDue) <= 30).length}</b></div></div>
  <div class="table-wrap mt"><table><thead><tr><th>Ref</th><th>Customer / site</th><th>Price ex GST</th><th>Started</th><th>Every</th><th>Next due</th><th>Jobs</th><th>Last run</th></tr></thead><tbody>${as.map(a => { const c = kit.customer(a.customerId), d = kit.daysUntil(a.nextDue); return `<tr data-agreement="${a.id}"><td><b>${a.id}</b><br>${kit.tag(a.status, a.status === 'active' ? 'green' : 'grey')}</td><td>${esc(c?.name)}<br><span class="small muted">${esc(kit.site(a.siteId)?.name)}</span></td><td>${cents(a.priceCents)}<br><span class="small muted">+ GST ${Math.round(kit.gstRate(c) * 100)}%</span></td><td>${kit.fmtDate(a.start)}</td><td>${a.frequencyMonths} months</td><td>${kit.fmtDate(a.nextDue)}<br>${kit.tag(d < 0 ? `${-d} d overdue` : `in ${d} d`, d < 0 ? 'red' : d <= 30 ? 'amber' : 'grey')}</td><td>${a.jobs.map(j => `<a href="#/job/${j}">${j}</a>`).join(', ') || '—'}</td><td class="small">${esc(a.lastRun?.result || '—')}</td></tr>`; }).join('')}</tbody></table></div>`;
}

function viewInbox() {
  const f = kit.V.inbox.f || 'all';
  const list = G().emails.filter(e => f === 'all' || (f === 'unmatched' ? !e.match : !!e.match));
  return kit.head('Shared inbox', 'enquiries@ shared mailbox (simulated Microsoft 365). Each email is matched to a customer or lead by sender address, then by company domain. Link the rest by hand; they then show on that record\'s timeline.', kit.btn('inbox-new', 'Simulate incoming email') + ['all', 'unmatched', 'matched'].map(x => kit.btn('inbox-filter', x[0].toUpperCase() + x.slice(1), x === f ? 'primary' : '', `data-f="${x}"`)).join('')) + sectionTabs('inbox') +
  (list.map(e => `<div class="msg" data-email="${e.id}"><header><span><span class="channel" style="color:#0f6cbd">Outlook · inbound</span><br><b>${esc(e.subject)}</b><br><span class="small muted">From ${esc(e.fromName ? `${e.fromName} <${e.from}>` : e.from)}</span></span><span class="small muted" style="text-align:right">${kit.fmtDateTime(e.at)}<br>${e.match ? `${kit.tag(`${e.match.type} · by ${e.match.by}`, e.match.by === 'manual' ? 'blue' : 'green')}<br><a href="${matchHref(e.match)}">${esc(matchLabel(e.match))}</a>` : `${kit.tag('unmatched', 'amber')}<br>${kit.btn('inbox-link', 'Link to record', 'small primary', `data-id="${e.id}"`)}`}</span></header><pre>${esc(e.body)}</pre></div>`).join('') || '<div class="empty">No emails here.</div>');
}

function timeline(kind, id) {
  const refs = new Set([id]);
  if (kind === 'customer') { kit.S.jobs.filter(j => j.customerId === id).forEach(j => refs.add(j.id)); kit.S.sites.filter(s => s.customerId === id).forEach(s => refs.add(s.id)); }
  if (kind === 'lead') { const l = kit.lead(id); if (l?.bookingId) refs.add(l.bookingId); }
  const inbound = G().emails.filter(e => e.match?.type === kind && e.match.id === id).map(e => ({ at: e.at, dir: 'in', subject: e.subject, who: e.from, body: e.body, extra: `matched by ${e.match.by}` }));
  const outbound = kit.S.outbox.filter(o => o.channel === 'Outlook' && refs.has(o.ref) && !/Calendar/.test(o.kind)).map(o => ({ at: o.at, dir: 'out', subject: o.subject, who: o.to, body: o.body, extra: o.status }));
  const items = [...inbound, ...outbound].sort((a, b) => b.at.localeCompare(a.at));
  return `<div class="card mt gw-timeline"><h3>Email timeline <small>Microsoft 365 shared inbox + Outlook drafts</small></h3>${items.length ? `<ul class="list feed">${items.slice(0, 20).map(i => `<li><span>${kit.tag(i.dir === 'in' ? 'received' : 'sent/draft', i.dir === 'in' ? 'blue' : 'grey')} <b>${esc(i.subject)}</b><br><span class="small muted">${i.dir === 'in' ? 'from' : 'to'} ${esc(i.who)} · ${esc(i.extra)}</span><details class="small"><summary>Show</summary><pre>${esc(i.body)}</pre></details></span><time>${kit.fmtDateTime(i.at)}</time></li>`).join('')}</ul>` : '<div class="empty">No emails yet.</div>'}</div>`;
}

function viewTemplates() {
  const ts = G().templates;
  return kit.head('Email templates', 'Reusable Outlook emails with merge fields. Pick a job, lead or customer and the fields fill in; anything missing is flagged before a draft is saved.', kit.btn('tpl-new', '+ Template', 'primary')) + sectionTabs('templates') +
  `<div class="card"><h3>Merge fields</h3><p class="small">${['contact.first', 'contact.name', 'company', 'site.name', 'site.address', 'site.nextDue', 'job.id', 'quote.id', 'quote.subtotal', 'quote.total', 'booking.when', 'lead.service', 'owner.name', 'me.name'].map(f => `<code>{{${f}}}</code>`).join(' ')}</p><p class="small muted">quote.total includes GST (10% AU, 15% NZ). quote.subtotal is ex GST.</p></div>
  <div class="grid g2 mt">${ts.map(t => `<div class="card" data-template="${t.id}"><div class="between"><h3>${esc(t.name)} <small>${t.id}</small></h3><span class="actions">${kit.btn('tpl-use', 'Use', 'small primary', `data-tpl="${t.id}"`)}${kit.btn('tpl-edit', 'Edit', 'small', `data-tpl="${t.id}"`)}</span></div><p class="small"><b>${esc(t.subject)}</b></p><pre class="small" style="white-space:pre-wrap">${esc(t.body)}</pre></div>`).join('')}</div>`;
}

function viewCalsync() {
  const out = [
    ...kit.S.jobs.flatMap(j => kit.visits(j).map(v => ({ ref: j.id, href: `#/job/${j.id}`, what: `${j.type === 'repair' ? 'Repair' : 'Inspection'}: ${kit.site(j.siteId)?.name}`, when: `${v.date}T${v.start}`, who: j.type === 'repair' ? kit.sub(j.subcontractorId)?.name : j.inspector, event: j.booking.calendarId || G().jobEvents[j.id], status: (j.booking.calendarId || G().jobEvents[j.id]) ? 'Synced' : 'Not synced' }))),
    ...G().bookings.filter(b => b.status !== 'declined').map(b => ({ ref: b.id, href: `#/lead/${b.leadId}`, what: `Online booking: ${kit.lead(b.leadId)?.company}`, when: `${b.date}T${b.start}`, who: staffName(b.staffId), event: b.eventId, status: b.eventId ? (b.status === 'confirmed' ? 'Synced' : 'Synced (tentative)') : 'Not synced' })),
  ].sort((a, b) => b.when.localeCompare(a.when));
  const busy = [...G().busy].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return kit.head('Outlook calendar sync', 'Two-way model of Microsoft 365 calendars. CRM bookings are pushed out as Outlook events. Busy time in each person\'s Outlook calendar is pulled in (free/busy only, no private details) and blocks those times on the public booking page.', kit.btn('cal-sync', 'Sync now', 'primary') + kit.btn('busy-add', '+ Outlook busy time')) + sectionTabs('calsync') +
  `<p class="small muted">Last sync: ${G().lastSync ? kit.fmtDateTime(G().lastSync) : 'not yet'} · Model only: in production this uses Microsoft Graph (Calendars.ReadWrite, getSchedule) with the business's own tenant consent.</p>
  <div class="grid g2"><div class="card"><h3>Outgoing: CRM → Outlook</h3><ul class="list">${out.map(o => `<li data-out="${esc(o.ref)}"><span><a href="${o.href}"><b>${esc(o.ref)}</b></a> · ${esc(o.what)}<br><span class="small muted">${kit.fmtDateTime(o.when)} · ${esc(o.who || '—')} · ${esc(o.event || 'no event id')}</span></span>${kit.tag(o.status, o.status.startsWith('Synced') ? 'green' : 'amber')}</li>`).join('') || '<li class="muted">No bookings.</li>'}</ul></div>
  <div class="card"><h3>Incoming: Outlook busy time</h3><ul class="list">${busy.map(b => `<li data-busy="${b.id}"><span><b>${esc(staffName(b.staffId))}</b> · ${kit.fmtDate(b.date)} ${esc(b.start)}–${esc(b.end)}<br><span class="small muted">${esc(b.subject)} · ${esc(b.source)}</span></span>${kit.btn('busy-remove', 'Remove', 'small', `data-id="${b.id}"`)}</li>`).join('') || '<li class="muted">No busy time.</li>'}</ul></div></div>`;
}

function viewQuotes() {
  const cid = kit.role === 'customer' ? kit.ROLES.customer.customerId : (kit.V.portal.cid || 'C-001');
  const c = kit.customer(cid);
  const qs = kit.S.jobs.filter(j => j.customerId === cid && j.type === 'inspection' && j.quote && ['quoted'].includes(j.stage));
  const rate = kit.gstRate(c);
  return kit.head('Quotes', kit.role === 'customer' ? 'Review and accept inspection quotes online. Once accepted we contact you to lock in a date.' : `Preview of ${esc(c?.name)}'s quotes page.`) +
  `<div class="portal"><div class="portal-top"><b>RACKVANT · ${esc(c?.name)}</b><span class="small">${esc(c?.contacts[0]?.name)}</span></div><div class="portal-body">${qs.map(j => { const sub = kit.jobTotal(j), gst = Math.round(sub * rate); const accepted = j.quote.state === 'ACCEPTED'; return `<div class="card" data-quote="${j.id}" style="margin-bottom:12px"><div class="between"><div><h3>Quote ${esc(j.quote.id)} · ${esc(kit.site(j.siteId)?.name)}</h3><span class="small muted">Job ${j.id} · ${esc(kit.site(j.siteId)?.address)}</span></div>${accepted ? kit.tag(j.readyToBook ? 'accepted · ready to book' : 'accepted', 'green') : j.quote.state === 'DECLINED' ? kit.tag('declined', 'red') : kit.tag('awaiting your approval', 'amber')}</div>
    <ul class="list">${j.quote.lines.map(l => `<li><span>${esc(l.text)}</span><b>${cents(l.cents)}</b></li>`).join('')}<li><span>Subtotal ex GST</span><b>${cents(sub)}</b></li><li><span>GST ${Math.round(rate * 100)}%</span><b>${cents(gst)}</b></li><li><span><b>Total inc GST</b></span><b>${cents(sub + gst)}</b></li></ul>
    <p class="small muted">A visual inspection record against AS 4084.2. It is not an engineering certification. Valid 30 days.</p>
    ${accepted ? `<p class="small">Accepted by ${esc(j.quote.acceptedBy)} on ${kit.fmtDateTime(j.quote.acceptedAt)}${j.quote.po ? ` · PO ${esc(j.quote.po)}` : ''}.</p>` : j.quote.state === 'DECLINED' ? `<p class="small">Declined: ${esc(j.quote.declineReason)}</p><div class="actions">${kit.btn('quote-accept', 'Accept after all', '', `data-id="${j.id}"`)}</div>` : `<div class="actions">${kit.btn('quote-accept', 'Accept quote', 'primary', `data-id="${j.id}"`)}${kit.btn('quote-decline', 'Decline', '', `data-id="${j.id}"`)}</div>`}</div>`; }).join('') || '<div class="empty">No quotes waiting.</div>'}</div></div>`;
}

// ---------- module ----------
export default {
  id: 'growth',
  nav: [{ group: 'Grow the business', items: [['pipeline', 'Sales pipeline'], ['funnel', 'Marketing funnel'], ['bookings', 'Online bookings'], ['nurture', 'Nurture follow-ups'], ['agreements', 'Service agreements'], ['inbox', 'Shared inbox'], ['templates', 'Email templates'], ['calsync', 'Outlook calendar sync'], ['book', 'Public booking page']], who: 'staff' }],
  roleNav: { customer: [['quotes', 'Quotes to accept']], inspector: [['calsync', 'Outlook calendar sync']] },
  access: { customer: ['quotes'], inspector: ['calsync'] },

  seed(S, now, k) {
    kit = kit || k;
    const iso = d => new Date(d).toISOString();
    const dOnly = localDay;
    const DAY = 86400000;
    S.growth = { rr: 0, probs: { ...DEFAULT_PROBS }, bookings: [], busy: [], nurture: [], agreements: [], emails: [], templates: [], jobEvents: {}, lastSync: null };
    // historical attributed leads, for the funnel
    const hist = [
      { name: 'Wes Park', email: 'wes@coastalcold.example', company: 'Coastal Cold Chain', location: 'Wollongong NSW 2500, Australia', service: 'Racking inspection', size: '90 bays', message: 'Annual inspection.', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'nsw-racking-inspection', stage: 'won', wonCents: 214000, days: 80 },
      { name: 'Tia Rangi', email: 'tia@harbourfreight.example', company: 'Harbour Freight NZ', location: 'Tauranga 3110, New Zealand', service: 'Warehouse racking audit', size: '2 sites', message: 'Insurer wants a report.', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'nz-racking-audit', stage: 'lost', lostReason: 'Went with incumbent', quoteCents: 260000, days: 60 },
      { name: 'Dev Shah', email: 'dev@parcelhub.example', company: 'ParcelHub Logistics', location: 'Truganina VIC 3029, Australia', service: 'Racking inspection', size: '150 bays', message: 'Found you on LinkedIn.', utm_source: 'linkedin', utm_medium: 'social', utm_campaign: 'whs-month', stage: 'won', wonCents: 386000, days: 45 },
      { name: 'Amy Lowe', email: 'amy@brightbev.example', company: 'Bright Beverages', location: 'Hobart TAS 7000, Australia', service: 'Racking inspection', size: '40 bays', message: 'Quote please.', utm_source: 'linkedin', utm_medium: 'social', utm_campaign: 'whs-month', stage: 'lost', lostReason: 'Travel cost to Hobart', days: 40 },
    ];
    for (const h of hist) { const { days, ...rest } = h; S.leads.push({ id: kit.next('lead', 'L-'), phone: '', timing: '', source: 'Website', createdAt: iso(now - days * DAY), landing: '/', ...rest }); }
    S.leads.find(l => l.id === 'L-1001') && Object.assign(S.leads.find(l => l.id === 'L-1001'), { utm_source: S.leads.find(l => l.id === 'L-1001').utm_source || 'google', utm_medium: 'cpc', utm_campaign: 'vic-forklift-damage', landing: '/australia/' });
    // score + assign existing open leads, schedule nurture
    for (const l of S.leads) { l.score = scoreLead(l); if (['new', 'contacted', 'quoted'].includes(l.stage)) { if (!l.owner) assign(l); scheduleNurture(l); } }
    // quoted inspection job for Harbourline to accept online (SAL-03)
    const j = { id: kit.next('job', 'J-'), type: 'inspection', title: 'Annual racking inspection', customerId: 'C-001', siteId: 'S-002', stage: 'quoted', inspector: 'Jordan (inspector)', quote: { id: kit.next('quote', 'XQ-0'), lines: [{ text: 'Visual racking inspection, 18 bays, AS 4084.2 classification', cents: 72000 }, { text: 'Travel and report', cents: 24000 }], state: 'SENT', sentAt: iso(now - 2 * DAY) }, booking: null, acknowledgement: null, findings: [], approval: null, invoice: null, activity: [{ at: iso(now - 3 * DAY), text: 'Job created for the Eastern Creek re-inspection', by: 'Office admin' }, { at: iso(now - 2 * DAY), text: 'Quote sent to the customer portal', by: 'Office admin' }] };
    S.jobs.push(j);
    // service agreements (SAL-04)
    const site = id => S.sites.find(s => s.id === id);
    G().agreements.push(
      { id: 'SA-1', customerId: 'C-004', siteId: 'S-005', priceCents: 98000, start: dOnly(now - 20 * DAY), frequencyMonths: 12, nextDue: site('S-005').nextDue, status: 'active', jobs: [] },
      { id: 'SA-2', customerId: 'C-001', siteId: 'S-002', priceCents: 68000, start: dOnly(now - 565 * DAY), frequencyMonths: 12, nextDue: site('S-002').nextDue, status: 'active', jobs: ['J-2004'] },
      { id: 'SA-3', customerId: 'C-002', siteId: 'S-003', priceCents: 82000, start: dOnly(now - 755 * DAY), frequencyMonths: 12, nextDue: site('S-003').nextDue, status: 'active', jobs: [] },
      { id: 'SA-4', customerId: 'C-003', siteId: 'S-004', priceCents: 64000, start: dOnly(now - 120 * DAY), frequencyMonths: 6, nextDue: dOnly(now + 62 * DAY), status: 'active', jobs: [] },
    );
    // templates (EML-02) and nurture templates (WEB-07)
    const stop = '\n\nIf you would rather we did not follow up again, just reply "no thanks".\nRACKVANT (sample) · ABN 00 000 000 000';
    G().templates.push(
      { id: 'T-1', name: 'Quote follow-up', subject: 'Your RACKVANT quote {{quote.id}} for {{site.name}}', body: 'Hi {{contact.first}},\n\nJust checking you received quote {{quote.id}} for {{site.name}} (job {{job.id}}). The total is {{quote.total}} including GST.\n\nYou can accept it online in the customer portal, or reply with any questions.\n\nKind regards,\n{{me.name}}\nRACKVANT' },
      { id: 'T-2', name: 'Booking confirmation', subject: 'Inspection booked: {{site.name}} on {{booking.when}}', body: 'Hi {{contact.first}},\n\nYour racking inspection at {{site.name}} ({{site.address}}) is booked for {{booking.when}}. Job reference {{job.id}}.\n\nPlease have aisles clear and forklift traffic paused near the bays being inspected.\n\nRACKVANT' },
      { id: 'T-3', name: 'Re-inspection due', subject: '{{site.name}} is due for its annual inspection', body: 'Hi {{contact.first}},\n\n{{site.name}} is due for its annual racking inspection on {{site.nextDue}}. AS 4084.2 expects a competent person to inspect at least every 12 months. Reply with a few dates and we will book it in.\n\nRACKVANT' },
      { id: 'T-N2', name: 'Nurture day 2', subject: 'Your {{lead.service}} enquiry', body: 'Hi {{contact.first}},\n\nThanks again for getting in touch about {{lead.service}} for {{company}}. To quote accurately we only need an approximate bay count and a time when aisles can be cleared.\n\n{{owner.name}}' + stop },
      { id: 'T-N7', name: 'Nurture day 7', subject: 'What to expect from a racking inspection', body: 'Hi {{contact.first}},\n\nA quick note on how our inspections work: every bay gets a green, amber or red rating against AS 4084.2, with photos, and you get a register you can show your insurer and WHS committee.\n\nHappy to book a time that suits {{company}}.\n\n{{owner.name}}' + stop },
      { id: 'T-N21', name: 'Nurture day 21', subject: 'Still need a racking inspection?', body: 'Hi {{contact.first}},\n\nChecking in one last time about {{lead.service}}. If the timing is not right, no problem: we can send a reminder closer to your annual inspection date.\n\n{{owner.name}}' + stop },
    );
    // Microsoft 365 shared inbox (EML-01)
    const em = (o, ago) => receiveEmail({ at: iso(now - ago * DAY), ...o });
    em({ from: 'priya@harbourline.example', fromName: 'Priya Natarajan', subject: 'Re: Port Botany access tomorrow', body: 'Hi team, gatehouse has your inspector on the list for 7:45. Please bring photo ID.\nPriya' }, 0.5);
    em({ from: 'accounts@banksiahw.example', fromName: 'Banksia Accounts', subject: 'Supplier details form', body: 'Please complete the attached supplier form (ABN, bank details) before we can raise a PO.' }, 1);
    em({ from: 'lena@sunbelt.example', fromName: 'Lena Ortiz', subject: 'Re: Indicative quote', body: 'Thanks Lena here. We are reviewing the quote with finance this week.' }, 2);
    em({ from: 'facilities.nz.sample@gmail.invalid', fromName: 'Hemi Walker', subject: 'Racking question', body: 'Saw your van in Te Rapa. Do you inspect drive-in racking?' }, 0.3);
    // Outlook busy time for the first two field staff (EML-03)
    const ros = roster();
    let d = dOnly(now + DAY); const nextWk = x => { let y = x; while (!weekday(y)) y = kit.addDays(y, 1); return y; };
    d = nextWk(d);
    if (ros[0]) G().busy.push({ id: kit.next('busy', 'BZ-'), staffId: ros[0].id, date: d, start: '08:00', end: '12:00', subject: 'Busy', source: 'Outlook free/busy' });
    if (ros[1]) G().busy.push({ id: kit.next('busy', 'BZ-'), staffId: ros[1].id, date: nextWk(kit.addDays(d, 1)), start: '12:00', end: '17:00', subject: 'Busy', source: 'Outlook free/busy' });
  },

  install(k) {
    kit = k;
    const { V, A } = kit;
    captureAttribution();
    kit.api.booking = { createProvisional, openSlots: (jobType, days) => openSlots(jobType, days).list };
    // receiveEmail is also how the Microsoft 365 webhook (money.js, Sync & webhooks) drops a reply into the shared inbox.
    kit.api.growth = { scoreLead, deals, matchEmail, receiveEmail, merge: (text, target) => merge(text, mergeContext(target)).out };

    // visitor role: the public website pages
    kit.ROLES.visitor = { label: 'Website visitor (public)', note: 'What a member of the public sees on the website: online booking and callback requests. No CRM access.', can: ['public'], views: ['book', 'callback', 'booked'], home: 'book', nav: () => [['Website', [['book', 'Book an inspection'], ['callback', 'Request a callback']]]] };

    V.book = viewBook; V.booked = viewBooked; V.callback = viewCallback; V.bookings = viewBookings; V.pipeline = viewPipeline; V.funnel = viewFunnel; V.nurture = viewNurture; V.agreements = viewAgreements; V.inbox = viewInbox; V.templates = viewTemplates; V.calsync = viewCalsync; V.quotes = viewQuotes;

    // extend host lead / customer / portal pages
    const baseLead = V.lead;
    V.lead = id => {
      const html = baseLead(id); const l = kit.lead(id);
      if (!l || !G()) return html;
      const sc = l.score || scoreLead(l);
      const ns = G().nurture.filter(n => n.leadId === id);
      const b = G().bookings.find(x => x.id === l.bookingId);
      return html + `<div class="grid g3 mt">
        <div class="card gw-score"><h3>Lead score <small>fit + urgency</small></h3><div class="between"><b style="font-size:26px">${sc.total}</b>${kit.tag(sc.grade, gradeCls(sc.grade))}</div><p class="small">Fit ${sc.fit}/50 · Urgency ${sc.urgency}/50</p><ul class="small" style="margin:0;padding-left:16px">${sc.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul><p class="small mt">Owner: <b>${esc(l.owner || 'unassigned')}</b> ${kit.btn('lead-reassign', 'Reassign', 'small', `data-id="${l.id}"`)}</p></div>
        <div class="card gw-attr"><h3>Marketing attribution</h3><dl class="kv"><dt>Source</dt><dd>${esc(l.utm_source || '—')}</dd><dt>Medium</dt><dd>${esc(l.utm_medium || '—')}</dd><dt>Campaign</dt><dd>${esc(l.utm_campaign || '—')}</dd><dt>Landing page</dt><dd>${esc(l.landing || '—')}</dd><dt>Referrer</dt><dd>${esc(l.referrer || '—')}</dd>${b ? `<dt>Online booking</dt><dd>${esc(b.id)} · ${kit.fmtDate(b.date)} ${esc(b.start)} ${kit.tag(b.status, b.status === 'confirmed' ? 'green' : 'amber')}</dd>` : ''}${l.callbackAt ? `<dt>Call back</dt><dd>${kit.fmtDateTime(l.callbackAt)} (${esc(l.channel || 'callback')})</dd>` : ''}</dl></div>
        <div class="card"><h3>Follow-ups</h3>${l.repliedAt ? `<p class="small" id="lead-replied">${kit.tag('replied', 'green')} by email ${kit.fmtDateTime(l.repliedAt)}: follow-ups stopped</p>` : ''}<ul class="list">${ns.map(n => `<li><span>Day ${n.day} · ${kit.fmtDate(n.due)}</span>${kit.tag(n.status === 'stopped' ? `stopped: ${n.reason}` : n.status, n.status === 'drafted' ? 'green' : n.status === 'stopped' ? 'grey' : 'blue')}</li>`).join('') || '<li class="muted">No nurture sequence.</li>'}</ul><div class="actions mt">${kit.btn('tpl-use', 'Draft from template', 'small', `data-target="${l.id}"`)}</div></div></div>` + timeline('lead', id);
    };
    const baseCustomer = V.customer;
    V.customer = id => {
      const html = baseCustomer(id); const c = kit.customer(id);
      if (!c || !G()) return html;
      const ags = G().agreements.filter(a => a.customerId === id);
      return html + (ags.length ? `<div class="card mt"><h3>Service agreements</h3><ul class="list">${ags.map(a => `<li><span><b>${a.id}</b> · ${esc(kit.site(a.siteId)?.name)} · every ${a.frequencyMonths} months</span><span>${cents(a.priceCents)} · next ${kit.fmtDate(a.nextDue)}</span></li>`).join('')}</ul></div>` : '') + timeline('customer', id);
    };
    const basePortal = V.portal;
    V.portal = id => {
      const html = basePortal(id);
      const cid = kit.role === 'customer' ? kit.ROLES.customer.customerId : (V.portal.cid || 'C-001');
      const waiting = kit.S.jobs.filter(j => j.customerId === cid && j.type === 'inspection' && j.stage === 'quoted' && j.quote && !['ACCEPTED', 'DECLINED'].includes(j.quote.state));
      return (waiting.length ? `<div class="gate" style="margin-bottom:12px"><b>${waiting.length} inspection quote${waiting.length > 1 ? 's' : ''} waiting for your approval</b><p>${waiting.map(j => `${esc(j.quote.id)} · ${esc(kit.site(j.siteId)?.name)}`).join('<br>')} <a class="btn small primary" href="#/quotes">Review and accept</a></p></div>` : '') + html;
    };
    // keep the preview picker shared between portal and quotes
    V.portal.cid = basePortal.cid;

    // ----- actions -----
    A['book-slot'] = el => {
      const { date, start, staff, service } = el.dataset;
      kit.modal(`Book ${service} · ${kit.fmtDate(date)} ${start}`, `<div class="row">${kit.field('name', 'Your name')}${kit.field('email', 'Work email', { type: 'email' })}</div><div class="row">${kit.field('company', 'Company')}${kit.field('phone', 'Phone', { required: false })}</div>` + kit.field('location', 'Site address or suburb', { hint: 'e.g. Wetherill Park NSW 2164, Australia' }) + kit.field('size', 'Approximate number of bays', { required: false, hint: 'A guess is fine, e.g. 60 bays' }) + kit.field('message', 'Anything we should know?', { type: 'textarea', required: false }) + kit.field('consent', 'I agree RACKVANT can use these details to arrange this booking (see privacy notice).', { type: 'checkbox', value: 'yes' }), 'Request this time', v => {
        kit.rule(v.consent === 'yes', 'Please tick the consent box.');
        const { booking } = createProvisional({ ...v, service, date, start, staffId: staff, utm: attribution() });
        location.hash = `#/booked/${booking.id}`;
      }, `<p class="small muted">Inspector: ${esc(staffName(staff))}. This is a provisional booking; we confirm by email.</p>`);
    };
    A['callback-request'] = el => {
      const ch = el.dataset.channel || 'callback';
      let when = kit.addDays(kit.today(), 1); while (!weekday(when)) when = kit.addDays(when, 1);
      kit.modal(ch === 'chat' ? 'Request a Teams chat' : 'Request a callback', `<div class="row">${kit.field('name', 'Your name')}${kit.field('phone', 'Phone', { required: ch !== 'chat' })}</div><div class="row">${kit.field('email', 'Work email', { type: 'email' })}${kit.field('company', 'Company')}</div>` + kit.field('location', 'Site location', { required: false }) + kit.field('when', 'When suits you?', { type: 'datetime-local', value: `${when}T10:00` }) + kit.field('message', 'What would you like to talk about?', { type: 'textarea', required: false }), 'Send request', v => {
        kit.rule(v.name && v.email && v.company, 'Please fill in your name, email and company.');
        kit.rule(EMAIL.test(v.email), 'Please enter a valid email address.');
        const at = new Date(v.when);
        kit.rule(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v.when) && at > new Date(), 'Pick a time in the future.');
        kit.rule(weekday(v.when.slice(0, 10)) && toMin(v.when.slice(11)) >= 420 && toMin(v.when.slice(11)) <= 1020, 'We call between 7:00 am and 5:00 pm, Monday to Friday.');
        const a = attribution();
        const l = { id: kit.next('lead', 'L-'), name: v.name, email: v.email, phone: v.phone || '', company: v.company, location: v.location || 'Not given', service: ch === 'chat' ? 'Chat request' : 'Callback request', size: '', timing: `Call ${kit.fmtDateTime(v.when)}`, message: v.message || '', source: ch === 'chat' ? 'Website chat' : 'Website callback', channel: ch, callbackAt: v.when, stage: 'new', createdAt: new Date().toISOString() };
        for (const k2 of ['utm_source', 'utm_medium', 'utm_campaign', 'referrer', 'landing']) if (a[k2]) l[k2] = a[k2];
        kit.S.leads.unshift(l);
        kit.S.events.unshift({ at: l.createdAt, text: `${ch === 'chat' ? 'Chat' : 'Callback'} requested by ${l.company} for ${kit.fmtDateTime(v.when)}`, by: 'Website', ref: l.id });
        kit.emit('lead:new', { lead: l });
        kit.send('Outlook', 'Calendar event', `${l.owner || 'Sales'} · Outlook`, `${ch === 'chat' ? 'Teams chat' : 'Call back'}: ${l.name} (${l.company})`, `${kit.fmtDateTime(v.when)}\n${l.phone || l.email}\n${l.message}`, l.id, 'Simulated');
        if (l.phone) kit.send('SMS', 'SMS draft', l.phone, 'Callback confirmed', `RACKVANT: thanks ${l.name.split(' ')[0]}, we'll call you ${kit.fmtDateTime(v.when)}. Reply STOP to opt out.`, l.id, 'Draft (not sent)');
        kit.api.notify?.('office', `Callback requested by ${l.company} for ${kit.fmtDateTime(v.when)}`, l.id);
        kit.toast(`Thanks. We'll ${ch === 'chat' ? 'send a Teams invite for' : 'call you at'} ${kit.fmtDateTime(v.when)}.`);
      });
    };
    A['callback-done'] = el => kit.wrap(() => { const l = kit.lead(el.dataset.id); l.callbackDone = new Date().toISOString(); if (l.stage === 'new') l.stage = 'contacted'; kit.log(`Called back ${l.company}`, l.id); });
    A['booking-confirm'] = el => kit.wrap(() => {
      kit.staffOnly();
      const b = G().bookings.find(x => x.id === el.dataset.id); kit.rule(b?.status === 'provisional', 'This booking is not provisional.');
      const l = kit.lead(b.leadId);
      b.status = 'confirmed'; b.confirmedAt = new Date().toISOString(); b.confirmedBy = kit.who().label;
      queueCalendar('update', b, l);
      kit.send('Outlook', 'Calendar event', `${staffName(b.staffId)} · shared inspections calendar`, `${b.service} · ${l.company}`, `${kit.fmtDate(b.date)} ${b.start}–${b.end}\n${l.location}\nConfirmed online booking ${b.id}`, b.id, 'Simulated');
      kit.send('Outlook', 'Email draft', l.email, `Booking confirmed: ${kit.fmtDate(b.date)} ${b.start}`, `Hi ${l.name.split(' ')[0]},\n\nYour ${b.service.toLowerCase()} is confirmed for ${kit.fmtDate(b.date)}, arrival ${b.start}–${b.end}. ${staffName(b.staffId)} will attend.\n\nRACKVANT`, l.id, 'Draft (not sent)');
      if (l.stage === 'new') l.stage = 'contacted';
      kit.log(`Online booking ${b.id} confirmed for ${l.company}`, l.id);
      kit.toast('Booking confirmed. Outlook event updated and confirmation drafted.');
    });
    A['booking-decline'] = el => kit.modal('Decline booking', kit.field('reason', 'Reason (goes in the reply draft)', { value: 'No inspector available in your area on that day' }), 'Decline', v => {
      kit.staffOnly(); const b = G().bookings.find(x => x.id === el.dataset.id); kit.rule(b, 'That online booking was not found.'); kit.rule(b.status !== 'declined', 'This booking is already declined.'); const l = kit.lead(b.leadId);
      b.status = 'declined'; b.reason = v.reason;
      queueCalendar('cancel', b, l, { comment: v.reason });
      kit.send('Outlook', 'Calendar event', `${staffName(b.staffId)} · shared inspections calendar`, `CANCELLED: ${b.service} · ${l.company}`, `Tentative hold ${b.eventId} removed`, b.id, 'Simulated');
      kit.send('Outlook', 'Email draft', l.email, 'About your online booking', `Hi ${l.name.split(' ')[0]},\n\nSorry, we can't make ${kit.fmtDate(b.date)} ${b.start} work: ${v.reason}. We'll call to find another time.\n\nRACKVANT`, l.id, 'Draft (not sent)');
      kit.log(`Online booking ${b.id} declined`, l.id);
    });
    A['lead-reassign'] = el => kit.modal('Reassign lead', kit.field('owner', 'Owner', { options: salesTeam().map(s => [s.id, s.name]), value: kit.lead(el.dataset.id)?.ownerId }), 'Save', v => { const l = kit.lead(el.dataset.id); const o = salesTeam().find(s => s.id === v.owner); l.owner = o.name; l.ownerId = o.id; kit.log(`${l.company} reassigned to ${o.name}`, l.id); });
    A['pipe-probs'] = () => kit.modal('Stage probabilities (%)', `<div class="row">${Object.keys(DEFAULT_PROBS).map(k2 => kit.field(k2, PROB_LABELS[k2], { type: 'number', value: G().probs[k2], attrs: 'min="0" max="100" step="1"' })).join('')}</div>`, 'Save', v => {
      for (const [k2, x] of Object.entries(v)) { const n = Number(x); kit.rule(Number.isFinite(n) && n >= 0 && n <= 100, `${PROB_LABELS[k2]} must be 0–100.`); G().probs[k2] = Math.round(n); }
      kit.log('Pipeline stage probabilities updated'); kit.toast('Forecast updated.');
    });
    A['nurture-run'] = () => kit.wrap(() => { const r = runNurture(); kit.log(`Nurture run: ${r.drafted} follow-up draft(s), ${r.stopped} sequence step(s) stopped`); kit.toast(`${r.drafted} follow-up draft${r.drafted === 1 ? '' : 's'} saved to the Outlook outbox. Nothing was sent.`); });
    A['nurture-reply'] = el => kit.wrap(() => { const l = kit.lead(el.dataset.id); const e = receiveEmail({ from: l.email, fromName: l.name, subject: `Re: Your ${(l.service || 'inspection').toLowerCase()} enquiry`, body: 'Thanks, we are still deciding. Will be in touch.' }); kit.log(`Reply from ${l.company} matched (${e.match?.by}); follow-ups stopped`, l.id); kit.toast('Reply received in the shared inbox. Follow-ups stopped.'); });
    A['agreements-run'] = () => kit.wrap(() => {
      kit.staffOnly();
      const { made, skipped } = runRenewals(30);
      kit.log(`Renewals run: ${made.length} job(s) created${skipped.length ? `, ${skipped.length} skipped (job already open)` : ''}`);
      if (made.length) kit.api.notify?.('office', `${made.length} service-agreement inspection job(s) ready to book: ${made.map(m => m[1].id).join(', ')}`, made[0][1].id);
      kit.toast(made.length ? `Created ${made.map(m => m[1].id).join(', ')}. Ready to book.` : 'Nothing due in the next 30 days.');
    });
    A['agreement-new'] = () => kit.modal('New service agreement', kit.field('site', 'Site', { options: kit.S.sites.map(s => [s.id, `${kit.customer(s.customerId)?.name} · ${s.name}`]) }) + `<div class="row">${kit.field('price', 'Price per inspection ex GST (AUD/NZD)', { type: 'number', value: 900, attrs: 'min="1" step="1"' })}${kit.field('freq', 'Every', { options: [['12', '12 months'], ['6', '6 months'], ['3', '3 months']] })}</div><div class="row">${kit.field('start', 'Start date', { type: 'date', value: kit.today() })}${kit.field('due', 'First inspection due', { type: 'date', value: kit.addDays(kit.today(), 30) })}</div>`, 'Create agreement', v => {
      kit.staffOnly(); const s = kit.site(v.site);
      kit.rule(Number(v.price) > 0, 'Enter a price.'); kit.rule(/^\d{4}-\d{2}-\d{2}$/.test(v.due), 'Enter the first due date.');
      kit.rule(!G().agreements.some(a => a.siteId === s.id && a.status === 'active'), `${s.name} already has an active agreement.`);
      const a = { id: `SA-${G().agreements.length + 1}`, customerId: s.customerId, siteId: s.id, priceCents: Math.round(Number(v.price) * 100), start: v.start, frequencyMonths: Number(v.freq), nextDue: v.due, status: 'active', jobs: [] };
      G().agreements.push(a); kit.log(`Service agreement ${a.id} created for ${s.name}`);
    });
    A['quote-accept'] = el => {
      const j = kit.job(el.dataset.id);
      kit.modal(`Accept quote ${j.quote.id}`, kit.field('name', 'Your name', { value: kit.role === 'customer' ? kit.customer(j.customerId)?.contacts[0]?.name : '' }) + kit.field('po', 'Purchase order number (optional)', { required: false }) + kit.field('agree', `I accept quote ${j.quote.id} for ${cents(Math.round(kit.jobTotal(j) * (1 + kit.gstRate(kit.customer(j.customerId)))))} inc GST on RACKVANT's terms.`, { type: 'checkbox', value: 'yes' }), 'Accept quote', v => {
        kit.rule(j.stage === 'quoted' && j.quote && j.quote.state !== 'ACCEPTED', 'This quote is not waiting for acceptance.');
        if (kit.role === 'customer') kit.rule(j.customerId === kit.ROLES.customer.customerId, 'Not your quote.');
        kit.rule(v.agree === 'yes', 'Tick the box to accept.');
        kit.rule(String(v.name || '').trim().length > 1, 'Enter your name.');
        j.quote.state = 'ACCEPTED'; j.quote.acceptedBy = v.name.trim(); j.quote.acceptedAt = new Date().toISOString(); if (v.po) j.quote.po = v.po.trim();
        j.readyToBook = true;
        const c = kit.customer(j.customerId), s = kit.site(j.siteId);
        kit.jobAct(j, `Quote ${j.quote.id} accepted online by ${j.quote.acceptedBy}${j.quote.po ? ` (PO ${j.quote.po})` : ''}; ready to book`);
        kit.send('Slack', 'Channel post', '#sales', `Quote accepted: ${c.name}`, `${j.quote.id} for ${s.name} accepted online by ${j.quote.acceptedBy}. ${j.id} is ready to book.`, j.id);
        kit.send('Xero', 'Quote status', c.name, `Quote ${j.quote.id} marked ACCEPTED`, `Accepted online ${kit.fmtDateTime(j.quote.acceptedAt)} by ${j.quote.acceptedBy}${j.quote.po ? `\nPO ${j.quote.po}` : ''}`, j.id, 'Simulated');
        kit.api.notify?.('office', `${c.name} accepted quote ${j.quote.id}. Book ${j.id}.`, j.id);
        kit.api.audit?.({ at: j.quote.acceptedAt, by: j.quote.acceptedBy, action: 'quote.accepted', ref: j.id, detail: j.quote.id });
        kit.toast('Thanks, quote accepted. We will be in touch to book a date.');
      });
    };
    A['quote-decline'] = el => kit.modal('Decline quote', kit.field('reason', 'Can you tell us why? (optional)', { required: false }), 'Decline', v => {
      const j = kit.job(el.dataset.id); if (kit.role === 'customer') kit.rule(j.customerId === kit.ROLES.customer.customerId, 'Not your quote.');
      kit.rule(j.stage === 'quoted' && j.quote, `${j.id} is already ${j.stage}, so its quote can no longer be declined. Call the customer to change or cancel it.`);
      kit.rule(j.quote.state !== 'DECLINED', `Quote ${j.quote.id} is already declined.`);
      j.quote.state = 'DECLINED'; j.quote.declineReason = v.reason || 'No reason given';
      kit.jobAct(j, `Quote ${j.quote.id} declined online: ${j.quote.declineReason}`);
      kit.send('Slack', 'Channel post', '#sales', `Quote declined: ${kit.customer(j.customerId).name}`, j.quote.declineReason, j.id);
      kit.api.notify?.('office', `${kit.customer(j.customerId).name} declined quote ${j.quote.id}`, j.id);
    });
    A['inbox-filter'] = el => { V.inbox.f = el.dataset.f; kit.render(); };
    A['inbox-new'] = () => kit.modal('Simulate an incoming email', `<div class="row">${kit.field('from', 'From address', { type: 'email' })}${kit.field('fromName', 'Sender name', { required: false })}</div>` + kit.field('subject', 'Subject') + kit.field('body', 'Message', { type: 'textarea' }), 'Deliver to shared inbox', v => {
      const e = receiveEmail({ from: v.from.trim(), fromName: v.fromName, subject: v.subject, body: v.body });
      kit.log(`Email from ${e.from} ${e.match ? `matched to ${matchLabel(e.match)} (${e.match.by})` : 'needs linking'}`, e.match?.id);
      kit.toast(e.match ? `Matched to ${matchLabel(e.match)} by ${e.match.by}.` : 'No match. Link it to a customer or lead.');
    });
    A['inbox-link'] = el => {
      const e = G().emails.find(x => x.id === el.dataset.id);
      kit.modal('Link email to a record', `<p class="small">From <b>${esc(e.from)}</b>: ${esc(e.subject)}</p>` + kit.field('target', 'Customer or lead', { options: [...kit.S.customers.map(c => [`customer:${c.id}`, `Customer · ${c.name}`]), ...kit.S.leads.map(l => [`lead:${l.id}`, `Lead · ${l.company} (${l.id})`])] }) + kit.field('remember', 'Also add this address as a contact on the customer', { type: 'checkbox', value: 'yes', required: false }), 'Link', v => {
        const [type, id] = v.target.split(':');
        e.match = { type, id, by: 'manual', linkedBy: kit.who().label, at: new Date().toISOString() };
        if (type === 'lead') stopNurture(id, 'They replied');
        if (type === 'customer' && v.remember === 'yes') { const c = kit.customer(id); if (!c.contacts.some(p => p.email === e.from)) c.contacts.push({ name: e.fromName || e.from, role: 'From shared inbox', email: e.from, phone: '' }); }
        kit.log(`Email "${e.subject}" linked to ${matchLabel(e.match)}`, id);
      });
    };
    const tplForm = t => kit.field('name', 'Template name', { value: t?.name || '' }) + kit.field('subject', 'Subject', { value: t?.subject || '' }) + kit.field('body', 'Body', { type: 'textarea', value: t?.body || 'Hi {{contact.first}},\n\n\nRACKVANT' }, ) + '<p class="small muted">Use merge fields like {{contact.first}}, {{site.name}}, {{job.id}}, {{quote.total}}.</p>';
    A['tpl-new'] = () => kit.modal('New email template', tplForm(), 'Save template', v => { const id = kit.next('template', 'T-U'); G().templates.push({ id, name: v.name, subject: v.subject, body: v.body }); kit.log(`Email template "${v.name}" added`); });
    A['tpl-edit'] = el => { const t = G().templates.find(x => x.id === el.dataset.tpl); kit.modal(`Edit ${t.name}`, tplForm(t), 'Save', v => { Object.assign(t, { name: v.name, subject: v.subject, body: v.body }); kit.log(`Email template "${t.name}" updated`); }); };
    A['tpl-use'] = el => {
      const tpls = G().templates.filter(t => !/^T-N/.test(t.id));
      kit.modal('Draft an email from a template', kit.field('tpl', 'Template', { options: G().templates.map(t => [t.id, t.name]), value: el.dataset.tpl || tpls[0]?.id }) + kit.field('target', 'For', { options: targetOptions(), value: el.dataset.target || '' }), 'Save Outlook draft', v => {
        const t = G().templates.find(x => x.id === v.tpl);
        const m = mergeFor(t, v.target);
        kit.rule(!m.missing.length, `"${t.name}" needs ${m.missing.map(x => `{{${x}}}`).join(', ')}, which ${v.target} does not have. Pick a ${m.missing.some(x => /^(job|quote)\./.test(x)) ? 'job' : 'different record'}.`);
        kit.rule(m.to, 'That record has no email address.');
        kit.send('Outlook', 'Email draft', m.to, m.subject, m.body, v.target, 'Draft (not sent)');
        kit.log(`Drafted "${t.name}" for ${v.target}`, v.target);
        kit.toast('Draft saved to the Outlook outbox. Nothing was sent.');
      }, '<p class="small muted">Fields fill from the record you pick.</p>');
    };
    A['busy-add'] = () => {
      let d = kit.addDays(kit.today(), 1); while (!weekday(d)) d = kit.addDays(d, 1);
      kit.modal('Add Outlook busy time (simulated)', kit.field('staff', 'Person', { options: roster().map(s => [s.id, s.name]) }) + `<div class="row">${kit.field('date', 'Date', { type: 'date', value: d })}${kit.field('start', 'From', { type: 'time', value: '08:00' })}${kit.field('end', 'To', { type: 'time', value: '12:00' })}</div>` + kit.field('subject', 'Shows as', { value: 'Busy', hint: 'Only free/busy is pulled in, never private event details.' }), 'Add busy time', v => {
        kit.rule(/^\d{4}-\d{2}-\d{2}$/.test(v.date), 'Enter a date.');
        kit.rule(toMin(v.end) > toMin(v.start), '"To" must be after "From".');
        const b = { id: kit.next('busy', 'BZ-'), staffId: v.staff, date: v.date, start: v.start, end: v.end, subject: v.subject || 'Busy', source: 'Outlook (simulated pull)' };
        G().busy.push(b);
        const clash = G().bookings.filter(x => x.status !== 'declined' && x.staffId === b.staffId && x.date === b.date && overlaps(toMin(x.start), toMin(x.end), toMin(b.start), toMin(b.end)));
        kit.log(`Outlook busy time pulled in for ${staffName(b.staffId)} on ${kit.fmtDate(b.date)} ${b.start}–${b.end}`);
        kit.toast(clash.length ? `Busy time added. Warning: clashes with ${clash.map(x => x.id).join(', ')}.` : 'Busy time added. Those slots are now hidden on the booking page.');
      });
    };
    A['busy-remove'] = el => kit.wrap(() => { G().busy = G().busy.filter(b => b.id !== el.dataset.id); kit.log('Outlook busy time removed'); });
    A['cal-sync'] = () => kit.wrap(() => {
      let n = 0;
      for (const j of kit.S.jobs.filter(x => x.booking?.at && !x.booking.calendarId && !G().jobEvents[x.id])) {
        const o = kit.send('Outlook', 'Calendar event', 'Shared inspections calendar', `${j.type === 'repair' ? 'Repair' : 'Inspection'}: ${kit.site(j.siteId)?.name}`, `${kit.fmtVisits(j)}\n${kit.site(j.siteId)?.address}`, j.id);
        G().jobEvents[j.id] = `OUT-EVT-${o.id.slice(3)}`; n++;
      }
      for (const b of G().bookings.filter(x => x.status !== 'declined' && !x.eventId)) { const o = kit.send('Outlook', 'Calendar event', staffName(b.staffId), `${b.service}`, `${b.date} ${b.start}`, b.id); b.eventId = `OUT-EVT-${o.id.slice(3)}`; n++; }
      G().lastSync = new Date().toISOString();
      kit.toast(n ? `${n} event(s) pushed to Outlook (simulated).` : 'Everything is already in Outlook.');
    });

    // ----- events -----
    kit.on('lead:new', ({ lead: l }) => {
      if (!l || !G()) return;
      l.score = scoreLead(l);
      if (!l.owner) {
        const o = assign(l);
        kit.send('Outlook', 'Email draft', o.name, `New ${l.score.grade.toLowerCase()} lead assigned: ${l.company}`, `${l.company} · ${l.service} · ${l.location}\nScore ${l.score.total} (fit ${l.score.fit}, urgency ${l.score.urgency})\n${l.score.why.join('\n')}`, l.id, 'Simulated');
        kit.api.notify?.('office', `${l.score.grade} lead ${l.company} assigned to ${o.name}`, l.id);
      }
      scheduleNurture(l);
      // a known sender already in the shared inbox counts as a reply
      for (const e of G().emails.filter(x => !x.match && (x.from || '').toLowerCase() === (l.email || '').toLowerCase())) e.match = { type: 'lead', id: l.id, by: 'address' };
    });
    kit.on('render', ({ name }) => {
      if (name !== 'leads' || !G()) return;
      document.querySelectorAll('#view .lead[data-id]').forEach(el => {
        const l = kit.lead(el.dataset.id); if (!l || el.querySelector('.gw-pill')) return;
        const sc = l.score || scoreLead(l);
        el.insertAdjacentHTML('beforeend', `<div class="between small gw-pill" style="margin-top:6px"><span class="tag ${gradeCls(sc.grade)}">${sc.grade} ${sc.total}</span><span class="muted">${esc(l.owner || 'unassigned')}</span></div>`);
      });
    });
    document.addEventListener('change', e => { if (e.target.id === 'book-service') { V.book.service = e.target.value; kit.render(); } });

    // ----- dashboard + search -----
    kit.DASH.push(() => {
      if (!G()) return '';
      const ds = deals(); const m = kit.today().slice(0, 7);
      const hot = kit.S.leads.filter(l => ['new', 'contacted'].includes(l.stage) && l.score?.grade === 'Hot');
      const prov = G().bookings.filter(b => b.status === 'provisional').length;
      const cbs = kit.S.leads.filter(l => l.callbackAt && !l.callbackDone).length;
      const ready = kit.S.jobs.filter(j => j.readyToBook && j.stage === 'quoted').length;
      return `<div class="card"><h3>Sales & growth <small><a href="#/pipeline">pipeline</a></small></h3><ul class="list"><li><span>Weighted forecast, ${new Date(m + '-01T12:00').toLocaleDateString('en-AU', { month: 'long' })}</span><b>${cents(kit.sum(ds.filter(d => d.close === m), d => d.weighted))}</b></li><li><span>Hot leads open</span><b>${hot.length}</b></li><li><a href="#/bookings">Provisional online bookings</a><b>${prov}</b></li><li><a href="#/bookings">Callbacks to make</a><b>${cbs}</b></li><li><a href="#/bookings">Accepted quotes to book</a><b>${ready}</b></li><li><a href="#/inbox">Unmatched emails</a><b>${G().emails.filter(e => !e.match).length}</b></li></ul></div>`;
    });
    kit.searchProviders.push(q => {
      if (!G()) return [];
      const s = String(q || '').toLowerCase(); if (!s) return [];
      return [
        ...G().bookings.filter(b => `${b.id} ${kit.lead(b.leadId)?.company}`.toLowerCase().includes(s)).map(b => ({ type: 'Online booking', label: `${b.id} · ${kit.lead(b.leadId)?.company}`, sub: `${b.date} ${b.start} · ${b.status}`, href: '#/bookings' })),
        ...G().agreements.filter(a => `${a.id} ${kit.customer(a.customerId)?.name} ${kit.site(a.siteId)?.name}`.toLowerCase().includes(s)).map(a => ({ type: 'Service agreement', label: `${a.id} · ${kit.customer(a.customerId)?.name}`, sub: `${kit.site(a.siteId)?.name} · next ${a.nextDue}`, href: '#/agreements' })),
        ...G().emails.filter(e => `${e.subject} ${e.from}`.toLowerCase().includes(s)).map(e => ({ type: 'Email', label: e.subject, sub: e.from, href: e.match ? matchHref(e.match) : '#/inbox' })),
        ...G().templates.filter(t => t.name.toLowerCase().includes(s)).map(t => ({ type: 'Template', label: t.name, sub: t.subject, href: '#/templates' })),
      ].slice(0, 12);
    });

    if (!document.getElementById('mod-growth')) {
      const st = document.createElement('style'); st.id = 'mod-growth';
      st.textContent = `.gw-days{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}.gw-day{display:flex;flex-direction:column;gap:6px;padding:10px;border:1px solid #e3e7ec;border-radius:10px;background:#fafbfc}.gw-slot{justify-content:flex-start;text-align:left}.gw-bar{display:block;height:10px;background:#e6ecf3;border-radius:5px;overflow:hidden;margin:2px 0}.gw-bar>span{display:block;height:10px;background:var(--blue,#0f6cbd)}.gw-bar.won>span{background:#1d7a46}`;
      document.head.append(st);
    }
  },
};
