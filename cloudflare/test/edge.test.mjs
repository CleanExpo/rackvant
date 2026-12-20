import test from 'node:test';
import assert from 'node:assert/strict';
import { handleEnquiry, onRequestPost as enquiryPost } from '../functions/api/enquiry.js';
import { handleBooking } from '../functions/api/booking.js';
import { validateBooking, validateEnquiry, sign, attribution } from '../functions/_lib/edge.js';

const env = { PUBLIC_SITE_URL: 'https://rackvant.example', TURNSTILE_SECRET_KEY: 'ts-secret', CRM_WEBHOOK_URL: 'https://crm.rackvant.example/hooks/web', CRM_WEBHOOK_SECRET: 'hook-secret', BOOKING_HORIZON_DAYS: '60' };
const NOW = new Date('2026-12-21T01:00:00Z'); // Monday
const enquiry = { name: 'Site Manager', email: 'manager@customer.example', company: 'Test Warehouse', phone: '', location: 'Ipswich QLD 4305', service: 'Racking inspection', size: '80 bays', timing: 'Within a month', message: 'Forklift hit an upright, insurer wants a report.', website: '', consent: true, turnstileToken: 'tok', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'qld-inspections', landing: '/australia/' };
const booking = { ...enquiry, message: 'Book me in', date: '2026-12-23', start: '09:00', staffId: 'ST-02' };
// Each request comes from its own address so the per-IP rate limiter (edge-hardening.test.mjs) does not interfere.
let ipN = 0;
const req = (path, body, headers = {}) => new Request(`https://rackvant.example${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://rackvant.example', 'CF-Connecting-IP': `198.51.100.${(ipN++ % 250) + 1}`, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
function fixture({ verify = { success: true, action: 'inspection_enquiry', hostname: 'rackvant.example' }, hook = 200, verifyStatus = 200 } = {}) {
  const calls = [];
  return { calls, fetcher: async (url, opts) => { calls.push({ url, opts }); if (String(url).includes('siteverify')) return new Response(JSON.stringify(verify), { status: verifyStatus }); return new Response('{}', { status: hook }); } };
}

test('valid enquiry is verified with Turnstile and forwarded to the CRM webhook with attribution and a signature', async () => {
  const f = fixture();
  const r = await handleEnquiry(req('/api/enquiry', enquiry), env, { fetcher: f.fetcher, now: NOW });
  assert.equal(r.status, 200);
  const out = await r.json(); assert.equal(out.accepted, true); assert.match(out.reference, /^[0-9a-f-]{36}$/);
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[0].url, /turnstile\/v0\/siteverify/);
  assert.equal(f.calls[1].url, env.CRM_WEBHOOK_URL);
  const body = JSON.parse(f.calls[1].opts.body);
  assert.equal(body.type, 'enquiry'); assert.equal(body.utm_source, 'google'); assert.equal(body.utm_campaign, 'qld-inspections'); assert.equal(body.landing, '/australia/');
  assert.equal(body.turnstileToken, undefined, 'token must not be forwarded');
  assert.equal(body.website, undefined);
  assert.equal(f.calls[1].opts.headers['X-Rackvant-Signature'], `sha256=${await sign(env.CRM_WEBHOOK_SECRET, f.calls[1].opts.body)}`);
});

test('valid booking is forwarded as provisional with date, start and staff', async () => {
  const f = fixture({ verify: { success: true, action: 'inspection_booking', hostname: 'rackvant.example' } });
  const r = await handleBooking(req('/api/booking', booking), env, { fetcher: f.fetcher, now: NOW });
  assert.equal(r.status, 200);
  const body = JSON.parse(f.calls[1].opts.body);
  assert.equal(body.type, 'booking'); assert.equal(body.status, 'provisional'); assert.equal(body.date, '2026-12-23'); assert.equal(body.start, '09:00'); assert.equal(body.staffId, 'ST-02');
});

test('honeypot submissions look accepted but nothing is verified or forwarded', async () => {
  const f = fixture();
  const r = await handleEnquiry(req('/api/enquiry', { ...enquiry, website: 'http://spam.example' }), env, { fetcher: f.fetcher, now: NOW });
  assert.equal(r.status, 200); assert.equal(f.calls.length, 0);
});

test('missing configuration fails closed with 503 and sends nothing', async () => {
  for (const override of [{ PUBLIC_SITE_URL: '' }, { TURNSTILE_SECRET_KEY: '' }, { CRM_WEBHOOK_URL: '' }, { CRM_WEBHOOK_URL: 'http://insecure.example' }, { CRM_WEBHOOK_SECRET: '' }]) {
    const f = fixture();
    assert.equal((await handleEnquiry(req('/api/enquiry', enquiry), { ...env, ...override }, { fetcher: f.fetcher, now: NOW })).status, 503);
    assert.equal(f.calls.length, 0);
  }
});

test('method, origin, content type and size are enforced', async () => {
  const f = fixture();
  assert.equal((await handleEnquiry(new Request('https://rackvant.example/api/enquiry'), env, { fetcher: f.fetcher })).status, 405);
  assert.equal((await handleEnquiry(req('/api/enquiry', enquiry, { Origin: 'https://evil.example' }), env, { fetcher: f.fetcher })).status, 403);
  assert.equal((await handleEnquiry(req('/api/enquiry', enquiry, { 'Content-Type': 'text/plain' }), env, { fetcher: f.fetcher })).status, 415);
  assert.equal((await handleEnquiry(req('/api/enquiry', 'x'.repeat(17000)), env, { fetcher: f.fetcher })).status, 413);
  assert.equal((await handleEnquiry(req('/api/enquiry', '{broken'), env, { fetcher: f.fetcher })).status, 400);
  assert.equal(f.calls.length, 0);
});

test('Pages Function entry point uses context.request and context.env', async () => {
  const r = await enquiryPost({ request: req('/api/enquiry', enquiry, { Origin: 'https://evil.example' }), env });
  assert.equal(r.status, 403);
});

test('invalid enquiry fields are rejected before Turnstile', async () => {
  for (const change of [{ email: 'nope' }, { consent: false }, { consent: 'true' }, { message: 'short' }, { service: 'Free beer' }, { company: 'a\nBcc: x' }, { name: 'x'.repeat(101) }, { location: 4 }, { timing: 'Yesterday' }]) {
    const f = fixture();
    assert.equal((await handleEnquiry(req('/api/enquiry', { ...enquiry, ...change }), env, { fetcher: f.fetcher, now: NOW })).status, 400, JSON.stringify(change));
    assert.equal(f.calls.length, 0);
  }
});

test('booking dates and times are bounded: weekdays, tomorrow to horizon, half-hour slots in work hours', () => {
  assert.ok(validateBooking(booking, NOW).value);
  for (const change of [{ date: '2026-12-21' }, { date: '2026-12-20' }, { date: '2026-12-26' }, { date: '2027-03-30' }, { date: '23/12/2026' }, { start: '06:30' }, { start: '16:00' }, { start: '09:15' }, { staffId: '<script>' }]) {
    assert.ok(validateBooking({ ...booking, ...change }, NOW).error, JSON.stringify(change));
  }
});

test('Turnstile failures, wrong action and outages never forward', async () => {
  for (const verify of [{ success: false }, { success: true, action: 'other', hostname: 'rackvant.example' }, { success: true, action: 'inspection_enquiry', hostname: 'attacker.example' }]) {
    const f = fixture({ verify });
    assert.equal((await handleEnquiry(req('/api/enquiry', enquiry), env, { fetcher: f.fetcher, now: NOW })).status, 400);
    assert.equal(f.calls.length, 1);
  }
  const f = fixture({ verifyStatus: 500 });
  assert.equal((await handleEnquiry(req('/api/enquiry', enquiry), env, { fetcher: f.fetcher, now: NOW })).status, 502);
  assert.equal((await handleEnquiry(req('/api/enquiry', { ...enquiry, turnstileToken: '' }), env, { fetcher: fixture().fetcher, now: NOW })).status, 400);
});

test('CRM webhook failure is reported, never shown as accepted', async () => {
  const f = fixture({ hook: 500 });
  const r = await handleEnquiry(req('/api/enquiry', enquiry), env, { fetcher: f.fetcher, now: NOW });
  assert.equal(r.status, 502); assert.notEqual((await r.json()).accepted, true);
});

test('rate-limit binding returns 429 per IP', async () => {
  const keys = [];
  const limited = { ...env, FORM_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: false }; } } };
  const f = fixture();
  const r = await handleEnquiry(req('/api/enquiry', enquiry, { 'CF-Connecting-IP': '203.0.113.9' }), limited, { fetcher: f.fetcher, now: NOW });
  assert.equal(r.status, 429); assert.equal(r.headers.get('Retry-After'), '60'); assert.deepEqual(keys, ['enquiry:203.0.113.9']); assert.equal(f.calls.length, 0);
});

test('attribution keeps only clean UTM/referrer/landing strings', () => {
  assert.deepEqual(attribution({ utm_source: ' google ', utm_medium: 'a\nb', utm_campaign: 5, referrer: 'https://www.google.com/', other: 'x' }), { utm_source: 'google', referrer: 'https://www.google.com/' });
  assert.ok(validateEnquiry(enquiry).value.utm_medium === 'cpc');
});
