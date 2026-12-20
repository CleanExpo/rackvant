// The Xero mappers live in one pure ES module shared with the browser playground (money.js imports the same
// file), so the CRM and the server adapter can never drift apart.
export * from '../../public/playground/integrations/xero-map.js';
