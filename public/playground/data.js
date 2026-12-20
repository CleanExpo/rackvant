// Sample data for the RACKVANT CRM playground. Every business, person and number here is made up.
const DAY = 86400000;
const iso = d => new Date(d).toISOString();
// The calendar date on the person's own clock. The UTC text of a time is still yesterday until 10 am in Brisbane.
export const localDay = v => { const d = new Date(typeof v === 'string' && v.length === 10 ? `${v}T00:00` : v); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dateOnly = localDay;

const manufacturers = ['Dexion', 'Colby', 'Apex', 'Schaefer', 'Unknown'];

function makeAssets(siteId, code, runs, baysPerRun, seed) {
  const assets = [];
  let n = seed;
  for (let r = 1; r <= runs; r++) {
    for (let b = 1; b <= baysPerRun; b++) {
      n = (n * 9301 + 49297) % 233280;
      const id = `RV-${code}-R${String(r).padStart(2, '0')}-B${String(b).padStart(2, '0')}`;
      assets.push({
        id, siteId, run: `Run ${String.fromCharCode(64 + r)}`, bay: b, levels: 3 + (n % 3),
        manufacturer: manufacturers[(r + seed) % manufacturers.length], ratedLoad: `${[1000, 1500, 2000, 2500][n % 4]} kg per level`,
        beam: ['Box beam', 'Step beam'][n % 2], status: 'green', history: [],
      });
    }
  }
  return assets;
}

export function seed(now = Date.now()) {
  const customers = [
    { id: 'C-001', name: 'Harbourline Logistics Pty Ltd', abn: '51 824 753 556', country: 'AU', industry: '3PL warehousing', contacts: [{ name: 'Priya Natarajan', role: 'WHS lead', email: 'priya@harbourline.example', phone: '0400 111 201' }, { name: 'Tom Briggs', role: 'Operations manager', email: 'tom@harbourline.example', phone: '0400 111 202' }] },
    { id: 'C-002', name: 'Southern Cold Stores Ltd', abn: '', country: 'NZ', nzbn: '9429041234567', industry: 'Cold storage', contacts: [{ name: 'Aroha Wiremu', role: 'Site manager', email: 'aroha@southerncold.example', phone: '021 555 0101' }] },
    { id: 'C-003', name: 'Banksia Hardware Distribution', abn: '33 051 775 556', country: 'AU', industry: 'Retail distribution', contacts: [{ name: 'Mick Lawson', role: 'DC manager', email: 'mick@banksiahw.example', phone: '0400 222 301' }] },
    { id: 'C-004', name: 'Outback Pharma Supplies', abn: '83 914 571 673', country: 'AU', industry: 'Pharmaceutical wholesale', contacts: [{ name: 'Dr Helen Cho', role: 'Quality & WHS', email: 'helen@outbackpharma.example', phone: '0400 333 401' }] },
    { id: 'C-005', name: 'Kiwi Build Supplies', abn: '', country: 'NZ', nzbn: '9429047654321', industry: 'Building merchants', contacts: [{ name: 'Sam Te Ao', role: 'Branch manager', email: 'sam@kiwibuild.example', phone: '022 555 0202' }] },
  ];
  const sites = [
    { id: 'S-001', customerId: 'C-001', name: 'Port Botany DC', address: '12 Example Rd, Port Botany NSW 2036', region: 'NSW', country: 'AU', code: 'PBT1', runs: 4, bays: 8, last: now - 340 * DAY },
    { id: 'S-002', customerId: 'C-001', name: 'Eastern Creek overflow', address: '88 Sample Dr, Eastern Creek NSW 2766', region: 'NSW', country: 'AU', code: 'ECK1', runs: 3, bays: 6, last: now - 200 * DAY },
    { id: 'S-003', customerId: 'C-002', name: 'Christchurch freezer store', address: '5 Demo Lane, Hornby, Christchurch 8042', region: 'Canterbury', country: 'NZ', code: 'CHC1', runs: 3, bays: 6, last: now - 390 * DAY },
    { id: 'S-004', customerId: 'C-003', name: 'Brisbane south DC', address: '201 Fictional St, Larapinta QLD 4110', region: 'QLD', country: 'AU', code: 'BNE1', runs: 5, bays: 8, last: now - 120 * DAY },
    { id: 'S-005', customerId: 'C-004', name: 'Perth airport warehouse', address: '9 Placeholder Ave, Perth Airport WA 6105', region: 'WA', country: 'AU', code: 'PER1', runs: 2, bays: 6, last: null },
    { id: 'S-006', customerId: 'C-005', name: 'Hamilton yard store', address: '44 Test Rd, Te Rapa, Hamilton 3200', region: 'Waikato', country: 'NZ', code: 'HLZ1', runs: 2, bays: 5, last: now - 300 * DAY },
  ].map((s, i) => ({
    id: s.id, customerId: s.customerId, name: s.name, address: s.address, region: s.region, country: s.country, code: s.code,
    lastInspected: s.last ? dateOnly(s.last) : null, nextDue: s.last ? dateOnly(s.last + 365 * DAY) : dateOnly(now + 21 * DAY),
    _gen: [s.code, s.runs, s.bays, 7 + i * 13],
  }));
  const assets = sites.flatMap(s => { const [code, runs, bays, sd] = s._gen; delete s._gen; return makeAssets(s.id, code, runs, bays, sd); });
  const setStatus = (id, status, note) => { const a = assets.find(x => x.id === id); if (a) { a.status = status; a.history.push({ at: dateOnly(now - 200 * DAY), status, note }); } };
  setStatus('RV-ECK1-R01-B03', 'amber', 'Upright dent at forklift height, 2nd inspection 2026');
  setStatus('RV-ECK1-R02-B05', 'red', 'Beam connector lock missing, bay offloaded');
  setStatus('RV-BNE1-R03-B02', 'amber', 'Base plate anchor loose');

  const subcontractors = [
    { id: 'SC-01', name: 'Steelfix Racking Repairs', trade: 'Racking repair & install', regions: 'NSW, ACT', insuranceExpiry: dateOnly(now + 160 * DAY), competence: 'SEMA-trained installers (sample)', rating: 4.8, active: true },
    { id: 'SC-02', name: 'Queensland Rack Services', trade: 'Racking repair', regions: 'QLD', insuranceExpiry: dateOnly(now + 18 * DAY), competence: 'Licensed rigger + EWP tickets (sample)', rating: 4.5, active: true },
    { id: 'SC-03', name: 'Southern Alps Storage NZ', trade: 'Racking install & seismic restraint (engineer-led)', regions: 'Canterbury, Otago', insuranceExpiry: dateOnly(now - 9 * DAY), competence: 'Insurance certificate expired', rating: 4.2, active: true },
    { id: 'SC-04', name: 'WestRack Installations', trade: 'Racking install', regions: 'WA', insuranceExpiry: dateOnly(now + 300 * DAY), competence: 'Installers + forklift licences (sample)', rating: 4.6, active: true },
  ];

  const leads = [
    { id: 'L-1001', name: 'Grace Fulton', email: 'grace@freshfoodco.example', company: 'Fresh Food Co', phone: '0400 444 501', location: 'Dandenong VIC 3175, Australia', service: 'Racking inspection', size: 'About 120 bays', timing: 'Within 4 weeks', message: 'Forklift hit an upright last week. Need an inspection and likely repairs.', source: 'Website', stage: 'new', createdAt: iso(now - 0.2 * DAY) },
    { id: 'L-1002', name: 'Ben Hollis', email: 'ben@pacificparts.example', company: 'Pacific Parts NZ', phone: '021 555 0303', location: 'Auckland 2022, New Zealand', service: 'Warehouse racking audit', size: '3 sites', timing: 'Next quarter', message: 'Annual inspection across three sites. Want one provider.', source: 'Website', stage: 'contacted', createdAt: iso(now - 3 * DAY) },
    { id: 'L-1003', name: 'Lena Ortiz', email: 'lena@sunbelt.example', company: 'Sunbelt Beverages', phone: '0400 444 503', location: 'Townsville QLD 4810, Australia', service: 'Inspection records and reporting', size: 'Not sure', timing: 'Not urgent', message: 'Our last inspector left no records. Need a fresh register.', source: 'Phone', stage: 'quoted', createdAt: iso(now - 9 * DAY), quoteCents: 185000 },
    { id: 'L-1004', name: 'Kofi Mensah', email: 'kofi@metrofurn.example', company: 'Metro Furniture Group', phone: '0400 444 504', location: 'Adelaide SA 5000, Australia', service: 'Racking inspection', size: '60 bays', timing: 'Within 2 weeks', message: 'Insurer asked for a current inspection report.', source: 'Referral', stage: 'new', createdAt: iso(now - 1.5 * DAY) },
    { id: 'L-1005', name: 'Rachel Kim', email: 'rachel@cityarchive.example', company: 'City Archive Storage', phone: '0400 444 505', location: 'Canberra ACT 2600, Australia', service: 'Not sure — help define the scope', size: 'Shelving + 30 pallet bays', timing: 'Not urgent', message: 'Mixed shelving and racking. Is that in scope?', source: 'Website', stage: 'lost', createdAt: iso(now - 30 * DAY), lostReason: 'Mostly shelving; outside scope' },
  ];

  const ev = (offsetDays, text, by = 'Sample data') => ({ at: iso(now + offsetDays * DAY), text, by });

  const photo = '/images/steel-640.webp';
  const jobs = [
    {
      id: 'J-2001', type: 'inspection', title: 'Annual racking inspection', customerId: 'C-003', siteId: 'S-004', stage: 'enquiry', inspector: 'Jordan (inspector)',
      quote: null, booking: null, acknowledgement: null, findings: [], approval: null, invoice: null, activity: [ev(-2, 'Job created from phone enquiry')],
    },
    {
      id: 'J-2002', type: 'inspection', title: 'Annual racking inspection', customerId: 'C-001', siteId: 'S-001', stage: 'booked', inspector: 'Jordan (inspector)',
      quote: { id: 'XQ-0412', lines: [{ text: 'Visual racking inspection, 32 bays', cents: 96000 }, { text: 'Travel and report', cents: 24000 }], state: 'ACCEPTED' },
      booking: { at: dateOnly(now + 1 * DAY) + 'T08:00', calendarId: 'OUT-CAL-0231' },
      acknowledgement: { reply: 'Aisles B and C will be cleared from 7:30. Forklift traffic paused in Run D until 10:00.', at: iso(now - 1 * DAY) },
      findings: [
        { id: 'F-1', assetId: 'RV-PBT1-R01-B02', risk: 'green', description: 'Minor scuffing to upright paint, within tolerance', photo, notice: null },
        { id: 'F-2', assetId: 'RV-PBT1-R02-B06', risk: 'amber', description: 'Front upright dented 9 mm at 400 mm height', photo: null, notice: null },
      ],
      approval: null, invoice: null, activity: [ev(-6, 'Quote XQ-0412 accepted'), ev(-5, 'Booked for tomorrow 8:00'), ev(-1, 'Site reply recorded')],
    },
    {
      id: 'J-2003', type: 'inspection', title: 'Annual racking inspection', customerId: 'C-002', siteId: 'S-003', stage: 'review', inspector: 'Ana (inspector)',
      quote: { id: 'XQ-0409', lines: [{ text: 'Visual racking inspection, 18 bays, freezer PPE', cents: 82000 }], state: 'ACCEPTED' },
      booking: { at: dateOnly(now - 2 * DAY) + 'T07:00', calendarId: 'OUT-CAL-0228' },
      acknowledgement: { reply: 'Freezer access from 7:00 with escort. Max 40 minutes per entry.', at: iso(now - 4 * DAY) },
      findings: [
        { id: 'F-3', assetId: 'RV-CHC1-R01-B01', risk: 'green', description: 'All components within tolerance', photo, notice: null },
        { id: 'F-4', assetId: 'RV-CHC1-R02-B04', risk: 'red', description: 'Beam deflection visible under load; safety lock missing', photo, notice: { at: iso(now - 2 * DAY), text: 'Called Aroha on site; bay offloaded and isolated at 9:40.' } },
        { id: 'F-5', assetId: 'RV-CHC1-R03-B02', risk: 'amber', description: 'Base plate bent, anchor intact', photo, notice: null },
      ],
      approval: null, invoice: null, activity: [ev(-2, 'Inspection completed on site'), ev(-2, 'Red finding: client contacted'), ev(-1, 'Report submitted for review')],
    },
    {
      id: 'J-2004', type: 'inspection', title: 'Annual racking inspection', customerId: 'C-001', siteId: 'S-002', stage: 'invoiced', inspector: 'Jordan (inspector)',
      quote: { id: 'XQ-0388', lines: [{ text: 'Visual racking inspection, 18 bays', cents: 68000 }], state: 'ACCEPTED' },
      booking: { at: dateOnly(now - 200 * DAY) + 'T09:00', calendarId: 'OUT-CAL-0102' },
      acknowledgement: { reply: 'Site cleared.', at: iso(now - 201 * DAY) },
      findings: [
        { id: 'F-6', assetId: 'RV-ECK1-R01-B03', risk: 'amber', description: 'Upright dent at forklift height', photo, notice: null, action: 'open' },
        { id: 'F-7', assetId: 'RV-ECK1-R02-B05', risk: 'red', description: 'Beam connector lock missing', photo, notice: { at: iso(now - 200 * DAY), text: 'Told Tom on site; bay offloaded.' }, action: 'open' },
      ],
      approval: { by: 'Mario (owner)', at: iso(now - 199 * DAY) }, invoice: { id: 'XI-0377', cents: 68000, state: 'PAID' }, activity: [ev(-199, 'Report approved'), ev(-198, 'Invoice XI-0377 drafted'), ev(-180, 'Xero: invoice paid')],
    },
  ];

  const outbox = [
    { id: 'OB-1', channel: 'Xero', kind: 'Quote draft', to: 'Harbourline Logistics Pty Ltd', subject: 'Quote XQ-0412', body: 'Visual racking inspection, 32 bays: $960.00\nTravel and report: $240.00\nTotal ex GST: $1,200.00', ref: 'J-2002', at: iso(now - 7 * DAY), status: 'Accepted by customer' },
    { id: 'OB-2', channel: 'Outlook', kind: 'Calendar event', to: 'Shared inspections calendar', subject: 'Inspection: Port Botany DC', body: 'Inspector: Jordan\nArrive 8:00', ref: 'J-2002', at: iso(now - 5 * DAY), status: 'Simulated' },
    { id: 'OB-3', channel: 'Slack', kind: 'Channel post', to: '#inspections', subject: 'J-2003 ready for review', body: 'Ana submitted the Christchurch freezer store report. 1 red, 1 amber.', ref: 'J-2003', at: iso(now - 1 * DAY), status: 'Simulated' },
  ];

  const events = [
    ev(-0.2, 'New website enquiry from Fresh Food Co', 'Website'),
    ev(-1, 'J-2003 report submitted for review', 'Ana (inspector)'),
    ev(-1, 'Site reply recorded for J-2002', 'Office'),
    ev(-3, 'Lead Pacific Parts NZ marked contacted', 'Office'),
  ];

  return { version: 1, createdAt: iso(now), customers, sites, assets, subcontractors, leads, jobs, outbox, events, counters: { lead: 1006, job: 2005, quote: 420, invoice: 380, outbox: 4, customer: 6, site: 7 } };
}
