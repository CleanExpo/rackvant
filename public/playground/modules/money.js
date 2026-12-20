// Money & supply chain module ("follow the dollar").
// Every cent traces from a quote, to stock, to a job, to Xero:
//   price book -> quote (GST by country, versions, 30-day expiry) -> job
//   supplier -> purchase order (approve, Xero PO draft) -> goods received (stock by location)
//   stock -> parts used on a job (job cost) ; supplier bill -> 3-way match -> Xero bill
//   subcontractor onboarding -> work order (accept/decline in portal) -> sub bill -> Xero bill + job cost
//   invoices -> AR ageing -> dunning drafts ; everything -> 13-week cash flow, profit by job/customer/region
// Implements kit.api.money: jobCost(jobId), addCost(jobId, {kind, cents, text}), priceBook().
const DAY = 86400000;
const ABN_W = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
export const abnValid = v => { const d = String(v || '').replace(/\s/g, ''); return /^\d{11}$/.test(d) && d.split('').reduce((t, ch, i) => t + (Number(ch) - (i === 0 ? 1 : 0)) * ABN_W[i], 0) % 89 === 0; };
// NZBN is a 13-digit GS1 number (starts 94) with a mod-10 check digit.
export const nzbnValid = v => { const d = String(v || '').replace(/\s/g, ''); if (!/^94\d{11}$/.test(d)) return false; const s = d.slice(0, 12).split('').reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0); return (10 - s % 10) % 10 === Number(d[12]); };
const NZ_REGION = { Auckland: 'AKL', Canterbury: 'CAN', Waikato: 'WKO', Wellington: 'WGN', Otago: 'OTA', 'Bay of Plenty': 'BOP' };
const REGION_OPTIONS = ['AU-NSW', 'AU-ACT', 'AU-VIC', 'AU-QLD', 'AU-SA', 'AU-WA', 'AU-TAS', 'AU-NT', 'NZ-AKL', 'NZ-WKO', 'NZ-BOP', 'NZ-WGN', 'NZ-CAN', 'NZ-OTA'];

function seed(S, now) {
  const d = n => new Date(now + n * DAY).toISOString().slice(0, 10);
  const iso = n => new Date(now + n * DAY).toISOString();
  Object.assign(S.counters, { po: 1004, grn: 2003, bill: 3004, mq: 1004, wo: 506, minv: 306 });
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
  const locations = [{ id: 'WH', name: 'Warehouse · Smithfield NSW' }, { id: 'VAN-1', name: 'Van 1 · Jordan' }, { id: 'VAN-2', name: 'Van 2 · Ana' }];
  const st = (wh, v1, v2) => ({ WH: wh, 'VAN-1': v1, 'VAN-2': v2 });
  const stock = { 'UPR-3000': st(6, 0, 1), 'BEAM-2700': st(14, 2, 2), 'BP-STD': st(5, 3, 1), 'RS-300': st(20, 4, 4), 'ANC-M12': st(18, 12, 8), 'LOCK-BS': st(120, 30, 6), 'PPE-GLV': st(8, 2, 2), 'PPE-HV': st(9, 2, 2) };
  const reorder = { 'UPR-3000': st(4, 1, 1), 'BEAM-2700': st(8, 2, 2), 'BP-STD': st(6, 2, 2), 'RS-300': st(10, 2, 2), 'ANC-M12': st(40, 8, 8), 'LOCK-BS': st(50, 10, 10), 'PPE-GLV': st(6, 2, 2), 'PPE-HV': st(6, 1, 1) };
  const priceBook = [
    { code: 'INSP-BAY', name: 'Racking inspection per bay (AS 4084.2 visual)', cents: 2800, unit: 'bay' },
    { code: 'CALLOUT', name: 'Call-out fee', cents: 18000, unit: 'visit' },
    { code: 'TRAVEL', name: 'Travel beyond 50 km', cents: 110, unit: 'km' },
    { code: 'UPRIGHT', name: 'Upright frame supply and fit', cents: 46500, unit: 'each', sku: 'UPR-3000' },
    { code: 'BEAM', name: 'Beam supply and fit', cents: 31000, unit: 'each', sku: 'BEAM-2700' },
    { code: 'BASEPLATE', name: 'Base plate supply and fit', cents: 12000, unit: 'each', sku: 'BP-STD' },
    { code: 'ROWSPACER', name: 'Row spacer supply and fit', cents: 6500, unit: 'each', sku: 'RS-300' },
    { code: 'LAB-HR', name: 'Labour hour (repair crew)', cents: 11500, unit: 'hour' },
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
    suppliers, parts, locations, stock, reorder, priceBook, pos, receipts, bills, invoices, quotes, subs, workOrders, costs, history,
    invMeta: {}, dunning: [{ invoiceId: 'INV-0291', level: 'polite', at: iso(-100) }, { invoiceId: 'INV-0291', level: 'firm', at: iso(-70) }],
    regionMap: {},
    settings: { openingCents: 4200000, payrollWeekCents: 1456000, payrollNote: '6 staff: wages + 12% super, paid weekly (Payday Super applies from 1 July 2026)' },
    xero: {
      linked: { 'C-001': 'XC-1001', 'C-002': 'XC-1002', 'C-003': 'XC-1003', 'C-004': 'XC-1004', 'SUP-01': 'XC-2001', 'SUP-02': 'XC-2002', 'SUP-03': 'XC-2003', 'SC-01': 'XC-3001', 'SC-02': 'XC-3002', 'SC-03': 'XC-3003', 'SC-04': 'XC-3004', 'INSP-BAY': 'XI-INSP-BAY', 'CALLOUT': 'XI-CALLOUT', 'TRAVEL': 'XI-TRAVEL', 'UPRIGHT': 'XI-UPRIGHT', 'BEAM': 'XI-BEAM', 'BASEPLATE': 'XI-BASEPLATE', 'LAB-HR': 'XI-LAB-HR', 'AU-NSW': 'T-1', 'AU-QLD': 'T-2', 'AU-WA': 'T-3', 'NZ-CAN': 'T-4' },
      log: [{ at: iso(-1), text: 'Nightly sync (simulated): 0 created, 7 invoices refreshed, 1 payment pulled (INV-0289)', ok: true }],
    },
  };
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
  kit.api.money = { jobCost, addCost, priceBook, regionOf };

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
      return { id: j.invoice.id, customerId: j.customerId, siteId: j.siteId, jobId: j.id, text: `${j.type === 'repair' ? 'Repair' : 'Inspection'} ${j.id}`, cents: j.invoice.cents, issued, due: meta.due || kit.addDays(issued, 14), state: j.invoice.state, source: 'CRM' };
    });
    return [...seeded, ...fromJobs].map(i => { const c = kit.customer(i.customerId); const gst = Math.round(i.cents * kit.gstRate(c)); return { ...i, gst, total: i.cents + gst, overdue: -kit.daysUntil(i.due), c }; });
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
    const amt = `${money(inv.total)} ${ccy(inv.c)} (inc GST)`;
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
    kit.send('Outlook', `Overdue reminder (${level})`, inv.c?.contacts?.[0]?.email || inv.c?.name, subj, body, inv.id, 'Draft (not sent)');
    M().dunning.push({ invoiceId: inv.id, level, at: new Date().toISOString() });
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
  kit.on('invoice:drafted', ({ invoice }) => { const m = kit.S.money; if (m && invoice) m.invMeta[invoice.id] ??= { issued: today(), due: kit.addDays(today(), 14) }; });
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
    table(['PO', 'Supplier', 'For job', 'Deliver to', 'Status', 'Received', 'Total ex GST'], M().pos.map(p => `<tr class="click" data-act="nav" data-to="#/po/${p.id}"><td><b>${p.id}</b><br><span class="small muted">${fmtDate(p.createdAt.slice(0, 10))}</span></td><td>${esc(supplier(p.supplierId)?.name)}</td><td>${p.jobId ? esc(p.jobId) : '<span class="muted">stock</span>'}</td><td>${esc(locName(p.deliverTo))}</td><td>${statusTag(p.status)}</td><td>${sum(p.lines, l => l.received)} / ${sum(p.lines, l => l.qty)}</td><td class="num">${money(poTotal(p))}</td></tr>`));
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
      <div class="grid g2 mt"><div class="card"><h3>Goods received</h3><ul class="list">${M().receipts.filter(r => r.poId === p.id).map(r => `<li><span><b>${r.id}</b> into ${esc(locName(r.loc))}<br><span class="small muted">${r.lines.map(l => `${l.qty} × ${esc(part(l.sku)?.name || l.sku)}`).join(', ')}</span></span><span class="small muted">${fmtDate(r.at.slice(0, 10))}</span></li>`).join('') || '<li class="muted">Nothing received yet.</li>'}</ul></div>
      <div class="card"><h3>Supplier bills</h3><ul class="list">${bs.map(b => `<li><a href="#/bills">${b.id} · ${esc(b.ref)}</a>${statusTag(billState(b))}</li>`).join('') || '<li class="muted">No bill yet.</li>'}</ul></div></div>`;
  };
  function newPo(supplierId, lines, deliverTo = 'WH', jobId = null) {
    const p = { id: kit.next('po', 'PO-'), supplierId, jobId, deliverTo, status: 'draft', createdAt: new Date().toISOString(), approvedBy: null, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, costCents: part(l.sku).costCents, received: 0 })) };
    M().pos.unshift(p); return p;
  }
  A['po-new'] = el => modal('New purchase order', field('supplier', 'Supplier', { options: M().suppliers.map(s => [s.id, `${s.name} (${s.category})`]), value: el.dataset.supplier }) + `<div class="row">${field('sku', 'Part', { options: M().parts.map(p => [p.sku, `${p.name} · ${p.sku} · ${money(p.costCents)}`]) })}${field('qty', 'Quantity', { type: 'number', value: 10, attrs: 'min="1"' })}</div>` + field('deliverTo', 'Deliver to', { options: M().locations.map(l => [l.id, l.name]) }), 'Create draft PO', v => {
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
    kit.send('Xero', 'Purchase order draft', s.name, `Purchase order ${p.id}`, body, p.id, 'Draft (not sent)');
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
  V.stock = () => {
    const locs = M().locations, low = lowStock();
    return head(kit.role === 'inspector' ? 'Van stock' : 'Stock by location', 'Warehouse and van stock with reorder points. A cell turns red at or below its reorder point.', (staff() ? btn('stock-reorder', 'Raise POs for low warehouse stock', 'primary') : '') + btn('stock-transfer', 'Transfer stock')) +
      (low.length ? `<div class="gate warn"><b>Low stock: ${low.length} item${low.length > 1 ? 's' : ''}</b><p>${low.map(x => `${esc(x.p.name)} at ${esc(x.l.name)}: ${x.qty} left (reorder at ${x.point})`).join('<br>')}</p></div>` : '<div class="gate"><b>Stock is above every reorder point.</b></div>') +
      table(['Part', 'Supplier', 'Unit cost', ...locs.map(l => esc(l.name)), 'Value'], M().parts.map(p => `<tr><td><b>${esc(p.name)}</b><br><span class="small muted">${p.sku}</span></td><td>${esc(supplier(p.supplierId)?.name)}</td><td class="num">${money(p.costCents)}</td>${locs.map(l => { const q = qtyOf(p.sku, l.id), pt = M().reorder[p.sku]?.[l.id] ?? 0; return `<td class="num" data-cell="${p.sku}|${l.id}">${q} ${pt && q <= pt ? tag('low', 'red') : ''}<br><span class="small muted">reorder ${pt}</span></td>`; }).join('')}<td class="num">${money(p.costCents * sum(locs, l => qtyOf(p.sku, l.id)))}</td></tr>`)) +
      `<p class="small muted mt">Stock on hand is worth ${money(sum(M().parts, p => p.costCents * sum(locs, l => qtyOf(p.sku, l.id))))} at cost (Xero account 630 Inventory).</p>`;
  };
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
      if (pt && qtyOf(v.sku, v.loc) <= pt) { notify('office', `Low stock: ${p.name} at ${locName(v.loc)} (${qtyOf(v.sku, v.loc)} left)`, v.sku); toast(`Recorded. ${p.name} is now low at ${locName(v.loc)}.`); }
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
      `<div class="card mt"><h3>Cost lines</h3>${table(['When', 'Type', 'What', ...(showMoney ? ['Amount'] : [])], [...(showMoney && c.labour ? [`<tr><td>—</td><td>${tag('labour', 'blue')}</td><td>Approved timesheets</td><td class="num">${money(c.labour)}</td></tr>`] : []), ...cs.map(x => `<tr><td>${fmtDate(x.at.slice(0, 10))}</td><td>${tag(x.kind, x.kind === 'parts' ? 'amber' : x.kind === 'subs' ? 'blue' : 'grey')}</td><td>${esc(x.text)}</td>${showMoney ? `<td class="num">${money(x.cents)}</td>` : ''}</tr>`)], 'No costs recorded yet.')}</div>` +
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
    if (b.kind === 'sub') {
      const w = wo(b.woId), s = kit.sub(b.supplierId), j = kit.job(b.jobId);
      kit.send('Xero', 'Bill draft (ACCPAY)', s.name, `Bill ${b.ref} · ${s.name}`, `Supplier bill from ${s.name} (${subRec(s.id).taxId})\nWork order ${w.id} · job ${b.jobId}\nAmount ex GST: ${money(b.cents)}\nGST: ${money(b.gstCents)}\nTotal: ${money(b.cents + b.gstCents)}\nAccount: 320 Subcontractors · Tracking: Region ${regionOf(j?.siteId)}\nDue: ${fmtDate(b.due)}`, b.id, 'Draft (not sent)');
      addCost(b.jobId, { kind: 'subs', cents: b.cents, text: `${s.name} bill ${b.ref} (${w.id})`, billId: b.id });
      if (j) kit.jobAct(j, `Subcontractor bill ${b.ref} approved: ${money(b.cents)} added to job cost`);
    } else {
      const s = supplier(b.supplierId);
      kit.send('Xero', 'Bill draft (ACCPAY)', s.name, `Bill ${b.ref} · ${s.name}`, `${b.poId ? `Matched to ${b.poId} and goods received (3-way match).\n` : 'No PO: approved by owner.\n'}${b.kind === 'supplier' ? b.lines.map(l => `${l.qty} × ${part(l.sku)?.name} @ ${money(l.unitCents)}`).join('\n') : b.text}\nTotal ex GST: ${money(billTotal(b))}\nDue: ${fmtDate(b.due)}`, b.id, 'Draft (not sent)');
    }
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
  const qTotals = q => { const c = kit.customer(q.customerId); const sub = sum(q.lines, l => l.qty * l.cents); const gst = Math.round(sub * kit.gstRate(c)); return { sub, gst, total: sub + gst, rate: gstPct(c), ccy: ccy(c) }; };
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
      `<div class="grid g2"><div class="card" style="grid-column:span 2">${table(['Code', 'Item', 'Qty', 'Unit price', 'Line total ex GST'], q.lines.map((l, i) => `<tr><td><code>${esc(l.code)}</code></td><td>${esc(l.name)}${l.note ? `<br><span class="small muted">${esc(l.note)}</span>` : ''}</td><td class="num">${l.qty} ${esc(l.unit)}</td><td class="num">${money(l.cents)}</td><td class="num">${money(l.qty * l.cents)} ${q.status === 'draft' && staff() ? btn('q-del-line', '✕', 'small', `data-id="${q.id}" data-i="${i}" aria-label="Remove line"`) : ''}</td></tr>`), 'No lines yet. Add items from the price book.')}
        <dl class="kv mt" id="q-totals"><dt>Subtotal ex GST</dt><dd>${money(t.sub)} ${t.ccy}</dd><dt>GST ${t.rate}% (${c?.country === 'NZ' ? 'New Zealand' : 'Australia'})</dt><dd>${money(t.gst)}</dd><dt><b>Total inc GST</b></dt><dd><b>${money(t.total)} ${t.ccy}</b></dd><dt>Valid until</dt><dd>${fmtDate(q.expires)} (30 days${q.sentAt ? ' from sending' : ' from today'})</dd></dl></div></div>
      <div class="card mt"><h3>Versions</h3><ul class="list">${versions.map(v => `<li><a href="#/quotev/${v.id}">${v.number} v${v.version}</a><span>${money(qTotals(v).total)} ${statusTag(qState(v))}</span></li>`).join('')}</ul>${q.jobId ? `<p class="small">Accepted: job <a href="#/job/${q.jobId}">${q.jobId}</a></p>` : ''}</div>`;
  };
  A['q-new'] = () => modal('New quote', field('site', 'Customer and site', { options: kit.S.sites.map(s => [s.id, `${kit.customer(s.customerId)?.name} · ${s.name} (${s.country})`]) }) + field('title', 'Title', { value: 'Racking inspection' }), 'Create draft', v => {
    staffOnly(); const s = kit.site(v.site);
    const n = kit.next('mq', 'Q-');
    const q = { id: `${n}-v1`, number: n, version: 1, customerId: s.customerId, siteId: s.id, title: v.title.trim() || 'Quote', lines: [], status: 'draft', createdAt: new Date().toISOString(), sentAt: null, expires: kit.addDays(today(), 30) };
    M().quotes.push(q); kit.log(`Quote ${n} v1 drafted for ${kit.customer(s.customerId)?.name}`, q.id); location.hash = `#/quotev/${q.id}`;
  });
  A['q-line'] = el => modal('Add from price book', field('code', 'Item', { options: M().priceBook.map(p => [p.code, `${p.name} · ${money(p.cents)} per ${p.unit}`]) }) + field('qty', 'Quantity', { type: 'number', value: 1, attrs: 'min="1" step="1"' }) + field('note', 'Note on the line (optional)', { required: false }), 'Add line', v => {
    staffOnly(); const q = quote(el.dataset.id); rule(q.status === 'draft', 'Only draft quotes can change. Revise to make a new version.');
    const n = Number(v.qty); rule(Number.isInteger(n) && n > 0, 'Quantity must be a whole number above zero.');
    const p = M().priceBook.find(x => x.code === v.code);
    q.lines.push({ code: p.code, name: p.name, unit: p.unit, qty: n, cents: p.cents, note: v.note || '' });
  });
  A['q-del-line'] = el => wrap(() => { const q = quote(el.dataset.id); rule(q.status === 'draft', 'Only draft quotes can change.'); q.lines.splice(Number(el.dataset.i), 1); });
  A['q-send'] = el => wrap(() => {
    staffOnly(); const q = quote(el.dataset.id), c = kit.customer(q.customerId), t = qTotals(q);
    rule(q.status === 'draft', 'Already sent.'); rule(q.lines.length, 'Add at least one line before sending.');
    q.status = 'sent'; q.sentAt = new Date().toISOString(); q.expires = kit.addDays(today(), 30);
    const body = `QUOTE ${q.number} v${q.version} · ${q.title}\nTo: ${c.name} (${c.country === 'NZ' ? `NZBN ${c.nzbn || 'not recorded'}` : `ABN ${c.abn || 'not recorded'}`})\n\n${q.lines.map(l => `${l.code} ${l.name}: ${l.qty} ${l.unit} × ${money(l.cents)} = ${money(l.qty * l.cents)}`).join('\n')}\n\nSubtotal ex GST: ${money(t.sub)}\nGST ${t.rate}%: ${money(t.gst)}\nTotal inc GST: ${money(t.total)} ${t.ccy}\nValid until ${fmtDate(q.expires)}`;
    kit.send('Xero', 'Quote draft', c.name, `Quote ${q.number} v${q.version}`, body, q.id, 'Draft (not sent)');
    kit.send('Outlook', 'Email draft', c.contacts[0]?.email || c.name, `Your RACKVANT quote ${q.number}`, `Hi ${c.contacts[0]?.name || ''},\n\nYour quote for ${q.title.toLowerCase()} is attached: ${money(t.total)} ${t.ccy} including GST, valid until ${fmtDate(q.expires)}.\n\nKind regards,\nRACKVANT`, q.id, 'Draft (not sent)');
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
    const repairish = q.lines.some(l => ['UPRIGHT', 'BEAM', 'BASEPLATE', 'ROWSPACER', 'LAB-HR'].includes(l.code));
    const lines = q.lines.map(l => ({ text: `${l.name} × ${l.qty}`, cents: l.qty * l.cents }));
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
    table(['Code', 'Item', 'Unit', 'Sell price ex GST', 'Stock part', ''], M().priceBook.map(p => `<tr><td><code>${p.code}</code></td><td>${esc(p.name)}</td><td>${esc(p.unit)}</td><td class="num">${money(p.cents)}</td><td>${p.sku ? `${esc(part(p.sku)?.name)} <span class="small muted">cost ${money(part(p.sku)?.costCents)}</span>` : '—'}</td><td>${staff() ? btn('pb-edit', 'Edit price', 'small', `data-code="${p.code}"`) : ''}</td></tr>`));
  A['pb-edit'] = el => { const p = M().priceBook.find(x => x.code === el.dataset.code); modal(`Price for ${p.code}`, field('price', `${p.name} ex GST ($ per ${p.unit})`, { type: 'number', value: (p.cents / 100).toFixed(2), attrs: 'min="0.01" step="0.01"' }), 'Save', v => { staffOnly(); rule(Number(v.price) > 0, 'Enter a price.'); p.cents = cents(v.price); kit.log(`Price book: ${p.code} now ${money(p.cents)}`); }); };

  // ===== AR ageing (FIN-02) & dunning (FIN-03) =====
  V.ar = () => {
    const inv = arInvoices().sort((a, b) => b.overdue - a.overdue);
    const totals = BUCKETS.map(([label, f]) => ({ label, list: inv.filter(f) }));
    const overdue = inv.filter(i => i.overdue > 0);
    return head('Receivables (AR ageing)', 'Unpaid Xero invoices by days past due. Reminders are drafted in Outlook (polite, then firm, then final) for a person to review and send.', staff() ? btn('dun-all', `Draft reminders for overdue (${overdue.length})`, 'primary') : '') +
      `<div class="grid g4" style="grid-template-columns:repeat(5,1fr)">${totals.map(t => `<div class="card kpi" data-bucket="${esc(t.label)}"><span>${t.label}</span><b>${money(sum(t.list, i => i.total))}</b><small>${t.list.length} invoice${t.list.length === 1 ? '' : 's'}</small></div>`).join('')}</div>` +
      `<div class="card mt">${table(['Invoice', 'Customer', 'Issued', 'Due', 'Days overdue', 'Total inc GST', 'Last reminder', ''], inv.map(i => { const ld = lastDun(i.id); return `<tr data-inv="${i.id}"><td><b>${i.id}</b><br><span class="small muted">${esc(i.text)} · ${i.source}</span></td><td>${esc(i.c?.name)}<br><span class="small muted">${esc(regionOf(i.siteId))}</span></td><td>${fmtDate(i.issued)}</td><td>${fmtDate(i.due)}</td><td>${i.overdue > 0 ? tag(`${i.overdue} d`, i.overdue > 60 ? 'red' : i.overdue > 30 ? 'amber' : 'blue') : tag('not due', 'green')}</td><td class="num">${money(i.total)} ${ccy(i.c)}</td><td>${ld ? `${esc(ld.level)} · ${fmtDate(ld.at.slice(0, 10))}` : '—'}</td><td>${staff() && i.overdue > 0 ? btn('dun-draft', `Draft ${dunLevel(i)} reminder`, 'small', `data-id="${i.id}"`) : ''}${staff() && i.source === 'Xero' ? btn('inv-paid', 'Simulate payment', 'small', `data-id="${i.id}"`) : ''}</td></tr>`; }), 'No unpaid invoices.')}</div>
      <p class="small muted mt">Total owed ${money(sum(inv, i => i.total))} inc GST, of which ${money(sum(overdue, i => i.total))} is overdue.</p>`;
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
  A['inv-paid'] = el => wrap(() => { staffOnly(); const i = M().invoices.find(x => x.id === el.dataset.id); i.state = 'PAID'; i.paidAt = today(); kit.log(`Xero: ${i.id} paid (simulated)`, i.id); });

  // ===== Xero sync map (FIN-04) =====
  const xeroContacts = () => [
    ...kit.S.customers.map(c => ({ key: c.id, name: c.name, type: 'Customer', tax: c.country === 'NZ' ? `NZBN ${c.nzbn || '—'}` : `ABN ${c.abn || '—'}` })),
    ...M().suppliers.map(s => ({ key: s.id, name: s.name, type: 'Supplier', tax: `ABN ${s.abn}` })),
    ...kit.S.subcontractors.map(s => ({ key: s.id, name: s.name, type: 'Supplier (subcontractor)', tax: subRec(s.id).taxId || '—' })),
  ];
  const ACCOUNTS = [['200', 'Sales', 'Revenue', 'Invoices and quotes (GST on Income)'], ['310', 'Cost of goods sold', 'Direct costs', 'Parts used on jobs'], ['320', 'Subcontractors', 'Direct costs', 'Subcontractor bills'], ['630', 'Inventory', 'Current asset', 'Purchase orders and goods received'], ['449', 'Motor vehicle expenses', 'Expense', 'Vehicle bills'], ['477', 'Wages and salaries', 'Expense', 'Xero Payroll'], ['478', 'Superannuation', 'Expense', 'Super guarantee 12%'], ['820', 'GST', 'Liability', 'BAS (AU) / GST return (NZ)']];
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
      <div class="card"><h3>Items</h3>${table(['Price book', 'Xero item code', 'Sales account', 'Tax rate', 'Xero'], M().priceBook.map(p => `<tr><td>${esc(p.name)}</td><td><code>${p.code}</code></td><td>200 Sales</td><td class="small">GST on Income 10% (AU) · 15% GST on Income (NZ)</td><td>${L[p.code] ? tag('linked', 'green') : tag('will create', 'amber')}</td></tr>`))}
      <h3 class="mt">Tracking category: Region</h3>${table(['Option', 'Sites', 'Xero'], REGION_OPTIONS.filter(r => regionsInUse().includes(r) || L[r]).map(r => `<tr><td><b>${r}</b></td><td class="small">${kit.S.sites.filter(s => regionOf(s.id) === r).map(s => esc(s.name)).join(', ') || '—'}</td><td>${L[r] ? tag('option exists', 'green') : tag('will create', 'amber')}</td></tr>`))}</div></div>
      <div class="card mt"><h3>Chart of accounts used</h3>${table(['Code', 'Account', 'Type', 'Used for'], ACCOUNTS.map(a => `<tr><td><code>${a[0]}</code></td><td>${a[1]}</td><td>${a[2]}</td><td>${a[3]}</td></tr>`))}<p class="small muted">Australian customers and suppliers sync to the RACKVANT Pty Ltd (AU) organisation; New Zealand ones to the NZ organisation, with NZ GST at 15%.</p></div>
      <div class="card mt"><h3>Sync log</h3><ul class="list feed" id="xero-log">${M().xero.log.map(l => `<li>${l.ok ? '✓' : '✗'} ${esc(l.text)}<time>${kit.fmtDateTime(l.at)} · ${esc(l.by || 'Scheduled')}</time></li>`).join('')}</ul></div>`;
  };
  A['xero-region'] = el => { const s = kit.site(el.dataset.id); modal(`Region for ${s.name}`, field('region', 'Xero tracking option', { options: REGION_OPTIONS.filter(r => r.startsWith(s.country)) }), 'Save', v => { staffOnly(); M().regionMap[s.id] = v.region; kit.log(`${s.name} mapped to region ${v.region}`); }); };
  A['xero-sync'] = () => wrap(() => {
    staffOnly(); const L = M().xero.linked, pend = pendingSync();
    let k = Object.keys(L).length;
    pend.contacts.forEach(c => { L[c.key] = `XC-${9000 + ++k}`; });
    pend.items.forEach(p => { L[p.code] = `XI-${p.code}`; });
    pend.regions.forEach(r => { L[r] = `T-${++k}`; });
    const drafts = kit.S.outbox.filter(o => o.channel === 'Xero' && /Draft/.test(o.status)).length;
    const text = `Sync (simulated): created ${pend.contacts.length} contact(s)${pend.contacts.length ? ` (${pend.contacts.map(c => c.name).join(', ')})` : ''}, ${pend.items.length} item(s), ${pend.regions.length} Region option(s); ${drafts} draft document(s) queued; ${pend.unmapped.length} site(s) still unmapped`;
    M().xero.log.unshift({ at: new Date().toISOString(), text, ok: !pend.unmapped.length, by: kit.who().label });
    kit.send('Xero', 'Sync (simulated)', 'Xero organisation', 'CRM ⇄ Xero sync', text, 'xero', 'Simulated');
    kit.log(text); toast('Sync complete (simulated). See the sync log.');
  });

  // ===== 13-week cash flow (FIN-05) =====
  function cashflow() {
    const t = today(); const dow = (new Date(t + 'T00:00').getDay() + 6) % 7; const start = kit.addDays(t, -dow);
    const weeks = Array.from({ length: 13 }, (_, i) => ({ start: kit.addDays(start, i * 7), inn: 0, bills: 0, payroll: M().settings.payrollWeekCents, gst: 0, items: [] }));
    const wk = d => { const i = Math.floor((new Date(d + 'T00:00') - new Date(start + 'T00:00')) / (7 * DAY)); return weeks[Math.max(0, i)] && i < 13 ? weeks[Math.max(0, i)] : null; };
    for (const i of arInvoices()) { const d = i.due < t ? t : i.due; const w = wk(d); if (w) { w.inn += i.total; w.items.push(`In: ${i.id} ${i.c?.name} ${money(i.total)}${i.overdue > 0 ? ' (overdue, assumed this week)' : ''}`); } }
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
      return `<div class="card" style="margin-bottom:12px" data-wo="${w.id}"><div class="between"><div><b>${w.id}</b> · ${j ? (sid ? esc(j.id) : `<a href="#/job/${j.id}">${j.id}</a>`) : esc(w.jobId)} · ${esc(j ? kit.site(j.siteId)?.name : 'earlier job')}${sid ? '' : ` · ${esc(s?.name)}`}<br><span class="small muted">Due ${fmtDate(w.due)} · work order value ${money(w.valueCents)} ex GST${w.completedAt ? ` · completed ${fmtDate(w.completedAt.slice(0, 10))}` : ''}${w.rating ? ` · rated ${w.rating}/5` : ''}${w.callbacks ? ` · ${w.callbacks} callback(s)` : ''}</span></div><div>${statusTag(w.status)} ${b ? tag(`bill ${b.ref}: ${billState(b)}`, b.status === 'approved' ? 'green' : 'amber') : ''}</div></div>${w.status !== 'completed' || j ? `<ul class="small" style="margin:8px 0">${w.scope.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${w.declineReason ? `<p class="small">Declined: ${esc(w.declineReason)}</p>` : ''}<div class="actions">${a.join('')}</div></div>`;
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
    const onTime = done.filter(w => w.completedAt && w.completedAt.slice(0, 10) <= w.due).length;
    const rated = done.filter(w => w.rating);
    return { total: ws.length, done: done.length, declined: ws.filter(w => w.status === 'declined').length, onTimePct: done.length ? Math.round(onTime / done.length * 100) : null, callbacks: sum(done, w => w.callbacks || 0), rating: rated.length ? Math.round(sum(rated, w => w.rating) / rated.length * 10) / 10 : null };
  }
  V['sub-scorecard'] = () => head('Subcontractor scorecard', 'On-time completion against the work-order due date, callbacks (rework) and our rating of each job.', '<a class="btn" href="#/sub-work">Work orders</a>', '<a href="#/subcontractors">Subcontractors</a> /') +
    table(['Subcontractor', 'Status', 'Work orders', 'Completed', 'On time', 'Callbacks', 'Declined', 'Rating'], kit.S.subcontractors.map(s => { const c = scorecard(s.id), st = subStatus(s); return `<tr data-sub="${s.id}"><td><b>${esc(s.name)}</b><br><span class="small muted">${esc(s.regions)}</span></td><td>${statusTag(st === 'ready' ? 'pending' : st)}</td><td class="num">${c.total}</td><td class="num">${c.done}</td><td class="num" data-k="ontime">${c.onTimePct == null ? '—' : `${c.onTimePct}%`} ${c.onTimePct != null ? tag(c.onTimePct >= 90 ? 'good' : c.onTimePct >= 70 ? 'watch' : 'poor', c.onTimePct >= 90 ? 'green' : c.onTimePct >= 70 ? 'amber' : 'red') : ''}</td><td class="num" data-k="callbacks">${c.callbacks}</td><td class="num">${c.declined}</td><td class="num" data-k="rating">${c.rating == null ? '—' : `${c.rating} / 5`}</td></tr>`; }));

  // ---------- dashboard card ----------
  kit.DASH.push(() => {
    if (!staff() || !kit.S.money) return '';
    const ar = arInvoices(), od = ar.filter(i => i.overdue > 0), low = lowStock();
    const cf = cashflow(), lowWeek = cf.reduce((m, w) => (w.close < m.close ? w : m), cf[0]);
    const hold = M().bills.filter(b => billState(b) === 'on hold').length, poWait = M().pos.filter(p => p.status === 'draft').length;
    const expired = M().quotes.filter(q => qState(q) === 'expired').length;
    return `<div class="card" id="mm-dash"><h3>Money & stock <small>follow the dollar</small></h3><ul class="list">
      <li><a href="#/ar">Overdue receivables</a><b>${money(sum(od, i => i.total))}</b></li>
      <li><a href="#/stock">Low-stock alerts</a>${tag(String(low.length), low.length ? 'red' : 'green')}</li>
      <li><a href="#/pos">Draft POs to approve</a><b>${poWait}</b></li>
      <li><a href="#/bills">Bills on hold (3-way match)</a>${tag(String(hold), hold ? 'amber' : 'green')}</li>
      <li><a href="#/quotebook">Expired quotes</a>${tag(String(expired), expired ? 'red' : 'green')}</li>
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
    ].slice(0, 20);
  });
}

export default {
  id: 'money',
  nav: [
    { group: 'Money', items: [['quotebook', 'Quotes'], ['pricebook', 'Price book'], ['jobcost', 'Job costing'], ['ar', 'Receivables'], ['cashflow', 'Cash flow (13 weeks)'], ['profit', 'Profit report'], ['xero', 'Xero sync map']], who: 'staff' },
    { group: 'Supply chain', items: [['suppliers', 'Suppliers'], ['pos', 'Purchase orders'], ['stock', 'Stock by location'], ['bills', 'Bills (3-way match)']], who: 'staff' },
    { group: 'Team & tools', items: [['sub-onboarding', 'Subcontractor onboarding'], ['sub-work', 'Work orders'], ['sub-scorecard', 'Subcontractor scorecard']], who: 'staff' },
  ],
  roleNav: { inspector: [['stock', 'Van stock']], sub: [['sub-work', 'My work orders']] },
  access: { inspector: ['stock', 'jobcost'], sub: ['sub-work'] },
  seed,
  install,
};
