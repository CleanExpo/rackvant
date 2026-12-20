# Integrations: Xero and Microsoft 365 (test accounts only)

Server-side adapters for the RACKVANT CRM. Plain Node 22+, no dependencies (fetch, node:test, node:crypto, node:http).

| Folder | What it is |
| --- | --- |
| `xero/client.mjs` | Xero Accounting API client: OAuth 2.0 (authorisation code + rotating refresh token), tenant selection via `GET /connections`, `Xero-Tenant-Id` on every call, `Idempotency-Key` on every write, 401 → refresh once, 429 → wait `Retry-After`, a 60-calls-a-minute and 5-in-flight budget per tenant read from `X-MinLimit-Remaining` / `X-DayLimit-Remaining` / `X-AppMinLimit-Remaining`. |
| `xero/mappers.mjs` | CRM → Xero JSON: contacts, ACCREC invoices (`LineAmountTypes: Exclusive`, `AccountCode`, `TaxType`, `Tracking`), ACCRECCREDIT credit notes, allocations, payments, overpayments (`RECEIVE-OVERPAYMENT` bank transaction), write-offs, void/delete. It re-exports `public/playground/integrations/xero-map.js`, the **same file the browser playground uses**, so the CRM and the adapter cannot drift. |
| `xero/mock-server.mjs`, `xero/validate.mjs` | A strict mock of Xero identity + Accounting API that checks headers, shapes and Xero's business rules (no payment over the amount due, no void with payments, rotation of refresh tokens, per-minute 429). |
| `graph/client.mjs` | Microsoft Graph client: client-credentials token (or delegated refresh token), `sendMail`, calendar event create (with `transactionId`) / `PATCH` / `cancel`, change-notification subscriptions with `validationToken` echo and `clientState` check (`handleGraphWebhook`), inbox delta sync following `@odata.nextLink` to `@odata.deltaLink`; 401 → new token once, 429/503/504 → `Retry-After`. |
| `graph/mappers.mjs` | Graph bodies, shared with the playground (`public/playground/integrations/graph-map.js`). |
| `graph/mock-server.mjs` | A strict Graph mock (token endpoint, sendMail, events, subscriptions with a real validation handshake, delta paging). |
| `test/*.test.mjs` | Contract tests that drive the clients against the mocks: 429 retry, token refresh on 401, idempotent replays, a part-paid invoice, a partial credit note, an overpayment, a write-off, void rules, subscription validation, delta paging. |
| `smoke.mjs` | The live test-account runner. |
| `mocks.mjs` | Starts both mocks and prints env vars that point `smoke.mjs` at them. |

```sh
npm run test:integrations     # contract tests against the mocks (no network)
npm run integrations:smoke    # live run against YOUR test accounts; prints SKIPPED without credentials
```

## Safety rules built into the smoke runner

* No credentials → prints `SKIPPED: no test-account credentials`, `RESULT: skipped`, exit 0. It never says "passed" unless every step ran.
* Before writing anything it reads `GET /Organisation` and **refuses** (exit 3) unless the organisation is a Xero demo company: `IsDemoCompany` true or `Class` `DEMO`, nothing contradicting it, and a name like `Demo Company (AU)`. A real file renamed "Demo Company" is refused because its `IsDemoCompany`/`Class` say otherwise.
* It **refuses** a Graph test mailbox that is not on a `*.onmicrosoft.com` domain. Note: every Microsoft 365 tenant, real or not, has an `onmicrosoft.com` domain, so this check only stops the most likely mistake (a mailbox on your real company domain). Only ever put a developer-tenant app's credentials in these variables.
* It cleans up after itself: removes the credit-note allocation, voids the credit note, deletes the payment, voids the invoice and deletes the calendar event. The Xero demo company also resets itself every 28 days or on demand.

## What you need to create (once)

### 1. Xero developer app + the demo company

1. Sign in at <https://developer.xero.com/app/manage> with a Xero login that is **not** connected to the real RACKVANT books (a separate test login is best).
2. In Xero (<https://go.xero.com>), open **Demo Company (AU)** from the organisation menu (it is free; reset it from *My Xero → Demo Company → Reset* if needed). New Zealand: use Demo Company (NZ).
3. Create a new app: **Web app**, company/app URL anything you own, redirect URI e.g. `http://localhost:5050/xero/callback`.
4. Scopes to request. Apps created on or after 2 March 2026 use Xero's granular scopes (<https://developer.xero.com/faq/granular-scopes>):
   `openid profile email offline_access accounting.contacts accounting.invoices accounting.payments accounting.banktransactions accounting.settings.read`
   (older apps use `accounting.transactions` in place of the invoices/payments/banktransactions scopes until they migrate).
5. Run the consent flow once and choose **only Demo Company** on Xero's consent screen. `XeroClient.authorizeUrl(...)` builds the URL; `client.exchangeCode(code, redirectUri)` swaps the code for tokens. Keep the refresh token: Xero rotates it on every use, so set `XERO_TOKEN_FILE` to keep the newest one.
6. Check the demo company's chart has a bank account with code `090` and a sales account `200` (both exist by default in Demo Company (AU)). The playground posts write-offs to a Bad debts expense account `684`; create one with that code in a real file, or change `ACCOUNTS.badDebts` in `public/playground/integrations/xero-map.js`. The smoke run does not write off anything.

### 2. Microsoft 365 developer tenant + app registration

1. Get a Microsoft 365 developer sandbox (Microsoft 365 Developer Program, <https://developer.microsoft.com/microsoft-365/dev-program>) or another throw-away test tenant. Its domain looks like `yourname.onmicrosoft.com`. Do **not** use the real RACKVANT tenant.
2. In that tenant's Entra admin centre: **App registrations → New registration** (single tenant). Add a client secret (note its expiry).
3. **API permissions → Microsoft Graph → Application permissions**, then *Grant admin consent*:
   * `Mail.Send` (send from the test mailbox)
   * `Calendars.ReadWrite` (create, update, cancel events)
   * `Mail.Read` (inbox delta sync and new-mail subscriptions; not used by the smoke run)
4. Restrict the app to the test mailbox with Exchange Online RBAC for Applications (or an application access policy), so the secret can't send as anyone else in the tenant.
5. Pick a licensed test user mailbox in the tenant, e.g. `bookings@yourname.onmicrosoft.com`.

## Environment variables

Set these in your shell or a git-ignored `.env` file you load yourself. **Never commit them.**

| Variable | Required | Meaning |
| --- | --- | --- |
| `XERO_CLIENT_ID` | yes | Xero app client id |
| `XERO_CLIENT_SECRET` | yes | Xero app client secret |
| `XERO_REFRESH_TOKEN` | yes | Refresh token from the consent flow (Demo Company only) |
| `XERO_TENANT_ID` | if the app is connected to more than one organisation | Demo Company tenant id from `GET /connections` |
| `XERO_TOKEN_FILE` | recommended | Path (outside git) where rotated tokens are saved, mode 0600 |
| `XERO_BANK_ACCOUNT_CODE` | no (default `090`) | Bank account for test payments |
| `XERO_SALES_ACCOUNT_CODE` | no (default `200`) | Revenue account for test lines |
| `GRAPH_TENANT_ID` | yes | Developer tenant id or `yourname.onmicrosoft.com` |
| `GRAPH_CLIENT_ID` | yes | App registration (client) id |
| `GRAPH_CLIENT_SECRET` | yes | App client secret |
| `GRAPH_TEST_MAILBOX` | yes | Test mailbox, must be `…@…onmicrosoft.com` |
| `XERO_API_URL`, `XERO_IDENTITY_URL`, `GRAPH_LOGIN_URL`, `GRAPH_API_URL` | no | Override base URLs (the checks point these at the mocks) |

## Try it against the mocks

```sh
node integrations/mocks.mjs --org="Demo Company (AU)"     # prints {"env":{...}}; run smoke.mjs with those vars
node integrations/mocks.mjs --org="Harbourline Logistics Pty Ltd"   # the smoke run refuses this one
```

The capability gate (`sandbox/ratchet/checks/94-integrations.mjs`, INT-08) does exactly this: no credentials → skipped; mocks with a demo organisation → passed; a business-named organisation or a non-developer mailbox → refused.

## Sources checked (December 2026)

* Xero limits and rate-limit headers: <https://developer.xero.com/faq/limits>
* Xero granular scopes: <https://developer.xero.com/faq/granular-scopes>
* Xero OAuth 2.0 flow: <https://developer.xero.com/documentation/guides/oauth2/auth-flow/>
* Endpoint verbs, `Idempotency-Key` header, `Organisation.IsDemoCompany` and `Class` (DEMO): the official `xero-node` SDK v21 (`accountingApi.js`, `model/accounting/organisation`)
* Overpayments are created as bank transactions and allocated through the Overpayments endpoint: <https://developer.xero.com/documentation/api/accounting/overpayments>
* Graph sendMail, events, cancel (organizer only, 202), transactionId: <https://learn.microsoft.com/en-us/graph/api/user-sendmail>, <https://learn.microsoft.com/en-us/graph/api/user-post-events>, <https://learn.microsoft.com/en-us/graph/api/event-cancel>
* Graph webhooks (validationToken within 10 s as text/plain, clientState): <https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks>
* Graph delta for messages: <https://learn.microsoft.com/en-us/graph/delta-query-messages>; throttling: <https://learn.microsoft.com/en-us/graph/throttling>
