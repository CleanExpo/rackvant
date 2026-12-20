// Jev sample ranking (Phill's decision 20 Dec 2026: "Jev ranks a sample").
// Code picks the worst ~250 jobs of a round, writes one short card per job, and adds those cards
// (by sha256) and two reviewed question templates to .jev-approved.json. The loop commits them,
// then runs Pi-Dev-Ops `jev_platform scout` over the cards. Jev ranks for attention only:
// its answers never change a job's pass/fail, which code owns.
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { TWISTS } from './generate.mjs';

export const TEMPLATES = {
  'rv-fix-urgency-a': {
    type: 'choice', state: ['content'],
    question: 'The card in `content` describes a fictional test job run through a sandbox CRM for a racking inspection business, and the faults code found. How urgently should the fault be fixed before a real customer uses the CRM?',
    options: {
      critical: 'Could expose the business to safety, legal or money harm, or lose customer data',
      high: 'Breaks a normal day-to-day workflow or produces a wrong document',
      medium: 'Confusing or wrong in an edge case, with an easy workaround',
      low: 'Cosmetic, or only a test-harness quirk',
    },
  },
  'rv-fix-urgency-b': { // same options, reversed order: Jev leans to the first option, so we average both
    type: 'choice', state: ['content'],
    question: 'The card in `content` describes a fictional test job run through a sandbox CRM for a racking inspection business, and the faults code found. How urgently should the fault be fixed before a real customer uses the CRM?',
    options: {
      low: 'Cosmetic, or only a test-harness quirk',
      medium: 'Confusing or wrong in an edge case, with an easy workaround',
      high: 'Breaks a normal day-to-day workflow or produces a wrong document',
      critical: 'Could expose the business to safety, legal or money harm, or lose customer data',
    },
  },
};
const URGENCY = { critical: 3, high: 2, medium: 1, low: 0 };
const clean = s => String(s ?? '').replace(/<[^>]*>/g, '[markup]').replace(/standards australia|iicrc|AS ?4084[.\d]*/gi, '[standard]').slice(0, 300);

// Pick worst jobs, spreading across fault signatures so one loud fault doesn't fill the sample.
export function pickSample(scored, n = 250) {
  const bad = scored.filter(s => !s.pass).sort((a, b) => b.severity - a.severity);
  const bySig = new Map();
  for (const s of bad) { const k = s.fails[0].sig; if (!bySig.has(k)) bySig.set(k, []); bySig.get(k).push(s); }
  const queues = [...bySig.values()]; const out = [];
  while (out.length < n && queues.some(q => q.length)) for (const q of queues) if (q.length && out.length < n) out.push(q.shift());
  return out;
}

export function card(s, raw) {
  const lines = [`# Test job ${s.id} (fictional)`, '', `Scenario twists: ${s.twists.map(t => TWISTS[t]?.about || t).join('; ') || 'none (normal job)'}.`,
    `Customer country: ${raw?.customer?.country || 'unknown'}. Final stage: ${raw?.job?.stage || 'no job'}.`, '', 'Faults found by code:'];
  for (const f of s.fails.slice(0, 6)) lines.push(`- ${clean(f.sig)}${f.detail ? `: ${clean(f.detail)}` : ''}`);
  const bad = (raw?.trace || []).filter(t => t.got === 'crash' || (t.expect === 'ok') !== (t.got === 'changed')).slice(0, 4);
  if (bad.length) { lines.push('', 'Steps that went wrong:'); for (const t of bad) lines.push(`- ${t.role} did ${t.act}; expected ${t.expect}, got ${t.got}${t.toast ? ` (message: "${clean(t.toast)}")` : ''}`); }
  return lines.join('\n') + '\n';
}

export async function prepare(repo, round, sample, rawById) {
  const rel = `sandbox/factory/jev/${typeof round === 'string' ? round : `r${round}`}`;
  await rm(join(repo, rel), { recursive: true, force: true }); // a re-run replaces the round's cards, never adds to them
  await mkdir(join(repo, rel), { recursive: true });
  const manPath = join(repo, '.jev-approved.json');
  let man; try { man = JSON.parse(await readFile(manPath, 'utf8')); } catch { man = { _note: 'Reviewed Jev boundary for CleanExpo/rackvant. Cards are code-built from fictional sandbox jobs (Phill, 20 Dec 2026: Jev ranks a sample).', files: {}, questions: {} }; }
  Object.assign(man.questions, TEMPLATES);
  for (const p of Object.keys(man.files)) if (p.startsWith(`${rel}/`)) delete man.files[p];
  for (const s of sample) {
    const body = card(s, rawById.get(s.id));
    const p = `${rel}/${s.id}.md`;
    await writeFile(join(repo, p), body);
    man.files[p] = createHash('sha256').update(body).digest('hex');
  }
  await writeFile(manPath, JSON.stringify(man, null, 1) + '\n');
  return { glob: `${rel}/*.md`, count: sample.length };
}

// Read scout output (one or more JSON files) into ranks: mean expected urgency over both orders.
export function ingest(scoutOutputs) {
  const per = new Map();
  let unavailable = 0;
  for (const o of scoutOutputs) for (const r of o.results || []) {
    const id = r.path.split('/').pop().replace(/\.md$/, '');
    if (r.unavailable || !r.answers) { unavailable++; continue; }
    for (const ans of Object.values(r.answers)) {
      const probs = ans.probabilities || ans.options || ans;
      let ev = 0, tot = 0;
      for (const [k, p] of Object.entries(probs)) if (k in URGENCY && typeof p === 'number') { ev += URGENCY[k] * p; tot += p; }
      if (tot > 0) { const a = per.get(id) || []; a.push(ev / tot); per.set(id, a); }
    }
  }
  const ranked = [...per.entries()].map(([id, a]) => ({ id, urgency: a.reduce((x, y) => x + y, 0) / a.length, spread: Math.max(...a) - Math.min(...a), n: a.length }))
    .sort((a, b) => b.urgency - a.urgency);
  return { ranked, unavailable, unstable: ranked.filter(r => r.spread > 0.75).length };
}
