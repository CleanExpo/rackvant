// Capability gate for the RACKVANT CRM playground (10x ratchet, Gate 1).
// Serves public/ (and dist/ for website pages when built), runs every check in sandbox/ratchet/checks/
// in a fresh browser context, and scores the pinned catalogue in sandbox/ratchet/capabilities.json.
// Usage: node scripts/capabilities.mjs [--only=ID,ID] [--json=path] [--label=name]
import { createServer } from 'node:http';
import { readFile, stat, readdir, writeFile, mkdir } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const root = resolve('.');
const catalogue = JSON.parse(await readFile(join(root, 'sandbox/ratchet/capabilities.json'), 'utf8'));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.avif': 'image/avif' };
const roots = [resolve('public'), resolve('dist')];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  for (const r of roots) {
    let file = resolve(r, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(r)) continue;
    try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); const b = await readFile(file); res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }); return res.end(b); } catch {}
  }
  res.writeHead(404); res.end('not found');
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

const checks = {};
const owner = {};
for (const f of (await readdir(join(root, 'sandbox/ratchet/checks'))).filter(f => f.endsWith('.mjs')).sort()) {
  const mod = (await import(pathToFileURL(join(root, 'sandbox/ratchet/checks', f)).href)).default;
  for (const [id, fn] of Object.entries(mod)) { if (checks[id]) console.warn(`! ${id} defined twice (${owner[id]}, ${f}); keeping first`); else { checks[id] = fn; owner[id] = f; } }
}

class CheckFail extends Error {}
const browser = await chromium.launch(process.env.RV_CHROMIUM ? { executablePath: process.env.RV_CHROMIUM } : (await import('node:fs')).existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
const only = args.only ? new Set(args.only.split(',')) : null;
const results = [];
for (const cap of catalogue.capabilities) {
  if (only && !only.has(cap.id)) continue;
  const fn = checks[cap.id];
  if (!fn) { results.push({ id: cap.id, pass: false, why: 'no check' }); continue; }
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  page.setDefaultTimeout(6000);
  const h = {
    base, page,
    assert(cond, msg) { if (!cond) throw new CheckFail(msg); },
    async open(hash = '#/dashboard', role = 'owner') {
      await page.addInitScript(r => { if (!sessionStorage.getItem('rv-init')) { localStorage.setItem('rackvant-playground-role', r); sessionStorage.setItem('rv-init', '1'); } }, role);
      await page.goto(`${base}/playground/${hash}`);
      await page.waitForFunction(() => window.RV && document.querySelector('#view')?.children.length);
    },
    async role(r) { if (!(await page.locator('#role').isVisible()) && await page.locator('#nav-toggle').isVisible()) await page.click('#nav-toggle'); await page.selectOption('#role', r); await page.waitForTimeout(50); },
    async go(hash) { await page.evaluate(x => { location.hash = x; }, hash); await page.waitForTimeout(60); },
    state: () => page.evaluate(() => JSON.parse(JSON.stringify(window.RV.S))),
    view: () => page.locator('#view').innerText(),
    async see(text) { await page.locator('#view').getByText(text, { exact: false }).first().waitFor(); },
    async act(act, extra = '') { await page.locator(`#view [data-act="${act}"]${extra}`).first().click(); await page.waitForTimeout(60); },
    async fill(values) { for (const [k, v] of Object.entries(values)) { const el = page.locator(`#modal [name="${k}"]`); const tag = await el.evaluate(e => e.tagName + (e.type === 'checkbox' ? ':cb' : '')); if (tag === 'SELECT') await el.selectOption(String(v)); else if (tag.endsWith(':cb')) await el.setChecked(!!v); else await el.fill(String(v)); } },
    async submit(values = {}) { await page.locator('#modal[open]').waitFor(); await h.fill(values); await page.locator('#modal button[value="ok"]').click(); await page.waitForTimeout(80); },
    async toastText() { return page.locator('#toast').innerText(); },
    node(cmd, argv) { return execFileSync(cmd, argv, { cwd: root, encoding: 'utf8', stdio: 'pipe' }); },
  };
  const t0 = Date.now();
  try {
    await Promise.race([fn(h), new Promise((_, no) => setTimeout(() => no(new CheckFail('timed out after 25 s')), 25000))]);
    if (errors.length) throw new CheckFail(`page error: ${errors[0]}`);
    results.push({ id: cap.id, pass: true, ms: Date.now() - t0, file: owner[cap.id] });
  } catch (e) {
    results.push({ id: cap.id, pass: false, why: (e.message || String(e)).split('\n')[0].slice(0, 200), file: owner[cap.id] });
  }
  await ctx.close();
}
await browser.close(); server.close();
const passed = results.filter(r => r.pass).length;
const total = catalogue.capabilities.length;
for (const r of results) console.log(`${r.pass ? 'PASS' : 'fail'}  ${r.id}  ${r.pass ? '' : r.why}`);
console.log(`\nCAPABILITY SCORE ${passed}/${total}${args.label ? ` (${args.label})` : ''}`);
if (args.json) { await mkdir(resolve(args.json, '..'), { recursive: true }); await writeFile(args.json, JSON.stringify({ label: args.label || null, at: new Date().toISOString(), passed, total, results }, null, 2)); }
process.exitCode = 0;
