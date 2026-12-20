// RackVant design system components (round 3), taken from the client's 7 template screens:
// light shell, outline icons, KPI cards with tinted icon chips and delta pills, pill tabs with counts,
// status pills, avatar with presence dot, WHEN/THEN rule rows, toggles. Pure functions returning HTML strings.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 24px outline icons (stroke-based, lucide-style paths drawn for this project).
const P = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  truck: '<path d="M3 6h11v10H3zM14 9h4l3 3v4h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.7 3 2.4 3.5 5.2"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
  box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
  chart: '<path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  dollar: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6.5v11"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  filter: '<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
  robot: '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M9 13v1M15 13v1M2 13h2M20 13h2"/>',
  sparkle: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.5-1.5 1.6-2.2 3-2.2s2.5.7 3 2.2M14.5 10h4M14.5 13.5h3"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  inbox: '<path d="M3 13 6 5h12l3 8v6H3z"/><path d="M3 13h5l1 2h6l1-2h5"/>',
  hardhat: '<path d="M3 17h18v2H3zM5 17a7 7 0 0 1 14 0M10 6.5V11M14 6.5V11"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  grip: '<path d="M5 8h14M5 12h14M5 16h14"/>',
  home: '<path d="m3 11 9-7 9 7v9H3z"/><path d="M10 20v-6h4v6"/>',
  money: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6"/>',
};
export const icon = (name, size = 18, cls = '') => `<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.dashboard}</svg>`;
export const iconNames = Object.keys(P);

// KPI card: { label, value, sub, icon, tone: 'blue'|'green'|'amber'|'red'|'grey', delta: '+14.2%', deltaTone, href }
export const kpi = ({ label, value, sub = '', icon: ic = 'chart', tone = 'blue', delta = '', deltaTone, href = '' }) =>
  `<div class="ds-kpi"${href ? ` data-href="${esc(href)}"` : ''}><div class="ds-kpi-top"><span class="ds-kpi-label">${esc(label)}</span><span class="ds-chip ${tone}">${icon(ic, 18)}</span></div><div class="ds-kpi-val"><b>${esc(value)}</b>${delta ? `<span class="ds-delta ${deltaTone || (String(delta).trim().startsWith('-') ? 'down' : 'up')}">${esc(delta)}</span>` : ''}</div>${sub ? `<div class="ds-kpi-sub">${sub}</div>` : ''}</div>`;
export const kpis = list => `<div class="ds-kpis">${list.map(kpi).join('')}</div>`;

// Status pill: tone green (on-site, in stock, paid), amber (en route, low, due), red (delayed, out, overdue), blue (scheduled, available), grey.
export const status = (text, tone = 'grey') => `<span class="ds-status ${tone}">${esc(text)}</span>`;
// Small neutral chip (licence, category, tag).
export const chip = (text, cls = '') => `<span class="ds-chipline ${cls}">${esc(text)}</span>`;
export const idchip = text => `<span class="ds-id">${esc(text)}</span>`;

// Pill tabs with counts: tabs = [{ key, label, count }], active key, act = data-act name (el.dataset.tab gets key).
export const tabs = (list, active, act, extra = '') => `<div class="ds-tabs" role="tablist">${list.map(t => `<button type="button" role="tab" class="ds-tab${t.key === active ? ' on' : ''}" aria-selected="${t.key === active}" data-act="${esc(act)}" data-tab="${esc(t.key)}" ${extra}>${esc(t.label)}${t.count != null ? ` <span class="ds-count">${esc(t.count)}</span>` : ''}</button>`).join('')}</div>`;

// Avatar with initials and presence dot (tone green on-site, amber en route, blue available, grey off).
export const avatar = (name, dot = '', size = 40) => { const ini = String(name || '?').split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase(); let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `<span class="ds-av" style="--s:${size}px;--h:${h % 360}">${esc(ini)}${dot ? `<i class="ds-dot ${dot}"></i>` : ''}</span>`; };

// Toggle switch bound to a data-act.
export const toggle = (on, act, id, label) => `<button type="button" class="ds-toggle${on ? ' on' : ''}" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" data-act="${esc(act)}" data-id="${esc(id)}"><i></i></button>`;

// WHEN / THEN rows for automation cards.
export const whenThen = (when, then) => `<div class="ds-wt"><div><span>WHEN:</span> ${esc(when)}</div><div><span>THEN:</span> ${esc(then)}</div></div>`;

// Page header in the template style: title, subtitle, primary action (with plus icon), optional secondary controls.
export const pageHead = (title, sub = '', primary = '', controls = '') => `<div class="ds-head"><div><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div><div class="ds-head-actions">${controls}${primary}</div></div>`;
export const primaryBtn = (act, label, extra = '') => `<button type="button" class="btn primary ds-primary" data-act="${esc(act)}" ${extra}>${icon('plus', 16)}${esc(label)}</button>`;

// Horizontal share bar with label and amount (reports "Revenue by service type").
export const shareBar = (label, amount, pct, tone = 'blue') => `<div class="ds-share"><div class="between"><span>${esc(label)}</span><b>${esc(amount)}</b></div><div class="ds-bar"><i class="${tone}" style="width:${Math.max(0, Math.min(100, pct))}%"></i></div><small>${Math.round(pct)}%</small></div>`;

export const ui = { icon, iconNames, kpi, kpis, status, chip, idchip, tabs, avatar, toggle, whenThen, pageHead, primaryBtn, shareBar };

// ---- DS-01 shell: extra outline icons and a per-view icon map for the sidebar (round 3, shell builder) ----
Object.assign(P, {
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  wrench: '<path d="M14.5 5.5a4 4 0 0 0 4.9 4.9L21 12l-9 9-3-3 9-9-1.6-1.6a4 4 0 0 1-4.9-4.9l2.5 2.5 2-2z"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M3 4h2l2.5 11h11L21 8H6.2"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  book: '<path d="M4 4h6a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3"/><path d="M20 4v15h-7"/>',
  upload: '<path d="M12 20V9M7 13l5-5 5 5M4 4h16"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.5 5.7 3.5 9s-1 6.3-3.5 9c-2.5-2.7-3.5-5.7-3.5-9s1-6.3 3.5-9z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
});
// Sidebar icon for each route key; unknown keys fall back to their workspace icon, then a grid.
const VIEW_ICON = {
  dashboard: 'dashboard', today: 'home', me: 'clock', field: 'clipboard', notifications: 'bell', calendar: 'calendar', search: 'search', assistant: 'sparkle',
  leads: 'inbox', pipeline: 'filter', bookings: 'calendar', book: 'calendar', nurture: 'mail', funnel: 'filter', templates: 'doc', growthplan: 'chart',
  customers: 'building', cases: 'chat', inbox: 'mail', agreements: 'doc', feedback: 'star', docs: 'doc', portal: 'globe', subportal: 'hardhat',
  jobs: 'clipboard', dispatch: 'route', calsync: 'calendar', assets: 'box', actions: 'wrench', reminders: 'clock', inventory: 'box', technicians: 'users',
  team: 'users', timesheets: 'clock', leave: 'calendar', licences: 'id', training: 'book', whs: 'shield', orgchart: 'users', subcontractors: 'hardhat', 'sub-onboarding': 'hardhat', 'sub-work': 'wrench', 'sub-scorecard': 'star',
  quotebook: 'doc', ar: 'receipt', jobcost: 'percent', pricebook: 'list', cashflow: 'money', profit: 'chart', xero: 'link', reports: 'chart',
  suppliers: 'truck', pos: 'cart', bills: 'receipt', stock: 'box',
  permissions: 'lock', automations: 'robot', integrations: 'link', outbox: 'upload', audit: 'eye', import: 'upload', privacy: 'shield', sandbox: 'settings', security: 'lock',
};
const WS_ICON = { today: 'home', sales: 'chart', service: 'chat', jobs: 'clipboard', people: 'users', money: 'dollar', supply: 'box', admin: 'settings', myday: 'calendar', lookup: 'search', sandbox: 'settings', customer: 'building', subcontractor: 'hardhat' };
export const viewIcon = (key, ws = '') => VIEW_ICON[key] || WS_ICON[ws] || 'dashboard';
export const wsIcon = key => WS_ICON[key] || 'dashboard';
Object.assign(ui, { viewIcon, wsIcon, iconNames: Object.keys(P) });

// Filter pills (template 5 category row): separate rounded pills, dark when active, optional count.
// list = [{ key, label, count }], act = data-act name (el.dataset.tab gets key).
export const pills = (list, active, act) => `<div class="ds-pills" role="tablist">${list.map(t => `<button type="button" role="tab" class="ds-pill${t.key === active ? ' on' : ''}" aria-selected="${t.key === active}" data-act="${esc(act)}" data-tab="${esc(t.key)}">${esc(t.label)}${t.count != null ? ` <span class="ds-pill-n">${esc(t.count)}</span>` : ''}</button>`).join('')}</div>`;
Object.assign(ui, { pills });

// ---------- safe CSV (SEC-03) ----------
// Spreadsheets run a cell that starts with = + - @ (or tab / carriage return) as a formula, so a customer named
// =HYPERLINK(...) could phone home when the office opens an export. Such cells get a leading apostrophe (OWASP
// "CSV injection" guidance, https://owasp.org/www-community/attacks/CSV_Injection); plain numbers stay numbers.
export const csvCell = v => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t) && !/^[+-]?\d+(\.\d+)?$/.test(t)) t = `'${t}`;
  return /[",\r\n']/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
export const csv = rows => rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
export const downloadCsv = (name, rows) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv(rows)], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
Object.assign(ui, { csvCell, csv, downloadCsv });
