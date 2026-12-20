// Payroll depth (PAY-01..07): leave accruals and balances, loading and cash-out, termination pay, STP Phase 2,
// NZ payday filing, the award rules engine and the contractor guardrail. Each check drives the UI as a payroll
// officer would and asserts the saved outcome, then tries to break the rule and fails on any leak.
// Most checks pin the browser clock to Wednesday 17 Feb 2027 (no AU or NZ public holiday that week).
const WED = '2027-02-17T06:00:00Z';
const pin = (h, at = WED) => h.page.clock.install({ time: new Date(at) });
const modalOpen = h => h.page.locator('#modal[open]').count();
async function cancelModal(h) { if (await modalOpen(h)) await h.page.locator('#modal button[value="cancel"]').click(); await h.page.waitForTimeout(60); }
const toast = h => h.page.locator('#toast').innerText();
const r2 = n => Math.round(n * 100) / 100;
const ledgerSum = (s, id, type) => r2(s.ppl.leaveLedger.filter(e => e.staffId === id && e.type === type).reduce((a, e) => a + e.hours, 0));
async function timesheet(h, staffId, date, hours, note, extra = {}) {
  await h.go('#/timesheets'); await h.act('ts-new');
  await h.submit({ staffId, jobId: extra.jobId || '', date, hours, kind: extra.kind || 'Ordinary', note });
  const s = await h.state(); const t = s.ppl.timesheets.find(x => x.note === note);
  h.assert(t, `timesheet "${note}" not created: ${await toast(h)}`);
  return t;
}
async function approve(h, id) { await h.go('#/timesheets'); await h.act('ts-approve', `[data-id="${id}"]`); }
async function payroll(h) { await h.go('#/timesheets'); await h.act('ts-payroll'); return h.state(); }
async function requestLeave(h, staffId, kind, from, to, note) { await h.go('#/leave'); await h.act('leave-new'); await h.submit({ staffId, kind, from, to, note }); const s = await h.state(); return s.ppl.leave.find(l => l.note === note); }
const runWith = (s, staffId, end) => s.ppl.payruns.find(r => r.lines.some(l => l.staffId === staffId) && (!end || r.periodEnd === end));
const lineOf = (run, staffId) => run?.lines.find(l => l.staffId === staffId);

export default {
  'PAY-01': async h => {
    await pin(h);
    await h.open('#/person/P-03');
    let s = await h.state();
    const a0 = ledgerSum(s, 'P-03', 'annual'), p0 = ledgerSum(s, 'P-03', 'personal');
    h.assert(a0 === 96 && p0 === 45, `Jordan opening balances wrong: ${a0}/${p0}`);
    h.assert((await h.page.locator('#ppl-pay [data-bal="annual"] [data-hours]').innerText()).trim() === '96 h', 'balance not shown on the person page');
    // accrual per pay run from ordinary hours: 7.5 h x 4/52 annual, x 2/52 personal; casuals accrue nothing
    const t = await timesheet(h, 'P-03', '2027-02-15', 7.5, 'Accrual day');
    const c = await timesheet(h, 'P-07', '2027-02-16', 5, 'Casual shift');
    await approve(h, t.id); await approve(h, c.id);
    s = await payroll(h);
    h.assert(ledgerSum(s, 'P-03', 'annual') === r2(96 + r2(7.5 * 4 / 52)) && ledgerSum(s, 'P-03', 'personal') === r2(45 + r2(7.5 * 2 / 52)), `accrual wrong: ${ledgerSum(s, 'P-03', 'annual')} / ${ledgerSum(s, 'P-03', 'personal')}`);
    h.assert(!s.ppl.leaveLedger.some(e => e.staffId === 'P-07'), 'casual accrued leave');
    const run = runWith(s, 'P-07', '2027-02-21');
    h.assert(/Sam Patel[\s\S]*Ordinary Hours: 5 h @ \$47\.50 = \$237\.50/.test(s.outbox.find(o => o.channel === 'Xero Payroll' && o.subject.includes(run.id)).body), 'casual not paid 25% loading on ordinary hours');
    // casual asks for annual leave: refused with the reason
    let n = (await h.state()).ppl.leave.length;
    await requestLeave(h, 'P-07', 'Annual leave', '2027-03-01', '2027-03-01', 'Casual holiday');
    h.assert(/casual/i.test(await toast(h)) && (await h.state()).ppl.leave.length === n, 'casual annual leave not refused'); await cancelModal(h);
    // negative balance blocked: Kai has about 50 h, asks for 10 working days (76 h)
    await requestLeave(h, 'P-05', 'Annual leave', '2027-03-01', '2027-03-12', 'Long trip');
    h.assert(/Not enough annual leave[\s\S]*cannot go negative/.test(await toast(h)), `negative balance not blocked: ${await toast(h)}`);
    h.assert(!(await h.state()).ppl.leave.some(l => l.note === 'Long trip'), 'over-balance request saved'); await cancelModal(h);
    // a request deducts when approved
    const l = await requestLeave(h, 'P-03', 'Annual leave', '2027-03-03', '2027-03-04', 'Two days off');
    h.assert(l?.status === 'pending', 'leave not requested');
    const before = ledgerSum(await h.state(), 'P-03', 'annual');
    await h.go('#/leave'); await h.act('leave-approve', `[data-id="${l.id}"]`);
    s = await h.state();
    h.assert(ledgerSum(s, 'P-03', 'annual') === r2(before - 15.2), `approval did not deduct 15.2 h: ${before} -> ${ledgerSum(s, 'P-03', 'annual')}`);
    await h.go('#/leave'); h.assert(/Leave balances/.test(await h.view()), 'balances not on the leave page');
    // NZ: Ana (about 8 months) has sick leave (after 6 months) but no annual holidays until 12 months
    await requestLeave(h, 'P-04', 'Annual holidays (NZ)', '2027-03-08', '2027-03-08', 'NZ day off');
    h.assert(/not entitled to annual holidays until 12 months/.test(await toast(h)), `NZ 12-month rule not applied: ${await toast(h)}`); await cancelModal(h);
    s = await h.state(); const ana = s.ppl.staff.find(p => p.id === 'P-04');
    const sick0 = await h.page.evaluate(() => window.RV.api.people.leaveBalance('P-04', 'sick'));
    h.assert(sick0 === 80, `Ana should have 10 days (80 h) sick leave after 6 months: ${sick0} (${ana.start})`);
    const sl = await requestLeave(h, 'P-04', 'Sick leave (NZ)', '2027-03-09', '2027-03-09', 'NZ sick day');
    await h.go('#/leave'); await h.act('leave-approve', `[data-id="${sl.id}"]`);
    h.assert(await h.page.evaluate(() => window.RV.api.people.leaveBalance('P-04', 'sick')) === 72, 'NZ sick leave not deducted');
  },

  'PAY-02': async h => {
    await pin(h);
    await h.open('#/leave');
    // Kai (award, 17.5% loading) takes a day of annual leave this week; it is paid with loading in the pay run
    const l = await requestLeave(h, 'P-05', 'Annual leave', '2027-02-15', '2027-02-15', 'Loading day');
    await h.act('leave-approve', `[data-id="${l.id}"]`);
    // loading switched off for Jordan only
    await h.go('#/person/P-03'); await h.act('ppl-payset', '[data-id="P-03"]'); await h.submit({ leaveLoading: 0 });
    let s = await h.state(); h.assert(s.ppl.staff.find(p => p.id === 'P-03').leaveLoading === 0, 'loading not turned off per person');
    const j = await requestLeave(h, 'P-03', 'Annual leave', '2027-02-16', '2027-02-16', 'No loading day');
    await h.go('#/leave'); await h.act('leave-approve', `[data-id="${j.id}"]`);
    // cash-out for Mario (190 h; 4 weeks = 152 h must remain)
    await h.go('#/person/P-01');
    await h.act('leave-cashout', '[data-id="P-01"]'); await h.submit({ hours: 30 });
    h.assert(/separate written agreement/.test(await toast(h)), 'cash-out without a written agreement accepted'); await cancelModal(h);
    await h.act('leave-cashout', '[data-id="P-01"]'); await h.submit({ hours: 76, agreement: true });
    h.assert(/At least 4 weeks \(152 h\)/.test(await toast(h)), `cash-out below 4 weeks accepted: ${await toast(h)}`); await cancelModal(h);
    s = await h.state(); h.assert(!s.ppl.cashOuts.length, 'refused cash-out recorded');
    await h.act('leave-cashout', '[data-id="P-01"]'); await h.submit({ hours: 30, agreement: true });
    s = await h.state(); h.assert(s.ppl.cashOuts.length === 1 && ledgerSum(s, 'P-01', 'annual') === 160, `cash-out not recorded / deducted: ${ledgerSum(s, 'P-01', 'annual')}`);
    // frequency setting: one cash-out in 12 months
    await h.go('#/award'); await h.act('paycfg-edit'); await h.submit({ cashOutsPer12m: 1 });
    await h.see('1 cash-out(s)');
    await h.go('#/person/P-01'); await h.act('leave-cashout', '[data-id="P-01"]'); await h.submit({ hours: 4, agreement: true });
    h.assert(/already cashed out leave 1 time/.test(await toast(h)), `frequency limit not applied: ${await toast(h)}`); await cancelModal(h);
    s = await payroll(h);
    const run = runWith(s, 'P-05', '2027-02-21');
    const kai = lineOf(run, 'P-05'), jor = lineOf(run, 'P-03'), mar = lineOf(run, 'P-01');
    const kLeave = kai.items.find(i => i.code === 'LEAVE'), kLoad = kai.items.find(i => i.code === 'LOAD');
    h.assert(kLeave?.cents === 32680 && kLoad?.cents === 5719, `Kai leave/loading wrong: ${JSON.stringify(kai.items)}`);
    h.assert(jor.items.some(i => i.code === 'LEAVE') && !jor.items.some(i => i.code === 'LOAD'), 'loading paid although switched off');
    h.assert(mar.items.find(i => i.code === 'CASH')?.cents === 165000, 'cash-out not paid in the pay run');
    const ev = s.ppl.payruns.find(r => r.id === run.id).stp;
    const pk = ev.payees.find(p => p.payeeId === 'P-05'), pm = ev.payees.find(p => p.payeeId === 'P-01');
    h.assert(pk.period.paidLeave.find(x => x.type === 'O')?.amountCents === 32680 + 5719, 'leave + loading not reported as STP paid leave O');
    h.assert(pm.period.paidLeave.find(x => x.type === 'C')?.amountCents === 165000, 'cash-out not reported as STP paid leave C');
  },

  'PAY-03': async h => {
    await pin(h);
    await h.open('#/person/P-02');
    const end = async (id, values) => { await h.go(`#/person/${id}`); await h.act('ppl-terminate', `[data-id="${id}"]`); await h.submit(values); const s = await h.state(); return [s, s.ppl.finalPays.find(f => f.staffId === id)]; };
    // Sophie: 1.1 years, redundancy, small business (7 staff) so no redundancy pay; 2 weeks' notice paid; leave paid out
    let [s, fp] = await end('P-02', { reason: 'redundancy', notice: 'paid', associated: 0 });
    h.assert(fp, `no final pay: ${await toast(h)}`);
    const L = (f, re) => f.lines.find(l => re.test(l.label));
    h.assert(L(fp, /^Notice: 2 week/)?.cents === 2 * 38 * 3600, `Sophie notice wrong: ${JSON.stringify(fp.lines)}`);
    h.assert(L(fp, /Unused annual leave/)?.cents === 120 * 3600, 'annual leave not paid out');
    h.assert(L(fp, /Personal\/carer's leave .*not paid out/)?.cents === 0, 'personal leave paid or missing');
    h.assert(!L(fp, /Redundancy pay/) && fp.notes.some(n => /Small business exemption/.test(n)), 'small business exemption not applied');
    h.assert(s.outbox.some(o => o.channel === 'Xero Payroll' && o.kind === 'Final pay draft' && o.status === 'Draft (not sent)' && /Sophie Tran/.test(o.subject)), 'no final pay draft in the outbox');
    await h.go('#/person/P-02'); await h.see(`Final pay draft ${fp.id}`);
    // Mario: 2.5 years, 45+, redundancy with 10 associated-entity employees (16 in all): notice 3 weeks, 6 weeks redundancy
    [s, fp] = await end('P-01', { reason: 'redundancy', notice: 'paid', associated: 10, over45: true });
    h.assert(L(fp, /^Notice: 3 week/)?.cents === 3 * 38 * 5500, `45+ extra week missing: ${JSON.stringify(fp.lines)}`);
    h.assert(L(fp, /Redundancy pay: 6 week/)?.cents === 6 * 38 * 5500, 'redundancy scale wrong');
    // Kai: award pays loading on termination
    [s, fp] = await end('P-05', { reason: 'resignation', notice: 'worked' });
    const al = await h.page.evaluate(() => window.RV.api.people.leaveBalance('P-05', 'annual'));
    h.assert(L(fp, /Unused annual leave/)?.cents === Math.round(al * 4300) && L(fp, /loading/)?.cents === Math.round(al * 4300 * 0.175), `Kai leave/loading on termination wrong: ${JSON.stringify(fp.lines)}`);
    h.assert(!L(fp, /^Notice/) && !L(fp, /Redundancy/), 'resignation paid notice or redundancy');
    // NZ, under 12 months: 8% of gross earnings
    [s, fp] = await end('P-04', { reason: 'resignation', notice: 'worked', noticeWeeks: 2 });
    const ana = s.ppl.staff.find(p => p.id === 'P-04');
    h.assert(L(fp, /Holiday pay: 8% of gross/)?.cents === Math.round(ana.earningsBeforeCents * 0.08), `NZ 8% holiday pay wrong: ${JSON.stringify(fp.lines)}`);
    // a second final pay for the same person is refused
    await h.go('#/person/P-04'); await h.act('ppl-terminate', '[data-id="P-04"]'); await h.submit({ reason: 'resignation' });
    h.assert(/already has a final pay/.test(await toast(h)), 'duplicate final pay allowed'); await cancelModal(h);
    await h.go('#/payroll'); await h.see('Final pay drafts'); h.assert((await h.page.locator('#final-pays [data-finalpay]').count()) === 4, 'final pays not listed');
  },

  'PAY-04': async h => {
    await pin(h);
    await h.open('#/timesheets');
    const t = await timesheet(h, 'P-05', '2027-02-15', 10, 'Long Monday');
    const old = await timesheet(h, 'P-03', '2026-06-24', 6, 'Last year');
    await approve(h, t.id); await approve(h, old.id);
    let s = await payroll(h);
    const run = runWith(s, 'P-05', '2027-02-21'), prev = runWith(s, 'P-03', '2026-06-28');
    const pk = run.stp.payees.find(p => p.payeeId === 'P-05');
    h.assert(run.stp.event === 'PAYEVNT' && run.stp.financialYear === '2026-27' && pk.incomeType === 'SAW' && pk.taxTreatment === 'RTXXXX' && pk.employmentBasis === 'F', 'pay event header / payee codes wrong');
    h.assert(pk.period.grossCents === 8 * 4300 && pk.period.overtimeCents === 2 * 6450 && pk.period.allowances.some(a => a.type === 'QN' && a.amountCents === 2160), `gross not disaggregated: ${JSON.stringify(pk.period)}`);
    h.assert(pk.ytd.grossCents >= pk.period.grossCents && pk.ytd.superLiabilityCents >= pk.period.superLiabilityCents, 'YTD missing');
    // schema rejects missing / invalid fields
    const errs = await h.page.evaluate(id => { const api = window.RV.api.people; const ev = api.buildPayEvent(id); delete ev.payees[0].incomeType; ev.payees[0].period.grossCents = -5; ev.payees[0].period.paidLeave.push({ type: 'Z', amountCents: 1 }); delete ev.payer.abn; return api.validateStp(ev); }, run.id);
    h.assert(errs.some(e => /income type/.test(e)) && errs.some(e => /grossCents/.test(e)) && errs.some(e => /paid leave type "Z"/.test(e)) && errs.some(e => /ABN/.test(e)), `schema did not reject bad fields: ${errs.join(' | ')}`);
    // adversarial: a bad tax treatment code is refused, and a WHM/RT mismatch blocks lodging
    await h.go('#/person/P-05'); await h.act('ppl-payset', '[data-id="P-05"]'); await h.submit({ taxTreatment: 'RT1' });
    h.assert(/6 letters or digits/.test(await toast(h)), 'bad tax treatment code saved'); await cancelModal(h);
    await h.act('ppl-payset', '[data-id="P-05"]'); await h.submit({ incomeType: 'WHM' });
    await h.go('#/payroll'); await h.act('stp-lodge', `[data-id="${run.id}"]`);
    h.assert(/was not lodged[\s\S]*does not match tax treatment/.test(await toast(h)), `mismatch lodged: ${await toast(h)}`);
    s = await h.state(); h.assert(!s.outbox.some(o => o.kind === 'STP pay event (Phase 2)') && s.ppl.payruns.find(r => r.id === run.id).stpStatus !== 'lodged', 'invalid event reached the outbox');
    await h.see('Fails validation');
    await h.go('#/person/P-05'); await h.act('ppl-payset', '[data-id="P-05"]'); await h.submit({ incomeType: 'SAW' });
    await h.go('#/payroll'); await h.act('stp-view', `[data-id="${run.id}"]`);
    h.assert(/"PAYEVNT"/.test(await h.page.locator('#stp-json').innerText()), 'JSON not viewable'); await cancelModal(h);
    await h.act('stp-lodge', `[data-id="${run.id}"]`);
    s = await h.state();
    const ob = s.outbox.find(o => o.kind === 'STP pay event (Phase 2)' && o.ref === run.id);
    h.assert(ob && ob.channel === 'Xero Payroll' && ob.status === 'Simulated' && JSON.parse(ob.body).payees.some(p => p.payeeId === 'P-05'), 'pay event not lodged through the Xero Payroll outbox');
    // year-end finalisation: the current year is refused, last year (late after 14 July) goes through once lodged
    await h.go('#/payroll');
    await h.page.selectOption('#stp-fy', '2026-27'); await h.act('stp-finalise');
    h.assert(/ends on/.test(await toast(h)), 'unfinished year finalised');
    await h.page.selectOption('#stp-fy', '2025-26'); await h.act('stp-finalise');
    h.assert(/Lodge every pay event/.test(await toast(h)), 'finalised with an unlodged pay event');
    await h.act('stp-lodge', `[data-id="${prev.id}"]`);
    await h.page.selectOption('#stp-fy', '2025-26'); await h.act('stp-finalise');
    s = await h.state();
    const fin = s.ppl.stpFinal['2025-26'];
    h.assert(fin && fin.due === '2026-07-14' && fin.late === true, `finalisation not recorded as late: ${JSON.stringify(fin)}`);
    const fob = s.outbox.find(o => o.kind === 'STP finalisation');
    h.assert(fob && JSON.parse(fob.body).finalisation === true && JSON.parse(fob.body).payees[0].ytd.grossCents === 6 * 4500, 'finalisation event wrong');
    await h.see('Late');
  },

  'PAY-05': async h => {
    await pin(h, '2026-12-23T01:00:00Z');
    await h.open('#/timesheets');
    const a = await timesheet(h, 'P-04', '2026-12-16', 8, 'NZ week one');
    const b = await timesheet(h, 'P-04', '2026-12-23', 8, 'NZ week two');
    await approve(h, a.id); await approve(h, b.id);
    let s = await payroll(h);
    const r1 = s.ppl.payruns.find(r => r.country === 'NZ' && r.periodEnd === '2026-12-20'), r2_ = s.ppl.payruns.find(r => r.country === 'NZ' && r.periodEnd === '2026-12-27');
    h.assert(r1?.ei.due === '2026-12-22', `due date should be 2 working days after Sun 20 Dec: ${r1?.ei.due}`);
    h.assert(r2_?.ei.due === '2027-01-19', `25 Dec to 15 Jan should not count: ${r2_?.ei.due}`);
    const e2 = r2_.ei.lines[0];
    h.assert(e2.grossCents === 15.5 * 4200 && e2.ksEmployeeCents === Math.round(65100 * 0.035) && e2.ksEmployerCents === Math.round(65100 * 0.035), `KiwiSaver wrong: ${JSON.stringify(e2)}`);
    h.assert(e2.studentLoanCents === Math.round((65100 - 46400) * 0.12) && r1.ei.lines[0].studentLoanCents === 0, 'student loan 12% over the $464 weekly threshold wrong');
    h.assert(e2.esctRate === 0.175 && e2.esctCents === Math.round(e2.ksEmployerCents * 0.175) && e2.payeCents > 0.1 * e2.grossCents && e2.payeCents < 0.25 * e2.grossCents, `ESCT/PAYE wrong: ${JSON.stringify(e2)}`);
    await h.go('#/payroll');
    h.assert(/Overdue/.test(await h.page.locator(`#nz-ei [data-ei="${r1.id}"]`).innerText()), 'overdue flag missing');
    h.assert(!/Overdue/.test(await h.page.locator(`#nz-ei [data-ei="${r2_.id}"]`).innerText()), 'future filing marked overdue');
    await h.act('ei-file', `[data-id="${r1.id}"]`);
    s = await h.state();
    const f = s.ppl.payruns.find(r => r.id === r1.id).ei;
    h.assert(f.status === 'filed' && f.late === true, 'filing not recorded as late');
    const ob = s.outbox.find(o => o.kind === 'Employment information (payday filing)' && o.ref === r1.id);
    h.assert(ob && ob.channel === 'Xero Payroll' && JSON.parse(ob.body).lines[0].payeCents > 0, 'employment information not in the Xero Payroll outbox');
    h.assert(!/Overdue/.test(await h.page.locator(`#nz-ei [data-ei="${r1.id}"]`).innerText()), 'still overdue after filing');
    h.assert(!(await h.page.locator(`#nz-ei [data-act="ei-file"][data-id="${r1.id}"]`).count()) && s.outbox.filter(o => o.kind === 'Employment information (payday filing)' && o.ref === r1.id).length === 1, 'can be filed twice');
  },

  'PAY-06': async h => {
    await pin(h);
    await h.open('#/award');
    await h.see('MA000010'); await h.see('150%');
    const base = await h.page.evaluate(() => window.RV.api.people.labourCents('J-2002'));
    const ts = [
      await timesheet(h, 'P-05', '2027-02-15', 10, 'Kai long day', { jobId: 'J-2002' }),
      await timesheet(h, 'P-05', '2027-02-13', 5, 'Kai Saturday', { jobId: 'J-2002' }),
      await timesheet(h, 'P-05', '2027-02-14', 2, 'Kai Sunday', { jobId: 'J-2002' }),
      await timesheet(h, 'P-05', '2027-01-26', 4, 'Kai Australia Day', { jobId: 'J-2002' }),
      await timesheet(h, 'P-07', '2027-02-16', 2, 'Sam short shift', { jobId: 'J-2002' }),
    ];
    for (const t of ts) await approve(h, t.id);
    const f = c => Math.round(c * Math.round(4300 * 1.235) / 4300);
    const kai = [8 * 4300 + 2 * 6450, 3 * 6450 + 2 * 8600, 2 * 8600, 4 * 10750];
    const sam = Math.round(4 * 4750 * Math.round(4750 * 1.155) / 4750);
    let labour = await h.page.evaluate(() => window.RV.api.people.labourCents('J-2002'));
    h.assert(labour - base === kai.reduce((a, c) => a + f(c), 0) + sam, `labour cost does not apply the award: got ${labour - base}, want ${kai.reduce((a, c) => a + f(c), 0) + sam}`);
    let s = await payroll(h);
    const body = id => s.outbox.find(o => o.channel === 'Xero Payroll' && o.subject.includes(id)).body;
    const wk = runWith(s, 'P-05', '2027-02-21'), we = runWith(s, 'P-05', '2027-02-14'), ph = runWith(s, 'P-05', '2027-01-31');
    h.assert(/Kai Walker[\s\S]*Ordinary Hours: 8 h @ \$43\.00 = \$344\.00[\s\S]*Overtime first 3 h \(150%\): 2 h @ \$64\.50 = \$129\.00[\s\S]*First aid allowance \(weekly\): \$21\.60/.test(body(wk.id)), 'weekday overtime / allowance lines wrong');
    h.assert(/Sam Patel[\s\S]*Ordinary Hours: 2 h @ \$47\.50 = \$95\.00[\s\S]*Casual minimum engagement top-up to 4 h: 2 h @ \$47\.50 = \$95\.00/.test(body(wk.id)), 'casual minimum engagement not applied');
    h.assert(/Saturday first 3 h \(150%\): 3 h @ \$64\.50 = \$193\.50[\s\S]*Saturday after 3 h \(200%\): 2 h @ \$86\.00 = \$172\.00[\s\S]*Sunday \(200%\): 2 h @ \$86\.00 = \$172\.00/.test(body(we.id)), 'weekend rates wrong');
    h.assert(/Public holiday, Australia Day \(250%\): 4 h @ \$107\.50 = \$430\.00/.test(body(ph.id)), 'public holiday rate wrong');
    h.assert(lineOf(wk, 'P-05').super === Math.round((8 * 4300 + 2160) * 0.12), 'super should be on OTE only (overtime excluded)');
    // rules are configurable: Sunday to 175% changes job cost
    await h.go('#/award'); await h.act('award-edit'); await h.submit({ a_sundayRate: 175 });
    s = await h.state(); h.assert(s.ppl.award.sundayRate === 1.75, 'Sunday rate not saved');
    labour = await h.page.evaluate(() => window.RV.api.people.labourCents('J-2002'));
    h.assert(labour - base === f(kai[0]) + f(kai[1]) + f(2 * Math.round(4300 * 1.75)) + f(kai[3]) + sam, 'changed Sunday rate not applied');
    // the inspector cannot change award rules
    await h.role('inspector'); await h.go('#/award');
    h.assert(!(await h.page.locator('#view [data-act="award-edit"]').count()), 'inspector can edit award rules');
  },

  'PAY-07': async h => {
    await h.open('#/contractors');
    await h.see('Sham contracting');
    const subs0 = (await h.state()).subcontractors.length;
    await h.act('ctr-engage'); await h.submit({ abn: '51 824 753 556' });
    h.assert(/Run the contractor classification check/.test(await toast(h)), 'engaged without a classification'); await cancelModal(h);
    // looks like an employee: our control, exclusive, our uniform, paid by the hour, no tools/insurance/ABN
    await h.act('ctr-classify'); await h.submit({ name: 'Dave Nguyen', country: 'AU', q_control: true, q_exclusive: true, q_uniform: true, q_labour: true });
    let s = await h.state(); let c = s.ppl.classifications.find(x => x.name === 'Dave Nguyen');
    h.assert(c.result.risk === 'high' && c.result.superApplies, `high risk not detected: ${JSON.stringify(c.result)}`);
    await h.see('Sham contracting warning'); await h.see('Super applies');
    await h.act('ctr-engage'); await h.submit({ cc: c.id, abn: '51 824 753 556' });
    h.assert(/looks like an employee[\s\S]*sham contracting/.test(await toast(h)), 'high-risk engagement not blocked'); await cancelModal(h);
    h.assert((await h.state()).subcontractors.length === subs0, 'high-risk contractor was engaged');
    // genuine business: own tools, insurance, ABN, paid for results, can delegate, fixes own defects
    await h.act('ctr-classify'); await h.submit({ name: 'Hunter Rack Fix Pty Ltd', country: 'AU', q_tools: true, q_insurance: true, q_abn: true, q_results: true, q_delegate: true, q_defects: true });
    s = await h.state(); c = s.ppl.classifications.find(x => x.name === 'Hunter Rack Fix Pty Ltd');
    h.assert(c.result.risk === 'low' && !c.result.superApplies, 'genuine contractor not low risk');
    await h.act('ctr-engage'); await h.submit({ cc: c.id, abn: '12 345 678 901' });
    h.assert(/fails the checksum/.test(await toast(h)), 'bad ABN accepted'); await cancelModal(h);
    await h.act('ctr-engage'); await h.submit({ cc: c.id, abn: '51 824 753 556', trade: 'Racking repair', regions: 'NSW (Hunter)' });
    s = await h.state();
    const sub = s.subcontractors.find(x => x.name === 'Hunter Rack Fix Pty Ltd');
    h.assert(sub && sub.active === false && sub.classificationId === c.id && s.ppl.classifications.find(x => x.id === c.id).engagedAs === sub.id, 'contractor not engaged pending onboarding');
    // mixed, mainly labour: needs recorded advice, and super is flagged
    await h.act('ctr-classify'); await h.submit({ name: 'Lee Welding', country: 'AU', q_tools: true, q_insurance: true, q_abn: true, q_defects: true, q_labour: true });
    s = await h.state(); c = s.ppl.classifications.find(x => x.name === 'Lee Welding');
    h.assert(c.result.risk === 'medium' && c.result.superApplies, `mixed result wrong: ${JSON.stringify(c.result)}`);
    await h.act('ctr-engage'); await h.submit({ cc: c.id, abn: '51 824 753 556' });
    h.assert(/mixed result/.test(await toast(h)), 'mixed result engaged without advice'); await cancelModal(h);
    await h.act('ctr-engage'); await h.submit({ cc: c.id, abn: '51 824 753 556', advice: true });
    s = await h.state(); h.assert(s.subcontractors.find(x => x.name === 'Lee Welding')?.superApplies === true, 'super flag not carried onto the subcontractor');
    const api = await h.page.evaluate(() => window.RV.api.people.classify({ control: true, exclusive: true, uniform: true, labour: true }));
    h.assert(api.risk === 'high' && api.superApplies && api.warnings.some(w => /Sham contracting/.test(w)), 'kit.api.people.classify not exposed');
    // a field inspector cannot run checks or engage contractors
    await h.role('inspector'); await h.go('#/contractors');
    h.assert(!(await h.page.locator('#view [data-act="ctr-engage"]').count()), 'inspector can engage contractors');
  },
};
