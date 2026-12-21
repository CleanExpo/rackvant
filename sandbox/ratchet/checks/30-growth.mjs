// Checks for the growth module (revenue engine): website attribution, public booking, callbacks, scoring,
// funnel, nurture, Cloudflare edge functions, pipeline, online quote acceptance, service agreements,
// shared inbox, templates and the Outlook calendar sync model. Each drives the UI and asserts the outcome.
import { readdirSync } from 'node:fs';

// next weekday (Mon–Fri) at least 2 days out, as YYYY-MM-DD (browser and gate share the machine clock)
function nextWeekday(min = 2) {
  const d = new Date(); d.setDate(d.getDate() + min);
  while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const firstSlot = async h => {
  const b = h.page.locator('#view [data-act="book-slot"]').first();
  await b.waitFor();
  return { date: await b.getAttribute('data-date'), start: await b.getAttribute('data-start'), staff: await b.getAttribute('data-staff') };
};
const slotCount = (h, s) => h.page.locator(`#view [data-act="book-slot"][data-date="${s.date}"][data-start="${s.start}"][data-staff="${s.staff}"]`).count();
const visitor = { name: 'Nina Coles', email: 'nina@ridgefreight.example', phone: '0400 999 111', company: 'Ridge Freight', location: 'Wetherill Park NSW 2164, Australia', size: '80 bays', message: 'Forklift hit an upright, insurer wants a report', consent: true };

async function bookAsVisitor(h, details = visitor) {
  const s = await firstSlot(h);
  await h.page.locator(`#view [data-act="book-slot"][data-date="${s.date}"][data-start="${s.start}"][data-staff="${s.staff}"]`).click();
  await h.submit(details);
  await h.see('your booking is in');
  return s;
}

export default {
  'WEB-02': async h => {
    // visitor lands from a LinkedIn campaign link, books online; the lead keeps the attribution
    await h.open('?utm_source=linkedin&utm_medium=social&utm_campaign=whs-month-2027#/book', 'visitor');
    await bookAsVisitor(h);
    let s = await h.state();
    const l = s.leads.find(x => x.company === 'Ridge Freight');
    h.assert(l, 'no lead from booking');
    h.assert(l.utm_source === 'linkedin' && l.utm_medium === 'social' && l.utm_campaign === 'whs-month-2027', `utm not kept: ${JSON.stringify([l.utm_source, l.utm_medium, l.utm_campaign])}`);
    h.assert(/utm_source=linkedin/.test(l.landing || ''), 'landing page not kept');
    // the website enquiry form path: drive the real sandbox website form when the site is built (npm run build:sandbox)
    const r = await h.page.goto(`${h.base}/request-quote/?utm_source=google&utm_medium=cpc&utm_campaign=vic`);
    const site = r?.ok() && await h.page.locator('#enquiry-form[data-sandbox="true"]').count();
    if (site) {
      const f = { name: 'Uma', email: 'uma@ulmo.example', company: 'Ulmo Storage', location: 'Geelong VIC 3220, Australia', message: 'Annual inspection please, about 60 bays.' };
      for (const [k, v] of Object.entries(f)) await h.page.locator(`#enquiry-form [name="${k}"]`).fill(v);
      await h.page.locator('#enquiry-form [name="service"]').selectOption('Racking inspection');
      await h.page.locator('#enquiry-form [name="consent"]').check();
      await h.page.locator('#form-submit').click();
      await h.page.waitForURL(/\/playground\//); await h.page.waitForFunction(() => window.RV);
    } else {
      // site not built: write exactly what EnquiryForm.astro writes to the sandbox inbox
      await h.page.goto(`${h.base}/playground/`); await h.page.waitForFunction(() => window.RV);
      await h.page.evaluate(() => localStorage.setItem('rackvant-sandbox-inbox', JSON.stringify([{ name: 'Uma', email: 'uma@ulmo.example', company: 'Ulmo Storage', location: 'Geelong VIC 3220, Australia', service: 'Racking inspection', message: 'Annual inspection please', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'vic', landing: '/australia/?utm_source=google&utm_medium=cpc&utm_campaign=vic', at: new Date().toISOString() }])));
      await h.page.reload(); await h.page.waitForFunction(() => window.RV);
    }
    await h.role('owner');
    s = await h.state();
    const u = s.leads.find(x => x.company === 'Ulmo Storage');
    h.assert(u?.utm_source === 'google' && u.utm_campaign === 'vic' && /utm_campaign=vic/.test(u.landing || ''), `form attribution lost (${site ? 'website form' : 'inbox'}): ${JSON.stringify(u)}`);
    // visible to staff on the lead and counted in the funnel
    await h.go(`#/lead/${l.id}`); await h.see('Marketing attribution'); await h.see('whs-month-2027');
    await h.go('#/funnel');
    h.assert(Number(await h.page.locator('#view tr[data-src="linkedin"]').getAttribute('data-enquiries')) === 3, 'linkedin source not counted in funnel (2 seeded + 1)');
  },

  'WEB-03': async h => {
    await h.open('#/book', 'visitor');
    await h.see('Book a racking inspection');
    const s = await firstSlot(h);
    // the slot must be one the people module (or fallback roster) reports as free
    const real = await h.page.evaluate(sl => { const api = window.RV.api.people; if (!api?.freeSlots) return 'fallback'; return api.freeSlots(sl.date, 1, 'inspection').some(x => x.date === sl.date && x.start === sl.start && x.staffId === sl.staff) ? 'people' : 'missing'; }, s);
    h.assert(real !== 'missing', 'offered slot is not in people.freeSlots');
    await bookAsVisitor(h);
    const st = await h.state();
    const b = st.growth.bookings.find(x => x.date === s.date && x.start === s.start && x.staffId === s.staff);
    h.assert(b && b.status === 'provisional', 'no provisional booking for the picked slot');
    const l = st.leads.find(x => x.id === b.leadId);
    h.assert(l && l.company === 'Ridge Freight' && l.stage === 'new' && l.bookingId === b.id, 'no linked lead');
    h.assert(st.outbox.some(o => o.ref === b.id && o.kind === 'Calendar event' && /TENTATIVE/.test(o.subject)), 'no tentative calendar hold');
    await h.go('#/book');
    h.assert(await slotCount(h, s) === 0, 'booked slot still offered');
    // office confirms it
    await h.role('owner'); await h.go('#/bookings');
    await h.act('booking-confirm', `[data-id="${b.id}"]`);
    const st2 = await h.state();
    h.assert(st2.growth.bookings.find(x => x.id === b.id).status === 'confirmed', 'not confirmed');
    h.assert(st2.outbox.some(o => o.ref === l.id && /Booking confirmed/.test(o.subject) && o.status === 'Draft (not sent)'), 'no confirmation draft');
  },

  'WEB-04': async h => {
    await h.open('#/callback', 'visitor');
    const when = `${nextWeekday(2)}T14:30`;
    await h.act('callback-request', '[data-channel="callback"]');
    // outside business hours is refused
    await h.submit({ name: 'Omar Fadel', phone: '0400 777 333', email: 'omar@fadelfoods.example', company: 'Fadel Foods', location: 'Silverwater NSW 2128, Australia', when: `${nextWeekday(2)}T19:00`, message: 'Need a quote for 50 bays' });
    let s = await h.state();
    h.assert(!s.leads.some(l => l.company === 'Fadel Foods'), 'after-hours callback accepted');
    await h.page.locator('#modal [name="when"]').fill(when);
    await h.page.locator('#modal button[value="ok"]').click(); await h.page.waitForTimeout(80);
    s = await h.state();
    const l = s.leads.find(x => x.company === 'Fadel Foods');
    h.assert(l && l.callbackAt === when && l.channel === 'callback' && l.source === 'Website callback', 'callback lead missing requested time');
    h.assert(s.outbox.some(o => o.ref === l.id && o.channel === 'SMS' && o.status === 'Draft (not sent)'), 'no SMS confirmation draft');
    await h.role('owner'); await h.go('#/bookings');
    await h.see('Fadel Foods');
    h.assert(await h.page.locator(`#view [data-callback="${l.id}"]`).count() === 1, 'callback not listed for staff');
    await h.act('callback-done', `[data-id="${l.id}"]`);
    s = await h.state(); h.assert(s.leads.find(x => x.id === l.id).stage === 'contacted', 'mark called did not update lead');
  },

  'WEB-05': async h => {
    await h.open('#/leads');
    await h.act('new-lead');
    await h.submit({ company: 'Hotline Freight', name: 'Ivy Chen', email: 'ivy@hotline.example', location: 'Parramatta NSW 2150, Australia', service: 'Racking inspection', message: 'Urgent: forklift hit an upright this morning, insurer wants a report' });
    await h.go('#/leads');
    await h.act('new-lead');
    await h.submit({ company: 'Calm Archives', name: 'Pat Doyle', email: 'pat@calm.example', location: 'Darwin NT 0800, Australia', service: 'Inspection records and reporting', message: 'Planning ahead for next year, no rush.' });
    const s = await h.state();
    const hot = s.leads.find(l => l.company === 'Hotline Freight'), cool = s.leads.find(l => l.company === 'Calm Archives');
    h.assert(hot?.score && cool?.score, 'leads not scored');
    h.assert(hot.score.urgency >= 40 && hot.score.grade === 'Hot', `urgent lead not hot: ${JSON.stringify(hot.score)}`);
    h.assert(cool.score.urgency === 0 && cool.score.total < hot.score.total && cool.score.grade !== 'Hot', 'calm lead scored too high');
    h.assert(hot.owner && cool.owner && hot.owner !== cool.owner, `no round-robin assignment: ${hot.owner} / ${cool.owner}`);
    await h.go(`#/lead/${hot.id}`);
    await h.see('Lead score'); await h.see('forklift impact'); await h.see(hot.owner);
    await h.go('#/leads');
    h.assert(await h.page.locator(`#view .lead[data-id="${hot.id}"] .gw-pill`).innerText().then(t => /Hot/.test(t)), 'score not shown on lead card');
  },

  'WEB-06': async h => {
    await h.open('?utm_source=facebook&utm_medium=paid-social&utm_campaign=eofy#/book', 'visitor');
    await bookAsVisitor(h, { ...visitor, company: 'Funnel Test Pty Ltd', email: 'ops@funneltest.example' });
    await h.role('owner');
    const row = () => h.page.locator('#view tr[data-src="facebook"]');
    const get = async k => Number(await row().getAttribute(`data-${k}`));
    await h.go('#/funnel');
    h.assert(await get('enquiries') === 1 && await get('quoted') === 0 && await get('won') === 0, 'new source row wrong');
    const id = (await h.state()).leads.find(l => l.company === 'Funnel Test Pty Ltd').id;
    await h.go(`#/lead/${id}`);
    await h.act('lead-stage', '[data-stage="quoted"]'); await h.submit({ amount: 1500 });
    await h.go('#/funnel');
    h.assert(await get('quoted') === 1, 'quoted not counted');
    await h.go(`#/lead/${id}`);
    await h.act('convert-lead'); await h.submit();
    await h.go('#/funnel');
    h.assert(await get('won') === 1 && await get('revenue') === 150000, `won/revenue wrong: ${await get('won')} ${await get('revenue')}`);
    await h.see('$1,500.00');
    h.assert(await h.page.locator('#view tr[data-src="google"]').count() === 1, 'seeded google source missing');
    h.assert(await h.page.locator('#view tr[data-camp="facebook / paid-social / eofy"]').count() === 1, 'campaign breakdown missing');
  },

  'WEB-07': async h => {
    await h.open('#/nurture');
    let s = await h.state();
    h.assert(s.growth.nurture.some(n => n.leadId === 'L-1002'), 'open lead has no sequence');
    h.assert(!s.growth.nurture.some(n => ['L-1005'].includes(n.leadId)), 'lost lead was enrolled');
    h.assert(s.growth.nurture.filter(n => n.leadId === 'L-1003').every(n => n.status === 'stopped'), 'lead that replied was not stopped');
    await h.act('nurture-run');
    s = await h.state();
    const drafts = s.outbox.filter(o => o.kind === 'Nurture email draft');
    h.assert(drafts.some(o => o.ref === 'L-1002' && o.status === 'Draft (not sent)' && /Ben/.test(o.body) && !/\{\{/.test(o.body)), 'no merged day-2 draft for L-1002');
    h.assert(!drafts.some(o => ['L-1003', 'L-1005'].includes(o.ref)), 'drafted to replied/lost lead');
    const today = await h.page.evaluate(() => window.RV.today());
    h.assert(s.growth.nurture.filter(n => n.status === 'drafted').every(n => n.due <= today), 'drafted before due date');
    h.assert(s.growth.nurture.filter(n => n.status === 'scheduled').every(n => n.due > today), 'due step left undrafted');
    h.assert(!drafts.some(o => o.ref === 'L-1001'), 'drafted to a lead from today');
    // a reply stops the rest of the sequence
    await h.act('nurture-reply', '[data-id="L-1002"]');
    s = await h.state();
    h.assert(s.growth.nurture.filter(n => n.leadId === 'L-1002' && n.day > 2).every(n => n.status === 'stopped' && n.reason === 'They replied'), 'reply did not stop');
    h.assert(s.growth.emails.some(e => e.match?.id === 'L-1002'), 'reply not in shared inbox');
    // a new lead gets day 2/7/21 scheduled
    await h.go('#/leads'); await h.act('new-lead'); await h.submit({ company: 'Nurture Me Ltd', name: 'Kai Tane', email: 'kai@nurture.example', location: 'Hamilton 3200, New Zealand', service: 'Racking inspection', message: 'Just looking' });
    s = await h.state();
    const nl = s.leads.find(l => l.company === 'Nurture Me Ltd');
    h.assert(s.growth.nurture.filter(n => n.leadId === nl.id).map(n => n.day).join() === '2,7,21', 'new lead not scheduled');
  },

  'WEB-08': async h => {
    const files = readdirSync('cloudflare/test').filter(f => f.endsWith('.test.mjs')).map(f => `cloudflare/test/${f}`);
    h.assert(files.length, 'no Cloudflare tests');
    for (const f of ['cloudflare/wrangler.toml', 'cloudflare/functions/api/enquiry.js', 'cloudflare/functions/api/booking.js', 'cloudflare/README.md']) h.assert(readdirSync(f.split('/').slice(0, -1).join('/')).includes(f.split('/').pop()), `${f} missing`);
    let out;
    // TAP is what is parsed below; Node 24 defaults to spec, so ask for it.
    try { out = h.node('node', ['--test', '--test-reporter=tap', ...files]); } catch (e) { throw new Error(`cloudflare tests failed: ${(e.stdout || e.message).split('\n').filter(l => /not ok|fail/.test(l)).slice(0, 3).join(' | ')}`); }
    const pass = Number((out.match(/# pass (\d+)/) || [])[1]);
    h.assert(pass >= 8 && /# fail 0/.test(out), `unexpected test summary: pass ${pass}`);
    const toml = h.node('node', ['-e', "process.stdout.write(require('fs').readFileSync('cloudflare/wrangler.toml','utf8'))"]);
    h.assert(!/^\s*(TURNSTILE_SECRET_KEY|CRM_WEBHOOK_SECRET|CRM_WEBHOOK_URL)\s*=/m.test(toml) && !/^\s*account_id\s*=\s*"[0-9a-f]{32}"/m.test(toml), 'secrets or a real account id in wrangler.toml');
  },

  'SAL-01': async h => {
    await h.open('#/lead/L-1004');
    await h.act('lead-stage', '[data-stage="quoted"]'); await h.submit({ amount: 2000 });
    await h.go('#/pipeline');
    const deal = h.page.locator('#view .gw-deal[data-ref="L-1004"]');
    h.assert(Number(await deal.getAttribute('data-value')) === 200000 && Number(await deal.getAttribute('data-prob')) === 50 && Number(await deal.getAttribute('data-weighted')) === 100000, 'quoted lead not valued at $2,000 × 50%');
    const sumRows = async () => h.page.locator('#view .gw-deal').evaluateAll(rs => rs.reduce((t, r) => t + Math.round(Number(r.dataset.value) * Number(r.dataset.prob) / 100), 0));
    const shown = async () => Number(await h.page.locator('#pipe-weighted').getAttribute('data-cents'));
    h.assert(await sumRows() === await shown(), 'weighted total does not equal sum of value × probability');
    const before = await shown();
    await h.act('pipe-probs'); await h.submit({ 'lead-quoted': 80 });
    h.assert(Number(await deal.getAttribute('data-weighted')) === 160000, 'probability change not applied');
    h.assert(await shown() > before && await sumRows() === await shown(), 'forecast did not recompute');
    h.assert(await h.page.locator('#view tr[data-month]').count() === 6, 'no monthly forecast');
    await h.see('Forecast by month');
  },

  'SAL-03': async h => {
    await h.open('#/portal', 'customer');
    await h.see('waiting for your approval');
    await h.go('#/quotes');
    const s0 = await h.state();
    const j = s0.jobs.find(x => x.customerId === 'C-001' && x.stage === 'quoted' && x.type === 'inspection');
    h.assert(j && j.quote.state !== 'ACCEPTED', 'no quote waiting for Harbourline');
    await h.see('$1,056.00'); // 960 + 10% GST
    await h.act('quote-accept', `[data-id="${j.id}"]`);
    await h.submit({ po: 'PO-7781', agree: true });
    let s = await h.state();
    let jj = s.jobs.find(x => x.id === j.id);
    h.assert(jj.quote.state === 'ACCEPTED' && jj.readyToBook && jj.quote.po === 'PO-7781' && /Priya/.test(jj.quote.acceptedBy), 'quote not accepted');
    h.assert(s.outbox.some(o => o.ref === j.id && o.channel === 'Slack' && /accepted/i.test(o.subject)), 'office not notified');
    // office sees it ready to book and books it
    await h.role('owner'); await h.go('#/bookings'); await h.see('Accepted quotes ready to book'); await h.see(j.id);
    await h.go(`#/job/${j.id}`); await h.act('job-book'); await h.submit();
    s = await h.state(); jj = s.jobs.find(x => x.id === j.id);
    h.assert(jj.stage === 'booked', 'accepted job could not be booked');
  },

  'SAL-04': async h => {
    await h.open('#/agreements');
    let s = await h.state();
    h.assert(s.growth.agreements.length >= 3, 'no seeded agreements');
    const sa1 = s.growth.agreements.find(a => a.id === 'SA-1');
    const jobs0 = s.jobs.length;
    await h.act('agreements-run');
    s = await h.state();
    const made = s.jobs.filter(j => j.agreementId);
    h.assert(made.length === 1 && made[0].siteId === sa1.siteId && made[0].quote.lines[0].cents === sa1.priceCents && made[0].readyToBook, 'renewal job not generated at agreed price');
    const a1 = s.growth.agreements.find(a => a.id === 'SA-1');
    h.assert(a1.nextDue > sa1.nextDue && a1.jobs.includes(made[0].id), 'next due not rolled forward');
    h.assert(/Skipped/.test(s.growth.agreements.find(a => a.id === 'SA-3').lastRun?.result || ''), 'overdue site with open job should be skipped');
    await h.act('agreements-run');
    s = await h.state();
    h.assert(s.jobs.length === jobs0 + 1, 'renewals duplicated jobs');
    // a new agreement due now generates on the next run
    await h.act('agreement-new');
    await h.submit({ site: 'S-006', price: 750, freq: '6', due: new Date().toISOString().slice(0, 10) });
    await h.act('agreements-run');
    s = await h.state();
    const nz = s.jobs.find(j => j.agreementId && j.siteId === 'S-006');
    h.assert(nz && nz.quote.lines[0].cents === 75000, 'new agreement did not generate');
    await h.go(`#/job/${nz.id}`); await h.see('service agreement');
  },

  'EML-01': async h => {
    await h.open('#/inbox');
    let s = await h.state();
    h.assert(s.growth.emails.find(e => e.from === 'priya@harbourline.example')?.match?.id === 'C-001', 'seed address match failed');
    h.assert(s.growth.emails.find(e => e.from === 'accounts@banksiahw.example')?.match?.by === 'domain', 'seed domain match failed');
    await h.act('inbox-new'); await h.submit({ from: 'tom@harbourline.example', fromName: 'Tom Briggs', subject: 'Forklift strike in Run C', body: 'Can someone look at Run C this week?' });
    await h.act('inbox-new'); await h.submit({ from: 'newstarter@harbourline.example', subject: 'Who do I send the PO to?', body: 'New here, who handles POs?' });
    await h.act('inbox-new'); await h.submit({ from: 'kim.reyes.sample@gmail.invalid', subject: 'Quote for Adelaide site', body: 'This is Kofi\'s colleague from Metro Furniture.' });
    s = await h.state();
    const by = sub => s.growth.emails.find(e => e.subject === sub);
    h.assert(by('Forklift strike in Run C').match?.id === 'C-001' && by('Forklift strike in Run C').match.by === 'address', 'address match failed');
    h.assert(by('Who do I send the PO to?').match?.id === 'C-001' && by('Who do I send the PO to?').match.by === 'domain', 'domain match failed');
    const un = by('Quote for Adelaide site');
    h.assert(!un.match, 'free-mail address should not auto-match');
    await h.act('inbox-link', `[data-id="${un.id}"]`); await h.submit({ target: 'lead:L-1004' });
    s = await h.state();
    h.assert(s.growth.emails.find(e => e.id === un.id).match?.id === 'L-1004', 'manual link failed');
    await h.go('#/customer/C-001'); await h.see('Email timeline'); await h.see('Forklift strike in Run C'); await h.see('Who do I send the PO to?');
    await h.go('#/lead/L-1004'); await h.see('Quote for Adelaide site');
  },

  'EML-02': async h => {
    await h.open('#/templates');
    await h.act('tpl-use', '[data-tpl="T-1"]'); await h.submit({ target: 'J-2002' });
    let s = await h.state();
    const d = s.outbox.find(o => o.ref === 'J-2002' && /XQ-0412/.test(o.subject) && o.status === 'Draft (not sent)');
    h.assert(d && d.to === 'priya@harbourline.example', 'no template draft to Priya');
    h.assert(/Hi Priya,/.test(d.body) && /Port Botany DC/.test(d.body) && /J-2002/.test(d.body) && /\$1,320\.00/.test(d.body) && !/\{\{|\?\]/.test(d.body), `merge fields not filled: ${d.body.slice(0, 120)}`);
    // a custom template needing a job cannot be used on a lead, but works on a job
    await h.act('tpl-new'); await h.submit({ name: 'Job sheet ready', subject: 'Job {{job.id}} for {{company}}', body: 'Hi {{contact.first}}, job {{job.id}} at {{site.name}} is ready.' });
    s = await h.state(); const t = s.growth.templates.find(x => x.name === 'Job sheet ready');
    const n0 = s.outbox.length;
    await h.act('tpl-use', `[data-tpl="${t.id}"]`); await h.submit({ target: 'L-1001' });
    s = await h.state(); h.assert(s.outbox.length === n0, 'draft saved with missing merge fields');
    await h.page.locator('#modal [name="target"]').selectOption('J-2003');
    await h.page.locator('#modal button[value="ok"]').click(); await h.page.waitForTimeout(80);
    s = await h.state();
    const d2 = s.outbox.find(o => o.ref === 'J-2003' && o.subject === 'Job J-2003 for Southern Cold Stores Ltd');
    h.assert(d2 && /Hi Aroha, job J-2003 at Christchurch freezer store is ready\./.test(d2.body), 'custom template not merged');
  },

  'EML-03': async h => {
    await h.open('#/book', 'visitor');
    const s1 = await firstSlot(h);
    // the seeded Outlook busy block hides its time
    let st = await h.state();
    h.assert(st.growth.busy.length >= 1, 'no seeded Outlook busy time');
    const offered = await h.page.locator('#view [data-act="book-slot"]').evaluateAll(bs => bs.map(b => ({ date: b.dataset.date, start: b.dataset.start, staff: b.dataset.staff })));
    const m = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    for (const b of st.growth.busy) h.assert(!offered.some(o => o.staff === b.staffId && o.date === b.date && m(o.start) < m(b.end) && m(b.start) < m(o.start) + 120), `seeded busy time ${b.id} still bookable`);
    // office pulls in new busy time from Outlook for exactly that slot
    await h.role('owner'); await h.go('#/calsync');
    const end = `${String(Number(s1.start.slice(0, 2)) + 2).padStart(2, '0')}${s1.start.slice(2)}`;
    await h.act('busy-add'); await h.submit({ staff: s1.staff, date: s1.date, start: s1.start, end });
    await h.role('visitor'); await h.go('#/book');
    h.assert(await slotCount(h, s1) === 0, 'external busy time did not block the slot');
    // a CRM booking becomes an outgoing Outlook event
    await bookAsVisitor(h, { ...visitor, company: 'Sync Test Co', email: 'it@synctest.example' });
    st = await h.state();
    const b = st.growth.bookings.find(x => st.leads.find(l => l.id === x.leadId)?.company === 'Sync Test Co');
    h.assert(b?.eventId && st.outbox.some(o => o.ref === b.id && o.channel === 'Outlook' && o.kind === 'Calendar event'), 'booking did not create an Outlook event');
    await h.role('owner'); await h.go('#/calsync');
    await h.see(b.id); await h.see(b.eventId);
    h.assert(await h.page.locator(`#view [data-out="${b.id}"]`).innerText().then(t => /Synced/.test(t)), 'booking not shown as synced');
  },
};
