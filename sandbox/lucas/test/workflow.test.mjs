import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLucasServer } from '../server.mjs';
import { openTestingStore, testUsers } from '../testing-store.mjs';

const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/axFcH0AAAAASUVORK5CYII=', 'base64');

test('a fictional job reaches one unsent draft with review, photo and business access enforced', async t => {
  const server = createLucasServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const jobPath = '/api/jobs/DEMO-001';

  async function post(path, body, cookie, type = 'application/json') {
    const headers = { 'X-Lucas-Intent': 'test-workflow', 'Content-Type': type, Origin: base };
    if (cookie) headers.Cookie = cookie;
    return fetch(base + path, { method: 'POST', headers, body: type === 'application/json' ? JSON.stringify(body) : body });
  }
  async function choose(role) {
    const response = await post('/api/testing/role', { role });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  async function act(cookie, action, fields = {}, expected = 200) {
    const response = await post(`${jobPath}/actions`, { ...fields, action }, cookie);
    const result = await response.json();
    assert.equal(response.status, expected, `${action}: ${result.error ?? ''}`);
    return result.job;
  }
  const office = await choose('office');
  const inspector = await choose('inspector');
  const other = await choose('other');

  await act(office, 'invoice', {}, 409);
  await act(inspector, 'quote', { scope: 'Demo', amountCents: 18000 }, 403);
  await act(office, 'quote', { scope: 'Visual inspection and report', amountCents: 18000 });
  const booking = await act(office, 'book', { at: '2026-12-21T09:30' });
  const reschedule = await act(office, 'book', { at: '2026-12-21T10:30' });
  assert.equal(booking.booking.id, reschedule.booking.id);

  const red = { location: 'Rack 1, bay 3, level 2', description: 'Fictional beam damage', risk: 'red' };
  await act(inspector, 'finding', red, 409);
  await act(office, 'acknowledge', { reply: 'Fictional client confirms site preparation.' });
  const { findings: [redFinding] } = await act(inspector, 'finding', red);
  await act(inspector, 'submit', {}, 409);

  const uploadPath = `${jobPath}/photos/${redFinding.id}`;
  assert.equal((await post(uploadPath, Buffer.from('wrong file type'), inspector, 'image/png')).status, 415);
  const attached = await post(uploadPath, photo, inspector, 'image/png');
  assert.equal(attached.status, 200);
  const photoId = (await attached.json()).job.findings[0].photo;
  const photoPath = `/api/photos/${photoId}`;
  const downloaded = await fetch(base + photoPath, { headers: { Cookie: inspector } });
  assert.equal(downloaded.status, 200);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), photo);
  assert.equal((await fetch(base + photoPath, { headers: { Cookie: other } })).status, 404);
  assert.equal((await fetch(base + jobPath, { headers: { Cookie: other } })).status, 404);
  assert.equal((await fetch(base + photoPath)).status, 401);

  await act(inspector, 'submit', {}, 409);
  await act(inspector, 'notify', { finding: redFinding.id });
  await act(inspector, 'submit');
  await act(inspector, 'approve', {}, 403);
  await act(office, 'approve');
  const [draft, retry] = await Promise.all([act(office, 'invoice'), act(office, 'invoice')]);
  assert.deepEqual(draft.invoice, retry.invoice);
  assert.deepEqual(draft.invoice, { id: 'TEST-INV-001', quoteId: 'TEST-Q-001', amountCents: 18000, state: 'DRAFT', sent: false, simulated: true });
});

test('a saved acknowledgement and attached photo survive a local backend restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lucas-testing-'));
  const file = join(directory, 'acceptance.sqlite');
  let store;
  try {
    store = openTestingStore(file);
    const update = (action, data) => store.change(testUsers.office, 'DEMO-001', action, data);
    update('quote', { scope: 'Demo inspection', amountCents: 18000 });
    update('book', { at: '2026-12-22T11:00' });
    update('acknowledge', { reply: 'Fictional written reply' });
    const job = update('finding', { risk: 'amber', location: 'Rack 2, bay 1, level 1', description: 'Fictional observation' });
    const result = store.attach(testUsers.inspector, 'DEMO-001', job.findings[0].id, 'image/png', photo);
    const photoId = result.findings[0].photo;
    store.close();
    store = openTestingStore(file);
    assert.equal(store.get(testUsers.office).acknowledgement.reply, 'Fictional written reply');
    assert.deepEqual(Buffer.from(store.photo(testUsers.office, photoId).data), photo);
    assert.equal(store.get(testUsers.other), null);
    assert.equal(store.photo(testUsers.other, photoId), undefined);
  } finally {
    store?.close();
    await unlink(file);
    await rmdir(directory);
  }
});
