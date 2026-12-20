# Inventory (20 Dec 2026)

## Website (Astro, Vercel project `rackvant`, preview only)
- 35 built pages: home, 30 content pages from `src/data/pages.json`, `/platform-demo/`, `/thank-you/`, 404, sitemap, robots.
- Form: `/request-quote/` enquiry form. Pre-launch it downloads a site brief and says nothing was sent. In sandbox mode
  (`PUBLIC_SANDBOX_MODE` or branch `sandbox`) it drops the enquiry into the CRM playground inbox.
- API: `POST /api/enquiry` (Vercel function). Turnstile check, then Resend email to `LEAD_TO_EMAIL`. Returns 503 until every
  launch variable is set and `RACKVANT_LAUNCH_APPROVED=true`. Cloudflare Pages copy in `cloudflare/`.
- Media: two homepage films and the brand film with transcript.

## CRM playground (`/playground/`, browser only, localStorage)
- Roles: owner, office, inspector, customer (Harbourline C-001 only), subcontractor (Steelfix SC-01 only).
- 91 views (hash routes) across core + 5 modules (people, money, growth, platform, trust).
- 188 action handlers. Reached in this audit: 146 by the sweep, 34 more by the golden journey or the 88-check capability
  suite, 8 not yet tested (UNI-4155).
- Integrations are simulated into an outbox: Xero (quotes, invoices, payments), Outlook (emails, calendar), Slack, SMS.
  Nothing reaches a real system. Real adapters are in open PR 6.

## Placeholder or incomplete
- Sample data only by design (sandbox banner on every page). "9 Placeholder Ave" is a sample address.
- No real sign-in: "log out and return" is tested as role switch + reload, which is what this sandbox has.
- No real database, email, Xero or Microsoft 365 connection yet: those journeys are blocked, not failed (J10, J11).

## Orphaned / duplicated / disconnected
- None found by the sweep: every visible button has a handler, every nav link renders a page with a heading for its role.
- `/platform-demo/` (website) and the CRM playground both demo inspection records; the demo is the older, simpler one.
  Worth retiring once the playground is public. Not a defect.
