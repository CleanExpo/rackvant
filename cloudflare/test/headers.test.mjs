// SEC-09: the Cloudflare Pages _headers file. Parses it the way Pages does (a URL pattern line, then indented
// "Name: value" lines) and checks the security headers, the CSP and that it matches vercel.json.
// https://developers.cloudflare.com/pages/configuration/headers/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const raw = readFileSync(new URL('public/_headers', root), 'utf8');

export function parseHeaders(text) {
  const rules = []; let cur = null;
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { assert.match(line, /^(\/|https:\/\/)\S*$/, `line ${i + 1}: a rule must start with a URL pattern`); cur = { pattern: line.trim(), headers: {} }; rules.push(cur); continue; }
    assert.ok(cur, `line ${i + 1}: header before any URL pattern`);
    const m = /^\s+([A-Za-z0-9-]+):\s*(.+)$/.exec(line); assert.ok(m, `line ${i + 1}: not "Name: value"`);
    assert.ok(line.length <= 2000, `line ${i + 1}: longer than the 2,000 character Pages limit`);
    cur.headers[m[1].toLowerCase()] = m[2].trim();
  }
  return rules;
}
const rules = parseHeaders(raw);
const all = rules.find(r => r.pattern === '/*')?.headers || {};
const csp = Object.fromEntries((all['content-security-policy'] || '').split(';').map(d => d.trim()).filter(Boolean).map(d => { const [k, ...v] = d.split(/\s+/); return [k, v]; }));

test('the file parses as Cloudflare Pages _headers and stays inside the 100-rule limit', () => {
  assert.ok(rules.length >= 1 && rules.length <= 100);
  assert.ok(rules.some(r => r.pattern === '/*'), 'no site-wide rule');
});

test('security headers on every page: HSTS, nosniff, Referrer-Policy, Permissions-Policy, frame blocking', () => {
  assert.ok(Number(/max-age=(\d+)/.exec(all['strict-transport-security'] || '')?.[1]) >= 31536000, 'HSTS under a year');
  assert.equal(all['x-content-type-options'], 'nosniff');
  assert.equal(all['referrer-policy'], 'strict-origin-when-cross-origin');
  for (const f of ['camera', 'microphone', 'geolocation']) assert.match(all['permissions-policy'] || '', new RegExp(`${f}=\\(\\)`), `${f} not denied`);
  assert.equal(all['x-frame-options'], 'DENY');
});

test('CSP has no unsafe-eval, frame-ancestors none, locked-down sources, Turnstile allowed', () => {
  assert.ok(Object.keys(csp).length > 5, 'no CSP');
  assert.ok(!/unsafe-eval|wasm-unsafe-eval/.test(all['content-security-policy']), 'unsafe-eval in CSP');
  assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
  assert.deepEqual(csp['default-src'], ["'self'"]);
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['base-uri'], ["'self'"]);
  assert.deepEqual(csp['form-action'], ["'self'"]);
  for (const [k, v] of Object.entries(csp)) for (const src of v) assert.ok(!/^(\*|https?:|http:\/\/|data:\S*)$/.test(src) || (src === 'data:' && k === 'img-src'), `${k} allows "${src}"`);
  for (const k of ['script-src', 'frame-src', 'connect-src']) assert.ok(csp[k].includes('https://challenges.cloudflare.com'), `Turnstile missing from ${k}`);
  assert.ok('upgrade-insecure-requests' in csp);
});

test('mirrors every header in vercel.json, including the cache rules', () => {
  const vercel = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8'));
  const toPages = s => s.replace('(.*)', '*');
  for (const block of vercel.headers) {
    const rule = rules.find(r => r.pattern === toPages(block.source));
    assert.ok(rule, `no rule for ${block.source}`);
    for (const { key, value } of block.headers) assert.equal(rule.headers[key.toLowerCase()], value, `${block.source} ${key} differs from vercel.json`);
  }
});

test('the built site carries the same file (when dist/ has been built since)', () => {
  const built = new URL('dist/_headers', root);
  if (!existsSync(built)) return;
  assert.equal(readFileSync(built, 'utf8'), raw);
});
