// RACKVANT CRM playground. A browser-only sandbox: all records live in localStorage.
// Workflow rules for inspections are ported from the Lucas prototype (CleanExpo/lucas, testing-store.mjs).
import { seed, localDay } from './data.js';
import { MODULES } from './modules/index.js';
import { ui } from './ui.js';

const KEY = 'rackvant-playground-v1';
const INBOX = 'rackvant-sandbox-inbox';
const DAY = 86400000;

// ---------- helpers ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = cents => (cents / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const fmtDate = v => v ? new Date(v.length === 10 ? v + 'T00:00' : v).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const fmtDateTime = v => v ? new Date(v).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
const ago = v => { const d = (Date.now() - new Date(v)) / DAY; if (d < 1 / 24) return 'just now'; if (d < 1) return `${Math.round(d * 24)} h ago`; if (d < 0) return fmtDate(v); return `${Math.round(d)} d ago`; };
const today = () => localDay(new Date());
const daysUntil = d => Math.round((new Date(d + 'T00:00') - new Date(today() + 'T00:00')) / DAY);
const addDays = (d, n) => localDay(new Date(d + 'T12:00').getTime() + n * DAY);
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const $ = s => document.querySelector(s);
class RuleError extends Error {}
const rule = (ok, msg) => { if (!ok) throw new RuleError(msg); };

// ---------- state ----------
let S;
function load() {
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch { S = null; }
  if (!S || S.version !== 1) S = seed();
  seedModules();
  ingestInbox(false);
  save();
}
function fresh() { S = seed(); seedModules(); return S; }
function seedModules() { S.mods ??= {}; for (const m of MODULES) if (m.seed && !S.mods[m.id]) { try { m.seed(S, Date.now(), kit); } catch (e) { console.error(`seed ${m.id}`, e); } S.mods[m.id] = 1; } }
// ---------- module event bus ----------
const BUS = {};
function on(name, fn) { (BUS[name] ??= []).push(fn); }
function emit(name, data = {}) { for (const fn of [...(BUS[name] || []), ...(BUS['*'] || [])]) { try { fn(data, name); } catch (e) { console.error(`handler for ${name}`, e); } } }
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
function next(kind, prefix) { S.counters[kind] = (S.counters[kind] || 1) + 1; return `${prefix}${S.counters[kind] - 1}`; }
function log(text, ref) { S.events.unshift({ at: new Date().toISOString(), text, by: who().label, ref }); S.events.length = Math.min(S.events.length, 200); emit('log', { text, ref }); }
function send(channel, kind, to, subject, body, ref, status = 'Simulated') {
  const item = { id: next('outbox', 'OB-'), channel, kind, to, subject, body, ref, at: new Date().toISOString(), status };
  S.outbox.unshift(item);
  return item;
}
function ingestInbox(announce = true) {
  let inbox = [];
  try { inbox = JSON.parse(localStorage.getItem(INBOX) || '[]'); } catch {}
  if (!inbox.length) return 0;
  for (const e of inbox) {
    const lead = { id: next('lead', 'L-'), name: e.name, email: e.email, company: e.company, phone: e.phone || '', location: e.location, service: e.service, size: e.size || '', timing: e.timing || '', message: e.message || '', source: 'Website (sandbox form)', stage: 'new', createdAt: e.at || new Date().toISOString() };
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'referrer', 'landing', 'channel']) if (e[k]) lead[k] = e[k];
    S.leads.unshift(lead);
    S.events.unshift({ at: lead.createdAt, text: `New website enquiry from ${lead.company}`, by: 'Website', ref: lead.id });
    emit('lead:new', { lead, raw: e });
    send('Outlook', 'Auto-reply draft', lead.email, 'We received your inspection enquiry', `Hi ${lead.name},\n\nThanks for contacting RACKVANT. We'll review your site brief and reply within one business day.\n\n(Sandbox: not sent)`, lead.id);
    send('Slack', 'Channel post', '#leads', `New enquiry: ${lead.company}`, `${lead.service} at ${lead.location}`, lead.id);
  }
  localStorage.removeItem(INBOX);
  save();
  if (announce) toast(`${inbox.length} new website enquir${inbox.length === 1 ? 'y' : 'ies'} landed in Leads`);
  return inbox.length;
}

// ---------- roles ----------
const ROLES = {
  owner: { label: 'Mario (owner)', note: 'Sees everything and can approve reports.', can: ['all', 'approve', 'quote', 'invoice', 'admin'] },
  office: { label: 'Office admin', note: 'Runs leads, quotes, bookings and invoices. Can approve reports.', can: ['all', 'approve', 'quote', 'invoice', 'admin'] },
  inspector: { label: 'Jordan (inspector)', note: 'Field work: site replies, findings, photos, submit for review. Cannot approve or invoice.', can: ['field'] },
  customer: { label: 'Priya @ Harbourline (customer)', note: 'Customer portal for Harbourline Logistics only.', can: ['portal'], customerId: 'C-001' },
  sub: { label: 'Steelfix (subcontractor)', note: 'Sees repair jobs assigned to Steelfix only.', can: ['sub'], subId: 'SC-01' },
};
let role = localStorage.getItem('rackvant-playground-role') || 'owner';
const who = () => ROLES[role];
const can = p => who().can.includes(p) || (who().can.includes('all') && !['field'].includes(p) ? true : false);
const isStaff = () => ['owner', 'office', 'inspector'].includes(role);

// ---------- lookups ----------
const customer = id => S.customers.find(c => c.id === id);
const site = id => S.sites.find(s => s.id === id);
const asset = id => S.assets.find(a => a.id === id);
const job = id => S.jobs.find(j => j.id === id);
const sub = id => S.subcontractors.find(s => s.id === id);
const lead = id => S.leads.find(l => l.id === id);
const jobTotal = j => j.quote ? sum(j.quote.lines, l => l.cents) : 0;
const actions = () => S.jobs.filter(j => j.type === 'inspection' && ['approved', 'invoiced'].includes(j.stage))
  .flatMap(j => j.findings.filter(f => f.risk !== 'green').map(f => ({ job: j, finding: f, asset: asset(f.assetId), site: site(j.siteId) })));
const insuranceOk = s => daysUntil(s.insuranceExpiry) >= 0;
const gstRate = c => (c?.country === 'NZ' ? 0.15 : 0.1);
function taxInvoice(c, cents) {
  const gst = Math.round(cents * gstRate(c));
  return `TAX INVOICE\nFrom: RACKVANT (sample) · ${c?.country === 'NZ' ? 'NZBN 9429000000000 · GST No. 000-000-000 (sample)' : 'ABN 00 000 000 000 (sample)'}\nTo: ${c?.name} · ${c?.country === 'NZ' ? `NZBN ${c?.nzbn || 'not recorded'}` : `ABN ${c?.abn || 'not recorded'}`}\nSubtotal ex GST: ${money(cents)}\nGST ${Math.round(gstRate(c) * 100)}%: ${money(gst)}\nTotal inc GST: ${money(cents + gst)}`;
}

// ---------- UI primitives ----------
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200); }
const tag = (text, cls = '') => `<span class="tag ${cls}">${esc(text)}</span>`;
const riskTag = r => tag(r === 'unknown' ? 'not inspected' : r, r);
const stageCls = s => ({ enquiry: 'grey', quoted: 'blue', booked: 'blue', review: 'amber', approved: 'green', invoiced: 'green', draft: 'grey', 'customer approved': 'blue', scheduled: 'blue', completed: 'green', new: 'blue', contacted: 'grey', won: 'green', lost: 'red' }[s] || '');
function qr(id) {
  let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  let cells = '';
  for (let i = 0; i < 121; i++) { const x = i % 11, y = Math.floor(i / 11); const finder = (x < 3 && y < 3) || (x > 7 && y < 3) || (x < 3 && y > 7); h = (h * 1103515245 + 12345) >>> 0; cells += `<i class="${finder || (h >> 16) % 2 ? 'on' : ''}"></i>`; }
  return `<span class="qr" role="img" aria-label="QR tag preview for ${esc(id)}">${cells}</span>`;
}
function modal(title, fields, submitLabel, onSubmit, intro = '') {
  const body = $('#modal-body');
  body.innerHTML = `<h3>${esc(title)}</h3>${intro}<div class="f">${fields}</div><div class="modal-actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">${esc(submitLabel)}</button></div>`;
  const dlg = $('#modal');
  const form = $('#modal-form');
  form.onsubmit = e => {
    if (e.submitter?.value !== 'ok') return;
    const values = Object.fromEntries(new FormData(form).entries());
    const blank = [...form.elements].find(f => f.required && f.type !== 'checkbox' && !f.value.trim()); // the browser lets spaces through
    try { rule(!blank, `Fill in "${blank?.labels?.[0]?.textContent || blank?.name}". Spaces are not an answer.`); onSubmit(values, form); save(); render(); }
    catch (err) { e.preventDefault(); if (err instanceof RuleError) toast(err.message); else { console.error(err); toast('Something went wrong in the playground.'); } }
  };
  dlg.showModal();
  body.querySelector('input,select,textarea')?.focus();
}
const field = (name, label, opts = {}) => {
  const { type = 'text', value = '', required = true, options, hint, attrs = '' } = opts;
  const id = `fld-${name}`;
  let input;
  if (options) input = `<select id="${id}" name="${name}" ${required ? 'required' : ''} ${attrs}>${options.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select>`;
  else if (type === 'textarea') input = `<textarea id="${id}" name="${name}" ${required ? 'required' : ''} ${attrs}>${esc(value)}</textarea>`;
  else input = `<input id="${id}" name="${name}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''} ${attrs}>`;
  return `<div><label for="${id}">${esc(label)}</label>${input}${hint ? `<div class="hint">${esc(hint)}</div>` : ''}</div>`;
};
const head = (title, sub = '', actionsHtml = '', crumb = '') => `${crumb ? `<div class="crumb">${crumb}</div>` : ''}<div class="head"><div><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div><div class="actions">${actionsHtml}</div></div>`;
const btn = (act, label, cls = '', extra = '') => `<button class="btn ${cls}" data-act="${act}" ${extra}>${label}</button>`;

// ---------- navigation ----------
const NAV = [
  ['Run the business', [['dashboard', 'Dashboard'], ['leads', 'Leads'], ['customers', 'Customers & sites'], ['assets', 'Asset register'], ['jobs', 'Jobs'], ['actions', 'Corrective actions'], ['calendar', 'Calendar'], ['reminders', 'Re-inspections']], 'staff'],
  ['Field', [['field', 'My inspections']], 'field'],
  ['Team & tools', [['subcontractors', 'Subcontractors'], ['outbox', 'Outbox (Outlook, Xero, Slack)'], ['integrations', 'Connections'], ['assistant', 'AI assistant']], 'staff'],
  ['Portals', [['portal', 'Customer portal'], ['subportal', 'Subcontractor portal']], 'any'],
  ['Sandbox', [['sandbox', 'Sandbox controls']], 'any'],
];
for (const m of MODULES) for (const n of m.nav || []) {
  const g = NAV.find(x => x[0] === n.group);
  if (g) g[1].push(...n.items); else NAV.splice(NAV.findIndex(x => x[0] === 'Portals'), 0, [n.group, [...n.items], n.who || 'staff']);
}
const modAccess = r => MODULES.flatMap(m => m.access?.[r] || []);
const modNav = r => MODULES.flatMap(m => m.roleNav?.[r] || []);
// ---------- workspaces (UX-01) ----------
// The office sees a handful of role workspaces instead of one long list. Modules still register
// { group, items }: NAV_VIEW_WS pins known views to a workspace (and orders them), NAV_GROUP_WS maps
// every module group name onto a workspace, and an unknown group becomes its own workspace, so no
// view a module registers can drop out of the owner's sidebar.
const WORKSPACES = [
  ['today', 'Today'], ['sales', 'Sales & marketing'], ['service', 'Customers & service'], ['jobs', 'Jobs & schedule'],
  ['people', 'People & contractors'], ['money', 'Money'], ['supply', 'Suppliers & stock'], ['admin', 'Admin & settings'],
];
const NAV_VIEW_WS = {
  today: ['dashboard', 'notifications', 'calendar', 'search', 'assistant'],
  sales: ['leads', 'pipeline', 'bookings', 'nurture', 'funnel', 'templates', 'book'],
  service: ['customers', 'cases', 'inbox', 'agreements', 'feedback', 'docs', 'portal'],
  jobs: ['jobs', 'dispatch', 'calsync', 'assets', 'actions', 'reminders'],
  people: ['technicians', 'team', 'timesheets', 'leave', 'licences', 'training', 'whs', 'orgchart', 'subcontractors', 'sub-onboarding', 'sub-work', 'sub-scorecard', 'subportal', 'growthplan'],
  money: ['quotebook', 'ar', 'jobcost', 'pricebook', 'cashflow', 'profit', 'xero'],
  supply: ['suppliers', 'pos', 'bills', 'stock'],
  admin: ['permissions', 'automations', 'integrations', 'outbox', 'audit', 'import', 'privacy', 'sandbox'],
};
const NAV_GROUP_WS = { 'Run the business': 'jobs', 'Grow the business': 'sales', 'Service': 'service', 'People & safety': 'people', 'Team & tools': 'people', 'Money': 'money', 'Supply chain': 'supply', 'Platform': 'admin', 'Portals': 'service', 'Sandbox': 'admin' };
const NAV_DETAIL = { job: 'jobs', lead: 'leads', customer: 'customers', site: 'customers', asset: 'assets', case: 'cases', supplier: 'suppliers', po: 'pos', quotev: 'quotebook' };
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const dedupe = items => items.filter((it, i) => items.findIndex(x => x[0] === it[0]) === i);
function staffWorkspaces() {
  const ws = WORKSPACES.map(([key, label]) => ({ key, label, order: NAV_VIEW_WS[key] || [], items: [] }));
  const seen = new Set();
  for (const [group, items, whoFor] of NAV) {
    if (whoFor === 'field') continue;
    for (const [k, label] of items) {
      if (seen.has(k)) continue; seen.add(k);
      let w = ws.find(x => x.order.includes(k)) || ws.find(x => x.key === NAV_GROUP_WS[group]);
      if (!w) { w = ws.find(x => x.key === `g-${slug(group)}`); if (!w) { w = { key: `g-${slug(group)}`, label: group, order: [], items: [] }; ws.splice(ws.findIndex(x => x.key === 'admin'), 0, w); } }
      w.items.push([k, label]);
    }
  }
  const rank = (w, k) => { const i = w.order.indexOf(k); return i < 0 ? 999 : i; };
  for (const w of ws) w.items.sort((a, b) => rank(w, a[0]) - rank(w, b[0]));
  return ws.filter(w => w.items.length).map(w => [w.label, w.items, w.key]);
}
// Returns [[label, items, key]]. Office roles get workspaces; every other role gets its own short list.
function navFor() {
  const sandboxG = ['Sandbox', [['sandbox', 'Sandbox controls']], 'sandbox'];
  const keyed = groups => groups.map(([label, items, key]) => [label, dedupe(items), key || slug(label)]);
  if (ROLES[role]?.nav) return keyed([...ROLES[role].nav(), sandboxG]);
  if (role === 'customer') return keyed([['Customer', [['portal', 'My sites & reports'], ...modNav('customer')]], sandboxG]);
  if (role === 'sub') return keyed([['Subcontractor', [['subportal', 'My repair jobs'], ...modNav('sub')]], sandboxG]);
  if (role === 'inspector') {
    const mine = ['today', 'me', 'whs', 'notifications', 'calsync'], extra = modNav('inspector');
    return keyed([['My day', [['field', 'My inspections'], ['calendar', 'Calendar'], ...extra.filter(i => mine.includes(i[0]))], 'myday'], ['Look up', [['jobs', 'All jobs'], ['assets', 'Asset register'], ...extra.filter(i => !mine.includes(i[0]))], 'lookup'], sandboxG]);
  }
  return staffWorkspaces();
}
function counts() {
  return { leads: S.leads.filter(l => l.stage === 'new').length, actions: actions().filter(a => a.finding.action === 'open').length, reminders: S.sites.filter(s => daysUntil(s.nextDue) <= 42).length, jobs: S.jobs.filter(j => j.stage === 'review').length };
}
// Open/closed state per role, remembered in this browser. Default: office roles open only "Today";
// small role lists open everything. The current view's workspace always opens, unless the person
// has just collapsed it while standing on that view.
const navStateKey = () => `rackvant-nav-open:${role}`;
const navCompact = () => role === 'owner' || role === 'office';
let navCurrent = '', navCollapsedHere = '';
function navOpenState() { try { return JSON.parse(localStorage.getItem(navStateKey()) || '{}') || {}; } catch { return {}; } }
function renderNav(current) {
  current = NAV_DETAIL[current] || current;
  navCurrent = current;
  const c = counts(), st = navOpenState(), groups = navFor();
  const curWs = groups.find(g => g[1].some(i => i[0] === current))?.[2];
  $('#nav').innerHTML = groups.map(([label, items, key]) => {
    const open = (st[key] ?? (!navCompact() || key === 'today')) || (key === curWs && navCollapsedHere !== `${key}:${current}`);
    return `<div class="ws${open ? ' open' : ''}" data-ws="${esc(key)}"><button type="button" class="ws-h" data-ws-toggle="${esc(key)}" aria-expanded="${open}" aria-controls="ws-${esc(key)}">${ui.icon(ui.wsIcon(key), 18)}<span class="ws-label">${esc(label)}</span><span class="ws-badge"></span><span class="ws-chev" aria-hidden="true"></span></button>` +
      `<div class="ws-items" id="ws-${esc(key)}"${open ? '' : ' hidden'}>${items.map(([k, l]) => `<a href="#/${k}" ${k === current ? 'aria-current="page"' : ''}>${ui.icon(ui.viewIcon(k, key), 16)}<span class="nav-l">${esc(l)}</span>${c[k] ? `<span class="count">${c[k]}</span>` : ''}</a>`).join('')}</div></div>`;
  }).join('');
  queueMicrotask(bubbleNavCounts);
  queueMicrotask(renderTopbar); // after modules decorate links on 'render' (e.g. the notifications bell)
}
// ---------- top bar (DS-01) ----------
// Round buttons in the template style. The bell shows the current role's unread notifications, worked out
// the same way as the platform inbox (own role, only records that role may open).
function unreadFor(r) {
  const notes = S?.plt?.notes || [];
  return notes.filter(n => n.role === r && !n.read && (!n.ref || kit.api.trust?.canSee?.(null, n.ref, r) !== false)).length;
}
function renderTopbar() {
  const box = $('#tb-links'); if (!box || !S) return;
  const { name } = route();
  const b = (href, ic, label, id, badge = '', on = false) => `<a class="tb-btn${on ? ' on' : ''}" id="${id}" href="${href}" title="${esc(label)}" aria-label="${esc(label)}${badge ? ` (${badge} unread)` : ''}">${ui.icon(ic, 18)}${badge ? `<span class="tb-badge">${badge}</span>` : ''}</a>`;
  const n = allowed('notifications') && V.notifications ? unreadFor(role) : 0;
  box.innerHTML = (allowed('notifications') && V.notifications ? b('#/notifications', 'bell', 'Notifications', 'tb-bell', n || '', name === 'notifications') : '') +
    (isStaff() && allowed('inbox') && V.inbox ? b('#/inbox', 'chat', 'Messages (shared inbox)', 'tb-msgs', '', name === 'inbox') : '') +
    b(role === 'owner' && V.integrations ? '#/integrations' : '#/sandbox', 'settings', role === 'owner' ? 'Settings and connections' : 'Sandbox settings', 'tb-settings', '', ['integrations', 'sandbox'].includes(name));
}
// Sum every badge inside a workspace onto its header, so a collapsed group still shows work waiting.
function bubbleNavCounts() {
  for (const box of document.querySelectorAll('#nav .ws')) {
    const total = [...box.querySelectorAll('.ws-items a .count')].reduce((t, el) => t + (parseInt(el.textContent, 10) || 0), 0);
    const b = box.querySelector('.ws-badge');
    b.innerHTML = total ? `<span class="count" title="${total} waiting in this section">${total}</span>` : '';
  }
}
function toggleWorkspace(key, open) {
  const box = document.querySelector(`#nav .ws[data-ws="${CSS.escape(key)}"]`); if (!box) return;
  open = open ?? !box.classList.contains('open');
  box.classList.toggle('open', open);
  box.querySelector('.ws-h').setAttribute('aria-expanded', String(open));
  box.querySelector('.ws-items').hidden = !open;
  const st = navOpenState(); st[key] = open; localStorage.setItem(navStateKey(), JSON.stringify(st));
  navCollapsedHere = !open && box.querySelector('[aria-current]') ? `${key}:${navCurrent}` : '';
}

// ---------- command palette (UX-02) ----------
// Ctrl+K / Cmd+K (or the sidebar button): fuzzy-jump to any page this role may open, or quick-create.
// Quick-create runs the same actions as the buttons on each page, so every rule they enforce still applies.
const QUICK_CREATE = [
  { label: 'New lead', act: 'new-lead', view: () => 'leads', ok: () => can('all') },
  { label: 'New inspection job', act: 'new-job', view: () => 'jobs', ok: () => can('all') },
  { label: 'New customer', act: 'new-customer', view: () => 'customers', ok: () => can('all') },
  { label: 'New timesheet', act: 'ts-new', view: () => (allowed('timesheets') ? 'timesheets' : 'me'), ok: () => allowed('timesheets') || allowed('me') },
  { label: 'New leave request', act: 'leave-new', view: () => (allowed('leave') ? 'leave' : 'me'), ok: () => allowed('leave') || allowed('me') },
  { label: () => (role === 'customer' ? 'New support request' : 'New support case'), act: 'plt-case-new', view: () => 'cases', ok: () => allowed('cases') },
  { label: 'Report a hazard', act: 'whs-new', view: () => 'whs', ok: () => allowed('whs') },
];
const pal = { items: [], i: 0 };
function fuzzyScore(q, text) {
  text = String(text).toLowerCase();
  let score = 0;
  for (const tok of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = text.indexOf(tok);
    if (at >= 0) { score += 100 - Math.min(at, 50) + (at === 0 || /[\s&(-]/.test(text[at - 1]) ? 40 : 0); continue; }
    let p = -1, gaps = 0;
    for (const ch of tok) { const n = text.indexOf(ch, p + 1); if (n < 0) return 0; if (p >= 0) gaps += n - p - 1; p = n; }
    score += Math.max(1, 40 - gaps * 3);
  }
  return score;
}
function paletteEntries() {
  const out = [];
  for (const q of QUICK_CREATE) {
    if (!A[q.act] || !q.ok()) continue;
    const label = typeof q.label === 'function' ? q.label() : q.label;
    out.push({ kind: 'create', act: q.act, label, hint: 'Create', hay: `${label} new create add`, run: () => runQuickCreate(q) });
  }
  const seen = new Set();
  for (const [group, items] of navFor()) for (const [k, label] of items) {
    if (seen.has(k) || !V[k] || !allowed(k)) continue; seen.add(k);
    out.push({ kind: 'go', key: k, label, hint: group, hay: `${label} ${group} ${k}`, run: () => { location.hash = `#/${k}`; } });
  }
  return out;
}
function paletteFilter(q) {
  const all = paletteEntries();
  q = q.trim();
  let list = all;
  if (q) list = all.map(e => ({ e, s: Math.max(fuzzyScore(q, e.label) * 2, fuzzyScore(q, e.hay)) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).map(x => x.e);
  if (q && allowed('search') && V.search) list.push({ kind: 'search', label: `Search records for "${q}"`, hint: 'Search', run: () => { location.hash = `#/search/${encodeURIComponent(q)}`; } });
  return list;
}
function renderPalette() {
  const ul = $('#cmdk-list'), q = $('#cmdk-q');
  pal.items = paletteFilter(q.value);
  pal.i = Math.min(pal.i, Math.max(0, pal.items.length - 1));
  ul.innerHTML = pal.items.length ? pal.items.map((e, i) => `<li role="option" id="cmdk-o-${i}" data-i="${i}" class="cmdk-${e.kind}"${e.key ? ` data-go="${esc(e.key)}"` : ''}${e.act ? ` data-create="${esc(e.act)}"` : ''} aria-selected="${i === pal.i}"><span>${esc(e.label)}</span><small>${esc(e.hint)}</small></li>`).join('') : '<li class="cmdk-none" role="presentation">Nothing matches. Try a page name, or "new" to create something.</li>';
  q.setAttribute('aria-activedescendant', pal.items.length ? `cmdk-o-${pal.i}` : '');
  ul.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function openPalette() {
  const d = $('#cmdk'); if (!d || d.open || $('#modal').open) return;
  $('#cmdk-q').value = ''; pal.i = 0; renderPalette();
  d.showModal(); $('#cmdk-q').focus();
}
function closePalette() { const d = $('#cmdk'); if (d?.open) d.close(); }
function runPalette(i) { const e = pal.items[i]; if (!e) return; closePalette(); e.run(); }
function runQuickCreate(q) {
  const v = q.view();
  const go = () => { const el = document.createElement('button'); el.dataset.act = q.act; A[q.act](el); };
  if (v && allowed(v) && V[v] && route().name !== v) { window.addEventListener('hashchange', () => setTimeout(go), { once: true }); location.hash = `#/${v}`; }
  else go();
}
function navInit() {
  $('#nav').addEventListener('click', e => { const b = e.target.closest('[data-ws-toggle]'); if (b) toggleWorkspace(b.dataset.wsToggle); });
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const k = $('#cmdk-open kbd'); if (k) k.textContent = mac ? '⌘K' : 'Ctrl K';
  // The platform module adds its search box to the sidebar; the template puts search in the top bar.
  const sf = $('#plt-side-search'), tb = $('#tb-search');
  if (sf && tb) { tb.appendChild(sf); const inp = sf.querySelector('input'); if (inp) inp.placeholder = 'Search jobs, customers, bays…  ( / )'; if (!sf.querySelector('.ico')) sf.insertAdjacentHTML('afterbegin', ui.icon('search', 16)); }
  $('#cmdk-open')?.addEventListener('click', openPalette);
  // KPI cards with a link (ui.kpi href) open their page when clicked.
  document.addEventListener('click', e => { const k = e.target.closest('.ds-kpi[data-href]'); if (k && !e.target.closest('a,button')) location.hash = k.dataset.href; });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { if ($('#modal').open) return; e.preventDefault(); if ($('#cmdk').open) closePalette(); else openPalette(); }
  });
  const q = $('#cmdk-q'), ul = $('#cmdk-list'), d = $('#cmdk');
  q.addEventListener('input', () => { pal.i = 0; renderPalette(); });
  q.addEventListener('keydown', e => {
    const n = pal.items.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); pal.i = n ? (pal.i + 1) % n : 0; renderPalette(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pal.i = n ? (pal.i - 1 + n) % n : 0; renderPalette(); }
    else if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); pal.i = 0; renderPalette(); }
    else if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); pal.i = Math.max(0, n - 1); renderPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(pal.i); }
  });
  ul.addEventListener('mousemove', e => {
    const li = e.target.closest('[data-i]'); if (!li || Number(li.dataset.i) === pal.i) return;
    pal.i = Number(li.dataset.i);
    for (const o of ul.querySelectorAll('[data-i]')) o.setAttribute('aria-selected', String(o === li));
    q.setAttribute('aria-activedescendant', li.id);
  });
  ul.addEventListener('click', e => { const li = e.target.closest('[data-i]'); if (li) runPalette(Number(li.dataset.i)); });
  d.addEventListener('click', e => { if (e.target === d) closePalette(); });
}

// ---------- views ----------
const V = {};

// ---------- dashboard (DS-02, DS-03): template layout, every figure computed from S ----------
const FIELD_ROLE = /inspector|installer|apprentice|technician|crew|field|rigger|fitter/i;
const fieldStaff = () => (kit.api.people?.staff?.() || S.ppl?.staff || []).filter(p => p.status !== 'left' && p.status !== 'inactive' && FIELD_ROLE.test(p.role || ''));
// The one reader of when a job is on site. A big site is visited over several days: booking.at is day 1, booking.moreDays the rest.
const visits = j => j?.booking?.at ? [{ date: j.booking.at.slice(0, 10), start: j.booking.at.slice(11, 16), hours: j.booking.hours }, ...(j.booking.moreDays || [])] : [];
const fmtVisits = (j, from = '') => visits(j).filter(v => v.date >= from).map(v => fmtDateTime(`${v.date}T${v.start}`)).join('; ') || '—';
// Today's visit, else the next one, else the last one that passed.
const visitAt = j => { const all = visits(j), v = all.find(x => x.date >= today()) || all.at(-1); return v ? `${v.date}T${v.start}` : ''; };
const bookedDay = j => visitAt(j).slice(0, 10);
const jobLead = j => {
  if (j.type === 'repair') return j.subcontractorId ? (sub(j.subcontractorId)?.name || j.subcontractorId) : 'Not assigned';
  const p = j.inspectorId && (kit.api.people?.staff?.() || S.ppl?.staff || []).find(x => x.id === j.inspectorId);
  return p?.name || String(j.inspector || 'Not assigned').replace(/\s*\(.*\)$/, '');
};
const jobValue = j => j.type === 'repair' ? sum(j.lines || [], l => l.cents) : jobTotal(j);
// One status pill per job, shared by the dashboard and the jobs board. Red = needs attention now.
function jobStatus(j) {
  if ((j.holdUps || []).some(h => !h.resolvedAt)) return ['Delayed', 'red'];
  const d = bookedDay(j), t = today();
  if (['booked', 'scheduled'].includes(j.stage) && d) { if (d < t) return ['Overdue visit', 'red']; if (d === t) return ['On site today', 'green']; return ['Scheduled', 'blue']; }
  return ({ enquiry: ['Enquiry', 'grey'], quoted: [j.type === 'repair' ? 'Quote sent' : 'Quoted', 'blue'], booked: ['Booked', 'blue'], review: ['In review', 'amber'], approved: ['Approved', 'green'], invoiced: [j.invoice?.state === 'PAID' ? 'Paid' : 'Invoiced', 'green'], draft: ['Repair draft', 'grey'], 'customer approved': ['Customer approved', 'blue'], scheduled: ['Scheduled', 'blue'], completed: ['Completed', 'green'] })[j.stage] || [j.stage, 'grey'];
}
const isDone = j => ['invoiced'].includes(j.stage) || (j.type === 'inspection' && j.stage === 'approved');
const isActive = j => !isDone(j) && !['enquiry', 'draft'].includes(j.stage) && !(j.type === 'repair' && j.stage === 'completed');
const etaText = at => { if (!at) return '—'; const d = new Date(at); const time = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }); return at.slice(0, 10) === today() ? `Today ${time}` : `${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`; };
// Regions for the schematic AU/NZ panel. Sites carry a state or NZ region; staff carry a home base.
const NZ_NORTH = /auckland|waikato|hamilton|wellington|bay of plenty|tauranga|northland|taranaki|manawat|hawke|gisborne|palmerston|napier/i;
const NZ_SOUTH = /canterbury|christchurch|otago|dunedin|queenstown|southland|invercargill|nelson|tasman|marlborough|west coast/i;
function regionKey(text, country) {
  const t = String(text || '');
  const st = t.match(/\b(NSW|VIC|QLD|WA|SA|TAS|NT|ACT)\b/);
  if (st) return st[1];
  if (NZ_SOUTH.test(t)) return 'NZS';
  if (NZ_NORTH.test(t) || country === 'NZ') return 'NZN';
  return '';
}
const REGIONS = [
  ['WA', 'Western Australia', '1 / 1 / 4 / 3'], ['NT', 'Northern Territory', '1 / 3 / 2 / 4'], ['SA', 'South Australia', '2 / 3 / 4 / 4'],
  ['QLD', 'Queensland', '1 / 4 / 3 / 6'], ['NSW', 'New South Wales', '3 / 4 / 4 / 6'], ['ACT', 'ACT', '4 / 6 / 5 / 7'], ['VIC', 'Victoria', '4 / 4 / 5 / 6'], ['TAS', 'Tasmania', '5 / 5 / 6 / 6'],
  ['NZN', 'NZ North Island', '2 / 8 / 4 / 10'], ['NZS', 'NZ South Island', '4 / 7 / 6 / 9'],
];
function regionStats() {
  const out = Object.fromEntries(REGIONS.map(([k, label, area]) => [k, { k, label, area, sites: [], jobs: [], crew: [], today: 0 }]));
  for (const s of S.sites) { const k = regionKey(`${s.region} ${s.address}`, s.country); if (out[k]) out[k].sites.push(s); }
  for (const j of S.jobs) { if (isDone(j)) continue; const s = site(j.siteId); const k = s && regionKey(`${s.region} ${s.address}`, s.country); if (out[k]) { out[k].jobs.push(j); if (bookedDay(j) === today()) out[k].today++; } }
  for (const p of fieldStaff()) { const raw = (S.ppl?.staff || []).find(x => x.id === p.id) || {}; const k = regionKey(p.base ?? raw.base ?? raw.region, p.country ?? raw.country); if (out[k]) out[k].crew.push(p); }
  return Object.values(out);
}
// Alerts & delays: every item has a type tag, a plain-English line and a link that opens the page that fixes it.
function dashAlerts() {
  const out = [];
  const add = (type, tone, title, detail, href, action, icon = 'chevron') => out.push({ type, tone, title, detail, href, action, icon });
  for (const j of S.jobs.filter(x => x.type === 'inspection' && x.stage === 'review')) for (const f of j.findings.filter(x => x.risk === 'red'))
    add('Red finding', 'red', `Red damage at ${f.assetId} waiting for report approval`, `${site(j.siteId)?.name}: ${f.description}. Approve the report to raise the repair.`, `#/job/${j.id}`, 'Review report', 'eye');
  for (const a of actions().filter(x => x.finding.risk === 'red' && x.finding.action !== 'repaired'))
    add('Red finding', 'red', `Red damage at ${a.asset?.id || a.finding.assetId} not yet repaired`, `${a.site?.name}: ${a.finding.description}. Keep the bay offloaded until repaired.`, a.finding.action === 'open' ? '#/actions' : `#/asset/${a.finding.assetId}`, a.finding.action === 'open' ? 'Quote the repair' : 'Open bay history', 'wrench');
  for (const j of S.jobs) {
    for (const hu of (j.holdUps || []).filter(x => !x.resolvedAt)) add('Delayed', 'red', `${j.id} is held up`, `${site(j.siteId)?.name}: ${hu.note}`, `#/job/${j.id}`, 'Open job', 'clock');
    if (['booked', 'scheduled'].includes(j.stage) && bookedDay(j) && bookedDay(j) < today()) add('Overdue visit', 'red', `${j.id} visit date has passed`, `${site(j.siteId)?.name} was booked for ${fmtDate(bookedDay(j))} and is still open.`, `#/job/${j.id}`, 'Reschedule or close', 'calendar');
  }
  for (const p of (kit.api.people?.staff?.() || S.ppl?.staff || []).filter(x => x.status !== 'left')) for (const l of p.licences || []) {
    if (!l.expires) continue; const d = daysUntil(l.expires); if (d > 30) continue;
    add('Licence expiry', d < 0 ? 'red' : 'amber', `${p.name}: ${l.kind} ${d < 0 ? `expired ${-d} d ago` : d === 0 ? 'expires today' : `expires in ${d} d`}`, d < 0 ? 'They cannot be booked for work that needs it until it is renewed.' : 'Book the renewal before it lapses.', V.licences ? '#/licences' : V.team ? '#/team' : '#/dashboard', 'Update licence', 'id');
  }
  for (const s of S.subcontractors.filter(x => daysUntil(x.insuranceExpiry) < 30)) { const d = daysUntil(s.insuranceExpiry); add('Insurance', d < 0 ? 'red' : 'amber', `${s.name}: insurance ${d < 0 ? `expired ${-d} d ago` : `expires in ${d} d`}`, 'A subcontractor without current insurance cannot be assigned.', '#/subcontractors', 'Check certificate', 'shield'); }
  const M = S.money;
  if (M) {
    for (const i of (M.invoices || []).filter(x => x.state !== 'PAID' && x.due && daysUntil(x.due) < 0)) add('Overdue invoice', 'red', `${i.id} is ${-daysUntil(i.due)} days overdue`, `${customer(i.customerId)?.name || ''} · ${money(i.cents)} ex GST · due ${fmtDate(i.due)}`, V.ar ? '#/ar' : '#/outbox', 'Chase in Receivables', 'receipt');
    const qty = (sku, loc) => Number(M.stock?.[sku]?.[loc] ?? 0);
    for (const p of M.parts || []) for (const l of M.locations || []) { const point = M.reorder?.[p.sku]?.[l.id] ?? 0; const q = qty(p.sku, l.id); if (point > 0 && q <= point) add('Low stock', q === 0 ? 'red' : 'amber', `${p.name} low at ${l.name || l.id}`, `${q} left, reorder point ${point}.`, V.stock ? '#/stock' : '#/dashboard', 'Reorder stock', 'box'); }
  }
  for (const c of (S.plt?.cases || []).filter(x => x.breachedAt && !['resolved', 'closed'].includes(x.status))) add('SLA breach', 'red', `${c.id} is past its response time`, `${customer(c.customerId)?.name || ''}: ${c.subject}`, `#/case/${c.id}`, 'Open case', 'chat');
  for (const s of S.sites.filter(x => daysUntil(x.nextDue) < 0)) add('Re-inspection', 'amber', `${s.name} re-inspection is ${-daysUntil(s.nextDue)} d overdue`, `${customer(s.customerId)?.name || ''}. Book it before the site's insurer or WHS team asks.`, `#/site/${s.id}`, 'Open site', 'calendar');
  const rank = { red: 0, amber: 1, blue: 2, grey: 3 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}
const DASH_SORTS = [['eta', 'ETA'], ['status', 'Status'], ['id', 'Job ID']];

V.dashboard = () => {
  const jobs = S.jobs, t = today();
  const active = jobs.filter(isActive);
  const crew = fieldStaff();
  const onToday = jobs.filter(j => bookedDay(j) === t && !isDone(j));
  const doneToday = jobs.filter(j => (j.activity || []).some(e => e.at && localDay(e.at) === t && /submitted for review|inspection completed|repair complete|marked complete|report approved/i.test(e.text)));
  const delayedJobs = jobs.filter(j => jobStatus(j)[1] === 'red');
  const overdueSites = S.sites.filter(s => daysUntil(s.nextDue) < 0);
  const newThisWeek = jobs.filter(j => (j.activity || []).some(e => /job created|created from|repair quote drafted/i.test(e.text) && Date.now() - new Date(e.at) < 7 * DAY)).length;
  const alerts = dashAlerts();
  const sortKey = V.dashboard.sort || 'eta';
  const rows = [...jobs].filter(j => !(j.stage === 'invoiced' && j.invoice?.state === 'PAID')).sort((a, b) => sortKey === 'id' ? b.id.localeCompare(a.id) : sortKey === 'status' ? jobStatus(a)[0].localeCompare(jobStatus(b)[0]) : (visitAt(a) || '9999').localeCompare(visitAt(b) || '9999'));
  const regions = regionStats();
  const hr = new Date().getHours();
  const kpiRow = ui.kpis([
    { label: 'Active jobs', value: active.length, icon: 'truck', tone: 'blue', sub: `${active.filter(j => ['booked', 'scheduled', 'customer approved'].includes(j.stage)).length} booked · ${active.filter(j => j.stage === 'review').length} in review`, delta: newThisWeek ? `+${newThisWeek} this week` : '', href: '#/jobs' },
    { label: 'Field staff', value: crew.length, icon: 'users', tone: 'grey', sub: `${onToday.length} job${onToday.length === 1 ? '' : 's'} on site today`, href: V.team ? '#/team' : '' },
    { label: 'Completed today', value: doneToday.length, icon: 'check', tone: 'green', sub: 'site work finished or reports approved' },
    { label: 'Delayed / overdue', value: delayedJobs.length + overdueSites.length, icon: 'alert', tone: 'red', sub: `${delayedJobs.length} job${delayedJobs.length === 1 ? '' : 's'} · ${overdueSites.length} re-inspection${overdueSites.length === 1 ? '' : 's'} overdue`, href: '#/jobs' },
  ]);
  const alertHtml = `<div class="card dash-alerts" id="dash-alerts"><h3>Alerts &amp; delays <small>${alerts.length} open</small></h3><p class="small muted dash-sub">Safety, people, money and service items that need a person, ${new Date().toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}.</p>
    <label class="dash-find">${ui.icon('search', 16)}<span class="sr-only">Find alerts and delays</span><input id="dash-alert-q" type="search" placeholder="Find alerts and delays" autocomplete="off" value="${esc(V.dashboard.q || '')}"></label>
    <div class="dash-al-list">${alerts.map(a => `<article class="dash-al" data-type="${esc(slug(a.type))}"><span class="ds-status ${a.tone} al-tag">${esc(a.type.toUpperCase())}</span><b>${esc(a.title)}</b><p>${esc(a.detail)}</p><a class="al-act" href="${esc(a.href)}">${ui.icon(a.icon, 15)}${esc(a.action)}</a></article>`).join('') || '<p class="muted">Nothing needs attention. Nice work.</p>'}<p class="muted small dash-none" hidden>No alerts match that search.</p></div></div>`;
  const recent = `<div class="card dash-recent"><div class="between"><div><h3 style="margin:0">Recent activity</h3><p class="small muted dash-sub">There ${rows.length === 1 ? 'is' : 'are'} currently ${rows.length} open job${rows.length === 1 ? '' : 's'}, ${onToday.length} on site today.</p></div><button type="button" class="btn small" data-act="dash-sort" aria-label="Sort recent activity (now by ${esc(DASH_SORTS.find(x => x[0] === sortKey)[1])})">${ui.icon('filter', 14)}Sort: ${esc(DASH_SORTS.find(x => x[0] === sortKey)[1])}</button></div>
    <div class="table-wrap dash-table"><table><thead><tr><th>Job ID</th><th>Service</th><th>Lead</th><th>ETA</th><th>Status</th></tr></thead><tbody>${rows.slice(0, 8).map(j => { const [st, tone] = jobStatus(j); return `<tr class="click" data-act="nav" data-to="#/job/${esc(j.id)}" data-job="${esc(j.id)}"><td><b>${esc(j.id)}</b></td><td>${esc(j.type === 'repair' ? 'Repair job' : j.title)}<br><span class="small muted">${esc(site(j.siteId)?.name || '')}</span></td><td>${esc(jobLead(j))}</td><td>${esc(etaText(visitAt(j)))}</td><td>${ui.status(st, tone)}</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">No open jobs.</td></tr>'}</tbody></table></div>
    ${rows.length > 8 ? `<p class="small mt"><a href="#/jobs">View all ${rows.length} jobs</a></p>` : ''}</div>`;
  const map = `<div class="card dash-map"><div class="between"><div><h3 style="margin:0">Crew &amp; site locations</h3><p class="small muted dash-sub">Schematic of the regions we work in: sites on file, open jobs and field staff based there. Not to scale.</p></div><a class="btn small" href="#/customers">${ui.icon('pin', 14)}All sites</a></div>
    <div class="rmap" role="list" aria-label="Regions">${regions.map(r => { const busy = r.sites.length || r.jobs.length || r.crew.length; return `<div role="listitem" class="rg${busy ? ' busy' : ''}${r.jobs.length ? ' hot' : ''}" data-region="${r.k}" style="grid-area:${r.area}" title="${esc(r.sites.map(s => s.name).join(', ') || 'No sites yet')}"><b>${esc(r.k.startsWith('NZ') ? r.label.replace('NZ ', '') : r.k)}</b>${busy ? `<span class="rg-n"><span data-n="sites">${r.sites.length}</span> site${r.sites.length === 1 ? '' : 's'}</span><span class="rg-n"><span data-n="jobs">${r.jobs.length}</span> open · <span data-n="crew">${r.crew.length}</span> crew</span>${r.today ? `<i class="rg-live" title="${r.today} on site today"></i>` : ''}` : '<span class="rg-n muted">—</span>'}</div>`; }).join('')}<span class="rmap-sea" style="grid-area:1 / 7 / 2 / 10">Tasman Sea</span></div>
    <ul class="list rmap-list">${regions.filter(r => r.sites.length || r.jobs.length || r.crew.length).map(r => `<li><span>${ui.icon('pin', 14)} <b>${esc(r.label)}</b> <span class="small muted">${esc(r.sites.map(s => s.name).join(', ') || 'no sites yet')}</span></span><span class="small">${r.jobs.length} open job${r.jobs.length === 1 ? '' : 's'} · ${r.crew.length} crew${r.today ? ` · ${ui.status(`${r.today} today`, 'green')}` : ''}</span></li>`).join('')}</ul></div>`;
  return ui.pageHead('Dashboard', `Good ${hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening'}. Updated ${new Date().toLocaleString('en-AU', { weekday: 'long', hour: 'numeric', minute: '2-digit' })} · sample data.`, ui.primaryBtn('new-lead', 'New lead'), btn('goto', `${ui.icon('globe', 16)}Open website form`, '', 'data-to="/request-quote/"')) +
    kpiRow + `<div class="dash-grid">${alertHtml}<div class="dash-right">${recent}${map}</div></div>` + dashMore();
};
V.dashboard.sort = 'eta';
// Live filter for the Alerts & delays list (no re-render, so the search box keeps focus).
function filterDashAlerts() {
  const q = String(V.dashboard.q || '').trim().toLowerCase(); let shown = 0;
  for (const el of document.querySelectorAll('#dash-alerts .dash-al')) { const hit = !q || el.textContent.toLowerCase().includes(q); el.hidden = !hit; shown += hit; }
  const none = document.querySelector('#dash-alerts .dash-none'); if (none) none.hidden = shown > 0 || !q;
}
on('render', ({ name }) => { if (name === 'dashboard' && V.dashboard.q) filterDashAlerts(); });
// The original owner dashboard cards and every module's DASH card stay below the template layout.
function dashMore() {
  const reds = actions().filter(a => a.finding.risk === 'red' && a.finding.action !== 'repaired');
  const due = S.sites.filter(s => daysUntil(s.nextDue) <= 42).sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  const subsBad = S.subcontractors.filter(s => daysUntil(s.insuranceExpiry) < 30);
  const openLeads = S.leads.filter(l => ['new', 'contacted', 'quoted'].includes(l.stage));
  const pipeline = sum(S.jobs.filter(j => ['quoted', 'booked', 'review'].includes(j.stage)), jobTotal) + sum(S.jobs.filter(j => j.type === 'repair' && !['invoiced', 'completed'].includes(j.stage)), j => sum(j.lines || [], l => l.cents));
  const invoiced = sum(S.jobs.filter(j => j.invoice), j => j.invoice.cents);
  const unpaid = S.jobs.filter(j => j.invoice && j.invoice.state !== 'PAID');
  const byStatus = ['green', 'amber', 'red'].map(st => S.assets.filter(a => a.status === st).length);
  return `<h3 class="dash-more-h">Across the business</h3>` + ui.kpis([
    { label: 'Open leads', value: openLeads.length, icon: 'inbox', tone: 'blue', sub: `${S.leads.filter(l => l.stage === 'new').length} new, not yet contacted`, href: '#/leads' },
    { label: 'Work in pipeline', value: money(pipeline), icon: 'dollar', tone: 'blue', sub: 'quoted, booked and in review, ex GST' },
    { label: 'Invoiced to date', value: money(invoiced), icon: 'receipt', tone: 'green', sub: `${unpaid.length} unpaid in Xero` },
    { label: 'Rack bays on register', value: S.assets.length, icon: 'box', tone: 'grey', sub: `<span class="dot green"></span>${byStatus[0]} <span class="dot amber"></span>${byStatus[1]} <span class="dot red"></span>${byStatus[2]}`, href: '#/assets' },
  ]) + `
  <div class="grid g3">
    <div class="card"><h3>Needs a human <small>approval gate</small></h3><ul class="list">${S.jobs.filter(j => j.stage === 'review').map(j => `<li><a href="#/job/${j.id}">${esc(j.id)} · ${esc(site(j.siteId).name)}</a>${ui.status('In review', 'amber')}</li>`).join('') || '<li class="muted">Nothing waiting for review.</li>'}</ul></div>
    <div class="card"><h3>Open red findings <small>repair before restocking</small></h3><ul class="list">${reds.map(a => `<li><span><span class="dot red"></span><a href="#/asset/${a.asset.id}">${esc(a.asset.id)}</a><br><span class="small muted">${esc(a.site.name)}</span></span>${ui.status(a.finding.action || 'open', a.finding.action === 'quoted' ? 'blue' : 'red')}</li>`).join('') || '<li class="muted">No open red findings.</li>'}</ul></div>
    <div class="card"><h3>Re-inspections due <small>next 6 weeks</small></h3><ul class="list">${due.map(s => `<li><a href="#/site/${s.id}">${esc(s.name)}</a>${ui.status(daysUntil(s.nextDue) < 0 ? `${-daysUntil(s.nextDue)} d overdue` : `in ${daysUntil(s.nextDue)} d`, daysUntil(s.nextDue) < 0 ? 'red' : 'amber')}</li>`).join('') || '<li class="muted">None due.</li>'}</ul></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><h3>Jobs by stage</h3>${INSPECTION_STAGES.map(st => { const n = S.jobs.filter(j => j.type === 'inspection' && j.stage === st).length; return `<div class="between small" style="margin-bottom:6px"><span style="width:80px">${st}</span><span class="ds-bar" style="flex:1;margin:0"><i style="width:${Math.min(100, n * 25)}%"></i></span><b style="width:20px;text-align:right">${n}</b></div>`; }).join('')}
      ${subsBad.length ? `<div class="gate warn mt"><b>Subcontractor compliance</b><p>${subsBad.map(s => `${esc(s.name)}: insurance ${daysUntil(s.insuranceExpiry) < 0 ? 'expired' : 'expires in ' + daysUntil(s.insuranceExpiry) + ' d'}`).join('<br>')}</p></div>` : ''}
    </div>
    <div class="card"><h3>Latest activity</h3><ul class="list feed">${S.events.slice(0, 8).map(e => `<li>${esc(e.text)}<time>${ago(e.at)} · ${esc(e.by)}</time></li>`).join('')}</ul></div>
  </div>${(() => { const cards = DASH.map(f => { try { return f(); } catch (e) { console.error(e); return ''; } }).filter(Boolean); return cards.length ? `<div class="grid g3 mt">${cards.join('')}</div>` : ''; })()}`;
}
const DASH = [];

V.leads = () => {
  const cols = [['new', 'New'], ['contacted', 'Contacted'], ['quoted', 'Quoted'], ['won', 'Won'], ['lost', 'Lost']];
  return head('Leads', 'Website enquiries land in <b>New</b>. Try the form on the sandbox website and watch it arrive here.', btn('new-lead', '+ Lead', 'primary') + btn('goto', 'Open website form', '', 'data-to="/request-quote/"')) +
    `<div class="kanban">${cols.map(([k, label]) => { const items = S.leads.filter(l => l.stage === k); return `<div class="col"><h4>${label}<span>${items.length}</span></h4>${items.map(l => `<div class="lead" data-act="open-lead" data-id="${l.id}" tabindex="0"><b>${esc(l.company)}</b><span class="small">${esc(l.name)} · ${esc(l.location)}</span><div class="small mt" style="margin-top:6px">${esc(l.service)}</div><div class="between small" style="margin-top:6px"><span class="muted">${esc(l.source)}</span><span class="muted">${ago(l.createdAt)}</span></div></div>`).join('')}</div>`; }).join('')}</div>`;
};

V.lead = id => {
  const l = lead(id); if (!l) return notFound();
  const stageBtns = ['contacted', 'quoted', 'lost'].filter(s => s !== l.stage && l.stage !== 'won').map(s => btn('lead-stage', `Mark ${s}`, '', `data-id="${l.id}" data-stage="${s}"`)).join('');
  return head(l.company, `${tag(l.stage, stageCls(l.stage))} · ${esc(l.source)} · received ${fmtDateTime(l.createdAt)}`, (l.stage !== 'won' && l.stage !== 'lost' ? btn('convert-lead', l.customerId ? 'Open a job for this customer' : 'Convert to customer + job', 'primary', `data-id="${l.id}"`) : '') + btn('lead-email', 'Draft reply', '', `data-id="${l.id}"`) + stageBtns, '<a href="#/leads">Leads</a> /') +
    `<div class="grid g2"><div class="card"><h3>Enquiry</h3><dl class="kv"><dt>Contact</dt><dd>${esc(l.name)}</dd><dt>Email</dt><dd>${esc(l.email)}</dd><dt>Phone</dt><dd>${esc(l.phone || '—')}</dd><dt>Site</dt><dd>${esc(l.location)}</dd><dt>Service</dt><dd>${esc(l.service)}</dd><dt>Size</dt><dd>${esc(l.size || '—')}</dd><dt>Timing</dt><dd>${esc(l.timing || '—')}</dd><dt>Brief</dt><dd>${esc(l.message || '—')}</dd>${l.lostReason ? `<dt>Lost because</dt><dd>${esc(l.lostReason)}</dd>` : ''}${l.customerId ? `<dt>Customer</dt><dd><a href="#/customer/${l.customerId}">${esc(customer(l.customerId)?.name)}</a></dd>` : ''}</dl></div>
    <div class="card ai"><h3>Assistant suggestion <small>local rules, no AI key needed</small></h3><pre>${esc(leadAdvice(l))}</pre></div></div>`;
};
function leadAdvice(l) {
  const out = [];
  if (/hit|damage|collapse|dent|urgent/i.test(l.message)) out.push('• Mentions damage: treat as priority. Ask whether affected bays are offloaded and isolated.');
  if (/NZ|New Zealand/i.test(l.location)) out.push('• NZ site: quote in NZD terms with NZ GST, and note WorkSafe NZ guidance. Seismic restraint design is out of scope.');
  if (/shelving/i.test(l.message + l.size)) out.push('• Mentions shelving: confirm what is steel pallet racking before quoting.');
  if (/sites/i.test(l.size)) out.push('• Multi-site: offer a single register and an annual schedule across sites.');
  if (/insurer/i.test(l.message)) out.push('• Insurer request: the report is a visual inspection record, not a certification. Say so in the reply.');
  if (!out.length) out.push('• Reply within one business day, confirm bay count and site access, then quote.');
  out.push('• Never promise compliance or certification in the reply.');
  return out.join('\n');
}

V.customers = () => head('Customers & sites', `${S.customers.length} customers, ${S.sites.length} sites across Australia and New Zealand.`, btn('new-customer', '+ Customer', 'primary')) +
  `<div class="table-wrap"><table><thead><tr><th>Customer</th><th>Country</th><th>Industry</th><th>Sites</th><th>Bays</th><th>Next due</th></tr></thead><tbody>${S.customers.map(c => { const ss = S.sites.filter(s => s.customerId === c.id); const nd = ss.map(s => s.nextDue).sort()[0]; return `<tr class="click" data-act="nav" data-to="#/customer/${c.id}"><td><b>${esc(c.name)}</b><br><span class="small muted">${esc(c.contacts[0]?.name || '')}</span></td><td>${c.country}</td><td>${esc(c.industry)}</td><td>${ss.length}</td><td>${S.assets.filter(a => ss.some(s => s.id === a.siteId)).length}</td><td>${nd ? fmtDate(nd) : '—'}</td></tr>`; }).join('')}</tbody></table></div>`;

V.customer = id => {
  const c = customer(id); if (!c) return notFound();
  const ss = S.sites.filter(s => s.customerId === id);
  const js = S.jobs.filter(j => j.customerId === id);
  const idLine = c.country === 'AU' ? `ABN ${esc(c.abn || 'not recorded')}` : `NZBN ${esc(c.nzbn || 'not recorded')}`;
  return head(c.name, `${esc(c.industry)} · ${c.country === 'AU' ? 'Australia' : 'New Zealand'} · ${idLine}`, btn('new-site', '+ Site', 'primary', `data-id="${c.id}"`) + btn('new-job', '+ Inspection job', '', `data-customer="${c.id}"`) + (c.country === 'AU' ? btn('abn-check', 'Check ABN', '', `data-id="${c.id}"`) : ''), '<a href="#/customers">Customers</a> /') +
  `<div class="grid g2"><div class="card"><h3>Sites</h3><ul class="list">${ss.map(s => `<li><span><a href="#/site/${s.id}">${esc(s.name)}</a><br><span class="small muted">${esc(s.address)}</span></span>${tag('due ' + fmtDate(s.nextDue), daysUntil(s.nextDue) <= 42 ? 'amber' : 'grey')}</li>`).join('') || '<li class="muted">No sites yet.</li>'}</ul></div>
  <div class="card"><h3>Contacts</h3><ul class="list">${c.contacts.map(p => `<li><span><b>${esc(p.name)}</b> · ${esc(p.role)}<br><span class="small muted">${esc(p.email)} · ${esc(p.phone)}</span></span></li>`).join('')}</ul></div></div>
  <div class="card mt"><h3>Jobs</h3>${jobsTable(js)}</div>`;
};

V.site = id => {
  const s = site(id); if (!s) return notFound();
  const c = customer(s.customerId);
  const as = S.assets.filter(a => a.siteId === id);
  const runs = [...new Set(as.map(a => a.run))];
  return head(s.name, `${esc(s.address)} · last inspected ${fmtDate(s.lastInspected)} · next due ${fmtDate(s.nextDue)}`, btn('new-job', '+ Inspection job', 'primary', `data-customer="${c.id}" data-site="${s.id}"`) + btn('add-run', '+ Rack run', '', `data-id="${s.id}"`) + btn('print-tags', 'QR tag sheet', '', `data-id="${s.id}"`), `<a href="#/customers">Customers</a> / <a href="#/customer/${c.id}">${esc(c.name)}</a> /`) +
  `<div class="card"><h3>Rack asset register <small>site → run → bay. Click a bay for its history.</small></h3>${runs.map(r => `<div><b>${esc(r)}</b> <span class="small muted">${as.filter(a => a.run === r).length} bays</span><div class="bays">${as.filter(a => a.run === r).map(a => `<a class="bay ${a.status}" href="#/asset/${a.id}">Bay ${a.bay}<br><span class="muted">${a.levels} levels</span></a>`).join('')}</div></div>`).join('')}</div>
  <div class="card mt"><h3>Inspection and repair history</h3>${jobsTable(S.jobs.filter(j => j.siteId === id))}</div>`;
};

V.assets = () => {
  const q = (V.assets.q || '').toLowerCase();
  const list = S.assets.filter(a => !q || a.id.toLowerCase().includes(q) || site(a.siteId).name.toLowerCase().includes(q) || a.status.includes(q));
  return head('Rack asset register', 'Every bay has a QR-ready ID that carries findings from one annual inspection to the next.', `<input class="btn" style="font-weight:400" id="asset-search" placeholder="Search ID, site or status" value="${esc(V.assets.q || '')}">`) +
  `<div class="grid g4" style="margin-bottom:16px">${['green', 'amber', 'red'].map(st => `<div class="card kpi"><span><span class="dot ${st}"></span>${st}</span><b>${S.assets.filter(a => a.status === st).length}</b></div>`).join('')}<div class="card kpi"><span>Sites</span><b>${S.sites.length}</b></div></div>
  <div class="table-wrap"><table><thead><tr><th>Asset ID</th><th>Site</th><th>Run / bay</th><th>Make</th><th>Rated load</th><th>Status</th></tr></thead><tbody>${list.slice(0, 200).map(a => `<tr class="click" data-act="nav" data-to="#/asset/${a.id}"><td><code>${esc(a.id)}</code></td><td>${esc(site(a.siteId).name)}</td><td>${esc(a.run)} / ${a.bay}</td><td>${esc(a.manufacturer)}</td><td>${esc(a.ratedLoad)}</td><td>${riskTag(a.status)}</td></tr>`).join('')}</tbody></table></div>${list.length > 200 ? `<p class="small muted">Showing 200 of ${list.length}.</p>` : ''}`;
};

V.asset = id => {
  const a = asset(id); if (!a) return notFound();
  const s = site(a.siteId);
  const fs = S.jobs.flatMap(j => j.findings.filter(f => f.assetId === id).map(f => ({ j, f })));
  return head(a.id, `${esc(s.name)} · ${esc(a.run)}, bay ${a.bay} · ${riskTag(a.status)}`, '', `<a href="#/assets">Asset register</a> / <a href="#/site/${s.id}">${esc(s.name)}</a> /`) +
  `<div class="grid g2"><div class="card"><h3>Bay details</h3><div class="flex" style="align-items:flex-start;gap:20px">${qr(a.id)}<dl class="kv"><dt>Manufacturer</dt><dd>${esc(a.manufacturer)}</dd><dt>Levels</dt><dd>${a.levels}</dd><dt>Beam</dt><dd>${esc(a.beam)}</dd><dt>Rated load sign</dt><dd>${esc(a.ratedLoad)}</dd><dt>QR scan opens</dt><dd class="small">${esc(location.origin)}/playground/#/asset/${esc(a.id)}</dd></dl></div></div>
  <div class="card"><h3>Finding history</h3><ul class="list">${[...a.history.map(h => ({ at: h.at, risk: h.status, text: h.note, ref: 'Imported' })), ...fs.map(({ j, f }) => ({ at: j.booking?.at, risk: f.risk, text: f.description + (f.action ? ` · repair ${f.action}` : ''), ref: j.id }))].map(h => `<li><span>${riskTag(h.risk)} ${esc(h.text)}<br><span class="small muted">${fmtDate(h.at)} · ${h.ref.startsWith('J-') ? `<a href="#/job/${h.ref}">${h.ref}</a>` : esc(h.ref)}</span></span></li>`).join('') || '<li class="muted">No findings recorded for this bay yet.</li>'}</ul></div></div>`;
};

function jobsTable(js) {
  if (!js.length) return '<div class="empty">No jobs yet.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Job</th><th>Type</th><th>Customer / site</th><th>Stage</th><th>Booked</th><th>Value</th></tr></thead><tbody>${js.map(j => `<tr class="click" data-act="nav" data-to="#/job/${j.id}"><td><b>${j.id}</b></td><td>${j.type}</td><td>${esc(customer(j.customerId).name)}<br><span class="small muted">${esc(site(j.siteId).name)}</span></td><td>${tag(j.stage, stageCls(j.stage))}</td><td>${fmtDateTime(visitAt(j))}</td><td>${money(j.type === 'repair' ? sum(j.lines || [], l => l.cents) : jobTotal(j))}</td></tr>`).join('')}</tbody></table></div>`;
}

// ---------- jobs board (DS-05): filter pills with counts, stage columns, board/list switch remembered ----------
const JOB_COLS = [
  ['enquiry', 'Enquiry', 'inspection', ['enquiry']], ['quoted', 'Quoted', 'inspection', ['quoted']], ['booked', 'Booked', 'inspection', ['booked']],
  ['review', 'Review', 'inspection', ['review']], ['done', 'Approved / invoiced', 'inspection', ['approved', 'invoiced']],
  ['r-quote', 'Repair quote', 'repair', ['draft', 'quoted']], ['r-approved', 'Customer approved', 'repair', ['customer approved']],
  ['r-scheduled', 'Repair scheduled', 'repair', ['scheduled']], ['r-done', 'Repaired / invoiced', 'repair', ['completed', 'invoiced']],
];
const JOB_FILTERS = [
  ['all', 'All jobs', () => true], ['inspection', 'Inspections', j => j.type === 'inspection'], ['repair', 'Repairs', j => j.type === 'repair'],
  ['action', 'Needs action', j => ['enquiry', 'review', 'draft', 'customer approved'].includes(j.stage) || (j.type === 'repair' && j.stage === 'completed') || (j.stage === 'approved' && !j.invoice)],
  ['late', 'Delayed', j => jobStatus(j)[1] === 'red'],
];
const jobsViewKey = () => `rackvant-jobs-view:${role}`;
function jobPriority(j) {
  if (jobStatus(j)[1] === 'red' || j.findings?.some(f => f.risk === 'red' && f.action !== 'repaired') || (j.type === 'repair' && (j.lines || []).some(l => /^Urgent/.test(l.text)))) return ['High', 'red'];
  const d = bookedDay(j);
  if (j.findings?.some(f => f.risk === 'amber') || (d && daysUntil(d) <= 2 && !isDone(j))) return ['Medium', 'amber'];
  return ['Low', 'grey'];
}
function jobProgress(j) {
  if (j.type !== 'inspection' || j.stage !== 'booked') return null;
  const steps = [!!j.acknowledgement, j.findings.length > 0, j.findings.length > 0 && j.findings.every(f => f.photo), j.findings.every(f => f.risk !== 'red' || f.notice)];
  return Math.round(steps.filter(Boolean).length / steps.length * 100);
}
const jobNext = j => quoteDeclined(j) ? 'Quote declined' : j.type === 'repair'
  ? ({ draft: 'Quote not sent yet', quoted: 'Awaiting customer approval', 'customer approved': 'Assign a subcontractor', scheduled: `Booked ${fmtDate(bookedDay(j))}`, completed: 'Ready to invoice', invoiced: j.invoice?.state === 'PAID' ? 'Paid in Xero' : 'Invoice in Xero' })[j.stage] || ''
  : ({ enquiry: 'Needs a quote', quoted: 'Awaiting booking', booked: j.acknowledgement ? `${j.findings.length} finding${j.findings.length === 1 ? '' : 's'} captured` : 'Site reply needed', review: 'Awaiting approval', approved: 'Ready to invoice', invoiced: j.invoice?.state === 'PAID' ? 'Paid in Xero' : 'Invoice in Xero' })[j.stage] || '';
function jobCard(j) {
  const [pri, ptone] = jobPriority(j), prog = jobProgress(j), s = site(j.siteId), c = customer(j.customerId), d = bookedDay(j);
  const done = isDone(j) || (j.type === 'repair' && j.stage === 'completed');
  return `<a class="jb-card" href="#/job/${esc(j.id)}" data-job="${esc(j.id)}" data-stage="${esc(j.stage)}">${ui.idchip('#' + j.id)}<b class="jb-t">${esc(s?.name || 'Unknown site')}</b><span class="small muted jb-c">${esc(c?.name || '')}</span>
    <div class="jb-row">${ui.chip(j.type === 'repair' ? 'Repair' : /inspection/i.test(j.title) ? 'Inspection' : j.title)}<b class="jb-v">${jobValue(j) ? money(jobValue(j)) : '<span class="muted small">No quote</span>'}</b></div>
    ${prog != null ? `<div class="ds-bar jb-prog" title="${prog}% of site work captured"><i style="width:${prog}%"></i></div>` : ''}
    <div class="jb-meta">${ui.icon(done ? 'check' : 'clock', 14)}<span>${esc(jobNext(j))}</span></div>
    <div class="jb-meta">${ui.avatar(jobLead(j), '', 20)}<span>Lead: ${esc(jobLead(j))}</span></div>
    <div class="jb-row jb-foot"><span class="jb-meta">${ui.icon('calendar', 14)}<span>${d ? `Date: ${new Date(d + 'T00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}` : 'Not booked'}</span></span>${ui.status(pri, ptone)}</div></a>`;
}
V.jobs = () => {
  const visible = role === 'inspector' ? S.jobs.filter(j => j.type === 'inspection') : S.jobs;
  const fKey = JOB_FILTERS.some(f => f[0] === V.jobs.f) ? V.jobs.f : 'all';
  const filt = JOB_FILTERS.find(f => f[0] === fKey)[2];
  const list = visible.filter(filt);
  const view = localStorage.getItem(jobsViewKey()) === 'list' ? 'list' : 'board';
  const pills = ui.tabs(JOB_FILTERS.filter(([k]) => role !== 'inspector' || k !== 'repair').map(([key, label, fn]) => ({ key, label, count: visible.filter(fn).length })), fKey, 'jobs-filter');
  const seg = `<div class="seg" role="group" aria-label="Show jobs as">${[['board', 'columns', 'Board'], ['list', 'list', 'List']].map(([k, ic, l]) => `<button type="button" class="${view === k ? 'on' : ''}" data-act="jobs-view" data-view="${k}" aria-pressed="${view === k}" title="${l} view">${ui.icon(ic, 16)}<span class="sr-only">${l} view</span></button>`).join('')}</div>`;
  const types = new Set(list.map(j => j.type));
  const cols = JOB_COLS.filter(([, , type]) => (fKey === 'all' ? visible : list).some(j => j.type === type) || (fKey === type));
  const board = cols.length ? `<div class="jb-board">${cols.map(([key, label, , stages]) => { const items = list.filter(j => stages.includes(j.stage) && (j.type === JOB_COLS.find(c => c[0] === key)[2])).sort((a, b) => (visitAt(a) || '9').localeCompare(visitAt(b) || '9')); return `<section class="jb-col" data-col="${key}"><h3>${esc(label)} <span>(${items.length})</span></h3>${items.map(jobCard).join('') || '<p class="small muted jb-empty">Nothing here.</p>'}</section>`; }).join('')}</div>` : '<div class="empty">No jobs match this filter.</div>';
  const table = list.length ? `<div class="table-wrap"><table class="jb-table"><thead><tr><th>Job</th><th>Customer / site</th><th>Stage</th><th>Lead</th><th>Date</th><th>Value</th><th>Priority</th></tr></thead><tbody>${[...list].sort((a, b) => b.id.localeCompare(a.id)).map(j => { const [st, tone] = jobStatus(j), [pri, pt] = jobPriority(j); return `<tr class="click" data-act="nav" data-to="#/job/${esc(j.id)}" data-job="${esc(j.id)}"><td>${ui.idchip('#' + j.id)}<br><span class="small muted">${j.type}</span></td><td>${esc(customer(j.customerId)?.name || '')}<br><span class="small muted">${esc(site(j.siteId)?.name || '')}</span></td><td>${ui.status(st, tone)}</td><td>${esc(jobLead(j))}</td><td>${bookedDay(j) ? fmtDate(bookedDay(j)) : '—'}</td><td>${money(jobValue(j))}</td><td>${ui.status(pri, pt)}</td></tr>`; }).join('')}</tbody></table></div>` : '<div class="empty">No jobs match this filter.</div>';
  return ui.pageHead('Jobs', 'Track inspections and repairs from enquiry to paid invoice. Repair jobs come from amber and red findings.', isStaff() && role !== 'inspector' ? ui.primaryBtn('new-job', 'New inspection job') : '') +
    `<div class="jb-bar">${pills}<div class="flex"><span class="small muted">${list.length} job${list.length === 1 ? '' : 's'}${types.size ? '' : ''}</span>${seg}</div></div>` + (view === 'list' ? table : board);
};
V.field = () => {
  const mine = S.jobs.filter(j => j.type === 'inspection' && ['booked', 'review'].includes(j.stage));
  return head('My inspections', 'Field view for inspectors: today and upcoming site visits.') + (mine.length ? mine.map(j => `<div class="card" style="margin-bottom:12px"><div class="between"><div><b>${j.id} · ${esc(site(j.siteId).name)}</b><div class="small muted">${fmtVisits(j)} · ${esc(site(j.siteId).address)}</div></div><a class="btn primary" href="#/job/${j.id}">Open</a></div><div class="small mt">${j.acknowledgement ? '✓ Site reply recorded' : '✗ Site reply needed before findings'} · ${j.findings.length} findings · ${j.findings.filter(f => !f.photo).length} missing photos</div></div>`).join('') : '<div class="empty">No booked inspections.</div>');
};

const INSPECTION_STAGES = ['enquiry', 'quoted', 'booked', 'review', 'approved', 'invoiced'];
const REPAIR_STAGES = ['draft', 'quoted', 'customer approved', 'scheduled', 'completed', 'invoiced'];

V.job = id => {
  const j = job(id); if (!j) return notFound();
  const s = site(j.siteId), c = customer(j.customerId);
  const stages = j.type === 'repair' ? REPAIR_STAGES : INSPECTION_STAGES;
  const idx = stages.indexOf(j.stage);
  const steps = `<div class="steps">${stages.map((st, i) => `<span class="${i < idx ? 'done' : i === idx ? 'now' : ''}">${st}</span>`).join('')}</div>`;
  const crumbs = `<a href="#/jobs">Jobs</a> / <a href="#/customer/${c.id}">${esc(c.name)}</a> /`;
  if (j.type === 'repair') return repairView(j, s, c, steps, crumbs);
  const next = nextStep(j);
  const actionsHtml = [];
  const staff = role === 'owner' || role === 'office';
  if (j.stage === 'enquiry' && staff) actionsHtml.push(btn('job-quote', 'Draft quote (Xero)', 'primary', `data-id="${j.id}"`));
  if (j.stage === 'quoted' && staff) actionsHtml.push(quoteDeclined(j) ? btn('job-quote', 'Draft a revised quote (Xero)', 'primary', `data-id="${j.id}"`) : btn('job-book', 'Book inspection (Outlook)', 'primary', `data-id="${j.id}"`));
  if (j.stage === 'booked' && !j.acknowledgement) actionsHtml.push(btn('job-ack', 'Record site reply', 'primary', `data-id="${j.id}"`));
  // Once every finding has its photo and every red its client call, submitting is the next step, so it becomes the primary button.
  const readyToSubmit = j.findings.length && j.findings.every(f => f.photo) && j.findings.every(f => f.risk !== 'red' || f.notice);
  if (j.stage === 'booked' && j.acknowledgement) actionsHtml.push(btn('job-finding', '+ Finding', readyToSubmit ? '' : 'primary', `data-id="${j.id}"`), btn('job-submit', 'Submit for review', readyToSubmit ? 'primary' : '', `data-id="${j.id}"`));
  if (j.stage === 'review') actionsHtml.push(btn('job-approve', 'Approve report', 'primary', `data-id="${j.id}" ${staff ? '' : 'disabled title="Only the owner or office can approve"'}`), btn('job-return', 'Return to inspector', '', `data-id="${j.id}"`));
  if (j.stage === 'approved' && staff) actionsHtml.push(btn('job-invoice', 'Draft invoice (Xero)', 'primary', `data-id="${j.id}"`));
  if (invoiceOpen(j.invoice) && staff) actionsHtml.push(btn('job-paid', 'Simulate Xero payment', j.stage === 'invoiced' ? 'primary' : '', `data-id="${j.id}"`));
  if (['approved', 'invoiced'].includes(j.stage)) actionsHtml.push(btn('job-report', 'View report', '', `data-id="${j.id}"`));
  if (isStaff()) actionsHtml.push(btn('job-update', 'Team update', '', `data-id="${j.id}"`));
  const hold = (j.holdUps || []).filter(h => !h.resolvedAt);
  return head(`${j.id} · ${j.title}`, `${esc(s.name)} · ${esc(s.address)} · inspector ${esc(j.inspector)}`, actionsHtml.join(''), crumbs) + steps +
  `<div class="gate ${next.level}"><b>Next step</b><p>${esc(next.text)}</p></div>
  ${hold.map(h => `<div class="gate err"><b>Hold-up</b><p>${esc(h.note)} ${btn('resolve-hold', 'Resolve', 'small', `data-id="${j.id}" data-hold="${h.id}"`)}</p></div>`).join('')}
  <div class="grid g2">
    <div class="card"><h3>Quote ${j.quote ? `<small>${j.quote.id} · ${j.quote.state}</small>` : ''}</h3>${j.quote ? `<ul class="list">${j.quote.lines.map(l => `<li><span>${esc(l.text)}</span><b>${money(l.cents)}</b></li>`).join('')}<li><b>Total ex GST</b><b>${money(jobTotal(j))}</b></li></ul>` : '<p class="muted">No quote yet.</p>'}</div>
    <div class="card"><h3>Booking & site reply</h3><dl class="kv"><dt>Booked</dt><dd>${fmtVisits(j)}</dd><dt>Site contact</dt><dd>${esc(c.contacts[0]?.name)}</dd><dt>Written reply</dt><dd>${esc(j.acknowledgement?.reply || 'Not recorded. Findings are locked until the site confirms preparation in writing.')}</dd>${j.approval ? `<dt>Approved by</dt><dd>${esc(j.approval.by)} · ${fmtDateTime(j.approval.at)}</dd>` : ''}${j.invoice ? `<dt>Invoice</dt><dd>${j.invoice.id} · ${money(j.invoice.cents)} · ${tag(j.invoice.state, j.invoice.state === 'PAID' ? 'green' : 'blue')}</dd>` : ''}</dl></div>
  </div>
  <div class="card mt"><h3>Findings <small>green / amber / red, each with a photo; red needs a recorded client conversation</small></h3>
  ${j.findings.length ? `<div class="table-wrap"><table><thead><tr><th>Bay</th><th>Risk</th><th>Description</th><th>Photo</th><th>Red: client told</th><th>Repair</th></tr></thead><tbody>${j.findings.map(f => `<tr><td><a href="#/asset/${f.assetId}"><code>${esc(f.assetId)}</code></a></td><td>${riskTag(f.risk)}</td><td>${esc(f.description)}</td><td>${f.photo ? `<img class="photo" src="${esc(f.photo)}" alt="Finding photo">` : (j.stage === 'booked' ? btn('finding-photo', 'Add photo', 'small', `data-id="${j.id}" data-f="${f.id}"`) : '<span class="photo">none</span>')}</td><td>${f.risk === 'red' ? (f.notice ? `<span class="small">${esc(f.notice.text)}</span>` : (j.stage === 'booked' ? btn('finding-notice', 'Record call', 'small danger', `data-id="${j.id}" data-f="${f.id}"`) : 'missing')) : '<span class="muted">n/a</span>'}</td><td>${f.risk === 'green' ? '<span class="muted">monitor</span>' : f.action ? tag(f.action, f.action === 'repaired' ? 'green' : 'blue') : '<span class="muted">after approval</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No findings yet.</p>'}</div>
  <div class="grid g2 mt"><div class="card"><h3>Activity</h3><ul class="list feed">${[...j.activity].reverse().map(e => `<li>${esc(e.text)}<time>${fmtDateTime(e.at)} · ${esc(e.by)}</time></li>`).join('')}</ul>${isStaff() ? btn('hold', 'Record hold-up', 'small', `data-id="${j.id}"`) : ''}</div>
  <div class="card ai"><h3>Assistant <small>local guidance · AI drafts only, never approves</small></h3><pre>${esc(assistantFor(j))}</pre></div></div>`;
};

const quoteDeclined = j => j.type === 'inspection' && j.stage === 'quoted' && j.quote?.state === 'DECLINED';
function nextStep(j) {
  if (quoteDeclined(j)) return { level: 'warn', text: `The customer declined quote ${j.quote.id}${j.quote.declineReason ? ` (${j.quote.declineReason})` : ''}. Draft a revised quote, or they can still accept this one online.` };
  switch (j.stage) {
    case 'enquiry': return { level: '', text: 'Draft a quote. It goes to Xero as a draft, never sent automatically.' };
    case 'quoted': return { level: '', text: 'Book the inspection. A calendar event and a confirmation email draft are created in Outlook.' };
    case 'booked':
      if (!j.acknowledgement) return { level: 'warn', text: 'Record the site\'s written reply about preparation (aisles cleared, forklift traffic paused) before any findings.' };
      if (!j.findings.length) return { level: '', text: 'Capture findings bay by bay. Each finding needs a photo.' };
      if (j.findings.some(f => !f.photo)) return { level: 'warn', text: `${j.findings.filter(f => !f.photo).length} finding(s) still need a photo before the report can be submitted.` };
      if (j.findings.some(f => f.risk === 'red' && !f.notice)) return { level: 'err', text: 'Red finding: call the site contact, make sure the bay is offloaded and isolated, and record that conversation.' };
      return { level: '', text: 'Everything is captured. Submit the report for human review.' };
    case 'review': return { level: 'warn', text: 'A human (owner or office) must approve the report. The AI assistant and the inspector cannot.' };
    case 'approved': return { level: '', text: 'Draft the invoice in Xero. Amber and red findings are now corrective actions ready for a repair quote.' };
    case 'invoiced': return { level: '', text: j.invoice?.state === 'PAID' ? 'Paid. Next inspection is due in 12 months; the reminder is scheduled.' : 'Waiting for payment in Xero.' };
    default: return { level: '', text: '' };
  }
}
function assistantFor(j) {
  const f = j.findings;
  const lines = [`Status: ${j.stage}. ${f.length} findings (${f.filter(x => x.risk === 'red').length} red, ${f.filter(x => x.risk === 'amber').length} amber).`];
  lines.push(nextStep(j).text);
  if (['review', 'approved', 'invoiced'].includes(j.stage) && f.length) {
    lines.push('', 'Draft report summary (for human review):');
    lines.push(`Visual inspection of ${f.length} bay(s) at ${site(j.siteId).name}. ` +
      (f.some(x => x.risk === 'red') ? 'Red: offload immediately, exclude forklifts and repair before restocking. ' : '') +
      (f.some(x => x.risk === 'amber') ? 'Amber: offload and isolate, repair within about four weeks. ' : '') +
      'Green items to be monitored at the next inspection. This is a visual inspection record, not an engineering certification.');
  }
  return lines.join('\n');
}

function repairView(j, s, c, steps, crumbs) {
  const staff = role === 'owner' || role === 'office';
  const a = [];
  if (j.stage === 'draft' && staff) a.push(btn('repair-quote', 'Send repair quote to portal', 'primary', `data-id="${j.id}"`));
  if (j.stage === 'quoted') a.push(btn('repair-customer-approve', role === 'customer' ? 'Approve quote' : 'Simulate customer approval', 'primary', `data-id="${j.id}"`));
  if (j.stage === 'customer approved' && staff) a.push(btn('repair-assign', 'Assign subcontractor & book', 'primary', `data-id="${j.id}"`));
  if (j.stage === 'scheduled' && (staff || role === 'sub')) a.push(btn('repair-complete', 'Mark repair complete', 'primary', `data-id="${j.id}"`));
  if (j.stage === 'completed' && staff) a.push(btn('repair-invoice', 'Draft invoice (Xero)', 'primary', `data-id="${j.id}"`));
  if (invoiceOpen(j.invoice) && staff) a.push(btn('job-paid', 'Simulate Xero payment', j.stage === 'invoiced' ? 'primary' : '', `data-id="${j.id}"`));
  return head(`${j.id} · Repair job`, `${esc(s.name)} · from ${esc(j.sourceJob)}`, a.join(''), crumbs) + steps +
  `<div class="grid g2"><div class="card"><h3>Repair quote lines</h3><ul class="list">${j.lines.map(l => `<li><span>${esc(l.text)}</span><b>${money(l.cents)}</b></li>`).join('')}<li><b>Total ex GST</b><b>${money(sum(j.lines, l => l.cents))}</b></li></ul></div>
  <div class="card"><h3>Delivery</h3><dl class="kv"><dt>Subcontractor</dt><dd>${j.subcontractorId ? esc(sub(j.subcontractorId).name) : 'Not assigned'}</dd><dt>Booked</dt><dd>${fmtVisits(j)}</dd><dt>Customer approval</dt><dd>${j.customerApproval ? `${esc(j.customerApproval.by)} · ${fmtDateTime(j.customerApproval.at)}` : 'Waiting'}</dd>${j.invoice ? `<dt>Invoice</dt><dd>${j.invoice.id} · ${money(j.invoice.cents)} · ${tag(j.invoice.state, j.invoice.state === 'PAID' ? 'green' : 'blue')}</dd>` : ''}</dl></div></div>
  <div class="card mt"><h3>Activity</h3><ul class="list feed">${[...j.activity].reverse().map(e => `<li>${esc(e.text)}<time>${fmtDateTime(e.at)} · ${esc(e.by)}</time></li>`).join('')}</ul></div>`;
}

V.actions = () => {
  const list = actions();
  const open = list.filter(a => a.finding.action === 'open');
  return head('Corrective actions', 'Amber and red findings from approved reports. Group them into a repair quote; completing the repair closes them and turns the bay green.', btn('repair-from-actions', 'Create repair quote from selected', 'primary')) +
  (list.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Bay</th><th>Site</th><th>Risk</th><th>Finding</th><th>From</th><th>Status</th></tr></thead><tbody>${list.map(a => `<tr><td>${a.finding.action === 'open' ? `<input type="checkbox" class="act-pick" value="${a.job.id}|${a.finding.id}" aria-label="Select ${esc(a.asset.id)}">` : ''}</td><td><a href="#/asset/${a.asset.id}"><code>${esc(a.asset.id)}</code></a></td><td>${esc(a.site.name)}</td><td>${riskTag(a.finding.risk)}</td><td>${esc(a.finding.description)}</td><td><a href="#/job/${a.job.id}">${a.job.id}</a></td><td>${tag(a.finding.action, a.finding.action === 'repaired' ? 'green' : a.finding.action === 'open' ? (a.finding.risk === 'red' ? 'red' : 'amber') : 'blue')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No corrective actions yet. Approve a report with amber or red findings.</div>') +
  `<p class="small muted mt">${open.length} open. Pick actions from one site at a time.</p>`;
};

V.calendar = () => {
  const base = V.calendar.month || today().slice(0, 7);
  const [y, m] = base.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const evs = [
    ...S.jobs.flatMap(j => visits(j).map(v => [j, v])).map(([j, v]) => ({ d: v.date, text: `${v.start} ${j.type === 'repair' ? 'Repair' : 'Inspect'}: ${site(j.siteId).name}`, cls: j.type === 'repair' ? 'repair' : '', to: `#/job/${j.id}` })),
    ...S.sites.map(s => ({ d: s.nextDue, text: `Due: ${s.name}`, cls: 'due', to: `#/site/${s.id}` })),
  ];
  let cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="head">${d}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    cells += `<div class="${d.getMonth() !== m - 1 ? 'out' : ''} ${key === today() ? 'today' : ''}">${d.getDate()}${evs.filter(e => e.d === key).map(e => `<a class="ev ${e.cls}" href="${e.to}">${esc(e.text)}</a>`).join('')}</div>`;
  }
  const label = first.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
  return head(`Calendar · ${label}`, 'Shared inspections calendar (simulated Microsoft 365). Blue: inspections, green: repairs, amber: re-inspection due dates.', btn('cal-move', '‹ Prev', '', 'data-d="-1"') + btn('cal-move', 'Today', '', 'data-d="0"') + btn('cal-move', 'Next ›', '', 'data-d="1"')) + `<div class="cal">${cells}</div>`;
};

V.reminders = () => {
  const list = [...S.sites].sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  return head('Re-inspections', 'AS 4084.2 expects a formal inspection at least every 12 months. Sites due within six weeks get a reminder.') +
  `<div class="table-wrap"><table><thead><tr><th>Site</th><th>Customer</th><th>Last inspected</th><th>Next due</th><th>Status</th><th></th></tr></thead><tbody>${list.map(s => { const d = daysUntil(s.nextDue); const open = S.jobs.some(j => j.siteId === s.id && j.type === 'inspection' && !['approved', 'invoiced'].includes(j.stage)); return `<tr><td><a href="#/site/${s.id}">${esc(s.name)}</a></td><td>${esc(customer(s.customerId).name)}</td><td>${fmtDate(s.lastInspected)}</td><td>${fmtDate(s.nextDue)}</td><td>${tag(d < 0 ? `${-d} d overdue` : `${d} d`, d < 0 ? 'red' : d <= 42 ? 'amber' : 'grey')}</td><td class="actions">${d <= 42 ? btn('remind', 'Send reminder', 'small', `data-id="${s.id}"`) : ''}${!open ? btn('new-job', 'Create job', 'small', `data-customer="${s.customerId}" data-site="${s.id}"`) : '<span class="small muted">job open</span>'}</td></tr>`; }).join('')}</tbody></table></div>`;
};

V.subcontractors = () => head('Subcontractors', 'Insured repair and install partners. A subcontractor with expired insurance cannot be assigned.', btn('new-sub', '+ Subcontractor', 'primary')) +
  `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Trade</th><th>Regions</th><th>Insurance expiry</th><th>Competence evidence</th><th>Rating</th><th></th></tr></thead><tbody>${S.subcontractors.map(s => { const d = daysUntil(s.insuranceExpiry); return `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.trade)}</td><td>${esc(s.regions)}</td><td>${fmtDate(s.insuranceExpiry)} ${tag(d < 0 ? 'expired' : d < 30 ? `${d} d left` : 'valid', d < 0 ? 'red' : d < 30 ? 'amber' : 'green')}</td><td class="small">${esc(s.competence)}</td><td>${s.rating}</td><td>${btn('renew-sub', 'Record new certificate', 'small', `data-id="${s.id}"`)}</td></tr>`; }).join('')}</tbody></table></div>`;

V.outbox = () => {
  const ch = V.outbox.ch || 'All';
  const list = S.outbox.filter(o => ch === 'All' || o.channel === ch);
  return head('Outbox', 'Everything the CRM would send to Outlook, Xero, Slack or SMS. In the sandbox nothing leaves your browser.', ['All', 'Outlook', 'Xero', 'Slack', 'SMS'].map(c => btn('outbox-filter', c, c === ch ? 'primary' : '', `data-ch="${c}"`)).join('')) +
  (list.map(o => `<div class="msg"><header><span><span class="channel" style="color:${{ Outlook: '#0f6cbd', Xero: '#13b5ea', Slack: '#611f69', SMS: '#1d7a46' }[o.channel] || '#333'}">${esc(o.channel)} · ${esc(o.kind)}</span><br><b>${esc(o.subject)}</b><br><span class="small muted">To ${esc(o.to)}</span></span><span class="small muted" style="text-align:right">${fmtDateTime(o.at)}<br>${tag(o.status, 'grey')}${o.ref ? `<br><a href="${o.ref.startsWith('J-') ? '#/job/' : o.ref.startsWith('L-') ? '#/lead/' : '#/site/'}${o.ref}">${o.ref}</a>` : ''}</span></header><pre>${esc(o.body)}</pre></div>`).join('') || '<div class="empty">Nothing here yet.</div>');
};

V.integrations = () => {
  const n = ch => S.outbox.filter(o => o.channel === ch).length;
  const cards = [
    ['Website enquiry form', 'Phase 1', 'Live in the sandbox', 'green', 'The sandbox website\'s form drops leads straight into this CRM. In production it posts to /api/enquiry with Turnstile and Resend.', '<a class="btn small" href="/request-quote/">Try the form</a>'],
    ['Microsoft 365 (Outlook mail + calendar)', 'Phase 1', 'Simulated', 'blue', `Quote and report emails as drafts; bookings in a shared calendar. ${n('Outlook')} items in the outbox.`, '<a class="btn small" href="#/outbox">See drafts</a>'],
    ['Xero', 'Phase 1', 'Simulated', 'blue', `Quote and invoice drafts, payment status back. Use the Xero Demo Company for the first real test. ${n('Xero')} items in the outbox.`, '<a class="btn small" href="#/outbox">See Xero items</a>'],
    ['Anthropic (BYOK)', 'Phase 1', 'Local rules only', 'grey', 'RACKVANT\'s own key, stored server-side, with a usage cap. The playground uses local rules; the Lucas server in sandbox/lucas can verify a real key.', '<a class="btn small" href="#/assistant">Open assistant</a>'],
    ['Cloudflare Turnstile + Resend', 'Phase 1', 'Off in sandbox', 'grey', 'Spam check and outbound mail for the website. Needs live keys and a verified sender domain.', ''],
    ['ABN Lookup', 'Phase 2', 'Checksum only', 'blue', 'Checks the ABN checksum locally. The real service needs a registered GUID.', ''],
    ['SMS (Twilio or MessageMedia)', 'Phase 2', 'Simulated', 'blue', `Booking reminders and red-finding alerts. ${n('SMS')} items in the outbox.`, ''],
    ['Payments', 'Phase 2', 'Simulated via Xero', 'blue', 'Use "Simulate Xero payment" on an invoiced job.', ''],
    ['QR asset tags', 'Phase 2', 'Preview', 'green', 'Every bay has an ID and a tag preview; a scan opens its history.', '<a class="btn small" href="#/assets">Asset register</a>'],
    ['Slack', 'Phase 3', 'Simulated', 'blue', `Internal job updates. ${n('Slack')} posts in the outbox.`, ''],
    ['Composio', 'Phase 3', 'Not connected', 'grey', 'One gateway for Slack, Outlook and Xero calls. The Lucas server can check its catalogue with a test key.', ''],
  ];
  return head('Connections', 'What the CRM connects to, and how each behaves in this sandbox.') + `<div class="grid g3">${cards.map(([t, ph, st, cls, d, a]) => `<div class="card"><h3>${esc(t)} ${tag(ph, 'grey')}</h3>${tag(st, cls)}<p class="small muted" style="margin:10px 0">${esc(d)}</p>${a}</div>`).join('')}</div>`;
};

V.assistant = () => {
  const reviewQ = S.jobs.filter(j => j.stage === 'review');
  const lines = [
    `Good ${new Date().getHours() < 12 ? 'morning' : 'afternoon'}. Here's what needs attention:`,
    `• ${S.leads.filter(l => l.stage === 'new').length} new lead(s) to contact.`,
    `• ${reviewQ.length} report(s) waiting for human approval${reviewQ.length ? ': ' + reviewQ.map(j => j.id).join(', ') : ''}.`,
    `• ${actions().filter(a => a.finding.action === 'open' && a.finding.risk === 'red').length} open red corrective action(s); quote the repair this week.`,
    `• ${S.sites.filter(s => daysUntil(s.nextDue) <= 42).length} site(s) due for re-inspection within six weeks.`,
    `• ${S.subcontractors.filter(s => daysUntil(s.insuranceExpiry) < 30).length} subcontractor insurance certificate(s) expiring or expired.`,
    '', 'Rules I follow: I draft, I never approve, classify or send. Green/amber/red is the inspector\'s call, and a human signs off every report.',
  ];
  return head('AI assistant', 'Daily briefing and drafting help. In production this runs on RACKVANT\'s own Anthropic key (BYOK).') + `<div class="card ai"><pre>${esc(lines.join('\n'))}</pre></div>`;
};

V.portal = () => {
  const cid = role === 'customer' ? ROLES.customer.customerId : (V.portal.cid || 'C-001');
  const c = customer(cid);
  const ss = S.sites.filter(s => s.customerId === cid);
  const js = S.jobs.filter(j => j.customerId === cid);
  const reports = js.filter(j => j.type === 'inspection' && ['approved', 'invoiced'].includes(j.stage));
  const quotes = js.filter(j => j.type === 'repair' && j.stage === 'quoted');
  const picker = role === 'customer' ? '' : `<label class="small" for="portal-cust">Preview portal for </label><select id="portal-cust" class="btn">${S.customers.map(x => `<option value="${x.id}" ${x.id === cid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
  return head('Customer portal', role === 'customer' ? 'What Harbourline sees when they log in.' : 'Preview what a customer sees.', picker) +
  `<div class="portal"><div class="portal-top"><b>RACKVANT · ${esc(c.name)}</b><span class="small">${esc(c.contacts[0]?.name)}</span></div><div class="portal-body">
    ${quotes.length ? `<div class="gate"><b>Repair quote${quotes.length > 1 ? 's' : ''} waiting for your approval</b>${quotes.map(q => `<p>${q.id} · ${esc(site(q.siteId).name)} · ${money(sum(q.lines, l => l.cents))} ex GST ${btn('repair-customer-approve', 'Approve', 'small primary', `data-id="${q.id}"`)}</p>`).join('')}</div>` : ''}
    <div class="grid g2"><div><h3>Your sites</h3><ul class="list">${ss.map(s => { const as = S.assets.filter(a => a.siteId === s.id); return `<li><span><b>${esc(s.name)}</b><br><span class="small muted">Next inspection due ${fmtDate(s.nextDue)}</span></span><span class="small"><span class="dot green"></span>${as.filter(a => a.status === 'green').length} <span class="dot amber"></span>${as.filter(a => a.status === 'amber').length} <span class="dot red"></span>${as.filter(a => a.status === 'red').length}</span></li>`; }).join('')}</ul>${btn('portal-damage', 'Report new damage', '', `data-id="${cid}"`)}</div>
    <div><h3>Reports</h3><ul class="list">${reports.map(r => `<li><span>${r.id} · ${esc(site(r.siteId).name)}<br><span class="small muted">Approved ${fmtDate(r.approval.at)}</span></span>${btn('job-report', 'View', 'small', `data-id="${r.id}"`)}</li>`).join('') || '<li class="muted">No approved reports yet.</li>'}</ul>
    <h3 class="mt">Invoices</h3><ul class="list">${js.filter(j => j.invoice).map(j => `<li><span>${j.invoice.id}</span><span>${money(j.invoice.cents)} ${tag(j.invoice.state, j.invoice.state === 'PAID' ? 'green' : 'blue')}</span></li>`).join('') || '<li class="muted">None.</li>'}</ul></div></div>
  </div></div>`;
};

V.subportal = () => {
  const sid = role === 'sub' ? ROLES.sub.subId : (V.subportal.sid || 'SC-01');
  const s = sub(sid);
  const js = S.jobs.filter(j => j.type === 'repair' && j.subcontractorId === sid);
  const picker = role === 'sub' ? '' : `<label class="small" for="sub-pick">Preview portal for </label><select id="sub-pick" class="btn">${S.subcontractors.map(x => `<option value="${x.id}" ${x.id === sid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
  return head('Subcontractor portal', `${esc(s.name)} · insurance ${daysUntil(s.insuranceExpiry) < 0 ? 'EXPIRED' : 'valid to ' + fmtDate(s.insuranceExpiry)}`, picker) +
    (js.length ? jobsTable(js) : '<div class="empty">No repair jobs assigned yet. Create one from Corrective actions and assign it.</div>');
};

V.sandbox = () => head('Sandbox controls', 'This playground keeps everything in your browser. Reset it any time.') +
  `<div class="grid g3">
   <div class="card"><h3>Start again</h3><p class="small muted">Wipes your changes and reloads the sample business.</p>${btn('reset', 'Reset sample data', 'danger')}</div>
   <div class="card"><h3>Save or share a scenario</h3><p class="small muted">Download the current sandbox as a file, or load one.</p><div class="actions">${btn('export', 'Download JSON')}<label class="btn" for="import-file">Load JSON</label><input id="import-file" type="file" accept="application/json" hidden></div></div>
   <div class="card"><h3>What's in here</h3><ul class="list small"><li>Customers<b>${S.customers.length}</b></li><li>Sites<b>${S.sites.length}</b></li><li>Rack bays<b>${S.assets.length}</b></li><li>Jobs<b>${S.jobs.length}</b></li><li>Leads<b>${S.leads.length}</b></li><li>Outbox items<b>${S.outbox.length}</b></li></ul></div>
  </div>
  <div class="card mt"><h3>Try this walkthrough</h3><ol class="small" style="line-height:2;margin:0;padding-left:18px">
    <li>Open the <a href="/request-quote/">website contact page</a>, fill in the form and press send. Come back to <a href="#/leads">Leads</a>.</li>
    <li>Open the new lead and <b>Convert to customer + job</b>, then draft a quote and book it.</li>
    <li>Switch "Playing as" to <b>Jordan (inspector)</b>: record the site reply, add findings (try a red one), add photos, record the call, submit.</li>
    <li>Switch back to <b>Mario (owner)</b> and approve the report on <a href="#/jobs">Jobs</a>. Then draft the invoice and simulate payment.</li>
    <li>Go to <a href="#/actions">Corrective actions</a>, tick the amber/red items and create a repair quote.</li>
    <li>Switch to <b>Priya @ Harbourline (customer)</b> to approve it in the portal (or simulate approval), assign Steelfix and complete the repair. Watch the bays turn green.</li>
  </ol></div>`;

function notFound() { return head('Not found', 'That record does not exist in this sandbox. It may have been reset.'); }

// ---------- actions ----------
const A = {};
A.nav = el => { location.hash = el.dataset.to; };
A['dash-sort'] = () => { const i = DASH_SORTS.findIndex(x => x[0] === V.dashboard.sort); V.dashboard.sort = DASH_SORTS[(i + 1) % DASH_SORTS.length][0]; render(); };
A['jobs-filter'] = el => { V.jobs.f = el.dataset.tab; render(); };
A['jobs-view'] = el => { localStorage.setItem(jobsViewKey(), el.dataset.view === 'list' ? 'list' : 'board'); render(); };
A.goto = el => { location.href = el.dataset.to; };
A['open-lead'] = el => { location.hash = `#/lead/${el.dataset.id}`; };
A['new-lead'] = () => modal('New lead', field('company', 'Company') + `<div class="row">${field('name', 'Contact name')}${field('email', 'Email', { type: 'email' })}</div>` + field('location', 'Site location', { hint: 'e.g. Geelong VIC 3220, Australia' }) + field('service', 'Service', { options: ['Racking inspection', 'Warehouse racking audit', 'Inspection records and reporting', 'Repair or install'] }) + field('message', 'Notes', { type: 'textarea', required: false }) + field('source', 'Source', { options: ['Phone', 'Referral', 'Email', 'Trade show'] }), 'Add lead', v => {
  const l = { id: next('lead', 'L-'), ...v, phone: '', size: '', timing: '', stage: 'new', createdAt: new Date().toISOString() };
  S.leads.unshift(l); log(`Lead added: ${l.company}`, l.id); emit('lead:new', { lead: l }); location.hash = `#/lead/${l.id}`;
});
A['lead-stage'] = el => {
  const l = lead(el.dataset.id);
  if (l.stage === 'won') return toast(`${l.company} is already a customer, so the enquiry stays won.`);
  if (el.dataset.stage === 'lost') return modal('Mark lead lost', field('reason', 'Reason'), 'Mark lost', v => { l.stage = 'lost'; l.lostReason = v.reason; log(`Lead lost: ${l.company}`, l.id); });
  if (el.dataset.stage === 'quoted') return modal('Indicative quote', field('amount', 'Amount ex GST (AUD)', { type: 'number', attrs: 'min="1" step="1"' }), 'Save', v => { l.stage = 'quoted'; l.quoteCents = Math.round(Number(v.amount) * 100); send('Xero', 'Quote draft', l.company, `Indicative quote for ${l.company}`, `Racking inspection: ${money(l.quoteCents)} ex GST`, l.id); log(`Lead quoted: ${l.company}`, l.id); });
  l.stage = el.dataset.stage; log(`Lead ${l.stage}: ${l.company}`, l.id); save(); render();
};
A['lead-email'] = el => {
  const l = lead(el.dataset.id);
  modal('Reply draft (Outlook)', field('subject', 'Subject', { value: 'Your racking inspection enquiry' }) + field('body', 'Message', { type: 'textarea', value: `Hi ${l.name},\n\nThanks for your enquiry about ${l.service.toLowerCase()} at ${l.location}. To quote accurately, could you confirm the approximate number of bays and a good time for site access?\n\nKind regards,\nRACKVANT` }), 'Save draft', v => {
    send('Outlook', 'Email draft', l.email, v.subject, v.body, l.id, 'Draft (not sent)');
    if (l.stage === 'new') l.stage = 'contacted';
    log(`Reply drafted to ${l.company}`, l.id); toast('Draft saved to the Outlook outbox. Nothing was sent.');
  });
};
A['convert-lead'] = el => {
  const l = lead(el.dataset.id);
  if (l.stage === 'won') return toast(`${l.company} is already a customer.`);
  if (l.customerId) return wrap(() => { // an existing customer reporting damage: open a job at their site, never a second customer
    const s = S.sites.find(x => x.id === l.siteId) || S.sites.find(x => x.customerId === l.customerId && x.name === l.size);
    rule(s, 'Open the customer and start a job from the right site.');
    const j = createJob(l.customerId, s.id); j.title = 'Damage inspection';
    l.stage = 'won'; log(`Damage report from ${l.company}: job ${j.id} created at ${s.name}`, j.id);
    location.hash = `#/job/${j.id}`;
  });
  const nz = /new zealand|\bnz\b/i.test(l.location);
  modal('Convert to customer + inspection job', field('cname', 'Customer name', { value: l.company }) + `<div class="row">${field('country', 'Country', { options: [['AU', 'Australia'], ['NZ', 'New Zealand']], value: nz ? 'NZ' : 'AU' })}${field('abn', nz ? 'NZBN (optional)' : 'ABN (optional)', { required: false })}</div>` + field('sname', 'Site name', { value: l.location.split(',')[0] + ' site' }) + field('address', 'Site address', { value: l.location }) + `<div class="row">${field('runs', 'Rack runs', { type: 'number', value: 2, attrs: 'min="1" max="12"' })}${field('bays', 'Bays per run', { type: 'number', value: 6, attrs: 'min="1" max="40"' })}</div>`, 'Create', v => {
    const c = { id: next('customer', 'C-00'), name: v.cname, abn: v.country === 'AU' ? v.abn : '', nzbn: v.country === 'NZ' ? v.abn : '', country: v.country, industry: 'Not recorded', contacts: [{ name: l.name, role: 'Enquirer', email: l.email, phone: l.phone }] };
    S.customers.push(c);
    const s = createSite(c.id, v.sname, v.address, v.country, Number(v.runs), Number(v.bays));
    const j = createJob(c.id, s.id);
    l.stage = 'won'; l.customerId = c.id;
    log(`Lead won: ${c.name}. Customer, site (${Number(v.runs) * Number(v.bays)} bays) and job ${j.id} created`, j.id);
    location.hash = `#/job/${j.id}`;
  });
};
function createSite(customerId, name, address, country, runs, bays) {
  const id = next('site', 'S-00');
  const code = (name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'SIT') + id.slice(4); // the whole site number: its last digit alone gave two sites the same bay tags
  const s = { id, customerId, name, address, region: '', country, code, lastInspected: null, nextDue: addDays(today(), 28) };
  S.sites.push(s);
  for (let r = 1; r <= runs; r++) for (let b = 1; b <= bays; b++) S.assets.push({ id: `RV-${code}-R${String(r).padStart(2, '0')}-B${String(b).padStart(2, '0')}`, siteId: id, run: `Run ${String.fromCharCode(64 + r)}`, bay: b, levels: 4, manufacturer: 'Unknown', ratedLoad: 'Not recorded', beam: 'Not recorded', status: 'unknown', history: [] });
  return s;
}
function createJob(customerId, siteId) {
  const j = { id: next('job', 'J-'), type: 'inspection', title: 'Racking inspection', customerId, siteId, stage: 'enquiry', inspector: 'Jordan (inspector)', quote: null, booking: null, acknowledgement: null, findings: [], approval: null, invoice: null, activity: [] };
  j.activity.push({ at: new Date().toISOString(), text: 'Job created', by: who().label });
  S.jobs.push(j);
  return j;
}
A['new-customer'] = () => modal('New customer', field('name', 'Customer name') + `<div class="row">${field('country', 'Country', { options: [['AU', 'Australia'], ['NZ', 'New Zealand']] })}${field('abn', 'ABN / NZBN', { required: false })}</div>` + field('industry', 'Industry', { required: false }) + `<div class="row">${field('contact', 'Main contact')}${field('email', 'Email', { type: 'email' })}</div>`, 'Create', v => {
  const c = { id: next('customer', 'C-00'), name: v.name, country: v.country, abn: v.country === 'AU' ? v.abn : '', nzbn: v.country === 'NZ' ? v.abn : '', industry: v.industry || 'Not recorded', contacts: [{ name: v.contact, role: 'Main contact', email: v.email, phone: '' }] };
  S.customers.push(c); log(`Customer added: ${c.name}`); location.hash = `#/customer/${c.id}`;
});
A['new-site'] = el => modal('New site', field('name', 'Site name') + field('address', 'Address') + `<div class="row">${field('runs', 'Rack runs', { type: 'number', value: 3, attrs: 'min="1" max="12"' })}${field('bays', 'Bays per run', { type: 'number', value: 6, attrs: 'min="1" max="40"' })}</div>`, 'Create site', v => {
  const c = customer(el.dataset.id);
  const s = createSite(c.id, v.name, v.address, c.country, Number(v.runs), Number(v.bays)); log(`Site added: ${s.name}`); location.hash = `#/site/${s.id}`;
});
A['add-run'] = el => modal('Add rack run', field('bays', 'Number of bays', { type: 'number', value: 6, attrs: 'min="1" max="40"' }) + field('make', 'Manufacturer', { options: ['Dexion', 'Colby', 'Apex', 'Schaefer', 'Unknown'] }), 'Add', v => {
  const s = site(el.dataset.id);
  const runs = new Set(S.assets.filter(a => a.siteId === s.id).map(a => a.run)).size + 1;
  for (let b = 1; b <= Number(v.bays); b++) S.assets.push({ id: `RV-${s.code}-R${String(runs).padStart(2, '0')}-B${String(b).padStart(2, '0')}`, siteId: s.id, run: `Run ${String.fromCharCode(64 + runs)}`, bay: b, levels: 4, manufacturer: v.make, ratedLoad: 'Not recorded', beam: 'Not recorded', status: 'unknown', history: [] });
  log(`Run added at ${s.name}`);
});
A['print-tags'] = el => {
  const s = site(el.dataset.id);
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to open the tag sheet.');
  w.document.write(`<!doctype html><title>QR tags ${esc(s.name)}</title><link rel="stylesheet" href="/playground/playground.css"><body style="padding:20px;background:#fff"><h1 style="font-size:18px">QR tag sheet · ${esc(s.name)} (sample)</h1><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px">${S.assets.filter(a => a.siteId === s.id).map(a => `<div style="border:1px dashed #999;padding:10px;text-align:center">${qr(a.id)}<div style="font:700 11px Inter,Arial;margin-top:6px">${esc(a.id)}</div><div style="font:10px Arial">${esc(a.run)} · Bay ${a.bay}</div></div>`).join('')}</div></body>`);
  w.document.close();
};
A['abn-check'] = el => {
  const c = customer(el.dataset.id);
  const d = (c.abn || '').replace(/\s/g, '');
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const ok = /^\d{11}$/.test(d) && d.split('').reduce((t, ch, i) => t + (Number(ch) - (i === 0 ? 1 : 0)) * w[i], 0) % 89 === 0;
  toast(ok ? `ABN ${c.abn} passes the checksum. (Name lookup needs the ABR web service.)` : `ABN "${c.abn || 'blank'}" fails the checksum. Check it with the customer.`);
};
A['new-job'] = el => {
  const cid = el.dataset.customer, sid = el.dataset.site;
  if (cid && sid) { const j = createJob(cid, sid); log(`Job ${j.id} created`, j.id); save(); location.hash = `#/job/${j.id}`; return; }
  modal('New inspection job', field('site', 'Site', { options: S.sites.map(s => [s.id, `${customer(s.customerId).name} · ${s.name}`]), value: sid }), 'Create', v => { const s = site(v.site); const j = createJob(s.customerId, s.id); log(`Job ${j.id} created`, j.id); location.hash = `#/job/${j.id}`; });
};
function jobAct(j, text) { j.activity.push({ at: new Date().toISOString(), text, by: who().label }); log(`${j.id}: ${text}`, j.id); emit('job:activity', { job: j, text }); emit(`job:${j.type}:${j.stage}`, { job: j, text }); }
const staffOnly = () => rule(role === 'owner' || role === 'office', 'Only the owner or office can do this. Change "Playing as".');
const fieldOnly = () => rule(isStaff() || can('field'), 'Only RACKVANT field staff or the office can record inspection work.');
A['job-quote'] = el => {
  const j = job(el.dataset.id); const bays = S.assets.filter(a => a.siteId === j.siteId).length;
  modal('Draft quote (Xero)', field('scope', 'Scope', { value: `Visual racking inspection, ${bays} bays, AS 4084.2 classification` }) + `<div class="row">${field('amount', 'Inspection fee ex GST', { type: 'number', value: Math.max(450, bays * 30), attrs: 'min="1"' })}${field('travel', 'Travel and report ex GST', { type: 'number', value: 240, attrs: 'min="0"' })}</div>`, 'Save draft quote', v => {
    staffOnly(); rule(j.stage === 'enquiry' || quoteDeclined(j), 'A quote is already recorded.');
    rule(Number(v.amount) > 0, 'Enter a valid quote amount.');
    if (j.quote) (j.quoteHistory ??= []).push(j.quote); // a declined quote stays on record
    j.quote = { id: next('quote', 'XQ-0'), lines: [{ text: v.scope, cents: Math.round(Number(v.amount) * 100) }, ...(Number(v.travel) ? [{ text: 'Travel and report', cents: Math.round(Number(v.travel) * 100) }] : [])], state: 'DRAFT' };
    j.stage = 'quoted';
    send('Xero', 'Quote draft', customer(j.customerId).name, `Quote ${j.quote.id}`, j.quote.lines.map(l => `${l.text}: ${money(l.cents)}`).join('\n') + `\nTotal ex GST: ${money(jobTotal(j))}`, j.id, 'Draft (not sent)');
    jobAct(j, `Quote ${j.quote.id} drafted in Xero (${money(jobTotal(j))})`);
  });
};
A['job-book'] = el => {
  const j = job(el.dataset.id);
  modal('Book inspection (Outlook)', field('at', 'Date and time', { type: 'datetime-local', value: addDays(today(), 3) + 'T08:00' }) + field('inspector', 'Inspector', { options: ['Jordan (inspector)', 'Ana (inspector)'], value: j.inspector }), 'Book', v => {
    staffOnly(); rule(['quoted', 'booked'].includes(j.stage), 'A draft quote is required before booking.');
    rule(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v.at), 'Enter a valid date and time.');
    j.booking = { at: v.at, calendarId: `OUT-CAL-${Math.floor(Math.random() * 9000 + 1000)}` }; j.inspector = v.inspector; j.stage = 'booked';
    if (j.quote) j.quote.state = 'ACCEPTED';
    const s = site(j.siteId), c = customer(j.customerId);
    send('Outlook', 'Calendar event', 'Shared inspections calendar', `Inspection: ${s.name}`, `${fmtDateTime(v.at)}\nInspector: ${v.inspector}\n${s.address}`, j.id);
    send('Outlook', 'Email draft', c.contacts[0]?.email || c.name, `Inspection booked for ${fmtDate(v.at.slice(0, 10))}`, `Hi ${c.contacts[0]?.name || ''},\n\nYour racking inspection at ${s.name} is booked for ${fmtDateTime(v.at)}.\nPlease reply in writing to confirm aisles will be clear and forklift traffic paused in the areas being inspected.\n\nRACKVANT`, j.id, 'Draft (not sent)');
    send('SMS', 'Reminder (scheduled)', c.contacts[0]?.phone || 'site contact', 'Inspection reminder', `RACKVANT: reminder, racking inspection at ${s.name} on ${fmtDateTime(v.at)}.`, j.id, 'Scheduled (simulated)');
    jobAct(j, `Booked for ${fmtDateTime(v.at)} with ${v.inspector}`);
  });
};
A['job-ack'] = el => {
  const j = job(el.dataset.id);
  modal('Record site\'s written reply', field('reply', 'What the site confirmed in writing', { type: 'textarea', value: 'Aisles cleared from 7:30. Forklift traffic paused in inspected runs until 11:00.' }), 'Record', v => {
    fieldOnly(); rule(j.stage === 'booked', 'Book the inspection before recording the reply.');
    rule(v.reply.trim().length > 5, 'Enter the written reply.');
    j.acknowledgement = { reply: v.reply.trim(), at: new Date().toISOString() }; jobAct(j, 'Written site reply recorded');
  });
};
A['job-finding'] = el => {
  const j = job(el.dataset.id);
  const as = S.assets.filter(a => a.siteId === j.siteId);
  modal('Add finding', field('asset', 'Bay', { options: as.map(a => [a.id, `${a.id} (${a.run}, bay ${a.bay})`]) }) + field('risk', 'Classification', { options: [['green', 'Green: within tolerance, monitor'], ['amber', 'Amber: offload, isolate, repair within ~4 weeks'], ['red', 'Red: offload now, exclude forklifts, repair before restocking']] }) + field('description', 'What you saw', { type: 'textarea' }) + `<div><label><input type="checkbox" name="samplePhoto" checked style="width:auto"> Attach a sample photo now</label></div>`, 'Add finding', v => {
    fieldOnly(); rule(j.stage === 'booked' && j.acknowledgement, 'Record the written acknowledgement before capturing evidence.');
    rule(j.findings.length < 50, 'This sandbox job supports up to 50 findings.');
    rule(v.description.trim(), 'Describe the finding.');
    const f = { id: `F-${Date.now().toString(36)}`, assetId: v.asset, risk: v.risk, description: v.description.trim(), photo: v.samplePhoto ? ['/images/steel-640.webp', '/images/parts-640.webp', '/images/hero-640.webp'][j.findings.length % 3] : null, notice: null };
    j.findings.push(f); jobAct(j, `Finding (${f.risk}) at ${f.assetId}`);
    if (f.risk === 'red') toast('Red finding: call the site contact and record the conversation before submitting.');
  });
};
A['finding-photo'] = el => {
  const j = job(el.dataset.id), f = j.findings.find(x => x.id === el.dataset.f);
  if (!(isStaff() || can('field'))) return toast('Only RACKVANT field staff or the office can record inspection work.');
  const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp';
  input.onchange = () => {
    const file = input.files[0]; if (!file) return;
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 480 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      f.photo = c.toDataURL('image/jpeg', 0.7); URL.revokeObjectURL(url);
      jobAct(j, `Photo saved for ${f.assetId}`); save(); render();
    };
    img.onerror = () => toast('That file could not be read as an image.');
    img.src = url;
  };
  input.click();
};
A['finding-notice'] = el => {
  const j = job(el.dataset.id), f = j.findings.find(x => x.id === el.dataset.f), c = customer(j.customerId);
  if (!f) return toast('Record the finding before the conversation about it.');
  modal('Record red-finding conversation', field('text', 'What was said, and to whom', { type: 'textarea', value: `Called ${c.contacts[0]?.name} on site. Bay ${f.assetId} offloaded and isolated; forklifts excluded until repaired.` }) + `<div><label><input type="checkbox" name="sms" checked style="width:auto"> Also queue an SMS alert to the site contact</label></div>`, 'Record', v => {
    fieldOnly(); rule(j.stage === 'booked', 'Notifications are recorded before review.');
    f.notice = { at: new Date().toISOString(), text: v.text.trim() };
    if (v.sms) send('SMS', 'Red-finding alert', c.contacts[0]?.phone || 'site contact', `Red finding ${f.assetId}`, `RACKVANT: red damage found at ${f.assetId}. Keep it offloaded and isolated until repaired.`, j.id);
    jobAct(j, `Red-finding conversation recorded for ${f.assetId}`);
  });
};
function wrap(fn) { try { fn(); save(); render(); } catch (e) { if (e instanceof RuleError) toast(e.message); else { console.error(e); toast('Something went wrong in the playground.'); } } }
A['job-submit'] = el => wrap(() => {
  const j = job(el.dataset.id); fieldOnly();
  rule(j.stage === 'booked' && j.acknowledgement, 'Complete the site-preparation record first.');
  rule(j.findings.length && j.findings.every(f => f.photo), 'Attach a photo to every finding before review.');
  rule(j.findings.every(f => f.risk !== 'red' || f.notice), 'Record the client conversation for every red finding.');
  j.stage = 'review'; jobAct(j, 'Report submitted for human review');
  send('Slack', 'Channel post', '#inspections', `${j.id} ready for review`, `${site(j.siteId).name}: ${j.findings.length} findings (${j.findings.filter(f => f.risk === 'red').length} red, ${j.findings.filter(f => f.risk === 'amber').length} amber).`, j.id);
});
A['job-return'] = el => modal('Return to inspector', field('why', 'What needs fixing'), 'Return', v => { const j = job(el.dataset.id); staffOnly(); rule(j.stage === 'review', 'Only reports in review can be returned.'); j.stage = 'booked'; jobAct(j, `Returned to inspector: ${v.why}`); });
A['job-approve'] = el => wrap(() => {
  const j = job(el.dataset.id); staffOnly();
  rule(j.stage === 'review', 'Submit the report for review before approval.');
  j.approval = { by: who().label, at: new Date().toISOString() }; j.stage = 'approved';
  const s = site(j.siteId);
  const rank = { green: 1, amber: 2, red: 3 }, worst = {}; // a bay shows its worst finding, whatever order they were captured in
  for (const f of j.findings) if (!(rank[f.risk] <= rank[worst[f.assetId]])) worst[f.assetId] = f.risk;
  for (const f of j.findings) {
    const a = asset(f.assetId); if (a) { a.status = worst[f.assetId]; a.history.push({ at: today(), status: f.risk, note: `${j.id}: ${f.description}` }); }
    if (f.risk !== 'green') f.action = 'open';
  }
  for (const a of S.assets.filter(x => x.siteId === s.id && x.status === 'unknown')) a.status = 'green';
  s.lastInspected = visits(j).at(-1)?.date || today(); s.nextDue = addDays(s.lastInspected, 365);
  const c = customer(j.customerId);
  send('Outlook', 'Email draft', c.contacts[0]?.email || c.name, `Racking inspection report ${j.id}`, `Hi ${c.contacts[0]?.name || ''},\n\nYour inspection report for ${s.name} is ready in the RACKVANT portal.\n${j.findings.filter(f => f.risk === 'red').length} red, ${j.findings.filter(f => f.risk === 'amber').length} amber findings. We'll send a repair quote separately.\n\nRACKVANT`, j.id, 'Draft (not sent)');
  jobAct(j, `Report approved by ${who().label}. Next inspection due ${fmtDate(s.nextDue)}`);
  toast('Approved. Bays updated on the register and corrective actions created.');
});
A['job-invoice'] = el => wrap(() => {
  const j = job(el.dataset.id); staffOnly();
  if (j.invoice) return;
  rule(j.stage === 'approved', 'A human must approve the report before drafting an invoice.');
  j.invoice = { id: next('invoice', 'XI-0'), cents: jobTotal(j), state: 'DRAFT' }; j.stage = 'invoiced';
  send('Xero', 'Invoice draft', customer(j.customerId).name, `Invoice ${j.invoice.id}`, `${j.quote.lines.map(l => `${l.text}: ${money(l.cents)}`).join('\n')}\n\n${taxInvoice(customer(j.customerId), j.invoice.cents)}`, j.id, 'Draft (not sent)'); emit('invoice:drafted', { job: j, invoice: j.invoice });
  jobAct(j, `Invoice ${j.invoice.id} drafted in Xero`);
});
// A voided or deleted invoice is closed: nothing is owed, so Xero can't record a payment on it (factory run 2).
function invoiceOpen(inv) { return !!inv && !['PAID', 'VOIDED', 'DELETED'].includes(inv.state); }
A['job-paid'] = el => wrap(() => { const j = job(el.dataset.id); staffOnly(); rule(j.invoice, 'Draft the invoice before recording a payment.'); if (j.invoice.state === 'PAID') return toast(`Invoice ${j.invoice.id} is already paid.`); rule(invoiceOpen(j.invoice), `Invoice ${j.invoice.id} is ${String(j.invoice.state).toLowerCase()}. Nothing is owed on it.`); j.invoice.state = 'PAID'; j.invoice.paidAt = new Date().toISOString(); emit('invoice:paid', { job: j, invoice: j.invoice }); jobAct(j, `Xero: invoice ${j.invoice.id} paid`); });
A['job-update'] = el => {
  const j = job(el.dataset.id);
  modal('Team update', field('channel', 'Channel', { options: ['Slack', 'Outlook'] }) + field('message', 'Message', { type: 'textarea', value: `${j.id} at ${site(j.siteId).name}: ${nextStep(j).text}` }), 'Post (simulated)', v => { send(v.channel, v.channel === 'Slack' ? 'Channel post' : 'Internal email draft', v.channel === 'Slack' ? '#inspections' : 'office@rackvant.example', `${j.id} update`, v.message, j.id); jobAct(j, `${v.channel} update posted (simulated)`); });
};
A.hold = el => modal('Record hold-up', field('note', 'What is holding this job up?'), 'Record', v => { const j = job(el.dataset.id); rule(isStaff(), 'Staff only.'); (j.holdUps ??= []).push({ id: Date.now().toString(36), note: v.note, at: new Date().toISOString(), resolvedAt: null }); jobAct(j, `Hold-up: ${v.note}`); });
A['resolve-hold'] = el => wrap(() => { const j = job(el.dataset.id); rule(isStaff(), 'Staff only.'); const h = j.holdUps.find(x => x.id === el.dataset.hold); h.resolvedAt = new Date().toISOString(); jobAct(j, `Hold-up resolved: ${h.note}`); });
A['job-report'] = el => {
  const j = job(el.dataset.id), s = site(j.siteId), c = customer(j.customerId);
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to open the report.');
  w.document.write(`<!doctype html><title>Report ${j.id}</title><link rel="stylesheet" href="/playground/playground.css"><body style="padding:30px;background:#fff;max-width:900px;margin:auto"><p class="small muted">SANDBOX SAMPLE REPORT · not a real inspection</p><h1 style="font-size:26px;margin:0">Racking inspection report ${j.id}</h1><p>${esc(c.name)} · ${esc(s.name)}<br>${esc(s.address)}<br>Inspected ${fmtDateTime(j.booking?.at)} by ${esc(j.inspector)} · Approved by ${esc(j.approval?.by)} ${fmtDateTime(j.approval?.at)}</p><div class="gate"><b>Scope</b><p>Visual inspection of steel pallet racking with AS 4084.2 green/amber/red classification. This is an inspection record, not an engineering certification.</p></div><table><thead><tr><th>Bay</th><th>Risk</th><th>Finding</th><th>Photo</th></tr></thead><tbody>${j.findings.map(f => `<tr><td>${esc(f.assetId)}</td><td>${riskTag(f.risk)}</td><td>${esc(f.description)}${f.notice ? `<br><span class="small muted">Client told: ${esc(f.notice.text)}</span>` : ''}</td><td>${f.photo ? `<img class="photo" src="${esc(f.photo)}" alt="">` : ''}</td></tr>`).join('')}</tbody></table><p class="small mt">Next formal inspection due ${fmtDate(s.nextDue)}.</p></body>`);
  w.document.close();
};
A['repair-from-actions'] = () => wrap(() => {
  staffOnly();
  const picks = [...document.querySelectorAll('.act-pick:checked')].map(x => x.value.split('|'));
  rule(picks.length, 'Tick at least one open corrective action.');
  const items = picks.map(([jid, fid]) => { const j = job(jid); return { j, f: j.findings.find(x => x.id === fid) }; });
  rule(new Set(items.map(i => i.j.siteId)).size === 1, 'Pick actions from one site at a time.');
  const src = items[0].j;
  const r = { id: next('job', 'J-'), type: 'repair', title: 'Repair job', customerId: src.customerId, siteId: src.siteId, stage: 'draft', sourceJob: [...new Set(items.map(i => i.j.id))].join(', '), actionRefs: picks, lines: items.map(({ f }) => ({ text: `${f.risk === 'red' ? 'Urgent: replace' : 'Repair'} at ${f.assetId}: ${f.description}`, cents: f.risk === 'red' ? 145000 : 68000 })), subcontractorId: null, booking: null, activity: [], findings: [] };
  r.lines.push({ text: 'Labour, isolation and disposal', cents: 38000 });
  items.forEach(({ f }) => { f.action = 'quoted'; });
  S.jobs.push(r); jobAct(r, `Repair quote drafted for ${items.length} corrective action(s)`);
  location.hash = `#/job/${r.id}`;
});
A['repair-quote'] = el => wrap(() => { const j = job(el.dataset.id); staffOnly(); rule(j.stage === 'draft', 'Already sent.'); j.stage = 'quoted'; send('Xero', 'Quote draft', customer(j.customerId).name, `Repair quote ${j.id}`, j.lines.map(l => `${l.text}: ${money(l.cents)}`).join('\n'), j.id, 'Draft (not sent)'); send('Outlook', 'Email draft', customer(j.customerId).contacts[0]?.email, 'Repair quote ready to approve', 'Your repair quote is ready in the RACKVANT portal.', j.id, 'Draft (not sent)'); jobAct(j, 'Repair quote published to the customer portal'); });
A['repair-customer-approve'] = el => wrap(() => { const j = job(el.dataset.id); rule(j.stage === 'quoted', 'This quote is not waiting for approval.'); rule(['owner', 'office', 'customer'].includes(role), 'Only the customer (or the office on their behalf) can approve a repair quote.'); if (role === 'customer') rule(j.customerId === ROLES.customer.customerId, 'Not your quote.'); j.stage = 'customer approved'; j.customerApproval = { by: role === 'customer' ? who().label : `${customer(j.customerId).contacts[0]?.name} (simulated)`, at: new Date().toISOString() }; jobAct(j, 'Customer approved the repair quote'); toast('Repair quote approved.'); });
A['repair-assign'] = el => {
  const j = job(el.dataset.id);
  modal('Assign subcontractor & book', field('sub', 'Subcontractor', { options: S.subcontractors.map(s => [s.id, `${s.name} (${s.regions})${insuranceOk(s) ? '' : ' INSURANCE EXPIRED'}`]) }) + field('at', 'Date and time', { type: 'datetime-local', value: addDays(today(), 5) + 'T07:00' }), 'Assign', v => {
    staffOnly(); const s = sub(v.sub);
    rule(j.stage === 'customer approved', 'The customer must approve the repair quote before a subcontractor is booked.');
    rule(insuranceOk(s), `${s.name}'s insurance has expired. Record a new certificate first.`);
    j.subcontractorId = s.id; j.booking = { at: v.at }; j.stage = 'scheduled';
    send('Outlook', 'Calendar event', 'Shared inspections calendar', `Repair: ${site(j.siteId).name}`, `${s.name}\n${fmtDateTime(v.at)}`, j.id);
    send('Outlook', 'Email draft', s.name, `Work order ${j.id}`, j.lines.map(l => '• ' + l.text).join('\n'), j.id, 'Draft (not sent)');
    jobAct(j, `Assigned to ${s.name} for ${fmtDateTime(v.at)}`);
  });
};
A['repair-complete'] = el => wrap(() => {
  const j = job(el.dataset.id); rule(j.stage === 'scheduled', 'Schedule the repair first.');
  rule(['owner', 'office', 'sub'].includes(role), 'Only the office or the assigned subcontractor can complete a repair.');
  if (role === 'sub') rule(j.subcontractorId === ROLES.sub.subId, 'Not your job.');
  for (const [jid, fid] of j.actionRefs) { const f = job(jid).findings.find(x => x.id === fid); f.action = 'repaired'; const a = asset(f.assetId); if (a) { a.status = 'green'; a.history.push({ at: today(), status: 'green', note: `Repaired under ${j.id}` }); } }
  j.stage = 'completed'; jobAct(j, 'Repair completed; bays returned to green');
  toast('Repair complete. Bays are green on the register.');
});
A['repair-invoice'] = el => wrap(() => { const j = job(el.dataset.id); staffOnly(); if (j.invoice) return toast(`Invoice ${j.invoice.id} is already drafted.`); rule(j.stage === 'completed', 'Complete the repair before drafting its invoice.'); j.invoice = { id: next('invoice', 'XI-0'), cents: sum(j.lines, l => l.cents), state: 'DRAFT' }; j.stage = 'invoiced'; send('Xero', 'Invoice draft', customer(j.customerId).name, `Invoice ${j.invoice.id}`, `Repairs\n\n${taxInvoice(customer(j.customerId), j.invoice.cents)}`, j.id, 'Draft (not sent)'); emit('invoice:drafted', { job: j, invoice: j.invoice }); jobAct(j, `Invoice ${j.invoice.id} drafted in Xero`); });
A.remind = el => wrap(() => { const s = site(el.dataset.id), c = customer(s.customerId); send('Outlook', 'Email draft', c.contacts[0]?.email, `Annual racking inspection due ${fmtDate(s.nextDue)}`, `Hi ${c.contacts[0]?.name},\n\n${s.name} is due for its annual racking inspection on ${fmtDate(s.nextDue)}. Reply with a few dates that suit and we'll book it in.\n\nRACKVANT`, s.id, 'Draft (not sent)'); log(`Re-inspection reminder drafted for ${s.name}`); toast('Reminder drafted in the Outlook outbox.'); });
A['new-sub'] = () => modal('New subcontractor', field('name', 'Business name') + field('trade', 'Trade', { value: 'Racking repair & install' }) + field('regions', 'Regions') + field('expiry', 'Insurance expiry', { type: 'date', value: addDays(today(), 365) }) + field('competence', 'Competence evidence', { required: false }), 'Add', v => { S.subcontractors.push({ id: `SC-${String(S.subcontractors.length + 1).padStart(2, '0')}`, name: v.name, trade: v.trade, regions: v.regions, insuranceExpiry: v.expiry, competence: v.competence || 'Not recorded', rating: 0, active: true }); log(`Subcontractor added: ${v.name}`); });
A['renew-sub'] = el => modal('Record new insurance certificate', field('expiry', 'New expiry date', { type: 'date', value: addDays(today(), 365) }), 'Save', v => { const s = sub(el.dataset.id); s.insuranceExpiry = v.expiry; s.competence = s.competence.replace('Insurance certificate expired', 'Certificate renewed (sample)'); log(`Insurance renewed: ${s.name}`); });
A['portal-damage'] = el => modal('Report new damage', field('site', 'Site', { options: S.sites.filter(s => s.customerId === el.dataset.id).map(s => [s.id, s.name]) }) + field('what', 'What happened?', { type: 'textarea', value: 'Forklift struck an upright in Run A this morning. Bay offloaded.' }), 'Send to RACKVANT', v => {
  const s = site(v.site), c = customer(s.customerId);
  const l = { id: next('lead', 'L-'), name: c.contacts[0]?.name, email: c.contacts[0]?.email, company: c.name, phone: c.contacts[0]?.phone, location: s.address, service: 'Damage report (existing customer)', size: s.name, timing: 'Urgent', message: v.what, source: 'Customer portal', stage: 'new', createdAt: new Date().toISOString(), customerId: c.id, siteId: s.id };
  S.leads.unshift(l); send('Slack', 'Channel post', '#leads', `Damage report: ${c.name}`, v.what, l.id); log(`Damage reported via portal by ${c.name}`, l.id); toast('Sent. It appears in Leads for the office.');
});
A['outbox-filter'] = el => { V.outbox.ch = el.dataset.ch; render(); };
A['cal-move'] = el => { const d = Number(el.dataset.d); if (!d) V.calendar.month = null; else { const [y, m] = (V.calendar.month || today().slice(0, 7)).split('-').map(Number); const nd = new Date(y, m - 1 + d, 1); V.calendar.month = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}`; } render(); };
A.reset = () => modal('Reset the sandbox?', '<p>All your changes in this browser are replaced with the sample business.</p>', 'Reset', () => { fresh(); toast('Sandbox reset.'); location.hash = '#/dashboard'; });
A.export = () => { const url = URL.createObjectURL(new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `rackvant-sandbox-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };

// ---------- render ----------
function route() { const [, name = 'dashboard', id] = (location.hash || '#/dashboard').split('/'); return { name, id: id && decodeURIComponent(id) }; }
function allowed(name) {
  if (ROLES[role]?.views) return [...ROLES[role].views, 'sandbox'].includes(name);
  if (role === 'customer') return ['portal', 'sandbox', 'job', ...modAccess('customer')].includes(name);
  if (role === 'sub') return ['subportal', 'sandbox', 'job', ...modAccess('sub')].includes(name);
  if (role === 'inspector') return ['field', 'jobs', 'job', 'assets', 'asset', 'site', 'calendar', 'sandbox', ...modAccess('inspector')].includes(name);
  return true;
}
function render() {
  let { name, id } = route();
  if (!allowed(name) || !V[name]) { name = ROLES[role]?.home || { customer: 'portal', sub: 'subportal', inspector: 'field' }[role] || 'dashboard'; id = undefined; }
  // Record-level guard (trust module): someone else's record shows "Not available" and is audited.
  if (id !== undefined && V.denied && kit.api.trust && !kit.api.trust.canRoute(name, id)) { id = `${name}/${id}`; name = 'denied'; }
  else if (name === 'job' && role === 'customer' && job(id)?.customerId !== ROLES.customer.customerId) name = 'portal';
  renderNav(name === 'job' ? 'jobs' : name === 'lead' ? 'leads' : name === 'customer' || name === 'site' ? 'customers' : name === 'asset' ? 'assets' : name);
  $('#view').innerHTML = V[name](id);
  emit('render', { name, id });
  document.title = `RACKVANT CRM playground | ${name[0].toUpperCase() + name.slice(1)}`;
}

function init() {
  if (!ROLES[role]) role = 'owner';
  load();
  const sel = $('#role');
  sel.innerHTML = Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${k === role ? 'selected' : ''}>${esc(r.label)}</option>`).join('');
  $('#role-note').textContent = who().note;
  sel.addEventListener('change', () => { role = sel.value; localStorage.setItem('rackvant-playground-role', role); $('#role-note').textContent = who().note; toast(`Now playing as ${who().label}`); setMenu(false); render(); });
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = A[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.lead[data-act]')) A['open-lead'](e.target); });
  document.addEventListener('input', e => { if (e.target.id !== 'dash-alert-q') return; V.dashboard.q = e.target.value; filterDashAlerts(); });
  document.addEventListener('input', e => { if (e.target.id === 'asset-search') { V.assets.q = e.target.value; const pos = e.target.selectionStart; render(); const s = $('#asset-search'); s.focus(); s.setSelectionRange(pos, pos); } });
  document.addEventListener('change', e => {
    if (e.target.id === 'portal-cust') { V.portal.cid = e.target.value; render(); }
    if (e.target.id === 'sub-pick') { V.subportal.sid = e.target.value; render(); }
    if (e.target.id === 'import-file') {
      const f = e.target.files[0]; if (!f) return;
      f.text().then(t => { const d = JSON.parse(t); rule(d && d.version === 1 && Array.isArray(d.jobs), 'That file is not a playground export.'); S = d; seedModules(); save(); render(); toast('Scenario loaded.'); }).catch(err => toast(err instanceof RuleError ? err.message : 'Could not read that file.'));
    }
  });
  const side = document.querySelector('.side'), navBtn = $('#nav-toggle');
  const setMenu = open => { side?.classList.toggle('open', open); navBtn?.setAttribute('aria-expanded', String(open)); };
  navBtn?.addEventListener('click', () => setMenu(!side.classList.contains('open')));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && side?.classList.contains('open')) { setMenu(false); navBtn.focus(); } });
  window.addEventListener('hashchange', () => { setMenu(false); render(); $('#main').focus({ preventScroll: true }); window.scrollTo(0, 0); });
  window.addEventListener('storage', e => { if (e.key === INBOX && e.newValue) { if (ingestInbox()) render(); } });
  window.addEventListener('focus', () => { if (ingestInbox()) render(); });
  navInit();
  render();
}
// ---------- module kit ----------
const kit = {
  get S() { return S; }, V, A, ROLES, MODULES, DASH, on, emit,
  get role() { return role; }, setRole(r) { role = r; localStorage.setItem('rackvant-playground-role', r); }, who, can, isStaff,
  esc, money, fmtDate, fmtDateTime, ago, today, daysUntil, addDays, sum, $, rule, RuleError, toast, tag, riskTag, stageCls, qr,
  modal, field, head, btn, wrap, save, render, log, send, next, jobAct, staffOnly, route, notFound,
  customer, site, asset, job, sub, lead, jobTotal, visits, fmtVisits, visitAt, actions, jobStatus, jobLead, jobValue, jobPriority, fieldStaff, insuranceOk, createJob, createSite, gstRate, taxInvoice,
  // Cross-module APIs. Modules set kit.api.<name> in install(); call them at run time, never at install time.
  api: {}, searchProviders: [], ui,
};
for (const m of MODULES) { try { m.install?.(kit); } catch (e) { console.error(`install ${m.id}`, e); } }
window.RV = kit;
init();
