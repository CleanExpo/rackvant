// Checks for "the dispatcher's worst Monday" (people.js round 2): job duration and travel (SCH-08), reschedule
// cascade (SCH-07), the inspector's phone-sized Today view (SCH-09), effective-dated payroll rules (CMP-01) and
// notifiable WHS incidents by jurisdiction (CMP-03).
// Scheduling checks pin the browser clock to Monday 15 Feb 2027, 06:00 UTC (a working day with no public holiday
// in AU or NZ), so the seed's "tomorrow" booking (J-2002, Port Botany, Jordan, 08:00) is Tuesday 16 Feb.

const MONDAY = '2027-02-15', TUE = '2027-02-16', WED = '2027-02-17', THU = '2027-02-18';
const pin = h => h.page.clock.install({ time: new Date(`${MONDAY}T06:00:00Z`) });
const modalOpen = h => h.page.locator('#modal[open]').count();
async function cancelModal(h) { if (await modalOpen(h)) await h.page.locator('#modal button[value="cancel"]').click(); await h.page.waitForTimeout(60); }
async function dispatchOpen(h, staff, date) {
  await h.go('#/dispatch');
  const c = h.page.locator(`#view [data-act="dispatch-assign"][data-staff="${staff}"][data-date="${date}"]`);
  h.assert(await c.count(), `no dispatch cell for ${staff} on ${date}`);
  await c.first().click(); await h.page.waitForTimeout(60);
}
const job = (s, id) => s.jobs.find(j => j.id === id);
const eastern = s => s.jobs.find(j => j.type === 'inspection' && j.siteId === 'S-002' && j.stage === 'quoted');
const events = (s, id) => s.outbox.filter(o => o.ref === id && o.channel === 'Outlook' && o.kind === 'Calendar event' && !/^CANCELLED/.test(o.subject));
const smses = (s, id) => s.outbox.filter(o => o.ref === id && o.channel === 'SMS' && /reminder/i.test(o.kind));
const liveNotices = (s, id) => s.outbox.filter(o => o.ref === id && o.status === 'Draft (not sent)' && /Booking confirmation draft|Reschedule notice draft/.test(o.kind));

export default {
  'SCH-08': async h => {
    await pin(h);
    await h.open('#/job/J-2001');
    // durations come from the site: Port Botany 32 bays -> 3.5 h, Eastern Creek 18 bays -> 2 h minimum, Brisbane 40 bays -> 4 h
    await h.go('#/dispatch');
    h.assert(/08:00–11:30 J-2002/.test(await h.page.locator(`#view td[data-staff="P-03"][data-date="${TUE}"]`).innerText()), 'board does not show J-2002 as 08:00–11:30 (3.5 h for 32 bays)');
    await h.go('#/job/J-2001'); await h.act('job-quote'); await h.submit();
    let s = await h.state(); const E = eastern(s).id;
    h.assert(job(s, 'J-2001').stage === 'quoted', 'J-2001 not quoted');
    // Mario's Outlook shows him busy 08:00–12:00 on Tuesday (pulled free/busy), so a 4 h job from 07:00 is refused
    await dispatchOpen(h, 'P-01', TUE); await h.submit({ job: 'J-2001', start: '07:00' });
    h.assert(/already booked 08:00–12:00 .*Outlook busy time/.test(await h.toastText()), 'Outlook busy time ignored');
    await cancelModal(h);
    // Wednesday: Mario flies to Brisbane for J-2001 (4 h on site); he cannot be back in Sydney for a 12:00 job
    await dispatchOpen(h, 'P-01', WED); await h.submit({ job: 'J-2001', start: '07:00' });
    s = await h.state();
    h.assert(job(s, 'J-2001').booking?.hours === 4 && job(s, 'J-2001').booking.end === '11:00', `J-2001 duration not 4 h from 40 bays (${JSON.stringify(job(s, 'J-2001').booking)})`);
    h.assert(events(s, 'J-2001').some(o => /overnight travel/.test(o.body) && /4 h on site: 40 bays/.test(o.body)), 'event does not carry duration and interstate travel');
    await dispatchOpen(h, 'P-01', WED); await h.submit({ job: E, start: '12:00' });
    let t = await h.toastText();
    h.assert(/4 h to travel here/.test(t) && /Earliest start is 15:00/.test(t), `interstate travel not enforced: ${t}`);
    await cancelModal(h);
    // Jordan is at Port Botany 08:00–11:30 on Tuesday
    await dispatchOpen(h, 'P-03', TUE);
    await h.submit({ job: E, start: '10:00' });
    t = await h.toastText(); h.assert(/already booked 08:00–11:30/.test(t) && /overlaps/.test(t), `overlap not refused: ${t}`);
    await h.submit({ start: '11:45' });
    t = await h.toastText(); h.assert(/45 min to travel here/.test(t) && /Earliest start is 12:15/.test(t), `same-region travel not enforced: ${t}`);
    await h.submit({ start: '15:30' });
    t = await h.toastText(); h.assert(/after the 17:00 finish/.test(t), `17:00 finish not enforced: ${t}`);
    s = await h.state(); h.assert(job(s, E).stage === 'quoted' && !job(s, E).booking, 'a refused booking was saved');
    await h.submit({ start: '12:15' });
    s = await h.state(); const e = job(s, E);
    h.assert(e.stage === 'booked' && e.booking.at === `${TUE}T12:15` && e.booking.hours === 2 && e.booking.end === '14:15' && e.booking.travelMins === 45, `second short job did not fit: ${JSON.stringify(e.booking)}`);
    h.assert(job(s, 'J-2002').booking.at === `${TUE}T08:00`, 'first job moved');
    await h.go('#/dispatch');
    const cellText = await h.page.locator(`#view td[data-staff="P-03"][data-date="${TUE}"]`).innerText();
    h.assert(/08:00–11:30 J-2002/.test(cellText) && new RegExp(`12:15–14:15 ${E}`).test(cellText), `both jobs not on the board: ${cellText}`);
    // the shared contract now answers in hours: only 15:00 is left for a 2 h job on Tuesday
    const slots = await h.page.evaluate(d => window.RV.api.people.freeSlots(d, 1, 'inspection', { hours: 2, staffId: 'P-03' }).map(x => `${x.start}-${x.end}`), TUE);
    h.assert(JSON.stringify(slots) === '["15:00-17:00"]', `freeSlots not hour-based: ${slots}`);
    const av = await h.page.evaluate(d => [window.RV.api.people.isAvailable('P-03', d).ok, window.RV.api.people.isAvailable('P-03', d, { start: '09:00', hours: 1 }).ok], TUE);
    h.assert(av[0] === true && av[1] === false, `isAvailable day/hour answers wrong: ${av}`);
  },

  'SCH-07': async h => {
    await pin(h);
    await h.open('#/job/J-2002');
    let s0 = await h.state();
    h.assert(events(s0, 'J-2002').length === 1 && job(s0, 'J-2002').acknowledgement, 'seed changed');
    const evId = events(s0, 'J-2002')[0].id;
    // 1. reschedule from the job page: Tuesday 08:00 -> Wednesday 09:00, same inspector
    await h.act('job-reschedule'); await h.submit({ date: WED, start: '09:00', reason: 'Site stocktake on Tuesday' });
    let s = await h.state(); let j = job(s, 'J-2002');
    h.assert(j.booking.at === `${WED}T09:00` && j.inspectorId === 'P-03', 'not moved');
    let ev = events(s, 'J-2002');
    h.assert(ev.length === 1 && ev[0].id === evId && ev[0].status === 'Updated' && ev[0].body.startsWith(`${await h.page.evaluate(d => window.RV.fmtDate(d), WED)} 09:00–12:30`), `calendar event not updated in place: ${JSON.stringify(ev.map(e => [e.id, e.status]))}`);
    h.assert(smses(s, 'J-2002').filter(o => o.status !== 'Cancelled').length === 1 && smses(s, 'J-2002')[0].status.includes(TUE), 'new day-before reminder not queued for Tuesday');
    let n = liveNotices(s, 'J-2002');
    h.assert(n.length === 1 && n[0].kind === 'Reschedule notice draft' && /Was: .*16 Feb/.test(n[0].body) && /Now: .*17 Feb/.test(n[0].body) && /Site stocktake on Tuesday/.test(n[0].body) && n[0].to === 'priya@harbourline.example', 'customer notice not drafted');
    h.assert(!j.acknowledgement && j.ackHistory?.length === 1, 'site reply for the old day not cleared');
    await h.see('Rescheduled from');
    const firstSms = smses(s, 'J-2002')[0].id;
    // 2. move again from the dispatch board, to Mario on Thursday
    await h.go('#/dispatch');
    await h.page.locator(`#view td[data-staff="P-03"][data-date="${WED}"] [data-act="job-reschedule"][data-id="J-2002"]`).click();
    await h.submit({ date: THU, start: '10:00', staffId: 'P-01', reason: 'Jordan is off sick' });
    s = await h.state(); j = job(s, 'J-2002');
    h.assert(j.booking.at === `${THU}T10:00` && j.inspectorId === 'P-01' && j.booking.reschedules === 2, 'second move failed');
    ev = events(s, 'J-2002');
    h.assert(ev.length === 1 && ev[0].id === evId && ev[0].status === 'Updated' && ev[0].updates === 2 && /mario@rackvant\.example/.test(ev[0].to), 'duplicate calendar event or attendee not changed');
    const sm = smses(s, 'J-2002');
    h.assert(sm.length === 2 && sm.find(o => o.id === firstSms).status === 'Cancelled' && sm.filter(o => o.status !== 'Cancelled').length === 1 && sm.find(o => o.status !== 'Cancelled').status.includes(WED), `reminders wrong: ${JSON.stringify(sm.map(o => [o.id, o.status]))}`);
    n = liveNotices(s, 'J-2002');
    h.assert(n.length === 1 && /Jordan is off sick/.test(n[0].body) && s.outbox.some(o => o.ref === 'J-2002' && o.status === 'Superseded (not sent)'), 'old customer notice not superseded');
    // 3. a move into leave is refused and changes nothing; the same slot again is refused too
    const before = s.outbox.length;
    await h.go('#/job/J-2002'); await h.act('job-reschedule'); await h.submit({ date: THU, start: '10:00', staffId: 'P-04' });
    h.assert(/on approved/.test(await h.toastText()), 'move onto leave not refused');
    await h.submit({ date: THU, start: '10:00', staffId: 'P-01', hours: 3.5 });
    h.assert(/already has/.test(await h.toastText()), 'no-op move not refused');
    await cancelModal(h);
    s = await h.state();
    h.assert(s.outbox.length === before && job(s, 'J-2002').booking.at === `${THU}T10:00` && job(s, 'J-2002').inspectorId === 'P-01', 'refused move changed something');
    // an inspector cannot move bookings
    await h.role('inspector'); await h.go('#/job/J-2002');
    h.assert(!(await h.page.locator('#view [data-act="job-reschedule"]').count()), 'inspector sees Reschedule');
  },

  'SCH-09': async h => {
    await pin(h);
    await h.open('#/dispatch');
    let s = await h.state(); const E = eastern(s).id;
    // office sets up Jordan's Monday: Eastern Creek 07:00 (2 h), then Port Botany moved to 10:00
    await dispatchOpen(h, 'P-03', MONDAY); await h.submit({ job: E, start: '07:00' });
    await h.go('#/job/J-2002'); await h.act('job-reschedule'); await h.submit({ date: MONDAY, start: '10:00' });
    s = await h.state();
    h.assert(job(s, E).booking.at === `${MONDAY}T07:00` && job(s, 'J-2002').booking.at === `${MONDAY}T10:00`, 'setup bookings failed');
    // the inspector lands on Today, on a phone
    await h.page.setViewportSize({ width: 390, height: 844 });
    await h.role('inspector'); await h.go('#/dashboard');
    await h.see('Today · Jordan');
    h.assert(/Today/.test(await h.page.locator('#nav').innerText()), 'Today not in the inspector menu');
    const width = () => h.page.evaluate(() => document.documentElement.scrollWidth);
    h.assert(await width() <= 390, `sideways scroll on a 390px phone: ${await width()}px`);
    const cards = h.page.locator('#view article.tcard');
    h.assert(await cards.count() === 2, 'expected two jobs today');
    h.assert(await cards.nth(0).getAttribute('data-job') === E && await cards.nth(1).getAttribute('data-job') === 'J-2002', 'jobs not in time order');
    const c0 = await cards.nth(0).innerText(), c1 = await cards.nth(1).innerText();
    h.assert(/07:00–09:00/.test(c0) && /Eastern Creek overflow/.test(c0) && /88 Sample Dr, Eastern Creek NSW 2766/.test(c0) && /Pre-start SWMS\/JHA not signed/.test(c0), `first card incomplete: ${c0}`);
    h.assert(/10:00–13:30/.test(c1) && /Port Botany DC/.test(c1), 'second card incomplete');
    const href = await cards.nth(0).locator('a[data-maps]').getAttribute('href');
    h.assert(href === `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent('88 Sample Dr, Eastern Creek NSW 2766')}`, `bad directions link ${href}`);
    // do the job from the phone: pre-start, site reply, finding, submit
    const inCard = act => h.page.locator(`#view article[data-job="${E}"] [data-act="${act}"]`);
    h.assert(!(await inCard('job-finding').count()), 'findings offered before pre-start');
    await inCard('prestart-sign').click(); await h.submit({ c0: true, c1: true, c2: true, c3: true, c4: true, c5: true, sign: 'Jordan Reid' });
    await inCard('job-ack').click(); await h.submit();
    await h.see('Pre-start signed');
    h.assert(await width() <= 390, 'sideways scroll after signing');
    await inCard('job-finding').click();
    await h.submit({ asset: 'RV-ECK1-R01-B03', risk: 'amber', description: 'Upright dent 7 mm at 300 mm, offloaded' });
    await inCard('job-submit').click(); await h.page.waitForTimeout(80);
    s = await h.state(); const e = job(s, E);
    h.assert(e.prestart?.by === 'P-03' && e.acknowledgement && e.findings.length === 1 && e.findings[0].photo && e.stage === 'review', `field flow did not complete: ${e.stage}`);
    h.assert(/Submitted for review/.test(await h.page.locator(`#view article[data-job="${E}"]`).innerText()), 'card does not show submitted');
    h.assert(await width() <= 390, 'sideways scroll at the end');
  },

  'CMP-01': async h => {
    await h.open('#/payrules');
    await h.see('11.5%'); await h.see('3.5%');
    h.assert(/in force today/.test(await h.page.locator('#view tr[data-rule="PRL-3"]').innerText()), '12% not in force today');
    // both sides of each boundary, by pay date
    const check = async d => { await h.page.fill('#payrule-date', d); await h.act('payrule-check'); return [await h.page.locator('#payrule-result [data-rate="AU"]').innerText(), await h.page.locator('#payrule-result [data-rate="NZ"]').innerText()]; };
    let r = await check('2025-06-30'); h.assert(r[0] === '11.5%', `30 Jun 2025 should be 11.5%: ${r}`);
    r = await check('2025-07-01'); h.assert(r[0] === '12%', `1 Jul 2025 should be 12%: ${r}`);
    r = await check('2026-03-31'); h.assert(r[1] === '3%', `31 Mar 2026 should be 3%: ${r}`);
    r = await check('2026-04-01'); h.assert(r[1] === '3.5%', `1 Apr 2026 should be 3.5%: ${r}`);
    // a rate change cannot be back-dated over pay runs already calculated
    await h.act('payrule-new'); await h.submit({ country: 'AU', rate: 12.5, from: '2025-01-01' });
    h.assert(/ahead of time/.test(await h.toastText()), 'back-dated rule accepted'); await cancelModal(h);
    // pay runs: timesheets in the weeks either side of each change
    await h.go('#/timesheets');
    const add = async (staffId, date) => { await h.act('ts-new'); await h.submit({ staffId, jobId: '', date, hours: 3, kind: 'Ordinary', note: `Work on ${date}` }); };
    await add('P-03', '2025-06-25'); await add('P-03', '2025-07-02'); await add('P-04', '2026-03-25'); await add('P-04', '2026-04-01');
    let s = await h.state();
    const mine = s.ppl.timesheets.filter(t => /^Work on 20/.test(t.note));
    h.assert(mine.length === 4 && mine.every(t => t.status === 'submitted'), 'timesheets not entered');
    for (const t of mine) await h.act('ts-approve', `[data-id="${t.id}"]`);
    await h.act('ts-payroll');
    s = await h.state();
    const run = (c, end) => s.ppl.payruns.find(p => p.country === c && p.periodEnd === end);
    const body = (c, end) => s.outbox.find(o => o.channel === 'Xero Payroll' && o.subject.includes(`(${c})`) && o.body.includes(run(c, end)?.timesheetIds.join(', ')))?.body || '';
    const a1 = run('AU', '2025-06-29'), a2 = run('AU', '2025-07-06'), n1 = run('NZ', '2026-03-29'), n2 = run('NZ', '2026-04-05');
    h.assert(a1?.rate === 0.115 && a1.super === 1553 && /Superannuation guarantee 11\.5% of OTE: \$15\.53/.test(body('AU', '2025-06-29')), `week ending 29 Jun 2025 not at 11.5%: ${JSON.stringify(a1)}`);
    h.assert(a2?.rate === 0.12 && a2.super === 1620 && /Superannuation guarantee 12% of OTE: \$16\.20/.test(body('AU', '2025-07-06')), 'week ending 6 Jul 2025 not at 12%');
    h.assert(n1?.rate === 0.03 && n1.super === 378 && /KiwiSaver employer contribution 3%: \$3\.78/.test(body('NZ', '2026-03-29')), 'week ending 29 Mar 2026 not at 3%');
    h.assert(n2?.rate === 0.035 && n2.super === 441 && /KiwiSaver employer contribution 3\.5%: \$4\.41/.test(body('NZ', '2026-04-05')), 'week ending 5 Apr 2026 not at 3.5%');
    h.assert(s.ppl.timesheets.filter(t => mine.some(m => m.id === t.id)).every(t => t.status === 'exported'), 'timesheets not exported');
    await h.see(`week ending ${await h.page.evaluate(() => window.RV.fmtDate('2025-06-29'))}`);
  },

  'CMP-03': async h => {
    // a Victorian site added through the UI picks up WorkSafe Victoria from its address
    await h.open('#/customer/C-003');
    await h.act('new-site'); await h.submit({ name: 'Dandenong DC', address: '1 Example Way, Dandenong South VIC 3175', runs: 2, bays: 4 });
    let s = await h.state(); const vic = s.sites.find(x => x.name === 'Dandenong DC').id;
    await h.role('inspector'); await h.go('#/whs');
    const report = async (values, see) => {
      await h.act('whs-new');
      await h.fill({ kind: 'Incident', ...values });
      if (see) { const v = await h.page.locator('#whs-verdict').innerText(); h.assert(see.test(v), `live verdict wrong: ${v}`); }
      await h.page.locator('#modal button[value="ok"]').click(); await h.page.waitForTimeout(80);
      const st = await h.state(); return [st, st.ppl.incidents.find(i => i.description === values.description)];
    };
    const draftFor = (st, i) => st.outbox.filter(o => o.kind === 'Regulator notification draft' && o.ref === i.id);
    const notice = (st, i, reg, law) => { const d = draftFor(st, i); h.assert(d.length === 1 && d[0].to.includes(reg) && /Notify immediately/i.test(d[0].body) && /Preserve the incident site/.test(d[0].body) && d[0].body.includes(law) && d[0].status === 'Draft (not sent)', `${reg} notice wrong: ${JSON.stringify(d.map(x => [x.to, x.body.slice(0, 80)]))}`); };
    // serious injury in Queensland (the form refuses "serious" without a type)
    await h.act('whs-new');
    await h.fill({ kind: 'Incident', siteId: 'S-004', outcome: 'serious', description: 'Fingertip crushed between beam and upright; partial amputation.' });
    h.assert(/Not notifiable/.test(await h.page.locator('#whs-verdict').innerText()), 'verdict before type');
    await h.page.locator('#modal button[value="ok"]').click(); await h.page.waitForTimeout(60);
    h.assert(/pick which serious injury/.test(await h.toastText()), 'serious without a type accepted');
    await cancelModal(h);
    let [st, i] = await report({ siteId: 'S-004', outcome: 'serious', seriousType: 'amputation', description: 'Fingertip crushed between beam and upright; partial amputation.' }, /Notifiable: call WorkSafe QLD/);
    h.assert(i?.notifiable && i.decision.regulator.startsWith('WorkSafe QLD') && i.staffId === 'P-03', 'QLD serious injury not notifiable');
    notice(st, i, 'WorkSafe QLD', 'Work Health and Safety Act 2011 (Qld)');
    const qld = i.id;
    // dangerous incident in New Zealand with nobody hurt: racking collapse
    [st, i] = await report({ siteId: 'S-006', outcome: 'none', dangerous: 'racking', description: 'Two bays of racking collapsed overnight in Run B; nobody in the aisle.' }, /WorkSafe New Zealand/);
    h.assert(i.notifiable && /dangerous incident/.test(i.decision.category), 'NZ racking collapse not notifiable');
    notice(st, i, 'WorkSafe New Zealand', 'Health and Safety at Work Act 2015');
    // uncontrolled implement (load fell from height) in NSW, entered as a hazard
    [st, i] = await report({ kind: 'Hazard', siteId: 'S-001', outcome: 'none', dangerous: 'implement', description: 'Pallet of tiles fell from level 4 into the aisle when a beam lock failed.' }, /SafeWork NSW/);
    h.assert(i.notifiable && i.kind === 'Incident', 'NSW dropped load not notifiable');
    notice(st, i, 'SafeWork NSW', 'Work Health and Safety Act 2011 (NSW)');
    // death in WA, admission in Victoria (OHS Act)
    [st, i] = await report({ siteId: 'S-005', outcome: 'death', description: 'Contractor fatally injured by a reversing forklift.' });
    notice(st, i, 'WorkSafe WA', 'Work Health and Safety Act 2020 (WA)');
    [st, i] = await report({ siteId: vic, outcome: 'serious', seriousType: 'admission', description: 'Worker admitted to hospital overnight after a fall from a ladder.' }, /WorkSafe Victoria/);
    notice(st, i, 'WorkSafe Victoria', 'Occupational Health and Safety Act 2004 (Vic)');
    // minor ones: no regulator notice
    const drafts = st.outbox.filter(o => o.kind === 'Regulator notification draft').length;
    [st, i] = await report({ siteId: 'S-002', outcome: 'firstaid', severity: 'Low', description: 'Small cut on hand from banding strap; first aid kit used.' }, /Not notifiable/);
    h.assert(i && !i.notifiable && !draftFor(st, i).length, 'first-aid incident treated as notifiable');
    [st, i] = await report({ siteId: 'S-001', outcome: 'medical', description: 'Strained back lifting a beam; saw a GP, back at work tomorrow.' }, /Not notifiable/);
    h.assert(!i.notifiable && st.outbox.filter(o => o.kind === 'Regulator notification draft').length === drafts, 'GP visit treated as notifiable');
    await h.see('Not notifiable: First aid only');
    // the office records the phone notification
    await h.role('owner'); await h.go('#/whs');
    await h.act('whs-notified', `[data-id="${qld}"]`); await h.submit({ ref: 'QLD-2027-0042' });
    st = await h.state();
    h.assert(st.ppl.incidents.find(x => x.id === qld).notified?.ref === 'QLD-2027-0042' && /Notified by phone/.test(st.outbox.find(o => o.ref === qld && o.kind === 'Regulator notification draft').status), 'notification not recorded');
  },
};
