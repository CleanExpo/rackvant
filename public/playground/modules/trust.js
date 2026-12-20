// Trust module: who may see which record, proved rather than assumed.
// SEC-01 / SEC-02: one record-ownership guard (kit.api.trust.canSee) used by the router, by the
//   notification inbox, by search and by a click firewall that stops hand-made buttons acting on
//   someone else's records. Every refusal is written to the audit log as a security event.
// OPS-07: per-bay lineage. Approved inspections and completed repairs write a tamper-evident chain
//   (job, inspector, approver, risk, photo, date) onto each bay; #/scan/<bay> is the QR landing page.
// CMP-04: retention policy by record class (AU and NZ law), shown next to the privacy register.
// Everything is sample data in this browser.

let kit;
const esc = v => kit.esc(v);
const now = () => new Date().toISOString();

// ---------- who is asking ----------
const OFFICE = ['owner', 'office'];
function principal(roleKey = kit.role) {
  const r = kit.ROLES[roleKey] || {};
  if (OFFICE.includes(roleKey)) return { kind: 'office', key: roleKey };
  if (roleKey === 'inspector') return { kind: 'field', key: roleKey };
  if (roleKey === 'customer') return { kind: 'customer', key: roleKey, customerId: r.customerId };
  if (roleKey === 'sub') return { kind: 'sub', key: roleKey, subId: r.subId };
  if (r.custom) return { kind: 'custom', key: roleKey, views: r.views || [], field: (r.can || []).includes('field') };
  return { kind: 'public', key: roleKey, views: r.views || [] };
}

// ---------- what a record is, and who owns it ----------
const PREFIX = [
  [/^J-\d/, 'job'], [/^S-\d/, 'site'], [/^C-\d/, 'customer'], [/^RV-/, 'asset'], [/^CS-\d/, 'case'], [/^DOC-\d/, 'doc'], [/^NPS-\d/, 'survey'],
  [/^L-\d/, 'lead'], [/^WO-\d/, 'workorder'], [/^BILL-\d/, 'bill'], [/^(INV|XI)-\d/, 'invoice'], [/^XQ-\d/, 'quote'], [/^SC-\d/, 'sub'],
  [/^P-\d/, 'person'], [/^N-\d/, 'note'], [/^EM-\d/, 'email'], [/^OB-\d/, 'outbox'], [/^PO-\d/, 'po'], [/^SUP-\d/, 'supplier'],
];
const typeOf = id => (PREFIX.find(([re]) => re.test(String(id || ''))) || [])[1] || null;
// The page a record type lives on; a custom role sees a record only if it was granted that page.
const PAGE = { job: 'job', site: 'site', asset: 'asset', customer: 'customer', case: 'case', doc: 'docs', survey: 'feedback', lead: 'lead', workorder: 'sub-work', bill: 'bills', invoice: 'ar', quote: 'job', sub: 'subcontractors', person: 'person', note: 'notifications', email: 'inbox', outbox: 'outbox', po: 'pos', supplier: 'suppliers' };
// Views whose id is a record of a fixed type (anything else is typed by its prefix).
const VIEW_TYPE = { job: 'job', site: 'site', asset: 'asset', scan: 'asset', customer: 'customer', case: 'case', lead: 'lead', person: 'person', docs: 'customer', jobcost: 'job' };

function find(type, id) {
  const S = kit.S;
  switch (type) {
    case 'job': return kit.job(id);
    case 'site': return kit.site(id);
    case 'asset': return kit.asset(id);
    case 'customer': return kit.customer(id);
    case 'lead': return kit.lead(id);
    case 'sub': return kit.sub(id);
    case 'case': return S.plt?.cases.find(x => x.id === id);
    case 'doc': return S.plt?.docs.find(x => x.id === id);
    case 'survey': return S.plt?.surveys.find(x => x.id === id);
    case 'note': return S.plt?.notes.find(x => x.id === id);
    case 'workorder': return S.money?.workOrders.find(x => x.id === id);
    case 'bill': return S.money?.bills.find(x => x.id === id);
    case 'invoice': return S.money?.invoices?.find(x => x.id === id) || S.jobs.find(j => j.invoice?.id === id);
    case 'quote': return S.jobs.find(j => j.quote?.id === id);
    case 'person': return S.ppl?.staff?.find(x => x.id === id) || { id };
    case 'email': return S.growth?.emails.find(x => x.id === id);
    case 'outbox': return S.outbox.find(x => x.id === id);
    default: return { id };
  }
}
// Subcontractors with work at a job (assigned now, or through any work order).
const subsOfJob = j => [...new Set([j?.subcontractorId, ...(kit.S.money?.workOrders || []).filter(w => w.jobId === j?.id && w.status !== 'declined').map(w => w.subId)].filter(Boolean))];
function owners(type, r) {
  const S = kit.S;
  switch (type) {
    case 'job': case 'quote': return { customerId: r.customerId, subs: subsOfJob(r) };
    case 'site': return { customerId: r.customerId, subs: [...new Set(S.jobs.filter(j => j.siteId === r.id && j.type === 'repair' && ['scheduled', 'completed', 'invoiced'].includes(j.stage)).flatMap(subsOfJob))] };
    case 'asset': return owners('site', kit.site(r.siteId) || {});
    case 'customer': return { customerId: r.id, subs: [] };
    case 'case': case 'survey': case 'lead': return { customerId: r.customerId || null, subs: [] };
    case 'doc': return { customerId: r.shared ? r.customerId : null, subs: [] };
    case 'workorder': return { customerId: null, subs: [r.subId] };
    case 'bill': return { customerId: null, subs: r.subId ? [r.subId] : [] };
    case 'invoice': return { customerId: r.customerId || null, subs: [] };
    case 'sub': return { customerId: null, subs: [r.id] };
    default: return { customerId: null, subs: [] };
  }
}

// The one rule everything else calls. canSee(type | null, id, roleKey?) -> true / false.
function canSee(type, id, roleKey = kit.role) {
  type = type || typeOf(id);
  const p = principal(roleKey);
  if (p.kind === 'office') return true;
  if (!type) return p.kind === 'field';
  const r = find(type, id);
  if (!r) return true; // nothing to leak; the page shows "not found"
  if (type === 'note') return r.role === roleKey && (!r.ref || canSee(null, r.ref, roleKey));
  if (p.kind === 'field') return !['bill', 'invoice', 'person'].includes(type);
  if (p.kind === 'custom') return p.views.includes(PAGE[type]) || (type === 'asset' && p.views.includes('scan'));
  if (p.kind === 'public') return false;
  const o = owners(type, r);
  if (p.kind === 'customer') return !!o.customerId && o.customerId === p.customerId;
  if (p.kind === 'sub') return o.subs.includes(p.subId);
  return false;
}
// May this role open #/name/id? (The router has already checked the view itself.)
function canRoute(name, id, roleKey = kit.role) {
  if (id === undefined || id === '' || name === 'search' || name === 'denied') return true;
  const type = VIEW_TYPE[name] || typeOf(id);
  if (!type) return true;
  if (name === 'docs' && !kit.customer(id)) return true;
  return canSee(type, id, roleKey);
}
// Same view list the router uses, so search results and links never point somewhere you cannot open.
function viewAllowed(name, roleKey = kit.role) {
  const p = principal(roleKey), acc = k => kit.MODULES.flatMap(m => m.access?.[k] || []);
  if (p.kind === 'office') return true;
  if (p.kind === 'custom' || p.kind === 'public') return [...p.views, 'sandbox'].includes(name);
  if (p.kind === 'customer') return ['portal', 'sandbox', 'job', ...acc('customer')].includes(name);
  if (p.kind === 'sub') return ['subportal', 'sandbox', 'job', ...acc('sub')].includes(name);
  return ['field', 'jobs', 'job', 'assets', 'asset', 'site', 'calendar', 'sandbox', ...acc('inspector')].includes(name);
}
function canOpen(href, roleKey = kit.role) {
  const [, name = 'dashboard', id] = String(href || '').split('/');
  return viewAllowed(name, roleKey) && canRoute(name, id && decodeURIComponent(id), roleKey);
}
const describe = (type, id) => {
  const r = find(type, id) || {}, o = owners(type, r);
  const c = o.customerId && kit.customer(o.customerId);
  return `${type} ${id}${c ? ` (${c.name})` : o.subs.length ? ` (${o.subs.map(s => kit.sub(s)?.name).join(', ')})` : ''}`;
};

// ---------- security events and alerting (SEC-07) ----------
// Five denied attempts by the same signed-in role within ten minutes open one security incident and notify the
// owner. Further denials inside the window join that incident instead of raising new alerts.
const ALERT_AFTER = 5, ALERT_WINDOW = 10 * 60 * 1000;
const recent = new Map();
const SEC = () => (kit.S.sec ??= { incidents: [], denials: [] });
function securityEvent(what, ref, denied = true) {
  const key = `${kit.role}|${what}`;
  if (Date.now() - (recent.get(key) || 0) < 4000) return;
  recent.set(key, Date.now());
  kit.api.audit?.({ what, ref, kind: 'security' });
  if (denied) recordDenial(what, ref);
  kit.save();
}
function recordDenial(what, ref) {
  const sec = SEC(), t = Date.now(), who = kit.who().label;
  sec.denials.push({ at: new Date(t).toISOString(), role: kit.role, who, what, ref: ref || '' });
  sec.denials = sec.denials.filter(d => t - new Date(d.at) < ALERT_WINDOW * 3).slice(-200);
  const inWindow = sec.denials.filter(d => d.role === kit.role && t - new Date(d.at) < ALERT_WINDOW);
  const open = sec.incidents.find(i => i.role === kit.role && i.status === 'open' && t - new Date(i.lastAt) < ALERT_WINDOW);
  if (open) { open.attempts++; open.lastAt = new Date(t).toISOString(); open.refs = [...new Set([...open.refs, ref].filter(Boolean))].slice(0, 30); return; }
  if (inWindow.length < ALERT_AFTER) return;
  const inc = { id: kit.next('secIncident', 'SI-'), role: kit.role, who, attempts: inWindow.length, firstAt: inWindow[0].at, lastAt: new Date(t).toISOString(), refs: [...new Set(inWindow.map(d => d.ref).filter(Boolean))], status: 'open', sample: inWindow.slice(-3).map(d => d.what) };
  sec.incidents.unshift(inc);
  kit.api.audit?.({ what: `Security incident ${inc.id} opened: ${who} was denied ${inc.attempts} times in 10 minutes`, ref: inc.id, kind: 'security' });
  kit.api.notify?.('owner', `Security alert ${inc.id}: ${who} was denied ${inc.attempts} times in 10 minutes (records ${inc.refs.slice(0, 4).join(', ') || 'various'}). Check the Security page; suspend the login if it was not them.`, inc.id);
  kit.send('Outlook', 'Security alert email', 'owner@rackvant.example', `Security alert ${inc.id}`, `${who} was blocked ${inc.attempts} times in 10 minutes.\n\nRecent attempts:\n${inc.sample.map(x => '• ' + x).join('\n')}\n\nReview: CRM > Security & access.`, inc.id, 'Draft (not sent)');
  kit.emit('security:incident', { incident: inc, ref: inc.id, label: `${inc.id}: ${who}` });
}

// ---------- step-up confirmation (SEC-07) ----------
// Approving a write-off, erasing a person and changing roles need a recent confirmation of who is at the keyboard.
// Signing in (in the sandbox: choosing "Playing as") counts; after 15 minutes without activity the grant lapses and
// the next sensitive action asks the person to re-type the business name (stand-in for a password or passkey).
const STEP_IDLE = 15 * 60 * 1000, SU_KEY = 'rv-stepup';
const STEP_ACTS = [[/^role-(new|toggle|delete|edit)$/, 'change roles and permissions'], [/^plt-priv-erase$/, 'erase a person\'s data'], [/write-?off.*approv|approv.*write-?off/i, 'approve a write-off']];
const BUSINESS = 'RACKVANT';
const stepReason = act => STEP_ACTS.find(([re]) => re.test(act || ''))?.[1] || null;
const readGrant = () => { try { return JSON.parse(sessionStorage.getItem(SU_KEY) || 'null'); } catch { return null; } };
const grantLive = (g = readGrant()) => !!g && g.role === kit.role && Date.now() - g.last < STEP_IDLE;
const writeGrant = (how, role = kit.role) => sessionStorage.setItem(SU_KEY, JSON.stringify({ role, last: Date.now(), how }));
function touchGrant() { const g = readGrant(); if (grantLive(g)) { g.last = Date.now(); sessionStorage.setItem(SU_KEY, JSON.stringify(g)); } }
function sameButton(el) {
  if (el.isConnected) return el;
  const want = JSON.stringify({ ...el.dataset });
  return [...document.querySelectorAll(`[data-act="${CSS.escape(el.dataset.act)}"]`)].find(x => JSON.stringify({ ...x.dataset }) === want) || null;
}
function stepUp(el, why) {
  const word = BUSINESS;
  kit.modal('Confirm it\'s you', kit.field('stepup', `Type ${word} to continue`, { attrs: `autocomplete="off" data-stepup-word="${esc(word)}" spellcheck="false"` }), 'Confirm and continue', v => {
    if (String(v.stepup || '').trim() !== word) {
      securityEvent(`Step-up failed: wrong confirmation typed by ${kit.who().label} trying to ${why}`, '');
      kit.rule(false, `That does not match. Type ${word} exactly.`);
    }
    writeGrant('step-up');
    kit.api.audit?.({ what: `Step-up confirmed by ${kit.who().label} to ${why}`, ref: '', kind: 'security' });
    const dlg = document.getElementById('modal');
    dlg.addEventListener('close', () => { const again = sameButton(el); if (again) again.click(); else kit.toast('Confirmed. Click the button again to carry on.'); }, { once: true });
  }, `<p class="small">You are about to <b>${esc(why)}</b>. You have been idle for more than 15 minutes (or have not confirmed since signing in), so please confirm it is still you.</p>`);
}

// ---------- click firewall ----------
// Inspection and office work that customers, subcontractors and custom roles never do from a portal.
const FIELD_ACTS = new Set(['job-ack', 'job-finding', 'finding-photo', 'finding-notice', 'job-submit', 'tr-scan-finding']);
const OFFICE_ACTS = new Set(['job-quote', 'job-book', 'job-return', 'job-approve', 'job-invoice', 'job-paid', 'job-update', 'hold', 'resolve-hold', 'repair-from-actions', 'repair-quote', 'repair-assign', 'repair-invoice', 'new-job', 'new-site', 'new-customer', 'new-lead', 'new-sub', 'renew-sub', 'add-run', 'print-tags', 'bill-approve', 'convert-lead', 'lead-stage', 'remind']);
const ID_KEYS = ['id', 'job', 'customer', 'site', 'asset', 'wo', 'bill', 'ref', 'case', 'doc'];
function actBlock(el) {
  const p = principal(), act = el.dataset.act;
  if (p.kind === 'office') return null;
  if (FIELD_ACTS.has(act) && !['field'].includes(p.kind) && !(p.kind === 'custom' && p.field)) return 'Only RACKVANT field staff can record inspection work.';
  if (['customer', 'sub', 'public'].includes(p.kind)) {
    // Custom roles are staff: their own module grants and the actions' own checks decide.
    if (OFFICE_ACTS.has(act)) return 'Only the RACKVANT office can do that.';
    if (act === 'repair-complete' && p.kind !== 'sub') return 'Only the office or the assigned subcontractor can complete a repair.';
    if (act === 'repair-customer-approve' && p.kind !== 'customer') return 'Only the customer can approve their repair quote.';
  }
  for (const k of ID_KEYS) {
    const v = el.dataset[k]; const type = typeOf(v);
    if (!v || !type || !find(type, v)) continue;
    if (!canSee(type, v)) return { msg: 'That record is not shared with your account.', type, id: v };
  }
  return null;
}

// ---------- lineage (OPS-07) ----------
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
const body = e => JSON.stringify([e.at, e.time || '', e.kind || 'imported', e.status, e.risk || e.status, e.note || '', e.jobId || '', e.inspector || '', e.approvedBy || '', e.by || '', e.photo ? fnv(String(e.photo)) : '']);
function seal(a) { let prev = ''; for (const e of a.history) { if (!e.hash) { e.prev = prev; e.hash = fnv(prev + body(e)); } prev = e.hash; } }
function verify(a) {
  let prev = '';
  for (let i = 0; i < a.history.length; i++) { const e = a.history[i]; if (!e.hash) continue; if (e.prev !== prev || e.hash !== fnv(prev + body(e))) return { ok: false, at: i, entry: e }; prev = e.hash; }
  return { ok: true };
}
function onInspectionApproved(j) {
  const S = kit.S, time = now(), done = new Set();
  for (const f of j.findings) {
    const a = kit.asset(f.assetId); if (!a) continue;
    let e = [...a.history].reverse().find(x => !x.jobId && String(x.note || '').startsWith(`${j.id}:`));
    if (!e) { e = { at: kit.today(), status: f.risk, note: `${j.id}: ${f.description}` }; a.history.push(e); }
    Object.assign(e, { time, kind: 'inspection', jobId: j.id, findingId: f.id, risk: f.risk, inspector: j.inspector || '', approvedBy: j.approval?.by || kit.who().label, photo: f.photo || null, description: f.description });
    done.add(a.id); seal(a);
  }
  // Bays inspected with nothing found still get a dated entry, so the chain has no gaps.
  for (const a of S.assets.filter(x => x.siteId === j.siteId && !done.has(x.id))) {
    a.history.push({ at: kit.today(), time, status: a.status === 'unknown' ? 'green' : a.status, kind: 'inspection', jobId: j.id, risk: 'green', inspector: j.inspector || '', approvedBy: j.approval?.by || kit.who().label, photo: null, note: `${j.id}: inspected, no new damage`, description: 'Inspected, no new damage' });
    seal(a);
  }
}
function onRepairCompleted(j) {
  const time = now(), subName = kit.sub(j.subcontractorId)?.name || 'RACKVANT crew';
  for (const [jid, fid] of j.actionRefs || []) {
    const src = kit.job(jid), f = src?.findings.find(x => x.id === fid), a = f && kit.asset(f.assetId);
    if (!a) continue;
    let e = [...a.history].reverse().find(x => !x.jobId && String(x.note || '').includes(j.id));
    if (!e) { e = { at: kit.today(), status: 'green', note: `Repaired under ${j.id}` }; a.history.push(e); }
    Object.assign(e, { time, kind: 'repair', jobId: j.id, sourceJob: jid, findingId: fid, risk: 'green', by: `${subName} · signed off by ${kit.who().label}`, beforeRisk: f.risk, photo: f.photo || null, description: `Repaired: ${f.description}` });
    seal(a);
  }
}
function chainHtml(a, viewerRole = kit.role) {
  const v = verify(a);
  const rows = [...a.history].reverse().map(e => {
    const jobRef = e.jobId ? (canOpen(`#/job/${e.jobId}`, viewerRole) ? `<a href="#/job/${esc(e.jobId)}">${esc(e.jobId)}</a>` : esc(e.jobId)) : 'Imported record';
    const who = e.kind === 'inspection' ? `Inspector ${esc(e.inspector || '—')}${e.approvedBy ? ` · approved by ${esc(e.approvedBy)}` : ''}` : e.kind === 'repair' ? `${esc(e.by || '')}${e.sourceJob ? ` · fixes ${esc(e.sourceJob)}` : ''}` : 'Carried over from the previous register';
    return `<li data-hash="${esc(e.hash || '')}"><span>${kit.tag(e.kind || 'history', e.kind === 'repair' ? 'blue' : e.kind === 'inspection' ? 'grey' : '')} ${kit.riskTag(e.risk || e.status)} ${esc(e.description || e.note || '')}<br><span class="small muted">${kit.fmtDate(e.at)} · ${jobRef} · ${who}${e.hash ? ` · <code>#${esc(e.hash)}</code>` : ''}</span></span>${e.photo ? `<img class="photo" src="${esc(e.photo)}" alt="Photo for ${esc(e.jobId || 'finding')}">` : ''}</li>`;
  }).join('');
  return `<div class="card tr-chain"><h3>Lineage <small>every approved inspection and completed repair on this bay</small></h3>${v.ok ? kit.tag('Chain verified', 'green') : kit.tag(`Chain broken at entry ${v.at + 1}`, 'red')} <span class="small muted">Each entry carries a fingerprint of the one before it, so an edited or deleted entry shows up here.</span><ul class="list feed mt">${rows || '<li class="muted">No history yet.</li>'}</ul></div>`;
}
const ADVICE = {
  red: 'RED: do not load this bay. Keep it offloaded, keep forklifts out and repair before restocking.',
  amber: 'AMBER: offload and isolate this bay. Repair within about four weeks.',
  green: 'GREEN: within tolerance. Keep an eye on it at the next inspection.',
  unknown: 'Not inspected yet. Treat with care and book an inspection.',
};

// ---------- retention policy (CMP-04) ----------
const RETENTION = [
  { cls: 'Tax and accounting records', what: 'Invoices, bills, quotes accepted, Xero ledgers, GST/BAS workpapers', au: '5 years', auLaw: 'Income Tax Assessment Act 1936 s262A; Taxation Administration Act 1953 Sch 1 s382-5 (GST)', nz: '7 years', nzLaw: 'Tax Administration Act 1994 s22; Goods and Services Tax Act 1985 s75', end: 'Delete, or keep anonymised totals', count: S => S.jobs.filter(j => j.invoice).length + (S.money?.bills?.length || 0) + (S.money?.invoices?.length || 0) },
  { cls: 'Employee records', what: 'Timesheets, pay slips, leave, super, TFN/IRD declarations, Fair Work Information Statement given', au: '7 years', auLaw: 'Fair Work Act 2009 s535; Fair Work Regulations 2009 reg 3.31 (super: SGAA 1992 s79, 5 years)', nz: '6 years (PAYE 7)', nzLaw: 'Employment Relations Act 2000 s130; Holidays Act 2003 s81; Tax Administration Act 1994 s22', end: 'Delete personal details; keep payroll totals', count: S => (S.ppl?.timesheets?.length || 0) + (S.ppl?.leave?.length || 0) },
  { cls: 'WHS incident and notifiable event records', what: 'Notifiable incidents, hazard reports, investigations, SWMS used', au: 'At least 5 years from notification', auLaw: 'Work Health and Safety Act 2011 s38(7)', nz: 'At least 5 years', nzLaw: 'Health and Safety at Work Act 2015 s57', end: 'Review; keep if a claim or prosecution is possible', count: S => S.ppl?.whs?.length || 0 },
  { cls: 'Inspection reports and bay lineage', what: 'Approved reports, findings, photos, repair sign-offs per rack bay', au: 'Life of the racking + 7 years', auLaw: 'Business need: evidence for WHS duty (WHS Act s19) and the 6-year contract/negligence limitation period (e.g. Limitation Act 1969 (NSW) s14)', nz: 'Life of the racking + 7 years', nzLaw: 'Business need: Limitation Act 2010 s11 (6 years)', end: 'Archive with the customer\'s consent, then delete photos', count: S => S.jobs.filter(j => j.type === 'inspection' && j.approval).length },
  { cls: 'Subcontractor compliance', what: 'Insurance certificates, licences, contracts, work orders, ratings', au: 'Engagement + 7 years', auLaw: 'Business need (WHS Act s19 duty to consult and verify); bills as tax records', nz: 'Engagement + 7 years', nzLaw: 'Business need (HSWA 2015 s34 overlapping duties); bills as tax records', end: 'Delete contact details; keep bills as tax records', count: S => S.subcontractors.length },
  { cls: 'Customer contacts and correspondence', what: 'Contact names, emails, phones, Outlook drafts, shared inbox, support cases', au: 'While a customer + 2 years', auLaw: 'Privacy Act 1988 APP 11.2: destroy or de-identify when no longer needed', nz: 'While a customer + 2 years', nzLaw: 'Privacy Act 2020 IPP 9: keep no longer than needed', end: 'Anonymise (privacy erasure)', count: S => S.customers.reduce((t, c) => t + c.contacts.length, 0) + S.outbox.length },
  { cls: 'Leads and marketing', what: 'Website enquiries, nurture emails, UTM attribution', au: '2 years after last contact', auLaw: 'Privacy Act 1988 APP 11.2; Spam Act 2003 (unsubscribe honoured at once)', nz: '2 years after last contact', nzLaw: 'Privacy Act 2020 IPP 9; Unsolicited Electronic Messages Act 2007', end: 'Anonymise; keep counts for the funnel', count: S => S.leads.length },
  { cls: 'Audit and security log', what: 'Who changed what, blocked access attempts, automation runs', au: '7 years', auLaw: 'Business need: supports the records above; personal details scrubbed on erasure', nz: '7 years', nzLaw: 'Business need', end: 'Delete', count: S => S.plt?.audit?.length || 0 },
  { cls: 'Privacy requests', what: 'Access and erasure requests and what was done', au: '7 years', auLaw: 'Evidence of compliance with APP 12 / APP 11.2 (subject stored masked)', nz: '7 years', nzLaw: 'Evidence of compliance with IPP 6 / IPP 9 (subject stored masked)', end: 'Delete', count: S => S.plt?.privacy?.length || 0 },
];

// ---------- install ----------
function install(k) {
  kit = k;
  const { V, A } = kit;
  kit.api.trust = { canSee, canRoute, canOpen, viewAllowed, typeOf, principal, verifyChain: id => verify(kit.asset(id)), retention: () => RETENTION.map(({ count, ...r }) => r) };

  kit.on('job:inspection:approved', d => d.job && onInspectionApproved(d.job));
  kit.on('job:repair:completed', d => d.job && onRepairCompleted(d.job));

  // The page the router shows instead of someone else's record.
  V.denied = target => {
    const [name, ...rest] = String(target || '').split('/'); const id = rest.join('/');
    const type = VIEW_TYPE[name] || typeOf(id);
    securityEvent(`Blocked: ${kit.who().label} tried to open ${describe(type, id)} by URL`, id);
    const home = kit.ROLES[kit.role]?.home || { customer: 'portal', sub: 'subportal', inspector: 'field' }[kit.role] || 'dashboard';
    return kit.head('Not available', 'This record is not shared with your account.') + `<div class="gate warn"><b>Access checked</b><p>Records belong to one customer or subcontractor. If you think you should see this, ask RACKVANT to share it. This attempt has been recorded.</p></div><p class="mt"><a class="btn primary" href="#/${esc(home)}">Back to my home page</a></p>`;
  };

  // Click firewall: runs before every action handler.
  document.addEventListener('click', e => {
    const el = e.target.closest?.('[data-act]'); if (!el || el.disabled || !kit.S) return;
    const why = actBlock(el); if (!why) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const msg = typeof why === 'string' ? why : why.msg;
    kit.toast(msg);
    securityEvent(`Blocked: ${kit.who().label} tried "${el.dataset.act}"${typeof why === 'string' ? '' : ` on ${describe(why.type, why.id)}`}`, typeof why === 'string' ? el.dataset.id || '' : why.id);
  }, true);
  // Step-up gate: runs after the firewall (registered later, same capture phase), before any action handler.
  document.addEventListener('click', e => {
    const el = e.target.closest?.('[data-act]'); if (!el || el.disabled || !kit.S) return;
    const why = stepReason(el.dataset.act);
    if (!why || grantLive()) { touchGrant(); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    stepUp(el, why);
  }, true);
  document.addEventListener('keydown', touchGrant, true);
  // A fresh session (first load in this tab) or choosing "Playing as" is a sign-in.
  if (!readGrant()) writeGrant('sign-in');
  document.getElementById('role')?.addEventListener('change', e => writeGrant('sign-in', e.target.value));
  kit.api.trust.stepUp = { required: act => !!stepReason(act) && !grantLive(), idleMinutes: STEP_IDLE / 60000 };

  // Hide buttons a role can't use, and keep sell prices off subcontractor screens.
  kit.on('render', ({ name }) => {
    const p = principal(); if (p.kind === 'office' || p.kind === 'field') return;
    const view = document.getElementById('view'); if (!view) return;
    view.querySelectorAll('[data-act]').forEach(el => { if (actBlock(el)) el.remove(); });
    // Links to pages this role cannot open: rack bays go to the scan page, anything else becomes plain text.
    view.querySelectorAll('a[href^="#/"]').forEach(a => {
      const href = a.getAttribute('href'); if (canOpen(href)) return;
      const scan = href.replace(/^#\/asset\//, '#/scan/');
      if (scan !== href && canOpen(scan)) { a.setAttribute('href', scan); return; }
      const span = document.createElement('span'); span.innerHTML = a.innerHTML; a.replaceWith(span);
    });
    if (p.kind === 'sub' && name === 'job') view.querySelectorAll('.card').forEach(c => { if (/Repair quote lines/.test(c.querySelector('h3')?.textContent || '')) c.innerHTML = '<h3>Scope of work</h3><p class="small muted">Customer prices are not shown to subcontractors. Your agreed value is on the work order.</p>'; });
  });

  // ===== Asset page: lineage + QR goes to the scan page =====
  const baseAsset = V.asset;
  V.asset = id => {
    const html = baseAsset(id); const a = kit.asset(id); if (!a) return html;
    return html.replace(`/playground/#/asset/${esc(a.id)}</dd>`, `/playground/#/scan/${esc(a.id)}</dd>`) + `<div class="mt">${chainHtml(a)}</div>`;
  };

  // Scan box on the inspector's field page and in the customer portal (no extra sidebar link).
  const afterHead = (html, extra) => { const i = html.indexOf('<div class="actions">'); const j = i < 0 ? -1 : html.indexOf('</div></div>', i); return j < 0 ? extra + html : html.slice(0, j + 12) + extra + html.slice(j + 12); };
  const scanBox = () => `<form id="tr-scan-form" class="card flex" style="gap:8px;margin-bottom:12px" role="search"><label class="small" for="tr-scan-id" style="align-self:center">Scan a bay tag</label><input id="tr-scan-id" placeholder="QR or bay ID, e.g. RV-PBT1-R02-B03" style="flex:1"><button class="btn primary">Open bay</button></form>`;
  for (const k of ['field', 'portal']) {
    const base = V[k]; if (!base) continue;
    V[k] = id => { const html = base(id); const p = principal(); return (k === 'field' ? ['field', 'office'].includes(p.kind) || p.field : p.kind === 'customer') ? afterHead(html, scanBox()) : html; };
  }

  // ===== QR scan landing page (field staff, and customers/subs for their own bays) =====
  V.scan = id => {
    if (!id) {
      return kit.head('Scan a bay tag', 'Point your phone camera at the QR tag on the upright, or type the bay ID printed under it.') +
        scanBox();
    }
    const a = kit.asset(id); if (!a) return kit.head('Tag not recognised', 'That tag is not on the register. Check the ID printed under the QR code.') + `<p><a class="btn" href="#/scan">Try again</a></p>`;
    const s = kit.site(a.siteId), p = principal();
    const open = kit.actions().filter(x => x.asset?.id === a.id && x.finding.action !== 'repaired');
    const live = kit.S.jobs.find(j => j.type === 'inspection' && j.siteId === a.siteId && j.stage === 'booked');
    const fieldOk = p.kind === 'office' || p.kind === 'field' || (p.kind === 'custom' && p.field);
    const btns = fieldOk && live ? (live.acknowledgement ? kit.btn('tr-scan-finding', '+ Finding on this bay', 'primary', `data-id="${live.id}" data-asset="${esc(a.id)}"`) : `<span class="small muted">Record the site's written reply on ${esc(live.id)} before adding findings.</span>`) : '';
    return kit.head(`Bay ${a.id}`, `${esc(s?.name || '')} · ${esc(a.run)}, bay ${a.bay} · ${a.levels} levels · ${esc(a.ratedLoad)}`, btns, fieldOk ? `<a href="#/scan">Scan another</a> /` : '') +
      `<div class="gate ${a.status === 'red' ? 'err' : a.status === 'amber' ? 'warn' : ''}"><b>${kit.riskTag(a.status)} What to do now</b><p>${esc(ADVICE[a.status] || ADVICE.unknown)}</p></div>
      <div class="grid g2"><div class="card"><h3>Open corrective actions</h3><ul class="list">${open.map(x => `<li><span>${kit.riskTag(x.finding.risk)} ${esc(x.finding.description)}<br><span class="small muted">from ${esc(x.job.id)} · ${esc(x.finding.action)}</span></span></li>`).join('') || '<li class="muted">None open.</li>'}</ul>
      ${live && fieldOk ? `<p class="small">Inspection ${canOpen(`#/job/${live.id}`) ? `<a href="#/job/${live.id}">${live.id}</a>` : esc(live.id)} is booked at this site (${kit.fmtVisits(live)}).</p>` : ''}</div>
      <div class="card"><h3>Bay details</h3><dl class="kv"><dt>Manufacturer</dt><dd>${esc(a.manufacturer)}</dd><dt>Beam</dt><dd>${esc(a.beam)}</dd><dt>Rated load sign</dt><dd>${esc(a.ratedLoad)}</dd><dt>Site</dt><dd>${esc(s?.address || '')}</dd></dl></div></div>
      <div class="mt">${chainHtml(a)}</div>`;
  };
  A['tr-scan-finding'] = el => {
    const j = kit.job(el.dataset.id), aid = el.dataset.asset;
    kit.modal(`Finding on ${aid}`, kit.field('risk', 'Classification', { options: [['green', 'Green: within tolerance, monitor'], ['amber', 'Amber: offload, isolate, repair within ~4 weeks'], ['red', 'Red: offload now, exclude forklifts, repair before restocking']] }) + kit.field('description', 'What you saw', { type: 'textarea' }) + `<div><label><input type="checkbox" name="samplePhoto" checked style="width:auto"> Attach a sample photo now</label></div>`, 'Add finding', v => {
      const p = principal(); kit.rule(['office', 'field'].includes(p.kind) || p.field, 'Only RACKVANT field staff can record inspection work.');
      kit.rule(j && j.stage === 'booked' && j.acknowledgement, 'Record the written acknowledgement before capturing evidence.');
      kit.rule(String(v.description || '').trim(), 'Describe the finding.');
      const f = { id: `F-${Date.now().toString(36)}`, assetId: aid, risk: v.risk, description: v.description.trim(), photo: v.samplePhoto ? '/images/steel-640.webp' : null, notice: null };
      j.findings.push(f); kit.jobAct(j, `Finding (${f.risk}) at ${aid} (scanned on site)`);
      if (f.risk === 'red') kit.toast('Red finding: call the site contact and record the conversation before submitting.');
    });
  };
  document.addEventListener('submit', e => {
    if (e.target.id !== 'tr-scan-form') return;
    e.preventDefault(); const v = document.getElementById('tr-scan-id').value.trim().toUpperCase();
    const m = v.match(/RV-[A-Z0-9]+-R\d+-B\d+/); location.hash = `#/scan/${encodeURIComponent(m ? m[0] : v)}`;
  });

  // ===== Security & access (office) =====
  V.security = () => {
    const S = kit.S, log = (S.plt?.audit || []).filter(a => a.kind === 'security');
    const roles = Object.keys(kit.ROLES).filter(r => !OFFICE.includes(r));
    const count = (r, type, list) => list.filter(x => canSee(type, x.id, r)).length;
    const cols = [['customers', 'customer', S.customers], ['jobs', 'job', S.jobs], ['sites', 'site', S.sites], ['cases', 'case', S.plt?.cases || []], ['documents', 'doc', S.plt?.docs || []], ['work orders', 'workorder', S.money?.workOrders || []], ['bills', 'bill', S.money?.bills || []]];
    const incs = S.sec?.incidents || [], openInc = incs.filter(i => i.status === 'open');
    const incCard = `<div class="card${openInc.length ? ' tr-inc-open' : ''}" id="tr-incidents"><h3>Security incidents <small>${openInc.length} open · raised after ${ALERT_AFTER} denied attempts in 10 minutes</small></h3>${incs.length ? `<div class="table-wrap"><table><thead><tr><th>Incident</th><th>Who</th><th>Attempts</th><th>Window</th><th>Records tried</th><th>Status</th><th></th></tr></thead><tbody>${incs.map(i => `<tr data-incident="${esc(i.id)}"><td><b>${esc(i.id)}</b></td><td>${esc(i.who)}</td><td>${i.attempts}</td><td class="small">${kit.fmtDateTime(i.firstAt)} to ${kit.fmtDateTime(i.lastAt)}</td><td class="small">${esc(i.refs.join(', ') || '—')}</td><td>${kit.ui.status(i.status === 'open' ? 'Open incident' : 'Closed', i.status === 'open' ? 'red' : 'green')}${i.closedNote ? `<br><span class="small muted">${esc(i.closedNote)}</span>` : ''}</td><td>${i.status === 'open' ? kit.btn('tr-inc-close', 'Close…', 'small', `data-id="${esc(i.id)}"`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No incidents. Repeated denied attempts by one login will open one here and alert the owner.</p>'}
      <p class="small muted">Sensitive actions (approving a write-off, erasing a person's data, changing roles) ask the person to confirm again after ${STEP_IDLE / 60000} minutes idle.</p></div>`;
    const day = log.filter(a => /^Blocked/.test(a.what) && Date.now() - new Date(a.at) < 86400000).length, aud = S.plt?.audit || [];
    const tiles = kit.ui.kpis([
      { label: 'Open incidents', value: String(openInc.length), sub: `${incs.length} in total`, icon: 'alert', tone: openInc.length ? 'red' : 'green' },
      { label: 'Blocked attempts', value: String(day), sub: 'last 24 hours', icon: 'shield', tone: day ? 'amber' : 'green' },
      { label: 'Audit entries sealed', value: `${aud.filter(a => a.hash).length} / ${aud.length}`, sub: 'SHA-256 chain · verify on Audit log', icon: 'check', tone: 'blue', href: '#/audit' },
      { label: 'Step-up after idle', value: `${STEP_IDLE / 60000} min`, sub: 'write-offs, erasure, roles', icon: 'clock', tone: 'grey' },
    ]);
    return kit.head('Security & access', 'Every record belongs to one customer or subcontractor. The same check guards page links, search, notifications and buttons; blocked attempts are listed here.') + tiles + incCard +
      `<div class="card mt"><h3>What each role can open right now <small>live tenancy self-test over every record</small></h3><div class="table-wrap"><table><thead><tr><th>Role</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${roles.map(r => `<tr data-role="${esc(r)}"><td>${esc(kit.ROLES[r].label)}</td>${cols.map(([, t, list]) => `<td>${count(r, t, list)} / ${list.length}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="small muted">Customers see only their own company; subcontractors only work they were given; custom roles only the pages ticked on <a href="#/permissions">Roles & permissions</a>.</p></div>
      <div class="card mt"><h3>Blocked attempts <small>${log.length}</small></h3><div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th></tr></thead><tbody>${log.slice(0, 100).map(a => `<tr><td class="small">${kit.fmtDateTime(a.at)}</td><td>${esc(a.who)}</td><td>${esc(a.what)}</td><td><code>${esc(a.ref)}</code></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No blocked attempts.</td></tr>'}</tbody></table></div></div>`;
  };

  A['tr-inc-close'] = el => kit.modal(`Close ${el.dataset.id}`, kit.field('note', 'What was found and done', { type: 'textarea', hint: 'e.g. Customer clicked old links from an email; no data seen. Or: login suspended, password reset.' }), 'Close incident', v => {
    kit.rule(OFFICE.includes(kit.role), 'Only the owner or office can close a security incident.');
    const i = kit.S.sec?.incidents.find(x => x.id === el.dataset.id); kit.rule(i && i.status === 'open', 'That incident is not open.');
    kit.rule(String(v.note || '').trim().length >= 5, 'Write what was found.');
    Object.assign(i, { status: 'closed', closedAt: now(), closedBy: kit.who().label, closedNote: v.note.trim() });
    kit.api.audit?.({ what: `Security incident ${i.id} closed: ${i.closedNote}`, ref: i.id, kind: 'security' });
  });

  // ===== Retention policy (office) =====
  V.retention = () => {
    const S = kit.S, priv = (S.plt?.privacy || []).filter(p => p.type === 'Erasure');
    return kit.head('Data retention policy', 'How long RACKVANT keeps each kind of record in Australia and New Zealand, why, and what happens at the end. Privacy erasure follows this table: personal details go, records the law makes us keep stay, anonymised.', '<a class="btn" href="#/privacy">Privacy requests</a>') +
      `<div class="table-wrap"><table class="tr-ret"><thead><tr><th>Record class</th><th>Australia</th><th>New Zealand</th><th>At the end</th><th>Held now</th></tr></thead><tbody>${RETENTION.map(r => `<tr><td><b>${esc(r.cls)}</b><br><span class="small muted">${esc(r.what)}</span></td><td><b>${esc(r.au)}</b><br><span class="small">${esc(r.auLaw)}</span></td><td><b>${esc(r.nz)}</b><br><span class="small">${esc(r.nzLaw)}</span></td><td class="small">${esc(r.end)}</td><td>${r.count(S)}</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted mt">Periods run from the end of the financial year or the last transaction unless stated. Australian Privacy Act 1988 (APP 11.2) and NZ Privacy Act 2020 (IPP 9) require personal information to be destroyed or de-identified once no longer needed. Sample policy for the sandbox: confirm with your accountant and lawyer.</p>
      <div class="card mt"><h3>Erasures carried out <small>${priv.length}</small></h3><ul class="list">${priv.map(p => `<li><span><b>${esc(p.id)}</b> · ${esc(p.subject)} · ${kit.fmtDateTime(p.at)}<br><span class="small muted">${p.anonymised.length} records anonymised · kept: ${esc(p.kept.join(' '))}</span></span></li>`).join('') || '<li class="muted">None yet.</li>'}</ul></div>`;
  };
}

function seed(S) {
  for (const a of S.assets) seal(a);
}

export default {
  id: 'trust',
  nav: [{ group: 'Platform', items: [['security', 'Security & access'], ['retention', 'Data retention']], who: 'staff' }],
  access: { inspector: ['scan'], customer: ['scan'], sub: ['scan'] },
  seed,
  install,
};
