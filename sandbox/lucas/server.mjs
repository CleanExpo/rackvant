import { createServer } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openTestingStore, testUsers, WorkflowError } from './testing-store.mjs';
import { assistantContext, checkComposioCatalog, draftWithModel } from './coordination.mjs';

const read = path => readFile(new URL(path, import.meta.url));
const project = JSON.parse(await read('./project.json'));
const assets = new Map([
  ['/', ['./public/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['./public/app.js', 'text/javascript; charset=utf-8']],
  ['/workflow.js', ['./public/workflow.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['./public/styles.css', 'text/css; charset=utf-8']],
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

async function requestBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new WorkflowError(413, 'This upload is too large.');
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) throw new WorkflowError(413, 'This upload is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function requestJson(req) {
  const bytes = await requestBody(req, 16 * 1024);
  try {
    const values = JSON.parse(bytes.toString());
    if (values && typeof values === 'object' && !Array.isArray(values)) return values;
  } catch {
    // Invalid JSON gets the same public response as a value of the wrong shape.
  }
  throw new WorkflowError(400, 'Enter valid test data.');
}

export function createLucasServer({ apiKey, composioKey, request = globalThis.fetch, databasePath } = {}) {
  const store = openTestingStore(databasePath);
  const roleSecret = randomBytes(32);
  let providerStatus = apiKey ? 'Ready to verify' : 'Key required';
  let checkingProvider = false;
  let generating = false;

  const signRole = role => createHmac('sha256', roleSecret).update(role).digest('hex');
  const currentUser = req => {
    const cookies = req.headers.cookie ?? '';
    const match = cookies.match(/(?:^|;\s*)lucas_role=([a-z]+)\.([a-f0-9]{64})(?:;|$)/);
    if (!match) return null;
    const role = match[1];
    const valid = Object.hasOwn(testUsers, role) && timingSafeEqual(Buffer.from(match[2]), Buffer.from(signRole(role)));
    return valid ? testUsers[role] : null;
  };

  const server = createServer(async (req, res) => {
    const port = res.socket.localPort;
    const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");

    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };

    if (!origins.includes(`http://${req.headers.host}`)) {
      return json(403, { error: 'Lucas testing is available on this computer only.' });
    }

    const user = currentUser(req);
    const sameOrigin = origins.includes(req.headers.origin);
    const workflowIntent = sameOrigin && req.headers['x-lucas-intent'] === 'test-workflow';
    if (req.method === 'GET' && req.url === '/api/project') {
      return json(200, { project, job: user ? store.get(user) : null, user, providerStatus });
    }

    if (req.method === 'POST' && req.url === '/api/ai/verify') {
      if (!origins.includes(req.headers.origin) || req.headers['x-lucas-intent'] !== 'verify-provider') {
        return json(403, { error: 'Open Lucas on this computer to run the provider check.' });
      }
      if (!apiKey || checkingProvider) {
        return json(200, { providerStatus });
      }

      checkingProvider = true;
      providerStatus = 'Verifying';
      try {
        const response = await request('https://api.anthropic.com/v1/models?limit=1', {
          headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) {
          providerStatus = 'Verified';
        } else if (response.status === 401 || response.status === 403) {
          providerStatus = 'Provider rejected the key';
        } else {
          providerStatus = 'Provider check unavailable';
        }
        await response.body?.cancel();
      } catch {
        providerStatus = 'Provider check unavailable';
      } finally {
        checkingProvider = false;
      }
      return json(200, { providerStatus });
    }

    if (req.url.startsWith('/api/')) {
      try {
        if (req.method === 'POST' && req.url === '/api/testing/role') {
          if (!workflowIntent) return json(403, { error: 'Open Lucas to switch the local test role.' });
          const { role } = await requestJson(req);
          if (typeof role !== 'string' || !Object.hasOwn(testUsers, role)) return json(400, { error: 'Unknown test role.' });
          res.setHeader('Set-Cookie', `lucas_role=${role}.${signRole(role)}; HttpOnly; SameSite=Strict; Path=/`);
          return json(200, { user: testUsers[role], job: store.get(testUsers[role]) });
        }
        if (!user) return json(401, { error: 'Choose a local test role to continue.' });

        if (req.method === 'POST' && req.url === '/api/testing/composio') {
          if (!workflowIntent || !user.reviewer) return json(403, { error: 'Choose the Rackwise reviewer to check Composio.' });
          if (!store.get(user)) return json(404, { error: 'Job not found.' });
          if (!composioKey) return json(200, { message: 'Rackwise test key required. No provider request was made.', tools: [] });
          const tools = await checkComposioCatalog(composioKey, request);
          return json(200, { message: 'Catalog check only. Sandbox connections still need testing.', tools });
        }

        const photoRequest = /^\/api\/photos\/([a-f0-9-]+)$/.exec(req.url);
        if (req.method === 'GET' && photoRequest) {
          const photo = store.photo(user, photoRequest[1]);
          if (!photo) return json(404, { error: 'Photo not found.' });
          res.writeHead(200, { 'Content-Type': photo.content_type });
          return res.end(Buffer.from(photo.data));
        }

        const jobRequest = /^\/api\/jobs\/(DEMO-001)(?:\/(actions|photos\/([a-f0-9-]+)))?$/.exec(req.url);
        if (!jobRequest) return json(404, { error: 'Page not found.' });
        const [, reference, section, finding] = jobRequest;
        if (req.method === 'GET' && !section) {
          const job = store.get(user, reference);
          return job ? json(200, { job }) : json(404, { error: 'Job not found.' });
        }
        if (req.method !== 'POST' || !workflowIntent) return json(403, { error: 'Open Lucas to change a test job.' });
        if (section === 'actions') {
          const values = await requestJson(req);
          if (values.action === 'model-assistant') {
            const job = store.get(user, reference);
            if (!job) return json(404, { error: 'Job not found.' });
            if (!user.reviewer) return json(403, { error: 'Choose the Rackwise reviewer to request a model draft.' });
            if (!apiKey || providerStatus !== 'Verified') return json(409, { error: 'Verify the Rackwise AI key in AI connection first.' });
            if (generating) return json(409, { error: 'An assistant draft is already running.' });
            generating = true;
            try {
              const draft = await draftWithModel(assistantContext(job), apiKey, request);
              return json(200, { job: store.saveModelSuggestion(user, reference, job.activity?.at(-1)?.id, draft) });
            } catch (error) {
              if (error instanceof WorkflowError) throw error;
              return json(502, { error: 'The model draft could not be prepared. Local test guidance is still available.' });
            } finally {
              generating = false;
            }
          }
          return json(200, { job: store.change(user, reference, values.action, values) });
        }
        if (finding) {
          const data = await requestBody(req, MAX_IMAGE_BYTES);
          const type = req.headers['content-type'];
          return json(200, { job: store.attach(user, reference, finding, type, data) });
        }
        return json(404, { error: 'Action not found.' });
      } catch (error) {
        if (error instanceof WorkflowError) return json(error.status, { error: error.message });
        return json(500, { error: 'Lucas could not save the test change. Try again.' });
      }
    }

    const asset = req.method === 'GET' && assets.get(req.url);
    if (!asset) return json(404, { error: 'Page not found.' });

    try {
      const [file, contentType] = asset;
      const content = await read(file);
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    } catch {
      json(500, { error: 'Could not load this page.' });
    }
  });
  server.on('close', () => store.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.LUCAS_PORT ?? 4320);
  const apiKey = process.env.LUCAS_ANTHROPIC_API_KEY?.trim();
  const composioKey = process.env.LUCAS_COMPOSIO_TEST_KEY?.trim();
  const localData = new URL('./.local/', import.meta.url);
  await mkdir(localData, { recursive: true });
  const databasePath = fileURLToPath(new URL('stage-one.sqlite', localData));
  createLucasServer({ apiKey, composioKey, databasePath }).listen(port, '127.0.0.1', () => {
    console.log(`Lucas testing: http://127.0.0.1:${port}`);
  });
}
