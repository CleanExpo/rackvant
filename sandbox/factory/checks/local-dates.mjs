// Opens the CRM at 8 am and 11 pm in four time zones and checks "today" and "tomorrow" are the wall-calendar dates. PUB= picks the folder.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(resolve('package.json'))('playwright');
const PUB = process.env.PUB || 'public', T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const s = createServer(async (q, r) => { let f = join(PUB, new URL(q.url, 'http://x').pathname); try { if ((await stat(f)).isDirectory()) f = join(f, 'index.html'); const b = await readFile(f); r.writeHead(200, { 'Content-Type': T[extname(f)] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); } });
await new Promise(o => s.listen(0, '127.0.0.1', o));
const b = await chromium.launch(); let bad = 0;
for (const [zone, offset] of [['Australia/Brisbane', '+10:00'], ['Australia/Perth', '+08:00'], ['Australia/Sydney', '+11:00'], ['Pacific/Auckland', '+13:00']]) for (const hour of ['08', '23']) {
  const c = await b.newContext({ timezoneId: zone }), p = await c.newPage(); p.on('console', m => { if (m.type() === 'error') { bad++; console.log('FAIL console', m.text()); } });
  await p.clock.setFixedTime(new Date(`2026-12-23T${hour}:00:00${offset}`));
  await p.goto(`http://127.0.0.1:${s.address().port}/playground/#/dashboard`); await p.waitForFunction(() => window.RV?.A);
  const got = await p.evaluate(() => [RV.today(), RV.addDays('2026-12-23', 1), RV.addDays('2026-03-31', 1), RV.daysUntil('2026-12-24')].join(' '));
  const ok = got === '2026-12-23 2026-12-24 2026-04-01 1'; if (!ok) bad++;
  console.log(ok ? 'PASS' : 'FAIL', zone, `${hour}:00`, got); await c.close();
}
await b.close(); s.close(); process.exit(bad ? 1 : 0);
