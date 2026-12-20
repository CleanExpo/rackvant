// Full journey audit for the RACKVANT CRM playground (see .agents/skills/full-journey-audit/SKILL.md).
// Drives a real browser through every role, every reachable page and every visible action button, at
// desktop, tablet and mobile widths, and fails on anything a paying customer would hit:
//   - page errors or console errors          - "undefined", "NaN", "[object Object]", "Invalid Date" in the UI
//   - sideways scrolling                       - a page with no heading or an empty view
//   - a button whose action has no handler     - a button that crashes ("Something went wrong")
//   - a role reaching a page it must not see   - work that does not survive reload, role switch and return
// Usage: node scripts/journey-audit.mjs [--sweep=quick|full] [--json=path] [--shots=dir]
// Exit code 0 only when every finding list is empty. Results: docs/journey-audit/latest.json
import { createServer } from 'node:http';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, join, dirname } from 'node:path';
import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const sweep = args.sweep || 'full';
const phases = new Set((args.phases || '1,2,3,4').split(','));
const out = args.json || 'docs/journey-audit/latest.json';
const shots = args.shots || 'test-results/journey-audit';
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
const exe = process.env.RV_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
await mkdir(shots, { recursive: true });

const ROLES = args.roles ? args.roles.split(',') : ['owner', 'office', 'inspector', 'customer', 'sub'];
const VIEWPORTS = sweep === 'quick' ? [['desktop', 1440, 900], ['mobile', 390, 844]] : [['desktop', 1440, 900], ['tablet', 768, 1024], ['mobile', 390, 844]];
const R = { base, sweep, startedAt: new Date().toISOString(), coverage: { routes: {}, actions: {} }, journeys: [], findings: { errors: [], badText: [], overflow: [], empty: [], deadButtons: [], crashes: [], access: [], persistence: [], journey: [], friction: [] } };
const find = (kind, item) => { R.findings[kind].push(item); console.log(`FIND ${kind}: ${JSON.stringify(item)}`); };
const BAD = /\b(undefined|NaN|\[object Object\]|Invalid Date|null null)\b/;

async function open(role, [vpName, w, h], state) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, acceptDownloads: true });
  await ctx.addInitScript(([r, s]) => { if (!sessionStorage.getItem('audit-init')) { localStorage.clear(); localStorage.setItem('rackvant-playground-role', r); if (s) localStorage.setItem('rackvant-playground-v1', s); sessionStorage.setItem('audit-init', '1'); } }, [role, state || null]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(`console: ${m.text()}`); });
  page.on('popup', p => p.close().catch(() => {}));
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.goto(`${base}/playground/#/dashboard`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.RV && document.querySelector('#view')?.children.length);
  // Errors while the app boots (module install, seeding) count too: report them before any page clears the list.
  await page.waitForTimeout(100);
  if (page.errors.length) find('errors', { role, vp: vpName, hash: 'app start', errors: [...new Set(page.errors)].slice(0, 3) });
  page.errors.length = 0;
  return { ctx, page, vpName };
}
const go = async (page, hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(60); };
const pageState = page => page.evaluate(bad => {
  const view = document.querySelector('#view');
  const txt = view?.innerText || '';
  const m = txt.match(new RegExp(bad));
  const ctx = m ? txt.slice(Math.max(0, m.index - 60), m.index + 40).replace(/\s+/g, ' ') : null;
  return { viewTop: Math.round(document.querySelector('#view').getBoundingClientRect().top + scrollY), route: window.RV.route().name, h2: view?.querySelector('h2,h1,.ds-title')?.innerText || '', textLen: txt.trim().length, overflow: document.documentElement.scrollWidth > innerWidth + 1, scrollW: document.documentElement.scrollWidth, bad: ctx, acts: [...document.querySelectorAll('[data-act]')].filter(e => e.offsetParent !== null || e.closest('dialog[open]')).map(e => e.dataset.act) };
}, BAD.source);
const navTargets = page => page.evaluate(() => [...new Set([...document.querySelectorAll('a[href^="#/"],[data-go],[data-to^="#/"]')].map(a => (a.getAttribute('href') || (a.dataset.go ? `#/${a.dataset.go}` : a.dataset.to))).filter(Boolean))]);
const handlers = page => page.evaluate(() => Object.keys(window.RV.A));

// ---------- Phase 1: every role × viewport × reachable route ----------
const reachable = {};
for (const role of phases.has('1') ? ROLES : []) for (const vp of VIEWPORTS) {
  const { ctx, page, vpName } = await open(role, vp);
  const A = new Set(await handlers(page));
  const seen = new Set(); const queue = ['#/dashboard', ...(await navTargets(page))];
  // Follow record links one level (lead/job/customer/site/asset pages) but cap per-route-name to keep it bounded.
  const perName = {};
  while (queue.length) {
    const h = queue.shift(); if (seen.has(h)) continue; seen.add(h);
    const name = h.split('/')[1]; perName[name] = (perName[name] || 0) + 1; if (perName[name] > (sweep === 'quick' ? 1 : 2)) continue;
    page.errors.length = 0;
    await go(page, h);
    const st = await pageState(page);
    const key = `${role}:${st.route}`;
    (R.coverage.routes[key] ??= []).push(vpName);
    if (st.route !== name && !['dashboard'].includes(name)) { /* redirected: access phase judges this */ }
    if (page.errors.length) find('errors', { role, vp: vpName, hash: h, errors: [...new Set(page.errors)].slice(0, 3) });
    if (st.bad) find('badText', { role, vp: vpName, hash: h, near: st.bad });
    if (st.overflow) find('overflow', { role, vp: vpName, hash: h, scrollWidth: st.scrollW });
    // After tapping a link the page itself must be on screen: content that starts below the first half-screen means
    // the customer has to scroll past the menu on every tap.
    const vh = vp[2];
    if (st.viewTop > vh / 2 && perName[name] === 1) find('friction', { role, vp: vpName, hash: h, viewTop: st.viewTop, viewportHeight: vh, why: 'page content starts below the fold; the menu fills the screen' });
    if (!st.h2 || st.textLen < 20) find('empty', { role, vp: vpName, hash: h, h2: st.h2, textLen: st.textLen });
    for (const act of new Set(st.acts)) { (R.coverage.actions[act] ??= new Set()).add(role); if (!A.has(act)) find('deadButtons', { role, hash: h, act }); }
    if (vpName === 'desktop') (reachable[role] ??= new Set()).add(h);
    for (const t of await navTargets(page)) if (!seen.has(t)) queue.push(t);
    if (vpName !== 'desktop' || role === 'owner') await page.screenshot({ path: `${shots}/${role}-${vpName}-${name}.png` }).catch(() => {});
  }
  await ctx.close();
}

// Back to a clean copy of the sample business on page h, whatever the last click did (navigated away, opened a tab).
async function restore(page, clean, h) {
  if (!page.url().startsWith(`${base}/playground/`)) await page.goto(`${base}/playground/#/dashboard`, { waitUntil: 'load' }).catch(() => {});
  await page.evaluate(s => localStorage.setItem('rackvant-playground-v1', s), clean).catch(() => {});
  await page.goto(`${base}/playground/${h}`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.RV && document.querySelector('#view')?.children.length, null, { timeout: 10000 });
}
// ---------- Phase 2: click every visible action on every page (desktop) and look for crashes ----------
for (const role of phases.has('2') ? ROLES : []) {
  const { ctx, page } = await open(role, VIEWPORTS[0]);
  const clean = await page.evaluate(() => localStorage.getItem('rackvant-playground-v1'));
  const tried = new Set();
  for (const h of reachable[role] || []) {
    await restore(page, clean, h);
    const st = await pageState(page);
    const acts = [...new Set(st.acts)].filter(a => !tried.has(`${st.route}:${a}`) && !['reset'].includes(a));
    for (const act of acts) {
      tried.add(`${st.route}:${act}`);
      page.errors.length = 0;
      const el = page.locator(`#view [data-act="${act}"], #topbar [data-act="${act}"], #nav [data-act="${act}"]`).first();
      if (!(await el.isVisible().catch(() => false))) continue;
      const dl = page.waitForEvent('download', { timeout: 400 }).catch(() => null);
      await el.click({ timeout: 1500 }).catch(e => page.errors.push(`click: ${e.message.split('\n')[0]}`));
      await dl;
      await page.waitForTimeout(80);
      if (!page.url().startsWith(`${base}/playground/`)) { R.journeys.push({ note: `${role} ${h} ${act} navigated to ${page.url()}` }); await restore(page, clean, h); continue; }
      const toast = await page.locator('#toast').innerText().catch(() => '');
      const realErrors = page.errors.filter(e => !/click: .*(intercepts pointer|not visible|detached|Timeout)/.test(e));
      if (/Something went wrong/.test(toast) || realErrors.length) find('crashes', { role, hash: h, act, toast, errors: realErrors.slice(0, 3) });
      (R.coverage.actions[act] ??= new Set()).add(`${role}:clicked`);
      if (await page.locator('#modal[open]').count()) {
        // A modal must be submittable with its defaults or refuse with a readable reason; never crash.
        page.errors.length = 0;
        await page.locator('#modal [value=ok]').click({ timeout: 1000 }).catch(() => {});
        await page.waitForTimeout(80);
        const t2 = await page.locator('#toast').innerText().catch(() => '');
        if (/Something went wrong/.test(t2) || page.errors.length) find('crashes', { role, hash: h, act: `${act} (submit)`, toast: t2, errors: page.errors.slice(0, 3) });
        if (await page.locator('#modal[open]').count()) await page.evaluate(() => document.querySelector('#modal').close());
      }
      await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
      // Restore state and page so one action cannot hide another's crash.
      await restore(page, clean, h);
    }
  }
  await ctx.close();
}

// ---------- Phase 3: access control. Portal roles must never render a staff page by typing its address ----------
const STAFF_ONLY = ['dashboard', 'leads', 'customers', 'assets', 'jobs', 'actions', 'calendar', 'reminders', 'subcontractors', 'outbox', 'integrations', 'assistant'];
for (const role of phases.has('3') ? ['customer', 'sub', 'inspector'] : []) {
  const { ctx, page } = await open(role, VIEWPORTS[0]);
  const forbidden = role === 'inspector' ? ['leads', 'customers', 'actions', 'reminders', 'subcontractors', 'outbox', 'integrations'] : STAFF_ONLY;
  for (const name of forbidden) { await go(page, `#/${name}`); const r = await page.evaluate(() => window.RV.route && document.title); if (new RegExp(`\\| ${name}$`, 'i').test(r)) find('access', { role, page: name, title: r }); }
  // Someone else's records
  const ids = await page.evaluate(() => ({ jobs: window.RV.S.jobs.map(j => [j.id, j.customerId, j.subcontractorId]), leads: window.RV.S.leads.map(l => l.id) }));
  for (const [id, cid, sid] of ids.jobs) {
    const mine = role === 'customer' ? cid === 'C-001' : role === 'sub' ? sid === 'SC-01' : true;
    if (mine) continue;
    await go(page, `#/job/${id}`);
    const shows = await page.evaluate(i => (document.querySelector('#view h2')?.innerText || '').includes(i), id);
    if (shows) find('access', { role, record: `job ${id}` });
  }
  for (const id of ids.leads.slice(0, 3)) { await go(page, `#/lead/${id}`); const t = await page.evaluate(() => document.title); if (/\| Lead$/.test(t) && role !== 'inspector') find('access', { role, record: `lead ${id}` }); }
  await ctx.close();
}

// ---------- Phase 4: golden journey with persistence, role hand-offs and return ----------
// Enquiry -> lead -> customer + inspection job -> inspector field work -> office approval -> invoice -> paid
// -> corrective-action repair quote -> customer approves in portal -> subcontractor completes -> repair invoice.
// Every step goes through visible buttons and forms, then the page is reloaded and the state re-read.
async function step(page, label, fn, check) {
  const t0 = Date.now(); page.errors.length = 0;
  try {
    await fn();
    await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => window.RV && document.querySelector('#view')?.children.length);
    const ok = await check();
    R.journeys.push({ step: label, ok: !!ok, ms: Date.now() - t0, errors: page.errors.slice(0, 3) });
    if (!ok) find('journey', { step: label, why: 'outcome missing after reload' });
    if (page.errors.length) find('errors', { step: label, errors: page.errors.slice(0, 3) });
    return !!ok;
  } catch (e) { R.journeys.push({ step: label, ok: false, ms: Date.now() - t0, error: e.message.split('\n')[0] }); find('journey', { step: label, why: e.message.split('\n')[0] }); return false; }
}
const setRole = async (page, r) => { await page.selectOption('#role', r); await page.waitForTimeout(80); };
const S = page => page.evaluate(() => window.RV.S);
const toastText = page => page.locator('#toast').innerText().catch(() => '');
if (phases.has('4')) {
  const vp = VIEWPORTS[0];
  const { ctx, page } = await open('owner', vp);
  // 1. Website visitor sends the enquiry form (sandbox mode drops it in the CRM inbox).
  const stamp = Date.now().toString(36);
  const company = `Audit Freight ${stamp}`;
  await step(page, 'Enquiry lands as a lead (website form → CRM inbox)', async () => {
    await page.evaluate(([c]) => localStorage.setItem('rackvant-sandbox-inbox', JSON.stringify([{ name: 'Alex Audit', email: 'alex@audit.example', company: c, phone: '0400 000 000', location: 'Ipswich QLD 4305', service: 'Racking inspection', size: '40 bays', timing: 'Within a month', message: 'Please inspect our racking after a forklift strike.', at: new Date().toISOString(), utm_source: 'audit' }])), [company]);
  }, async () => (await S(page)).leads.some(l => l.company === company));
  const leadId = (await S(page)).leads.find(l => l.company === company)?.id;
  await step(page, 'Lead opens and converts to customer, site and inspection job', async () => {
    await go(page, `#/lead/${leadId}`);
    const convert = page.locator('#view [data-act]').filter({ hasText: /convert|win|create job|book/i }).first();
    await convert.click();
    if (await page.locator('#modal[open]').count()) await page.locator('#modal [value=ok]').click();
    await page.waitForTimeout(150);
  }, async () => { const s = await S(page); return s.customers.some(c => c.name === company) && s.jobs.some(j => s.customers.find(c => c.id === j.customerId)?.name === company); });
  const s1 = await S(page);
  const cust = s1.customers.find(c => c.name === company);
  const jobId = s1.jobs.find(j => j.customerId === cust?.id)?.id;
  R.journeyRefs = { leadId, customerId: cust?.id, jobId };
  // Drive a job to the end by pressing its primary next-step button, as the role that owns that step.
  async function drive(jobId, roles, done) {
    let guard = 0;
    while (jobId && guard++ < 25) {
      const j = (await S(page)).jobs.find(x => x.id === jobId);
      if (done(j)) return true;
      let btn = null, roleNow = null;
      for (const r of roles) {
        await setRole(page, r); await go(page, `#/job/${jobId}`);
        const b = page.locator('#view .btn.primary[data-act]:not([disabled])').first();
        if (await b.count()) { btn = b; roleNow = r; break; }
      }
      if (!btn) { find('journey', { step: `job ${jobId} at stage ${j.stage}`, why: `no enabled primary next-step button for ${roles.join(', ')}` }); return false; }
      const label = (await btn.innerText()).trim();
      const ok = await step(page, `${j.type} ${jobId} ${j.stage}: "${label}" as ${roleNow}`, async () => {
        await btn.click();
        for (let i = 0; i < 3 && await page.locator('#modal[open]').count(); i++) {
          if (await page.locator('#modal select[name=risk]').count()) await page.selectOption('#modal select[name=risk]', 'amber');
          for (const f of await page.locator('#modal [required]').all()) { const v = await f.inputValue().catch(() => 'x'); if (!v.trim()) await f.fill('Audit sample value: upright dented at 300 mm').catch(() => {}); }
          await page.locator('#modal [value=ok]').click(); await page.waitForTimeout(150);
          if (await page.locator('#modal[open]').count()) { const t = await toastText(page); R.journeys.push({ step: `  form refused: ${t}` }); await page.evaluate(() => document.querySelector('#modal').close()); }
        }
        await page.waitForTimeout(100);
      }, async () => { const nj = (await S(page)).jobs.find(x => x.id === jobId); return JSON.stringify(nj) !== JSON.stringify(j); });
      if (!ok) { find('journey', { step: `job ${jobId} stuck at ${j.stage}`, why: (await toastText(page)) || 'button did nothing' }); return false; }
    }
    return false;
  }
  const paid = j => j?.invoice?.state === 'PAID';
  R.journeyRefs.inspectionPaid = await drive(jobId, ['owner', 'inspector'], paid);
  // Hand-off: approved amber findings appear as corrective actions; the office turns them into a repair quote.
  let repairId = null;
  await step(page, 'Corrective actions from the approved report become a repair quote', async () => {
    await setRole(page, 'owner'); await go(page, '#/actions');
    const boxes = page.locator(`.act-pick[value^="${jobId}|"]`);
    if (!(await boxes.count())) throw new Error('no open corrective actions for the approved job');
    for (const b of await boxes.all()) await b.check();
    await page.locator('#view [data-act="repair-from-actions"]').first().click(); await page.waitForTimeout(150);
  }, async () => { const r = (await S(page)).jobs.find(x => x.type === 'repair' && String(x.sourceJob).includes(jobId)); repairId = r?.id; return !!r; });
  R.journeyRefs.repairId = repairId;
  if (repairId) R.journeyRefs.repairPaid = await drive(repairId, ['owner', 'sub'], paid);
  // The bays return to green on the register after the repair.
  const fin = await S(page);
  const bays = fin.jobs.find(x => x.id === jobId)?.findings.map(f => fin.assets.find(a => a.id === f.assetId)?.status) || [];
  R.journeyRefs.baysAfterRepair = bays;
  if (!bays.length || bays.some(b => b !== 'green')) find('journey', { step: 'register after repair', why: `bays not all green: ${bays}` });
  // Downstream outputs: Xero quote + invoice drafts, Outlook report email, Slack post, all referencing this job.
  const ob = fin.outbox.filter(o => o.ref === jobId || o.ref === repairId).map(o => `${o.channel}:${o.kind}`);
  R.journeyRefs.outbox = ob;
  for (const need of ['Xero:Quote draft', 'Xero:Invoice draft', 'Outlook:Email draft', 'Slack:Channel post']) if (!ob.includes(need)) find('journey', { step: 'downstream outputs', why: `missing ${need}` });
  // Customer portal (owner preview of this customer) shows the report.
  await setRole(page, 'owner'); await go(page, '#/portal');
  if (await page.locator('#portal-cust').count()) { await page.selectOption('#portal-cust', R.journeyRefs.customerId); await page.waitForTimeout(100); }
  R.journeyRefs.portalShowsJob = await page.evaluate(id => document.querySelector('#view')?.innerText.includes(id), jobId);
  if (!R.journeyRefs.portalShowsJob) find('journey', { step: 'customer portal', why: `portal for ${R.journeyRefs.customerId} does not show ${jobId}` });
  // Return: switch to the customer role and back, reload; nothing is lost.
  const before = JSON.stringify((await S(page)).jobs.find(x => x.id === jobId));
  await setRole(page, 'customer'); await setRole(page, 'owner'); await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => window.RV);
  const after = JSON.stringify((await S(page)).jobs.find(x => x.id === jobId));
  if (before !== after) find('persistence', { what: 'job changed after role switch and reload' });
  await go(page, `#/job/${jobId}`);
  await page.screenshot({ path: `${shots}/journey-final-job.png`, fullPage: true }).catch(() => {});
  if (repairId) { await go(page, `#/job/${repairId}`); await page.screenshot({ path: `${shots}/journey-final-repair.png`, fullPage: true }).catch(() => {}); }

  // ---------- Phase 5: unhappy and unexpected input ----------
  const unhappy = async (label, fn) => { page.errors.length = 0; let res; try { res = await fn(); } catch (e) { res = `threw: ${e.message.split('\n')[0]}`; } const t = await toastText(page); R.journeys.push({ step: `unhappy: ${label}`, result: res, toast: t }); if (/Something went wrong/.test(t) || page.errors.length) find('crashes', { step: label, toast: t, errors: page.errors.slice(0, 3) }); return res; };
  await setRole(page, 'owner'); await go(page, '#/leads');
  const addLead = page.locator('#view [data-act="new-lead"], #view .btn.primary[data-act]').first();
  await unhappy('new lead with spaces-only fields is refused', async () => {
    await addLead.click(); await page.waitForTimeout(100);
    if (!(await page.locator('#modal[open]').count())) return 'no form';
    for (const f of await page.locator('#modal input[required], #modal textarea[required]').all()) await f.fill('   ');
    await page.locator('#modal [value=ok]').click(); await page.waitForTimeout(100);
    const stillOpen = await page.locator('#modal[open]').count(); await page.evaluate(() => document.querySelector('#modal')?.close());
    if (!stillOpen) find('journey', { step: 'spaces-only lead', why: 'form accepted blank values' });
    return stillOpen ? 'refused' : 'accepted';
  });
  const xss = `<img src=x onerror="window.__pwned=1">Audit & Co ${'x'.repeat(3000)}`;
  await unhappy('script-like and 3,000-character input is stored and shown as text', async () => {
    await addLead.click(); await page.waitForTimeout(100);
    for (const f of await page.locator('#modal input[required]:not([type=email]):not([type=date]), #modal textarea').all()) await f.fill(xss).catch(() => {});
    for (const f of await page.locator('#modal input[type=email]').all()) await f.fill('a@b.example');
    await page.locator('#modal [value=ok]').click(); await page.waitForTimeout(150);
    await page.evaluate(() => document.querySelector('#modal')?.close());
    await go(page, '#/leads'); await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => window.RV);
    const pwned = await page.evaluate(() => window.__pwned === 1 || !!document.querySelector('#view img[src="x"]'));
    if (pwned) find('crashes', { step: 'xss', why: 'injected markup executed' });
    const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (over) find('overflow', { step: 'long input on leads list' });
    const saved = (await S(page)).leads.some(l => Object.values(l).some(v => String(v).includes('Audit & Co')));
    if (!saved) find('journey', { step: 'long input', why: 'a 3,000-character lead was silently dropped (no error shown)' });
    return pwned ? 'EXECUTED' : saved ? 'saved and escaped' : 'not saved';
  });
  await unhappy('double-click on an action does not double-apply', async () => {
    const st = await S(page); const j = st.jobs.find(x => x.type === 'inspection' && x.stage === 'enquiry');
    if (!j) return 'no enquiry-stage job in sample';
    await go(page, `#/job/${j.id}`); const b = page.locator('#view [data-act="job-quote"]');
    await b.dblclick().catch(() => {}); await page.waitForTimeout(200);
    if (await page.locator('#modal[open]').count()) { await page.locator('#modal [value=ok]').click(); await page.waitForTimeout(150); }
    const n = (await S(page)).outbox.filter(o => o.ref === j.id && o.kind === 'Quote draft').length;
    if (n > 1) find('journey', { step: 'double quote', why: `${n} quote drafts for ${j.id}` });
    return `${n} quote draft(s) for ${j.id}`;
  });
  await unhappy('corrupt saved data does not brick the app', async () => {
    await page.evaluate(() => localStorage.setItem('rackvant-playground-v1', '{not json')); await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.RV && document.querySelector('#view')?.children.length, null, { timeout: 8000 });
    return 'recovered to sample business';
  });
  await ctx.close();
}

await browser.close(); server.close();
R.finishedAt = new Date().toISOString();
for (const k of Object.keys(R.coverage.actions)) R.coverage.actions[k] = [...R.coverage.actions[k]];
R.summary = Object.fromEntries(Object.entries(R.findings).map(([k, v]) => [k, v.length]));
R.summary.routesCovered = Object.keys(R.coverage.routes).length;
R.summary.actionsSeen = Object.keys(R.coverage.actions).length;
R.summary.journeySteps = R.journeys.length;
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(R, null, 1));
console.log('\nSUMMARY', JSON.stringify(R.summary));
const total = Object.values(R.findings).reduce((t, v) => t + v.length, 0);
process.exitCode = total ? 1 : 0;
