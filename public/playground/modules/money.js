// Money & supply chain module ("follow the dollar").
// Every cent traces from a quote, to stock, to a job, to Xero:
//   price book -> quote (GST by country, versions, 30-day expiry) -> job
//   supplier -> purchase order (approve, Xero PO draft) -> goods received (stock by location)
//   stock -> parts used on a job (job cost) ; supplier bill -> 3-way match -> Xero bill
//   subcontractor onboarding -> work order (accept/decline in portal) -> sub bill -> Xero bill + job cost
//   invoices -> AR ageing -> dunning drafts ; everything -> 13-week cash flow, profit by job/customer/region
// Implements kit.api.money: jobCost(jobId), addCost(jobId, {kind, cents, text}), priceBook().
import { localDay } from '../data.js';
// Shared with the server adapter (integrations/xero/): one mapper, so the CRM and Xero can't drift.
import { toXeroInvoice, toXeroPayment, toXeroCreditNote, toXeroAllocation, toXeroOverpayment, toXeroWriteOff, toXeroInvoiceStatus, ACCOUNTS as XERO_ACCOUNTS } from '../integrations/xero-map.js';
const DAY = 86400000;
const ABN_W = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
export const abnValid = v => { const d = String(v || '').replace(/\s/g, ''); return /^\d{11}$/.test(d) && d.split('').reduce((t, ch, i) => t + (Number(ch) - (i === 0 ? 1 : 0)) * ABN_W[i], 0) % 89 === 0; };
// NZBN is a 13-digit GS1 number (starts 94) with a mod-10 check digit.
export const nzbnValid = v => { const d = String(v || '').replace(/\s/g, ''); if (!/^94\d{11}$/.test(d)) return false; const s = d.slice(0, 12).split('').reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0); return (10 - s % 10) % 10 === Number(d[12]); };
const NZ_REGION = { Auckland: 'AKL', Canterbury: 'CAN', Waikato: 'WKO', Wellington: 'WGN', Otago: 'OTA', 'Bay of Plenty': 'BOP' };
const REGION_OPTIONS = ['AU-NSW', 'AU-ACT', 'AU-VIC', 'AU-QLD', 'AU-SA', 'AU-WA', 'AU-TAS', 'AU-NT', 'NZ-AKL', 'NZ-WKO', 'NZ-BOP', 'NZ-WGN', 'NZ-CAN', 'NZ-OTA'];

// ---------- line-level tax codes (CMP-02) ----------
// Xero tax types. Line amounts are always tax exclusive; GST is worked out on each line and rounded to the
// cent (half up), then the line GST amounts are added. This is how Xero totals an "Exclusive" invoice, so the
// CRM total and the Xero draft agree to the cent.
export const TAX = {
  OUTPUT: { pct: 10, name: 'GST on Income (10%)', short: 'GST 10%', where: ['AU'] },
  EXEMPTOUTPUT: { pct: 0, name: 'GST Free Income', short: 'GST-free', where: ['AU', 'NZ'] },
  OUTPUT2: { pct: 15, name: 'GST on Income (NZ 15%)', short: 'GST 15%', where: ['NZ'] },
};
export const lineGst = (exCents, code) => Math.round((exCents * (TAX[code]?.pct ?? 0)) / 100);
const defaultTax = country => (country === 'NZ' ? 'OUTPUT2' : 'OUTPUT');
const taxFor = (code, country) => (TAX[code]?.where.includes(country) ? code : defaultTax(country));
const taxOptions = country => Object.entries(TAX).filter(([, t]) => t.where.includes(country)).map(([k, t]) => [k, `${k} · ${t.name}`]);
// lines: [{ text, code?, qty?, unit?, ex, taxCode? }] -> per-line GST, totals and a by-code summary.
export function taxBreakdown(lines, country) {
  const rows = lines.map(l => { const taxCode = taxFor(l.taxCode, country); return { ...l, taxCode, gst: lineGst(l.ex, taxCode) }; });
  const byCode = {};
  for (const r of rows) { const b = (byCode[r.taxCode] ??= { base: 0, gst: 0 }); b.base += r.ex; b.gst += r.gst; }
  const codes = Object.keys(byCode);
  const sub = rows.reduce((t, r) => t + r.ex, 0), gst = rows.reduce((t, r) => t + r.gst, 0);
  return { rows, byCode, uniform: codes.length <= 1 ? codes[0] || defaultTax(country) : null, sub, gst, total: sub + gst, country };
}
const toCents = d => Math.round(Number(d) * 100);
const dollars = c => Math.round(c) / 100;

// ---------- integration queue (INT-01/02) ----------
const SYNC_MAX = 5; // attempts before a push goes to dead letters
const SYNC_BACKOFF = 30000; // 30 s, then 1, 2, 4 min
// What the simulated Xero file holds for invoices on day one, with two deliberate drifts for reconciliation.
function syncSeed(S, now, drift) {
  const at = new Date(now).toISOString();
  const rec = (id, customerId, cents, status, extra = {}) => {
    const c = S.customers.find(x => x.id === customerId), tax = lineGst(cents, defaultTax(c?.country));
    return [`invoice:${id}`, { key: `invoice:${id}`, type: 'invoice', number: id, contact: c?.name, currency: c?.country === 'NZ' ? 'NZD' : 'AUD', subtotal: cents, tax, total: cents + tax, status, creates: 1, writes: 1, calls: 1, remoteId: `XINV-${id}`, createdAt: at, updatedAt: at, note: 'Imported from Xero', ...extra }];
  };
  const records = Object.fromEntries([
    ...(S.money?.invoices || []).map(i => rec(i.id, i.customerId, i.cents, i.state)),
    ...S.jobs.filter(j => j.invoice).map(j => rec(j.invoice.id, j.customerId, j.invoice.cents, j.invoice.state)),
  ]);
  const log = [];
  if (drift) {
    const paid = records['invoice:INV-0298'], edited = records['invoice:INV-0304'];
    if (paid) { paid.status = 'PAID'; paid.note = 'Paid in Xero while the CRM was offline: the payment webhook never arrived'; }
    if (edited) { edited.subtotal = 192000; edited.tax = lineGst(192000, 'OUTPUT'); edited.total = edited.subtotal + edited.tax; edited.note = 'Edited directly in Xero: $50 after-hours surcharge added'; }
    log.push({ at: new Date(now - 3 * DAY).toISOString(), text: 'Webhook endpoint unreachable for 2 h (CRM maintenance). Missed Xero events are picked up by reconciliation.', ok: false });
  }
  return { outage: { xero: '', m365: '' }, items: [], records, idem: {}, inbound: [], seen: [], log };
}

// Stock code, category and spec for every part (template 5). Categories are the pills on Racking inventory.
const STOCK_CATS = ['Upright frames', 'Box beams', 'Base plates & anchors', 'Safety & locks', 'Fixings', 'PPE'];
const PART_META = {
  'UPR-3000': { code: 'RV-UP-3000', cat: 'Upright frames', spec: '3000 mm × 900 mm, 80 mm column' },
  'RV-UP-3600': { code: 'RV-UP-3600', cat: 'Upright frames', spec: '3600 mm × 900 mm, 80 mm column' },
  'RV-UP-4800': { code: 'RV-UP-4800', cat: 'Upright frames', spec: '4800 mm × 900 mm, 100 mm column' },
  'RV-UP-6000': { code: 'RV-UP-6000', cat: 'Upright frames', spec: '6000 mm × 1050 mm, 120 mm column' },
  'BEAM-2700': { code: 'RV-BM-2700', cat: 'Box beams', spec: '2700 mm, 2,000 kg per pair' },
  'RV-BM-1800': { code: 'RV-BM-1800', cat: 'Box beams', spec: '1800 mm, 1,800 kg per pair' },
  'RV-BM-3300': { code: 'RV-BM-3300', cat: 'Box beams', spec: '3300 mm, 2,200 kg per pair' },
  'RV-BM-3900': { code: 'RV-BM-3900', cat: 'Box beams', spec: '3900 mm, 2,500 kg per pair' },
  'BP-STD': { code: 'RV-BP-STD', cat: 'Base plates & anchors', spec: '150 × 150 mm, 2 anchor holes' },
  'RV-BP-HD': { code: 'RV-BP-HD', cat: 'Base plates & anchors', spec: '200 × 200 mm, 4 anchor holes' },
  'ANC-M12': { code: 'RV-AN-M12', cat: 'Base plates & anchors', spec: 'M12 chemical anchor, 110 mm embedment' },
  'RV-AN-120': { code: 'RV-AN-120', cat: 'Base plates & anchors', spec: 'M12 × 120 mm through-bolt' },
  'LOCK-BS': { code: 'RV-SL-BS', cat: 'Safety & locks', spec: 'Spring-steel beam safety lock' },
  'RV-SF-UPG': { code: 'RV-SF-UPG', cat: 'Safety & locks', spec: '600 mm high, bolted to floor' },
  'RV-SF-EOA': { code: 'RV-SF-EOA', cat: 'Safety & locks', spec: '1100 mm frame width, yellow powder coat' },
  'RV-SF-LSN': { code: 'RV-SF-LSN', cat: 'Safety & locks', spec: 'AS 4084 load sign, aluminium' },
  'RS-300': { code: 'RV-RS-300', cat: 'Fixings', spec: '300 mm row spacer with bolts' },
  'RV-FX-M10': { code: 'RV-FX-M10', cat: 'Fixings', spec: 'M10 × 25 mm, 50 per pack' },
  'RV-FX-SHM': { code: 'RV-FX-SHM', cat: 'Fixings', spec: '1, 2 and 3 mm shims, 30 per pack' },
  'PPE-GLV': { code: 'RV-PP-GLV', cat: 'PPE', spec: 'Cut level D, size L' },
  'PPE-HV': { code: 'RV-PP-HV', cat: 'PPE', spec: 'Day/night, AS/NZS 4602.1' },
  'RV-PP-FRZ': { code: 'RV-PP-FRZ', cat: 'PPE', spec: 'Insulated, for the Christchurch freezer store' },
};

// SAMPLE report history (template 7): 15 months of finished jobs before the CRM went live, so Reports has
// enough months to chart and a previous period to compare with. Clearly flagged sample: true.
// Labour is costed at $62/h (wage + 12% super + on-costs); material is parts at cost.
const CREWS = ['Mario Bianchi', 'Jordan Reid', 'Kai Walker', 'Ana Silva'];
function reportHistory(now) {
  let n = 20261;
  const rnd = () => (n = (n * 9301 + 49297) % 233280) / 233280;
  const pick = (a, b) => Math.round(a + rnd() * (b - a));
  const jobs = [], lost = [];
  const SVC = { inspection: [90000, 260000, 0.02, 0.0055], reinspection: [80000, 200000, 0.02, 0.005], repair: [250000, 900000, 0.34, 0.005], install: [600000, 1600000, 0.44, 0.004] };
  const nowD = new Date(now);
  let id = 1;
  // One block per calendar month, oldest first; the business grows from ~7 to ~22 jobs a month.
  for (let m = 15; m >= 0; m--) {
    const start = new Date(nowD.getFullYear(), nowD.getMonth() - m, 1), next = new Date(nowD.getFullYear(), nowD.getMonth() - m + 1, 1);
    const span = (Math.min(next.getTime(), now - DAY) - start.getTime()) / DAY; if (span <= 0) continue;
    const full = (next - start) / DAY, count = Math.round((7 + (15 - m) * 1 + pick(0, 2)) * (span / full));
    const at = () => new Date(start.getTime() + rnd() * span * DAY);
    for (let k = 0; k < count; k++) {
      const r = rnd(), service = r < 0.4 ? 'inspection' : r < 0.6 ? 'reinspection' : r < 0.92 ? 'repair' : 'install';
      const [lo, hi, matPct, hrsPerK] = SVC[service];
      const revenue = Math.round(pick(lo, hi) / 100) * 100;
      const material = Math.round(revenue * matPct * (0.85 + rnd() * 0.3));
      const hours = Math.max(3, Math.round((revenue / 100) * hrsPerK * (0.8 + rnd() * 0.4)));
      const crew = service === 'reinspection' && rnd() < 0.5 ? 'Ana Silva' : CREWS[Math.floor(rnd() * CREWS.length)];
      const date = at();
      const turnaround = 1.5 + rnd() * (service === 'install' ? 9 : 5);
      jobs.push({ id: `H-${String(id++).padStart(4, '0')}`, sample: true, date: localDay(date), service, crew, revenue, material, labour: hours * 6200, subs: service === 'install' && rnd() < 0.4 ? Math.round(revenue * 0.12) : 0, hours, enquiryAt: new Date(date - (turnaround + 3) * DAY).toISOString(), approvedAt: new Date(date - 3 * DAY).toISOString(), rating: Math.round((4 + rnd()) * 10) / 10 });
    }
    const lostN = Math.round((4 + pick(0, 4)) * (span / full));
    for (let k = 0; k < lostN; k++) lost.push({ id: `HQ-${id++}`, sample: true, date: localDay(at()) });
  }
  return { jobs, lost };
}

function seed(S, now) {
  const d = n => localDay(now + n * DAY);
  const iso = n => new Date(now + n * DAY).toISOString();
  Object.assign(S.counters, { po: 1004, grn: 2003, bill: 3004, mq: 1004, wo: 506, minv: 306, pay: 1002, cn: 501, op: 201, woff: 101 });
  const suppliers = [
    { id: 'SUP-01', name: 'Apex Rack Parts Pty Ltd', category: 'Racking parts', abn: '53 210 293 003', country: 'AU', terms: '30 days end of month', termsDays: 30, contacts: [{ name: 'Dean Kowalski', role: 'Trade sales', email: 'orders@apexrackparts.example', phone: '02 9000 1101' }], notes: 'Uprights, beams, base plates and row spacers. Next-day to Smithfield.' },
    { id: 'SUP-02', name: 'Boltline Fixings', category: 'Fixings & anchors', abn: '61 310 459 302', country: 'AU', terms: '14 days', termsDays: 14, contacts: [{ name: 'Mei Tan', role: 'Account manager', email: 'mei@boltline.example', phone: '02 9000 2202' }], notes: 'Chemical anchors, beam safety locks.' },
    { id: 'SUP-03', name: 'SafeWorks PPE', category: 'PPE & safety', abn: '74 410 134 623', country: 'AU', terms: '7 days', termsDays: 7, contacts: [{ name: 'Gus Ferreira', role: 'Sales', email: 'sales@safeworks.example', phone: '1300 000 303' }], notes: 'Cut-resistant gloves, hi-vis, hard hats, freezer PPE.' },
    { id: 'SUP-04', name: 'Fleetcare Vehicle Services', category: 'Vehicle', abn: '12 510 150 461', country: 'AU', terms: '30 days', termsDays: 30, contacts: [{ name: 'Lou Haddad', role: 'Fleet desk', email: 'fleet@fleetcare.example', phone: '02 9000 4404' }], notes: 'Van servicing, tyres and fuel cards for both vans.' },
  ];
  const parts = [
    { sku: 'UPR-3000', name: 'Upright frame 3000 mm', supplierId: 'SUP-01', costCents: 18500, unit: 'each' },
    { sku: 'BEAM-2700', name: 'Box beam 2700 mm', supplierId: 'SUP-01', costCents: 9500, unit: 'each' },
    { sku: 'BP-STD', name: 'Base plate (standard)', supplierId: 'SUP-01', costCents: 2800, unit: 'each' },
    { sku: 'RS-300', name: 'Row spacer 300 mm', supplierId: 'SUP-01', costCents: 1400, unit: 'each' },
    { sku: 'ANC-M12', name: 'Chemical anchor M12', supplierId: 'SUP-02', costCents: 450, unit: 'each' },
    { sku: 'LOCK-BS', name: 'Beam safety lock', supplierId: 'SUP-02', costCents: 120, unit: 'each' },
    { sku: 'PPE-GLV', name: 'Cut-resistant gloves (pair)', supplierId: 'SUP-03', costCents: 900, unit: 'pair' },
    { sku: 'PPE-HV', name: 'Hi-vis vest', supplierId: 'SUP-03', costCents: 1200, unit: 'each' },
  ];
  // Round 3: the racking catalogue (template 5). Original SKUs keep their Xero item codes; every part also
  // carries a RACKVANT stock code (RV-...), a category and a spec line.
  parts.push(
    { sku: 'RV-UP-3600', name: 'Standard upright frame', supplierId: 'SUP-01', costCents: 21500, unit: 'each' },
    { sku: 'RV-UP-4800', name: 'Heavy duty upright frame', supplierId: 'SUP-01', costCents: 31800, unit: 'each' },
    { sku: 'RV-UP-6000', name: 'High-bay upright frame', supplierId: 'SUP-01', costCents: 42900, unit: 'each' },
    { sku: 'RV-BM-1800', name: 'Box beam (pair)', supplierId: 'SUP-01', costCents: 7400, unit: 'pair' },
    { sku: 'RV-BM-3300', name: 'Box beam (pair)', supplierId: 'SUP-01', costCents: 12600, unit: 'pair' },
    { sku: 'RV-BM-3900', name: 'Box beam (pair)', supplierId: 'SUP-01', costCents: 15900, unit: 'pair' },
    { sku: 'RV-BP-HD', name: 'Heavy duty base plate', supplierId: 'SUP-01', costCents: 4600, unit: 'each' },
    { sku: 'RV-AN-120', name: 'Baseplate anchor bolts', supplierId: 'SUP-02', costCents: 380, unit: 'each' },
    { sku: 'RV-SF-UPG', name: 'Upright guard', supplierId: 'SUP-01', costCents: 6900, unit: 'each' },
    { sku: 'RV-SF-EOA', name: 'End-of-aisle barrier', supplierId: 'SUP-01', costCents: 38500, unit: 'each' },
    { sku: 'RV-SF-LSN', name: 'Load sign (safe working load)', supplierId: 'SUP-02', costCents: 1650, unit: 'each' },
    { sku: 'RV-FX-M10', name: 'Frame bracing bolt pack', supplierId: 'SUP-02', costCents: 2200, unit: 'pack' },
    { sku: 'RV-FX-SHM', name: 'Base plate shim pack', supplierId: 'SUP-02', costCents: 1850, unit: 'pack' },
    { sku: 'RV-PP-FRZ', name: 'Freezer jacket (-30 °C)', supplierId: 'SUP-03', costCents: 14900, unit: 'each' },
  );
  for (const p of parts) Object.assign(p, PART_META[p.sku] || {});
  const locations = [{ id: 'WH', name: 'Warehouse · Smithfield NSW' }, { id: 'VAN-1', name: 'Van 1 · Jordan' }, { id: 'VAN-2', name: 'Van 2 · Ana' }];
  const st = (wh, v1, v2) => ({ WH: wh, 'VAN-1': v1, 'VAN-2': v2 });
  const stock = { 'UPR-3000': st(6, 0, 1), 'BEAM-2700': st(14, 2, 2), 'BP-STD': st(5, 3, 1), 'RS-300': st(20, 4, 4), 'ANC-M12': st(18, 12, 8), 'LOCK-BS': st(120, 30, 6), 'PPE-GLV': st(8, 2, 2), 'PPE-HV': st(9, 2, 2),
    'RV-UP-3600': st(12, 0, 0), 'RV-UP-4800': st(9, 0, 0), 'RV-UP-6000': st(3, 0, 0), 'RV-BM-1800': st(26, 2, 0), 'RV-BM-3300': st(18, 0, 0), 'RV-BM-3900': st(4, 0, 0), 'RV-BP-HD': st(16, 2, 2), 'RV-AN-120': st(0, 0, 0),
    'RV-SF-UPG': st(14, 2, 1), 'RV-SF-EOA': st(2, 0, 0), 'RV-SF-LSN': st(40, 6, 4), 'RV-FX-M10': st(30, 4, 3), 'RV-FX-SHM': st(22, 3, 2), 'RV-PP-FRZ': st(1, 0, 2) };
  const reorder = { 'UPR-3000': st(4, 1, 1), 'BEAM-2700': st(8, 2, 2), 'BP-STD': st(6, 2, 2), 'RS-300': st(10, 2, 2), 'ANC-M12': st(40, 8, 8), 'LOCK-BS': st(50, 10, 10), 'PPE-GLV': st(6, 2, 2), 'PPE-HV': st(6, 1, 1),
    'RV-UP-3600': st(4, 0, 0), 'RV-UP-4800': st(4, 0, 0), 'RV-UP-6000': st(2, 0, 0), 'RV-BM-1800': st(10, 0, 0), 'RV-BM-3300': st(8, 0, 0), 'RV-BM-3900': st(6, 0, 0), 'RV-BP-HD': st(6, 1, 1), 'RV-AN-120': st(24, 4, 4),
    'RV-SF-UPG': st(6, 1, 1), 'RV-SF-EOA': st(1, 0, 0), 'RV-SF-LSN': st(15, 2, 2), 'RV-FX-M10': st(10, 2, 2), 'RV-FX-SHM': st(8, 1, 1), 'RV-PP-FRZ': st(2, 0, 1) };
  // Parts set aside for booked work (make-safe kits carried to inspections, parts picked for installs).
  const reservations = [
    { sku: 'LOCK-BS', loc: 'VAN-1', qty: 12, ref: 'J-2002', why: 'Make-safe kit for the Port Botany inspection' },
    { sku: 'ANC-M12', loc: 'VAN-1', qty: 8, ref: 'J-2002', why: 'Make-safe kit for the Port Botany inspection' },
    { sku: 'RV-UP-4800', loc: 'WH', qty: 4, ref: 'Q-1001', why: 'Picked for Run C upright replacement (Brisbane south DC)' },
    { sku: 'RV-SF-UPG', loc: 'WH', qty: 6, ref: 'Q-1001', why: 'Upright guards quoted with the Run C repair' },
    { sku: 'RV-BM-3300', loc: 'WH', qty: 6, ref: 'Q-1002', why: 'Held for Perth airport warehouse if the first inspection finds damage' },
  ];
  const priceBook = [
    { code: 'INSP-BAY', name: 'Racking inspection per bay (AS 4084.2 visual)', cents: 2800, unit: 'bay' },
    { code: 'CALLOUT', name: 'Call-out fee', cents: 18000, unit: 'visit' },
    { code: 'TRAVEL', name: 'Travel beyond 50 km', cents: 110, unit: 'km' },
    { code: 'UPRIGHT', name: 'Upright frame supply and fit', cents: 46500, unit: 'each', sku: 'UPR-3000' },
    { code: 'BEAM', name: 'Beam supply and fit', cents: 31000, unit: 'each', sku: 'BEAM-2700' },
    { code: 'BASEPLATE', name: 'Base plate supply and fit', cents: 12000, unit: 'each', sku: 'BP-STD' },
    { code: 'ROWSPACER', name: 'Row spacer supply and fit', cents: 6500, unit: 'each', sku: 'RS-300' },
    { code: 'LAB-HR', name: 'Labour hour (repair crew)', cents: 11500, unit: 'hour' },
    { code: 'SAFETYLOCK', name: 'Beam safety lock supply and fit', cents: 1995, unit: 'each', sku: 'LOCK-BS' },
    { code: 'EXPORTKIT', name: 'Spare parts kit shipped overseas (export)', cents: 24990, unit: 'kit', tax: 'EXEMPTOUTPUT' },
  ];
  const pos = [
    { id: 'PO-1001', supplierId: 'SUP-01', jobId: null, deliverTo: 'WH', status: 'received', createdAt: iso(-24), approvedBy: 'Mario (owner)', lines: [{ sku: 'UPR-3000', qty: 4, costCents: 18500, received: 4 }, { sku: 'BEAM-2700', qty: 8, costCents: 9500, received: 8 }] },
    { id: 'PO-1002', supplierId: 'SUP-03', jobId: null, deliverTo: 'WH', status: 'part received', createdAt: iso(-9), approvedBy: 'Office admin', lines: [{ sku: 'PPE-GLV', qty: 12, costCents: 900, received: 6 }, { sku: 'PPE-HV', qty: 6, costCents: 1200, received: 6 }] },
    { id: 'PO-1003', supplierId: 'SUP-02', jobId: null, deliverTo: 'WH', status: 'sent', createdAt: iso(-2), approvedBy: 'Office admin', lines: [{ sku: 'ANC-M12', qty: 50, costCents: 450, received: 0 }] },
  ];
  const receipts = [
    { id: 'GRN-2001', poId: 'PO-1001', loc: 'WH', at: iso(-20), lines: [{ sku: 'UPR-3000', qty: 4 }, { sku: 'BEAM-2700', qty: 8 }], by: 'Office admin' },
    { id: 'GRN-2002', poId: 'PO-1002', loc: 'WH', at: iso(-5), lines: [{ sku: 'PPE-GLV', qty: 6 }, { sku: 'PPE-HV', qty: 6 }], by: 'Office admin' },
  ];
  const bills = [
    { id: 'BILL-3001', kind: 'supplier', supplierId: 'SUP-01', poId: 'PO-1001', ref: 'APX-77812', lines: [{ sku: 'UPR-3000', qty: 4, unitCents: 18500 }, { sku: 'BEAM-2700', qty: 8, unitCents: 9500 }], status: 'approved', issued: d(-19), due: d(11), createdAt: iso(-19) },
    { id: 'BILL-3002', kind: 'supplier', supplierId: 'SUP-03', poId: 'PO-1002', ref: 'SW-20931', lines: [{ sku: 'PPE-GLV', qty: 12, unitCents: 900 }, { sku: 'PPE-HV', qty: 6, unitCents: 1200 }], status: 'awaiting approval', issued: d(-4), due: d(3), createdAt: iso(-4) },
    { id: 'BILL-3003', kind: 'expense', supplierId: 'SUP-04', poId: null, ref: 'FC-5520', text: 'Van 1 service and two tyres', cents: 86000, status: 'approved', issued: d(-6), due: d(24), createdAt: iso(-6) },
  ];
  // Existing Xero invoices (imported on first sync) with varied age, so AR ageing has every bucket.
  const invoices = [
    { id: 'INV-0291', customerId: 'C-003', siteId: 'S-004', text: 'Repair: base plates and anchors, Run C', cents: 412000, issued: d(-126), due: d(-112), state: 'AUTHORISED' },
    { id: 'INV-0295', customerId: 'C-004', siteId: 'S-005', text: 'Racking audit scoping visit', cents: 96000, issued: d(-82), due: d(-68), state: 'AUTHORISED' },
    { id: 'INV-0298', customerId: 'C-002', siteId: 'S-003', text: 'Freezer store repair (NZ)', cents: 238000, issued: d(-55), due: d(-41), state: 'AUTHORISED' },
    { id: 'INV-0301', customerId: 'C-001', siteId: 'S-001', text: 'Urgent call-out, Run B upright', cents: 154000, issued: d(-26), due: d(-12), state: 'AUTHORISED' },
    { id: 'INV-0303', customerId: 'C-005', siteId: 'S-006', text: 'Yard store inspection (NZ)', cents: 61000, issued: d(-9), due: d(5), state: 'AUTHORISED' },
    { id: 'INV-0304', customerId: 'C-001', siteId: 'S-002', text: 'Beam replacement, Run A', cents: 187000, issued: d(-4), due: d(10), state: 'AUTHORISED' },
    { id: 'INV-0289', customerId: 'C-003', siteId: 'S-004', text: 'Annual inspection 2025', cents: 112000, issued: d(-150), due: d(-136), state: 'PAID', paidAt: d(-130) },
  ];
  const mkq = (number, version, customerId, siteId, title, lines, createdDays, status, sentDays) => ({ id: `${number}-v${version}`, number, version, customerId, siteId, title, lines, status, createdAt: iso(createdDays), sentAt: sentDays == null ? null : iso(sentDays), expires: d((sentDays ?? createdDays) + 30) });
  const L = (code, qty) => { const p = priceBook.find(x => x.code === code); return { code, name: p.name, unit: p.unit, qty, cents: p.cents }; };
  const quotes = [
    mkq('Q-1001', 1, 'C-003', 'S-004', 'Run C upright and beam replacement', [L('UPRIGHT', 2), L('BEAM', 4), L('LAB-HR', 6)], -14, 'superseded', -14),
    mkq('Q-1001', 2, 'C-003', 'S-004', 'Run C upright and beam replacement', [L('UPRIGHT', 2), L('BEAM', 4), L('ROWSPACER', 2), L('LAB-HR', 6)], -6, 'sent', -6),
    mkq('Q-1002', 1, 'C-004', 'S-005', 'First inspection, Perth airport warehouse', [L('INSP-BAY', 12), L('CALLOUT', 1), L('TRAVEL', 40)], -45, 'sent', -42),
    mkq('Q-1003', 1, 'C-005', 'S-006', 'Hamilton yard store re-inspection', [L('INSP-BAY', 10), L('CALLOUT', 1)], -1, 'draft', null),
  ];
  const subs = {
    'SC-01': { taxId: '86 610 609 763', swms: true, swmsAt: d(-60), agreement: true, agreementSigned: 'K. Doyle, 3 Feb 2026' },
    'SC-02': { taxId: '24 710 245 489', swms: true, swmsAt: d(-120), agreement: true, agreementSigned: 'R. Patel, 18 Mar 2026' },
    'SC-03': { taxId: '9429041112229', swms: true, swmsAt: d(-200), agreement: true, agreementSigned: 'H. Ngata, 2 Jun 2025' },
    'SC-04': { taxId: '47 810 126 704', swms: true, swmsAt: d(-30), agreement: true, agreementSigned: 'C. Bell, 9 Sep 2026' },
    'SC-05': { taxId: '12 345 678 901', swms: false, swmsAt: null, agreement: false, agreementSigned: '' },
  };
  if (!S.subcontractors.some(s => s.id === 'SC-05')) S.subcontractors.push({ id: 'SC-05', name: 'Hunter Valley Rack Co', trade: 'Racking repair', regions: 'NSW (Hunter)', insuranceExpiry: d(220), competence: 'Onboarding in progress', rating: 0, active: false });
  // A finished, paid repair from before the CRM went live (imported from Xero), so profit and scorecards have history.
  // Kept in the money namespace, not S.jobs, so it never shows up as a live job.
  const history = [{ id: 'J-1987', type: 'repair', title: 'Replace two uprights, Run C (imported)', customerId: 'C-003', siteId: 'S-004', revenue: 131000, invoiceId: 'XI-0360', closedAt: d(-70) }];
  const wo = (id, jobId, subId, dueDays, doneDays, valueCents, rating, callbacks = 0) => ({ id, jobId, subId, status: 'completed', due: d(dueDays), createdAt: iso(dueDays - 7), completedAt: iso(doneDays), valueCents, rating, callbacks, scope: ['Historic work order (sample)'], note: '' });
  const workOrders = [
    wo('WO-501', 'J-1987', 'SC-02', -95, -95, 78000, 4),
    wo('WO-502', 'J-1951', 'SC-01', -150, -150, 52000, 5),
    wo('WO-503', 'J-1960', 'SC-01', -120, -117, 61000, 4, 1),
    wo('WO-504', 'J-1972', 'SC-01', -80, -80, 44000, 5),
    wo('WO-505', 'J-1979', 'SC-04', -60, -61, 97000, 5),
  ];
  const costs = [
    { id: 'CST-1', jobId: 'J-1987', kind: 'parts', cents: 37000, text: '2 × Upright frame 3000 mm from Warehouse', at: iso(-96) },
    { id: 'CST-2', jobId: 'J-1987', kind: 'subs', cents: 78000, text: 'Queensland Rack Services bill QRS-118 (WO-501)', at: iso(-90) },
    { id: 'CST-3', jobId: 'J-2004', kind: 'other', cents: 6500, text: 'Tolls and parking, Eastern Creek', at: iso(-200) },
  ];
  S.money = {
    suppliers, parts, locations, stock, reorder, reservations, priceBook, pos, receipts, bills, invoices, quotes, subs, workOrders, costs, history,
    // INV-0301 was part paid in Xero before go-live (a $500 deposit), so receivables show a balance due from day one.
    ledger: { payments: [{ id: 'PAY-1001', invoiceId: 'INV-0301', customerId: 'C-001', cents: 50000, received: 50000, date: d(-6), ref: 'HARB-EFT-2231', method: 'EFT', at: iso(-6), by: 'Imported from Xero' }], credits: [], overpays: [], writeoffs: [] },
    invMeta: {}, dunning: [{ invoiceId: 'INV-0291', level: 'polite', at: iso(-100) }, { invoiceId: 'INV-0291', level: 'firm', at: iso(-70) }],
    regionMap: {},
    settings: { openingCents: 4200000, payrollWeekCents: 1456000, payrollNote: '6 staff: wages + 12% super, paid weekly (Payday Super applies from 1 July 2026)' },
    xero: {
      linked: { 'C-001': 'XC-1001', 'C-002': 'XC-1002', 'C-003': 'XC-1003', 'C-004': 'XC-1004', 'SUP-01': 'XC-2001', 'SUP-02': 'XC-2002', 'SUP-03': 'XC-2003', 'SC-01': 'XC-3001', 'SC-02': 'XC-3002', 'SC-03': 'XC-3003', 'SC-04': 'XC-3004', 'INSP-BAY': 'XI-INSP-BAY', 'CALLOUT': 'XI-CALLOUT', 'TRAVEL': 'XI-TRAVEL', 'UPRIGHT': 'XI-UPRIGHT', 'BEAM': 'XI-BEAM', 'BASEPLATE': 'XI-BASEPLATE', 'LAB-HR': 'XI-LAB-HR', 'AU-NSW': 'T-1', 'AU-QLD': 'T-2', 'AU-WA': 'T-3', 'NZ-CAN': 'T-4' },
      log: [{ at: iso(-1), text: 'Nightly sync (simulated): 0 created, 7 invoices refreshed, 1 payment pulled (INV-0289)', ok: true }],
    },
  };
  S.money.sync = syncSeed(S, now, true);
  S.money.reportHistory = reportHistory(now);
}

function install(kit) {
  const { esc, money, fmtDate, tag, head, btn, field, modal, wrap, rule, toast, sum } = kit;
  const M = () => kit.S.money;
  const staff = () => ['owner', 'office'].includes(kit.role);
  const today = () => kit.today();
  const supplier = id => M().suppliers.find(s => s.id === id);
  const part = sku => M().parts.find(p => p.sku === sku);
  const locName = id => M().locations.find(l => l.id === id)?.name || id;
  const po = id => M().pos.find(p => p.id === id);
  const bill = id => M().bills.find(b => b.id === id);
  const quote = id => M().quotes.find(q => q.id === id);
  const wo = id => M().workOrders.find(w => w.id === id);
  const cents = v => Math.round(Number(v) * 100);
  const qtyOf = (sku, loc) => M().stock[sku]?.[loc] ?? 0;
  const setQty = (sku, loc, n) => { (M().stock[sku] ??= {})[loc] = n; };
  const notify = (roleKey, text, ref) => { try { kit.api.notify?.(roleKey, text, ref); } catch (e) { console.error(e); } };
  const audit = entry => { try { kit.api.audit?.(entry); } catch (e) { console.error(e); } };
  const crumb = (href, label) => `<a href="#/${href}">${esc(label)}</a> /`;
  const staffOnly = () => rule(staff(), 'Only the owner or office can do this. Change "Playing as".');

  // ---------- regions & tax ----------
  function regionOf(siteId) {
    if (M().regionMap[siteId]) return M().regionMap[siteId];
    const s = kit.site(siteId); if (!s) return 'Unmapped';
    if (s.country === 'NZ') return NZ_REGION[s.region] ? `NZ-${NZ_REGION[s.region]}` : 'Unmapped';
    return REGION_OPTIONS.includes(`AU-${s.region}`) ? `AU-${s.region}` : 'Unmapped';
  }
  const ccy = c => (c?.country === 'NZ' ? 'NZD' : 'AUD');
  const gstPct = c => Math.round(kit.gstRate(c) * 100);

  // ---------- job costing (kit.api.money) ----------
  function jobRevenue(j) {
    if (!j) return 0;
    if (j.invoice) return j.invoice.cents;
    return j.type === 'repair' ? sum(j.lines || [], l => l.cents) : kit.jobTotal(j);
  }
  function labourOf(jobId) { try { return Math.round(Number(kit.api.people?.labourCents?.(jobId)) || 0); } catch { return 0; } }
  function jobCost(jobId) {
    const j = kit.job(jobId), past = (M().history || []).find(x => x.id === jobId);
    const cs = M().costs.filter(c => c.jobId === jobId);
    const revenue = j ? jobRevenue(j) : past?.revenue || 0;
    const labour = labourOf(jobId);
    const parts = sum(cs.filter(c => c.kind === 'parts'), c => c.cents);
    const subs = sum(cs.filter(c => c.kind === 'subs'), c => c.cents);
    const other = sum(cs.filter(c => c.kind === 'other'), c => c.cents);
    const cost = labour + parts + subs + other;
    const margin = revenue - cost;
    return { revenue, labour, parts, subs, other, cost, margin, marginPct: revenue ? Math.round((margin / revenue) * 1000) / 10 : 0 };
  }
  function addCost(jobId, { kind = 'other', cents: c = 0, text = '', ...extra } = {}) {
    rule(['parts', 'subs', 'other'].includes(kind), 'Cost type must be parts, subs or other.');
    rule(Number.isInteger(c) && c > 0, 'Cost must be a positive amount in cents.');
    const entry = { id: `CST-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, jobId, kind, cents: c, text, at: new Date().toISOString(), by: kit.who().label, ...extra };
    M().costs.push(entry);
    kit.emit('money:cost', { jobId, cost: entry });
    return entry;
  }
  const priceBook = () => M().priceBook.map(({ code, name, cents: c, unit }) => ({ code, name, cents: c, unit }));
  kit.api.money = { jobCost, addCost, priceBook, regionOf, taxBreakdown, lineGst, TAX };

  // ---------- stock ----------
  const lowStock = () => M().parts.flatMap(p => M().locations.map(l => ({ p, l, qty: qtyOf(p.sku, l.id), point: M().reorder[p.sku]?.[l.id] ?? 0 }))).filter(x => x.point > 0 && x.qty <= x.point);
  const poTotal = p => sum(p.lines, l => l.qty * l.costCents);
  function partsForRepair(j) {
    const need = {};
    const addP = (sku, n) => { need[sku] = (need[sku] || 0) + n; };
    const refs = (j.actionRefs || []).map(([jid, fid]) => kit.job(jid)?.findings.find(f => f.id === fid)).filter(Boolean);
    const risks = refs.length ? refs.map(f => f.risk) : (j.lines || []).filter(l => !/labour/i.test(l.text)).map(l => (/urgent|replace/i.test(l.text) ? 'red' : 'amber'));
    for (const r of risks) {
      if (r === 'red') { addP('UPR-3000', 1); addP('BEAM-2700', 2); addP('LOCK-BS', 4); addP('ANC-M12', 4); }
      else { addP('BP-STD', 1); addP('ANC-M12', 4); }
    }
    return Object.entries(need).map(([sku, qty]) => ({ sku, qty }));
  }

  // ---------- bills & 3-way match ----------
  const billTotal = b => (b.kind === 'supplier' ? sum(b.lines, l => l.qty * l.unitCents) : b.cents);
  function matchProblems(b) {
    if (b.kind === 'sub') {
      const w = wo(b.woId); const out = [];
      if (!w) out.push('No work order found for this bill.');
      else {
        if (w.status !== 'completed') out.push(`Work order ${w.id} is not completed yet.`);
        if (b.cents > w.valueCents) out.push(`Bill ${money(b.cents)} is more than work order ${w.id} value ${money(w.valueCents)}. Ask for a variation first.`);
      }
      return out;
    }
    if (b.kind !== 'supplier') return [];
    const p = po(b.poId); if (!p) return ['No purchase order found for this bill.'];
    const out = [];
    b.lines.forEach((l, i) => {
      const pl = p.lines[i]; if (!pl) { out.push(`${l.sku} is not on ${p.id}.`); return; }
      const name = part(l.sku)?.name || l.sku;
      const billedElsewhere = sum(M().bills.filter(x => x.id !== b.id && x.poId === p.id && x.status !== 'rejected'), x => x.lines[i]?.qty || 0);
      const receivable = pl.received - billedElsewhere;
      if (l.qty > pl.qty - billedElsewhere) out.push(`${name}: billed ${l.qty}, but ${p.id} only ordered ${pl.qty - billedElsewhere} still to bill.`);
      else if (l.qty > receivable) out.push(`${name}: billed ${l.qty}, but only ${Math.max(0, receivable)} received. Wait for the goods or ask for a credit.`);
      if (l.unitCents > Math.round(pl.costCents * 1.02)) out.push(`${name}: price ${money(l.unitCents)} is above the PO price ${money(pl.costCents)}.`);
    });
    return out;
  }
  const billState = b => (['approved', 'paid', 'rejected'].includes(b.status) ? b.status : matchProblems(b).length ? 'on hold' : b.kind === 'expense' ? 'awaiting approval' : 'matched');

  // ---------- receivables ----------
  function arInvoices() {
    const seeded = M().invoices.filter(i => i.state !== 'PAID').map(i => ({ ...i, source: 'Xero' }));
    const fromJobs = kit.S.jobs.filter(j => j.invoice && j.invoice.state !== 'PAID').map(j => {
      const meta = M().invMeta[j.invoice.id] || {};
      const issued = meta.issued || today();
      return { id: j.invoice.id, customerId: j.customerId, siteId: j.siteId, jobId: j.id, text: `${j.type === 'repair' ? 'Repair' : 'Inspection'} ${j.id}`, cents: j.invoice.cents, gst: invTax(j).gst, issued, due: meta.due || kit.addDays(issued, 14), state: j.invoice.state, source: 'CRM' };
    });
    return [...seeded, ...fromJobs].filter(i => !VOID.includes(i.state)).map(i => {
      const c = kit.customer(i.customerId);
      const gst = i.gst ?? (i.lines ? taxBreakdown(i.lines, c?.country).gst : Math.round(i.cents * kit.gstRate(c)));
      const L = ledgerOf(i.id);
      return { ...i, gst, total: i.cents + gst, overdue: -kit.daysUntil(i.due), c, paid: L ? L.paid : 0, credited: L ? L.credited : 0, balance: L ? L.balance : i.cents + gst, label: L?.label || 'Unpaid', tone: L?.tone || 'blue' };
    }).filter(i => i.balance > 0 || i.state === 'DRAFT');
  }
  const BUCKETS = [['Current', i => i.overdue <= 0], ['1–30 days', i => i.overdue >= 1 && i.overdue <= 30], ['31–60 days', i => i.overdue > 30 && i.overdue <= 60], ['61–90 days', i => i.overdue > 60 && i.overdue <= 90], ['90+ days', i => i.overdue > 90]];
  const lastDun = id => M().dunning.filter(d => d.invoiceId === id).sort((a, b) => b.at.localeCompare(a.at))[0];
  function dunLevel(inv) {
    const n = M().dunning.filter(d => d.invoiceId === inv.id).length;
    if (inv.overdue > 60 || n >= 2) return 'final';
    if (inv.overdue > 30 || n >= 1) return 'firm';
    return 'polite';
  }
  function dunText(inv, level) {
    const who = inv.c?.contacts?.[0]?.name || 'there';
    const part = inv.paid + inv.credited > 0;
    const amt = `${money(inv.balance ?? inv.total)} ${ccy(inv.c)} (inc GST)${part ? `, the balance left of ${money(inv.total)} after ${money(inv.paid + inv.credited)} paid or credited` : ''}`;
    const subj = { polite: `Friendly reminder: invoice ${inv.id} is now due`, firm: `Second notice: invoice ${inv.id} is ${inv.overdue} days overdue`, final: `Final notice: invoice ${inv.id} is ${inv.overdue} days overdue` }[level];
    const body = {
      polite: `Hi ${who},\n\nA quick reminder that invoice ${inv.id} for ${amt} was due on ${fmtDate(inv.due)}. If it is already on its way, thank you and please ignore this note.\n\nYou can pay by EFT using the details on the invoice. Let us know if you need a copy.\n\nKind regards,\nRACKVANT accounts`,
      firm: `Hi ${who},\n\nInvoice ${inv.id} for ${amt} is now ${inv.overdue} days past its due date of ${fmtDate(inv.due)}, and we have not yet received payment.\n\nPlease arrange payment within 7 days, or reply to let us know when it will be paid or if anything on the invoice needs fixing.\n\nKind regards,\nRACKVANT accounts`,
      final: `Hi ${who},\n\nThis is our final reminder about invoice ${inv.id} for ${amt}, now ${inv.overdue} days overdue.\n\nPlease pay within 7 days. If we have not heard from you, we will need to put new bookings on hold until the account is up to date. If there is a problem, call us and we will work it out together.\n\nKind regards,\nRACKVANT accounts`,
    }[level];
    return { subj, body };
  }
  function draftDun(inv) {
    const level = dunLevel(inv); const { subj, body } = dunText(inv, level);
    const ob = kit.send('Outlook', `Overdue reminder (${level})`, inv.c?.contacts?.[0]?.email || inv.c?.name, subj, body, inv.id, 'Draft (not sent)');
    M().dunning.push({ invoiceId: inv.id, level, at: new Date().toISOString() });
    sync.enqueue({ system: 'm365', op: 'mail-draft', key: `m365:mail:dunning:${inv.id}:${M().dunning.filter(d => d.invoiceId === inv.id).length}`, ref: inv.id, label: `Outlook draft: ${level} reminder for ${inv.id}`, outboxId: ob.id, payload: { mailbox: 'accounts@rackvant.example', to: ob.to, subject: subj, isDraft: true } });
    return level;
  }

  // ---------- subcontractor onboarding ----------
  const subRec = id => (M().subs[id] ??= { taxId: '', swms: false, swmsAt: null, agreement: false, agreementSigned: '' });
  function subChecks(s) {
    const r = subRec(s.id); const nz = /^94/.test(String(r.taxId).replace(/\s/g, ''));
    const idOk = nz ? nzbnValid(r.taxId) : abnValid(r.taxId);
    return [
      ['ABN / NZBN', idOk, idOk ? `${nz ? 'NZBN' : 'ABN'} ${r.taxId} passes the checksum` : `${r.taxId ? `"${r.taxId}" fails the ${nz ? 'NZBN' : 'ABN'} checksum` : 'No ABN or NZBN recorded'}`],
      ['Insurance certificate', kit.daysUntil(s.insuranceExpiry) >= 0, kit.daysUntil(s.insuranceExpiry) >= 0 ? `Public liability current to ${fmtDate(s.insuranceExpiry)}` : `Expired ${fmtDate(s.insuranceExpiry)}`],
      ['SWMS on file', !!r.swms, r.swms ? `Received ${fmtDate(r.swmsAt)}` : 'No SWMS (safe work method statement) for racking repair on file'],
      ['Subcontractor agreement', !!r.agreement, r.agreement ? `Signed: ${r.agreementSigned}` : 'Not signed'],
    ];
  }
  function subBlock(subId) {
    const s = kit.sub(subId); if (!s) return 'Pick a subcontractor.';
    const bad = subChecks(s).filter(c => !c[1]);
    if (bad.length) return `${s.name} can't be assigned: ${bad.map(b => b[2]).join('; ')}.`;
    if (s.active === false) return `${s.name} passed every check but has not been activated yet. Activate them in Subcontractor onboarding.`;
    return '';
  }
  // Gate the core "Assign subcontractor & book" form on full onboarding (not only insurance).
  const coreAssign = kit.A['repair-assign'];
  kit.A['repair-assign'] = el => {
    coreAssign(el);
    const form = kit.$('#modal-form'); const inner = form.onsubmit;
    form.querySelectorAll('select[name="sub"] option').forEach(o => { const why = subBlock(o.value); if (why && !/EXPIRED/.test(o.textContent)) o.textContent += ' · not cleared to work'; });
    form.onsubmit = e => {
      if (e.submitter?.value === 'ok') { const why = subBlock(form.querySelector('[name="sub"]')?.value); if (why) { e.preventDefault(); toast(why); return; } }
      return inner?.call(form, e);
    };
  };

  // ---------- events ----------
  kit.on('invoice:drafted', ({ job: j, invoice }) => {
    const m = kit.S.money; if (!m || !invoice) return;
    m.invMeta[invoice.id] ??= { issued: today(), due: kit.addDays(today(), 14) };
    if (!j) return;
    // Rewrite the core outbox record so the human-readable tax invoice shows every line with its tax code,
    // then push the Xero draft through the integration queue (idempotency key = the invoice number).
    const ob = kit.S.outbox.find(o => o.channel === 'Xero' && o.kind === 'Invoice draft' && o.subject === `Invoice ${invoice.id}`);
    if (ob) ob.body = invoiceText(j);
    pushInvoice(j, ob?.id);
  });
  kit.on('invoice:paid', ({ invoice }) => { const r = invoice && kit.S.money?.sync?.records[`invoice:${invoice.id}`]; if (r && r.status !== 'PAID') { r.status = 'PAID'; r.updatedAt = new Date().toISOString(); } });
  kit.on('job:repair:scheduled', ({ job: j }) => {
    const m = kit.S.money; if (!m || !j.subcontractorId) return;
    if (m.workOrders.some(w => w.jobId === j.id && w.subId === j.subcontractorId && ['offered', 'accepted'].includes(w.status))) return;
    const scope = j.lines.map(l => l.text);
    const w = { id: kit.next('wo', 'WO-'), jobId: j.id, subId: j.subcontractorId, status: 'offered', due: (j.booking?.at || today()).slice(0, 10), createdAt: new Date().toISOString(), completedAt: null, valueCents: Math.round(sum(j.lines, l => l.cents) * 0.6), rating: null, callbacks: 0, scope, note: '' };
    m.workOrders.unshift(w);
    notify('sub', `New work order ${w.id} for ${j.id}: accept or decline in your portal`, w.id);
  });
  kit.on('job:repair:completed', ({ job: j }) => {
    const m = kit.S.money; if (!m) return;
    for (const w of m.workOrders.filter(x => x.jobId === j.id && ['offered', 'accepted'].includes(x.status))) { w.status = 'completed'; w.completedAt = new Date().toISOString(); }
  });

  // ---------- CSS ----------
  if (!document.getElementById('mod-money')) {
    const st = document.createElement('style'); st.id = 'mod-money';
    st.textContent = `.num{text-align:right;white-space:nowrap}.mm-neg{color:#b42318;font-weight:700}.mm-tabs{display:flex;gap:6px;margin-bottom:12px}.mm-cf td,.mm-cf th{padding:6px 8px;font-size:12px}.mm-check{font-weight:700}.mm-check.ok{color:#1d7a46}.mm-check.no{color:#b42318}`;
    document.head.appendChild(st);
  }

  const V = kit.V, A = kit.A;
  const table = (heads, rows, empty = 'Nothing here yet.') => rows.length ? `<div class="table-wrap"><table><thead><tr>${heads.map(h => `<th${/^\$|Amount|Total|Value|Revenue|Cost|Margin|Qty|Labour|Parts|Subs|Other|GST/.test(h) ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<div class="empty">${empty}</div>`;
  const statusTag = s => tag(s, { draft: 'grey', approved: 'green', sent: 'blue', 'part received': 'amber', received: 'green', matched: 'blue', 'on hold': 'red', 'awaiting approval': 'amber', paid: 'green', rejected: 'grey', submitted: 'amber', offered: 'amber', accepted: 'green', declined: 'grey', completed: 'green', superseded: 'grey', expired: 'red', active: 'green', pending: 'amber', 'ready to activate': 'blue', suspended: 'red' }[s] || 'grey');

  // ===== Suppliers (SUP-01) =====
  V.suppliers = () => head('Suppliers', 'Who we buy from: racking parts, fixings, PPE and vehicles. Payment terms drive bill due dates and the cash-flow forecast.', btn('sup-new', '+ Supplier', 'primary')) +
    table(['Supplier', 'Category', 'Contact', 'Terms', 'ABN', 'Open POs', 'Owed (bills)'], M().suppliers.map(s => {
      const open = M().pos.filter(p => p.supplierId === s.id && !['received', 'cancelled'].includes(p.status)).length;
      const owed = sum(M().bills.filter(b => b.supplierId === s.id && !['paid', 'rejected'].includes(b.status)), billTotal);
      return `<tr class="click" data-act="nav" data-to="#/supplier/${s.id}"><td><b>${esc(s.name)}</b><br><span class="small muted">${esc(s.id)}</span></td><td>${tag(s.category, 'blue')}</td><td>${esc(s.contacts[0]?.name || '')}<br><span class="small muted">${esc(s.contacts[0]?.email || '')} · ${esc(s.contacts[0]?.phone || '')}</span></td><td>${esc(s.terms)}</td><td>${esc(s.abn || '—')} ${abnValid(s.abn) ? tag('valid', 'green') : tag('check', 'amber')}</td><td>${open}</td><td class="num">${money(owed)}</td></tr>`;
    }));
  V.supplier = id => {
    const s = supplier(id); if (!s) return kit.notFound();
    const ps = M().pos.filter(p => p.supplierId === id), bs = M().bills.filter(b => b.supplierId === id);
    return head(s.name, `${tag(s.category, 'blue')} · ${esc(s.terms)} · ABN ${esc(s.abn || '—')}`, btn('po-new', '+ Purchase order', 'primary', `data-supplier="${s.id}"`) + btn('sup-contact', '+ Contact', '', `data-id="${s.id}"`), crumb('suppliers', 'Suppliers')) +
      `<div class="grid g2"><div class="card"><h3>Contacts</h3><ul class="list">${s.contacts.map(c => `<li><span><b>${esc(c.name)}</b> · ${esc(c.role)}<br><span class="small muted">${esc(c.email)} · ${esc(c.phone)}</span></span></li>`).join('')}</ul><p class="small muted">${esc(s.notes || '')}</p></div>
      <div class="card"><h3>Parts we buy here</h3><ul class="list">${M().parts.filter(p => p.supplierId === id).map(p => `<li><span>${esc(p.name)} <span class="small muted">${p.sku}</span></span><b>${money(p.costCents)}</b></li>`).join('') || '<li class="muted">Non-stock supplier (services).</li>'}</ul></div></div>
      <div class="card mt"><h3>Purchase orders</h3>${table(['PO', 'Status', 'Total ex GST'], ps.map(p => `<tr class="click" data-act="nav" data-to="#/po/${p.id}"><td>${p.id}</td><td>${statusTag(p.status)}</td><td class="num">${money(poTotal(p))}</td></tr>`))}</div>
      <div class="card mt"><h3>Bills</h3>${table(['Bill', 'Ref', 'Due', 'Status', 'Total ex GST'], bs.map(b => `<tr><td>${b.id}</td><td>${esc(b.ref)}</td><td>${fmtDate(b.due)}</td><td>${statusTag(billState(b))}</td><td class="num">${money(billTotal(b))}</td></tr>`))}</div>`;
  };
  A['sup-new'] = () => modal('New supplier', field('name', 'Business name') + `<div class="row">${field('category', 'Category', { options: ['Racking parts', 'Fixings & anchors', 'PPE & safety', 'Vehicle', 'Tools & equipment', 'Other'] })}${field('terms', 'Payment terms (days)', { type: 'number', value: 30, attrs: 'min="0" max="90"' })}</div>` + field('abn', 'ABN', { hint: '11 digits; checked with the ATO checksum' }) + `<div class="row">${field('contact', 'Contact name')}${field('email', 'Email', { type: 'email' })}</div>` + field('phone', 'Phone', { required: false }), 'Add supplier', v => {
    staffOnly(); rule(abnValid(v.abn), `ABN "${v.abn}" fails the checksum. Check it on the supplier's invoice.`);
    const s = { id: kit.next('sup', 'SUP-0'), name: v.name.trim(), category: v.category, abn: v.abn.trim(), country: 'AU', terms: `${Number(v.terms)} days`, termsDays: Number(v.terms), contacts: [{ name: v.contact, role: 'Main contact', email: v.email, phone: v.phone || '' }], notes: '' };
    if (M().suppliers.some(x => x.id === s.id)) s.id = `SUP-${Date.now().toString(36)}`;
    M().suppliers.push(s); kit.log(`Supplier added: ${s.name}`, s.id); location.hash = `#/supplier/${s.id}`;
  });
  A['sup-contact'] = el => modal('Add supplier contact', `<div class="row">${field('name', 'Name')}${field('role', 'Role', { value: 'Accounts' })}</div><div class="row">${field('email', 'Email', { type: 'email' })}${field('phone', 'Phone', { required: false })}</div>`, 'Add', v => { supplier(el.dataset.id).contacts.push({ name: v.name, role: v.role, email: v.email, phone: v.phone || '' }); });

  // ===== Purchase orders (SUP-02) & goods received (SUP-03) =====
  V.pos = () => head('Purchase orders', 'Raise a PO from a repair job or by hand, get it approved, then push it to Xero as a draft PO. Receive goods into a warehouse or van.', btn('po-new', '+ Purchase order', 'primary') + btn('po-from-job', 'Raise from a repair job')) +
    table(['PO', 'Supplier', 'For job', 'Deliver to', 'Status', 'Received', 'Total ex GST'], M().pos.map(p => `<tr class="click" data-act="nav" data-to="#/po/${p.id}"><td><b>${p.id}</b><br><span class="small muted">${fmtDate(p.createdAt)}</span></td><td>${esc(supplier(p.supplierId)?.name)}</td><td>${p.jobId ? esc(p.jobId) : '<span class="muted">stock</span>'}</td><td>${esc(locName(p.deliverTo))}</td><td>${statusTag(p.status)}</td><td>${sum(p.lines, l => l.received)} / ${sum(p.lines, l => l.qty)}</td><td class="num">${money(poTotal(p))}</td></tr>`));
  V.po = id => {
    const p = po(id); if (!p) return kit.notFound();
    const s = supplier(p.supplierId);
    const a = [];
    if (p.status === 'draft') a.push(btn('po-line', '+ Line', '', `data-id="${p.id}"`), btn('po-approve', 'Approve PO', 'primary', `data-id="${p.id}"`));
    if (p.status === 'approved') a.push(btn('po-send', 'Send to Xero (draft PO)', 'primary', `data-id="${p.id}"`));
    if (['sent', 'part received'].includes(p.status)) a.push(btn('po-receive', 'Receive goods', 'primary', `data-id="${p.id}"`));
    if (['sent', 'part received', 'received'].includes(p.status)) a.push(btn('bill-new', 'Enter supplier bill', '', `data-id="${p.id}"`));
    const bs = M().bills.filter(b => b.poId === p.id);
    return head(`${p.id} · ${s?.name}`, `${statusTag(p.status)} · deliver to ${esc(locName(p.deliverTo))}${p.jobId ? ` · for <a href="#/jobcost/${p.jobId}">${esc(p.jobId)}</a>` : ''}${p.approvedBy ? ` · approved by ${esc(p.approvedBy)}` : ''}`, a.join(''), crumb('pos', 'Purchase orders')) +
      (p.status === 'draft' && poTotal(p) > 200000 ? '<div class="gate warn"><b>Owner approval</b><p>POs over $2,000 ex GST need the owner to approve.</p></div>' : '') +
      `<div class="card">${table(['Part', 'Qty', 'Unit cost', 'Received', 'Line total'], p.lines.map((l, i) => `<tr><td>${esc(part(l.sku)?.name || l.sku)} <span class="small muted">${esc(l.sku)}</span></td><td class="num">${l.qty}</td><td class="num">${money(l.costCents)}</td><td class="num">${l.received} ${l.received >= l.qty ? tag('in full', 'green') : l.received ? tag('part', 'amber') : ''}</td><td class="num">${money(l.qty * l.costCents)} ${p.status === 'draft' ? btn('po-del-line', '✕', 'small', `data-id="${p.id}" data-i="${i}" aria-label="Remove line"`) : ''}</td></tr>`), 'No lines yet. Add one.')}
      <div class="between mt"><span class="small muted">GST is added by Xero on the supplier's tax invoice.</span><b>Total ex GST ${money(poTotal(p))}</b></div></div>
      <div class="grid g2 mt"><div class="card"><h3>Goods received</h3><ul class="list">${M().receipts.filter(r => r.poId === p.id).map(r => `<li><span><b>${r.id}</b> into ${esc(locName(r.loc))}<br><span class="small muted">${r.lines.map(l => `${l.qty} × ${esc(part(l.sku)?.name || l.sku)}`).join(', ')}</span></span><span class="small muted">${fmtDate(r.at)}</span></li>`).join('') || '<li class="muted">Nothing received yet.</li>'}</ul></div>
      <div class="card"><h3>Supplier bills</h3><ul class="list">${bs.map(b => `<li><a href="#/bills">${b.id} · ${esc(b.ref)}</a>${statusTag(billState(b))}</li>`).join('') || '<li class="muted">No bill yet.</li>'}</ul></div></div>`;
  };
  function newPo(supplierId, lines, deliverTo = 'WH', jobId = null) {
    const p = { id: kit.next('po', 'PO-'), supplierId, jobId, deliverTo, status: 'draft', createdAt: new Date().toISOString(), approvedBy: null, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, costCents: part(l.sku).costCents, received: 0 })) };
    M().pos.unshift(p); return p;
  }
  A['po-new'] = el => modal('New purchase order', field('supplier', 'Supplier', { options: M().suppliers.map(s => [s.id, `${s.name} (${s.category})`]), value: el.dataset.supplier }) + `<div class="row">${field('sku', 'Part', { options: M().parts.map(p => [p.sku, `${p.name}${p.spec ? ` (${p.spec})` : ''} · ${p.sku} · ${money(p.costCents)}`]) })}${field('qty', 'Quantity', { type: 'number', value: 10, attrs: 'min="1"' })}</div>` + field('deliverTo', 'Deliver to', { options: M().locations.map(l => [l.id, l.name]) }), 'Create draft PO', v => {
    staffOnly(); rule(Number(v.qty) > 0, 'Enter a quantity.');
    rule(part(v.sku).supplierId === v.supplier, `${part(v.sku).name} is bought from ${supplier(part(v.sku).supplierId).name}. Pick that supplier.`);
    const p = newPo(v.supplier, [{ sku: v.sku, qty: Number(v.qty) }], v.deliverTo);
    kit.log(`${p.id} drafted for ${supplier(p.supplierId).name}`, p.id); location.hash = `#/po/${p.id}`;
  });
  A['po-from-job'] = el => {
    const repairs = kit.S.jobs.filter(j => j.type === 'repair' && !['invoiced'].includes(j.stage));
    if (!repairs.length) return toast('No open repair jobs. Create one from Corrective actions first.');
    modal('Raise POs from a repair job', field('job', 'Repair job', { options: repairs.map(j => [j.id, `${j.id} · ${kit.site(j.siteId)?.name} · ${j.stage}`]), value: el.dataset.id }) + field('deliverTo', 'Deliver to', { options: M().locations.map(l => [l.id, l.name]) }) + `<div><label><input type="checkbox" name="shortOnly" style="width:auto"> Only order what that location is short of</label></div><p class="small muted">Parts are worked out from the job's findings: red bays get an upright, two beams, locks and anchors; amber bays a base plate and anchors. One draft PO is raised per supplier.</p>`, 'Raise draft POs', v => {
      staffOnly(); const j = kit.job(v.job);
      let need = partsForRepair(j);
      if (v.shortOnly) need = need.map(n => ({ ...n, qty: Math.max(0, n.qty - qtyOf(n.sku, v.deliverTo)) })).filter(n => n.qty > 0);
      rule(need.length, `${locName(v.deliverTo)} already holds every part for ${j.id}. Use parts from stock on the job instead.`);
      const bySup = {}; for (const n of need) (bySup[part(n.sku).supplierId] ??= []).push(n);
      const made = Object.entries(bySup).map(([sid, lines]) => newPo(sid, lines, v.deliverTo, j.id));
      kit.jobAct(j, `Draft purchase order${made.length > 1 ? 's' : ''} ${made.map(p => p.id).join(', ')} raised for parts`);
      toast(`${made.length} draft PO${made.length > 1 ? 's' : ''} raised. Approve, then send to Xero.`);
      location.hash = `#/po/${made[0].id}`;
    });
  };
  A['po-line'] = el => modal('Add PO line', `<div class="row">${field('sku', 'Part', { options: M().parts.filter(p => p.supplierId === po(el.dataset.id).supplierId).map(p => [p.sku, `${p.name} · ${money(p.costCents)}`]) })}${field('qty', 'Quantity', { type: 'number', value: 1, attrs: 'min="1"' })}</div>`, 'Add', v => {
    const p = po(el.dataset.id); rule(p.status === 'draft', 'Only draft POs can change.'); rule(Number(v.qty) > 0, 'Enter a quantity.');
    const ex = p.lines.find(l => l.sku === v.sku); if (ex) ex.qty += Number(v.qty); else p.lines.push({ sku: v.sku, qty: Number(v.qty), costCents: part(v.sku).costCents, received: 0 });
  });
  A['po-del-line'] = el => wrap(() => { const p = po(el.dataset.id); rule(p.status === 'draft', 'Only draft POs can change.'); p.lines.splice(Number(el.dataset.i), 1); });
  A['po-approve'] = el => wrap(() => {
    staffOnly(); const p = po(el.dataset.id);
    rule(p.status === 'draft', 'This PO is already approved.'); rule(p.lines.length, 'Add at least one line.');
    rule(poTotal(p) <= 200000 || kit.role === 'owner', `${p.id} is ${money(poTotal(p))} ex GST. POs over $2,000 need the owner to approve.`);
    p.status = 'approved'; p.approvedBy = kit.who().label; p.approvedAt = new Date().toISOString();
    kit.log(`${p.id} approved (${money(poTotal(p))})`, p.id); audit({ action: 'po.approve', ref: p.id, text: `${p.id} approved` });
    toast('Approved. Send it to Xero next.');
  });
  A['po-send'] = el => wrap(() => {
    staffOnly(); const p = po(el.dataset.id), s = supplier(p.supplierId);
    rule(p.status === 'approved', 'Approve the PO before sending it to Xero.');
    p.status = 'sent'; p.sentAt = new Date().toISOString();
    const body = `PURCHASE ORDER ${p.id}\nSupplier: ${s.name} (ABN ${s.abn})\nDeliver to: ${locName(p.deliverTo)}${p.jobId ? `\nJob reference: ${p.jobId} (tracking: Region ${regionOf(kit.job(p.jobId)?.siteId)})` : ''}\n\n${p.lines.map(l => `${l.qty} × ${part(l.sku).name} (${l.sku}) @ ${money(l.costCents)} = ${money(l.qty * l.costCents)}`).join('\n')}\n\nTotal ex GST: ${money(poTotal(p))}\nAccount: 630 Inventory · Tax: GST on Expenses`;
    const ob = kit.send('Xero', 'Purchase order draft', s.name, `Purchase order ${p.id}`, body, p.id, 'Draft (not sent)');
    sync.enqueue({ system: 'xero', op: 'po', key: `xero:po:${p.id}`, recKey: `po:${p.id}`, ref: p.id, label: `Purchase order ${p.id} (${s.name})`, outboxId: ob.id, payload: { PurchaseOrderNumber: p.id, Status: 'DRAFT', Contact: { Name: s.name, ContactID: M().xero.linked[s.id] || null }, Reference: p.jobId || '', DeliveryAddress: locName(p.deliverTo), LineAmountTypes: 'Exclusive', LineItems: p.lines.map(l => ({ ItemCode: l.sku, Description: part(l.sku)?.name, Quantity: l.qty, UnitAmount: dollars(l.costCents), AccountCode: '630', TaxType: 'INPUT' })) } });
    kit.send('Outlook', 'Email draft', s.contacts[0]?.email || s.name, `RACKVANT purchase order ${p.id}`, `Hi ${s.contacts[0]?.name || ''},\n\nPlease find purchase order ${p.id} attached (from Xero). Deliver to ${locName(p.deliverTo)}.\n\nThanks,\nRACKVANT`, p.id, 'Draft (not sent)');
    if (p.jobId && kit.job(p.jobId)) kit.jobAct(kit.job(p.jobId), `${p.id} sent to Xero as a draft PO`);
    kit.log(`${p.id} pushed to Xero as a draft PO`, p.id);
    toast('Draft PO is in the Xero outbox. Nothing was sent to the supplier.');
  });
  A['po-receive'] = el => {
    const p = po(el.dataset.id);
    modal(`Receive goods · ${p.id}`, field('loc', 'Put stock into', { options: M().locations.map(l => [l.id, l.name]), value: p.deliverTo }) + p.lines.map((l, i) => field(`r_${i}`, `${part(l.sku).name}: received now (${l.qty - l.received} outstanding)`, { type: 'number', value: l.qty - l.received, attrs: `min="0" max="${l.qty - l.received}"` })).join(''), 'Record receipt', v => {
      rule(['sent', 'part received'].includes(p.status), 'Send the PO before receiving goods.');
      const lines = p.lines.map((l, i) => ({ l, qty: Number(v[`r_${i}`] || 0) }));
      rule(lines.every(x => Number.isInteger(x.qty) && x.qty >= 0), 'Quantities must be whole numbers.');
      for (const x of lines) rule(x.qty <= x.l.qty - x.l.received, `You can't receive more ${part(x.l.sku).name} than ordered (${x.l.qty - x.l.received} outstanding).`);
      rule(lines.some(x => x.qty > 0), 'Enter at least one quantity received.');
      for (const x of lines) if (x.qty) { x.l.received += x.qty; setQty(x.l.sku, v.loc, qtyOf(x.l.sku, v.loc) + x.qty); }
      p.status = p.lines.every(l => l.received >= l.qty) ? 'received' : 'part received';
      const r = { id: kit.next('grn', 'GRN-'), poId: p.id, loc: v.loc, at: new Date().toISOString(), by: kit.who().label, lines: lines.filter(x => x.qty).map(x => ({ sku: x.l.sku, qty: x.qty })) };
      M().receipts.unshift(r);
      kit.log(`${r.id}: ${r.lines.map(l => `${l.qty} × ${l.sku}`).join(', ')} received into ${locName(v.loc)} (${p.status})`, p.id);
      kit.emit('stock:received', { po: p, receipt: r });
      toast(`${p.status === 'received' ? 'Received in full' : 'Part receipt recorded'}. Stock updated at ${locName(v.loc)}.`);
    });
  };

  // ===== Stock by location (SUP-04) & parts used (SUP-05) =====
  // Racking inventory (template 5, DS-07). Keeps the SUP-04 low-stock list and by-location matrix below the
  // SKU table. Filters live in INV (module state, not saved).
  const catOf = p => p.cat || PART_META[p.sku]?.cat || 'Fixings';
  const codeOf = p => p.code || PART_META[p.sku]?.code || p.sku;
  const specOf = p => p.spec || PART_META[p.sku]?.spec || '';
  // Parts set aside for work: seeded reservations, open repair jobs (parts not yet used) and live quotes
  // whose price-book lines map to a stock item. Everything is drawn from the warehouse unless said otherwise.
  function allocations() {
    const out = (M().reservations || []).map(r => ({ ...r }));
    for (const j of kit.S.jobs.filter(x => x.type === 'repair' && !['completed', 'invoiced'].includes(x.stage))) {
      const used = {};
      for (const c of M().costs.filter(c => c.jobId === j.id && c.sku)) used[c.sku] = (used[c.sku] || 0) + (c.qty || 0);
      for (const n of partsForRepair(j)) { const q = n.qty - (used[n.sku] || 0); if (q > 0) out.push({ sku: n.sku, loc: 'WH', qty: q, ref: j.id, why: `Repair ${j.id} (${j.stage})` }); }
    }
    const latest = {};
    for (const q of M().quotes) if (!latest[q.number] || latest[q.number].version < q.version) latest[q.number] = q;
    for (const q of Object.values(latest).filter(q => ['sent', 'accepted'].includes(qState(q)))) {
      for (const l of q.lines) { const sku = M().priceBook.find(pb => pb.code === l.code)?.sku; if (sku) out.push({ sku, loc: 'WH', qty: l.qty, ref: q.number, why: `Quote ${q.number} v${q.version} (${qState(q)})` }); }
    }
    return out;
  }
  const INV = { cat: 'all', q: '', loc: 'all', page: 1 };
  const PER_PAGE = 8;
  function stockRows() {
    const locs = INV.loc === 'all' ? M().locations.map(l => l.id) : [INV.loc];
    const al = allocations();
    return [...M().parts].sort((a, b) => STOCK_CATS.indexOf(catOf(a)) - STOCK_CATS.indexOf(catOf(b)) || codeOf(a).localeCompare(codeOf(b), 'en', { numeric: true })).map(p => {
      const onHand = sum(locs, l => qtyOf(p.sku, l)), point = sum(locs, l => M().reorder[p.sku]?.[l] ?? 0);
      const mine = al.filter(a => a.sku === p.sku && locs.includes(a.loc || 'WH'));
      const allocated = sum(mine, a => a.qty), available = onHand - allocated;
      const st = onHand <= 0 ? ['Out of stock', 'red'] : available <= point ? ['Low stock', 'amber'] : ['In stock', 'green'];
      return { p, code: codeOf(p), cat: catOf(p), spec: specOf(p), onHand, point, allocated, available, refs: mine, status: st[0], tone: st[1], value: p.costCents * onHand };
    });
  }
  const invFiltered = rows => { const q = INV.q.trim().toLowerCase(); return rows.filter(r => (INV.cat === 'all' || r.cat === INV.cat) && (!q || [r.code, r.p.sku, r.p.name, r.spec].some(x => String(x).toLowerCase().includes(q)))); };
  V.stock = () => {
    const ui = kit.ui, locs = M().locations, low = lowStock();
    const all = (() => { const keep = INV.loc; INV.loc = 'all'; const r = stockRows(); INV.loc = keep; return r; })();
    const rows = stockRows(), filtered = invFiltered(rows);
    const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE)); INV.page = Math.min(Math.max(1, INV.page), pages);
    const shown = filtered.slice((INV.page - 1) * PER_PAGE, INV.page * PER_PAGE);
    const lowSkus = all.filter(r => r.status !== 'In stock');
    const reserved = sum(all, r => r.allocated), jobsHeld = new Set(allocations().map(a => a.ref)).size;
    const value = sum(all, r => r.value);
    const catTabs = [{ key: 'all', label: 'All components', count: rows.length }, ...STOCK_CATS.map(c => ({ key: c, label: c, count: rows.filter(r => r.cat === c).length }))];
    const locName2 = INV.loc === 'all' ? 'All locations' : locName(INV.loc);
    const pageBtns = Array.from({ length: pages }, (_, i) => i + 1).map(n => `<button type="button" class="ds-pg${n === INV.page ? ' on' : ''}" data-act="inv-page" data-page="${n}" aria-label="Page ${n}"${n === INV.page ? ' aria-current="page"' : ''}>${n}</button>`).join('');
    const controls = `<label class="ds-search" for="inv-q">${ui.icon('search', 16)}<input id="inv-q" type="search" placeholder="Find by SKU or name…" value="${esc(INV.q)}" aria-label="Find by SKU or name"></label>
      <label class="ds-select">${ui.icon('pin', 16)}<select id="inv-loc" aria-label="Location">${[['all', 'All locations'], ...locs.map(l => [l.id, l.name])].map(([k, l]) => `<option value="${esc(k)}"${k === INV.loc ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <button type="button" class="btn ds-btn" data-act="inv-export">${ui.icon('download', 16)}Export CSV</button>`;
    return ui.pageHead(kit.role === 'inspector' ? 'Van stock' : 'Racking inventory', 'Warehouse stock, van allocations and reorder thresholds. Quantities move with goods received, transfers and parts used on jobs.',
      (staff() ? ui.primaryBtn('po-new', 'Add stock / purchase order') : ''), (staff() ? btn('stock-reorder', 'Raise POs for low warehouse stock') : '') + btn('stock-transfer', 'Transfer stock')) +
      `<div id="inv-kpis">${ui.kpis([
        { label: 'Total SKUs', value: String(all.length), sub: `Active items across ${locs.length} locations`, icon: 'box', tone: 'blue' },
        { label: 'Low stock alerts', value: String(lowSkus.length), sub: `${lowSkus.filter(r => r.status === 'Out of stock').length} out of stock · ${low.length} location alerts`, icon: 'alert', tone: 'amber' },
        { label: 'Reserved for jobs', value: `${reserved} units`, sub: `Allocated to ${jobsHeld} job${jobsHeld === 1 ? '' : 's'} and quotes`, icon: 'clipboard', tone: 'blue' },
        { label: 'Total stock value', value: money(value).replace(/\.\d\d$/, ''), sub: 'Valued at cost (AUD, ex GST)', icon: 'dollar', tone: 'green' },
      ])}</div>` +
      `<div class="card ds-card" id="inv-table"><div class="ds-toolbar">${ui.pills(catTabs, INV.cat, 'inv-cat')}<div class="ds-tools">${controls}</div></div>
      <div class="table-wrap ds-table"><table><thead><tr><th>SKU code</th><th>Component name</th><th>Category</th><th class="num">${INV.loc === 'all' ? 'On hand' : esc(locName2.split(' · ')[0]) + ' qty'}</th><th class="num">Allocated to jobs</th><th class="num">Available</th><th>Status</th></tr></thead><tbody>${shown.map(r => `<tr data-sku="${esc(r.p.sku)}"><td>${ui.idchip(r.code)}</td><td><b>${esc(r.p.name)}</b><br><span class="small muted">${esc(r.spec)}</span></td><td>${esc(r.cat)}</td><td class="num">${r.onHand} ${esc(r.p.unit === 'each' ? 'units' : r.p.unit + 's')}</td><td class="num"${r.refs.length ? ` title="${esc(r.refs.map(a => `${a.qty} for ${a.ref}: ${a.why}`).join('\n'))}"` : ''}>${r.allocated}${r.refs.length ? `<br><span class="small muted">${esc([...new Set(r.refs.map(a => a.ref))].join(', '))}</span>` : ''}</td><td class="num">${r.available}</td><td>${ui.status(r.status, r.tone)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No stock matches. Clear the search or pick another category.</td></tr>'}</tbody></table></div>
      <div class="between ds-foot"><span class="small muted" id="inv-showing">Showing ${filtered.length ? (INV.page - 1) * PER_PAGE + 1 : 0}–${(INV.page - 1) * PER_PAGE + shown.length} of ${filtered.length} items · ${esc(locName2)}</span><div class="ds-pager"><button type="button" class="ds-pg" data-act="inv-page" data-page="${INV.page - 1}" ${INV.page <= 1 ? 'disabled' : ''}>Previous</button>${pageBtns}<button type="button" class="ds-pg" data-act="inv-page" data-page="${INV.page + 1}" ${INV.page >= pages ? 'disabled' : ''}>Next</button></div></div></div>` +
      (low.length ? `<div class="gate warn mt" id="inv-low"><b>Low stock: ${low.length} item${low.length > 1 ? 's' : ''} at or below the reorder point</b><p class="inv-low-list">${low.map(x => `${esc(x.p.name)} at ${esc(x.l.name)}: ${x.qty} left (reorder at ${x.point})`).join('<br>')}</p></div>` : '<div class="gate mt"><b>Stock is above every reorder point.</b></div>') +
      `<div class="card ds-card mt"><h3>Stock by location <small>this page's items · a cell turns red at or below its reorder point</small></h3>` +
      table(['Part', 'Supplier', 'Unit cost', ...locs.map(l => esc(l.name)), 'Value'], shown.map(({ p }) => `<tr><td><b>${esc(p.name)}</b><br><span class="small muted">${esc(codeOf(p))} · Xero item ${p.sku}</span></td><td>${esc(supplier(p.supplierId)?.name)}</td><td class="num">${money(p.costCents)}</td>${locs.map(l => { const q = qtyOf(p.sku, l.id), pt = M().reorder[p.sku]?.[l.id] ?? 0; return `<td class="num" data-cell="${p.sku}|${l.id}">${q} ${pt && q <= pt ? tag('low', 'red') : ''}<br><span class="small muted">reorder ${pt}</span></td>`; }).join('')}<td class="num">${money(p.costCents * sum(locs, l => qtyOf(p.sku, l.id)))}</td></tr>`)) +
      `<p class="small muted mt">Stock on hand is worth ${money(value)} at cost (Xero account 630 Inventory).</p></div>`;
  };
  A['inv-cat'] = el => { INV.cat = el.dataset.tab; INV.page = 1; kit.render(); };
  A['inv-page'] = el => { const n = Number(el.dataset.page); if (n >= 1) { INV.page = n; kit.render(); } };
  const csvCell = v => kit.ui.csvCell ? kit.ui.csvCell(v) : (t => /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)(String(v ?? ''));
  const download = (name, rows) => {
    const blob = new Blob([rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  A['inv-export'] = () => {
    const rows = invFiltered(stockRows());
    download(`rackvant-stock-${today()}.csv`, [['SKU code', 'Xero item', 'Component', 'Spec', 'Category', 'Location', 'On hand', 'Allocated to jobs', 'Available', 'Reorder point', 'Status', 'Unit cost (AUD ex GST)', 'Value at cost (AUD)'],
      ...rows.map(r => [r.code, r.p.sku, r.p.name, r.spec, r.cat, INV.loc === 'all' ? 'All locations' : locName(INV.loc), r.onHand, r.allocated, r.available, r.point, r.status, (r.p.costCents / 100).toFixed(2), (r.value / 100).toFixed(2)])]);
    toast(`Exported ${rows.length} stock item${rows.length === 1 ? '' : 's'} to CSV.`);
  };
  document.addEventListener('input', e => {
    if (e.target.id !== 'inv-q') return;
    INV.q = e.target.value; INV.page = 1; const pos = e.target.selectionStart; kit.render();
    const box = document.getElementById('inv-q'); if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch {} }
  });
  document.addEventListener('change', e => { if (e.target.id === 'inv-loc') { INV.loc = e.target.value; INV.page = 1; kit.render(); } });
  // A stock item crossing its reorder point is an event automations can act on (e.g. draft a supplier PO).
  function lowEvent(sku, loc, ref = '') { const p = part(sku); kit.emit('stock:low', { sku, loc, ref: ref || sku, label: `${codeOf(p)} ${p.name} at ${locName(loc)}: ${qtyOf(sku, loc)} left (reorder at ${M().reorder[sku]?.[loc] ?? 0})`, qty: qtyOf(sku, loc), point: M().reorder[sku]?.[loc] ?? 0 }); }
  // Draft a reorder PO for one stock item (used by the low-stock automation). Never duplicates an open PO line.
  function reorderPart(sku, loc = 'WH') {
    const p = part(sku); rule(p, `Unknown stock item ${sku}.`);
    const open = M().pos.find(x => ['draft', 'approved', 'sent', 'part received'].includes(x.status) && x.lines.some(l => l.sku === sku && l.received < l.qty));
    if (open) return { po: open, existing: true };
    const point = M().reorder[sku]?.[loc] ?? 0, qty = Math.max(1, point * 2 - qtyOf(sku, loc));
    const po = newPo(p.supplierId, [{ sku, qty }], loc);
    kit.log(`Low stock automation: draft ${po.id} for ${qty} × ${p.name} to ${locName(loc)}`, po.id);
    return { po, existing: false };
  }
  // Scheduled scan helper: every item-location pair at or below its reorder point right now.
  const lowNow = () => lowStock().map(x => ({ sku: x.p.sku, loc: x.l.id, ref: x.p.sku, label: `${codeOf(x.p)} ${x.p.name} at ${x.l.name}: ${x.qty} left (reorder at ${x.point})`, qty: x.qty, point: x.point }));
  Object.assign(kit.api.money, { reorderPart, lowStockNow: lowNow, allocations });
  A['stock-reorder'] = () => wrap(() => {
    staffOnly();
    const low = lowStock().filter(x => x.l.id === 'WH');
    rule(low.length, 'No warehouse items are at or below their reorder point.');
    const bySup = {};
    for (const x of low) { if (M().pos.some(p => ['draft', 'approved', 'sent', 'part received'].includes(p.status) && p.lines.some(l => l.sku === x.p.sku && l.received < l.qty))) continue; (bySup[x.p.supplierId] ??= []).push({ sku: x.p.sku, qty: Math.max(1, x.point * 2 - x.qty) }); }
    const made = Object.entries(bySup).map(([sid, lines]) => newPo(sid, lines, 'WH'));
    rule(made.length, 'Every low item is already on an open PO.');
    kit.log(`Reorder: draft ${made.map(p => p.id).join(', ')}`); toast(`${made.length} draft PO(s) raised for low stock.`);
    location.hash = '#/pos';
  });
  A['stock-transfer'] = () => modal('Transfer stock', field('sku', 'Part', { options: M().parts.map(p => [p.sku, p.name]) }) + `<div class="row">${field('from', 'From', { options: M().locations.map(l => [l.id, l.name]) })}${field('to', 'To', { options: M().locations.map(l => [l.id, l.name]), value: 'VAN-1' })}</div>` + field('qty', 'Quantity', { type: 'number', value: 1, attrs: 'min="1"' }), 'Transfer', v => {
    const n = Number(v.qty); rule(v.from !== v.to, 'Pick two different locations.'); rule(n > 0, 'Enter a quantity.');
    rule(qtyOf(v.sku, v.from) >= n, `Only ${qtyOf(v.sku, v.from)} at ${locName(v.from)}.`);
    setQty(v.sku, v.from, qtyOf(v.sku, v.from) - n); setQty(v.sku, v.to, qtyOf(v.sku, v.to) + n);
    kit.log(`Stock transfer: ${n} × ${v.sku} ${locName(v.from)} → ${locName(v.to)}`);
  });
  A['use-parts'] = el => {
    const j = kit.job(el.dataset.id);
    modal(`Use parts on ${j.id}`, field('loc', 'Taken from', { options: M().locations.map(l => [l.id, l.name]), value: kit.role === 'inspector' ? 'VAN-1' : 'WH' }) + field('sku', 'Part', { options: M().parts.map(p => [p.sku, `${p.name} · ${p.sku}`]) }) + field('qty', 'Quantity used', { type: 'number', value: 1, attrs: 'min="1"' }), 'Record parts used', v => {
      const n = Number(v.qty), p = part(v.sku);
      rule(Number.isInteger(n) && n > 0, 'Enter a whole quantity.');
      rule(qtyOf(v.sku, v.loc) >= n, `Only ${qtyOf(v.sku, v.loc)} × ${p.name} at ${locName(v.loc)}. Transfer stock or raise a PO.`);
      setQty(v.sku, v.loc, qtyOf(v.sku, v.loc) - n);
      addCost(j.id, { kind: 'parts', cents: n * p.costCents, text: `${n} × ${p.name} from ${locName(v.loc)}`, sku: v.sku, qty: n, loc: v.loc });
      kit.jobAct(j, `Parts used: ${n} × ${p.name} (${money(n * p.costCents)} at cost) from ${locName(v.loc)}`);
      const pt = M().reorder[v.sku]?.[v.loc] ?? 0;
      if (pt && qtyOf(v.sku, v.loc) <= pt) { notify('office', `Low stock: ${p.name} at ${locName(v.loc)} (${qtyOf(v.sku, v.loc)} left)`, v.sku); lowEvent(v.sku, v.loc, j.id); toast(`Recorded. ${p.name} is now low at ${locName(v.loc)}.`); }
      else toast('Parts recorded against the job cost.');
    });
  };

  // ===== Job costing (OPS-05) =====
  const pct = x => `${x.toFixed(1)}%`;
  const marginTag = c => (c.revenue ? tag(pct(c.marginPct), c.marginPct < 15 ? 'red' : c.marginPct < 35 ? 'amber' : 'green') : tag('no revenue', 'grey'));
  V.jobcost = id => {
    if (!id && kit.role === 'inspector') return head('Parts used on jobs', 'Pick a job to record the parts you used from your van.') + `<ul class="list">${kit.S.jobs.filter(j => ['booked', 'scheduled'].includes(j.stage)).map(j => `<li><a href="#/jobcost/${j.id}">${j.id} · ${esc(kit.site(j.siteId)?.name)}</a>${tag(j.stage, 'blue')}</li>`).join('') || '<li class="muted">No booked jobs.</li>'}</ul>`;
    if (!id) {
      const rows = kit.S.jobs.map(j => ({ j, c: jobCost(j.id) })).sort((a, b) => b.j.id.localeCompare(a.j.id));
      return head('Job costing', 'Revenue against labour (approved timesheets), parts used from stock and subcontractor bills.') +
        table(['Job', 'Customer', 'Revenue', 'Labour', 'Parts', 'Subs', 'Other', 'Margin', 'Margin %'], rows.map(({ j, c }) => `<tr class="click" data-act="nav" data-to="#/jobcost/${j.id}"><td><b>${j.id}</b> <span class="small muted">${j.type}</span></td><td>${esc(kit.customer(j.customerId)?.name)}</td><td class="num">${money(c.revenue)}</td><td class="num">${money(c.labour)}</td><td class="num">${money(c.parts)}</td><td class="num">${money(c.subs)}</td><td class="num">${money(c.other)}</td><td class="num ${c.margin < 0 ? 'mm-neg' : ''}">${money(c.margin)}</td><td>${marginTag(c)}</td></tr>`));
    }
    const j = kit.job(id); if (!j) return kit.notFound();
    const c = jobCost(id), showMoney = kit.role !== 'inspector';
    const cs = M().costs.filter(x => x.jobId === id);
    const peopleOn = !!kit.api.people?.labourCents;
    const a = [btn('use-parts', 'Use parts on job', 'primary', `data-id="${j.id}"`)];
    if (staff()) { a.push(btn('cost-add', '+ Other cost', '', `data-id="${j.id}"`)); if (j.type === 'repair') a.push(btn('po-from-job', 'Raise POs for parts', '', `data-id="${j.id}"`)); }
    return head(`Job costing · ${j.id}`, `${esc(kit.customer(j.customerId)?.name)} · ${esc(kit.site(j.siteId)?.name)} · region ${esc(regionOf(j.siteId))} · ${tag(j.stage, kit.stageCls(j.stage))}`, a.join(''), `<a href="#/jobcost">Job costing</a> / <a href="#/job/${j.id}">${j.id}</a> /`) +
      (showMoney ? `<div class="grid g4"><div class="card kpi"><span>Revenue ex GST</span><b>${money(c.revenue)}</b><small>${j.invoice ? `invoice ${j.invoice.id}` : 'from the quote'}</small></div><div class="card kpi"><span>Costs</span><b>${money(c.cost)}</b><small>labour ${money(c.labour)} · parts ${money(c.parts)} · subs ${money(c.subs)}${c.other ? ` · other ${money(c.other)}` : ''}</small></div><div class="card kpi"><span>Margin</span><b class="${c.margin < 0 ? 'mm-neg' : ''}">${money(c.margin)}</b><small>${marginTag(c)}</small></div><div class="card kpi"><span>Labour source</span><b style="font-size:16px">${peopleOn ? 'Timesheets' : 'Not connected'}</b><small>${peopleOn ? 'approved timesheet cost on this job' : 'people module not loaded: labour shows $0'}</small></div></div>` : '<div class="gate"><b>Field view</b><p>Record the parts you use from your van. Prices and margins are for the office.</p></div>') +
      `<div class="card mt"><h3>Cost lines</h3>${table(['When', 'Type', 'What', ...(showMoney ? ['Amount'] : [])], [...(showMoney && c.labour ? [`<tr><td>—</td><td>${tag('labour', 'blue')}</td><td>Approved timesheets</td><td class="num">${money(c.labour)}</td></tr>`] : []), ...cs.map(x => `<tr><td>${fmtDate(x.at)}</td><td>${tag(x.kind, x.kind === 'parts' ? 'amber' : x.kind === 'subs' ? 'blue' : 'grey')}</td><td>${esc(x.text)}</td>${showMoney ? `<td class="num">${money(x.cents)}</td>` : ''}</tr>`)], 'No costs recorded yet.')}</div>` +
      (showMoney ? `<div class="card mt"><h3>Linked purchasing</h3><ul class="list">${[...M().pos.filter(p => p.jobId === id).map(p => `<li><a href="#/po/${p.id}">${p.id} · ${esc(supplier(p.supplierId)?.name)}</a>${statusTag(p.status)}</li>`), ...M().workOrders.filter(w => w.jobId === id).map(w => `<li><a href="#/sub-work">${w.id} · ${esc(kit.sub(w.subId)?.name)}</a>${statusTag(w.status)}</li>`)].join('') || '<li class="muted">No POs or work orders for this job.</li>'}</ul></div>` : '');
  };
  A['cost-add'] = el => modal('Add a cost to the job', field('kind', 'Type', { options: [['other', 'Other (tolls, hire, disposal)'], ['subs', 'Subcontractor (no work order)'], ['parts', 'Parts bought direct']] }) + field('text', 'What was it') + field('amount', 'Amount ex GST ($)', { type: 'number', attrs: 'min="0.01" step="0.01"' }), 'Add cost', v => {
    staffOnly(); rule(v.text.trim(), 'Describe the cost.'); rule(Number(v.amount) > 0, 'Enter an amount.');
    const j = kit.job(el.dataset.id); addCost(j.id, { kind: v.kind, cents: cents(v.amount), text: v.text.trim() }); kit.jobAct(j, `Cost added: ${v.text.trim()} ${money(cents(v.amount))}`);
  });
  // Show a costing summary and a link on the core job page.
  kit.on('render', ({ name, id }) => {
    const view = kit.$('#view'); if (!view || !kit.S.money) return;
    if (name === 'job' && (staff() || kit.role === 'inspector') && kit.job(id)) {
      const c = jobCost(id);
      view.insertAdjacentHTML('beforeend', `<div class="card mt" id="mm-jobcost"><div class="between"><h3 style="margin:0">Job costing</h3><a class="btn small" href="#/jobcost/${esc(id)}">Open job costing</a></div>${staff() ? `<p class="small">Revenue ${money(c.revenue)} · labour ${money(c.labour)} · parts ${money(c.parts)} · subcontractors ${money(c.subs)} · <b>margin ${money(c.margin)}</b> ${marginTag(c)}</p>` : '<p class="small muted">Record parts used from your van.</p>'}</div>`);
    }
    if (name === 'job' && staff() && kit.job(id)?.invoice) {
      const j = kit.job(id), t = invTax(j), it = SY().items.find(i => i.recKey === `invoice:${j.invoice.id}`);
      view.insertAdjacentHTML('beforeend', `<div class="card mt" id="mm-invoice"><div class="between"><h3 style="margin:0">Tax invoice ${esc(j.invoice.id)}</h3><a class="btn small" href="#/invoice/${esc(j.invoice.id)}">Lines, tax codes and Xero draft</a></div><p class="small">${money(t.sub)} ex GST + GST ${money(t.gst)} = <b>${money(t.total)} ${t.ccy}</b> · Xero push ${it ? syncTag(it.status) : tag('not queued', 'grey')}</p></div>`);
    }
    if (name === 'integrations' && staff()) view.insertAdjacentHTML('afterbegin', `<div class="gate"><b>Integration queue</b><p>Pushes to Xero and Microsoft 365 retry safely with idempotency keys. Webhooks and reconciliation live on <a href="#/sync">Sync &amp; webhooks</a>.</p></div>`);
    if (name === 'subcontractors' && staff()) view.insertAdjacentHTML('afterbegin', `<div class="gate"><b>Onboarding & performance</b><p>Before a subcontractor can be assigned they need a valid ABN/NZBN, current insurance, SWMS on file and a signed agreement. <a href="#/sub-onboarding">Subcontractor onboarding</a> · <a href="#/sub-work">Work orders</a> · <a href="#/sub-scorecard">Scorecard</a></p></div>`);
    if (name === 'subportal') view.insertAdjacentHTML('afterbegin', `<div class="gate"><b>Work orders</b><p>Accept or decline new work, mark jobs complete and send your invoice from <a href="#/sub-work">My work orders</a>.</p></div>`);
  });

  // ===== Bills with 3-way match (SUP-06) =====
  V.bills = () => {
    const awaitingBill = M().pos.filter(p => ['sent', 'part received', 'received'].includes(p.status) && p.lines.some((l, i) => sum(M().bills.filter(b => b.poId === p.id && b.status !== 'rejected'), b => b.lines[i]?.qty || 0) < l.qty));
    return head('Supplier & subcontractor bills', 'PO bills must match the order and what was received (3-way match) before approval. Subcontractor bills must match a completed work order. Approved bills go to Xero as draft bills.', btn('bill-expense', '+ Bill without a PO')) +
      (awaitingBill.length ? `<div class="card"><h3>POs waiting for a bill</h3><ul class="list">${awaitingBill.map(p => `<li><span><a href="#/po/${p.id}">${p.id}</a> · ${esc(supplier(p.supplierId)?.name)} · ${statusTag(p.status)}</span>${btn('bill-new', 'Enter bill', 'small', `data-id="${p.id}"`)}</li>`).join('')}</ul></div>` : '') +
      `<div class="card mt">${table(['Bill', 'From', 'Against', 'Due', 'Match', 'Total ex GST', ''], M().bills.map(b => {
        const st = billState(b), probs = matchProblems(b);
        const from = b.kind === 'sub' ? kit.sub(b.supplierId)?.name : supplier(b.supplierId)?.name;
        return `<tr data-bill="${b.id}"><td><b>${b.id}</b><br><span class="small muted">ref ${esc(b.ref)}</span></td><td>${esc(from)}</td><td>${b.poId ? `<a href="#/po/${b.poId}">${b.poId}</a>` : b.woId ? `${b.woId} · <a href="#/jobcost/${b.jobId}">${b.jobId}</a>` : `<span class="small">${esc(b.text || 'no PO')}</span>`}</td><td>${fmtDate(b.due)}</td><td>${statusTag(st)}${probs.length && !['approved', 'paid', 'rejected'].includes(b.status) ? `<div class="small" style="color:#b42318;max-width:340px">${probs.map(esc).join('<br>')}</div>` : ''}</td><td class="num">${money(billTotal(b))}</td><td>${!['approved', 'paid', 'rejected'].includes(b.status) ? btn('bill-approve', 'Approve', 'small primary', `data-id="${b.id}"`) + btn('bill-reject', 'Reject', 'small', `data-id="${b.id}"`) : b.status === 'approved' ? btn('bill-paid', 'Simulate payment', 'small', `data-id="${b.id}"`) : ''}</td></tr>`;
      }))}</div>`;
  };
  A['bill-new'] = el => {
    const p = po(el.dataset.id), s = supplier(p.supplierId);
    modal(`Enter bill from ${s.name} · ${p.id}`, `<div class="row">${field('ref', 'Supplier invoice number')}${field('issued', 'Invoice date', { type: 'date', value: today() })}</div>` + p.lines.map((l, i) => `<div class="row">${field(`q_${i}`, `${part(l.sku).name}: qty billed`, { type: 'number', value: l.qty, attrs: 'min="0"' })}${field(`p_${i}`, `Unit price ex GST ($) · PO ${money(l.costCents)}`, { type: 'number', value: (l.costCents / 100).toFixed(2), attrs: 'min="0" step="0.01"' })}</div>`).join(''), 'Save bill', v => {
      staffOnly(); rule(v.ref.trim(), 'Enter the supplier invoice number.');
      rule(!M().bills.some(b => b.supplierId === s.id && b.ref === v.ref.trim()), `Bill ${v.ref} from ${s.name} is already entered (duplicate).`);
      const b = { id: kit.next('bill', 'BILL-'), kind: 'supplier', supplierId: s.id, poId: p.id, ref: v.ref.trim(), lines: p.lines.map((l, i) => ({ sku: l.sku, qty: Number(v[`q_${i}`] || 0), unitCents: cents(v[`p_${i}`] || 0) })), status: 'awaiting approval', issued: v.issued, due: kit.addDays(v.issued, s.termsDays ?? 30), createdAt: new Date().toISOString() };
      M().bills.unshift(b);
      const probs = matchProblems(b);
      kit.log(`${b.id} entered from ${s.name} (${probs.length ? 'on hold: ' + probs[0] : '3-way match OK'})`, b.id);
      toast(probs.length ? `On hold: ${probs[0]}` : 'Bill matches the PO and the goods received. Ready to approve.');
      location.hash = '#/bills';
    });
  };
  A['bill-expense'] = () => modal('Bill without a PO', field('supplier', 'Supplier', { options: M().suppliers.map(s => [s.id, s.name]) }) + `<div class="row">${field('ref', 'Supplier invoice number')}${field('issued', 'Invoice date', { type: 'date', value: today() })}</div>` + field('text', 'What was it for') + field('amount', 'Amount ex GST ($)', { type: 'number', attrs: 'min="0.01" step="0.01"' }), 'Save bill', v => {
    staffOnly(); rule(Number(v.amount) > 0, 'Enter an amount.'); const s = supplier(v.supplier);
    M().bills.unshift({ id: kit.next('bill', 'BILL-'), kind: 'expense', supplierId: s.id, poId: null, ref: v.ref.trim(), text: v.text.trim(), cents: cents(v.amount), status: 'awaiting approval', issued: v.issued, due: kit.addDays(v.issued, s.termsDays ?? 30), createdAt: new Date().toISOString() });
  });
  A['bill-approve'] = el => wrap(() => {
    staffOnly(); const b = bill(el.dataset.id);
    rule(!['approved', 'paid'].includes(b.status), 'Already approved.');
    const probs = matchProblems(b);
    rule(!probs.length, `Can't approve ${b.id}: ${probs.join(' ')}`);
    if (b.kind === 'expense') rule(kit.role === 'owner', 'Bills without a PO need the owner to approve.');
    b.status = 'approved'; b.approvedBy = kit.who().label; b.approvedAt = new Date().toISOString();
    let billOb = null;
    if (b.kind === 'sub') {
      const w = wo(b.woId), s = kit.sub(b.supplierId), j = kit.job(b.jobId);
      billOb = kit.send('Xero', 'Bill draft (ACCPAY)', s.name, `Bill ${b.ref} · ${s.name}`, `Supplier bill from ${s.name} (${subRec(s.id).taxId})\nWork order ${w.id} · job ${b.jobId}\nAmount ex GST: ${money(b.cents)}\nGST: ${money(b.gstCents)}\nTotal: ${money(b.cents + b.gstCents)}\nAccount: 320 Subcontractors · Tracking: Region ${regionOf(j?.siteId)}\nDue: ${fmtDate(b.due)}`, b.id, 'Draft (not sent)');
      addCost(b.jobId, { kind: 'subs', cents: b.cents, text: `${s.name} bill ${b.ref} (${w.id})`, billId: b.id });
      if (j) kit.jobAct(j, `Subcontractor bill ${b.ref} approved: ${money(b.cents)} added to job cost`);
    } else {
      const s = supplier(b.supplierId);
      billOb = kit.send('Xero', 'Bill draft (ACCPAY)', s.name, `Bill ${b.ref} · ${s.name}`, `${b.poId ? `Matched to ${b.poId} and goods received (3-way match).\n` : 'No PO: approved by owner.\n'}${b.kind === 'supplier' ? b.lines.map(l => `${l.qty} × ${part(l.sku)?.name} @ ${money(l.unitCents)}`).join('\n') : b.text}\nTotal ex GST: ${money(billTotal(b))}\nDue: ${fmtDate(b.due)}`, b.id, 'Draft (not sent)');
    }
    const who = b.kind === 'sub' ? kit.sub(b.supplierId) : supplier(b.supplierId);
    const gstB = b.kind === 'sub' ? b.gstCents || 0 : Math.round(billTotal(b) * 0.1);
    sync.enqueue({ system: 'xero', op: 'bill', key: `xero:bill:${b.id}`, recKey: `bill:${b.id}`, ref: b.id, label: `Bill ${b.ref} (${who?.name})`, outboxId: billOb?.id, payload: { Type: 'ACCPAY', InvoiceNumber: b.ref, Reference: b.poId || b.woId || '', Status: 'DRAFT', Contact: { Name: who?.name, ContactID: M().xero.linked[who?.id] || null }, LineAmountTypes: 'Exclusive', LineItems: [{ Description: b.poId ? `Goods on ${b.poId}` : b.woId ? `Work order ${b.woId}` : b.text, Quantity: 1, UnitAmount: dollars(billTotal(b)), AccountCode: b.kind === 'sub' ? '320' : b.poId ? '630' : '449', TaxType: gstB ? 'INPUT' : 'NONE', LineAmount: dollars(billTotal(b)), TaxAmount: dollars(gstB) }], SubTotal: dollars(billTotal(b)), TotalTax: dollars(gstB), Total: dollars(billTotal(b) + gstB), DueDate: b.due } });
    kit.log(`${b.id} approved and pushed to Xero as a draft bill`, b.id); audit({ action: 'bill.approve', ref: b.id, text: `${b.id} approved` });
    toast('Approved. Draft bill is in the Xero outbox.');
  });
  A['bill-reject'] = el => modal('Reject bill', field('why', 'Reason (sent to the supplier as a draft email)', { value: 'Quantities do not match what we received.' }), 'Reject', v => {
    staffOnly(); const b = bill(el.dataset.id); b.status = 'rejected'; b.rejectReason = v.why;
    const s = b.kind === 'sub' ? kit.sub(b.supplierId) : supplier(b.supplierId);
    kit.send('Outlook', 'Email draft', s?.contacts?.[0]?.email || s?.name, `Your invoice ${b.ref}`, `Hi,\n\nWe can't process invoice ${b.ref} yet: ${v.why}\nPlease send a corrected invoice or credit note.\n\nRACKVANT accounts`, b.id, 'Draft (not sent)');
  });
  A['bill-paid'] = el => wrap(() => { staffOnly(); const b = bill(el.dataset.id); rule(b.status === 'approved', 'Approve the bill first.'); b.status = 'paid'; b.paidAt = today(); kit.log(`${b.id} paid (simulated Xero payment)`, b.id); });

  // ===== Quotes from the price book (SAL-02, SAL-05) =====
  const qState = q => (q.status === 'sent' && kit.daysUntil(q.expires) < 0 ? 'expired' : q.status);
  const qRows = q => q.lines.map(l => ({ text: l.name, code: l.code, qty: l.qty, unit: l.cents, unitName: l.unit, ex: l.qty * l.cents, taxCode: l.taxCode, note: l.note }));
  const qTotals = q => { const c = kit.customer(q.customerId); return { ...taxBreakdown(qRows(q), c?.country), rate: gstPct(c), ccy: ccy(c) }; };
  const countryName = c => (c?.country === 'NZ' ? 'New Zealand' : 'Australia');
  // Totals block shared by quotes and invoices: one GST line if every line has the same code, else one per code.
  const gstDl = (t, c, id, extra = '') => `<dl class="kv mt" id="${id}"><dt>Subtotal ex GST</dt><dd>${money(t.sub)} ${t.ccy}</dd>${t.uniform ? `<dt>${TAX[t.uniform].short} (${countryName(c)})</dt><dd>${money(t.gst)}</dd>` : Object.entries(t.byCode).map(([k, b]) => `<dt>${TAX[k].short} on ${money(b.base)} <code>${k}</code></dt><dd>${money(b.gst)}</dd>`).join('') + `<dt>GST total (added line by line)</dt><dd>${money(t.gst)}</dd>`}<dt><b>Total inc GST</b></dt><dd><b>${money(t.total)} ${t.ccy}</b></dd>${extra}</dl>`;
  const taxText = (t, ccyStr) => `Amounts are tax exclusive. GST is worked out on each line and rounded to the cent.\n\n${t.rows.map(r => `${r.code ? `${r.code} ` : ''}${r.text}: ${r.qty || 1}${r.unitName ? ` ${r.unitName}` : ''} × ${money(r.unit ?? r.ex)} = ${money(r.ex)} · Tax ${r.taxCode} (${TAX[r.taxCode].name}) · GST ${money(r.gst)}`).join('\n')}\n\nSubtotal ex GST: ${money(t.sub)}\n${t.uniform ? `${TAX[t.uniform].short}: ${money(t.gst)}` : Object.entries(t.byCode).map(([k, b]) => `${TAX[k].short} (${k}) on ${money(b.base)}: ${money(b.gst)}`).join('\n')}\nGST total: ${money(t.gst)}\nTotal inc GST: ${money(t.total)} ${ccyStr}`;
  const taxCells = (r, editAct = '') => `<td><code>${r.taxCode}</code><br><span class="small muted">${TAX[r.taxCode].name}</span>${editAct}</td><td class="num">${money(r.gst)}</td>`;
  V.quotebook = () => {
    const qs = [...M().quotes].sort((a, b) => b.number.localeCompare(a.number) || b.version - a.version);
    const expired = qs.filter(q => qState(q) === 'expired');
    return head('Quotes', 'Built from the price book. GST is 10% for Australian customers and 15% for New Zealand customers. Quotes are valid for 30 days.', btn('q-new', '+ Quote', 'primary') + `<a class="btn" href="#/pricebook">Price book</a>`) +
      (expired.length ? `<div class="gate err"><b>${expired.length} expired quote${expired.length > 1 ? 's' : ''}</b><p>${expired.map(q => `${q.number} v${q.version} · ${esc(kit.customer(q.customerId)?.name)} expired ${fmtDate(q.expires)}`).join('<br>')}<br>Revise to issue a new version with a fresh 30-day expiry.</p></div>` : '') +
      table(['Quote', 'Customer', 'Title', 'Status', 'Expires', 'Total inc GST'], qs.map(q => { const t = qTotals(q), st = qState(q); return `<tr class="click" data-act="nav" data-to="#/quotev/${q.id}"><td><b>${q.number}</b> v${q.version}</td><td>${esc(kit.customer(q.customerId)?.name)}</td><td>${esc(q.title)}</td><td>${statusTag(st)}</td><td>${['draft', 'sent'].includes(q.status) ? `${fmtDate(q.expires)}${st === 'expired' ? '' : ` <span class="small muted">(${kit.daysUntil(q.expires)} d)</span>`}` : '—'}</td><td class="num">${money(t.total)} ${t.ccy}</td></tr>`; }));
  };
  V.quotev = id => {
    const q = quote(id); if (!q) return kit.notFound();
    const c = kit.customer(q.customerId), t = qTotals(q), st = qState(q);
    const versions = M().quotes.filter(x => x.number === q.number).sort((a, b) => a.version - b.version);
    const a = [];
    if (staff()) {
      if (q.status === 'draft') a.push(btn('q-line', '+ Line from price book', 'primary', `data-id="${q.id}"`), btn('q-send', 'Send quote', '', `data-id="${q.id}"`));
      if (['sent', 'draft'].includes(q.status) || st === 'expired') a.push(btn('q-revise', 'Revise (new version)', '', `data-id="${q.id}"`));
      if (st === 'sent') a.push(btn('q-accept', 'Customer accepted', 'primary', `data-id="${q.id}"`));
    }
    return head(`${q.number} v${q.version} · ${q.title}`, `${esc(c?.name)} · ${esc(kit.site(q.siteId)?.name || '')} · ${statusTag(st)}`, a.join(''), crumb('quotebook', 'Quotes')) +
      (st === 'expired' ? `<div class="gate err"><b>Expired ${fmtDate(q.expires)}</b><p>This quote can no longer be accepted. Revise it to issue v${q.version + 1} with current prices and a new 30-day expiry.</p></div>` : '') +
      `<div class="grid g2"><div class="card" style="grid-column:span 2">${table(['Code', 'Item', 'Qty', 'Unit price', 'Line total ex GST', 'Tax code', 'GST'], t.rows.map((r, i) => { const edit = q.status === 'draft' && staff(); return `<tr data-line="${i}"><td><code>${esc(r.code)}</code></td><td>${esc(r.text)}${r.note ? `<br><span class="small muted">${esc(r.note)}</span>` : ''}</td><td class="num">${r.qty} ${esc(r.unitName)}</td><td class="num">${money(r.unit)}</td><td class="num">${money(r.ex)} ${edit ? btn('q-del-line', '✕', 'small', `data-id="${q.id}" data-i="${i}" aria-label="Remove line"`) : ''}</td>${taxCells(r, edit ? ` ${btn('q-tax', 'Change', 'small', `data-id="${q.id}" data-i="${i}"`)}` : '')}</tr>`; }), 'No lines yet. Add items from the price book.')}
        ${gstDl(t, c, 'q-totals', `<dt>Valid until</dt><dd>${fmtDate(q.expires)} (30 days${q.sentAt ? ' from sending' : ' from today'})</dd>`)}</div></div>
      <div class="card mt"><h3>Versions</h3><ul class="list">${versions.map(v => `<li><a href="#/quotev/${v.id}">${v.number} v${v.version}</a><span>${money(qTotals(v).total)} ${statusTag(qState(v))}</span></li>`).join('')}</ul>${q.jobId ? `<p class="small">Accepted: job <a href="#/job/${q.jobId}">${q.jobId}</a></p>` : ''}</div>`;
  };
  A['q-new'] = () => modal('New quote', field('site', 'Customer and site', { options: kit.S.sites.map(s => [s.id, `${kit.customer(s.customerId)?.name} · ${s.name} (${s.country})`]) }) + field('title', 'Title', { value: 'Racking inspection' }), 'Create draft', v => {
    staffOnly(); const s = kit.site(v.site);
    const n = kit.next('mq', 'Q-');
    const q = { id: `${n}-v1`, number: n, version: 1, customerId: s.customerId, siteId: s.id, title: v.title.trim() || 'Quote', lines: [], status: 'draft', createdAt: new Date().toISOString(), sentAt: null, expires: kit.addDays(today(), 30) };
    M().quotes.push(q); kit.log(`Quote ${n} v1 drafted for ${kit.customer(s.customerId)?.name}`, q.id); location.hash = `#/quotev/${q.id}`;
  });
  A['q-line'] = el => { const country = kit.customer(quote(el.dataset.id)?.customerId)?.country; modal('Add from price book', field('code', 'Item', { options: M().priceBook.map(p => [p.code, `${p.name} · ${money(p.cents)} per ${p.unit}${p.tax ? ` · ${TAX[p.tax].short}` : ''}`]) }) + field('qty', 'Quantity', { type: 'number', value: 1, attrs: 'min="1" step="1"' }) + field('tax', 'Tax code (Xero)', { options: [['auto', `Item default (${TAX[defaultTax(country)].short} for ${countryName({ country })}, or the item's own code)`], ...taxOptions(country)], hint: 'Use GST-free (EXEMPTOUTPUT) for exports and other GST-free supplies. Line amounts are ex GST.' }) + field('note', 'Note on the line (optional)', { required: false }), 'Add line', v => {
    staffOnly(); const q = quote(el.dataset.id); rule(q.status === 'draft', 'Only draft quotes can change. Revise to make a new version.');
    const n = Number(v.qty); rule(Number.isInteger(n) && n > 0, 'Quantity must be a whole number above zero.');
    const p = M().priceBook.find(x => x.code === v.code);
    const ctry = kit.customer(q.customerId)?.country;
    rule(v.tax === 'auto' || TAX[v.tax]?.where.includes(ctry), `${v.tax} can't be used for a ${countryName({ country: ctry })} customer.`);
    q.lines.push({ code: p.code, name: p.name, unit: p.unit, qty: n, cents: p.cents, note: v.note || '', taxCode: v.tax === 'auto' ? taxFor(p.tax, ctry) : v.tax });
  }); };
  A['q-tax'] = el => { const q = quote(el.dataset.id), i = Number(el.dataset.i), l = q.lines[i], country = kit.customer(q.customerId)?.country; modal(`Tax code for ${l.name}`, field('tax', 'Tax code (Xero)', { options: taxOptions(country), value: taxFor(l.taxCode, country) }), 'Save', v => {
    staffOnly(); rule(q.status === 'draft', 'Only draft quotes can change. Revise to make a new version.');
    rule(TAX[v.tax]?.where.includes(country), `${v.tax} can't be used for a ${countryName({ country })} customer.`);
    l.taxCode = v.tax; kit.log(`${q.number} v${q.version}: ${l.code} tax code set to ${v.tax}`, q.id);
  }); };
  A['q-del-line'] = el => wrap(() => { const q = quote(el.dataset.id); rule(q.status === 'draft', 'Only draft quotes can change.'); q.lines.splice(Number(el.dataset.i), 1); });
  A['q-send'] = el => wrap(() => {
    staffOnly(); const q = quote(el.dataset.id), c = kit.customer(q.customerId), t = qTotals(q);
    rule(q.status === 'draft', 'Already sent.'); rule(q.lines.length, 'Add at least one line before sending.');
    q.status = 'sent'; q.sentAt = new Date().toISOString(); q.expires = kit.addDays(today(), 30);
    for (const l of q.lines) l.taxCode = taxFor(l.taxCode, c.country); // freeze the codes that were sent
    const body = `QUOTE ${q.number} v${q.version} · ${q.title}\nTo: ${c.name} (${c.country === 'NZ' ? `NZBN ${c.nzbn || 'not recorded'}` : `ABN ${c.abn || 'not recorded'}`})\n${taxText(t, t.ccy)}\nValid until ${fmtDate(q.expires)}`;
    const ob = kit.send('Xero', 'Quote draft', c.name, `Quote ${q.number} v${q.version}`, body, q.id, 'Draft (not sent)');
    sync.enqueue({ system: 'xero', op: 'quote', key: `xero:quote:${q.id}`, recKey: `quote:${q.id}`, ref: q.id, label: `Quote ${q.number} v${q.version} (${c.name})`, outboxId: ob.id, payload: xeroDoc({ QuoteNumber: `${q.number}-v${q.version}`, Title: q.title, Status: 'DRAFT', ExpiryDate: q.expires }, { Name: c.name, ContactID: M().xero.linked[c.id] || null }, t, t.ccy, regionOf(q.siteId)) });
    const mail = kit.send('Outlook', 'Email draft', c.contacts[0]?.email || c.name, `Your RACKVANT quote ${q.number}`, `Hi ${c.contacts[0]?.name || ''},\n\nYour quote for ${q.title.toLowerCase()} is attached: ${money(t.total)} ${t.ccy} including GST, valid until ${fmtDate(q.expires)}.\n\nKind regards,\nRACKVANT`, q.id, 'Draft (not sent)');
    sync.enqueue({ system: 'm365', op: 'mail-draft', key: `m365:mail:quote:${q.id}`, ref: q.id, label: `Outlook draft: quote ${q.number} v${q.version}`, outboxId: mail.id, payload: { mailbox: 'accounts@rackvant.example', to: mail.to, subject: mail.subject, isDraft: true } });
    kit.log(`Quote ${q.number} v${q.version} sent (${money(t.total)} inc GST)`, q.id);
    toast('Quote drafted in Xero and Outlook. Nothing was sent.');
  });
  A['q-revise'] = el => wrap(() => {
    staffOnly(); const q = quote(el.dataset.id);
    const latest = Math.max(...M().quotes.filter(x => x.number === q.number).map(x => x.version));
    rule(q.version === latest, `v${latest} is the current version. Revise that one.`);
    rule(q.status !== 'accepted', 'Accepted quotes cannot be revised.');
    const nq = { ...JSON.parse(JSON.stringify(q)), id: `${q.number}-v${latest + 1}`, version: latest + 1, status: 'draft', createdAt: new Date().toISOString(), sentAt: null, expires: kit.addDays(today(), 30), jobId: null };
    // Re-price from the current price book.
    nq.lines.forEach(l => { const p = M().priceBook.find(x => x.code === l.code); if (p) l.cents = p.cents; });
    q.status = 'superseded'; q.supersededBy = nq.id;
    M().quotes.push(nq); kit.log(`Quote ${q.number} revised to v${nq.version}`, nq.id);
    location.hash = `#/quotev/${nq.id}`;
  });
  A['q-accept'] = el => wrap(() => {
    staffOnly(); const q = quote(el.dataset.id);
    rule(qState(q) !== 'expired', `${q.number} v${q.version} expired on ${fmtDate(q.expires)}. Revise it before accepting.`);
    rule(q.status === 'sent', 'Only a sent quote can be accepted.');
    q.status = 'accepted'; q.acceptedAt = new Date().toISOString();
    const repairish = q.lines.some(l => ['UPRIGHT', 'BEAM', 'BASEPLATE', 'ROWSPACER', 'LAB-HR', 'SAFETYLOCK'].includes(l.code));
    const ctry = kit.customer(q.customerId)?.country;
    // Lines keep their item code, quantity, unit price and tax code so the invoice can show them line by line.
    const lines = q.lines.map(l => ({ text: `${l.name} × ${l.qty}`, cents: l.qty * l.cents, code: l.code, qty: l.qty, unitCents: l.cents, taxCode: taxFor(l.taxCode, ctry) }));
    let j;
    if (repairish) {
      j = { id: kit.next('job', 'J-'), type: 'repair', title: q.title, customerId: q.customerId, siteId: q.siteId, stage: 'customer approved', sourceJob: `Quote ${q.number} v${q.version}`, actionRefs: [], lines, subcontractorId: null, booking: null, activity: [], findings: [], customerApproval: { by: `${kit.customer(q.customerId)?.contacts[0]?.name} (quote accepted)`, at: q.acceptedAt } };
      kit.S.jobs.push(j);
    } else { j = kit.createJob(q.customerId, q.siteId); j.title = q.title; j.quote = { id: `${q.number} v${q.version}`, lines, state: 'ACCEPTED' }; j.stage = 'quoted'; }
    q.jobId = j.id;
    kit.jobAct(j, `Created from accepted quote ${q.number} v${q.version}`);
    toast(`Accepted. Job ${j.id} created.`);
  });
  V.pricebook = () => head('Price book', 'Standard sell prices ex GST. Quotes copy the price at the time of quoting; revising a quote re-prices it. Each item maps to a Xero item code.', '', crumb('quotebook', 'Quotes')) +
    table(['Code', 'Item', 'Unit', 'Sell price ex GST', 'Default tax code', 'Stock part', ''], M().priceBook.map(p => `<tr><td><code>${p.code}</code></td><td>${esc(p.name)}</td><td>${esc(p.unit)}</td><td class="num">${money(p.cents)}</td><td class="small">${p.tax ? `<code>${p.tax}</code> ${TAX[p.tax].name}` : '<code>OUTPUT</code> (AU) · <code>OUTPUT2</code> (NZ)'}</td><td>${p.sku ? `${esc(part(p.sku)?.name)} <span class="small muted">cost ${money(part(p.sku)?.costCents)}</span>` : '—'}</td><td>${staff() ? btn('pb-edit', 'Edit price', 'small', `data-code="${p.code}"`) : ''}</td></tr>`));
  A['pb-edit'] = el => { const p = M().priceBook.find(x => x.code === el.dataset.code); modal(`Price for ${p.code}`, field('price', `${p.name} ex GST ($ per ${p.unit})`, { type: 'number', value: (p.cents / 100).toFixed(2), attrs: 'min="0.01" step="0.01"' }), 'Save', v => { staffOnly(); rule(Number(v.price) > 0, 'Enter a price.'); p.cents = cents(v.price); kit.log(`Price book: ${p.code} now ${money(p.cents)}`); }); };

  // ===== AR ageing (FIN-02) & dunning (FIN-03) =====
  V.ar = () => {
    const inv = arInvoices().sort((a, b) => b.overdue - a.overdue);
    const totals = BUCKETS.map(([label, f]) => ({ label, list: inv.filter(f) }));
    const overdue = inv.filter(i => i.overdue > 0);
    return head('Receivables (AR ageing)', 'Unpaid Xero invoices by days past due. Reminders are drafted in Outlook (polite, then firm, then final) for a person to review and send.', staff() ? btn('dun-all', `Draft reminders for overdue (${overdue.length})`, 'primary') : '') +
      `<div class="grid g4" style="grid-template-columns:repeat(5,1fr)">${totals.map(t => `<div class="card kpi" data-bucket="${esc(t.label)}"><span>${t.label}</span><b>${money(sum(t.list, i => i.balance))}</b><small>${t.list.length} invoice${t.list.length === 1 ? '' : 's'}</small></div>`).join('')}</div>` +
      `<div class="card mt">${table(['Invoice', 'Customer', 'Issued', 'Due', 'Days overdue', 'Total inc GST', 'Paid / credited', 'Balance due', 'Last reminder', ''], inv.map(i => { const ld = lastDun(i.id); return `<tr data-inv="${i.id}"><td><b><a href="#/invoice/${esc(i.id)}">${i.id}</a></b> ${kit.ui.status(i.label, i.tone)}<br><span class="small muted">${esc(i.text)} · ${i.source}</span></td><td><a href="#/statement/${esc(i.customerId)}">${esc(i.c?.name)}</a><br><span class="small muted">${esc(regionOf(i.siteId))}</span></td><td>${fmtDate(i.issued)}</td><td>${fmtDate(i.due)}</td><td>${i.overdue > 0 ? tag(`${i.overdue} d`, i.overdue > 60 ? 'red' : i.overdue > 30 ? 'amber' : 'blue') : tag('not due', 'green')}</td><td class="num">${money(i.total)} ${ccy(i.c)}</td><td class="num">${i.paid + i.credited ? money(i.paid + i.credited) : '—'}</td><td class="num" data-due="${i.balance}"><b>${money(i.balance)}</b></td><td>${ld ? `${esc(ld.level)} · ${fmtDate(ld.at)}` : '—'}</td><td>${staff() && i.overdue > 0 ? btn('dun-draft', `Draft ${dunLevel(i)} reminder`, 'small', `data-id="${i.id}"`) : ''}${staff() && i.source === 'Xero' ? btn('inv-paid', 'Simulate payment', 'small', `data-id="${i.id}"`) : ''}</td></tr>`; }), 'No unpaid invoices.')}</div>
      <p class="small muted mt" id="ar-total">Total owed ${money(sum(inv, i => i.balance))} inc GST after payments and credits, of which ${money(sum(overdue, i => i.balance))} is overdue.</p>`;
  };
  A['dun-draft'] = el => wrap(() => { staffOnly(); const inv = arInvoices().find(i => i.id === el.dataset.id); rule(inv && inv.overdue > 0, 'That invoice is not overdue.'); const level = draftDun(inv); kit.log(`${level[0].toUpperCase() + level.slice(1)} reminder drafted for ${inv.id} (${inv.c?.name})`, inv.id); toast(`${level[0].toUpperCase() + level.slice(1)} reminder drafted in Outlook. Review it before sending.`); });
  A['dun-all'] = () => wrap(() => {
    staffOnly();
    const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
    const due = arInvoices().filter(i => i.overdue > 0 && !(lastDun(i.id)?.at > weekAgo));
    rule(due.length, 'Every overdue invoice already had a reminder in the last 7 days.');
    const levels = due.map(draftDun);
    kit.log(`Dunning run: ${due.length} reminder draft(s) (${levels.join(', ')})`);
    toast(`${due.length} reminder drafts saved in the Outlook outbox.`);
  });
  // "Simulate payment": the customer pays the whole balance (a real payment record, so statements and Xero agree).
  A['inv-paid'] = el => wrap(() => { staffOnly(); const b = invBase(el.dataset.id); rule(b, 'Invoice not found.'); const L = ledgerOf(b); rule(L.balance > 0, `${b.id} is already paid.`); recordPayment(b, L.balance, { method: 'EFT', ref: 'Simulated payment' }); });

  // ===== Xero sync map (FIN-04) =====
  const xeroContacts = () => [
    ...kit.S.customers.map(c => ({ key: c.id, name: c.name, type: 'Customer', tax: c.country === 'NZ' ? `NZBN ${c.nzbn || '—'}` : `ABN ${c.abn || '—'}` })),
    ...M().suppliers.map(s => ({ key: s.id, name: s.name, type: 'Supplier', tax: `ABN ${s.abn}` })),
    ...kit.S.subcontractors.map(s => ({ key: s.id, name: s.name, type: 'Supplier (subcontractor)', tax: subRec(s.id).taxId || '—' })),
  ];
  const ACCOUNTS = [['200', 'Sales', 'Revenue', 'Invoices and quotes (GST on Income)'], ['310', 'Cost of goods sold', 'Direct costs', 'Parts used on jobs'], ['320', 'Subcontractors', 'Direct costs', 'Subcontractor bills'], ['630', 'Inventory', 'Current asset', 'Purchase orders and goods received'], ['449', 'Motor vehicle expenses', 'Expense', 'Vehicle bills'], ['477', 'Wages and salaries', 'Expense', 'Xero Payroll'], ['478', 'Superannuation', 'Expense', 'Super guarantee 12%'], ['820', 'GST', 'Liability', 'BAS (AU) / GST return (NZ)'], ['090', 'Business bank account', 'Bank', 'Customer payments and overpayments'], ['684', 'Bad debts', 'Expense', 'Small balances written off with owner approval (credit note + allocation)']];
  function regionsInUse() { return [...new Set(kit.S.sites.map(s => regionOf(s.id)))].filter(r => r !== 'Unmapped'); }
  function pendingSync() {
    const L = M().xero.linked;
    return { contacts: xeroContacts().filter(c => !L[c.key]), items: M().priceBook.filter(p => !L[p.code]), regions: regionsInUse().filter(r => !L[r]), unmapped: kit.S.sites.filter(s => regionOf(s.id) === 'Unmapped') };
  }
  V.xero = () => {
    const L = M().xero.linked, pend = pendingSync();
    const n = pend.contacts.length + pend.items.length + pend.regions.length;
    return head('Xero sync map', 'How CRM records map to Xero: contacts, items, accounts and the Region tracking category. Sync is simulated; nothing touches a real Xero file.', staff() ? btn('xero-sync', 'Run sync (simulated)', 'primary') : '') +
      `<div class="grid g4"><div class="card kpi"><span>Waiting to sync</span><b>${n}</b><small>${pend.contacts.length} contacts · ${pend.items.length} items · ${pend.regions.length} tracking options</small></div><div class="card kpi"><span>Last sync</span><b style="font-size:16px">${M().xero.log[0] ? kit.fmtDateTime(M().xero.log[0].at) : 'never'}</b><small>${esc(M().xero.log[0]?.text || '')}</small></div><div class="card kpi"><span>Draft documents</span><b>${kit.S.outbox.filter(o => o.channel === 'Xero').length}</b><small>quotes, invoices, POs and bills in the outbox</small></div><div class="card kpi"><span>Sites without a region</span><b>${pend.unmapped.length}</b><small>${pend.unmapped.length ? 'map them before syncing jobs' : 'all mapped'}</small></div></div>
      ${pend.unmapped.length ? `<div class="gate warn mt"><b>Unmapped sites</b><p>${pend.unmapped.map(s => `${esc(s.name)} ${btn('xero-region', 'Map region', 'small', `data-id="${s.id}"`)}`).join('<br>')}</p></div>` : ''}
      <div class="grid g2 mt"><div class="card"><h3>Contacts</h3>${table(['CRM record', 'Xero type', 'Tax ID', 'Xero'], xeroContacts().map(c => `<tr><td>${esc(c.name)}</td><td>${c.type}</td><td class="small">${esc(c.tax)}</td><td>${L[c.key] ? tag(`linked ${L[c.key]}`, 'green') : tag('will create', 'amber')}</td></tr>`))}</div>
      <div class="card"><h3>Items</h3>${table(['Price book', 'Xero item code', 'Sales account', 'Tax rate', 'Xero'], M().priceBook.map(p => `<tr><td>${esc(p.name)}</td><td><code>${p.code}</code></td><td>200 Sales</td><td class="small">${p.tax ? `${p.tax} · ${TAX[p.tax].name}` : 'OUTPUT · GST on Income 10% (AU) / OUTPUT2 · 15% (NZ)'}</td><td>${L[p.code] ? tag('linked', 'green') : tag('will create', 'amber')}</td></tr>`))}
      <h3 class="mt">Tracking category: Region</h3>${table(['Option', 'Sites', 'Xero'], REGION_OPTIONS.filter(r => regionsInUse().includes(r) || L[r]).map(r => `<tr><td><b>${r}</b></td><td class="small">${kit.S.sites.filter(s => regionOf(s.id) === r).map(s => esc(s.name)).join(', ') || '—'}</td><td>${L[r] ? tag('option exists', 'green') : tag('will create', 'amber')}</td></tr>`))}</div></div>
      <div class="card mt"><h3>Chart of accounts used</h3>${table(['Code', 'Account', 'Type', 'Used for'], ACCOUNTS.map(a => `<tr><td><code>${a[0]}</code></td><td>${a[1]}</td><td>${a[2]}</td><td>${a[3]}</td></tr>`))}<p class="small muted">Australian customers and suppliers sync to the RACKVANT Pty Ltd (AU) organisation; New Zealand ones to the NZ organisation, with NZ GST at 15%.</p></div>
      <div class="card mt"><h3>Sync log</h3><ul class="list feed" id="xero-log">${M().xero.log.map(l => `<li>${l.ok ? '✓' : '✗'} ${esc(l.text)}<time>${kit.fmtDateTime(l.at)} · ${esc(l.by || 'Scheduled')}</time></li>`).join('')}</ul></div>`;
  };
  A['xero-region'] = el => { const s = kit.site(el.dataset.id); modal(`Region for ${s.name}`, field('region', 'Xero tracking option', { options: REGION_OPTIONS.filter(r => r.startsWith(s.country)) }), 'Save', v => { staffOnly(); M().regionMap[s.id] = v.region; kit.log(`${s.name} mapped to region ${v.region}`); }); };
  A['xero-sync'] = () => wrap(() => {
    staffOnly(); const L = M().xero.linked, pend = pendingSync();
    let k = Object.keys(L).length;
    // Each create goes through the integration queue; the link is saved when Xero confirms it.
    pend.contacts.forEach(c => sync.enqueue({ system: 'xero', op: 'contact', key: `xero:contact:${c.key}`, recKey: `contact:${c.key}`, ref: c.key, label: `Contact ${c.name}`, payload: { Name: c.name, TaxNumber: c.tax, IsCustomer: c.type === 'Customer', IsSupplier: c.type !== 'Customer', remoteId: `XC-${9000 + ++k}` } }));
    pend.items.forEach(p => sync.enqueue({ system: 'xero', op: 'item', key: `xero:item:${p.code}`, recKey: `item:${p.code}`, ref: p.code, label: `Item ${p.code}`, payload: { Code: p.code, Name: p.name, SalesDetails: { UnitPrice: dollars(p.cents), AccountCode: '200', TaxType: p.tax || 'OUTPUT' }, remoteId: `XI-${p.code}` } }));
    pend.regions.forEach(r => sync.enqueue({ system: 'xero', op: 'tracking', key: `xero:tracking:${r}`, recKey: `tracking:${r}`, ref: r, label: `Region option ${r}`, payload: { TrackingCategory: 'Region', Option: r, remoteId: `T-${++k}` } }));
    const waiting = [...pend.contacts.map(c => c.key), ...pend.items.map(p => p.code), ...pend.regions].filter(x => !L[x]).length;
    const drafts = kit.S.outbox.filter(o => o.channel === 'Xero' && /Draft/.test(o.status)).length;
    const made = pend.contacts.filter(c => L[c.key]);
    const text = `Sync (simulated): created ${made.length} contact(s)${made.length ? ` (${made.map(c => c.name).join(', ')})` : ''}, ${pend.items.filter(p => L[p.code]).length} item(s), ${pend.regions.filter(r => L[r]).length} Region option(s); ${drafts} draft document(s) queued; ${pend.unmapped.length} site(s) still unmapped${waiting ? `; ${waiting} waiting in the integration queue (Xero not answering)` : ''}`;
    M().xero.log.unshift({ at: new Date().toISOString(), text, ok: !pend.unmapped.length && !waiting, by: kit.who().label });
    kit.send('Xero', 'Sync (simulated)', 'Xero organisation', 'CRM ⇄ Xero sync', text, 'xero', 'Simulated');
    kit.log(text); toast('Sync complete (simulated). See the sync log.');
  });

  // ===== 13-week cash flow (FIN-05) =====
  function cashflow() {
    const t = today(); const dow = (new Date(t + 'T00:00').getDay() + 6) % 7; const start = kit.addDays(t, -dow);
    const weeks = Array.from({ length: 13 }, (_, i) => ({ start: kit.addDays(start, i * 7), inn: 0, bills: 0, payroll: M().settings.payrollWeekCents, gst: 0, items: [] }));
    const wk = d => { const i = Math.floor((new Date(d + 'T00:00') - new Date(start + 'T00:00')) / (7 * DAY)); return weeks[Math.max(0, i)] && i < 13 ? weeks[Math.max(0, i)] : null; };
    for (const i of arInvoices()) { const d = i.due < t ? t : i.due; const w = wk(d); if (w) { w.inn += i.balance; w.items.push(`In: ${i.id} ${i.c?.name} ${money(i.balance)}${i.balance < i.total ? ` (balance after ${money(i.total - i.balance)} paid or credited)` : ''}${i.overdue > 0 ? ' (overdue, assumed this week)' : ''}`); } }
    for (const b of M().bills.filter(b => !['paid', 'rejected'].includes(b.status))) { const gross = billTotal(b) + (b.kind === 'sub' ? b.gstCents || 0 : Math.round(billTotal(b) * 0.1)); const w = wk(b.due < t ? t : b.due); if (w) { w.bills += gross; w.items.push(`Out: ${b.id} ${b.ref} ${money(gross)}`); } }
    // AU BAS for the Oct–Dec quarter is due 28 Feb (quarterly lodger): GST collected on AU invoices less GST on bills.
    const basDate = `${Number(t.slice(0, 4)) + (t.slice(5, 7) === '12' ? 1 : 0)}-02-28`;
    const w = wk(basDate);
    if (w && basDate > t) { const gstIn = sum(arInvoices().filter(i => i.c?.country === 'AU'), i => i.gst) + sum(M().invoices.filter(i => i.state === 'PAID' && kit.customer(i.customerId)?.country === 'AU'), i => Math.round(i.cents * 0.1)); const gstOut = sum(M().bills, b => Math.round(billTotal(b) * 0.1)); w.gst = Math.max(0, gstIn - gstOut); w.items.push(`Out: BAS (GST) estimate ${money(w.gst)} due ${fmtDate(basDate)}`); }
    let bal = M().settings.openingCents;
    for (const x of weeks) { x.open = bal; x.net = x.inn - x.bills - x.payroll - x.gst; bal += x.net; x.close = bal; }
    return weeks;
  }
  V.cashflow = () => {
    const ws = cashflow(), low = ws.reduce((m, w) => (w.close < m.close ? w : m), ws[0]);
    const row = (label, f, cls = '') => `<tr><th style="text-align:left">${label}</th>${ws.map(w => { const v = f(w); return `<td class="num ${cls} ${v < 0 ? 'mm-neg' : ''}">${money(v).replace('.00', '')}</td>`; }).join('')}</tr>`;
    return head('13-week cash flow', `Receivables come in on their due date (overdue ones are assumed this week). Bills go out on their due date, payroll weekly. ${esc(M().settings.payrollNote)}.`, staff() ? btn('cash-settings', 'Opening balance & payroll') : '') +
      `<div class="grid g3"><div class="card kpi"><span>Opening bank balance</span><b>${money(M().settings.openingCents)}</b></div><div class="card kpi"><span>Lowest week</span><b class="${low.close < 0 ? 'mm-neg' : ''}">${money(low.close)}</b><small>week of ${fmtDate(low.start)}</small></div><div class="card kpi"><span>Closing in 13 weeks</span><b>${money(ws[12].close)}</b><small>in ${money(sum(ws, w => w.inn))} · out ${money(sum(ws, w => w.bills + w.payroll + w.gst))}</small></div></div>` +
      (low.close < 0 ? `<div class="gate err mt"><b>Cash goes negative</b><p>The balance drops below zero in the week of ${fmtDate(low.start)}. Chase overdue invoices on <a href="#/ar">Receivables</a> or delay purchases.</p></div>` : '') +
      `<div class="card mt"><div class="table-wrap"><table class="mm-cf" id="cf-table"><thead><tr><th></th>${ws.map((w, i) => `<th class="num">W${i + 1}<br><span class="small muted">${fmtDate(w.start).replace(/ \d{4}$/, '')}</span></th>`).join('')}</tr></thead><tbody>${row('Opening', w => w.open)}${row('Receivables in', w => w.inn)}${row('Bills out', w => -w.bills)}${row('Payroll out', w => -w.payroll)}${row('BAS / GST', w => -w.gst)}${row('Net', w => w.net)}${row('Closing', w => w.close)}</tbody></table></div></div>
      <div class="card mt"><h3>What's in the next four weeks</h3>${ws.slice(0, 4).map((w, i) => `<p class="small"><b>W${i + 1} (${fmtDate(w.start)})</b><br>${w.items.map(esc).join('<br>') || '<span class="muted">Payroll only.</span>'}</p>`).join('')}</div>`;
  };
  A['cash-settings'] = () => modal('Cash-flow settings', field('opening', 'Opening bank balance ($)', { type: 'number', value: (M().settings.openingCents / 100).toFixed(2), attrs: 'step="0.01"' }) + field('payroll', 'Weekly payroll incl. 12% super ($)', { type: 'number', value: (M().settings.payrollWeekCents / 100).toFixed(2), attrs: 'min="0" step="0.01"', hint: 'From Xero Payroll (simulated). Payday Super: super is paid with each pay run from 1 July 2026.' }), 'Save', v => { staffOnly(); M().settings.openingCents = cents(v.opening); M().settings.payrollWeekCents = cents(v.payroll); });

  // ===== Profit by job / customer / region (FIN-06) =====
  V.profit = () => {
    const by = V.profit.by || 'job';
    const rows = [...kit.S.jobs, ...(M().history || [])].map(j => ({ j, c: jobCost(j.id) })).filter(x => x.c.revenue || x.c.cost);
    const group = key => { const g = {}; for (const r of rows) { const k = key(r); const t = (g[k] ??= { revenue: 0, labour: 0, parts: 0, subs: 0, other: 0, cost: 0, margin: 0, n: 0 }); for (const f of ['revenue', 'labour', 'parts', 'subs', 'other', 'cost', 'margin']) t[f] += r.c[f]; t.n++; } return Object.entries(g).map(([k, t]) => ({ k, ...t, marginPct: t.revenue ? Math.round(t.margin / t.revenue * 1000) / 10 : 0 })).sort((a, b) => b.margin - a.margin); };
    const data = by === 'job' ? rows.map(r => ({ k: r.j.id, label: `${kit.job(r.j.id) ? `<a href="#/jobcost/${r.j.id}">${r.j.id}</a>` : `${esc(r.j.id)} <span class="tag grey">imported</span>`} <span class="small muted">${esc(kit.customer(r.j.customerId)?.name)}</span>`, ...r.c, n: 1 })) : group(by === 'customer' ? r => kit.customer(r.j.customerId)?.name || '—' : r => regionOf(r.j.siteId)).map(x => ({ ...x, label: esc(x.k) }));
    const tot = { revenue: sum(rows, r => r.c.revenue), cost: sum(rows, r => r.c.cost), margin: sum(rows, r => r.c.margin) };
    return head('Profit report', 'Margin after labour, parts, subcontractors and other job costs. Amounts ex GST.') +
      `<div class="mm-tabs">${[['job', 'By job'], ['customer', 'By customer'], ['region', 'By region']].map(([k, l]) => btn('profit-by', l, k === by ? 'primary' : '', `data-by="${k}"`)).join('')}</div>` +
      table([by === 'job' ? 'Job' : by === 'customer' ? 'Customer' : 'Region', 'Jobs', 'Revenue', 'Labour', 'Parts', 'Subs', 'Other', 'Margin', 'Margin %'], data.map(x => `<tr data-row="${esc(x.k)}"><td>${x.label}</td><td class="num">${x.n}</td><td class="num">${money(x.revenue)}</td><td class="num">${money(x.labour)}</td><td class="num">${money(x.parts)}</td><td class="num">${money(x.subs)}</td><td class="num">${money(x.other)}</td><td class="num ${x.margin < 0 ? 'mm-neg' : ''}">${money(x.margin)}</td><td>${marginTag(x)}</td></tr>`)) +
      `<p class="mt"><b>Total</b>: revenue ${money(tot.revenue)} · costs ${money(tot.cost)} · margin ${money(tot.margin)} (${tot.revenue ? pct(tot.margin / tot.revenue * 100) : '—'})</p>`;
  };
  A['profit-by'] = el => { V.profit.by = el.dataset.by; kit.render(); };

  // ===== Reports & analytics (template 7, DS-09) =====
  // One row per finished, billed job: SAMPLE history (seeded, flagged) + live CRM jobs with an invoice +
  // imported jobs. Xero-only invoices with no job costing are left out of margin maths and listed as such.
  const SERVICE = { inspection: 'Inspections', repair: 'Repairs', install: 'Installs', reinspection: 'Re-inspections (agreements)' };
  const SERVICE_TONE = { inspection: 'blue', repair: 'teal', install: 'amber', reinspection: 'violet' };
  const staffList = () => { try { return kit.api.people?.staff?.() || []; } catch { return []; } };
  function crewOf(j) {
    const st = staffList();
    const byId = j.booking?.staffId && st.find(p => p.id === j.booking.staffId);
    if (byId) return byId.name;
    const byLabel = j.inspector && st.find(p => p.label === j.inspector);
    if (byLabel) return byLabel.name;
    if (j.subcontractorId) return kit.sub(j.subcontractorId)?.name || j.subcontractorId;
    return j.inspector ? String(j.inspector).replace(/\s*\(.*\)$/, '') : 'Unassigned';
  }
  const actAt = (j, re) => (j.activity || []).filter(a => re.test(a.text)).map(a => a.at).sort()[0];
  function reportRows() {
    const H = M().reportHistory || { jobs: [] };
    const rows = H.jobs.map(h => ({ ...h, cost: h.material + h.labour + h.subs }));
    for (const j of kit.S.jobs.filter(x => x.invoice)) {
      const c = jobCost(j.id);
      const date = (M().invMeta[j.invoice.id]?.issued) || actAt(j, /invoice/i)?.slice(0, 10) || today();
      const enquiryAt = (j.activity || []).map(a => a.at).sort()[0], approvedAt = actAt(j, /accepted|approved by the customer|customer approved/i);
      rows.push({ id: j.id, live: true, date, service: j.agreementId ? 'reinspection' : SERVICE[j.type] ? j.type : 'inspection', crew: crewOf(j), revenue: c.revenue, material: c.parts, labour: c.labour, subs: c.subs + c.other, cost: c.cost, hours: Math.round(c.labour / 6200), enquiryAt, approvedAt, rating: null });
    }
    for (const h of M().history || []) {
      const c = jobCost(h.id), w = M().workOrders.find(x => x.jobId === h.id);
      rows.push({ id: h.id, imported: true, date: h.closedAt, service: h.type === 'repair' ? 'repair' : 'inspection', crew: w ? kit.sub(w.subId)?.name || 'Subcontractor' : 'Imported', revenue: c.revenue, material: c.parts, labour: c.labour, subs: c.subs + c.other, cost: c.cost, hours: 0, rating: w?.rating ?? null });
    }
    return rows;
  }
  // Quote decisions: won = became a job (history) or accepted; lost = sample losses, expired or declined quotes.
  function quoteDecisions() {
    const out = (M().reportHistory?.jobs || []).map(h => ({ date: h.date, won: true }));
    for (const l of M().reportHistory?.lost || []) out.push({ date: l.date, won: false });
    const latest = {};
    for (const q of M().quotes) if (!latest[q.number] || latest[q.number].version < q.version) latest[q.number] = q;
    for (const q of Object.values(latest)) { const st = qState(q); if (st === 'accepted') out.push({ date: localDay(q.acceptedAt || q.sentAt || q.createdAt), won: true, ref: q.number }); else if (['expired', 'declined'].includes(st)) out.push({ date: (st === 'expired' ? q.expires : localDay(q.declinedAt || q.sentAt || q.createdAt)), won: false, ref: q.number }); }
    for (const j of kit.S.jobs.filter(x => x.quote?.state === 'ACCEPTED')) out.push({ date: localDay(actAt(j, /accepted/i) || j.activity?.[0]?.at || new Date()), won: true, ref: j.id });
    return out;
  }
  // Periods. Australian financial year runs 1 July to 30 June.
  function periodOf(key, ref = today()) {
    const [y, m] = ref.split('-').map(Number);
    if (key === 'quarter') { const qm = Math.floor((m - 1) / 3) * 3 + 1; const from = `${y}-${String(qm).padStart(2, '0')}-01`; const span = kit.daysUntil(ref) - kit.daysUntil(from); const pf = new Date(y, qm - 4, 1); const pfrom = `${pf.getFullYear()}-${String(pf.getMonth() + 1).padStart(2, '0')}-01`; return { from, to: ref, prevFrom: pfrom, prevTo: kit.addDays(pfrom, span), label: `Quarter to date (from ${fmtDate(from)})`, prevLabel: 'same days of last quarter', days: span + 1 }; }
    if (key === 'fy') { const fy = m >= 7 ? y : y - 1; const from = `${fy}-07-01`; const span = kit.daysUntil(ref) - kit.daysUntil(from); const pfrom = `${fy - 1}-07-01`; return { from, to: ref, prevFrom: pfrom, prevTo: kit.addDays(pfrom, span), label: `FY${String(fy + 1).slice(2)} to date (from 1 July ${fy})`, prevLabel: `same days of FY${String(fy).slice(2)}`, days: span + 1 }; }
    return { from: kit.addDays(ref, -29), to: ref, prevFrom: kit.addDays(ref, -59), prevTo: kit.addDays(ref, -30), label: 'Last 30 days', prevLabel: 'previous 30 days', days: 30 };
  }
  const inP = (d, from, to) => d && d >= from && d <= to;
  function periodStats(rows, decisions, from, to, days) {
    const r = rows.filter(x => inP(x.date, from, to));
    const revenue = sum(r, x => x.revenue), cost = sum(r, x => x.cost);
    const d = decisions.filter(x => inP(x.date, from, to)), won = d.filter(x => x.won).length;
    const ta = r.filter(x => x.enquiryAt && x.approvedAt).map(x => (new Date(x.approvedAt) - new Date(x.enquiryAt)) / DAY);
    return { rows: r, revenue, cost, margin: revenue ? ((revenue - cost) / revenue) * 100 : null, won, quoted: d.length, winRate: d.length ? (won / d.length) * 100 : null, turnaround: ta.length ? ta.reduce((a, b) => a + b, 0) / ta.length : null, days };
  }
  const workdays = (from, to) => { let n = 0; for (let d = from; d <= to; d = kit.addDays(d, 1)) { const w = new Date(d + 'T12:00').getDay(); if (w % 6) n++; } return n; };
  const short = c => { const d = c / 100; return d >= 1000 ? `$${(d / 1000).toFixed(d >= 100000 ? 0 : 1)}k` : `$${Math.round(d)}`; };
  const REP = { period: '30' };
  V.reports = () => {
    const ui = kit.ui, per = periodOf(REP.period), rows = reportRows(), dec = quoteDecisions();
    const cur = periodStats(rows, dec, per.from, per.to, per.days), prev = periodStats(rows, dec, per.prevFrom, per.prevTo, per.days);
    const pctDelta = (a, b) => (b ? `${a >= b ? '+' : ''}${(((a - b) / b) * 100).toFixed(1)}%` : '');
    const ppDelta = (a, b) => (a != null && b != null ? `${a >= b ? '+' : ''}${(a - b).toFixed(1)} pts` : '');
    const revLabel = { '30': 'Monthly revenue', quarter: 'Quarter revenue', fy: 'FY revenue to date' }[REP.period];
    const ta = cur.turnaround, tad = ta != null && prev.turnaround != null ? ta - prev.turnaround : null;
    const kpis = ui.kpis([
      { label: revLabel, value: money(cur.revenue).replace(/\.\d\d$/, ''), delta: pctDelta(cur.revenue, prev.revenue), sub: `vs ${money(prev.revenue).replace(/\.\d\d$/, '')} ${per.prevLabel}`, icon: 'dollar', tone: 'blue' },
      { label: 'Avg. gross margin', value: cur.margin == null ? '—' : `${cur.margin.toFixed(1)}%`, delta: ppDelta(cur.margin, prev.margin), sub: `Target: 35.0% minimum${cur.margin != null && cur.margin < 35 ? ' · below target' : ''}`, icon: 'percent', tone: cur.margin != null && cur.margin < 35 ? 'amber' : 'blue' },
      { label: 'Quote win rate', value: cur.winRate == null ? '—' : `${cur.winRate.toFixed(1)}%`, delta: ppDelta(cur.winRate, prev.winRate), sub: `${cur.won} won of ${cur.quoted} decided`, icon: 'filter', tone: 'blue' },
      { label: 'Avg. turnaround', value: ta == null ? '—' : `${ta.toFixed(1)} days`, delta: tad == null ? '' : `${tad > 0 ? '+' : ''}${tad.toFixed(1)}d`, deltaTone: tad == null ? '' : tad <= 0 ? 'up' : 'down', sub: 'Enquiry to quote approved', icon: 'clock', tone: 'blue' },
    ]);
    // Monthly chart: at least 6 months, more when the financial year needs it.
    const end = new Date(per.to + 'T12:00'), first = new Date(per.from + 'T12:00');
    const nMonths = Math.max(6, (end.getFullYear() - first.getFullYear()) * 12 + end.getMonth() - first.getMonth() + 1);
    const months = Array.from({ length: nMonths }, (_, i) => { const d = new Date(end.getFullYear(), end.getMonth() - (nMonths - 1 - i), 1); const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; const r = rows.filter(x => x.date?.startsWith(key)); return { key, label: d.toLocaleDateString('en-AU', { month: 'short' }), revenue: sum(r, x => x.revenue), material: sum(r, x => x.material), labour: sum(r, x => x.labour), n: r.length }; });
    const W = 640, Hh = 250, L = 52, B = 28, T = 22, top = Math.max(1, ...months.map(m => Math.max(m.revenue, m.material, m.labour)));
    const step = 10 ** Math.floor(Math.log10(top / 100 / 4)) * 100; const tick = [1, 2, 2.5, 5, 10].map(k => k * step).find(t => top / t <= 5) || step * 10; const ymax = Math.ceil(top / tick) * tick;
    const y = v => T + (Hh - T - B) * (1 - v / ymax), slot = (W - L - 8) / months.length, bw = Math.min(26, slot * 0.28);
    const grid = Array.from({ length: Math.round(ymax / tick) + 1 }, (_, i) => i * tick).map(v => `<line x1="${L}" x2="${W - 4}" y1="${y(v)}" y2="${y(v)}" class="rp-grid"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" class="rp-ax">${short(v)}</text>`).join('');
    const bars = months.map((m, i) => { const cx = L + slot * i + slot / 2; return `<g class="rp-m" data-month="${m.key}"><title>${m.label}: revenue ${money(m.revenue)}, material ${money(m.material)}, labour ${money(m.labour)} (${m.n} jobs)</title><rect x="${L + slot * i}" y="${T}" width="${slot}" height="${Hh - T - B}" class="rp-hit"/><path d="${barPath(cx - bw - 1, y(m.revenue), bw, Hh - B)}" class="rp-rev"/><path d="${barPath(cx + 1, y(m.material), bw, Hh - B)}" class="rp-mat"/>${m.revenue ? `<text x="${cx - bw / 2 - 1}" y="${y(m.revenue) - 6}" text-anchor="middle" class="rp-val">${short(m.revenue)}</text>` : ''}<text x="${cx}" y="${Hh - 8}" text-anchor="middle" class="rp-ax">${m.label}</text></g>`; }).join('');
    const pts = months.map((m, i) => [L + slot * i + slot / 2, y(m.labour)]);
    const line = `<polyline points="${pts.map(p => p.join(',')).join(' ')}" class="rp-lab"/>${pts.map(([x, yy]) => `<circle cx="${x}" cy="${yy}" r="4" class="rp-dot"/>`).join('')}`;
    const chart = `<svg viewBox="0 0 ${W} ${Hh}" class="rp-chart" role="img" aria-label="Monthly revenue, material cost and labour cost for ${months[0].label} to ${months.at(-1).label}">${grid}${bars}${line}</svg>`;
    // Revenue by service type (period).
    const bySvc = Object.keys(SERVICE).map(k => ({ k, v: sum(cur.rows.filter(r => r.service === k), r => r.revenue) }));
    const svcTotal = sum(bySvc, x => x.v) || 1;
    const stack = `<div class="rp-stack" aria-hidden="true">${bySvc.filter(x => x.v).map(x => `<i class="${SERVICE_TONE[x.k]}" style="width:${(x.v / svcTotal) * 100}%"></i>`).join('')}</div>`;
    // Crews.
    const wd = workdays(per.from, per.to);
    const crews = Object.values(cur.rows.reduce((g, r) => { const c = (g[r.crew] ??= { crew: r.crew, jobs: 0, revenue: 0, cost: 0, hours: 0, ratings: [] }); c.jobs++; c.revenue += r.revenue; c.cost += r.cost; c.hours += r.hours || 0; if (r.rating != null) c.ratings.push(r.rating); return g; }, {}))
      .map(c => ({ ...c, margin: c.revenue ? ((c.revenue - c.cost) / c.revenue) * 100 : 0, util: wd ? Math.min(100, (c.hours / (wd * 7.6 * 2)) * 100) : 0, rating: c.ratings.length ? c.ratings.reduce((a, b) => a + b, 0) / c.ratings.length : null })).sort((a, b) => b.revenue - a.revenue);
    const vanOf = name => { const p = staffList().find(s => s.name === name); const v = p && (p.van || p.vanName); if (v) return typeof v === 'string' ? v : v.name || v.id; const first = String(name).split(' ')[0]; return M().locations.find(l => l.id !== 'WH' && l.name.endsWith(first))?.name || '—'; };
    const marginPill = m => ui.status(`${m.toFixed(1)}%`, m >= 35 ? 'green' : m >= 25 ? 'amber' : 'red');
    const excluded = M().invoices.filter(i => inP(i.issued, per.from, per.to));
    const sampleN = cur.rows.filter(r => r.sample).length;
    const controls = `<label class="ds-select">${ui.icon('calendar', 16)}<select id="rep-period" aria-label="Report period">${[['30', 'Last 30 days'], ['quarter', 'This quarter'], ['fy', 'Financial year to date']].map(([k, l]) => `<option value="${k}"${k === REP.period ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
    return ui.pageHead('Reports & analytics', 'Job profitability, crew utilisation, quote conversion and service mix. Amounts in AUD ex GST.', `<button type="button" class="btn primary ds-primary" data-act="rep-export">${ui.icon('download', 16)}Export report (CSV)</button>`, controls) +
      `<p class="small muted" id="rep-period-label">${esc(per.label)}: ${fmtDate(per.from)} to ${fmtDate(per.to)} · compared with ${esc(per.prevLabel)} (${fmtDate(per.prevFrom)} to ${fmtDate(per.prevTo)})</p>` +
      `<div id="rep-kpis">${kpis}</div>` +
      `<div class="rp-grid2"><div class="card ds-card" id="rep-chart"><h3>Revenue vs material &amp; labour cost</h3><p class="small muted">Monthly billings, parts at cost and crew labour from timesheets</p>
        <div class="rp-legend"><span><i class="rp-k rev"></i>Revenue</span><span><i class="rp-k mat"></i>Material costs</span><span><i class="rp-k lab"></i>Labour cost</span></div>${chart}
        <details class="mt"><summary class="small">Show the numbers</summary>${table(['Month', 'Jobs', 'Revenue', 'Material', 'Labour'], months.map(m => `<tr data-month="${m.key}"><td>${m.label} ${m.key.slice(0, 4)}</td><td class="num">${m.n}</td><td class="num">${money(m.revenue)}</td><td class="num">${money(m.material)}</td><td class="num">${money(m.labour)}</td></tr>`))}</details>
        <div class="between mt"><span class="small muted">${sampleN} of ${cur.rows.length} jobs in this period are SAMPLE history seeded for the demo.</span><a href="#/profit" class="small">View cost breakdown report →</a></div></div>
      <div class="card ds-card" id="rep-service"><h3>Revenue by service type</h3><p class="small muted">Share of billed revenue, ${esc(per.label.toLowerCase())}</p>${stack}${bySvc.map(x => `<div data-service="${x.k}">${ui.shareBar(SERVICE[x.k], money(x.v).replace(/\.\d\d$/, ''), (x.v / svcTotal) * 100, SERVICE_TONE[x.k])}</div>`).join('')}</div></div>` +
      `<div class="card ds-card mt" id="rep-crews"><h3>Top performing crews &amp; margin</h3><p class="small muted">By crew lead or subcontractor. Utilisation is billed crew hours ÷ (${wd} working days × 7.6 h × a 2-person crew).</p>` +
      table(['Crew lead', 'Active van', 'Jobs completed', 'Revenue billed', 'Avg. margin', 'Utilisation', 'Rating'], crews.map(c => `<tr data-crew="${esc(c.crew)}"><td>${ui.avatar(c.crew, '', 28)} <b>${esc(c.crew)}</b></td><td>${esc(vanOf(c.crew))}</td><td class="num">${c.jobs} job${c.jobs === 1 ? '' : 's'}</td><td class="num">${money(c.revenue).replace(/\.\d\d$/, '')}</td><td>${marginPill(c.margin)}</td><td class="num">${Math.round(c.util)}%</td><td>${c.rating == null ? '<span class="muted">—</span>' : `${c.rating.toFixed(1)} <span class="rp-star" aria-hidden="true">★</span> ${c.rating >= 4.8 ? 'Excellent' : c.rating >= 4.4 ? 'High' : 'Good'}`}</td></tr>`), 'No billed jobs in this period.') + `</div>` +
      (excluded.length ? `<p class="small muted mt">${excluded.length} invoice${excluded.length > 1 ? 's' : ''} imported from Xero in this period (${money(sum(excluded, i => i.cents))}) have no job costing, so they are left out of margin and crew figures.</p>` : '');
  };
  function barPath(x, yTop, w, base) { const h = Math.max(0, base - yTop), r = Math.min(4, h, w / 2); if (!h) return ''; return `M${x},${base}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${base}Z`; }
  A['rep-export'] = () => {
    const per = periodOf(REP.period), rows = reportRows().filter(r => inP(r.date, per.from, per.to)).sort((a, b) => a.date.localeCompare(b.date));
    download(`rackvant-report-${REP.period}-${today()}.csv`, [['Job', 'Date', 'Service', 'Crew lead', 'Revenue (AUD ex GST)', 'Material', 'Labour', 'Subcontractors & other', 'Margin %', 'Source'],
      ...rows.map(r => [r.id, r.date, SERVICE[r.service], r.crew, (r.revenue / 100).toFixed(2), (r.material / 100).toFixed(2), (r.labour / 100).toFixed(2), (r.subs / 100).toFixed(2), r.revenue ? (((r.revenue - r.cost) / r.revenue) * 100).toFixed(1) : '', r.sample ? 'Sample history' : r.imported ? 'Imported' : 'CRM'])]);
    toast(`Exported ${rows.length} jobs for ${per.label.toLowerCase()}.`);
  };
  document.addEventListener('change', e => { if (e.target.id === 'rep-period') { REP.period = e.target.value; kit.render(); } });
  kit.api.money.report = (key = '30') => { const per = periodOf(key), rows = reportRows(), dec = quoteDecisions(); return { period: per, cur: periodStats(rows, dec, per.from, per.to, per.days), prev: periodStats(rows, dec, per.prevFrom, per.prevTo, per.days) }; };

  // ===== Subcontractor onboarding (SUB-02) =====
  const subStatus = s => { const ok = subChecks(s).every(c => c[1]); return s.active === false ? (ok ? 'ready' : 'pending') : ok ? 'active' : 'suspended'; };
  V['sub-onboarding'] = () => head('Subcontractor onboarding', 'A subcontractor can only be activated and assigned work once all four are in place: a valid ABN (or NZBN), current insurance, a SWMS for racking work and a signed subcontractor agreement.', staff() ? btn('onb-new', '+ Start onboarding', 'primary') : '', '<a href="#/subcontractors">Subcontractors</a> /') +
    kit.S.subcontractors.map(s => { const cs = subChecks(s), st = subStatus(s); return `<div class="card" style="margin-bottom:12px" data-sub="${s.id}"><div class="between"><div><b>${esc(s.name)}</b> <span class="small muted">${s.id} · ${esc(s.trade)} · ${esc(s.regions)}</span></div><div>${statusTag(st === 'ready' ? 'ready to activate' : st)} ${staff() ? btn('onb-edit', 'Update documents', 'small', `data-id="${s.id}"`) + (s.active === false ? btn('onb-activate', 'Activate', 'small primary', `data-id="${s.id}"`) : '') : ''}</div></div><div class="grid g4 mt">${cs.map(c => `<div><span class="mm-check ${c[1] ? 'ok' : 'no'}">${c[1] ? '✓' : '✗'} ${c[0]}</span><br><span class="small muted">${esc(c[2])}</span></div>`).join('')}</div></div>`; }).join('');
  A['onb-new'] = () => modal('Start subcontractor onboarding', field('name', 'Business name') + `<div class="row">${field('trade', 'Trade', { value: 'Racking repair' })}${field('regions', 'Regions')}</div>` + field('taxId', 'ABN (AU) or NZBN (NZ)', { required: false }) + field('expiry', 'Insurance certificate expiry', { type: 'date', value: kit.addDays(today(), 365) }), 'Create (pending)', v => {
    staffOnly();
    const id = `SC-${String(Math.max(0, ...kit.S.subcontractors.map(s => Number(s.id.slice(3)) || 0)) + 1).padStart(2, '0')}`;
    kit.S.subcontractors.push({ id, name: v.name.trim(), trade: v.trade, regions: v.regions, insuranceExpiry: v.expiry, competence: 'Onboarding in progress', rating: 0, active: false });
    M().subs[id] = { taxId: v.taxId.trim(), swms: false, swmsAt: null, agreement: false, agreementSigned: '' };
    kit.log(`Subcontractor onboarding started: ${v.name}`, id);
  });
  A['onb-edit'] = el => { const s = kit.sub(el.dataset.id), r = subRec(s.id); modal(`Documents · ${s.name}`, field('taxId', 'ABN (AU) or NZBN (NZ)', { value: r.taxId, required: false }) + field('expiry', 'Insurance certificate expiry', { type: 'date', value: s.insuranceExpiry }) + `<div><label><input type="checkbox" name="swms" ${r.swms ? 'checked' : ''} style="width:auto"> SWMS for racking repair received and reviewed</label></div><div><label><input type="checkbox" name="agreement" ${r.agreement ? 'checked' : ''} style="width:auto"> Subcontractor agreement signed</label></div>` + field('signer', 'Signed by (name and date)', { value: r.agreementSigned, required: false }), 'Save', v => {
    staffOnly();
    r.taxId = v.taxId.trim(); s.insuranceExpiry = v.expiry;
    if (v.swms && !r.swms) r.swmsAt = today(); r.swms = !!v.swms;
    r.agreement = !!v.agreement; r.agreementSigned = v.agreement ? (v.signer.trim() || `${kit.who().label}, ${fmtDate(today())}`) : '';
    if (s.active !== false && !subChecks(s).every(c => c[1])) toast(`${s.name} no longer meets every requirement and can't be assigned.`);
    kit.log(`Onboarding documents updated: ${s.name}`, s.id);
  }); };
  A['onb-activate'] = el => wrap(() => {
    staffOnly(); const s = kit.sub(el.dataset.id); const bad = subChecks(s).filter(c => !c[1]);
    rule(!bad.length, `Can't activate ${s.name}: ${bad.map(b => b[2]).join('; ')}.`);
    s.active = true; s.competence = s.competence === 'Onboarding in progress' ? 'Onboarded: ABN, insurance, SWMS, agreement' : s.competence;
    kit.log(`Subcontractor activated: ${s.name}`, s.id); audit({ action: 'sub.activate', ref: s.id, text: `${s.name} activated` });
    toast(`${s.name} is active and can be assigned work.`);
  });

  // ===== Work orders in the subcontractor portal (SUB-03) & sub bills (SUB-04) =====
  const mySubId = () => (kit.role === 'sub' ? kit.ROLES.sub.subId : null);
  V['sub-work'] = () => {
    const sid = mySubId();
    const list = M().workOrders.filter(w => !sid || w.subId === sid);
    const card = w => {
      const j = kit.job(w.jobId), s = kit.sub(w.subId), b = M().bills.find(x => x.woId === w.id && x.status !== 'rejected');
      const a = [];
      if (sid || staff()) {
        if (w.status === 'offered' && sid) a.push(btn('wo-accept', 'Accept', 'small primary', `data-id="${w.id}"`), btn('wo-decline', 'Decline', 'small', `data-id="${w.id}"`));
        if (w.status === 'accepted' && j?.stage === 'scheduled') a.push(btn('wo-complete', 'Mark job complete', 'small primary', `data-id="${w.id}"`));
        if (w.status === 'completed' && !b && sid && j) a.push(btn('wo-bill', 'Submit invoice', 'small primary', `data-id="${w.id}"`));
        if (w.status === 'completed' && staff() && w.rating == null) a.push(btn('wo-rate', 'Rate work', 'small', `data-id="${w.id}"`));
        if (w.status === 'completed' && staff()) a.push(btn('wo-callback', 'Record callback', 'small', `data-id="${w.id}"`));
      }
      return `<div class="card" style="margin-bottom:12px" data-wo="${w.id}"><div class="between"><div><b>${w.id}</b> · ${j ? (sid ? esc(j.id) : `<a href="#/job/${j.id}">${j.id}</a>`) : esc(w.jobId)} · ${esc(j ? kit.site(j.siteId)?.name : 'earlier job')}${sid ? '' : ` · ${esc(s?.name)}`}<br><span class="small muted">Due ${fmtDate(w.due)} · work order value ${money(w.valueCents)} ex GST${w.completedAt ? ` · completed ${fmtDate(w.completedAt)}` : ''}${w.rating ? ` · rated ${w.rating}/5` : ''}${w.callbacks ? ` · ${w.callbacks} callback(s)` : ''}</span></div><div>${statusTag(w.status)} ${b ? tag(`bill ${b.ref}: ${billState(b)}`, b.status === 'approved' ? 'green' : 'amber') : ''}</div></div>${w.status !== 'completed' || j ? `<ul class="small" style="margin:8px 0">${w.scope.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${w.declineReason ? `<p class="small">Declined: ${esc(w.declineReason)}</p>` : ''}<div class="actions">${a.join('')}</div></div>`;
    };
    const open = list.filter(w => ['offered', 'accepted'].includes(w.status)), done = list.filter(w => !['offered', 'accepted'].includes(w.status));
    return head(sid ? 'My work orders' : 'Subcontractor work orders', sid ? `${esc(kit.sub(sid)?.name)}: accept or decline new work, mark it complete, then send your invoice. Include your ABN and GST on the invoice.` : 'Work orders are created when a repair is assigned to a subcontractor.', sid ? '' : '<a class="btn" href="#/sub-scorecard">Scorecard</a>') +
      `<h3>Open</h3>${open.map(card).join('') || '<div class="empty">No open work orders.</div>'}<h3 class="mt">History</h3>${done.map(card).join('') || '<div class="empty">None yet.</div>'}`;
  };
  const ownWo = w => { if (kit.role === 'sub') rule(w.subId === kit.ROLES.sub.subId, 'This work order belongs to another subcontractor.'); else staffOnly(); };
  A['wo-accept'] = el => wrap(() => {
    const w = wo(el.dataset.id); ownWo(w); rule(w.status === 'offered', 'This work order is not waiting for a reply.');
    const why = subBlock(w.subId); rule(!why, why);
    w.status = 'accepted'; w.acceptedAt = new Date().toISOString();
    const j = kit.job(w.jobId); if (j) kit.jobAct(j, `${kit.sub(w.subId).name} accepted work order ${w.id}`);
    notify('office', `${kit.sub(w.subId).name} accepted ${w.id}`, w.id); toast('Accepted. It is in your calendar.');
  });
  A['wo-decline'] = el => modal('Decline work order', field('why', 'Reason', { value: 'No crew available on that date.' }), 'Decline', v => {
    const w = wo(el.dataset.id); ownWo(w); rule(w.status === 'offered', 'This work order is not waiting for a reply.'); rule(v.why.trim(), 'Give a reason.');
    w.status = 'declined'; w.declineReason = v.why.trim();
    const j = kit.job(w.jobId);
    if (j && j.subcontractorId === w.subId && j.stage === 'scheduled') { j.subcontractorId = null; j.booking = null; j.stage = 'customer approved'; kit.jobAct(j, `${kit.sub(w.subId).name} declined ${w.id} (${w.declineReason}). Reassign the repair.`); }
    notify('office', `${kit.sub(w.subId).name} declined ${w.id}: ${w.declineReason}`, w.id);
  });
  A['wo-complete'] = el => {
    const w = wo(el.dataset.id);
    modal(`Complete ${w.id}`, field('note', 'Completion note', { type: 'textarea', value: 'Damaged components replaced, beam locks fitted, bays checked and handed back to the site.' }), 'Mark complete', v => {
      ownWo(w); rule(w.status === 'accepted', 'Accept the work order first.');
      const j = kit.job(w.jobId); rule(j && j.stage === 'scheduled', 'The repair job is not scheduled.');
      w.note = v.note.trim();
      kit.A['repair-complete']({ dataset: { id: j.id } });
      rule(w.status === 'completed', 'Could not complete the repair job.');
    });
  };
  A['wo-bill'] = el => {
    const w = wo(el.dataset.id), s = kit.sub(w.subId), r = subRec(s.id);
    modal(`Invoice for ${w.id}`, `<div class="row">${field('ref', 'Your invoice number')}${field('amount', 'Amount ex GST ($)', { type: 'number', value: (w.valueCents / 100).toFixed(2), attrs: 'min="0.01" step="0.01"' })}</div><div><label><input type="checkbox" name="gst" checked style="width:auto"> We are registered for GST (adds ${/^94/.test(r.taxId) ? 15 : 10}%)</label></div><p class="small muted">Invoice from ${esc(s.name)} · ${esc(r.taxId)}. RACKVANT pays subcontractors 14 days from approval.</p>`, 'Submit invoice', v => {
      ownWo(w); rule(w.status === 'completed', 'Complete the work order before invoicing.');
      rule(!M().bills.some(b => b.woId === w.id && b.status !== 'rejected'), 'An invoice for this work order is already in.');
      rule(v.ref.trim(), 'Enter your invoice number.'); rule(Number(v.amount) > 0, 'Enter an amount.');
      const c = cents(v.amount), rate = /^94/.test(r.taxId) ? 0.15 : 0.1;
      const b = { id: kit.next('bill', 'BILL-'), kind: 'sub', supplierId: s.id, woId: w.id, jobId: w.jobId, poId: null, ref: v.ref.trim(), cents: c, gstCents: v.gst ? Math.round(c * rate) : 0, status: 'submitted', issued: today(), due: kit.addDays(today(), 14), createdAt: new Date().toISOString() };
      M().bills.unshift(b);
      const probs = matchProblems(b);
      notify('office', `${s.name} submitted invoice ${b.ref} for ${w.id}${probs.length ? ' (on hold)' : ''}`, b.id);
      kit.log(`${s.name} invoice ${b.ref} (${money(c)}) submitted against ${w.id}`, b.id);
      toast(probs.length ? `Submitted, but on hold: ${probs[0]}` : 'Invoice submitted to RACKVANT for approval.');
    });
  };
  A['wo-rate'] = el => modal('Rate this work', field('rating', 'Rating', { options: [['5', '5: excellent'], ['4', '4: good'], ['3', '3: acceptable'], ['2', '2: poor'], ['1', '1: unacceptable']] }), 'Save rating', v => { staffOnly(); const w = wo(el.dataset.id); rule(w.status === 'completed', 'Only completed work can be rated.'); w.rating = Number(v.rating); });
  A['wo-callback'] = el => modal('Record a callback', field('why', 'What had to be fixed', { value: 'Beam lock missing after repair; returned to fit.' }), 'Record callback', v => { staffOnly(); const w = wo(el.dataset.id); w.callbacks = (w.callbacks || 0) + 1; (w.callbackNotes ??= []).push({ at: new Date().toISOString(), text: v.why }); kit.log(`Callback recorded on ${w.id}: ${v.why}`, w.id); });

  // ===== Scorecard (SUB-05) =====
  function scorecard(sid) {
    const ws = M().workOrders.filter(w => w.subId === sid);
    const done = ws.filter(w => w.status === 'completed');
    const onTime = done.filter(w => w.completedAt && localDay(w.completedAt) <= w.due).length;
    const rated = done.filter(w => w.rating);
    return { total: ws.length, done: done.length, declined: ws.filter(w => w.status === 'declined').length, onTimePct: done.length ? Math.round(onTime / done.length * 100) : null, callbacks: sum(done, w => w.callbacks || 0), rating: rated.length ? Math.round(sum(rated, w => w.rating) / rated.length * 10) / 10 : null };
  }
  V['sub-scorecard'] = () => head('Subcontractor scorecard', 'On-time completion against the work-order due date, callbacks (rework) and our rating of each job.', '<a class="btn" href="#/sub-work">Work orders</a>', '<a href="#/subcontractors">Subcontractors</a> /') +
    table(['Subcontractor', 'Status', 'Work orders', 'Completed', 'On time', 'Callbacks', 'Declined', 'Rating'], kit.S.subcontractors.map(s => { const c = scorecard(s.id), st = subStatus(s); return `<tr data-sub="${s.id}"><td><b>${esc(s.name)}</b><br><span class="small muted">${esc(s.regions)}</span></td><td>${statusTag(st === 'ready' ? 'pending' : st)}</td><td class="num">${c.total}</td><td class="num">${c.done}</td><td class="num" data-k="ontime">${c.onTimePct == null ? '—' : `${c.onTimePct}%`} ${c.onTimePct != null ? tag(c.onTimePct >= 90 ? 'good' : c.onTimePct >= 70 ? 'watch' : 'poor', c.onTimePct >= 90 ? 'green' : c.onTimePct >= 70 ? 'amber' : 'red') : ''}</td><td class="num" data-k="callbacks">${c.callbacks}</td><td class="num">${c.declined}</td><td class="num" data-k="rating">${c.rating == null ? '—' : `${c.rating} / 5`}</td></tr>`; }));

  // ===== Line-level tax on invoices (CMP-02) =====
  // Invoice lines come from the job: an accepted price-book quote keeps code, qty, unit price and tax code;
  // older jobs have plain {text, cents} lines and take the customer's default code. Codes can be changed on
  // a draft invoice (Xero allows edits to drafts); each change is pushed as a new revision.
  function invRows(j) {
    const src = j.type === 'repair' ? j.lines || [] : j.quote?.lines || [];
    const codes = M().invMeta[j.invoice?.id]?.taxCodes || {};
    return src.map((l, i) => ({ text: l.text, code: l.code, qty: l.qty || 1, unit: l.qty ? l.unitCents : l.cents, ex: l.cents, taxCode: codes[i] || l.taxCode }));
  }
  function invTax(j) { const c = kit.customer(j.customerId); return { ...taxBreakdown(invRows(j), c?.country), ccy: ccy(c) }; }
  const fromLine = () => 'From: RACKVANT (sample)';
  function invoiceText(j) {
    const c = kit.customer(j.customerId), t = invTax(j);
    const ids = c?.country === 'NZ' ? `NZBN 9429000000000 · GST No. 000-000-000 (sample)` : 'ABN 00 000 000 000 (sample)';
    return `TAX INVOICE ${j.invoice.id}\n${fromLine()} · ${ids}\nTo: ${c?.name} · ${c?.country === 'NZ' ? `NZBN ${c?.nzbn || 'not recorded'}` : `ABN ${c?.abn || 'not recorded'}`}\nReference: ${j.id} · ${kit.site(j.siteId)?.name || ''}\n${taxText(t, t.ccy)}`;
  }
  function xeroDoc(head, contact, t, ccyStr, region) {
    return { ...head, Contact: contact, CurrencyCode: ccyStr, LineAmountTypes: 'Exclusive', LineItems: t.rows.map(r => ({ ...(r.code ? { ItemCode: r.code } : {}), Description: r.text, Quantity: r.qty || 1, UnitAmount: dollars(r.unit ?? r.ex), AccountCode: '200', TaxType: r.taxCode, LineAmount: dollars(r.ex), TaxAmount: dollars(r.gst), ...(region ? { Tracking: [{ Name: 'Region', Option: region }] } : {}) })), SubTotal: dollars(t.sub), TotalTax: dollars(t.gst), Total: dollars(t.total) };
  }
  // Does a Xero body add up on its own, line by line, and match the CRM totals to the cent?
  function checkDoc(p, t) {
    const lines = sum(p.LineItems || [], l => toCents(l.LineAmount)), tax = sum(p.LineItems || [], l => toCents(l.TaxAmount));
    const perLine = (p.LineItems || []).every(l => toCents(l.TaxAmount) === lineGst(toCents(l.LineAmount), l.TaxType));
    const self = lines === toCents(p.SubTotal) && tax === toCents(p.TotalTax) && lines + tax === toCents(p.Total);
    const crm = !t || (toCents(p.SubTotal) === t.sub && toCents(p.TotalTax) === t.gst && toCents(p.Total) === t.total);
    return { ok: self && perLine && crm, self, perLine, crm, lines, tax };
  }
  // The Xero body comes from the shared mapper (INT-03). The CRM keeps Xero's computed line amounts, line GST and
  // totals beside it, so the invoice page can prove the draft reconciles to the cent.
  function withTotals(body, t) {
    return { ...body, LineItems: body.LineItems.map((l, i) => ({ ...l, LineAmount: dollars(t.rows[i].ex), TaxAmount: dollars(t.rows[i].gst) })), SubTotal: dollars(t.sub), TotalTax: dollars(t.gst), Total: dollars(t.total) };
  }
  function invoicePayload(j) {
    const c = kit.customer(j.customerId), t = invTax(j), meta = M().invMeta[j.invoice.id] || {};
    const status = j.invoice.state === 'PAID' ? 'AUTHORISED' : ['AUTHORISED', 'DRAFT'].includes(j.invoice.state) ? j.invoice.state : 'DRAFT';
    const body = toXeroInvoice({ number: j.invoice.id, reference: meta.reference || j.id, contact: { xeroId: M().xero.linked[c?.id] || null, name: c?.name }, date: meta.issued, dueDate: meta.due, currency: t.ccy, status, region: regionOf(j.siteId),
      lines: t.rows.map(r => ({ text: r.text, code: r.code, qty: r.qty || 1, unitCents: r.unit ?? r.ex, ex: r.ex, taxCode: r.taxCode })) });
    return withTotals(body, t);
  }
  function pushInvoice(j, outboxId = null) {
    const id = j.invoice.id, meta = (M().invMeta[id] ??= {});
    const rev = meta.rev || 1;
    return sync.enqueue({ system: 'xero', op: rev > 1 ? 'invoice-update' : 'invoice', key: rev > 1 ? `xero:invoice:${id}:rev${rev}` : `xero:invoice:${id}`, recKey: `invoice:${id}`, ref: j.id, label: `Invoice ${id} (${kit.customer(j.customerId)?.name})${rev > 1 ? `, revision ${rev}` : ''}`, outboxId, payload: invoicePayload(j) });
  }
  const invJob = id => kit.S.jobs.find(j => j.invoice?.id === id);

  V.invoice = id => {
    const j = invJob(id), seeded = M().invoices.find(i => i.id === id);
    if (!j && !seeded) return kit.notFound();
    const c = kit.customer(j ? j.customerId : seeded.customerId);
    const t = j ? invTax(j) : { ...taxBreakdown(seeded.lines || [{ text: seeded.text, ex: seeded.cents }], c?.country), ccy: ccy(c) };
    const state = j ? j.invoice.state : seeded.state;
    const base = invBase(id), led = ledgerOf(base);
    const draft = j && state === 'DRAFT' && staff();
    const rec = SY().records[`invoice:${id}`];
    const pushes = SY().items.filter(i => i.recKey === `invoice:${id}`);
    const lastDone = pushes.find(i => i.status === 'done');
    const doc = lastDone?.payload || rec?.payload;
    const chk = doc ? checkDoc(doc, t) : null;
    return head(`Invoice ${id}`, `${esc(c?.name)} · ${tag(state, state === 'PAID' ? 'green' : VOID.includes(state) ? 'grey' : 'blue')} ${kit.ui.status(led.label, led.tone)} · balance due <b id="inv-due">${money(led.balance)}</b> · ${t.ccy}${j ? ` · job <a href="#/job/${j.id}">${j.id}</a>` : seeded.source === 'CRM' ? ' · raised in the CRM' : ' · imported from Xero'}`, '', crumb('ar', 'Receivables')) +
      `<div class="card">${table(['Item', 'Qty', 'Unit ex GST', 'Amount ex GST', 'Tax code', 'GST'], t.rows.map((r, i) => `<tr data-line="${i}"><td>${r.code ? `<code>${esc(r.code)}</code> ` : ''}${esc(r.text)}</td><td class="num">${r.qty || 1}</td><td class="num">${money(r.unit ?? r.ex)}</td><td class="num">${money(r.ex)}</td>${taxCells(r, draft ? ` ${btn('inv-tax', 'Change', 'small', `data-id="${id}" data-i="${i}"`)}` : '')}</tr>`))}
      ${gstDl(t, c, 'inv-totals')}<p class="small muted">Line amounts are tax exclusive. GST is rounded on each line, then added, which is how Xero totals an exclusive invoice.</p></div>
      <div class="card mt"><h3>Xero draft <small>${rec ? `in Xero as ${esc(rec.status)}` : 'not in Xero yet'}</small></h3>
        ${chk ? `<div class="gate ${chk.ok ? '' : 'err'}" id="inv-recon"><b>${chk.ok ? '✓ Reconciles with the Xero draft' : '✗ Does not reconcile with the Xero draft'}</b><p>Lines ${money(chk.lines)} ${chk.lines === t.sub ? '=' : '≠'} subtotal ${money(t.sub)} · line GST ${money(chk.tax)} ${chk.tax === t.gst ? '=' : '≠'} GST ${money(t.gst)} · every line's GST ${chk.perLine ? 'matches its tax code' : 'does NOT match its tax code'}${chk.crm ? '' : '. The CRM has changed since the last push: push the new revision.'}</p></div>` : `<p class="small muted">${pushes.length ? `Push is ${esc(pushes[0].status)} in the <a href="#/sync">integration queue</a>.` : 'Imported from Xero; no draft body held in the CRM.'}${rec ? ` Xero holds ${money(rec.total)} inc GST (${esc(rec.status)})${rec.total !== t.total || (rec.status === 'PAID') !== (state === 'PAID') ? `, which differs from the CRM: fix it on <a href="#/sync">Sync &amp; webhooks</a>` : ', the same as the CRM'}.` : ''}</p>`}
        ${pushes.length ? `<ul class="list small">${pushes.map(p => `<li><span><code>${esc(p.key)}</code></span>${syncTag(p.status)}</li>`).join('')}</ul>` : ''}
        ${doc ? `<details class="mt"><summary class="small">Xero API body (LineAmountTypes: Exclusive)</summary><pre id="inv-xero" class="small">${esc(JSON.stringify(doc, null, 2))}</pre></details>` : ''}</div>` + invoiceMoneyPanel(base);
  };
  A['inv-tax'] = el => {
    const j = invJob(el.dataset.id), i = Number(el.dataset.i), c = kit.customer(j.customerId), r = invTax(j).rows[i];
    modal(`Tax code for ${r.text}`, field('tax', 'Tax code (Xero)', { options: taxOptions(c?.country), value: r.taxCode, hint: 'The draft in Xero is updated with a new revision through the integration queue.' }), 'Save and push to Xero', v => {
      staffOnly(); rule(j.invoice.state === 'DRAFT', 'Only a draft invoice can change. Raise a credit note in Xero instead.');
      rule(TAX[v.tax]?.where.includes(c?.country), `${v.tax} can't be used for a ${countryName(c)} customer.`);
      if (v.tax === r.taxCode) return;
      const meta = (M().invMeta[j.invoice.id] ??= {});
      (meta.taxCodes ??= {})[i] = v.tax; meta.rev = (meta.rev || 1) + 1;
      const ob = kit.send('Xero', 'Invoice draft (revised)', c.name, `Invoice ${j.invoice.id} revision ${meta.rev}`, invoiceText(j), j.id, 'Draft (not sent)');
      pushInvoice(j, ob.id);
      kit.jobAct(j, `Invoice ${j.invoice.id}: line ${i + 1} tax code changed to ${v.tax} (revision ${meta.rev})`);
    });
  };


  // ===== Payments, credit notes, overpayments, write-offs and invoice change rules (INT-04, INT-05, INT-06) =====
  // Every amount here is GST inclusive (what the customer owes), in cents. Each money movement is pushed to Xero
  // through the integration queue with the SAME mappers the server adapter uses (../integrations/xero-map.js):
  //   payment        PUT /Payments                                   toXeroPayment
  //   overpayment    PUT /BankTransactions (RECEIVE-OVERPAYMENT)      toXeroOverpayment
  //   credit note    PUT /CreditNotes (ACCRECCREDIT)                  toXeroCreditNote
  //   allocation     PUT /CreditNotes|Overpayments/{id}/Allocations   toXeroAllocation
  //   write-off      credit note to the bad-debts account + allocation toXeroWriteOff
  //   void / delete  POST /Invoices/{id} Status VOIDED|DELETED        toXeroInvoiceStatus
  // Xero's own rules are enforced here first: payments only on approved (AUTHORISED) invoices and never more
  // than the balance (the extra becomes an overpayment held as credit); an invoice with a payment or credit
  // can't be edited or voided; credit and reissue keeps both documents linked.
  const LG = () => (M().ledger ??= { payments: [], credits: [], overpays: [], writeoffs: [] });
  const WRITE_OFF_MAX = 5000; // small balances only: $50.00 inc GST
  const BAD_DEBTS = XERO_ACCOUNTS.badDebts;
  const BANK = XERO_ACCOUNTS.bank;
  const VOID = ['VOIDED', 'DELETED'];
  function invBase(id) {
    const j = invJob(id), seeded = M().invoices.find(i => i.id === id);
    if (!j && !seeded) return null;
    const c = kit.customer(j ? j.customerId : seeded.customerId), meta = (M().invMeta[id] ??= {});
    const t = j ? invTax(j) : { ...taxBreakdown(seeded.lines || [{ text: seeded.text, ex: seeded.cents }], c?.country), ccy: ccy(c) };
    return { id, j, seeded, c, customerId: c?.id, siteId: j ? j.siteId : seeded.siteId, jobId: j?.id || seeded?.jobId || null, state: j ? j.invoice.state : seeded.state, issued: j ? meta.issued : seeded.issued, due: j ? meta.due : seeded.due, t, total: t.total, meta, text: j ? `${j.type === 'repair' ? 'Repair' : 'Inspection'} ${j.id}` : seeded.text };
  }
  const setState = (b, st) => { if (b.j) b.j.invoice.state = st; else b.seeded.state = st; };
  const allocTo = id => [...LG().credits, ...LG().overpays].flatMap(x => x.allocations.filter(a => a.invoiceId === id).map(a => ({ ...a, src: x })));
  function ledgerOf(id) {
    const b = typeof id === 'string' ? invBase(id) : id; if (!b) return null;
    const pays = LG().payments.filter(p => p.invoiceId === b.id);
    const paid = sum(pays, p => p.cents), allocs = allocTo(b.id), credited = sum(allocs, a => a.cents);
    const voided = VOID.includes(b.state);
    const settledElsewhere = b.state === 'PAID' ? Math.max(0, b.total - paid - credited) : 0; // paid in Xero with no CRM record (e.g. "Simulate Xero payment")
    const balance = voided ? 0 : Math.max(0, b.total - paid - credited - settledElsewhere);
    const label = voided ? (b.state === 'DELETED' ? 'Deleted' : 'Voided') : b.state === 'DRAFT' ? 'Draft' : balance === 0 ? (credited >= b.total ? 'Credited' : 'Paid') : paid + credited > 0 ? 'Part paid' : 'Unpaid';
    const tone = { Voided: 'grey', Deleted: 'grey', Draft: 'grey', Paid: 'green', Credited: 'green', 'Part paid': 'amber', Unpaid: 'blue' }[label];
    return { b, pays, paid, allocs, credited, settledElsewhere, balance, voided, label, tone, touched: paid + credited > 0 || b.state === 'PAID' };
  }
  const remaining = x => x.cents - sum(x.allocations, a => a.cents);
  const customerCredits = (cid, currency) => [...LG().credits.map(x => ({ ...x, src: 'credit' })), ...LG().overpays.map(x => ({ ...x, src: 'overpay' }))].filter(x => x.customerId === cid && (!currency || x.ccy === currency) && remaining(x) > 0);
  const remoteOf = key => SY().records[key]?.remoteId || null;
  const xInv = b => ({ xeroId: remoteOf(`invoice:${b.id}`) || `XINV-${b.id}`, number: b.id });
  const xContact = b => ({ xeroId: M().xero.linked[b.customerId] || null, name: b.c?.name });
  const taxOf = b => b.t.uniform || defaultTax(b.c?.country);
  const pushX = (op, key, label, payload, ref) => sync.enqueue({ system: 'xero', op, key, recKey: key.replace(/^xero:/, ''), ref, label, payload }).item;
  function settleIfDone(b, how) {
    const L = ledgerOf(b.id); if (L.balance > 0 || b.state === 'PAID' || L.voided) return false;
    const r = SY().records[`invoice:${b.id}`]; if (r) { r.status = 'PAID'; r.updatedAt = nowIso(); }
    if (L.paid > 0 || L.credited < b.total) return markPaidInCrm(b.id, how); // money received: a real payment
    // Settled entirely by credit (credit-and-reissue or a full credit note): Xero shows it as PAID, but it is not income.
    setState(b, 'PAID'); b.meta.settledByCredit = true; kit.log(`${b.id} fully credited (${how})`, b.id);
    return true;
  }
  const actOn = (b, text) => { if (b.j) kit.jobAct(b.j, text); else kit.log(text, b.id); audit({ action: 'invoice.change', ref: b.id, detail: text }); };
  const payable = b => {
    rule(b, 'Invoice not found.');
    rule(!VOID.includes(b.state), `${b.id} is ${b.state.toLowerCase()}. Nothing is owed on it.`);
    rule(b.state !== 'DRAFT', `${b.id} is still a draft. Approve it first: Xero only takes payments and credits on approved (AUTHORISED) invoices.`);
  };
  function changeBlock(b) { // INT-06: why this invoice can't be edited or voided, or '' if it can
    const L = ledgerOf(b);
    if (L.voided) return `${b.id} is ${b.state.toLowerCase()}.`;
    if ((L.paid > 0 || L.settledElsewhere > 0) && L.balance === 0) return `${b.id} is paid in full, so it can't be edited or voided. Raise a credit note if something on it was wrong.`;
    if (L.paid > 0 || L.settledElsewhere > 0) return `${b.id} is part paid (${money(L.paid + L.settledElsewhere)} received), so it can't be edited or voided. Raise a credit note for the difference instead.`;
    if (L.credited > 0) return `${b.id} already has ${money(L.credited)} credited against it, so it can't be edited or voided. Raise a further credit note instead.`;
    if (b.state === 'PAID') return `${b.id} is paid, so it can't be edited or voided.`;
    return '';
  }

  function recordPayment(b, cents, { date = today(), ref = '', method = 'EFT', overpay = false } = {}) {
    payable(b);
    const L = ledgerOf(b);
    rule(L.balance > 0, `${b.id} has nothing left to pay.`);
    rule(Number.isInteger(cents) && cents > 0, 'Enter the amount received.');
    rule(cents <= L.balance || overpay, `That is ${money(cents - L.balance)} more than the balance due (${money(L.balance)}). Tick "Hold the extra as customer credit" to record an overpayment, or enter ${money(L.balance)}.`);
    const applied = Math.min(cents, L.balance), extra = cents - applied;
    const p = { id: kit.next('pay', 'PAY-'), invoiceId: b.id, customerId: b.customerId, cents: applied, received: cents, date, ref, method, at: nowIso(), by: kit.who().label };
    LG().payments.push(p);
    p.syncKey = pushX('payment', `xero:payment:${p.id}`, `Payment ${money(applied)} on ${b.id}`, toXeroPayment({ invoice: xInv(b), cents: applied, date, account: BANK, reference: ref || `${method} ${p.id}` }), b.id).key;
    let op = null;
    if (extra > 0) {
      op = { id: kit.next('op', 'OP-'), customerId: b.customerId, ccy: b.t.ccy, cents: extra, fromInvoiceId: b.id, paymentId: p.id, date, allocations: [], at: nowIso(), by: kit.who().label };
      LG().overpays.push(op);
      op.syncKey = pushX('overpayment', `xero:overpayment:${op.id}`, `Overpayment ${money(extra)} held as credit for ${b.c?.name}`, toXeroOverpayment({ contact: xContact(b), cents: extra, date, account: BANK, reference: `Overpaid ${b.id} (${op.id})`, currency: b.t.ccy }), b.id).key;
    }
    const after = ledgerOf(b.id);
    actOn(b, `Payment ${p.id} of ${money(applied)} recorded on ${b.id}${extra ? ` (${money(extra)} extra held as customer credit ${op.id})` : ''}. Balance due ${money(after.balance)}`);
    settleIfDone(b, `payments recorded: ${money(after.paid)}`);
    return { p, op, balance: after.balance };
  }

  function allocate(src, b, cents, date = today()) {
    payable(b);
    const L = ledgerOf(b);
    rule(src.customerId === b.customerId, 'Credit can only be applied to the same customer\'s invoices.');
    rule(src.ccy === b.t.ccy, `Credit is in ${src.ccy}; ${b.id} is in ${b.t.ccy}.`);
    rule(cents > 0 && cents <= remaining(src), `Only ${money(remaining(src))} of ${src.id} is left to apply.`);
    rule(cents <= L.balance, `${b.id} only has ${money(L.balance)} left to pay.`);
    const a = { invoiceId: b.id, cents, date, at: nowIso(), by: kit.who().label };
    src.allocations.push(a);
    const isOp = /^OP-/.test(src.id), srcRemote = remoteOf(`${isOp ? 'overpayment' : 'creditnote'}:${src.id}`) || `X${src.id}`;
    a.syncKey = pushX('allocation', `xero:allocation:${src.id}:${src.allocations.length}`, `Allocate ${money(cents)} of ${src.id} to ${b.id} (PUT /${isOp ? 'Overpayments' : 'CreditNotes'}/${srcRemote}/Allocations)`, toXeroAllocation({ invoice: xInv(b), cents, date }), b.id).key;
    return a;
  }

  // kind: 'credit' (full or partial), 'writeoff' (bad debts), 'reissue' (credit before reissuing)
  function creditNote(b, { kind = 'credit', lines, reason = '', inclusive = false }) {
    payable(b);
    const L = ledgerOf(b);
    const t = inclusive ? null : taxBreakdown(lines, b.c?.country);
    const total = inclusive ? sum(lines, l => l.ex) : t.total;
    rule(total > 0, 'Enter an amount to credit.');
    const creditedBefore = sum(LG().credits.filter(x => x.invoiceId === b.id), x => x.cents);
    rule(total <= b.total - creditedBefore, `That would credit more than was invoiced: ${money(b.total - creditedBefore)} of ${b.id} is left to credit.`);
    const cn = { id: kit.next('cn', 'CN-'), kind, invoiceId: b.id, customerId: b.customerId, ccy: b.t.ccy, cents: total, gst: inclusive ? Math.round(total * (TAX[lines[0].taxCode]?.pct || 0) / (100 + (TAX[lines[0].taxCode]?.pct || 0))) : t.gst, lines, reason, account: kind === 'writeoff' ? BAD_DEBTS : XERO_ACCOUNTS.sales, date: today(), allocations: [], at: nowIso(), by: kit.who().label };
    LG().credits.push(cn);
    const contact = xContact(b);
    const body = kind === 'writeoff'
      ? toXeroWriteOff({ number: cn.id, invoice: xInv(b), contact, cents: total, date: cn.date, currency: b.t.ccy, taxCode: lines[0].taxCode, account: BAD_DEBTS }).creditNote
      : { CreditNotes: [toXeroCreditNote({ number: cn.id, lineAmountTypes: inclusive ? 'Inclusive' : 'Exclusive', reference: `${kind === 'reissue' ? 'Credit and reissue' : 'Credit'} of ${b.id}${reason ? `: ${reason}` : ''}`.slice(0, 255), contact, date: cn.date, currency: b.t.ccy, region: regionOf(b.siteId), lines: lines.map(l => ({ ...l, qty: l.qty || 1, unitCents: l.unitCents ?? l.ex })) })] };
    cn.syncKey = pushX('creditnote', `xero:creditnote:${cn.id}`, `${kind === 'writeoff' ? 'Write-off credit note' : 'Credit note'} ${cn.id} ${money(total)} for ${b.id}`, body, b.id).key;
    const apply = Math.min(total, L.balance);
    if (apply > 0) allocate(cn, b, apply);
    return { cn, applied: apply, left: total - apply };
  }

  function approveWriteOff(w) {
    rule(kit.role === 'owner', 'Only the owner can approve a write-off. Change "Playing as" to Mario (owner).');
    rule(w.status === 'pending', `Write-off ${w.id} is already ${w.status}.`);
    const b = invBase(w.invoiceId), L = ledgerOf(b);
    rule(L.balance === w.cents, `The balance of ${b.id} changed to ${money(L.balance)} since the request. Reject this one and ask again.`);
    const { cn } = creditNote(b, { kind: 'writeoff', inclusive: true, reason: w.reason, lines: [{ text: `Bad debt written off: balance of ${b.id}`, ex: w.cents, qty: 1, unitCents: w.cents, taxCode: taxOf(b), account: BAD_DEBTS }] });
    Object.assign(w, { status: 'approved', approvedBy: kit.who().label, approvedAt: nowIso(), creditId: cn.id, stepUp: w.stepUp || null });
    actOn(b, `Write-off ${w.id}: ${money(w.cents)} of ${b.id} written off to Bad debts (${BAD_DEBTS}) by credit note ${cn.id}, approved by ${kit.who().label}`);
    settleIfDone(b, `written off (${w.id})`);
    return cn;
  }
  // Ask the trust module for a step-up (fresh re-authentication) when it offers one. Returns a promise of true/false.
  async function stepUp(action, ref, detail) {
    const fn = kit.api.trust?.stepUp;
    if (typeof fn !== 'function') return { ok: true, how: 'no step-up available in this build' };
    try { const r = await fn({ action, ref, detail, role: kit.role }); return r === false || r?.ok === false ? { ok: false } : { ok: true, how: 'step-up confirmed' }; }
    catch (e) { return { ok: false, error: e?.message }; }
  }

  function reissue(b, { lines, due, reason }) {
    const block = changeBlock(b);
    rule(!ledgerOf(b).paid && !ledgerOf(b).settledElsewhere, block || `${b.id} has payments, so it can't be reissued. Raise a credit note for the difference instead.`);
    rule(!b.meta.reissuedAs, `${b.id} was already reissued as ${b.meta.reissuedAs}.`);
    rule(b.state !== 'DRAFT', `${b.id} is a draft: change it directly instead of reissuing.`);
    let cnId = null;
    if (!ledgerOf(b).voided) {
      const L = ledgerOf(b);
      const { cn } = creditNote(b, { kind: 'reissue', reason, inclusive: true, lines: [{ text: `Credit of ${b.id} before reissue${reason ? `: ${reason}` : ''}`, ex: L.balance, qty: 1, unitCents: L.balance, taxCode: taxOf(b) }] });
      cnId = cn.id;
      settleIfDone(b, `credited in full by ${cn.id} for reissue`);
    }
    const id = kit.next('minv', 'INV-0');
    const n = { id, customerId: b.customerId, siteId: b.siteId, jobId: b.jobId, text: `${b.text} (reissue of ${b.id})`, lines, cents: sum(lines, l => l.ex), issued: today(), due, state: 'AUTHORISED', reissueOf: b.id, creditId: cnId, source: 'CRM' };
    M().invoices.push(n);
    b.meta.reissuedAs = id; b.meta.reissueCredit = cnId;
    const nb = invBase(id);
    const body = toXeroInvoice({ number: id, reference: `Reissue of ${b.id}`, contact: xContact(nb), date: n.issued, dueDate: due, currency: nb.t.ccy, status: 'AUTHORISED', region: regionOf(n.siteId), lines: nb.t.rows.map(r => ({ text: r.text, code: r.code, qty: r.qty || 1, unitCents: r.unit ?? r.ex, ex: r.ex, taxCode: r.taxCode })) });
    pushX('invoice', `xero:invoice:${id}`, `Invoice ${id} (reissue of ${b.id})`, withTotals(body, nb.t), id);
    actOn(b, `${b.id} ${cnId ? `credited by ${cnId} and ` : ''}reissued as ${id} (${money(nb.total)})${reason ? `: ${reason}` : ''}`);
    return n;
  }

  kit.api.money.invoiceBalance = id => { const L = ledgerOf(id); return L && { total: L.b.total, paid: L.paid, credited: L.credited, balance: L.balance, status: L.label }; };
  kit.api.money.customerCredit = cid => sum(customerCredits(cid), remaining);

  // ----- actions -----
  const invB = el => { const b = invBase(el.dataset.id); rule(b, 'Invoice not found.'); return b; };
  // Rules checked before a form opens must show as a toast, not escape the click handler.
  const guard = fn => el => { try { return fn(el); } catch (e) { if (e instanceof kit.RuleError) toast(e.message); else throw e; } };
  A['inv-approve'] = el => wrap(() => {
    staffOnly(); const b = invB(el);
    rule(b.state === 'DRAFT', `${b.id} is already ${b.state}.`);
    rule(b.j, 'Only CRM drafts are approved here.');
    const meta = b.meta; meta.issued ??= today(); meta.due ??= kit.addDays(today(), 14); meta.rev = (meta.rev || 1) + 1;
    b.j.invoice.state = 'AUTHORISED';
    pushInvoice(b.j);
    actOn(b, `Invoice ${b.id} approved (AUTHORISED in Xero), due ${fmtDate(meta.due)}`);
    toast(`${b.id} approved. It can now take payments and credit notes.`);
  });
  A['inv-pay'] = guard(el => {
    const b = invB(el), L = ledgerOf(b);
    modal(`Record a payment on ${b.id}`, `<p class="small muted">Balance due <b>${money(L.balance)} ${b.t.ccy}</b> of ${money(b.total)}. Part payments are fine; record each one as it arrives.</p>` +
      `<div class="row">${field('amount', 'Amount received ($, inc GST)', { type: 'number', value: (L.balance / 100).toFixed(2), attrs: 'min="0.01" step="0.01"' })}${field('date', 'Date received', { type: 'date', value: today() })}</div>` +
      `<div class="row">${field('method', 'How', { options: ['EFT', 'Card', 'Cheque', 'Cash'] })}${field('ref', 'Bank reference', { required: false })}</div>` +
      `<div><label><input type="checkbox" name="overpay" style="width:auto"> Hold the extra as customer credit (overpayment) if this is more than the balance</label></div>`, 'Record payment', v => {
      staffOnly();
      const r = recordPayment(invBase(b.id), cents(v.amount), { date: v.date, method: v.method, ref: v.ref, overpay: !!v.overpay });
      toast(r.op ? `Payment recorded. ${money(r.op.cents)} extra is held as credit for ${b.c?.name}.` : r.balance ? `Part payment recorded. ${money(r.balance)} still due.` : `Paid in full.`);
    });
  });
  A['inv-credit'] = guard(el => {
    const b = invB(el), L = ledgerOf(b), country = b.c?.country;
    modal(`Credit note for ${b.id}`, `<p class="small muted">A full credit note cancels the whole invoice (${money(b.total)}). A partial one credits part of it, for example a goodwill discount or bays not inspected. The credit is applied to this invoice's balance (${money(L.balance)}); anything over stays as customer credit.</p>` +
      field('mode', 'Type', { options: [['partial', 'Partial credit'], ['full', `Full credit (${money(b.total)})`]] }) +
      `<div class="row">${field('amount', 'Partial amount ex GST ($)', { type: 'number', required: false, attrs: 'min="0.01" step="0.01"' })}${field('tax', 'Tax code', { options: taxOptions(country), value: taxOf(b) })}</div>` +
      field('reason', 'Reason (shows on the credit note)', { value: 'Goodwill credit' }), 'Raise credit note', v => {
      staffOnly(); const bb = invBase(b.id);
      let lines;
      if (v.mode === 'full') lines = bb.t.rows.map(r => ({ text: `Credit: ${r.text}`, code: r.code, qty: r.qty || 1, unitCents: r.unit ?? r.ex, ex: r.ex, taxCode: r.taxCode }));
      else { const ex = cents(v.amount); rule(ex > 0, 'Enter the partial amount ex GST.'); rule(TAX[v.tax]?.where.includes(country), `${v.tax} can't be used for a ${countryName(bb.c)} customer.`); lines = [{ text: `Credit: ${v.reason}`, qty: 1, unitCents: ex, ex, taxCode: v.tax }]; }
      const r = creditNote(bb, { kind: 'credit', lines, reason: v.reason });
      actOn(bb, `Credit note ${r.cn.id} (${v.mode}) for ${money(r.cn.cents)} raised on ${bb.id}: ${v.reason}. ${money(r.applied)} applied${r.left ? `, ${money(r.left)} held as customer credit` : ''}`);
      settleIfDone(bb, `credit note ${r.cn.id}`);
      toast(`Credit note ${r.cn.id} raised for ${money(r.cn.cents)}.`);
    });
  });
  A['inv-apply-credit'] = guard(el => {
    const b = invB(el), L = ledgerOf(b), list = customerCredits(b.customerId, b.t.ccy);
    rule(list.length, `${b.c?.name} has no unused credit.`);
    modal(`Apply customer credit to ${b.id}`, `<p class="small muted">${kit.esc(b.c?.name)} has ${money(sum(list, remaining))} of unused credit. ${b.id} has ${money(L.balance)} due.</p>` +
      field('src', 'Credit to use', { options: list.map(x => [x.id, `${x.id} · ${x.src === 'overpay' ? `overpayment on ${x.fromInvoiceId}` : `credit note on ${x.invoiceId}`} · ${money(remaining(x))} left`]) }) +
      field('amount', 'Amount to apply ($)', { type: 'number', value: (Math.min(L.balance, remaining(list[0])) / 100).toFixed(2), attrs: 'min="0.01" step="0.01"' }), 'Apply credit', v => {
      staffOnly(); const bb = invBase(b.id);
      const src = [...LG().credits, ...LG().overpays].find(x => x.id === v.src); rule(src, 'Pick a credit.');
      const a = allocate(src, bb, cents(v.amount));
      actOn(bb, `${money(a.cents)} of ${src.id} applied to ${bb.id}. Balance due ${money(ledgerOf(bb.id).balance)}`);
      settleIfDone(bb, `customer credit ${src.id} applied`);
    });
  });
  A['inv-writeoff'] = guard(el => {
    const b = invB(el), L = ledgerOf(b);
    payable(b);
    rule(L.balance > 0, `${b.id} has nothing left to write off.`);
    rule(L.balance <= WRITE_OFF_MAX, `Only small balances (up to ${money(WRITE_OFF_MAX)}) can be written off here. ${money(L.balance)} needs a conversation with the customer, or the accountant.`);
    rule(!LG().writeoffs.some(w => w.invoiceId === b.id && w.status === 'pending'), `A write-off for ${b.id} is already waiting for the owner.`);
    modal(`Write off ${money(L.balance)} on ${b.id}`, `<p class="small muted">The balance goes to the Bad debts account (${BAD_DEBTS}) by a credit note, with the GST backed out. The owner must approve it${kit.role === 'owner' ? ' (you are the owner: you will be asked to confirm)' : ''}.</p>` + field('reason', 'Reason', { value: 'Short payment after bank fees; not worth chasing' }), kit.role === 'owner' ? 'Write off (owner)' : 'Ask the owner to approve', v => {
      staffOnly(); const bb = invBase(b.id), LL = ledgerOf(bb);
      const w = { id: kit.next('woff', 'WOFF-'), invoiceId: bb.id, customerId: bb.customerId, cents: LL.balance, reason: v.reason, status: 'pending', requestedBy: kit.who().label, at: nowIso() };
      LG().writeoffs.push(w);
      audit({ action: 'invoice.writeoff.requested', ref: bb.id, detail: `${w.id} ${money(w.cents)}: ${v.reason}` });
      if (kit.role !== 'owner') { notify('owner', `Write-off ${w.id}: ${money(w.cents)} on ${bb.id} (${bb.c?.name}) needs your approval`, bb.id); actOn(bb, `Write-off ${w.id} of ${money(w.cents)} requested by ${w.requestedBy}: waiting for the owner`); toast('Sent to the owner for approval.'); return; }
      actOn(bb, `Write-off ${w.id} of ${money(w.cents)} requested by the owner`);
      setTimeout(() => A['woff-approve']({ dataset: { id: w.id } }), 0);
    });
  });
  A['woff-approve'] = el => {
    const w = LG().writeoffs.find(x => x.id === el.dataset.id);
    try { rule(w, 'Write-off not found.'); rule(kit.role === 'owner', 'Only the owner can approve a write-off. Change "Playing as" to Mario (owner).'); rule(w.status === 'pending', `Write-off ${w.id} is already ${w.status}.`); }
    catch (e) { return toast(e.message); }
    stepUp('invoice.writeoff', w.invoiceId, `Write off ${money(w.cents)} on ${w.invoiceId}`).then(su => wrap(() => {
      rule(su.ok, 'Step-up check not passed: the write-off was not approved.');
      w.stepUp = su.how;
      const cn = approveWriteOff(w);
      toast(`Written off: credit note ${cn.id} to Bad debts (${BAD_DEBTS}).`);
    }));
  };
  A['woff-reject'] = el => wrap(() => {
    const w = LG().writeoffs.find(x => x.id === el.dataset.id); rule(w, 'Write-off not found.');
    rule(kit.role === 'owner', 'Only the owner can decide on a write-off.'); rule(w.status === 'pending', `Already ${w.status}.`);
    Object.assign(w, { status: 'rejected', approvedBy: kit.who().label, approvedAt: nowIso() });
    actOn(invBase(w.invoiceId), `Write-off ${w.id} rejected by the owner: keep chasing the balance`);
  });
  A['inv-edit'] = guard(el => {
    const b = invB(el), block = changeBlock(b);
    if (block) return toast(block);
    modal(`Edit ${b.id}`, `<p class="small muted">Nothing has been paid or credited yet, so the invoice can still change. Xero gets the update as a new revision.</p>` + field('due', 'Due date', { type: 'date', value: b.due || kit.addDays(today(), 14) }) + field('ref', 'Customer reference / PO number', { value: b.meta.reference || '', required: false }), 'Save and push to Xero', v => {
      staffOnly(); const bb = invBase(b.id); const blk = changeBlock(bb); rule(!blk, blk);
      bb.meta.reference = v.ref; if (bb.j) bb.meta.due = v.due; else bb.seeded.due = v.due;
      bb.meta.rev = (bb.meta.rev || 1) + 1;
      if (bb.j) pushInvoice(bb.j);
      else pushX('invoice-update', `xero:invoice:${bb.id}:rev${bb.meta.rev}`, `Invoice ${bb.id} revision ${bb.meta.rev}`, { Invoices: [{ InvoiceID: xInv(bb).xeroId, InvoiceNumber: bb.id, DueDate: v.due, Reference: v.ref || undefined }] }, bb.id);
      actOn(bb, `${bb.id} edited: due ${fmtDate(v.due)}${v.ref ? `, reference ${v.ref}` : ''} (revision ${bb.meta.rev})`);
    });
  });
  A['inv-void'] = guard(el => {
    const b = invB(el), block = changeBlock(b);
    if (block) return toast(block);
    modal(`${b.state === 'DRAFT' ? 'Delete' : 'Void'} ${b.id}`, `<p class="small muted">${b.state === 'DRAFT' ? 'A draft is deleted in Xero.' : 'An approved invoice with nothing paid is voided in Xero: it stays on file, marked VOIDED, and is removed from receivables.'} To fix and resend it, use Credit &amp; reissue instead.</p>` + field('reason', 'Reason', { value: 'Raised against the wrong site' }), b.state === 'DRAFT' ? 'Delete invoice' : 'Void invoice', v => {
      staffOnly(); const bb = invBase(b.id); const blk = changeBlock(bb); rule(!blk, blk);
      const to = bb.state === 'DRAFT' ? 'DELETED' : 'VOIDED';
      pushX('invoice-status', `xero:invoice-status:${bb.id}:${to}`, `${to === 'DELETED' ? 'Delete' : 'Void'} ${bb.id} (POST /Invoices/{id})`, toXeroInvoiceStatus({ number: bb.id, xeroId: remoteOf(`invoice:${bb.id}`), currentStatus: bb.state }), bb.id);
      setState(bb, to); bb.meta.voidReason = v.reason; bb.meta.voidedAt = nowIso();
      const r = SY().records[`invoice:${bb.id}`]; if (r) { r.status = to; r.updatedAt = nowIso(); }
      actOn(bb, `${bb.id} ${to.toLowerCase()}: ${v.reason}`);
    });
  });
  A['inv-reissue'] = guard(el => {
    const b = invB(el), L = ledgerOf(b);
    if (L.paid || L.settledElsewhere) return toast(changeBlock(b));
    if (b.meta.reissuedAs) return toast(`${b.id} was already reissued as ${b.meta.reissuedAs}.`);
    if (b.state === 'DRAFT') return toast(`${b.id} is a draft: change it directly instead of reissuing.`);
    modal(`Credit and reissue ${b.id}`, `<p class="small muted">${L.voided ? `${b.id} is voided. ` : `${b.id} is credited in full by a credit note, then `}A new invoice is raised with the corrected lines. Both are linked.</p>` +
      b.t.rows.map((r, i) => `<div class="row">${field(`text${i}`, `Line ${i + 1}`, { value: r.text })}${field(`ex${i}`, 'Amount ex GST ($)', { type: 'number', value: (r.ex / 100).toFixed(2), attrs: 'min="0" step="0.01"' })}</div>`).join('') +
      `<div class="row">${field('due', 'New due date', { type: 'date', value: kit.addDays(today(), 14) })}${field('reason', 'Reason', { value: 'Corrected bay count' })}</div>`, 'Credit and reissue', v => {
      staffOnly(); const bb = invBase(b.id);
      const lines = bb.t.rows.map((r, i) => ({ text: v[`text${i}`] || r.text, code: r.code, ex: cents(v[`ex${i}`] || 0), taxCode: r.taxCode })).filter(l => l.ex > 0);
      rule(lines.length, 'The reissued invoice needs at least one line with an amount.');
      const n = reissue(bb, { lines, due: v.due, reason: v.reason });
      location.hash = `#/invoice/${n.id}`;
    });
  });
  A['stmt-send'] = el => wrap(() => {
    staffOnly(); const c = kit.customer(el.dataset.id); rule(c, 'Customer not found.');
    const st = statement(c.id);
    const body = `Hi ${c.contacts?.[0]?.name || 'there'},\n\nHere is your statement from RACKVANT as at ${fmtDate(today())}.\n\n${st.open.map(o => `${o.b.id}  ${fmtDate(o.b.issued)}  total ${money(o.b.total)}  paid ${money(o.paid)}  credited ${money(o.credited)}  balance ${money(o.balance)}`).join('\n')}\n\nBalance owing: ${money(st.owing)} ${st.ccy}${st.credit ? `\nUnused credit: ${money(st.credit)} (we can apply it to your next invoice or refund it)` : ''}\n\nKind regards,\nRACKVANT accounts`;
    kit.send('Outlook', 'Customer statement draft', c.contacts?.[0]?.email || c.name, `Statement of account: ${c.name}`, body, c.id, 'Draft (not sent)');
    kit.log(`Statement drafted for ${c.name}: ${money(st.owing)} owing`, c.id);
    toast('Statement saved as an Outlook draft. Review it before sending.');
  });

  // ----- customer statement -----
  function statement(cid) {
    const c = kit.customer(cid);
    const ids = [...kit.S.jobs.filter(j => j.customerId === cid && j.invoice).map(j => j.invoice.id), ...M().invoices.filter(i => i.customerId === cid).map(i => i.id)];
    const rows = [];
    const all = ids.map(id => ledgerOf(id)).filter(Boolean);
    for (const L of all) {
      const b = L.b;
      rows.push({ date: b.issued || today(), ref: b.id, href: `#/invoice/${b.id}`, text: `Invoice${b.seeded?.reissueOf ? ` (reissue of ${b.seeded.reissueOf})` : ''}: ${b.text}`, dr: b.total, cr: 0 });
      if (L.voided) rows.push({ date: (b.meta.voidedAt || '').slice(0, 10) || b.issued || today(), ref: b.id, href: `#/invoice/${b.id}`, text: `${b.state === 'DELETED' ? 'Deleted' : 'Voided'}: ${b.meta.voidReason || ''}`, dr: 0, cr: b.total });
      for (const p of L.pays) rows.push({ date: p.date, ref: p.id, href: `#/invoice/${b.id}`, text: `Payment on ${b.id} (${p.method}${p.ref ? ` ${p.ref}` : ''})`, dr: 0, cr: p.cents });
      if (L.settledElsewhere) rows.push({ date: (b.j?.invoice.paidAt || b.seeded?.paidAt || today()).slice(0, 10), ref: b.id, href: `#/invoice/${b.id}`, text: `Payment on ${b.id} (recorded in Xero)`, dr: 0, cr: L.settledElsewhere });
    }
    for (const x of LG().credits.filter(x => x.customerId === cid)) rows.push({ date: x.date, ref: x.id, href: `#/invoice/${x.invoiceId}`, text: `${x.kind === 'writeoff' ? 'Write-off (bad debt)' : x.kind === 'reissue' ? 'Credit note (credit and reissue)' : 'Credit note'} against ${x.invoiceId}${x.reason ? `: ${x.reason}` : ''}`, dr: 0, cr: x.cents });
    for (const x of LG().overpays.filter(x => x.customerId === cid)) rows.push({ date: x.date, ref: x.id, href: `#/invoice/${x.fromInvoiceId}`, text: `Overpayment received with ${x.fromInvoiceId} (held as credit)`, dr: 0, cr: x.cents });
    rows.sort((a, b2) => (a.date || '').localeCompare(b2.date || '') || (b2.dr - a.dr));
    let bal = 0; for (const r of rows) { bal += r.dr - r.cr; r.bal = bal; }
    const open = all.filter(L => L.balance > 0);
    const owing = sum(open, L => L.balance), credit = sum(customerCredits(cid), remaining);
    return { c, rows, open, owing, credit, net: owing - credit, running: bal, ccy: ccy(c), credits: customerCredits(cid) };
  }
  V.statement = id => {
    const c = kit.customer(id); if (!c) return kit.notFound();
    const st = statement(id), ui = kit.ui;
    return ui.pageHead(`Statement · ${c.name}`, `Every invoice, payment, credit note, overpayment and write-off for this customer, with a running balance. Amounts inc GST in ${st.ccy}. <a href="#/ar">Back to receivables</a>`, staff() ? btn('stmt-send', 'Draft statement email', 'primary', `data-id="${esc(id)}"`) : '') +
      `<div id="stmt-kpis">${ui.kpis([{ label: 'Balance owing', value: money(st.owing), icon: 'dollar', tone: st.owing ? 'amber' : 'green', sub: `${st.open.length} open invoice${st.open.length === 1 ? '' : 's'}` }, { label: 'Unused credit', value: money(st.credit), icon: 'receipt', tone: 'blue', sub: st.credits.map(x => x.id).join(', ') || 'none' }, { label: 'Net account balance', value: money(st.net), icon: 'chart', tone: st.net > 0 ? 'amber' : 'green', sub: st.net < 0 ? 'in credit' : 'owing after credits' }])}</div>` +
      `<div class="card mt"><h3>Activity</h3>${table(['Date', 'Reference', 'Detail', 'Charges', 'Credits', 'Balance'], st.rows.map(r => `<tr data-ref="${esc(r.ref)}"><td>${fmtDate(r.date)}</td><td><a href="${r.href}">${esc(r.ref)}</a></td><td>${esc(r.text)}</td><td class="num">${r.dr ? money(r.dr) : ''}</td><td class="num">${r.cr ? money(r.cr) : ''}</td><td class="num"><b>${money(r.bal)}</b></td></tr>`), 'No invoices for this customer yet.')}
      <div class="between mt" id="stmt-close"><span class="small muted">Closing balance = balance owing − unused credit.</span><b>Closing balance ${money(st.running)}</b></div></div>` +
      `<div class="card mt"><h3>Open invoices</h3>${table(['Invoice', 'Due', 'Total', 'Paid', 'Credited', 'Balance due'], st.open.map(L => `<tr data-open="${esc(L.b.id)}"><td><a href="#/invoice/${esc(L.b.id)}">${esc(L.b.id)}</a> ${ui.status(L.label, L.tone)}</td><td>${fmtDate(L.b.due)}</td><td class="num">${money(L.b.total)}</td><td class="num">${money(L.paid)}</td><td class="num">${money(L.credited)}</td><td class="num"><b>${money(L.balance)}</b></td></tr>`), 'Nothing owing.')}</div>`;
  };

  // ----- the invoice page's money panel -----
  function invoiceMoneyPanel(b) {
    const L = ledgerOf(b), ui = kit.ui, s = staff(), credits = customerCredits(b.customerId, b.t.ccy);
    const pend = LG().writeoffs.filter(w => w.invoiceId === b.id);
    const block = changeBlock(b);
    const acts = !s ? '' : [
      b.state === 'DRAFT' && b.j ? btn('inv-approve', 'Approve (AUTHORISED)', 'primary', `data-id="${b.id}"`) : '',
      !L.voided && b.state !== 'DRAFT' && L.balance > 0 ? btn('inv-pay', 'Record payment', 'primary', `data-id="${b.id}"`) : '',
      !L.voided && b.state !== 'DRAFT' && L.balance > 0 ? btn('inv-credit', 'Credit note', '', `data-id="${b.id}"`) : '',
      !L.voided && b.state !== 'DRAFT' && L.balance > 0 && credits.length ? btn('inv-apply-credit', `Apply credit (${money(sum(credits, remaining))})`, '', `data-id="${b.id}"`) : '',
      !L.voided && b.state !== 'DRAFT' && L.balance > 0 && L.balance <= WRITE_OFF_MAX ? btn('inv-writeoff', `Write off ${money(L.balance)}`, '', `data-id="${b.id}"`) : '',
      btn('inv-edit', 'Edit', 'small', `data-id="${b.id}"${block ? ` title="${esc(block)}"` : ''}`),
      btn('inv-void', b.state === 'DRAFT' ? 'Delete' : 'Void', 'small danger', `data-id="${b.id}"${block ? ` title="${esc(block)}"` : ''}`),
      !b.meta.reissuedAs && b.state !== 'DRAFT' ? btn('inv-reissue', 'Credit & reissue', 'small', `data-id="${b.id}"`) : '',
    ].join(' ');
    const events = [
      ...L.pays.map(p => ({ at: p.date, what: `Payment ${p.id}`, detail: `${p.method}${p.ref ? ` · ${p.ref}` : ''}${p.received > p.cents ? ` · ${money(p.received)} received, ${money(p.received - p.cents)} held as credit` : ''}`, amt: -p.cents, key: p.syncKey })),
      ...L.allocs.map(a => ({ at: a.date, what: a.src.kind === 'writeoff' ? `Write-off ${a.src.id}` : /^OP-/.test(a.src.id) ? `Credit applied from ${a.src.id}` : `Credit note ${a.src.id}`, detail: a.src.kind === 'writeoff' ? `to Bad debts (${a.src.account})` : /^OP-/.test(a.src.id) ? `overpayment on ${a.src.fromInvoiceId}` : `${a.src.reason || ''}${a.src.invoiceId !== b.id ? ` (raised on ${a.src.invoiceId})` : ''}`, amt: -a.cents, key: a.syncKey })),
      ...(L.settledElsewhere ? [{ at: (b.j?.invoice.paidAt || b.seeded?.paidAt || '').slice(0, 10), what: 'Paid in Xero', detail: 'no payment detail held in the CRM', amt: -L.settledElsewhere }] : []),
    ].sort((x, y) => String(x.at).localeCompare(String(y.at)));
    const links = [b.seeded?.reissueOf && `Reissue of <a href="#/invoice/${esc(b.seeded.reissueOf)}">${esc(b.seeded.reissueOf)}</a>${b.seeded.creditId ? ` (credited by ${esc(b.seeded.creditId)})` : ''}`, b.meta.reissuedAs && `Reissued as <a href="#/invoice/${esc(b.meta.reissuedAs)}">${esc(b.meta.reissuedAs)}</a>${b.meta.reissueCredit ? ` after credit note ${esc(b.meta.reissueCredit)}` : ''}`, L.voided && `${b.state === 'DELETED' ? 'Deleted' : 'Voided'}${b.meta.voidReason ? `: ${esc(b.meta.voidReason)}` : ''}`].filter(Boolean);
    return `<div class="card mt" id="inv-money"><div class="between"><h3>Payments &amp; credits ${ui.status(L.label, L.tone)}</h3><a class="small" href="#/statement/${esc(b.customerId)}">Customer statement →</a></div>
      <div class="mt" id="inv-balance">${ui.kpis([{ label: 'Total inc GST', value: money(b.total), icon: 'doc', tone: 'blue', sub: b.t.ccy }, { label: 'Paid', value: money(L.paid + L.settledElsewhere), icon: 'dollar', tone: 'green', sub: `${L.pays.length} payment${L.pays.length === 1 ? '' : 's'}` }, { label: 'Credited', value: money(L.credited), icon: 'receipt', tone: 'grey', sub: `${new Set(L.allocs.map(a => a.src.id)).size} credit${new Set(L.allocs.map(a => a.src.id)).size === 1 ? '' : 's'} applied` }, { label: 'Balance due', value: money(L.balance), icon: 'clock', tone: L.balance ? 'amber' : 'green', sub: L.label }])}</div>
      ${links.length ? `<div class="gate mt" id="inv-links"><b>Linked documents</b><p>${links.join('<br>')}</p></div>` : ''}
      ${block && s && !L.voided ? `<p class="small muted mt" id="inv-lock">🔒 ${esc(block)}</p>` : ''}
      ${pend.filter(w => w.status === 'pending').map(w => `<div class="gate warn mt" data-woff="${w.id}"><b>Write-off ${w.id} waiting for the owner</b><p>${money(w.cents)} · ${esc(w.reason)} · asked by ${esc(w.requestedBy)}. ${kit.role === 'owner' ? btn('woff-approve', 'Approve write-off', 'small primary', `data-id="${w.id}"`) + ' ' + btn('woff-reject', 'Reject', 'small', `data-id="${w.id}"`) : 'Only the owner can approve it.'}</p></div>`).join('')}
      <div class="actions mt">${acts}</div>
      ${table(['Date', 'What', 'Detail', 'Amount', 'Xero'], events.map(e => `<tr><td>${fmtDate(e.at)}</td><td><b>${esc(e.what)}</b></td><td class="small">${esc(e.detail)}</td><td class="num">${money(e.amt)}</td><td class="small">${e.key ? syncTag(SY().items.find(i => i.key === e.key)?.status || 'queued') : ''}</td></tr>`), 'No payments or credits yet.')}</div>`;
  }

  // ===== Integration queue, webhooks and reconciliation (INT-01, INT-02) =====
  // Every push to Xero or Microsoft 365 is a queue item with an idempotency key such as xero:invoice:XI-0381.
  // The same key is never queued twice, and the simulated Xero/Graph side remembers keys it has already applied
  // (as the real Xero API does with the Idempotency-Key header), so a retry after a timeout cannot create a
  // second invoice. Failures back off exponentially (30 s, 1, 2, 4 min) and go to dead letters after 5 attempts.
  const SY = () => (M().sync ??= syncSeed(kit.S, Date.now(), false));
  const SYS = { xero: 'Xero', m365: 'Microsoft 365' };
  const nowIso = () => new Date().toISOString();
  const syncTag = st => tag(st, { queued: 'blue', retrying: 'amber', dead: 'red', done: 'green' }[st] || 'grey');
  function ylog(text, ok = true, ref = '') { const Y = SY(); Y.log.unshift({ at: nowIso(), text, ok, ref, by: kit.who()?.label }); Y.log.length = Math.min(Y.log.length, 150); }
  function summarise(p = {}) {
    if (Array.isArray(p.LineItems) && p.SubTotal != null) return { number: p.InvoiceNumber || p.QuoteNumber || p.PurchaseOrderNumber || '', contact: p.Contact?.Name, currency: p.CurrencyCode, subtotal: toCents(p.SubTotal), tax: toCents(p.TotalTax), total: toCents(p.Total), status: p.Status };
    return { name: p.Name || p.subject || p.Option || '' };
  }
  // The simulated far side. Applies a write once per idempotency key; a replay returns the stored result.
  function remoteApply(it) {
    const Y = SY();
    if (Y.idem[it.key]) { const r = Y.records[Y.idem[it.key]]; if (r) r.calls = (r.calls || 0) + 1; return { replay: true, rec: r }; }
    let r = Y.records[it.recKey];
    if (!r) { const type = it.recKey.split(':')[0]; r = Y.records[it.recKey] = { key: it.recKey, type, system: it.system, creates: 1, writes: 0, calls: 0, remoteId: it.payload?.remoteId || `${type.toUpperCase()}-${Object.keys(Y.records).length + 1}`, createdAt: nowIso() }; }
    r.calls = (r.calls || 0) + 1; r.writes = (r.writes || 0) + 1; r.updatedAt = nowIso(); r.lastKey = it.key;
    if (it.op === 'payment') r.status = 'PAID';
    else { const s2 = summarise(it.payload); if (r.status === 'PAID' && s2.status) delete s2.status; Object.assign(r, s2); r.payload = it.payload; }
    Y.idem[it.key] = it.recKey;
    return { replay: false, rec: r };
  }
  function onDone(it, rec) {
    if (['contact', 'item', 'tracking'].includes(it.op) && rec) M().xero.linked[it.ref] = rec.remoteId;
  }
  function attempt(it) {
    const Y = SY(), mode = Y.outage[it.system] || '', sys = SYS[it.system];
    let ok = false, error = '', res = null;
    if (mode === 'down') error = `503 Service Unavailable: ${sys} did not answer (simulated outage). Nothing reached ${sys}.`;
    else {
      res = remoteApply(it);
      if (mode === 'timeout') error = `Timed out after 30 s waiting for ${sys}. It may have saved the change; the retry re-uses key ${it.key}, so it can't be saved twice.`;
      else ok = true;
    }
    const failures = it.attempts.filter(a => !a.ok).length + (ok ? 0 : 1);
    const a = { n: it.attempts.length + 1, at: nowIso(), ok, error, replay: !!res?.replay };
    it.attempts.push(a); it.lastError = ok ? '' : error;
    if (ok) {
      it.status = 'done'; it.doneAt = a.at; it.nextAt = null; onDone(it, res.rec);
      ylog(`${sys}: ${it.label} pushed${res.replay ? ' (Xero already had it from an earlier attempt: no duplicate)' : ''} on attempt ${a.n}`, true, it.id);
    } else if (failures >= SYNC_MAX) {
      it.status = 'dead'; it.nextAt = null;
      ylog(`${sys}: ${it.label} moved to dead letters after ${failures} failed attempts. ${error}`, false, it.id);
      try { kit.api.notify?.('office', `${sys} push failed ${failures} times: ${it.label}. Open Sync & webhooks and press Retry now.`, it.id); } catch (e) { console.error(e); }
    } else {
      a.delayMs = SYNC_BACKOFF * 2 ** (failures - 1);
      it.status = 'retrying'; it.nextAt = new Date(Date.now() + a.delayMs).toISOString();
      ylog(`${sys}: ${it.label} failed (attempt ${a.n} of ${SYNC_MAX}). Next try in ${a.delayMs / 60000 >= 1 ? `${a.delayMs / 60000} min` : `${a.delayMs / 1000} s`}.`, false, it.id);
    }
    return it;
  }
  function enqueue({ system, op, key, payload = {}, ref = '', recKey, label = '', outboxId = null } = {}) {
    rule(SYS[system], `Unknown system "${system}".`); rule(key, 'An idempotency key is required.');
    const Y = SY(), existing = Y.items.find(i => i.key === key);
    if (existing) { ylog(`Duplicate ignored: ${key} is already in the queue (${existing.status}). Nothing new was sent.`, true, existing.id); return { item: existing, duplicate: true }; }
    const it = { id: kit.next('syncq', 'SQ-'), key, system, op, ref, recKey: recKey || key.replace(/^(xero|m365):/, ''), label: label || key, payload, status: 'queued', attempts: [], nextAt: null, createdAt: nowIso(), doneAt: null, outboxId };
    Y.items.unshift(it);
    attempt(it); // the worker picks it up straight away
    return { item: it, duplicate: false };
  }
  function processQueue() {
    const due = SY().items.filter(i => ['queued', 'retrying'].includes(i.status)).reverse();
    due.forEach(attempt);
    return { tried: due.length, done: due.filter(i => i.status === 'done').length, dead: due.filter(i => i.status === 'dead').length, waiting: due.filter(i => i.status === 'retrying').length };
  }
  function retryItem(id) { const it = SY().items.find(i => i.id === id); rule(it, 'Queue item not found.'); rule(it.status !== 'done', 'Already pushed.'); return attempt(it); }
  const sync = { enqueue, process: processQueue, queue: () => SY().items.map(i => ({ ...i })), retry: retryItem, records: () => ({ ...SY().records }) };
  kit.api.sync = sync;

  // ----- CRM view of every invoice, for webhooks and reconciliation -----
  function crmInvoices() {
    const seeded = M().invoices.map(i => { const c = kit.customer(i.customerId), gst = lineGst(i.cents, defaultTax(c?.country)); return { id: i.id, c, cents: i.cents, gst, total: i.cents + gst, status: i.state, seeded: i }; });
    const jobs = kit.S.jobs.filter(j => j.invoice).map(j => { const t = invTax(j); return { id: j.invoice.id, c: kit.customer(j.customerId), cents: t.sub, gst: t.gst, total: t.total, status: j.invoice.state, job: j }; });
    return [...jobs, ...seeded];
  }
  function markPaidInCrm(id, how) {
    const j = invJob(id);
    if (j) {
      if (j.invoice.state === 'PAID' || VOID.includes(j.invoice.state)) return false; // a voided invoice is never paid
      j.invoice.state = 'PAID'; j.invoice.paidAt = nowIso();
      kit.emit('invoice:paid', { job: j, invoice: j.invoice });
      kit.jobAct(j, `Xero: invoice ${id} paid (${how})`);
      return true;
    }
    const i = M().invoices.find(x => x.id === id); if (!i || i.state === 'PAID' || VOID.includes(i.state)) return false;
    i.state = 'PAID'; i.paidAt = today();
    kit.emit('invoice:paid', { invoice: { id: i.id, cents: i.cents }, ref: i.id });
    kit.log(`Xero: ${i.id} paid (${how})`, i.id);
    return true;
  }
  // Inbound events. Each carries an event id; one we have already processed is recorded and ignored.
  function deliver(evt) {
    const Y = SY();
    const entry = { id: kit.next('whk', 'WH-'), at: nowIso(), system: evt.system, eventId: evt.eventId, kind: evt.kind, ref: evt.ref, payload: evt.payload, replayOf: evt.replayOf || null };
    Y.inbound.unshift(entry);
    if (Y.seen.includes(evt.eventId)) { entry.result = 'Duplicate event id: already processed, ignored'; entry.duplicate = true; ylog(`${SYS[evt.system]} webhook ${evt.eventId} replayed: ignored (already processed)`, true, entry.id); return entry; }
    Y.seen.push(evt.eventId);
    entry.result = evt.apply();
    ylog(`${SYS[evt.system]} webhook ${evt.eventId}: ${entry.result}`, true, entry.id);
    return entry;
  }
  function xeroPaidEvent(invId, eventId, replayOf) {
    return { system: 'xero', eventId, kind: 'Invoice paid', ref: invId, replayOf, payload: { events: [{ resourceUrl: `https://api.xero.com/api.xro/2.0/Invoices/${invId}`, resourceId: invId, eventId, eventCategory: 'INVOICE', eventType: 'UPDATE', tenantId: 'sample-tenant' }], signature: 'x-xero-signature checked (simulated HMAC-SHA256)' },
      apply: () => { const r = SY().records[`invoice:${invId}`]; if (r) r.status = 'PAID'; return markPaidInCrm(invId, 'payment webhook') ? `Fetched ${invId} from Xero: PAID. Marked paid in the CRM; receivables updated.` : `${invId} was already paid in the CRM: no change.`; } };
  }
  function m365ReplyEvent(v, eventId, replayOf) {
    const [type, id, idx] = v.who.split(':');
    const l = type === 'lead' ? kit.lead(id) : null, c = type === 'customer' ? kit.customer(id) : null, p = c?.contacts[Number(idx) || 0];
    const from = l ? l.email : p?.email, fromName = l ? l.name : p?.name;
    return { system: 'm365', eventId, kind: 'Reply received', ref: l ? l.id : c?.id, replayOf, payload: { value: [{ subscriptionId: 'sub-shared-inbox', changeType: 'created', clientState: 'verified', resource: `users/enquiries@rackvant.example/messages/${eventId}`, resourceData: { id: eventId, from, subject: v.subject } }] },
      apply: () => {
        rule(kit.api.growth?.receiveEmail, 'The shared inbox is not available.');
        const em = kit.api.growth.receiveEmail({ from, fromName, subject: v.subject, body: v.body, messageId: eventId, via: 'Microsoft 365 webhook', match: l ? { type: 'lead', id: l.id, by: 'webhook' } : { type: 'customer', id: c.id, by: 'webhook' } });
        if (l) { l.repliedAt = em.at; if (l.stage === 'new') l.stage = 'contacted'; kit.log(`${l.company} replied by email: nurture stopped`, l.id); }
        else kit.log(`Email from ${fromName} (${c?.name}) received in the shared inbox`, c?.id);
        kit.emit('email:received', { email: em, lead: l, customer: c });
        return l ? `Reply from ${fromName} (${l.company}) added to the shared inbox; lead marked replied and follow-ups stopped.` : `Email from ${fromName} (${c?.name}) added to the shared inbox.`;
      } };
  }
  // Reconciliation: CRM invoices against what Xero holds.
  function reconRows() {
    const Y = SY();
    return crmInvoices().map(i => {
      const rec = Y.records[`invoice:${i.id}`], pending = Y.items.find(x => x.recKey === `invoice:${i.id}` && x.status !== 'done');
      const issues = [];
      if (!rec) issues.push({ kind: 'missing', text: pending ? `Not in Xero: push is ${pending.status}` : 'Not in Xero', fix: pending ? 'retry' : i.job ? 'push' : '' });
      else {
        const paidX = rec.status === 'PAID', paidC = i.status === 'PAID';
        if (paidX !== paidC) issues.push({ kind: 'status', text: `Status: CRM ${i.status}, Xero ${rec.status}`, fix: paidX ? 'pull-paid' : 'push-paid' });
        if (rec.total !== i.total) issues.push({ kind: 'amount', text: `Amount: CRM ${money(i.total)}, Xero ${money(rec.total)}`, fix: i.job ? 'push' : 'pull-amount' });
      }
      return { ...i, rec, pending, issues };
    });
  }
  const FIX_LABEL = { retry: 'Retry push', push: 'Push CRM version to Xero', 'pull-paid': 'Mark paid in CRM (from Xero)', 'push-paid': 'Record payment in Xero', 'pull-amount': 'Use the Xero amount' };

  V.sync = () => {
    const Y = SY(), items = Y.items, cnt = st => items.filter(i => i.status === st).length;
    const dead = items.filter(i => i.status === 'dead'), recon = reconRows(), bad = recon.filter(r => r.issues.length);
    const out = (sys, mode, label) => btn('sync-outage', label, (Y.outage[sys] || '') === mode ? 'small primary' : 'small', `data-system="${sys}" data-mode="${mode}"`);
    const xr = Object.values(Y.records).filter(r => r.system !== 'm365' && !/^mail/.test(r.key));
    return head('Sync & webhooks', 'Every push to Xero and Microsoft 365 goes through this queue with an idempotency key, so a retry can never create a second invoice. Failed pushes retry with growing waits (30 s, 1, 2, 4 min) and land in dead letters after 5 attempts. Inbound webhooks and reconciliation are below. All simulated: nothing leaves this browser.', staff() ? btn('sync-process', 'Process queue', 'primary') : '') +
      `<div class="grid g4"><div class="card kpi" data-k="queued"><span>Waiting</span><b>${cnt('queued') + cnt('retrying')}</b><small>${cnt('retrying')} retrying with backoff</small></div><div class="card kpi" data-k="dead"><span>Dead letters</span><b class="${dead.length ? 'mm-neg' : ''}">${dead.length}</b><small>need a person</small></div><div class="card kpi"><span>Pushed</span><b>${cnt('done')}</b><small>each key applied once</small></div><div class="card kpi"><span>Reconciliation</span><b>${bad.length}</b><small>${bad.length ? 'mismatches with Xero' : 'CRM and Xero agree'}</small></div></div>
      <div class="card mt"><h3>Simulate problems <small>for testing; the sandbox runs the backoff wait when you press Process queue</small></h3>
        <div class="between"><span><b>Xero</b> ${out('xero', '', 'Working')} ${out('xero', 'down', 'Outage (503)')} ${out('xero', 'timeout', 'Lost responses (timeouts)')}</span><span><b>Microsoft 365</b> ${out('m365', '', 'Working')} ${out('m365', 'down', 'Outage (503)')}</span></div>
        ${Y.outage.xero || Y.outage.m365 ? `<div class="gate warn mt" id="sync-outage-on"><b>Simulated outage on</b><p>${[Y.outage.xero && `Xero: ${Y.outage.xero === 'down' ? 'every push fails with 503' : 'Xero saves the push but the reply times out'}`, Y.outage.m365 && 'Microsoft 365: every push fails with 503'].filter(Boolean).join('<br>')}</p></div>` : ''}</div>
      ${dead.length ? `<div class="gate err mt" id="sync-dead"><b>Dead letters: ${dead.length}</b><p>${dead.map(i => `${esc(i.label)} · ${i.attempts.length} attempts · ${esc(i.lastError)} ${staff() ? btn('sync-retry', 'Retry now', 'small primary', `data-id="${i.id}"`) : ''}`).join('<br>')}</p></div>` : ''}
      <div class="card mt"><h3>Outbound queue</h3>${table(['Idempotency key', 'What', 'Status', 'Attempts', 'Last error', 'Next try', ''], items.map(i => `<tr data-key="${esc(i.key)}"><td><code>${esc(i.key)}</code></td><td>${SYS[i.system]} · ${esc(i.op)}<br><span class="small muted">${esc(i.label)}${i.outboxId ? ` · outbox ${esc(i.outboxId)}` : ''}</span></td><td>${syncTag(i.status)}</td><td class="num"><span title="${esc(i.attempts.map(a => `#${a.n} ${a.ok ? 'ok' : 'failed'}${a.delayMs ? `, wait ${a.delayMs / 1000} s` : ''}`).join('; '))}">${i.attempts.length} / ${SYNC_MAX}</span></td><td class="small">${esc(i.lastError || '—')}</td><td class="small">${i.nextAt ? kit.fmtDateTime(i.nextAt) : '—'}</td><td>${staff() ? (i.status === 'dead' ? btn('sync-retry', 'Retry now', 'small primary', `data-id="${i.id}"`) : i.status === 'done' ? btn('sync-again', 'Push again', 'small', `data-key="${esc(i.key)}"`) : '') : ''}</td></tr>`), 'Nothing queued yet. Send a quote, draft an invoice or approve a bill.')}</div>
      <div class="card mt"><h3>Inbound webhooks <small>Xero and Microsoft Graph</small></h3><p class="small muted">Xero signs each webhook (x-xero-signature) and Graph sends a client state; both are checked before anything changes. Every event id is remembered, so a replay changes nothing.</p>
        <div class="actions">${staff() ? btn('wh-xero-paid', 'Xero: invoice paid', 'primary') + btn('wh-m365-reply', 'M365: reply received') : ''}</div>
        ${table(['Event', 'What', 'Result', ''], Y.inbound.slice(0, 30).map(e => `<tr data-event="${esc(e.eventId)}"><td class="small"><code>${esc(e.eventId)}</code><br>${kit.fmtDateTime(e.at)}</td><td>${SYS[e.system]} · ${esc(e.kind)}<br><span class="small muted">${esc(e.ref || '')}</span></td><td class="small">${e.duplicate ? tag('duplicate ignored', 'grey') + ' ' : ''}${esc(e.result)}</td><td>${staff() && !e.duplicate ? btn('wh-replay', 'Replay', 'small', `data-id="${e.id}"`) : ''}</td></tr>`), 'No webhooks received yet.')}</div>
      <div class="card mt" id="recon"><h3>Reconciliation <small>CRM invoices against Xero</small></h3>${bad.length ? table(['Invoice', 'Customer', 'Mismatch', ''], bad.map(r => `<tr data-recon="${esc(r.id)}"><td><a href="#/invoice/${esc(r.id)}">${esc(r.id)}</a></td><td>${esc(r.c?.name)}</td><td class="small">${r.issues.map(x => esc(x.text)).join('<br>')}${r.rec?.note ? `<br><span class="muted">${esc(r.rec.note)}</span>` : ''}</td><td>${staff() ? r.issues.filter(x => x.fix).map(x => btn('sync-fix', esc(FIX_LABEL[x.fix]), 'small primary', `data-id="${esc(r.id)}" data-fix="${x.fix}"`)).join(' ') : ''}</td></tr>`)) : '<div class="gate" id="recon-ok"><b>✓ CRM and Xero agree</b><p>Every invoice has the same amount and status on both sides.</p></div>'}
        <p class="small muted mt">${recon.length} invoices compared · Xero holds ${xr.filter(r => r.type === 'invoice').length} invoices, ${xr.filter(r => r.type === 'quote').length} quotes, ${xr.filter(r => ['po', 'bill'].includes(r.type)).length} POs and bills. Records created twice: <b id="sync-dupes">${xr.filter(r => r.creates > 1).length}</b>.</p></div>
      <div class="card mt"><h3>Sync log</h3><ul class="list feed" id="sync-log">${Y.log.slice(0, 40).map(l => `<li>${l.ok ? '✓' : '✗'} ${esc(l.text)}<time>${kit.fmtDateTime(l.at)}${l.by ? ` · ${esc(l.by)}` : ''}</time></li>`).join('') || '<li class="muted">Nothing yet.</li>'}</ul></div>`;
  };
  A['sync-outage'] = el => wrap(() => { staffOnly(); const sys = el.dataset.system, mode = el.dataset.mode || ''; rule(SYS[sys], 'Unknown system.'); SY().outage[sys] = mode; ylog(`${SYS[sys]} simulation: ${mode === 'down' ? 'outage (503) ON' : mode === 'timeout' ? 'lost responses (timeouts) ON' : 'working normally'}`, !mode); toast(mode ? `${SYS[sys]} pushes will fail until you switch it back to Working.` : `${SYS[sys]} is working again. Press Process queue to catch up.`); });
  A['sync-process'] = () => wrap(() => { staffOnly(); const r = processQueue(); toast(r.tried ? `${r.tried} item(s) tried: ${r.done} pushed, ${r.waiting} still retrying, ${r.dead} in dead letters.` : 'Nothing waiting in the queue.'); });
  A['sync-retry'] = el => wrap(() => { staffOnly(); const it = retryItem(el.dataset.id); toast(it.status === 'done' ? `${it.label} pushed.` : `Still failing: ${it.lastError}`); });
  A['sync-again'] = el => wrap(() => { staffOnly(); const it = SY().items.find(i => i.key === el.dataset.key); const r = enqueue({ system: it.system, op: it.op, key: it.key, payload: it.payload, ref: it.ref, recKey: it.recKey, label: it.label }); toast(r.duplicate ? `Already pushed with key ${it.key}: no duplicate created.` : 'Queued.'); });
  A['sync-fix'] = el => wrap(() => {
    staffOnly(); const id = el.dataset.id, fix = el.dataset.fix, row = reconRows().find(r => r.id === id);
    rule(row && row.issues.some(x => x.fix === fix), 'That mismatch is already fixed.');
    if (fix === 'pull-paid') markPaidInCrm(id, 'reconciliation with Xero');
    else if (fix === 'pull-amount') { const i = row.seeded; const before = i.cents; i.cents = row.rec.subtotal; kit.log(`${id}: amount updated from Xero (${money(before)} → ${money(i.cents)} ex GST)`, id); }
    else if (fix === 'push-paid') enqueue({ system: 'xero', op: 'payment', key: `xero:payment:${id}`, recKey: `invoice:${id}`, ref: row.job?.id || id, label: `Payment on ${id}`, payload: { Invoice: { InvoiceNumber: id }, Amount: dollars(row.total), Date: today() } });
    else if (fix === 'retry') retryItem(row.pending.id);
    else if (fix === 'push') { const meta = (M().invMeta[id] ??= {}); if (row.rec) meta.rev = (meta.rev || 1) + 1; pushInvoice(row.job); }
    ylog(`Reconciliation: ${id} ${FIX_LABEL[fix].toLowerCase()}`, true, id);
    toast(`${id}: ${FIX_LABEL[fix]}.`);
  });
  A['wh-xero-paid'] = () => {
    const open = crmInvoices().filter(i => !['PAID', 'VOIDED', 'DELETED'].includes(i.status));
    modal('Simulate Xero webhook: invoice paid', field('invoice', 'Invoice paid in Xero', { options: open.map(i => { const r = SY().records[`invoice:${i.id}`]; return [i.id, `${i.id} · ${i.c?.name} · ${money(i.total)}${r ? '' : ' · not in Xero yet'}`]; }) }) + field('eventId', 'Webhook event id', { value: `evt-${Date.now().toString(36)}-${kit.S.counters.whk || 1}` }), 'Deliver webhook', v => {
      staffOnly();
      const r = SY().records[`invoice:${v.invoice}`], pending = SY().items.find(x => x.recKey === `invoice:${v.invoice}` && x.status !== 'done');
      rule(r, `${v.invoice} has not reached Xero yet${pending ? ` (integration queue: ${pending.status})` : ''}, so Xero can't send a payment for it. Process the queue first.`);
      rule(v.eventId.trim(), 'Enter the event id.');
      const e = deliver(xeroPaidEvent(v.invoice, v.eventId.trim()));
      toast(e.result);
    }, '<p class="small muted">Pretend the customer paid in Xero. Xero then calls the CRM webhook with an event id.</p>');
  };
  A['wh-m365-reply'] = () => {
    const opts = [...kit.S.leads.filter(l => l.email).map(l => [`lead:${l.id}`, `${l.name} <${l.email}> · ${l.company} (lead, ${l.stage})`]), ...kit.S.customers.flatMap(c => c.contacts.map((p, i) => [`customer:${c.id}:${i}`, `${p.name} <${p.email}> · ${c.name}`]))];
    modal('Simulate Microsoft 365: reply received', field('who', 'From', { options: opts }) + field('subject', 'Subject', { value: 'Re: Your racking inspection enquiry' }) + field('body', 'Message', { type: 'textarea', value: 'Thanks, yes please. Can you come next Tuesday morning?' }), 'Deliver notification', v => {
      staffOnly(); rule(v.subject.trim(), 'Enter a subject.');
      const e = deliver(m365ReplyEvent(v, `AAMk-${kit.next('m365msg', '')}-${Date.now().toString(36)}`));
      toast(e.result);
    }, '<p class="small muted">Microsoft Graph sends a change notification when a new message lands in the shared mailbox.</p>');
  };
  A['wh-replay'] = el => wrap(() => {
    staffOnly(); const e = SY().inbound.find(x => x.id === el.dataset.id); rule(e, 'Event not found.');
    const evt = e.system === 'xero' ? xeroPaidEvent(e.ref, e.eventId, e.id) : { system: 'm365', eventId: e.eventId, kind: e.kind, ref: e.ref, payload: e.payload, replayOf: e.id, apply: () => 'Replayed' };
    const r = deliver(evt); toast(r.duplicate ? `Event ${e.eventId} was already processed: nothing changed.` : r.result);
  });

  // ---------- dashboard card ----------
  kit.DASH.push(() => {
    if (!staff() || !kit.S.money) return '';
    const ar = arInvoices(), od = ar.filter(i => i.overdue > 0), low = lowStock();
    const cf = cashflow(), lowWeek = cf.reduce((m, w) => (w.close < m.close ? w : m), cf[0]);
    const hold = M().bills.filter(b => billState(b) === 'on hold').length, poWait = M().pos.filter(p => p.status === 'draft').length;
    const expired = M().quotes.filter(q => qState(q) === 'expired').length;
    return `<div class="card" id="mm-dash"><h3>Money & stock <small>follow the dollar</small></h3><ul class="list">
      <li><a href="#/ar">Overdue receivables</a><b>${money(sum(od, i => i.balance))}</b></li>
      <li><a href="#/stock">Low-stock alerts</a>${tag(String(low.length), low.length ? 'red' : 'green')}</li>
      <li><a href="#/pos">Draft POs to approve</a><b>${poWait}</b></li>
      <li><a href="#/bills">Bills on hold (3-way match)</a>${tag(String(hold), hold ? 'amber' : 'green')}</li>
      <li><a href="#/quotebook">Expired quotes</a>${tag(String(expired), expired ? 'red' : 'green')}</li>
      <li><a href="#/sync">Sync problems (Xero / M365)</a>${(() => { const n = SY().items.filter(i => i.status === 'dead').length + reconRows().filter(r => r.issues.length).length; return tag(String(n), n ? 'red' : 'green'); })()}</li>
      <li><a href="#/cashflow">Lowest cash week</a><b class="${lowWeek.close < 0 ? 'mm-neg' : ''}">${money(lowWeek.close)}</b></li></ul></div>`;
  });

  // ---------- global search ----------
  kit.searchProviders.push(q => {
    const m = kit.S.money; if (!m || !q) return [];
    const s = String(q).toLowerCase(), hit = (...xs) => xs.some(x => String(x || '').toLowerCase().includes(s));
    return [
      ...m.suppliers.filter(x => hit(x.name, x.id, x.category, x.abn)).map(x => ({ type: 'Supplier', label: x.name, sub: `${x.category} · ${x.terms}`, href: `#/supplier/${x.id}` })),
      ...m.pos.filter(x => hit(x.id, supplier(x.supplierId)?.name, x.jobId)).map(x => ({ type: 'Purchase order', label: x.id, sub: `${supplier(x.supplierId)?.name} · ${x.status}`, href: `#/po/${x.id}` })),
      ...m.quotes.filter(x => hit(x.number, x.title, kit.customer(x.customerId)?.name)).map(x => ({ type: 'Quote', label: `${x.number} v${x.version}`, sub: `${kit.customer(x.customerId)?.name} · ${qState(x)}`, href: `#/quotev/${x.id}` })),
      ...m.bills.filter(x => hit(x.id, x.ref)).map(x => ({ type: 'Bill', label: `${x.id} (${x.ref})`, sub: billState(x), href: '#/bills' })),
      ...m.workOrders.filter(x => hit(x.id, x.jobId, kit.sub(x.subId)?.name)).map(x => ({ type: 'Work order', label: x.id, sub: `${kit.sub(x.subId)?.name} · ${x.status}`, href: '#/sub-work' })),
      ...m.parts.filter(x => hit(x.sku, x.name)).map(x => ({ type: 'Stock item', label: x.name, sub: x.sku, href: '#/stock' })),
      ...(m.ledger?.credits || []).filter(x => hit(x.id, x.invoiceId, x.reason)).map(x => ({ type: 'Credit note', label: x.id, sub: `${x.kind === 'writeoff' ? 'Write-off' : 'Credit'} ${money(x.cents)} on ${x.invoiceId}`, href: `#/invoice/${x.invoiceId}` })),
      ...(m.ledger?.payments || []).filter(x => hit(x.id, x.invoiceId, x.ref)).map(x => ({ type: 'Payment', label: x.id, sub: `${money(x.cents)} on ${x.invoiceId}`, href: `#/invoice/${x.invoiceId}` })),
      ...(m.ledger?.overpays || []).filter(x => hit(x.id, x.fromInvoiceId)).map(x => ({ type: 'Customer credit', label: x.id, sub: `Overpayment ${money(x.cents)} with ${x.fromInvoiceId}`, href: `#/statement/${x.customerId}` })),
      ...(m.sync?.items || []).filter(x => hit(x.key, x.label)).map(x => ({ type: 'Sync', label: x.key, sub: `${x.label} · ${x.status}`, href: '#/sync' })),
    ].slice(0, 20);
  });
}

export default {
  id: 'money',
  nav: [
    { group: 'Money', items: [['quotebook', 'Quotes'], ['pricebook', 'Price book'], ['jobcost', 'Job costing'], ['ar', 'Receivables'], ['cashflow', 'Cash flow (13 weeks)'], ['profit', 'Profit report'], ['reports', 'Reports & analytics'], ['xero', 'Xero sync map'], ['sync', 'Sync & webhooks']], who: 'staff' },
    { group: 'Supply chain', items: [['suppliers', 'Suppliers'], ['pos', 'Purchase orders'], ['stock', 'Racking inventory'], ['bills', 'Bills (3-way match)']], who: 'staff' },
    { group: 'Team & tools', items: [['sub-onboarding', 'Subcontractor onboarding'], ['sub-work', 'Work orders'], ['sub-scorecard', 'Subcontractor scorecard']], who: 'staff' },
  ],
  roleNav: { inspector: [['stock', 'Van stock']], sub: [['sub-work', 'My work orders']] },
  access: { inspector: ['stock', 'jobcost'], sub: ['sub-work'] },
  seed,
  install,
};
