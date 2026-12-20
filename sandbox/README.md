# RACKVANT sandbox

A playground for the whole RACKVANT setup on sample data. Nothing here touches a real customer, inbox, calendar or accounting file.

| Piece | Where | What it is |
| --- | --- | --- |
| Website | `src/` (built with `PUBLIC_SANDBOX_MODE=true`) | The Astro site. In sandbox mode a banner shows and the enquiry form at `/request-quote/` sends to the CRM playground instead of email. |
| CRM playground | `public/playground/` → `/playground/` | Browser-only CRM: leads, customers & sites, rack asset register with QR IDs, inspection jobs (Lucas rules), corrective actions → repair quotes, subcontractors, calendar, re-inspection reminders, Outlook/Xero/Slack/SMS outbox, customer and subcontractor portals, assistant. Data lives in the browser's localStorage; reset it from **Sandbox controls**. |
| Lucas prototype | `sandbox/lucas/` | Copy of CleanExpo/lucas (Node + SQLite) imported on 20 Dec 2026. Runs on 127.0.0.1:4320 only; it is the place to test a real Anthropic BYOK key. |

## Run it

```
npm ci
npm run sandbox          # builds the site in sandbox mode, serves it and starts Lucas
```

Then open http://127.0.0.1:4321/ (website), http://127.0.0.1:4321/playground/ (CRM) and http://127.0.0.1:4320/ (Lucas).

`npm run build:sandbox` builds and verifies the sandbox site; `npm run test:lucas` runs the Lucas tests.

## Guardrails

- `PUBLIC_SANDBOX_MODE=true` keeps the site in preview: launch flags stay false, and `npm run check:launch` fails if sandbox mode is on.
- All records are made up. The playground cannot send email, post to Slack, write to Xero or call an AI model.
