// Microsoft Graph (v1.0) client for server-side Node (22+). No dependencies: fetch and node:crypto.
//
// Tokens (Microsoft identity platform):
//   App-only (client credentials), https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow
//     POST https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token
//     client_id, client_secret, scope=https://graph.microsoft.com/.default, grant_type=client_credentials
//   Delegated (refresh token from an authorization-code sign-in) is also supported: pass refreshToken + scopes.
// Calls used (application permissions in brackets, least privilege per the API pages):
//   POST /users/{mailbox}/sendMail -> 202                         [Mail.Send]
//   POST /users/{mailbox}/events (transactionId) -> 201           [Calendars.ReadWrite]
//   PATCH /users/{mailbox}/events/{id} -> 200                     [Calendars.ReadWrite]
//   POST /users/{mailbox}/events/{id}/cancel {comment} -> 202     [Calendars.ReadWrite] (organizer only)
//   POST /subscriptions -> 201; Graph first POSTs notificationUrl?validationToken=... and needs the decoded token
//     back as text/plain with 200 within 10 seconds; every notification carries clientState to check
//     (https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks)          [Mail.Read]
//   GET /users/{mailbox}/mailFolders/inbox/messages/delta: follow @odata.nextLink until @odata.deltaLink, keep the
//     deltaLink for the next sync (https://learn.microsoft.com/en-us/graph/delta-query-messages) [Mail.Read]
// Throttling: 429 (and 503/504) carry Retry-After in seconds (https://learn.microsoft.com/en-us/graph/throttling).
// Limit an app-only registration to the shared mailbox with Exchange Online RBAC for Applications (or the older
// application access policy), so Mail.Send cannot send as any user in the tenant.
import { timingSafeEqual } from 'node:crypto';
import { toGraphMail, toGraphEvent, toGraphEventPatch, toGraphCancel, toGraphSubscription } from './mappers.mjs';

export const GRAPH = { loginUrl: 'https://login.microsoftonline.com', apiUrl: 'https://graph.microsoft.com/v1.0', scope: 'https://graph.microsoft.com/.default' };
export class GraphError extends Error { constructor(message, { status, body } = {}) { super(message); this.name = 'GraphError'; this.status = status; this.body = body; } }
const sleepReal = ms => new Promise(r => setTimeout(r, ms));
const enc = encodeURIComponent;

export class GraphClient {
  constructor({ tenantId, clientId, clientSecret, refreshToken = null, scopes = null, loginUrl = GRAPH.loginUrl, apiUrl = GRAPH.apiUrl, fetch: f = globalThis.fetch, sleep = sleepReal, now = () => Date.now(), maxRetries = 4, log = () => {} } = {}) {
    if (!tenantId || !clientId || (!clientSecret && !refreshToken)) throw new Error('GraphClient needs tenantId, clientId and a client secret (or a delegated refresh token).');
    Object.assign(this, { tenantId, clientId, clientSecret, refreshToken, scopes, loginUrl: loginUrl.replace(/\/$/, ''), apiUrl: apiUrl.replace(/\/$/, ''), fetch: f, sleep, now, maxRetries, log });
    this.token = null; this.stats = { requests: 0, retries429: 0, tokens: 0 };
  }
  async getToken(force = false) {
    if (!force && this.token && this.token.expiresAt - this.now() > 60000) return this.token.value;
    const form = { client_id: this.clientId };
    if (this.refreshToken) Object.assign(form, { grant_type: 'refresh_token', refresh_token: this.refreshToken, scope: (this.scopes || ['offline_access', 'Mail.Send', 'Mail.Read', 'Calendars.ReadWrite']).join(' ') }, this.clientSecret ? { client_secret: this.clientSecret } : {});
    else Object.assign(form, { grant_type: 'client_credentials', client_secret: this.clientSecret, scope: GRAPH.scope });
    const res = await this.fetch(`${this.loginUrl}/${enc(this.tenantId)}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new GraphError(`Microsoft identity token request failed (${res.status}): ${body.error || ''} ${body.error_description || ''}`.trim(), { status: res.status, body });
    if (body.refresh_token) this.refreshToken = body.refresh_token; // delegated tokens rotate
    this.stats.tokens++;
    this.token = { value: body.access_token, expiresAt: this.now() + (Number(body.expires_in) || 3600) * 1000 };
    return this.token.value;
  }
  // path may be relative to apiUrl or an absolute @odata link returned by Graph.
  async request(method, path, { body, headers = {}, expect } = {}) {
    const url = /^https?:/.test(path) ? path : `${this.apiUrl}${path}`;
    let renewed = false;
    for (let attempt = 1; ; attempt++) {
      const h = { Authorization: `Bearer ${await this.getToken()}`, Accept: 'application/json', ...headers };
      if (body !== undefined) h['Content-Type'] = 'application/json';
      this.stats.requests++;
      let res;
      try { res = await this.fetch(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); }
      catch (e) { if (attempt <= this.maxRetries) { await this.sleep(1000 * 2 ** (attempt - 1)); continue; } throw new GraphError(`Graph unreachable: ${e.message}`); }
      if (res.status === 401 && !renewed) { renewed = true; await this.getToken(true); continue; }
      if ([429, 503, 504].includes(res.status) && attempt <= this.maxRetries) {
        const wait = Math.max(1, Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000;
        if (res.status === 429) this.stats.retries429++;
        this.log(`Graph ${res.status}: retrying in ${wait / 1000} s`); await this.sleep(wait); continue;
      }
      const text = await res.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
      if (!res.ok) throw new GraphError(`Graph ${method} ${new URL(url).pathname} failed (${res.status}): ${json?.error?.code || ''} ${json?.error?.message || text}`.trim(), { status: res.status, body: json });
      if (expect && res.status !== expect) throw new GraphError(`Graph ${method} returned ${res.status}, expected ${expect}`, { status: res.status, body: json });
      return json;
    }
  }
  sendMail(mailbox, mail) { return this.request('POST', `/users/${enc(mailbox)}/sendMail`, { body: toGraphMail(mail), expect: 202 }); }
  // Create with a transactionId: if a timeout makes us retry, Graph recognises the id and does not double-book.
  createEvent(mailbox, booking) { return this.request('POST', `/users/${enc(mailbox)}/events`, { body: toGraphEvent(booking), expect: 201 }); }
  updateEvent(mailbox, id, changes) { return this.request('PATCH', `/users/${enc(mailbox)}/events/${enc(id)}`, { body: toGraphEventPatch(changes) }); }
  cancelEvent(mailbox, id, comment) { return this.request('POST', `/users/${enc(mailbox)}/events/${enc(id)}/cancel`, { body: toGraphCancel(comment), expect: 202 }); }
  deleteEvent(mailbox, id) { return this.request('DELETE', `/users/${enc(mailbox)}/events/${enc(id)}`); }
  createSubscription(opts) { return this.request('POST', '/subscriptions', { body: toGraphSubscription(opts), expect: 201 }); }
  deleteSubscription(id) { return this.request('DELETE', `/subscriptions/${enc(id)}`); }
  // Inbox delta sync. Pass the deltaLink from the previous run to get only changes; returns the new deltaLink.
  async inboxDelta(mailbox, { deltaLink = null, select = 'subject,from,receivedDateTime,internetMessageId', maxPages = 50 } = {}) {
    let next = deltaLink || `/users/${enc(mailbox)}/mailFolders/inbox/messages/delta?$select=${select}`;
    const messages = [], removed = [];
    for (let page = 0; page < maxPages; page++) {
      const r = await this.request('GET', next, { headers: { Prefer: 'odata.maxpagesize=50' } });
      for (const m of r.value || []) (m['@removed'] ? removed : messages).push(m);
      if (r['@odata.nextLink']) { next = r['@odata.nextLink']; continue; }
      if (r['@odata.deltaLink']) return { messages, removed, deltaLink: r['@odata.deltaLink'], pages: page + 1 };
      throw new GraphError('Delta response had neither @odata.nextLink nor @odata.deltaLink.');
    }
    throw new GraphError('Delta sync did not finish within maxPages.');
  }
}

// Webhook receiver logic, framework-free: give it the request, get back the response to send and the
// notifications that passed the clientState check.
export function handleGraphWebhook({ method, url, body }, { clientState }) {
  const u = new URL(url, 'http://local');
  const token = u.searchParams.get('validationToken'); // URLSearchParams decodes it, as Graph requires
  if (token != null) return { status: 200, headers: { 'Content-Type': 'text/plain' }, body: token, validated: true, accepted: [], rejected: [] };
  if (method !== 'POST') return { status: 405, headers: {}, body: '', accepted: [], rejected: [] };
  let data; try { data = typeof body === 'string' ? JSON.parse(body) : body; } catch { return { status: 400, headers: {}, body: '', accepted: [], rejected: [] }; }
  const want = Buffer.from(String(clientState));
  const ok = n => { const got = Buffer.from(String(n?.clientState ?? '')); return got.length === want.length && timingSafeEqual(got, want); };
  const list = Array.isArray(data?.value) ? data.value : [];
  const accepted = list.filter(ok), rejected = list.filter(n => !ok(n));
  // 202 tells Graph the batch was received; invalid ones are dropped (and should be investigated).
  return { status: 202, headers: {}, body: '', accepted, rejected };
}
