import { randomUUID } from 'node:crypto';

const allowedServices = new Set(['Racking inspection', 'Warehouse racking audit', 'Inspection records and reporting', 'Not sure — help define the scope']);
const allowedTiming = new Set(['', 'Within a month', 'Within three months', 'Planning ahead', 'Not sure yet']);
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const reply = (status, message, extra = {}) => new Response(JSON.stringify({ message, ...extra }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

export function validateEnquiry(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const fields = { name: [1, 100], email: [3, 254], company: [1, 140], phone: [0, 40], location: [2, 180], service: [1, 80], size: [0, 80], timing: [0, 40], message: [10, 2000] };
  const cleaned = {};
  for (const [key, [min, max]] of Object.entries(fields)) {
    const value = data[key] ?? '';
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (text.length < min || text.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return null;
    if (key !== 'message' && /[\r\n]/.test(text)) return null;
    cleaned[key] = text;
  }
  if (!EMAIL.test(cleaned.email) || !allowedServices.has(cleaned.service) || !allowedTiming.has(cleaned.timing) || data.consent !== true || !UUID.test(data.enquiryId || '')) return null;
  if (typeof data.website !== 'string' || data.website.trim()) return null;
  if (typeof data.turnstileToken !== 'string' || data.turnstileToken.length < 1 || data.turnstileToken.length > 2048) return null;
  return { ...cleaned, enquiryId: data.enquiryId, turnstileToken: data.turnstileToken };
}

async function boundedJson(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('EMPTY');
  const parts = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 8192) { await reader.cancel(); throw new Error('LARGE'); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

// Dependencies are injectable only by local tests; Vercel uses real fetch and runtime env.
export async function handleEnquiry(request, { env = process.env, fetcher = fetch } = {}) {
  if (request.method !== 'POST') { const r = reply(405, 'Use the enquiry form to send a request.'); r.headers.set('Allow', 'POST'); return r; }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return reply(415, 'The enquiry format was not accepted.');
  let expected;
  try { expected = new URL(env.PUBLIC_SITE_URL).origin; } catch { return reply(503, 'Online enquiries are not open yet. No details have been sent.'); }
  if (request.headers.get('origin') !== expected) return reply(403, 'The enquiry must be sent from the RACKVANT website.');
  if (env.PUBLIC_DEMO_MODE === 'true' || env.PUBLIC_SITE_LIVE !== 'true' || env.PUBLIC_SERVICE_READY !== 'true' || env.RACKVANT_LAUNCH_APPROVED !== 'true' || !env.PUBLIC_LEGAL_NAME || !env.PUBLIC_ABN || !env.PUBLIC_CONTACT_EMAIL || env.VERCEL_ENV === 'preview' || !env.TURNSTILE_SECRET_KEY || !env.RESEND_API_KEY || !env.LEAD_FROM_EMAIL || !EMAIL.test(env.LEAD_TO_EMAIL || '')) return reply(503, 'Online enquiries are not open yet. No details have been sent.');
  if (Number(request.headers.get('content-length')) > 8192) return reply(413, 'The enquiry is too large. Please shorten the brief.');
  let data;
  try { data = await boundedJson(request); } catch (error) { return reply(error.message === 'LARGE' ? 413 : 400, 'The enquiry could not be read. Please check the form.'); }
  const enquiry = validateEnquiry(data);
  if (!enquiry) return reply(400, 'Please check the required fields, consent and security check.');
  let security;
  try {
    const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: enquiry.turnstileToken, idempotency_key: randomUUID() }), signal: AbortSignal.timeout(4000) });
    if (!response.ok) return reply(502, 'The security check is temporarily unavailable. Please try again.');
    security = await response.json();
  } catch { return reply(502, 'The security check is temporarily unavailable. Please try again.'); }
  if (security.success !== true || security.action !== 'inspection_enquiry' || security.hostname !== new URL(expected).hostname) return reply(400, 'The security check was not accepted. Please retry it.');
  const lines = ['New RACKVANT inspection enquiry', `Enquiry reference: ${enquiry.enquiryId}`, `Received: ${new Date().toISOString()}`, '', ...Object.entries(enquiry).filter(([key]) => !['turnstileToken', 'enquiryId'].includes(key)).map(([key, value]) => `${key}: ${value || 'Not supplied'}`), '', 'Consent: response to this service enquiry only. No marketing subscription.'];
  try {
    const response = await fetcher('https://api.resend.com/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Idempotency-Key': `rackvant-enquiry/${enquiry.enquiryId}` }, body: JSON.stringify({ from: env.LEAD_FROM_EMAIL, to: [env.LEAD_TO_EMAIL], reply_to: enquiry.email, subject: 'RACKVANT — inspection enquiry', text: lines.join('\n') }), signal: AbortSignal.timeout(7000) });
    if (!response.ok) return reply(502, 'The enquiry could not be accepted for delivery. Please try again.');
    const result = await response.json();
    if (typeof result.id !== 'string' || !result.id) return reply(502, 'Delivery could not be confirmed. Please try again.');
    return reply(200, 'Your enquiry has been accepted for delivery. This is not a booking.', { accepted: true, reference: enquiry.enquiryId });
  } catch { return reply(502, 'We could not confirm delivery. Please retry; your form details have been kept.'); }
}
export default { fetch: request => handleEnquiry(request) };
