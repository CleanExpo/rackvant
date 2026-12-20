// Platform module: the "nervous system" that lets 1 to 50 people work as one team.
// Automation rules (PLT-01), global search (PLT-02), audit log (PLT-03), notifications (PLT-04),
// customer CSV import (PLT-05), privacy requests (PLT-06), support cases with SLAs (SVC-02),
// post-job NPS feedback (SVC-03) and a document vault per customer and site (SVC-04).
// Owns kit.api.notify(roleKey, text, ref) and kit.api.audit(entry). Everything is sample data in the browser.
import { localDay } from '../data.js';

const HOUR = 3600000, DAY = 86400000;
const SLA = {
  urgent: { label: 'Urgent', text: '4 hours, around the clock (safety)', hours: 4 },
  high: { label: 'High', text: '1 business day', bdays: 1 },
  normal: { label: 'Normal', text: '3 business days', bdays: 3 },
};
const DOC_TYPES = ['Inspection report', 'Certificate', 'SWMS', 'Insurance certificate', 'Site induction', 'Other'];
const RETAIN_YEARS = { AU: 5, NZ: 7 };
const DEFAULT_TRIGGERS = [
  ['lead:new', 'New lead or website enquiry'],
  ['job:inspection:review', 'Inspection report submitted for review'],
  ['job:inspection:approved', 'Inspection report approved'],
  ['invoice:drafted', 'Invoice drafted in Xero'],
  ['invoice:paid', 'Invoice paid in Xero'],
  ['job:repair:scheduled', 'Repair job scheduled'],
  ['job:repair:completed', 'Repair job completed'],
  ['case:new', 'Support case opened'],
  ['case:breach', 'Support case breached its SLA'],
  ['feedback:received', 'Customer feedback received'],
  ['feedback:low', 'Low feedback score (0 to 6)'],
  ['stock:low', 'Stock item drops to its reorder point'],
  ['schedule:booking-today', 'Daily check: crew booked on site today'],
  ['schedule:quote-stale', 'Daily check: quote waiting for approval over 48 hours'],
  ['schedule:inspection-due', 'Daily check: AS 4084 annual inspection due within 30 days'],
  ['schedule:licence-expiring', 'Daily check: high-risk licence expires within 30 days'],
];
// Automation categories (template 6 tabs). A rule can set its own; otherwise its trigger decides.
const AUTO_CATS = { client: 'Client & dispatch', inventory: 'Inventory & purchasing', compliance: 'Compliance & HR', invoicing: 'Invoicing & admin' };
const catForTrigger = t => /^(stock|po)[:]/.test(t) ? 'inventory' : /^(invoice|job:repair:completed|job:repair:invoiced)/.test(t) ? 'invoicing' : /^(job:inspection|schedule:inspection|schedule:licence|privacy|timesheet|people)/.test(t) ? 'compliance' : 'client';
// Minutes of office work one run replaces, used for "admin hours saved". Conservative estimates.
const MINUTES_SAVED = { notify: 2, email: 6, slack: 2, case: 8, task: 3, survey: 5, sms: 4, po: 15, invoice: 12 };
const ACTION_ICON = { notify: 'bell', email: 'mail', slack: 'chat', case: 'inbox', task: 'clipboard', survey: 'star', sms: 'phone', po: 'box', invoice: 'receipt' };
const ACTION_TAG = { notify: 'Notification', email: 'Email', slack: 'Slack', case: 'Support', task: 'Task', survey: 'Feedback', sms: 'SMS', po: 'Procurement', invoice: 'Xero' };
const CONDS = {
  none: { label: 'Always run' },
  hasRed: { label: 'Report has red findings', test: c => c.red > 0 },
  country: { label: 'Customer country is (AU or NZ)', test: (c, v) => c.country === String(v).toUpperCase() },
  over: { label: 'Amount over ($ ex GST)', test: (c, v) => (c.cents || 0) > Number(v) * 100 },
  priority: { label: 'Case priority is (urgent, high, normal)', test: (c, v) => c.priority === String(v).toLowerCase() },
  scoreBelow: { label: 'Feedback score below', test: (c, v) => c.score != null && c.score < Number(v) },
  textHas: { label: 'Details contain the words', test: (c, v) => c.text.toLowerCase().includes(String(v).toLowerCase()) },
};
const ACTIONS = {
  notify: { label: 'Notify a role', target: 'Role to notify (e.g. owner, office, inspector)' },
  email: { label: 'Draft an Outlook email', target: '"customer" for the main contact, or an email address' },
  slack: { label: 'Post to a Slack channel', target: 'Channel, e.g. #finance' },
  case: { label: 'Open a support case', target: 'Priority: urgent, high or normal' },
  task: { label: 'Create a task', target: 'Role who owns the task (e.g. office)' },
  survey: { label: 'Draft the feedback (NPS) survey', target: 'Not needed' },
  sms: { label: 'Draft an SMS to the site contact', target: '"customer" for the site contact, or a mobile number' },
  po: { label: 'Draft a supplier purchase order', target: 'Not needed (uses the low stock item)' },
  invoice: { label: 'Draft the Xero invoice for a completed job', target: 'Not needed' },
};

let kit;
const ui = { docCust: '', searchQ: '', audWho: '', audRef: '', audQ: '', audKind: '', csv: '', preview: null, importResult: null, privEmail: '', privFound: null, privResult: null, noteRole: '', caseFilter: 'open', chain: null };
let depth = 0;

// ---------- small helpers ----------
const P = () => kit.S.plt;
const now = () => new Date().toISOString();
const esc = v => kit.esc(v);
const localInput = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const dur = ms => { const m = Math.round(Math.abs(ms) / 60000); if (m < 60) return `${m} m`; const h = Math.floor(m / 60); if (h < 48) return `${h} h ${m % 60} m`; return `${Math.floor(h / 24)} d ${h % 24} h`; };
const roleLabel = k => kit.ROLES[k]?.label || k;
const isOffice = () => ['owner', 'office'].includes(kit.role);
const officeOnly = () => kit.rule(isOffice(), 'Only the owner or office can do this. Change "Playing as".');
function addBusinessDays(from, n) { const d = new Date(from); while (n > 0) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) n--; } return d; }
function dueFor(createdAt, priority) { const s = SLA[priority] || SLA.normal; return (s.hours ? new Date(new Date(createdAt).getTime() + s.hours * HOUR) : addBusinessDays(createdAt, s.bdays)).toISOString(); }
function hrefFor(ref) {
  if (!ref) return '';
  const r = String(ref);
  if (/^J-/.test(r)) return `#/job/${r}`; if (/^L-/.test(r)) return `#/lead/${r}`; if (/^C-\d/.test(r)) return `#/customer/${r}`;
  if (/^S-\d/.test(r)) return `#/site/${r}`; if (/^RV-/.test(r)) return `#/asset/${r}`; if (/^CS-/.test(r)) return `#/case/${r}`;
  if (/^SC-/.test(r)) return '#/subcontractors'; if (/^PR-/.test(r)) return '#/privacy'; if (/^R-/.test(r)) return '#/automations';
  if (/^NPS-/.test(r)) return '#/feedback'; if (/^DOC-/.test(r)) return '#/docs'; return '';
}
const refLink = ref => ref ? (hrefFor(ref) ? `<a href="${hrefFor(ref)}">${esc(ref)}</a>` : esc(ref)) : '';
const mainContact = c => c?.contacts?.[0] || {};
const fill = (tpl, c) => String(tpl || '').replace(/\{(label|ref|customer|event)\}/g, (_, k) => c[k] ?? '');

function abnValid(v) { const d = String(v).replace(/\s/g, ''); if (!/^\d{11}$/.test(d)) return false; const n = d.split('').map(Number); n[0] -= 1; const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19]; return n.reduce((t, x, i) => t + x * w[i], 0) % 89 === 0; }
function nzbnValid(v) { const d = String(v).replace(/\s/g, ''); if (!/^94\d{11}$/.test(d)) return false; const n = d.split('').map(Number); const t = n.slice(0, 12).reduce((a, x, i) => a + x * (i % 2 ? 3 : 1), 0); return (10 - t % 10) % 10 === n[12]; }
const emailValid = v => /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i.test(String(v).trim());

// ---------- notifications (PLT-04) ----------
function notify(roleKey, text, ref = '', source = 'system') {
  const S = kit.S; if (!S?.plt) return null;
  const n = { id: kit.next('pltNote', 'N-'), role: roleKey, text: String(text), ref: ref || '', at: now(), read: false, by: kit.who()?.label || 'System', source };
  P().notes.unshift(n); P().notes.length = Math.min(P().notes.length, 500);
  kit.emit('notify', { note: n });
  return n;
}
// A role's inbox only holds notes about records that role may open (trust module's ownership check),
// so an automation that notifies "customer" about another customer's job never reaches the wrong portal.
const noteVisible = (n, r) => !n.ref || kit.api.trust?.canSee?.(null, n.ref, r) !== false;
const inbox = r => P().notes.filter(n => n.role === r && noteVisible(n, r));
const unread = r => inbox(r).filter(n => !n.read).length;

// ---------- audit (PLT-03) ----------
function audit(entry = {}) {
  const S = kit.S; if (!S?.plt) return null;
  const e = { id: kit.next('pltAudit', 'AU-'), at: entry.at || now(), who: entry.who || kit.who()?.label || 'System', what: String(entry.what || entry.text || 'Change'), ref: entry.ref || '', kind: entry.kind || 'change', events: entry.events || [] };
  if (entry.before !== undefined) e.before = entry.before;
  if (entry.after !== undefined) e.after = entry.after;
  P().audit.unshift(e);
  // Trimming keeps the fingerprint of the newest dropped entry, so the chain still verifies from there.
  if (P().audit.length > 2000) { const cut = P().audit.slice(2000).find(x => x.hash); if (cut) P().auditAnchor = { seq: cut.seq, hash: cut.hash }; P().audit.length = 2000; }
  scheduleSeal();
  return e;
}

// ---------- tamper-evident audit chain (SEC-06) ----------
// Every entry is sealed with SHA-256 over (fingerprint of the entry before it + the entry's own fields) and a
// running sequence number. Editing an entry breaks its own fingerprint; deleting one leaves a gap in the
// sequence and a broken link. Sealing is async (WebCrypto), runs one at a time, and never re-seals a sealed entry.
// The "events" tags are left out: they are added to an entry after the fact by the event bus.
const auditBody = e => JSON.stringify([e.seq, e.id, e.at, e.who, e.what, e.ref ?? '', e.kind ?? '', e.before ?? null, e.after ?? null]);
async function sha256(text) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
let chainQ = Promise.resolve(), sealQueued = false;
const enqueue = fn => (chainQ = chainQ.then(fn).catch(err => console.error('audit chain', err)));
function scheduleSeal() { if (sealQueued) return chainQ; sealQueued = true; return enqueue(async () => { sealQueued = false; await sealAudit(); }); }
async function sealAudit() {
  const S = kit.S, list = S?.plt?.audit; if (!list) return;
  let i = 0; while (i < list.length && !list[i].hash) i++;
  if (!i) return;
  const head = list[i], todo = list.slice(0, i).reverse(); // oldest unsealed first
  let prev = head?.hash ?? S.plt.auditAnchor?.hash ?? '', seq = head?.seq ?? S.plt.auditAnchor?.seq ?? 0;
  for (const e of todo) { e.seq = ++seq; e.prev = prev; e.hash = await sha256(prev + auditBody(e)); prev = e.hash; }
  if (kit.S === S) kit.save();
  if (S.plt.audit[0] && !S.plt.audit[0].hash) await sealAudit();
}
// Walk the chain oldest to newest. Returns { ok, checked, head } or the first broken entry with what is wrong.
async function verifyAudit() {
  await chainQ;
  const S = kit.S, list = [...(S.plt.audit || [])].reverse();
  let prev = S.plt.auditAnchor?.hash ?? '', seq = S.plt.auditAnchor?.seq ?? 0, checked = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e.hash) { if (list.slice(i).every(x => !x.hash)) break; return { ok: false, at: e.id, seq: e.seq, problem: 'has no fingerprint (its seal was removed)' }; }
    if (e.seq > seq + 1) { const gap = e.seq - seq - 1; return { ok: false, at: e.id, seq: e.seq, problem: `follows a gap: entr${gap === 1 ? 'y' : 'ies'} #${seq + 1}${gap > 1 ? `–#${e.seq - 1}` : ''} ${gap === 1 ? 'is' : 'are'} missing (deleted)`, missing: [seq + 1, e.seq - 1] }; }
    if (e.seq !== seq + 1) return { ok: false, at: e.id, seq: e.seq, problem: `is out of order (expected #${seq + 1})` };
    if (e.prev !== prev) return { ok: false, at: e.id, seq: e.seq, problem: 'does not link to the entry before it (an entry was replaced, moved or deleted)' };
    if (await sha256(prev + auditBody(e)) !== e.hash) return { ok: false, at: e.id, seq: e.seq, problem: 'was changed after it was recorded (its contents no longer match its fingerprint)', who: e.who, when: e.at };
    prev = e.hash; seq = e.seq; checked++;
  }
  return { ok: true, checked, head: prev, seq };
}
// Lawful redaction (privacy erasure) rewrites text inside old entries, so the chain is re-sealed from the
// oldest entry and the re-seal itself is recorded with the previous head fingerprint and the earlier verdict.
function resealAudit(why, ref) {
  return enqueue(async () => {
    const S = kit.S, list = [...S.plt.audit].reverse().filter(e => e.hash);
    const oldHead = list.at(-1)?.hash || '';
    let prev = S.plt.auditAnchor?.hash ?? '', changed = 0;
    for (const e of list) { const h = await sha256(prev + auditBody(e)); if (h !== e.hash || e.prev !== prev) changed++; e.prev = prev; e.hash = h; prev = h; }
    audit({ what: `Audit chain re-sealed after ${why}: ${changed} entr${changed === 1 ? 'y' : 'ies'} redacted and re-fingerprinted. Previous head #${oldHead.slice(0, 16)}`, ref, kind: 'privacy' });
  });
}

// ---------- rules engine (PLT-01) ----------
function ctxOf(name, d = {}) {
  const j = d.job, l = d.lead, cs = d.case, fb = d.feedback, inv = d.invoice || j?.invoice;
  const customerId = cs?.customerId || fb?.customerId || j?.customerId || l?.customerId || d.customerId;
  const c = customerId ? kit.customer(customerId) : null;
  const s = j ? kit.site(j.siteId) : null;
  const ref = d.ref || cs?.id || fb?.id || j?.id || l?.id || '';
  const label = cs ? `${cs.id} (${cs.subject})` : fb ? `${fb.jobId || fb.id}: score ${fb.score} from ${c?.name || 'customer'}` : j ? `${j.id}${s ? ` at ${s.name}` : ''}${inv && /invoice/.test(name) ? ` (invoice ${inv.id}, ${kit.money(inv.cents)})` : ''}` : l ? `${l.company} (${l.location || l.service || ''})` : ref;
  return {
    event: name, ref, customerId, customer: c?.name || l?.company || '', label: d.label || label, phone: c ? mainContact(c).phone : l?.phone, sku: d.sku, loc: d.loc, jobId: j?.id,
    country: c?.country || (l && /New Zealand|\bNZ\b/.test(l.location || '') ? 'NZ' : 'AU'),
    cents: inv?.cents ?? (j ? kit.jobTotal(j) : l?.quoteCents), red: (j?.findings || []).filter(f => f.risk === 'red').length,
    priority: cs?.priority, score: fb?.score, email: c ? mainContact(c).email : l?.email,
    text: [label, l?.message, cs?.detail, fb?.comment, j?.title].filter(Boolean).join(' '),
  };
}
function describeAction(r, c) {
  const msg = fill(r.message, c);
  switch (r.action) {
    case 'notify': return `notify ${roleLabel(r.target)}: "${msg}"`;
    case 'email': return `draft Outlook email to ${r.target === 'customer' ? (c.email || 'the customer') : r.target}: "${msg}"`;
    case 'slack': return `post to Slack ${r.target}: "${msg}"`;
    case 'case': return `open a ${r.target || 'normal'} support case: "${msg}"`;
    case 'task': return `create a task for ${roleLabel(r.target)}: "${msg}"`;
    case 'survey': return 'draft the feedback (NPS) survey to the customer';
    case 'sms': return `draft an SMS to ${r.target === 'customer' || !r.target ? (c.phone || 'the site contact') : r.target}: "${msg}"`;
    case 'po': return `draft a supplier purchase order for ${c.sku || 'the low stock item'}`;
    case 'invoice': return `draft the Xero invoice for ${c.jobId || 'the completed job'}`;
    default: return r.action;
  }
}
function doAction(r, c) {
  const msg = fill(r.message, c);
  switch (r.action) {
    case 'notify': notify(r.target, msg, c.ref, `rule ${r.id}`); return `Notified ${roleLabel(r.target)}`;
    case 'email': {
      const to = r.target === 'customer' ? c.email : r.target;
      kit.rule(to, 'No customer email on this record.');
      const o = kit.send('Outlook', 'Email draft', to, fill(r.subject || r.name, c), `${msg}\n\nRACKVANT\n(Drafted by automation "${r.name}". Review before sending.)`, c.ref, 'Draft (not sent)');
      return `Outlook draft ${o.id} to ${to}`;
    }
    case 'slack': { const o = kit.send('Slack', 'Channel post', r.target, fill(r.name, c), msg, c.ref, 'Simulated'); return `Slack post ${o.id} in ${r.target}`; }
    case 'case': { const cs = createCase({ customerId: c.customerId, subject: msg, detail: `Opened automatically by rule "${r.name}" after ${c.event} on ${c.ref}.`, priority: r.target || 'normal', channel: 'Automation', ref: c.ref }); return `Opened case ${cs.id}`; }
    case 'task': { const t = { id: kit.next('pltTask', 'T-'), role: r.target, text: msg, ref: c.ref, at: now(), due: addBusinessDays(new Date(), 2).toISOString(), done: false, rule: r.id }; P().tasks.unshift(t); notify(r.target, `New task: ${msg}`, c.ref, `rule ${r.id}`); return `Task ${t.id} for ${roleLabel(r.target)}`; }
    case 'survey': { const sv = draftSurvey(c); return sv ? `Survey ${sv.id} drafted to ${sv.contact.email}` : 'Survey already sent for this job'; }
    case 'sms': {
      const to = r.target && r.target !== 'customer' ? r.target : c.phone;
      kit.rule(to, 'No mobile number for the site contact.');
      const o = kit.send('SMS', 'SMS draft', to, fill(r.name, c), `${msg}\n(Automated message from RACKVANT. Reply STOP to opt out.)`, c.ref, 'Draft (not sent)');
      return `SMS draft ${o.id} to ${to}`;
    }
    case 'po': {
      kit.rule(c.sku && kit.api.money?.reorderPart, 'No stock item on this event.');
      const res = kit.api.money.reorderPart(c.sku, c.loc || 'WH');
      if (!res.existing) notify('office', `Low stock: draft ${res.po.id} raised for ${c.label}. Approve it in Purchase orders.`, res.po.id, `rule ${r.id}`);
      return res.existing ? `Already on open ${res.po.id}: no new PO` : `Draft ${res.po.id} raised and office notified`;
    }
    case 'invoice': {
      const j = c.jobId && kit.job(c.jobId);
      kit.rule(j && j.stage === 'completed' && !j.invoice, 'Only a completed job without an invoice can be invoiced.');
      const cust = kit.customer(j.customerId), cents = j.type === 'repair' ? kit.sum(j.lines || [], l => l.cents) : kit.jobTotal(j);
      j.invoice = { id: kit.next('invoice', 'XI-0'), cents, state: 'DRAFT' }; j.stage = 'invoiced';
      kit.send('Xero', 'Invoice draft', cust?.name, `Invoice ${j.invoice.id}`, `${(j.lines || []).map(l => `${l.text}: ${kit.money(l.cents)}`).join('\n')}\n\n${kit.taxInvoice(cust, cents)}\n\n(Drafted by automation "${r.name}". Approve in Xero before it is sent.)`, j.id, 'Draft (not sent)');
      kit.emit('invoice:drafted', { job: j, invoice: j.invoice });
      kit.jobAct(j, `Invoice ${j.invoice.id} drafted in Xero by automation "${r.name}"`);
      notify('office', `Xero draft invoice ${j.invoice.id} (${kit.money(cents)} ex GST) ready for ${j.id}. Check and approve it.`, j.id, `rule ${r.id}`);
      return `Xero draft ${j.invoice.id} for ${kit.money(cents)} ex GST`;
    }
    default: return 'Unknown action';
  }
}
function runRules(name, data) {
  const S = kit.S; if (!S?.plt) return;
  const rules = P().rules.filter(r => r.on && r.trigger === name);
  if (!rules.length) return;
  if (depth > 3) return;
  depth++;
  try {
    const c = ctxOf(name, data);
    for (const r of rules) {
      const cond = CONDS[r.cond] || CONDS.none;
      const run = { id: kit.next('pltRun', 'RUN-'), ruleId: r.id, rule: r.name, at: now(), event: name, ref: c.ref, by: kit.who()?.label || 'System', test: false };
      if (cond.test && !cond.test(c, r.condValue)) { run.outcome = 'skipped'; run.detail = `Condition not met: ${cond.label} ${r.condValue || ''}`.trim(); }
      else { try { run.detail = doAction(r, c); run.outcome = 'done'; r.lastRun = run.at; r.count = (r.count || 0) + 1; } catch (e) { run.outcome = 'error'; run.detail = e.message; } }
      P().runs.unshift(run); P().runs.length = Math.min(P().runs.length, 500);
    }
  } finally { depth--; }
}
// ---------- scheduled checks (template 6) ----------
// The overnight scheduler, simulated: each scan lists what is due today; each item fires its event once
// (remembered in S.plt.fired), so pressing "Run daily checks" twice never sends anything twice.
const HIGH_RISK = /forklift|\bLF\b|EWP|\bWP\b|high risk|rigg|scaffold|crane|dogg/i;
function scans() {
  const S = kit.S, today = kit.today(), out = [];
  for (const j of S.jobs.filter(x => ['booked', 'scheduled'].includes(x.stage))) {
    const s = kit.site(j.siteId), v = kit.visits(j).find(x => x.date === today);
    if (!v) continue;
    out.push(['schedule:booking-today', `${j.id}:${today}`, { job: j, ref: j.id, label: `${s?.name || j.siteId} at ${v.start}` }]);
  }
  const m = S.money;
  if (m) {
    const latest = {};
    for (const q of m.quotes) if (!latest[q.number] || latest[q.number].version < q.version) latest[q.number] = q;
    for (const q of Object.values(latest).filter(q => q.status === 'sent' && q.sentAt && kit.daysUntil(q.expires) >= 0)) {
      const hrs = (Date.now() - new Date(q.sentAt)) / HOUR, round = Math.floor(hrs / 48);
      if (round < 1) continue;
      const total = kit.sum(q.lines, l => l.qty * l.cents);
      out.push(['schedule:quote-stale', `${q.id}:${Math.min(round, 2)}`, { customerId: q.customerId, ref: q.number, cents: total, label: `quote ${q.number} v${q.version} (${q.title}, ${kit.money(total)} ex GST, sent ${Math.floor(hrs / 24)} days ago)` }]);
    }
    for (const x of (kit.api.money?.lowStockNow?.() || []).filter(x => x.loc === 'WH')) out.push(['stock:low', `${x.sku}:${x.loc}:${today}`, x]);
  }
  for (const s of S.sites.filter(x => x.nextDue && kit.daysUntil(x.nextDue) >= 0 && kit.daysUntil(x.nextDue) <= 30)) {
    out.push(['schedule:inspection-due', `${s.id}:${s.nextDue}`, { customerId: s.customerId, ref: s.id, label: `${s.name}, due ${kit.fmtDate(s.nextDue)}` }]);
  }
  let staff = []; try { staff = kit.api.people?.staff?.() || []; } catch {}
  for (const p of staff.filter(x => x.status !== 'inactive')) for (const l of p.licences || []) {
    if (!l.expires || !HIGH_RISK.test(l.kind)) continue;
    const d = kit.daysUntil(l.expires);
    if (d >= 0 && d <= 30) out.push(['schedule:licence-expiring', `${p.id}:${l.kind}:${l.expires}`, { ref: p.id, label: `${p.name}'s ${l.kind} expires ${kit.fmtDate(l.expires)} (${d} days)` }]);
  }
  return out;
}
function runSchedule() {
  const fired = (P().fired ??= {});
  let n = 0;
  for (const [event, key, data] of scans()) {
    const k = `${event}|${key}`;
    if (fired[k]) continue;
    fired[k] = now(); n++;
    kit.emit(event, data);
  }
  P().lastSchedule = now();
  return n;
}

function sampleFor(trigger) {
  if (trigger.startsWith('schedule:') || trigger === 'stock:low') { const it = scans().find(x => x[0] === trigger); if (it) return it[2]; }
  const S = kit.S;
  if (trigger.startsWith('lead')) return { lead: S.leads[0] };
  if (trigger.startsWith('invoice')) { const j = S.jobs.find(x => x.invoice); return { job: j, invoice: j?.invoice }; }
  if (trigger.startsWith('case')) return { case: P().cases[0] };
  if (trigger.startsWith('feedback')) return { feedback: P().surveys.find(s => s.score != null) };
  const [, type, stage] = trigger.split(':');
  return { job: S.jobs.find(j => j.type === type && j.stage === stage) || S.jobs.find(j => j.type === type) || S.jobs[0] };
}

// ---------- support cases (SVC-02) ----------
function createCase({ customerId, siteId = '', subject, detail = '', priority = 'normal', channel = 'Phone', receivedAt, ref = '', contact }) {
  const c = kit.customer(customerId);
  const created = receivedAt ? new Date(receivedAt).toISOString() : now();
  const cs = { id: kit.next('pltCase', 'CS-'), customerId: customerId || '', siteId, subject, detail, priority: SLA[priority] ? priority : 'normal', channel, status: 'open', createdAt: created, dueAt: dueFor(created, priority), breachedAt: null, resolvedAt: null, ref, contact: contact || { name: mainContact(c).name || '', email: mainContact(c).email || '' }, notes: [], openedBy: kit.who()?.label || 'System' };
  P().cases.unshift(cs);
  kit.log(`Support case ${cs.id} opened (${cs.priority}): ${subject}`, cs.id);
  notify('office', `New ${cs.priority} support case ${cs.id}${c ? ` from ${c.name}` : ''}: ${subject}`, cs.id, 'service desk');
  kit.emit('case:new', { case: cs });
  return cs;
}
function scanBreaches() {
  const S = kit.S; if (!S?.plt) return 0;
  let n = 0;
  for (const cs of P().cases) {
    if (cs.status === 'resolved' || cs.breachedAt) continue;
    if (Date.now() > new Date(cs.dueAt).getTime()) {
      cs.breachedAt = now(); n++;
      kit.log(`SLA breached on case ${cs.id} (${cs.priority}, due ${kit.fmtDateTime(cs.dueAt)})`, cs.id);
      kit.emit('case:breach', { case: cs });
    }
  }
  if (n) kit.save();
  return n;
}
function slaCell(cs) {
  if (cs.status === 'resolved') return kit.tag(cs.breachedAt ? 'resolved late' : 'resolved in SLA', cs.breachedAt ? 'amber' : 'green');
  const left = new Date(cs.dueAt) - Date.now();
  return `<span class="plt-timer tag ${left < 0 ? 'red' : left < 2 * HOUR ? 'amber' : 'blue'}" data-due="${esc(cs.dueAt)}">${left < 0 ? `BREACHED ${dur(left)} ago` : `${dur(left)} left`}</span>`;
}
const myCustomerId = () => kit.role === 'customer' ? kit.ROLES.customer?.customerId : null;

// ---------- feedback (SVC-03) ----------
function draftSurvey(c) {
  const j = kit.job(c.ref);
  if (!j) return null;
  if (P().surveys.some(s => s.jobId === j.id)) return null;
  const cust = kit.customer(j.customerId), who = mainContact(cust);
  const sv = { id: kit.next('pltNps', 'NPS-'), jobId: j.id, customerId: j.customerId, contact: { name: who.name || '', email: who.email || '' }, sentAt: now(), score: null, comment: '', answeredAt: null, by: null };
  P().surveys.unshift(sv);
  kit.send('Outlook', 'Email draft', who.email || cust.name, `How did we go at ${kit.site(j.siteId)?.name}?`, `Hi ${who.name || ''},\n\nThanks for having RACKVANT on site for inspection ${j.id}. On a scale of 0 to 10, how likely are you to recommend us to a colleague?\n\nAnswer in your RACKVANT portal under "Rate our service" (one question, one optional comment).\n\nRACKVANT`, j.id, 'Draft (not sent)');
  kit.log(`Feedback survey ${sv.id} drafted to ${cust.name} for ${j.id}`, j.id);
  return sv;
}
function nps(list) {
  const a = list.filter(s => s.score != null);
  const p = a.filter(s => s.score >= 9).length, d = a.filter(s => s.score <= 6).length;
  return { n: a.length, promoters: p, passives: a.length - p - d, detractors: d, score: a.length ? Math.round(100 * (p - d) / a.length) : null };
}

// ---------- document vault (SVC-04) ----------
function docsFor(customerId) { return P().docs.filter(d => !customerId || d.customerId === customerId); }
function expiryTag(d) { if (!d.expires) return kit.tag('no expiry', 'grey'); const n = kit.daysUntil(d.expires); return kit.tag(n < 0 ? `expired ${-n} d ago` : n <= 30 ? `expires in ${n} d` : `valid to ${kit.fmtDate(d.expires)}`, n < 0 ? 'red' : n <= 30 ? 'amber' : 'green'); }
// ---------- safe uploads (SEC-05) ----------
// The file's first bytes decide what it is (the name and the browser's MIME type are only claims).
// Allowed: PDF, PNG, JPEG and Word .docx, up to 10 MB. Executables and scripts are refused even when renamed.
const MAX_UPLOAD = 10 * 1024 * 1024;
const UPLOAD_KINDS = { pdf: 'PDF', png: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', docx: 'Word document (DOCX)' };
const fmtBytes = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
// Keep only the last path part, drop control and bidi-override characters (they can disguise "fdp.exe" as
// "exe.pdf") and characters Windows forbids, collapse spaces, cap the length but keep the extension.
function cleanFileName(name) {
  let t = String(name || '').normalize('NFC').split(/[\\/]/).pop();
  t = t.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().replace(/^[.\s]+/, '').replace(/\.{2,}/g, '.');
  if (t.length > 120) { const m = /(\.[a-z0-9]{1,5})$/i.exec(t); t = t.slice(0, 120 - (m?.[1].length || 0)).trim() + (m?.[1] || ''); }
  return t || 'document';
}
function sniff(b, size) {
  const at = (i, ...xs) => xs.every((x, k) => b[i + k] === x), ascii = (i, str) => [...str].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(0, 0x4d, 0x5a)) return { bad: 'a Windows program (executable)' };
  if (at(0, 0x7f, 0x45, 0x4c, 0x46)) return { bad: 'a Linux program (executable)' };
  if (at(0, 0xcf, 0xfa, 0xed, 0xfe) || at(0, 0xfe, 0xed, 0xfa, 0xcf) || at(0, 0xca, 0xfe, 0xba, 0xbe)) return { bad: 'a macOS program (executable)' };
  if (ascii(0, '#!')) return { bad: 'a script' };
  if (ascii(0, '%PDF-')) return { kind: 'PDF' };
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { kind: 'PNG' };
  if (at(0, 0xff, 0xd8, 0xff)) return { kind: 'JPEG' };
  if (at(0, 0x50, 0x4b, 0x03, 0x04)) {
    const text = new TextDecoder('latin1').decode(b);
    if (text.includes('[Content_Types].xml') && text.includes('word/')) return /vbaProject\.bin/.test(text) ? { bad: 'a Word file with macros' } : { kind: 'Word document (DOCX)' };
    return { bad: 'a zip archive, not a Word document' };
  }
  const head = new TextDecoder('latin1').decode(b.slice(0, 512)).trimStart().toLowerCase();
  if (/^<(!doctype|html|script|svg|\?xml)/.test(head)) return { bad: 'a web page or script (HTML/SVG)' };
  return { bad: size ? 'an unrecognised file type' : 'empty' };
}
async function checkUpload(file) {
  const name = cleanFileName(file.name), ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
  const out = { name, original: file.name, bytes: file.size, ext };
  if (!UPLOAD_KINDS[ext]) return { ...out, ok: false, why: `.${ext || '(no extension)'} files are not allowed. Upload a PDF, PNG, JPEG or Word .docx file.` };
  if (file.size > MAX_UPLOAD) return { ...out, ok: false, why: `${fmtBytes(file.size)} is over the 10 MB limit. Compress or split the file.` };
  if (!file.size) return { ...out, ok: false, why: 'The file is empty.' };
  const bytes = new Uint8Array(await (ext === 'docx' ? file : file.slice(0, 4096)).arrayBuffer());
  const s = sniff(bytes, file.size);
  if (s.bad) return { ...out, ok: false, why: `This is ${s.bad}${/executable|script/.test(s.bad) ? `, not a PDF or image. It was renamed "${name}". Not stored.` : `, not a ${UPLOAD_KINDS[ext]}. Not stored.`}`, danger: /executable|script|macros/.test(s.bad) };
  if (s.kind !== UPLOAD_KINDS[ext]) return { ...out, ok: false, why: `The file is a ${s.kind} but its name ends in .${ext}: the extension does not match the content. Rename it and try again.` };
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return { ...out, ok: true, kind: s.kind, sha256: [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, '0')).join('') };
}
const uploads = new WeakMap(); // File -> Promise<result>

function addDoc(d) { const doc = { id: kit.next('pltDoc', 'DOC-'), uploadedAt: now(), by: kit.who()?.label || 'System', shared: true, ...d }; P().docs.unshift(doc); return doc; }

// ---------- search (PLT-02) ----------
function searchAll(q) {
  const S = kit.S; q = String(q || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const hit = (...xs) => xs.some(x => String(x ?? '').toLowerCase().includes(q));
  const out = [];
  for (const c of S.customers) if (hit(c.name, c.abn, c.abn?.replace(/\s/g, ''), c.nzbn, c.industry, ...c.contacts.flatMap(p => [p.name, p.email, p.phone]))) out.push({ type: 'Customer', label: c.name, sub: `${c.country} · ${c.contacts.map(p => p.name).join(', ')}`, href: `#/customer/${c.id}` });
  for (const s of S.sites) if (hit(s.name, s.address, s.id, s.code)) out.push({ type: 'Site', label: s.name, sub: `${s.address} · ${kit.customer(s.customerId)?.name || ''}`, href: `#/site/${s.id}` });
  for (const l of S.leads) if (hit(l.company, l.name, l.email, l.phone, l.location, l.id)) out.push({ type: 'Lead', label: `${l.company} (${l.id})`, sub: `${l.name} · ${l.stage} · ${l.location}`, href: `#/lead/${l.id}` });
  for (const j of S.jobs) { const s = kit.site(j.siteId), c = kit.customer(j.customerId); if (hit(j.id, j.title, j.inspector, s?.name, c?.name, j.invoice?.id, j.quote?.id)) out.push({ type: 'Job', label: `${j.id} · ${j.type}`, sub: `${c?.name || ''} · ${s?.name || ''} · ${j.stage}`, href: `#/job/${j.id}` }); }
  for (const a of S.assets) if (hit(a.id)) out.push({ type: 'Asset', label: a.id, sub: `${kit.site(a.siteId)?.name} · ${a.run} bay ${a.bay} · ${a.status}`, href: `#/asset/${a.id}` });
  for (const s of S.subcontractors) if (hit(s.name, s.trade, s.regions, s.id)) out.push({ type: 'Subcontractor', label: s.name, sub: `${s.trade} · ${s.regions}`, href: '#/subcontractors' });
  for (const f of kit.searchProviders) { try { for (const r of f(q) || []) if (r && r.label) out.push(r); } catch (e) { console.error('search provider', e); } }
  const rank = r => (String(r.label).toLowerCase().startsWith(q) ? 0 : 1);
  const canOpen = kit.api.trust?.canOpen;
  return (canOpen ? out.filter(r => !r.href || canOpen(r.href)) : out).sort((a, b) => rank(a) - rank(b));
}

// ---------- CSV import (PLT-05) ----------
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const t = String(text).replace(/\r\n?/g, '\n');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
const REQUIRED = ['company', 'country', 'contact', 'email'];
function validateCsv(text) {
  const S = kit.S;
  const rows = parseCsv(text);
  if (!rows.length) return { fatal: 'Paste a CSV with a header row first.' };
  const cols = rows[0].map(h => h.trim().toLowerCase().replace(/\s+/g, ''));
  const missing = REQUIRED.filter(c => !cols.includes(c));
  if (missing.length) return { fatal: `Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. The header row needs company, country, contact and email (abn, nzbn, industry, phone and role are optional).` };
  const seenEmail = new Map(), out = [];
  const crmEmails = new Set(S.customers.flatMap(c => c.contacts.map(p => String(p.email).toLowerCase())));
  rows.slice(1).forEach((cells, i) => {
    const r = Object.fromEntries(cols.map((c, k) => [c, (cells[k] ?? '').trim()]));
    const line = i + 2, errors = [], notes = [];
    for (const c of REQUIRED) if (!r[c]) errors.push(`${c} is empty`);
    const ctry = /^(au|aus|australia)$/i.test(r.country) ? 'AU' : /^(nz|nzl|new zealand)$/i.test(r.country) ? 'NZ' : '';
    if (r.country && !ctry) errors.push(`country "${r.country}" must be AU or NZ`);
    if (r.email && !emailValid(r.email)) errors.push(`email "${r.email}" is not a valid address`);
    const em = r.email.toLowerCase();
    if (r.email && crmEmails.has(em)) errors.push(`duplicate: ${r.email} is already a contact in the CRM`);
    else if (r.email && seenEmail.has(em)) errors.push(`duplicate: same email as row ${seenEmail.get(em)}`);
    if (r.email) seenEmail.set(em, line);
    const abn = (r.abn || '').replace(/\s/g, ''), nzbn = (r.nzbn || '').replace(/\s/g, '');
    if (ctry === 'AU') { if (abn && !abnValid(abn)) errors.push(`ABN ${r.abn} fails the ATO checksum (must be 11 digits)`); if (!abn) notes.push('No ABN yet: needed on tax invoices'); }
    if (ctry === 'NZ') { if (nzbn && !/^\d{13}$/.test(nzbn)) errors.push(`NZBN ${r.nzbn} must be 13 digits`); else if (nzbn && !nzbnValid(nzbn)) errors.push(`NZBN ${r.nzbn} has an invalid check digit (NZBNs start 94)`); if (!nzbn) notes.push('No NZBN yet'); }
    const existing = S.customers.find(c => c.name.toLowerCase() === r.company.toLowerCase() || (ctry === 'AU' && abn && c.abn?.replace(/\s/g, '') === abn) || (ctry === 'NZ' && nzbn && c.nzbn === nzbn));
    if (existing && ctry === 'AU' && abn && existing.abn && existing.abn.replace(/\s/g, '') !== abn && existing.name.toLowerCase() === r.company.toLowerCase()) errors.push(`${existing.name} already has ABN ${existing.abn}`);
    if (existing && !errors.length) notes.push(`Adds a contact to existing customer ${existing.name}`);
    const formula = Object.entries(r).filter(([, v]) => /^[=@]/.test(v)).map(([k]) => k);
    if (formula.length) notes.push(`${formula.join(', ')} start${formula.length === 1 ? 's' : ''} with = or @: kept as plain text, and CSV exports add a leading apostrophe so a spreadsheet will not run it as a formula`);
    out.push({ line, r: { ...r, country: ctry, abn, nzbn }, errors, notes, existingId: existing?.id || null });
  });
  return { rows: out, valid: out.filter(x => !x.errors.length).length, invalid: out.filter(x => x.errors.length).length };
}
const fmtAbn = a => a ? a.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4') : '';
const SAMPLE_CSV = `company,country,abn,nzbn,industry,contact,email,phone,role
Coastal Cold Chain Pty Ltd,AU,53 004 085 616,,Cold storage,Nadia Faulkner,nadia@coastalcold.example,0400 555 101,WHS manager
Coastal Cold Chain Pty Ltd,AU,53 004 085 616,,Cold storage,Ivan Petrov,ivan@coastalcold.example,0400 555 102,Warehouse supervisor
Taranaki Timber Ltd,NZ,,9429045551239,Building merchants,Hemi Walker,hemi@taranakitimber.example,021 555 0404,Yard manager
Broken ABN Traders,AU,12 345 678 901,,Retail,Sue Grant,sue@brokenabn.example,,Owner
No At Sign Logistics,AU,49 093 669 660,,3PL,Raj Patel,raj.noatsign.example,,Ops
Short NZBN Ltd,NZ,,942904100200,Cold storage,Mere Smith,mere@shortnzbn.example,,Manager
Harbourline Logistics Pty Ltd,AU,51 824 753 556,,3PL warehousing,Priya Natarajan,priya@harbourline.example,,WHS lead`;

// ---------- privacy (PLT-06) ----------
function findPerson(email) {
  const S = kit.S, e = String(email).trim().toLowerCase();
  const leads = S.leads.filter(l => String(l.email).toLowerCase() === e);
  const contacts = S.customers.flatMap(c => c.contacts.filter(p => String(p.email).toLowerCase() === e).map(p => ({ customerId: c.id, customer: c.name, country: c.country, ...p })));
  const names = [...new Set([...leads.map(l => l.name), ...contacts.map(p => p.name)].filter(n => n && n.length > 2))];
  const phones = [...new Set([...leads.map(l => l.phone), ...contacts.map(p => p.phone)].filter(p => digitsOf(p).length >= 8))];
  const has = s => { const t = String(s ?? '').toLowerCase(); return t.includes(e) || names.some(n => t.includes(n.toLowerCase())) || phones.some(p => phoneRe(p, false).test(t)); };
  const refs = new Set(leads.map(l => l.id));
  const emails = S.outbox.filter(o => String(o.to).toLowerCase() === e || has(o.body) || has(o.to));
  const cases = P().cases.filter(c => String(c.contact?.email).toLowerCase() === e);
  const surveys = P().surveys.filter(s => String(s.contact?.email).toLowerCase() === e);
  const events = S.events.filter(ev => refs.has(ev.ref) || has(ev.text));
  // Anything another module holds with this exact email address.
  const other = [];
  const known = new Set(['leads', 'customers', 'outbox', 'events', 'plt']);
  const walk = (o, path, depthLeft) => {
    if (!o || typeof o !== 'object' || depthLeft < 0) return;
    if (!Array.isArray(o) && Object.values(o).some(v => typeof v === 'string' && v.toLowerCase().includes(e))) { other.push({ path, record: o }); return; }
    for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object') walk(v, `${path}.${k}`, depthLeft - 1);
  };
  for (const [k, v] of Object.entries(S)) if (!known.has(k)) walk(v, k, 6);
  const customerIds = [...new Set([...contacts.map(c => c.customerId), ...leads.map(l => l.customerId).filter(Boolean)])];
  const invoices = S.jobs.filter(j => j.invoice && customerIds.includes(j.customerId)).map(j => { const c = kit.customer(j.customerId); const from = j.invoice.paidAt || j.approval?.at || S.createdAt; const yrs = RETAIN_YEARS[c?.country] || 5; const until = new Date(from); until.setFullYear(until.getFullYear() + yrs); return { invoice: j.invoice.id, job: j.id, customer: c?.name, country: c?.country, keepUntil: localDay(until), years: yrs }; });
  return { email: e, names, phones, leads, contacts, emails, cases, surveys, events, other, invoices, total: leads.length + contacts.length + emails.length + cases.length + surveys.length + events.length + other.length };
}
const digitsOf = x => String(x ?? '').replace(/\D/g, '');
const reEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Matches a phone number however it was typed: spaces, dashes, brackets, or +61 / +64 instead of the leading 0.
function phoneRe(p, global = true) {
  const local = digitsOf(p).replace(/^0/, ''), sep = '[\\s\\-().]*';
  return new RegExp(`(?<!\\d)(?:\\+?\\s*6[14]${sep}|0${sep})?${local.split('').join(sep)}(?!\\d)`, global ? 'gi' : 'i');
}
// Replace every copy of the person's email, full name and phone anywhere in the state (audit log, outbox,
// shared inbox, other modules). Returns how many records were touched per area.
function sweepPii(S, pats) {
  const touched = {};
  const area = path => path.startsWith('outbox') ? 'Outbox' : path.startsWith('plt.audit') ? 'Audit log' : path.startsWith('growth.emails') ? 'Shared inbox' : path.startsWith('events') ? 'Activity log' : path.split('.').slice(0, 2).join('.');
  const walk = (o, path, rec) => {
    for (const [k, v] of Object.entries(o)) {
      const here = path ? `${path}.${k}` : k;
      const r = rec ?? (path && /^(outbox|events|plt\.audit|growth\.emails|plt\.\w+|\w+)\.\d+$/.test(here) ? here : null);
      if (typeof v === 'string') {
        let s = v; for (const [re, rep] of pats) s = s.replace(re, rep);
        if (s !== v) { o[k] = s; const a = area(here); (touched[a] ??= new Set()).add(rec || here); }
      } else if (v && typeof v === 'object') walk(v, here, r);
    }
  };
  walk(S, '', null);
  return Object.fromEntries(Object.entries(touched).map(([k, s]) => [k, s.size]));
}
const maskEmail = e => String(e).replace(/^(.)[^@]*(@.*)$/, '$1***$2');
function exportJson(f) {
  return JSON.stringify({ request: 'Access request (APP 12 / NZ IPP 6)', generated: now(), subject: f.email, names: f.names, leads: f.leads, customerContacts: f.contacts, emailsAndMessages: f.emails.map(o => ({ id: o.id, channel: o.channel, kind: o.kind, to: o.to, subject: o.subject, body: o.body, at: o.at, status: o.status })), supportCases: f.cases, feedback: f.surveys, activity: f.events, otherRecords: f.other.map(o => ({ where: o.path, record: o.record })), retainedBusinessRecords: f.invoices }, null, 2);
}
function erasePerson(email, reason, jurisdiction) {
  const S = kit.S, f = findPerson(email);
  kit.rule(f.total, 'Nothing is held for that email address.');
  const pr = { id: kit.next('pltPriv', 'PR-'), type: 'Erasure', subject: maskEmail(f.email), jurisdiction, reason, at: now(), by: kit.who().label, anonymised: [], kept: [] };
  const tag = `[erased under ${pr.id}]`, anonEmail = `erased-${pr.id.toLowerCase()}@privacy.invalid`;
  const pats = [[new RegExp(reEsc(f.email), 'gi'), tag], ...f.names.map(n => [new RegExp(reEsc(n), 'gi'), '[erased person]']), ...f.phones.map(p => [phoneRe(p), '[phone erased]'])];
  const scrub = s => { let t = String(s ?? ''); for (const [re, rep] of pats) t = t.replace(re, rep); return t; };
  pr.reason = scrub(reason);
  for (const l of f.leads) { Object.assign(l, { name: 'Erased person', email: anonEmail, phone: '', message: tag, erasedAt: pr.at }); pr.anonymised.push(`Lead ${l.id} (${l.company}): name, email, phone and notes removed`); }
  for (const p of f.contacts) { const c = kit.customer(p.customerId); const ct = c.contacts.find(x => String(x.email).toLowerCase() === f.email); if (ct) Object.assign(ct, { name: 'Erased person', email: anonEmail, phone: '', erasedAt: pr.at }); pr.anonymised.push(`Contact at ${c.name}: name, email and phone removed`); }
  for (const o of f.emails) {
    const isTax = o.channel === 'Xero' && /invoice/i.test(o.kind);
    o.to = String(o.to).toLowerCase() === f.email ? anonEmail : scrub(o.to); o.body = scrub(o.body);
    pr.anonymised.push(`${o.channel} ${o.kind} ${o.id}: personal details redacted${isTax ? ' (tax invoice itself kept)' : ''}`);
  }
  for (const c of f.cases) { c.contact = { name: 'Erased person', email: anonEmail }; c.detail = scrub(c.detail); c.notes.forEach(n => { n.text = scrub(n.text); }); pr.anonymised.push(`Support case ${c.id}: contact and notes anonymised (case kept for service records)`); }
  for (const s of f.surveys) { s.contact = { name: 'Erased person', email: anonEmail }; s.comment = s.comment ? tag : ''; pr.anonymised.push(`Feedback ${s.id}: comment removed, score kept as an anonymous statistic`); }
  for (const ev of f.events) ev.text = scrub(ev.text);
  if (f.events.length) pr.anonymised.push(`${f.events.length} activity log entr${f.events.length === 1 ? 'y' : 'ies'}: name redacted, entry kept`);
  for (const a of P().audit) a.what = scrub(a.what);
  for (const o of f.other) {
    for (const [k, v] of Object.entries(o.record)) if (typeof v === 'string') o.record[k] = v.toLowerCase() === f.email ? anonEmail : f.names.includes(v) ? 'Erased person' : scrub(v.replace(new RegExp(f.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), tag));
    pr.anonymised.push(`${o.path}: email and name anonymised`);
  }
  // Then sweep the whole state so no copy survives (audit log, outbox, shared inbox, other modules).
  const swept = sweepPii(S, pats);
  const AREA_TEXT = { 'Audit log': n => `Audit log: ${n} entr${n === 1 ? 'y' : 'ies'} redacted; entries kept so who-did-what stays intact`, Outbox: n => `Outbox: ${n} message${n === 1 ? '' : 's'} redacted; kept as the record that a message was drafted or sent`, 'Shared inbox': n => `Shared inbox: ${n} email${n === 1 ? '' : 's'} redacted; kept and still linked to the business`, 'Activity log': n => `Activity log: ${n} entr${n === 1 ? 'y' : 'ies'} redacted` };
  for (const [a, n] of Object.entries(swept)) pr.anonymised.push(AREA_TEXT[a] ? AREA_TEXT[a](n) : `${a}: ${n} record${n === 1 ? '' : 's'} redacted`);
  for (const [a, fn] of Object.entries(AREA_TEXT)) if (!swept[a] && !pr.anonymised.some(x => x.startsWith(a))) pr.anonymised.push(`${a}: checked, nothing left to redact`);
  for (const inv of f.invoices) pr.kept.push(`Tax invoice ${inv.invoice} (${inv.customer}, ${inv.job}) kept until ${kit.fmtDate(inv.keepUntil)}: ${inv.country === 'NZ' ? 'NZ Tax Administration Act requires 7 years' : 'AU tax law requires 5 years'}. It is addressed to the business, and the person's details have been removed.`);
  if (!pr.kept.length) pr.kept.push('No records had to be kept.');
  P().privacy.unshift(pr);
  kit.log(`Privacy erasure ${pr.id} completed for ${pr.subject}: ${pr.anonymised.length} records anonymised, ${f.invoices.length} tax records kept. Reason: ${pr.reason}`, pr.id);
  kit.emit('privacy:erased', { request: pr, ref: pr.id });
  P().audit.filter(x => x.ref === pr.id).forEach(x => { x.kind = 'privacy'; });
  resealAudit(`privacy erasure ${pr.id}`, pr.id);
  return pr;
}

// ---------- views ----------
function install(k) {
  kit = k;
  const { V, A, DASH, head, btn, tag, modal, field, wrap, rule, toast } = kit;
  kit.api.notify = (roleKey, text, ref) => notify(roleKey, text, ref, 'api');
  kit.api.audit = entry => audit(entry);
  kit.api.service = { createCase: o => createCase(o), cases: () => P()?.cases || [], nps: () => nps(P()?.surveys || []) };

  // Event wiring: audit trail, rules engine, built-in behaviours.
  kit.on('*', (data, name) => {
    const S = kit.S; if (!S?.plt) return;
    if (name === 'render' || name === 'notify') return;
    if (!P().seen.includes(name) && !/^(log|job:activity)$/.test(name)) P().seen.push(name);
    if (name === 'log') audit({ what: data.text, ref: data.ref, kind: 'change' });
    else if (name !== 'job:activity' && !/^job:/.test(name)) {
      const c = ctxOf(name, data), last = P().audit[0];
      if (last && c.ref && last.ref === c.ref && Date.now() - new Date(last.at) < 1500) { if (!last.events.includes(name)) last.events.push(name); }
      else audit({ what: `Event ${name}${c.label ? `: ${c.label}` : ''}`, ref: c.ref, kind: 'event', events: [name] });
    } else if (/^job:/.test(name) && name !== 'job:activity') { const last = P().audit[0]; if (last && !last.events.includes(name)) last.events.push(name); }
    if (name !== 'log' && name !== 'job:activity') runRules(name, data);
  });
  kit.on('job:inspection:approved', d => {
    const j = d.job, s = kit.site(j.siteId);
    if (!P().docs.some(x => x.ref === j.id && x.type === 'Inspection report')) addDoc({ customerId: j.customerId, siteId: j.siteId, type: 'Inspection report', name: `Racking inspection report ${j.id} (${s?.name})`, expires: kit.addDays(kit.today(), 365), ref: j.id, by: 'Automatic on approval' });
  });
  kit.on('job:repair:completed', d => {
    const j = d.job;
    if (!P().docs.some(x => x.ref === j.id)) addDoc({ customerId: j.customerId, siteId: j.siteId, type: 'Certificate', name: `Repair completion record ${j.id}`, expires: null, ref: j.id, by: 'Automatic on completion' });
  });
  kit.on('render', () => { scanBreaches(); decorateChrome(); if (P()?.audit?.[0] && !P().audit[0].hash) scheduleSeal(); });

  // Search providers for this module's own records.
  kit.searchProviders.push(q => P().cases.filter(c => [c.id, c.subject, c.detail, c.contact?.name].some(x => String(x || '').toLowerCase().includes(q))).map(c => ({ type: 'Support case', label: `${c.id} · ${c.subject}`, sub: `${kit.customer(c.customerId)?.name || ''} · ${c.priority} · ${c.status}`, href: `#/case/${c.id}` })));
  kit.searchProviders.push(q => P().docs.filter(d => [d.name, d.type, d.id].some(x => String(x || '').toLowerCase().includes(q))).map(d => ({ type: 'Document', label: d.name, sub: `${d.type} · ${kit.customer(d.customerId)?.name || ''}`, href: `#/docs/${d.customerId}` })));
  kit.searchProviders.push(q => P().rules.filter(r => [r.name, r.trigger, r.id].some(x => String(x || '').toLowerCase().includes(q))).map(r => ({ type: 'Automation', label: r.name, sub: `When ${r.trigger} · ${r.on ? 'on' : 'off'}`, href: '#/automations' })));

  // Sidebar search box and the '/' shortcut.
  const side = document.querySelector('.side'), navEl = document.querySelector('#nav');
  if (side && navEl && !document.getElementById('plt-side-search')) {
    const f = document.createElement('form');
    f.id = 'plt-side-search'; f.setAttribute('role', 'search');
    f.innerHTML = '<label class="sr-only" for="plt-side-q">Search the CRM</label><input id="plt-side-q" type="search" placeholder="Search everything  ( / )" autocomplete="off">';
    navEl.parentNode.insertBefore(f, navEl);
    f.addEventListener('submit', e => { e.preventDefault(); const q = f.querySelector('input').value.trim(); ui.searchQ = q; location.hash = `#/search/${encodeURIComponent(q)}`; });
  }
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('#modal[open]')) return;
    const box = document.getElementById('plt-side-q');
    if (box && box.offsetParent !== null) { e.preventDefault(); box.focus(); box.select(); }
  });
  const style = document.createElement('style');
  style.id = 'mod-platform';
  style.textContent = `#plt-side-search{margin:0 0 10px}#plt-side-search input{width:100%;box-sizing:border-box;padding:8px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);font:inherit;font-size:13px}
.plt-res{display:block;padding:8px 10px;border-bottom:1px solid rgba(127,127,127,.15);text-decoration:none;color:inherit}.plt-res:hover{background:rgba(127,127,127,.08)}.plt-res b{display:block}
.plt-filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.plt-filters input,.plt-filters select{padding:7px 9px;border-radius:8px;border:1px solid rgba(127,127,127,.35);font:inherit;font-size:13px}
#plt-upload-state.plt-upload-bad{color:var(--red,#d92d20);font-weight:600}
#plt-csv{width:100%;min-height:170px;font:12px/1.4 ui-monospace,monospace;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid rgba(127,127,127,.35)}
.plt-json{max-height:340px;overflow:auto;font-size:12px;background:rgba(127,127,127,.08);padding:10px;border-radius:8px;white-space:pre-wrap}
tr.plt-bad td{background:rgba(220,60,60,.06)}tr.plt-unread td{font-weight:600}.plt-score{display:flex;gap:4px;flex-wrap:wrap}`;
  document.head.appendChild(style);

  setInterval(() => {
    if (!kit.S?.plt) return;
    document.querySelectorAll('.plt-timer').forEach(el => { const left = new Date(el.dataset.due) - Date.now(); el.textContent = left < 0 ? `BREACHED ${dur(left)} ago` : `${dur(left)} left`; el.className = `plt-timer tag ${left < 0 ? 'red' : left < 2 * HOUR ? 'amber' : 'blue'}`; });
    if (scanBreaches()) { const typing = document.activeElement?.matches?.('input,textarea,select'); if (!typing && !document.querySelector('#modal[open]')) kit.render(); else decorateChrome(); }
  }, 30000);

  function decorateChrome() {
    if (!kit.S?.plt) return;
    const n = unread(kit.role);
    const a = document.querySelector('#nav a[href="#/notifications"]');
    if (a) { a.querySelector('.count')?.remove(); if (n) a.insertAdjacentHTML('beforeend', `<span class="count" id="plt-bell-count" title="Unread notifications">${n}</span>`); }
    const box = document.getElementById('plt-side-search');
    if (box) box.style.display = ['customer', 'sub'].includes(kit.role) || (kit.ROLES[kit.role]?.views && !kit.ROLES[kit.role].views.includes('search')) ? 'none' : '';
  }

  // ===== Global search =====
  V.search = id => {
    const q = id !== undefined ? id : ui.searchQ;
    ui.searchQ = q || '';
    const res = searchAll(q);
    const groups = {};
    for (const r of res) (groups[r.type] ??= []).push(r);
    return head('Search', 'Customers, sites, leads, jobs, rack bays, subcontractors and everything other modules register. Press <b>/</b> anywhere to jump to the search box.') +
      `<div class="plt-filters"><input id="plt-q" type="search" style="flex:1;min-width:260px" placeholder="Type a name, email, ABN, job, bay ID…" value="${esc(q || '')}" autocomplete="off"></div>` +
      (!q || q.trim().length < 2 ? '<div class="empty">Type at least two characters.</div>' : !res.length ? `<div class="empty">Nothing matches "${esc(q)}".</div>` :
        `<p class="small muted">${res.length} result${res.length === 1 ? '' : 's'} for "${esc(q)}"</p><div class="grid g2">${Object.entries(groups).map(([t, list]) => `<div class="card"><h3>${esc(t)} <small>${list.length}</small></h3>${list.slice(0, 25).map(r => `<a class="plt-res" href="${esc(r.href || '#/search')}"><b>${esc(r.label)}</b><span class="small muted">${esc(r.sub || '')}</span></a>`).join('')}${list.length > 25 ? `<p class="small muted">and ${list.length - 25} more</p>` : ''}</div>`).join('')}</div>`);
  };

  // ===== Notifications =====
  V.notifications = () => {
    const r = isOffice() && ui.noteRole ? ui.noteRole : kit.role;
    const list = inbox(r);
    const roles = [...new Set([...Object.keys(kit.ROLES), ...P().notes.map(n => n.role)])];
    const tasks = P().tasks.filter(t => t.role === r);
    return head('Notifications', `Inbox for <b>${esc(roleLabel(r))}</b> · ${unread(r)} unread. Notifications come from automation rules and from every part of the CRM.`, btn('plt-note-all', 'Mark all read', '', `data-role="${esc(r)}"`)) +
      (isOffice() ? `<div class="card" style="margin-bottom:16px"><h3>Unread by person <small>click to open their inbox</small></h3><div class="plt-filters">${roles.map(k => btn('plt-note-role', `${esc(roleLabel(k))} <span class="tag ${unread(k) ? 'red' : 'grey'}" data-unread="${esc(k)}">${unread(k)}</span>`, k === r ? 'small primary' : 'small', `data-role="${esc(k)}"`)).join('')}</div></div>` : '') +
      `<div class="grid g2"><div class="card"><h3>Messages</h3><div class="table-wrap"><table><thead><tr><th>When</th><th>Message</th><th>Record</th><th></th></tr></thead><tbody>${list.slice(0, 100).map(n => `<tr class="${n.read ? '' : 'plt-unread'}"><td class="small">${kit.ago(n.at)}<br><span class="muted">${esc(n.source)}</span></td><td>${esc(n.text)}</td><td>${refLink(n.ref)}</td><td>${n.read ? kit.tag('read', 'grey') : btn('plt-note-read', 'Mark read', 'small', `data-id="${n.id}"`)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No notifications.</td></tr>'}</tbody></table></div></div>
      <div class="card"><h3>Tasks <small>${tasks.filter(t => !t.done).length} open</small></h3><ul class="list">${tasks.map(t => `<li><span>${t.done ? '✓ ' : ''}${esc(t.text)}<br><span class="small muted">${refLink(t.ref)} · due ${kit.fmtDate(t.due)}</span></span>${t.done ? tag('done', 'green') : btn('plt-task-done', 'Done', 'small', `data-id="${t.id}"`)}</li>`).join('') || '<li class="muted">No tasks.</li>'}</ul></div></div>`;
  };
  A['plt-note-role'] = el => { ui.noteRole = el.dataset.role; kit.render(); };
  A['plt-note-read'] = el => wrap(() => { const n = P().notes.find(x => x.id === el.dataset.id); rule(n && (n.role === kit.role || isOffice()), 'That notification is not yours.'); n.read = true; n.readAt = now(); });
  A['plt-note-all'] = el => wrap(() => { const r = el.dataset.role; rule(r === kit.role || isOffice(), 'Not your inbox.'); let c = 0; for (const n of inbox(r)) if (!n.read) { n.read = true; n.readAt = now(); c++; } toast(`${c} marked read.`); });
  A['plt-task-done'] = el => wrap(() => { const t = P().tasks.find(x => x.id === el.dataset.id); t.done = true; t.doneAt = now(); kit.log(`Task done: ${t.text}`, t.ref); });

  // ===== Automations =====
  const catOfRule = r => (AUTO_CATS[r.category] ? r.category : catForTrigger(r.trigger));
  const TARGETS = [[/^lead/, 'New enquiries'], [/^schedule:booking/, 'Clients & site contacts'], [/^schedule:quote/, 'Quotes awaiting approval'], [/^stock/, 'Racking inventory SKUs'], [/^schedule:inspection/, 'Active client sites'], [/^schedule:licence/, 'Field technicians'], [/^job:repair/, 'Repair jobs'], [/^job:inspection/, 'Inspection reports'], [/^invoice/, 'Xero invoices'], [/^case/, 'Support cases'], [/^feedback/, 'Customer feedback']];
  const targetOf = r => TARGETS.find(([re]) => re.test(r.trigger))?.[1] || r.trigger;
  const freqOf = r => (r.trigger.startsWith('schedule:') ? 'Daily scheduled check' : r.trigger === 'stock:low' ? 'Instant on stock use + daily check' : 'Instant on event');
  const realRuns = () => P().runs.filter(x => !x.test && x.outcome === 'done');
  const since = days => Date.now() - days * DAY;
  const startToday = () => new Date(kit.today() + 'T00:00').getTime();
  const ensureTemplateRules = () => { for (const t of TEMPLATE_RULES) if (!P().rules.some(x => x.key === t.key)) P().rules.push({ id: kit.next('pltRule', 'R-'), cond: 'none', condValue: '', count: 0, builtin: true, ...t }); };
  V.automations = () => {
    ensureTemplateRules();
    const u = kit.ui;
    const triggers = [...DEFAULT_TRIGGERS, ...P().seen.filter(s => !DEFAULT_TRIGGERS.some(d => d[0] === s) && s !== 'privacy:erased').map(s => [s, s])];
    const tname = t => triggers.find(x => x[0] === t)?.[1] || t;
    const rules = P().rules, done = realRuns();
    const today = done.filter(x => new Date(x.at) >= startToday());
    const week = done.filter(x => new Date(x.at) >= since(7)), prevWeek = done.filter(x => new Date(x.at) < since(7) && new Date(x.at) >= since(14));
    const avg = week.length / 7, delta = avg ? Math.round(((today.length - avg) / avg) * 100) : 0;
    const ruleAction = id => rules.find(r => r.id === id)?.action;
    const hours = list => kit.sum(list, x => MINUTES_SAVED[ruleAction(x.ruleId)] || 2) / 60;
    const hw = hours(week), hp = hours(prevWeek);
    const custom = rules.filter(r => !r.builtin).length;
    const tab = ui.autoTab || 'all', q = (ui.autoQ || '').trim().toLowerCase();
    const counts = Object.fromEntries(Object.keys(AUTO_CATS).map(k => [k, rules.filter(r => catOfRule(r) === k).length]));
    const shown = rules.filter(r => (tab === 'all' || catOfRule(r) === tab) && (!q || [r.name, r.trigger, tname(r.trigger), r.message, r.id].some(x => String(x || '').toLowerCase().includes(q))));
    const runsWeek = id => week.filter(x => x.ruleId === id).length;
    const card = r => {
      const cat = catOfRule(r), cond = r.cond && r.cond !== 'none' ? ` (only if ${CONDS[r.cond]?.label.toLowerCase()}${r.condValue ? ` ${r.condValue}` : ''})` : '';
      const then = `${ACTIONS[r.action]?.label}${r.target && !['survey', 'po', 'invoice'].includes(r.action) ? `: ${r.action === 'notify' || r.action === 'task' ? roleLabel(r.target) : r.target}` : ''}`;
      const tags = [ACTION_TAG[r.action], AUTO_CATS[cat].split(' & ')[0], r.trigger.startsWith('schedule:') ? 'Scheduled' : 'Live', r.builtin ? '' : 'Custom'].filter(Boolean);
      return `<article class="au-card${r.on ? '' : ' off'}" data-rule="${r.id}" data-cat="${cat}"><div class="au-top"><span class="au-ic">${u.icon(ACTION_ICON[r.action] || 'bolt', 16)}</span><h3 class="au-title">${esc(r.name)}</h3><span class="small muted">${r.on ? 'On' : 'Off'}</span>${u.toggle(r.on, 'plt-rule-toggle', r.id, `Turn ${r.name} ${r.on ? 'off' : 'on'}`)}</div>
        ${u.whenThen(`${tname(r.trigger)}${cond}`, then)}${r.message ? `<p class="small muted" style="margin:0 0 4px">“${esc(r.message.slice(0, 140))}${r.message.length > 140 ? '…' : ''}”</p>` : ''}
        <div class="au-meta"><div><span>Target</span>${esc(targetOf(r))}</div><div><span>Frequency</span>${esc(freqOf(r))}</div><div><span>Runs</span><b class="au-runs">${runsWeek(r.id)}</b> this week${r.lastRun ? `<br><span class="muted small">last ${kit.ago(r.lastRun)}</span>` : ''}</div></div>
        <div class="au-foot"><div>${tags.map(t => u.chip(t)).join('')}<code class="small muted">${esc(r.trigger)}</code></div><div>${btn('plt-rule-test', 'Test rule', 'small', `data-id="${r.id}"`)} <button type="button" class="au-link" data-act="plt-rule-edit" data-id="${r.id}">Edit workflow</button></div></div></article>`;
    };
    const view = ui.autoView || 'runs';
    const ruleLog = P().audit.filter(e => /^R-\d+$/.test(e.ref)).slice(0, 60);
    const history = view === 'logs'
      ? `<div class="card mt" id="plt-logs"><h3>Workflow change log <small>who switched or edited each rule</small></h3><div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Rule</th><th>Change</th></tr></thead><tbody>${ruleLog.map(e => `<tr><td class="small">${kit.fmtDateTime(e.at)}</td><td>${esc(e.who)}</td><td>${refLink(e.ref)}</td><td>${esc(e.what)}${e.before !== undefined ? `<br><span class="small muted">${esc(e.before)} → ${esc(e.after)}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No rule changes yet.</td></tr>'}</tbody></table></div></div>`
      : `<div class="card mt" id="plt-runs"><h3>Execution history <small>latest ${Math.min(ui.autoMore ? 100 : 20, P().runs.length)} of ${P().runs.length} · real runs come from events as people work · sample history is marked</small></h3><div class="table-wrap"><table><thead><tr><th>When</th><th>Rule</th><th>Event</th><th>Record</th><th>Result</th></tr></thead><tbody>${P().runs.slice(0, ui.autoMore ? 100 : 20).map(x => `<tr><td class="small">${kit.fmtDateTime(x.at)}<br><span class="muted">${esc(x.by)}</span></td><td>${esc(x.rule)}</td><td><code>${esc(x.event)}</code></td><td>${refLink(x.ref)}</td><td>${tag(x.test ? 'test' : x.outcome, x.test ? 'blue' : x.outcome === 'done' ? 'green' : x.outcome === 'error' ? 'red' : 'grey')}${x.sample ? ' ' + tag('sample', 'grey') : ''} <span class="small">${esc(x.detail)}</span></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No runs yet. Create a lead or approve a report and watch this fill.</td></tr>'}</tbody></table></div>${P().runs.length > 20 ? `<p class="mt">${btn('au-more', ui.autoMore ? 'Show fewer' : 'Show more runs', 'small')}</p>` : ''}</div>`;
    return u.pageHead('Automation & workflows', 'Customer SMS on job day, quote follow-ups, low-stock purchase orders and compliance renewals. Rules run in this browser only: emails and SMS are saved as drafts, Slack posts are simulated.', u.primaryBtn('plt-rule-new', 'Create workflow'), btn('plt-sched-run', 'Run daily checks now', '', `title="Simulates the overnight scheduler${P().lastSchedule ? `; last run ${kit.fmtDateTime(P().lastSchedule)}` : ''}"`)) +
      `<div id="au-kpis">${u.kpis([
        { label: 'Active automations', value: String(rules.filter(r => r.on).length), sub: `${rules.filter(r => r.on && r.builtin).length} built-in, ${rules.filter(r => r.on && !r.builtin).length} custom · ${rules.length - rules.filter(r => r.on).length} off`, icon: 'robot', tone: 'blue' },
        { label: 'Actions triggered today', value: String(today.length), delta: avg ? `${delta >= 0 ? '+' : ''}${delta}%` : '', deltaTone: delta >= 0 ? 'up' : 'down', sub: `vs ${avg.toFixed(1)} a day over the last 7 days`, icon: 'sparkle', tone: 'green' },
        { label: 'Est. admin hours saved', value: `${hw.toFixed(1)} hrs/wk`, delta: hp ? `${hw >= hp ? '+' : ''}${(hw - hp).toFixed(1)} h` : '', sub: `${week.length} runs this week × minutes each task takes by hand · ${(hw / 38).toFixed(2)} FTE`, icon: 'clock', tone: 'blue' },
      ])}</div>` +
      `<div class="au-bar">${u.tabs([{ key: 'all', label: 'All automations', count: rules.length }, ...Object.entries(AUTO_CATS).map(([k, l]) => ({ key: k, label: l, count: counts[k] }))], tab, 'au-tab')}
        <div class="ds-tools"><label class="ds-search" for="au-q">${u.icon('search', 16)}<input id="au-q" type="search" placeholder="Search workflows…" value="${esc(ui.autoQ || '')}" aria-label="Search workflows"></label>
        <button type="button" class="btn ds-btn${view === 'logs' ? ' primary' : ''}" data-act="au-view" data-view="logs">${u.icon('list', 16)}View logs</button><button type="button" class="btn ds-btn${view === 'runs' ? ' primary' : ''}" data-act="au-view" data-view="runs">${u.icon('clock', 16)}Execution history</button></div></div>` +
      `<div class="au-grid" id="au-cards">${shown.map(card).join('') || '<div class="empty">No workflows match.</div>'}</div>` + history +
      `<p class="small muted mt">Hours saved use these minutes per run: ${Object.entries(MINUTES_SAVED).map(([k, m]) => `${ACTION_TAG[k].toLowerCase()} ${m}`).join(', ')}. Custom workflows: ${custom}.</p>`;
  };
  A['au-more'] = () => { ui.autoMore = !ui.autoMore; kit.render(); };
  A['au-tab'] = el => { ui.autoTab = el.dataset.tab; kit.render(); };
  A['au-view'] = el => { ui.autoView = el.dataset.view; kit.render(); document.getElementById(el.dataset.view === 'logs' ? 'plt-logs' : 'plt-runs')?.scrollIntoView({ block: 'start' }); };
  A['plt-sched-run'] = () => wrap(() => { officeOnly(); const before = P().runs.length, n = runSchedule(); const ran = P().runs.length - before; kit.log(`Daily checks run: ${n} new item${n === 1 ? '' : 's'} due, ${ran} rule run${ran === 1 ? '' : 's'}`); toast(n ? `${n} item${n === 1 ? '' : 's'} due today: ${ran} rule run${ran === 1 ? '' : 's'} recorded.` : 'Nothing new is due today. Every item has already been handled.'); });
  document.addEventListener('input', e => {
    if (e.target.id !== 'au-q') return;
    ui.autoQ = e.target.value; const pos = e.target.selectionStart; kit.render();
    const box = document.getElementById('au-q'); if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch {} }
  });
  const ruleForm = (r = {}) => {
    const triggers = [...DEFAULT_TRIGGERS, ...P().seen.filter(s => !DEFAULT_TRIGGERS.some(d => d[0] === s)).map(s => [s, s])];
    return field('name', 'Rule name', { value: r.name || '' }) + field('trigger', 'When this happens', { options: triggers, value: r.trigger || 'lead:new' }) +
      `<div class="row">${field('cond', 'Only if', { options: Object.entries(CONDS).map(([k, c]) => [k, c.label]), value: r.cond || 'none' })}${field('condValue', 'Value', { required: false, value: r.condValue || '', hint: 'e.g. NZ, 2000, urgent, 7' })}</div>` +
      `<div class="row">${field('action', 'Then', { options: Object.entries(ACTIONS).map(([k, a]) => [k, a.label]), value: r.action || 'notify' })}${field('target', 'Who / where', { required: false, value: r.target ?? 'office', hint: 'Role (owner, office, inspector), #channel, "customer" or an email, or a case priority' })}</div>` +
      field('message', 'Message', { type: 'textarea', required: false, value: r.message || 'New: {label}', hint: 'Use {label}, {ref}, {customer} or {event}.' }) +
      field('category', 'Category', { required: false, options: [['', 'Work it out from the trigger'], ...Object.entries(AUTO_CATS)], value: r.category || '' });
  };
  const checkRule = v => {
    rule(v.name.trim(), 'Give the rule a name.');
    rule(/^[a-z]+(:[a-z-]+)*$/i.test(v.trigger), 'Pick an event.');
    rule(CONDS[v.cond], 'Pick a condition.');
    if (v.cond !== 'none' && v.cond !== 'hasRed') rule(String(v.condValue).trim(), 'This condition needs a value.');
    if (['over', 'scoreBelow'].includes(v.cond)) rule(!isNaN(Number(v.condValue)), 'The value must be a number.');
    const t = String(v.target || '').trim();
    if (['notify', 'task'].includes(v.action)) rule(kit.ROLES[t], `"${t}" is not a role. Use one of: ${Object.keys(kit.ROLES).join(', ')}.`);
    if (v.action === 'slack') rule(/^#[\w-]+$/.test(t), 'Slack channels start with #.');
    if (v.action === 'email') rule(t === 'customer' || emailValid(t), 'Use "customer" or a valid email address.');
    if (v.action === 'case') rule(SLA[t], 'Case priority must be urgent, high or normal.');
    if (['notify', 'task', 'slack', 'email', 'case'].includes(v.action)) rule(String(v.message || '').trim(), 'Write the message the rule should send.');
    if (v.action === 'sms') rule(!t || t === 'customer' || /^\+?[\d\s]{8,15}$/.test(t), 'Use "customer" for the site contact, or a mobile number.');
    if (v.action === 'po') rule(v.trigger === 'stock:low', 'A purchase order needs the "Stock item drops to its reorder point" trigger.');
    if (v.action === 'invoice') rule(/^job:[a-z]+:completed$/.test(v.trigger), 'Invoices can only be drafted when a job is completed.');
    return { name: v.name.trim(), trigger: v.trigger, cond: v.cond, condValue: String(v.condValue || '').trim(), action: v.action, target: t, message: String(v.message || '').trim(), category: AUTO_CATS[v.category] ? v.category : '' };
  };
  A['plt-rule-new'] = () => modal('New automation rule', ruleForm(), 'Save rule', v => {
    officeOnly(); const r = { id: kit.next('pltRule', 'R-'), on: true, count: 0, ...checkRule(v) };
    P().rules.push(r); kit.log(`Automation rule ${r.id} "${r.name}" created`, r.id); toast('Rule saved and switched on.');
  });
  A['plt-rule-edit'] = el => { const r = P().rules.find(x => x.id === el.dataset.id); modal(`Edit rule ${r.id}`, ruleForm(r), 'Save', v => { officeOnly(); const before = { ...r }; Object.assign(r, checkRule(v)); audit({ what: `Automation rule ${r.id} edited`, ref: r.id, before: `${before.trigger} → ${before.action} ${before.target}`, after: `${r.trigger} → ${r.action} ${r.target}` }); }); };
  A['plt-rule-toggle'] = el => wrap(() => { officeOnly(); const r = P().rules.find(x => x.id === el.dataset.id); r.on = !r.on; kit.log(`Automation rule ${r.id} "${r.name}" switched ${r.on ? 'on' : 'off'}`, r.id); toast(`${r.name}: ${r.on ? 'on' : 'off'}`); });
  A['plt-rule-test'] = el => wrap(() => {
    const r = P().rules.find(x => x.id === el.dataset.id);
    const data = sampleFor(r.trigger), c = ctxOf(r.trigger, data), cond = CONDS[r.cond] || CONDS.none;
    const met = !cond.test || cond.test(c, r.condValue);
    const run = { id: kit.next('pltRun', 'RUN-'), ruleId: r.id, rule: r.name, at: now(), event: r.trigger, ref: c.ref, by: kit.who().label, test: true, outcome: 'test', detail: `Dry run on ${c.ref || 'sample data'}: ${met ? `condition met, would ${describeAction(r, c)}` : `condition not met (${cond.label} ${r.condValue}), would skip`}. Nothing was sent.` };
    P().runs.unshift(run); toast(run.detail.slice(0, 160));
  });

  // ===== Audit log =====
  V.audit = () => {
    const people = [...new Set(P().audit.map(a => a.who))].sort();
    const q = ui.audQ.toLowerCase(), ref = ui.audRef.toLowerCase();
    const list = P().audit.filter(a => (!ui.audWho || a.who === ui.audWho) && (!ref || String(a.ref).toLowerCase().includes(ref)) && (!q || `${a.what} ${a.events.join(' ')} ${a.before || ''} ${a.after || ''}`.toLowerCase().includes(q)) && (!ui.audKind || a.kind === ui.audKind));
    const c = ui.chain, sealed = P().audit.filter(a => a.hash).length;
    const chainBox = c ? `<div id="plt-chain" class="gate ${c.pending ? '' : c.ok ? '' : 'err'} mt" data-ok="${c.pending ? 'pending' : c.ok}" data-at="${esc(c.at || '')}" role="status">${c.pending ? '<b>Checking every fingerprint…</b>' : c.ok
      ? `<b>${kit.ui.icon('check', 16)} Chain verified</b><p>All ${c.checked} sealed entries match their SHA-256 fingerprints and link in order (#1 to #${c.seq}). Head fingerprint <code>${esc(c.head.slice(0, 16))}…</code>. Keep a copy of the head (for example in the monthly CSV export): a log rebuilt from scratch will not reproduce it.</p>`
      : `<b>${kit.ui.icon('alert', 16)} Chain broken at entry ${esc(c.at)} (#${esc(c.seq)})</b><p>Entry ${esc(c.at)} ${esc(c.problem)}. Entries before it are intact. Treat this as a security incident: export the log, then check who had access to this browser or the database.</p>`}</div>` : '';
    return head('Audit log', `Who changed what, and when. ${P().audit.length} entries kept in this browser, ${sealed} sealed with a SHA-256 fingerprint chain; entries cannot be edited from the CRM.`, btn('plt-audit-verify', 'Verify chain', 'primary') + btn('plt-audit-csv', 'Download CSV')) + chainBox +
      `<div class="plt-filters"><select id="plt-aud-who" aria-label="Person"><option value="">Everyone</option>${people.map(p => `<option ${p === ui.audWho ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select><input id="plt-aud-ref" placeholder="Record, e.g. J-2003" value="${esc(ui.audRef)}" aria-label="Record"><input id="plt-aud-q" placeholder="Text contains…" value="${esc(ui.audQ)}" aria-label="Text"><select id="plt-aud-kind" aria-label="Kind"><option value="">All kinds</option>${['change', 'event', 'history', 'privacy', 'import'].map(k => `<option ${k === ui.audKind ? 'selected' : ''}>${k}</option>`).join('')}</select>${btn('plt-audit-clear', 'Clear filters', 'small')}</div>
      <p class="small muted" id="plt-aud-count">${list.length} matching entr${list.length === 1 ? 'y' : 'ies'}</p>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th></tr></thead><tbody>${list.slice(0, 300).map(a => `<tr class="plt-aud-row"><td class="small">${kit.fmtDateTime(a.at)}</td><td>${esc(a.who)}</td><td>${esc(a.what)}${a.before !== undefined ? `<br><span class="small muted">before: ${esc(a.before)} · after: ${esc(a.after)}</span>` : ''}${a.events.length ? `<br>${a.events.map(e => `<code class="small">${esc(e)}</code>`).join(' ')}` : ''}</td><td>${refLink(a.ref)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No entries match.</td></tr>'}</tbody></table></div>`;
  };
  A['plt-audit-clear'] = () => { Object.assign(ui, { audWho: '', audRef: '', audQ: '', audKind: '' }); kit.render(); };
  A['plt-audit-verify'] = async () => {
    ui.chain = { pending: true }; kit.render();
    const r = await verifyAudit(); ui.chain = r; kit.render();
    if (!r.ok) { audit({ what: `Audit chain verification failed: entry ${r.at} (#${r.seq}) ${r.problem}`, ref: r.at, kind: 'security' }); kit.save(); toast(`Audit log tampering detected at ${r.at}.`); }
    else toast(`Audit chain verified: ${r.checked} entries.`);
  };
  // Cells are neutralised against spreadsheet formula injection (kit.ui.downloadCsv).
  A['plt-audit-csv'] = () => {
    kit.ui.downloadCsv(`rackvant-audit-${kit.today()}.csv`, [['seq', 'when', 'who', 'what', 'record', 'kind', 'sha256', 'previous sha256'], ...P().audit.map(a => [a.seq ?? '', a.at, a.who, a.what, a.ref, a.kind, a.hash || '(not sealed yet)', a.prev ?? ''])]);
    kit.log('Audit log downloaded as CSV');
  };

  // ===== CSV import =====
  V.import = () => {
    const p = ui.preview, res = ui.importResult;
    return head('Import customers and contacts', 'Paste a CSV exported from a spreadsheet, Xero contacts or an old CRM. Each row is one contact; rows with the same company become one customer. Only valid rows are imported.', btn('plt-import-sample', 'Use sample CSV') + btn('plt-customers-csv', 'Download customers CSV')) +
      `<div class="card"><label for="plt-csv"><b>CSV</b> <span class="small muted">required columns: company, country (AU or NZ), contact, email · optional: abn, nzbn, industry, phone, role</span></label><textarea id="plt-csv" spellcheck="false" placeholder="company,country,abn,nzbn,industry,contact,email,phone,role">${esc(ui.csv)}</textarea>
      <div class="flex mt" style="gap:8px">${btn('plt-import-check', 'Check rows', 'primary')}${p && !p.fatal && p.valid ? btn('plt-import-go', `Import ${p.valid} valid row${p.valid === 1 ? '' : 's'}`, 'primary') : ''}</div>
      <p class="small muted">Checks: required columns and values, email format, ABN checksum (ATO algorithm), NZBN 13 digits with a valid check digit, duplicate emails in the file or already in the CRM.</p></div>` +
      (p?.fatal ? `<div class="gate warn mt"><b>Can't read this file</b><p>${esc(p.fatal)}</p></div>` : '') +
      (p && !p.fatal ? `<div class="card mt"><h3>Check result <small>${p.valid} ready · ${p.invalid} with errors (skipped)</small></h3><div class="table-wrap"><table><thead><tr><th>Row</th><th>Company</th><th>Contact</th><th>Email</th><th>Result</th></tr></thead><tbody>${p.rows.map(x => `<tr class="${x.errors.length ? 'plt-bad' : ''}" data-line="${x.line}"><td>${x.line}</td><td>${esc(x.r.company)}<br><span class="small muted">${esc(x.r.country)} ${esc(x.r.abn ? 'ABN ' + fmtAbn(x.r.abn) : x.r.nzbn ? 'NZBN ' + x.r.nzbn : '')}</span></td><td>${esc(x.r.contact)}</td><td>${esc(x.r.email)}</td><td>${x.errors.length ? x.errors.map(e => tag(e, 'red')).join(' ') : tag('ready', 'green')} ${x.notes.map(n => `<span class="small muted">${esc(n)}</span>`).join('; ')}</td></tr>`).join('')}</tbody></table></div></div>` : '') +
      (res ? `<div class="gate mt"><b>Imported</b><p>${res.customers} new customer${res.customers === 1 ? '' : 's'}, ${res.contacts} contact${res.contacts === 1 ? '' : 's'} added. ${res.skipped} row${res.skipped === 1 ? '' : 's'} skipped.</p></div>` : '');
  };
  // Same columns as the import, so a file can go out and come back. Formula-looking cells get a leading apostrophe.
  A['plt-customers-csv'] = () => {
    const rows = kit.S.customers.flatMap(c => (c.contacts.length ? c.contacts : [{}]).map(p => [c.name, c.country, c.abn || '', c.nzbn || '', c.industry || '', p.name || '', p.email || '', p.phone || '', p.role || '']));
    kit.ui.downloadCsv(`rackvant-customers-${kit.today()}.csv`, [['company', 'country', 'abn', 'nzbn', 'industry', 'contact', 'email', 'phone', 'role'], ...rows]);
    kit.log(`Customers downloaded as CSV (${rows.length} contacts)`);
  };
  A['plt-import-sample'] = () => { ui.csv = SAMPLE_CSV; ui.preview = null; ui.importResult = null; kit.render(); };
  A['plt-import-check'] = () => { ui.csv = document.getElementById('plt-csv')?.value ?? ui.csv; ui.preview = validateCsv(ui.csv); ui.importResult = null; kit.render(); };
  A['plt-import-go'] = () => wrap(() => {
    officeOnly();
    ui.csv = document.getElementById('plt-csv')?.value ?? ui.csv;
    const p = validateCsv(ui.csv); rule(!p.fatal, p.fatal || '');
    const S = kit.S; let customers = 0, contacts = 0;
    for (const x of p.rows.filter(y => !y.errors.length)) {
      let c = x.existingId ? kit.customer(x.existingId) : S.customers.find(y => y.name.toLowerCase() === x.r.company.toLowerCase());
      if (!c) { c = { id: kit.next('customer', 'C-00'), name: x.r.company, country: x.r.country, abn: x.r.country === 'AU' ? fmtAbn(x.r.abn) : '', nzbn: x.r.country === 'NZ' ? x.r.nzbn : '', industry: x.r.industry || 'Not recorded', contacts: [], source: 'CSV import' }; S.customers.push(c); customers++; }
      c.contacts.push({ name: x.r.contact, role: x.r.role || 'Contact', email: x.r.email, phone: x.r.phone || '' }); contacts++;
    }
    ui.importResult = { customers, contacts, skipped: p.invalid }; ui.preview = null;
    kit.log(`CSV import: ${customers} customers and ${contacts} contacts added, ${p.invalid} rows skipped`);
    P().audit[0].kind = 'import';
    toast(`Imported ${contacts} contact${contacts === 1 ? '' : 's'}; ${p.invalid} row${p.invalid === 1 ? '' : 's'} skipped.`);
  });

  // ===== Privacy =====
  V.privacy = () => {
    const f = ui.privFound, r = ui.privResult;
    return head('Privacy requests', 'Find everything held about a person by email, give them a copy (APP 12 access, NZ IPP 6) and erase or anonymise it when it is no longer needed (APP 11.2, NZ IPP 9). Tax records are kept for the legal period: 5 years in Australia, 7 years in New Zealand.') +
      `<div class="card"><div class="plt-filters"><input id="plt-priv-email" type="email" style="flex:1;min-width:260px" placeholder="person@example.com" value="${esc(ui.privEmail)}" aria-label="Person's email">${btn('plt-priv-find', 'Find their data', 'primary')}</div></div>` +
      (f ? (f.total ? `<div class="grid g2 mt"><div class="card"><h3>Held about ${esc(f.email)}</h3><dl class="kv"><dt>Names</dt><dd>${esc(f.names.join(', ') || '—')}</dd><dt>Leads</dt><dd>${f.leads.length}</dd><dt>Customer contacts</dt><dd>${f.contacts.length}</dd><dt>Emails and messages</dt><dd>${f.emails.length}</dd><dt>Support cases</dt><dd>${f.cases.length}</dd><dt>Feedback</dt><dd>${f.surveys.length}</dd><dt>Activity entries</dt><dd>${f.events.length}</dd><dt>Other modules</dt><dd>${f.other.length}</dd></dl>
        ${f.invoices.length ? `<div class="gate warn mt"><b>Must be kept</b><p>${f.invoices.map(i => `Tax invoice ${esc(i.invoice)} (${esc(i.customer)}) until ${kit.fmtDate(i.keepUntil)} (${i.years} years, ${i.country}).`).join('<br>')} The person is anonymised but these invoices stay.</p></div>` : ''}
        <div class="flex mt" style="gap:8px">${btn('plt-priv-download', 'Download JSON', 'primary')}${btn('plt-priv-access', 'Log access request')}${btn('plt-priv-erase', 'Erase / anonymise…', 'danger')}</div></div>
        <div class="card"><h3>Export preview <small>what the person receives</small></h3><pre class="plt-json" id="plt-priv-json">${esc(exportJson(f))}</pre></div></div>` : `<div class="empty mt">Nothing is held for ${esc(f.email)}.</div>`) : '') +
      (r ? `<div class="gate mt"><b>${esc(r.id)} · erasure complete</b><p><b>Anonymised:</b><br>${r.anonymised.map(esc).join('<br>')}</p><p><b>Kept:</b><br>${r.kept.map(esc).join('<br>')}</p></div>` : '') +
      `<div class="card mt"><h3>Request register</h3><div class="table-wrap"><table><thead><tr><th>Request</th><th>Type</th><th>Person</th><th>When / by</th><th>Respond by</th><th>Outcome</th></tr></thead><tbody>${P().privacy.map(x => `<tr><td>${x.id}</td><td>${esc(x.type)}</td><td>${esc(x.subject)}</td><td class="small">${kit.fmtDateTime(x.at)}<br>${esc(x.by)}</td><td class="small">${x.dueBy ? kit.fmtDate(x.dueBy) : '—'}</td><td class="small">${esc(x.reason || '')}${x.anonymised ? `<br>${x.anonymised.length} anonymised, ${x.kept.filter(k => !/^No records/.test(k)).length} kept` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No requests yet.</td></tr>'}</tbody></table></div></div>`;
  };
  A['plt-priv-find'] = () => wrap(() => {
    officeOnly(); const e = document.getElementById('plt-priv-email')?.value.trim() || '';
    rule(emailValid(e), 'Enter a valid email address.');
    ui.privEmail = e; ui.privFound = findPerson(e); ui.privResult = null;
  });
  A['plt-priv-download'] = () => {
    const f = ui.privFound; if (!f) return;
    const url = URL.createObjectURL(new Blob([exportJson(f)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `privacy-export-${maskEmail(f.email).replace(/[^a-z0-9.@-]/gi, '_')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    kit.log(`Privacy export downloaded for ${maskEmail(f.email)}`); kit.save();
  };
  A['plt-priv-access'] = () => modal('Log access request', field('jurisdiction', 'Law', { options: [['AU', 'Australia: Privacy Act 1988, APP 12 (respond within 30 days)'], ['NZ', 'New Zealand: Privacy Act 2020, IPP 6 (respond within 20 working days)']] }) + field('received', 'Request received', { type: 'date', value: kit.today() }), 'Log request', v => {
    officeOnly(); const f = ui.privFound; rule(f, 'Find the person first.');
    const due = v.jurisdiction === 'NZ' ? addBusinessDays(new Date(v.received + 'T09:00'), 20) : new Date(new Date(v.received + 'T09:00').getTime() + 30 * DAY);
    const pr = { id: kit.next('pltPriv', 'PR-'), type: 'Access', subject: maskEmail(f.email), jurisdiction: v.jurisdiction, reason: `Copy of ${f.total} records prepared`, at: now(), dueBy: localDay(due), by: kit.who().label };
    P().privacy.unshift(pr); kit.log(`Privacy access request ${pr.id} logged for ${pr.subject}; respond by ${kit.fmtDate(pr.dueBy)}`, pr.id);
  });
  A['plt-priv-erase'] = () => {
    const f = ui.privFound; if (!f) return;
    modal(`Erase ${f.email}?`, `<p class="small">Personal details are removed from ${f.total} records. Business records the law says we must keep (tax invoices) stay, addressed to the business only. This cannot be undone.</p>` + field('reason', 'Reason (recorded in the audit log)', { value: '' , hint: 'e.g. Person asked to be forgotten by email on 20 Dec; no longer a customer contact' }) + field('jurisdiction', 'Law', { options: [['AU', 'Australia: APP 11.2'], ['NZ', 'New Zealand: IPP 9']] }) + field('confirm', 'I have checked this is the right person', { type: 'checkbox', value: 'yes' }), 'Erase now', v => {
      officeOnly(); rule(String(v.reason || '').trim().length >= 5, 'Record why the data is being erased.'); rule(v.confirm, 'Tick the confirmation box.');
      ui.privResult = erasePerson(f.email, v.reason.trim(), v.jurisdiction); ui.privFound = findPerson(f.email);
      toast(`Erased. ${ui.privResult.anonymised.length} records anonymised.`);
    });
  };

  // ===== Support cases =====
  V.cases = () => {
    scanBreaches();
    const cid = myCustomerId();
    const all = P().cases.filter(c => !cid || c.customerId === cid);
    const list = all.filter(c => ui.caseFilter === 'all' || (ui.caseFilter === 'open' ? c.status !== 'resolved' : ui.caseFilter === 'breached' ? c.breachedAt && c.status !== 'resolved' : c.status === ui.caseFilter));
    const open = all.filter(c => c.status !== 'resolved');
    return head(cid ? 'Support requests' : 'Support cases', cid ? 'Ask RACKVANT for help. Safety issues are answered within 4 hours.' : `Service levels: urgent ${SLA.urgent.text}; high ${SLA.high.text}; normal ${SLA.normal.text} (Mon to Fri).`, btn('plt-case-new', cid ? '+ New request' : '+ Case', 'primary')) +
      (cid ? '' : `<div class="grid g4" style="margin-bottom:16px"><div class="card kpi"><span>Open</span><b>${open.length}</b></div><div class="card kpi"><span>Breached</span><b>${open.filter(c => c.breachedAt).length}</b><small>still open past SLA</small></div><div class="card kpi"><span>Urgent open</span><b>${open.filter(c => c.priority === 'urgent').length}</b></div><div class="card kpi"><span>Resolved in SLA</span><b>${(() => { const r = all.filter(c => c.status === 'resolved'); return r.length ? Math.round(100 * r.filter(c => !c.breachedAt).length / r.length) + '%' : '—'; })()}</b></div></div>`) +
      `<div class="plt-filters">${['open', 'breached', 'waiting', 'resolved', 'all'].map(f => btn('plt-case-filter', f, f === ui.caseFilter ? 'small primary' : 'small', `data-f="${f}"`)).join('')}</div>` +
      `<div class="table-wrap"><table><thead><tr><th>Case</th><th>Customer</th><th>Priority</th><th>Status</th><th>SLA</th><th>Opened</th></tr></thead><tbody>${list.map(c => `<tr class="click" data-act="nav" data-to="#/case/${c.id}"><td><b>${c.id}</b><br>${esc(c.subject)}</td><td>${esc(kit.customer(c.customerId)?.name || '—')}<br><span class="small muted">${esc(c.contact?.name || '')}</span></td><td>${tag(c.priority, c.priority === 'urgent' ? 'red' : c.priority === 'high' ? 'amber' : 'grey')}</td><td>${tag(c.status, c.status === 'resolved' ? 'green' : 'blue')}${c.breachedAt ? ' ' + tag('SLA breached', 'red') : ''}</td><td>${slaCell(c)}</td><td class="small">${kit.fmtDateTime(c.createdAt)}<br><span class="muted">${esc(c.channel)}</span></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No cases here.</td></tr>'}</tbody></table></div>`;
  };
  V.case = id => {
    scanBreaches();
    const c = P().cases.find(x => x.id === id), cid = myCustomerId();
    if (!c || (cid && c.customerId !== cid)) return kit.notFound();
    const cust = kit.customer(c.customerId);
    const notes = c.notes.filter(n => !cid || n.public);
    const acts = [btn('plt-case-reply', cid ? 'Add a message' : 'Reply to customer', 'primary', `data-id="${c.id}"`)];
    if (!cid) acts.push(btn('plt-case-note', 'Internal note', '', `data-id="${c.id}"`), c.status !== 'resolved' ? btn('plt-case-status', 'Waiting on customer', '', `data-id="${c.id}" data-s="waiting"`) : '', c.status !== 'resolved' ? btn('plt-case-resolve', 'Resolve', '', `data-id="${c.id}"`) : btn('plt-case-status', 'Reopen', '', `data-id="${c.id}" data-s="open"`), c.status !== 'resolved' ? btn('plt-case-priority', 'Change priority', '', `data-id="${c.id}"`) : '');
    return head(`${c.id} · ${c.subject}`, `${tag(c.priority, c.priority === 'urgent' ? 'red' : c.priority === 'high' ? 'amber' : 'grey')} ${tag(c.status, c.status === 'resolved' ? 'green' : 'blue')} ${c.breachedAt ? tag('SLA breached', 'red') : ''} · ${esc(cust?.name || '')}`, acts.join(''), `<a href="#/cases">${cid ? 'Support requests' : 'Support cases'}</a> /`) +
      `<div class="grid g2"><div class="card"><h3>Details</h3><dl class="kv"><dt>Customer</dt><dd>${cust ? (cid ? esc(cust.name) : `<a href="#/customer/${cust.id}">${esc(cust.name)}</a>`) : '—'}</dd><dt>Site</dt><dd>${esc(kit.site(c.siteId)?.name || '—')}</dd><dt>Contact</dt><dd>${esc(c.contact?.name || '')} ${esc(c.contact?.email || '')}</dd><dt>Received</dt><dd>${kit.fmtDateTime(c.createdAt)} · ${esc(c.channel)}</dd><dt>Due (${esc(SLA[c.priority].text)})</dt><dd>${kit.fmtDateTime(c.dueAt)} ${slaCell(c)}</dd>${c.breachedAt ? `<dt>Breach flagged</dt><dd>${kit.fmtDateTime(c.breachedAt)}</dd>` : ''}${c.resolvedAt ? `<dt>Resolved</dt><dd>${kit.fmtDateTime(c.resolvedAt)}</dd>` : ''}${c.ref && !cid ? `<dt>Linked record</dt><dd>${refLink(c.ref)}</dd>` : ''}<dt>Request</dt><dd>${esc(c.detail || '—')}</dd></dl></div>
      <div class="card"><h3>Conversation</h3><ul class="list feed">${notes.map(n => `<li>${n.public ? '' : tag('internal', 'grey') + ' '}${esc(n.text)}<time>${kit.ago(n.at)} · ${esc(n.by)}</time></li>`).join('') || '<li class="muted">No messages yet.</li>'}</ul></div></div>`;
  };
  A['plt-case-filter'] = el => { ui.caseFilter = el.dataset.f; kit.render(); };
  A['plt-case-new'] = () => {
    const cid = myCustomerId();
    if (cid) {
      return modal('New support request', field('site', 'Site', { options: kit.S.sites.filter(s => s.customerId === cid).map(s => [s.id, s.name]) }) + field('subject', 'What do you need help with?') + field('detail', 'Details', { type: 'textarea', required: false }) + field('priority', 'How urgent is it?', { options: [['urgent', 'Urgent: racking damaged or unsafe (answer within 4 hours)'], ['high', 'High: needs action within 1 business day'], ['normal', 'Normal: question or paperwork (3 business days)']], value: 'normal' }), 'Send request', v => {
        rule(v.subject.trim(), 'Tell us what you need.');
        const cust = kit.customer(cid), me = cust.contacts.find(p => kit.who().label.startsWith(p.name.split(' ')[0])) || mainContact(cust);
        const cs = createCase({ customerId: cid, siteId: v.site, subject: v.subject.trim(), detail: v.detail, priority: v.priority, channel: 'Customer portal', contact: { name: me.name, email: me.email } });
        cs.notes.push({ at: now(), by: kit.who().label, text: v.detail || v.subject, public: true });
        toast(`Request ${cs.id} sent. We'll respond within ${SLA[cs.priority].text}.`); location.hash = `#/case/${cs.id}`;
      });
    }
    modal('New support case', field('customer', 'Customer', { options: kit.S.customers.map(c => [c.id, c.name]) }) + field('subject', 'Subject') + field('detail', 'Details', { type: 'textarea', required: false }) +
      `<div class="row">${field('priority', 'Priority', { options: Object.entries(SLA).map(([k, s]) => [k, `${s.label}: ${s.text}`]), value: 'normal' })}${field('channel', 'Came in by', { options: ['Phone', 'Email', 'Site visit', 'Slack'] })}</div>` +
      field('received', 'Received', { type: 'datetime-local', value: localInput(new Date()), hint: 'The SLA clock starts when the customer contacted us, not when the case is typed in.' }), 'Open case', v => {
      rule(kit.isStaff(), 'Staff only.'); rule(v.subject.trim(), 'Add a subject.');
      const rec = new Date(v.received); rule(!isNaN(rec), 'Enter when it was received.'); rule(rec.getTime() <= Date.now() + 60000, 'Received time cannot be in the future.');
      const cs = createCase({ customerId: v.customer, subject: v.subject.trim(), detail: v.detail, priority: v.priority, channel: v.channel, receivedAt: rec.toISOString() });
      scanBreaches(); location.hash = `#/case/${cs.id}`;
    });
  };
  A['plt-case-reply'] = el => modal(myCustomerId() ? 'Add a message' : 'Reply to customer', field('text', 'Message', { type: 'textarea' }), 'Send', v => {
    const c = P().cases.find(x => x.id === el.dataset.id), cid = myCustomerId();
    rule(!cid || c.customerId === cid, 'Not your request.'); rule(v.text.trim(), 'Write a message.');
    c.notes.push({ at: now(), by: kit.who().label, text: v.text.trim(), public: true });
    if (cid) { if (c.status === 'waiting') c.status = 'open'; notify('office', `Customer replied on ${c.id}: ${v.text.trim().slice(0, 80)}`, c.id, 'customer portal'); kit.log(`Customer message on case ${c.id}`, c.id); }
    else {
      kit.send('Outlook', 'Email draft', c.contact?.email || kit.customer(c.customerId)?.name, `Re: ${c.subject} [${c.id}]`, `Hi ${c.contact?.name || ''},\n\n${v.text.trim()}\n\nRACKVANT support`, c.id, 'Draft (not sent)');
      if (kit.ROLES.customer?.customerId === c.customerId) notify('customer', `RACKVANT replied on ${c.id}: ${v.text.trim().slice(0, 80)}`, c.id, 'service desk');
      kit.log(`Reply drafted on case ${c.id}`, c.id);
    }
  });
  A['plt-case-note'] = el => modal('Internal note', field('text', 'Note (not visible to the customer)', { type: 'textarea' }), 'Save', v => { const c = P().cases.find(x => x.id === el.dataset.id); rule(kit.isStaff(), 'Staff only.'); c.notes.push({ at: now(), by: kit.who().label, text: v.text, public: false }); kit.log(`Internal note on case ${c.id}`, c.id); });
  A['plt-case-status'] = el => wrap(() => { rule(kit.isStaff(), 'Staff only.'); const c = P().cases.find(x => x.id === el.dataset.id); c.status = el.dataset.s; if (c.status === 'open') c.resolvedAt = null; kit.log(`Case ${c.id} set to ${c.status}`, c.id); });
  A['plt-case-resolve'] = el => modal('Resolve case', field('text', 'How was it resolved?', { type: 'textarea' }), 'Resolve', v => {
    rule(kit.isStaff(), 'Staff only.'); const c = P().cases.find(x => x.id === el.dataset.id);
    c.status = 'resolved'; c.resolvedAt = now(); c.notes.push({ at: c.resolvedAt, by: kit.who().label, text: `Resolved: ${v.text}`, public: true });
    kit.log(`Case ${c.id} resolved ${c.breachedAt ? 'after SLA breach' : 'within SLA'}`, c.id); kit.emit('case:resolved', { case: c });
  });
  A['plt-case-priority'] = el => { const c = P().cases.find(x => x.id === el.dataset.id); modal('Change priority', field('priority', 'Priority', { options: Object.entries(SLA).map(([k, s]) => [k, `${s.label}: ${s.text}`]), value: c.priority }), 'Save', v => { rule(kit.isStaff(), 'Staff only.'); const before = c.priority; c.priority = v.priority; c.dueAt = dueFor(c.createdAt, c.priority); if (Date.now() <= new Date(c.dueAt)) c.breachedAt = null; audit({ what: `Case ${c.id} priority changed`, ref: c.id, before, after: c.priority }); scanBreaches(); }); };

  // ===== Feedback (NPS) =====
  V.feedback = () => {
    const cid = myCustomerId();
    if (cid) {
      const mine = P().surveys.filter(s => s.customerId === cid);
      const pending = mine.filter(s => s.score == null);
      return head('Rate our service', 'One question after each inspection. Your answer goes straight to the RACKVANT owner.') +
        (pending.map(s => `<div class="card" style="margin-bottom:12px"><h3>Inspection ${esc(s.jobId)} <small>${esc(kit.site(kit.job(s.jobId)?.siteId)?.name || '')}</small></h3><p>How likely are you to recommend RACKVANT to a colleague?</p>${btn('plt-nps-answer', 'Answer (0 to 10)', 'primary', `data-id="${s.id}"`)}</div>`).join('') || '<div class="empty">No surveys waiting. Thank you!</div>') +
        `<div class="card mt"><h3>Your past answers</h3><ul class="list">${mine.filter(s => s.score != null).map(s => `<li><span>${esc(s.jobId)} · ${esc(s.comment || 'No comment')}</span>${tag(String(s.score), s.score >= 9 ? 'green' : s.score >= 7 ? 'amber' : 'red')}</li>`).join('') || '<li class="muted">None yet.</li>'}</ul></div>`;
    }
    const all = P().surveys, r = nps(all);
    const byCust = kit.S.customers.map(c => ({ c, r: nps(all.filter(s => s.customerId === c.id)) })).filter(x => x.r.n);
    return head('Customer feedback (NPS)', 'A one-question survey is drafted to the customer after every approved inspection report. Scores of 6 or less raise a "feedback:low" event so someone follows up.') +
      `<div class="grid g4"><div class="card kpi"><span>Net Promoter Score</span><b id="plt-nps">${r.score ?? '—'}</b><small>${r.n} answers</small></div><div class="card kpi"><span>Promoters (9 to 10)</span><b>${r.promoters}</b></div><div class="card kpi"><span>Passives (7 to 8)</span><b>${r.passives}</b></div><div class="card kpi"><span>Detractors (0 to 6)</span><b>${r.detractors}</b></div></div>
      <div class="grid g2 mt"><div class="card"><h3>By customer</h3><ul class="list">${byCust.map(x => `<li><span>${esc(x.c.name)}<br><span class="small muted">${x.r.n} answers</span></span><b>${x.r.score}</b></li>`).join('') || '<li class="muted">No answers yet.</li>'}</ul></div>
      <div class="card"><h3>Waiting for an answer</h3><ul class="list">${all.filter(s => s.score == null).map(s => `<li><span>${esc(s.id)} · ${esc(kit.customer(s.customerId)?.name)} · ${refLink(s.jobId)}<br><span class="small muted">to ${esc(s.contact.email)} · drafted ${kit.ago(s.sentAt)}</span></span>${btn('plt-nps-answer', 'Record answer', 'small', `data-id="${s.id}"`)}</li>`).join('') || '<li class="muted">Nothing outstanding.</li>'}</ul></div></div>
      <div class="card mt"><h3>Latest comments</h3><ul class="list feed">${all.filter(s => s.score != null).slice(0, 15).map(s => `<li>${tag(String(s.score), s.score >= 9 ? 'green' : s.score >= 7 ? 'amber' : 'red')} ${esc(s.comment || 'No comment')} <time>${esc(kit.customer(s.customerId)?.name)} · ${esc(s.jobId)} · ${kit.ago(s.answeredAt)}</time></li>`).join('')}</ul></div>`;
  };
  A['plt-nps-answer'] = el => {
    const s = P().surveys.find(x => x.id === el.dataset.id);
    modal('How likely are you to recommend RACKVANT?', field('score', '0 = not at all likely, 10 = extremely likely', { options: [['', 'Choose a score'], ...Array.from({ length: 11 }, (_, i) => [String(i), String(i)])] }) + field('comment', 'What is the main reason for your score?', { type: 'textarea', required: false }), 'Send answer', v => {
      const cid = myCustomerId(); rule(!cid || s.customerId === cid, 'Not your survey.'); rule(cid || kit.isStaff(), 'Not allowed.');
      rule(s.score == null, 'This survey has already been answered.');
      const n = Number(v.score); rule(v.score !== '' && Number.isInteger(n) && n >= 0 && n <= 10, 'Choose a score from 0 to 10.');
      s.score = n; s.comment = String(v.comment || '').trim(); s.answeredAt = now(); s.by = cid ? kit.who().label : `${kit.who().label} (recorded for customer)`;
      kit.log(`Feedback ${s.id}: ${n}/10 from ${kit.customer(s.customerId)?.name}`, s.id);
      kit.emit('feedback:received', { feedback: s });
      if (n <= 6) kit.emit('feedback:low', { feedback: s });
      toast(cid ? 'Thanks for your feedback.' : 'Answer recorded.');
    });
  };

  // ===== Document vault =====
  V.docs = id => {
    const cid = myCustomerId() || (id && kit.customer(id) ? id : ui.docCust || '');
    const list = docsFor(cid).filter(d => !myCustomerId() || d.shared);
    const picker = myCustomerId() ? '' : `<select id="plt-doc-cust" class="btn" aria-label="Customer"><option value="">All customers</option>${kit.S.customers.map(c => `<option value="${c.id}" ${c.id === cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
    const expiring = list.filter(d => d.expires && kit.daysUntil(d.expires) <= 30);
    return head(myCustomerId() ? 'Your documents' : 'Document vault', myCustomerId() ? 'Inspection reports, certificates, safe work method statements (SWMS) and insurance certificates for your sites.' : 'Reports, certificates, SWMS and insurance certificates per customer and site. Shared documents appear in that customer\'s portal.', picker + (myCustomerId() ? '' : btn('plt-doc-add', '+ Upload document', 'primary', `data-c="${esc(cid)}"`))) +
      (expiring.length && !myCustomerId() ? `<div class="gate warn"><b>${expiring.length} document${expiring.length === 1 ? '' : 's'} expired or expiring within 30 days</b><p>${expiring.map(d => `${esc(d.name)} (${esc(kit.customer(d.customerId)?.name)})`).join('<br>')}</p></div>` : '') +
      `<div class="table-wrap mt"><table><thead><tr><th>Document</th><th>Type</th>${myCustomerId() ? '' : '<th>Customer</th>'}<th>Site</th><th>Expiry</th><th>Added</th>${myCustomerId() ? '' : '<th>Portal</th>'}</tr></thead><tbody>${list.map(d => `<tr data-doc="${d.id}"><td><b>${esc(d.name)}</b>${d.file ? `<br><span class="small muted">${esc(d.file)}${d.upload ? ` · ${esc(d.upload.kind)} · checked · ${fmtBytes(d.upload.bytes)}` : ''}</span>` : ''}${d.ref ? `<br><span class="small">${myCustomerId() && /^J-/.test(d.ref) ? esc(d.ref) : refLink(d.ref)}</span>` : ''}</td><td>${tag(d.type, d.type === 'SWMS' ? 'blue' : d.type === 'Insurance certificate' ? 'amber' : 'grey')}</td>${myCustomerId() ? '' : `<td>${esc(kit.customer(d.customerId)?.name || '')}</td>`}<td>${esc(kit.site(d.siteId)?.name || 'All sites')}</td><td>${expiryTag(d)}</td><td class="small">${kit.fmtDate(d.uploadedAt)}<br><span class="muted">${esc(d.by)}</span></td>${myCustomerId() ? '' : `<td>${btn('plt-doc-share', d.shared ? 'Shared' : 'Hidden', 'small', `data-id="${d.id}"`)}</td>`}</tr>`).join('') || '<tr><td colspan="7" class="muted">No documents yet.</td></tr>'}</tbody></table></div>`;
  };
  A['plt-doc-add'] = el => {
    const S = kit.S, c0 = el.dataset.c || S.customers[0].id;
    modal('Upload document', field('customer', 'Customer', { options: S.customers.map(c => [c.id, c.name]), value: c0 }) + field('site', 'Site', { options: [['', 'All sites for this customer'], ...S.sites.map(s => [s.id, `${s.name} (${kit.customer(s.customerId)?.name})`])], required: false }) +
      `<div class="row">${field('type', 'Type', { options: DOC_TYPES })}${field('expires', 'Expiry date', { type: 'date', required: false, hint: 'Leave blank if it does not expire' })}</div>` + field('name', 'Document name', { hint: 'e.g. SWMS: replace damaged upright, Port Botany' }) +
      `<div><label for="fld-upload">File</label><input id="fld-upload" name="upload" type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document"><div class="hint" id="plt-upload-state" data-upload-state="none" role="status">PDF, PNG, JPEG or Word .docx, up to 10 MB. The content is checked, not just the name.</div></div>` +
      field('file', 'Or a reference to a file kept elsewhere', { required: false, value: 'document.pdf', hint: 'e.g. the paper certificate in the site folder. Sandbox: only the details are kept.' }) + field('shared', 'Show in the customer portal', { type: 'checkbox', required: false, value: 'yes', attrs: 'checked' }), 'Upload', (v, form) => {
      officeOnly(); rule(v.name.trim(), 'Name the document.');
      const f = form?.querySelector('[name="upload"]')?.files?.[0], st = document.getElementById('plt-upload-state')?.dataset.uploadState;
      const res = f && uploads.get(f)?.result;
      if (f) { rule(res, 'Still checking the file. Try again in a moment.'); rule(res.ok, res.why); }
      rule(st !== 'refused', 'Remove the refused file first.');
      if (v.site) rule(kit.site(v.site)?.customerId === v.customer, 'That site belongs to a different customer.');
      if (['Insurance certificate', 'SWMS'].includes(v.type) && !v.expires) toast('Tip: insurance certificates and SWMS usually have a review or expiry date.');
      const d = addDoc({ customerId: v.customer, siteId: v.site || '', type: v.type, name: v.name.trim(), expires: v.expires || null, file: res ? res.name : v.file ? cleanFileName(v.file) : '', shared: !!v.shared, ...(res ? { upload: { kind: res.kind, bytes: res.bytes, sha256: res.sha256, checkedAt: now() } } : {}) });
      kit.log(`Document ${d.id} uploaded: ${d.type} "${d.name}" for ${kit.customer(d.customerId)?.name}`, d.id);
      if (d.shared && kit.ROLES.customer?.customerId === d.customerId) notify('customer', `New document in your portal: ${d.name}`, d.id, 'document vault');
      ui.docCust = v.customer;
    });
  };
  A['plt-doc-share'] = el => wrap(() => { officeOnly(); const d = P().docs.find(x => x.id === el.dataset.id); d.shared = !d.shared; kit.log(`Document ${d.id} ${d.shared ? 'shared in' : 'hidden from'} the customer portal`, d.id); });

  // ===== Dashboard card =====
  DASH.push(() => {
    if (!kit.S?.plt || !isOffice()) return '';
    const open = P().cases.filter(c => c.status !== 'resolved'), r = nps(P().surveys);
    return `<div class="card"><h3>Service desk <small><a href="#/cases">cases</a> · <a href="#/feedback">NPS</a></small></h3><ul class="list"><li><span>Open support cases</span><b>${open.length}</b></li><li><span>Past SLA</span>${tag(String(open.filter(c => c.breachedAt).length), open.some(c => c.breachedAt) ? 'red' : 'green')}</li><li><span>NPS (${r.n} answers)</span><b>${r.score ?? '—'}</b></li><li><span>Your unread notifications</span><a href="#/notifications">${unread(kit.role)}</a></li></ul></div>`;
  });

  // ===== Live filter inputs =====
  const keepFocus = id => { const el = document.getElementById(id); if (!el) return; const pos = el.selectionStart; kit.render(); const n = document.getElementById(id); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} } };
  document.addEventListener('input', e => {
    const id = e.target.id;
    if (id === 'plt-q') { ui.searchQ = e.target.value; history.replaceState(null, '', `#/search/${encodeURIComponent(ui.searchQ)}`); keepFocus(id); }
    if (id === 'plt-aud-ref') { ui.audRef = e.target.value; keepFocus(id); }
    if (id === 'plt-aud-q') { ui.audQ = e.target.value; keepFocus(id); }
    if (id === 'plt-csv') ui.csv = e.target.value;
    if (id === 'plt-priv-email') ui.privEmail = e.target.value;
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'plt-aud-who') { ui.audWho = e.target.value; kit.render(); }
    if (e.target.id === 'plt-aud-kind') { ui.audKind = e.target.value; kit.render(); }
    if (e.target.id === 'fld-upload') {
      const f = e.target.files?.[0], box = document.getElementById('plt-upload-state'); if (!box) return;
      if (!f) { box.dataset.uploadState = 'none'; box.textContent = 'No file chosen.'; return; }
      box.dataset.uploadState = 'checking'; box.textContent = 'Checking the file…';
      const entry = { result: null }; uploads.set(f, entry);
      checkUpload(f).then(r => {
        entry.result = r;
        if (e.target.files?.[0] !== f) return;
        box.dataset.uploadState = r.ok ? 'ok' : 'refused'; box.className = r.ok ? 'hint' : 'hint plt-upload-bad';
        box.textContent = r.ok ? `${r.kind} · ${fmtBytes(r.bytes)} · checked. Saved as "${r.name}".` : r.why;
        if (!r.ok) { audit({ what: `Upload refused: ${r.why.replace(/\s*Not stored\.$/, '')} (${r.name}, ${fmtBytes(r.bytes)})`, ref: '', kind: 'security' }); kit.save(); toast(r.why); }
      }).catch(() => { box.dataset.uploadState = 'refused'; box.textContent = 'Could not read that file.'; });
    }
    if (e.target.id === 'plt-doc-cust') { ui.docCust = e.target.value; location.hash = e.target.value ? `#/docs/${e.target.value}` : '#/docs'; kit.render(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'plt-priv-email') { e.preventDefault(); A['plt-priv-find'](); } });
}

// Rules from the client's automation template (round 3). Scheduled ones run from "Run daily checks".
const TEMPLATE_RULES = [
  { key: 'crew-enroute', name: 'Crew en route SMS alert', trigger: 'schedule:booking-today', action: 'sms', target: 'customer', message: 'Hi from RACKVANT: your racking crew is booked for {label} today and will text again when leaving the last job. Please have aisles clear on arrival.', category: 'client', on: true },
  { key: 'quote-followup', name: 'Unapproved quote follow-up', trigger: 'schedule:quote-stale', action: 'email', target: 'customer', message: 'Hi, just checking you received {label}. Happy to walk through it or adjust the scope. Approve it online or reply to this email.', category: 'client', on: true },
  { key: 'low-stock', name: 'Low racking stock alert', trigger: 'stock:low', action: 'po', target: '', message: 'Draft supplier PO for {label}', category: 'inventory', on: true },
  { key: 'as4084', name: 'AS 4084 annual inspection reminder', trigger: 'schedule:inspection-due', action: 'email', target: 'customer', message: 'Your annual racking inspection under AS 4084.2 is due soon: {label}. Reply with a few dates that suit and we will book it in.', category: 'compliance', on: true },
  { key: 'licence-expiry', name: 'High-risk licence expiry alert', trigger: 'schedule:licence-expiring', action: 'notify', target: 'office', message: 'Licence expiring: {label}. Book the renewal; the dispatch board blocks high-risk work once it lapses.', category: 'compliance', on: true },
  { key: 'job-invoice', name: 'Job completion & Xero invoice', trigger: 'job:repair:completed', action: 'invoice', target: '', message: '', category: 'invoicing', on: false },
];

// ---------- seed ----------
function seed(S, t) {
  const iso = ms => new Date(ms).toISOString();
  Object.assign(S.counters, { pltRule: 12, pltRun: 1, pltNote: 1, pltTask: 1, pltAudit: 1, pltCase: 104, pltNps: 6, pltDoc: 7, pltPriv: 1 });
  const rules = [
    ['Tell the office about every new enquiry', 'lead:new', 'none', '', 'notify', 'office', 'New enquiry: {label}. Reply within one business day.'],
    ['Report waiting for approval', 'job:inspection:review', 'none', '', 'notify', 'owner', '{label} is waiting for your approval.'],
    ['Red findings need a repair quote', 'job:inspection:approved', 'hasRed', '', 'task', 'office', 'Draft a repair quote for {label}: red findings, bays must stay offloaded.'],
    ['Ask for feedback after each approved report', 'job:inspection:approved', 'none', '', 'survey', '', ''],
    ['Large invoice drafted', 'invoice:drafted', 'over', '2000', 'notify', 'owner', 'Invoice over $2,000 drafted: {label}. Check it in Xero before it is approved.'],
    ['Payment received', 'invoice:paid', 'none', '', 'slack', '#finance', 'Paid in Xero: {label}'],
    ['Repair finished: invoice it', 'job:repair:completed', 'none', '', 'task', 'office', 'Invoice the completed repair {label} and send the completion record.'],
    ['SLA breach: tell the owner', 'case:breach', 'none', '', 'notify', 'owner', 'SLA breached on {label} for {customer}. Call them today.'],
    ['SLA breach: post to #service', 'case:breach', 'none', '', 'slack', '#service', 'SLA breached: {label} ({customer})'],
    ['Unhappy customer follow-up', 'feedback:low', 'none', '', 'case', 'high', 'Follow up low feedback: {label}'],
    ['Thank NZ customers when they pay', 'invoice:paid', 'country', 'NZ', 'email', 'customer', 'Kia ora, thanks for paying {label}. We will be in touch before your next inspection is due.'],
  ].map(([name, trigger, cond, condValue, action, target, message], i) => ({ id: `R-${i + 1}`, name, trigger, cond, condValue, action, target, message, on: i !== 10, count: 0, builtin: true, category: ['client', 'compliance', 'compliance', 'client', 'invoicing', 'invoicing', 'invoicing', 'client', 'client', 'client', 'invoicing'][i] }));
  rules.push(...TEMPLATE_RULES.map((r, i) => ({ id: `R-${12 + i}`, cond: 'none', condValue: '', count: 0, builtin: true, ...r })));
  S.counters.pltRule = 12 + TEMPLATE_RULES.length;
  const cases = [
    { id: 'CS-101', customerId: 'C-001', siteId: 'S-002', subject: 'Copy of last inspection report for our insurer', detail: 'Insurer wants the Eastern Creek report and proof the red bay was fixed.', priority: 'normal', channel: 'Email', status: 'open', createdAt: iso(t - 0.5 * DAY), contact: { name: 'Tom Briggs', email: 'tom@harbourline.example' } },
    { id: 'CS-102', customerId: 'C-002', siteId: 'S-003', subject: 'When can the freezer bay repair start?', detail: 'Bay R02-B04 is isolated and costing us pallet spaces. Need a repair date.', priority: 'high', channel: 'Phone', status: 'open', createdAt: iso(t - 4 * DAY), contact: { name: 'Aroha Wiremu', email: 'aroha@southerncold.example' } },
    { id: 'CS-103', customerId: 'C-003', siteId: 'S-004', subject: 'Invoice sent to the wrong cost centre', detail: 'Please reissue to cost centre BNE-DC-04.', priority: 'normal', channel: 'Email', status: 'resolved', createdAt: iso(t - 20 * DAY), resolvedAt: iso(t - 19 * DAY), contact: { name: 'Mick Lawson', email: 'mick@banksiahw.example' } },
  ].map(c => { const dueAt = dueFor(c.createdAt, c.priority); return { siteId: '', resolvedAt: null, ref: '', notes: [{ at: c.createdAt, by: c.contact.name, text: c.detail, public: true }], openedBy: 'Sample data', ...c, dueAt, breachedAt: c.status !== 'resolved' && Date.now() > new Date(dueAt) ? iso(new Date(dueAt).getTime() + 60000) : null }; });
  const sv = (id, jobId, customerId, contact, email, days, score, comment) => ({ id, jobId, customerId, contact: { name: contact, email }, sentAt: iso(t - days * DAY), score, comment, answeredAt: score == null ? null : iso(t - (days - 2) * DAY), by: score == null ? null : contact });
  const surveys = [
    sv('NPS-1', 'J-1987', 'C-001', 'Tom Briggs', 'tom@harbourline.example', 380, 9, 'Clear report and the QR tags make it easy for our team.'),
    sv('NPS-2', 'J-1990', 'C-003', 'Mick Lawson', 'mick@banksiahw.example', 120, 10, 'Fast turnaround, no fuss on site.'),
    sv('NPS-3', 'J-1994', 'C-005', 'Sam Te Ao', 'sam@kiwibuild.example', 300, 6, 'Report took a week to arrive.'),
    sv('NPS-4', 'J-1995', 'C-002', 'Aroha Wiremu', 'aroha@southerncold.example', 390, 8, 'Good with freezer PPE rules.'),
    sv('NPS-5', 'J-2004', 'C-001', 'Priya Natarajan', 'priya@harbourline.example', 198, null, ''),
  ];
  const doc = (id, customerId, siteId, type, name, expires, ref = '') => ({ id, customerId, siteId, type, name, expires, ref, uploadedAt: iso(t - 30 * DAY), by: 'Sample data', shared: true, file: '' });
  const d = n => localDay(t + n * DAY);
  const docs = [
    doc('DOC-1', 'C-001', 'S-002', 'Inspection report', 'Racking inspection report J-2004 (Eastern Creek overflow)', d(165), 'J-2004'),
    doc('DOC-2', 'C-001', '', 'Insurance certificate', 'RACKVANT public liability certificate of currency ($20m)', d(190)),
    doc('DOC-3', 'C-001', 'S-001', 'SWMS', 'SWMS: racking repair in a live warehouse (forklift exclusion zone)', d(330)),
    doc('DOC-4', 'C-001', 'S-001', 'Insurance certificate', 'Steelfix Racking Repairs: public liability certificate', S.subcontractors.find(s => s.id === 'SC-01')?.insuranceExpiry || d(160)),
    doc('DOC-5', 'C-002', 'S-003', 'Site induction', 'Christchurch freezer store induction and PPE rules', d(20)),
    doc('DOC-6', 'C-002', 'S-003', 'Certificate', 'Seismic restraint engineer letter (sample)', null),
  ];
  const notes = [
    { id: 'N-0', role: 'owner', text: 'SLA breached on CS-102 (When can the freezer bay repair start?) for Southern Cold Stores Ltd. Call them today.', ref: 'CS-102', at: iso(t - 3 * DAY), read: false, by: 'System', source: 'rule R-8' },
  ];
  const audit = S.events.map((e, i) => ({ id: `AU-H${i}`, at: e.at, who: e.by, what: e.text, ref: e.ref || '', kind: 'history', events: [] }));
  // SAMPLE run history for the last 14 days (before this browser's own runs), so the automation KPIs have
  // a week to compare against. Flagged sample: true and shown as such in Execution history.
  const runs = [];
  let n = 7, rid = 1;
  const rnd = () => (n = (n * 9301 + 49297) % 233280) / 233280;
  const HIST = [['R-1', 'lead:new', ['L-1001', 'L-1002', 'L-1004'], 1.2], ['R-2', 'job:inspection:review', ['J-2003'], 0.4], ['R-6', 'invoice:paid', ['INV-0289'], 0.3], ['R-12', 'schedule:booking-today', ['J-2002', 'J-2003'], 1.6], ['R-13', 'schedule:quote-stale', ['Q-1002', 'Q-1001'], 0.7], ['R-14', 'stock:low', ['UPR-3000', 'BP-STD', 'ANC-M12'], 0.5], ['R-15', 'schedule:inspection-due', ['S-005', 'S-001'], 0.3], ['R-16', 'schedule:licence-expiring', ['P-03'], 0.15]];
  for (let day = 13; day >= 0; day--) for (const [ruleId, event, refs, rate] of HIST) {
    const k = Math.floor(rate + rnd() * 1.2);
    for (let i = 0; i < k; i++) {
      const r = rules.find(x => x.id === ruleId);
      runs.unshift({ id: `RUN-S${rid++}`, ruleId, rule: r.name, at: iso(t - day * DAY - (1 + rnd() * 9) * HOUR), event, ref: refs[Math.floor(rnd() * refs.length)], by: 'System', test: false, outcome: 'done', sample: true, detail: `Sample history: ${ACTIONS[r.action].label.toLowerCase()}` });
    }
  }
  runs.sort((a, b) => b.at.localeCompare(a.at));
  S.plt = { rules, runs, notes, tasks: [], audit, cases, surveys, docs, privacy: [], seen: [], fired: {} };
}

export default {
  id: 'platform',
  nav: [
    { group: 'Service', items: [['cases', 'Support cases'], ['feedback', 'Customer feedback'], ['docs', 'Document vault']], who: 'staff' },
    { group: 'Platform', items: [['notifications', 'Notifications'], ['search', 'Search'], ['automations', 'Automations'], ['audit', 'Audit log'], ['import', 'Import customers'], ['privacy', 'Privacy requests']], who: 'staff' },
  ],
  roleNav: {
    inspector: [['notifications', 'Notifications'], ['search', 'Search'], ['cases', 'Support cases'], ['docs', 'Document vault']],
    customer: [['cases', 'Support requests'], ['feedback', 'Rate our service'], ['docs', 'Documents'], ['notifications', 'Notifications']],
    sub: [['notifications', 'Notifications']],
  },
  access: {
    inspector: ['notifications', 'search', 'cases', 'case', 'docs'],
    customer: ['cases', 'case', 'feedback', 'docs', 'notifications'],
    sub: ['notifications'],
  },
  seed,
  install,
};
