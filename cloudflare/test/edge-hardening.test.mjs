// SEC-04: edge hardening on the Pages Functions. Attack-first: each test tries to get a submission through
// (flooding, no Turnstile, wrong content type, oversized or chunked bodies, foreign origins) and proves it is refused
// before anything is verified or forwarded. No network: fetch is replaced by a recording fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleEnquiry } from '../functions/api/enquiry.js';
import { handleBooking } from '../functions/api/booking.js';
import { createRateLimiter, MemoryStore, parseRate, allowedOrigins, MAX_BYTES } from '../functions/_lib/edge.js';

const env = { PUBLIC_SITE_URL: 'https://rackvant.example', ALLOWED_ORIGINS: 'https://rackvant-website.pages.dev', TURNSTILE_SECRET_KEY: 'ts-secret', CRM_WEBHOOK_URL: 'https://crm.rackvant.example/hooks/web', CRM_WEBHOOK_SECRET: 'hook-secret', BOOKING_HORIZON_DAYS: '60', FORM_RATE_LIMIT: 'off' };
const NOW = new Date('2026-12-21T01:00:30Z');
const enquiry = { name: 'Site Manager', email: 'manager@customer.example', company: 'Test Warehouse', phone: '', location: 'Ipswich QLD 4305', service: 'Racking inspection', size: '80 bays', timing: 'Within a month', message: 'Forklift hit an upright, insurer wants a report.', website: '', consent: true, turnstileToken: 'tok' };
let n = 0;
const req = (body, headers = {}, path = '/api/enquiry') => new Request(`https://rackvant.example${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://rackvant.example', 'CF-Connecting-IP': `192.0.2.${(n++ % 250) + 1}`, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const fake = (verify = { success: true, action: 'inspection_enquiry', hostname: 'rackvant.example' }) => { const calls = []; return { calls, fetcher: async (url, opts) => { calls.push(String(url)); return new Response(JSON.stringify(String(url).includes('siteverify') ? verify : {}), { status: 200 }); } }; };

test('429 with Retry-After once one IP passes the limit; other IPs and the next window are unaffected', async () => {
  const limiter = createRateLimiter({ limit: 3, windowSec: 60 });
  const f = fake();
  const from = ip => req(enquiry, { 'CF-Connecting-IP': ip });
  for (let i = 0; i < 3; i++) assert.equal((await handleEnquiry(from('203.0.113.50'), env, { fetcher: f.fetcher, now: NOW, limiter })).status, 200);
  const r = await handleEnquiry(from('203.0.113.50'), env, { fetcher: f.fetcher, now: NOW, limiter });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('Retry-After'), '30', 'Retry-After counts down to the end of the window');
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  assert.equal(f.calls.length, 6, 'the blocked request was not verified or forwarded');
  assert.equal((await handleEnquiry(from('203.0.113.51'), env, { fetcher: f.fetcher, now: NOW, limiter })).status, 200, 'a different IP is not blocked');
  assert.equal((await handleEnquiry(from('203.0.113.50'), env, { fetcher: f.fetcher, now: new Date(NOW.getTime() + 60000), limiter })).status, 200, 'the next window opens again');
});

test('limits are per form: flooding /api/enquiry does not lock /api/booking, and the default limiter is on (5/60)', async () => {
  const limiter = createRateLimiter({ limit: 1, windowSec: 60 });
  const f = fake();
  assert.equal((await handleEnquiry(req({ ...enquiry, email: 'x' }, { 'CF-Connecting-IP': '203.0.113.60' }), env, { fetcher: f.fetcher, now: NOW, limiter })).status, 400);
  assert.equal((await handleEnquiry(req(enquiry, { 'CF-Connecting-IP': '203.0.113.60' }), env, { fetcher: f.fetcher, now: NOW, limiter })).status, 429, 'invalid requests still count towards the limit');
  const booking = { ...enquiry, message: 'Book me in', date: '2026-12-23', start: '09:00' };
  assert.notEqual((await handleBooking(req(booking, { 'CF-Connecting-IP': '203.0.113.60' }, '/api/booking'), env, { fetcher: fake({ success: true, action: 'inspection_booking', hostname: 'rackvant.example' }).fetcher, now: NOW, limiter })).status, 429);
  // Default: no FORM_RATE_LIMIT set means 5 per 60 s per IP per form.
  const dflt = { ...env, FORM_RATE_LIMIT: undefined };
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await handleEnquiry(req(enquiry, { 'CF-Connecting-IP': '203.0.113.61' }), dflt, { fetcher: fake().fetcher, now: NOW })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);
  assert.deepEqual(parseRate('10/30'), { limit: 10, windowSec: 30 }); assert.equal(parseRate('off'), null); assert.deepEqual(parseRate('nonsense'), { limit: 5, windowSec: 60 });
});

test('KV-shaped store: a KV namespace bound as RATE_LIMIT_KV is used with get(json) and put(expirationTtl >= 60)', async () => {
  const puts = [], data = new Map();
  const kv = { async get(k, o) { const v = data.get(k); return v == null ? null : (o?.type === 'json' ? JSON.parse(v) : v); }, async put(k, v, o) { puts.push({ k, o }); data.set(k, v); } };
  const kvEnv = { ...env, FORM_RATE_LIMIT: '2/60', RATE_LIMIT_KV: kv };
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await handleEnquiry(req(enquiry, { 'CF-Connecting-IP': '203.0.113.70' }), kvEnv, { fetcher: fake().fetcher, now: NOW })).status);
  assert.deepEqual(codes, [200, 200, 429]);
  assert.equal(puts.length, 2); assert.match(puts[0].k, /^rl:enquiry:203\.0\.113\.70:\d+$/); assert.ok(puts[0].o.expirationTtl >= 60, 'KV needs a TTL of at least 60 s');
  const mem = new MemoryStore(); await mem.put('a', '{"n":1}', { expirationTtl: 60 }); assert.deepEqual(await mem.get('a', { type: 'json' }), { n: 1 });
});

test('Turnstile is required: missing, empty, oversized or rejected tokens never forward', async () => {
  for (const token of [undefined, '', 'x'.repeat(3000), 42]) {
    const f = fake();
    const r = await handleEnquiry(req({ ...enquiry, turnstileToken: token }), env, { fetcher: f.fetcher, now: NOW });
    assert.equal(r.status, 400, String(token).slice(0, 10)); assert.ok(!f.calls.some(u => u.includes('crm.')), 'forwarded without Turnstile');
  }
  for (const verify of [{ success: false }, { success: true, action: 'inspection_enquiry' }, { success: true, action: 'inspection_enquiry', hostname: 'evil.example' }]) {
    const f = fake(verify);
    assert.equal((await handleEnquiry(req(enquiry), env, { fetcher: f.fetcher, now: NOW })).status, 400, JSON.stringify(verify));
    assert.equal(f.calls.length, 1, 'only siteverify was called');
  }
  const f = fake(); assert.equal((await handleEnquiry(req(enquiry), { ...env, TURNSTILE_SECRET_KEY: '' }, { fetcher: f.fetcher, now: NOW })).status, 503, 'no Turnstile secret: fail closed');
});

test('content type: only application/json is accepted', async () => {
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonp', 'application/json-patch+json', '']) {
    const f = fake();
    assert.equal((await handleEnquiry(req(enquiry, { 'Content-Type': type }), env, { fetcher: f.fetcher, now: NOW })).status, 415, type);
    assert.equal(f.calls.length, 0);
  }
  assert.equal((await handleEnquiry(req(enquiry, { 'Content-Type': 'Application/JSON; charset=utf-8' }), env, { fetcher: fake().fetcher, now: NOW })).status, 200);
});

test('16 KB body limit: declared, actual and chunked (no Content-Length) bodies over the limit get 413', async () => {
  assert.equal(MAX_BYTES, 16384);
  const big = JSON.stringify({ ...enquiry, pad: 'x'.repeat(MAX_BYTES) });
  assert.equal((await handleEnquiry(req(big), env, { fetcher: fake().fetcher, now: NOW })).status, 413);
  assert.equal((await handleEnquiry(req('{}', { 'Content-Length': '999999' }), env, { fetcher: fake().fetcher, now: NOW })).status, 413);
  // Chunked: a stream that never ends would exhaust memory if read whole; the reader stops after 16 KB.
  let pulled = 0;
  const stream = new ReadableStream({ pull(c) { pulled++; c.enqueue(new TextEncoder().encode('x'.repeat(4096))); if (pulled > 1000) c.close(); } });
  const chunked = new Request('https://rackvant.example/api/enquiry', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://rackvant.example', 'CF-Connecting-IP': '203.0.113.80' }, body: stream, duplex: 'half' });
  assert.equal((await handleEnquiry(chunked, env, { fetcher: fake().fetcher, now: NOW })).status, 413);
  assert.ok(pulled < 10, `read ${pulled} chunks before refusing`);
  // Just under the limit still works.
  const ok = JSON.stringify({ ...enquiry, pad: 'x'.repeat(MAX_BYTES - JSON.stringify(enquiry).length - 20) });
  assert.ok(new TextEncoder().encode(ok).byteLength <= MAX_BYTES);
  assert.equal((await handleEnquiry(req(ok), env, { fetcher: fake().fetcher, now: NOW })).status, 200);
});

test('origin allowlist: own site and listed preview origin pass; others, look-alikes and missing Origin get 403', async () => {
  assert.deepEqual([...allowedOrigins({ ...env, ALLOWED_ORIGINS: ' https://rackvant-website.pages.dev , http://insecure.example, not a url' })], ['https://rackvant.example', 'https://rackvant-website.pages.dev']);
  for (const origin of ['https://rackvant.example', 'https://rackvant-website.pages.dev']) assert.equal((await handleEnquiry(req(enquiry, { Origin: origin }), env, { fetcher: fake().fetcher, now: NOW })).status, 200, origin);
  for (const origin of ['https://evil.example', 'https://rackvant.example.evil.example', 'http://rackvant.example', 'null', 'https://rackvant.example:8443']) {
    const f = fake();
    assert.equal((await handleEnquiry(req(enquiry, { Origin: origin }), env, { fetcher: f.fetcher, now: NOW })).status, 403, origin);
    assert.equal(f.calls.length, 0);
  }
  const noOrigin = new Request('https://rackvant.example/api/enquiry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(enquiry) });
  assert.equal((await handleEnquiry(noOrigin, env, { fetcher: fake().fetcher, now: NOW })).status, 403);
});

test('order of checks: a blocked origin is refused before the limiter counts it, so attackers cannot lock out a real visitor IP', async () => {
  const limiter = createRateLimiter({ limit: 1, windowSec: 60 });
  for (let i = 0; i < 5; i++) await handleEnquiry(req(enquiry, { Origin: 'https://evil.example', 'CF-Connecting-IP': '203.0.113.90' }), env, { fetcher: fake().fetcher, now: NOW, limiter });
  assert.equal((await handleEnquiry(req(enquiry, { 'CF-Connecting-IP': '203.0.113.90' }), env, { fetcher: fake().fetcher, now: NOW, limiter })).status, 200);
});
