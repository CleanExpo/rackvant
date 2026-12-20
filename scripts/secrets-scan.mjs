#!/usr/bin/env node
// Secrets scan (SEC-08). Scans every tracked file (git ls-files; or every file under --root when it is not a git
// work tree) for private keys, cloud and payment API keys, bearer tokens and long hex secrets.
// Exit 0 = clean, 1 = findings, 2 = could not run. Matches are printed redacted, never in full.
// Usage: node scripts/secrets-scan.mjs [--root=DIR] [--json]
// Allowlist: scripts/secrets-allowlist.json ([{ path, kind, reason }]) or "secrets-scan: allow" on the same line.
// Integration credentials (Xero, Microsoft 365, Turnstile, webhook secrets) belong in server-side environment
// variables (wrangler pages secret put / the Vercel dashboard), never in the repo or the browser bundle.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, extname } from 'node:path';
import { execFileSync } from 'node:child_process';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const root = resolve(args.root || '.');

// Each rule: kind, regex (global), optional check(match, line) to drop false positives.
export const RULES = [
  { kind: 'Private key', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g },
  { kind: 'AWS access key', re: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { kind: 'AWS secret key', re: /aws.{0,20}?(?:secret|private).{0,20}?['"=:\s]([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+])/gi },
  { kind: 'Stripe secret key', re: /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{16,}\b/g },
  { kind: 'Stripe webhook secret', re: /\bwhsec_[0-9a-zA-Z]{24,}\b/g },
  // Xero OAuth 2.0 client secrets are long random strings; only flag them when assigned to a Xero-named setting.
  { kind: 'Xero client secret', re: /xero[\w-]*?(?:client)?[_-]?secret['"]?\s*[:=]\s*['"]?([A-Za-z0-9_\-]{24,})/gi },
  // Microsoft Entra ID (Azure AD) client secrets: 3 chars, a digit, "Q~", then 31-34 chars.
  { kind: 'Microsoft client secret', re: /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.-]{3}\dQ~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~.-])/g },
  { kind: 'Microsoft tenant or client id', re: /(?:tenant|client|app(?:lication)?)[_-]?id['"]?\s*[:=]\s*['"]?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi, check: m => !/^0{8}-0{4}/.test(m[1]) },
  { kind: 'Anthropic API key', re: /\bsk-ant-(?:api|admin|oat)\d{2}-[A-Za-z0-9_-]{20,}/g },
  { kind: 'OpenAI API key', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}T3BlbkFJ[A-Za-z0-9_-]{16,}\b|\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}\b/g },
  { kind: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
  { kind: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g },
  { kind: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'Bearer token', re: /\bBearer\s+([A-Za-z0-9\-._~+/]{20,}=*)/g, check: m => !/^(?:x+|X+|\.+|token|TOKEN|YOUR[_-]?TOKEN|<[^>]*>)$/i.test(m[1]) && /\d/.test(m[1]) },
  { kind: 'JSON Web Token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // 32+ hex characters: API keys, webhook secrets, Cloudflare account ids. Git SHAs pinned after "@" are allowed.
  { kind: 'Hex secret', re: /(?<![0-9a-fA-F])[0-9a-fA-F]{32,}(?![0-9a-fA-F])/g, check: (m, line) => /[a-f]/i.test(m[0]) && /\d/.test(m[0]) && !(new RegExp(`@${m[0]}\\b`).test(line) && /^\s*-?\s*uses:/.test(line)) },
];

const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.mp4', '.mov', '.webm', '.mp3', '.pdf', '.zip', '.gz', '.wasm']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.astro', '.dev']);
const MAX_SIZE = 2 * 1024 * 1024;

function listFiles(dir) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
    if (execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === dir) return out.split('\0').filter(Boolean);
  } catch {}
  const files = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(join(d, e.name)); } else if (e.isFile()) files.push(relative(dir, join(d, e.name))); } };
  walk(dir);
  return files;
}

function loadAllowlist(dir) {
  const p = join(dir, 'scripts/secrets-allowlist.json');
  if (!existsSync(p)) return [];
  const list = JSON.parse(readFileSync(p, 'utf8'));
  for (const a of list) if (!a.path || !a.kind || !a.reason) throw new Error(`allowlist entry needs path, kind and reason: ${JSON.stringify(a)}`);
  return list;
}

const redact = s => s.length <= 8 ? '****' : `${s.slice(0, 4)}…${s.slice(-2)} (${s.length} chars)`;

export function scanText(text, path = '', allow = []) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/secrets-scan:\s*allow/.test(line)) return;
    for (const r of RULES) {
      r.re.lastIndex = 0;
      for (const m of line.matchAll(r.re)) {
        if (r.check && !r.check(m, line)) continue;
        if (allow.some(a => a.kind === r.kind && (a.path === path || (a.path.endsWith('/') && path.startsWith(a.path))))) continue;
        findings.push({ path, line: i + 1, kind: r.kind, match: redact(m[1] || m[0]) });
      }
    }
  });
  return findings;
}

function main() {
  let files, allow;
  try { files = listFiles(root); allow = loadAllowlist(root); } catch (e) { console.error(`secrets scan could not run: ${e.message}`); process.exit(2); }
  const findings = []; let scanned = 0;
  for (const f of files) {
    if (BINARY.has(extname(f).toLowerCase())) continue;
    const full = join(root, f);
    let st; try { st = statSync(full); } catch { continue; }
    if (!st.isFile() || st.size > MAX_SIZE) continue;
    const buf = readFileSync(full);
    if (buf.subarray(0, 8000).includes(0)) continue; // binary
    scanned++;
    findings.push(...scanText(buf.toString('utf8'), f.split('\\').join('/'), allow));
  }
  if (args.json) console.log(JSON.stringify({ scanned, findings }, null, 2));
  else {
    for (const x of findings) console.log(`${x.path}:${x.line}  ${x.kind}  ${x.match}`);
    console.log(`secrets scan: ${scanned} files scanned, ${findings.length} findings${findings.length ? ' — move these to server-side environment variables and rotate them' : ''}`);
  }
  process.exit(findings.length ? 1 : 0);
}
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('secrets-scan.mjs')) main();
