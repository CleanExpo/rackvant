// One command for the whole RACKVANT playground: builds the website in sandbox mode,
// serves it (with the CRM playground at /playground/) and starts the Lucas prototype.
import { spawn } from 'node:child_process';
const env = { ...process.env, PUBLIC_SANDBOX_MODE: 'true', PUBLIC_SITE_LIVE: 'false', PUBLIC_SERVICE_READY: 'false', RACKVANT_LAUNCH_APPROVED: 'false' };
const run = (cmd, args, opts = {}) => new Promise((ok, fail) => { const p = spawn(cmd, args, { stdio: 'inherit', env, ...opts }); p.on('exit', c => c === 0 ? ok() : fail(new Error(`${cmd} ${args.join(' ')} exited ${c}`))); });
if (!process.argv.includes('--no-build')) await run('npx', ['astro', 'build']);
spawn('node', ['scripts/serve.mjs'], { stdio: 'inherit', env });
if (!process.argv.includes('--no-lucas')) spawn('node', ['--env-file-if-exists=.env.local', 'server.mjs'], { stdio: 'inherit', env, cwd: 'sandbox/lucas' });
console.log('\nRACKVANT sandbox\n  Website:        http://127.0.0.1:4321/\n  CRM playground: http://127.0.0.1:4321/playground/\n  Lucas workflow: http://127.0.0.1:4320/\n');
