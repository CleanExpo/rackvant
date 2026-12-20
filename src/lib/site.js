const env = import.meta.env;
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const suppliedUrl = clean(env.PUBLIC_SITE_URL);
let origin = 'http://localhost:4321';
try { if (suppliedUrl) origin = new URL(suppliedUrl).origin; } catch {}
export const site = {
  name: 'RACKVANT',
  owner: 'Mario Conde',
  developer: 'Unite-Group Nexus',
  origin,
  hasDomain: !!suppliedUrl && origin.startsWith('https://'),
  demo: env.PUBLIC_DEMO_MODE === 'true',
  // Sandbox playground: enquiries go to the in-browser CRM playground, never to email or a real inbox.
  sandbox: env.PUBLIC_SANDBOX_MODE === 'true' || (process.env.VERCEL_GIT_COMMIT_REF === 'sandbox' && process.env.VERCEL_ENV !== 'production'),
  live: env.PUBLIC_DEMO_MODE !== 'true' && env.PUBLIC_SITE_LIVE === 'true' && process.env.VERCEL_ENV !== 'preview',
  serviceReady: env.PUBLIC_DEMO_MODE !== 'true' && env.PUBLIC_SERVICE_READY === 'true',
  legalName: clean(env.PUBLIC_LEGAL_NAME),
  abn: clean(env.PUBLIC_ABN),
  email: clean(env.PUBLIC_CONTACT_EMAIL),
  phone: clean(env.PUBLIC_CONTACT_PHONE),
  turnstile: clean(env.PUBLIC_TURNSTILE_SITE_KEY),
  retentionDays: Number(env.PUBLIC_PRIVACY_RETENTION_DAYS || 90),
  areas: ['Australia', 'New Zealand'],
  date: '2026-10-11',
  cta: env.PUBLIC_SITE_LIVE === 'true' && env.PUBLIC_SERVICE_READY === 'true' ? 'Request an inspection quote' : 'Plan your inspection',
};
export const absolute = (path) => new URL(path, site.origin).href;
export const enquiryOpen = site.live && site.serviceReady && !!site.turnstile && !!site.email;
