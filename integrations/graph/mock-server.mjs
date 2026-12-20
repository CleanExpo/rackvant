// Strict mock of the Microsoft identity platform token endpoint and the Graph v1.0 calls RACKVANT uses.
//   POST /{tenant}/oauth2/v2.0/token   client_credentials (scope must be https://graph.microsoft.com/.default)
//   POST /v1.0/users/{mb}/sendMail      202; validates message.subject, body.contentType Text|HTML, toRecipients
//   POST /v1.0/users/{mb}/events        201; validates subject/start/end{dateTime,timeZone}; transactionId de-dupes
//   PATCH /v1.0/users/{mb}/events/{id}  200; cancelled events can't change
//   POST /v1.0/users/{mb}/events/{id}/cancel  202; only the organizer's mailbox may cancel (400 otherwise)
//   POST /v1.0/subscriptions            201 only after the notificationUrl echoes validationToken (200 text/plain)
//   GET  /v1.0/users/{mb}/mailFolders/inbox/messages/delta  pages of 2 via @odata.nextLink, ends with @odata.deltaLink
// Every call needs a valid Bearer token (401 InvalidAuthenticationToken when expired) and may be throttled with
// 429 + Retry-After. Helpers: addMessage(mb, msg), notify(subscriptionId), fail429(n), expireTokens().
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
const gerr = (res, status, code, message, headers) => json(res, status, { error: { code, message, innerError: { 'request-id': randomUUID(), date: new Date().toISOString() } } }, headers);
const readBody = req => new Promise((ok, no) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => ok(b)); req.on('error', no); });
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const dt = x => x && typeof x.dateTime === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?/.test(x.dateTime) && typeof x.timeZone === 'string' && x.timeZone;

export async function startGraphMock({ port = 0, tenantId = 'contoso-dev.onmicrosoft.com', clientId = 'mock-graph-client', clientSecret = 'mock-graph-secret', mailboxes = ['bookings@contoso-dev.onmicrosoft.com'], tokenTtl = 3600, log = () => {} } = {}) {
  const S = { tokens: new Map(), sent: [], events: new Map(), byTxn: new Map(), subs: new Map(), messages: new Map(), deltas: new Map(), fail429: 0, requests: [], notifications: [] };
  for (const m of mailboxes) S.messages.set(m.toLowerCase(), []);
  let base = '';
  const mbOk = mb => S.messages.has(String(mb).toLowerCase());

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), raw = await readBody(req);
    S.requests.push({ method: req.method, path: url.pathname + url.search, headers: { ...req.headers }, body: raw });
    try {
      // ----- token endpoint -----
      const t = url.pathname.match(/^\/([^/]+)\/oauth2\/v2\.0\/token$/);
      if (t) {
        if (req.method !== 'POST' || !/x-www-form-urlencoded/.test(req.headers['content-type'] || '')) return json(res, 400, { error: 'invalid_request' });
        if (decodeURIComponent(t[1]) !== tenantId) return json(res, 400, { error: 'invalid_tenant', error_description: 'AADSTS90002: Tenant not found.' });
        const f = new URLSearchParams(raw);
        if (f.get('grant_type') !== 'client_credentials') return json(res, 400, { error: 'unsupported_grant_type' });
        if (f.get('client_id') !== clientId || f.get('client_secret') !== clientSecret) return json(res, 401, { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' });
        if (f.get('scope') !== 'https://graph.microsoft.com/.default') return json(res, 400, { error: 'invalid_scope', error_description: 'AADSTS1002012: client credentials need the /.default scope.' });
        const tok = `mock-graph-${randomUUID()}`; S.tokens.set(tok, Date.now() + tokenTtl * 1000);
        return json(res, 200, { token_type: 'Bearer', expires_in: tokenTtl, ext_expires_in: tokenTtl, access_token: tok });
      }
      // ----- the webhook validation handshake target is external; everything else is Graph -----
      if (!url.pathname.startsWith('/v1.0/')) return gerr(res, 404, 'NotFound', 'Unknown path');
      const exp = S.tokens.get((req.headers.authorization || '').replace(/^Bearer /, ''));
      if (!exp || exp < Date.now()) return gerr(res, 401, 'InvalidAuthenticationToken', 'Access token has expired or is not yet valid.', { 'WWW-Authenticate': 'Bearer' });
      if (S.fail429 > 0) { S.fail429--; return gerr(res, 429, 'TooManyRequests', 'Please retry after', { 'Retry-After': '1' }); }
      let body = null;
      if (['POST', 'PATCH'].includes(req.method) && raw) {
        if (!/application\/json/.test(req.headers['content-type'] || '')) return gerr(res, 415, 'UnsupportedMediaType', 'Content-Type must be application/json');
        try { body = JSON.parse(raw); } catch { return gerr(res, 400, 'BadRequest', 'Invalid JSON'); }
      }
      const path = url.pathname.slice(5);
      let p;
      if (req.method === 'POST' && (p = path.match(/^\/users\/([^/]+)\/sendMail$/))) {
        const mb = decodeURIComponent(p[1]); if (!mbOk(mb)) return gerr(res, 404, 'ErrorInvalidUser', `The requested user '${mb}' is invalid.`);
        const m = body?.message, errs = [];
        if (!m || typeof m !== 'object') errs.push('message is required');
        else {
          if (!m.subject) errs.push('message.subject is required');
          if (!m.body || !['Text', 'HTML', 'text', 'html'].includes(m.body.contentType) || typeof m.body.content !== 'string') errs.push('message.body needs contentType Text|HTML and content');
          if (!Array.isArray(m.toRecipients) || !m.toRecipients.length || !m.toRecipients.every(r => EMAIL.test(r?.emailAddress?.address || ''))) errs.push('message.toRecipients must list emailAddress.address values');
        }
        if (body && 'saveToSentItems' in body && typeof body.saveToSentItems !== 'boolean') errs.push('saveToSentItems must be a boolean');
        if (errs.length) return gerr(res, 400, 'ErrorInvalidRequest', errs.join('; '));
        S.sent.push({ mailbox: mb, ...body, at: new Date().toISOString() });
        res.writeHead(202); return res.end();
      }
      if (req.method === 'POST' && (p = path.match(/^\/users\/([^/]+)\/events$/))) {
        const mb = decodeURIComponent(p[1]); if (!mbOk(mb)) return gerr(res, 404, 'ErrorInvalidUser', `The requested user '${mb}' is invalid.`);
        const errs = [];
        if (!body?.subject) errs.push('subject is required');
        if (!dt(body?.start) || !dt(body?.end)) errs.push('start and end need dateTime and timeZone');
        else if (body.end.dateTime <= body.start.dateTime) errs.push('end must be after start');
        if (body?.transactionId != null && (typeof body.transactionId !== 'string' || body.transactionId.length > 255)) errs.push('transactionId must be a string');
        if (errs.length) return gerr(res, 400, 'ErrorInvalidRequest', errs.join('; '));
        const txn = body.transactionId && `${mb.toLowerCase()}|${body.transactionId}`;
        if (txn && S.byTxn.has(txn)) { log(`transactionId replay ${body.transactionId}`); return json(res, 201, S.events.get(S.byTxn.get(txn))); }
        const ev = { '@odata.etag': `W/"${randomUUID()}"`, id: `AAMk${randomUUID().replace(/-/g, '')}`, createdDateTime: new Date().toISOString(), lastModifiedDateTime: new Date().toISOString(), isCancelled: false, isOrganizer: true, organizer: { emailAddress: { address: mb } }, showAs: 'busy', ...body, mailbox: mb.toLowerCase() };
        S.events.set(ev.id, ev); if (txn) S.byTxn.set(txn, ev.id);
        return json(res, 201, ev);
      }
      if ((p = path.match(/^\/users\/([^/]+)\/events\/([^/]+)(\/cancel)?$/))) {
        const mb = decodeURIComponent(p[1]).toLowerCase(), ev = S.events.get(decodeURIComponent(p[2]));
        if (!ev || ev.mailbox !== mb) return gerr(res, 404, 'ErrorItemNotFound', 'The specified object was not found in the store.');
        if (p[3] && req.method === 'POST') {
          if (!ev.isOrganizer || ev.organizer.emailAddress.address.toLowerCase() !== mb) return gerr(res, 400, 'ErrorInvalidRequest', "Your request can't be completed. You need to be an organizer to cancel a meeting.");
          if (body && Object.keys(body).some(k => !['comment', 'Comment'].includes(k))) return gerr(res, 400, 'ErrorInvalidRequest', 'cancel accepts only comment');
          ev.isCancelled = true; ev.cancelComment = body?.comment || body?.Comment || ''; res.writeHead(202); return res.end();
        }
        if (req.method === 'PATCH') {
          if (ev.isCancelled) return gerr(res, 400, 'ErrorInvalidRequest', 'A cancelled event cannot be updated.');
          if (body?.start && !dt(body.start) || body?.end && !dt(body.end)) return gerr(res, 400, 'ErrorInvalidRequest', 'start/end need dateTime and timeZone');
          if (body && 'transactionId' in body) return gerr(res, 400, 'ErrorInvalidRequest', 'transactionId is set on create only');
          Object.assign(ev, body, { lastModifiedDateTime: new Date().toISOString(), '@odata.etag': `W/"${randomUUID()}"` });
          return json(res, 200, ev);
        }
        if (req.method === 'GET') return json(res, 200, ev);
        if (req.method === 'DELETE') { S.events.delete(ev.id); res.writeHead(204); return res.end(); }
      }
      if (req.method === 'POST' && path === '/subscriptions') {
        const errs = [];
        for (const k of ['changeType', 'notificationUrl', 'resource', 'expirationDateTime']) if (!body?.[k]) errs.push(`${k} is required`);
        if (body?.clientState && String(body.clientState).length > 128) errs.push('clientState is at most 128 characters');
        if (body?.expirationDateTime && Date.parse(body.expirationDateTime) - Date.now() > 10080 * 60000 + 60000) errs.push('expirationDateTime is beyond the 10080-minute maximum for Outlook resources');
        if (errs.length) return gerr(res, 400, 'InvalidRequest', errs.join('; '));
        // Validation handshake: POST notificationUrl?validationToken=<token> as text/plain, expect the token back.
        const token = `Validation: Testing client application reachability for subscription Request-Id: ${randomUUID()}`;
        let ok = false;
        try {
          const r = await fetch(`${body.notificationUrl}${body.notificationUrl.includes('?') ? '&' : '?'}validationToken=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, signal: AbortSignal.timeout(10000) });
          ok = r.status === 200 && /^text\/plain/.test(r.headers.get('content-type') || '') && (await r.text()) === token;
        } catch { ok = false; }
        if (!ok) return gerr(res, 400, 'ValidationError', 'Subscription validation request failed. Response must exactly match validationToken query parameter.');
        const sub = { id: randomUUID(), resource: body.resource, applicationId: clientId, changeType: body.changeType, clientState: body.clientState || null, notificationUrl: body.notificationUrl, expirationDateTime: body.expirationDateTime, creatorId: randomUUID() };
        S.subs.set(sub.id, sub);
        return json(res, 201, sub);
      }
      if (req.method === 'DELETE' && (p = path.match(/^\/subscriptions\/([^/]+)$/))) { S.subs.delete(p[1]); res.writeHead(204); return res.end(); }
      if (req.method === 'GET' && (p = path.match(/^\/users\/([^/]+)\/mailFolders\/inbox\/messages\/delta$/i))) {
        const mb = decodeURIComponent(p[1]).toLowerCase(); if (!mbOk(mb)) return gerr(res, 404, 'ErrorInvalidUser', 'invalid user');
        const all = S.messages.get(mb);
        const skip = url.searchParams.get('$skiptoken'), delta = url.searchParams.get('$deltatoken');
        let state;
        if (skip) { state = S.deltas.get(skip); if (!state) return gerr(res, 400, 'SyncStateNotFound', 'The sync state is invalid.'); }
        else if (delta) { const from = S.deltas.get(delta); if (from == null) return gerr(res, 410, 'SyncStateNotFound', 'Resync required.'); state = { list: all.slice(from.seen), seen: all.length, pos: 0 }; }
        else state = { list: all.slice(), seen: all.length, pos: 0 };
        const page = state.list.slice(state.pos, state.pos + 2), pos = state.pos + page.length;
        const out = { '@odata.context': `${base}/v1.0/$metadata#Collection(message)`, value: page };
        const mbPath = `${base}/v1.0/users/${encodeURIComponent(mb)}/mailFolders/inbox/messages/delta`;
        if (pos < state.list.length) { const k = randomUUID(); S.deltas.set(k, { ...state, pos }); out['@odata.nextLink'] = `${mbPath}?$skiptoken=${k}`; }
        else { const k = randomUUID(); S.deltas.set(k, { seen: state.seen }); out['@odata.deltaLink'] = `${mbPath}?$deltatoken=${k}`; }
        return json(res, 200, out);
      }
      return gerr(res, 404, 'NotFound', `${req.method} ${path} is not part of this mock`);
    } catch (e) { log(e.stack); return gerr(res, 500, 'InternalServerError', e.message); }
  });
  await new Promise(ok => server.listen(port, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    url: base, loginUrl: base, apiUrl: `${base}/v1.0`, tenantId, clientId, clientSecret, mailbox: mailboxes[0], state: S,
    addMessage(mb, m = {}) { const msg = { id: `AAMkMsg${randomUUID().replace(/-/g, '')}`, subject: m.subject || 'Hello', from: { emailAddress: { address: m.from || 'someone@example.com' } }, receivedDateTime: new Date().toISOString(), internetMessageId: `<${randomUUID()}@example.com>` }; S.messages.get(mb.toLowerCase()).push(msg); return msg; },
    async notify(subId, { clientState, id = randomUUID() } = {}) {
      const sub = S.subs.get(subId); if (!sub) throw new Error('no such subscription');
      const r = await fetch(sub.notificationUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: [{ subscriptionId: sub.id, subscriptionExpirationDateTime: sub.expirationDateTime, changeType: 'created', resource: `${sub.resource}/${id}`, clientState: clientState ?? sub.clientState, tenantId, resourceData: { '@odata.type': '#Microsoft.Graph.Message', id } }] }) });
      S.notifications.push({ subId, status: r.status }); return r.status;
    },
    fail429(n = 1) { S.fail429 = n; }, expireTokens() { for (const k of S.tokens.keys()) S.tokens.set(k, 0); },
    close: () => new Promise(ok => { server.closeAllConnections?.(); server.close(() => ok()); }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = Object.fromEntries(process.argv.slice(2).map(x => { const [k, v = 'true'] = x.replace(/^--/, '').split('='); return [k, v]; }));
  const m = await startGraphMock({ port: Number(a.port || 0), ...(a.mailbox ? { mailboxes: [a.mailbox], tenantId: a.tenant || 'contoso-dev.onmicrosoft.com' } : {}) });
  console.log(JSON.stringify({ graph: m.url, tenantId: m.tenantId, clientId: m.clientId, clientSecret: m.clientSecret, mailbox: m.mailbox }));
}
