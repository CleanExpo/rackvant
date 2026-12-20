// Live test-account runner (INT-08): `npm run integrations:smoke`.
// Runs invoice -> part payment -> partial credit note (allocated) against a XERO DEMO COMPANY, and
// email + calendar event create/update/cancel against a MICROSOFT 365 DEVELOPER TENANT, then cleans up.
//
// Without credentials it prints "SKIPPED: no test-account credentials" and exits 0 with status "skipped".
// It never reports "passed" unless every step really ran. It refuses (exit 3, nothing written) when:
//   - the Xero organisation is not a demo company (GET /Organisation: IsDemoCompany / Class DEMO and a
//     "Demo Company (AU|NZ|...)" name, see isDemoOrganisation in xero/client.mjs), or
//   - the Graph test mailbox is not on a *.onmicrosoft.com domain (developer tenants use their initial domain).
// Env: XERO_CLIENT_ID, XERO_CLIENT_SECRET, XERO_REFRESH_TOKEN [, XERO_TENANT_ID, XERO_TOKEN_FILE,
//      XERO_BANK_ACCOUNT_CODE=090, XERO_SALES_ACCOUNT_CODE=200, XERO_API_URL, XERO_IDENTITY_URL]
//      GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET, GRAPH_TEST_MAILBOX [, GRAPH_LOGIN_URL, GRAPH_API_URL]
// Options: --json=path writes the result as JSON.
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { XeroClient, defaultTokenStore, isDemoOrganisation } from './xero/client.mjs';
import { GraphClient } from './graph/client.mjs';
import { toXeroInvoice, toXeroPayment, toXeroCreditNote, toXeroAllocation, toCents, dollars } from './xero/mappers.mjs';

const env = process.env;
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const NEED = { xero: ['XERO_CLIENT_ID', 'XERO_CLIENT_SECRET', 'XERO_REFRESH_TOKEN'], graph: ['GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET', 'GRAPH_TEST_MAILBOX'] };
const result = { status: 'failed', steps: [], cleanup: [], at: new Date().toISOString() };
const step = (name, detail = '') => { result.steps.push({ name, ok: true, detail }); console.log(`  ✓ ${name}${detail ? ` · ${detail}` : ''}`); };
const money = c => `$${(c / 100).toFixed(2)}`;
async function finish(status, code, message) {
  result.status = status; if (message) result.message = message;
  console.log(`\n${status === 'skipped' ? 'SKIPPED' : status === 'refused' ? 'REFUSED' : status === 'passed' ? 'PASSED' : 'FAILED'}: ${message || ''}`.trim());
  console.log(`RESULT: ${status}`);
  if (args.json) await writeFile(args.json, JSON.stringify(result, null, 2));
  process.exitCode = code;
}

const missing = [...NEED.xero, ...NEED.graph].filter(k => !env[k]);
if (missing.length) {
  console.log('SKIPPED: no test-account credentials');
  console.log(`Missing: ${missing.join(', ')}. See integrations/README.md for the Xero demo company and Microsoft 365 developer tenant set-up.`);
  result.status = 'skipped'; result.missing = missing;
  console.log('RESULT: skipped');
  if (args.json) await writeFile(args.json, JSON.stringify(result, null, 2));
  process.exit(0);
}

const run = randomUUID().slice(0, 8);
const xero = new XeroClient({ clientId: env.XERO_CLIENT_ID, clientSecret: env.XERO_CLIENT_SECRET, tokenStore: defaultTokenStore(env), apiUrl: env.XERO_API_URL || undefined, identityUrl: env.XERO_IDENTITY_URL || undefined, log: m => console.log(`  … ${m}`) });
const graph = new GraphClient({ tenantId: env.GRAPH_TENANT_ID, clientId: env.GRAPH_CLIENT_ID, clientSecret: env.GRAPH_CLIENT_SECRET, loginUrl: env.GRAPH_LOGIN_URL || undefined, apiUrl: env.GRAPH_API_URL || undefined, log: m => console.log(`  … ${m}`) });
const mailbox = env.GRAPH_TEST_MAILBOX.trim();
const made = { invoice: null, payment: null, creditNote: null, allocation: null, event: null };

try {
  console.log(`RACKVANT integration smoke test (run ${run})`);
  // ---------- 1. Refuse anything that is not a test account, before writing anything ----------
  const tenant = await xero.selectTenant({ tenantId: env.XERO_TENANT_ID || undefined });
  const org = await xero.organisation();
  result.xeroOrganisation = { name: org.Name, class: org.Class ?? null, isDemo: org.IsDemoCompany ?? null, country: org.CountryCode };
  if (!isDemoOrganisation(org)) { await finish('refused', 3, `Xero organisation "${org.Name}" is not a demo company (IsDemoCompany=${org.IsDemoCompany}, Class=${org.Class}). Connect the Xero Demo Company only.`); process.exit(); }
  step('Xero tenant is a demo company', `${org.Name} (${tenant.tenantId.slice(0, 8)}…)`);
  const domain = mailbox.split('@')[1]?.toLowerCase() || '';
  if (!/^[a-z0-9-]+\.onmicrosoft\.com$/.test(domain)) { await finish('refused', 3, `Graph test mailbox "${mailbox}" is not on an *.onmicrosoft.com developer tenant domain. Use the Microsoft 365 developer tenant's mailbox.`); process.exit(); }
  step('Graph mailbox is on a developer tenant domain', domain);

  // ---------- 2. Xero: invoice -> part payment -> partial credit note ----------
  const nz = org.CountryCode === 'NZ';
  const taxCode = nz ? 'OUTPUT2' : 'OUTPUT', ccy = org.BaseCurrency || (nz ? 'NZD' : 'AUD');
  const day = new Date().toISOString().slice(0, 10), due = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const contact = { name: `RACKVANT smoke test customer ${run}` };
  const inv = toXeroInvoice({ number: `RV-SMOKE-${run}`, reference: 'RACKVANT integration smoke test', contact, date: day, dueDate: due, currency: ccy, status: 'AUTHORISED', accountCode: env.XERO_SALES_ACCOUNT_CODE || '200',
    lines: [{ text: 'Racking inspection per bay (smoke test)', qty: 4, unitCents: 2500, ex: 10000, taxCode }, { text: 'Call-out fee (smoke test)', qty: 1, unitCents: 5000, ex: 5000, taxCode }] });
  const created = (await xero.createInvoices([inv], `rv-smoke-${run}-invoice`)).Invoices[0];
  made.invoice = created;
  const total = toCents(created.Total);
  if (created.Status !== 'AUTHORISED' || total !== 15000 + Math.round(15000 * (nz ? 0.15 : 0.1))) throw new Error(`Invoice came back ${created.Status} ${created.Total}`);
  step('Invoice created (ACCREC, Exclusive, AUTHORISED)', `${created.InvoiceNumber} ${money(total)} ${ccy}`);
  // Replay with the same Idempotency-Key must not create a second invoice.
  const again = (await xero.createInvoices([inv], `rv-smoke-${run}-invoice`)).Invoices[0];
  if (again.InvoiceID !== created.InvoiceID) throw new Error('Idempotent replay created a second invoice');
  step('Idempotent replay returned the same invoice', created.InvoiceID.slice(0, 8));

  const part = 6000;
  made.payment = await xero.createPayment(toXeroPayment({ invoice: { xeroId: created.InvoiceID }, cents: part, date: day, account: env.XERO_BANK_ACCOUNT_CODE || '090', reference: `Smoke part payment ${run}` }), `rv-smoke-${run}-payment-1`);
  let now = await xero.getInvoice(created.InvoiceID);
  if (toCents(now.AmountPaid) !== part || toCents(now.AmountDue) !== total - part || now.Status !== 'AUTHORISED') throw new Error(`After part payment: paid ${now.AmountPaid}, due ${now.AmountDue}, ${now.Status}`);
  step('Part payment recorded', `${money(part)} paid, ${money(total - part)} due, still AUTHORISED`);

  const cnBody = { CreditNotes: [toXeroCreditNote({ number: `RV-SMOKE-CN-${run}`, reference: `Partial credit for ${created.InvoiceNumber}`, contact: { xeroId: created.Contact.ContactID }, date: day, currency: ccy, accountCode: env.XERO_SALES_ACCOUNT_CODE || '200', lines: [{ text: 'Goodwill credit: call-out fee reduced (smoke test)', qty: 1, unitCents: 2000, ex: 2000, taxCode }] })] };
  const cn = (await xero.createCreditNotes(cnBody, `rv-smoke-${run}-credit`)).CreditNotes[0];
  made.creditNote = cn;
  const cnTotal = toCents(cn.Total);
  const al = await xero.allocateCreditNote(cn.CreditNoteID, toXeroAllocation({ invoice: { xeroId: created.InvoiceID, number: created.InvoiceNumber }, cents: cnTotal, date: day }), `rv-smoke-${run}-alloc`);
  made.allocation = al.Allocations?.[0] || null;
  now = await xero.getInvoice(created.InvoiceID);
  if (toCents(now.AmountCredited) !== cnTotal || toCents(now.AmountDue) !== total - part - cnTotal) throw new Error(`After credit: credited ${now.AmountCredited}, due ${now.AmountDue}`);
  step('Partial credit note allocated', `${cn.CreditNoteNumber} ${money(cnTotal)} · balance due ${money(total - part - cnTotal)}`);
  result.xero = { invoice: created.InvoiceNumber, total, paid: part, credited: cnTotal, due: toCents(now.AmountDue), rate: { ...xero.limits }, stats: xero.stats };

  // ---------- 3. Graph: email + calendar event create / update / cancel ----------
  await graph.sendMail(mailbox, { subject: `RACKVANT smoke test ${run}`, text: `Invoice ${created.InvoiceNumber}: ${money(total - part - cnTotal)} due after a part payment and a credit note. Sent by the integration smoke test.`, to: [mailbox] });
  step('Email sent from the test mailbox to itself', mailbox);
  const d = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const booking = { ref: `smoke-${run}`, subject: `SMOKE TEST: racking inspection ${run}`, date: d, start: '09:00', end: '11:00', location: 'Sample DC, Smithfield NSW', body: 'Created by the RACKVANT integration smoke test.', tentative: true };
  const ev = await graph.createEvent(mailbox, booking);
  made.event = ev;
  const ev2 = await graph.createEvent(mailbox, booking); // same transactionId
  if (ev2.id !== ev.id) { made.event2 = ev2; throw new Error('Calendar create with the same transactionId made a second event'); }
  step('Calendar event created with transactionId (replay de-duplicated)', ev.transactionId);
  const upd = await graph.updateEvent(mailbox, ev.id, { subject: `SMOKE TEST (confirmed): racking inspection ${run}`, date: d, start: '10:00', end: '12:00', tentative: false });
  if (!/confirmed/.test(upd.subject) || !/T10:00/.test(upd.start?.dateTime || '')) throw new Error('Event update did not stick');
  step('Calendar event updated', `${d} 10:00–12:00`);
  await graph.cancelEvent(mailbox, ev.id, 'Smoke test finished: cancelling.');
  step('Calendar event cancelled');
  result.graph = { mailbox, eventId: ev.id, stats: graph.stats };
  await cleanup();
  await finish('passed', 0, `invoice, part payment, partial credit note and calendar flow all worked (${result.steps.length} steps)`);
} catch (e) {
  result.error = e.message;
  console.log(`  ✗ ${e.message}`);
  await cleanup().catch(() => {});
  await finish('failed', 1, e.message);
}

// Best effort: leave the demo company and test calendar as we found them.
async function cleanup() {
  const tryIt = async (what, fn) => { try { await fn(); result.cleanup.push({ what, ok: true }); console.log(`  ↺ cleaned up: ${what}`); } catch (e) { result.cleanup.push({ what, ok: false, error: e.message }); console.log(`  ! cleanup failed (${what}): ${e.message}`); } };
  if (made.allocation && made.creditNote) await tryIt('credit note allocation', () => xero.deleteCreditNoteAllocation(made.creditNote.CreditNoteID, made.allocation.AllocationID));
  if (made.creditNote) await tryIt('credit note (void)', () => xero.voidCreditNote(made.creditNote.CreditNoteID, `rv-smoke-${run}-void-cn`));
  if (made.payment) await tryIt('payment (delete)', () => xero.deletePayment(made.payment.PaymentID, `rv-smoke-${run}-del-pay`));
  if (made.invoice) await tryIt('invoice (void)', () => xero.setInvoiceStatus(made.invoice.InvoiceID, { Invoices: [{ InvoiceID: made.invoice.InvoiceID, Status: 'VOIDED' }] }, `rv-smoke-${run}-void-inv`));
  for (const e of [made.event, made.event2].filter(Boolean)) await tryIt(`calendar event ${e.id.slice(0, 12)}…`, () => graph.deleteEvent(mailbox, e.id).catch(err => { if (err.status !== 404) throw err; }));
  made.allocation = made.creditNote = made.payment = made.invoice = made.event = made.event2 = null;
}
void dollars;
