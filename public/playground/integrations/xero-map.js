// Shared, pure Xero Accounting API mappers: CRM records (amounts in integer cents) -> Xero JSON bodies
// (amounts in dollars). Plain ES module with no Node or browser built-ins, so the same file is used by the
// playground (public/playground/modules/money.js) and by the server-side adapter (integrations/xero/).
//
// Shapes follow the Xero Accounting API reference:
//   Invoices      https://developer.xero.com/documentation/api/accounting/invoices
//   Credit notes  https://developer.xero.com/documentation/api/accounting/creditnotes
//                 (allocation: PUT /CreditNotes/{CreditNoteID}/Allocations)
//   Payments      https://developer.xero.com/documentation/api/accounting/payments
//   Overpayments  https://developer.xero.com/documentation/api/accounting/overpayments
//                 (created as a BankTransaction of Type RECEIVE-OVERPAYMENT; allocated with
//                  PUT /Overpayments/{OverpaymentID}/Allocations; one line, no tax)
//   Types         https://developer.xero.com/documentation/api/accounting/types
// The PUT/POST verbs per endpoint were checked against the official xero-node SDK (v21, accountingApi.js):
// createInvoices PUT, createPayment(s) PUT, createCreditNotes PUT, createCreditNoteAllocation PUT,
// createBankTransactions PUT, createOverpaymentAllocations PUT, updateInvoice POST /Invoices/{InvoiceID}.

export const LINE_AMOUNT_TYPES = ['Exclusive', 'Inclusive', 'NoTax'];
// AU/NZ output tax types used by RACKVANT (Xero tax types: OUTPUT = GST on Income 10% AU, OUTPUT2 = GST on
// Income 15% NZ, EXEMPTOUTPUT = GST-free income, NONE = no GST).
export const TAX_RATES = { OUTPUT: 10, OUTPUT2: 15, EXEMPTOUTPUT: 0, NONE: 0, BASEXCLUDED: 0 };
// Default chart of accounts codes. 200 Sales and 090 Business Bank Account exist in the Xero AU demo company.
// Bad debts has no fixed code in Xero's default AU chart: set it to your own "Bad Debts" expense account.
export const ACCOUNTS = { sales: '200', bank: '090', badDebts: '684' };

export const dollars = c => Math.round(Number(c) || 0) / 100;
export const toCents = d => Math.round(Number(d) * 100);
export const lineTax = (exCents, taxType) => Math.round((exCents * (TAX_RATES[taxType] ?? 0)) / 100);
const day = d => (d ? String(d).slice(0, 10) : undefined);
const strip = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));

// Contact reference: an existing Xero ContactID wins, else the name (Xero matches on name).
export function contactRef(c = {}) {
  if (c.xeroId || c.ContactID) return { ContactID: c.xeroId || c.ContactID };
  if (!c.name && !c.Name) throw new Error('A contact needs a Xero ContactID or a name.');
  return { Name: c.name || c.Name };
}
// Invoice reference: Allocations need an InvoiceID; Payments accept InvoiceID or InvoiceNumber.
export function invoiceRef(inv = {}, { needId = false } = {}) {
  if (inv.xeroId || inv.InvoiceID) return { InvoiceID: inv.xeroId || inv.InvoiceID };
  if (needId) throw new Error(`Invoice ${inv.number || ''} has no Xero InvoiceID yet. Push it to Xero first.`);
  if (!inv.number && !inv.InvoiceNumber) throw new Error('An invoice needs an InvoiceID or InvoiceNumber.');
  return { InvoiceNumber: inv.number || inv.InvoiceNumber };
}

export function toXeroContact(c = {}) {
  const email = c.email || c.contacts?.[0]?.email;
  const tax = (c.country === 'NZ' ? c.gstNumber || c.nzbn : c.abn) || c.taxNumber;
  return strip({ ContactID: c.xeroId, Name: c.name, ContactNumber: c.id, EmailAddress: email, TaxNumber: tax ? String(tax).replace(/\s/g, '') : undefined, DefaultCurrency: c.currency || (c.country === 'NZ' ? 'NZD' : c.country === 'AU' ? 'AUD' : undefined) });
}

// line: { text, code?, qty?, unitCents?, ex (cents, line total ex GST), taxCode, account?, region? }
export function toXeroLine(l = {}, { accountCode = ACCOUNTS.sales, trackingName = 'Region' } = {}) {
  const qty = Number(l.qty) || 1;
  const unit = l.unitCents != null ? l.unitCents : Math.round((l.ex ?? l.cents ?? 0) / qty);
  if (!l.text) throw new Error('Every line needs a description.');
  if (!(l.taxCode in TAX_RATES)) throw new Error(`Unknown Xero tax type "${l.taxCode}".`);
  return strip({
    ItemCode: l.code || undefined,
    Description: String(l.text),
    Quantity: qty,
    UnitAmount: dollars(unit),
    AccountCode: String(l.account || accountCode),
    TaxType: l.taxCode,
    Tracking: l.region ? [{ Name: trackingName, Option: l.region }] : undefined,
  });
}

// CRM invoice -> Xero ACCREC invoice (amounts are tax exclusive; Xero works out GST per line).
// inv: { number, reference, contact, date, dueDate, currency, status, lines, region }
export function toXeroInvoice(inv = {}) {
  if (!inv.lines?.length) throw new Error('An invoice needs at least one line.');
  return strip({
    Type: 'ACCREC',
    InvoiceID: inv.xeroId,
    InvoiceNumber: inv.number,
    Reference: inv.reference,
    Contact: contactRef(inv.contact),
    Date: day(inv.date),
    DueDate: day(inv.dueDate),
    CurrencyCode: inv.currency,
    Status: inv.status || 'DRAFT',
    LineAmountTypes: 'Exclusive',
    LineItems: inv.lines.map(l => toXeroLine({ region: inv.region, ...l }, { accountCode: inv.accountCode })),
  });
}

// Credit note (ACCRECCREDIT). Full or partial: the lines say what is credited. A write-off is a credit note
// coded to the bad-debts account (see toXeroWriteOff).
export function toXeroCreditNote(cn = {}) {
  if (!cn.lines?.length) throw new Error('A credit note needs at least one line.');
  const inclusive = cn.lineAmountTypes === 'Inclusive';
  return strip({
    Type: 'ACCRECCREDIT',
    CreditNoteNumber: cn.number,
    Reference: cn.reference,
    Contact: contactRef(cn.contact),
    Date: day(cn.date),
    CurrencyCode: cn.currency,
    Status: cn.status || 'AUTHORISED',
    LineAmountTypes: inclusive ? 'Inclusive' : 'Exclusive',
    LineItems: cn.lines.map(l => toXeroLine({ region: cn.region, ...l }, { accountCode: cn.accountCode })),
  });
}

// Allocation body for PUT /CreditNotes/{id}/Allocations or PUT /Overpayments/{id}/Allocations.
export function toXeroAllocation({ invoice, cents, date } = {}) {
  if (!(cents > 0)) throw new Error('An allocation needs a positive amount.');
  return { Allocations: [{ Amount: dollars(cents), Invoice: invoiceRef(invoice, { needId: true }), Date: day(date) }] };
}

// Payment against an invoice (PUT /Payments). Amount is the money received, GST inclusive.
export function toXeroPayment({ invoice, cents, date, account = ACCOUNTS.bank, reference } = {}) {
  if (!(cents > 0)) throw new Error('A payment needs a positive amount.');
  return strip({ Invoice: invoiceRef(invoice), Account: { Code: String(account) }, Date: day(date), Amount: dollars(cents), Reference: reference });
}

// Overpayment: money received beyond what was owed, held as customer credit. Xero creates it as a
// RECEIVE-OVERPAYMENT bank transaction with a single, no-tax line (coded by Xero to Accounts Receivable).
export function toXeroOverpayment({ contact, cents, date, account = ACCOUNTS.bank, reference, currency } = {}) {
  if (!(cents > 0)) throw new Error('An overpayment needs a positive amount.');
  return { BankTransactions: [strip({ Type: 'RECEIVE-OVERPAYMENT', Contact: contactRef(contact), BankAccount: { Code: String(account) }, Date: day(date), Reference: reference, CurrencyCode: currency, LineAmountTypes: 'NoTax', LineItems: [{ Description: reference || 'Overpayment held as customer credit', LineAmount: dollars(cents) }] })] };
}

// Write-off of a small unpaid balance: Xero has no write-off button; its guidance is to record bad debts by
// crediting the balance to a bad-debts expense account and allocating that credit to the invoice
// (https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/45104662 : staff point to the
// Xero Central "record a bad debt" article). The balance is GST inclusive, so the line is Inclusive and Xero
// backs the GST out of it; in Australia that reverses the GST on the written-off debt (ATO GSTR 2000/2,
// https://www.ato.gov.au/law/view/document?docid=GST/GSTR20002/NAT/ATO/00001). Confirm with the accountant.
export function toXeroWriteOff({ number, invoice, contact, cents, date, currency, taxCode, account = ACCOUNTS.badDebts } = {}) {
  if (!(cents > 0)) throw new Error('Nothing to write off.');
  const creditNote = toXeroCreditNote({ number, reference: `Write-off of ${invoice?.number || 'invoice'} balance`, contact, date, currency, lineAmountTypes: 'Inclusive', lines: [{ text: `Bad debt written off: balance of ${invoice?.number || 'invoice'}`, ex: cents, qty: 1, unitCents: cents, taxCode, account }] });
  return { creditNote: { CreditNotes: [creditNote] }, allocation: invoice?.xeroId ? toXeroAllocation({ invoice, cents, date }) : null };
}

// Void (AUTHORISED, no payments) or delete (DRAFT/SUBMITTED): POST /Invoices/{InvoiceID}.
export function toXeroInvoiceStatus({ number, xeroId, currentStatus } = {}) {
  const Status = ['DRAFT', 'SUBMITTED'].includes(currentStatus) ? 'DELETED' : 'VOIDED';
  return { Invoices: [strip({ InvoiceID: xeroId, InvoiceNumber: number, Status })] };
}

// Totals as Xero computes them for an Exclusive document: GST rounded per line, then added.
export function xeroTotals(doc = {}) {
  const inclusive = doc.LineAmountTypes === 'Inclusive';
  let sub = 0, tax = 0;
  for (const l of doc.LineItems || []) {
    const amt = toCents((Number(l.Quantity) || 1) * Number(l.UnitAmount ?? l.LineAmount ?? 0));
    const rate = TAX_RATES[l.TaxType] ?? 0;
    if (inclusive) { const t = Math.round((amt * rate) / (100 + rate)); sub += amt - t; tax += t; }
    else { sub += amt; tax += lineTax(amt, l.TaxType); }
  }
  return { sub, tax, total: sub + tax };
}
