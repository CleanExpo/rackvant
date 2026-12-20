// Xero Accounting API client for server-side Node (22+). No dependencies: fetch, node:crypto, node:fs.
//
// OAuth 2.0 (authorization code + refresh token), per https://developer.xero.com/documentation/guides/oauth2/auth-flow/
//   authorize: https://login.xero.com/identity/connect/authorize?response_type=code&client_id&redirect_uri&scope&state
//   token:     POST https://identity.xero.com/connect/token, Authorization: Basic base64(client_id:client_secret),
//              form body grant_type=authorization_code&code&redirect_uri   or   grant_type=refresh_token&refresh_token
//   Access tokens last 30 minutes. Refresh tokens rotate on every use (store the new one) and expire if unused
//   for 60 days. Ask for offline_access to get one.
//   Tenants: GET https://api.xero.com/connections -> [{ id, tenantId, tenantType, tenantName, ... }]; every API
//   call then sends the Xero-Tenant-Id header.
// Scopes: apps created on or after 2 March 2026 use granular scopes (https://developer.xero.com/faq/granular-scopes),
//   e.g. accounting.invoices, accounting.payments, accounting.banktransactions, accounting.contacts,
//   accounting.settings.read. Older apps use accounting.transactions until they move (by September 2027).
// Limits, per https://developer.xero.com/faq/limits : 60 calls a minute and 5 in flight per tenant, 5,000 a day
//   (1,000 on some plans), 10,000 a minute per app. Every response carries X-MinLimit-Remaining,
//   X-DayLimit-Remaining and X-AppMinLimit-Remaining; a 429 carries Retry-After (seconds).
// Idempotency: the SDK sends an Idempotency-Key header on create/update calls (xero-node accountingApi.js);
//   a replay with the same key returns the first result instead of creating a second record.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export const XERO = {
  authorizeUrl: 'https://login.xero.com/identity/connect/authorize',
  identityUrl: 'https://identity.xero.com',
  apiUrl: 'https://api.xero.com',
  scopes: ['openid', 'profile', 'email', 'offline_access', 'accounting.contacts', 'accounting.invoices', 'accounting.payments', 'accounting.banktransactions', 'accounting.settings.read'],
};

export class XeroError extends Error {
  constructor(message, { status, body, headers } = {}) { super(message); this.name = 'XeroError'; this.status = status; this.body = body; this.headers = headers; }
  get validationErrors() { return (this.body?.Elements || []).flatMap(e => (e.ValidationErrors || []).map(v => v.Message)); }
}

// ---------- token stores ----------
// Interface: get() -> { access_token, refresh_token, expires_at (ms) } | null ; set(tokens) -> void.
export class MemoryTokenStore {
  constructor(initial = null) { this.t = initial; }
  async get() { return this.t; }
  async set(t) { this.t = t; }
}
// Writes the rotated refresh token to a file with owner-only permissions. Keep the file out of git.
export class FileTokenStore {
  constructor(path) { this.path = path; }
  async get() { try { return JSON.parse(await readFile(this.path, 'utf8')); } catch { return null; } }
  async set(t) { await mkdir(dirname(this.path), { recursive: true }); await writeFile(this.path, JSON.stringify(t), { mode: 0o600 }); }
}
// Default: start from XERO_REFRESH_TOKEN; if XERO_TOKEN_FILE is set, keep rotated tokens there (otherwise the
// rotated token lives in memory only, and the old env token stops working after this run).
export function defaultTokenStore(env = process.env) {
  const file = env.XERO_TOKEN_FILE ? new FileTokenStore(env.XERO_TOKEN_FILE) : null;
  const mem = new MemoryTokenStore(env.XERO_REFRESH_TOKEN ? { refresh_token: env.XERO_REFRESH_TOKEN, access_token: null, expires_at: 0 } : null);
  if (!file) return mem;
  return { async get() { return (await file.get()) || mem.get(); }, async set(t) { await file.set(t); await mem.set(t); } };
}

const sleepReal = ms => new Promise(r => setTimeout(r, ms));

export class XeroClient {
  constructor({ clientId, clientSecret, tokenStore = new MemoryTokenStore(), tenantId = null, identityUrl = XERO.identityUrl, apiUrl = XERO.apiUrl, fetch: f = globalThis.fetch, sleep = sleepReal, now = () => Date.now(), maxRetries = 4, minuteLimit = 60, concurrency = 5, log = () => {} } = {}) {
    if (!clientId || !clientSecret) throw new Error('XeroClient needs clientId and clientSecret.');
    Object.assign(this, { clientId, clientSecret, tokenStore, tenantId, identityUrl: identityUrl.replace(/\/$/, ''), apiUrl: apiUrl.replace(/\/$/, ''), fetch: f, sleep, now, maxRetries, minuteLimit, concurrency, log });
    this.calls = []; // timestamps of calls in the last minute (our own view of the per-tenant minute limit)
    this.limits = { min: null, day: null, appMin: null, problem: null };
    this.inFlight = 0; this.waiters = [];
    this.stats = { requests: 0, retries429: 0, refreshes: 0, waitedMs: 0 };
  }

  static authorizeUrl({ clientId, redirectUri, scopes = XERO.scopes, state = randomUUID(), base = XERO.authorizeUrl }) {
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: scopes.join(' '), state });
    return { url: `${base}?${q}`, state };
  }

  // ---------- OAuth ----------
  async tokenCall(form) {
    const res = await this.fetch(`${this.identityUrl}/connect/token`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(form).toString() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new XeroError(`Xero token request failed (${res.status}): ${body.error || 'unknown error'}`, { status: res.status, body });
    const t = { access_token: body.access_token, refresh_token: body.refresh_token, expires_at: this.now() + (Number(body.expires_in) || 1800) * 1000, scope: body.scope };
    await this.tokenStore.set(t);
    return t;
  }
  exchangeCode(code, redirectUri) { return this.tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }); }
  async refresh() {
    const cur = await this.tokenStore.get();
    if (!cur?.refresh_token) throw new XeroError('No Xero refresh token. Connect the app first (see integrations/README.md).');
    this.stats.refreshes++;
    return this.tokenCall({ grant_type: 'refresh_token', refresh_token: cur.refresh_token });
  }
  async accessToken() {
    const t = await this.tokenStore.get();
    if (t?.access_token && t.expires_at - this.now() > 60000) return t.access_token; // refresh a minute early
    return (await this.refresh()).access_token;
  }

  // ---------- tenants ----------
  async connections() { return this.request('GET', '/connections', { raw: true, tenant: false }); }
  async selectTenant({ tenantId, tenantName } = {}) {
    const list = await this.connections();
    const orgs = list.filter(c => c.tenantType === 'ORGANISATION');
    const pick = tenantId ? orgs.find(c => c.tenantId === tenantId) : tenantName ? orgs.find(c => c.tenantName === tenantName) : orgs.length === 1 ? orgs[0] : null;
    if (!pick) throw new XeroError(orgs.length ? `Pick a tenant: this connection can reach ${orgs.length} organisations (${orgs.map(o => o.tenantName).join(', ')}).` : 'No Xero organisation is connected to this app.');
    this.tenantId = pick.tenantId; this.tenantName = pick.tenantName;
    return pick;
  }

  // ---------- rate limiting ----------
  async slot() {
    while (this.inFlight >= this.concurrency) await new Promise(r => this.waiters.push(r));
    this.inFlight++;
    for (;;) {
      const t = this.now();
      this.calls = this.calls.filter(x => t - x < 60000);
      const serverSaysZero = this.limits.min === 0 && this.limits.minAt && t - this.limits.minAt < 60000;
      if (this.calls.length < this.minuteLimit && !serverSaysZero) break;
      const wait = serverSaysZero ? 60000 - (t - this.limits.minAt) : 60000 - (t - this.calls[0]) + 5;
      this.log(`Xero minute limit reached: waiting ${Math.ceil(wait / 1000)} s`);
      this.stats.waitedMs += wait; await this.sleep(wait);
      if (serverSaysZero) this.limits.min = null;
    }
    this.calls.push(this.now());
  }
  release() { this.inFlight--; this.waiters.shift()?.(); }
  readLimits(h) {
    const n = k => (h.get(k) == null ? null : Number(h.get(k)));
    this.limits = { min: n('x-minlimit-remaining'), minAt: this.now(), day: n('x-daylimit-remaining'), appMin: n('x-appminlimit-remaining'), problem: h.get('x-rate-limit-problem') };
  }

  // ---------- core request ----------
  // opts: { body, query, idempotencyKey, raw (path is not under /api.xro/2.0), tenant (send Xero-Tenant-Id) }
  async request(method, path, { body, query, idempotencyKey, raw = false, tenant = true } = {}) {
    const write = ['POST', 'PUT', 'PATCH'].includes(method);
    if (write && !idempotencyKey) idempotencyKey = randomUUID();
    if (idempotencyKey && String(idempotencyKey).length > 128) throw new Error('Idempotency-Key must be 128 characters or fewer.');
    if (tenant && !this.tenantId) throw new Error('Select a tenant first (selectTenant).');
    const url = `${this.apiUrl}${raw ? '' : '/api.xro/2.0'}${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
    let refreshed = false;
    for (let attempt = 1; ; attempt++) {
      const token = await this.accessToken();
      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
      if (tenant) headers['Xero-Tenant-Id'] = this.tenantId;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
      await this.slot();
      let res;
      try { this.stats.requests++; res = await this.fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
      catch (e) {
        this.release();
        // Network failure: safe to retry only when the server can de-duplicate (GET, or a write with a key).
        if (attempt <= this.maxRetries) { await this.sleep(1000 * 2 ** (attempt - 1)); continue; }
        throw new XeroError(`Xero unreachable: ${e.message}`);
      }
      this.release();
      this.readLimits(res.headers);
      if (res.status === 401 && !refreshed) { refreshed = true; await this.refresh(); continue; }
      if (res.status === 429 && attempt <= this.maxRetries) {
        const wait = Math.max(1, Number(res.headers.get('retry-after')) || 60) * 1000;
        this.stats.retries429++; this.stats.waitedMs += wait;
        this.log(`Xero 429 (${res.headers.get('x-rate-limit-problem') || 'limit'}): retrying in ${wait / 1000} s`);
        await this.sleep(wait);
        this.limits.min = null; // Retry-After is the authority after a 429; don't wait twice
        continue;
      }
      if ([500, 502, 503, 504].includes(res.status) && attempt <= this.maxRetries) { await this.sleep(1000 * 2 ** (attempt - 1)); continue; }
      const text = await res.text();
      let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
      if (!res.ok) {
        const msg = json?.Elements ? (json.Elements.flatMap(e => (e.ValidationErrors || []).map(v => v.Message)).join('; ') || json.Message) : json?.Detail || json?.Message || json?.Title || text;
        throw new XeroError(`Xero ${method} ${path} failed (${res.status}): ${msg}`, { status: res.status, body: json, headers: res.headers });
      }
      return json;
    }
  }

  // ---------- Accounting API calls ----------
  async organisation() { return (await this.request('GET', '/Organisation')).Organisations[0]; }
  createContacts(contacts, key) { return this.request('PUT', '/Contacts', { body: { Contacts: contacts }, idempotencyKey: key }); }
  createInvoices(invoices, key) { return this.request('PUT', '/Invoices', { body: { Invoices: invoices }, idempotencyKey: key, query: { summarizeErrors: 'true' } }); }
  getInvoice(id) { return this.request('GET', `/Invoices/${encodeURIComponent(id)}`).then(r => r.Invoices[0]); }
  setInvoiceStatus(id, body, key) { return this.request('POST', `/Invoices/${encodeURIComponent(id)}`, { body, idempotencyKey: key }); }
  createPayment(payment, key) { return this.request('PUT', '/Payments', { body: payment, idempotencyKey: key }).then(r => r.Payments[0]); }
  deletePayment(id, key) { return this.request('POST', `/Payments/${encodeURIComponent(id)}`, { body: { Status: 'DELETED' }, idempotencyKey: key }); }
  createCreditNotes(body, key) { return this.request('PUT', '/CreditNotes', { body, idempotencyKey: key }); }
  getCreditNote(id) { return this.request('GET', `/CreditNotes/${encodeURIComponent(id)}`).then(r => r.CreditNotes[0]); }
  allocateCreditNote(id, body, key) { return this.request('PUT', `/CreditNotes/${encodeURIComponent(id)}/Allocations`, { body, idempotencyKey: key }); }
  voidCreditNote(id, key) { return this.request('POST', `/CreditNotes/${encodeURIComponent(id)}`, { body: { CreditNotes: [{ CreditNoteID: id, Status: 'VOIDED' }] }, idempotencyKey: key }); }
  deleteCreditNoteAllocation(id, allocationId) { return this.request('DELETE', `/CreditNotes/${encodeURIComponent(id)}/Allocations/${encodeURIComponent(allocationId)}`); }
  createBankTransactions(body, key) { return this.request('PUT', '/BankTransactions', { body, idempotencyKey: key }); }
  allocateOverpayment(id, body, key) { return this.request('PUT', `/Overpayments/${encodeURIComponent(id)}/Allocations`, { body, idempotencyKey: key }); }
  getOverpayment(id) { return this.request('GET', `/Overpayments/${encodeURIComponent(id)}`).then(r => r.Overpayments[0]); }
}

// Is this organisation a Xero demo company? The Organisation record has IsDemoCompany and Class (DEMO is one
// of the Class values) per the official SDK model (xero-node model/accounting/organisation). Both must agree
// with a demo name, so a real file renamed "Demo Company" is still refused.
export function isDemoOrganisation(org = {}) {
  const flag = org.IsDemoCompany === true || org.Class === 'DEMO';
  const contradicts = org.IsDemoCompany === false || (org.Class && org.Class !== 'DEMO');
  return flag && !contradicts && /^Demo Company \((AU|NZ|UK|US|Global)\)$/.test(org.Name || '');
}
