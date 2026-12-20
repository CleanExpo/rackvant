// Contract tests: drive the Microsoft Graph client against the strict mock.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startGraphMock } from '../graph/mock-server.mjs';
import { GraphClient, GraphError, handleGraphWebhook } from '../graph/client.mjs';
import { toGraphMail, toGraphEvent, transactionIdFor } from '../graph/mappers.mjs';

let m, g, hook, hookUrl;
const slept = [];
const received = { accepted: [], rejected: [], validations: 0 };
let hookMode = 'good';
const MB = 'bookings@contoso-dev.onmicrosoft.com';
const SECRET = 'rv-client-state-7f3a';

before(async () => {
  m = await startGraphMock({ mailboxes: [MB] });
  g = new GraphClient({ tenantId: m.tenantId, clientId: m.clientId, clientSecret: m.clientSecret, loginUrl: m.loginUrl, apiUrl: m.apiUrl, sleep: async ms => { slept.push(ms); } });
  // A local webhook receiver built on handleGraphWebhook, as the Cloudflare/Node endpoint would be.
  hook = createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (hookMode === 'silent') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{}'); }
    const r = handleGraphWebhook({ method: req.method, url: req.url, body }, { clientState: SECRET });
    if (r.validated) received.validations++;
    received.accepted.push(...r.accepted); received.rejected.push(...r.rejected);
    res.writeHead(r.status, r.headers); res.end(r.body);
  });
  await new Promise(ok => hook.listen(0, '127.0.0.1', ok));
  hookUrl = `http://127.0.0.1:${hook.address().port}/graph/notify`;
});
after(async () => { await m.close(); await new Promise(ok => hook.close(ok)); });

test('Client-credentials token: /.default scope, bad secret refused', async () => {
  await g.getToken();
  const tokReq = m.state.requests.find(r => /oauth2\/v2\.0\/token/.test(r.path));
  const f = new URLSearchParams(tokReq.body);
  assert.equal(f.get('grant_type'), 'client_credentials');
  assert.equal(f.get('scope'), 'https://graph.microsoft.com/.default');
  const bad = new GraphClient({ tenantId: m.tenantId, clientId: m.clientId, clientSecret: 'wrong', loginUrl: m.loginUrl, apiUrl: m.apiUrl });
  await assert.rejects(bad.getToken(), e => e instanceof GraphError && /invalid_client/.test(e.message));
});

test('sendMail from the shared mailbox: 202 and a valid message shape', async () => {
  await g.sendMail(MB, { subject: 'Your inspection is booked', text: 'See you Tuesday at 08:00.', to: ['priya@harbourline.example'], cc: 'office@rackvant.example' });
  const sent = m.state.sent.at(-1);
  assert.equal(sent.mailbox, MB);
  assert.equal(sent.message.body.contentType, 'Text');
  assert.equal(sent.message.toRecipients[0].emailAddress.address, 'priya@harbourline.example');
  assert.equal(sent.saveToSentItems, true);
  assert.throws(() => toGraphMail({ subject: 'x', text: 'y', to: ['not-an-email'] }), /not an email address/);
  await assert.rejects(g.request('POST', `/users/${MB}/sendMail`, { body: { message: { subject: 'no recipients', body: { contentType: 'Text', content: '' }, toRecipients: [] } } }), e => e.status === 400);
});

test('Events: create with transactionId (retry de-duplicated), PATCH, cancel (202), no edits after cancel', async () => {
  const booking = { ref: 'BK-7001', subject: 'TENTATIVE: Racking inspection · Ridge Freight', date: '2027-01-12', start: '08:00', end: '10:00', location: 'Wetherill Park NSW', tentative: true };
  const body = toGraphEvent(booking);
  assert.equal(body.transactionId, transactionIdFor('BK-7001'));
  assert.equal(body.start.timeZone, 'AUS Eastern Standard Time');
  const a = await g.createEvent(MB, booking);
  const b = await g.createEvent(MB, booking); // e.g. a retry after a timeout
  assert.equal(a.id, b.id);
  assert.equal([...m.state.events.values()].length, 1);
  const u = await g.updateEvent(MB, a.id, { subject: 'Racking inspection · Ridge Freight', tentative: false, date: '2027-01-12', start: '09:00', end: '11:00' });
  assert.equal(u.showAs, 'busy'); assert.equal(u.start.dateTime, '2027-01-12T09:00:00');
  const res = await g.cancelEvent(MB, a.id, 'Customer rescheduled');
  assert.equal(res, null);
  assert.equal(m.state.events.get(a.id).isCancelled, true);
  await assert.rejects(g.updateEvent(MB, a.id, { subject: 'too late' }), /cancelled event cannot be updated/);
});

test('429 Retry-After and 401 token renewal', async () => {
  slept.length = 0; m.fail429(2);
  await g.sendMail(MB, { subject: 'Throttled', text: 'x', to: [MB] });
  assert.deepEqual(slept, [1000, 1000]);
  const before = g.stats.tokens; m.expireTokens();
  await g.sendMail(MB, { subject: 'After expiry', text: 'x', to: [MB] });
  assert.equal(g.stats.tokens, before + 1);
});

test('Subscription: validationToken echoed as text/plain; clientState checked on every notification', async () => {
  hookMode = 'silent';
  await assert.rejects(g.createSubscription({ mailbox: MB, notificationUrl: hookUrl, clientState: SECRET }), /validation request failed/);
  hookMode = 'good';
  const sub = await g.createSubscription({ mailbox: MB, notificationUrl: hookUrl, clientState: SECRET });
  assert.equal(received.validations, 1);
  assert.match(sub.resource, /users\/bookings@contoso-dev\.onmicrosoft\.com\/mailFolders\('Inbox'\)\/messages/);
  assert.equal(await m.notify(sub.id), 202);
  assert.equal(await m.notify(sub.id, { clientState: 'forged-state' }), 202);
  assert.equal(received.accepted.length, 1); assert.equal(received.rejected.length, 1);
  assert.equal(received.rejected[0].clientState, 'forged-state');
  // The handler decodes the token (Graph sends it URL-encoded) and returns it untouched.
  const r = handleGraphWebhook({ method: 'POST', url: '/x?validationToken=a%20b%2Bc', body: '' }, { clientState: SECRET });
  assert.deepEqual([r.status, r.headers['Content-Type'], r.body], [200, 'text/plain', 'a b+c']);
});

test('Inbox delta: follows @odata.nextLink pages, keeps @odata.deltaLink, next run returns only new mail', async () => {
  for (let i = 1; i <= 5; i++) m.addMessage(MB, { subject: `Enquiry ${i}`, from: `lead${i}@example.com` });
  const first = await g.inboxDelta(MB);
  assert.equal(first.messages.length, 5); assert.equal(first.pages, 3);
  assert.match(first.deltaLink, /\$deltatoken=/);
  m.addMessage(MB, { subject: 'Reply from Ridge Freight' }); m.addMessage(MB, { subject: 'Quote accepted' });
  const second = await g.inboxDelta(MB, { deltaLink: first.deltaLink });
  assert.deepEqual(second.messages.map(x => x.subject), ['Reply from Ridge Freight', 'Quote accepted']);
  const third = await g.inboxDelta(MB, { deltaLink: second.deltaLink });
  assert.equal(third.messages.length, 0);
});
