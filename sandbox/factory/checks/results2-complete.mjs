// Run 2 is complete only when all ten rounds were played in full (10,000 round jobs, both 1,000-job
// benchmarks) and RESULTS-2.md reports them next to run 1.
//   node sandbox/factory/checks/results2-complete.mjs
import { readFileSync, existsSync } from 'node:fs';

const bad = [];
for (let k = 1; k <= 10; k++) {
  const f = `sandbox/factory/results-run2/r${k}.json`;
  if (!existsSync(f)) { bad.push(`${f} missing`); continue; }
  const r = JSON.parse(readFileSync(f, 'utf8'));
  if (r.run !== 2) bad.push(`${f}: not a run 2 record`);
  if (r.round_jobs?.jobs !== 10000) bad.push(`${f}: ${r.round_jobs?.jobs} round jobs, not 10000`);
  if (r.benchmark?.jobs !== 1000) bad.push(`${f}: seed 777 benchmark has ${r.benchmark?.jobs} jobs`);
  if (r.benchmark778?.jobs !== 1000) bad.push(`${f}: seed 778 benchmark has ${r.benchmark778?.jobs} jobs`);
}
const md = 'sandbox/factory/RESULTS-2.md';
if (!existsSync(md)) bad.push(`${md} missing`);
else {
  const t = readFileSync(md, 'utf8');
  for (const need of ['seed 778', '64.9%', '99.4%', 'Round 10']) if (!t.includes(need)) bad.push(`${md} does not mention "${need}"`);
}
if (bad.length) { console.error('FAIL\n' + bad.join('\n')); process.exit(1); }
console.log('PASS: run 2 has ten full rounds and RESULTS-2.md');
