// The seed 777 benchmark must stay the same 1,000 jobs in every run, so run 1 and run 2 compare like
// with like. This rebuilds it with the generator as it was before run 2 (commit b11aebd, sandbox after
// PR 7) and with the generator now, and fails on any difference.
//   node sandbox/factory/checks/bench777-unchanged.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE = 'b11aebd';
const dir = mkdtempSync(join(tmpdir(), 'bench777-'));
try {
  const old = join(dir, 'generate-base.mjs');
  writeFileSync(old, execFileSync('git', ['show', `${BASE}:sandbox/factory/generate.mjs`], { encoding: 'utf8' }));
  const before = (await import(pathToFileURL(old))).generateRound(0, 1000, {}, 777);
  const now = (await import(pathToFileURL(resolve('sandbox/factory/generate.mjs')))).generateRound(0, 1000, {}, 777);
  const a = JSON.stringify(before), b = JSON.stringify(now);
  if (a !== b) {
    const i = before.findIndex((j, n) => JSON.stringify(j) !== JSON.stringify(now[n]));
    console.error(`FAIL: seed 777 benchmark changed (first different job: ${before[i]?.id})`);
    process.exit(1);
  }
  console.log(`PASS: seed 777 benchmark is the same ${now.length} jobs as at ${BASE} (${a.length} bytes)`);
} finally { rmSync(dir, { recursive: true, force: true }); }
