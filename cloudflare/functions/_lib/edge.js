// Shared logic for the RACKVANT Cloudflare Pages Functions (/api/enquiry and /api/booking).
// Runs on the Workers runtime and in Node 20+ (tests): only Request/Response/fetch/WebCrypto are used.
// Nothing here stores personal information: a valid submission is verified and forwarded to the CRM webhook.

export const SERVICES = ['Racking inspection', 'Warehouse racking audit', 'Inspection records and reporting', 'Not sure — help define the scope', 'Repair or install quote'];
export const TIMING = ['', 'Within a month', 'Within three months', 'Planning ahead', 'Not sure yet'];
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// Request bodies above 16 KB are refused (413). A real enquiry is under 3 KB; the cap stops memory-exhaustion posts.
export const MAX_BYTES = 16 * 1024;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'referrer', 'landing'];

export const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });

// Text fields: [min, max, allowNewlines]
function cleanText(data, spec) {
  const out = {};
  for (const [key, [min, max, multi]] of Object.entries(spec)) {
    const v = data[key] ?? '';
    if (typeof v !== 'string') return { error: `${key} must be text` };
    const t = v.trim();
    if (t.length < min || t.length > max) return { error: `${key} must be ${min}–${max} characters` };
    if (CONTROL.test(t) || (!multi && /[\r\n]/.test(t))) return { error: `${key} contains characters we cannot accept` };
    out[key] = t;
  }
  return { out };
}

export function attribution(data) {
  const a = {};
  for (const k of UTM_KEYS) { const v = data?.[k]; if (typeof v === 'string' && v.trim() && v.length <= 300 && !CONTROL.test(v) && !/[\r\n]/.test(v)) a[k] = v.trim(); }
  return a;
}

export function validateEnquiry(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'Body must be a JSON object' };
  const { out, error } = cleanText(data, { name: [1, 100], email: [3, 254], company: [1, 140], phone: [0, 40], location: [2, 180], service: [1, 80], size: [0, 80], timing: [0, 40], message: [10, 2000, true] });
  if (error) return { error };
  if (!EMAIL.test(out.email)) return { error: 'email is not valid' };
  if (!SERVICES.includes(out.service)) return { error: 'service is not one we offer' };
  if (!TIMING.includes(out.timing)) return { error: 'timing is not recognised' };
  if (data.consent !== true) return { error: 'consent is required (Privacy Act APP 5 collection notice)' };
  return { value: { ...out, ...attribution(data) } };
}

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function validateBooking(data, now = new Date(), horizonDays = 60) {
  const base = validateEnquiry({ message: 'Online booking request', size: '', timing: '', ...data });
  if (base.error) return base;
  const { date, start, staffId } = data;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z'))) return { error: 'date must be YYYY-MM-DD' };
  if (typeof start !== 'string' || !/^(0[7-9]|1[0-5]):(00|30)$/.test(start)) return { error: 'start must be a half-hour slot between 07:00 and 15:30' };
  const day = new Date(date + 'T00:00:00Z');
  const dow = day.getUTCDay();
  if (dow === 0 || dow === 6) return { error: 'bookings are weekdays only' };
  const todayStr = ymd(now);
  const latest = ymd(new Date(now.getTime() + horizonDays * 86400000));
  if (date <= todayStr) return { error: 'pick a date from tomorrow onwards' };
  if (date > latest) return { error: `pick a date within ${horizonDays} days` };
  if (staffId !== undefined && (typeof staffId !== 'string' || !/^[A-Za-z0-9-]{1,20}$/.test(staffId))) return { error: 'staffId is not valid' };
  return { value: { ...base.value, date, start, ...(staffId ? { staffId } : {}) } };
}

// Only `application/json` (optionally with parameters such as charset=utf-8) is accepted: no text/plain, no
// application/json-patch+json, no form posts. That also blocks simple cross-site "no-preflight" form submissions.
export function isJson(request) {
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  return type === 'application/json';
}

// Read the body, stopping as soon as it passes `max` bytes (a chunked upload without Content-Length cannot slip past).
export async function readLimited(request, max = MAX_BYTES) {
  if (!request.body) return { text: '' };
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch {} return { tooLarge: true }; }
    chunks.push(value);
  }
  const all = new Uint8Array(size); let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  return { text: new TextDecoder().decode(all) };
}

export async function readJson(request, max = MAX_BYTES) {
  if (!isJson(request)) return { status: 415, error: 'Send JSON (Content-Type: application/json)' };
  if (Number(request.headers.get('content-length')) > max) return { status: 413, error: 'Too large' };
  const { text, tooLarge } = await readLimited(request, max);
  if (tooLarge) return { status: 413, error: 'Too large' };
  try { return { data: JSON.parse(text) }; } catch { return { status: 400, error: 'Malformed JSON' }; }
}

// ---------- origin allowlist ----------
// The site's own origin (PUBLIC_SITE_URL) plus any extra exact origins in ALLOWED_ORIGINS (comma separated,
// e.g. the Pages preview "https://rackvant-website.pages.dev"). A missing Origin header is refused too.
export function allowedOrigins(env) {
  const out = new Set();
  for (const raw of [env.PUBLIC_SITE_URL, ...String(env.ALLOWED_ORIGINS || '').split(',')]) {
    try { const u = new URL(String(raw || '').trim()); if (u.protocol === 'https:' || u.hostname === 'localhost') out.add(u.origin); } catch {}
  }
  return out;
}

// ---------- rate limiting ----------
// Pluggable fixed-window limiter. The store has the Workers KV shape (get(key, { type: 'json' }) and
// put(key, value, { expirationTtl })), so a KV namespace bound as RATE_LIMIT_KV can replace the in-memory default.
// KV is eventually consistent, so treat it as a soft limit behind the WAF rate-limiting rule; the in-memory
// store only covers one Worker isolate. https://developers.cloudflare.com/kv/api/write-key-value-pairs/
export class MemoryStore {
  constructor() { this.map = new Map(); }
  async get(key, opts) { const e = this.map.get(key); if (!e || e.exp <= Date.now()) { this.map.delete(key); return null; } return opts?.type === 'json' || opts === 'json' ? JSON.parse(e.v) : e.v; }
  async put(key, value, opts = {}) { this.map.set(key, { v: typeof value === 'string' ? value : JSON.stringify(value), exp: Date.now() + (opts.expirationTtl || 60) * 1000 }); if (this.map.size > 10000) for (const [k, e] of this.map) if (e.exp <= Date.now()) this.map.delete(k); }
}
// "5/60" -> 5 requests per 60 seconds; "off" disables (tests and local preview only).
export function parseRate(spec = '5/60') {
  if (String(spec).trim().toLowerCase() === 'off') return null;
  const m = /^\s*(\d{1,4})\s*\/\s*(\d{1,5})\s*$/.exec(String(spec));
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? { limit: Number(m[1]), windowSec: Number(m[2]) } : { limit: 5, windowSec: 60 };
}
export function createRateLimiter({ limit = 5, windowSec = 60, store = new MemoryStore() } = {}) {
  return {
    limit, windowSec, store,
    async rateLimit(key, nowMs = Date.now()) {
      const win = Math.floor(nowMs / (windowSec * 1000));
      const k = `rl:${key}:${win}`;
      const count = Number((await store.get(k, { type: 'json' }))?.n || 0);
      const retryAfter = Math.max(1, Math.ceil(((win + 1) * windowSec * 1000 - nowMs) / 1000));
      if (count >= limit) return { ok: false, retryAfter, remaining: 0 };
      await store.put(k, JSON.stringify({ n: count + 1 }), { expirationTtl: Math.max(60, windowSec * 2) });
      return { ok: true, retryAfter: 0, remaining: limit - count - 1 };
    },
  };
}
const isolateStore = new MemoryStore();
function limiterFor(env) {
  const rate = parseRate(env.FORM_RATE_LIMIT ?? '5/60');
  return rate && createRateLimiter({ ...rate, store: env.RATE_LIMIT_KV?.get && env.RATE_LIMIT_KV?.put ? env.RATE_LIMIT_KV : isolateStore });
}
const tooMany = retryAfter => json(429, { message: 'Too many attempts. Please wait a minute and try again.' }, { 'Retry-After': String(retryAfter) });

// Turnstile verification hook. Returns true only for a successful token issued for this action and hostname.
export async function verifyTurnstile({ token, ip, action, env, fetcher }) {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET_KEY); body.append('response', token); if (ip) body.append('remoteip', ip);
  const r = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  if (!r.ok) throw new Error('turnstile unavailable');
  const res = await r.json();
  const host = new URL(env.PUBLIC_SITE_URL).hostname;
  return res.success === true && (!action || res.action === action) && res.hostname === host;
}

export async function sign(secret, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Shared pipeline: method, config, origin, rate limit, body, honeypot, validation, Turnstile, forward.
// opts.limiter replaces the default limiter (tests); opts.fetcher replaces fetch (tests never touch the network).
export async function handleForm(request, env, { kind, validate, action, fetcher = fetch, now = new Date(), limiter } = {}) {
  if (request.method !== 'POST') return json(405, { message: 'Use POST.' }, { Allow: 'POST' });
  try { new URL(env.PUBLIC_SITE_URL); } catch { return json(503, { message: 'Online forms are not open yet. Nothing was sent.' }); }
  if (!env.TURNSTILE_SECRET_KEY || !env.CRM_WEBHOOK_URL || !env.CRM_WEBHOOK_SECRET || !/^https:\/\//.test(env.CRM_WEBHOOK_URL)) return json(503, { message: 'Online forms are not open yet. Nothing was sent.' });
  if (!allowedOrigins(env).has(request.headers.get('origin') || '')) return json(403, { message: 'Send this from the RACKVANT website.' });
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  // Rate limit before reading the body. WAF rule first; then the optional Workers Rate Limiting binding; then
  // this pluggable per-IP limiter (KV or in-memory).
  if (env.FORM_LIMITER?.limit) { const { success } = await env.FORM_LIMITER.limit({ key: `${kind}:${ip}` }); if (!success) return tooMany(60); }
  const rl = limiter === undefined ? limiterFor(env) : limiter;
  if (rl) { const r = await rl.rateLimit(`${kind}:${ip}`, now.getTime()); if (!r.ok) return tooMany(r.retryAfter); }
  const body = await readJson(request);
  if (body.error) return json(body.status, { message: body.error });
  const data = body.data;
  // Honeypot: bots fill the hidden "website" field. Pretend success, forward nothing.
  if (data && typeof data === 'object' && typeof data.website === 'string' && data.website.trim()) return json(200, { accepted: true, reference: 'ok' });
  const checked = validate(data, now, Number(env.BOOKING_HORIZON_DAYS) || 60);
  if (checked.error) return json(400, { message: `Please check the form: ${checked.error}.` });
  // Turnstile is required on every submission: no token, no forward.
  if (typeof data.turnstileToken !== 'string' || !data.turnstileToken) return json(400, { message: 'Please complete the security check.' });
  let human;
  try { human = await verifyTurnstile({ token: data.turnstileToken, ip: ip === 'unknown' ? '' : ip, action, env, fetcher }); } catch { return json(502, { message: 'The security check is unavailable. Please try again.' }); }
  if (!human) return json(400, { message: 'The security check was not accepted. Please retry it.' });
  const reference = crypto.randomUUID();
  const payload = JSON.stringify({ type: kind, reference, receivedAt: now.toISOString(), ...checked.value, ...(kind === 'booking' ? { status: 'provisional' } : {}) });
  try {
    const r = await fetcher(env.CRM_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rackvant-Signature': `sha256=${await sign(env.CRM_WEBHOOK_SECRET, payload)}`, 'Idempotency-Key': reference }, body: payload });
    if (!r.ok) return json(502, { message: 'We could not pass this to our team. Please try again or phone us.' });
  } catch { return json(502, { message: 'We could not pass this to our team. Please try again or phone us.' }); }
  return json(200, { accepted: true, reference, message: kind === 'booking' ? 'Provisional booking received. We will confirm by email within one business day.' : 'Enquiry received. We reply within one business day.' });
}
