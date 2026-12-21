// Checks for INT-03..INT-08: the real Xero and Microsoft Graph adapters (contract-tested against strict mocks),
// credit notes, part payments, overpayments, write-offs and invoice change rules in the playground, and the
// live test-account runner. UI checks drive buttons and forms, then assert state, screen text, and that the
// Xero/Graph bodies the browser queued are accepted by the same strict mocks the server adapter is tested on.
import { spawn } from 'node:child_process';
import { validateInvoice, validateCreditNote, validatePayment, validateAllocations, validateBankTransaction } from '../../../integrations/xero/validate.mjs';
import { startXeroMock } from '../../../integrations/xero/mock-server.mjs';
import { XeroClient, MemoryTokenStore } from '../../../integrations/xero/client.mjs';
import { startGraphMock } from '../../../integrations/graph/mock-server.mjs';
import { GraphClient } from '../../../integrations/graph/client.mjs';

const fmt = c => (c / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const L = s => s.money.ledger;
const item = (s, key) => s.money.sync.items.find(i => i.key === key);
const ledgerBal = async (h, id) => h.page.evaluate(x => window.RV.api.money.invoiceBalance(x), id);
const toastHas = async (h, re) => { const t = await h.toastText(); h.assert(re.test(t), `expected a toast matching ${re}, got "${t}"`); };
async function nodeTests(h, file, mustInclude) {
  let out;
  // TAP is what is parsed below; Node 24 defaults to spec, so ask for it.
  try { out = h.node('node', ['--test', '--test-reporter=tap', file]); } catch (e) { throw new Error(`${file} failed: ${String(e.stdout || e.message).split('\n').filter(l => /^not ok|error:/.test(l.trim())).slice(0, 3).join(' | ')}`); }
  const pass = Number(out.match(/^# pass (\d+)/m)?.[1] || 0), fail = Number(out.match(/^# fail (\d+)/m)?.[1] || 1);
  h.assert(fail === 0 && pass >= mustInclude.length, `${file}: pass ${pass}, fail ${fail}`);
  for (const name of mustInclude) h.assert(new RegExp(`^ok \\d+ - .*${name}`, 'm').test(out), `${file}: no passing test for "${name}"`);
}
async function pay(h, id, amount, overpay = false) {
  await h.go(`#/invoice/${id}`); await h.act('inv-pay', `[data-id="${id}"]`);
  await h.submit({ amount, method: 'EFT', ref: `chk-${amount}`, ...(overpay ? { overpay: true } : {}) });
}

export default {
  'INT-03': async h => {
    // 1. The server adapter's contract tests against the strict Xero mock.
    await nodeTests(h, 'integrations/test/xero.test.mjs', ['OAuth', '429', '401', 'Idempotency-Key', 'Invoice mapping', 'Minute limit', 'Part-paid', 'Partial credit note', 'Overpayment', 'Write-off', 'Change rules']);
    // 2. The playground drafts and approves a real invoice; the body it queues comes from the same mapper and
    //    passes the strict validator and the mock.
    await h.open('#/job/J-2003');
    await h.act('job-approve'); await h.act('job-invoice');
    let s = await h.state();
    const id = s.jobs.find(j => j.id === 'J-2003').invoice.id;
    await h.go(`#/invoice/${id}`);
    h.assert(await h.page.locator('#view [data-act="inv-pay"]').count() === 0, 'a draft invoice offered "Record payment"');
    await h.act('inv-approve', `[data-id="${id}"]`);
    s = await h.state();
    const it = item(s, `xero:invoice:${id}:rev2`);
    h.assert(it?.status === 'done', 'approval not pushed to Xero as a revision');
    const body = it.payload;
    h.assert(validateInvoice(body).length === 0, `invoice body fails Xero's shape: ${validateInvoice(body).join('; ')}`);
    h.assert(body.Type === 'ACCREC' && body.Status === 'AUTHORISED' && body.LineAmountTypes === 'Exclusive' && body.DueDate, 'not an AUTHORISED exclusive ACCREC invoice with a due date');
    h.assert(body.LineItems.every(l => l.AccountCode === '200' && l.TaxType === 'OUTPUT2' && l.Tracking?.[0]?.Name === 'Region' && l.Tracking[0].Option === 'NZ-CAN'), 'lines lack AccountCode/TaxType/Tracking (NZ customer, Canterbury site)');
    const m = await startXeroMock();
    try {
      const x = new XeroClient({ clientId: m.clientId, clientSecret: m.clientSecret, tokenStore: new MemoryTokenStore({ refresh_token: m.refreshToken, expires_at: 0 }), apiUrl: m.url, identityUrl: m.url });
      await x.selectTenant();
      const { SubTotal, TotalTax, Total, ...send } = body; // Xero works the totals out itself
      send.LineItems = send.LineItems.map(({ LineAmount, TaxAmount, ...l }) => l);
      // The sandbox's Xero ContactIDs are simulated; a fresh mock only knows contacts by name.
      send.Contact = { Name: s.customers.find(c => c.id === s.jobs.find(j => j.id === 'J-2003').customerId).name };
      const out = (await x.createInvoices([send], `chk-${id}`)).Invoices[0];
      h.assert(Math.round(out.Total * 100) === Math.round(Total * 100) && Math.round(out.TotalTax * 100) === Math.round(TotalTax * 100), `Xero mock totals ${out.Total}/${out.TotalTax} differ from the CRM ${Total}/${TotalTax}`);
    } finally { await m.close(); }
    await h.see('Reconciles with the Xero draft');
    await h.see('Balance due');
  },

  'INT-04': async h => {
    // Partial credit note on an NZ invoice: $100 ex GST + 15% = $115.00 off a $701.50 invoice.
    await h.open('#/invoice/INV-0303');
    await h.act('inv-credit', '[data-id="INV-0303"]');
    await h.submit({ mode: 'partial', amount: 100, tax: 'OUTPUT2', reason: '2 bays not inspected' });
    let s = await h.state();
    const cn = L(s).credits.find(c => c.invoiceId === 'INV-0303');
    h.assert(cn && cn.cents === 11500 && cn.allocations[0]?.invoiceId === 'INV-0303' && cn.allocations[0].cents === 11500, 'partial credit note not raised and allocated for $115.00');
    h.assert((await ledgerBal(h, 'INV-0303')).balance === 70150 - 11500, 'balance not reduced by the credit');
    h.assert((await h.page.locator('#inv-due').innerText()).includes('$586.50'), 'invoice page balance due wrong');
    const cnBody = item(s, `xero:creditnote:${cn.id}`).payload.CreditNotes[0];
    h.assert(validateCreditNote(cnBody).length === 0 && cnBody.Type === 'ACCRECCREDIT' && cnBody.LineItems[0].TaxType === 'OUTPUT2', `credit note body invalid: ${validateCreditNote(cnBody).join('; ')}`);
    const alBody = item(s, `xero:allocation:${cn.id}:1`).payload;
    h.assert(validateAllocations(alBody).length === 0 && alBody.Allocations[0].Amount === 115, 'allocation body wrong');
    // Full credit note on a part-paid invoice: only the balance is applied; the rest becomes customer credit.
    await h.go('#/invoice/INV-0301');
    await h.act('inv-credit', '[data-id="INV-0301"]');
    await h.submit({ mode: 'full', reason: 'Wrong customer entity on the invoice' });
    s = await h.state();
    const full = L(s).credits.find(c => c.invoiceId === 'INV-0301');
    h.assert(full.cents === 169400 && full.allocations[0].cents === 119400, `full credit should be $1,694.00 with $1,194.00 applied (part paid $500): ${full.cents}/${full.allocations[0]?.cents}`);
    h.assert((await ledgerBal(h, 'INV-0301')).balance === 0, 'credited invoice still has a balance');
    // The $500 left over is applied to the customer's other invoice.
    await h.go('#/invoice/INV-0304');
    await h.act('inv-apply-credit', '[data-id="INV-0304"]');
    await h.submit({ src: full.id, amount: 500 });
    s = await h.state();
    h.assert(L(s).credits.find(c => c.id === full.id).allocations.some(a => a.invoiceId === 'INV-0304' && a.cents === 50000), 'credit not applied to INV-0304');
    h.assert((await ledgerBal(h, 'INV-0304')).balance === 205700 - 50000, 'INV-0304 balance wrong after applying credit');
    // Receivables: INV-0301 gone, INV-0304 and INV-0303 show their balance due.
    await h.go('#/ar');
    h.assert(await h.page.locator('#view tr[data-inv="INV-0301"]').count() === 0, 'fully credited invoice still in receivables');
    h.assert(await h.page.locator('#view tr[data-inv="INV-0304"] td[data-due]').getAttribute('data-due') === '155700', 'AR balance for INV-0304 wrong');
    h.assert((await h.page.locator('#view tr[data-inv="INV-0303"]').innerText()).includes('$586.50'), 'AR does not show the NZ balance due');
    // Customer statement: every document, and the closing balance equals what is owed less unused credit.
    await h.go('#/statement/C-001');
    const txt = await h.view();
    h.assert(txt.includes(full.id) && txt.includes('PAY-1001') && txt.includes('INV-0304') && txt.includes('INV-0301'), 'statement missing documents');
    const close = await h.page.locator('#stmt-close').innerText();
    h.assert(close.includes(fmt(155700)), `statement closing balance should be $1,557.00: ${close}`);
    await h.act('stmt-send', '[data-id="C-001"]');
    s = await h.state();
    h.assert(s.outbox.some(o => o.kind === 'Customer statement draft' && o.ref === 'C-001' && /Balance owing: \$1,557\.00/.test(o.body) && o.status === 'Draft (not sent)'), 'statement draft wrong');
  },

  'INT-05': async h => {
    // INV-0304 ($2,057.00): two part payments, then the customer overpays.
    await h.open('#/ar');
    await pay(h, 'INV-0304', 1000);
    await pay(h, 'INV-0304', 1000);
    let s = await h.state();
    h.assert(L(s).payments.filter(p => p.invoiceId === 'INV-0304').length === 2 && (await ledgerBal(h, 'INV-0304')).balance === 5700, 'two part payments not recorded');
    h.assert((await h.page.locator('#inv-due').innerText()).includes('$57.00'), 'invoice page balance after part payments wrong');
    h.assert(await h.page.locator('#inv-money').getByText('Part paid').count(), 'not labelled part paid');
    // Balance due everywhere: receivables, dunning, cash flow.
    await h.go('#/ar');
    h.assert(await h.page.locator('#view tr[data-inv="INV-0304"] td[data-due]').getAttribute('data-due') === '5700', 'AR not using balance due');
    await h.go('#/cashflow');
    h.assert((await h.view()).includes('In: INV-0304 Harbourline') && (await h.view()).includes('$57.00 (balance after $2,000.00 paid'), 'cash flow not using the balance due');
    // Overpaying without saying so is refused.
    await h.go('#/invoice/INV-0304'); await h.act('inv-pay', '[data-id="INV-0304"]');
    await h.submit({ amount: 100 });
    await toastHas(h, /more than the balance due/);
    await h.page.locator('#modal button[value="cancel"]').click();
    s = await h.state();
    h.assert(L(s).payments.filter(p => p.invoiceId === 'INV-0304').length === 2, 'overpayment taken without confirmation');
    await pay(h, 'INV-0304', 100, true);
    s = await h.state();
    const op = L(s).overpays.find(o => o.fromInvoiceId === 'INV-0304');
    h.assert(op && op.cents === 4300 && s.money.invoices.find(i => i.id === 'INV-0304').state === 'PAID', 'overpayment not held as $43.00 credit / invoice not paid');
    const opBody = item(s, `xero:overpayment:${op.id}`).payload.BankTransactions[0];
    h.assert(validateBankTransaction(opBody).length === 0 && opBody.Type === 'RECEIVE-OVERPAYMENT' && opBody.LineItems[0].LineAmount === 43, 'overpayment body wrong');
    const payBodies = L(s).payments.filter(p => p.invoiceId === 'INV-0304').map(p => item(s, p.syncKey).payload);
    h.assert(payBodies.every(p => validatePayment(p).length === 0) && payBodies.map(p => p.Amount).join() === '1000,1000,57', `payment bodies wrong: ${payBodies.map(p => p.Amount)}`);
    // Overpayment applied to the customer's other invoice (INV-0301: $1,694.00 less $500 deposit).
    await h.go('#/invoice/INV-0301');
    await h.act('inv-apply-credit', '[data-id="INV-0301"]');
    await h.submit({ src: op.id, amount: 43 });
    h.assert((await ledgerBal(h, 'INV-0301')).balance === 119400 - 4300, 'overpayment not applied to INV-0301');
    // Leave a $40.00 balance, then the office asks to write it off; only the owner can approve.
    await pay(h, 'INV-0301', 1111);
    h.assert((await ledgerBal(h, 'INV-0301')).balance === 4000, 'expected $40.00 left');
    await h.role('office'); await h.go('#/invoice/INV-0301');
    await h.act('inv-writeoff', '[data-id="INV-0301"]');
    await h.submit({ reason: 'Bank fees deducted by the customer' });
    s = await h.state();
    const w = L(s).writeoffs.find(x => x.invoiceId === 'INV-0301');
    h.assert(w?.status === 'pending' && (await ledgerBal(h, 'INV-0301')).balance === 4000, 'write-off applied without owner approval');
    h.assert(await h.page.locator('#view [data-act="woff-approve"]').count() === 0, 'office was offered the approve button');
    h.assert(JSON.stringify(s).includes(`Write-off ${w.id}: $40.00 on INV-0301 (`) && JSON.stringify(s).includes('needs your approval'), 'owner not notified');
    await h.role('owner'); await h.go('#/invoice/INV-0301');
    await h.act('woff-approve', `[data-id="${w.id}"]`); await h.page.waitForTimeout(150);
    s = await h.state();
    const w2 = L(s).writeoffs.find(x => x.id === w.id);
    const wcn = L(s).credits.find(c => c.id === w2.creditId);
    h.assert(w2.status === 'approved' && /owner/i.test(w2.approvedBy) && wcn?.kind === 'writeoff' && wcn.cents === 4000, 'write-off not approved by the owner');
    const wBody = item(s, `xero:creditnote:${wcn.id}`).payload.CreditNotes[0];
    h.assert(wBody.LineItems[0].AccountCode === '684' && wBody.LineAmountTypes === 'Inclusive' && validateCreditNote(wBody).length === 0, 'write-off not posted to Bad debts (684)');
    h.assert(s.money.invoices.find(i => i.id === 'INV-0301').state === 'PAID' && (await ledgerBal(h, 'INV-0301')).balance === 0, 'invoice not settled after the write-off');
    // A large balance can't be written off here.
    await h.go('#/invoice/INV-0291'); h.assert(await h.page.locator('#view [data-act="inv-writeoff"]').count() === 0, 'write-off offered on a $4,532 balance');
    await h.go('#/ar');
    h.assert(await h.page.locator('#view tr[data-inv="INV-0301"], #view tr[data-inv="INV-0304"]').count() === 0, 'settled invoices still in receivables');
    await h.go('#/statement/C-001'); await h.see('Write-off (bad debt)');
  },

  'INT-06': async h => {
    // Part-paid INV-0301 ($500 deposit) can't be voided or edited.
    await h.open('#/invoice/INV-0301');
    await h.see("can't be edited or voided");
    await h.act('inv-void', '[data-id="INV-0301"]');
    await toastHas(h, /can't be edited or voided/);
    await h.act('inv-edit', '[data-id="INV-0301"]');
    await toastHas(h, /credit note/);
    let s = await h.state();
    h.assert(s.money.invoices.find(i => i.id === 'INV-0301').state === 'AUTHORISED', 'part-paid invoice changed');
    // A paid invoice can't be voided either.
    await h.go('#/invoice/INV-0289'); await h.act('inv-void', '[data-id="INV-0289"]');
    await toastHas(h, /paid/);
    // Void an unpaid one.
    await h.go('#/invoice/INV-0295'); await h.act('inv-void', '[data-id="INV-0295"]');
    await h.submit({ reason: 'Raised against the wrong site' });
    s = await h.state();
    h.assert(s.money.invoices.find(i => i.id === 'INV-0295').state === 'VOIDED', 'unpaid invoice not voided');
    h.assert(item(s, 'xero:invoice-status:INV-0295:VOIDED')?.payload.Invoices[0].Status === 'VOIDED', 'void not pushed to Xero');
    // Credit and reissue an unpaid NZ invoice with a corrected amount; both documents are linked.
    await h.go('#/invoice/INV-0303'); await h.act('inv-reissue', '[data-id="INV-0303"]');
    await h.submit({ ex0: 500, reason: 'Corrected bay count' });
    s = await h.state();
    const n = s.money.invoices.find(i => i.reissueOf === 'INV-0303');
    h.assert(n && n.cents === 50000 && n.state === 'AUTHORISED', 'reissued invoice missing or wrong');
    const rc = L(s).credits.find(c => c.kind === 'reissue' && c.invoiceId === 'INV-0303');
    h.assert(rc && rc.cents === 70150 && n.creditId === rc.id, 'original not credited in full before reissue');
    h.assert(validateInvoice(item(s, `xero:invoice:${n.id}`).payload).length === 0, 'reissued invoice body invalid');
    h.assert((await h.page.locator('#inv-links').innerText()).includes(`Reissue of INV-0303 (credited by ${rc.id})`), 'new invoice does not link back to the original');
    await h.go('#/invoice/INV-0303');
    h.assert((await h.page.locator('#inv-links').innerText()).includes(`Reissued as ${n.id} after credit note ${rc.id}`), 'original does not link to the reissue');
    // The paid-in-full original can't be reissued twice; receivables show only the new one.
    await h.act('inv-void', '[data-id="INV-0303"]'); await toastHas(h, /can't be edited or voided|credited/);
    await h.go('#/ar');
    h.assert(await h.page.locator('#view tr[data-inv="INV-0303"]').count() === 0 && await h.page.locator('#view tr[data-inv="INV-0295"]').count() === 0, 'credited/voided invoices still in receivables');
    h.assert((await h.page.locator(`#view tr[data-inv="${n.id}"]`).innerText()).includes('$575.00'), 'reissued invoice not in receivables at $575.00 (NZ GST 15%)');
  },

  'INT-07': async h => {
    await nodeTests(h, 'integrations/test/graph.test.mjs', ['Client-credentials', 'sendMail', 'transactionId', '429', 'validationToken', 'delta']);
    // A visitor books online; the office confirms. The Graph bodies queued by the playground are accepted by the
    // strict Graph mock: create (with transactionId, replay de-duplicated) then PATCH.
    await h.open('#/book', 'visitor');
    const slot = h.page.locator('#view [data-act="book-slot"]').first(); await slot.waitFor(); await slot.click();
    await h.submit({ name: 'Nina Coles', email: 'nina@ridgefreight.example', phone: '0400 999 111', company: 'Ridge Freight', location: 'Wetherill Park NSW 2164', size: '80 bays', message: 'Forklift hit an upright', consent: true });
    await h.see('your booking is in');
    let s = await h.state();
    const b = s.growth.bookings.find(x => s.leads.find(l => l.id === x.leadId)?.company === 'Ridge Freight');
    const create = item(s, `m365:event:${b.id}`);
    h.assert(create?.status === 'done' && create.payload.transactionId && create.payload.showAs === 'tentative', 'no Graph create with a transactionId queued');
    await h.role('owner'); await h.go('#/bookings');
    await h.act('booking-confirm', `[data-id="${b.id}"]`);
    s = await h.state();
    const upd = item(s, `m365:event:${b.id}:update`);
    h.assert(upd?.status === 'done' && upd.payload.showAs === 'busy' && !('transactionId' in upd.payload), 'confirm did not queue a PATCH');
    const g = await startGraphMock({ mailboxes: ['inspections@rackvant.example'] });
    try {
      const c = new GraphClient({ tenantId: g.tenantId, clientId: g.clientId, clientSecret: g.clientSecret, loginUrl: g.loginUrl, apiUrl: g.apiUrl });
      const ev = await c.request('POST', '/users/inspections@rackvant.example/events', { body: create.payload, expect: 201 });
      const again = await c.request('POST', '/users/inspections@rackvant.example/events', { body: create.payload, expect: 201 });
      h.assert(ev.id === again.id && g.state.events.size === 1, 'replayed create made a second event');
      const p = await c.request('PATCH', `/users/inspections@rackvant.example/events/${ev.id}`, { body: upd.payload });
      h.assert(p.showAs === 'busy', 'PATCH not applied');
      await c.request('POST', `/users/inspections@rackvant.example/events/${ev.id}/cancel`, { body: { comment: 'check' }, expect: 202 });
      h.assert(g.state.events.get(ev.id).isCancelled, 'cancel not applied');
    } finally { await g.close(); }
    await h.go('#/sync'); await h.see(`m365:event:${b.id}`);
  },

  'INT-08': async h => {
    const CRED = ['XERO_CLIENT_ID', 'XERO_CLIENT_SECRET', 'XERO_REFRESH_TOKEN', 'XERO_TENANT_ID', 'XERO_TOKEN_FILE', 'GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET', 'GRAPH_TEST_MAILBOX'];
    const run = env => { try { return { code: 0, out: h.node('env', [...CRED.flatMap(k => ['-u', k]), ...Object.entries(env).map(([k, v]) => `${k}=${v}`), 'node', 'integrations/smoke.mjs']) }; } catch (e) { return { code: e.status, out: String(e.stdout || '') }; } };
    // 1. No credentials: skipped, never passed.
    let r = run({});
    h.assert(r.code === 0 && /SKIPPED: no test-account credentials/.test(r.out) && /RESULT: skipped/.test(r.out) && !/passed/i.test(r.out), `without credentials it must report skipped: ${r.out.slice(0, 200)}`);
    // 2. Against the mocks with a demo organisation: the full flow passes.
    const mocks = async args => {
      const p = spawn('node', ['integrations/mocks.mjs', ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
      const line = await new Promise((ok, no) => { let b = ''; p.stdout.on('data', d => { b += d; if (b.includes('\n')) ok(b.split('\n')[0]); }); p.on('exit', c => no(new Error(`mocks exited ${c}`))); setTimeout(() => no(new Error('mocks did not start')), 5000); });
      return { p, env: JSON.parse(line).env };
    };
    let mk = await mocks(['--org=Demo Company (AU)']);
    try {
      r = run(mk.env);
      h.assert(r.code === 0 && /RESULT: passed/.test(r.out), `smoke against a demo company should pass: ${r.out.split('\n').filter(l => /✗|FAILED|REFUSED/.test(l)).join(' ')}`);
      for (const step of ['Invoice created', 'Part payment recorded', 'Partial credit note allocated', 'Calendar event created with transactionId', 'Calendar event updated', 'Calendar event cancelled', 'cleaned up: invoice (void)']) h.assert(r.out.includes(step), `smoke output missing "${step}"`);
    } finally { mk.p.kill(); }
    // 3. A real-looking business organisation: refused before anything is written.
    mk = await mocks(['--org=Harbourline Logistics Pty Ltd']);
    try {
      r = run(mk.env);
      h.assert(r.code === 3 && /REFUSED/.test(r.out) && /RESULT: refused/.test(r.out) && !/Invoice created/.test(r.out), `a non-demo organisation must be refused: ${r.out.slice(0, 300)}`);
    } finally { mk.p.kill(); }
    // 4. A demo Xero file but a mailbox on a real company domain: refused.
    mk = await mocks(['--org=Demo Company (AU)', '--mailbox=bookings@harbourline.com.au']);
    try {
      r = run(mk.env);
      h.assert(r.code === 3 && /not on an \*\.onmicrosoft\.com/.test(r.out) && !/Invoice created/.test(r.out), 'a non-developer Graph tenant must be refused');
    } finally { mk.p.kill(); }
  },
};
