// Runs inside the playground page (window.RV). Plays each job's steps through the same action
// handlers the buttons call, so the CRM's own rules decide; nothing here re-implements them.
// Called as: await page.evaluate(runBatch, jobs)
export async function runBatch(jobs) {
  const kit = window.RV;
  const toastEl = document.querySelector('#toast');
  const dlg = document.querySelector('#modal');
  const form = document.querySelector('#modal-form');
  const errors = [];
  window.addEventListener('error', e => errors.push(String(e.message || e.error)));
  const origErr = console.error;
  console.error = (...a) => { errors.push(a.map(x => (x && x.message) || String(x)).join(' ').slice(0, 200)); };
  const out = [];
  const keep = o => (o.kind === 'Invoice draft' ? o.body || '' : (o.body || '').slice(0, 600)); // invoices are scored, so never cut them
  for (const [pos, spec] of jobs.entries()) {
    const trace = [];
    let leadId = null, jobId = null, repairId = null, secondId = null, damage = null, webId = null, tsId = null;
    const t0 = performance.now();
    const fp = () => { const S = kit.S; const j = jobId && S.jobs.find(x => x.id === jobId); return JSON.stringify([j, S.leads.length, S.customers.length, S.outbox.length, leadId && S.leads.find(l => l.id === leadId)?.stage, repairId && [S.jobs.find(x => x.id === repairId), S.money?.workOrders.filter(w => w.jobId === repairId), S.money?.bills.filter(b => b.jobId === repairId)], secondId && S.jobs.find(x => x.id === secondId), damage && S.leads.find(l => l.id === damage.id)?.stage, j?.invoice && ledgerOf(j), tsOf()]); };
    // run 2: the invoice ledger (payments, credits, customer credit, Xero queue) and the job's timesheets
    const ledgerOf = j => { const m = kit.api.money; const id = j.invoice.id; return [m?.invoiceBalance?.(id), m?.customerCredit?.(j.customerId), (kit.S.money?.sync?.items || []).filter(i => i.recKey === `invoice:${id}` || i.ref === id).map(i => [i.op, i.status]), kit.S.money?.sync?.records?.[`invoice:${id}`]?.status]; };
    const tsOf = () => jobId ? (kit.S.ppl?.timesheets || []).filter(t => t.jobId === jobId).map(t => [t.id, t.status, t.hours]) : null;
    for (const st of spec.steps) {
      const s0 = performance.now();
      errors.length = 0; toastEl.textContent = '';
      kit.setRole(st.role);
      const before = fp();
      let thrown = null;
      try {
        if (st.act === 'inbox-lead') {
          localStorage.setItem('rackvant-sandbox-inbox', JSON.stringify([{ ...st.values, at: new Date().toISOString() }]));
          window.dispatchEvent(new Event('focus'));
          const l = kit.S.leads.find(x => x.email === st.values.email && x.company === st.values.company);
          leadId = l?.id || null;
        } else {
          const j = jobId ? kit.S.jobs.find(x => x.id === jobId) : null;
          const el = { dataset: { id: st.act === 'convert-lead' ? leadId : jobId }, disabled: false, closest: () => null };
          if (st.act === 'finding-notice') el.dataset.f = j?.findings[st.values.k]?.id;
          const fn = kit.A[st.act];
          if (!fn) throw new Error(`no action ${st.act}`);
          if (st.act.startsWith('repair-') || st.on === 'repair') el.dataset.id = repairId;
          if (st.act.startsWith('wo-')) el.dataset.id = [...(kit.S.money?.workOrders || [])].filter(w => w.jobId === repairId).sort((a, b) => ['declined', 'cancelled'].includes(a.status) - ['declined', 'cancelled'].includes(b.status))[0]?.id;
          if (st.on === 'second') el.dataset.id = secondId;
          if (st.act === 'new-job') Object.assign(el.dataset, { customer: j.customerId, site: j.siteId });
          const had = st.act === 'new-job' && new Set(kit.S.jobs.map(x => x.id));
          if (st.act === 'lead-stage') { el.dataset.id = leadId; el.dataset.stage = st.values.to; }
          if (st.act === 'portal-damage') { el.dataset.id = j.customerId; damage = { leads: new Set(kit.S.leads.map(x => x.id)), customers: kit.S.customers.length, jobs: new Set(kit.S.jobs.map(x => x.id)) }; }
          if (st.on === 'damage') el.dataset.id = damage?.id;
          if (st.act === 'book-slot') { const s = kit.api.booking.openSlots('inspection', 60)[0]; if (!s) throw new Error('harness: no online slot free'); Object.assign(el.dataset, { date: s.date, start: s.start, staff: s.staffId, service: 'Racking inspection' }); }
          if (st.act.startsWith('booking-')) el.dataset.id = webId;
          if (st.act.startsWith('inv-')) el.dataset.id = j?.invoice?.id;
          if (st.act === 'ts-approve') el.dataset.id = tsId;
          const hadTs = st.act === 'ts-new' && new Set((kit.S.ppl?.timesheets || []).map(t => t.id));
          let picks = null;
          if (st.act === 'repair-from-actions') { // tick this job's open actions, as on the Actions page
            picks = document.createElement('div');
            for (const f of (j?.findings || []).filter(x => x.action === 'open')) { const c = document.createElement('input'); c.type = 'checkbox'; c.className = 'act-pick'; c.checked = true; c.value = `${jobId}|${f.id}`; picks.append(c); }
            document.querySelectorAll('.act-pick').forEach(c => { c.checked = false; });
            document.body.append(picks);
          }
          try { fn(el); } finally { picks?.remove(); }
          if (had) secondId = kit.S.jobs.find(x => !had.has(x.id) && x.siteId === j.siteId)?.id || null;
          if (st.act === 'repair-from-actions') repairId = kit.S.jobs.find(x => x.type === 'repair' && (x.actionRefs || []).some(a => a[0] === jobId))?.id || null;
          if (dlg.open) {
            const v = { ...st.values };
            for (const [k, x] of Object.entries(v)) { if (x === '@job') v[k] = jobId; if (x === '@tomorrow') v[k] = kit.addDays(kit.today(), 1); if (x === '@past') v[k] = kit.addDays(kit.today(), -1 - pos); }
            if (st.act === 'prestart-sign') { const boxes = [...form.querySelectorAll('input[type=checkbox][name^="c"]')]; boxes.forEach((b, i) => { b.checked = v.tick === 'all' || i < boxes.length - 1; }); delete v.tick; }
            if (st.act === 'job-finding') { const as = kit.S.assets.filter(a => a.siteId === j.siteId); v.asset = as[v.bay % as.length]?.id; delete v.bay; }
            if (st.act === 'repair-assign') { const s = form.elements.namedItem('sub'); const ok = [...s.options].find(o => !/EXPIRED|not cleared/.test(o.textContent)); if (ok) s.value = ok.value; }
            for (const [k, val] of Object.entries(v)) {
              const f = form.elements.namedItem(k); if (!f) continue;
              if (f.type === 'checkbox') f.checked = !!val; else f.value = String(val);
            }
            if (v.anotherDay) { // the office tries later days until one is free
              const was = j.booking.at;
              for (let n = 1; n <= 60 && dlg.open; n++) {
                form.elements.namedItem('date').value = new Date(Date.parse(`${was.slice(0, 10)}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
                form.querySelector('button[value="ok"]').click();
                if (j.booking.at !== was) break;
              }
            } else form.querySelector('button[value="ok"]').click();
            if (dlg.open) dlg.close();
          }
          if (hadTs) tsId = (kit.S.ppl?.timesheets || []).find(t => !hadTs.has(t.id) && t.jobId === jobId)?.id || tsId;
          if (st.act === 'book-slot') webId = kit.S.leads[0]?.bookingId || null;
          if (st.act === 'portal-damage') damage.id = kit.S.leads.find(x => !damage.leads.has(x.id))?.id;
          if (st.act === 'convert-lead' && st.on === 'damage') damage.result = { newCustomers: kit.S.customers.length - damage.customers, job: kit.S.jobs.find(x => !damage.jobs.has(x.id) && x.siteId === j.siteId)?.id || null };
          else if (st.act === 'convert-lead') { const l = kit.S.leads.find(x => x.id === leadId); const jj = l?.customerId && kit.S.jobs.find(x => x.customerId === l.customerId); jobId = jj?.id || null; }
        }
      } catch (e) { thrown = String(e.message || e).slice(0, 200); }
      const after = fp();
      const toast = toastEl.textContent;
      const crash = thrown || errors[0] || (/went wrong/i.test(toast) ? toast : null);
      const got = crash ? 'crash' : before === after ? 'unchanged' : 'changed';
      trace.push({ role: st.role, act: st.act, expect: st.expect, got, toast: toast.slice(0, 160), error: crash || undefined, ms: Math.round(performance.now() - s0), note: st.note });
    }
    const S = kit.S;
    const j = jobId && S.jobs.find(x => x.id === jobId);
    const site = j && S.sites.find(s => s.id === j.siteId);
    const cust = j && S.customers.find(c => c.id === j.customerId);
    out.push({
      id: spec.id, twists: spec.twists, expect: spec.expect, trace, ms: Math.round(performance.now() - t0),
      xss: !!window.__xss, leadId, jobId,
      job: j ? JSON.parse(JSON.stringify(j)) : null,
      site: site ? { lastInspected: site.lastInspected, nextDue: site.nextDue } : null,
      customer: cust ? { country: cust.country, name: cust.name } : null,
      assets: site ? S.assets.filter(a => a.siteId === site.id).map(a => ({ id: a.id, status: a.status })) : [],
      outbox: S.outbox.filter(o => o.ref === jobId || o.ref === leadId).map(o => ({ channel: o.channel, kind: o.kind, to: o.to, status: o.status, body: keep(o) })),
      damage: damage?.result || null,
      second: secondId ? JSON.parse(JSON.stringify(S.jobs.find(x => x.id === secondId))) : null,
      repair: repairId ? JSON.parse(JSON.stringify(S.jobs.find(x => x.id === repairId))) : null,
      repairOutbox: repairId ? S.outbox.filter(o => o.ref === repairId).map(o => ({ channel: o.channel, kind: o.kind, to: o.to, status: o.status, body: keep(o) })) : [],
      ledger: j?.invoice ? { state: j.invoice.state, ...(kit.api.money?.invoiceBalance?.(j.invoice.id) || {}), custCredit: kit.api.money?.customerCredit?.(j.customerId) ?? null, sync: (S.money?.sync?.items || []).filter(i => i.recKey === `invoice:${j.invoice.id}` || i.ref === j.invoice.id).map(i => ({ op: i.op, status: i.status })), syncRecord: S.money?.sync?.records?.[`invoice:${j.invoice.id}`]?.status || null } : null,
      timesheets: jobId ? (S.ppl?.timesheets || []).filter(t => t.jobId === jobId).map(t => ({ status: t.status, hours: t.hours })) : [],
      viewHasInjectedImg: !!document.querySelector('#view img[src="x"]'),
    });
    window.__xss = false;
  }
  console.error = origErr;
  return out;
}
