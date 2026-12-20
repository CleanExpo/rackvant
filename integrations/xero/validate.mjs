// Strict request-shape validation for the Xero mock (and for checks that test the playground's payloads).
// Returns a list of problems; an empty list means the body matches the documented shape.
// Field names and enums: https://developer.xero.com/documentation/api/accounting/invoices ,
// .../creditnotes , .../payments , .../banktransactions , .../types (TaxType, LineAmountTypes).
import { TAX_RATES, LINE_AMOUNT_TYPES } from './mappers.mjs';

const isDate = v => v == null || /^\d{4}-\d{2}-\d{2}(T[\d:.]+)?$/.test(v);
const num = v => typeof v === 'number' && Number.isFinite(v);
const money2 = v => num(v) && Math.abs(Math.round(v * 100) - v * 100) < 1e-6;
const KNOWN_INVOICE_KEYS = new Set(['Type', 'InvoiceID', 'InvoiceNumber', 'Reference', 'Contact', 'Date', 'DueDate', 'CurrencyCode', 'CurrencyRate', 'Status', 'LineAmountTypes', 'LineItems', 'BrandingThemeID', 'Url', 'SentToContact', 'ExpectedPaymentDate', 'PlannedPaymentDate', 'SubTotal', 'TotalTax', 'Total']);
const KNOWN_LINE_KEYS = new Set(['LineItemID', 'ItemCode', 'Description', 'Quantity', 'UnitAmount', 'AccountCode', 'AccountID', 'TaxType', 'TaxAmount', 'LineAmount', 'DiscountRate', 'DiscountAmount', 'Tracking']);

function contact(c, where, out) {
  if (!c || typeof c !== 'object') return out.push(`${where}: Contact is required`);
  if (!c.ContactID && !c.Name) out.push(`${where}: Contact needs ContactID or Name`);
}
function lines(list, where, out, { lineAmountTypes, needAccount = true } = {}) {
  if (!Array.isArray(list) || !list.length) return out.push(`${where}: LineItems must be a non-empty array`);
  list.forEach((l, i) => {
    const w = `${where}.LineItems[${i}]`;
    for (const k of Object.keys(l)) if (!KNOWN_LINE_KEYS.has(k)) out.push(`${w}: unknown field ${k}`);
    if (!l.Description || typeof l.Description !== 'string') out.push(`${w}: Description is required`);
    if (l.Quantity != null && !num(l.Quantity)) out.push(`${w}: Quantity must be a number`);
    if (l.UnitAmount != null && !num(l.UnitAmount)) out.push(`${w}: UnitAmount must be a number`);
    if (l.UnitAmount == null && l.LineAmount == null) out.push(`${w}: UnitAmount or LineAmount is required`);
    if (needAccount && !l.AccountCode && !l.AccountID && !l.ItemCode) out.push(`${w}: AccountCode is required`);
    if (l.AccountCode != null && typeof l.AccountCode !== 'string') out.push(`${w}: AccountCode must be a string`);
    if (lineAmountTypes !== 'NoTax' && l.TaxType != null && !(l.TaxType in TAX_RATES)) out.push(`${w}: TaxType ${l.TaxType} is not a valid tax type`);
    if (l.Tracking != null) {
      if (!Array.isArray(l.Tracking) || l.Tracking.length > 2) out.push(`${w}: Tracking must be an array of at most 2 categories`);
      else l.Tracking.forEach((t, k) => { if (!t?.Name || !t?.Option) out.push(`${w}.Tracking[${k}]: Name and Option are required`); });
    }
  });
}

export function validateInvoice(inv, where = 'Invoice') {
  const out = [];
  if (!inv || typeof inv !== 'object') return [`${where}: body must be an object`];
  for (const k of Object.keys(inv)) if (!KNOWN_INVOICE_KEYS.has(k)) out.push(`${where}: unknown field ${k}`);
  if (!['ACCREC', 'ACCPAY'].includes(inv.Type)) out.push(`${where}: Type must be ACCREC or ACCPAY`);
  contact(inv.Contact, where, out);
  if (inv.LineAmountTypes != null && !LINE_AMOUNT_TYPES.includes(inv.LineAmountTypes)) out.push(`${where}: LineAmountTypes must be Exclusive, Inclusive or NoTax`);
  if (inv.Status != null && !['DRAFT', 'SUBMITTED', 'AUTHORISED'].includes(inv.Status)) out.push(`${where}: Status on create must be DRAFT, SUBMITTED or AUTHORISED`);
  if (!isDate(inv.Date) || !isDate(inv.DueDate)) out.push(`${where}: Date and DueDate must be YYYY-MM-DD`);
  if (inv.Status === 'AUTHORISED' && !inv.DueDate) out.push(`${where}: an AUTHORISED invoice needs a DueDate`);
  if (inv.CurrencyCode != null && !/^[A-Z]{3}$/.test(inv.CurrencyCode)) out.push(`${where}: CurrencyCode must be ISO 4217`);
  lines(inv.LineItems, where, out, { lineAmountTypes: inv.LineAmountTypes });
  return out;
}
export function validateCreditNote(cn, where = 'CreditNote') {
  const out = [];
  if (!['ACCRECCREDIT', 'ACCPAYCREDIT'].includes(cn?.Type)) out.push(`${where}: Type must be ACCRECCREDIT or ACCPAYCREDIT`);
  contact(cn?.Contact, where, out);
  if (cn?.LineAmountTypes != null && !LINE_AMOUNT_TYPES.includes(cn.LineAmountTypes)) out.push(`${where}: LineAmountTypes must be Exclusive, Inclusive or NoTax`);
  if (cn?.Status != null && !['DRAFT', 'SUBMITTED', 'AUTHORISED'].includes(cn.Status)) out.push(`${where}: Status must be DRAFT, SUBMITTED or AUTHORISED`);
  if (!isDate(cn?.Date)) out.push(`${where}: Date must be YYYY-MM-DD`);
  lines(cn?.LineItems, where, out, { lineAmountTypes: cn?.LineAmountTypes });
  return out;
}
export function validatePayment(p, where = 'Payment') {
  const out = [];
  if (!p?.Invoice?.InvoiceID && !p?.Invoice?.InvoiceNumber && !p?.CreditNote && !p?.Overpayment) out.push(`${where}: Invoice (InvoiceID or InvoiceNumber) is required`);
  if (!p?.Account?.Code && !p?.Account?.AccountID) out.push(`${where}: Account (Code or AccountID) is required`);
  if (!p?.Date || !isDate(p.Date)) out.push(`${where}: Date is required (YYYY-MM-DD)`);
  if (!money2(p?.Amount) || p.Amount <= 0) out.push(`${where}: Amount must be a positive number with at most 2 decimals`);
  return out;
}
export function validateAllocations(body, where = 'Allocations') {
  const out = [];
  const list = body?.Allocations;
  if (!Array.isArray(list) || !list.length) return [`${where}: Allocations must be a non-empty array`];
  list.forEach((a, i) => {
    if (!money2(a.Amount) || a.Amount <= 0) out.push(`${where}[${i}]: Amount must be positive`);
    if (!a.Invoice?.InvoiceID) out.push(`${where}[${i}]: Invoice.InvoiceID is required`);
    if (a.Date != null && !isDate(a.Date)) out.push(`${where}[${i}]: Date must be YYYY-MM-DD`);
  });
  return out;
}
export function validateBankTransaction(bt, where = 'BankTransaction') {
  const out = [];
  if (!['RECEIVE', 'SPEND', 'RECEIVE-OVERPAYMENT', 'SPEND-OVERPAYMENT', 'RECEIVE-PREPAYMENT', 'SPEND-PREPAYMENT'].includes(bt?.Type)) out.push(`${where}: Type is not a bank transaction type`);
  contact(bt?.Contact, where, out);
  if (!bt?.BankAccount?.Code && !bt?.BankAccount?.AccountID) out.push(`${where}: BankAccount is required`);
  if (/OVERPAYMENT/.test(bt?.Type || '')) {
    if (bt.LineAmountTypes !== 'NoTax') out.push(`${where}: an overpayment must use LineAmountTypes NoTax`);
    if (!Array.isArray(bt.LineItems) || bt.LineItems.length !== 1) out.push(`${where}: an overpayment has exactly one line`);
    else if (!money2(bt.LineItems[0].LineAmount) || bt.LineItems[0].LineAmount <= 0) out.push(`${where}: the overpayment line needs a positive LineAmount`);
  } else lines(bt?.LineItems, where, out, { lineAmountTypes: bt?.LineAmountTypes });
  return out;
}
