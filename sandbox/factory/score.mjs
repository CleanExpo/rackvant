// Code owns pass/fail. Each job gets a 0-100 score from weighted checks; every failed check
// leaves a short, stable "signature" so the same fault across thousands of jobs groups together.
import { TWISTS } from './generate.mjs';

const W = { step: 3, stage: 5, money: 5, gst: 4, ids: 3, due: 2, register: 3, crash: 5, xss: 5, outbox: 2, speed: 1 };

export function scoreJob(r) {
  const fails = [];
  const fail = (check, sig, detail) => fails.push({ check, sig, detail });
  const e = r.expect;

  for (const t of r.trace) {
    if (t.got === 'crash') { fail('crash', `crash:${t.act}:${t.role}`, t.error); continue; }
    if (t.expect === 'any') continue; // e.g. processing a queue that may already be empty
    const want = t.expect === 'ok' ? 'changed' : 'unchanged';
    if (t.got !== want) fail('step', `step:${t.act}:${t.role}:${t.expect}-but-${t.got}`, t.note || t.toast);
  }
  const j = r.job;
  if (!j) { fail('stage', 'no-job-created', 'lead never became a job'); return finish(r, fails); }
  const wantStage = e.finalStage;
  if (j.stage !== wantStage) fail('stage', `final-stage:${j.stage}`, `expected ${wantStage}`);
  if (e.paid && j.invoice?.state !== 'PAID') fail('stage', 'not-marked-paid', j.invoice?.state || 'no invoice');

  const quoteCents = (j.quote?.lines || []).reduce((t, l) => t + l.cents, 0);
  if (quoteCents !== e.totalCents) fail('money', 'quote-total-wrong', `${quoteCents} vs ${e.totalCents}`);
  if (j.invoice && j.invoice.cents !== quoteCents) fail('money', 'invoice-not-quote', `${j.invoice.cents} vs ${quoteCents}`);
  const inv = r.outbox.filter(o => o.kind === 'Invoice draft');
  if (inv.length > 1) fail('money', 'duplicate-invoice-draft', `${inv.length} drafts`);
  const gstLine = inv[0]?.body.match(/GST (\d+)%/);
  if (inv[0] && (!gstLine || Number(gstLine[1]) !== e.gstPct)) fail('gst', `gst-rate-wrong:${r.customer?.country}`, gstLine?.[0] || 'no GST line');
  if (inv[0] && j.invoice) {
    const m = inv[0].body.match(/Total inc GST: \$?([\d,]+\.\d\d)/);
    const want = Math.round(j.invoice.cents * (1 + e.gstPct / 100));
    if (!m || Math.round(Number(m[1].replace(/,/g, '')) * 100) !== want) fail('gst', 'invoice-total-inc-gst-wrong', m?.[0]);
  }

  const ids = j.findings.map(f => f.id);
  if (new Set(ids).size !== ids.length) fail('ids', 'duplicate-finding-ids', `${ids.length - new Set(ids).size} duplicates`);
  if (j.findings.length !== e.findings) fail('stage', 'finding-count-wrong', `${j.findings.length} vs ${e.findings}`);

  if (r.site?.lastInspected) {
    const d = (new Date(r.site.nextDue) - new Date(r.site.lastInspected)) / 864e5;
    if (Math.round(d) !== 365) fail('due', 'reinspection-not-12-months', `${d} days`);
  } else if (['approved', 'invoiced'].includes(j.stage)) fail('due', 'site-not-marked-inspected');

  if (['approved', 'invoiced'].includes(j.stage)) {
    for (const [bay, risk] of Object.entries(e.worstByBay)) {
      const a = r.assets[Number(bay) % r.assets.length];
      if (a && a.status !== risk) { fail('register', `register-not-worst:${risk}-shown-${a.status}`, a.id); break; }
    }
  }
  if (e.ledger) { // run 2: the invoice ledger after payments, credit notes, overpayments and voids
    const L = r.ledger, x = e.ledger;
    if (!L) fail('money', 'ledger-missing', 'no invoice');
    else {
      if (L.state !== x.state) fail('money', `invoice-state:${L.state}-not-${x.state}`, `${L.state} vs ${x.state}`);
      for (const k of ['paid', 'credited', 'balance']) if (L[k] !== x[k]) { fail('money', `ledger-${k}-wrong`, `${L[k]} vs ${x[k]}`); break; }
      if ((L.custCredit || 0) !== x.custCredit) fail('money', 'customer-credit-wrong', `${L.custCredit} vs ${x.custCredit}`);
      if (x.state === 'VOIDED') {
        const ops = (L.sync || []).map(i => i.op).reverse(), v = ops.lastIndexOf('invoice-status'); // the queue lists newest first
        if (v < 0) fail('money', 'void-not-sent-to-xero');
        else if (ops.slice(v + 1).some(o => /^(invoice|invoice-update|payment)$/.test(o))) fail('money', 'voided-invoice-pushed-again', ops.join(','));
        if (L.syncRecord && L.syncRecord !== 'VOIDED') fail('money', `voided-invoice-xero-status:${L.syncRecord}`);
      }
    }
  }
  if (e.labour) {
    const ok = (r.timesheets || []).filter(t => t.status === 'approved');
    if (ok.length !== 1 || Math.round(ok[0].hours * 100) !== e.labour) fail('stage', 'timesheet-not-approved-once', JSON.stringify(r.timesheets));
  }
  if (e.damage) {
    if (!r.damage?.job) fail('stage', 'damage-report-no-job', 'no job opened at the damaged site');
    if (r.damage?.newCustomers) fail('ids', 'damage-report-duplicate-customer', `${r.damage.newCustomers} extra`);
  }
  if (e.second) {
    const s = r.second;
    if (!s) fail('stage', 'second-visit-not-created');
    else if (s.stage !== 'invoiced') fail('stage', `second-visit-stage:${s.stage}`, 'expected invoiced');
    else if (s.invoice?.cents !== e.second) fail('money', 'second-visit-invoice-wrong', `${s.invoice?.cents} vs ${e.second}`);
  }
  if (e.repair) {
    const p = r.repair;
    if (!p) fail('stage', 'repair-not-created');
    else {
      if (p.stage !== 'invoiced') fail('stage', `repair-stage:${p.stage}`, 'expected invoiced');
      const lines = (p.lines || []).reduce((t, l) => t + l.cents, 0);
      if (p.invoice && p.invoice.cents !== lines) fail('money', 'repair-invoice-not-quote', `${p.invoice.cents} vs ${lines}`);
      const bills = (r.repairOutbox || []).filter(o => o.kind === 'Invoice draft');
      if (bills.length > 1) fail('money', 'duplicate-repair-invoice', `${bills.length} drafts`);
      const rate = bills[0]?.body.match(/GST (\d+)%/);
      if (bills[0] && Number(rate?.[1]) !== e.gstPct) fail('gst', `repair-gst-rate-wrong:${r.customer?.country}`, rate?.[0] || 'no GST line');
    }
  }
  if (r.xss || r.viewHasInjectedImg) fail('xss', 'script-in-customer-name-ran');
  for (const o of [...r.outbox, ...(r.repairOutbox || [])]) {
    if (!o.to || /undefined|null/.test(o.to)) { fail('outbox', `outbox-no-recipient:${o.kind}`); break; }
    if (/^sent$/i.test(o.status)) { fail('outbox', 'sandbox-sent-for-real'); break; }
  }
  const slow = r.trace.filter(t => t.ms > 400);
  if (slow.length) fail('speed', `slow-step:${slow[0].act}`, `${slow[0].ms} ms`);
  return finish(r, fails);
}

function finish(r, fails) {
  const lost = new Set(fails.map(f => f.check));
  const total = Object.values(W).reduce((a, b) => a + b, 0);
  const score = Math.round(100 * (total - [...lost].reduce((t, c) => t + W[c], 0)) / total);
  const severity = fails.reduce((t, f) => t + W[f.check], 0) + r.twists.reduce((t, x) => t + (TWISTS[x]?.sev || 0), 0) * (fails.length ? 1 : 0);
  return { id: r.id, twists: r.twists, score, pass: fails.length === 0, fails, severity };
}

// Group failures across a round into ranked findings: how many jobs, how bad, which twists.
export function rankFindings(scored) {
  const by = new Map();
  for (const s of scored) for (const f of s.fails) {
    const g = by.get(f.sig) || { sig: f.sig, check: f.check, jobs: 0, weight: W[f.check], twists: {}, examples: [] };
    g.jobs++; for (const t of s.twists) g.twists[t] = (g.twists[t] || 0) + 1;
    if (g.examples.length < 3) g.examples.push({ job: s.id, detail: f.detail });
    by.set(f.sig, g);
  }
  return [...by.values()].map(g => ({ ...g, rank: g.jobs * g.weight })).sort((a, b) => b.rank - a.rank);
}
