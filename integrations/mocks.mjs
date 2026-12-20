// Starts the Xero and Microsoft Graph mocks together and prints the env vars that point the smoke runner at them.
// node integrations/mocks.mjs [--org="Demo Company (AU)"] [--demo=true|false] [--mailbox=bookings@contoso-dev.onmicrosoft.com]
// Prints one JSON line {env:{...}} on stdout when ready; stops on SIGTERM / stdin close.
import { startXeroMock } from './xero/mock-server.mjs';
import { startGraphMock } from './graph/mock-server.mjs';
const a = Object.fromEntries(process.argv.slice(2).map(x => { const [k, ...v] = x.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : 'true']; }));
const org = a.org ? { Name: a.org, ...(a.demo ? { IsDemoCompany: a.demo === 'true', Class: a.demo === 'true' ? 'DEMO' : 'STANDARD' } : {}) } : {};
const mailbox = a.mailbox || 'bookings@contoso-dev.onmicrosoft.com';
const x = await startXeroMock({ org });
const g = await startGraphMock({ mailboxes: [mailbox], tenantId: 'contoso-dev.onmicrosoft.com' });
console.log(JSON.stringify({ env: {
  XERO_CLIENT_ID: x.clientId, XERO_CLIENT_SECRET: x.clientSecret, XERO_REFRESH_TOKEN: x.refreshToken, XERO_API_URL: x.url, XERO_IDENTITY_URL: x.url,
  GRAPH_TENANT_ID: g.tenantId, GRAPH_CLIENT_ID: g.clientId, GRAPH_CLIENT_SECRET: g.clientSecret, GRAPH_TEST_MAILBOX: mailbox, GRAPH_LOGIN_URL: g.loginUrl, GRAPH_API_URL: g.apiUrl,
}, organisation: x.organisation.Name }));
const stop = async () => { await x.close(); await g.close(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop); process.stdin.on('end', stop); process.stdin.resume();
