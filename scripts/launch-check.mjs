import { existsSync } from 'node:fs';
if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const isProduction = process.argv.includes('--production') || (process.argv.includes('--vercel') && process.env.VERCEL_ENV === 'production');
const env = process.env;
const publicDemo = env.PUBLIC_DEMO_MODE === 'true';
const errors = [];
const required = ['PUBLIC_SITE_URL','PUBLIC_LEGAL_NAME','PUBLIC_ABN','PUBLIC_CONTACT_EMAIL','PUBLIC_TURNSTILE_SITE_KEY','TURNSTILE_SECRET_KEY','RESEND_API_KEY','LEAD_FROM_EMAIL','LEAD_TO_EMAIL'];
for (const key of required) if (!env[key]?.trim()) errors.push(`${key}: not configured`);
for (const key of ['PUBLIC_SITE_LIVE','PUBLIC_SERVICE_READY','RACKVANT_LAUNCH_APPROVED']) if (env[key] !== 'true') errors.push(`${key}: not approved/enabled`);
try {
  const url = new URL(env.PUBLIC_SITE_URL);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || /localhost|\.example$|\.invalid$|\.vercel\.app$/.test(url.hostname)) errors.push('PUBLIC_SITE_URL: configure the final HTTPS domain, without a path');
} catch { errors.push('PUBLIC_SITE_URL: valid HTTPS domain required'); }
if (env.PUBLIC_ABN && !/^\d{11}$/.test(env.PUBLIC_ABN.replace(/\s/g,''))) errors.push('PUBLIC_ABN: eleven digits required');
for (const key of ['PUBLIC_CONTACT_EMAIL','LEAD_TO_EMAIL']) if (env[key] && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(env[key])) errors.push(`${key}: invalid email format`);
if (env.PUBLIC_TURNSTILE_SITE_KEY && (env.PUBLIC_TURNSTILE_SITE_KEY.startsWith('1x000') || env.PUBLIC_TURNSTILE_SITE_KEY.startsWith('2x000') || env.PUBLIC_TURNSTILE_SITE_KEY.startsWith('3x000'))) errors.push('PUBLIC_TURNSTILE_SITE_KEY: Cloudflare test key cannot be used for launch');
if (env.PUBLIC_SANDBOX_MODE === 'true') errors.push('PUBLIC_SANDBOX_MODE: the sandbox playground must never be launched as the production site');
const days = Number(env.PUBLIC_PRIVACY_RETENTION_DAYS || 90);
if (!Number.isInteger(days) || days < 1 || days > 3650) errors.push('PUBLIC_PRIVACY_RETENTION_DAYS: valid operator-reviewed period required');
// Publishing a client demonstration is distinct from opening operational services.
// This mode requires the service controls to remain explicitly closed.
const demoErrors = [];
if (publicDemo) {
  for (const key of ['PUBLIC_SITE_LIVE','PUBLIC_SERVICE_READY','RACKVANT_LAUNCH_APPROVED']) {
    if (env[key] !== 'false') demoErrors.push(`${key}: must remain false in public demonstration mode`);
  }
  try {
    const url = new URL(env.PUBLIC_SITE_URL);
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || /localhost|\.example$|\.invalid$/.test(url.hostname)) throw Error();
  } catch { demoErrors.push('PUBLIC_SITE_URL: public demonstration needs a valid HTTPS origin'); }
}
const applicableErrors = publicDemo ? demoErrors : errors;
const result = { mode: publicDemo ? 'public-demonstration' : isProduction ? 'production' : 'preview', ready: applicableErrors.length === 0, outstanding: applicableErrors, ...(publicDemo ? { serviceLaunchOutstanding: errors } : {}), externalChecks: ['Verified legal entity, ABN and brand/domain rights','Competent technical lead has reviewed technical copy, service scope and every visual implying correct installation or certification','Operator has reviewed privacy/retention/provider arrangements','Verified sending domain, recipient inbox and real submission receipt','Turnstile live hostname configuration','Vercel deployment, DNS, HTTPS, 404 and search checks on final URL'] };
console.log(JSON.stringify(result,null,2));
if (isProduction && applicableErrors.length) process.exitCode = 1;
