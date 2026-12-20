// Contract tests: drive the Xero client and mappers against the strict mock (node --test integrations/test/*.test.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startXeroMock } from '../xero/mock-server.mjs';
import { XeroClient, MemoryTokenStore, XeroError, isDemoOrganisation } from '../xero/client.mjs';
import { toXeroInvoice, toXeroPayment, toXeroCreditNote, toXeroAllocation, toXeroOverpayment, toXeroWriteOff, toXeroInvoiceStatus, toCents } from '../xero/mappers.mjs';
import { validateInvoice } from '../xero/validate.mjs';

let m;
const slept = [];
const client = (over = {}) => new XeroClient({ clientId: m.clientId, clientSecret: m.clientSecret, tokenStore: new MemoryTokenStore({ refresh_token: over.rt || m.refreshToken, access_token: null, expires_at: 0 }), apiUrl: m.url, identityUrl: m.url, sleep: async ms => { slept.push(ms); }, ...over });
let x; // shared, connected client
const day = '2026-12-20', due = '2027-01-03';
const contact = { name: 'Harbourline Logistics (test)' };
const inv = (number, lines, extra = {}) => toXeroInvoice({ number, contact, date: day, dueDate: due, currency: 'AUD', status: 'AUTHORISED', region: 'AU-NSW', lines, ...extra });
const L = (text, qty, unitCents, taxCode = 'OUTPUT', code) => ({ text, qty, unitCents, ex: qty * unitCents, taxCode, code });

before(async () => {
  m = await startXeroMock({ org: { Name: 'Demo Company (AU)' } });
  x = client();
  await x.selectTenant();
});
after(() => m.close());

test('OAuth: authorize URL, refresh-token rotation and tenant selection via GET /connections', async () => {
  const { url, state } = XeroClient.authorizeUrl({ clientId: 'abc', redirectUri: 'https://crm.example/xero/callback' });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://login.xero.com/identity/connect/authorize');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.match(u.searchParams.get('scope'), /offline_access/);
  assert.equal(u.searchParams.get('state'), state);
  // The shared client already refreshed once: the original refresh token is now spent (rotation).
  assert.ok(m.state.used.has(m.refreshToken));
  const stale = client({ rt: m.refreshToken });
  await assert.rejects(stale.connections(), e => e instanceof XeroError && /invalid_grant/.test(e.message));
  const stored = await x.tokenStore.get();
  assert.notEqual(stored.refresh_token, m.refreshToken, 'rotated refresh token was stored');
  assert.equal(x.tenantId, m.tenantId);
  assert.equal(x.tenantName, 'Demo Company (AU)');
  // A call without the Xero-Tenant-Id header is refused by the API.
  const tok = await x.accessToken();
  const r = await fetch(`${m.url}/api.xro/2.0/Organisation`, { headers: { Authorization: `Bearer ${tok}`, Accept: 'application/json' } });
  assert.equal(r.status, 403);
});

test('Organisation: demo company detection', async () => {
  const org = await x.organisation();
  assert.equal(org.IsDemoCompany, true);
  assert.ok(isDemoOrganisation(org));
  assert.ok(!isDemoOrganisation({ Name: 'Harbourline Logistics Pty Ltd', IsDemoCompany: false, Class: 'STANDARD' }));
  assert.ok(!isDemoOrganisation({ Name: 'Demo Company (AU)', IsDemoCompany: false, Class: 'PREMIUM' }), 'a real file renamed "Demo Company" is refused');
  assert.ok(!isDemoOrganisation({ Name: 'Acme', IsDemoCompany: true }), 'a demo flag with a non-demo name is refused');
});

test('Invoice mapping: ACCREC, Exclusive, AccountCode, TaxType, Tracking; line-level GST matches Xero', async () => {
  const body = inv('RV-T-1001', [L('Racking inspection per bay', 37, 2800, 'OUTPUT', 'INSP-BAY'), L('Call-out fee', 1, 18000), L('Export spare parts kit', 1, 24990, 'EXEMPTOUTPUT')]);
  assert.deepEqual(validateInvoice(body), []);
  assert.equal(body.Type, 'ACCREC'); assert.equal(body.LineAmountTypes, 'Exclusive');
  assert.deepEqual(body.LineItems[0], { ItemCode: 'INSP-BAY', Description: 'Racking inspection per bay', Quantity: 37, UnitAmount: 28, AccountCode: '200', TaxType: 'OUTPUT', Tracking: [{ Name: 'Region', Option: 'AU-NSW' }] });
  const out = (await x.createInvoices([body], 'test-invoice-1001')).Invoices[0];
  assert.equal(out.Status, 'AUTHORISED');
  assert.equal(toCents(out.SubTotal), 103600 + 18000 + 24990);
  assert.equal(toCents(out.TotalTax), Math.round(103600 * 0.1) + 1800);
  // Strict shape: a bad tax type is a validation error with Xero's error envelope.
  assert.throws(() => inv('RV-T-BAD', [L('x', 1, 100, 'GST10')]), /Unknown Xero tax type/);
  const bad = inv('RV-T-BAD', [L('x', 1, 100)]); bad.LineItems[0].TaxType = 'GST10';
  await assert.rejects(x.createInvoices([bad], 'test-bad-tax'), e => e.status === 400 && e.validationErrors.some(v => /TaxType GST10/.test(v)));
});

test('Writes carry Idempotency-Key; a replay returns the first result and never creates a second invoice', async () => {
  const body = inv('RV-T-1002', [L('Beam replacement', 2, 31000)]);
  const a = (await x.createInvoices([body], 'test-idem-1002')).Invoices[0];
  const b = (await x.createInvoices([body], 'test-idem-1002')).Invoices[0];
  assert.equal(a.InvoiceID, b.InvoiceID);
  assert.equal([...m.state.invoices.values()].filter(i => i.InvoiceNumber === 'RV-T-1002').length, 1);
  const last = m.state.requests.filter(r => r.method === 'PUT').at(-1);
  assert.equal(last.headers['idempotency-key'], 'test-idem-1002');
  assert.equal(last.headers['xero-tenant-id'], m.tenantId);
  // Same key, different body: refused.
  await assert.rejects(x.createInvoices([inv('RV-T-1003', [L('Other', 1, 100)])], 'test-idem-1002'), /already used with a different request/);
  // The client always sends a key on writes, even when the caller forgets one.
  await x.createContacts([{ Name: 'Keyless caller' }]);
  assert.ok(m.state.requests.filter(r => r.method === 'PUT').at(-1).headers['idempotency-key']);
});

test('429: waits Retry-After seconds and retries; reads X-MinLimit-Remaining', async () => {
  slept.length = 0; m.fail429(2);
  const org = await x.organisation();
  assert.equal(org.Name, 'Demo Company (AU)');
  assert.deepEqual(slept, [1000, 1000]);
  assert.ok(x.stats.retries429 >= 2);
  assert.equal(typeof x.limits.min, 'number');
  assert.equal(typeof x.limits.day, 'number');
});

test('401: refreshes the access token once and repeats the call', async () => {
  const before = x.stats.refreshes;
  m.expireTokens();
  const org = await x.organisation();
  assert.equal(org.Name, 'Demo Company (AU)');
  assert.equal(x.stats.refreshes, before + 1);
});

test('Minute limit awareness: the client queues the 61st call in a minute instead of earning a 429', async () => {
  let clock = 1_000_000; const waits = [];
  const c = client({ rt: [...m.state.refresh][0], now: () => clock, sleep: async ms => { waits.push(ms); clock += ms; }, minuteLimit: 3 });
  c.tokenStore = x.tokenStore; c.tenantId = x.tenantId;
  for (let i = 0; i < 4; i++) { await c.organisation(); clock += 1000; }
  assert.equal(waits.length, 1);
  assert.ok(waits[0] > 55000 && waits[0] <= 60005, `waited ${waits[0]} ms`);
});

test('Part-paid invoice: several payments, AmountDue after each, overpaying one payment is refused', async () => {
  const i = (await x.createInvoices([inv('RV-T-2001', [L('Repair: base plates', 1, 100000)])], 'test-2001')).Invoices[0]; // $1,100.00 inc GST
  await x.createPayment(toXeroPayment({ invoice: { xeroId: i.InvoiceID }, cents: 30000, date: day, reference: 'EFT 1' }), 'test-2001-p1');
  await x.createPayment(toXeroPayment({ invoice: { number: 'RV-T-2001' }, cents: 50000, date: day, reference: 'EFT 2' }), 'test-2001-p2');
  let now = await x.getInvoice(i.InvoiceID);
  assert.equal(toCents(now.AmountPaid), 80000); assert.equal(toCents(now.AmountDue), 30000); assert.equal(now.Status, 'AUTHORISED');
  await assert.rejects(x.createPayment(toXeroPayment({ invoice: { xeroId: i.InvoiceID }, cents: 30001, date: day }), 'test-2001-p3'), /exceeds the amount outstanding/);
  await x.createPayment(toXeroPayment({ invoice: { xeroId: i.InvoiceID }, cents: 30000, date: day }), 'test-2001-p4');
  now = await x.getInvoice(i.InvoiceID);
  assert.equal(now.Status, 'PAID'); assert.equal(toCents(now.AmountDue), 0);
  // A paid or part-paid invoice can't be voided.
  await assert.rejects(x.setInvoiceStatus(i.InvoiceID, toXeroInvoiceStatus({ xeroId: i.InvoiceID, currentStatus: 'PAID' }), 'test-2001-void'), /only AUTHORISED invoices can be voided/);
});

test('Partial credit note (ACCRECCREDIT) allocated via PUT /CreditNotes/{id}/Allocations; over-allocation refused', async () => {
  const i = (await x.createInvoices([inv('RV-T-3001', [L('Inspection', 1, 50000)])], 'test-3001')).Invoices[0]; // $550.00
  await x.createPayment(toXeroPayment({ invoice: { xeroId: i.InvoiceID }, cents: 20000, date: day }), 'test-3001-p1');
  const cn = (await x.createCreditNotes({ CreditNotes: [toXeroCreditNote({ number: 'RV-T-CN-3001', contact: { xeroId: i.Contact.ContactID }, date: day, currency: 'AUD', lines: [L('Goodwill: 2 bays not inspected', 2, 5000)] })] }, 'test-cn-3001')).CreditNotes[0];
  assert.equal(cn.Type, 'ACCRECCREDIT'); assert.equal(toCents(cn.Total), 11000);
  await assert.rejects(x.allocateCreditNote(cn.CreditNoteID, toXeroAllocation({ invoice: { xeroId: i.InvoiceID }, cents: 11001, date: day }), 'test-cn-3001-a0'), /more than the remaining credit/);
  const al = await x.allocateCreditNote(cn.CreditNoteID, toXeroAllocation({ invoice: { xeroId: i.InvoiceID }, cents: 11000, date: day }), 'test-cn-3001-a1');
  assert.equal(al.Allocations[0].Amount, 110);
  const now = await x.getInvoice(i.InvoiceID);
  assert.equal(toCents(now.AmountCredited), 11000); assert.equal(toCents(now.AmountDue), 55000 - 20000 - 11000);
  assert.throws(() => toXeroAllocation({ invoice: { number: 'RV-T-3001' }, cents: 100 }), /no Xero InvoiceID/);
});

test('Overpayment: payment of the balance plus RECEIVE-OVERPAYMENT held as credit, then applied to another invoice', async () => {
  const a = (await x.createInvoices([inv('RV-T-4001', [L('Inspection', 1, 10000)])], 'test-4001')).Invoices[0]; // $110
  const b = (await x.createInvoices([inv('RV-T-4002', [L('Re-inspection', 1, 20000)])], 'test-4002')).Invoices[0]; // $220
  const received = 15000; // customer sent $150 against a $110 invoice
  await x.createPayment(toXeroPayment({ invoice: { xeroId: a.InvoiceID }, cents: 11000, date: day }), 'test-4001-p');
  const bt = (await x.createBankTransactions(toXeroOverpayment({ contact: { xeroId: a.Contact.ContactID }, cents: received - 11000, date: day, reference: 'Overpaid RV-T-4001' }), 'test-4001-op')).BankTransactions[0];
  assert.equal(bt.Type, 'RECEIVE-OVERPAYMENT'); assert.ok(bt.OverpaymentID);
  let op = await x.getOverpayment(bt.OverpaymentID);
  assert.equal(toCents(op.RemainingCredit), 4000);
  await x.allocateOverpayment(bt.OverpaymentID, toXeroAllocation({ invoice: { xeroId: b.InvoiceID }, cents: 4000, date: day }), 'test-4002-op-a');
  op = await x.getOverpayment(bt.OverpaymentID);
  const nb = await x.getInvoice(b.InvoiceID);
  assert.equal(toCents(op.RemainingCredit), 0); assert.equal(toCents(nb.AmountDue), 18000);
  assert.equal((await x.getInvoice(a.InvoiceID)).Status, 'PAID');
  // An overpayment with tax or two lines is not a valid shape.
  await assert.rejects(x.createBankTransactions({ BankTransactions: [{ ...toXeroOverpayment({ contact, cents: 100, date: day }).BankTransactions[0], LineAmountTypes: 'Exclusive' }] }, 'test-op-bad'), /NoTax/);
});

test('Write-off: small balance credited to the bad-debts account (Inclusive) and allocated; invoice becomes PAID', async () => {
  const i = (await x.createInvoices([inv('RV-T-5001', [L('Inspection', 1, 30000)])], 'test-5001')).Invoices[0]; // $330
  await x.createPayment(toXeroPayment({ invoice: { xeroId: i.InvoiceID }, cents: 32670, date: day }), 'test-5001-p'); // short-paid $3.30
  const w = toXeroWriteOff({ number: 'RV-T-WO-5001', invoice: { xeroId: i.InvoiceID, number: 'RV-T-5001' }, contact: { xeroId: i.Contact.ContactID }, cents: 330, date: day, currency: 'AUD', taxCode: 'OUTPUT' });
  assert.equal(w.creditNote.CreditNotes[0].LineItems[0].AccountCode, '684');
  assert.equal(w.creditNote.CreditNotes[0].LineAmountTypes, 'Inclusive');
  const cn = (await x.createCreditNotes(w.creditNote, 'test-5001-wo')).CreditNotes[0];
  assert.equal(toCents(cn.Total), 330); assert.equal(toCents(cn.TotalTax), 30);
  await x.allocateCreditNote(cn.CreditNoteID, w.allocation, 'test-5001-wo-a');
  const now = await x.getInvoice(i.InvoiceID);
  assert.equal(now.Status, 'PAID'); assert.equal(toCents(now.AmountDue), 0);
});

test('Change rules: void an unpaid invoice, delete a draft, refuse to void a part-paid one', async () => {
  const u = (await x.createInvoices([inv('RV-T-6001', [L('Inspection', 1, 10000)])], 'test-6001')).Invoices[0];
  const d = (await x.createInvoices([inv('RV-T-6002', [L('Inspection', 1, 10000)], { status: 'DRAFT' })], 'test-6002')).Invoices[0];
  const p = (await x.createInvoices([inv('RV-T-6003', [L('Inspection', 1, 10000)])], 'test-6003')).Invoices[0];
  await x.createPayment(toXeroPayment({ invoice: { xeroId: p.InvoiceID }, cents: 100, date: day }), 'test-6003-p');
  assert.equal((await x.setInvoiceStatus(u.InvoiceID, toXeroInvoiceStatus({ xeroId: u.InvoiceID, currentStatus: 'AUTHORISED' }), 'test-6001-v')).Invoices[0].Status, 'VOIDED');
  assert.equal((await x.setInvoiceStatus(d.InvoiceID, toXeroInvoiceStatus({ xeroId: d.InvoiceID, currentStatus: 'DRAFT' }), 'test-6002-d')).Invoices[0].Status, 'DELETED');
  await assert.rejects(x.setInvoiceStatus(p.InvoiceID, toXeroInvoiceStatus({ xeroId: p.InvoiceID, currentStatus: 'AUTHORISED' }), 'test-6003-v'), /payments or credit allocated/);
  await assert.rejects(x.setInvoiceStatus(p.InvoiceID, { Invoices: [{ InvoiceID: p.InvoiceID, DueDate: '2027-02-01' }] }, 'test-6003-e'), /can't be edited/);
});

test('The mock enforces required headers on writes (Idempotency-Key, Content-Type, Accept)', async () => {
  const tok = await x.accessToken();
  const h = { Authorization: `Bearer ${tok}`, 'Xero-Tenant-Id': m.tenantId, Accept: 'application/json', 'Content-Type': 'application/json' };
  const body = JSON.stringify({ Contacts: [{ Name: 'No key' }] });
  let r = await fetch(`${m.url}/api.xro/2.0/Contacts`, { method: 'PUT', headers: h, body });
  assert.equal(r.status, 400); assert.match(await r.text(), /Idempotency-Key header is required/);
  r = await fetch(`${m.url}/api.xro/2.0/Contacts`, { method: 'PUT', headers: { ...h, 'Idempotency-Key': 'k1', 'Content-Type': 'text/plain' }, body });
  assert.equal(r.status, 415);
  r = await fetch(`${m.url}/api.xro/2.0/Organisation`, { headers: { ...h, Accept: 'text/xml' } });
  assert.equal(r.status, 406);
});
