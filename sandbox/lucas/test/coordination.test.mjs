import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createLucasServer } from '../server.mjs';
import { composioTools } from '../coordination.mjs';

async function start(t, config) {
  const server = createLucasServer(config);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  async function post(path, values, cookie) {
    return fetch(url + path, {
      method: 'POST',
      headers: { Origin: url, Cookie: cookie ?? '', 'Content-Type': 'application/json', 'X-Lucas-Intent': 'test-workflow' },
      body: JSON.stringify(values),
    });
  }
  async function role(name) {
    const response = await post('/api/testing/role', { role: name });
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  return { url, post, role };
}

const actions = '/api/jobs/DEMO-001/actions';

test('hold-ups, internal updates and simulated receipts are timestamped and visible only to the job team', async t => {
  let external = 0;
  const { url, post, role } = await start(t, { request: () => { external += 1; } });
  const reviewer = await role('office');
  const inspector = await role('inspector');
  const other = await role('other');
  const act = async (action, values = {}, cookie = reviewer) => {
    const response = await post(actions, { action, ...values }, cookie);
    assert.equal(response.status, 200);
    return (await response.json()).job;
  };
  const held = await act('hold', { note: 'Fictional site reply outstanding' }, inspector);
  const hold = held.holdUps[0];
  assert.equal(hold.by, 'Assigned inspector');
  assert.ok(Date.parse(hold.openedAt));
  const guided = await act('local-assistant');
  assert.match(guided.assistant.text, /open hold-up/);
  const resolved = await act('resolve-hold', { id: hold.id });
  assert.ok(Date.parse(resolved.holdUps[0].resolvedAt));
  for (const channel of ['Slack', 'Outlook']) {
    const draft = await act('draft-update', { channel, message: 'Fictional internal handoff.' });
    const item = draft.updates.at(-1);
    assert.equal(item.receipt, null);
    assert.equal((await post(actions, { action: 'simulate-update', id: item.id }, inspector)).status, 403);
    const simulated = await act('simulate-update', { id: item.id });
    const retry = await act('simulate-update', { id: item.id });
    assert.deepEqual(retry.activity, simulated.activity);
    assert.deepEqual(retry.updates, simulated.updates);
    assert.match(simulated.updates.at(-1).receipt.result, channel === 'Slack' ? /Simulated Slack/ : /unsent Outlook/);
  }
  assert.equal((await fetch(`${url}/api/jobs/DEMO-001`, { headers: { Cookie: other } })).status, 404);
  assert.equal((await post(actions, { action: 'local-assistant' }, other)).status, 404);
  assert.equal(external, 0);
});

test('Composio checks catalog metadata without executing tools and the model receives only minimal synthetic state', async t => {
  const calls = [];
  const { url, post, role } = await start(t, {
    apiKey: 'fictional-anthropic-key',
    composioKey: 'fictional-composio-key',
    request: async (target, options) => {
      calls.push(target);
      const address = new URL(target);
      if (address.hostname === 'backend.composio.dev') {
        assert.equal(options.method, 'GET');
        assert.equal(options.body, undefined);
        const slug = address.pathname.split('/').at(-1);
        assert.ok(Object.values(composioTools).includes(slug));
        return Response.json({ slug, input_parameters: {}, private: 'fictional-composio-key' });
      }
      if (address.pathname === '/v1/models') return Response.json({});
      assert.equal(address.pathname, '/v1/messages');
      const context = JSON.parse(JSON.parse(options.body).messages[0].content);
      assert.equal(context.stage, 'enquiry');
      assert.equal(context.openHoldUps, 1);
      assert.doesNotMatch(options.body, /Example Warehouse|Sensitive note|Casey Tester/);
      return Response.json({ content: [{ type: 'text', text: 'Check the outstanding site reply.' }] });
    },
  });
  const reviewer = await role('office');
  const inspector = await role('inspector');
  assert.equal((await post('/api/testing/composio', {}, inspector)).status, 403);
  assert.equal((await post(actions, { action: 'model-assistant' }, reviewer)).status, 409);
  assert.equal(calls.length, 0);
  const catalog = await post('/api/testing/composio', {}, reviewer);
  const body = await catalog.json();
  assert.equal(body.tools.length, Object.keys(composioTools).length);
  assert.ok(body.tools.every(tool => tool.status === 'Found in catalog'));
  assert.doesNotMatch(JSON.stringify(body), /fictional-composio-key/);
  await post(actions, { action: 'hold', note: 'Sensitive note for Lucas only' }, reviewer);
  await fetch(`${url}/api/ai/verify`, { method: 'POST', headers: { Origin: url, 'X-Lucas-Intent': 'verify-provider' } });
  const drafted = await post(actions, { action: 'model-assistant' }, reviewer);
  assert.equal(drafted.status, 200);
  const { job } = await drafted.json();
  assert.equal(job.assistant.source, 'BYOK AI draft');
  assert.equal(job.stage, 'enquiry');
  assert.deepEqual(job.updates, []);
  assert.equal(calls.length, Object.keys(composioTools).length + 2);
});
