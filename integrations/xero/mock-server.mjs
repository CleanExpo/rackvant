// Strict mock of the Xero identity service and Accounting API (node:http, no dependencies).
// It enforces what the real API documents and returns documented-shape responses:
//   - POST /connect/token: Basic client auth, form-encoded grant; refresh tokens ROTATE (a used one is rejected).
//   - GET /connections: Bearer token; tenants of type ORGANISATION.
//   - /api.xro/2.0/*: Bearer token (401 TokenExpired once expired), Xero-Tenant-Id of a connected tenant (403),
//     Accept: application/json, Content-Type: application/json on writes, Idempotency-Key on writes (this mock
//     REQUIRES it, to prove the client sends it; the real API treats it as optional), per-minute limit with 429
//     + Retry-After + X-Rate-Limit-Problem, and X-MinLimit-Remaining / X-DayLimit-Remaining /
//     X-AppMinLimit-Remaining on every response.
//   - Business rules: payments only on AUTHORISED invoices and never more than AmountDue; allocations never more
//     than the credit remaining or the invoice due; VOIDED only for AUTHORISED invoices with nothing paid or
//     credited; DELETED only for DRAFT/SUBMITTED.
// Use: const m = await startXeroMock({ org: { Name: 'Demo Company (AU)', IsDemoCompany: true, Class: 'DEMO' } });
//      m.url ; m.state ; m.fail429(n) ; m.expireTokens() ; await m.close()
// CLI: node integrations/xero/mock-server.mjs --port=0 --org="Demo Company (AU)" [--demo=false]
import { createServer } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { validateInvoice, validateCreditNote, validatePayment, validateAllocations, validateBankTransaction } from './validate.mjs';
import { xeroTotals, toCents, dollars } from './mappers.mjs';

const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
const validation = (res, msgs, extra = {}) => json(res, 400, { ErrorNumber: 10, Type: 'ValidationException', Message: 'A validation exception occurred', Elements: [{ ValidationErrors: msgs.map(Message => ({ Message })), ...extra }] }, res.limitHeaders);
const today = () => new Date().toISOString().slice(0, 10);
const readBody = req => new Promise((ok, no) => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); }); req.on('end', () => ok(b)); req.on('error', no); });

export async function startXeroMock({ port = 0, clientId = 'mock-client-id', clientSecret = 'mock-client-secret', refreshToken = 'mock-refresh-0', org = {}, minuteLimit = 60, tokenTtl = 1800, log = () => {} } = {}) {
  const tenantId = randomUUID();
  const organisation = { OrganisationID: tenantId, APIKey: '', Name: 'Demo Company (AU)', LegalName: 'Demo Company (AU)', PaysTax: true, Version: 'AU', OrganisationType: 'COMPANY', BaseCurrency: 'AUD', CountryCode: 'AU', IsDemoCompany: true, OrganisationStatus: 'ACTIVE', Class: 'DEMO', Edition: 'BUSINESS', ShortCode: '!mock', ...org };
  if (org.Name && org.IsDemoCompany === undefined) organisation.IsDemoCompany = /^Demo Company/.test(org.Name);
  if (org.Name && org.Class === undefined) organisation.Class = organisation.IsDemoCompany ? 'DEMO' : 'STANDARD';
  const S = {
    refresh: new Set([refreshToken]), used: new Set(), access: new Map(), // token -> expires ms
    contacts: new Map(), invoices: new Map(), creditNotes: new Map(), payments: new Map(), overpayments: new Map(), bank: new Map(),
    idem: new Map(), // key -> { hash, status, body }
    calls: [], minute: [], fail429: 0, failNext401: 0, requests: [], dayRemaining: 5000,
  };
  const accounts = new Set(['090', '200', '260', '310', '400', '684', '610']);
  const contactFor = c => {
    if (c.ContactID) { const x = S.contacts.get(c.ContactID); return x || null; }
    let x = [...S.contacts.values()].find(k => k.Name === c.Name);
    if (!x) { x = { ContactID: randomUUID(), Name: c.Name, ContactStatus: 'ACTIVE' }; S.contacts.set(x.ContactID, x); }
    return x;
  };
  const findInvoice = ref => S.invoices.get(ref) || [...S.invoices.values()].find(i => i.InvoiceNumber === ref);
  const recalc = inv => {
    inv.AmountDue = dollars(toCents(inv.Total) - toCents(inv.AmountPaid) - toCents(inv.AmountCredited));
    if (inv.Status === 'AUTHORISED' && toCents(inv.AmountDue) === 0) { inv.Status = 'PAID'; inv.FullyPaidOnDate = today(); }
  };
  const limitHeaders = () => ({ 'X-MinLimit-Remaining': String(Math.max(0, minuteLimit - S.minute.length)), 'X-DayLimit-Remaining': String(S.dayRemaining), 'X-AppMinLimit-Remaining': '9999' });
  const envelope = (key, list) => ({ Id: randomUUID(), Status: 'OK', ProviderName: 'RACKVANT mock', DateTimeUTC: `/Date(${Date.now()})/`, [key]: list });

  function makeDoc(kind, d) {
    const t = xeroTotals(d);
    const c = contactFor(d.Contact);
    if (!c) throw Object.assign(new Error(`Contact ${d.Contact.ContactID} could not be found`), { validation: true });
    const base = { Type: d.Type, Contact: { ContactID: c.ContactID, Name: c.Name }, Date: d.Date || today(), Status: d.Status || 'DRAFT', LineAmountTypes: d.LineAmountTypes || 'Exclusive', CurrencyCode: d.CurrencyCode || organisation.BaseCurrency, Reference: d.Reference || '',
      LineItems: d.LineItems.map(l => ({ ...l, LineItemID: randomUUID(), LineAmount: dollars(toCents((l.Quantity ?? 1) * (l.UnitAmount ?? l.LineAmount))) })), SubTotal: dollars(t.sub), TotalTax: dollars(t.tax), Total: dollars(t.total), UpdatedDateUTC: `/Date(${Date.now()})/` };
    if (kind === 'invoice') {
      const n = S.invoices.size + 1;
      return { ...base, InvoiceID: randomUUID(), InvoiceNumber: d.InvoiceNumber || `INV-${String(n).padStart(4, '0')}`, DueDate: d.DueDate || null, AmountPaid: 0, AmountCredited: 0, AmountDue: dollars(t.total), Payments: [], CreditNotes: [], Overpayments: [] };
    }
    const n = S.creditNotes.size + 1;
    return { ...base, CreditNoteID: randomUUID(), CreditNoteNumber: d.CreditNoteNumber || `CN-${String(n).padStart(4, '0')}`, RemainingCredit: dollars(t.total), Allocations: [] };
  }
  function allocate(res, src, srcKey, body, kind) {
    const errs = validateAllocations(body);
    if (errs.length) return validation(res, errs);
    if (!['AUTHORISED', 'PAID'].includes(src.Status)) return validation(res, [`The ${kind} must be AUTHORISED before it can be allocated`]);
    const out = [];
    for (const a of body.Allocations) {
      const inv = S.invoices.get(a.Invoice.InvoiceID);
      if (!inv) return validation(res, [`Invoice ${a.Invoice.InvoiceID} could not be found`]);
      if (inv.Contact.ContactID !== src.Contact.ContactID) return validation(res, ['The invoice and the credit belong to different contacts']);
      if (inv.Status !== 'AUTHORISED') return validation(res, [`Invoice ${inv.InvoiceNumber} is ${inv.Status}; only AUTHORISED invoices can be allocated to`]);
      const amt = toCents(a.Amount);
      if (amt > toCents(src.RemainingCredit)) return validation(res, [`The amount allocated is more than the remaining credit (${src.RemainingCredit})`]);
      if (amt > toCents(inv.AmountDue)) return validation(res, [`The amount allocated is more than the amount due on invoice ${inv.InvoiceNumber} (${inv.AmountDue})`]);
      src.RemainingCredit = dollars(toCents(src.RemainingCredit) - amt);
      if (toCents(src.RemainingCredit) === 0) src.Status = 'PAID';
      inv.AmountCredited = dollars(toCents(inv.AmountCredited) + amt);
      const al = { AllocationID: randomUUID(), Amount: a.Amount, Date: a.Date || today(), Invoice: { InvoiceID: inv.InvoiceID, InvoiceNumber: inv.InvoiceNumber }, [srcKey]: { [`${srcKey}ID`]: src[`${srcKey}ID`] } };
      src.Allocations.push(al); (inv[`${srcKey}s`] ??= []).push({ [`${srcKey}ID`]: src[`${srcKey}ID`], Amount: a.Amount });
      recalc(inv); out.push(al);
    }
    return json(res, 200, envelope('Allocations', out), res.limitHeaders);
  }

  async function api(req, res, path, body) {
    const m = req.method;
    let p;
    // ----- Organisation -----
    if (m === 'GET' && path === '/Organisation') return json(res, 200, envelope('Organisations', [organisation]), res.limitHeaders);
    // ----- Contacts -----
    if ((m === 'PUT' || m === 'POST') && path === '/Contacts') {
      const list = body?.Contacts; if (!Array.isArray(list) || !list.length) return validation(res, ['Contacts must be a non-empty array']);
      const errs = list.flatMap((c, i) => (c.Name || c.ContactID ? [] : [`Contacts[${i}]: Name is required`])); if (errs.length) return validation(res, errs);
      return json(res, 200, envelope('Contacts', list.map(c => Object.assign(contactFor(c), c, { ContactID: contactFor(c).ContactID }))), res.limitHeaders);
    }
    // ----- Invoices -----
    if (m === 'PUT' && path === '/Invoices') {
      const list = body?.Invoices; if (!Array.isArray(list) || !list.length) return validation(res, ['Invoices must be a non-empty array']);
      const errs = list.flatMap((x, i) => validateInvoice(x, `Invoices[${i}]`));
      for (const x of list) if (x.InvoiceNumber && findInvoice(x.InvoiceNumber)) errs.push(`Invoice # must be unique (${x.InvoiceNumber})`);
      if (errs.length) return validation(res, errs);
      const made = list.map(x => { const inv = makeDoc('invoice', x); S.invoices.set(inv.InvoiceID, inv); return inv; });
      return json(res, 200, envelope('Invoices', made), res.limitHeaders);
    }
    if (m === 'GET' && (p = path.match(/^\/Invoices\/([^/]+)$/))) { const inv = findInvoice(decodeURIComponent(p[1])); return inv ? json(res, 200, envelope('Invoices', [inv]), res.limitHeaders) : json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders); }
    if (m === 'POST' && (p = path.match(/^\/Invoices\/([^/]+)$/))) {
      const inv = findInvoice(decodeURIComponent(p[1])); if (!inv) return json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders);
      const upd = body?.Invoices?.[0] || body; if (!upd || typeof upd !== 'object') return validation(res, ['Body must contain an invoice']);
      if (upd.Status === 'VOIDED') {
        if (inv.Status !== 'AUTHORISED') return validation(res, [`Invoice ${inv.InvoiceNumber} is ${inv.Status}: only AUTHORISED invoices can be voided`]);
        if (toCents(inv.AmountPaid) > 0 || toCents(inv.AmountCredited) > 0) return validation(res, ['This document cannot be voided because it has payments or credit allocated. Remove them first.']);
        inv.Status = 'VOIDED';
      } else if (upd.Status === 'DELETED') {
        if (!['DRAFT', 'SUBMITTED'].includes(inv.Status)) return validation(res, [`Invoice ${inv.InvoiceNumber} is ${inv.Status}: only DRAFT or SUBMITTED invoices can be deleted`]);
        inv.Status = 'DELETED';
      } else {
        if (['PAID', 'VOIDED', 'DELETED'].includes(inv.Status) || toCents(inv.AmountPaid) > 0) return validation(res, [`Invoice ${inv.InvoiceNumber} has payments or is ${inv.Status} and can't be edited`]);
        if (upd.Status && !['DRAFT', 'SUBMITTED', 'AUTHORISED'].includes(upd.Status)) return validation(res, [`Status ${upd.Status} is not allowed here`]);
        if (upd.LineItems) { const errs = validateInvoice({ ...inv, ...upd, LineItems: upd.LineItems, InvoiceID: undefined, AmountDue: undefined }, 'Invoice').filter(e => !/unknown field/.test(e)); if (errs.length) return validation(res, errs); const fresh = makeDoc('invoice', { ...inv, ...upd }); Object.assign(inv, { LineItems: fresh.LineItems, SubTotal: fresh.SubTotal, TotalTax: fresh.TotalTax, Total: fresh.Total }); }
        for (const k of ['Status', 'DueDate', 'Reference', 'Date']) if (upd[k] != null) inv[k] = upd[k];
        recalc(inv);
      }
      return json(res, 200, envelope('Invoices', [inv]), res.limitHeaders);
    }
    // ----- Payments -----
    if (m === 'PUT' && path === '/Payments') {
      const list = body?.Payments || [body];
      const errs = list.flatMap((x, i) => validatePayment(x, `Payments[${i}]`)); if (errs.length) return validation(res, errs);
      const out = [];
      for (const x of list) {
        const inv = findInvoice(x.Invoice.InvoiceID || x.Invoice.InvoiceNumber);
        if (!inv) return validation(res, ['Invoice could not be found']);
        if (inv.Status !== 'AUTHORISED') return validation(res, [`Payments can only be made against Authorised documents (${inv.InvoiceNumber} is ${inv.Status})`]);
        if (!accounts.has(x.Account.Code)) return validation(res, [`Account code ${x.Account.Code} is not a valid bank account`]);
        if (toCents(x.Amount) > toCents(inv.AmountDue)) return validation(res, [`Payment amount exceeds the amount outstanding on this document (${inv.AmountDue})`]);
        const pay = { PaymentID: randomUUID(), Date: x.Date, Amount: x.Amount, Reference: x.Reference || '', Status: 'AUTHORISED', PaymentType: 'ACCRECPAYMENT', Account: { Code: x.Account.Code }, Invoice: { InvoiceID: inv.InvoiceID, InvoiceNumber: inv.InvoiceNumber } };
        S.payments.set(pay.PaymentID, pay); inv.AmountPaid = dollars(toCents(inv.AmountPaid) + toCents(x.Amount)); inv.Payments.push({ PaymentID: pay.PaymentID, Amount: x.Amount, Date: x.Date }); recalc(inv);
        out.push(pay);
      }
      return json(res, 200, envelope('Payments', out), res.limitHeaders);
    }
    if (m === 'POST' && (p = path.match(/^\/Payments\/([^/]+)$/))) {
      const pay = S.payments.get(p[1]); if (!pay) return json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders);
      if (body?.Status !== 'DELETED') return validation(res, ['Only Status DELETED can be set on a payment']);
      if (pay.Status !== 'DELETED') { pay.Status = 'DELETED'; const inv = S.invoices.get(pay.Invoice.InvoiceID); inv.AmountPaid = dollars(toCents(inv.AmountPaid) - toCents(pay.Amount)); if (inv.Status === 'PAID') inv.Status = 'AUTHORISED'; recalc(inv); }
      return json(res, 200, envelope('Payments', [pay]), res.limitHeaders);
    }
    // ----- Credit notes -----
    if (m === 'PUT' && path === '/CreditNotes') {
      const list = body?.CreditNotes; if (!Array.isArray(list) || !list.length) return validation(res, ['CreditNotes must be a non-empty array']);
      const errs = list.flatMap((x, i) => validateCreditNote(x, `CreditNotes[${i}]`)); if (errs.length) return validation(res, errs);
      const made = list.map(x => { const cn = makeDoc('credit', x); S.creditNotes.set(cn.CreditNoteID, cn); return cn; });
      return json(res, 200, envelope('CreditNotes', made), res.limitHeaders);
    }
    if (m === 'GET' && (p = path.match(/^\/CreditNotes\/([^/]+)$/))) { const cn = S.creditNotes.get(p[1]); return cn ? json(res, 200, envelope('CreditNotes', [cn]), res.limitHeaders) : json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders); }
    if (m === 'DELETE' && (p = path.match(/^\/CreditNotes\/([^/]+)\/Allocations\/([^/]+)$/))) {
      const cn = S.creditNotes.get(p[1]); const al = cn?.Allocations.find(a => a.AllocationID === p[2]);
      if (!al) return json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders);
      cn.Allocations = cn.Allocations.filter(a => a !== al); cn.RemainingCredit = dollars(toCents(cn.RemainingCredit) + toCents(al.Amount)); if (cn.Status === 'PAID') cn.Status = 'AUTHORISED';
      const inv = S.invoices.get(al.Invoice.InvoiceID); inv.AmountCredited = dollars(toCents(inv.AmountCredited) - toCents(al.Amount)); if (inv.Status === 'PAID') inv.Status = 'AUTHORISED'; recalc(inv);
      return json(res, 200, envelope('Allocations', [{ ...al, IsDeleted: true }]), res.limitHeaders);
    }
    if (m === 'POST' && (p = path.match(/^\/CreditNotes\/([^/]+)$/))) {
      const cn = S.creditNotes.get(p[1]); if (!cn) return json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders);
      const upd = body?.CreditNotes?.[0] || body;
      if (upd?.Status !== 'VOIDED') return validation(res, ['Only Status VOIDED is supported on this mock']);
      if (cn.Allocations.length) return validation(res, ['This credit note has allocations. Remove them before voiding.']);
      cn.Status = 'VOIDED'; return json(res, 200, envelope('CreditNotes', [cn]), res.limitHeaders);
    }
    if (m === 'PUT' && (p = path.match(/^\/CreditNotes\/([^/]+)\/Allocations$/))) { const cn = S.creditNotes.get(p[1]); if (!cn) return json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders); return allocate(res, cn, 'CreditNote', body, 'credit note'); }
    // ----- Bank transactions (overpayments) -----
    if (m === 'PUT' && path === '/BankTransactions') {
      const list = body?.BankTransactions; if (!Array.isArray(list) || !list.length) return validation(res, ['BankTransactions must be a non-empty array']);
      const errs = list.flatMap((x, i) => validateBankTransaction(x, `BankTransactions[${i}]`)); if (errs.length) return validation(res, errs);
      const out = list.map(x => {
        const c = contactFor(x.Contact); if (!c) throw Object.assign(new Error(`Contact ${x.Contact.ContactID} could not be found`), { validation: true });
        const amt = x.LineItems.reduce((t, l) => t + toCents(l.LineAmount ?? l.UnitAmount), 0);
        const bt = { BankTransactionID: randomUUID(), Type: x.Type, Contact: { ContactID: c.ContactID, Name: c.Name }, BankAccount: x.BankAccount, Date: x.Date || today(), Reference: x.Reference || '', Status: 'AUTHORISED', LineAmountTypes: x.LineAmountTypes, LineItems: x.LineItems.map(l => ({ ...l, TaxType: 'NONE', AccountCode: '610' })), SubTotal: dollars(amt), TotalTax: 0, Total: dollars(amt) };
        if (x.Type === 'RECEIVE-OVERPAYMENT') { const op = { OverpaymentID: randomUUID(), Type: 'RECEIVE-OVERPAYMENT', Contact: bt.Contact, Date: bt.Date, Status: 'AUTHORISED', LineAmountTypes: 'NoTax', SubTotal: bt.Total, TotalTax: 0, Total: bt.Total, RemainingCredit: bt.Total, Allocations: [], CurrencyCode: x.CurrencyCode || organisation.BaseCurrency }; S.overpayments.set(op.OverpaymentID, op); bt.OverpaymentID = op.OverpaymentID; }
        S.bank.set(bt.BankTransactionID, bt); return bt;
      });
      return json(res, 200, envelope('BankTransactions', out), res.limitHeaders);
    }
    if (m === 'GET' && (p = path.match(/^\/Overpayments\/([^/]+)$/))) { const op = S.overpayments.get(p[1]); return op ? json(res, 200, envelope('Overpayments', [op]), res.limitHeaders) : json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders); }
    if (m === 'PUT' && (p = path.match(/^\/Overpayments\/([^/]+)\/Allocations$/))) { const op = S.overpayments.get(p[1]); if (!op) return json(res, 404, { Title: 'Not Found', Status: 404 }, res.limitHeaders); return allocate(res, op, 'Overpayment', body, 'overpayment'); }
    return json(res, 404, { Title: 'Not Found', Status: 404, Detail: `${m} ${path} is not part of this mock` }, res.limitHeaders);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const raw = await readBody(req);
    S.requests.push({ method: req.method, path: url.pathname, headers: { ...req.headers }, body: raw });
    try {
      // ----- identity -----
      if (url.pathname === '/connect/token') {
        if (req.method !== 'POST') return json(res, 405, { error: 'invalid_request' });
        if (!/^application\/x-www-form-urlencoded/.test(req.headers['content-type'] || '')) return json(res, 400, { error: 'invalid_request', error_description: 'form-encoded body required' });
        const want = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
        if (req.headers.authorization !== want) return json(res, 400, { error: 'invalid_client' });
        const f = new URLSearchParams(raw);
        if (f.get('grant_type') === 'refresh_token') {
          const rt = f.get('refresh_token');
          if (!S.refresh.has(rt)) return json(res, 400, { error: 'invalid_grant' }); // reused or unknown: rotation enforced
          S.refresh.delete(rt); S.used.add(rt);
        } else if (f.get('grant_type') === 'authorization_code') {
          if (f.get('code') !== 'mock-code' || !f.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant' });
        } else return json(res, 400, { error: 'unsupported_grant_type' });
        const access = `mock-access-${randomUUID()}`, nextRt = `mock-refresh-${randomUUID()}`;
        S.access.set(access, Date.now() + tokenTtl * 1000); S.refresh.add(nextRt);
        return json(res, 200, { access_token: access, expires_in: tokenTtl, token_type: 'Bearer', refresh_token: nextRt, scope: 'openid offline_access accounting.invoices accounting.payments accounting.contacts accounting.banktransactions accounting.settings.read' });
      }
      // ----- auth for API + connections -----
      const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
      const exp = S.access.get(tok);
      if (!exp || exp < Date.now() || S.failNext401 > 0) {
        if (S.failNext401 > 0) S.failNext401--;
        return json(res, 401, { Type: null, Title: 'Unauthorized', Status: 401, Detail: exp ? 'TokenExpired: token expired' : 'AuthenticationUnsuccessful' }, { 'WWW-Authenticate': 'Bearer error="invalid_token"' });
      }
      if (url.pathname === '/connections') return json(res, 200, [{ id: randomUUID(), authEventId: randomUUID(), tenantId, tenantType: 'ORGANISATION', tenantName: organisation.Name, createdDateUtc: new Date().toISOString(), updatedDateUtc: new Date().toISOString() }]);
      if (!url.pathname.startsWith('/api.xro/2.0/')) return json(res, 404, { Title: 'Not Found', Status: 404 });
      if (req.headers['xero-tenant-id'] !== tenantId) return json(res, 403, { Type: null, Title: 'Forbidden', Status: 403, Detail: 'AuthenticationUnsuccessful: Xero-Tenant-Id missing or not connected' });
      if (!/application\/json/.test(req.headers.accept || '')) return json(res, 406, { Title: 'Not Acceptable', Status: 406, Detail: 'Send Accept: application/json' });
      // ----- rate limit -----
      const now = Date.now(); S.minute = S.minute.filter(t => now - t < 60000);
      if (S.fail429 > 0 || S.minute.length >= minuteLimit) {
        if (S.fail429 > 0) S.fail429--;
        return json(res, 429, { Title: 'Too Many Requests', Status: 429 }, { 'Retry-After': '1', 'X-Rate-Limit-Problem': 'minute', 'X-MinLimit-Remaining': '0', 'X-DayLimit-Remaining': String(S.dayRemaining), 'X-AppMinLimit-Remaining': '9999' });
      }
      S.minute.push(now); S.dayRemaining--;
      res.limitHeaders = limitHeaders();
      const write = ['POST', 'PUT', 'PATCH'].includes(req.method);
      let body;
      if (write) {
        if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { Title: 'Unsupported Media Type', Status: 415 }, res.limitHeaders);
        const key = req.headers['idempotency-key'];
        if (!key) return validation(res, ['Idempotency-Key header is required by this mock on every write']);
        if (key.length > 128) return validation(res, ['Idempotency-Key must be 128 characters or fewer']);
        try { body = JSON.parse(raw || 'null'); } catch { return validation(res, ['Body is not valid JSON']); }
        const hash = createHash('sha256').update(`${req.method} ${url.pathname} ${raw}`).digest('hex');
        const seen = S.idem.get(key);
        if (seen) {
          if (seen.hash !== hash) return validation(res, ['Idempotency-Key was already used with a different request']);
          log(`replay ${key}`);
          res.writeHead(seen.status, { 'Content-Type': 'application/json; charset=utf-8', 'Idempotent-Replayed': 'true', ...res.limitHeaders }); return res.end(seen.body);
        }
        // Capture the response so a replay returns exactly the same thing.
        const end = res.end.bind(res);
        res.end = chunk => { if (res.statusCode < 500) S.idem.set(key, { hash, status: res.statusCode, body: chunk }); return end(chunk); };
      }
      return await api(req, res, url.pathname.slice('/api.xro/2.0'.length), body);
    } catch (e) { if (e.validation) return validation(res, [e.message]); log(e.stack); return json(res, 500, { Title: 'Internal Server Error', Status: 500, Detail: e.message }); }
  });
  await new Promise(ok => server.listen(port, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, tenantId, organisation, state: S, clientId, clientSecret, refreshToken,
    fail429(n = 1) { S.fail429 = n; }, fail401(n = 1) { S.failNext401 = n; },
    expireTokens() { for (const k of S.access.keys()) S.access.set(k, 0); },
    close: () => new Promise(ok => { server.closeAllConnections?.(); server.close(() => ok()); }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = Object.fromEntries(process.argv.slice(2).map(x => { const [k, v = 'true'] = x.replace(/^--/, '').split('='); return [k, v]; }));
  const org = a.org ? { Name: a.org, ...(a.demo ? { IsDemoCompany: a.demo === 'true', Class: a.demo === 'true' ? 'DEMO' : 'STANDARD' } : {}) } : {};
  const m = await startXeroMock({ port: Number(a.port || 0), org });
  console.log(JSON.stringify({ xero: m.url, clientId: m.clientId, clientSecret: m.clientSecret, refreshToken: m.refreshToken, organisation: m.organisation.Name }));
}
