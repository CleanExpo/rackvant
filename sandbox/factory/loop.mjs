// Factory learning loop: generate -> run in the real playground -> code scores -> Jev ranks a
// sample -> learn (re-weight the generator, write training data) -> next round.
//
//   node sandbox/factory/loop.mjs --round=1 --jobs=10000            one round (the fixer edits code between rounds)
//   node sandbox/factory/loop.mjs --rounds=10 --jobs=10000          all rounds, no code changes between
//   options: --workers=4 --batch=25 --bench=1000 --jev=1 --out=DIR
//
// A fixed benchmark of --bench jobs (same seed every round) is re-run each round: that is the
// before/after number that shows whether the CRM itself improved. Round jobs chase new faults.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rm, cp, stat } from 'node:fs/promises';
import { existsSync, createWriteStream } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { chromium } from 'playwright';
import { generateRound, TWISTS } from './generate.mjs';
import { runBatch } from './driver.js';
import { scoreJob, rankFindings } from './score.mjs';
import * as jev from './jev.mjs';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const repo = resolve('.');
const N = Number(args.jobs || 10000), WORKERS = Number(args.workers || 4), BATCH = Number(args.batch || 25), BENCH = Number(args.bench || 1000);
const OUT = resolve(args.out || join(repo, 'sandbox/factory/.out'));
// --run=2 (21 Dec 2026) keeps run 1's records untouched: its own results folder, state, training files
// and Jev cards, generator rounds 11-21 (so the round-4 money and payroll twists are in play), and a
// second benchmark, seed 778, drawn from every twist. The seed 777 benchmark is unchanged.
const RUN = Number(args.run || 1), TAG = RUN > 1 ? `run${RUN}-` : '', OFFSET = RUN > 1 ? 11 : 0; // run 2 round 0 (the smoke round) already plays generator round 11
const RES = join(repo, RUN > 1 ? `sandbox/factory/results-run${RUN}` : 'sandbox/factory/results');
const STATE = join(repo, RUN > 1 ? `sandbox/factory/state-run${RUN}.json` : 'sandbox/factory/state.json');
await mkdir(OUT, { recursive: true }); await mkdir(RES, { recursive: true });

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
// Serve a frozen copy, so the fixer can prepare the next fix while a round is still playing.
const pub = join(OUT, 'public'); await rm(pub, { recursive: true, force: true }); await cp(resolve('public'), pub, { recursive: true });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); let file = resolve(pub, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(pub)) { res.writeHead(403); return res.end(); }
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); const b = await readFile(file); res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }); res.end(b); } catch { res.writeHead(404); res.end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/playground/#/dashboard`;
const exe = process.env.RV_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch(exe ? { executablePath: exe } : {});

async function runAll(jobs, label) {
  const queue = []; for (let i = 0; i < jobs.length; i += BATCH) queue.push(jobs.slice(i, i + BATCH));
  const results = []; let done = 0; const t0 = Date.now();
  async function worker() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let page = await ctx.newPage(); page.on('dialog', d => d.dismiss());
    while (queue.length) {
      const b = queue.shift();
      try {
        await page.goto('about:blank'); await page.goto(base);
        await page.evaluate(() => { localStorage.clear(); });
        await page.reload(); await page.waitForFunction(() => window.RV && window.RV.A, null, { timeout: 15000 });
        results.push(...await page.evaluate(runBatch, b));
      } catch (e) {
        for (const j of b) results.push({ id: j.id, twists: j.twists, expect: j.expect, trace: [{ act: 'batch', role: '-', expect: 'ok', got: 'crash', error: `harness: ${String(e.message).slice(0, 160)}` }], job: null, outbox: [], assets: [] });
        await page.close().catch(() => {}); page = await ctx.newPage(); page.on('dialog', d => d.dismiss());
      }
      done += b.length;
      if (done % 1000 < BATCH) console.log(`  ${label}: ${done}/${jobs.length} (${Math.round(done / ((Date.now() - t0) / 1000))} jobs/s)`);
    }
    await ctx.close();
  }
  await Promise.all(Array.from({ length: WORKERS }, worker));
  return results;
}

function summarise(scored) {
  const byTwist = {};
  for (const s of scored) for (const t of s.twists.length ? s.twists : ['(none)']) { const b = byTwist[t] ||= { jobs: 0, failed: 0, score: 0 }; b.jobs++; b.failed += s.pass ? 0 : 1; b.score += s.score; }
  for (const b of Object.values(byTwist)) { b.failRate = +(b.failed / b.jobs).toFixed(4); b.meanScore = +(b.score / b.jobs).toFixed(2); delete b.score; }
  return { jobs: scored.length, passed: scored.filter(s => s.pass).length, passRate: +(scored.filter(s => s.pass).length / scored.length).toFixed(4), meanScore: +(scored.reduce((t, s) => t + s.score, 0) / scored.length).toFixed(2), byTwist };
}

// Learning step: more jobs next round where failures cluster, a floor so nothing is forgotten,
// and a novelty bonus for twists seen rarely.
function learn(weights, summary) {
  const next = {};
  for (const t of Object.keys(TWISTS)) { const b = summary.byTwist[t]; next[t] = +(0.3 + 4 * (b?.failRate ?? 0.5) + 0.5 / Math.sqrt(1 + (b?.jobs ?? 0) / 100)).toFixed(3); }
  return next;
}

async function oneRound(k) {
  const state = existsSync(STATE) ? JSON.parse(await readFile(STATE, 'utf8')) : { weights: {}, history: [] };
  const commit = (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
  console.log(`\n== Round ${k} on ${commit}: ${N} jobs + ${BENCH} benchmark`);
  const t0 = Date.now();
  const benchJobs = generateRound(0, BENCH, {}, 777).map(j => ({ ...j, id: j.id.replace(/^R0/, 'B') }));
  const bench2Jobs = RUN > 1 ? generateRound(99, BENCH, {}, 778, 11).map(j => ({ ...j, id: j.id.replace(/^R99/, 'C') })) : [];
  const roundJobs = generateRound(k + OFFSET, N, state.weights);
  const raw = await runAll([...benchJobs, ...bench2Jobs, ...roundJobs], `${TAG}round ${k}`);
  const scored = raw.map(scoreJob);
  const benchS = scored.filter(s => s.id.startsWith('B-')), bench2S = scored.filter(s => s.id.startsWith('C-')), roundS = scored.filter(s => !/^[BC]-/.test(s.id));
  const findings = rankFindings(roundS);
  const summary = summarise(roundS), bench = summarise(benchS), bench2 = bench2S.length ? summarise(bench2S) : null;
  // training data: one line per job (spec summary, outcome, score)
  const tw = createWriteStream(join(OUT, `training-${TAG}r${k}.jsonl`));
  const rawById = new Map(raw.map(r => [r.id, r]));
  for (const s of scored) tw.write(JSON.stringify({ id: s.id, round: k, commit, twists: s.twists, score: s.score, pass: s.pass, fails: s.fails.map(f => f.sig), trace: rawById.get(s.id)?.trace.map(t => [t.role, t.act, t.expect, t.got]) }) + '\n');
  tw.end();

  let jevResult = null;
  if (args.jev) {
    const sample = jev.pickSample(roundS, Number(args.sample || 250));
    const prep = await jev.prepare(repo, `${TAG}r${k}`, sample, rawById);
    execFileSync('git', ['add', '.jev-approved.json', `sandbox/factory/jev/${TAG}r${k}`]);
    execFileSync('git', ['commit', '-q', '-m', `Factory ${RUN > 1 ? `run ${RUN} ` : ''}round ${k}: ${prep.count} fictional job cards approved for Jev ranking`]);
    const cmd = process.env.JEV_SCOUT; // e.g. set by run-overnight.sh; prints scout JSON to stdout
    if (!cmd) jevResult = { skipped: 'JEV_SCOUT not set' };
    else {
      try {
        const outFile = join(OUT, `jev-${TAG}r${k}.json`);
        execSync(`${cmd} --repo ${JSON.stringify(repo)} --glob ${JSON.stringify(prep.glob)} --q rv-fix-urgency-a --q rv-fix-urgency-b --max-usd ${args['jev-usd'] || 2} > ${JSON.stringify(outFile)}`, { stdio: ['ignore', 'ignore', 'inherit'], timeout: 3600_000 });
        const ing = jev.ingest([JSON.parse(await readFile(outFile, 'utf8'))]);
        const urg = new Map(ing.ranked.map(r => [r.id, r.urgency]));
        for (const f of findings) {
          const u = roundS.filter(s => s.fails.some(x => x.sig === f.sig) && urg.has(s.id)).map(s => urg.get(s.id));
          if (u.length) { f.jevUrgency = +(u.reduce((a, b) => a + b, 0) / u.length).toFixed(3); f.rank = Math.round(f.rank * (1 + f.jevUrgency)); }
        }
        findings.sort((a, b) => b.rank - a.rank);
        jevResult = { cards: prep.count, answered: ing.ranked.length, unavailable: ing.unavailable, unstable: ing.unstable, top: ing.ranked.slice(0, 10) };
      } catch (e) { jevResult = { error: String(e.message).split('\n')[0].slice(0, 200) }; }
    }
  }

  const weights = learn(state.weights, summary);
  const rec = { round: k, commit, at: new Date().toISOString(), minutes: +((Date.now() - t0) / 60000).toFixed(1), run: RUN, round_jobs: summary, benchmark: bench, ...(bench2 ? { benchmark778: bench2 } : {}), findings: findings.slice(0, 40), jev: jevResult, nextWeights: weights };
  await writeFile(join(RES, `r${k}.json`), JSON.stringify(rec, null, 1));
  state.weights = weights; state.history.push({ round: k, commit, benchPass: bench.passRate, benchScore: bench.meanScore, ...(bench2 ? { bench778Pass: bench2.passRate } : {}), roundPass: summary.passRate, distinctFaults: findings.length });
  await writeFile(STATE, JSON.stringify(state, null, 1));
  console.log(`${TAG}Round ${k}: benchmark ${(bench.passRate * 100).toFixed(1)}% pass (mean ${bench.meanScore}),${bench2 ? ` benchmark 778 ${(bench2.passRate * 100).toFixed(1)}%,` : ''} round ${(summary.passRate * 100).toFixed(1)}% pass, ${findings.length} distinct faults, ${rec.minutes} min`);
  for (const f of findings.slice(0, 8)) console.log(`  ${String(f.rank).padStart(6)}  ${f.sig}  (${f.jobs} jobs${f.jevUrgency !== undefined ? `, Jev urgency ${f.jevUrgency}` : ''})`);
  return rec;
}

try {
  if (args.rounds) for (let k = Number(args.from || 1); k <= Number(args.rounds); k++) await oneRound(k);
  else await oneRound(Number(args.round || 1));
} finally { await browser.close(); server.close(); }
